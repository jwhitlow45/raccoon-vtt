import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { gateFailures, LEAST_FRAMES, median, type Row } from "./bench-fogstripes.ts";

/*
 * The fog stripes bench's gate: with the CPU slowed, each gesture's median
 * and 95th percentile frame at most 2 ms over the same without stripes, on
 * enough frames to say so.
 */

/** Two turns of frames of `base` ms, of which one in ten takes `slow` ms. */
const frames = (base: number, slow: number, n = 200) => {
  const all = Array.from({ length: n }, (_, i) => (i % 10 === 0 ? slow : base));
  return [all.slice(0, n / 2), all.slice(n / 2)];
};
const row = (over: Partial<Row>): Row => ({ gesture: "Top-down pan", slowed: true, withStripes: frames(5, 9), without: frames(5, 9), ...over });

describe("the fog stripes bench's gate", () => {
  test("up to 2 ms more passes, and the median and the 95th percentile each fail alone", () => {
    assert.deepEqual(gateFailures([row({ withStripes: frames(7, 11) })]), []);
    assert.deepEqual(gateFailures([row({ withStripes: frames(7.5, 11) })]), ["Top-down pan: median 2.50 ms over none"]);
    assert.deepEqual(gateFailures([row({ gesture: "Isometric pan", withStripes: frames(5, 12) })]), ["Isometric pan: p95 3.00 ms over none"]);
  });

  test("a gesture that drew too few frames fails, since it measured nothing", () => {
    assert.deepEqual(gateFailures([row({ without: frames(5, 9, LEAST_FRAMES - 1) })]), [`Top-down pan: only ${LEAST_FRAMES - 1} frames drawn`]);
    assert.deepEqual(gateFailures([row({ withStripes: [], without: [] })]), ["Top-down pan: only 0 frames drawn"]);
  });

  test("the rows at full CPU speed are information", () => {
    assert.deepEqual(gateFailures([row({ slowed: false, withStripes: frames(20, 40) })]), []);
  });

  test("the median is the middle frame, whatever their order", () => {
    assert.equal(median([9, 1, 5]), 5);
    assert.equal(median([]), 0);
  });
});
