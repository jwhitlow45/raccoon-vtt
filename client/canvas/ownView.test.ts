import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { focusFromStage, followSends, sentAfterLayout, type Sent } from "../features/dm/camera.ts";
import { viewEvent } from "../features/dm/tableDisplay.ts";
import { zoomAt, type Camera, type Insets } from "../lib/camera.ts";
import { isometric, TOP_DOWN, type View } from "../lib/view.ts";
import { dragged, OwnView, type Place } from "./ownView.ts";

const viewport = { width: 390, height: 844 };
const bars: Insets = { top: 52, right: 0, bottom: 60, left: 0 };
const cam = (x: number): Camera => ({ x, y: -200, scale: 33 });
/** The page's map, under a token's window that takes 300 of its bottom. */
const at = (x: number, floor = "ground", view: View = TOP_DOWN): Place => ({ floor, live: { camera: cam(x), viewport, view }, clear: (window) => (window ? { ...bars, bottom: 300 } : bars) });

/** The page of a DM who has moved the map. */
const moved = () => {
  const own = new OwnView();
  own.moves("hand", "ground", null, null);
  return own;
};
const nobody = () => false;
/** The camera and the floor that go out. */
const out = (own: OwnView, now: Place) => {
  const { floor, live } = own.read(now);
  return [live.camera.x, floor];
};

test("the DM's own view stays through every move the app makes, until the DM moves the map", () => {
  const own = moved();
  assert.deepEqual(out(own, at(-100)), [-100, "ground"]);
  own.moves("app", "ground", cam(-100), null);
  assert.deepEqual(out(own, at(-900)), [-100, "ground"]);
  own.moves("app", "ground", cam(-900), null);
  assert.deepEqual(out(own, at(-1200)), [-100, "ground"], "a second turn");
  own.shifts(-10, 0);
  assert.deepEqual(out(own, at(-1210)), [-110, "ground"], "a new size keeps the middle of both");
  assert.deepEqual(own.goes(cam(-1210)), cam(-110));
  own.moves("hand", "ground", cam(-1210), null);
  assert.deepEqual(out(own, at(-1190)), [-1190, "ground"]);
});

test("a map counts as moved once a hand has moved it, and by nothing the app or the layout does", () => {
  const own = new OwnView();
  const unmoved = () => own.read(at(-100)).unmoved;
  assert.ok(unmoved(), "before a scene opens");
  own.moves("opens", "ground", null, null);
  for (const by of ["app", "fits"] as const) {
    own.moves(by, "ground", cam(-100), null);
    assert.ok(unmoved(), by);
  }
  own.moves("fits", "ground", cam(-100), { cam: cam(-100), out: cam(-140) });
  assert.deepEqual(own.goes(cam(-100)), cam(-100), "what a fit works out for the others is nothing until a hand has moved the map");
  own.shifts(5, 5);
  assert.ok(unmoved(), "layout");
  own.moves("hand", "ground", cam(-100), null);
  own.moves("app", "ground", cam(-100), null);
  assert.equal(unmoved(), false);
  own.moves("opens", "ground", cam(-900), null);
  assert.ok(unmoved(), "another scene");
  assert.deepEqual(out(own, at(-300)), [-300, "ground"]);
});

test("a token's window over the map counts for the DM's own view, and not once the app has moved the map for it", () => {
  const own = moved();
  assert.equal(own.read(at(-100)).clear().bottom, 300);
  own.moves("app", "ground", cam(-100), null);
  assert.equal(own.read(at(-900)).clear().bottom, 60);
});

