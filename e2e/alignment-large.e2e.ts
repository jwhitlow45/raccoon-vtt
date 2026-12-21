import { alignmentFile, joinRequestAlignmentTests, largeSizeTests, noErrorsTest, opportunityAlignmentTests, roomTest, someSizesTest, undoSaveAlignmentTests, undoScopeAlignmentTests } from "./alignmentRoom.ts";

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
