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
  test("a box that leaves half of the panel to what stands under it keeps its chips as they are, and a taller one scrolls them", () => {
    const enough = 2 * (REST + rows(3) + MORE);
    for (const scroller of [855, enough]) assert.equal(chipsRoom({ scroller, rest: REST, chips: rows(3), more: MORE }), null);
    assert.equal(chipsRoom({ scroller: enough - 2, rest: REST, chips: rows(3), more: MORE }), rows(3) - 1);
    assert.equal(chipsRoom({ scroller: enough - 1, rest: REST, chips: rows(3), more: MORE }), rows(3) - 1, "in whole px");
  });

  test("two rows of chips and the edge of the third show even past half of the panel: at 1280 x 720 at 130%, and in a phone's sheet", () => {
    for (const scroller of [401, 360, 326]) assert.equal(chipsRoom({ scroller, rest: REST, chips: rows(3), more: MORE }), rows(2) + 12, String(scroller));
    for (const scroller of [401, 360, 326]) assert.equal(chipsRoom({ scroller, rest: REST, chips: rows(2), more: MORE }), null, "two rows need no space to scroll in");
  });

  test("but never with less than two rows of the panel under the box, as long as a row of chips shows", () => {
    const least = REST + rows(2) + 12 + MORE + 2 * ROW;
    assert.equal(chipsRoom({ scroller: least, rest: REST, chips: rows(3), more: MORE }), rows(2) + 12);
    assert.equal(chipsRoom({ scroller: least - 1, rest: REST, chips: rows(3), more: MORE }), rows(2) + 11);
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
