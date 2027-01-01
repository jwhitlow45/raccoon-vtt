import assert from "node:assert/strict";
import { test } from "node:test";
import { counted, listWords } from "./words.ts";

test("a list reads as a sentence lists it, with no comma before the last", () => {
  assert.deepEqual([[], ["Thorn"], ["Thorn", "Bree"], ["Thorn", "Bree", "Mira"]].map(listWords), ["", "Thorn", "Thorn and Bree", "Thorn, Bree and Mira"]);
});

test("a count takes its word's plural for everything but one", () => {
  assert.deepEqual([0, 1, 2].map((n) => counted(n, "door", "doors")), ["0 doors", "1 door", "2 doors"]);
  assert.deepEqual([1, 2].map((n) => counted(n, "Hit Point Die", "Hit Point Dice")), ["1 Hit Point Die", "2 Hit Point Dice"]);
});
