import assert from "node:assert/strict";
import { test } from "node:test";
import { FIELD_HINT, wholeHintFits } from "./entryWords.ts";

test("the field's hint shows whole or not at all", () => {
  const measure = (words: string, px: number) => (words.length * px) / 2;
  for (const scale of [1, 1.3, 2]) {
    assert.equal(wholeHintFits(FIELD_HINT.length * 8, scale, measure), true);
    assert.equal(wholeHintFits(FIELD_HINT.length * 8 - 1, scale, measure), false);
  }
  // At 85% its words are 16 px on the screen, which are 18.8 of the field's own.
  assert.equal(wholeHintFits(113, 0.85, measure), true);
  assert.equal(wholeHintFits(112, 0.85, measure), false);
});
