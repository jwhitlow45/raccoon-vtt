import assert from "node:assert/strict";
import { test } from "node:test";
import { capitalized, counted, formatBytes, listWords } from "./text.ts";

test("a list in words has no comma before its and, and an empty one is empty", () => {
  assert.deepEqual([[], ["a"], ["a", "b"], ["a", "b", "c"]].map(listWords), ["", "a", "a and b", "a, b and c"]);
});

test("the first letter alone turns capital, and empty text stays empty", () => {
  assert.deepEqual(["", "goblin boss", "Orc"].map(capitalized), ["", "Goblin boss", "Orc"]);
});

test("one of a thing has its own word", () => {
  assert.deepEqual([0, 1, 2].map((n) => counted(n, "die", "dice")), ["0 dice", "1 die", "2 dice"]);
});

test("bytes read in the largest unit that holds one", () => {
  assert.deepEqual([999, 1_000, 1_499_999, 95_000_000, 2_140_000_000].map(formatBytes), ["999 bytes", "1 KB", "1 MB", "95 MB", "2.1 GB"]);
});
