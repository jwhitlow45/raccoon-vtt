import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "../model.ts";
import { projectState } from "../project.ts";
import type { Op } from "../protocol.ts";
import { applyOp, type Applied } from "../reducer.ts";
import { character, DM, env, P1, room, token } from "../testutil.ts";

/** A hidden row shows as its first turn begins, however that turn begins, and at no other (docs/design/design-v1-one-roll-once.md 5.2). */

class Fight {
  state: RoomState;
  seq = 0;
  constructor(over: { reveal?: boolean } = {}) {
    this.state = room({
      characters: { bree: character("bree", { name: "Bree", ownerIds: ["p1"] }) },
      tokens: {
        g1: token("g1", { x: 2, y: 2 }),
        shadow: token("shadow", { name: "Shadow", x: 4, y: 4, visibility: "dm" }),
        g3: token("g3", { x: 6, y: 2 }),
        bree: token("bree", { kind: "pc", x: 8, y: 2, ownerIds: ["p1"], actor: { ref: "bree" } }),
        owl: token("owl", { name: "Owl", x: 9, y: 2, ownerIds: ["p1"], companion: { of: "bree", turn: "own" } }),
      },
    });
    this.state.meta.settings = { ...this.state.meta.settings, revealHiddenOnTurn: over.reveal ?? true };
    const row = (id: string, tokenId: string, value: number, hidden = false) => ({ id, tokenId, value, hidden });
    this.do({ t: "encounter.start", entries: [row("e1", "g1", 20), row("e2", "shadow", 15, true), row("e3", "g3", 10)] });
  }
  do(op: object): Applied {
    const r = applyOp(this.state, op as Op, DM, env(++this.seq));
    assert.ok(r.ok, r.ok ? "" : r.message);
    this.state = r.state;
    return r;
  }
  next = () => this.do({ t: "encounter.next" });
  hide = (entryId: string, hidden = true) => this.do({ t: "encounter.update", entryId, patch: { hidden } });
  /** Whose turn it is, whether its row is hidden, and its creature's visibility. */
  now(): [string, boolean, string] {
    const { activeEntryId, entries } = this.state.encounter!;
    const row = entries.find((e) => e.id === activeEntryId)!;
    return [row.id, row.hidden, this.state.tokens[row.tokenId!]!.visibility];
  }
  /** The rows a player's tracker shows. */
  rows = () => projectState(this.state, P1, { sceneId: "s1" }).encounter?.entries.map((e) => e.id);
}

describe("a hidden row at its first turn", () => {
  test("shows with Next, hides again with Previous, and shows at the next Next", () => {
    const f = new Fight();
    f.next();
    assert.deepEqual(f.rows(), ["e1", "e3"]);
    f.next();
    assert.deepEqual([f.now(), f.rows()], [["e2", false, "all"], ["e1", "e2", "e3"]]);
    f.do({ t: "encounter.prev" });
    assert.deepEqual([f.state.encounter!.entries.find((e) => e.id === "e2")!.hidden, f.state.tokens.shadow!.visibility], [true, "dm"]);
    f.next();
    assert.deepEqual(f.now(), ["e2", false, "all"]);
  });

  test("shows where a removal, a deleted creature or a dismissed companion passes the turn on, its line reaches players, and that op's Undo hides it", () => {
    const ways: [string, (f: Fight) => void, object][] = [
      ["a removal", (f) => f.next(), { t: "encounter.remove", entryIds: ["e1"] }],
      ["a deleted creature", (f) => f.next(), { t: "token.delete", tokenId: "g1" }],
      ["a dismissed companion", (f) => { f.do({ t: "encounter.add", entries: [{ id: "e0", tokenId: "owl", value: 17 }] }); f.next(); f.next(); }, { t: "token.delete", tokenId: "owl" }],
    ];
    for (const [name, before, op] of ways) {
      const f = new Fight();
      before(f);
      const held = f.state;
      const passed = f.do(op);
      assert.deepEqual(f.now(), ["e2", false, "all"], name);
      assert.ok(f.state.encounter!.entries.find((e) => e.id === "e2")!.hadTurn, name);
      assert.ok(projectState(f.state, P1, { sceneId: "s1" }).log.some((l) => l.data?.type === "turn" && l.data.entryId === "e2"), `${name}: the turn's line`);
      assert.equal(f.state.encounter!.turnStart?.seen, true, `${name}: its spot`);
      f.do({ t: "sys.restore", entries: passed.inverse, from: "undo" });
      assert.deepEqual([f.state.encounter!.activeEntryId, f.state.encounter!.entries.find((e) => e.id === "e2")!.hidden, f.state.tokens.shadow!.visibility], [held.encounter!.activeEntryId, true, "dm"], `${name}: undone`);
    }
  });

  test("stays hidden at each while the setting is off", () => {
    for (const op of [{ t: "encounter.next" }, { t: "encounter.remove", entryIds: ["e1"] }]) {
      const f = new Fight({ reveal: false });
      f.next();
      f.do(op);
      assert.deepEqual(f.now(), ["e2", true, "dm"]);
    }
  });
});

describe("a row hidden by hand after its first turn", () => {
  test("stays hidden at every later turn, by Next and by a removal, with its creature as the DM hid it", () => {
    for (const op of [{ t: "encounter.next" }, { t: "encounter.remove", entryIds: ["e1"] }]) {
      const f = new Fight();
      for (let i = 0; i < 3; i++) f.next();
      f.hide("e2");
      f.do({ t: "token.update", tokenId: "shadow", patch: { visibility: "dm" } });
      f.next();
      assert.equal(f.now()[0], "e1");
      f.do(op);
      assert.deepEqual(f.now(), ["e2", true, "dm"], op.t);
      assert.deepEqual(f.rows()?.includes("e2"), false);
    }
  });

  test("a removal that leaves the turn where it is begins none, for a fight from before rows kept their first turn too", () => {
    const f = new Fight();
    f.next();
    f.next();
    f.hide("e2");
    f.do({ t: "token.update", tokenId: "shadow", patch: { visibility: "dm" } });
    const encounter = f.state.encounter!;
    f.state = { ...f.state, encounter: { ...encounter, entries: encounter.entries.map(({ hadTurn: _had, ...row }) => row) } };
    f.do({ t: "encounter.remove", entryIds: ["e3"] });
    assert.deepEqual(f.now(), ["e2", true, "dm"]);
  });

  test("a row the party saw from the start, hidden after its turn, stays hidden too, and shows once the DM shows it", () => {
    const f = new Fight();
    f.next();
    f.next();
    f.hide("e1");
    f.next();
    f.next();
    assert.deepEqual(f.now(), ["e1", true, "all"]);
    f.hide("e1", false);
    assert.ok(f.rows()?.includes("e1"));
  });
});
