import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState, SceneId } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { P1, reveal } from "#shared/testutil.ts";
import { RoomScope } from "../../state/scope.ts";
import { stageKeysSlot } from "../../state/shortcuts.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock, FakeOutbox } from "../../state/testing.ts";
import { watchPans, type PanRequest } from "../encounter/pan.ts";
import { TOWER, tower, UPPER } from "../floors/testing.ts";
import { placeMine } from "./placeMine.ts";

/*
 * A player's press in the room's real store, whose floor shown is the
 * player's own pick or the floor of the creature their device follows.
 */

/** Player 1's page over the tower, all dark and Upper open to players. Bree stands on `party`, and Thorn nowhere. */
function page(party: SceneId, change: (state: RoomState) => void = () => {}) {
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
  scope.get(stageKeysSlot).middle = () => ({ x: 9.5, y: 9.5 });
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

  test("on the floor shown leaves the player's pick and, with the middle shown, the map alone", () => {
    const p = page(TOWER, (state) => reveal(state, UPPER, { x: 9, y: 9, w: 1, h: 1 }));
    p.room.showFloor(UPPER);
    assert.equal(p.press(), true);
    assert.deepEqual([p.s().view!.tokens.new?.sceneId, p.s().sceneId, p.pans], [UPPER, UPPER, []]);
  });

  test("nowhere on a black map says why and sends nothing", () => {
    const p = page(TOWER, (state) => delete state.tokens.bree);
    assert.equal(p.press(), false);
    assert.equal(p.s().view!.tokens.new, undefined);
    assert.deepEqual(p.s().toasts.map((t) => t.text), ["You can't see any of this map yet. The DM puts Thorn on it."]);
  });
});
