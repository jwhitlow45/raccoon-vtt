import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { actor, character, DM, room, scene, token } from "#shared/testutil.ts";
import { mapIsBlack } from "../vision/blackMap.ts";
import { partyReport } from "../vision/sources.ts";
import { RoomScope } from "../../state/scope.ts";
import { blackForPlayers, blackMapSlot, blackReason, blackSubject, dismissBlack, nextBlack, nobodyThereHeard, type BlackTimes } from "./blackForPlayers.ts";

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
    assert.equal(black(table((s) => void delete s.tokens.thi)), "s1", "nobody of the party has a token");
  });

  test("on a scene with sight for each player, one who sees or explored a spot keeps it away", () => {
    const own = (change: (s: RoomState) => void = () => undefined) =>
      table((s) => {
        s.scenes.s1!.vision = { on: true, light: "dark", perPlayer: true };
        s.holders = { s1: { sceneId: "s1", rev: 0, entries: ["p1", "p2"].map((memberId) => ({ memberId, on: true })) } };
        s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p2"] });
        s.tokens.bre = token("bre", { name: "Bree", kind: "pc", x: 12, actor: { ref: "bree" } });
        change(s);
      });
    assert.equal(black(own()), "s1");
    assert.equal(black(own((s) => (s.tokens.bre = { ...s.tokens.bre!, light: { bright: 20, dim: 20 } }))), null, "Bree's torch");
    const view = dmView(own());
    assert.equal(mapIsBlack(Object.assign({}, view, { exploredAny: { "s1:0,0": revealed("s1") } }), view.scenes.s1!), false, "ground Bree alone explored");
  });

  test("on such a scene what a player who left explored or sees does not count while nobody here sees for themselves", () => {
    const left = (change: (s: RoomState) => void = () => undefined) =>
      table((s) => {
        s.scenes.s1!.vision = { on: true, light: "dark", perPlayer: true };
        s.holders = { s1: { sceneId: "s1", rev: 0, entries: [{ memberId: "p1", on: true }] } };
        s.exploredBy = { "s1:p1:0,0": { ...revealed("s1"), memberId: "p1" } };
        lit(s);
        change(s);
      });
    const newcomer = { online: ["dm1", "p2"] };
    assert.equal(black(left(), newcomer), "s1", "only Thistle's player has a map, and is away");
    assert.equal(black(left()), null, "back again");
    assert.equal(black(left(), { online: ["p1", "p2"] }), null, "both here, and one sees");
    // Thistle sees by Darkvision, which lights nothing for Bree beside him.
    const bree = (s: RoomState) => {
      delete s.tokens.thi!.light;
      eyes({ senses: "Darkvision 60 ft." })(s);
      s.holders.s1!.entries.push({ memberId: "p2", on: true });
      s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p2"] });
      s.tokens.bre = token("bre", { name: "Bree", kind: "pc", x: 12, actor: { ref: "bree" } });
    };
    assert.equal(black(left(bree), newcomer), "s1", "Bree is here with a map of her own, and it is black");
    assert.equal(black(left(bree), { online: ["p1", "p2"] }), null, "with Thistle's player back, one of them sees");
    assert.equal(black(left((s) => (bree(s), (s.exploredBy = { ...s.exploredBy, "s1:p2:0,0": { ...revealed("s1"), memberId: "p2" } }))), newcomer), null, "ground Bree alone explored");
    assert.equal(black(left((s) => (bree(s), (s.tokens.bre = { ...s.tokens.bre!, light: { bright: 20, dim: 20 } }))), newcomer), null, "what Bree alone sees");
    assert.equal(black(left((s) => (s.holders.s1!.entries = [{ memberId: "p1", on: false }])), { online: ["p1"] }), "s1", "one the DM took their own sight from");
    assert.equal(black(left((s) => (s.exploredTiles = { "s1:0,0": revealed("s1") })), newcomer), null, "ground all of them share");
    assert.equal(black(left((s) => (s.tokens.thi = { ...s.tokens.thi!, partyVision: true })), newcomer), null, "a creature that shares its sight with all");
    assert.equal(black(left((s) => delete s.scenes.s1!.vision!.perPlayer), newcomer), null, "one sight for the whole party");
  });

  test("silent with nobody connected, in a blackout, and away from the players' scene", () => {
    assert.equal(black(table(), { online: ["dm1"] }), null);
    assert.equal(black(table(), { online: ["gone"] }), null);
    assert.equal(black(table((s) => (s.meta.view!.blackout = true))), null);
    assert.equal(black(table((s) => (s.scenes.s2 = scene("s2", { fogEnabled: true }))), { sceneId: "s2" }), null);
    assert.equal(black(table(), { confirmed: { meta: { playerSceneId: "s2" } } }), null, "a move the server has not taken yet");
  });

  test("on a scene with floors each floor players are shown is judged by itself: where the party stands, else where they start", () => {
    const dark = { on: true, light: "dark" } as const;
    const floors = (sceneId: string, change: (s: RoomState) => void = () => undefined) =>
      table((s) => {
        s.scenes.s1 = scene("s1", { fogEnabled: true, vision: dark, floor: { of: "s1", name: "Ground floor", level: 0 } as never });
        s.scenes.up = scene("up", { fogEnabled: true, vision: dark, floor: { of: "s1", name: "Upper floor", level: 1 } as never });
        s.openFloors = { up: { sceneId: "up", rev: 0 } } as never;
        s.tokens.thi = { ...s.tokens.thi!, sceneId };
        change(s);
      });
    /** What it says on the ground floor and upstairs. */
    const both = (state: RoomState) => [black(state), black(state, { sceneId: "up" })];
    assert.deepEqual(both(floors("s1")), ["s1", null]);
    assert.deepEqual(both(floors("up")), [null, "up"], "the whole party upstairs");
    assert.deepEqual(both(floors("up", lit)), [null, null], "with a torch there");
    const bree = (light?: { bright: number; dim: number }) => (s: RoomState) => {
      s.characters.bree = character("bree", { name: "Bree", ownerIds: ["p2"] });
      s.tokens.bre = token("bre", { name: "Bree", kind: "pc", x: 12, actor: { ref: "bree" }, ...(light ? { light } : {}) });
    };
    assert.deepEqual(both(floors("up", bree())), ["s1", "up"], "one of the party on each");
    assert.deepEqual(both(floors("up", bree({ bright: 20, dim: 20 }))), [null, "up"], "the party on two floors, and Bree alone has a light");
    assert.deepEqual(both(floors("up", (s) => (s.exploredTiles = { "s1:0,0": revealed("s1") }))), [null, "up"], "ground they explored downstairs");
    assert.deepEqual(both(floors("up", (s) => (s.scenes.s1!.fogEnabled = false))), [null, "up"], "no fog downstairs");
    assert.deepEqual(both(floors("s1", (s) => (s.fogTiles["up:0,0"] = revealed("up")))), ["s1", null], "a spot revealed upstairs");
    const nobody = (s: RoomState) => void delete s.tokens.thi;
    assert.deepEqual(both(floors("up", nobody)), ["s1", null], "nobody of the party on any floor");
    assert.deepEqual(both(floors("up", (s) => (nobody(s), (s.scenes.up!.fogEnabled = false)))), ["s1", null], "nor with an open floor that has no fog");
    const hidden = (s: RoomState) => ((s.openFloors = {}), (s.tokens.thi = { ...s.tokens.thi!, visibility: "dm" }));
    assert.deepEqual(both(floors("up", hidden)), [null, "up"], "the floor of one the DM hid is that player's all the same");
    // Nor does a token there that is not the party's say anything of what a player sees.
    const page = (change: (view: RoomState) => void) => {
      const view = structuredClone(dmView(floors("up")));
      change(view);
      return ["s1", "up"].map((sceneId) => blackForPlayers({ view, confirmed: view, sceneId, online: ["p1"] }));
    };
    assert.deepEqual(page((view) => (view.tokens = { gob: token("gob", { sceneId: "up" }) })), ["s1", null]);
    assert.deepEqual(page((view) => (view.tokens.thi = { ...view.tokens.thi!, sceneId: "s2" })), ["s1", null], "another scene is no floor of this one");
  });

  test("a map that clears and turns black again counts anew, and one that stays black does not", () => {
    let now: BlackTimes = { id: null, times: 0 };
    const seen = [null, "s1", "s1", null, null, "s1", "up", "up", null].map((id) => (now = nextBlack(now, id)).times);
    assert.deepEqual(seen, [0, 1, 1, 1, 1, 2, 3, 3, 3]);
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
