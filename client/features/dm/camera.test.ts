import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ephEventSchema, type EphEvent } from "#shared/protocol.ts";
import { scene } from "#shared/testutil.ts";
import { FOLLOW_STEP } from "#shared/undoContract.ts";
import { cameraForView, WHOLE_FLOOR } from "../../lib/camera.ts";
import { isometric, TOP_DOWN, toView } from "../../lib/view.ts";
import { fitSlot } from "../../canvas/fitSlot.ts";
import { RoomScope } from "../../state/scope.ts";
import { bringEveryone, focusEvent, focusFromStage, focusScene, followReach, followSends, leaveFollowersBe, publishFocus, publishShows, sentAfterLayout, sentAsOpened, takeStill, turnedOnHere, type Sent } from "./camera.ts";

describe("follow the DM's camera", () => {
  test("a player's canvas of the same size lands exactly on the DM's camera", () => {
    const size = { width: 800, height: 600 };
    const cam = { x: -120, y: 35, scale: 48 };
    const focus = focusFromStage({ camera: cam, viewport: size, view: TOP_DOWN });
    assert.deepEqual(cameraForView(size, toView(TOP_DOWN, focus), focus.zoom), cam);
  });

  test("a smaller screen centers the same point at the same zoom", () => {
    const focus = focusFromStage({ camera: { x: 0, y: 0, scale: 40 }, viewport: { width: 1200, height: 800 }, view: TOP_DOWN });
    assert.deepEqual(focus, { x: 15, y: 10, zoom: 40 });
    const phone = cameraForView({ width: 390, height: 700 }, toView(TOP_DOWN, focus), focus.zoom);
    assert.equal((195 - phone.x) / phone.scale, 15);
  });

  test("the event stays inside the protocol's bounds", () => {
    const e = focusEvent({ x: 5000, y: -5000, zoom: 400 });
    assert.deepEqual(e, { k: "focus", x: 1000, y: -1000, zoom: 100 });
    assert.ok(ephEventSchema.safeParse(e).success);
  });
});

describe("Bring everyone here sends the middle of the DM's clear map", () => {
  const live = { camera: { x: 0, y: 0, scale: 40 }, viewport: { width: 1200, height: 800 }, view: TOP_DOWN, unmoved: false };
  /** A press on a scene: what went out for it, null where it was refused. */
  const press = (scope: RoomScope, sceneId = "s1") => {
    const sent: EphEvent[] = [];
    return bringEveryone(scope, sceneId, { sendEph: (e) => void sent.push(e) }) ? sent : (assert.deepEqual(sent, []), null);
  };

  test("the point is worked out as it is read, so a sheet opened since the map last moved counts", () => {
    const scope = new RoomScope();
    let clear = { top: 0, right: 0, bottom: 0, left: 0 };
    scope.get(fitSlot).clear = () => clear;
    publishFocus(scope, { sceneId: "s1", live });
    assert.deepEqual(press(scope), [{ k: "focus", x: 15, y: 10, zoom: 40 }]);
    clear = { ...clear, right: 400, top: 80 };
    assert.deepEqual(press(scope), [{ k: "focus", x: 10, y: 11, zoom: 40 }]);
  });

  test("the canvas says what of its map goes out for it, and a press on another scene sends nothing and changes nothing", () => {
    const scope = new RoomScope();
    let pressed = 0;
    scope.get(fitSlot).brings = () => {
      pressed++;
      return { live: { ...live, camera: { x: 300, y: 200, scale: 20 } }, whole: pressed > 1 };
    };
    publishFocus(scope, { sceneId: "s1", live });
    assert.equal(press(scope, "s2"), null);
    assert.equal(pressed, 0);
    assert.deepEqual(press(scope), [{ k: "focus", x: 15, y: 10, zoom: 20 }]);
    assert.deepEqual(press(scope), [{ k: "focus", x: 15, y: 10, zoom: WHOLE_FLOOR }], "a map fitted whole");
  });

  test("a device that shows the table displays its own view shows it once more, and the players' event is for no display", () => {
    const scope = new RoomScope();
    let shown = 0;
    publishShows(scope, () => void shown++);
    publishFocus(scope, { sceneId: "s1", live });
    assert.deepEqual(press(scope), [{ k: "focus", x: 15, y: 10, zoom: 40, players: true }]);
    assert.equal(press(scope, "s2"), null);
    assert.equal(shown, 1);
    publishShows(scope, null);
    assert.deepEqual(press(scope), [{ k: "focus", x: 15, y: 10, zoom: 40 }]);
  });

  test("the scene alone tells a button it can send, and leaving the canvas clears it", () => {
    const scope = new RoomScope();
    assert.equal(focusScene(scope), null);
    publishFocus(scope, { sceneId: "s1", live });
    assert.equal(focusScene(scope), "s1");
    publishFocus(scope, null);
    assert.equal(press(scope), null);
  });
});

