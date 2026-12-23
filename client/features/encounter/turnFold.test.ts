import assert from "node:assert/strict";
import { test } from "node:test";
import { turnFitBy } from "./turnFold.ts";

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
