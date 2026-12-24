import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { checkSummary } from "./summaries.ts";
import { displaysSummary } from "./tableDisplay.ts";

/* The DM panel's folded summaries (docs/design/design-v1-panel-groups.md 6.2 and 10), each branch. */

describe("the DM panel's folded summaries", () => {
  test("Preview says how Party sight stands, and nothing on a scene that has none", () => {
    assert.equal(checkSummary(true), "Party sight on");
    assert.equal(checkSummary(false), "Party sight off");
    assert.equal(checkSummary(null), undefined);
  });

  test("Table display counts its displays in a word or two, where the open line is a sentence", () => {
    assert.equal(displaysSummary(0), "No display");
    assert.equal(displaysSummary(-1), "No display");
    assert.equal(displaysSummary(1), "1 display");
    assert.equal(displaysSummary(2), "2 displays");
  });
});
