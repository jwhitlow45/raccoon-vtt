import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { HP_SOURCE_OP_VERSION } from "../migrate.ts";
import type { Calendar } from "../model.ts";
import { H, base, restore, run, texts, withClock } from "./clockTesting.ts";

/**
 * Clock lines of ops stored before change format 72 replay with the words they were written with, and ops from 72 on
 * read a day apart from a month name that ends in a digit (D-261222-270, docs/design/design-v1-damage-source.md 3.8).
 */
const FRESH: Calendar = { kind: "months", months: [{ name: "Month 1", days: 30 }, { name: "Month 2", days: 30 }], era: "AF" };
const BEFORE = HP_SOURCE_OP_VERSION - 1;

describe("clock lines by the op's stored version", () => {
  test("a start at 71 replays with the old words, and one at 72 or live reads the day apart", () => {
    const start = { t: "clock.start", id: "c1", at: 8 * H, shown: true, calendar: FRESH } as const;
    assert.deepEqual(texts(run(base(), start, 2, undefined, BEFORE).log), ["The DM starts the clock: Month 1 1, 0 AF, 8:00 AM."]);
    assert.deepEqual(texts(run(base(), start, 2, undefined, HP_SOURCE_OP_VERSION).log), ["The DM starts the clock: Day 1 of Month 1, 0 AF, 8:00 AM."]);
    assert.deepEqual(texts(run(base(), start).log), ["The DM starts the clock: Day 1 of Month 1, 0 AF, 8:00 AM."]);
  });

  test("a step's line follows the step's version", () => {
    const state = withClock(22 * H, { calendar: FRESH });
    const step = { t: "clock.advance", by: 8 * H } as const;
    assert.deepEqual(texts(run(state, step, 2, undefined, BEFORE).log), ["8 hours pass. It is now Month 1 2, 0 AF, 6:00 AM."]);
    assert.deepEqual(texts(run(state, step, 2, undefined, HP_SOURCE_OP_VERSION).log), ["8 hours pass. It is now Day 2 of Month 1, 0 AF, 6:00 AM."]);
  });

  test("the DM's Undo of a step writes its line by the undo's own version", () => {
    const step = run(withClock(22 * H, { calendar: FRESH }), { t: "clock.advance", by: 8 * H });
    assert.deepEqual(texts(restore(step.state, step.inverse!, "undo", 3, { opVersion: BEFORE }).log), ["The DM undid a clock change. It is now Month 1 1, 0 AF, 10:00 PM."]);
    assert.deepEqual(texts(restore(step.state, step.inverse!, "undo", 3, { opVersion: HP_SOURCE_OP_VERSION }).log), ["The DM undid a clock change. It is now Day 1 of Month 1, 0 AF, 10:00 PM."]);
    assert.deepEqual(texts(restore(step.state, step.inverse!, "undo", 3).log), ["The DM undid a clock change. It is now Day 1 of Month 1, 0 AF, 10:00 PM."]);
  });
});
