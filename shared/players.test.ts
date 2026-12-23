import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { partyMarked, partysToken, playersToken } from "./players.ts";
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
