import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, character, DM, room, scene, token } from "#shared/testutil.ts";
import { mapIsBlack } from "../vision/blackMap.ts";
import { partyReport } from "../vision/sources.ts";
import { RoomScope } from "../../state/scope.ts";
import { blackForPlayers, blackMapSlot, blackReason, blackSubject, dismissBlack, nobodyThereHeard } from "./blackForPlayers.ts";

/* Whether players see nothing but black on a scene, and why, read from the copy the server's own projection sends the DM. */

const revealed = (sceneId: string) => ({ sceneId, tx: 0, ty: 0, rev: 0, bits: Buffer.alloc(512, 255).toString("base64") });

/** The players and the DM on Crypt, Dark and under Explore, with Thistle in it and no light. */
function table(change: (s: RoomState) => void = () => undefined): RoomState {
  const state = room({ scenes: { s1: scene("s1", { name: "Crypt", fogEnabled: true, vision: { on: true, light: "dark" } }), s2: scene("s2", { order: 1 }) } });
  state.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"] });
  state.tokens.thi = token("thi", { name: "Thistle", kind: "pc", disposition: "ally", actor: { ref: "thistle" } });
  change(state);
  return state;
}
const dmView = (state: RoomState, sceneId = "s1") => projectState(state, DM, { sceneId }) as unknown as RoomState;
const black = (state: RoomState, over: { sceneId?: string; online?: string[]; confirmed?: unknown } = {}) => {
  const sceneId = over.sceneId ?? "s1";
  const view = dmView(state, sceneId);
  return blackForPlayers({ view, confirmed: view, sceneId, online: ["dm1", "p1"], ...over });
};
const lit = (s: RoomState) => (s.tokens.thi = { ...s.tokens.thi!, light: { bright: 20, dim: 20 } });
const eyes = (over: Parameters<typeof actor>[0]) => (s: RoomState) => (s.characters.thistle = character("thistle", { name: "Thistle", ownerIds: ["p1"], actor: actor(over) }));

describe("a map black for every player", () => {
  test("it holds until any layer shows a spot", () => {
    assert.equal(black(table()), "s1");
    assert.equal(black(table(lit)), null, "a torch");
    assert.equal(black(table((s) => (s.fogTiles["s1:0,0"] = revealed("s1")))), null, "a spot the DM revealed");
    assert.equal(black(table((s) => (s.exploredTiles = { "s1:0,0": revealed("s1") }))), null, "ground the party explored");
    assert.equal(black(table((s) => (s.scenes.s1!.fogEnabled = false))), null, "no fog");
  });

  test("on a scene with sight for each player, one who sees or explored a spot keeps it away", () => {
    const own = (change: (s: RoomState) => void = () => undefined) =>
      table((s) => {
        s.scenes.s1!.vision = { on: true, light: "dark", perPlayer: true };
        s.holders = { s1: { sceneId: "s1", rev: 0, ids: ["p1", "p2"] } } as never;
        s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p2"] });
        s.tokens.bre = token("bre", { name: "Bree", kind: "pc", x: 12, actor: { ref: "bree" } });
        change(s);
      });
    assert.equal(black(own()), "s1");
    assert.equal(black(own((s) => (s.tokens.bre = { ...s.tokens.bre!, light: { bright: 20, dim: 20 } }))), null, "Bree's torch");
    const view = dmView(own());
    assert.equal(mapIsBlack(Object.assign({}, view, { exploredAny: { "s1:0,0": revealed("s1") } }), view.scenes.s1!), false, "ground Bree alone explored");
  });

  test("silent with nobody connected, in a blackout, and away from the players' scene", () => {
    assert.equal(black(table(), { online: ["dm1"] }), null);
    assert.equal(black(table(), { online: ["gone"] }), null);
    assert.equal(black(table((s) => (s.meta.view!.blackout = true))), null);
    assert.equal(black(table((s) => (s.scenes.s2 = scene("s2", { fogEnabled: true }))), { sceneId: "s2" }), null);
    assert.equal(black(table(), { confirmed: { meta: { playerSceneId: "s2" } } }), null, "a move the server has not taken yet");
  });

  test("silent while one of the party stands on another floor, whose map this copy does not hold", () => {
    const floors = (sceneId: string) =>
      table((s) => {
        s.scenes.s1 = scene("s1", { fogEnabled: true, vision: { on: true, light: "dark" }, floor: { of: "s1", name: "Ground floor", level: 0 } as never });
        s.scenes.up = scene("up", { fogEnabled: true, floor: { of: "s1", name: "Upper floor", level: 1 } as never });
        s.openFloors = { up: { sceneId: "up", rev: 0 } } as never;
        s.tokens.thi = { ...s.tokens.thi!, sceneId };
      });
    assert.equal(black(floors("s1")), "s1");
    const up = floors("up");
    assert.equal(black(up), null);
    // Nor does a token there that is not the party's say anything of what a player sees.
    const page = (change: (view: RoomState) => void) => {
      const view = structuredClone(dmView(up));
      change(view);
      return blackForPlayers({ view, confirmed: view, sceneId: "s1", online: ["p1"] });
    };
    assert.equal(page((view) => (view.tokens = { gob: token("gob", { sceneId: "up" }) })), "s1");
    assert.equal(page((view) => (view.tokens.thi = { ...view.tokens.thi!, sceneId: "s2" })), "s1", "another scene is no floor of this one");
  });
});

