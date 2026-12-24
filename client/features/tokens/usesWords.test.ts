import assert from "node:assert/strict";
import { test } from "node:test";
import { usesWords } from "./usesWords.ts";

const r = (name: string, max: number, used: number) => ({ name, max, used });

test("the folded line of Uses and rest says what is left of two class resources, and how many more there are", () => {
  assert.equal(usesWords(undefined), "No class resources yet");
  assert.equal(usesWords([]), "No class resources yet");
  assert.equal(usesWords([r("Rage", 3, 1)]), "Rage 2/3");
  assert.equal(usesWords([r("Rage", 3, 1), r("Ki", 5, 9), r("Luck", 3, 0), r("Smite", 1, 0)]), "Rage 2/3, Ki 0/5, 2 more");
  assert.equal(usesWords([r("Rage", 3, 1), r("Ki", 5, 9), r("Luck", 3, 0)]), "Rage 2/3, Ki 0/5, 1 more");
});
