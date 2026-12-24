import assert from "node:assert/strict";
import { test } from "node:test";
import { PressGuard } from "../lib/pressAgain.ts";

type Heard = (e: object) => void;
const heard = new Map<string, Heard>();
// The guards listen at the window as the file loads.
(globalThis as { window?: unknown }).window = { addEventListener: (type: string, listener: Heard) => void heard.set(type, listener) };
const { refusesPress } = await import("./rowsInPlace.ts");

/** A tap on what `guard` watches. Whether it counts. */
function tap(guard: PressGuard, at: number): boolean {
  const press = { isTrusted: true, detail: 1, timeStamp: at };
  heard.get("click")!(press);
  return !refusesPress(guard, "pips", press);
}

test("three quick taps are one press where the first changed the button, and the first tap half a second after it counts", () => {
  const guard = new PressGuard();
  assert.equal(tap(guard, 10_000), true);
  guard.moved("pips", 10_020);
  assert.equal(tap(guard, 10_150), false);
  assert.equal(tap(guard, 10_300), false, "a third is measured from the first, not from the one refused");
  assert.equal(tap(guard, 10_500), true);
});

test("somebody who goes on tapping is refused no longer than half a second at a time", () => {
  const guard = new PressGuard();
  const counted: number[] = [];
  for (let at = 20_000; at < 22_000; at += 150) {
    if (!tap(guard, at)) continue;
    counted.push(at);
    guard.moved("pips", at + 20);
  }
  assert.deepEqual(counted, [20_000, 20_600, 21_200, 21_800]);
});

test("a refused tap on one list is no press for another", () => {
  const [one, other] = [new PressGuard(), new PressGuard()];
  assert.equal(tap(one, 30_000), true);
  one.moved("pips", 30_020);
  other.moved("pips", 30_020);
  assert.equal(tap(one, 30_200), false);
  assert.equal(tap(other, 30_400), false);
  assert.equal(tap(other, 30_500), true);
});
