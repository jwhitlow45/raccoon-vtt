import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { RoomState } from "#shared/model.ts";
import { character, deepClone, entry, member, room, token } from "#shared/testutil.ts";
import { answersFor } from "#shared/turnAlert.ts";
import type { StillWanted, TurnAlert } from "../push/types.ts";
import { TURN_DEADLINE_MS, TURN_GRACE_MS, TurnWatch } from "./turnWatch.ts";
import { FakeTimers, recordingSink } from "./turnWatchTesting.ts";

/**
 * The turn watch over random event sequences (docs/design/design-v1-turn-alerts.md
 * 4.5 and 9): commits that move the turn (consecutive rows of one owner,
 * round wraps both ways, the DM jumping it), blackouts, hidden rows, owners
 * changing, kicks and rejoins, `turnSeen` early, late and wrong, time
 * passing by any amount, and the room closing. A model of the rules runs
 * beside the watch, and these invariants hold after every event:
 *
 * 1. The sink is told exactly what the model expects, when it expects it:
 *    one alert per member and rise of their answer, 5 s after the rise.
 * 2. Between two alerts to one member in one generation, their answer fell.
 * 3. No alert after a seen turnSeen in that generation.
 * 4. No alert for a mark no longer current: its `turn` is the generation
 *    now, which steps exactly when the round or acting row changes.
 * 5. No alert while the member's answer is not yes.
 * 6. Nothing after close.
 * 7. Every `still()` handed out is true exactly while the room is open, its
 *    generation is current, the member's answer has held since its rise and
 *    no turnSeen counted: false once its generation is gone, A, B, A included.
 */

const MEMBERS = ["p1", "p2"] as const;
type MemberKey = (typeof MEMBERS)[number];
const ROWS = ["e-bree", "e-wolf", "e-cara", "e-gob"] as const;

type Edit =
  | { k: "next" }
  | { k: "prev" }
  | { k: "jump"; at: number }
  | { k: "end" }
  | { k: "blackout" }
  | { k: "hide"; at: number }
  | { k: "lend"; who: MemberKey[] }
  | { k: "share"; who: MemberKey[] }
  | { k: "kick"; m: MemberKey }
  | { k: "rejoin"; m: MemberKey }
  | { k: "rename" };

type Act =
  | { k: "commit"; gap: number; edit: Edit }
  | { k: "seen"; gap: number; m: MemberKey | "dm1"; which: "current" | "old" | "unknown" | "round" }
  | { k: "wait"; gap: number }
  | { k: "close" };

const who = fc.subarray([...MEMBERS]);
const gap = fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 1_500 }), fc.integer({ min: 0, max: 7_000 }), fc.constantFrom(TURN_GRACE_MS - 1, TURN_GRACE_MS, TURN_GRACE_MS + 1));
const edit: fc.Arbitrary<Edit> = fc.oneof(
  { weight: 8, arbitrary: fc.constant<Edit>({ k: "next" }) },
  { weight: 4, arbitrary: fc.constant<Edit>({ k: "prev" }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("jump" as const), at: fc.nat({ max: ROWS.length - 1 }) }) },
  { weight: 1, arbitrary: fc.constant<Edit>({ k: "end" }) },
  { weight: 3, arbitrary: fc.constant<Edit>({ k: "blackout" }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("hide" as const), at: fc.nat({ max: ROWS.length - 1 }) }) },
  { weight: 2, arbitrary: fc.record({ k: fc.constant("lend" as const), who }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("share" as const), who }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("kick" as const), m: fc.constantFrom(...MEMBERS) }) },
  { weight: 1, arbitrary: fc.record({ k: fc.constant("rejoin" as const), m: fc.constantFrom(...MEMBERS) }) },
  { weight: 1, arbitrary: fc.constant<Edit>({ k: "rename" }) },
);
const which = fc.oneof(
  { weight: 4, arbitrary: fc.constant("current" as const) },
  { weight: 1, arbitrary: fc.constantFrom("old" as const, "unknown" as const, "round" as const) },
);
const act: fc.Arbitrary<Act> = fc.oneof(
  { weight: 20, arbitrary: fc.record({ k: fc.constant("commit" as const), gap, edit }) },
  { weight: 10, arbitrary: fc.record({ k: fc.constant("seen" as const), gap, m: fc.constantFrom<MemberKey | "dm1">("p1", "p1", "p2", "dm1"), which }) },
  { weight: 6, arbitrary: fc.record({ k: fc.constant("wait" as const), gap }) },
);
/** The acts, with the room's close among them in a third of runs, so most runs play out in full. */
const acts: fc.Arbitrary<Act[]> = fc
  .tuple(fc.array(act, { minLength: 10, maxLength: 80, size: "max" }), fc.option(fc.nat({ max: 80 }), { freq: 2, nil: null }))
  .map(([list, closeAt]) => (closeAt === null ? list : [...list.slice(0, closeAt), { k: "close" as const }, ...list.slice(closeAt)]));

