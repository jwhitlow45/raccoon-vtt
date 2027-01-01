import assert from "node:assert/strict";
import { alignmentFile, joinRequestAlignmentTests, noErrorsTest, opportunityAlignmentTests, roomTest, someSizesTest, undoSaveAlignmentTests, undoScopeAlignmentTests, LARGE_AT, shownScale, atName, sweepTest, moreMenuTest, DICE_AT, shapePickerTest, ENTRY_AT, entryTest } from "./alignmentRoom.ts";

/**
 * f4-c1 to f4-c4, the sweep at the large interface sizes' pairs
 * (LARGE_AT), each with More after it and the shape picker where the
 * size's Dice pass runs, as sizeTests runs them at today's sizes.
 */
export function largeSizeTests(): void {
  for (const [i, at] of LARGE_AT.entries()) {
    assert.equal(shownScale(at), at.scale, `${atName(at)} would show another size than it chose`);
    sweepTest(`f4-c${i + 1}`, at.size, at.scale);
    moreMenuTest(at.size, at.scale, atName(at));
    if (DICE_AT.has(at.size.name)) shapePickerTest(at.size, at.scale);
    if (ENTRY_AT.has(at.size.name)) entryTest(at);
  }
}

/**
 * The alignment sweep past 130% (docs/design/design-v1-interface-sizes.md
 * 9): the full sweep at a 390 px phone at 150%, and at 200% a tablet held
 * sideways, a laptop and a 1080p monitor, f4-c1 to f4-c4, each with More
 * after it and the shape picker where its Dice pass runs. Undo history,
 * the group save page, join requests and Opportunity Attacks follow at the
 * phone's and the laptop's pairs, as they run at those sizes in
 * alignment.e2e.ts. A file of its own, so the CI shards run it beside the
 * others. It builds its own room.
 */
alignmentFile("the large interface sizes", () => {
  roomTest();
  largeSizeTests();
  someSizesTest("large");
  undoScopeAlignmentTests(["390x844-150", "1440x900-200"]);
  undoSaveAlignmentTests(["390x844-150", "1440x900-200"]);
  joinRequestAlignmentTests(["390x844-150", "1440x900-200"]);
  opportunityAlignmentTests(["1440x900-200", "390x844-150"]);
  noErrorsTest();
});
