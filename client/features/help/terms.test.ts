import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { TERM_IDS, termMeaning, termName, termWords } from "./terms.ts";

describe("what the words mean", () => {
  test("every term has a name and a meaning in whole sentences", () => {
    for (const term of TERM_IDS) {
      assert.ok(termName(term).trim().length > 0, term);
      assert.match(termMeaning(term), /^[A-Z].*\.$/, term);
    }
  });

  test("a word that stands on any creature, read by any viewer, never calls it the reader's", () => {
    for (const term of ["passivePerception", "initiative", "elevation"] as const) assert.doesNotMatch(termMeaning(term), /\byour?\b/i, term);
  });

  test("a short word's name starts with what it shows, and a word that is its own name says it once", () => {
    assert.deepEqual(termWords("passivePerception", "PP", "11"), { full: "Passive Perception 11", spoken: "PP 11, Passive Perception" });
    assert.deepEqual(termWords("initiative", "Init", "+2"), { full: "Initiative +2", spoken: "Init +2, Initiative" });
    assert.deepEqual(termWords("elevation", "Elevation", null), { full: "Elevation", spoken: "Elevation" });
  });
});