describe("Follow me sends as this screen moves, and at nothing else", () => {
  const now: Sent = { sceneId: "s1", camera: { x: 10, y: 20, scale: 40 }, view: TOP_DOWN, unmoved: false, whole: false, again: 0 };
  const same = (): Sent => ({ ...now, camera: { ...now.camera } });
  const sends = (over: Partial<Parameters<typeof followSends>[0]> = {}) => followSends({ on: true, open: true, now, sent: same(), ...over });

  test("nothing for a render, a panel over the map, or anyone who arrives or leaves", () => {
    assert.equal(sends(), false);
  });

  test("for the camera, the view, the scene or floor, and when the next send is owed", () => {
    for (const camera of [{ x: 11, y: 20, scale: 40 }, { x: 10, y: 21, scale: 40 }, { x: 10, y: 20, scale: 41 }]) assert.equal(sends({ now: { ...now, camera } }), true);
    assert.equal(sends({ now: { ...now, view: isometric(0) } }), true);
    assert.equal(sends({ now: { ...now, view: isometric(1) }, sent: { ...now, view: isometric(0) } }), true, "a turn of the board");
    assert.equal(sends({ now: { ...now, view: isometric(1) }, sent: { ...now, view: isometric(1) } }), false);
    assert.equal(sends({ now: { ...now, sceneId: "upper" } }), true);
    assert.equal(sends({ sent: { ...now, unmoved: true } }), true, "a press that leaves the map where it opened");
    assert.equal(sends({ now: { ...now, whole: true } }), true, "Fit the map on a map that stands there already");
    assert.equal(sends({ sent: null }), true);
  });

  test("never with Follow me off, nor while the socket is down, when what it sent would be lost", () => {
    for (const over of [{ on: false }, { open: false }]) assert.equal(sends({ ...over, sent: null }), false);
  });

  test("a map the layout moved is not followed, and the DM's next move is", () => {
    const from = now.camera;
    const to = { x: 10, y: -90, scale: 40 };
    const sent = sentAfterLayout(same(), { from: { ...from }, to });
    assert.equal(sends({ now: { ...now, camera: { ...to } }, sent }), false);
    assert.equal(sends({ now: { ...now, camera: { x: 10, y: -91, scale: 40 } }, sent }), true);
    // One after another, and back to where it stood: a token window that opens and closes.
    const back = sentAfterLayout(sent, { from: to, to: from });
    assert.equal(sends({ sent: back }), false);
    assert.equal(sentAfterLayout(null, { from, to }), null, "Follow me goes on: the players come to what shows");
    assert.equal(sentAfterLayout(sent, null), sent);
  });

  test("a pan still to go out goes out from where the layout then put the map", () => {
    const panned = { x: 60, y: 20, scale: 40 };
    const to = { x: -240, y: 20, scale: 40 };
    const sent = sentAfterLayout(same(), { from: panned, to });
    assert.equal(sends({ now: { ...now, camera: to }, sent }), true);
  });

  test("the layout's move is told before the write that asks, and once", () => {
    const scope = new RoomScope();
    const still = { from: now.camera, to: { x: 1, y: 2, scale: 40 } };
    assert.equal(takeStill(scope), null);
    leaveFollowersBe(scope, still.from, still.to);
    assert.deepEqual(takeStill(scope), still);
    assert.equal(takeStill(scope), null);
  });
});

