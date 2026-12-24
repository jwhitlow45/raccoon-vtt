import assert from "node:assert/strict";
import { test } from "node:test";
import { FIELD_HINT, wholeHintFits } from "./entryWords.ts";

test("the field's hint shows whole or not at all", () => {
  const wide = (words: string) => words.length * 8;
  assert.equal(wholeHintFits(FIELD_HINT.length * 8, wide), true);
  assert.equal(wholeHintFits(FIELD_HINT.length * 8 - 1, wide), false);
});
