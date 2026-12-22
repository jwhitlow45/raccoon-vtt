import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * The opener of a layer (a sheet, a dialog, the token window, a map pane):
 * the control that asked for it, kept so focus can go back to it when the
 * layer closes (docs/design focus contract 1.1 and 1.2). Panel subpages
 * use the same record for Back (features/panels.ts useSubpageFocus).
 *
 * A control is kept as a description that finds it again after its page
 * mounted anew: its element, the `data-opener` or `data-tool` mark it or
 * its row carries, and else its tag, its name and its place among the
 * controls with that same tag and name. `top` is how far `body` was
 * scrolled when it was pressed, read then, since by the time a subpage
 * mounts in the same scrolling body the browser has already cut the offset
 * down to the subpage's height.
 */
export type Opener = { el: HTMLElement; id: string | null; tag: string; name: string; index: number; top: number };

/** What a press counts as: the control it hit, never the card or the map around it. */
export const OPENER_CONTROL = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"]';

const FOCUSABLE = 'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
const MARKS = "[data-opener], [data-tool]";

function nameOf(el: HTMLElement): string {
  return (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
}

function sameNamed(body: HTMLElement, tag: string, name: string): HTMLElement[] {
  return [...body.querySelectorAll<HTMLElement>(tag)].filter((el) => nameOf(el) === name);
}

function markOf(el: Element): string | null {
  const id = el.getAttribute("data-opener");
  return id !== null ? id : `tool:${el.getAttribute("data-tool") ?? ""}`;
}

/** The description of `el`, as `body` holds it now. */
export function openerOf(body: HTMLElement, el: HTMLElement): Opener {
  const marked = el.closest(MARKS);
  const tag = el.tagName.toLowerCase();
  const name = nameOf(el);
  return { el, id: marked && body.contains(marked) ? markOf(marked) : null, tag, name, index: sameNamed(body, tag, name).indexOf(el), top: body.scrollTop };
}

/**
 * The opener in `body` now, or null. In order: the same element if it is
 * still there; the control marked alike, which finds a row that moved and
 * finds nothing for one that was removed; else the control with the same
 * tag and name at the same place among its namesakes, so the second of two
 * rows named "Notes" comes back to the second.
 */
export function findOpener(body: HTMLElement | null, opener: Opener | null): HTMLElement | null {
  if (!body || !opener) return null;
  if (opener.el.isConnected && body.contains(opener.el)) return opener.el;
  if (opener.id !== null) return markedControl(body, opener.id);
  return sameNamed(body, opener.tag, opener.name)[opener.index] ?? null;
}

/**
 * The control marked with this id (`data-opener`, or `tool:` and a
 * `data-tool` name), or inside what is marked, or null when nothing is. A
 * marked element that takes focus from script alone (`tabindex="-1"`) is
 * one too, such as an empty list's line.
 */
export function markedControl(body: HTMLElement, id: string): HTMLElement | null {
  const marked = [...body.querySelectorAll<HTMLElement>(MARKS)].find((el) => markOf(el) === id);
  if (!marked) return null;
  return marked.matches(`${FOCUSABLE}, [tabindex="-1"]`) ? marked : marked.querySelector<HTMLElement>(FOCUSABLE);
}

type RecordDoc = {
  body: HTMLElement | null;
  activeElement: Element | null;
  addEventListener(type: "focusin" | "click", listener: (e: Event) => void, capture: boolean): void;
  removeEventListener(type: "focusin" | "click", listener: (e: Event) => void, capture: boolean): void;
};

/**
 * The page-wide record a layer reads as it opens (contract 1.1). It keeps
 * two things, from capture listeners that hear them before any handler
 * acts:
 *
 * - The control a click pressed, for the click's own task only: Safari,
 *   VoiceOver included, does not focus a pressed button, so focus alone
 *   would leave an iPhone's layers with no opener. A layer opened by that
 *   click reads it, since React commits a discrete event before the next
 *   task. One opened later, by a key or a map tap, never does: a lasting
 *   record made a long-gone Fit the token window's opener. A press on no
 *   control and any later focus clear it.
 * - What had focus last, described, for a layer that opens in the same
 *   commit that removes it (a tile of the Panels list that becomes the
 *   panel): focus fell to the page, and only the record remembers.
 */
export type OpenerRecord = {
  /** The opener now: the press of this task, else what has focus, else what had it and was removed. */
  read(): Opener | null;
  dispose(): void;
};

export function createOpenerRecord(doc: RecordDoc, schedule: (run: () => void) => void): OpenerRecord {
  let pressed: Opener | null = null;
  let focused: Opener | null = null;
  const describe = (el: HTMLElement): Opener => (doc.body ? openerOf(doc.body, el) : { el, id: null, tag: el.tagName.toLowerCase(), name: nameOf(el), index: -1, top: 0 });
  const onFocusIn = (e: Event) => {
    pressed = null;
    const target = e.target as HTMLElement | null;
    focused = target && target !== doc.body && typeof target.closest === "function" ? describe(target) : null;
  };
  const onClick = (e: Event) => {
    const target = e.target as Element | null;
    const control = target && typeof target.closest === "function" ? target.closest<HTMLElement>(OPENER_CONTROL) : null;
    const press = control ? describe(control) : null;
    pressed = press;
    if (press) schedule(() => (pressed === press ? (pressed = null) : undefined));
  };
  doc.addEventListener("focusin", onFocusIn, true);
  doc.addEventListener("click", onClick, true);
  return {
    read() {
      if (pressed) return pressed;
      const active = doc.activeElement as HTMLElement | null;
      if (active && active !== doc.body) return focused?.el === active ? focused : describe(active);
      return focused && !focused.el.isConnected ? focused : null;
    },
    dispose() {
      doc.removeEventListener("focusin", onFocusIn, true);
      doc.removeEventListener("click", onClick, true);
    },
  };
}

let pageRecord: OpenerRecord | null = null;

/** The opener for a layer opening now, from the page's one record, which starts with the first read. */
export function openerNow(): Opener | null {
  if (typeof document === "undefined") return null;
  pageRecord ??= createOpenerRecord(document as unknown as RecordDoc, (run) => setTimeout(run, 0));
  return pageRecord.read();
}

/** Starts the page's record before anything opens, so the first layer's press is heard. */
export function useOpenerRecord(): void {
  useLayoutEffect(() => void openerNow(), []);
}

/** Each open layer's opener, by the layer's root, for the chain below. */
const layerOpeners = new WeakMap<Element, Opener>();

/** Keeps `layer`'s opener while it is open, for a layer opened from inside it that outlives it. Returns the function that forgets it. */
export function rememberLayerOpener(layer: Element, opener: Opener | null): () => void {
  if (opener) layerOpeners.set(layer, opener);
  return () => {
    if (layerOpeners.get(layer) === opener) layerOpeners.delete(layer);
  };
}

type Node0 = { isConnected: boolean; parentElement: Node0 | null };

/**
 * The opener to go back to, followed back through layers that closed
 * (contract 1.1): an opener inside a layer that is gone, such as a result
 * in the search sheet that landed on a panel, stands for that layer's own
 * opener, the search button. An opener that is gone from a layer that
 * stays is kept, for findOpener to find it again by its description.
 */
export function openerChain<T extends Opener>(opener: T | null, openers: { get(layer: unknown): T | undefined } = layerOpeners as never): T | null {
  const seen = new Set<T>();
  let at = opener;
  while (at && !seen.has(at)) {
    seen.add(at);
    if (at.el.isConnected) return at;
    let layer: Node0 | null = at.el as unknown as Node0;
    let from: T | undefined;
    for (; layer; layer = layer.parentElement) {
      from = openers.get(layer);
      if (from) break;
    }
    if (!layer || !from || layer.isConnected) return at;
    at = from;
  }
  return at;
}

/** Whether focus put on `el` now would land: on the page, drawn, not hidden and not inert. */
export function canFocus(el: Element | null | undefined): el is HTMLElement {
  return el instanceof HTMLElement && el.isConnected && el.getClientRects().length > 0 && el.closest("[hidden], [inert]") === null;
}

/**
 * The element a `data-focus-home` mark names: the marked element itself
 * for an empty value, else the element with that id (contract 1.5).
 */
export function homeOf(marked: Element): HTMLElement | null {
  const id = marked.getAttribute("data-focus-home");
  if (id === null) return null;
  return id === "" ? (marked as HTMLElement) : marked.ownerDocument.getElementById(id);
}

/** The nearest home of `from` that can take focus now, or null. */
export function nearestHome(from: Element | null): HTMLElement | null {
  for (let at = from?.closest("[data-focus-home]") ?? null; at; at = at.parentElement?.closest("[data-focus-home]") ?? null) {
    const home = homeOf(at);
    if (canFocus(home)) return home;
  }
  return null;
}

/** The open modal dialog that holds `from`, else the one that holds focus, else the last open one, or null. */
function innermostModal(from: Element | null): HTMLElement | null {
  const modals = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].filter((d) => {
    try {
      return d.matches(":modal");
    } catch {
      return d.getAttribute("aria-modal") === "true";
    }
  });
  if (modals.length === 0) return null;
  const holding = (el: Element | null) => (el ? modals.filter((d) => d.contains(el)).at(-1) : undefined);
  return holding(from?.isConnected ? from : null) ?? holding(document.activeElement) ?? modals.at(-1) ?? null;
}

