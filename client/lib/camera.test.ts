import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  barShift,
  cameraForView,
  clampScale,
  fitRect,
  heldCamera,
  keepInView,
  MAX_SCALE,
  MIN_SCALE,
  pinchCamera,
  rectClear,
  wheelZoomFactor,
  zoomAt,
  type Camera,
} from "./camera.ts";
import { cameraAt, cameraOfStage, holdStill, screenToView, viewToScreen, type Point } from "./camera.ts";
import { CameraGesture, LongPress } from "./gestures.ts";
import { isometric, TOP_DOWN, toView, toWorld, turned, viewBox, type Turn, type ViewPoint } from "./view.ts";

const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);

describe("camera", () => {
  const cam: Camera = { x: 100, y: 50, scale: 40 };

  test("world and screen round trip", () => {
    const s = viewToScreen(cam, toView(TOP_DOWN, { x: 2.5, y: -1 }));
    assert.deepEqual(s, { x: 200, y: 10 });
    assert.deepEqual(toWorld(TOP_DOWN, screenToView(cam, s)), { x: 2.5, y: -1 });
  });

  test("zooming keeps the point under the cursor in place", () => {
    const anchor = { x: 321, y: 123 };
    const before = toWorld(TOP_DOWN, screenToView(cam, anchor));
    const zoomed = zoomAt(cam, anchor, 1.7);
    close(zoomed.scale, 68);
    const after = toWorld(TOP_DOWN, screenToView(zoomed, anchor));
    close(after.x, before.x);
    close(after.y, before.y);
  });

  test("zoom is bounded", () => {
    assert.equal(zoomAt(cam, { x: 0, y: 0 }, 1000).scale, MAX_SCALE);
    assert.equal(zoomAt(cam, { x: 0, y: 0 }, 0.0001).scale, MIN_SCALE);
    assert.equal(clampScale(50), 50);
  });

  test("a zoom past its limit leaves the map where it was, though rounding moves the numbers, and the least pan or zoom does not", () => {
    let rounded = 0;
    for (let i = 0; i < 500; i++) {
      const anchor = { x: (i * 37.31) % 1400, y: (i * 21.77) % 900 };
      for (const [scale, factor] of [[MAX_SCALE, 1.1], [MIN_SCALE, 0.9]] as const) {
        const from: Camera = { x: -i * 13.37, y: 300 - i * 7.13, scale };
        const next = zoomAt(from, anchor, factor);
        if (next.x !== from.x || next.y !== from.y) rounded++;
        assert.equal(heldCamera(next, from), true, `${JSON.stringify(from)} at ${JSON.stringify(anchor)}`);
      }
    }
    assert.ok(rounded > 0, "none was rounded, so an exact comparison would do");
    assert.equal(heldCamera({ ...cam, x: cam.x + 0.01 }, cam), false);
    assert.equal(heldCamera({ ...cam, y: cam.y - 0.01 }, cam), false);
    assert.equal(heldCamera(zoomAt(cam, { x: cam.x, y: cam.y }, 1.0001), cam), false);
  });

  test("wheel zoom is symmetric and stronger for trackpad pinches", () => {
    close(wheelZoomFactor(100, 0, false) * wheelZoomFactor(-100, 0, false), 1);
    assert.ok(wheelZoomFactor(-10, 0, true) > wheelZoomFactor(-10, 0, false));
    assert.ok(wheelZoomFactor(-3, 1, false) > 1, "line mode zooms in for a scroll up");
  });

  test("fit centers the rectangle and fits its longer side", () => {
    const fitted = fitRect({ width: 400, height: 300 }, viewBox(TOP_DOWN, { x: 0, y: 0, width: 30, height: 20 }), 0);
    close(fitted.scale, 400 / 30);
    const center = viewToScreen(fitted, toView(TOP_DOWN, { x: 15, y: 10 }));
    close(center.x, 200);
    close(center.y, 150);
  });

  test("fit keeps the rectangle clear of the bars over the canvas", () => {
    // A tablet: a 52 px top bar, and a 56 px toolbar under a 53 px tool options bar.
    const viewport = { width: 820, height: 1180 };
    const insets = { top: 52, right: 0, bottom: 109, left: 0 };
    const fitted = fitRect(viewport, viewBox(TOP_DOWN, { x: 0, y: 0, width: 30, height: 40 }), 12, insets);
    const topLeft = viewToScreen(fitted, toView(TOP_DOWN, { x: 0, y: 0 }));
    const bottomRight = viewToScreen(fitted, toView(TOP_DOWN, { x: 30, y: 40 }));
    assert.ok(topLeft.y >= 52 + 12 - 1e-9, `top row at ${topLeft.y} is under the top bar`);
    assert.ok(bottomRight.y <= 1180 - 109 - 12 + 1e-9, `bottom row at ${bottomRight.y} is under the bars`);
    close((topLeft.y + bottomRight.y) / 2, 52 + (1180 - 52 - 109) / 2);
    close((topLeft.x + bottomRight.x) / 2, 410);
  });

  test("a zoom worth the padding: the fit takes it where the padding alone would miss it, with the whole rectangle still clear of the bars", () => {
    // A phone held sideways in a fight: a 53 px top bar, the 48 px turn band and a 60 px toolbar.
    const viewport = { width: 844, height: 390 };
    const calm = { top: 53, right: 0, bottom: 60, left: 0 };
    const fight = { ...calm, top: 53 + 48 };
    const box = (h: number) => viewBox(TOP_DOWN, { x: 0, y: 0, width: 20, height: h });
    assert.ok(fitRect(viewport, box(14), 24, fight).scale < 14, "the padding alone misses it");
    const fitted = fitRect(viewport, box(14), 24, fight, 14);
    assert.equal(fitted.scale, 14);
    assert.ok(rectClear(fitted, box(14), viewport, fight));
    for (let h = 1; h <= 40; h++) {
      const before = fitRect(viewport, box(h), 24, calm);
      const after = fitRect(viewport, box(h), 24, fight, 14);
      if (before.scale >= 14) assert.ok(after.scale >= 14, `${h} squares tall fell to ${after.scale} as the band came`);
      assert.ok(rectClear(after, box(h), viewport, fight), `${h} squares tall`);
      const padded = fitRect(viewport, box(h), 24, fight);
      if (padded.scale >= 14 || after.scale < 14) assert.deepEqual(after, padded, `${h} squares tall keeps its padding`);
    }
  });

  test("a rectangle is clear when no inset covers any of it", () => {
    const fitted = fitRect({ width: 400, height: 300 }, viewBox(TOP_DOWN, { x: 0, y: 0, width: 30, height: 20 }), 0, { top: 0, right: 0, bottom: 50, left: 0 });
    const rect = { x: 0, y: 0, width: 30, height: 20 };
    assert.equal(rectClear(fitted, viewBox(TOP_DOWN, rect), { width: 400, height: 300 }, { top: 0, right: 0, bottom: 50, left: 0 }), true);
    assert.equal(rectClear(fitted, viewBox(TOP_DOWN, rect), { width: 400, height: 300 }, { top: 0, right: 0, bottom: 20, left: 0 }), true);
    assert.equal(rectClear(fitted, viewBox(TOP_DOWN, rect), { width: 400, height: 300 }, { top: 0, right: 0, bottom: 80, left: 0 }), false);
  });

  test("a saved view puts its point at the center", () => {
    const c = cameraForView({ width: 400, height: 300 }, toView(TOP_DOWN, { x: 10, y: 5 }), 50);
    assert.deepEqual(viewToScreen(c, toView(TOP_DOWN, { x: 10, y: 5 })), { x: 200, y: 150 });
  });

  test("pinch keeps the world point under the fingers pinned while they move", () => {
    const base = { cam, mid: { x: 200, y: 200 }, dist: 100 };
    const pinned = toWorld(TOP_DOWN, screenToView(cam, base.mid));
    const next = pinchCamera(base, { mid: { x: 260, y: 180 }, dist: 150 });
    close(next.scale, 60);
    const under = toWorld(TOP_DOWN, screenToView(next, { x: 260, y: 180 }));
    close(under.x, pinned.x);
    close(under.y, pinned.y);
  });
});

