import assert from "node:assert/strict";
import { test } from "node:test";
import { openCardHidesMap, turnFitBy } from "./turnFold.ts";

/** The open card in the lane, at the right of what a side sheet leaves. */
const lane = (map: { width: number }, sheet: number, height: number) => ({ left: map.width - sheet - 312, top: 104, width: 304, height });
const chrome = (sheet: number) => ({ top: 96, bottom: 60, sheet });

test("a laptop at 200% with Initiative open keeps its map: the turn card opens folded", () => {
  const map = { width: 720, height: 450 };
  assert.equal(openCardHidesMap({ map, chrome: chrome(340), window: null, card: lane(map, 340, 210) }), true);
  assert.equal(openCardHidesMap({ map, chrome: chrome(0), window: null, card: lane(map, 0, 210) }), false, "with no sheet, 408 px of map show beside it");
});

test("beside a sheet, a short laptop at 200% folds it, and a phone held sideways keeps the 172 px of map beside it", () => {
  const folds = (map: { width: number; height: number }) => openCardHidesMap({ map, chrome: chrome(360), window: null, card: lane(map, 360, map.height - 60 - 104) });
  assert.equal(folds({ width: 683, height: 328 }), true, "11 px beside it and none under it");
  assert.equal(folds({ width: 844, height: 390 }), false);
});

test("the token window beside the card counts, though the card alone would leave the map enough", () => {
  const map = { width: 750, height: 450 };
  const card = lane(map, 0, 210);
  const window = { box: { left: 8, top: 104, width: 304, height: 280 }, laneLeft: map.width - 312, freeRight: map.width - 8, mode: "dock" as const };
  assert.equal(openCardHidesMap({ map, chrome: chrome(0), window: null, card }), false);
  assert.equal(openCardHidesMap({ map, chrome: chrome(0), window, card: { ...card, height: 280 } }), true);
});

test("a monitor's card never folds, not even with a sheet and the window open", () => {
  const map = { width: 1580, height: 1080 };
  assert.equal(openCardHidesMap({ map, chrome: chrome(0), window: { box: { left: 1268, top: 500, width: 304, height: 500 }, laneLeft: 1268, freeRight: 1572, mode: "dock" }, card: lane(map, 0, 300) }), false);
});

test("against a bar that shares the lane, the turn card opens where it clears the bar, else folds, and alone with no room for its row it goes", () => {
  const fit = (top: number, bar: number, open = 210, alone = true) => turnFitBy({ top, alone, open, bar: { top: bar, height: 160 } });
  assert.equal(turnFitBy({ top: 104, alone: true, open: 210, bar: null }), "open", "no bar in the lane");
  assert.equal(fit(104, 104 + 210 + 8), "open");
  assert.equal(fit(104, 104 + 210 + 7), "folded");
  assert.equal(fit(104, 104 + 44 + 8), "folded");
  assert.equal(fit(104, 104 + 44 + 7), "hidden");
  assert.equal(fit(104, 104 + 44 + 7, 210, false), "folded", "under other cards the column cuts its row");
  assert.equal(fit(272, 104), "open", "under the bar");
  // Not drawn open yet: its row says whether it has room at all.
  assert.equal(fit(104, 104 + 44 + 8, 0), "open");
  assert.equal(fit(104, 104 + 44 + 7, 0), "hidden");
});
