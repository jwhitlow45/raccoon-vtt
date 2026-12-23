import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { chipsRoom } from "./chipsRoom.ts";

/** The result's line with the box's paddings and border. The words under the chips never count. */
const REST = 57;
const ROW = 48;
/** Rows of 44 px chips with 4 px between them. */
const rows = (n: number) => n * ROW - 4;
const MORE = ROW;

describe("how the newest roll's chips stand in the Dice panel (docs/design/design-v1-roll-clarity.md)", () => {
  test("a panel with room under the whole box leaves the chips as they are", () => {
    for (const scroller of [855, 444]) assert.equal(chipsRoom({ scroller, rest: REST, chips: rows(3), more: MORE }), null);
  });

  test("the chips scroll as soon as less than two rows would show under the box", () => {
    const enough = REST + rows(3) + MORE + 2 * ROW;
    assert.equal(chipsRoom({ scroller: enough, rest: REST, chips: rows(3), more: MORE }), null);
    assert.equal(chipsRoom({ scroller: enough - 1, rest: REST, chips: rows(3), more: MORE }), rows(3) - 1);
  });

  test("a sideways phone shows one row of chips and the top of the next, More creatures under them, and a whole row of the panel", () => {
    for (const chips of [rows(1), rows(2), rows(3)]) assert.equal(chipsRoom({ scroller: 220, rest: REST, chips, more: MORE }), 64);
    assert.ok(220 - REST - 64 - MORE >= ROW);
  });

  test("the box is pinned only while a whole row shows under it", () => {
    const least = REST + 64 + MORE + ROW;
    assert.equal(chipsRoom({ scroller: least, rest: REST, chips: rows(3), more: MORE }), 64);
    assert.equal(chipsRoom({ scroller: least - 1, rest: REST, chips: rows(3), more: MORE }), "loose");
    for (const [scroller, at] of [[150, "480 x 320"], [130, "844 x 390 at 130%"], [190, "480 x 320 at 130%"]] as const) assert.equal(chipsRoom({ scroller, rest: REST, chips: rows(3), more: MORE }), "loose", at);
  });

  test("four creatures or fewer, with no More creatures, follow the same rule, and one row of chips needs no space to scroll in", () => {
    assert.equal(chipsRoom({ scroller: 220, rest: REST, chips: rows(3), more: 0 }), 67);
    const least = REST + rows(1) + ROW;
    assert.ok((chipsRoom({ scroller: least, rest: REST, chips: rows(1), more: 0 }) as number) >= rows(1), "all of the one row shows");
    assert.equal(chipsRoom({ scroller: least - 1, rest: REST, chips: rows(1), more: 0 }), "loose");
  });

  test("a hidden panel decides nothing", () => {
    assert.equal(chipsRoom({ scroller: 0, rest: 0, chips: 0, more: 0 }), null);
    assert.equal(chipsRoom({ scroller: 0, rest: REST, chips: rows(3), more: MORE }), null);
  });
});
