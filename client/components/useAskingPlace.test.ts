import "./testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Box } from "./useAskingPlace.tsx";

const { askingWay, lineGoesOver } = await import("./useAskingPlace.tsx");

const box = (left: number, width: number, top = 0): Box => ({ left, right: left + width, top, bottom: top + 44 });
const ROW = box(0, 300);

describe("how a button asks in place", () => {
  test("in the box it had, where the question fits there", () => {
    assert.equal(askingWay({ was: box(100, 160), needs: 120, grown: box(100, 120), row: ROW, beside: [] }), "inBox");
    assert.equal(askingWay({ was: box(0, 300), needs: 160, grown: box(0, 300), row: ROW, beside: [] }), "inBox");
  });

  test("grown, where its row has free space and nothing gives way", () => {
    const edit = { was: box(0, 80), now: box(0, 80) };
    assert.equal(askingWay({ was: box(88, 44), needs: 150, grown: box(88, 150), row: ROW, beside: [edit] }), "grown");
    assert.equal(askingWay({ was: box(256, 44), needs: 150, grown: box(150, 150), row: ROW, beside: [] }), "grown", "to the left at the row's end");
  });

  test("with a line under the row, where it would go to the next line, leave the row, or move what stands beside it", () => {
    const line = (was: Box, grown: Box, beside: { was: Box; now: Box }[] = [], says?: string) => assert.equal(askingWay({ was, needs: 110, grown, row: ROW, beside }), "line", says);
    const last = box(256, 44);
    line(last, box(0, 110, 48), [], "on the next line");
    line(box(0, 44), box(0, 110, 48), [], "under where it was");
    line(last, box(256, 110), [], "past the row's end");
    line(box(0, 44), box(-66, 110), [], "past its start");
    line(last, box(190, 90), [], "short of the finger's end");
    line(box(100, 44), box(110, 110), [], "past the finger's start");
    const grown = box(190, 110);
    line(last, grown, [{ was: box(208, 44), now: box(142, 44) }], "pushed along");
    line(last, grown, [{ was: box(208, 44), now: box(208, 44, 48) }], "pushed down");
    line(last, grown, [{ was: box(100, 100), now: box(100, 88) }], "squeezed at its end");
    line(last, grown, [{ was: box(100, 80), now: box(112, 68) }], "squeezed at its start");
  });

  test("with that line over the row, where a line under it lifts the button with its sheet", () => {
    assert.equal(lineGoesOver(0, 26), false, "a panel holds its place");
    assert.equal(lineGoesOver(26, 26), true, "a sheet at the foot of the screen rises by the whole line");
    assert.equal(lineGoesOver(13, 26), false, "a card in the middle by half of it, on either side");
    assert.equal(lineGoesOver(20, 26), true, "one that comes to its tallest");
    assert.equal(lineGoesOver(6, 26), false);
  });
});
