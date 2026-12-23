import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { wholeHintFits, wholeModesFit } from "./entryWords.ts";

/** The interface font's widths at 14 px and weight 600, to the px, as Chrome measures them. */
const WIDTH: Record<string, number> = { Damage: 56, Heal: 32, "Set HP": 46, "Temp HP": 63 };
const inter = (words: string) => WIDTH[words] ?? words.length * 9;

describe("the HP modes' whole words, Set HP and Temp HP", () => {
  test("they show in the side panel and on a 320 px phone, and not on one at 130%", () => {
    assert.equal(wholeModesFit(327, inter), true, "the side panel");
    assert.equal(wholeModesFit(286, inter), true, "a phone 320 px wide");
    assert.equal(wholeModesFit(213, inter), false, "the same phone at 130%");
  });

  test("they fit to the px their options and gaps take", () => {
    // 66 + 44, a finger's least, + 56 + 73, and three gaps of 4.
    assert.equal(wholeModesFit(251, inter), true);
    assert.equal(wholeModesFit(250, inter), false);
  });

  test("two by two, each has half the row", () => {
    assert.equal(wholeModesFit(209, inter), true);
    assert.equal(wholeModesFit(154, inter), true);
    assert.equal(wholeModesFit(153, inter), false);
  });
});

test("the field's hint shows whole or not at all", () => {
  const wide = (words: string) => words.length * 8;
  assert.equal(wholeHintFits("Temp HP, such as 5".length * 8, wide), true);
  assert.equal(wholeHintFits("Temp HP, such as 5".length * 8 - 1, wide), false);
});
