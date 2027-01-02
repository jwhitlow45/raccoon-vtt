import assert from "node:assert/strict";
import { test } from "node:test";
import { pick, rng, scene } from "#shared/testutil.ts";
import { cameraForView, clampScale, holdStill, panBy, sameCamera, screenToView, zoomAt, type Camera, type Insets, type Size } from "../lib/camera.ts";
import { parsePlace, type CanvasPlace, type KeptFit } from "../lib/place.ts";
import { groundAtMiddle, isometric, TOP_DOWN, toView, toWorld, type View } from "../lib/view.ts";
import { RoomScope } from "../state/scope.ts";
import type { FloorAim } from "../state/types.ts";
import { fitSlot, openFramed, openingPlace } from "./fitSlot.ts";
import { OwnView, type Place, type Worked } from "./ownView.ts";
import { fitCarried, groundShows, keptCamera } from "./sceneCamera.ts";

/*
 * Where a map is, said by one page (ownView.ts keeps) and opened by the next
 * after a reload (fitSlot.ts openFramed), on the functions that Stage.tsx
 * calls, in its order.
 */

const SIZE: Size = { width: 920, height: 800 };
const BARS: Insets = { top: 52, right: 0, bottom: 60, left: 0 };
const TOWER = { name: "Keep", bounds: { w: 60, h: 40 } };
const floors = {
  ground: scene("ground", { ...TOWER, floor: { of: "ground", level: 0, name: "Ground" } }),
  upper: scene("upper", { ...TOWER, floor: { of: "ground", level: 1, name: "Upper" } }),
};
type Floor = keyof typeof floors;
const nobody = { openly: () => false, seen: () => false };

/** A camera around a spot of flat ground. */
const at = (x: number, y: number, zoom = 40, view: View = TOP_DOWN): Camera => cameraForView(SIZE, toView(view, { x, y }), zoom);
/** The view the scene opens on, and all of the floor. */
const first = (view: View) => at(25, 21, 20, view);
const whole = (view: View) => at(30, 20, 14, view);

