import { parseRetryAfter } from "../lib/api.ts";

/**
 * The asset route answers 429 with Retry-After once a session reads more
 * than its minute's share of images. A cold-cache tab that asks for every
 * map and token at once can meet it, and the answer is only good for a
 * minute, so a picture that hit it is asked for once more after the wait
 * instead of staying gone until a reload.
 */
export class ImageRateLimited extends Error {
  readonly retryAfterMs: number | null;
  constructor(retryAfterMs: number | null) {
    super("The server asked for a short wait before more images.");
    this.name = "ImageRateLimited";
    this.retryAfterMs = retryAfterMs;
  }
}

/** Waits shorter than this are raised to it, and a wait longer than the cap is not waited for: the answer says the limit is not a passing one. */
export const MIN_RETRY_MS = 1_000;
export const MAX_RETRY_MS = 90_000;
/** Without a Retry-After header, the route's own window is a minute. */
const DEFAULT_RETRY_MS = 60_000;

/** The refusal in a response, or null when the response is something else. */
export function rateLimitOf(res: Pick<Response, "status" | "headers">): ImageRateLimited | null {
  return res.status === 429 ? new ImageRateLimited(parseRetryAfter(res.headers.get("retry-after"))) : null;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * An <img> that failed to decode while the probe fetch right after it
 * answered 2xx: the 429 that failed it ended in between, or the file is
 * corrupt. The two look alike here, so it gets the same one retry, and a
 * second failure is a plain failure with the plain words.
 */
export class ImageProbeOk extends Error {
  constructor() {
    super("The image failed to decode, but the server answered it.");
    this.name = "ImageProbeOk";
  }
}

/**
 * A body the server answered with 2xx that will not decode (the fetch path of
 * a map): the same case as a failed <img> with a 2xx probe, so it gets the
 * same one retry. No probe is needed, the answer is already in hand.
 */
export async function decodeAnswered<T>(decode: () => Promise<T>): Promise<T> {
  try {
    return await decode();
  } catch {
    throw new ImageProbeOk();
  }
}

type Probed = Pick<Response, "status" | "ok" | "headers">;

/**
 * What a failed <img> says through one more request for the same URL: the
 * rate limit (429), a passing failure (2xx), or nothing worth a retry
 * (404, 500, no answer), where the caller keeps the failure it had.
 */
export async function explainFailure(probe: () => Promise<Probed | null>): Promise<ImageRateLimited | ImageProbeOk | null> {
  const res = await probe().catch(() => null);
  if (!res) return null;
  return rateLimitOf(res) ?? (res.ok ? new ImageProbeOk() : null);
}

/** Runs `decode`, and when it fails, swaps its error for what `explainFailure` reads from the probe. */
export async function decodeOrExplain<T>(decode: () => Promise<T>, probe: () => Promise<Probed | null>): Promise<T> {
  try {
    return await decode();
  } catch (err) {
    throw (await explainFailure(probe)) ?? err;
  }
}

/**
 * A map's own variant, and its fallback variant only when the first failed
 * for a reason the fallback could fix. A 429 says nothing about the
 * variant, and the fallback would meet the same limit.
 */
export function loadWithFallback<T>(load: (url: string) => Promise<T>, url: string, fallbackUrl: string | null, stopped: () => boolean): Promise<T> {
  return load(url).catch((err: unknown) => {
    if (fallbackUrl && fallbackUrl !== url && !stopped() && !(err instanceof ImageRateLimited)) return load(fallbackUrl);
    throw err;
  });
}

/**
 * Runs `attempt`, and once more after the server's Retry-After when the
 * first try was a 429, or after the minimum wait when it was a decode
 * failure the server answered. One retry and no loop: a second failure is
 * the answer, as is any other failure. A cancel ends the wait with the
 * signal's reason. `wanted` is read when the wait ends, and a retry nobody
 * wants any more is not sent.
 */
export async function retryOnceOnRateLimit<T>(
  attempt: () => Promise<T>,
  signal?: AbortSignal,
  wait: typeof sleep = sleep,
  wanted: () => boolean = () => true,
): Promise<T> {
  try {
    return await attempt();
  } catch (err) {
    let ms: number;
    if (err instanceof ImageRateLimited) ms = err.retryAfterMs ?? DEFAULT_RETRY_MS;
    else if (err instanceof ImageProbeOk) ms = MIN_RETRY_MS;
    else throw err;
    if (ms > MAX_RETRY_MS) throw err;
    await wait(Math.max(ms, MIN_RETRY_MS), signal);
    if (!wanted()) throw err;
    return attempt();
  }
}

/**
 * Images that repeat (ten goblins share one token image) shared by URL,
 * bounded and oldest first. A failure leaves the cache so a later render
 * tries again. Each user holds an entry until it lets go, and a retry that
 * waited for the server finds no user left and is dropped, so a token or a
 * room that is gone sends nothing.
 */
export class ImageCache<T> {
  readonly #entries = new Map<string, { promise: Promise<T>; users: number; stop: AbortController | null }>();
  readonly #load: (url: string) => Promise<T>;
  readonly #capacity: number;
  readonly #wait: typeof sleep;

  constructor(load: (url: string) => Promise<T>, capacity: number, wait: typeof sleep = sleep) {
    this.#load = load;
    this.#capacity = capacity;
    this.#wait = wait;
  }

  get size(): number {
    return this.#entries.size;
  }

  acquire(url: string): { promise: Promise<T>; release(): void } {
    let entry = this.#entries.get(url);
    if (!entry) {
      const made: { promise: Promise<T>; users: number; stop: AbortController | null } = { promise: undefined as never, users: 0, stop: null };
      // One controller per wait, so a release before any wait has started aborts nothing: the entry stays usable and `wanted` decides about the retry.
      const wait: typeof sleep = async (ms) => {
        // Nobody is left to want the retry, so no timer starts: `wanted` then ends the attempt with its own error.
        if (made.users === 0) return;
        const own = (made.stop = new AbortController());
        try {
          await this.#wait(ms, own.signal);
        } finally {
          if (made.stop === own) made.stop = null;
        }
      };
      made.promise = retryOnceOnRateLimit(() => this.#load(url), undefined, wait, () => made.users > 0);
      // Only this entry's own failure removes it: an evicted one's url may hold a newer entry by then.
      made.promise.catch(() => {
        if (this.#entries.get(url) === made) this.#entries.delete(url);
      });
      this.#entries.set(url, made);
      if (this.#entries.size > this.#capacity) {
        const oldest = this.#entries.keys().next().value;
        if (oldest !== undefined) this.#entries.delete(oldest);
      }
      entry = made;
    }
    const held = entry;
    held.users++;
    let released = false;
    return {
      promise: held.promise,
      release: () => {
        if (released) return;
        released = true;
        held.users--;
        // Ends a retry wait nobody wants, so its timer does not outlive the last user. Deferred a tick so a remount (release, then acquire in one commit) keeps the entry.
        if (held.users === 0)
          setTimeout(() => {
            if (held.users === 0) held.stop?.abort();
          }, 0);
      },
    };
  }
}
