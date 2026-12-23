import assert from "node:assert/strict";
import { test } from "node:test";
import { isometric, TOP_DOWN, viewBox } from "../lib/view.ts";
import { NO_SIDES } from "./barDock.ts";
import { middleInView, sheetCover } from "./sheetCover.ts";

const PHONE = { width: 390, height: 844 };
const BARS = { top: 52, right: 0, bottom: 110, left: 0 };

test("an upright phone's sheet covers the map's foot from its own top, over the toolbar it stands on", () => {
  assert.deepEqual(sheetCover(PHONE, BARS, { left: 0, top: 380, width: 390, height: 404 }), { ...NO_SIDES, bottom: 464 });
});

test("a sideways phone's sheet covers the map's right", () => {
  assert.deepEqual(sheetCover({ width: 844, height: 390 }, { top: 44, right: 0, bottom: 60, left: 0 }, { left: 484, top: 44, width: 360, height: 286 }), { ...NO_SIDES, right: 360 });
});

test("a sheet over the whole map covers nothing, and neither does none", () => {
  assert.deepEqual(sheetCover(PHONE, BARS, { left: 0, top: 0, width: 390, height: 844 }), NO_SIDES);
  assert.deepEqual(sheetCover(PHONE, BARS, { left: 0, top: 70, width: 390, height: 714 }), NO_SIDES, "18 px of map are no map to place on");
  assert.deepEqual(sheetCover(PHONE, BARS, null), NO_SIDES);
});

const SCENE = { w: 30, h: 20 };
const SHEET = { ...NO_SIDES, bottom: 566 };

test("the middle of the map in view is the middle of what the bars and the sheet leave clear, where the scene shows there", () => {
  // Zoomed in, the scene runs off the canvas on every side.
  const live = { camera: { x: -400, y: 0, scale: 40 }, viewport: PHONE, view: TOP_DOWN };
  assert.deepEqual(middleInView(live, BARS, SHEET, SCENE), { x: (195 + 400) / 40, y: (52 + 278) / 2 / 40 });
  assert.deepEqual(middleInView(live, BARS, NO_SIDES, SCENE), { x: (195 + 400) / 40, y: (52 + 734) / 2 / 40 }, "no sheet: between the bars");
});

test("a scene wholly behind the sheet gives the middle between the bars, not the scene's top edge", () => {
  // Fitted, the scene shows from 279 px to 507 px, and the sheet from 278 px.
  const live = { camera: { x: 24, y: 279, scale: 11.4 }, viewport: PHONE, view: TOP_DOWN };
  const at = middleInView(live, BARS, SHEET, SCENE);
  assert.deepEqual(at, { x: 15, y: (393 - 279) / 11.4 });
  assert.equal(Math.round(at.y), 10, "the middle of the scene's 20 rows");
});

test("the scene's own edges count as the scene, in both views", () => {
  const on = (y: number) => middleInView({ camera: { x: 24, y, scale: 11.4 }, viewport: PHONE, view: TOP_DOWN }, BARS, SHEET, SCENE);
  assert.equal(on(165).y, 0, "the clear part's middle lies on the top edge");
  assert.notEqual(on(165.5).y, (165 - 165.5) / 11.4);
  const view = isometric(0);
  const box = viewBox(view, { x: 0, y: 0, width: SCENE.w, height: SCENE.h });
  // The board's top corner stands 20 px under the clear part's middle, so its middle lies between the bars.
  const at = middleInView({ camera: { x: 195 - (box.x + box.width / 2) * 14, y: 185 - box.y * 14, scale: 14 }, viewport: PHONE, view }, BARS, SHEET, SCENE);
  assert.ok(at.x > 0 && at.y > 0 && at.x < SCENE.w && at.y < SCENE.h, JSON.stringify(at));
});

test("a scene off any side of the clear part's middle gives the middle between the bars", () => {
  const canvas = { width: 600, height: 600 };
  const scene = { w: 10, h: 4 };
  // The scene lies round the canvas's own middle, 100 px by 40 px, and the cover moves the clear part's middle past one of its sides.
  const at = (cover: Partial<typeof NO_SIDES>) => middleInView({ camera: { x: 250, y: 280, scale: 10 }, viewport: canvas, view: TOP_DOWN }, NO_SIDES, { ...NO_SIDES, ...cover }, scene);
  const middle = { x: 5, y: 2 };
  for (const cover of [{ right: 120 }, { left: 120 }, { bottom: 60 }, { top: 60 }]) assert.deepEqual(at(cover), middle, JSON.stringify(cover));
  assert.deepEqual(at({ right: 80 }), { x: 1, y: 2 }, "still on the scene");
});

test("a map moved away from both middles keeps the clear part's", () => {
  const live = { camera: { x: 24, y: 800, scale: 11.4 }, viewport: PHONE, view: TOP_DOWN };
  assert.equal(middleInView(live, BARS, SHEET, SCENE).y, (165 - 800) / 11.4);
});
