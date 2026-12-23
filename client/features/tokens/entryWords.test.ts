import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { modesFit, wholeHintFits } from "./entryWords.ts";

/** The interface font's widths at 14 px and weight 600, to the px, as Chrome measures them. */
const WIDTH: Record<string, number> = { Damage: 56, Heal: 32, "Set HP": 46, "Temp HP": 63, Set: 24, Temp: 40 };
const inter = (words: string) => WIDTH[words] ?? words.length * 9;

describe("the HP modes' words, Set HP and Temp HP where they fit", () => {
  test("whole in the side panel and on a 360 px phone, short on one 320 px wide, and two by two on that one at 130%", () => {
    assert.deepEqual(modesFit(327, inter), { whole: true, pairs: false }, "the side panel");
    assert.deepEqual(modesFit(326, inter), { whole: true, pairs: false }, "a phone 360 px wide");
    assert.deepEqual(modesFit(286, inter), { whole: false, pairs: false }, "a phone 320 px wide");
    assert.deepEqual(modesFit(213, inter), { whole: true, pairs: true }, "the same phone at 130%");
  });

  test("every option is a quarter of the row, so the widest one decides", () => {
    // "Temp HP" with its padding and borders is 73, four times, and three gaps of 4.
    assert.equal(modesFit(304, inter).whole, true);
    assert.equal(modesFit(303, inter).whole, false);
  });

  test("the short words take half the padding before a second row, and keep 2 px on each side", () => {
    // "Damage" with its borders and those is 62, four times, and three gaps of 4.
    assert.deepEqual(modesFit(260, inter), { whole: false, pairs: false });
    assert.deepEqual(modesFit(259, inter), { whole: true, pairs: true });
  });

  test("two by two, each has half the row", () => {
    assert.deepEqual(modesFit(150, inter), { whole: true, pairs: true });
    assert.deepEqual(modesFit(149, inter), { whole: false, pairs: true });
  });

  test("under the width where all even options pair up, these do too, however narrow their words", () => {
    const thin = () => 10;
    assert.equal(modesFit(209, thin).pairs, true);
    assert.equal(modesFit(210, thin).pairs, false);
  });
});

test("the field's hint shows whole or not at all", () => {
  const wide = (words: string) => words.length * 8;
  assert.equal(wholeHintFits("Temp HP, such as 5".length * 8, wide), true);
  assert.equal(wholeHintFits("Temp HP, such as 5".length * 8 - 1, wide), false);
});
