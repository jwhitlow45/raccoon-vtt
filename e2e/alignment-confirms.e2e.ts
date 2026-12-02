import { alignmentFile, confirmMoreTests, monsterPageTests, noErrorsTest, roomTest } from "./alignmentRoom.ts";

/**
 * LP49-CONFIRM-1: the armed confirms behind a tool's ⋯, and MONSTER-IMG-320: a monster's page and its editor,
 * in a room of their own so alignment-settings and alignment-followups keep their time (E2E-SPLIT).
 */
alignmentFile("armed confirms behind a tool's more, and a monster's page", () => {
  roomTest();
  confirmMoreTests();
  monsterPageTests();
  noErrorsTest();
});
