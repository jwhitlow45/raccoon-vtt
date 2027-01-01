import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ATTACK_TOO_OLD, CRITICAL_SPENT } from "./criticals.ts";
import { damage, DiceTable, diceOn, type Asked } from "./criticalsTestutil.ts";
import type { LogEntry, RoomState, Viewer } from "./model.ts";
import { oneRollTable } from "./oneRollTestutil.ts";
import { hashValue, projectState } from "./project.ts";
import { PREVIEW_IDS, type Op } from "./protocol.ts";
import { DM, P1, P2, pick, rng } from "./testutil.ts";

/**
 * Who learns that an attack hit critically, and whose it was
 * (docs/design/design-v1-one-roll-once.md 14), over the real projection:
 * random rooms, each against one that differs in one or two rolls or
 * creatures its player may not read. Two rooms in which Morgan's player
 * reads the same without the new mark and sent the same must read the same
 * with it, and every damage roll they could send next, on every line of the
 * log, read or not, must hear the same in both.
 */

const ROOMS = Number(process.env.ONE_ROLL_ROOMS ?? 1200);
const STEPS = 12;
const WHO = [DM, P1, P2];
/** Whom each may roll for: the DM for hidden creatures too, and g1 is both players', hidden from everybody else while it is hidden. */
const FOR: Record<string, readonly (string | null)[]> = { dm1: [null, "sk1", "shadow", "morgan", "g1"], p1: [null, "morgan", "g1"], p2: [null, "thistle", "g1"] };

type Step =
  | { t: "attack"; who: Viewer; to: "all" | "dm"; on: string | null; face: number }
  /** `of` is the step of the attack it names, or null for none. */
  | { t: "damage"; who: Viewer; to: "all" | "dm"; on: string | null; of: number | null }
  | { t: "see"; id: string; visibility: "all" | "dm" }
  | { t: "quiet" };

/** An attack made before step `at`, mostly one of their own. */
function attackBefore(r: () => number, steps: readonly Step[], at: number, who: Viewer): number | null {
  const made = steps.slice(0, at).flatMap((s, i) => (s.t === "attack" ? [i] : []));
  const own = made.filter((i) => (steps[i] as { who: Viewer }).who === who);
  const from = own.length > 0 && r() < 0.7 ? own : made;
  return from.length > 0 ? pick(r, from) : null;
}

function randomStep(r: () => number, steps: readonly Step[], at: number): Step {
  const x = r();
  const who = pick(r, WHO);
  const to = pick(r, ["all", "all", "dm"] as const);
  const on = pick(r, FOR[who.memberId]!);
  if (at === 0 || x < 0.35) return { t: "attack", who, to, on, face: r() < 0.8 ? 20 : 10 };
  if (x < 0.85) return { t: "damage", who, to, on, of: r() < 0.9 ? attackBefore(r, steps, at, who) : null };
  return x < 0.96 ? { t: "see", id: pick(r, ["sk1", "g1", "thistle"]), visibility: pick(r, ["all", "dm"] as const) } : { t: "quiet" };
}

/** What Morgan's player read after each step, with the mark and without, and what they heard. */
type Sim = { steps: Step[]; state: RoomState; sent: string; plain: string; full: string; answers: string; taken: { dm: number; players: number } };

function plainLine(line: LogEntry): LogEntry {
  const data = diceOn(line);
  if (!data) return line;
  const { spent: _spent, ...rest } = data;
  return { ...line, data: rest };
}

function play(steps: Step[]): Sim {
  const state = oneRollTable();
  state.tokens.g1 = { ...state.tokens.g1!, ownerIds: ["p1", "p2"] };
  const t = new DiceTable(state);
  const out = { sent: [] as string[], plain: [] as string[], full: [] as string[], answers: [] as string[] };
  const taken = { dm: 0, players: 0 };
  const batches = new Map<number, string>();
  let note = 0;
  // A change no player reads, so a room whose step differs still takes as many numbers.
  const quiet = () => void t.apply({ t: "token.update", tokenId: "shadow", patch: { notes: `n${note++}` } } as Op);
  /** The attack's line in the log of whoever names it, by its roll, or a line nobody has. */
  const named = (who: Viewer, of: number) => t.log(who).find((l) => diceOn(l)?.batch === (batches.get(of) ?? "none") && diceOn(l)!.rolls.length > 0)?.id ?? "9999:0";
  steps.forEach((step, i) => {
    if (step.t === "attack" || step.t === "damage") {
      const creature = step.on === null ? {} : { creature: { tokenId: step.on } };
      const spends = step.t === "damage" && step.of !== null ? named(step.who, step.of) : undefined;
      const asked: Asked = step.t === "attack"
        ? { tag: `step-${i}`, to: step.to, rolls: [{ formula: "1d20+5", ...creature }] }
        : damage(spends, { tag: `step-${i}`, to: step.to, rolls: [{ formula: "1d8", critical: true, ...creature }] });
      const said = t.hears(step.who, asked);
      if (step.who === P1) out.sent.push(`${i} ${JSON.stringify(asked)}`), out.answers.push(said);
      if (said !== "taken") quiet();
      else {
        const attack = spends === undefined ? undefined : diceOn(t.line(spends))!.batch!;
        const before = t.state.log.filter((l) => l.copyOf === undefined && attack !== undefined && diceOn(l)?.spent === attack);
        if (step.who === DM) assert.deepEqual(before, [], "a DM is told of every one, and spends none twice");
        else assert.equal(before.some((l) => diceOn(l)!.by === step.who.memberId), false, "a player spends none of theirs twice");
        if (attack !== undefined) taken[step.who === DM ? "dm" : "players"]++;
        const line = t.dice(step.who, asked, step.t === "attack" ? step.face : 4);
        assert.equal(diceOn(t.line(line))!.spent, attack);
        batches.set(i, diceOn(t.line(line))!.batch!);
      }
    } else if (step.t === "see") t.apply({ t: "token.update", tokenId: step.id, patch: { visibility: step.visibility } } as Op);
    else quiet();
    const view = projectState(t.state, P1, { sceneId: "s1" });
    out.full.push(hashValue(view));
    out.plain.push(hashValue({ ...view, log: view.log.map(plainLine) }));
  });
  // Every line an op of the room can have written, by its number, so one the player does not read is tried too.
  const ids = Array.from({ length: t.seq }, (_, n) => [0, 1, 2].map((index) => `${n}:${index}`)).flat();
  for (const id of ids) for (const on of FOR.p1!) out.answers.push(t.hears(P1, damage(id, { tag: "next", rolls: [{ formula: "1d8", ...(on === null ? {} : { creature: { tokenId: on } }) }] })));
  return { steps, state: t.state, sent: out.sent.join("|"), plain: out.plain.join("|"), full: out.full.join("|"), answers: out.answers.join("|"), taken };
}

