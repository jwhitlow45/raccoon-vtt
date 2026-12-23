import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { BarButtonId } from "../../canvas/barButtons.ts";
import { barTerms, TERM_IDS, termMeaning, termName, termWords } from "./terms.ts";

describe("what the words mean", () => {
  test("every term has a name and a meaning in whole sentences, for the DM, a player and before the role is known", () => {
    for (const term of TERM_IDS) {
      assert.ok(termName(term).trim().length > 0, term);
      for (const role of ["dm", "player", null] as const) assert.match(termMeaning(term, role), /^[A-Z].*\.$/, `${term} for ${role}`);
    }
  });

  test("Walking tells only a DM that with no way around their own ruler goes through the wall (OPUS-TERMS-1)", () => {
    assert.match(termMeaning("walking", "dm"), /Where there is no way around, your own ruler goes through the wall until you share it\.$/);
    assert.doesNotMatch(termMeaning("walking", "player"), /until you share it/);
    assert.ok(termMeaning("walking", "dm").startsWith(termMeaning("walking", "player")), "the DM reads what the players read first");
  });

  test("Multi-select speaks to a player of their own tokens, and no other term differs by role", () => {
    assert.match(termMeaning("multiSelect", "player"), /^(Tap|Click) more of your own tokens, /);
    assert.match(termMeaning("multiSelect", "dm"), /^(Tap|Click) more tokens, /);
    for (const term of TERM_IDS) {
      if (term !== "walking" && term !== "multiSelect") assert.equal(termMeaning(term, "dm"), termMeaning(term, "player"), term);
      assert.equal(termMeaning(term, null), termMeaning(term, "player"), `${term} before the role is known`);
    }
  });

  test("a word that stands on any creature, read by any viewer, never calls it the reader's", () => {
    for (const term of ["passivePerception", "initiative", "elevation"] as const) assert.doesNotMatch(termMeaning(term, null), /\byour?\b/i, term);
  });

  test("a short word's name starts with what it shows, and a word that is its own name says it once", () => {
    assert.deepEqual(termWords("passivePerception", "PP", "11"), { full: "Passive Perception 11", spoken: "PP 11, Passive Perception" });
    assert.deepEqual(termWords("initiative", "Init", "+2"), { full: "Initiative +2", spoken: "Init +2, Initiative" });
    assert.deepEqual(termWords("elevation", "Elevation", null), { full: "Elevation", spoken: "Elevation" });
  });
});

describe("what the token window explains", () => {
  const play: BarButtonId[] = ["door", "conditions", "multiSelect", "attach", "placeFreely", "endTurn"];

  test("the controls that show, in the window's order, and none that says what it does", () => {
    assert.deepEqual(barTerms(play, { elevation: true, edits: true }), ["elevation", "multiSelect", "attach", "placeFreely"]);
  });

  test("no control that does not show", () => {
    assert.deepEqual(barTerms(["conditions", "multiSelect"], { elevation: false, edits: true }), ["multiSelect"]);
    assert.deepEqual(barTerms(["conditions"], { elevation: false, edits: true }), []);
  });

  test("on a token the viewer may not edit, no Multi-select, whose group they could change nothing in (OPUS-TERMS-2)", () => {
    assert.deepEqual(barTerms(["multiSelect"], { elevation: false, edits: false }), []);
    assert.deepEqual(barTerms(["multiSelect", "attach", "placeFreely"], { elevation: false, edits: false }), ["attach", "placeFreely"], "one they may still move keeps the rest");
  });
});
