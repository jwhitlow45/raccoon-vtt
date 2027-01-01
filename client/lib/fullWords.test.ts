import assert from "node:assert/strict";
import { test } from "node:test";
import { fullWords } from "./fullWords.ts";

test("how full something is, never full while it has room and never 0% too large", () => {
  assert.equal(fullWords(9_300, 12_288), "75% full");
  assert.equal(fullWords(12_287, 12_288), "99% full");
  assert.equal(fullWords(12_288, 12_288), "100% full");
  assert.equal(fullWords(12_289, 12_288), "1% too large");
  assert.equal(fullWords(1_010, 1_000), "1% too large", "no rounding of its own past a whole percent");
  assert.equal(fullWords(30_000, 12_000), "150% too large");
});
