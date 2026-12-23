import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { chipsCap } from "./chipsRoom.ts";

/** The result line with its padding and borders, and one line of words under the chips. */
const REST = 87;
/** Two rows of chips with More creatures under them, and three. */
const TWO_ROWS = 140;
const THREE_ROWS = 188;
const ROW = 48;

describe("the room the pinned result's chips take in the Dice panel (docs/design/design-v1-roll-clarity.md)", () => {
  test("a panel with room under the whole box leaves the chips as they are", () => {
    assert.equal(chipsCap({ scroller: 800, rest: REST, chips: THREE_ROWS }), null, "a computer's side panel");
    assert.equal(chipsCap({ scroller: 440, rest: REST, chips: THREE_ROWS }), null, "a phone's sheet at 390 x 844");
  });

  test("the chips scroll as soon as less than two rows would show under the box", () => {
    const enough = REST + THREE_ROWS + 2 * ROW;
    assert.equal(chipsCap({ scroller: enough, rest: REST, chips: THREE_ROWS }), null);
    assert.equal(chipsCap({ scroller: enough - 1, rest: REST, chips: THREE_ROWS }), THREE_ROWS - 1);
  });

  test("on a sideways phone one row of chips and the top of the next show, and the panel keeps a whole row under the box", () => {
    const scroller = 221;
    for (const chips of [TWO_ROWS, THREE_ROWS]) {
      const cap = chipsCap({ scroller, rest: REST, chips });
      assert.equal(cap, 64);
      assert.ok(scroller - REST - cap >= ROW, `${scroller - REST - cap} px under the box`);
    }
  });

  test("one row of chips never scrolls, however short the panel", () => {
    assert.equal(chipsCap({ scroller: 100, rest: REST, chips: 44 }), null);
  });

  test("a hidden panel decides nothing", () => {
    assert.equal(chipsCap({ scroller: 0, rest: 0, chips: 0 }), null);
    assert.equal(chipsCap({ scroller: 0, rest: REST, chips: THREE_ROWS }), null);
  });
});
