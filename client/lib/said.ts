/**
 * How long words that say what just happened stay before they go: a
 * receipt in a line that then says what comes next. Long enough to read
 * twice, short enough that nobody takes it for how things stand later.
 */
export const SAID_MS = 10_000;

/**
 * SAID_MS, or the page's `rvttSaidMs` where a run sets it: a test hook, so
 * a run can hold a receipt still to measure it, or see it go without the
 * wait. Nothing in the app sets it.
 */
export function saidMs(): number {
  const hook = (globalThis as { rvttSaidMs?: unknown }).rvttSaidMs;
  return typeof hook === "number" && hook > 0 ? hook : SAID_MS;
}