/** A DM's page with a map, as far as its camera goes. */
class Page {
  readonly own = new OwnView();
  readonly scope = new RoomScope();
  readonly cam = { current: null as Camera | null };
  readonly fitted = { current: null as Worked | null };
  /** Of the fit: which covers it counted, the rectangle of another floor it frames, and where the map is lent to beside a window. */
  counted = { window: false, sheet: false };
  rect: KeptFit["rect"] = null;
  lent: Camera | null = null;
  readonly cameraScene = { current: null as string | null };
  floor: Floor;
  view: View;
  size: Size;
  dm: boolean;
  constructor(floor: Floor = "ground", back: CanvasPlace | null = null, { view = TOP_DOWN, size = SIZE, dm = true, saved = false }: { view?: View; size?: Size; dm?: boolean; saved?: boolean } = {}) {
    [this.floor, this.view, this.size, this.dm] = [floor, view, size, dm];
    this.scope.get(fitSlot).placeOnOpen = back;
    this.open(back?.alone === true, saved);
  }
  open(alone = false, saved = false) {
    const shown = { current: this.view };
    openFramed(this.scope.get(fitSlot), {
      size: this.size, scene: { ...floors[this.floor], ...(saved ? { defaultView: { x: 30, y: 20, zoom: 50 } } : {}) }, shown, viewSeen: shown, cameraScene: this.cameraScene, sceneNow: (id) => floors[id as Floor], pendingCam: { current: null }, fitted: this.fitted, cam: this.cam,
      groundKnown: () => 0,
      fit: (_frame, back) => {
        this.counted = { window: back?.window ?? false, sheet: back?.sheet ?? false };
        return { cam: first(this.view), out: first(this.view), first: {} };
      },
      fitMap: (back) => {
        this.counted = { window: back.window, sheet: back.sheet };
        this.rect = back.rect;
        return { cam: whole(this.view), out: whole(this.view), whole: true };
      },
      lends: (c) => this.lend(c),
      at: (spot) => keptCamera(this.size, BARS, this.view, spot, TOWER.bounds),
      setCam: (c, chosen) => this.set(c, chosen ? "hand" : "opens", alone),
      shows: (c) => this.set(c),
    });
  }
  set(to: Worked | Camera, by?: "hand" | "opens" | "shows", alone?: boolean) {
    this.own.moves(by, this.floor, this.cam.current, to, alone);
    this.cam.current = "cam" in to ? to.cam : to;
  }
  now(): Place {
    return { floor: this.floor, live: { camera: this.cam.current!, viewport: this.size, view: this.view }, clear: () => BARS, zooms: (zoom, factor) => clampScale(zoom * factor, 5) };
  }
  fit() {
    const fit = this.fitted.current;
    return fit && (sameCamera(fit.cam, this.cam.current!) || (this.lent && sameCamera(this.lent, this.cam.current!))) ? (fit.first ? "first" : "asked") : null;
  }
  place = () => {
    const fit = this.fit();
    return this.own.keeps(this.now(), fit && { first: fit === "first", lent: this.lent !== null && sameCamera(this.lent, this.cam.current!), fit: { ...this.counted, rect: this.rect } }, this.dm);
  };
  /** Moves a fitted map clear of a token's window, for as long as that is open. */
  lend(c: Camera) {
    this.lent = c;
    this.set(c);
  }
  /** The next page of this tab, after a reload. */
  next = (size = this.size) => new Page(this.floor, JSON.parse(JSON.stringify(this.place())) as CanvasPlace, { view: this.view, size, dm: this.dm });
  /** What another screen gets of this map: nothing of a map no hand has moved, which goes out as a view worked out for the others. */
  goesOut() {
    const { floor, live, unmoved, whole } = this.own.read(this.now());
    return floor !== this.floor ? "nothing" : unmoved ? "the first view" : whole ? "the whole map" : live.camera;
  }
  drag(dx: number, dy: number, zoom = 1) {
    const from = this.cam.current!;
    const to = zoom === 1 ? panBy(from, dx, dy) : zoomAt(from, { x: 300, y: 300 }, zoom);
    const others = this.own.theirs(this.now(), () => first(this.view));
    this.own.grips(this.now(), to, { others, factor: zoom, drags: zoom === 1 }, (c) => c);
    this.cam.current = to;
  }
  goTo(floor: Floor, to?: FloorAim) {
    const from = { floor: this.floor, camera: this.cam.current! };
    this.floor = floor;
    this.own.toFloor(floor, from, { tokenId: null, byItself: false, ...(to ? { to } : {}) }, nobody);
    this.open();
  }
  fitMap() {
    this.fitted.current = { cam: whole(this.view), out: whole(this.view), whole: true };
    this.set(this.fitted.current, "hand");
  }
  /** Turns the view around a creature that stands `up` squares over the ground, and holds it still on screen. */
  turnAround(view: View, token: { x: number; y: number }, up: number) {
    const c = this.cam.current!;
    this.turn(view, holdStill(c, toView(this.view, token, up), toView(view, token, up)));
  }
  turn(view: View, held: Camera) {
    this.own.turns(this.now(), view, false, held);
    this.view = view;
    this.fitted.current = null;
    this.set(held);
  }
}

const close = (a: Camera, b: Camera) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6 && Math.abs(a.scale - b.scale) < 1e-9;
const same = (a: unknown, b: unknown) => (typeof a === "string" || typeof b === "string" || a === null || b === null ? a === b : close(a as Camera, b as Camera));
const assertSame = (a: unknown, b: unknown, what: string) => assert.ok(same(a, b), `${what}: ${JSON.stringify(a)}, not ${JSON.stringify(b)}`);