/** Bree (p1) and her wolf act in a row, then Cara (p2), then a goblin the DM may lend. */
function table(): RoomState {
  const state = room({ meta: { ...room().meta, name: "Curse of Strahd" } });
  state.characters.bree = character("bree", { ownerIds: ["p1"], name: "Bree" });
  state.characters.cara = character("cara", { ownerIds: ["p2"], name: "Cara" });
  state.tokens.bree = token("bree", { kind: "pc", name: "Bree", disposition: "ally", actor: { ref: "bree" } });
  state.tokens.wolf = token("wolf", { kind: "npc", name: "Wolf", disposition: "ally", companion: { of: "bree", turn: "own" }, ownerIds: ["p1"], x: 4 });
  state.tokens.cara = token("cara", { kind: "pc", name: "Cara", disposition: "ally", actor: { ref: "cara" }, x: 5 });
  state.tokens.gob = token("gob", { x: 8, y: 8 });
  state.encounter = {
    rev: 0,
    round: 1,
    activeEntryId: null,
    entries: [
      entry("e-bree", { tokenId: "bree", value: 20 }),
      entry("e-wolf", { tokenId: "wolf", value: 18 }),
      entry("e-cara", { tokenId: "cara", value: 15 }),
      entry("e-gob", { tokenId: "gob", value: 10 }),
    ],
  };
  return state;
}

function apply(prev: RoomState, e: Edit): RoomState {
  const state = deepClone(prev);
  const enc = state.encounter!;
  const at = enc.activeEntryId === null ? -1 : enc.entries.findIndex((r) => r.id === enc.activeEntryId);
  const last = enc.entries.length - 1;
  switch (e.k) {
    case "next":
      if (at === last) enc.round++;
      enc.activeEntryId = enc.entries[at === last ? 0 : at + 1]!.id;
      break;
    case "prev":
      if (at > 0) enc.activeEntryId = enc.entries[at - 1]!.id;
      else if (at === 0 && enc.round > 1) {
        enc.round--;
        enc.activeEntryId = enc.entries[last]!.id;
      }
      break;
    case "jump":
      enc.activeEntryId = enc.entries[e.at]!.id;
      break;
    case "end":
      enc.activeEntryId = null;
      enc.round = 1;
      break;
    case "blackout":
      state.meta.view.blackout = !state.meta.view.blackout;
      break;
    case "hide":
      enc.entries[e.at]!.hidden = !enc.entries[e.at]!.hidden;
      break;
    case "lend":
      state.tokens.gob!.ownerIds = [...e.who];
      break;
    case "share":
      state.characters.bree!.ownerIds = [...e.who];
      state.tokens.wolf!.ownerIds = [...e.who];
      break;
    case "kick":
      // A kick takes the member from the roster and their creatures (sys.memberRemove).
      delete state.members[e.m];
      for (const t of Object.values(state.tokens)) t.ownerIds = t.ownerIds.filter((id) => id !== e.m);
      for (const c of Object.values(state.characters)) c.ownerIds = c.ownerIds.filter((id) => id !== e.m);
      break;
    case "rejoin":
      state.members[e.m] ??= member(e.m);
      break;
    case "rename":
      state.meta.name = state.meta.name === "Curse of Strahd" ? "Tomb of Annihilation" : "Curse of Strahd";
      break;
  }
  return state;
}

type Mark = { round: number; entry: string } | null;
const markOf = (s: RoomState): Mark => (s.encounter?.activeEntryId ? { round: s.encounter.round, entry: s.encounter.activeEntryId } : null);
const same = (a: Mark, b: Mark) => (a === null || b === null ? a === b : a.round === b.round && a.entry === b.entry);

type Sent = { alert: TurnAlert; still: StillWanted; rise: number; gen: number };

/** The rules as section 4.5 states them, kept apart from the watch's own code. */
class Model {
  gen = 0;
  mark: Mark;
  closed = false;
  #rises = 0;
  yours = new Map<string, number>();
  seen = new Set<string>();
  pending = new Map<string, { due: number; rise: number }>();
  /** Each member's rises since their last alert in this generation, for invariant 2. */
  fell = new Map<string, boolean>();

