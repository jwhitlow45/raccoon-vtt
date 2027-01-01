import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pick, rng } from "#shared/testutil.ts";
import { focusFromStage, focusSent, followSends, sentAfterLayout, type Sent } from "../features/dm/camera.ts";
import { viewEvent } from "../features/dm/tableDisplay.ts";
import { cameraAt, clampScale, screenToView, viewToScreen, zoomAt, type Camera, type Insets, type Point } from "../lib/camera.ts";
import { isometric, TOP_DOWN, toView, toWorld, type View } from "../lib/view.ts";
import type { FloorAim } from "../state/types.ts";
import { forAll, OwnView, type Place } from "./ownView.ts";

const viewport = { width: 390, height: 844 };
const bars: Insets = { top: 52, right: 0, bottom: 60, left: 0 };
const cam = (x: number): Camera => ({ x, y: -200, scale: 33 });
/** How a hand zooms the others on a floor that lets them out to this. */
const zoomsTo = (least: number): Place["zooms"] => (zoom, factor) => clampScale(zoom * factor, Math.min(least, zoom));
/** The page's map, under a token's window that takes 300 of its bottom. */
const at = (x: number, floor = "ground", view: View = TOP_DOWN): Place => ({ floor, live: { camera: cam(x), viewport, view }, clear: (window) => (window ? { ...bars, bottom: 300 } : bars), zooms: zoomsTo(5) });

/** The same page with its map at a camera. */
const under = (camera: Camera): Place => ({ ...at(0), live: { ...at(0).live, camera } });

