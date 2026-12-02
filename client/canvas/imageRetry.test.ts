import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decodeAnswered, decodeOrExplain, ImageCache, ImageProbeOk, ImageRateLimited, loadWithFallback, MAX_RETRY_MS, MIN_RETRY_MS, rateLimitOf, retryOnceOnRateLimit } from "./imageRetry.ts";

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

/** A scripted <img>: each decode answers from `decodes`, each probe from `probes`, and what was asked is kept. */
function scripted(decodes: Array<"ok" | "fail">, probes: Array<{ status: number; retryAfter?: string } | "down">) {
  const log = { decodes: 0, probes: 0, waits: [] as number[] };
  const decode = async () => {
    if ((decodes[log.decodes++] ?? "fail") === "ok") return "image";
    throw new Error("decode failed");
  };
  const probe = async () => {
    const p = probes[log.probes++] ?? { status: 200 };
    if (p === "down") throw new Error("offline");
    return { status: p.status, ok: p.status >= 200 && p.status < 300, headers: new Headers(p.retryAfter ? { "retry-after": p.retryAfter } : {}) };
  };
  const load = () => decodeOrExplain(decode, probe);
  const wait = async (ms: number) => void log.waits.push(ms);
  return { log, load, wait };
}

describe("an image that fails to decode (LP69 review SOL-2)", () => {
  test("a 429 that ended before the probe is retried once and the image shows", async () => {
    const t = scripted(["fail", "ok"], [{ status: 200 }]);
    assert.equal(await retryOnceOnRateLimit(t.load, undefined, t.wait), "image");
    assert.deepEqual([t.log.decodes, t.log.probes, t.log.waits], [2, 1, [MIN_RETRY_MS]]);
  });

  test("a probe that still answers 429 waits the server's time, then the image shows", async () => {
    const t = scripted(["fail", "ok"], [{ status: 429, retryAfter: "4" }]);
    assert.equal(await retryOnceOnRateLimit(t.load, undefined, t.wait), "image");
    assert.deepEqual(t.log.waits, [4000]);
  });

  test("a corrupt image, a 2xx probe twice, gets one retry and then a plain failure that never reads as the slow-down", async () => {
    const t = scripted(["fail", "fail"], [{ status: 200 }, { status: 200 }]);
    const err = await retryOnceOnRateLimit(t.load, undefined, t.wait).catch((e: unknown) => e);
    assert.deepEqual([t.log.decodes, t.log.waits.length], [2, 1]);
    assert.ok(err instanceof ImageProbeOk);
    assert.ok(!(err instanceof ImageRateLimited), "the toast says slow down only for a refusal");
  });

  test("a missing image (404 probe) or a down server is not retried, and keeps its own error", async () => {
    for (const probes of [[{ status: 404 }], [{ status: 500 }], ["down" as const]]) {
      const t = scripted(["fail", "ok"], probes);
      const err = await retryOnceOnRateLimit(t.load, undefined, t.wait).catch((e: unknown) => e);
      assert.deepEqual([t.log.decodes, t.log.waits.length], [1, 0], JSON.stringify(probes));
      assert.equal((err as Error).message, "decode failed");
    }
  });

  test("a 429 first and a 2xx failure second ends as a plain failure", async () => {
    const t = scripted(["fail", "fail"], [{ status: 429, retryAfter: "2" }, { status: 200 }]);
    const err = await retryOnceOnRateLimit(t.load, undefined, t.wait).catch((e: unknown) => e);
    assert.ok(err instanceof ImageProbeOk);
  });
});

describe("a map's fallback variant (LP69 review F1)", () => {
  const run = async (answers: Record<string, "ok" | "404" | "429">, fallback: string | null = "full", stopped = false) => {
    const asked: string[] = [];
    const load = async (u: string) => {
      asked.push(u);
      const a = answers[u] ?? "404";
      if (a === "ok") return u;
      if (a === "429") throw new ImageRateLimited(1000);
      throw new Error("404");
    };
    const result = await loadWithFallback(load, "mobile", fallback, () => stopped).catch((e: unknown) => e);
    return { asked, result };
  };

  test("a 429 on the variant never asks for the fallback", async () => {
    const r = await run({ mobile: "429", full: "ok" });
    assert.deepEqual(r.asked, ["mobile"]);
    assert.ok(r.result instanceof ImageRateLimited);
  });

  test("a 404 on the variant asks for the fallback and shows it", async () => {
    const r = await run({ mobile: "404", full: "ok" });
    assert.deepEqual([r.asked, r.result], [["mobile", "full"], "full"]);
  });

  test("no fallback, the same url, or a stopped load asks for nothing more", async () => {
    assert.deepEqual((await run({ mobile: "404", full: "ok" }, null)).asked, ["mobile"]);
    assert.deepEqual((await run({ mobile: "404", full: "ok" }, "mobile")).asked, ["mobile"]);
    assert.deepEqual((await run({ mobile: "404", full: "ok" }, "full", true)).asked, ["mobile"]);
  });
});