/**
 * The page home (contract 1.2 step 6): in a room the map's focus target,
 * named "Map" (`data-focus-page`), elsewhere the page's `<h1>`, both within
 * the innermost open modal, whose own page home it is, so "view as a
 * player" keeps focus on its own map. A modal with neither keeps focus on
 * itself.
 */
export function pageHome(from: Element | null = null): HTMLElement | null {
  const modal = innermostModal(from);
  const scope: ParentNode = modal ?? document;
  const found = [...scope.querySelectorAll<HTMLElement>("[data-focus-page], h1")].sort((a, b) => Number(b.hasAttribute("data-focus-page")) - Number(a.hasAttribute("data-focus-page")));
  return found.find((el) => canFocus(el) && (modal !== null || el.closest("dialog") === null)) ?? modal;
}

/**
 * Where focus goes when a layer closes (contract 1.2 steps 3, 5 and 6): its
 * opener, followed back and found again, else the home the opener sat in,
 * else the page home. `scope` is where to look for the opener again.
 */
export function returnTarget(opener: Opener | null, home: Element | null, scope: HTMLElement | null = document.body): HTMLElement | null {
  const chained = openerChain(opener);
  const found = findOpener(scope, chained);
  if (canFocus(found)) return found;
  const fromHome = home?.isConnected ? (homeOf(home) ?? null) : null;
  if (canFocus(fromHome)) return fromHome;
  return pageHome(chained?.el ?? null);
}