describe("the camera in view space (docs/design/design-v1-isometric-view.md 4.1, 4.2)", () => {
  const cam: Camera = { x: 100, y: 50, scale: 40 };

  test("view and screen round trip", () => {
    const s = viewToScreen(cam, toView(isometric(0), { x: 0, y: 0 }));
    assert.deepEqual(s, { x: 100, y: 50 });
    const v = screenToView(cam, { x: 321, y: -7 });
    assert.deepEqual(viewToScreen(cam, v), { x: 321, y: -7 });
  });

  test("a camera at a point shows that point there", () => {
    const at = toView(isometric(2), { x: 12, y: 7 }, 3);
    const c = cameraAt({ x: 195, y: 400 }, at, 55);
    assert.equal(c.scale, 55);
    const s = viewToScreen(c, at);
    close(s.x, 195);
    close(s.y, 400);
    assert.deepEqual(cameraForView({ width: 390, height: 800 }, at, 55), cameraAt({ x: 195, y: 400 }, at, 55));
  });

  test("a turn with the selected token on screen keeps it put at the same scale, through every turn and back", () => {
    const token = { x: 14.5, y: 9.5 };
    let turn: Turn = 0;
    let c: Camera = cameraAt({ x: 200, y: 300 }, toView(isometric(turn), token), 48);
    for (const by of [1, 1, 1, 1, -1, -1] as const) {
      const next = turned(turn, by);
      c = holdStill(c, toView(isometric(turn), token), toView(isometric(next), token));
      turn = next;
      const s = viewToScreen(c, toView(isometric(turn), token));
      close(s.x, 200);
      close(s.y, 300);
      assert.equal(c.scale, 48);
    }
  });

  test("Fit in Isometric frames the scene's whole diamond", () => {
    const viewport = { width: 390, height: 844 };
    for (const turn of [0, 1, 2, 3] as const) {
      const view = isometric(turn);
      const c = fitRect(viewport, viewBox(view, { x: 0, y: 0, width: 40, height: 25 }), 24);
      for (const corner of [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
        { x: 0, y: 25 },
        { x: 40, y: 25 },
      ]) {
        const s = viewToScreen(c, toView(view, corner));
        assert.ok(s.x >= 24 - 1e-9 && s.x <= 390 - 24 + 1e-9 && s.y >= 24 - 1e-9 && s.y <= 844 - 24 + 1e-9, `turn ${turn} corner ${corner.x},${corner.y}`);
      }
    }
  });

  test("a stage's camera reads its position and scale, an unscaled stage as 1", () => {
    assert.deepEqual(cameraOfStage({ x: () => 3, y: () => 4, scaleX: () => 20 }), { x: 3, y: 4, scale: 20 });
    assert.deepEqual(cameraOfStage({ x: () => 3, y: () => 4, scaleX: () => 0 }), { x: 3, y: 4, scale: 1 });
  });
});

