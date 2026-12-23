import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { TOOL_ORDER } from "../features/toolbarOrder.ts";
import { fitRow, FLOAT_MAX, FLOAT_PADDING, mapWidthOf, MERGE_MIN, MERGE_MIN_DM, mergedRoom, optionsArrangement, PAIR, PAIR_MAP_FLOOR, shortSideways, STACKED_PADDING, stackedMap, toolbarShape, type ArrangementInput, type FitSlot, type OptionsPlace } from "./optionsLayout.ts";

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

describe("a spare slot, in any row", () => {
  const rows: fc.Arbitrary<{ slots: FitSlot[]; room: number; alwaysMore: boolean; homed: boolean }> = fc.record({
    slots: fc
      .array(fc.record({ priority: fc.integer({ min: 1, max: 4 }), full: fc.integer({ min: 44, max: 170 }), compact: fc.option(fc.integer({ min: 44, max: 100 }), { nil: undefined }), grows: fc.boolean(), homed: fc.boolean() }), { minLength: 1, maxLength: 6 })
      .map((list) =>
        list.map(({ compact, grows, homed, ...slot }, i): FitSlot => ({
          id: `s${i}`,
          ...slot,
          ...(compact !== undefined && compact < slot.full ? { compact } : {}),
          ...(grows ? { max: slot.full + 80 } : {}),
          ...(homed && i > 0 ? { home: "s0" } : {}),
        })),
      ),
    room: fc.integer({ min: 200, max: 1100 }),
    alwaysMore: fc.boolean(),
    homed: fc.boolean(),
  });

  test("it stands in one place, and every other slot inline without it stays inline, in its words where it has a home to wait in", () => {
    const seen = { inline: 0, more: 0, home: 0 };
    holds(
      fc.property(rows, ({ slots, room, alwaysMore, homed }) => {
        const help: FitSlot = { id: "help", priority: 5, full: 120, spare: true, ...(homed ? { home: "s0" } : {}) };
        const input = { room, alwaysMore, pins: [] };
        const without = fitRow({ ...input, slots });
        const fit = fitRow({ ...input, slots: [...slots, help] });
        const all = [...fit.row.map((p) => p.id), ...fit.more, ...Object.values(fit.homes).flat()];
        assert.deepEqual([...all].sort(), [...slots, help].map((s) => s.id).sort(), "every slot is somewhere, once");
        if (fit.row.some((p) => p.id === "help")) seen.inline += 1;
        else if (fit.more.includes("help")) seen.more += 1;
        else seen.home += 1;
        if (fit.more.length > 0) assert.ok(fit.hasMore);
        // With no ⋯ and no home to wait in, it is fitted as any slot is, or it would be nowhere.
        fc.pre(without.hasMore || homed);
        assert.deepEqual(without.row.map((p) => p.id).filter((id) => !fit.row.some((p) => p.id === id)), []);
        if (homed) assert.deepEqual(fit.row.filter((p) => p.form === "compact" && without.row.some((w) => w.id === p.id && w.form !== "compact")), [], "nor loses its words");
      }),
      1_000,
    );
    for (const [where, runs] of Object.entries(seen)) assert.ok(runs > 0, `the runs held one ${where}`);
  });
});
