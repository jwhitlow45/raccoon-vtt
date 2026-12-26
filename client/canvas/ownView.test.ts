import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { focusFromStage, followSends, sentAfterLayout, type Sent } from "../features/dm/camera.ts";
import { viewEvent } from "../features/dm/tableDisplay.ts";
import { screenToView, zoomAt, type Camera, type Insets } from "../lib/camera.ts";
import { isometric, TOP_DOWN, type View } from "../lib/view.ts";
import { OwnView, type Place } from "./ownView.ts";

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
    const { floor, live, unmoved, whole } = own.read(now);
    return { sceneId: floor, camera: live.camera, view: live.view, unmoved, whole };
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

const free = (c: Camera) => c;
/** The middle of the map beside a token's window. */
const clearSpot = { x: 195, y: 52 + (844 - 52 - 300) / 2 };
const near = (a: { x: number; y: number }, b: { x: number; y: number }, what: string) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-9, `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
const none = () => assert.fail("a hand has moved the map");

test("a hand takes the others to what is in the middle of the DM's map, by its own factor from the zoom they had, and no further out than the players' ground lets it", () => {
  const own = moved();
  own.moves("hand", "ground", cam(-100), { cam: cam(-100), out: { x: 9, y: 9, scale: 54 } });
  const over = { x: 300, y: 90 };
  let mine = cam(-100);
  const others = own.theirs(mine, none);
  assert.deepEqual(others, { x: 9, y: 9, scale: 54 });
  for (const [factor, zoom, what] of [[0.9, 48.6, "out"], [0.2, 27, "past their end"], [0.4, 27, "still past it"], [2, 108, "back in, by the whole factor"], [1, 54, "a pan"]] as const) {
    const to = { ...zoomAt(cam(-100), over, factor, 5), x: factor * 70 };
    assert.ok(own.grips({ ...at(0), live: { ...at(0).live, camera: mine } }, to, { others, factor, drags: factor === 1 }, 27, free), what);
    mine = to;
    const theirs = own.goes(mine);
    assert.ok(Math.abs(theirs.scale - zoom) < 1e-9, `${what}: ${theirs.scale}`);
    near(screenToView(theirs, clearSpot), screenToView(mine, clearSpot), what);
  }
});

test("a hand sends the DM's own camera as it stands where the others have its zoom", () => {
  const own = moved();
  const to = { x: -40, y: -90, scale: 33 };
  own.grips(at(-100, "ground", isometric(0)), to, { others: cam(-100), factor: 1, drags: true }, 5, free);
  assert.equal(own.goes(to), to);
});

test("a hand that moves neither map sends nothing, and at the end of the DM's own zoom takes the others on", () => {
  const own = moved();
  own.moves("app", "ground", cam(-100), null);
  assert.equal(own.grips(at(-300), cam(-300), { others: cam(-100), factor: 1, drags: false }, 5, free), false);
  assert.deepEqual(own.goes(cam(-300)), cam(-100), "kept while the app has the map elsewhere");
  assert.equal(own.grips(at(-300), cam(-300), { others: cam(-100), factor: 0.5, drags: false }, 33, free), false, "at the end of both");
  assert.ok(own.grips(at(-300), cam(-300), { others: cam(-100), factor: 0.5, drags: false }, 5, free));
  assert.equal(own.goes(cam(-300)).scale, 16.5);
  const opened = new OwnView();
  assert.equal(opened.grips(at(-300), cam(-300), { others: { ...cam(-300), scale: 20 }, factor: 1, drags: false }, 5, free), false);
  assert.ok(opened.read(at(-300)).unmoved);
  assert.equal(moved().grips(at(-300), cam(-300), { others: cam(-300), factor: 1, drags: true }, 5, free), false, "a drag at the edge of both");
});

test("what goes out is held on the scene from where it stood, in the part of the map its middle is taken from", () => {
  const own = moved();
  const [was, held] = [{ x: 9, y: 9, scale: 54 }, { x: 1, y: 2, scale: 54 }];
  own.moves("hand", "ground", cam(-100), { cam: cam(-100), out: was });
  const asked: unknown[] = [];
  own.grips(at(-100), cam(-130), { others: was, factor: 1, drags: true }, 5, (...of) => {
    asked.push(of.slice(1));
    return held;
  });
  assert.deepEqual([asked, own.goes(cam(-130))], [[[was, { ...bars, bottom: 300 }]], held]);
});

test("the others' zoom is that of the first view worked out for them until a hand has moved the map, whatever this screen's came to", () => {
  const own = new OwnView();
  own.moves("fits", "ground", null, { cam: cam(-100), out: cam(-140) });
  own.moves("app", "ground", cam(-100), null);
  const first = { x: 3, y: 4, scale: 21 };
  assert.equal(own.theirs(cam(-300), () => first), first);
  const asked: Camera[] = [];
  assert.ok(own.grips(at(-300), cam(-310), { others: first, factor: 1, drags: true }, 5, (c, was) => [c, asked.push(was)][0] as Camera));
  assert.deepEqual(asked, [first]);
  assert.equal(own.theirs(cam(-310), none).scale, 21);
});

test("after a turn has taken the map from the others a zoom is theirs too, where they are, and the first drag brings them along", () => {
  const own = moved();
  own.moves("turn", "ground", cam(-100), null);
  const over = { x: 300, y: 90 };
  let mine = cam(-900);
  const spotOf = () => screenToView(own.goes(mine), { x: 195, y: 52 + (844 - 112) / 2 });
  const [stood, asked] = [spotOf(), [] as unknown[]];
  const hand = (to: Camera, factor: number, drags = false) => {
    const moves = own.grips({ ...at(0), live: { ...at(0).live, camera: mine } }, to, { others: own.theirs(mine, none), factor, drags }, 5, (c, _was, within) => [c, asked.push(within)][0] as Camera);
    mine = to;
    return moves;
  };
  assert.ok(hand(zoomAt(mine, over, 1.5, 5), 1.5));
  near(own.goes(mine).scale === 49.5 ? spotOf() : { x: Number.NaN, y: 0 }, stood, "in");
  assert.ok(hand(mine, 0.5), "the DM's own map at its end");
  near(spotOf(), stood, "out");
  assert.equal(own.goes(mine).scale, 24.75);
  assert.deepEqual(asked, [bars, bars], "a token's window over the map is no part of what they have");
  const before = own.goes(mine);
  assert.ok(hand({ ...mine, x: mine.x + 5 }, 1), "the slip of a tap moves the DM's own map");
  assert.equal(own.goes(mine), before);
  own.moves("app", "ground", mine, null);
  assert.ok(hand(zoomAt(mine, over, 2, 5), 2));
  near(spotOf(), stood, "a window opened since");
  assert.ok(hand({ ...mine, x: mine.x + 30 }, 1, true));
  near(screenToView(own.goes(mine), clearSpot), screenToView(mine, clearSpot), "a drag");
  assert.ok(hand(zoomAt(mine, over, 2, 5), 2));
  near(screenToView(own.goes(mine), clearSpot), screenToView(mine, clearSpot), "and the zoom after it");
});

test("Bring everyone here takes the others to the middle of the DM's map at the zoom they have, and the next zoom goes on from there", () => {
  for (const by of ["app", "turn"] as const) {
    const own = moved();
    own.moves("hand", "ground", cam(-100), { cam: cam(-100), out: { x: 9, y: 9, scale: 54 } });
    own.moves(by, "ground", cam(-100), null);
    const mine = { ...cam(-900), scale: 47 };
    const place = { ...at(0), live: { ...at(0).live, camera: mine } };
    const { camera: brought } = own.brings(place, none);
    assert.equal(brought.scale, 54, "never the DM's own zoom, which can go by what only they know");
    near(screenToView(brought, clearSpot), screenToView(mine, clearSpot), by);
    assert.equal(own.goes(mine), brought);
    const zoomed = zoomAt(mine, { x: 300, y: 90 }, 2, 5);
    assert.ok(own.grips(place, zoomed, { others: brought, factor: 2, drags: false }, 5, free));
    near(screenToView(own.goes(zoomed), clearSpot), screenToView(zoomed, clearSpot), `a zoom after ${by}`);
  }
  const opened = new OwnView();
  const first = { x: 3, y: 4, scale: 21 };
  assert.equal(opened.brings(at(-300), () => first).camera.scale, 21);
  assert.equal(opened.read(at(-300)).unmoved, false);
});

test("a map fitted whole is all of the floor for the others, through whatever this app does, until a hand moves it", () => {
  const fitted = () => {
    const own = new OwnView();
    own.moves("hand", "ground", null, { cam: cam(-100), out: cam(-100), whole: true });
    return own;
  };
  const whole = (own: OwnView, x = -100) => own.read(at(x)).whole;
  const own = fitted();
  own.moves("fits", "ground", cam(-100), { cam: cam(-120), out: cam(-120) });
  own.turns(at(-120), isometric(1), true);
  own.shifts(5, 0);
  assert.ok(whole(own), "worked out again");
  assert.deepEqual([own.brings(at(-120), none).whole, whole(own)], [true, true], "Bring everyone here");
  // A tap's slip moves the DM's own screen alone.
  const slip = { ...cam(-120), x: -115 };
  assert.ok(own.grips(at(-120), slip, { others: cam(-120), factor: 1, drags: false }, 5, free));
  assert.deepEqual([whole(own), own.goes(slip)], [true, cam(-120)]);
  const far = fitted();
  assert.ok(far.grips(at(-100), { ...cam(-80), scale: 20 }, { others: cam(-100), factor: 0.5, drags: false }, 33, free));
  assert.deepEqual([whole(far), far.goes({ ...cam(-80), scale: 20 })], [true, cam(-100)], "a zoom out on the DM's screen alone, past the end of theirs");
  own.moves("app", "ground", slip, null);
  assert.ok(whole(own), "a pan by the app");
  assert.equal(own.brings(at(-900), none).whole, false, "the DM's map is not on all of it now");
  assert.equal(whole(own), false);
  const hands: [string, (own: OwnView) => void][] = [
    ["a drag", (o) => o.grips(at(-100), cam(-60), { others: cam(-100), factor: 1, drags: true }, 5, free)],
    ["a zoom", (o) => o.grips(at(-100), { ...cam(-100), scale: 40 }, { others: cam(-100), factor: 40 / 33, drags: false }, 5, free)],
    ["a press", (o) => o.moves("hand", "ground", cam(-100), { cam: cam(0), out: cam(0) })],
    ["another scene", (o) => o.moves("opens", "ground", null, { cam: cam(0), out: cam(0), whole: true })],
    ["a zoom after a turn", (o) => {
      o.moves("turn", "ground", cam(-100), null);
      o.grips(at(-900), { ...cam(-900), scale: 40 }, { others: cam(-100), factor: 40 / 33, drags: false }, 5, free);
    }],
  ];
  for (const [what, move] of hands) {
    const o = fitted();
    move(o);
    assert.equal(whole(o), false, what);
  }
});

test("a drag further into the edge the DM's own map stands at brings the others there, whatever kept them elsewhere", () => {
  for (const by of ["app", "turn"] as const) {
    const own = moved();
    own.moves(by, "ground", cam(-100), null);
    assert.ok(own.grips(at(-300), cam(-300), { others: cam(-100), factor: 1, drags: true }, 5, free), by);
    assert.deepEqual(out(own, at(-300)), [-300, "ground"], by);
  }
});

test("once a token's window over the map has shut, a drag further into the edge brings the others to the middle that the DM's own map has now", () => {
  const own = moved();
  const mine = cam(-300);
  own.grips(at(-300), mine, { others: cam(-100), factor: 1.5, drags: false }, 5, free);
  const under = own.goes(mine);
  near(screenToView(under, clearSpot), screenToView(mine, clearSpot), "beside the window");
  const open = { ...at(-300), clear: () => bars };
  assert.ok(own.grips(open, mine, { others: under, factor: 1, drags: true }, 5, free));
  const clearNow = { x: 195, y: 52 + (844 - 112) / 2 };
  near(screenToView(own.goes(mine), clearNow), screenToView(mine, clearNow), "with all of the map in sight");
});

test("on the floor a turn has gone to without the others a zoom sends nothing, and back where the DM left the map it is theirs", () => {
  const away = { tokenId: null, byItself: true };
  const own = moved();
  own.toFloor("upper", { floor: "ground", camera: cam(-100) }, away, nobody);
  assert.ok(own.grips(at(-100, "upper"), { ...cam(-100), scale: 50 }, { others: cam(-100), factor: 1.5, drags: false }, 5, free));
  assert.deepEqual([own.read(at(-100, "upper")).floor, own.goes({ ...cam(-100), scale: 50 })], ["ground", cam(-100)]);
  own.toFloor("ground", { floor: "upper", camera: { ...cam(-100), scale: 50 } }, away, nobody);
  assert.deepEqual(out(own, at(-300)), [-100, "ground"], "a zoom upstairs has moved the DM's own map");
  const still = moved();
  still.toFloor("upper", { floor: "ground", camera: cam(-100) }, away, nobody);
  still.toFloor("ground", { floor: "upper", camera: cam(-100) }, away, nobody);
  assert.ok(still.grips(at(-100), { ...cam(-120), scale: 50 }, { others: cam(-100), factor: 50 / 33, drags: false }, 5, free));
  assert.deepEqual(out(still, at(-120)), [-120, "ground"]);
});

test("Stage.tsx sets the camera in one place, which asks who moves it", () => {
  const stage = readFileSync(new URL("./Stage.tsx", import.meta.url), "utf8");
  // What a gesture's frame draws, and a frame drawn early, have said so as they were asked for (scheduleCam).
  for (const [write, times] of [["jumpCamera(", 1], ["showGestureCamera(", 1], ["liveCam.write(", 1]] as const) assert.equal(stage.split(write).length - 1, times, write);
});