  constructor(loaded: RoomState) {
    this.mark = markOf(loaded);
    for (const [m, yes] of answersFor(loaded)) if (yes) this.yours.set(m, ++this.#rises);
  }

  commit(state: RoomState, now: number): void {
    if (this.closed) return;
    const mark = markOf(state);
    if (!same(mark, this.mark)) {
      this.gen++;
      this.mark = mark;
      this.yours.clear();
      this.seen.clear();
      this.pending.clear();
      this.fell.clear();
    }
    const answers = answersFor(state);
    for (const m of [...this.yours.keys()]) {
      if (answers.get(m) === true) continue;
      this.yours.delete(m);
      this.pending.delete(m);
      this.fell.set(m, true);
    }
    for (const [m, yes] of answers) {
      if (!yes || this.yours.has(m)) continue;
      const rise = ++this.#rises;
      this.yours.set(m, rise);
      if (!this.seen.has(m)) this.pending.set(m, { due: now + TURN_GRACE_MS, rise });
    }
  }

  seenBy(m: string, mark: Mark): void {
    if (this.closed || !same(mark, this.mark) || !this.yours.has(m)) return;
    this.seen.add(m);
    this.pending.delete(m);
  }

  /** The alerts due by `now`, in the order they fall due. */
  due(now: number): Array<{ m: string; at: number; rise: number }> {
    const out = [...this.pending].filter(([, p]) => p.due <= now).map(([m, p]) => ({ m, at: p.due, rise: p.rise }));
    for (const { m } of out) this.pending.delete(m);
    return out.sort((a, b) => a.at - b.at);
  }

  close(): void {
    this.closed = true;
    this.yours.clear();
    this.pending.clear();
  }
}

function run(acts: Act[]): void {
  let state = table();
  const timers = new FakeTimers();
  const sink = recordingSink();
  const watch = new TurnWatch({ roomId: "K7QHMXA2", sink, now: () => timers.now, log: { warn: () => assert.fail("the watch warned") }, timers }, state);
  const model = new Model(state);
  const marks: Mark[] = [model.mark];
  const sent: Sent[] = [];
  let answers = answersFor(state);
  let closedAt: number | null = null;

  const pass = (ms: number) => {
    const until = timers.now + ms;
    // The model's alerts fall due one by one, and the watch's timers run up to each in turn.
    for (;;) {
      const next = [...model.pending.values()].reduce<number | null>((t, p) => (t === null || p.due < t ? p.due : t), null);
      if (next === null || next > until) break;
      const before = sink.sent.length;
      timers.advance(next - timers.now);
      const expected = model.due(timers.now);
      const got = sink.sent.slice(before);
      assert.deepEqual(
        got.map((s) => s.alert.memberId).sort(),
        expected.map((e) => e.m).sort(),
        "1: the sink is told what the model expects",
      );
      for (const s of got) {
        const rise = expected.find((e) => e.m === s.alert.memberId)!.rise;
        assert.deepEqual(s.alert, { roomId: "K7QHMXA2", memberId: s.alert.memberId, roomName: state.meta.name, turn: model.gen, deadline: timers.now + TURN_DEADLINE_MS }, "4: the alert names the generation now");
        assert.equal(answers.get(s.alert.memberId), true, "5: only while the answer is yes");
        assert.ok(!model.seen.has(s.alert.memberId), "3: none after a seen turnSeen");
        assert.equal(closedAt, null, "6: nothing after close");
        const earlier = sent.filter((x) => x.alert.memberId === s.alert.memberId && x.gen === model.gen);
        if (earlier.length > 0) assert.ok(model.fell.get(s.alert.memberId), "2: a second alert in a generation only after the answer fell");
        model.fell.set(s.alert.memberId, false);
        sent.push({ ...s, rise, gen: model.gen });
      }
    }
    const before = sink.sent.length;
    timers.advance(until - timers.now);
    assert.equal(sink.sent.length, before, "1: no alert the model does not expect");
  };

  for (const a of acts) {
    if (a.k === "close") {
      watch.close();
      model.close();
      closedAt ??= timers.now;
    } else {
      pass(a.gap);
      if (a.k === "commit") {
        state = apply(state, a.edit);
        answers = answersFor(state);
        watch.commit(state);
        model.commit(state, timers.now);
        if (!same(markOf(state), marks.at(-1)!)) marks.push(markOf(state));
      } else if (a.k === "seen") {
        const current = model.mark;
        const mark =
          a.which === "current"
            ? current
            : a.which === "old"
              ? (marks.slice(0, -1).findLast((m) => m !== null) ?? { round: 1, entry: "e-gob" })
              : a.which === "unknown"
                ? { round: current?.round ?? 1, entry: "e-nobody" }
                : { round: (current?.round ?? 1) + 1, entry: current?.entry ?? "e-bree" };
        if (mark !== null) {
          watch.seen(a.m, mark);
          model.seenBy(a.m, mark);
        }
      }
    }
    for (const s of sent) {
      const wanted = !model.closed && s.gen === model.gen && model.yours.get(s.alert.memberId) === s.rise && !model.seen.has(s.alert.memberId);
      assert.equal(s.still(), wanted, "7: still() is true exactly while the alert is wanted");
    }
    assert.equal(watch.generation, model.gen, "4: the generation steps exactly when the mark changes");
  }
  pass(60_000);
}

test("random commits, turnSeen, time and close keep the watch's invariants", () => {
  fc.assert(fc.property(acts, run), { numRuns: 400 });
});

test("an alert queued for A, then the turn going B and A again, is dropped", () => {
  run([
    { k: "commit", gap: 0, edit: { k: "next" } },
    { k: "wait", gap: TURN_GRACE_MS },
    { k: "commit", gap: 0, edit: { k: "jump", at: 2 } },
    { k: "commit", gap: 0, edit: { k: "jump", at: 0 } },
    { k: "wait", gap: TURN_GRACE_MS },
  ]);
});
