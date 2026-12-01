import assert from "node:assert/strict";
import { describe, test } from "node:test";
import * as core from "#core/rules/text.ts";
import { BROKEN_CHARACTER, LONE_SURROGATE, storable, whole } from "./storable.ts";

/*
 * storable.ts keeps copies of four of core/rules/text.ts's definitions, so
 * the first page loads no zod (the comment above them says why). The text
 * rules core checks every name and note with are built on core's, so a copy
 * that drifted would let storable.ts and the schemas disagree on what a room
 * can store.
 */

const high = String.fromCharCode(0xd83d);
const low = String.fromCharCode(0xde00);
const nul = String.fromCharCode(0);
const SAMPLES: Record<string, string> = {
  "nothing": "",
  "plain text": "a goblin's bow",
  "a pair": `a${high}${low}b`,
  "a lone high half": `a${high}b`,
  "a lone high half at the end": `a${high}`,
  "a lone low half": `a${low}b`,
  "a lone low half at the start": `${low}a`,
  "halves in the wrong order": `${low}${high}`,
  "U+0000": `a${nul}b`,
  "U+0000 beside a lone half": `${nul}${high}`,
};

describe("storable.ts's copies of core's half-character rules", () => {
  test("LONE_SURROGATE has core's source and flags", () => {
    assert.equal(LONE_SURROGATE.source, core.LONE_SURROGATE.source);
    assert.equal(LONE_SURROGATE.flags, core.LONE_SURROGATE.flags);
  });

  test("BROKEN_CHARACTER has core's words", () => {
    assert.equal(BROKEN_CHARACTER, core.BROKEN_CHARACTER);
  });

  test("LONE_SURROGATE, whole and storable answer as core's do", () => {
    for (const [label, text] of Object.entries(SAMPLES)) {
      assert.equal(LONE_SURROGATE.test(text), core.LONE_SURROGATE.test(text), `LONE_SURROGATE on ${label}`);
      assert.equal(whole(text), core.whole(text), `whole on ${label}`);
      assert.equal(storable(text), core.storable(text), `storable on ${label}`);
    }
  });

  test("the samples reach every answer, so agreeing means something", () => {
    const answers = Object.values(SAMPLES).map((text) => `${whole(text)},${storable(text)}`);
    assert.deepEqual([...new Set(answers)].sort(), ["false,false", "true,false", "true,true"]);
  });
});