const MAPS: readonly [what: string, make: (p: Page) => void, kept: { own: unknown; screen: unknown; alone?: boolean }, out: unknown][] = [
  ["nobody has moved it", () => undefined, { own: null, screen: null }, "the first view"],
  ["a hand did", (p) => p.drag(-300, -200), { own: {}, screen: null }, "the DM's"],
  ["a hand did, and a row took it to a creature", (p) => (p.drag(-300, -200), p.set(at(50, 6), "shows")), { own: {}, screen: { x: 50, y: 6, zoom: 40 } }, "the DM's"],
  ["a row did alone", (p) => p.set(at(50, 6), "shows"), { own: null, screen: { x: 50, y: 6, zoom: 40 } }, "the first view"],
  ["a zoom alone", (p) => p.drag(0, 0, 1.5), { own: null, screen: {} }, "the first view"],
  ["Fit the map", (p) => p.fitMap(), { own: "fit", screen: null }, "the whole map"],
  ["Fit the map, and a row", (p) => (p.fitMap(), p.set(at(50, 6), "shows")), { own: "fit", screen: { x: 50, y: 6, zoom: 40 } }, "the whole map"],
  ["a hand did, and a row led upstairs", (p) => (p.drag(-300, -200), p.goTo("upper"), p.set(at(50, 6), "shows")), { own: null, screen: { x: 50, y: 6, zoom: 40 }, alone: true }, "nothing"],
  ["Fit the map, and a row led upstairs to a creature in sight", (p) => (p.fitMap(), p.goTo("upper")), { own: null, screen: {}, alone: true }, "nothing"],
  ["a row led upstairs to a creature in sight of a first view", (p) => p.goTo("upper"), { own: null, screen: {}, alone: true }, "nothing"],
  ["a hand did, and the DM went upstairs", (p) => (p.drag(-300, -200), p.goTo("upper", "floor")), { own: {}, screen: null }, "the DM's"],
];

for (const [what, make, kept, out] of MAPS) {
  test(`a map comes back as it was, and the others get what they would have, three reloads in a row: ${what}`, () => {
    let page = new Page();
    make(page);
    const screen = page.cam.current!;
    const goes = page.goesOut();
    assertSame(typeof goes === "string" ? goes : "the DM's", out, "before");
    for (let i = 0; i < 3; i++) {
      const place = page.place();
      for (const key of ["own", "screen"] as const) {
        const want = kept[key];
        if (want === null || typeof want === "string") assert.equal(place[key], want, key);
        else for (const [k, v] of Object.entries(want as object)) assert.ok(Math.abs((place[key] as Record<string, number>)[k]! - v) < 1e-6, `${key} ${JSON.stringify(place[key])}`);
        if (want !== null) assert.notEqual(place[key], null, key);
      }
      assert.deepEqual([place.floor, place.alone], [page.floor, kept.alone ?? false]);
      page = page.next();
      assert.equal(page.fit(), place.screen !== null ? null : place.own === "fit" ? "asked" : place.own === null ? "first" : null, "the fit it stands on, which goes on following the bars");
      assertSame(page.cam.current, screen, `the DM's screen, reload ${i + 1}`);
      assertSame(page.goesOut(), goes, `what goes out, reload ${i + 1}`);
    }
  });
}

test("a hand's place comes before the scene's saved view, and a map nobody moved opens on that view", () => {
  const moved = new Page();
  moved.drag(-300, -200);
  assertSame(new Page("ground", moved.place(), { saved: true }).cam.current, moved.cam.current, "the hand's");
  assertSame(new Page("ground", new Page().place(), { saved: true }).cam.current, at(30, 20, 50), "the saved view");
});

test("a hand's place or Fit the map that came back stays through the floors, as on an open page", () => {
  for (const make of [(p: Page) => p.drag(-300, -200), (p: Page) => p.fitMap()]) {
    const page = new Page();
    make(page);
    const back = page.next();
    for (const floor of ["upper", "ground"] as const) {
      back.goTo(floor, "floor");
      assertSame(back.cam.current, page.cam.current, floor);
    }
  }
});

test("a place is the same ground in the middle at the same zoom in a window of another size, in each view", () => {
  for (const view of [TOP_DOWN, isometric(0), isometric(3)]) {
    const page = new Page("ground", null, { view });
    page.drag(-300, -200);
    page.set(at(50, 6, 40, view), "shows");
    const turned = page.next({ width: 390, height: 844 });
    const middle = groundAtMiddle(turned.now().live);
    assert.ok(Math.hypot(middle.x - 50, middle.y - 6) < 1e-9, JSON.stringify(middle));
    const [a, b] = [page.place(), turned.place()];
    for (const key of ["own", "screen"] as const) for (const k of ["x", "y", "zoom"] as const) assert.ok(Math.abs((a[key] as { x: number; y: number; zoom: number })[k] - (b[key] as { x: number; y: number; zoom: number })[k]) < 1e-9, `${key} ${k}`);
  }
});

