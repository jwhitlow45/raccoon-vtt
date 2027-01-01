import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState, Scene, SceneId } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { P1, reveal } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import { stageKeysSlot } from "../../state/shortcuts.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock, FakeOutbox } from "../../state/testing.ts";
import { watchPans, type PanRequest } from "../encounter/pan.ts";
import { TOWER, tower, UPPER } from "../floors/testing.ts";
import { world } from "../movement/testing.ts";
import { placeMine } from "./placeMine.ts";

/*
 * A player's press in the room's real store, whose floor shown is the
 * player's own pick or the floor of the creature their device follows.
 */

/** Player 1's page over the tower, all dark and Upper open to players. Bree stands on `party`, and Thorn nowhere. */
function page(party: SceneId, change: (state: RoomState) => void = () => {}, middle = { x: 9.5, y: 9.5 }) {
  const state = tower();
  state.meta.settings = { ...state.meta.settings, playersCreateCharacters: true };
  delete state.tokens.thorn;
  state.tokens.bree = { ...state.tokens.bree!, sceneId: party, x: 4, y: 4 };
  for (const id of [TOWER, UPPER]) state.scenes[id] = { ...state.scenes[id]!, fogEnabled: true, vision: { on: true, light: "dark" } };
  state.openFloors = { [UPPER]: { sceneId: UPPER, rev: 0 } } as RoomState["openFloors"];
  change(state);
  const room = createRoomStore({ roomId: "R1", you: P1, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  room.setOutbox(new FakeOutbox());
  room.setConnection("open");
  room.applySnapshot({ t: "snapshot", seq: 1, state: projectState(state, P1, { sceneId: null }), you: { memberId: "p1", role: "player", sceneId: TOWER }, watermark: 0 });
  const scope = new RoomScope();
  scope.get(stageKeysSlot).middle = () => middle;
  const pans: PanRequest[] = [];
  watchPans(scope, (request) => void pans.push(request));
  const actions = { newId: () => "new", dispatch: (op: Parameters<typeof room.dispatch>[0]) => room.dispatch(op), showFloor: room.showFloor.bind(room) };
  const s = () => room.store.getState();
  const press = () => placeMine(scope, actions, room.ui, { view: s().view!, you: s().you!, shownId: s().sceneId, character: s().view!.characters.thorn! });
  return { room, s, pans, press };
}

describe("a player's token put down", () => {
  test("on another floor than the one they picked takes them there, selected and brought into view", () => {
    const p = page(TOWER);
    p.room.showFloor(UPPER);
    assert.equal(p.s().sceneId, UPPER);
    assert.equal(p.press(), true);
    assert.deepEqual([p.s().view!.tokens.new?.sceneId, p.s().sceneId, p.s().local.selectedIds], [TOWER, TOWER, ["new"]]);
    assert.deepEqual(p.pans, [{ sceneId: TOWER, how: "showIfHidden", tokenId: "new", by: "hand" }]);
  });

  test("upstairs with the party, from the black floor they start on, takes them up", () => {
    const p = page(UPPER);
    assert.equal(p.press(), true);
    assert.deepEqual([p.s().view!.tokens.new?.sceneId, p.s().sceneId], [UPPER, UPPER]);
  });

  test("on the floor shown leaves the player's pick alone", () => {
    const p = page(TOWER, (state) => reveal(state, UPPER, { x: 9, y: 9, w: 1, h: 1 }));
    p.room.showFloor(UPPER);
    assert.equal(p.press(), true);
    assert.deepEqual([p.s().view!.tokens.new?.sceneId, p.s().sceneId, p.pans.map((pan) => pan.sceneId)], [UPPER, UPPER, [UPPER]]);
  });

  test("with no fog, past the walls that leave no room where they look, asks the map to go to it, and one refused asks nothing", () => {
    const open = (size: "huge" | "gargantuan", bounds: { w: number; h: number }) =>
      page(TOWER, (state) => {
        state.scenes = { [TOWER]: { ...state.scenes[TOWER]!, fogEnabled: false, bounds, floor: undefined, vision: undefined } as unknown as Scene };
        state.characters.thorn = { ...state.characters.thorn!, size };
        // They look at a passage one square wide along the map's edge, and open ground starts 20 squares away.
        state.buildChunks = world({ edges: Object.fromEntries(Array.from({ length: 30 }, (_, y) => Array.from({ length: 20 }, (_, x) => [`${x + 1},${y},w`, { kind: "wall" as const }])).flat()) }).buildChunks;
        for (const [key, chunk] of Object.entries(state.buildChunks)) {
          delete state.buildChunks[key];
          state.buildChunks[key.replace("s1:", `${TOWER}:`)] = { ...chunk, sceneId: TOWER };
        }
      }, { x: 0.5, y: 9.5 });
    const far = open("huge", { w: 40, h: 30 });
    assert.equal(far.press(), true);
    const { x } = far.s().view!.tokens.new!;
    assert.ok(x >= 20, `at ${x}, from 0.5`);
    assert.deepEqual(far.pans, [{ sceneId: TOWER, how: "showIfHidden", tokenId: "new", by: "hand" }]);
    const none = open("gargantuan", { w: 3, h: 30 });
    assert.equal(none.press(), false);
    assert.deepEqual(none.pans, []);
  });

  test("nowhere on a black map says why and sends nothing", () => {
    const p = page(TOWER, (state) => delete state.tokens.bree);
    assert.equal(p.press(), false);
    assert.equal(p.s().view!.tokens.new, undefined);
    assert.deepEqual(p.s().toasts.map((t) => t.text), ["You can't see any of this map yet. The DM puts Thorn on it."]);
  });
});
