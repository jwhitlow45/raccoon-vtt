import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { holds } from "./propertyTestutil.ts";
import { accepted, plantedFrame, REFUSED_ESCAPE } from "./storableTestutil.ts";

/**
 * Every client message the schemas accept serializes to JSON that Postgres
 * jsonb accepts (shared/storable.ts). jsonb refuses exactly two escapes that
 * JSON.stringify writes: `\u0000`, and `\udXXX` for half of a surrogate pair
 * alone. A whole pair is written as its own characters, never escaped.
 * The inputs are valid frames with characters jsonb refuses planted in
 * their strings and keys, ids included, so each text and id rule is tried.
 */

describe("what the client message schemas accept, jsonb stores (property)", () => {
  test("a frame and its op that the schemas accept hold no character jsonb refuses, in any string or key", () => {
    let taken = 0;
    let tried = 0;
    holds(
      fc.property(plantedFrame, (raw) => {
        tried++;
        const value = accepted(raw);
        if (value === null) return;
        taken++;
        const json = JSON.stringify(value);
        assert.ok(!REFUSED_ESCAPE.test(json), `accepted, but jsonb refuses: ${json.slice(0, 400)}`);
      }),
      3_000,
    );
    // Whole pairs keep some frames accepted, so the property is never empty.
    assert.ok(taken > tried / 50, `${taken} of ${tried} planted frames were accepted`);
  });

  test("the refused-escape model matches JSON.stringify's own escapes", () => {
    assert.ok(REFUSED_ESCAPE.test(JSON.stringify("a\u0000")));
    assert.ok(REFUSED_ESCAPE.test(JSON.stringify("\ud800")));
    assert.ok(REFUSED_ESCAPE.test(JSON.stringify({ ["k\udfff"]: 1 })));
    assert.ok(!REFUSED_ESCAPE.test(JSON.stringify("😀")), "a whole pair is written as itself");
    assert.ok(!REFUSED_ESCAPE.test(JSON.stringify("\\u0000")), "an escaped backslash before u0000 is text");
    assert.ok(REFUSED_ESCAPE.test(JSON.stringify("\\\u0000")), "a backslash, then U+0000");
  });
});
