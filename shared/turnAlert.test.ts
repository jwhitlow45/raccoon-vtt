import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Encounter, RoomState } from "./model.ts";
import { ownsEntry } from "./project.ts";
import { character, DM, entry, member, P1, P2, reveal, room, token } from "./testutil.ts";
import { answersFor, sameMark, turnMark } from "./turnAlert.ts";

/**
 * Whose turn alerts fire (docs/design/design-v1-turn-alerts.md 3 and 4.5):
 * the acting row's player owners by the token-first rule, and for each
 * whether their own tracker shows the row.
 */

function fight(entries: Encounter["entries"], activeEntryId: string | null, round = 1): Encounter {
  return { rev: 0, round, activeEntryId, entries };
}

/** Bree (p1) plays a character whose token acts, beside a goblin the DM runs. */
function table(): RoomState {
  const state = room();
  state.characters.bree = character("bree", { ownerIds: ["p1"], name: "Bree" });
  state.tokens.bree = token("bree", { kind: "pc", name: "Bree", disposition: "ally", ownerIds: [], actor: { ref: "bree" } });
  state.tokens.gob = token("gob", { x: 8, y: 8 });
  state.encounter = fight([entry("e-bree", { tokenId: "bree", value: 15 }), entry("e-gob", { tokenId: "gob", value: 10, tieOrder: 1 })], "e-bree");
  return state;
}

describe("ownsEntry, the token-first row rule", () => {
  test("a token's own owners and its character's owners answer for its row", () => {
    const state = table();
    assert.equal(ownsEntry(state, P1, { tokenId: "bree" }), true, "through the character");
    state.tokens.gob!.ownerIds = ["p2"];
    assert.equal(ownsEntry(state, P2, { tokenId: "gob" }), true, "a monster lent to p2");
    assert.equal(ownsEntry(state, P1, { tokenId: "gob" }), false);
  });

  test("a row with a token goes by the token alone, even when it names another character", () => {
    const state = table();
    state.characters.other = character("other", { ownerIds: ["p2"] });
    assert.equal(ownsEntry(state, P2, { tokenId: "bree", characterId: "other" }), false);
    assert.equal(ownsEntry(state, P1, { tokenId: "bree", characterId: "other" }), true);
  });

  test("a row whose token is gone is no one's, its character's owners included", () => {
    const state = table();
    assert.equal(ownsEntry(state, P1, { tokenId: "gone", characterId: "bree" }), false);
  });

  test("a row with no token goes by its character, and a row with neither is no one's", () => {
    const state = table();
    assert.equal(ownsEntry(state, P1, { characterId: "bree" }), true);
    assert.equal(ownsEntry(state, P2, { characterId: "bree" }), false);
    assert.equal(ownsEntry(state, P1, { characterId: "gone" }), false);
    assert.equal(ownsEntry(state, P1, {}), false);
  });

  test("an id that names a key on every object owns nothing", () => {
    const state = table();
    assert.equal(ownsEntry(state, P1, { tokenId: "constructor" }), false);
    assert.equal(ownsEntry(state, P1, { characterId: "toString" }), false);
  });
});

describe("turnMark", () => {
  test("the acting turn's round and row, and none outside a started fight", () => {
    const state = table();
    assert.deepEqual(turnMark(state), { round: 1, entry: "e-bree" });
    state.encounter!.activeEntryId = null;
    assert.equal(turnMark(state), null);
    state.encounter = null;
    assert.equal(turnMark(state), null);
  });

  test("two marks are the same only with the same round and row", () => {
    assert.equal(sameMark({ round: 1, entry: "a" }, { round: 1, entry: "a" }), true);
    assert.equal(sameMark({ round: 2, entry: "a" }, { round: 1, entry: "a" }), false);
    assert.equal(sameMark({ round: 1, entry: "b" }, { round: 1, entry: "a" }), false);
    assert.equal(sameMark(null, { round: 1, entry: "a" }), false);
    assert.equal(sameMark({ round: 1, entry: "a" }, null), false);
    assert.equal(sameMark(null, null), true);
  });
});

describe("answersFor", () => {
  test("the acting row's player owner answers yes", () => {
    assert.deepEqual([...answersFor(table())], [["p1", true]]);
  });

  test("a row the DM runs answers nobody, and so does a fight not started", () => {
    const state = table();
    state.encounter!.activeEntryId = "e-gob";
    assert.equal(answersFor(state).size, 0);
    state.encounter!.activeEntryId = null;
    assert.equal(answersFor(state).size, 0);
  });

  test("a DM who owns the row gets no answer (D-261128-233)", () => {
    const state = table();
    state.characters.bree!.ownerIds = ["p1", "dm1"];
    assert.deepEqual([...answersFor(state)], [["p1", true]]);
    assert.equal(ownsEntry(state, DM, { tokenId: "bree" }), true, "the DM does own it");
  });

  test("a character with several owners answers each of them", () => {
    const state = table();
    state.characters.bree!.ownerIds = ["p1", "p2"];
    assert.deepEqual(new Map(answersFor(state)), new Map([["p1", true], ["p2", true]]));
  });

  test("a hidden row answers no to its owner", () => {
    const state = table();
    state.encounter!.entries[0]!.hidden = true;
    assert.deepEqual([...answersFor(state)], [["p1", false]]);
  });

  test("a blackout answers no, and lifting it answers yes again", () => {
    const state = table();
    state.meta.view.blackout = true;
    assert.deepEqual([...answersFor(state)], [["p1", false]]);
    state.meta.view.blackout = false;
    assert.deepEqual([...answersFor(state)], [["p1", true]]);
  });

  test("a creature on a scene other than the party's answers no until the party moves there", () => {
    const state = table();
    state.tokens.bree!.sceneId = "s2";
    assert.deepEqual([...answersFor(state)], [["p1", false]]);
    state.meta.playerSceneId = "s2";
    assert.deepEqual([...answersFor(state)], [["p1", true]]);
  });

  test("a lent monster acting under fog answers its player as their strip shows it: their own creature stands above the fog", () => {
    const state = table();
    state.scenes.s1!.fogEnabled = true;
    reveal(state, "s1", { x: 0, y: 0, w: 2, h: 2 });
    state.tokens.gob!.ownerIds = ["p2"];
    state.encounter!.activeEntryId = "e-gob";
    assert.deepEqual([...answersFor(state)], [["p2", true]]);
    // The DM hides it from players: only a row its owner cannot see is no.
    state.tokens.gob!.visibility = "dm";
    assert.deepEqual([...answersFor(state)], [["p2", true]], "an owner sees their own hidden token");
    state.encounter!.entries[1]!.hidden = true;
    assert.deepEqual([...answersFor(state)], [["p2", false]]);
  });

  test("a removed member, or one made a DM, gets no answer", () => {
    const state = table();
    state.members.p1 = member("p1", "dm");
    assert.equal(answersFor(state).size, 0);
    delete state.members.p1;
    assert.equal(answersFor(state).size, 0);
  });

  test("an acting row id the fight does not hold answers nobody", () => {
    const state = table();
    state.encounter!.activeEntryId = "e-gone";
    assert.equal(answersFor(state).size, 0);
  });
});