describe("a page owes the players its view only for what its own DM did", () => {
  const now: Sent = { sceneId: "s1", camera: { x: 10, y: 20, scale: 40 }, view: TOP_DOWN, unmoved: false, whole: false, again: 0 };
  const live = { camera: now.camera, viewport: { width: 1200, height: 800 }, view: TOP_DOWN, unmoved: false };

  test("a page that opens or reloads owes nothing, nor does a map that comes back on its scene, and one that opens another scene does", () => {
    const scope = new RoomScope();
    assert.equal(sentAsOpened(scope, now), now, "a page's first");
    assert.equal(followSends({ on: true, open: true, now, sent: sentAsOpened(scope, now) }), false);
    publishFocus(scope, { sceneId: "s1", live });
    publishFocus(scope, null);
    assert.equal(sentAsOpened(scope, now), now, "the same scene again, as after a lost connection");
    const other = { ...now, sceneId: "s2" };
    assert.equal(sentAsOpened(scope, other), null, "another scene");
    assert.equal(followSends({ on: true, open: true, now: other, sent: null }), true);
  });

  /** A copy of the room: Follow me, the blackout, and where the players are. */
  const room = (follow: boolean, over: { blackout?: boolean; players?: string } = {}) =>
    ({ meta: { playerSceneId: over.players ?? "s1", view: { follow, blackout: over.blackout === true } }, scenes: { s1: scene("s1"), s2: scene("s2") } }) as never;

  test("how far Follow me reaches from a floor", () => {
    assert.equal(followReach(null, "s1"), 0);
    assert.equal(followReach(room(false), "s1"), 0);
    assert.equal(followReach(room(true), "s1"), 2);
    assert.equal(followReach(room(true), "s2"), 1, "the players are elsewhere");
    assert.equal(followReach(room(true, { blackout: true }), "s1"), 1);
  });

  const OFF = room(false);
  const ON = room(true);
  const undo = { op: { t: "undo" } };
  const move = { op: { t: "token.move" } };

  test("the page whose DM turned Follow me on owes its view once the room has taken it", () => {
    const pressed = { confirmed: OFF, view: ON, pending: [{ op: { t: "view.follow" } }] };
    assert.equal(turnedOnHere({ confirmed: OFF, view: OFF, pending: [] }, pressed, "s1"), false, "not on its own word");
    assert.equal(turnedOnHere(pressed, { confirmed: ON, view: ON, pending: [] }, "s1"), true);
    assert.equal(turnedOnHere({ confirmed: ON, view: ON, pending: [] }, { confirmed: ON, view: ON, pending: [] }, "s1"), false, "once");
  });

  test("another DM's page, or the same DM's other one, owes nothing", () => {
    const heard = { confirmed: ON, view: ON, pending: [] };
    assert.equal(turnedOnHere({ confirmed: OFF, view: OFF, pending: [] }, heard, "s1"), false);
    assert.equal(turnedOnHere({ confirmed: OFF, view: OFF, pending: [move] }, heard, "s1"), false, "whatever else it waits for");
  });

  test("so it goes for the players coming to the floor shown: moved there, or out of a blackout", () => {
    for (const before of [room(true, { players: "s2" }), room(true, { blackout: true })]) {
      assert.equal(turnedOnHere({ confirmed: before, view: ON, pending: [] }, { confirmed: ON, view: ON, pending: [] }, "s1"), true);
      assert.equal(turnedOnHere({ confirmed: before, view: before, pending: [] }, { confirmed: ON, view: ON, pending: [] }, "s1"), false);
    }
    assert.equal(turnedOnHere({ confirmed: ON, view: OFF, pending: [] }, { confirmed: OFF, view: OFF, pending: [] }, "s1"), false, "turned off");
  });

  test("an undo that brings Follow me back counts for the page that pressed it", () => {
    const heard = { confirmed: ON, view: ON };
    assert.equal(turnedOnHere({ confirmed: OFF, view: OFF, pending: [undo] }, { ...heard, pending: [] }, "s1"), true);
    assert.equal(turnedOnHere({ confirmed: OFF, view: OFF, pending: [undo] }, { ...heard, pending: [undo] }, "s1"), false, "still waiting: another page's change");
  });

  test("an undo of something else, answered as another page turns Follow me on, owes nothing", () => {
    const heard = { confirmed: ON, view: ON, pending: [] };
    const head = (label: string | null) => ({ head: label === null ? null : { id: `id of ${label}`, label }, depth: label === null ? 0 : 1 });
    const history = (undone: string | null, redone: string | null = null) => ({ summary: { play: { undo: head(undone), redo: head(redone) } } }) as never;
    const waits = (t: "undo" | "redo", label: string) => [{ op: { t, head: `id of ${label}` } }];
    for (const [undone, owes] of [["moving Goblin", false], [FOLLOW_STEP.off, true]] as const) {
      assert.equal(turnedOnHere({ confirmed: OFF, view: OFF, pending: waits("undo", undone), history: history(undone) }, heard, "s1"), owes, undone);
    }
    assert.equal(turnedOnHere({ confirmed: OFF, view: OFF, pending: waits("redo", "moving Goblin"), history: history(FOLLOW_STEP.off, "moving Goblin") }, heard, "s1"), false);
    assert.equal(turnedOnHere({ confirmed: OFF, view: OFF, pending: waits("redo", FOLLOW_STEP.on), history: history("moving Goblin", FOLLOW_STEP.on) }, heard, "s1"), true);
    assert.equal(turnedOnHere({ confirmed: OFF, view: OFF, pending: waits("undo", "moving Goblin"), history: history("placing Ogre") }, heard, "s1"), true, "a step this page does not know may be Follow me's");
    // With Follow me on already, an undo of a creature's move may bring the players to this floor.
    assert.equal(turnedOnHere({ confirmed: room(true, { players: "s2" }), view: room(true, { players: "s2" }), pending: waits("undo", "moving Goblin"), history: history("moving Goblin") }, heard, "s1"), true);
  });
});
