import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { coveredToken, partyMarked, partysCharacter, partysToken, playersToken, strangerToken } from "./players.ts";
import { actor, character, member, room, token } from "./testutil.ts";

/** Thorn, whom nobody plays, with a token, and what else of a room asks who is in the party. */
function table(party: true | undefined, ownerIds: string[] = []) {
  const thorn = character("thorn", { ownerIds });
  if (party) thorn.party = true;
  return room({ characters: { thorn }, members: { dm1: member("dm1", "dm"), p1: member("p1") } });
}

describe("partyMarked (docs/design/design-v1-prepared-party.md 5)", () => {
  test("asks the mark of the character a token stands for", () => {
    const pc = token("t", { actor: { ref: "thorn" } });
    assert.equal(partyMarked(table(true), pc), true);
    assert.equal(partyMarked(table(undefined), pc), false);
    assert.equal(partyMarked(table(undefined, ["p1"]), pc), false, "a player playing it is another question");
    assert.equal(partyMarked(table(true), token("t", { actor: { ref: "nobody" } })), false);
  });

  test("an actor of a token's own is never marked, a marked character's companion included", () => {
    assert.equal(partyMarked(table(true), token("owl", { actor: { inline: actor() }, companion: { of: "thorn", turn: "own" } })), false);
    assert.equal(partyMarked(table(true), token("gob", { partyVision: true })), false, "nor is the DM's shared sight the mark");
  });
});

describe("partysToken", () => {
  const pc = (ownerIds: string[] = []) => token("t", { actor: { ref: "thorn" }, ownerIds });

  test("a token a player plays, by its owners or its character's, or whose character is marked", () => {
    assert.equal(partysToken(table(true), pc()), true);
    assert.equal(partysToken(table(undefined, ["p1"]), pc()), true);
    assert.equal(partysToken(table(undefined), pc(["p1"])), true);
    assert.equal(partysToken(table(undefined), pc()), false);
    assert.equal(partysToken(table(undefined, ["dm1"]), pc()), false, "a DM's own character counts by its mark alone");
  });

  test("the mark makes nobody a player of the token", () => {
    assert.equal(playersToken(table(true), pc()), false);
  });
});

describe("partysCharacter", () => {
  test("a marked character and one a member owns, a player or a DM, are the party's, and no other", () => {
    const is = (over: Parameters<typeof character>[1]) => partysCharacter(table(undefined), character("thorn", over));
    assert.equal(is({ ownerIds: [], party: true }), true);
    assert.equal(is({ ownerIds: ["p1"] }), true);
    assert.equal(is({ ownerIds: ["dm1"] }), true);
    assert.equal(is({ ownerIds: [] }), false);
    assert.equal(is({ ownerIds: ["gone"] }), false, "an owner who left the room");
    const { ownerIds: _ownerIds, ...copy } = character("thorn");
    assert.equal(partysCharacter(table(undefined), copy), true, "a player's copy of one they don't own names no owners");
  });
});

describe("coveredToken and strangerToken", () => {
  const plays = (over: Partial<ReturnType<typeof token>> = {}) => token("t", { kind: "pc", actor: { ref: "thorn" }, ...over });
  const both = (state: ReturnType<typeof table>, t: ReturnType<typeof token>) => [coveredToken(state, t), strangerToken(state, t)];

  test("a token of the party's is covered while it hides its name, and is then a stranger", () => {
    for (const state of [table(true), table(undefined, ["p1"]), table(undefined, ["dm1"])]) {
      assert.deepEqual(both(state, plays()), [false, false]);
      assert.deepEqual(both(state, plays({ nameHidden: true })), [true, true]);
    }
  });

  test("a token of the DM's own is covered whatever it shows and whoever plays it, and is no stranger", () => {
    for (const over of [{}, { nameHidden: true }, { ownerIds: ["p1"] }]) assert.deepEqual(both(table(undefined), plays(over)), [true, false]);
  });

  test("a creature with an actor of its own never is, a hidden name and a companion included", () => {
    for (const over of [{}, { nameHidden: true }, { companion: { of: "thorn", turn: "own" as const } }]) assert.deepEqual(both(table(true), token("g", { actor: { inline: actor() }, ...over })), [false, false]);
    assert.deepEqual(both(table(true), token("g", { actor: { ref: "nobody" }, nameHidden: true })), [false, false]);
  });
});