describe("the camera's bounds with a token bar over the map (docs/design/design-v1-bar-compact.md 4 and 3.6)", () => {
  // A 390 x 844 canvas, a 30 x 20 scene at 44 px a cell (1320 x 880), and the strip's cover of 182 px at the foot over a 52 px top bar.
  const viewport = { width: 390, height: 844 };
  const bounds = { w: 30, h: 20 };
  const insets = { top: 52, right: 0, bottom: 182, left: 0 };

  test("a pan clamps as before where the camera stood inside its bounds", () => {
    // The map's top edge may come down to 64 px above the strip, at 844 - 182 - 64 = 598.
    const from = { x: 0, y: 500, scale: 44 };
    assert.deepEqual(keepInView({ x: 0, y: 700, scale: 44 }, viewport, bounds, insets, 64, from), { x: 0, y: 598, scale: 44 });
    assert.deepEqual(keepInView({ x: 0, y: 700, scale: 44 }, viewport, bounds, insets), { x: 0, y: 598, scale: 44 });
  });

  test("a camera the strip appeared over, past the bound, may come toward it or stay, and never jumps to it or goes further out (BC-OPUS-7)", () => {
    const from = { x: 0, y: 650, scale: 44 };
    assert.deepEqual(keepInView({ x: 0, y: 640, scale: 44 }, viewport, bounds, insets, 64, from), { x: 0, y: 640, scale: 44 }, "toward the bound");
    const still = { x: 10, y: 650, scale: 44 };
    assert.equal(keepInView(still, viewport, bounds, insets, 64, from), still, "a sideways pan leaves it");
    assert.deepEqual(keepInView({ x: 0, y: 700, scale: 44 }, viewport, bounds, insets, 64, from), { x: 0, y: 650, scale: 44 }, "no further out");
    // With no `from`, the old clamp jumps it.
    assert.deepEqual(keepInView({ x: 0, y: 650, scale: 44 }, viewport, bounds, insets), { x: 0, y: 598, scale: 44 });
    // The far edge keeps the same rule: a map whose bottom stood 20 px under the top bar stays, and goes no higher.
    const high = { x: 0, y: 52 + 20 - 880, scale: 44 };
    assert.deepEqual(keepInView({ x: 0, y: high.y - 30, scale: 44 }, viewport, bounds, insets, 64, high), high);
    // A pinch from there compares the edges on screen, whatever the scale.
    const zoomed = keepInView({ x: 0, y: 700, scale: 22 }, viewport, bounds, insets, 64, from);
    assert.equal(zoomed.y, 650);
    // Pinched out from the high map, its bottom edge, at 72 on screen, still goes no higher: 72 - 440 at 22 px a cell.
    assert.equal(keepInView({ x: 0, y: high.y - 30, scale: 22 }, viewport, bounds, insets, 64, high).y, 72 - 440);
  });

  test("the clearing move goes up just as asked inside the bounds, stops at the pan limit, and never past it (BAR-ASTRA-07)", () => {
    const cam = { x: 0, y: -100, scale: 44 };
    assert.deepEqual(barShift(cam, -72, viewport, bounds, insets), { x: 0, y: -172, scale: 44 });
    // The map's bottom edge may rise to 64 px under the top bar, at 116: y = 116 - 880 = -764.
    const low = { x: 0, y: -740, scale: 44 };
    assert.deepEqual(barShift(low, -72, viewport, bounds, insets), { x: 0, y: -764, scale: 44 }, "at the pan limit");
    const past = { x: 0, y: -790, scale: 44 };
    assert.deepEqual(barShift(past, -72, viewport, bounds, insets), past, "past the limit already: it goes no further");
    // At 130% the frame's 72 chrome px are 93.6 canvas px.
    close(barShift(cam, -72 * 1.3, viewport, bounds, insets).y, -100 - 93.6);
  });
});

