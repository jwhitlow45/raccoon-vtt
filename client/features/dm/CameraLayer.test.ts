import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { useState, type ReactElement } from "react";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import type { EphEvent } from "#shared/protocol.ts";
import { character, member, room, scene, token } from "#shared/testutil.ts";
import { fitSlot, type GoesOut } from "../../canvas/fitSlot.ts";
import type { Standing } from "../../canvas/ownView.ts";
import { MIN_SCALE, WHOLE_FLOOR } from "../../lib/camera.ts";
import { groundAtMiddle, isometric, TOP_DOWN, type Live } from "../../lib/view.ts";
import { RoomScope } from "../../state/scope.ts";
import type { RoomView } from "../../state/types.ts";
import { bringEveryone, leaveFollowersBe } from "./camera.ts";
import { setShowView } from "./tableDisplay.ts";

const { hookPage } = await import("../../components/testing/hooks.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { CameraController } = await import("./CameraLayer.tsx");

/*
 * When the DM's page sends its view to the players' maps and the table
 * display, with the controller's own effects run. What of the view goes out
 * is canvas/firstSight.ts's to say, and here it is the map as it shows.
 */

let clock = 0;
beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  mock.method(performance, "now", () => clock);
});
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

/** Longer than the wait between two sends. */
const WAIT_MS = 200;
const CAMERA = { x: 40, y: 30, scale: 20 };

/** A DM's page on the ground floor of a keep whose upper floor is open too. `sent` is what went out since the last look, with the floor it went out on. */
function page(to: "display" | "players" | "both", more: Partial<RoomState> = {}) {
  const floor = (id: string, level: number) => scene(id, { floor: { of: "ground", level, name: id } });
  const base = room({ members: { dm: member("dm", "dm"), pat: member("pat") }, scenes: { ground: floor("ground", 0), upper: floor("upper", 1) }, openFloors: { upper: { sceneId: "upper", rev: 0 } }, ...more });
  const state = { ...base, meta: { ...base.meta, playerSceneId: "ground", view: { follow: to !== "display", blackout: false } } };
  const roomId = `room-${++clock}`;
  setShowView(roomId, to !== "players");
  const scope = new RoomScope();
  const store = createStore<object>(() => ({ view: state, confirmed: state, connection: "open", roomId, displays: 1, online: ["dm", "pat"], you: { memberId: "dm", role: "dm" } }) satisfies Partial<Record<keyof RoomView, unknown>>);
  let shown = "ground";
  let live: Live = { camera: CAMERA, viewport: { width: 800, height: 600 }, view: TOP_DOWN };
  let nothing = false;
  let whole = false;
  const asked: Parameters<GoesOut>[1][] = [];
  let spots = 0;
  let left: Pick<Standing, "floor" | "live" | "stood"> | null = null;
  let unmoved = false;
  let shared = 0;
  const sent: { floor: string; k: string; turn: number | undefined; zoom: number | undefined; players: boolean }[] = [];
  let viewed: EphEvent | null = null;
  scope.get(fitSlot).goesOut = (at, players) => (asked.push(players), nothing || (left && left.floor !== shown) ? null : { live: at, at: groundAtMiddle(at), spot: players.spot ?? { x: ++spots, y: 0 }, whole });
  scope.get(fitSlot).own = (at) => ({ middle: () => groundAtMiddle(at), unmoved, whole, zoom: (first) => first, again: shared, ...(left ?? { floor: shown, live: at, stood: at.camera }) });
  const actions = { sendEph: (e: EphEvent) => ((viewed = e.k === "view" ? e : viewed), void sent.push({ floor: shown, k: e.k, turn: e.k === "view" ? e.iso?.turn : undefined, zoom: e.k === "focus" ? e.zoom : undefined, players: e.k === "focus" && e.players === true })) };
  const hooks = hookPage(RoomProvider({ store: store as never, actions: actions as never, ui: {} as never, children: null }) as ReactElement, RoomScopeProvider({ scope, children: null }) as ReactElement);
  let again = () => {};
  hooks.mount(() => {
    const [, set] = useState(0);
    again = () => set((n) => n + 1);
    CameraController({ live, role: "dm", scene: state.scenes[shown]! } as never);
  });
  const draw = () => {
    clock += WAIT_MS;
    again();
    hooks.settle();
    mock.timers.tick(WAIT_MS);
    hooks.settle();
  };
  draw();
  return {
    draw,
    /** The app moves the map by itself, off the DM's own view, until `takes`. */
    leaves(next: { floor?: string; camera?: Live["camera"] }) {
      left ??= { floor: shown, live, stood: live.camera };
      shown = next.floor ?? shown;
      live = { ...live, camera: next.camera ?? live.camera };
      draw();
    },
    takes: () => (left = null),
    /** The DM shares the map as it stands after Look here has sent the others elsewhere. */
    returns: () => (shared++, draw()),
    /** The DM zooms on such a map, where the others have no place to zoom at. */
    zooms: (scale: number) => ((left = { ...left!, live: { ...left!.live, camera: { ...left!.live.camera, scale } } }), draw()),
    layout(camera: Live["camera"]) {
      leaveFollowersBe(scope, left ? left.live.camera : live.camera, left ? left.live.camera : camera);
      live = { ...live, camera };
      draw();
    },
    show(next: { floor?: string; live?: Partial<Live>; nothing?: boolean; whole?: boolean; unmoved?: boolean }) {
      shown = next.floor ?? shown;
      live = { ...live, ...next.live };
      nothing = next.nothing ?? nothing;
      whole = next.whole ?? whole;
      unmoved = next.unmoved ?? unmoved;
      draw();
    },
    bring: () => (bringEveryone(scope, shown, actions), draw()),
    showView: (on: boolean) => (setShowView(roomId, on), draw()),
    blackout: (blackout: boolean) => (store.setState({ view: { ...state, meta: { ...state.meta, view: { ...state.meta.view, blackout } } } }), draw()),
    sent: () => sent.splice(0),
    /** The last view the display was sent. */
    viewed: () => viewed,
    asked: () => asked.at(-1),
  };
}

