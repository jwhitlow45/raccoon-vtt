import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { atTime, TIMER_MAX_MS } from "./atTime.ts";

/** A browser's timers: a delay loses its fraction, and one past what they hold runs at once. */
let at = 0;
let timers: { due: number; run(): void }[] = [];
beforeEach(() => {
  at = 0;
  timers = [];
  mock.restoreAll();
  mock.method(globalThis, "setTimeout", ((run: () => void, ms: number) => {
    const timer = { due: at + (ms > TIMER_MAX_MS ? 0 : Math.trunc(ms)), run };
    timers.push(timer);
    return timer;
  }) as never);
  mock.method(globalThis, "clearTimeout", ((timer: (typeof timers)[number]) => (timers = timers.filter((t) => t !== timer))) as never);
});

/** Goes on to the next timer that is due, and says when that was. */
function next(): number {
  const timer = timers.shift()!;
  at = timer.due;
  timer.run();
  return at;
}

test("the time is never told before it has come, by a clock a part of a millisecond apart too", () => {
  const offset = 0.4;
  const told: number[] = [];
  atTime(100.9, () => at + offset, () => told.push(at + offset));
  for (let i = 0; i < 5 && timers.length > 0; i++) next();
  assert.deepEqual(told, [101.4]);
});

test("one further off than a timer waits is told when it comes, and not at each timer's end", () => {
  const told: number[] = [];
  const far = 2 * TIMER_MAX_MS + 5_000;
  atTime(far, () => at, () => told.push(at));
  assert.equal(next(), TIMER_MAX_MS);
  assert.equal(next(), 2 * TIMER_MAX_MS);
  assert.deepEqual(told, []);
  next();
  assert.deepEqual([told, timers.length], [[far], 0]);
});

test("one that has passed is told at once, but not within the call, and one called off never, also after a first wait", () => {
  let told = 0;
  atTime(-5, () => at, () => told++);
  assert.equal(told, 0);
  next();
  assert.equal(told, 1);
  const off = atTime(2 * TIMER_MAX_MS, () => at, () => told++);
  next();
  off();
  assert.deepEqual([timers.length, told], [0, 1]);
});