describe("camera gesture", () => {
  const cam: Camera = { x: 0, y: 0, scale: 50 };

  test("one finger on empty map pans", () => {
    const g = new CameraGesture();
    assert.equal(g.down(1, { x: 10, y: 10 }, cam, true), "pan");
    assert.deepEqual(g.move(1, { x: 30, y: 5 }), { cam: { x: 20, y: -5, scale: 50 }, grip: { others: cam, factor: 1, drags: true } });
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: false, held: false });
    assert.equal(g.mode, "idle");
  });

  test("a press that stays within 8 px is a tap", () => {
    const g = new CameraGesture();
    g.down(1, { x: 10, y: 10 }, cam, true);
    g.move(1, { x: 14, y: 13 });
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: true, held: false });
  });

  test("one finger on a token is left to Konva", () => {
    const g = new CameraGesture();
    assert.equal(g.down(1, { x: 10, y: 10 }, cam, false), "tool");
    assert.equal(g.move(1, { x: 50, y: 50 }), null);
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: false, held: false });
  });

  test("a second finger starts a pinch, even over a token drag", () => {
    const g = new CameraGesture();
    g.down(1, { x: 100, y: 100 }, cam, false);
    assert.equal(g.down(2, { x: 200, y: 100 }, cam, true), "pinch");
    const { cam: zoomed, grip } = g.move(2, { x: 300, y: 100 })!;
    close(zoomed.scale, 100);
    assert.deepEqual(grip, { others: cam, factor: 2, drags: false });
    // The midpoint moved from 150 to 200 and the world point under it stayed.
    const pinned = toWorld(TOP_DOWN, screenToView(cam, { x: 150, y: 100 }));
    const under = toWorld(TOP_DOWN, screenToView(zoomed, { x: 200, y: 100 }));
    close(under.x, pinned.x);
    close(under.y, pinned.y);
  });

  test("lifting one of two fingers re-baselines, so the camera does not jump", () => {
    const g = new CameraGesture();
    g.down(1, { x: 100, y: 100 }, cam, true);
    g.down(2, { x: 200, y: 100 }, cam, true);
    const zoomed = g.move(2, { x: 300, y: 100 })!.cam;
    g.up(2, zoomed);
    assert.equal(g.mode, "pan");
    // The remaining finger has not moved yet, so the camera holds.
    assert.deepEqual(g.move(1, { x: 100, y: 100 })!.cam, zoomed);
    assert.deepEqual(g.move(1, { x: 110, y: 100 })!.cam, { ...zoomed, x: zoomed.x + 10 });
    assert.deepEqual(g.up(1, zoomed), { tapOnEmpty: false, held: false });
  });

  test("a pinch and a pan carry what had gone out to the screens that follow as their fingers landed, and a zoom past the limit its whole factor", () => {
    const g = new CameraGesture();
    g.minScale = 40;
    const landed = { ...cam, scale: 70 };
    const since = { ...cam, scale: 60 };
    let theirs = landed;
    g.others = () => theirs;
    g.down(1, { x: 100, y: 100 }, cam, true);
    g.down(2, { x: 200, y: 100 }, cam, true);
    theirs = since;
    const pinched = g.move(2, { x: 120, y: 100 })!;
    assert.equal(pinched.cam.scale, 40);
    assert.deepEqual(pinched.grip, { others: landed, factor: 0.2, drags: false });
    g.up(2, pinched.cam);
    assert.deepEqual(g.move(1, { x: 90, y: 100 })!.grip, { others: since, factor: 1, drags: true }, "one finger left begins again from what they have now");
  });

  test("one pointer drags the map once it is past a tap's slop, and a pinch's first or last finger only from there", () => {
    const g = new CameraGesture();
    const drags = (id: number, x: number) => g.move(id, { x, y: 100 })!.grip.drags;
    g.down(1, { x: 100, y: 100 }, cam, true);
    assert.deepEqual([drags(1, 106), drags(1, 109), drags(1, 101)], [false, true, true], "it stays one, wherever it goes on to");
    g.down(2, { x: 200, y: 100 }, cam, true);
    assert.deepEqual([drags(1, 60), drags(2, 260)], [false, false], "two fingers");
    g.up(2, cam);
    assert.deepEqual([drags(1, 64), drags(1, 80)], [false, true], "the finger left begins again");
    g.up(1, cam);
    g.down(3, { x: 100, y: 100 }, cam, true);
    assert.equal(drags(3, 104), false, "the next press");
  });

  test("two fingers that travel together drag the map from where both were down, zooming or not, and a pinch in place, with a finger resting or not, only zooms", () => {
    const drags = (start: [Point, Point], end: [Point, Point], steps = 40) => {
      const g = new CameraGesture();
      // The first finger has moved along before the second lands, far from it.
      g.down(1, { x: start[0].x - 5, y: start[0].y }, cam, true);
      g.move(1, start[0]);
      g.down(2, start[1], cam, true);
      const said: boolean[] = [];
      for (let i = 1; i <= steps; i++) {
        for (const id of [0, 1] as const) said.push(g.move(id + 1, { x: start[id].x + ((end[id].x - start[id].x) * i) / steps, y: start[id].y + ((end[id].y - start[id].y) * i) / steps })!.grip.drags);
      }
      assert.deepEqual(said, said.slice().sort((a, b) => Number(a) - Number(b)), "it stays one");
      return said.at(-1);
    };
    const [a, b] = [{ x: 100, y: 300 }, { x: 200, y: 300 }];
    const by = (p: Point, x: number, y = 0) => ({ x: p.x + x, y: p.y + y });
    const rows: [string, [Point, Point], boolean][] = [
      ["a resting finger, out", [a, by(b, 150)], false],
      ["a resting finger, in", [by(a, 60), b], false],
      ["a pinch in place", [by(a, -60), by(b, 60)], false],
      ["a pan less than a tap's slip", [by(a, 5, 5), by(b, 5, 5)], false],
      ["a pan", [by(a, 0, 100), by(b, 0, 100)], true],
      ["a slow short pan", [by(a, 9), by(b, 9)], true],
      ["a pinch that travels along", [by(a, 35), by(b, 165)], true],
    ];
    // One finger rests while the other comes nearer or goes away, straight or at an angle.
    for (const deg of [0, 45, 90, 135, 180]) for (const far of [13, 80]) {
      const [x, y] = [Math.cos((deg * Math.PI) / 180) * far, Math.sin((deg * Math.PI) / 180) * far];
      rows.push([`the first resting, ${far} px at ${deg} degrees`, [a, by(b, x, y)], false], [`the second resting, ${far} px at ${deg} degrees`, [by(a, x, y), b], false]);
    }
    for (const [what, end, want] of rows) for (const steps of [1, 400]) assert.equal(drags([a, b], end, steps), want, `${what}, in ${steps} steps`);
    const back = new CameraGesture();
    back.down(1, a, cam, true);
    back.down(2, b, cam, true);
    for (const y of [50, 0]) for (const [id, p] of [[1, a], [2, b]] as const) back.move(id, by(p, 0, y));
    assert.equal(back.move(1, a)!.grip.drags, true, "a pan there and back is one still");
    back.up(1, cam);
    assert.equal(back.move(2, by(b, 3))!.grip.drags, false, "the finger that stays begins anew");
  });

  test("three or more fingers are ignored, and going back to two re-baselines", () => {
    const g = new CameraGesture();
    g.down(1, { x: 0, y: 0 }, cam, true);
    g.down(2, { x: 100, y: 0 }, cam, true);
    assert.equal(g.down(3, { x: 50, y: 50 }, cam, true), "ignored");
    assert.equal(g.move(3, { x: 80, y: 80 }), null);
    g.up(3, cam);
    assert.equal(g.mode, "pinch");
    assert.deepEqual(g.move(1, { x: 0, y: 0 })!.cam, cam);
  });

  test("a press its hold-to-ping fired for is a held tap, and the next press starts unheld", () => {
    const g = new CameraGesture();
    g.down(1, { x: 10, y: 10 }, cam, true);
    g.move(1, { x: 13, y: 12 });
    g.hold(1);
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: true, held: true });
    g.down(1, { x: 10, y: 10 }, cam, true);
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: true, held: false });
  });

  test("a still press on a token or for a box the ping reported is held, though it is no tap on empty map", () => {
    const g = new CameraGesture();
    // Multi-select's box gesture goes down as "tool", not on empty map (Stage.tsx).
    g.down(1, { x: 10, y: 10 }, cam, false);
    g.move(1, { x: 14, y: 13 });
    g.hold(1);
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: false, held: true });
    g.down(1, { x: 10, y: 10 }, cam, false);
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: false, held: false });
    // Moved past the slop after the ping: a box drag, not a hold.
    g.down(1, { x: 10, y: 10 }, cam, false);
    g.hold(1);
    g.move(1, { x: 60, y: 10 });
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: false, held: false });
  });

  test("a ping report for another pointer, for a pan, or for a pinch's finger holds nothing", () => {
    const g = new CameraGesture();
    g.down(1, { x: 10, y: 10 }, cam, true);
    g.hold(2);
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: true, held: false });
    g.down(1, { x: 10, y: 10 }, cam, true);
    g.move(1, { x: 40, y: 10 });
    g.hold(1);
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: false, held: false });
    g.down(1, { x: 10, y: 10 }, cam, true);
    g.down(2, { x: 90, y: 10 }, cam, true);
    g.hold(1);
    g.up(2, cam);
    assert.deepEqual(g.up(1, cam), { tapOnEmpty: false, held: false });
  });

  test("moves of unknown pointers are ignored", () => {
    const g = new CameraGesture();
    assert.equal(g.move(9, { x: 1, y: 1 }), null);
    assert.deepEqual(g.up(9, cam), { tapOnEmpty: false, held: false });
  });
});