/** The ground of a scene that stands between the bars, looked for at every tenth pixel. */
const showing = (c: Camera, size: Size, view: View, { w, h }: { w: number; h: number }) => {
  let found = 0;
  for (let x = 0; x <= size.width; x += 10) {
    for (let y = BARS.top; y <= size.height - BARS.bottom; y += 10) {
      const at = toWorld(view, screenToView(c, { x, y }));
      if (at.x >= 0 && at.y >= 0 && at.x <= w && at.y <= h) found++;
    }
  }
  return found;
};

test("a kept spot stays as it is while ground of the scene shows, and where none does, as on a scene made smaller, the map comes onto it at the same zoom", () => {
  const rows = [
    // A phone's map of a scene that is 20 x 20 now: every ground point in sight had y from 23.49 on.
    { size: { width: 390, height: 844 }, was: null, now: { w: 20, h: 20 }, zoom: 160, spots: [{ x: 5, y: 30 }] },
    { size: SIZE, was: { w: 200, h: 200 }, now: { w: 40, h: 40 }, zoom: 25, spots: [] },
    { size: SIZE, was: { w: 60, h: 40 }, now: { w: 30, h: 20 }, zoom: 50, spots: [] },
  ];
  for (const view of [TOP_DOWN, isometric(0), isometric(1), isometric(2), isometric(3)]) {
    for (const { size, was, now, zoom, spots } of rows) {
      const all: { x: number; y: number }[] = [...spots];
      if (was) for (let x = 0; x < 20; x++) for (let y = 0; y < 20; y++) all.push({ x: ((x + 0.5) * was.w) / 20, y: ((y + 0.5) * was.h) / 20 });
      let moved = 0;
      for (const spot of all) {
        const plain = cameraForView(size, toView(view, spot), zoom);
        const kept = keptCamera(size, BARS, view, { ...spot, zoom }, now);
        const what = `${JSON.stringify(view)} ${now.w} x ${now.h} at ${spot.x},${spot.y}`;
        assert.ok(showing(kept, size, view, now) > 0, `${what}: nothing of the scene shows`);
        assert.equal(kept.scale, zoom);
        if (!sameCamera(kept, plain)) {
          moved++;
          assert.ok(!groundShows(plain, size, BARS, view, now), `${what}: moved though ground showed`);
          // What is less than 32 px of it counts as nothing.
          assert.ok(showing(plain, size, view, now) * 100 <= 32 * 2 * (size.width + size.height), `${what}: ${showing(plain, size, view, now)}`);
        }
      }
      assert.ok(moved > 0 || was === null, `${JSON.stringify(view)} ${now.w} x ${now.h}: no row was out of sight`);
    }
  }
  assert.notDeepEqual(keptCamera({ width: 390, height: 844 }, BARS, isometric(0), { x: 5, y: 30, zoom: 160 }, { w: 20, h: 20 }), cameraForView({ width: 390, height: 844 }, toView(isometric(0), { x: 5, y: 30 }), 160));
  // Beside a token's window a map stands with its middle off the scene.
  for (const view of [TOP_DOWN, isometric(0), isometric(2)]) assertSame(keptCamera(SIZE, BARS, view, { x: 30, y: -5.5, zoom: 33 }, TOWER.bounds), at(30, -5.5, 33, view), view.kind);
});

test("a fit says what it kept clear of, and comes back keeping clear of the same", () => {
  for (const window of [false, true]) for (const sheet of [false, true]) for (const asked of [false, true]) {
    const page = new Page();
    if (asked) page.fitMap();
    page.counted = { window, sheet };
    const back = page.next().next();
    assert.deepEqual([back.fit(), back.counted], [asked ? "asked" : "first", { window, sheet }]);
  }
  const moved = new Page();
  moved.drag(-300, -200);
  assert.equal(moved.place().fit, undefined, "a map on no fit says nothing of one");
});

test("Fit the map carried to a floor of another size comes back around the squares it showed, and is still all of the floor for the others", () => {
  const page = new Page();
  page.fitMap();
  page.goTo("upper", "floor");
  page.rect = { x: 0, y: 0, width: 60, height: 40, floor: true };
  const back = page.next();
  assert.deepEqual(back.rect, page.rect);
  assert.equal(back.goesOut(), "the whole map");
});

