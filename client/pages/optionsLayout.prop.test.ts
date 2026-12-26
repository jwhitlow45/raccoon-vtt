import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { TOOL_ORDER } from "../features/toolbarOrder.ts";
import { FLOAT_MAX, FLOAT_PADDING, mapWidthOf, MERGE_MIN, MERGE_MIN_DM, mergedRoom, optionsArrangement, PAIR, PAIR_MAP_FLOOR, shortSideways, STACKED_PADDING, stackedMap, toolbarShape, type ArrangementInput, type OptionsPlace } from "./optionsLayout.ts";

/*
 * The arrangement over any layout: a row of its own never leaves the map
 * under PAIR_MAP_FLOOR where the pair could stand instead, and nothing
 * but the pair ever gives way to it. Layouts that only ever stack, such as
 * 480 x 320, have no pair to compare with and may leave less.
 */

/** The arrangement before the map's floor was read: the pair wherever its room reached the role's floor. */
function before(input: ArrangementInput): OptionsPlace {
  if (shortSideways(input.width, input.height)) {
    const floor = input.dm ? MERGE_MIN_DM : MERGE_MIN;
    const merged = mergedRoom(input, input.toolbar);
    if (merged >= floor) return { arrangement: "merged", room: merged };
    const pair = mergedRoom(input, PAIR);
    if (pair >= floor) return { arrangement: "pair", room: pair };
  }
  const across = mapWidthOf(input) - input.safeLeft - (input.sidePanel ? 0 : input.safeRight);
  if (input.width >= 900) return { arrangement: "floating", room: Math.min(FLOAT_MAX, across - STACKED_PADDING) - FLOAT_PADDING };
  return { arrangement: "stacked", room: across - STACKED_PADDING };
}

const DM = Object.keys(TOOL_ORDER).map((id) => ({ id }));
const PLAYER = ["select", "ruler", "area", "draw", "ping"].map((id) => ({ id }));

const layouts: fc.Arbitrary<ArrangementInput> = fc
  .record({
    // Weighted to the short sideways windows and phones the rule is about, with any window beside them.
    window: fc.oneof(
      { weight: 3, arbitrary: fc.record({ width: fc.integer({ min: 560, max: 1000 }), height: fc.integer({ min: 300, max: 500 }) }) },
      { weight: 1, arbitrary: fc.record({ width: fc.integer({ min: 320, max: 2560 }), height: fc.integer({ min: 320, max: 1440 }) }) },
    ),
    scale: fc.constantFrom(0.85, 1, 1.15, 1.3, 1.5, 2),
    side: fc.integer({ min: 0, max: 62 }),
    safeTop: fc.integer({ min: 0, max: 50 }),
    safeBottom: fc.integer({ min: 0, max: 34 }),
    dm: fc.boolean(),
    touch: fc.boolean(),
    panel: fc.boolean(),
  })
  .map(({ window, scale, side, safeTop, safeBottom, dm, touch, panel }) => {
    const width = window.width / scale;
    const wide = width >= 900;
    return { width, height: window.height / scale, sidePanel: wide && panel, safeLeft: side, safeRight: side, safeTop, safeBottom, toolbar: toolbarShape(dm ? DM : PLAYER, wide), named: !wide || touch, dm };
  });

describe("the arrangement, over any layout", () => {
  test("where a row of its own would leave the map under the floor, or the pair never stood, nothing changes", () => {
    let pairs = 0;
    holds(
      fc.property(layouts, (input) => {
        const was = before(input);
        fc.pre(was.arrangement !== "pair" || stackedMap(input, false) < PAIR_MAP_FLOOR);
        if (was.arrangement === "pair") pairs += 1;
        assert.deepEqual(optionsArrangement(input), was);
      }),
      1_000,
    );
    assert.ok(pairs > 0, "the runs held a pair that stays");
  });

  test("where the pair stood and the map can spare the row, the row takes it and leaves the map at least the floor", () => {
    let moved = 0;
    holds(
      fc.property(layouts, (input) => {
        const was = before(input);
        fc.pre(was.arrangement === "pair" && stackedMap(input, false) >= PAIR_MAP_FLOOR);
        moved += 1;
        assert.equal(optionsArrangement(input).arrangement, input.width >= 900 ? "floating" : "stacked");
      }),
      500,
    );
    assert.ok(moved > 0, "the runs held a pair that goes");
  });
});