/** The page of a DM who has moved the map. */
const moved = () => {
  const own = new OwnView();
  own.moves("hand", "ground", null, cam(-100));
  return own;
};
/** The middle of the map beside a token's window, and of all that the bars leave. */
const clearSpot = { x: 195, y: 52 + (844 - 52 - 300) / 2 };
const barsSpot = { x: 195, y: 52 + (844 - 112) / 2 };
const near = (a: Point, b: Point, what: string) => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-9, `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);
/** The square in the middle of a map from above that the others have. */
const middleOf = (camera: Camera): Point => screenToView(camera, barsSpot);
const nobody = { openly: () => false, seen: () => false };
/** The camera and the floor that go out. */
const out = (own: OwnView, now: Place) => {
  const { floor, live } = own.read(now);
  return [live.camera.x, floor];
};

test("the DM's own view stays through every move the app makes, until the DM moves the map", () => {
  const own = moved();
  assert.deepEqual(out(own, at(-100)), [-100, "ground"]);
  own.moves(undefined, "ground", cam(-100), cam(-900));
  assert.deepEqual(out(own, at(-900)), [-100, "ground"]);
  own.moves(undefined, "ground", cam(-900), cam(-1200));
  assert.deepEqual(out(own, at(-1200)), [-100, "ground"], "a second turn");
  own.shifts(-10, 0);
  assert.deepEqual(out(own, at(-1210)), [-110, "ground"], "a new size keeps the middle of both");
  assert.deepEqual(own.goes(cam(-1210)), cam(-110));
  own.moves("hand", "ground", cam(-1210), cam(-1190));
  assert.deepEqual(out(own, at(-1190)), [-1190, "ground"]);
});

test("a map counts as moved once a hand has moved it, and by nothing the app or the layout does", () => {
  const own = new OwnView();
  const unmoved = () => own.read(at(-100)).unmoved;
  assert.ok(unmoved(), "before a scene opens");
  own.moves("opens", "ground", null, cam(-100));
  for (const by of [undefined, "fits"] as const) {
    own.moves(by, "ground", cam(-100), cam(-120));
    assert.ok(unmoved(), by ?? "app");
  }
  own.moves("fits", "ground", cam(-100), { cam: cam(-100), out: cam(-140) });
  assert.deepEqual(own.goes(cam(-100)), cam(-100), "what a fit works out for the others is nothing until a hand has moved the map");
  own.shifts(5, 5);
  assert.ok(unmoved(), "layout");
  own.moves("hand", "ground", cam(-100), cam(-110));
  own.moves(undefined, "ground", cam(-110), cam(-900));
  assert.equal(unmoved(), false);
  own.moves("opens", "ground", cam(-900), cam(-300));
  assert.ok(unmoved(), "another scene");
  assert.deepEqual(out(own, at(-300)), [-300, "ground"]);
});

test("a token's window over the map counts for the DM's own view, and not once the app has moved the map for it", () => {
  const own = moved();
  near(own.read(at(-100)).middle(), screenToView(cam(-100), clearSpot), "the DM's own view");
  own.moves(undefined, "ground", cam(-100), cam(-900));
  near(own.read(at(-900)).middle(), screenToView(cam(-100), barsSpot), "with the map elsewhere");
});

test("the others stay at the middle they were sent last through the DM's zoom, a turn of the view and Follow me coming on again, whatever window has opened or shut over the DM's map since", () => {
  const own = moved();
  const sent = own.read(at(-100)).middle();
  own.sends({ at: sent, whole: false, live: at(0).live });
  own.moves(undefined, "ground", cam(-100), cam(-900));
  assert.equal(own.read(at(-900)).middle(), sent, "sent again");
  const zoomed = { ...cam(-900), scale: 66 };
  assert.ok(own.grips(at(-900), zoomed, { others: cam(-100), factor: 2, drags: false }, free));
  assert.deepEqual([own.read(at(-900)).middle(), own.goes(zoomed).scale], [sent, 66]);
  near(viewToScreen(own.goes(zoomed), toView(TOP_DOWN, sent)), clearSpot, "where the DM's screen had it, for the display");
  own.turns(at(-900), isometric(1), false);
  assert.equal(own.read(at(-900, "ground", isometric(1))).middle(), sent, "in another view");
  near(viewToScreen(own.goes(zoomed), toView(isometric(1), sent)), clearSpot, "and there again");
  const { camera } = own.brings(at(-300), none);
  own.moves(undefined, "ground", cam(-300), cam(-900));
  near(own.read(at(-900)).middle(), screenToView(camera, clearSpot), "after Bring everyone here");
  own.moves("hand", "ground", cam(-900), cam(-500));
  own.moves(undefined, "ground", cam(-500), cam(-900));
  near(own.read(at(-900)).middle(), screenToView(cam(-500), barsSpot), "a map the DM has moved since is not where they were sent");
});

test("a worked-out camera goes out as it stands on the ground every player knows, wherever the map goes with it", () => {
  const own = new OwnView();
  own.moves("hand", "ground", null, { cam: cam(-100), out: cam(-140) });
  assert.deepEqual([out(own, at(-100)), own.goes(cam(-100))], [[-140, "ground"], cam(-140)]);
  own.shifts(30, 0);
  assert.deepEqual(out(own, at(-70)), [-110, "ground"], "a new size shifts both");
  own.moves(undefined, "ground", cam(-70), cam(-900));
  assert.deepEqual(out(own, at(-900)), [-110, "ground"], "the app's own move leaves it");
  own.moves("fits", "ground", cam(-70), { cam: cam(-50), out: cam(-60) });
  assert.deepEqual(out(own, at(-50)), [-60, "ground"], "a fit worked out again");
  own.toFloor("upper", { floor: "ground", camera: cam(-50) }, { tokenId: null, byItself: true }, nobody);
  own.moves("fits", "upper", cam(-50), { cam: cam(-40), out: cam(-45) });
  assert.deepEqual(out(own, at(-40, "upper")), [-60, "ground"], "but not the one on the floor the app went to");
  own.moves("hand", "ground", cam(-40), cam(-20));
  assert.deepEqual(out(own, at(-20)), [-20, "ground"], "a gesture's map goes as it stands");
  own.moves("opens", "ground", null, { cam: cam(-100), out: cam(-140) });
  assert.deepEqual(out(own, at(-100)), [-100, "ground"], "a scene that opens on the app's own view has none of its own");
});

test("the DM's own view goes to another floor with their own switch and with one of the party, and with nobody else", () => {
  const thorn = { openly: (id: string) => id === "thorn", seen: (id: string) => id !== "lurker" };
  const cases = [
    [{ tokenId: null, byItself: false, to: "floor" }, "upper", "their own switch"],
    [{ tokenId: null, byItself: false }, "ground", "a switch that does not say what it is for"],
    [{ tokenId: null, byItself: false, to: ["goblin"] }, "upper", "a press on a creature every player sees there"],
    [{ tokenId: null, byItself: false, to: ["lurker"] }, "ground", "a press on one they do not"],
    [{ tokenId: null, byItself: false, to: ["thorn", "lurker"] }, "ground", "a press on two, one of them hidden"],
    [{ tokenId: "goblin", byItself: true }, "ground", "a creature of the DM's changed floor in sight"],
    [{ tokenId: "thorn", byItself: true }, "upper", "one of the party changed floor"],
    [{ tokenId: "lurker", byItself: true }, "ground", "another creature did"],
    [{ tokenId: null, byItself: true }, "ground", "the turn"],
  ] as const;
  for (const [by, floor, what] of cases) {
    const away = moved();
    away.moves(undefined, "ground", cam(-100), cam(-900));
    away.toFloor("upper", { floor: "ground", camera: cam(-900) }, by, thorn);
    assert.deepEqual(out(away, at(-900, "upper")), [-100, floor], `${what}, with the map elsewhere`);
    const there = moved();
    there.toFloor("upper", { floor: "ground", camera: cam(-100) }, by, thorn);
    assert.deepEqual(out(there, at(-100, "upper")), [-100, floor], `${what}, with the map as the DM put it`);
  }
});

test("the DM's own view stays kept as the floor shown is removed, and leaves that floor with the map", () => {
  const own = moved();
  own.moves(undefined, "ground", cam(-100), cam(-900));
  own.toFloor("cellar", { floor: "ground", camera: cam(-900) }, null, nobody);
  assert.deepEqual(out(own, at(-900, "cellar")), [-100, "cellar"]);
  own.toFloor("upper", { floor: "cellar", camera: cam(-900) }, { tokenId: null, byItself: true }, nobody);
  own.toFloor("ground", { floor: "upper", camera: cam(-900) }, null, nobody);
  assert.deepEqual(out(own, at(-900)), [-100, "cellar"], "the floor it was on still stands");
  const plain = moved();
  plain.toFloor("cellar", { floor: "ground", camera: cam(-100) }, null, nobody);
  assert.deepEqual(out(plain, at(-100, "cellar")), [-100, "cellar"]);
});

/** What goes out. */
const middle = (own: OwnView, now: Place) => {
  const { live, middle: at } = own.read(now);
  return focusSent({ live, at: at(), whole: false });
};
const close = (a: ReturnType<typeof middle>, b: ReturnType<typeof middle>, what: string) => {
  for (const k of ["x", "y", "zoom"] as const) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${what}: ${k} ${a[k]}, ${b[k]}`);
};

