import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_INSETS } from "../lib/camera.ts";
import { isometric, TOP_DOWN, viewBox } from "../lib/view.ts";
import { clearMap, readableCell, type Cover } from "./clearMap.ts";
import { countedIn, coversOver, coversSlot, leaveReader, middleInView, sheetCover, shownPart } from "./covers.ts";

const PHONE = { width: 390, height: 844 };
const BARS = { top: 52, right: 0, bottom: 110, left: 0 };

test("an upright phone's sheet covers the map's foot from its own top", () => {
  const sheet = { left: 0, top: 380, width: 390, height: 404 };
  assert.deepEqual(sheetCover(390, sheet), { box: sheet, edge: "bottom" });
});

test("the row that rides on a sheet counts whole on a tall screen, and on a small one the map beside its button is left", () => {
  const name = (left: number, top: number, width: number, height: number): Cover => ({ box: { left, top, width, height }, edge: null });
  const tall = [sheetCover(390, { left: 0, top: 380, width: 390, height: 404 }), name(8, 332, 160, 48), name(262, 332, 120, 48)];
  assert.deepEqual(clearMap(PHONE, BARS, tall, 1), { ...BARS, bottom: 844 - 332 });
  // 320 px by 568 px in a fight at 130%: 72 px over the sheet and 9 px over the row, where no token fits.
  const small = { width: 320, height: 568 };
  const bars = { top: 131, right: 0, bottom: 78, left: 0 };
  const covers = [sheetCover(320, { left: 0, top: 203, width: 320, height: 287 }), name(10, 140, 180, 63)];
  assert.deepEqual(clearMap(small, bars, covers, 1.3, readableCell(1.3)), { ...bars, bottom: 365, left: 190 });
});

test("a sideways phone's sheet covers the map's right, and its row then takes nothing more", () => {
  const sheet = { left: 484, top: 44, width: 360, height: 286 };
  assert.deepEqual(sheetCover(844, sheet), { box: sheet, edge: "right" });
  const row: Cover = { box: { left: 492, top: 0, width: 160, height: 44 }, edge: null };
  assert.deepEqual(clearMap({ width: 844, height: 390 }, NO_INSETS, [sheetCover(844, sheet), row], 1), { ...NO_INSETS, right: 360 });
});

test("a card counts for the part of the column that shows it", () => {
  const column = { left: 8, top: 100, width: 304, height: 300 };
  assert.deepEqual(shownPart({ left: 8, top: 350, width: 304, height: 200 }, column), { left: 8, top: 350, width: 304, height: 50 });
  assert.deepEqual(shownPart({ left: 8, top: 20, width: 304, height: 200 }, column), { left: 8, top: 100, width: 304, height: 120 });
  assert.equal(shownPart({ left: 8, top: 400, width: 304, height: 200 }, column), null, "scrolled out of it");
  assert.equal(shownPart({ left: 8, top: 120, width: 0, height: 0 }, column), null, "not drawn");
});

test("a table display's turn and date cover the map's top, counted from the map's own, and nothing does with neither on", (t) => {
  Object.assign(globalThis, { document: { querySelectorAll: () => [] } });
  t.after(() => void delete (globalThis as { document?: unknown }).document);
  const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });
  // View as the TV has its banner over the page, 70 px of it.
  const map = { getBoundingClientRect: () => rect(0, 70, 1440, 830) } as unknown as HTMLElement;
  const slot = coversSlot.create();
  leaveReader(slot, "head", () => rect(520, 82, 400, 50));
  const covers = coversOver(map, slot, null);
  assert.deepEqual(covers, [{ box: rect(520, 12, 400, 50), edge: "top" }]);
  assert.deepEqual(clearMap({ width: 1440, height: 830 }, NO_INSETS, covers, 1), { ...NO_INSETS, top: 62 });
  leaveReader(slot, "head", () => rect(720, 82, 0, 0));
  assert.deepEqual(coversOver(map, slot, null), []);
});

test("an open sheet and the row on it cover the map, and neither does where the sheet is left out", (t) => {
  const rect = (left: number, top: number, width: number, height: number) => ({ left, top, width, height });
  const map = { getBoundingClientRect: () => rect(0, 0, 390, 844) } as unknown as HTMLElement;
  const row = { hasAttribute: () => true, children: [{ getBoundingClientRect: () => rect(8, 332, 160, 48) }] };
  const sheet = { getBoundingClientRect: () => rect(0, 380, 390, 404), parentElement: { contains: () => true, children: [row] } };
  Object.assign(globalThis, { document: { querySelectorAll: () => [sheet] } });
  t.after(() => void delete (globalThis as { document?: unknown }).document);
  const bar: Cover = { box: rect(0, 700, 390, 60), edge: "bottom" };
  assert.deepEqual(coversOver(map, coversSlot.create(), bar).map(({ box }) => box.top), [380, 332, 700]);
  assert.deepEqual(coversOver(map, coversSlot.create(), bar, false), [{ ...bar, of: "window" }]);
  for (const [over, sheetCounts, counted] of [[bar, true, { window: true, sheet: true }], [bar, false, { window: true, sheet: false }], [null, true, { window: false, sheet: true }], [null, false, { window: false, sheet: false }]] as const) assert.deepEqual(countedIn(coversOver(map, coversSlot.create(), over, sheetCounts)), counted);
  const cards: Cover = { box: rect(8, 60, 374, 52), edge: null };
  assert.deepEqual(countedIn([cards]), { window: false, sheet: false }, "a card is neither");
});

test("a component takes its own reader out, and never the one that came after it", () => {
  const slot = coversSlot.create();
  const first = leaveReader(slot, "cards", () => []);
  const later = () => [{ left: 0, top: 0, width: 1, height: 1 }];
  const second = leaveReader(slot, "cards", later);
  first();
  assert.equal(slot.cards, later);
  second();
  assert.equal(slot.cards, null);
});

const SCENE = { w: 30, h: 20 };
const SHEET = { ...BARS, bottom: 566 };

test("the middle of the map in view is the middle of what the bars and the sheet leave clear, where the scene shows there", () => {
  // Zoomed in, the scene runs off the canvas on every side.
  const live = { camera: { x: -400, y: 0, scale: 40 }, viewport: PHONE, view: TOP_DOWN };
  assert.deepEqual(middleInView(live, BARS, SHEET, SCENE), { x: (195 + 400) / 40, y: (52 + 278) / 2 / 40 });
  assert.deepEqual(middleInView(live, BARS, BARS, SCENE), { x: (195 + 400) / 40, y: (52 + 734) / 2 / 40 }, "no sheet: between the bars");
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
  const at = (cover: Partial<typeof NO_INSETS>) => middleInView({ camera: { x: 250, y: 280, scale: 10 }, viewport: canvas, view: TOP_DOWN }, NO_INSETS, { ...NO_INSETS, ...cover }, scene);
  const middle = { x: 5, y: 2 };
  for (const cover of [{ right: 120 }, { left: 120 }, { bottom: 60 }, { top: 60 }]) assert.deepEqual(at(cover), middle, JSON.stringify(cover));
  assert.deepEqual(at({ right: 80 }), { x: 1, y: 2 }, "still on the scene");
});

test("a map moved away from both middles keeps the clear part's", () => {
  const live = { camera: { x: 24, y: 800, scale: 11.4 }, viewport: PHONE, view: TOP_DOWN };
  assert.equal(middleInView(live, BARS, SHEET, SCENE).y, (165 - 800) / 11.4);
});