test("a worked-out camera goes out as it stands on the ground every player knows, wherever the map goes with it", () => {
  const own = new OwnView();
  own.moves("hand", "ground", null, { cam: cam(-100), out: cam(-140) });
  assert.deepEqual([out(own, at(-100)), own.goes(cam(-100))], [[-140, "ground"], cam(-140)]);
  own.shifts(30, 0);
  assert.deepEqual(out(own, at(-70)), [-110, "ground"], "a new size shifts both");
  own.moves("app", "ground", cam(-70), null);
  assert.deepEqual(out(own, at(-900)), [-110, "ground"], "the app's own move leaves it");
  own.moves("fits", "ground", cam(-70), { cam: cam(-50), out: cam(-60) });
  assert.deepEqual(out(own, at(-50)), [-60, "ground"], "a fit worked out again");
  own.toFloor("upper", { floor: "ground", camera: cam(-50) }, { tokenId: null, byItself: true }, nobody);
  own.moves("fits", "upper", cam(-50), { cam: cam(-40), out: cam(-45) });
  assert.deepEqual(out(own, at(-40, "upper")), [-60, "ground"], "but not the one on the floor the app went to");
  own.moves("hand", "ground", cam(-40), null);
  assert.deepEqual(out(own, at(-20)), [-20, "ground"], "a gesture's map goes as it stands");
  own.moves("opens", "ground", null, { cam: cam(-100), out: cam(-140) });
  assert.deepEqual(out(own, at(-100)), [-100, "ground"], "a scene that opens on the app's own view has none of its own");
});

test("the DM's own view goes to another floor with their own switch and with one of the party, and with nobody else", () => {
  const thorn = (id: string) => id === "thorn";
  const cases = [
    [{ tokenId: null, byItself: false }, "upper", "their own switch"],
    [{ tokenId: "thorn", byItself: true }, "upper", "one of the party changed floor"],
    [{ tokenId: "lurker", byItself: true }, "ground", "another creature did"],
    [{ tokenId: null, byItself: true }, "ground", "the turn"],
  ] as const;
  for (const [by, floor, what] of cases) {
    const away = moved();
    away.moves("app", "ground", cam(-100), null);
    away.toFloor("upper", { floor: "ground", camera: cam(-900) }, by, thorn);
    assert.deepEqual(out(away, at(-900, "upper")), [-100, floor], `${what}, with the map elsewhere`);
    const there = moved();
    there.toFloor("upper", { floor: "ground", camera: cam(-100) }, by, thorn);
    assert.deepEqual(out(there, at(-100, "upper")), [-100, floor], `${what}, with the map as the DM put it`);
  }
});

test("the DM's own view stays kept as the floor shown is removed, and leaves that floor with the map", () => {
  const own = moved();
  own.moves("app", "ground", cam(-100), null);
  own.toFloor("cellar", { floor: "ground", camera: cam(-900) }, null, nobody);
  assert.deepEqual(out(own, at(-900, "cellar")), [-100, "cellar"]);
  own.toFloor("upper", { floor: "cellar", camera: cam(-900) }, { tokenId: null, byItself: true }, nobody);
  own.toFloor("ground", { floor: "upper", camera: cam(-900) }, null, nobody);
  assert.deepEqual(out(own, at(-900)), [-100, "cellar"], "the floor it was on still stands");
  const plain = moved();
  plain.toFloor("cellar", { floor: "ground", camera: cam(-100) }, null, nobody);
  assert.deepEqual(out(plain, at(-100, "cellar")), [-100, "cellar"]);
});