describe("the token image cache (LP69 review SOL-1)", () => {
  /** A load that is refused once (or always) with a 1 s Retry-After, and a wait the test ends by hand. */
  function cache(refusals: number, capacity = 300) {
    const asked: string[] = [];
    const gates: Array<() => void> = [];
    const seen = new Map<string, number>();
    const load = async (url: string) => {
      asked.push(url);
      const n = (seen.get(url) ?? 0) + 1;
      seen.set(url, n);
      if (n <= refusals) throw new ImageRateLimited(1000);
      return `image:${url}`;
    };
    const wait = () => new Promise<void>((resolve) => gates.push(resolve));
    return { asked, gates, cache: new ImageCache<string>(load, capacity, wait) };
  }
  const settle = () => new Promise((resolve) => setImmediate(resolve));

  test("a user still there when the wait ends gets the retry's image", async () => {
    const t = cache(1);
    const held = t.cache.acquire("a");
    await settle();
    t.gates[0]!();
    assert.equal(await held.promise, "image:a");
    assert.deepEqual(t.asked, ["a", "a"]);
  });

  test("a user that left during the wait sends no request when it ends, and the entry is dropped", async () => {
    const t = cache(1);
    const held = t.cache.acquire("a");
    await settle();
    held.release();
    t.gates[0]!();
    await held.promise.catch(() => {});
    await settle();
    assert.deepEqual(t.asked, ["a"], "no second request");
    assert.equal(t.cache.size, 0, "a later render asks afresh");
  });

  test("ten users share one request, and the retry holds until the last has left", async () => {
    const t = cache(1);
    const users = Array.from({ length: 10 }, () => t.cache.acquire("a"));
    await settle();
    for (const u of users.slice(0, 9)) u.release();
    users[9]!.release();
    users[9]!.release();
    t.gates[0]!();
    await users[0]!.promise.catch(() => {});
    assert.deepEqual(t.asked, ["a"], "all ten gone: nothing sent, and a second release counts once");
    const again = Array.from({ length: 10 }, () => t.cache.acquire("b"));
    await settle();
    for (const u of again.slice(0, 9)) u.release();
    t.gates[0 + 1]!();
    assert.equal(await again[9]!.promise, "image:b");
    assert.deepEqual(t.asked, ["a", "b", "b"]);
  });

  test("a failed entry that was evicted does not delete the newer entry for its url", async () => {
    const calls: string[] = [];
    let failFirst: (e: Error) => void = () => {};
    const load = (url: string) => {
      calls.push(url);
      if (calls.length === 1) return new Promise<string>((_, reject) => (failFirst = reject));
      return Promise.resolve(`image:${url}`);
    };
    const small = new ImageCache<string>(load, 1);
    const old = small.acquire("a");
    small.acquire("b");
    const newer = small.acquire("a");
    failFirst(new Error("late failure"));
    await old.promise.catch(() => {});
    await settle();
    assert.equal(await newer.promise, "image:a");
    small.acquire("a");
    assert.deepEqual(calls, ["a", "b", "a"], "the newer entry is still cached, so a is not loaded a third time");
  });
  test("a 429 that lands after the last user left starts no wait, drops the entry and rejects with its own error", async () => {
    let rejectFirst!: () => void;
    let n = 0;
    let waits = 0;
    const load = (): Promise<string> => {
      n++;
      return new Promise((_, reject) => (rejectFirst = () => reject(new ImageRateLimited(1000))));
    };
    const c = new ImageCache<string>(load, 4, async () => void waits++);
    const held = c.acquire("a");
    held.release();
    await new Promise((resolve) => setTimeout(resolve, 5));
    rejectFirst();
    await assert.rejects(held.promise, ImageRateLimited);
    assert.equal(waits, 0, "no wait, so no timer");
    assert.equal(n, 1);
    assert.equal(c.size, 0);
  });

  test("a release before any wait leaves the entry usable: a remount then gets the retry", async () => {
    let n = 0;
    let rejectFirst!: () => void;
    const load = (): Promise<string> => {
      if (++n === 1) return new Promise((_, reject) => (rejectFirst = () => reject(new ImageRateLimited(1000))));
      return Promise.resolve("image");
    };
    const wait = (_ms: number, signal?: AbortSignal) =>
      new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        setTimeout(resolve, 1);
      });
    const c = new ImageCache<string>(load, 4, wait);
    c.acquire("a").release();
    await new Promise((resolve) => setTimeout(resolve, 5));
    const again = c.acquire("a");
    rejectFirst();
    assert.equal(await again.promise, "image");
    assert.equal(n, 2);
  });

  test("the last user leaving ends the retry wait, and a remount in the same tick keeps it", async () => {
    const aborted: boolean[] = [];
    const wait = (_ms: number, signal?: AbortSignal) =>
      new Promise<void>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          aborted.push(true);
          reject(signal.reason);
        });
      });
    let n = 0;
    const load = async () => {
      n++;
      throw new ImageRateLimited(1000);
    };
    const c = new ImageCache<string>(load, 4, wait);
    const first = c.acquire("a");
    await settle();
    first.release();
    const again = c.acquire("a");
    await settle();
    assert.deepEqual(aborted, [], "a remount keeps the wait");
    again.release();
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.deepEqual(aborted, [true], "no user left, so the wait ends");
    await again.promise.catch(() => {});
    await settle();
    assert.equal(n, 1, "no retry was sent");
    assert.equal(c.size, 0);
  });
});

describe("a map body that will not decode", () => {
  test("is retried once like a failed image the server answered", async () => {
    let tries = 0;
    const waits: number[] = [];
    const attempt = () =>
      decodeAnswered(async () => {
        if (++tries === 1) throw new Error("bad bitmap");
        return "bitmap";
      });
    assert.equal(await retryOnceOnRateLimit(attempt, undefined, async (ms) => void waits.push(ms)), "bitmap");
    assert.deepEqual(waits, [MIN_RETRY_MS]);
  });

  test("fails plainly after a second bad body", async () => {
    let tries = 0;
    const attempt = () =>
      decodeAnswered(async () => {
        tries++;
        throw new Error("bad bitmap");
      });
    await assert.rejects(retryOnceOnRateLimit(attempt, undefined, async () => {}), ImageProbeOk);
    assert.equal(tries, 2);
  });
});
