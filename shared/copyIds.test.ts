import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { keyCopyIds } from "./copyIds.ts";
import { isSealedShape } from "./ids.ts";
import type { Character, Effect, RoomState, Token, Viewer } from "./model.ts";
import { projectState, projectStateForOp } from "./project.ts";
import { effectIdSchema } from "./protocol.ts";
import { convertedEffectId } from "./rules/effects.ts";
import { ZERO_HP_UNCONSCIOUS_ID } from "./rules/hp.ts";
import { actor, character, DM, member, P1, P2, room, scene, token } from "./testutil.ts";

/*
 * The ids of a character's conditions on a token that reads as a creature
 * of its own (players.ts coveredToken): each token's are its own, whoever
 * reads them, and its players and the DM read those the room stores.
 */

const TV: Viewer = { memberId: "display:abcdefghijkl", role: "player" };
const POISON = "0199a1b2-0000-7000-8000-000000000001";
const CONVERTED = convertedEffectId("character:thorn", ZERO_HP_UNCONSCIOUS_ID);
const EFFECTS: Effect[] = [
  { id: POISON, key: "poisoned" },
  { id: "h", key: "blinded", hiddenFromPlayers: true },
  { id: "p", key: "prone" },
  { id: CONVERTED, key: "unconscious", label: "Asleep" },
  { id: ZERO_HP_UNCONSCIOUS_ID, key: "unconscious" },
];
const HIDES: Partial<Token> = { nameHidden: true, publicName: "Hooded figure" };

/** Two tokens of Thorn that hide their names, on scene s1, and an open one on s2, so the page reads its conditions to all. */
function table(thorn: Partial<Character> = { ownerIds: ["p1"] }, over: Partial<Token> = HIDES): RoomState {
  const plays = (id: string, t: Partial<Token>) => token(id, { kind: "npc", name: "Harbor master", actor: { ref: "thorn" }, ...t });
  return room({
    members: { dm1: member("dm1", "dm"), p1: member("p1"), p2: member("p2") },
    scenes: { s1: scene("s1"), s2: scene("s2") },
    characters: { thorn: character("thorn", { name: "Thorn", actor: actor({ effects: EFFECTS }), ...thorn }) },
    tokens: { one: plays("one", over), two: plays("two", over), open: plays("open", { name: "Thorn", sceneId: "s2" }), gob: token("gob", { actor: { inline: actor({ effects: EFFECTS }) } }) },
  });
}
const copy = (state: RoomState, viewer: Viewer) => projectState(state, viewer, { sceneId: null });
function onToken(state: RoomState, viewer: Viewer, id: string): Effect[] {
  const seen = copy(state, viewer).tokens[id]!.actor;
  assert.ok("inline" in seen, "it reads as a creature with an actor of its own");
  return seen.inline.effects;
}
const ids = (effects: readonly Effect[]) => effects.map((e) => e.id);
const STORED = ["h", "p", POISON, CONVERTED];

describe("a condition's id on a token that reads as a creature of its own", () => {
  const CASES: Record<string, RoomState> = { "a hidden name": table(), "a character of the DM's own": table({ ownerIds: [] }, {}) };
  for (const [what, state] of Object.entries(CASES)) {
    test(`is that token's alone, by ${what}`, () => {
      for (const viewer of [P2, TV]) {
        const [one, two] = [onToken(state, viewer, "one"), onToken(state, viewer, "two")];
        assert.deepEqual(one.map((e) => e.key), ["poisoned", "prone", "unconscious", "unconscious"]);
        const seen = [...ids(one), ...ids(two)].filter((id) => id !== ZERO_HP_UNCONSCIOUS_ID);
        assert.equal(new Set(seen).size, 6, "no two the same");
        const elsewhere = JSON.stringify({ ...copy(state, viewer).characters, ...copy(state, viewer).tokens.gob, stored: STORED });
        for (const id of seen) assert.equal(elsewhere.includes(id), false, id);
        // The automatic Unconscious carries one id on every creature.
        for (const list of [one, two]) assert.equal(list.at(-1)!.id, ZERO_HP_UNCONSCIOUS_ID);
      }
    });
  }

  test("is one for every reader, through every change of the token and its character", () => {
    const state = table();
    const was = ids(onToken(state, P2, "one"));
    assert.deepEqual(ids(onToken(state, TV, "one")), was);
    const thorn = state.characters.thorn!;
    const moved: RoomState = {
      ...state,
      tokens: { ...state.tokens, one: { ...state.tokens.one!, x: 9, publicName: "Stranger" } },
      characters: { thorn: { ...thorn, name: "Thorn the Bold", actor: { ...thorn.actor, effects: thorn.actor.effects.slice(1).map((e) => ({ ...e })) } } },
    };
    assert.deepEqual(ids(onToken(moved, P2, "one")), was.slice(1), "an earlier one that ended moves no other");
  });

  test("has the shape of the ids the room holds", () => {
    const [poisoned, prone, converted] = onToken(table(), P2, "one");
    assert.ok(isSealedShape(poisoned!.id) && isSealedShape(prone!.id));
    assert.match(converted!.id, /^auto-unconscious:[0-9a-f]{64}$/);
    assert.ok(effectIdSchema.safeParse(converted!.id).success);
  });

  test("is the stored one for the DM, for the token's players, on the character's page, and on a creature with its own actor", () => {
    const state = table();
    const shown = ids(EFFECTS).filter((id) => id !== "h");
    assert.deepEqual(ids(copy(state, DM).characters.thorn!.actor.effects), ids(EFFECTS));
    assert.deepEqual(ids(copy(state, P1).characters.thorn!.actor.effects), shown);
    assert.deepEqual(copy(state, P1).tokens.one!.actor, { ref: "thorn" });
    for (const viewer of [P1, P2, TV]) assert.deepEqual(ids(onToken(state, viewer, "gob")), shown);
  });

  test("goes by the key, so nobody works it out from what they hold", () => {
    const state = table();
    const under = (byte: number) => {
      keyCopyIds(new Uint8Array(32).fill(byte));
      return ids(onToken(state, P2, "one")).slice(0, 3);
    };
    const [a, b, again] = [under(1), under(2), under(1)];
    assert.deepEqual(again, a);
    for (const [i, id] of a.entries()) assert.notEqual(id, b[i]);
  });
});

test("an op stored before change format 74 reads the stored ids", () => {
  const before = projectStateForOp(table(), P2, { sceneId: null }, { opVersion: 73 });
  assert.deepEqual(before.tokens.one!.actor, { ref: "thorn" });
});