/** The middle that goes out. */
const middle = (own: OwnView, now: Place) => {
  const { live, clear } = own.read(now);
  return focusFromStage(live, clear());
};
const close = (a: ReturnType<typeof middle>, b: ReturnType<typeof middle>, what: string) => {
  for (const k of ["x", "y", "zoom"] as const) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${what}: ${k} ${a[k]}, ${b[k]}`);
};

test("a turn of the view turns the DM's own view once, around its own middle, wherever the map stands and however it is turned", () => {
  for (const away of [false, true]) {
    const own = moved();
    if (away) own.moves("app", "ground", cam(-100), null);
    const before = focusFromStage(at(-100).live, bars);
    own.turns(at(away ? -900 : -100), isometric(1), false);
    const turned = own.read(at(-900, "ground", isometric(1)));
    close(focusFromStage(turned.live, turned.clear()), before, `away ${away}`);
    assert.deepEqual(own.read({ ...at(-900, "ground", isometric(1)), clear: () => ({ ...bars, right: 200 }) }).live, turned.live, "a panel that opens over the map moves nothing");
    own.shifts(-40, 0);
    assert.deepEqual(own.goes(cam(-940)), { ...turned.live.camera, x: turned.live.camera.x - 40 }, "a new size shifts it as it is");
  }
});

test("after a turn of the view a panel over the map and a new size of it send the players' maps nothing, nor does a panel the table display", () => {
  const own = moved();
  own.turns(at(-100), isometric(1), false);
  const page = (x: number, clear: Insets = bars): Place => ({ ...at(x, "ground", isometric(1)), clear: () => clear });
  const shot = (now: Place): Sent => {
    const { floor, live, unmoved } = own.read(now);
    return { sceneId: floor, camera: live.camera, view: live.view, unmoved };
  };
  const sent = shot(page(-900));
  const sends = (now: Place, was: Sent | null) => followSends({ on: true, open: true, now: shot(now), sent: was });
  const sheet = page(-900, { ...bars, bottom: 420 });
  assert.equal(sends(sheet, sent), false);
  assert.deepEqual(viewEvent(own.read(sheet).live), viewEvent(own.read(page(-900)).live));
  const from = own.goes(cam(-900));
  own.shifts(-150, 0);
  assert.equal(sends(page(-1050), sentAfterLayout(sent, { from, to: own.goes(cam(-1050)) })), false);
});

test("a turn of the view that works the fit out again keeps a view of the DM's own on another floor, turned, and none on this one", () => {
  const own = moved();
  own.turns(at(-100), isometric(1), true);
  assert.deepEqual(own.goes(cam(-300)), cam(-300));
  own.moves("app", "ground", cam(-100), null);
  own.toFloor("upper", { floor: "ground", camera: cam(-100) }, { tokenId: null, byItself: true }, nobody);
  own.turns(at(-100, "upper"), isometric(1), true);
  own.moves("fits", "upper", cam(-100), { cam: cam(-20), out: cam(-20) });
  close(middle(own, at(-20, "upper", isometric(1))), focusFromStage(at(-100).live, bars), "the ground floor's");
});

test("a hand's map goes out as it stands, and no further out than the players' ground lets it", () => {
  const middle = { x: 195, y: 418 };
  const go = (from: Camera, to: Camera, was = from) => dragged({ from, to, was, least: 33, middle });
  const [near, end] = [{ x: 10, y: 20, scale: 60 }, { x: 10, y: 20, scale: 33 }];
  const over = { x: 300, y: 90 };
  assert.deepEqual(go(near, { x: 30, y: 50, scale: 60 }), { x: 30, y: 50, scale: 60 });
  const crossed = go(near, zoomAt(near, over, 0.2, 5));
  const alone = zoomAt(near, over, 0.2, 33);
  for (const k of ["x", "y", "scale"] as const) assert.ok(Math.abs(crossed[k] - alone[k]) < 1e-9, "past the end it stops where it would without the hidden ground");
  assert.equal(go(end, zoomAt(end, over, 0.5, 5)), end, "at the end already, nothing changes");
  const beyond = zoomAt(end, over, 0.5, 5);
  assert.equal(go(beyond, zoomAt(beyond, over, 0.5, 5), end), end);
  const panned = { ...beyond, x: beyond.x + 50 };
  const out = go(beyond, panned, end);
  assert.equal(out.scale, 33);
  assert.deepEqual([(middle.x - out.x) / 33, (middle.y - out.y) / 33].map((n) => n.toFixed(6)), [(middle.x - panned.x) / panned.scale, (middle.y - panned.y) / panned.scale].map((n) => n.toFixed(6)), "a pan out there takes the others to the DM's middle");
  const [fitted, theirs] = [{ x: 0, y: 0, scale: 20 }, { x: 5, y: 5, scale: 66 }];
  assert.equal(go(fitted, zoomAt(fitted, over, 0.9, 5), theirs).scale.toFixed(4), "59.4000", "a zoom from a fit takes theirs as far out as the DM's");
  const saved = { x: 0, y: 0, scale: 4 };
  assert.deepEqual(go(saved, { ...saved, x: 9 }), { ...saved, x: 9 }, "a saved view from further out goes on as it stands");
});

test("Stage.tsx sets the camera in one place, which asks who moves it", () => {
  const stage = readFileSync(new URL("./Stage.tsx", import.meta.url), "utf8");
  // What a gesture's frame draws, and a frame drawn early, have said so as they were asked for (scheduleCam).
  for (const [write, times] of [["jumpCamera(", 1], ["showGestureCamera(", 1], ["liveCam.write(", 1]] as const) assert.equal(stage.split(write).length - 1, times, write);
});