describe("why it is black", () => {
  const why = (state: RoomState) => {
    const view = dmView(state);
    return blackReason(view.scenes.s1!, partyReport(view, "s1").rows);
  };

  test("each reason, from the list the scene's settings show", () => {
    assert.equal(why(table((s) => delete s.scenes.s1!.vision)), "reveal");
    assert.equal(why(table((s) => delete s.tokens.thi)), "nobody");
    assert.equal(why(table()), "dark");
    assert.equal(why(table((s) => (s.scenes.s1!.vision = { on: true, light: "bright" }))), "unseeing");
    assert.equal(why(table(eyes({ life: "dying" }))), "unseeing", "nobody is up to carry a light");
    assert.equal(why(table(eyes({ effects: [{ id: "b", key: "blinded" }] as never }))), "unseeing");
    assert.equal(why(table(eyes({ senses: "Blindsight 10 ft." }))), "unseeing", "a sense for the dark that sees nothing has another cause");
    const row = { lends: true, blinded: false, senses: { darkvision: 0, blindsight: 0, truesight: 0 } };
    const dark = { vision: { on: true, light: "dark" as const } };
    assert.equal(blackReason(dark, [row, row]), "dark");
    assert.equal(blackReason(dark, [row, { ...row, light: { bright: 20, dim: 20 } }]), "unseeing", "somebody there has a light");
  });
});

describe("what Not now keeps away", () => {
  const away = (scope: RoomScope) => [...scope.get(blackMapSlot).getState().dismissed];

  test("one reason on one scene, so the next reason speaks", () => {
    const scope = new RoomScope();
    dismissBlack(scope, "s1", "nobody");
    assert.deepEqual(away(scope), [blackSubject("s1", "nobody")]);
    assert.equal(new Set([blackSubject("s1", "nobody"), blackSubject("s1", "dark"), blackSubject("s2", "nobody")]).size, 3);
  });

  test("the arrival notice's Not now covers nobody being there only where all of the party is missing", () => {
    const after = (change: (s: RoomState) => void) => {
      const scope = new RoomScope();
      const view = dmView(table(change));
      nobodyThereHeard(scope, { view, confirmed: view });
      return away(scope);
    };
    const bramble = (s: RoomState) => (s.characters.bramble = character("bramble", { name: "Bramble", ownerIds: ["p2"] }));
    assert.deepEqual(after((s) => (bramble(s), delete s.tokens.thi)), [blackSubject("s1", "nobody")]);
    assert.deepEqual(after(bramble), [], "Thistle stands there, so nobody was told that nobody does");
    const upstairs = after((s) => {
      s.scenes.s1!.floor = { of: "s1", name: "Ground floor", level: 0 } as never;
      s.scenes.up = scene("up", { floor: { of: "s1", name: "Upper floor", level: 1 } as never });
      s.openFloors = { up: { sceneId: "up", rev: 0 } } as never;
      s.tokens.thi!.sceneId = "up";
    });
    assert.deepEqual(upstairs, [], "nor with Thistle upstairs");
    const scope = new RoomScope();
    nobodyThereHeard(scope, { view: null, confirmed: null });
    assert.deepEqual(away(scope), []);
  });
});
