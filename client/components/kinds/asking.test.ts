import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { ASK_MS, asked, asQuestion, opensStep, removeTap } from "./asking.ts";

describe("a Remove that asks on its own spot", () => {
  test("asks on the first tap, lets the end of a double tap go by, and removes on the second", () => {
    assert.equal(removeTap(null, 1000), "ask");
    assert.equal(removeTap(1000, 1000), "wait");
    assert.equal(removeTap(1000, 1000 + PRESS_AGAIN_MS - 1), "wait");
    assert.equal(removeTap(1000, 1000 + PRESS_AGAIN_MS), "remove");
    assert.equal(removeTap(1000, 1000 + ASK_MS - 1), "remove");
  });

  test("takes a press made before the question stood for no answer", () => {
    assert.equal(removeTap(1000, 900), "wait");
  });

  test("asks anew once the question has gone, however late its timer ran", () => {
    assert.equal(removeTap(1000, 1000 + ASK_MS), "ask");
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