describe("long press", () => {
  function fakeTimers() {
    const pending = new Map<number, () => void>();
    let next = 1;
    return {
      timers: {
        set: (fn: () => void) => {
          pending.set(next, fn);
          return next++;
        },
        clear: (h: unknown) => void pending.delete(h as number),
      },
      fire: () => {
        for (const [h, fn] of [...pending]) {
          pending.delete(h);
          fn();
        }
      },
      pending,
    };
  }

  test("fires when the press holds still", () => {
    const t = fakeTimers();
    const lp = new LongPress({ timers: t.timers });
    let fired = 0;
    lp.start({ x: 0, y: 0 }, () => fired++);
    lp.move({ x: 5, y: 5 });
    t.fire();
    assert.equal(fired, 1);
    assert.equal(lp.pending, false);
  });

  test("8 px of movement cancels it", () => {
    const t = fakeTimers();
    const lp = new LongPress({ timers: t.timers });
    let fired = 0;
    lp.start({ x: 0, y: 0 }, () => fired++);
    lp.move({ x: 9, y: 0 });
    t.fire();
    assert.equal(fired, 0);
  });

  test("an explicit cancel stops it", () => {
    const t = fakeTimers();
    const lp = new LongPress({ timers: t.timers });
    let fired = 0;
    lp.start({ x: 0, y: 0 }, () => fired++);
    lp.cancel();
    t.fire();
    assert.equal(fired, 0);
    assert.equal(t.pending.size, 0);
  });
});

