import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState, Viewer } from "./model.ts";
import { canApply } from "./permissions.ts";
import type { Op } from "./protocol.ts";
import { actor, character, DM, P1, P2, room } from "./testutil.ts";

const WORDS = "Only the DM puts a character in the party.";
const deps = { canUseAsset: () => false };

function table(marked = false): RoomState {
  const state = room({ characters: { thorn: character("thorn", { ownerIds: [] }), wren: character("wren", { ownerIds: ["p1"], ...(marked ? { party: true } : {}) }) } });
  state.meta.settings.playersCreateCharacters = true;
  return state;
}

const answer = (op: Op, who: Viewer, state = table()) => {
  const r = canApply(op, who, state, deps);
  return r.ok ? "ok" : r.message;
};
const mark = (characterId: string, party: boolean): Op => ({ t: "character.update", characterId, patch: { party } });
const create = (over: { party?: true; ownerIds?: string[] } = {}): Op => ({ t: "character.create", character: { id: "new", name: "Bree", size: "medium", ownerIds: ["p1"], actor: actor({ dmNotes: "" }), ...over } });

describe("who sets the party mark (docs/design/design-v1-prepared-party.md 5)", () => {
  test("the DM, on any character, played or not, and on a new one", () => {
    for (const id of ["thorn", "wren"]) for (const party of [true, false]) assert.equal(answer(mark(id, party), DM), "ok");
    assert.equal(answer(create({ party: true, ownerIds: [] }), DM), "ok");
    assert.equal(answer(create({ party: true }), DM), "ok");
  });

  test("never a player of the character, whichever way it goes and whatever else the edit holds", () => {
    for (const marked of [false, true]) for (const party of [true, false]) {
      assert.equal(answer(mark("wren", party), P1, table(marked)), WORDS);
      assert.equal(answer({ t: "character.update", characterId: "wren", patch: { name: "Wren", party } }, P1, table(marked)), WORDS);
    }
  });

  test("a player's own new character comes without it", () => {
    assert.equal(answer(create(), P1), "ok");
    assert.equal(answer(create({ party: true }), P1), WORDS);
  });

  test("a player of nothing gets the answer any edit of theirs gets", () => {
    const rename: Op = { t: "character.update", characterId: "thorn", patch: { name: "Thorn" } };
    assert.equal(answer(mark("thorn", true), P2), answer(rename, P2));
    assert.notEqual(answer(rename, P2), "ok");
  });

  test("a player's edit of a marked character of theirs is taken as before", () => {
    assert.equal(answer({ t: "character.update", characterId: "wren", patch: { name: "Wren" } }, P1, table(true)), "ok");
  });
});