test("a switch to another open floor goes out though the map keeps its squares, and a render that changes nothing does not", () => {
  for (const [to, k] of [["display", "view"], ["players", "focus"]] as const) {
    const dm = page(to);
    dm.sent();
    dm.draw();
    assert.deepEqual(dm.sent(), []);
    for (const floor of ["upper", "ground"]) {
      dm.show({ floor });
      assert.deepEqual(dm.sent().map((e) => [e.k, e.floor]), [[k, floor]]);
      dm.draw();
      assert.deepEqual(dm.sent(), []);
    }
  }
});

test("a press that makes the map the DM's own goes out, though the map stays where it opened", () => {
  for (const [to, k] of [["display", "view"], ["players", "focus"]] as const) {
    const dm = page(to);
    dm.show({ unmoved: true });
    dm.sent();
    dm.show({ unmoved: false });
    assert.deepEqual(dm.sent().map((e) => e.k), [k]);
  }
});

test("after Look here a press that shares the map goes out, though it leaves the map as it was", () => {
  for (const [to, k] of [["display", "view"], ["players", "focus"]] as const) {
    const dm = page(to);
    dm.sent();
    dm.returns();
    assert.deepEqual(dm.sent().map((e) => e.k), [k]);
    dm.draw();
    assert.deepEqual(dm.sent(), []);
  }
});

test("a half turn in Isometric goes to the table display though it shows the same squares", () => {
  const dm = page("display");
  // The middle of the canvas on the grid's own corner, so that half a turn shows the same box.
  const live = { camera: { x: 400, y: 300, scale: 20 } };
  dm.show({ live: { ...live, view: isometric(0) } });
  dm.sent();
  dm.show({ live: { ...live, view: isometric(2) } });
  assert.deepEqual(dm.sent().map((e) => e.turn), [2]);
});

test("a view that found nothing to send goes out once there is something, though the map has not moved", () => {
  for (const [to, k] of [["display", "view"], ["players", "focus"]] as const) {
    const dm = page(to);
    dm.sent();
    dm.show({ nothing: true, live: { camera: { ...CAMERA, x: 90 } } });
    assert.deepEqual(dm.sent(), []);
    dm.show({ nothing: false });
    assert.deepEqual(dm.sent().map((e) => e.k), [k]);
    dm.draw();
    assert.deepEqual(dm.sent(), []);
  }
});

test("what goes out is asked for by whether players see the floor, and whether the party stands on another one of its scene", () => {
  const party = { characters: { thorn: character("thorn", { ownerIds: ["pat"] }) }, tokens: { thorn: token("thorn", { sceneId: "ground", kind: "pc", actor: { ref: "thorn" } }) } };
  const dm = page("display", party);
  const known = () => ({ seen: dm.asked()?.seen, elsewhere: dm.asked()?.elsewhere });
  assert.deepEqual(known(), { seen: true, elsewhere: false });
  dm.show({ floor: "upper" });
  assert.deepEqual(known(), { seen: true, elsewhere: true });
});

test("what a page sends a display alone, as it loads or as one connects, is nothing that the players who follow it have", () => {
  for (const [to, all] of [["display", true], ["both", false]] as const) assert.equal(page(to).asked()?.all, all, to);
  const dm = page("both");
  dm.show({ live: { camera: { ...CAMERA, x: 50 } } });
  assert.equal(dm.asked()?.all, true, "a move goes to both");
});

test("a zoom that waits for a place of the others' moves nobody, and goes out with the place", () => {
  for (const to of ["display", "players"] as const) {
    const dm = page(to);
    dm.sent();
    dm.leaves({});
    dm.zooms(60);
    assert.deepEqual(dm.sent(), [], to);
    dm.takes();
    dm.show({ live: { camera: { ...CAMERA, scale: 60 } } });
    assert.equal(dm.sent().length, 1, to);
  }
});

