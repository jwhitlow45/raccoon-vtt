import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ApiError } from "../../lib/api.ts";
import { DDB_WORDS, importErrorText, PASTE_LIMIT, quotaWords, readPastedJson, retryable } from "./ddb.ts";
import { uuidv7 } from "../../../shared/ids.ts";

/** The D&D Beyond step's words and pasted JSON (docs/design/design-v1-pc-stats.md 6.3 and Appendix D). */
describe("the import's words", () => {
  test("each code's words, each ending with the way out", () => {
    const err = (code: ConstructorParameters<typeof ApiError>[2], retryAfterMs: number | null = null) => new ApiError(400, "x", code, retryAfterMs);
    assert.equal(importErrorText(err("private")), DDB_WORDS.private);
    assert.equal(importErrorText(err("not_found")), "D&D Beyond has no character with that number.");
    assert.equal(importErrorText(err("fetch_failed")), DDB_WORDS.failed);
    assert.equal(importErrorText(err("network")), DDB_WORDS.failed, "no answer reads as D&D Beyond not answering");
    assert.equal(importErrorText(new Error("x")), DDB_WORDS.failed);
    assert.equal(importErrorText(err("unreadable")), DDB_WORDS.unreadable);
    assert.equal(importErrorText(err("busy")), DDB_WORDS.busy);
    assert.equal(importErrorText(err("quota_member", 12 * 60_000 - 500)), "Too many imports this hour. Try again in 12 minutes, or paste the character's JSON.");
    assert.equal(importErrorText(err("internal")), DDB_WORDS.server);
    assert.equal(importErrorText(err("no_access")), DDB_WORDS.signedOut);
    assert.equal(importErrorText(err("no_session")), DDB_WORDS.signedOut);
    assert.equal(quotaWords(30_000), "Too many imports this hour. Try again in 1 minute, or paste the character's JSON.");
  });
});

describe("who failed", () => {
  const at = (status: number, code: ConstructorParameters<typeof ApiError>[2]) => importErrorText(new ApiError(status, "x", code, null));

  test("this server's 500, and a proxy's 502 or 504 with no code, say the server failed, while D&D Beyond's own failure keeps its words", () => {
    assert.equal(at(500, "internal"), DDB_WORDS.server);
    assert.equal(at(502, undefined), DDB_WORDS.server);
    assert.equal(at(504, undefined), DDB_WORDS.server);
    assert.equal(at(502, "fetch_failed"), DDB_WORDS.failed);
    assert.equal(at(0, "fetch_failed"), DDB_WORDS.failed, "the device's own time limit");
  });

  test("the route's own 429 gets this server's words, never D&D Beyond's and never an hourly count", () => {
    assert.equal(at(429, "rate_limited"), DDB_WORDS.rateLimited);
    assert.doesNotMatch(DDB_WORDS.rateLimited, /D&D Beyond|hour/);
    assert.match(at(429, "quota_ip"), /this hour/, "the import's own quotas keep theirs");
  });

  test("Try again is offered for the failures a second try may clear, and not for the rest", () => {
    for (const words of [DDB_WORDS.failed, DDB_WORDS.server, DDB_WORDS.rateLimited]) assert.equal(retryable(words), true, words);
    for (const words of [DDB_WORDS.private, DDB_WORDS.notFound, DDB_WORDS.signedOut, DDB_WORDS.unreadable, DDB_WORDS.busy, null]) assert.equal(retryable(words), false, String(words));
  });

  test("a lost session says to sign in, and each of the three says what to do and none blames D&D Beyond", () => {
    assert.equal(at(403, "no_access"), DDB_WORDS.signedOut);
    for (const words of [DDB_WORDS.server, DDB_WORDS.signedOut]) assert.doesNotMatch(words, /D&D Beyond/);
    assert.match(DDB_WORDS.signedOut, /Sign in again/);
  });
});

describe("pasted JSON", () => {
  test("over 5 MiB is refused before reading, and what does not read says so", async () => {
    assert.deepEqual(await readPastedJson("x".repeat(PASTE_LIMIT + 1), () => uuidv7()), { error: DDB_WORDS.tooBig });
    assert.deepEqual(await readPastedJson("<html>", () => uuidv7()), { error: DDB_WORDS.unreadable });
    assert.deepEqual(await readPastedJson(JSON.stringify({ success: true, data: { name: "x" } }), () => uuidv7()), { error: DDB_WORDS.unreadable });
  });

  test("the envelope or the bare data reads into a fill", async () => {
    const data = { id: 7, name: "Ione Marrow", stats: [8, 14, 14, 18, 12, 10].map((value, i) => ({ id: i + 1, value })), classes: [{ level: 3, definition: { name: "Wizard", spellCastingAbilityId: 4 } }], modifiers: {} };
    for (const json of [{ success: true, data }, data]) {
      const read = await readPastedJson(JSON.stringify(json), () => uuidv7());
      assert.ok("fill" in read);
      assert.equal(read.fill.name, "Ione Marrow");
      assert.equal(read.fill.stats.spellAbility, "int");
    }
  });
});