/** Focuses `el` where it is, without scrolling the page under it. Returns whether focus landed. */
export function focusThere(el: HTMLElement | null): boolean {
  if (!el) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

function lost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body;
}

/**
 * Return on close for a layer that unmounts as it closes, the token window
 * and the map panes (contract 1.2, D-261222-092). The opener is read as
 * the layer is first drawn, before a field inside takes focus. When the
 * layer unmounts with focus inside it, or focus falls to the page in that
 * commit, focus goes to the opener, found again, else its home, else the
 * page home, once the commit is done, so a target that the same commit
 * draws can take it. Every way of closing gets this, a Close button, Escape
 * and a selection let go of on the map alike.
 *
 * `active` false stands the hook aside while the layer stays mounted but
 * hidden, and turning it true reads a new opener.
 */
export function useReturnOnClose(root: RefObject<HTMLElement | null>, active = true): void {
  const [first] = useState(() => (active ? openerNow() : null));
  useLayoutEffect(() => {
    if (!active) return;
    const el = root.current;
    const opener = first && el?.contains(first.el) !== true ? first : openerNow();
    const own = opener && el?.contains(opener.el) ? null : opener;
    const home = own?.el.closest("[data-focus-home]") ?? null;
    const forget = el ? rememberLayerOpener(el, own) : () => {};
    return () => {
      const was = root.current ?? el;
      const inside = was?.contains(document.activeElement) ?? false;
      forget();
      if (!inside && !lost()) return;
      queueMicrotask(() => {
        // Something else took focus in the same commit, such as a sheet the close opened.
        if (!lost() && !(was?.contains(document.activeElement) ?? false)) return;
        focusThere(returnTarget(own, home));
      });
    };
  }, [root, active, first]);
}
