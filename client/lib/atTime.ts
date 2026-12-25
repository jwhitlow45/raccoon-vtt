/** The longest a browser's timer waits, about 25 days. A longer one runs at once. */
export const TIMER_MAX_MS = 2 ** 31 - 1;

/**
 * Calls `then` once the clock `now` has reached `at`, in milliseconds, and
 * returns what calls it off. One timer is not enough: it waits no longer
 * than TIMER_MAX_MS, and browsers drop the part of a millisecond in its
 * delay, so it can run just before its time. Whoever then looks at the clock
 * finds nothing has changed, and looks no more.
 */
export function atTime(at: number, now: () => number, then: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const wait = () => {
    timer = setTimeout(() => (now() < at ? wait() : then()), Math.min(Math.max(0, Math.ceil(at - now())), TIMER_MAX_MS));
  };
  wait();
  return () => clearTimeout(timer);
}