test("a player's Fit carried to another floor is worked out again there, and a kept rectangle that would show none of the floor opens as no fit", () => {
  const page = new Page("ground", null, { dm: false });
  page.fitMap();
  page.goTo("upper", "floor");
  page.rect = { x: 45, y: 25, width: 11, height: 11 };
  assert.deepEqual([page.place().own, page.place().fit!.rect], ["fit", null]);
  for (const view of [TOP_DOWN, isometric(1)]) {
    const board = { size: SIZE, bounds: { w: 20, h: 15 }, bars: BARS, view, ui: 1, held: null, lift: () => 0, known: () => 0 };
    assert.equal(fitCarried(board, page.rect, []), null, "around 50,30 on a floor of 20 x 15");
    const fit = fitCarried(board, { x: 0, y: 0, width: 60, height: 40, floor: true }, [])!;
    assert.deepEqual([fit.whole, fit.target], [true, { x: 0, y: 0, width: 60, height: 40, floor: true }]);
  }
});

test("a map lent to a token's window comes back beside it, still lent, and the others have the map it was lent from", () => {
  for (const asked of [false, true]) {
    const page = new Page();
    if (asked) page.fitMap();
    const from = page.goesOut();
    page.lend({ ...page.cam.current!, x: page.cam.current!.x - 262 });
    const back = page.next().next();
    assertSame(back.cam.current, page.cam.current, "the DM's screen");
    assert.equal(back.goesOut(), from);
    assert.equal(back.fit(), asked ? "asked" : "first", "it stands fitted again once the window closes");
    assertSame(back.fitted.current!.cam, page.fitted.current!.cam, "there");
  }
  // A turn of the view around a creature keeps the others off the map, and where it was lent to would tell how far.
  const turned = new Page("ground", null, { view: isometric(0) });
  turned.turnAround(isometric(1), { x: 30, y: 18 }, 5);
  assert.equal(turned.own.keeps(turned.now(), { first: true, lent: true, fit: { window: false, sheet: false, rect: null } }, true).fit!.lent, null);
  // A map that left its fit, and came back to where that was, is a place of its own.
  const left = new Page();
  left.fitMap();
  left.fitted.current = null;
  assertSame(left.next().cam.current, whole(TOP_DOWN), "the place");
  assert.notEqual(left.place().screen, null);
  // From a fit that comes back as a plain place there is nothing to be given back to.
  const entrance = new Page();
  entrance.fitted.current = { cam: at(5, 30), out: at(5, 30) };
  entrance.set(entrance.fitted.current, "hand");
  entrance.lend(at(9, 30));
  const back = entrance.next();
  assertSame(back.cam.current, at(9, 30), "a dungeon's entrance, beside the window");
  assertSame(back.goesOut(), at(5, 30), "and the others on the entrance");
});

test("a record's fit is read each part by itself, and one that cannot be read costs nothing else", () => {
  const you = { memberId: "m", role: "dm" as const };
  const read = (fit: unknown) => parsePlace(JSON.stringify({ v: 1, at: 1, reads: 0, member: "m", role: "dm", map: { floor: "ground", alone: false, own: "fit", screen: null, ...(fit === undefined ? {} : { fit }), selected: [] } }), you, 2)!.map!;
  const whole = { window: true, sheet: true, rect: { x: 0, y: 0, width: 60, height: 40, floor: true }, lent: { x: 1, y: 2, zoom: 33 } };
  assert.deepEqual(read(whole).fit, whole);
  for (const none of [undefined, null, 3, "fit", []]) assert.deepEqual([read(none).fit, read(none).own], [undefined, "fit"]);
  const { rect, lent } = whole;
  for (const [broken, left] of [
    [{ ...whole, window: 1 }, { ...whole, window: false }],
    [{ ...whole, rect: { ...rect, width: 0 } }, { ...whole, rect: null }],
    [{ ...whole, rect: { ...rect, height: "40" } }, { ...whole, rect: null }],
    [{ ...whole, rect: { ...rect, x: 1e9 } }, { ...whole, rect: null }],
    [{ ...whole, rect: { ...rect, floor: 1 } }, { ...whole, rect: { x: 0, y: 0, width: 60, height: 40 } }],
    [{ ...whole, lent: { ...lent, zoom: 1e9 } }, { ...whole, lent: null }],
  ]) assert.deepEqual(read(broken).fit, left);
});

