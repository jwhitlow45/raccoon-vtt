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
 * Runs `attempt`, and once more after the server's Retry-After when the
 * first try was a 429. One retry and no loop: a second 429 is the answer, as
 * is any other failure. A cancel ends the wait with the signal's reason.
 */
export async function retryOnceOnRateLimit<T>(attempt: () => Promise<T>, signal?: AbortSignal, wait: typeof sleep = sleep): Promise<T> {
  try {
    return await attempt();
  } catch (err) {
    if (!(err instanceof ImageRateLimited)) throw err;
    const ms = err.retryAfterMs ?? DEFAULT_RETRY_MS;
    if (ms > MAX_RETRY_MS) throw err;
    await wait(Math.max(ms, MIN_RETRY_MS), signal);
    return attempt();
  }
}
