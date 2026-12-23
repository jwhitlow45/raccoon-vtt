import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Op, OpOf } from "../protocol.ts";
import type { Character, RoomState, Viewer } from "../model.ts";
import { applyOp } from "../reducer.ts";
import { actor, apply, character, DM, env, P1, room, token } from "../testutil.ts";

type Patch = OpOf<"character.update">["patch"];

const update = (patch: Patch, characterId = "thorn"): Op => ({ t: "character.update", characterId, patch });

function table(over: Partial<Character> = {}): RoomState {
  const state = room({ characters: { thorn: character("thorn", { ownerIds: [], ...over }) } });
  state.tokens.pc = token("pc", { kind: "pc", actor: { ref: "thorn" } });
  return state;
}

function run(state: RoomState, op: Op, who: Viewer = DM, opVersion?: number) {
  const r = applyOp(state, op, who, { ...env(1), ...(opVersion !== undefined ? { opVersion } : {}) });
  assert.ok(r.ok, r.ok ? "" : r.message);
  return r;
}

describe("the party mark in the reducer (docs/design/design-v1-prepared-party.md 5)", () => {
  test("a new character is stored with it when made in the party, and without the field otherwise", () => {
    const create = (over: { party?: true; ownerIds?: string[] }): Op => ({ t: "character.create", character: { id: "bree", name: "Bree", size: "medium", ownerIds: [], actor: actor(), ...over } });
    assert.equal(apply(table(), create({ party: true })).characters.bree!.party, true);
    assert.equal(apply(table(), create({ party: true, ownerIds: ["p1"] })).characters.bree!.party, true, "with a player from the start too");
    assert.equal("party" in apply(table(), create({})).characters.bree!, false);
  });

  test("true sets it, false removes the field, and undo puts back what was there", () => {
    const marked = run(table(), update({ party: true }));
    assert.equal(marked.state.characters.thorn!.party, true);
    const taken = run(marked.state, update({ party: false }));
    assert.equal("party" in taken.state.characters.thorn!, false, "stored as none, never as false");
    const back = run(taken.state, { t: "sys.restore", from: "undo", entries: taken.inverse! });
    assert.equal(back.state.characters.thorn!.party, true);
    const undone = run(marked.state, { t: "sys.restore", from: "undo", entries: marked.inverse! });
    assert.equal("party" in undone.state.characters.thorn!, false);
  });

  // Every field of a patch but the mark, so one added later is held to the rule too.
  const others = {
    name: "Thornwood", size: "small", ownerIds: ["p1"], defaultImage: { icon: "lorc/wolf-head", color: "#336699" }, actor: { ac: 19 }, level: 6,
    stats: { evasion: true }, knownForms: ["wolf"], ddbSync: null, resources: [], classes: [{ id: "wizard", level: 5 }], spent: {},
  } satisfies Record<Exclude<keyof Patch, "party">, unknown>;
  for (const [field, value] of Object.entries(others)) {
    test(`an edit of ${field} alone keeps the mark, live and on replay`, () => {
      const op = update({ [field]: value } as Patch);
      for (const opVersion of [undefined, 73]) assert.equal(run(table({ party: true }), op, DM, opVersion).state.characters.thorn!.party, true);
      assert.equal("party" in run(table(), op).state.characters.thorn!, false, "and gives none");
    });
  }

  test("an edit by its own player keeps it", () => {
    assert.equal(run(table({ party: true, ownerIds: ["p1"] }), update({ name: "Thornwood" }), P1).state.characters.thorn!.party, true);
  });

  test("a player taking the character, leaving it or leaving the room keeps it", () => {
    let state = apply(table({ party: true }), update({ ownerIds: ["p1"] }), DM, 1);
    assert.equal(state.characters.thorn!.party, true);
    const unassigned = apply(state, update({ ownerIds: [] }), DM, 2);
    assert.equal(unassigned.characters.thorn!.party, true);
    state = apply(state, { t: "sys.memberRemove", memberId: "p1" }, { memberId: "server", role: "dm" }, 2);
    assert.deepEqual(state.characters.thorn!.ownerIds, []);
    assert.equal(state.characters.thorn!.party, true);
  });

  test("a change of the mark re-projects the whole room, its undo too, and a rename does not", () => {
    const marked = run(table(), update({ party: true }));
    assert.equal(marked.global, true);
    assert.equal(run(marked.state, update({ party: false })).global, true);
    assert.equal(run(marked.state, { t: "sys.restore", from: "undo", entries: marked.inverse! }).global, true);
    assert.equal(run(marked.state, update({ name: "Thornwood" })).global, false);
    assert.equal(run(marked.state, update({ party: true })).global, false, "a mark that was there changes nothing");
  });
});
