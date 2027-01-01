import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Scene } from "#shared/model.ts";
import { canApply } from "#shared/permissions.ts";
import { P1, apply, character, room, scene, token } from "#shared/testutil.ts";
import { newCharacterState, onScene, onSceneFloors, placementScene, playerToken } from "./playerCharacters.ts";

describe("a player's own characters", () => {
  const setup = () => {
    const state = room();
    state.meta.settings.playersCreateCharacters = true;
    state.characters.c1 = character("c1", { ownerIds: ["p1"] });
    return state;
  };

  test("New character follows the setting and the cap of three", () => {
    const state = setup();
    assert.deepEqual(newCharacterState(state, "p1"), { allowed: true });
    state.characters.c2 = character("c2", { ownerIds: ["p1"] });
    state.characters.c3 = character("c3", { ownerIds: ["p1"] });
    assert.deepEqual(newCharacterState(state, "p1"), { allowed: false, reason: "full" });
    assert.deepEqual(newCharacterState(state, "p2"), { allowed: true });
    state.meta.settings.playersCreateCharacters = false;
    assert.deepEqual(newCharacterState(state, "p2"), { allowed: false, reason: "off" });
  });

  test("deleting one of three brings New character back", () => {
    const state = setup();
    state.characters.c2 = character("c2", { ownerIds: ["p1"] });
    state.characters.c3 = character("c3", { ownerIds: ["p1"] });
    assert.deepEqual(newCharacterState(state, "p1"), { allowed: false, reason: "full" });
    assert.deepEqual(newCharacterState(apply(state, { t: "character.delete", characterId: "c3" }, P1), "p1"), { allowed: true });
  });

  test("Place my token puts a token the server accepts in the middle of the view, once", () => {
    const state = setup();
    const scene = state.scenes.s1!;
    const op = playerToken({ view: state, scene, character: state.characters.c1!, memberId: "p1", center: { x: 5.2, y: 4.7 }, id: "t1" });
    assert.ok(op && typeof op !== "string");
    assert.deepEqual([op.x, op.y], [5, 4]);
    const ok = canApply({ t: "token.create", token: op }, { memberId: "p1", role: "player" }, state, { canUseAsset: () => true });
    assert.ok(ok.ok, JSON.stringify(ok));
    state.tokens.t1 = token("t1", { kind: "pc", actor: { ref: "c1" }, x: 5, y: 4 });
    assert.ok(onScene(state, "c1", "s1"));
    assert.equal(playerToken({ view: state, scene, character: state.characters.c1!, memberId: "p1", center: { x: 5, y: 4 }, id: "t2" }), null);
  });

  test("a token goes on any floor of the players' scene, never on another scene", () => {
    const state = setup();
    state.scenes.s1 = { ...state.scenes.s1!, floor: { of: "s1", level: 0, name: "Ground floor" } };
    state.scenes.up = { ...state.scenes.s1, id: "up", floor: { of: "s1", level: 1, name: "Upper floor" } };
    const place = (scene: Scene | undefined) => playerToken({ view: state, scene: scene!, character: state.characters.c1!, memberId: "p1", center: { x: 3, y: 3 }, id: "t" });
    const up = place(state.scenes.up);
    assert.equal(up && typeof up !== "string" && up.sceneId, "up");
    assert.equal(place(state.scenes.s2), null);
  });

  test("never for someone else's character, another scene, or with the setting off", () => {
    const state = setup();
    const scene = state.scenes.s1!;
    assert.equal(playerToken({ view: state, scene, character: state.characters.c1!, memberId: "p2", center: { x: 1, y: 1 }, id: "t" }), null);
    assert.equal(playerToken({ view: state, scene: state.scenes.s2!, character: state.characters.c1!, memberId: "p1", center: { x: 1, y: 1 }, id: "t" }), null);
    state.meta.settings.playersCreateCharacters = false;
    assert.equal(playerToken({ view: state, scene, character: state.characters.c1!, memberId: "p1", center: { x: 1, y: 1 }, id: "t" }), null);
  });
});

describe("a player's new token on a scene with floors (docs/design/design-v1-floors.md 8.3)", () => {
  /** Tower: Ground and Upper, the players starting on Ground, a player's copy of both. */
  function tower() {
    const state = room();
    state.meta.settings.playersCreateCharacters = true;
    state.characters.c1 = character("c1", { ownerIds: ["p1"] });
    state.scenes = {
      g: scene("g", { floor: { level: 0, name: "Ground floor" } }),
      u: scene("u", { floor: { level: 1, name: "Upper floor" } }),
      other: scene("other"),
    };
    state.meta = { ...state.meta, playerSceneId: "g" };
    return state;
  }

  test("the floor the player shows takes the token, when it is a floor of the players' scene", () => {
    const state = tower();
    assert.equal(placementScene(state, "u")?.id, "u");
    assert.equal(placementScene(state, "g")?.id, "g");
    assert.equal(placementScene(state, "other")?.id, "g", "a scene the players are not on is never the place");
    assert.equal(placementScene(state, null)?.id, "g");
    assert.equal(placementScene(state, "u", true)?.id, "g", "a DM places a player's token on the start floor");
  });

  test("a token for the floor shown is accepted, and one for another scene is not", () => {
    const state = tower();
    const upper = playerToken({ view: state, scene: state.scenes.u!, character: state.characters.c1!, memberId: "p1", center: { x: 5, y: 4 }, id: "t1" });
    assert.ok(upper && typeof upper !== "string");
    assert.equal(upper.sceneId, "u");
    assert.equal(playerToken({ view: state, scene: state.scenes.other!, character: state.characters.c1!, memberId: "p1", center: { x: 5, y: 4 }, id: "t2" }), null);
  });

  test("a character with a token on any floor is on the map already", () => {
    const state = tower();
    state.tokens.t1 = token("t1", { sceneId: "g", kind: "pc", actor: { ref: "c1" }, x: 5, y: 4 });
    assert.equal(onSceneFloors(state, "c1", "u"), true);
    assert.equal(playerToken({ view: state, scene: state.scenes.u!, character: state.characters.c1!, memberId: "p1", center: { x: 5, y: 4 }, id: "t3" }), null);
  });
});
