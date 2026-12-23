import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { SwapGuard } from "./secondTap.ts";

const spot = { x: 100, y: 200 };

describe("the second tap of a double tap after a swap", () => {
  test("does nothing on the spot of the tap that swapped, and counts anywhere else", () => {
    const guard = new SwapGuard();
    assert.equal(guard.refuses({ ...spot, at: 1_000 }), false, "the tap that swaps");
    guard.swapped(1_010);
    assert.equal(guard.refuses({ x: 110, y: 210, at: 1_200 }), true, "its twin, a thumb's roll away");
    const other = new SwapGuard();
    other.refuses({ ...spot, at: 1_000 });
    other.swapped(1_010);
    assert.equal(other.refuses({ x: 100, y: 260, at: 1_200 }), false, "another control");
  });

  test("counts again half a second after the tap, however late the page drew the swap", () => {
    const guard = new SwapGuard();
    guard.refuses({ ...spot, at: 1_000 });
    guard.swapped(1_400);
    assert.equal(guard.refuses({ ...spot, at: 1_450 }), true);
    const slow = new SwapGuard();
    slow.refuses({ ...spot, at: 1_000 });
    slow.swapped(1_400);
    assert.equal(slow.refuses({ ...spot, at: 1_500 }), false);
  });

  test("refuses a third tap of the same run too, and nothing where nothing was swapped", () => {
    const guard = new SwapGuard();
    guard.refuses({ ...spot, at: 1_000 });
    assert.equal(guard.refuses({ ...spot, at: 1_100 }), false, "nothing was swapped");
    guard.swapped(1_110);
    assert.deepEqual([1_250, 1_400].map((at) => guard.refuses({ ...spot, at })), [true, true]);
  });
});
