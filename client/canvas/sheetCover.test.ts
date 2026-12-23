import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_SIDES } from "./barDock.ts";
import { sheetCover } from "./sheetCover.ts";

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
