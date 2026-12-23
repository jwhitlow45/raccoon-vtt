import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { applyOp } from "../reducer.ts";
import type { RoomState, Token, TrapRig } from "../model.ts";
import { DM, character, env, room, token, trap } from "../testutil.ts";
import { planTrapMove, setsOff } from "./traps.ts";

/*
 * Who a trap's Who counts once the DM puts a character in the party
 * (docs/design/design-v1-prepared-party.md 5): Thorn, whom nobody plays yet, walks
 * onto Party traps and past Others ones, as a player's character does. Its
 * companion stays the DM's creature.
 */

const RIG: TrapRig = { ...trap("any").rig!, on: ["enter"], stops: false, notice: false };

/** Thorn, its owl and a goblin in a column, and a trap across the row each walks, told apart by its Who. */
function hall(who: TrapRig["who"], party: boolean, ids: { thorn: string; gob: string } = { thorn: "thorn", gob: "gob" }): RoomState {
  const state = room();
  state.characters.c = character("c", { name: "Thorn", ownerIds: [], ...(party ? { party: true } : {}) });
  const at = (id: string, y: number, over: Partial<Token>) => (state.tokens[id] = token(id, { x: 0, y, ...over }));
  at(ids.thorn, 5, { name: "Thorn", kind: "pc", actor: { ref: "c" } });
  at("owl", 6, { name: "Owl", kind: "npc", companion: { of: "c", turn: "own" } });
  at(ids.gob, 7, { name: "Goblin" });
  state.traps.plate = trap("plate", { zone: { cells: [{ x: 3, y: 5, w: 1, h: 3 }] }, rig: { ...RIG, who } });
  return state;
}

const walk = (state: RoomState, tokenIds: string[]) => planTrapMove({ t: "token.moveMany", moves: tokenIds.map((tokenId) => ({ tokenId, x: 6, y: state.tokens[tokenId]!.y })) }, state, DM, {}).springings.map((s) => s.by);

describe("a trap's Who and a character the DM put in the party", () => {
  test("it sets off a Party trap, and never an Others one", () => {
    for (const [who, party, wants] of [["party", true, true], ["party", false, false], ["others", true, false], ["others", false, true], ["any", true, true]] as const) {
      const state = hall(who, party);
      assert.equal(setsOff({ ...RIG, who }, state, state.tokens.thorn!), wants, `${who}, ${party ? "in the party" : "not in the party"}`);
      assert.deepEqual(walk(state, ["thorn"]), wants ? [["thorn"]] : [], `${who}, walked`);
    }
  });

  test("its companion counts as one of the others, as while no player plays it", () => {
    assert.deepEqual(walk(hall("others", true), ["owl"]), [["owl"]]);
    assert.deepEqual(walk(hall("party", true), ["owl"]), []);
  });

  test("moved with a monster in one gesture, each is judged for itself, whichever comes first", () => {
    for (const ids of [{ thorn: "a", gob: "b" }, { thorn: "b", gob: "a" }]) {
      assert.deepEqual(walk(hall("party", true, ids), [ids.thorn, ids.gob]), [[ids.thorn]], `Thorn is ${ids.thorn}`);
      assert.deepEqual(walk(hall("others", true, ids), [ids.thorn, ids.gob]), [[ids.gob]], `Thorn is ${ids.thorn}`);
    }
  });

  test("the walk springs it in the room, and a mark put on or taken off counts from the next walk", () => {
    const marked = (state: RoomState, party: boolean) => {
      const r = applyOp(state, { t: "character.update", characterId: "c", patch: { party } }, DM, env(1));
      assert.ok(r.ok);
      return r.state;
    };
    const after = (state: RoomState) => {
      const r = applyOp(state, { t: "token.move", tokenId: "thorn", x: 6, y: 5 }, DM, env(2));
      assert.ok(r.ok);
      return r.state.traps.plate!.state;
    };
    const state = hall("party", false);
    assert.equal(after(state), "armed");
    assert.equal(after(marked(state, true)), "sprung");
    assert.equal(after(marked(marked(state, true), false)), "armed");
  });
});
