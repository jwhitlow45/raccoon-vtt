import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { movedBetween } from "./pressInPlace.ts";

describe("a second press in a list that moves whole", () => {
  const first = { at: 1000, top: 200, left: 10 };

  test("is refused when the list moved between two presses of a double tap", () => {
    assert.equal(movedBetween(first, { at: 1000 + PRESS_AGAIN_MS - 1, top: 99, left: 10 }), true);
    assert.equal(movedBetween(first, { at: 1100, top: 200, left: 42 }), true);
  });

  test("counts where the list stood still or shifted by a border, however quick", () => {
    assert.equal(movedBetween(first, { at: 1050, top: 200, left: 10 }), false);
    assert.equal(movedBetween(first, { at: 1050, top: 199, left: 11 }), false);
  });

  test("counts once half a second has passed, and when it is the first", () => {
    assert.equal(movedBetween(first, { at: 1000 + PRESS_AGAIN_MS, top: 99, left: 10 }), false);
    assert.equal(movedBetween(null, first), false);
  });
});