test("a turn of the view around a creature or a hill is not kept while it holds the others off, so the next drags tell them of no height", () => {
  /** The places that go out through a turn around a creature that stands `up` squares over the ground, a reload and two drags. */
  const run = (up: number, drags: number, shown = false) => {
    let page = new Page("ground", null, { view: isometric(0) });
    page.drag(-300, -200);
    page.turnAround(isometric(1), { x: 30, y: 18 }, up);
    for (let i = 0; i < drags; i++) page.drag(20, 10);
    if (shown) page.set(at(50, 6, 40, page.view), "shows");
    const place = page.place();
    page = page.next();
    const out = [page.goesOut()];
    for (let i = 0; i < 2; i++) {
      page.drag(-15, 25);
      out.push(page.goesOut());
    }
    return { place, out };
  };
  for (const drags of [0, 1]) {
    const [ground, high] = [run(0, drags), run(5, drags)];
    assert.equal(high.place.screen, null, "aside by five squares");
    assert.notEqual(high.place.own, null);
    for (const [i, out] of ground.out.entries()) assertSame(out, high.out[i], `after ${drags} drags, place ${i}`);
  }
  assert.notEqual(run(5, 0, true).place.screen, null, "where the app has since shown the DM something else, that is where the map is");
  const unmoved = new Page("ground", null, { view: isometric(0) });
  unmoved.turnAround(isometric(1), { x: 30, y: 18 }, 5);
  const { own, screen } = unmoved.place();
  assert.deepEqual([own, screen], [null, null], "and a map no hand has moved opens anew");
});

test("a first view that went out at the DM's own zoom goes out at that zoom after a reload too, to the table display alone as well, and one the DM never zoomed is worked out anew", () => {
  for (const players of [true, false]) for (const zoom of [1, 1.75]) {
    const page = new Page();
    if (zoom !== 1) page.drag(0, 0, zoom);
    const live = { camera: at(25, 21, page.own.read(page.now()).zoom(20)) };
    assert.equal(live.camera.scale, 20 * zoom);
    if (players) page.own.sends({ at: { x: 25, y: 21 }, whole: false, live });
    page.own.went(page.floor, { live: { ...page.now().live, ...live }, whole: false });
    const back = page.next();
    assertSame(back.cam.current, page.cam.current, "the DM's screen");
    const goes = back.goesOut();
    if (zoom === 1) assert.equal(goes, "the first view");
    else {
      assert.notEqual(typeof goes, "string");
      const at = groundAtMiddle(back.own.read(back.now()).live);
      assert.ok(Math.hypot(at.x - 25, at.y - 21) < 1e-9 && Math.abs((goes as Camera).scale - 35) < 1e-9, JSON.stringify([at, goes]));
    }
  }
});

test("what went out is the next page's only on its own floor, in the scene it went out of, and not where it was all of the floor", () => {
  const sent = (act: (page: Page) => void, whole = false) => {
    const page = new Page();
    page.drag(0, 0, 1.75);
    page.own.went("ground", { live: page.now().live, whole });
    act(page);
    return page.place().own;
  };
  assert.notEqual(sent(() => undefined), null);
  assert.equal(sent(() => undefined, true), null, "all of the floor");
  assert.equal(sent((page) => page.goTo("upper", "floor")), null, "another floor");
  assert.equal(sent((page) => (page.set({ cam: first(TOP_DOWN), out: first(TOP_DOWN), first: {} }, "opens"), page.drag(0, 0, 1.5))), null, "another scene");
  assert.equal(sent((page) => page.own.forgets()), null, "a view nobody follows any more");
  assert.notEqual(sent((page) => page.own.forgets(true)), null, "the display goes on as players come to follow");
});

test("a player's Fit the map comes back as such though it is of a part, and a place the app brought them to as that", () => {
  const page = new Page("ground", null, { dm: false });
  page.fitted.current = { cam: whole(TOP_DOWN), out: whole(TOP_DOWN) };
  page.set(page.fitted.current, "hand");
  assert.deepEqual([page.place().own, page.place().screen], ["fit", null]);
  page.set(at(50, 6), "shows");
  assertSame(page.next().cam.current, at(50, 6), "along with the DM");
  page.goTo("upper");
  assert.equal(page.place().alone, false, "nobody follows a player's page");
  const turned = new Page("ground", null, { dm: false, view: isometric(0) });
  turned.turnAround(isometric(1), { x: 30, y: 18 }, 5);
  assertSame(turned.next().cam.current, turned.cam.current, "so a turn around a creature is kept");
});

