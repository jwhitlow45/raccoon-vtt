import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { holds } from "#shared/propertyTestutil.ts";
import { fitKey, fitStep, nameSteps, sameRecord, shapeOf, SIGN_STEPS, stepsFor, WORD_STEPS, type BarContent, type BarStep, type FitMeasure, type FitRecord } from "./topBarFit.ts";

/*
 * A bar that is not roomy (topBarFit.ts roomyBar) gives way exactly as it
 * did before any bar was: the same steps, in the same order, for any
 * content and any run of measures, whatever the row cuts off the room's
 * name. A bar from 900 px up takes the words off beside its icons before
 * anything else, and past them the steps it took before it had any.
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
  find: fc.boolean(),
  view: fc.boolean(),
  fit: fc.boolean(),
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

/** A bar from 900 px up, with every part it can have. */
const wideContents: fc.Arbitrary<BarContent> = fc
  .tuple(contents, fc.boolean(), fc.boolean(), fc.integer({ min: 0, max: 5 }))
  .map(([c, clock, phase, faces]) => ({ ...c, phone: false, clock, phase, faces, strip: c.strip === "none" ? "none" : "bar" }));

/** The steps from 900 px up before words stood beside its icons, in order. */
function wideBefore(c: BarContent): BarStep[] {
  const dm = c.role === "dm";
  const strip = c.strip !== "none";
  const list: [BarStep, boolean][] = [
    ["searchIcon", c.search],
    ["facesThree", strip && c.faces > 3],
    ["clockOff", c.clock],
    ["nowPlayingCompact", dm && c.nowPlaying],
    ["blackoutFold", dm && c.blackout],
    ["dmDot", dm && !c.blackout],
    ["nowPlayingOff", dm && c.nowPlaying],
    ["fullscreenOff", c.fullscreen],
    ["phaseOff", dm && c.phase],
    ["floorIcon", c.floor],
    ["facesNone", strip && c.faces > 0],
    ["tightGaps", c.gaps],
    ["viewFold", c.view || c.floor],
    ["volumeFold", c.volume],
    ["turnName", strip],
    ["timerShort", strip && c.timerOver],
    ["yourTurnOff", strip && c.yourTurn],
    ["eyeSlim", dm && c.blackout],
  ];
  return list.filter(([, has]) => has).map(([step]) => step);
}

describe("a bar from 900 px up", () => {
  test("has its words' steps first, then the arrow beside the floor's name, then the steps it had, in their order", () => {
    holds(
      fc.property(wideContents, (c) => {
        const words = WORD_STEPS.filter((step) => ({ wordsFind: c.find, wordsFit: c.fit, wordsView: c.view })[step]);
        assert.deepEqual(stepsFor(c), [...words, ...(c.floor ? SIGN_STEPS : []), ...wideBefore(c)]);
        assert.deepEqual(nameSteps(c), WORD_STEPS);
      }),
      500,
    );
  });

  test("gives up every word before anything else, for any run of measures, and past them gives way only to an overflow", () => {
    holds(
      fc.property(wideContents, fc.array(measures, { maxLength: 20 }), (c, run) => {
        const key = fitKey(c);
        const steps = stepsFor(c);
        const words = steps.filter((step) => (WORD_STEPS as readonly BarStep[]).includes(step)).length;
        const whole = shapeOf(c, key, null);
        let record: FitRecord | null = null;
        let taken = 0;
        for (const m of run) {
          const next: FitRecord = fitStep(record, key, m, steps, nameSteps(c));
          const cut = (m.chipCut ?? 0) > 0 || (m.nameCut ?? 0) > 0;
          if (taken < steps.length && (m.overflow > 0 || (cut && taken < words))) taken++;
          assert.equal(next.taken, taken);
          const shape = shapeOf(c, key, next);
          const anyWords = shape.findWords || shape.fitWords || shape.viewWords;
          if (anyWords) assert.deepEqual({ ...shape, findWords: whole.findWords, fitWords: whole.fitWords, viewWords: whole.viewWords }, whole, "a word drawn and something else given up");
          record = sameRecord(next, record) ? record : next;
        }
      }),
      1_000,
    );
  });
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