test("a turn of the view turns the DM's own view once, around its own middle, wherever the map stands and however it is turned", () => {
  for (const away of [false, true]) {
    const own = moved();
    if (away) own.moves(undefined, "ground", cam(-100), cam(-900));
    const before = focusFromStage(at(-100).live, bars);
    own.turns(at(away ? -900 : -100), isometric(1), false);
    const turned = own.read(at(-900, "ground", isometric(1)));
    close(focusSent({ ...turned, at: turned.middle(), whole: false }), before, `away ${away}`);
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
    const { floor, live, stood, unmoved, whole, again } = own.read(now);
    return { sceneId: floor, camera: stood, view: live.view, unmoved, whole, again };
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
  own.moves(undefined, "ground", cam(-100), cam(-300));
  own.toFloor("upper", { floor: "ground", camera: cam(-100) }, { tokenId: null, byItself: true }, nobody);
  own.turns(at(-100, "upper"), isometric(1), true);
  own.moves("fits", "upper", cam(-100), { cam: cam(-20), out: cam(-20) });
  close(middle(own, at(-20, "upper", isometric(1))), focusFromStage(at(-100).live, bars), "the ground floor's");
});

/** The page of a DM whose switch of the view took the middle of their map 10 squares from where it was, and the others', and a drag of a finger that comes down for it, unless it is still `on`. */
const switched = () => {
  const own = moved();
  own.turns(at(-100), TOP_DOWN, false, cam(-430));
  own.moves(undefined, "ground", cam(-100), cam(-430));
  return own;
};
const drags = (own: OwnView, from: number, to: number, on = own.goes(cam(from))): Camera => {
  own.grips(at(from), cam(to), { others: on, factor: 1, drags: true }, free);
  return on;
};
const is = (own: OwnView, screen: number, x: number, what: string) => assert.ok(Math.abs(own.goes(cam(screen)).x - x) < 1e-6, `${what}: ${own.goes(cam(screen)).x}, not ${x}`);

test("after a switch of the view the first drag moves the others by the hand's own squares, each later one by as many again until they are at the DM's middle, and a zoom or a slip brings them no closer", () => {
  const own = switched();
  is(own, -430, -100, "the switch");
  const first = drags(own, -430, -463);
  is(own, -463, -133, "a square by hand");
  drags(own, -463, -496, first);
  is(own, -496, -166, "and on with the same finger");
  drags(own, -496, -529);
  is(own, -529, -232, "one more square by the next drag, and one closer");
  own.grips(at(-529), cam(-562), { others: own.goes(cam(-529)), factor: 1, drags: false }, free);
  is(own, -562, -265, "a slip");
  drags(own, -562, -892);
  is(own, -892, -892, "nine squares and more");
  drags(own, -892, -925);
  is(own, -925, -925, "and from then on");
});

test("beside a token's window the first drag after a switch of the view goes on from the middle that was sent too", () => {
  const own = moved();
  const sent = screenToView(cam(-100), clearSpot);
  own.sends({ at: sent, whole: false, live: at(0).live });
  // The map turns around the middle of what the bars leave.
  const [view, turned] = [isometric(1), cameraAt(barsSpot, toView(isometric(1), middleOf(cam(-100))), 33)];
  own.turns(at(-100), view, false, turned);
  own.moves(undefined, "ground", cam(-100), turned);
  const on = (camera: Camera): Place => ({ ...at(0), live: { camera, viewport, view } });
  const dragged = { ...turned, x: turned.x + 12, y: turned.y - 7 };
  own.grips(on(turned), dragged, { others: own.goes(turned), factor: 1, drags: true }, free);
  const [was, now] = [turned, dragged].map((camera) => toWorld(view, screenToView(camera, clearSpot))) as [Point, Point];
  near(own.read(on(dragged)).middle(), { x: sent.x + now.x - was.x, y: sent.y + now.y - was.y }, "the hand's own squares");
});

test("the way a switch of the view keeps the others from the DM's middle ends with a fit, a press they come along to, Bring everyone here and a switch back, and with what the app shows the DM until that is over", () => {
  const drag = (own: OwnView, from: number) => (drags(own, from, from - 33), own.goes(cam(from - 33)).x);
  const fit = switched();
  fit.moves("hand", "ground", cam(-430), { cam: cam(-430), out: cam(-430), whole: true });
  assert.equal(drag(fit, -430), -463, "a fit or a press");
  const brought = switched();
  assert.equal(brought.brings(at(-430), () => cam(-100)).camera.x, -430);
  assert.equal(drag(brought, -430), -463, "Bring everyone here");
  const back = switched();
  back.turns(at(-430), TOP_DOWN, false, cam(-100));
  back.moves(undefined, "ground", cam(-430), cam(-100));
  assert.equal(drag(back, -100), -133, "a switch back");
  const shown = () => {
    const own = switched();
    drags(own, -430, -463);
    own.moves("shows", "ground", cam(-463), cam(-1200));
    is(own, -1200, -133, "what the app shows the DM alone");
    return own;
  };
  assert.equal(drag(shown(), -1200), -1233, "the DM drags on from there");
  const over = shown();
  over.moves(undefined, "ground", cam(-1200), cam(-463));
  drags(over, -463, -496);
  is(over, -496, -199, "back where the DM left it");
  const again = shown();
  again.turns(at(-1200), TOP_DOWN, false, cam(-1266));
  again.moves(undefined, "ground", cam(-1200), cam(-1266));
  drags(again, -1266, -1299);
  is(again, -1299, -1233, "a switch of the view there");
  const clear = switched();
  clear.moves(undefined, "ground", cam(-430), cam(-496));
  is(clear, -496, -100, "clear of a window");
  drags(clear, -496, -529);
  is(clear, -529, -199, "a drag beside the window takes the others along by as much as the app moved the map");
});

test("the others come along to a scene or a floor itself, and to creatures that every player sees, not to nothing and not where one of them is hidden", () => {
  const seen = (id: string) => id !== "lurker";
  assert.deepEqual([undefined, "floor", [], ["thorn"], ["thorn", "lurker"]].map((to) => forAll(to as FloorAim | undefined, seen)), [false, true, false, true, false]);
});

const free = (c: Camera) => c;
const none = () => assert.fail("a hand has moved the map");

test("a hand takes the others to what is in the middle of the DM's map, by its own factor from the zoom they had, and no further out than the players' ground lets it", () => {
  const own = moved();
  own.moves("hand", "ground", cam(-100), { cam: cam(-100), out: { x: 9, y: 9, scale: 54 } });
  const over = { x: 300, y: 90 };
  let mine = cam(-100);
  const others = own.theirs(under(mine), none);
  assert.deepEqual(others, { x: 9, y: 9, scale: 54 });
  for (const [factor, zoom, what] of [[0.9, 48.6, "out"], [0.2, 27, "past their end"], [0.4, 27, "still past it"], [2, 108, "back in, by the whole factor"], [1, 54, "a pan"]] as const) {
    const to = { ...zoomAt(cam(-100), over, factor, 5), x: factor * 70 };
    assert.ok(own.grips({ ...under(mine), zooms: zoomsTo(27) }, to, { others, factor, drags: factor === 1 }, free), what);
    mine = to;
    const theirs = own.goes(mine);
    assert.ok(Math.abs(theirs.scale - zoom) < 1e-9, `${what}: ${theirs.scale}`);
    near(screenToView(theirs, clearSpot), screenToView(mine, clearSpot), what);
  }
});

test("a hand sends the DM's own camera as it stands where the others have its zoom", () => {
  const own = moved();
  const to = { x: -40, y: -90, scale: 33 };
  own.grips(at(-100, "ground", isometric(0)), to, { others: cam(-100), factor: 1, drags: true }, free);
  assert.equal(own.goes(to), to);
});

test("a hand that moves neither map sends nothing, and at the end of the DM's own zoom takes the others on", () => {
  const own = moved();
  own.sends({ at: middleOf(cam(-100)), whole: false, live: at(0).live });
  own.moves(undefined, "ground", cam(-100), cam(-300));
  assert.equal(own.grips(at(-300), cam(-300), { others: cam(-100), factor: 1, drags: false }, free), false);
  assert.deepEqual(own.goes(cam(-300)), cam(-100), "kept while the app has the map elsewhere");
  assert.equal(own.grips({ ...at(-300), zooms: zoomsTo(33) }, cam(-300), { others: cam(-100), factor: 0.5, drags: false }, free), false, "at the end of both");
  assert.ok(own.grips(at(-300), cam(-300), { others: cam(-100), factor: 0.5, drags: false }, free));
  assert.equal(own.goes(cam(-300)).scale, 16.5);
  const opened = new OwnView();
  assert.equal(opened.grips(at(-300), cam(-300), { others: { ...cam(-300), scale: 20 }, factor: 1, drags: false }, free), false);
  assert.ok(opened.read(at(-300)).unmoved);
  assert.equal(moved().grips(at(-300), cam(-300), { others: cam(-300), factor: 1, drags: true }, free), false, "a drag at the edge of both");
});

test("what goes out is held on the scene from where it stood, in the part of the map its middle is taken from", () => {
  const own = moved();
  const [was, held] = [{ x: 9, y: 9, scale: 54 }, { x: 1, y: 2, scale: 54 }];
  own.moves("hand", "ground", cam(-100), { cam: cam(-100), out: was });
  const asked: unknown[] = [];
  own.grips(at(-100), cam(-130), { others: was, factor: 1, drags: true }, (...of) => {
    asked.push(of.slice(1));
    return held;
  });
  assert.deepEqual([asked, own.goes(cam(-130))], [[[was, { ...bars, bottom: 300 }]], held]);
});

test("the others' zoom is that of the first view worked out for them until a hand has moved the map, whatever this screen's came to", () => {
  const own = new OwnView();
  own.moves("fits", "ground", null, { cam: cam(-100), out: cam(-140) });
  own.moves(undefined, "ground", cam(-100), cam(-300));
  const first = { x: 3, y: 4, scale: 21 };
  assert.equal(own.theirs(at(-300), () => first), first);
  const asked: Camera[] = [];
  assert.ok(own.grips(at(-300), cam(-310), { others: first, factor: 1, drags: true }, (c, was) => [c, asked.push(was)][0] as Camera));
  assert.deepEqual(asked, [first]);
  assert.equal(own.theirs(at(-310), none).scale, 21);
});

test("after this app has taken the map from the others a zoom is theirs too, where they are, and the first drag brings them along", () => {
  const own = moved();
  own.sends({ at: middleOf(cam(-100)), whole: false, live: at(0).live });
  own.moves(undefined, "ground", cam(-100), cam(-900));
  const over = { x: 300, y: 90 };
  let mine = cam(-900);
  const spotOf = () => screenToView(own.goes(mine), barsSpot);
  const [stood, asked] = [spotOf(), [] as unknown[]];
  const hand = (to: Camera, factor: number, drags = false) => {
    const moves = own.grips(under(mine), to, { others: own.theirs(under(mine), none), factor, drags }, (c, _was, within) => [c, asked.push(within)][0] as Camera);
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
  own.moves(undefined, "ground", mine, { ...mine, y: mine.y - 90 });
  mine = { ...mine, y: mine.y - 90 };
  assert.ok(hand(zoomAt(mine, over, 2, 5), 2));
  near(spotOf(), stood, "a window opened since");
  assert.ok(hand({ ...mine, x: mine.x + 30 }, 1, true));
  near(screenToView(own.goes(mine), clearSpot), screenToView(mine, clearSpot), "a drag");
  assert.ok(hand(zoomAt(mine, over, 2, 5), 2));
  near(screenToView(own.goes(mine), clearSpot), screenToView(mine, clearSpot), "and the zoom after it");
});

test("the first zoom on the view a scene opened on is the others' where they are, and the first drag brings them along", () => {
  const own = new OwnView();
  own.moves("opens", "ground", null, cam(-900));
  const [first, spot] = [cam(-140), { x: 8, y: 9 }];
  own.sends({ at: spot, whole: false, live: at(0).live });
  let mine = cam(-900);
  const hand = (to: Camera, factor: number, drags = false) => {
    const moves = own.grips(under(mine), to, { others: own.theirs(under(mine), () => first), factor, drags }, free);
    mine = to;
    return moves;
  };
  assert.ok(hand({ ...mine, x: mine.x + 5 }, 1), "the slip of a tap");
  assert.ok(own.read(at(-895)).unmoved, "moves the DM's own map alone");
  assert.ok(hand(zoomAt(mine, { x: 300, y: 90 }, 1.5, 5), 1.5));
  const sent = own.read(under(mine));
  assert.deepEqual([sent.unmoved, sent.middle(), sent.live.camera.scale], [false, spot, 49.5]);
  near(screenToView(sent.live.camera, barsSpot), spot, "the middle they were sent, though the first view stops short of it at the map's edge");
  // Sent anew after a window has opened over it, and zoomed once more.
  own.sends({ at: sent.middle(), whole: false, live: at(0).live });
  assert.ok(hand(zoomAt(mine, { x: 20, y: 700 }, 0.5, 5), 0.5));
  near(screenToView(own.goes(mine), barsSpot), spot, "and the next zoom");
  assert.ok(hand({ ...mine, x: mine.x + 30 }, 1, true));
  near(screenToView(own.goes(mine), clearSpot), screenToView(mine, clearSpot), "a drag");
  own.moves("hand", "ground", mine, cam(-500));
  mine = cam(-500);
  assert.ok(hand(zoomAt(mine, { x: 300, y: 90 }, 1.5, 5), 1.5));
  near(screenToView(own.goes(mine), clearSpot), screenToView(mine, clearSpot), "a scene that opens on its saved view is the DM's own from the start");
});

test("Bring everyone here takes the others to the middle of the DM's map at the zoom they have, and the next zoom goes on from there", () => {
  const own = moved();
  own.moves("hand", "ground", cam(-100), { cam: cam(-100), out: { x: 9, y: 9, scale: 54 } });
  const mine = { ...cam(-900), scale: 47 };
  own.moves(undefined, "ground", cam(-100), mine);
  const place = under(mine);
  const { camera: brought } = own.brings(place, none);
  assert.equal(brought.scale, 54, "never the DM's own zoom, which can go by what only they know");
  near(screenToView(brought, clearSpot), screenToView(mine, clearSpot), "brought");
  assert.equal(own.goes(mine), brought);
  const zoomed = zoomAt(mine, { x: 300, y: 90 }, 2, 5);
  assert.ok(own.grips(place, zoomed, { others: brought, factor: 2, drags: false }, free));
  near(screenToView(own.goes(zoomed), clearSpot), screenToView(zoomed, clearSpot), "the zoom after it");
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
  assert.ok(own.grips(at(-120), slip, { others: cam(-120), factor: 1, drags: false }, free));
  assert.deepEqual([whole(own), own.goes(slip)], [true, cam(-120)]);
  const zoomedIn = fitted();
  assert.ok(zoomedIn.grips(at(-100), { ...cam(-95) }, { others: cam(-100), factor: 1, drags: false }, free));
  assert.ok(zoomedIn.grips(at(-95), { ...cam(-300), scale: 66 }, { others: cam(-100), factor: 2, drags: false }, free));
  assert.deepEqual([whole(zoomedIn), zoomedIn.goes({ ...cam(-300), scale: 66 }).x], [false, -300], "the zoom after a slip shares the DM's map");
  const far = fitted();
  assert.ok(far.grips({ ...at(-100), zooms: zoomsTo(33) }, { ...cam(-80), scale: 20 }, { others: cam(-100), factor: 0.5, drags: false }, free));
  assert.deepEqual([whole(far), far.goes({ ...cam(-80), scale: 20 })], [true, cam(-100)], "a zoom out on the DM's screen alone, past the end of theirs");
  own.moves(undefined, "ground", slip, cam(-900));
  assert.ok(whole(own), "a pan by the app");
  assert.equal(own.brings(at(-900), none).whole, false, "the DM's map is not on all of it now");
  assert.equal(whole(own), false);
  const hands: [string, (own: OwnView) => void][] = [
    ["a drag", (o) => o.grips(at(-100), cam(-60), { others: cam(-100), factor: 1, drags: true }, free)],
    ["a zoom", (o) => o.grips(at(-100), { ...cam(-100), scale: 40 }, { others: cam(-100), factor: 40 / 33, drags: false }, free)],
    ["a press", (o) => o.moves("hand", "ground", cam(-100), { cam: cam(0), out: cam(0) })],
    ["another scene", (o) => o.moves("opens", "ground", null, { cam: cam(0), out: cam(0), whole: true })],
    ["a drag after a turn", (o) => {
      o.moves(undefined, "ground", cam(-100), cam(-900));
      o.grips(at(-900), cam(-930), { others: cam(-100), factor: 1, drags: true }, free);
    }],
  ];
  for (const [what, move] of hands) {
    const o = fitted();
    move(o);
    assert.equal(whole(o), false, what);
  }
});

test("a zoom where the others have all of the floor, or nothing of this page's, is the DM's alone until a drag or Bring everyone here, which goes out at the zoom that comes to", () => {
  const starts: [string, () => OwnView, number][] = [
    ["Fit the map, then a turn", () => {
      const own = new OwnView();
      own.moves("hand", "ground", null, { cam: cam(-100), out: { ...cam(-140), scale: 30 }, whole: true });
      own.sends({ at: { x: 15, y: 10 }, whole: true, live: at(0).live });
      own.moves(undefined, "ground", cam(-100), cam(-900));
      return own;
    }, 30],
    ["a page that reloads", () => {
      const own = new OwnView();
      own.moves("opens", "ground", null, cam(-900));
      return own;
    }, 21],
    ["one that has moved the map before anyone followed it, then a turn", () => {
      const own = moved();
      own.moves(undefined, "ground", cam(-100), cam(-900));
      return own;
    }, 33],
    ["an empty floor", () => {
      const own = new OwnView();
      own.moves("opens", "ground", null, cam(-900));
      own.forgets();
      return own;
    }, 21],
  ];
  for (const [what, start, zoom] of starts) for (const end of ["drag", "bring", "sent"] as const) {
    const own = start();
    const first = () => ({ x: 3, y: 4, scale: 21 });
    const { stood, unmoved, whole, floor } = own.read(at(-900));
    let mine = cam(-900);
    for (const factor of [2, 1.5]) {
      const to = zoomAt(mine, { x: 300, y: 90 }, factor, 5);
      assert.ok(own.grips(under(mine), to, { others: own.theirs(under(mine), first), factor, drags: false }, free), what);
      mine = to;
      const now = own.read(under(mine));
      assert.deepEqual({ stood: now.stood, unmoved: now.unmoved, whole: now.whole, floor: now.floor }, { stood, unmoved, whole, floor }, `${what}: nothing of it goes out`);
    }
    if (end === "drag") {
      const to = { ...mine, x: mine.x + 30 };
      assert.ok(own.grips(under(mine), to, { others: own.theirs(under(mine), first), factor: 1, drags: true }, free));
      mine = to;
    }
    if (end === "bring") assert.equal(own.brings(under(mine), first).whole, false);
    if (end !== "sent") {
      const now = own.read(under(mine));
      assert.deepEqual([now.unmoved, now.whole, now.zoom(7)], [false, false, 7], `${what}: ${end}`);
      assert.ok(Math.abs(now.live.camera.scale - zoom * 3) < 1e-9, `${what}: ${end}: ${now.live.camera.scale}`);
      near(screenToView(now.live.camera, clearSpot), screenToView(mine, clearSpot), `${what}: ${end}`);
      continue;
    }
    if (whole) continue;
    // Follow me comes on, and they get a place. The next zoom is theirs too.
    const spot = { x: 8, y: 9 };
    const now = own.read(under(mine));
    assert.ok(Math.abs(now.zoom(7) - zoom * 3) < 1e-9 && now.live.camera.scale === now.zoom(7), `${what}: ${now.zoom(7)}`);
    own.sends({ at: spot, whole: false, live: at(0).live });
    assert.ok(own.grips(under(mine), { ...mine, scale: mine.scale / 2 }, { others: own.theirs(under(mine), first), factor: 0.5, drags: false }, free));
    const after = own.read(under(mine));
    assert.deepEqual([after.middle(), after.unmoved, after.zoom(7)], [spot, false, 7], what);
    assert.ok(Math.abs(after.live.camera.scale - zoom * 1.5) < 1e-9, `${what}: ${after.live.camera.scale}`);
  }
});

test("after Look here a zoom that leaves the others where they are leaves them at that spot, and the next move of the DM's own map is theirs again, Fit the map pressed twice too", () => {
  const [spot, first] = [{ x: 20, y: 14 }, () => ({ x: 3, y: 4, scale: 21 })];
  const starts: [string, () => OwnView][] = [
    ["a map nobody has moved", () => {
      const own = new OwnView();
      own.moves("opens", "ground", null, cam(-900));
      own.sends({ at: { x: 8, y: 9 }, whole: false, live: at(0).live });
      return own;
    }],
    ["Fit the map, then a turn", () => {
      const own = new OwnView();
      own.moves("hand", "ground", null, { cam: cam(-100), out: cam(-100), whole: true });
      own.sends({ at: { x: 15, y: 10 }, whole: true, live: at(0).live });
      own.moves(undefined, "ground", cam(-100), cam(-900));
      return own;
    }],
    ["the turn's own floor", () => {
      const own = moved();
      own.toFloor("cellar", { floor: "ground", camera: cam(-100) }, null, nobody);
      own.moves(undefined, "cellar", cam(-100), cam(-300));
      own.toFloor("ground", { floor: "cellar", camera: cam(-300) }, { tokenId: null, byItself: true }, nobody);
      return own;
    }],
  ];
  for (const [what, start] of starts) {
    const own = start();
    own.looks("ground", spot, 24);
    let mine = cam(-900);
    const before = own.read(under(mine)).stood;
    // A pinch works from what they had as it took hold.
    const others = own.theirs(under(mine), first);
    for (const factor of [1.5, 2]) {
      const to = zoomAt(cam(-900), { x: 300, y: 90 }, factor, 5);
      assert.ok(own.grips(under(mine), to, { others, factor, drags: false }, free), what);
      mine = to;
      const now = own.read(under(mine));
      assert.deepEqual([now.floor, now.middle(), now.live.camera.scale, now.whole, now.unmoved], ["ground", spot, 24 * factor, false, false], what);
      near(screenToView(now.live.camera, barsSpot), spot, what);
      assert.notDeepEqual(now.stood, before, "it goes out");
    }
  }
  // The DM's own map by the DM's own hand: a zoom goes by that map, and says that they come back.
  const own = moved();
  const shot = () => own.read(at(-100)).again;
  own.moves("hand", "ground", cam(-100), { cam: cam(-100), out: cam(-100), whole: true });
  assert.equal(shot(), 0);
  own.looks("ground", spot, 24);
  assert.equal(own.theirs(at(-100), none).scale, 33);
  assert.equal(shot(), 0, "Look here sends nothing of the DM's map");
  own.moves("hand", "ground", cam(-100), { cam: cam(-100), out: cam(-100), whole: true });
  assert.equal(shot(), 1, "Fit the map again");
  own.moves("hand", "ground", cam(-100), { cam: cam(-100), out: cam(-100), whole: true });
  assert.equal(shot(), 1, "and once more, with the others on it");
  own.looks("ground", spot, 24);
  assert.ok(own.grips(at(-100), cam(-100), { others: cam(-100), factor: 1, drags: true }, free), "a drag that the DM's own map has no room for");
  assert.equal(shot(), 2);
  own.looks("ground", spot, 24);
  own.sends({ at: { x: 1, y: 2 }, whole: false, live: at(0).live });
  own.moves(undefined, "ground", cam(-100), cam(-900));
  assert.ok(own.grips(at(-900), { ...cam(-900), scale: 66 }, { others: own.theirs(at(-900), none), factor: 2, drags: false }, free));
  assert.deepEqual(own.read(at(-900)).middle(), { x: 1, y: 2 }, "what went out since counts");
});

test("a drag further into the edge the DM's own map stands at brings the others there, whatever kept them elsewhere", () => {
  const own = moved();
  own.moves(undefined, "ground", cam(-100), cam(-300));
  assert.ok(own.grips(at(-300), cam(-300), { others: cam(-100), factor: 1, drags: true }, free));
  assert.deepEqual(out(own, at(-300)), [-300, "ground"]);
  // The view turned around the very middle they share, where the hand has no room.
  const same = moved();
  same.turns(at(-100), TOP_DOWN, false);
  same.moves(undefined, "ground", cam(-100), cam(-100));
  assert.ok(same.grips(at(-100), cam(-100), { others: cam(-100), factor: 1, drags: true }, free));
  assert.ok(same.grips(at(-100), { ...cam(-140), scale: 50 }, { others: cam(-100), factor: 50 / 33, drags: false }, free));
  assert.deepEqual(out(same, at(-140)), [-140, "ground"], "the zoom after it");
});

test("once a token's window over the map has shut, a drag further into the edge brings the others to the middle that the DM's own map has now", () => {
  const own = moved();
  const mine = cam(-300);
  own.grips(at(-300), mine, { others: cam(-100), factor: 1.5, drags: false }, free);
  const under = own.goes(mine);
  near(screenToView(under, clearSpot), screenToView(mine, clearSpot), "beside the window");
  const open = { ...at(-300), clear: () => bars };
  assert.ok(own.grips(open, mine, { others: under, factor: 1, drags: true }, free));
  near(screenToView(own.goes(mine), barsSpot), screenToView(mine, barsSpot), "with all of the map in sight");
});

test("a map the app takes back to where the DM left it is the others' again, and one that has zoomed or turned meanwhile is not", () => {
  const near = (own: OwnView, x: number) => {
    assert.ok(own.grips(at(x), { ...cam(x - 20), scale: 50 }, { others: own.goes(cam(x)), factor: 50 / 33, drags: false }, free));
    return own.goes({ ...cam(x - 20), scale: 50 }).x === x - 20;
  };
  // What a window that shut gives back.
  const back = moved();
  back.moves(undefined, "ground", cam(-100), cam(-300));
  back.moves(undefined, "ground", cam(-300), cam(-100));
  assert.ok(near(back, -100), "the zoom after it shares the DM's map");
  const beside = moved();
  beside.moves(undefined, "ground", cam(-100), cam(-300));
  beside.moves(undefined, "ground", cam(-300), cam(-101));
  assert.equal(near(beside, -101), false, "beside it");
  const zoomed = moved();
  zoomed.sends({ at: middleOf(cam(-100)), whole: false, live: at(0).live });
  zoomed.moves(undefined, "ground", cam(-100), cam(-300));
  zoomed.grips(at(-300), { ...cam(-300), scale: 50 }, { others: cam(-100), factor: 50 / 33, drags: false }, free);
  zoomed.moves(undefined, "ground", { ...cam(-300), scale: 50 }, cam(-100));
  assert.equal(near(zoomed, -100), false, "with the others at another zoom since");
  const turned = moved();
  turned.moves(undefined, "ground", cam(-100), cam(-300));
  turned.turns(at(-300), isometric(1), false);
  turned.moves(undefined, "ground", cam(-300), cam(-100));
  assert.equal(near(turned, -100), false, "in another view");
});

test("on the floor a turn has gone to without the others a zoom sends nothing, and back where the DM left the map it is theirs", () => {
  const away = { tokenId: null, byItself: true };
  const own = moved();
  own.toFloor("upper", { floor: "ground", camera: cam(-100) }, away, nobody);
  assert.ok(own.grips(at(-100, "upper"), { ...cam(-100), scale: 50 }, { others: cam(-100), factor: 1.5, drags: false }, free));
  assert.deepEqual([own.read(at(-100, "upper")).floor, own.goes({ ...cam(-100), scale: 50 })], ["ground", cam(-100)]);
  own.toFloor("ground", { floor: "upper", camera: { ...cam(-100), scale: 50 } }, away, nobody);
  const back = own.read(at(-300));
  assert.deepEqual([back.floor, back.stood, back.live.camera.scale], ["ground", cam(-100), 49.5], "a zoom upstairs has moved the DM's own map, and theirs waits at its zoom");
  near(middleOf(back.live.camera), middleOf(cam(-100)), "where they are");
  const still = moved();
  still.toFloor("upper", { floor: "ground", camera: cam(-100) }, away, nobody);
  still.toFloor("ground", { floor: "upper", camera: cam(-100) }, away, nobody);
  assert.ok(still.grips(at(-100), { ...cam(-120), scale: 50 }, { others: cam(-100), factor: 50 / 33, drags: false }, free));
  assert.deepEqual(out(still, at(-120)), [-120, "ground"]);
});

test("a zoom on the floor a turn has gone to waits while all of a floor goes out, for the first place that does", () => {
  const away = { tokenId: null, byItself: true };
  const own = new OwnView();
  const first = () => ({ x: 3, y: 4, scale: 21 });
  own.moves("opens", "ground", null, { cam: cam(-100), out: cam(-100), first: {} });
  own.toFloor("upper", { floor: "ground", camera: cam(-100) }, away, nobody);
  assert.ok(own.grips(at(-100, "upper"), { ...cam(-100), scale: 66 }, { others: own.theirs(at(-100, "upper"), first), factor: 2, drags: false }, free));
  own.toFloor("ground", { floor: "upper", camera: { ...cam(-100), scale: 66 } }, { to: "floor", tokenId: null, byItself: false }, nobody);
  own.sends({ at: { x: 1, y: 2 }, whole: true, live: at(0).live });
  assert.equal(own.brings(at(-300), first).camera.scale, 42);
});

test("a pinch held while a turn takes the DM from floor to floor counts once for the others, whatever goes out meanwhile", () => {
  const away = { tokenId: null, byItself: true };
  for (let seed = 1; seed <= 500; seed++) {
    const r = rng(seed);
    const own = moved();
    own.sends({ at: middleOf(cam(-100)), whole: false, live: at(0).live });
    let [floor, mine, total] = ["ground", cam(-100), 1];
    /** The fingers down: what they took hold of, this map then, and how far apart they are since. */
    let hand: { others: Camera; mine: Camera; factor: number } | null = null;
    const now = (): Place => ({ ...under(mine), floor });
    const trail: string[] = [];
    for (let step = 0; step < 14; step++) {
      const does = pick(r, ["pinch", "pinch", "pinch", "turn", "turn", "lift", "send", "read"] as const);
      trail.push(does);
      if (does === "pinch") {
        hand ??= { others: own.theirs(now(), none), mine, factor: 1 };
        const by = total < 0.5 ? 1.3 : total > 2 ? 0.8 : pick(r, [1 / hand.factor, 0.8, 0.9, 1, 1.1, 1.3]);
        hand.factor *= by;
        total *= by;
        const to = zoomAt(hand.mine, { x: 300, y: 90 }, hand.factor, 5);
        own.grips(now(), to, { others: hand.others, factor: hand.factor, drags: false }, free);
        mine = to;
      } else if (does === "turn") {
        const to = floor === "ground" ? "upper" : "ground";
        own.toFloor(to, { floor, camera: mine }, away, nobody);
        floor = to;
      } else if (does === "lift") hand = null;
      else if (does === "read") own.theirs(now(), none);
      else {
        const { live, whole, middle } = own.read(now());
        own.sends({ at: middle(), whole, live });
      }
      const { scale } = own.theirs(now(), none);
      assert.ok(Math.abs(scale / (33 * total) - 1) < 1e-9, `seed ${seed}, ${trail.join()}: ${scale}, not ${33 * total}`);
    }
  }
});

test("two fingers that come to one point take the others as far out as they go, and apart again they zoom on from there", () => {
  const own = moved();
  own.sends({ at: middleOf(cam(-100)), whole: false, live: at(0).live });
  own.toFloor("upper", { floor: "ground", camera: cam(-100) }, { tokenId: null, byItself: true }, nobody);
  const up = at(-100, "upper");
  const others = own.theirs(up, none);
  const pinch = (factor: number, by = others) => own.grips(up, { ...cam(-100), scale: clampScale(33 * factor, 5) }, { others: by, factor, drags: false }, free);
  pinch(0);
  assert.equal(own.theirs(up, none).scale, 5);
  pinch(1.5);
  assert.ok(Math.abs(own.theirs(up, none).scale - 49.5) < 1e-9);
  // The same with a turn that comes while they are on one point.
  const held = moved();
  held.sends({ at: middleOf(cam(-100)), whole: false, live: at(0).live });
  const took = held.theirs(at(-100), none);
  const far = { ...cam(-100), scale: 5 };
  held.grips(at(-100), far, { others: took, factor: 0, drags: false }, free);
  assert.equal(held.theirs(under(far), none).scale, 5);
  held.toFloor("upper", { floor: "ground", camera: far }, { tokenId: null, byItself: true }, nobody);
  held.grips(up, { ...cam(-100), scale: 49.5 }, { others: took, factor: 1.5, drags: false }, free);
  assert.ok(Math.abs(held.theirs(up, none).scale - 49.5) < 1e-9);
  // Lifted on one point, hand after hand, and brought here: on a map the DM has moved, and on one nobody has.
  const first = () => ({ x: 3, y: 4, scale: 21 });
  const opened = new OwnView();
  opened.moves("opens", "ground", null, { cam: cam(-100), out: cam(-100), first: {} });
  opened.toFloor("upper", { floor: "ground", camera: cam(-100) }, { tokenId: null, byItself: true }, nobody);
  for (const map of [own, opened]) {
    const theirs = () => map.theirs(up, first);
    for (let i = 0; i < 400; i++) map.grips(up, { ...cam(-100), scale: 5 }, { others: theirs(), factor: 0, drags: false }, free);
    const { camera } = map.brings(up, theirs);
    assert.ok([camera.x, camera.y, camera.scale].every(Number.isFinite), JSON.stringify(camera));
    assert.equal(camera.scale, 5);
  }
});

test("Stage.tsx sets the camera in one place, which asks who moves it", () => {
  const stage = readFileSync(new URL("./Stage.tsx", import.meta.url), "utf8");
  // What a gesture's frame draws, and a frame drawn early, have said so as they were asked for (scheduleCam).
  for (const [write, times] of [["jumpCamera(", 1], ["showGestureCamera(", 1], ["liveCam.write(", 1]] as const) assert.equal(stage.split(write).length - 1, times, write);
});
