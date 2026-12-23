import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { fitStep, nameSteps, sameRecord, stepsFor, type BarContent, type BarStep, type FitMeasure, type FitRecord } from "./topBarFit.ts";

/*
 * A bar that is not roomy (topBarFit.ts roomyBar) gives way exactly as it
 * did before any bar was: the same steps, in the same order, for any
 * content and any run of measures, whatever the row cuts off the room's
 * name.
 */

/** A phone's steps before roomy bars, in order. */
function before(c: BarContent): BarStep[] {
  const dm = c.role === "dm";
  const list: [BarStep, boolean][] = [
    ["blackoutFold", dm && c.blackout],
    ["dmDot", dm && !c.blackout],
    ["searchPanels", c.search],
    ["band", c.strip === "movable"],
    ["nowPlayingOff", dm && c.nowPlaying],
    ["tightGaps", c.gaps],
    ["viewFold", c.view || c.floor],
    ["volumeFold", c.volume],
    ["eyeSlim", dm && c.blackout],
  ];
  return list.filter(([, has]) => has).map(([step]) => step);
}

/** The steps taken before roomy bars: the next one while the row overflows, and Search's move and the tight gaps for a player's cut name. */
function takenBefore(steps: readonly BarStep[], taken: number, m: FitMeasure): number {
  const step = steps[taken];
  if (step === undefined) return taken;
  if (m.overflow > 0) return taken + 1;
  return (m.chipCut ?? 0) > 0 && (step === "searchPanels" || step === "tightGaps") ? taken + 1 : taken;
}

const contents: fc.Arbitrary<BarContent> = fc.record({
  phone: fc.constant(true),
  roomy: fc.constant(false),
  role: fc.constantFrom<"dm" | "player">("dm", "player"),
  search: fc.boolean(),
  nowPlaying: fc.boolean(),
  clock: fc.constant(false),
  blackout: fc.boolean(),
  fullscreen: fc.boolean(),
  phase: fc.constant(false),
  gaps: fc.boolean(),
  view: fc.boolean(),
  volume: fc.boolean(),
  floor: fc.boolean(),
  strip: fc.constantFrom<"none" | "movable">("none", "movable"),
  faces: fc.integer({ min: 0, max: 3 }),
  timerOver: fc.boolean(),
  yourTurn: fc.boolean(),
  words: fc.constant([]),
});

const measures: fc.Arbitrary<FitMeasure> = fc.record({
  width: fc.constant(366),
  overflow: fc.constantFrom(-8, 0, 0, 1, 40),
  name: fc.constant(null),
  chipCut: fc.constantFrom(0, 0, 7),
  nameCut: fc.constantFrom(0, 30),
});

describe("a bar that is not roomy", () => {
  test("has the steps it had, in their order, and Full screen's leaving never among them", () => {
    holds(
      fc.property(contents, (c) => {
        assert.deepEqual(stepsFor(c), before(c));
        assert.deepEqual(nameSteps(c), ["searchPanels", "tightGaps"]);
      }),
      500,
    );
  });

  test("takes the same steps for any run of measures", () => {
    holds(
      fc.property(contents, fc.array(measures, { maxLength: 12 }), (c, run) => {
        const steps = stepsFor(c);
        let record: FitRecord | null = null;
        let taken = 0;
        for (const m of run) {
          const next: FitRecord = fitStep(record, "k", m, steps, nameSteps(c));
          taken = takenBefore(steps, taken, m);
          assert.equal(next.taken, taken);
          record = sameRecord(next, record) ? record : next;
        }
      }),
      1_000,
    );
  });
});
