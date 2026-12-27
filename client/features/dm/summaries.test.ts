import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { checkSummary, devicesSummary } from "./summaries.ts";
import { displaysSummary } from "./tableDisplay.ts";

/* The DM panel's folded summaries (docs/design/design-v1-panel-groups.md 6.2 and 10), each branch. */

describe("the DM panel's folded summaries", () => {
  test("Preview says how Party sight stands, and nothing on a scene that has none", () => {
    assert.equal(checkSummary(true), "Party sight on");
    assert.equal(checkSummary(false), "Party sight off");
    assert.equal(checkSummary(null), undefined);
  });

  test("Members' DM devices counts the devices, and the table displays apart from them", () => {
    const list = (...displays: boolean[]) => displays.map((display) => (display ? { display } : {}));
    assert.equal(devicesSummary(null), undefined, "the list is on its way");
    assert.equal(devicesSummary(list(false)), "1 device");
    assert.equal(devicesSummary(list(false, false)), "2 devices");
    assert.equal(devicesSummary(list(false, true)), "1 device · 1 display");
    assert.equal(devicesSummary(list(false, false, true, true)), "2 devices · 2 displays");
  });

  test("Table display counts its displays in a word or two, where the open line is a sentence", () => {
    assert.equal(displaysSummary(0), "No display");
    assert.equal(displaysSummary(-1), "No display");
    assert.equal(displaysSummary(1), "1 display");
    assert.equal(displaysSummary(2), "2 displays");
  });
});