/** The same room with one or two steps of somebody else's changed. */
function twin(r: () => number, steps: readonly Step[]): Step[] {
  const out = [...steps];
  for (let n = r() < 0.6 ? 1 : 2; n > 0; n--) {
    const i = Math.floor(r() * out.length);
    const step = out[i]!;
    if (step.t === "damage" && step.who !== P1) out[i] = { ...step, of: r() < 0.6 ? attackBefore(r, steps, i, step.who) : null };
    else if (step.t === "attack" && step.who !== P1) out[i] = { ...step, face: step.face === 20 ? 10 : 20 };
    else if (step.t !== "attack" && step.t !== "damage") out[i] = r() < 0.5 ? { t: "quiet" } : { t: "see", id: pick(r, ["sk1", "g1", "thistle"]), visibility: pick(r, ["all", "dm"] as const) };
  }
  return out;
}

const say = (steps: readonly Step[]) => steps.map((s, i) => `${i}: ${JSON.stringify(s)}`).join("\n");

describe("which attack a damage roll spent tells a player nothing of what they do not read", () => {
  const r = rng(790914);
  const rooms: Sim[] = [];
  const twins: [Sim, Sim][] = [];
  for (let i = 0; i < ROOMS; i++) {
    const steps: Step[] = [];
    while (steps.length < STEPS) steps.push(randomStep(r, steps, steps.length));
    const a = play(steps);
    const b = play(twin(r, a.steps));
    rooms.push(a, b);
    if (JSON.stringify(a.steps) !== JSON.stringify(b.steps) && a.plain === b.plain && a.sent === b.sent) twins.push([a, b]);
  }

  test("two rooms read and played alike are told alike after every step, and every damage roll hears the same in both", () => {
    for (const [a, b] of twins) {
      assert.equal(a.full === b.full, true, `${say(a.steps)}\n\n${say(b.steps)}`);
      assert.equal(a.answers, b.answers, `${say(a.steps)}\n\n${say(b.steps)}`);
    }
    const spentApart = twins.filter(([a, b]) => JSON.stringify(a.state.log.map((l) => diceOn(l)?.spent)) !== JSON.stringify(b.state.log.map((l) => diceOn(l)?.spent)));
    assert.ok(twins.length > ROOMS / 8, `${twins.length} twins`);
    assert.ok(spentApart.length > ROOMS / 40, `${spentApart.length} twins apart in what somebody else spent`);
    for (const words of ["taken", CRITICAL_SPENT, ATTACK_TOO_OLD]) assert.ok(twins.filter(([a]) => a.answers.includes(words)).length > ROOMS / 20, words);
  });

  test("the mark stands on a player's own lines alone, on a DM's wherever it was stored, and nobody off the roster reads any", () => {
    let told = 0;
    let withheld = 0;
    for (const { state } of rooms) {
      for (const who of [P1, P2]) {
        for (const line of projectState(state, who, { sceneId: "s1" }).log) {
          const stored = diceOn(state.log.find((l) => l.id === line.id))?.spent;
          const data = diceOn(line);
          assert.equal(data?.spent, data?.by === who.memberId ? stored : undefined);
          if (data?.spent !== undefined) told++;
          else if (stored !== undefined) withheld++;
        }
      }
      const shown = new Map(projectState(state, DM, { sceneId: "s1" }).log.map((l) => [l.id, diceOn(l)?.spent]));
      for (const line of state.log) if (line.copyOf === undefined) assert.equal(shown.get(line.id), diceOn(line)?.spent);
      for (const memberId of ["display:abcdefghijkl", ...Object.values(PREVIEW_IDS)]) assert.deepEqual(projectState(state, { memberId, role: "player" }, { sceneId: "s1" }).log, []);
    }
    assert.ok(told > ROOMS / 2 && withheld > ROOMS / 2, `${told} told, ${withheld} withheld`);
    assert.ok(rooms.some((s) => s.taken.dm > 0) && rooms.some((s) => s.taken.players > 1));
  });
});
