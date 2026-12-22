import { useSyncExternalStore } from "react";
import { isOverlayEntry } from "./backClose.ts";

/**
 * History-based navigation for the tiny router. `popstate` covers back and
 * forward, `hashchange` covers a DM pasting a link with a new fragment into
 * the address bar of a page that is already open (no navigation happens, only
 * the hash changes), and `navigate` notifies directly, because pushState
 * fires neither event.
 */
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  window.addEventListener("hashchange", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
    window.removeEventListener("hashchange", listener);
  };
}

/**
 * Goes to `path`. Leaving from inside an open sheet replaces the sheet's
 * history entry (lib/backClose.ts), so Back from the new page returns to
 * the room rather than to a sheet that is no longer there.
 */
export function navigate(path: string, options: { replace?: boolean } = {}): void {
  const before = document.querySelector("h1");
  if (options.replace || isOverlayEntry(history.state)) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  notify();
  focusHeadingWhenDrawn(before);
}

/** How long a new page's heading is waited for: a room draws its own once it has loaded. */
const HEADING_WAIT_MS = 15_000;

type HeadingDoc = {
  activeElement: Element | null;
  body: HTMLElement | null;
  querySelector(selector: string): HTMLElement | null;
  addEventListener(type: string, listener: () => void, capture: boolean): void;
  removeEventListener(type: string, listener: () => void, capture: boolean): void;
};

/**
 * Focuses the page's `<h1>` once it draws, after an in-app page change or
 * a step that replaces a page's content, such as Home's "Save your DM
 * link" (contract 1.9, D-261222-079). The control that led there went with
 * its page, and focus fell to the body, where a screen reader starts
 * nowhere and Tab starts over from the top. It moves only while focus is
 * still on the page, and the viewer's own press, key or focus ends the
 * wait. `old` is the heading the page had before, which is never the new
 * one. A full load leaves focus to the browser.
 */
export function focusHeadingWhenDrawn(old: Element | null = null, doc: HeadingDoc = document as unknown as HeadingDoc, watch: (check: () => void) => () => void = observeBody): void {
  let stop = () => {};
  const done = () => {
    stop();
    for (const type of ENDS) doc.removeEventListener(type, done, true);
  };
  const check = () => {
    const active = doc.activeElement;
    if (active !== null && active !== doc.body) return done();
    const heading = doc.querySelector("h1");
    if (!heading || heading === old || !heading.isConnected) return;
    if (!heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
    heading.focus({ preventScroll: true });
    done();
  };
  for (const type of ENDS) doc.addEventListener(type, done, true);
  stop = watch(check);
}

const ENDS = ["pointerdown", "keydown", "focusin"] as const;

function observeBody(check: () => void): () => void {
  const observer = new MutationObserver(check);
  observer.observe(document.body, { childList: true, subtree: true });
  const timer = setTimeout(() => observer.disconnect(), HEADING_WAIT_MS);
  queueMicrotask(check);
  return () => {
    observer.disconnect();
    clearTimeout(timer);
  };
}

/**
 * Removes a secret from the address bar without a navigation. replaceState
 * rewrites the current history entry, so the secret does not stay in the
 * back stack either.
 */
export function replaceUrl(path: string): void {
  history.replaceState(null, "", path);
  notify();
}

/** The current path and hash, re-rendering on every change. */
export function useLocation(): { pathname: string; hash: string } {
  const href = useSyncExternalStore(subscribe, () => location.pathname + location.hash);
  const hashAt = href.indexOf("#");
  return hashAt === -1 ? { pathname: href, hash: "" } : { pathname: href.slice(0, hashAt), hash: href.slice(hashAt) };
}
