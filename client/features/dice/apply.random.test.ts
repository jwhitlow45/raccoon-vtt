import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { createStore } from "zustand/vanilla";
import type { LogEntry, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { diceLine, room, token } from "#shared/testutil.ts";
import type { OnAnswer, OpAnswer } from "../../state/types.ts";
import { hpTargets, type HpTarget } from "../tokens/groupHp.ts";
import { applyEntry, editEntry, entryFor, fillByChip, hpDraftKey, keptDraft, pickEntryMode, startEntry, fillByUse, type HpEntryState, type HpPlace } from "../tokens/hpDraft.ts";
import { APPLY_BUSY, applyNow, offeredChips, pressChip, PRESS_AGAIN_MS, rollApplied, type Applies, type ApplyEnv } from "./apply.ts";
import { keyedChips } from "./hpChips.ts";
import { rollChip } from "./targets.ts";

/*
 * One roll lands on a creature once, whichever control sends it
 * (docs/design/design-v1-roll-clarity.md C8), through random orders of
 * everything a table can do with two rolls at random times: chips, a
 * toast's buttons, a token's window and panel entries and two groups'
 * entries, their answers taken, refused or lost, the connection dropped,
 * a blackout, an Undo, picks that change, and one of a roll's lines hidden
 * and shown again. The entry's steps and the presses are the ones the room
 * runs.
 *
 * The ledger here is the test's own. It never reads the roll's record. It
 * knows only what was sent, what came back and which words a press was
 * answered with, and from those says what the next press must do.
 */

const CREATURES = ["Ash", "Bree", "Cyra", "Dorn"] as const;
const holderOf = (name: string) => `token:${name}`;
/** The two rolls: three lines of one batch, each for another creature, and one bare line with no batch. Both are Pat's own. */
const LINES: Record<"triple" | "single", LogEntry[]> = {
  triple: [0, 1, 2].map((i) => diceLine(`9:${i}`, "t1", [{ formula: "1d6", faces: [i + 2], total: i + 2, label: "Scimitar damage, Slashing", type: "slashing" }], { by: "p1", batch: "b1" })),
  single: [diceLine("8:0", "t2", [{ formula: "1d8", faces: [5], total: 5, label: "Mace damage, Bludgeoning", type: "bludgeoning" }], { by: "p1" })],
};
const ROLLS = ["triple", "single"] as const;
type Roll = (typeof ROLLS)[number];

type Entry = { place: HpPlace; picks: string[]; state: HpEntryState; /** The roll that filled its amount, by the test's own account: nobody edited it since. */ from: Roll | null; /** Whom its last words covered while nothing was sent, and when they came. */ told: { covers: string[]; at: number } | null; quiet: number | null };
type Send = { roll: Roll | null; holder: string; group: number; state: OpAnswer | "waits"; answer: OnAnswer };

type Step = { do: (typeof DOES)[number]; a: number; b: number; wait: number };
/** "again" is another Apply on the entry last pressed, so words are often answered. */
const DOES = ["use", "use", "use", "use", "edit", "mode", "chip", "chip", "toast", "apply", "apply", "apply", "again", "again", "answer", "answer", "answer", "drop", "blackout", "undo", "picks", "hide"] as const;
const stepArb: fc.Arbitrary<Step> = fc.record({ do: fc.constantFrom(...DOES), a: fc.nat(1_000), b: fc.nat(1_000), wait: fc.constantFrom(0, 40, 150, 399, 400, 700, 2_000) });

function play(asPlayer: boolean, steps: readonly Step[]): void {
  const tokens = Object.fromEntries(CREATURES.map((name, i) => [name, token(name, { name, x: i, y: 0, disposition: "neutral" })]));
  const base = room({ tokens });
  const view: RoomState = { ...base, meta: { ...base.meta, settings: { ...base.meta.settings, playersApplyDamage: true } } };
  const you = asPlayer ? { role: "player" as const, memberId: "p1" } : { role: "dm" as const, memberId: "dm1" };
  let hidden = false;
  let now = 0;
  let group = 0;
  const marked = new Set<string>();
  const sends: Send[] = [];
  let source: Roll | null = null;
  let refuseQueue = false;
  const env: ApplyEnv = {
    room: () => ({ view, you }) as never,
    applies: createStore<Applies>(() => ({ rolls: {} })),
    markApplied: (ids) => ids.forEach((id) => marked.add(id)),
    actions: {
      newId: () => "g",
      dispatch: (op: ClientOp, opts?: { onAnswer?: OnAnswer }) => {
        assert.equal(op.t, "actor.hp");
        if (op.t !== "actor.hp") return null;
        const cites = op.roll === undefined ? null : ROLLS.find((r) => LINES[r].some((l) => l.id === op.roll))!;
        assert.equal(cites, source, "an amount from a roll cites it in the log, and a typed one cites nothing");
        if (refuseQueue) return null;
        sends.push({ roll: source, holder: holderOf((op.target as { tokenId: string }).tokenId), group, state: "waits", answer: opts?.onAnswer ?? (() => {}) });
        return sends.length;
      },
    },
  };
  const lines = (roll: Roll) => (hidden && roll === "triple" ? LINES.triple.slice(1) : LINES[roll]);
  const log = () => ROLLS.flatMap((r) => lines(r)).sort((x, y) => (x.id < y.id ? -1 : 1));
  const targetsOf = (picks: readonly string[]): HpTarget[] => hpTargets(picks.map((p) => view.tokens[p]!), { role: you.role, memberId: you.memberId, characters: {}, playersApplyDamage: true, labels: new Map() });
  const entry = (place: HpPlace, picks: string[]): Entry => ({ place, picks, state: startEntry(), from: null, told: null, quiet: null });
  const entries: [Entry, Entry, Entry, Entry] = [entry("bar", ["Ash"]), entry("panel", ["Ash"]), entry("bar", ["Ash", "Bree"]), entry("panel", ["Bree", "Cyra", "Dorn"])];
  const keyOf = (e: Entry) => hpDraftKey(e.place, targetsOf(e.picks));

  // ---- the ledger
  const credits = new Map<string, number>();
  const lost = new Set<string>();
  const chipQuiet = new Map<string, number>();
  const at = (roll: Roll, holder: string) => `${roll} ${holder}`;
  const of = (roll: Roll, holder: string) => sends.filter((s) => s.roll === roll && s.holder === holder);
  /** A change is on its way until every answer of its press is in. */
  const waits = (s: Send) => sends.some((x) => x.group === s.group && x.state === "waits");
  const going = (roll: Roll, holder: string) => of(roll, holder).some(waits);
  const landed = (roll: Roll, holder: string) => of(roll, holder).some((s) => s.state === "taken" && !waits(s));
  const free = (roll: Roll, holder: string) => !going(roll, holder) && !landed(roll, holder) && !lost.has(at(roll, holder));
  /** The press each roll's last chip sent with. */
  const chipOut = new Map<Roll, number>();
  const chipWaits = (roll: Roll) => sends.some((s) => s.group === chipOut.get(roll) && s.state === "waits");

  const settleGroup = (g: number) => {
    const its = sends.filter((s) => s.group === g);
    if (its.some((s) => s.state === "waits")) return;
    for (const s of its) {
      if (s.roll === null) continue;
      if (s.state === "taken") lost.delete(at(s.roll, s.holder));
      if (s.state === "unknown") lost.add(at(s.roll, s.holder));
    }
  };
  const bound = () => {
    for (const roll of ROLLS) {
      for (const name of CREATURES) {
        const holder = holderOf(name);
        const changes = of(roll, holder).filter((s) => s.state !== "refused").length;
        const said = credits.get(at(roll, holder)) ?? 0;
        assert.ok(changes <= 1 + said, `${roll} went to ${name} ${changes} times with ${said} presses that said so`);
      }
    }
  };
  /** Runs one press and returns the holders it sent to. */
  const pressed = (roll: Roll | null, act: () => void): string[] => {
    group++;
    source = roll;
    const from = sends.length;
    act();
    source = null;
    return sends.slice(from).map((s) => s.holder);
  };

  let last: Entry = entries[0];
  for (const step of steps) {
    now += step.wait;
    const e = step.do === "again" ? last : entries[step.a % entries.length]!;
    const roll = ROLLS[step.b % 2]!;
    if (step.do === "use") {
      const targets = targetsOf(e.picks);
      const offered = offeredChips(keyedChips(log(), you.memberId, "damage", { applied: marked, nameOf: () => "Pat" }), env.applies.getState().rolls, targets);
      for (const chip of offered) {
        const its = ROLLS.find((r) => lines(r).some((l) => l.id === chip.lineId))!;
        assert.ok(!CREATURES.some((c) => going(its, holderOf(c))), "Use is not offered while the roll waits on any creature");
        assert.ok(e.picks.some((p) => !landed(its, holderOf(p))), "nor once it landed on every creature the entry holds");
      }
      const chip = offered[step.b % Math.max(1, offered.length)];
      if (chip && e.state.mode === "damage") {
        e.state = fillByUse(e.state, chip, targets);
        e.from = ROLLS.find((r) => lines(r).some((l) => l.id === chip.lineId))!;
        e.told = e.quiet = null;
      }
    } else if (step.do === "edit") {
      e.state = editEntry(e.state, step.b % 4 === 0 ? "" : String(1 + (step.b % 9)));
      e.from = e.told = e.quiet = null;
    } else if (step.do === "mode") {
      e.state = pickEntryMode(e.state, step.b % 3 === 0 ? "heal" : "damage");
      e.from = e.told = e.quiet = null;
    } else if (step.do === "picks") {
      const g = entries[2 + (step.a % 2)]!;
      const name = CREATURES[step.b % CREATURES.length]!;
      const picks = g.picks.includes(name) ? g.picks.filter((p) => p !== name) : [...g.picks, name];
      if (picks.length === 0) continue;
      g.picks = picks;
      g.state = entryFor(g.state, keyOf(g));
      assert.equal(g.state.told, null, "the words go with a change of creatures");
      g.told = g.quiet = null;
    } else if (step.do === "blackout") {
      if (!asPlayer) continue;
      for (const each of entries) {
        each.state = startEntry(keptDraft(each.state));
        each.told = each.quiet = null;
      }
    } else if (step.do === "hide") {
      if (asPlayer) hidden = !hidden;
    } else if (step.do === "answer") {
      const out = sends.filter((s) => s.state === "waits");
      const s = out[step.a % Math.max(1, out.length)];
      if (!s) continue;
      s.state = (["taken", "taken", "refused", "unknown"] as const)[step.b % 4]!;
      s.answer(s.state, s.state === "refused" ? { code: "invalid", message: "no", text: "No." } : undefined);
      settleGroup(s.group);
    } else if (step.do === "chip" || step.do === "toast") {
      if (step.do === "toast" && asPlayer) continue;
      const name = CREATURES[step.a % CREATURES.length]!;
      const holder = holderOf(name);
      const chip = rollChip(lines(roll))!;
      const to = { tokenId: name, holder, name };
      const wasFree = free(roll, holder);
      const wasLost = !going(roll, holder) && !landed(roll, holder) && lost.has(at(roll, holder));
      const quiet = now - (chipQuiet.get(at(roll, holder)) ?? -Infinity) < PRESS_AGAIN_MS;
      const other = chipWaits(roll);
      let filled = false;
      let said: string | null | undefined;
      const went = pressed(roll, () => {
        if (step.do === "chip") {
          pressChip(env, chip, to, () => (filled = true), now);
          const record = rollApplied(env.applies, chip.roll!);
          said = record.again === undefined ? record.said : undefined;
        } else void applyNow(env, chip, to, now).then((words) => (said = words));
      });
      if (wasLost && !quiet && !(other && !asPlayer)) {
        assert.deepEqual([went, filled], [[], false], "a lost answer's words come before a second send");
        if (step.do === "chip") assert.equal(said, `This may have happened to ${name}. Check the log, then press again.`);
        lost.delete(at(roll, holder));
        credits.set(at(roll, holder), (credits.get(at(roll, holder)) ?? 0) + 1);
        chipQuiet.set(at(roll, holder), now);
      } else if (wasFree && !quiet && (asPlayer || !other)) {
        if (asPlayer) assert.ok(filled && went.length === 0, "a player's free chip fills their entry");
        else assert.deepEqual(went, [holder], "a free creature's chip always sends");
        if (!asPlayer) chipOut.set(roll, group);
        if (asPlayer) {
          // The press selects the creature alone, and its bar's entry takes the amount.
          const bar = entries[0];
          bar.picks = [name];
          bar.state = fillByChip(entryFor(bar.state, keyOf(bar)), chip, targetsOf(bar.picks));
          bar.from = roll;
          bar.told = bar.quiet = null;
        }
      } else assert.deepEqual([went, filled], [[], false], `${name}'s chip sent or filled though the roll landed, waits or was just told about`);
    } else if (step.do === "apply" || step.do === "again") {
      last = e;
      const targets = targetsOf(e.picks);
      const holders = e.picks.map(holderOf);
      const linked = e.from;
      const before = e.state;
      const quiet = e.quiet !== null && now - e.quiet < PRESS_AGAIN_MS;
      const go = e.told !== null;
      const expected = linked === null ? holders : go ? holders : holders.filter((h) => free(linked, h));
      refuseQueue = step.b % 13 === 0;
      const went = pressed(linked, () => {
        const next = applyEntry(e.state, { env, targets, access: "relative", key: keyOf(e), at: now });
        e.state = next.state;
      });
      const queue = refuseQueue;
      refuseQueue = false;
      if (quiet) {
        assert.deepEqual([went, e.state], [[], before], "a press just after the words is the same press");
        continue;
      }
      if (before.text === "" || !/^\d+$/.test(before.text)) {
        assert.deepEqual(went, []);
        e.told = null;
        e.quiet = null;
        continue;
      }
      assert.deepEqual([...went].sort(), queue ? [] : [...expected].sort(), linked === null ? "a typed amount always sends" : go ? "a go-ahead sends to whom the words covered" : "a linked Apply sends to every free creature and to no other");
      e.told = e.quiet = null;
      const kept = linked === null || go ? [] : holders.filter((h) => !expected.includes(h));
      if (kept.length === 0) {
        assert.deepEqual([e.state.text, e.state.told], ["", null]);
        e.from = null;
        continue;
      }
      const words = e.state.told!.words;
      const names = kept.map((h) => h.slice("token:".length));
      if (!/of these creatures/.test(words)) for (const name of CREATURES) assert.equal(words.includes(name), names.includes(name), `${words} names exactly whom it did not send to`);
      e.quiet = now;
      if (expected.length === 0) {
        assert.match(words, /Press Apply again to send it anyway\.$/);
        assert.deepEqual([e.state.text, e.state.chip], [before.text, before.chip], "the amount and its link stay for the next press");
        e.told = { covers: kept, at: now };
        for (const h of kept) credits.set(at(linked!, h), (credits.get(at(linked!, h)) ?? 0) + 1);
      } else {
        assert.match(words, /Sent to the others only\.$/);
        assert.equal(e.state.text, "");
        e.from = null;
      }
    }
    // Neither a dropped connection, whose changes go out again, nor an Undo, which the roll's record knows nothing of, changes anything here.
    bound();
  }
  assert.ok(APPLY_BUSY.length > 0);
}

test("no roll changes one creature's HP twice without a press that said so, and nothing else is held back", () => {
  for (const asPlayer of [false, true]) {
    fc.assert(fc.property(fc.array(stepArb, { minLength: 1, maxLength: 60, size: "max" }), (steps) => play(asPlayer, steps)), { numRuns: 2_500 });
  }
});