describe("keep in view in Isometric (docs/design/design-v1-isometric-view.md ISO-D14)", () => {
  const viewport = { width: 400, height: 800 };
  const bounds = { w: 20, h: 30 };
  const insets = { top: 60, right: 0, bottom: 140, left: 0 };
  const middle = { x: 200, y: 60 + (800 - 60 - 140) / 2 };
  const groundOf = (turn: Turn) => ({ toGround: (v: ViewPoint) => toWorld(isometric(turn), v), toView: (p: { x: number; y: number }) => toView(isometric(turn), p) });
  const groundAt = (cam: Camera, turn: Turn) => toWorld(isometric(turn), screenToView(cam, middle));

  test("a pan past the scene stops with the ground under the clear area's middle on its edge, at every turn", () => {
    for (const turn of [0, 1, 2, 3] as Turn[]) {
      const far = { x: 5000, y: -3000, scale: 20 };
      const kept = keepInView(far, viewport, bounds, insets, 64, undefined, groundOf(turn));
      const at = groundAt(kept, turn);
      assert.ok(at.x >= -1e-9 && at.x <= bounds.w + 1e-9 && at.y >= -1e-9 && at.y <= bounds.h + 1e-9, `turn ${turn}: ${JSON.stringify(at)}`);
      assert.equal(kept.scale, 20);
      // A camera whose middle is on the scene stays as it is.
      const fine = cameraForView(viewport, toView(isometric(turn), { x: 10, y: 15 }), 20);
      assert.equal(keepInView(fine, viewport, bounds, insets, 64, undefined, groundOf(turn)), fine);
    }
  });

  test("a camera already past an edge may stay or come back, and never jumps to it", () => {
    const turn: Turn = 1;
    const ground = groundOf(turn);
    // The middle's ground stands 3 cells past the west edge.
    const shifted = cameraAt(middle, toView(isometric(turn), { x: -3, y: 15 }), 20);
    const from = keepInView(shifted, viewport, bounds, insets, 64, undefined, ground);
    assert.ok(Math.abs(groundAt(from, turn).x) < 1e-9, "without `from` it clamps to the edge");
    assert.equal(keepInView(shifted, viewport, bounds, insets, 64, shifted, ground), shifted, "from where it stood, it may stay");
    const further = { ...shifted, x: shifted.x + 40 };
    const held = keepInView(further, viewport, bounds, insets, 64, shifted, ground);
    assert.ok(groundAt(held, turn).x >= groundAt(shifted, turn).x - 1e-9, "never further out than it stood");
  });

  test("the token bar's shift is bounded the same way", () => {
    const ground = groundOf(0);
    const cam = cameraAt(middle, toView(isometric(0), { x: 1, y: 1 }), 20);
    const moved = barShift(cam, 2000, viewport, bounds, insets, ground);
    const at = toWorld(isometric(0), screenToView(moved, middle));
    assert.ok(at.x >= -1e-9 && at.y >= -1e-9, JSON.stringify(at));
  });
});
