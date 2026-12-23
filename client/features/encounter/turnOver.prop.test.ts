import assert from "node:assert/strict";
import { test } from "node:test";
import { FanoutTable } from "#server/rooms/fanoutTesting.ts";
import type { UndoTable } from "#server/rooms/undoTesting.ts";
import type { RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { chance, character, DM, entry, int, P1, pick, rng, room, token } from "#shared/testutil.ts";
import { turnOp } from "./logic.ts";
import { Page } from "./turnOver.testutil.ts";

/*
 * "Morgan's turn is over." through random fights. P1 plays Morgan and an
 * owl, P2 plays Wren, and the DM two goblins and a lair. After every step:
 *
 * - P1 was told once of a turn that left a row of theirs still in their
 *   copy, other than by a Previous, and of nothing else.
 * - The notice names that row, by its creature's name.
 * - No notice stands that says the acting row's turn is over.
 * - The DM's page was told nothing.
 * - A twin room, where a goblin is hidden from players and nothing else
 *   differs, told P1 the same.
 */

const NAMES: Record<string, string> = { "e-mor": "Morgan", "e-owl": "Owl", "e-wre": "Wren", "e-g1": "Goblin", "e-g2": "Goblin Boss", "e-lair": "Lair" };
const OWN = new Set(["e-mor", "e-owl"]);
const TOKENS: Record<string, string> = { "e-mor": "mor", "e-owl": "owl", "e-wre": "wre", "e-g1": "g1", "e-g2": "g2" };
/** The goblin the twin room hides. No step shows or hides it or its row, which a fight hides by itself as it adds a hidden creature. */
const TWIN = "g1";

const said = (entryId: string) => `${NAMES[entryId]}'s turn is over.`;

function start(r: () => number): RoomState {
  const state = room();
  state.meta.settings.revealHiddenOnTurn = false;
  state.characters.morgan = character("morgan", { name: "Morgan", ownerIds: ["p1"] });
  state.characters.wren = character("wren", { name: "Wren", ownerIds: ["p2"] });
  state.tokens.mor = token("mor", { name: "Morgan", kind: "pc", disposition: "ally", actor: { ref: "morgan" }, x: 3, y: 3 });
  state.tokens.owl = token("owl", { name: "Owl", kind: "npc", disposition: "ally", ownerIds: ["p1"], x: 3, y: 4 });
  state.tokens.wre = token("wre", { name: "Wren", kind: "pc", disposition: "ally", actor: { ref: "wren" }, x: 4, y: 3 });
  state.tokens.g1 = token("g1", { name: "Goblin", x: 6, y: 3 });
  state.tokens.g2 = token("g2", { name: "Goblin Boss", x: 7, y: 3 });
  const ids = Object.keys(NAMES).filter((id) => id === "e-mor" || chance(r, 0.7));
  state.encounter = { rev: 0, round: 1, activeEntryId: null, entries: ids.map((id, i) => entryOf(id, int(r, 1, 20), i)) };
  return state;
}

const entryOf = (id: string, value: number, tieOrder: number) => entry(id, { ...(TOKENS[id] ? { tokenId: TOKENS[id] } : { label: "Lair" }), value, tieOrder });

function twinOf(state: RoomState): RoomState {
  const twin = structuredClone(state);
  twin.tokens[TWIN]!.visibility = "dm";
  return twin;
}

const shownRows = (state: RoomState): Set<string> => new Set((projectState(state, P1, { sceneId: "s1" }).encounter?.entries ?? []).map((e) => e.id));

type Step =
  | { kind: "ops"; what: string; run: ((t: UndoTable) => string)[] }
  | { kind: "end turn"; what: string; late: boolean }
  | { kind: "snapshot"; what: string };

function stepOf(r: () => number, state: RoomState): Step {
  const dm = (what: string, ...ops: ClientOp[]): Step => ({ kind: "ops", what, run: ops.map((op) => (t: UndoTable) => t.play(DM, op)) });
  const encounter = state.encounter;
  if (state.meta.view.blackout && chance(r, 0.4)) return dm("lights", { t: "view.blackout", blackout: false });
  if (!encounter) return dm("start", { t: "encounter.start", entries: Object.keys(NAMES).filter(() => chance(r, 0.8)).map((id) => ({ id, ...(TOKENS[id] ? { tokenId: TOKENS[id] } : { label: "Lair" }), value: int(r, 1, 20) })) });
  const x = r();
  if (x < 0.34) return dm("next", { t: "encounter.next" });
  if (x < 0.46) return dm("previous", { t: "encounter.prev" });
  if (x < 0.6) return { kind: "end turn", what: "end turn", late: chance(r, 0.4) };
  if (x < 0.68) return { kind: "ops", what: "undo", run: [(t) => t.undo(DM)] };
  if (x < 0.71) return { kind: "ops", what: "redo", run: [(t) => t.redo(DM)] };
  if (x < 0.77) {
    // Several presses in one message, with one Previous at most and no Undo: a turn put back by a second may have no line, and its end goes unsaid (turnOver.ts).
    const presses = Array.from({ length: int(r, 2, 4) }, (): ClientOp => ({ t: "encounter.next" }));
    if (chance(r, 0.8)) presses[int(r, 0, presses.length - 1)] = { t: "encounter.prev" };
    return dm("batch", ...presses);
  }
  if (x < 0.8) return { kind: "snapshot", what: "snapshot" };
  if (x < 0.82) return dm("blackout", { t: "view.blackout", blackout: true });
  if (x < 0.83) return dm("end", { t: "encounter.end" });
  const row = encounter.entries.length > 0 ? pick(r, encounter.entries) : undefined;
  const active = encounter.activeEntryId ?? row?.id;
  if (x < 0.87) {
    const gone = chance(r, 0.4) ? active : row?.id;
    if (gone !== undefined) return dm("remove", { t: "encounter.remove", entryIds: [gone] });
  }
  if (x < 0.91) {
    const missing = Object.keys(NAMES).filter((id) => !encounter.entries.some((e) => e.id === id));
    if (missing.length > 0) {
      const id = pick(r, missing);
      return dm("add", { t: "encounter.add", entries: [{ id, ...(TOKENS[id] ? { tokenId: TOKENS[id] } : { label: "Lair" }), value: int(r, 1, 20) }] });
    }
  }
  if (x < 0.94 && row) {
    const id = chance(r, 0.4) && active !== undefined ? active : row.id;
    if (TOKENS[id] !== TWIN) return dm("hide row", { t: "encounter.update", entryId: id, patch: { hidden: !encounter.entries.find((e) => e.id === id)!.hidden } });
  }
  if (x < 0.97) {
    const id = pick(r, ["mor", "owl", "wre", "g2"]);
    return dm("hide token", { t: "token.update", tokenId: id, patch: { visibility: state.tokens[id]!.visibility === "dm" ? "all" : "dm" } });
  }
  if (x < 0.985) return dm("fog", state.scenes.s1!.fogEnabled ? { t: "scene.update", sceneId: "s1", patch: { fogEnabled: false } } : { t: "scene.update", sceneId: "s1", patch: { fogEnabled: true } });
  return row ? dm("value", { t: "encounter.setValue", entryId: row.id, value: int(r, 1, 20) }) : dm("next", { t: "encounter.next" });
}

/** A room with P1's page and the DM's, and what P1 should have been told of the step just run, worked out from the server's states alone. */
class Told {
  readonly pat = new Page(P1);
  readonly dm = new Page(DM);
  readonly table: FanoutTable;
  #late: ClientOp | null = null;

  constructor(state: RoomState) {
    this.table = new FanoutTable(state, [this.pat, this.dm]);
  }

  run(step: Step): { answers: string[]; expected: string[]; departed: boolean } {
    const before = this.table.state;
    const rows = shownRows(before);
    const acting = before.encounter?.activeEntryId ?? null;
    if (step.kind === "snapshot") {
      this.table.connect(this.pat);
      return { answers: [], expected: [], departed: false };
    }
    // The last press that took the turn from the row, if it was a Previous.
    let back = false;
    const watched = (run: (t: UndoTable) => string) => (t: UndoTable) => {
      const from = t.state.encounter?.activeEntryId ?? null;
      const answer = run(t);
      if (from === acting && (t.state.encounter?.activeEntryId ?? null) !== acting) back = t.last?.op.t === "encounter.prev";
      return answer;
    };
    let answers: string[];
    if (step.kind === "end turn") {
      const press = turnOp("encounter.next", this.pat.room.store.getState());
      const op = step.late && this.#late ? this.#late : press;
      this.#late = press;
      answers = this.table.batch(watched((t) => t.play(P1, op)));
    } else answers = this.table.batch(...step.run.map(watched));
    const { state } = this.table;
    const departed = acting !== null && OWN.has(acting) && rows.has(acting) && state.encounter?.activeEntryId !== acting;
    const told = departed && !back && shownRows(state).has(acting);
    return { answers, expected: told ? [said(acting)] : [], departed };
  }
}

test("random fights: one notice for each turn of the player's that ends, none otherwise, none false, and the same when the next creature is hidden", () => {
  const covered = new Map<string, number>();
  const count = (what: string) => covered.set(what, (covered.get(what) ?? 0) + 1);
  const seeds = Number(process.env.TURN_OVER_SEEDS ?? 40);
  for (let seed = 1; seed <= seeds; seed++) {
    const r = rng(seed);
    const state = start(r);
    const one = new Told(state);
    const twin = new Told(twinOf(state));
    for (let i = 0; i < 60; i++) {
      const step = stepOf(r, one.table.state);
      const where = `seed ${seed}, step ${i}, ${step.what}`;
      for (const told of [one, twin]) told.pat.notices = [];
      const actingBefore = one.table.state.encounter?.activeEntryId ?? null;
      const { expected, departed, answers } = one.run(step);
      const other = twin.run(step);
      assert.deepEqual(one.pat.notices, expected, where);
      assert.deepEqual(twin.pat.notices, other.expected, `${where}, the twin`);
      assert.deepEqual(twin.pat.notices, one.pat.notices, `${where}, the rooms differ`);
      assert.equal(twin.table.state.encounter?.activeEntryId, one.table.state.encounter?.activeEntryId, `${where}, the fights part`);
      for (const { pat, dm } of [one, twin]) {
        assert.deepEqual(dm.notices, [], where);
        if (pat.acting !== null) assert.ok(!pat.standing.includes(said(pat.acting)), `${where}: ${NAMES[pat.acting]} acts, and a notice says otherwise`);
      }
      if (departed) count(`${expected.length > 0 ? "told" : "silent"} ${step.what}`);
      if (expected.length > 0 && one.pat.acting !== null && twin.pat.acting === null) count("told, seen in one room alone");
      if (step.kind === "end turn" && step.late && answers[0] === "ok" && one.table.state.encounter?.activeEntryId === actingBefore) count("late end turn");
      if (step.kind === "snapshot") count("snapshot");
    }
  }
  for (const what of ["told next", "told end turn", "told undo", "told batch", "told, seen in one room alone", "silent previous", "silent batch", "silent remove", "silent end", "late end turn", "snapshot"]) assert.ok((covered.get(what) ?? 0) > 0, `no ${what} in ${JSON.stringify([...covered])}`);
});