test("the middle an unmoved map was sent with is asked for again, until the map comes to go out anew", () => {
  const dm = page("display");
  for (const x of [50, 60]) {
    dm.show({ live: { camera: { ...CAMERA, x } } });
    assert.deepEqual(dm.asked()?.spot, { x: 1, y: 0 });
  }
  dm.show({ floor: "upper" });
  assert.equal(dm.asked()?.spot, null, "another floor");
  dm.show({ live: { camera: CAMERA } });
  assert.deepEqual(dm.asked()?.spot, { x: 2, y: 0 });
  for (const set of [dm.showView, (on: boolean) => dm.blackout(!on)]) {
    set(false);
    set(true);
    assert.equal(dm.asked()?.spot, null);
    dm.show({ live: { camera: { ...CAMERA, y: ++clock } } });
    assert.notEqual(dm.asked()?.spot, null);
  }
});

test("all of a floor goes to the players' maps at a zoom no map has, for which each does its own Fit the map", () => {
  const dm = page("players");
  dm.show({ floor: "upper", whole: true });
  dm.show({ floor: "ground", whole: false });
  assert.deepEqual(dm.sent().map((e) => [e.floor, e.zoom]), [["upper", WHOLE_FLOOR], ["ground", CAMERA.scale]]);
  assert.ok(WHOLE_FLOOR < MIN_SCALE);
});

test("all of a floor goes to the table display as the scene's bounds, in Isometric too and though the map stays where it was, and Bring everyone here sends it once more", () => {
  const dm = page("display");
  const bounds = { k: "view", x: 20, y: 15, w: 40, h: 30 };
  dm.show({ live: { view: isometric(1) } });
  assert.notDeepEqual(dm.viewed(), bounds);
  dm.sent();
  dm.show({ whole: true });
  assert.deepEqual([dm.sent().length, dm.viewed()], [1, bounds]);
  dm.bring();
  assert.deepEqual([dm.sent().map((e) => e.k), dm.viewed()], [["focus", "view"], bounds]);
  dm.show({ whole: false });
  assert.deepEqual(dm.sent().map((e) => [e.k, e.turn]), [["view", 1]]);
});

test("a move the app makes by itself sends nothing, on this floor or to another, until the DM moves the map or comes back to it", () => {
  const away = { x: -900, y: -700, scale: 20 };
  for (const [to, k] of [["display", "view"], ["players", "focus"]] as const) {
    const dm = page(to);
    dm.sent();
    dm.leaves({ camera: away });
    dm.layout({ ...away, y: -650 });
    dm.draw();
    assert.deepEqual(dm.sent(), [], `${k}: a pan, and a panel over it`);
    dm.takes();
    dm.show({ live: { camera: { ...away, x: -890 } } });
    assert.deepEqual(dm.sent().map((e) => [e.k, e.floor]), [[k, "ground"]]);
    dm.leaves({ floor: "upper" });
    dm.layout({ ...away, y: -600 });
    dm.leaves({ camera: away });
    assert.deepEqual(dm.sent(), [], `${k}: another floor`);
    dm.leaves({ floor: "ground" });
    assert.deepEqual(dm.sent(), [], `${k}: and back`);
    dm.leaves({ floor: "upper" });
    dm.takes();
    dm.show({ live: { camera: { ...away, x: -880 } } });
    assert.deepEqual(dm.sent().map((e) => [e.k, e.floor]), [[k, "upper"]]);
  }
});

test("the DM's own pan that was still to go out as the app went to a floor the players do not see goes out once it is back", () => {
  const dm = page("players", { openFloors: {} });
  dm.sent();
  dm.show({ nothing: true, live: { camera: { ...CAMERA, x: 90 } } });
  dm.leaves({ floor: "upper" });
  dm.show({ nothing: false });
  assert.deepEqual(dm.sent(), []);
  dm.leaves({ floor: "ground" });
  assert.deepEqual(dm.sent().map((e) => [e.k, e.floor]), [["focus", "ground"]]);
});

test("a device that shows the display its own view sends the players' maps theirs for no display, and without the switch for the display too", () => {
  const dm = page("both");
  const kinds = () => dm.sent().map((e) => [e.k, e.players]);
  dm.sent();
  let x = 100;
  const pan = () => dm.show({ live: { camera: { ...CAMERA, x: ++x } } });
  pan();
  assert.deepEqual(kinds(), [["view", false], ["focus", true]]);
  dm.bring();
  assert.deepEqual(kinds(), [["focus", true], ["view", false]], "a press on a map that has not moved since");
  dm.showView(false);
  dm.sent();
  pan();
  dm.bring();
  assert.deepEqual(kinds(), [["focus", false], ["focus", false]]);
  dm.showView(true);
  dm.sent();
  dm.blackout(true);
  dm.bring();
  assert.deepEqual(kinds(), [["focus", false]], "behind a blackout this device shows the display nothing");
});
