/** The part of document.fonts a fit listens to, so a test can stand in for it. */
type FontLoads = { ready: Promise<unknown>; addEventListener(type: "loadingdone", listener: () => void): void; removeEventListener(type: "loadingdone", listener: () => void): void };

/**
 * Calls `fit` again whenever what fits may have changed after the first
 * fit: a new width of the row, or a web font that loaded since. Inter
 * loads with font-display swap, so a line first fitted in the fallback
 * font would otherwise keep a cut its own font no longer needs, or overflow
 * (FL7-R2-OPUS-01). Returns the cleanup.
 */
export function refitOn(row: Pick<HTMLElement, "clientWidth">, fit: () => void, env: { Observer?: typeof ResizeObserver; fonts?: FontLoads | undefined } = {}): () => void {
  // A test page that is never laid out has none, and nothing there changes width.
  const Observer = env.Observer ?? (globalThis.ResizeObserver as typeof ResizeObserver | undefined);
  if (!Observer) return () => {};
  const fonts = "fonts" in env ? env.fonts : globalThis.document?.fonts;
  let stopped = false;
  let width = row.clientWidth;
  const observer = new Observer(() => {
    // Only a new width can change what fits. Hiding parts can move the summary beside or under the name, which a height change would measure again without end.
    const now = row.clientWidth;
    if (now === width) return;
    width = now;
    fit();
  });
  observer.observe(row as Element);
  const onFonts = () => {
    if (!stopped) fit();
  };
  void fonts?.ready.then(onFonts);
  fonts?.addEventListener("loadingdone", onFonts);
  return () => {
    stopped = true;
    observer.disconnect();
    fonts?.removeEventListener("loadingdone", onFonts);
  };
}
