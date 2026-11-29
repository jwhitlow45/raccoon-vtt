import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ImageRateLimited, MAX_RETRY_MS, MIN_RETRY_MS, rateLimitOf, retryOnceOnRateLimit } from "./imageRetry.ts";

const headers = (value: string | null) => new Headers(value === null ? {} : { "retry-after": value });

describe("reading a 429", () => {
  test("a 429 carries Retry-After in milliseconds, and any other status is not a rate limit", () => {
    assert.equal(rateLimitOf({ status: 429, headers: headers("7") })?.retryAfterMs, 7000);
    assert.equal(rateLimitOf({ status: 429, headers: headers(null) })?.retryAfterMs, null);
    for (const status of [200, 404, 500, 503]) assert.equal(rateLimitOf({ status, headers: headers("7") }), null);
  });
});

type Outcome = "ok" | "other" | { limited: number | null };

/** One run of the retry with a scripted answer per attempt, and the waits it asked for. */
async function run(outcomes: Outcome[]) {
  let attempts = 0;
  const waits: number[] = [];
  const attempt = async () => {
    const out = outcomes[attempts++] ?? "other";
    if (out === "ok") return "image";
    if (out === "other") throw new Error("broken");
    throw new ImageRateLimited(out.limited);
  };
  const result = await retryOnceOnRateLimit(attempt, undefined, async (ms) => void waits.push(ms)).then(
    (v) => v,
    (e: unknown) => e,
  );
  return { attempts, waits, result };
}

describe("one retry after a 429", () => {
  test("a 429 then success waits the server's time and returns the image", async () => {
    const r = await run([{ limited: 5000 }, "ok"]);
    assert.deepEqual([r.attempts, r.waits, r.result], [2, [5000], "image"]);
  });

  test("a second 429 is the answer, with no third try", async () => {
    const r = await run([{ limited: 5000 }, { limited: 5000 }, "ok"]);
    assert.equal(r.attempts, 2);
    assert.ok(r.result instanceof ImageRateLimited);
  });

  test("other failures are not retried", async () => {
    const r = await run(["other", "ok"]);
    assert.deepEqual([r.attempts, r.waits.length], [1, 0]);
    assert.equal((r.result as Error).message, "broken");
  });

  test("a short wait is raised to the minimum, a missing one is a minute, and one past the cap is not waited for", async () => {
    assert.deepEqual((await run([{ limited: 0 }, "ok"])).waits, [MIN_RETRY_MS]);
    assert.deepEqual((await run([{ limited: null }, "ok"])).waits, [60_000]);
    const long = await run([{ limited: MAX_RETRY_MS + 1 }, "ok"]);
    assert.deepEqual([long.attempts, long.waits.length], [1, 0]);
  });

  test("a cancel during the wait ends it with the signal's reason and tries nothing more", async () => {
    const controller = new AbortController();
    let attempts = 0;
    const result = await retryOnceOnRateLimit(
      async () => {
        attempts++;
        throw new ImageRateLimited(1000);
      },
      controller.signal,
      async () => {
        controller.abort(new Error("cancelled"));
        throw controller.signal.reason;
      },
    ).catch((e: unknown) => e);
    assert.equal(attempts, 1);
    assert.equal((result as Error).message, "cancelled");
  });

  test("any sequence of answers: at most two attempts and one wait, a wait only after a first 429 within the cap, and the result follows the last attempt", async () => {
    let seed = 20261129;
    const next = () => (seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32;
    const pick = (): Outcome => {
      const x = next();
      if (x < 0.3) return "ok";
      if (x < 0.5) return "other";
      return { limited: [null, 0, 1000, 60_000, MAX_RETRY_MS, MAX_RETRY_MS + 1][Math.floor(next() * 6)] ?? null };
    };
    for (let i = 0; i < 500; i++) {
      const outcomes = [pick(), pick(), pick()];
      const r = await run(outcomes);
      const first = outcomes[0];
      const retried = typeof first === "object" && (first.limited ?? 60_000) <= MAX_RETRY_MS;
      assert.equal(r.attempts, retried ? 2 : 1, JSON.stringify(outcomes));
      assert.equal(r.waits.length, retried ? 1 : 0, JSON.stringify(outcomes));
      const last = outcomes[retried ? 1 : 0];
      if (last === "ok") assert.equal(r.result, "image");
      else if (last === "other") assert.equal((r.result as Error).message, "broken");
      else assert.ok(r.result instanceof ImageRateLimited);
    }
  });
});
