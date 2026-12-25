import "./testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { overSpot } = await import("./DeletePart.tsx");

/* A page may scroll for its question, whose red button must not come up where the button that asked was tapped. */

test("a red button that would come up at the pressed spot goes up until that spot is empty, and one clear of it stays", () => {
  const spot = { left: 200, right: 340, top: 500, bottom: 544 };
  const over = { left: 220, right: 340, top: 510, bottom: 554 };
  const up = overSpot(spot, over);
  const moved = { ...over, top: over.top - up, bottom: over.bottom - up };
  assert.ok(moved.bottom < spot.top, "clear above it");
  assert.equal(overSpot(spot, moved), 0);
  assert.equal(overSpot(spot, { ...over, top: 560, bottom: 604 }), 0, "under it");
  assert.equal(overSpot(spot, { ...over, left: 20, right: 180 }), 0, "beside it");
});
