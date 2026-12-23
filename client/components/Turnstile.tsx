import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api.ts";
import { ErrorText, usePageZoom } from "./Field.tsx";
import { CHECK_HEIGHT, humanCheck, type CheckShown, type TurnstileApi } from "./humanCheck.ts";
import { Loading } from "./Loading.tsx";

/**
 * Cloudflare Turnstile on room creation and room import (design 10.1), and
 * on the join page once a room has seen many wrong passwords (design 10.3),
 * shown only when GET /api/config returns a site key. Without one, nothing
 * here loads and the forms are unchanged.
 *
 * The script loads from Cloudflare's own URL, which Turnstile requires
 * (a copy breaks when Cloudflare updates it), and only once a key is set, because the CSP lets
 * challenges.cloudflare.com in only then (server/http/security.ts). It
 * renders explicitly into the form, so it never scans the page.
 */

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

let siteKey: Promise<string | null> | undefined;

/** The public site key, or null when Turnstile is off. A failed read counts as off and is tried again next time. */
function turnstileSiteKey(): Promise<string | null> {
  siteKey ??= api.getConfig().then(
    (c) => (typeof c.turnstileSiteKey === "string" && c.turnstileSiteKey ? c.turnstileSiteKey : null),
    () => {
      siteKey = undefined;
      return null;
    },
  );
  return siteKey;
}

let script: Promise<TurnstileApi> | undefined;

function loadTurnstile(): Promise<TurnstileApi> {
  script ??= new Promise<TurnstileApi>((resolve, reject) => {
    const el = document.createElement("script");
    el.src = SCRIPT_URL;
    el.async = true;
    el.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile did not start")));
    el.onerror = () => {
      el.remove();
      reject(new Error("turnstile did not load"));
    };
    document.head.appendChild(el);
  }).catch((err: unknown) => {
    script = undefined;
    throw err;
  });
  return script;
}

export type Turnstile = {
  /** The site key is still loading. Submitting now would go without a token, so forms wait. */
  pending: boolean;
  /** Turnstile is on and the form must send `token`. */
  required: boolean;
  token: string | null;
  /** Cloudflare's script did not load or its widget reported an error, which the check says itself. `reset` tries again at once, and after most errors the widget does by itself. */
  failed: boolean;
  /** A token works once. Call after every submit, whatever the outcome, for a fresh one. */
  reset(): void;
  /** Where the form shows the check. Null when Turnstile is off. */
  widget: ReactNode;
};

/** The check's own line when it did not load or failed. Each form's button loads it again, so what is typed there stays. */
export const CHECK_FAILED = "The human check could not load. Check your connection, then try again.";

/** What a form says when it is sent before the check gave a token. */
export const CHECK_WAIT = "Wait a moment for the human check to finish.";

/** The form's line beside the check. A check that failed to load says what to do, and asking to wait for it then is untrue (D-261223-153). */
export function besideCheck(error: string | null, check: Pick<Turnstile, "failed">): string | null {
  return check.failed && error === CHECK_WAIT ? null : error;
}

export function useTurnstile(): Turnstile {
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [token, setToken] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // A new widget for each round, which gives a fresh token.
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    void turnstileSiteKey().then((k) => live && setKey(k));
    return () => {
      live = false;
    };
  }, []);
  return {
    pending: key === undefined,
    required: typeof key === "string",
    token,
    failed,
    reset: () => {
      setToken(null);
      setFailed(false);
      setRound((r) => r + 1);
    },
    widget: typeof key === "string" ? <TurnstileWidget round={round} siteKey={key} onToken={setToken} onFailed={setFailed} /> : null,
  };
}

/**
 * The widget in its box, at the size the box has room for (humanCheck.ts).
 * The box contains its inline size: in a form's grid a flexible widget's
 * least width would otherwise widen its own column, and the box would read
 * 300 px on a screen too narrow for it and never ask for the compact one.
 * It cancels the page's zoom, since Cloudflare's 300 px would draw 450 at
 * 150%, wider than a phone's card. The words over and under it keep the zoom.
 */
export function TurnstileWidget(props: { siteKey: string; round?: number; onToken(token: string | null): void; onFailed?(failed: boolean): void }) {
  const box = useRef<HTMLDivElement>(null);
  const standing = useRef<ReturnType<typeof humanCheck> | null>(null);
  const [shown, setShown] = useState<CheckShown>({ size: "flexible", phase: "loading" });
  const { siteKey, round, onToken, onFailed } = props;
  const pageZoom = usePageZoom();
  // A layout effect, so the form's first paint already holds the height of the size its width takes.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const check = humanCheck({
      box: el,
      siteKey,
      load: loadTurnstile,
      onToken,
      onShown: (next) => {
        setShown(next);
        onFailed?.(next.phase === "failed");
      },
      hasFocus: () => el.contains(document.activeElement),
      takeFocus: () => {
        if (document.activeElement === null || document.activeElement === document.body) el.focus({ preventScroll: true });
      },
    });
    standing.current = check;
    const measure = () => check.fit(el.getBoundingClientRect().width);
    measure();
    // A frame later: a redraw changes the box's height, which an observer reports as an error when it happens inside its own callback.
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      check.stop();
      standing.current = null;
    };
  }, [siteKey, onToken, onFailed]);
  // A new round draws in the same box rather than in a new one, so focus that was in the spent widget has somewhere to stay (humanCheck.ts).
  const drawn = useRef(round);
  useLayoutEffect(() => {
    if (drawn.current === round) return;
    drawn.current = round;
    standing.current?.again();
  }, [round]);
  return (
    <div style={{ position: "relative" }}>
      <div ref={box} role="group" aria-label="Human check" tabIndex={-1} style={{ contain: "inline-size", minHeight: CHECK_HEIGHT[shown.size], ...(pageZoom === 1 ? null : { zoom: 1 / pageZoom }) }} />
      {/* Cloudflare's script is a separate download, and the form's button waits on it, so the empty box says what it is waiting for. */}
      {shown.phase === "loading" ? <Loading text="Loading the human check…" style={{ position: "absolute", inset: 0 }} /> : null}
      {shown.phase === "failed" ? <ErrorText>{CHECK_FAILED}</ErrorText> : null}
    </div>
  );
}
