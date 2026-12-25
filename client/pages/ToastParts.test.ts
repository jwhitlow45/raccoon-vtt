import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { PRESS_AGAIN_MS, PressGuard, UNSEEN_MS, type Place } from "../lib/pressAgain.ts";

const { DISMISS_ALL, restingToasts } = await import("./ToastParts.tsx");

/** A stack of 44 px toasts, 8 px apart, with "Dismiss all" under it from three on. */
const stack = (...ids: number[]): Map<number, Place> => new Map([...ids, ...(ids.length >= 3 ? [DISMISS_ALL] : [])].map((id, i) => [id, { top: 60 + i * 52, left: 12 }]));

test("a toast that comes where Dismiss all stood takes no press for a moment, and neither does Dismiss all as it comes", () => {
  assert.deepEqual([...restingToasts(stack(), stack(1))], [], "one that comes alone takes a press at once");
  assert.deepEqual([...restingToasts(stack(1, 2), stack(1, 2, 3))], [DISMISS_ALL], "the third toast stands where nothing did");
  assert.deepEqual([...restingToasts(stack(1, 2, 3), stack(1, 2, 3, 4))].sort(), [DISMISS_ALL, 4].sort(), "the fourth stands where Dismiss all did");
  assert.deepEqual([...restingToasts(stack(1, 2, 3, 4), stack(1, 2, 3, 4))], [], "nothing moved");
  // The last one without room for Dismiss all under it.
  const full = stack(1, 2, 3, 4);
  full.delete(DISMISS_ALL);
  assert.deepEqual([...restingToasts(stack(1, 2, 3), full)], [4], "Dismiss all went, and the fourth stands there");

  const guard = new PressGuard<number>();
  for (const id of restingToasts(stack(1, 2, 3), stack(1, 2, 3, 4))) guard.moved(id, 1_000);
  assert.equal(guard.refuses(4, 1_000 + UNSEEN_MS - 1, -Infinity), true, "the press meant for Dismiss all leaves the new toast");
  assert.equal(guard.refuses(4, 1_000 + PRESS_AGAIN_MS, -Infinity), false, "and one made once it was seen closes it");
  assert.equal(guard.refuses(1, 1_001, -Infinity), false, "a toast that stayed takes it at once");
});