test("a DM's fit of a part, as of a dungeon's entrance, comes back as the place it is", () => {
  const page = new Page();
  page.fitted.current = { cam: at(5, 30), out: at(5, 30) };
  page.set(page.fitted.current, "hand");
  assertSame(page.next().cam.current, at(5, 30), "the entrance");
});

test("the place is taken once, with a size, by the first scene a canvas opens, and dropped where that is another floor", () => {
  const place: CanvasPlace = { floor: "ground", alone: false, own: "fit", screen: null };
  const slot = new RoomScope().get(fitSlot);
  slot.placeOnOpen = place;
  assert.equal(openingPlace(slot, { size: null, cameraScene: null, sceneId: "ground" }), null);
  assert.equal(slot.placeOnOpen, place, "kept for the opening a size brings, and for a second reload before it");
  assert.equal(openingPlace(slot, { size: SIZE, cameraScene: null, sceneId: "ground" }), place);
  assert.equal(openingPlace(slot, { size: SIZE, cameraScene: null, sceneId: "ground" }), null, "a canvas that starts anew");
  slot.placeOnOpen = place;
  assert.equal(openingPlace(slot, { size: SIZE, cameraScene: "crypt", sceneId: "ground" }), null, "a canvas that has shown another scene");
  assert.equal(openingPlace(slot, { size: SIZE, cameraScene: null, sceneId: "upper" }), null);
  assert.equal(slot.placeOnOpen, null, "a later visit opens as today");
});

test("through 3,000 random evenings of moves, turns, floors and reloads, the others never get a place that is the app's", () => {
  const random = rng(20270102);
  const near = (n: number) => (random() - 0.5) * n;
  const seen = { alone: 0, aside: 0, both: 0 };
  for (let evening = 0; evening < 3_000; evening++) {
    let page = new Page();
    for (let step = 0; step < 12; step++) {
      const act = pick(random, ["drag", "zoom", "shows", "fit", "floor", "taken", "turn", "sent"] as const);
      const now = page.cam.current!;
      if (act === "drag") {
        const to = at(random() * 60, random() * 40, now.scale, page.view);
        page.drag(to.x - now.x, to.y - now.y);
      }
      else if (act === "zoom") page.drag(0, 0, 0.6 + random());
      else if (act === "shows") page.set(at(random() * 60, random() * 40, 40, page.view), "shows");
      else if (act === "fit") page.fitMap();
      else if (act === "floor") page.goTo(page.floor === "ground" ? "upper" : "ground", "floor");
      else if (act === "taken") page.goTo(page.floor === "ground" ? "upper" : "ground");
      else if (act === "turn") {
        const { x, y } = groundAtMiddle(page.now().live);
        page.turnAround(isometric(pick(random, [0, 1, 2, 3] as const)), { x: x + near(10), y: y + near(10) }, random() * 5);
      }
      else if (typeof page.goesOut() !== "string") {
        const { live, whole, middle } = page.own.read(page.now());
        page.own.sends({ at: middle(), whole, live });
      }
      const place = page.place();
      const before = { out: page.goesOut(), screen: page.cam.current! };
      const back = page.next();
      const what = `evening ${evening}, step ${step}, ${act}: ${JSON.stringify(place)}`;
      if (place.alone) {
        seen.alone++;
        assert.equal(place.own, null, what);
      }
      // A zoom that waits for a place to go out at is the next page's to ask for again.
      assertSame(typeof back.goesOut() === "string" ? back.goesOut() : "a hand's", typeof before.out === "string" ? before.out : "a hand's", what);
      if (typeof before.out !== "string") assertSame(back.goesOut(), before.out, what);
      if (place.screen === null && !same(back.cam.current, before.screen)) seen.aside++;
      else assertSame(back.cam.current, before.screen, what);
      if (place.own !== null && place.screen !== null) seen.both++;
      if (random() < 0.3) page = back;
    }
  }
  for (const [what, times] of Object.entries(seen)) assert.ok(times > 300, `${what}: ${times}`);
});
