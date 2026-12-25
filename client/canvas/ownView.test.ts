import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { focusFromStage, followSends, sentAfterLayout, type Sent } from "../features/dm/camera.ts";
import { viewEvent } from "../features/dm/tableDisplay.ts";
import { pinchCamera, screenToView, zoomAt, type Camera, type Insets, type Point } from "../lib/camera.ts";
import type { Grip } from "../lib/gestures.ts";
import { isometric, TOP_DOWN, type View } from "../lib/view.ts";
import { alongside, OwnView, type Place } from "./ownView.ts";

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

/** Where a spot of `from`'s map stands on `to`'s screen. */
const across = (from: Camera, p: Point, to: Camera): Point => {
  const at = screenToView(from, p);
  return { x: at.x * to.scale + to.x, y: at.y * to.scale + to.y };
};
const near = (a: Camera, b: Camera, what: string) => {
  for (const k of ["x", "y", "scale"] as const) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
};

test("the others' map zooms by the hand's factor around the spot the hand is on, and no further out than the players' ground lets it", () => {
  const over = { x: 300, y: 90 };
  const [mine, others] = [{ x: 10, y: 20, scale: 30 }, { x: -40, y: 90, scale: 54 }];
  const zoom = (cam: Camera, theirs: Camera, factor: number, ends: number, least: number) => {
    const grip: Grip = { cam, others: theirs, at: over, to: over, factor };
    const to = zoomAt(cam, over, factor, ends);
    return [to, alongside(grip, to, least)] as const;
  };
  const [to, along] = zoom(mine, mine, 0.9, 20, 27);
  assert.equal(along, to, "one map, and the DM's camera is what goes out");
  const [, apart] = zoom(mine, others, 0.9, 20, 27);
  near(apart, zoomAt(others, across(mine, over, others), 0.9, 27), "two maps");
  // Past the players' end and back in: the hand's factors count from there, whatever this screen's own end is.
  const [out, held] = zoom(mine, mine, 0.2, 20, 25);
  near(held, zoomAt(mine, over, 0.2, 25), "past the end");
  const [, back] = zoom(out, held, 2, 20, 25);
  assert.equal(back.scale, 50);
  assert.deepEqual([across(out, over, held), across(out, over, back)].map((p) => [p.x.toFixed(6), p.y.toFixed(6)]), [["300.000000", "90.000000"], ["300.000000", "90.000000"]]);
  const saved = { x: 0, y: 0, scale: 4 };
  near(zoom(saved, saved, 0.9, 20, 25)[1], saved, "a saved view from further out than any hand goes stays there");
});

test("a pan takes the others' map as many squares, and a pinch at the end of the zoom keeps its shift", () => {
  const [mine, others] = [{ x: 10, y: 20, scale: 20 }, { x: -40, y: 90, scale: 50 }];
  const pan: Grip = { cam: mine, others, at: { x: 100, y: 100 }, to: { x: 140, y: 80 }, factor: 1 };
  near(alongside(pan, { ...mine, x: 50, y: 0 }, 33), { x: -40 + 100, y: 90 - 50, scale: 50 }, "two squares across, one up");
  const end = { x: 10, y: 20, scale: 33 };
  const [mid, to] = [{ x: 200, y: 400 }, { x: 240, y: 400 }];
  const pinched = pinchCamera({ cam: end, mid, dist: 200 }, { mid: to, dist: 100 }, 11);
  const out = alongside({ cam: end, others: end, at: mid, to, factor: 0.5 }, pinched, 33);
  assert.equal(out.scale, 33);
  assert.ok(Math.abs(out.x - end.x - (40 * 33) / 16.5) < 1e-9 && Math.abs(out.y - end.y) < 1e-9, JSON.stringify(out));
});

test("after a move of the app's own a hand takes the others from where the DM's map stands, at the zoom they had", () => {
  const own = moved();
  const others = { x: 0, y: 0, scale: 54 };
  own.moves("hand", "ground", cam(-100), { cam: cam(-100), out: others });
  assert.equal(own.held(at(-100)), others);
  own.moves("app", "ground", cam(-100), null);
  const held = own.held(at(-300));
  assert.equal(held.scale, 54);
  // A token's window stands over the map as the hand takes it.
  const middle = { x: 195, y: 52 + (844 - 52 - 300) / 2 };
  const [a, b] = [screenToView(held, middle), screenToView(cam(-300), middle)];
  assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9, `${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
  const plain = moved();
  plain.moves("app", "ground", cam(-100), null);
  assert.deepEqual(plain.held(at(-300)), cam(-300));
});

test("a zoom out past the players' end leaves them where they were, also where the app has the DM's map elsewhere", () => {
  const over = { x: 300, y: 90 };
  const wheel = (own: OwnView, x: number) => {
    const now = at(x);
    const wanted = zoomAt(cam(x), over, 0.5, 5);
    own.grips(now, { cam: cam(x), others: own.held(now), at: over, to: over, factor: 0.5 }, { wanted, cam: wanted }, 33, (c) => c);
    return own.goes(wanted);
  };
  const own = moved();
  near(wheel(own, -100), cam(-100), "on the map the others have");
  const kept = moved();
  kept.moves("app", "ground", cam(-100), null);
  assert.deepEqual(wheel(kept, -300), cam(-100));
  const opened = new OwnView();
  wheel(opened, -100);
  assert.equal(opened.read(at(-100)).unmoved, true, "a map nobody else saw move");
});

test("a press that only the DM's screen has to move for leaves the others where they are, and a hand takes them on from the DM's map", () => {
  const own = moved();
  own.moves("hand", "ground", cam(-100), { cam: cam(-500), out: cam(-100), apart: true });
  assert.deepEqual(out(own, at(-500)), [-100, "ground"]);
  assert.deepEqual(own.held(at(-500)), cam(-500));
});

test("Stage.tsx sets the camera in one place, which asks who moves it", () => {
  const stage = readFileSync(new URL("./Stage.tsx", import.meta.url), "utf8");
  // What a gesture's frame draws, and a frame drawn early, have said so as they were asked for (scheduleCam).
  for (const [write, times] of [["jumpCamera(", 1], ["showGestureCamera(", 1], ["liveCam.write(", 1]] as const) assert.equal(stage.split(write).length - 1, times, write);
});
