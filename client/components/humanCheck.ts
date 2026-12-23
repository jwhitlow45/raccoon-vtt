/**
 * The human check's rules, apart from React and the page so `node --test`
 * can run them (Turnstile.tsx feeds them widths): which of Cloudflare's two
 * sizes fits, when the widget is drawn again, and whose answers count.
 */

/** What this asks of Cloudflare's script. */
export type TurnstileApi = {
  render(container: HTMLElement, options: Record<string, unknown>): string | undefined;
  remove(widgetId: string): void;
};

/** Cloudflare's names: `flexible` takes its box's width, `compact` is 150 x 140. */
export type CheckSize = "flexible" | "compact";

/** The flexible widget never draws narrower than this, so a narrower box takes the compact one. */
export const FLEXIBLE_MIN_WIDTH = 300;

/** Each size's height as Cloudflare draws it, which the box holds from the start so the form does not jump when the widget appears. */
export const CHECK_HEIGHT: Readonly<Record<CheckSize, number>> = { flexible: 65, compact: 140 };

export type CheckShown = { size: CheckSize; phase: "loading" | "ready" | "failed" };

/** The size for a box this wide, or null for a box that is not laid out, which decides nothing. */
export function checkSize(width: number): CheckSize | null {
  if (!(width > 0)) return null;
  return width < FLEXIBLE_MIN_WIDTH ? "compact" : "flexible";
}

/**
 * One check in one box. `fit` takes the box's width at first and after
 * every change. A widget cannot change its size, so a width that calls for
 * the other one removes it, gives its token up and draws a new one. Any
 * other width leaves the widget and its token alone, since a token takes
 * seconds and may ask the person something. Only the standing widget's
 * answers count: one from a widget that was removed, or after `stop`, would
 * hand the form a token of a check no longer on the page.
 */
export function humanCheck(on: {
  box: HTMLElement;
  siteKey: string;
  load(): Promise<TurnstileApi>;
  onToken(token: string | null): void;
  onShown(shown: CheckShown): void;
}): { fit(width: number): void; stop(): void } {
  let size: CheckSize | null = null;
  let widget: { api: TurnstileApi; id: string } | null = null;
  /** Counts drawings, so an answer or a late script knows whether its own still stands. */
  let drawing = 0;
  let stopped = false;

  function clear(): void {
    drawing++;
    widget?.api.remove(widget.id);
    widget = null;
  }

  function draw(shown: CheckSize): void {
    const mine = drawing;
    const standing = () => mine === drawing;
    const answer = (token: string | null) => {
      if (standing()) on.onToken(token);
    };
    on.onShown({ size: shown, phase: "loading" });
    on.load().then(
      (api) => {
        if (!standing()) return;
        const id = api.render(on.box, {
          sitekey: on.siteKey,
          theme: "dark",
          size: shown,
          callback: (token: string) => answer(token),
          "expired-callback": () => answer(null),
          "error-callback": () => answer(null),
        });
        if (id !== undefined) widget = { api, id };
        on.onShown({ size: shown, phase: "ready" });
      },
      () => {
        if (standing()) on.onShown({ size: shown, phase: "failed" });
      },
    );
  }

  return {
    fit(width) {
      const next = checkSize(width);
      if (stopped || next === null || next === size) return;
      const redrawn = size !== null;
      size = next;
      clear();
      if (redrawn) on.onToken(null);
      draw(next);
    },
    stop() {
      stopped = true;
      clear();
    },
  };
}
