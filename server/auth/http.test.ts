import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";
import { HttpError, Name, parseStoredBody } from "./http.ts";

describe("parseStoredBody", () => {
  // A schema with no text rule, as a field a route forgot would be: the walk after the parse refuses what it lets through.
  const loose = z.object({ name: z.string(), tags: z.array(z.string()).optional(), extra: z.record(z.string(), z.number()).optional() });

  const refusal = (body: unknown): unknown => {
    try {
      parseStoredBody(loose, body);
      return null;
    } catch (err) {
      assert.ok(err instanceof HttpError);
      return { status: err.status, code: err.code, ...err.extra };
    }
  };

  test("refuses a string or key that jsonb cannot store, naming its field", () => {
    assert.deepEqual(refusal({ name: "a\ud800" }), { status: 400, code: "invalid_body", field: "name" });
    assert.deepEqual(refusal({ name: "ok", tags: ["x", "a\u0000"] }), { status: 400, code: "invalid_body", field: "tags.1" });
    assert.deepEqual(refusal({ name: "ok", extra: { ["k\udc00"]: 1 } }), { status: 400, code: "invalid_body", field: "extra.k�" });
  });

  test("takes whole text, emoji included", () => {
    assert.deepEqual(parseStoredBody(loose, { name: "Pat 😀" }), { name: "Pat 😀" });
  });

  test("a name refuses half a character by its own rule, before the walk", () => {
    assert.equal(Name.safeParse("Pat \ud800").success, false);
    assert.equal(Name.safeParse(" Pat 😀 ").data, "Pat 😀");
  });
});
