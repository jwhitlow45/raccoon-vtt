import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { asked, asksSince, asQuestion, opensStep, removeTap, TAP_ASKS_MS } from "./asking.ts";

describe("a Remove that asks on its own spot", () => {
  test("asks on the first tap, lets the end of a double tap go by, and removes on the second", () => {
    assert.equal(removeTap(null, 1000), "ask");
    for (const by of ["pointer", "key"] as const) {
      const asks = asksSince(1000, by);
      assert.equal(removeTap(asks, 1000), "wait", by);
      assert.equal(removeTap(asks, 1000 + PRESS_AGAIN_MS - 1), "wait", by);
      assert.equal(removeTap(asks, 1000 + PRESS_AGAIN_MS), "remove", by);
    }
  });

  test("takes a press made before the question stood for no answer", () => {
    assert.equal(removeTap(asksSince(1000, "pointer"), 900), "wait");
  });

  test("a question put by a finger or a mouse stands 10 seconds, and then the next tap asks anew, however late the timer runs", () => {
    assert.equal(TAP_ASKS_MS, 10_000);
    const asks = asksSince(1000, "pointer");
    assert.equal(removeTap(asks, 1000 + TAP_ASKS_MS - 1), "remove");
    assert.equal(removeTap(asks, 1000 + TAP_ASKS_MS), "ask");
  });

  test("one put by a key or a screen reader has no clock", () => {
    assert.equal(removeTap(asksSince(1000, "key"), 1000 + 60 * 60 * 1000), "remove");
  });

  test("puts its own words as the question, and says what the next tap does", () => {
    assert.equal(asQuestion("End the fight"), "End the fight?");
    assert.equal(opensStep("Delete the scene"), "Delete the scene\u2026");
    assert.equal(asked("Revoke", true), "Revoke? Tap again to revoke.");
    assert.equal(asked("Revoke", false), "Revoke? Click again to revoke.");
  });

  test("never rewords a name from the room", () => {
    assert.equal(asked("Remove Tap Room", false), "Remove Tap Room? Click again to remove Tap Room.");
  });
});
