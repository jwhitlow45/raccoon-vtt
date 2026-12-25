import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { isMapTarget } from "../components/popoverRules.ts";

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
 * down to the subpage's height. `home` is the nearest `data-focus-home`
 * around it then, for when it is gone (contract 1.2 step 5).
 */
export type Opener = { el: HTMLElement; id: string | null; tag: string; name: string; index: number; top: number; home: Element | null };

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
  const home = el.closest("[data-focus-home]");
  return { el, id: marked && body.contains(marked) ? markOf(marked) : null, tag, name, index: sameNamed(body, tag, name).indexOf(el), top: body.scrollTop, home };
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

type RecordEvent = "focusin" | "click" | "pointerdown";
type RecordDoc = {
  body: HTMLElement | null;
  activeElement: Element | null;
  addEventListener(type: RecordEvent, listener: (e: Event) => void, capture: boolean): void;
  removeEventListener(type: RecordEvent, listener: (e: Event) => void, capture: boolean): void;
};

/**
 * The page-wide record a layer reads as it opens (contract 1.1). It keeps
 * three things, from capture listeners that hear them before any handler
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
 * - Whether the last press was on the map (D-261222-731). Focus is on the
 *   page then because the viewer went to the map, so a layer that closes
 *   gives focus to the page home and Space holds the map. Focus on the
 *   page alone does not say so, since Safari leaves it there after a tap
 *   on a button. Read at the pointer's down, because the map lets go of a
 *   token, and its window closes, before the click arrives. A press
 *   elsewhere and focus landing anywhere but the page home end it. A key
 *   does not: one that moves focus is heard as it lands, and one that moves
 *   none, such as an arrow that moves the token, leaves the viewer on the
 *   map.
 */
export type OpenerRecord = {
  /** The opener now: the press of this task, else what has focus, else what had it and was removed. */
  read(): Opener | null;
  /** Whether the last press was on the map, with no press elsewhere and no focus landed since. */
  onMap(): boolean;
  /** Notes whether the last press was on the map, and gives back a call that says so again. */
  holdMapPress(): () => void;
  dispose(): void;
};

export function createOpenerRecord(doc: RecordDoc, schedule: (run: () => void) => void): OpenerRecord {
  let pressed: Opener | null = null;
  let focused: Opener | null = null;
  let onMap = false;
  const describe = (el: HTMLElement): Opener => (doc.body ? openerOf(doc.body, el) : { el, id: null, tag: el.tagName.toLowerCase(), name: nameOf(el), index: -1, top: 0, home: null });
  const onFocusIn = (e: Event) => {
    pressed = null;
    const target = e.target as HTMLElement | null;
    focused = target && target !== doc.body && typeof target.closest === "function" ? describe(target) : null;
    if (focused && !target?.hasAttribute("data-focus-page")) onMap = false;
  };
  const onPointerDown = (e: Event) => {
    onMap = isMapTarget(e.target);
  };
  const onClick = (e: Event) => {
    const target = e.target as Element | null;
    const control = target && typeof target.closest === "function" ? target.closest<HTMLElement>(OPENER_CONTROL) : null;
    const press = control ? describe(control) : null;
    pressed = press;
    // A screen reader's press may send a click alone, with no pointer down before it.
    if (press) onMap = false;
    if (press) schedule(() => (pressed === press ? (pressed = null) : undefined));
  };
  doc.addEventListener("focusin", onFocusIn, true);
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("pointerdown", onPointerDown, true);
  return {
    read() {
      if (pressed) return pressed;
      const active = doc.activeElement as HTMLElement | null;
      if (active && active !== doc.body) return focused?.el === active ? focused : describe(active);
      return focused && !focused.el.isConnected ? focused : null;
    },
    onMap: () => onMap,
    holdMapPress() {
      const held = onMap;
      return () => {
        if (held) onMap = true;
      };
    },
    dispose() {
      doc.removeEventListener("focusin", onFocusIn, true);
      doc.removeEventListener("click", onClick, true);
      doc.removeEventListener("pointerdown", onPointerDown, true);
    },
  };
}

let pageRecord: OpenerRecord | null = null;

/** The opener for a layer opening now, from the page's one record, which starts with the first read. */
export function openerNow(): Opener | null {
  // No page to listen on: a server render, or a unit test's stand-in document.
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return null;
  pageRecord ??= createOpenerRecord(document as unknown as RecordDoc, (run) => setTimeout(run, 0));
  return pageRecord.read();
}

/** Whether focus is on the page because the last press was on the map, where a closing layer gives focus to the page home and not to its opener (D-261222-731). */
export function wentToMap(): boolean {
  return focusLost() && (pageRecord?.onMap() ?? false);
}

/**
 * For a script that takes focus from the page and gives it back, such as
 * a digit's HP change: called before it takes focus, it gives back a call
 * for once focus is on the page again. The viewer never left the map, but
 * the focus that landed in between ended the mark `wentToMap` reads.
 */
export function holdMapPress(): () => void {
  return pageRecord?.holdMapPress() ?? (() => {});
}

/** Starts the page's record before anything opens, so the first layer's press is heard. */
export function useOpenerRecord(): void {
  useLayoutEffect(() => void openerNow(), []);
}

/**
 * Each layer's opener, by the layer's root, for the chain below: null for
 * a layer opened with nothing focused or pressed, such as by Ctrl+K. Kept
 * past the layer's close, since the chain is followed once the layer that
 * outlived it closes, and a WeakMap lets a layer gone from the page go.
 */
const layerOpeners = new WeakMap<Element, Opener | null>();

/** Keeps `layer`'s opener, for a layer opened from inside it that outlives it. */
export function rememberLayerOpener(layer: Element, opener: Opener | null): void {
  layerOpeners.set(layer, opener);
}

/**
 * Keeps what opened a layer whose own return is decided elsewhere, a
 * panel's sheet (Room's useDockFocus), for a layer opened from inside it
 * that outlives it, such as a door's pop-up from an Outliner row. Read in
 * its first render, before the sheet takes focus.
 */
export function useLayerOpener(root: RefObject<HTMLElement | null>): void {
  const [opener] = useState(openerNow);
  useLayoutEffect(() => {
    if (root.current) rememberLayerOpener(root.current, opener);
  }, [root, opener]);
}

type Node0 = { isConnected: boolean; parentElement: Node0 | null };

/**
 * The opener to go back to, followed back through layers that closed
 * (contract 1.1): an opener inside a layer that is gone, such as a result
 * in the search sheet that landed on a panel, stands for that layer's own
 * opener, the search button. An opener that is gone from a layer that
 * stays is kept, for findOpener to find it again by its description.
 */
export function openerChain<T extends Opener>(opener: T | null, openers: { has(layer: never): boolean; get(layer: never): T | null | undefined } = layerOpeners as never): T | null {
  const seen = new Set<T>();
  let at = opener;
  while (at && !seen.has(at)) {
    seen.add(at);
    if (at.el.isConnected) return at;
    let layer: Node0 | null = at.el as unknown as Node0;
    while (layer && !openers.has(layer as never)) layer = layer.parentElement;
    if (!layer || layer.isConnected) return at;
    // A closed layer that had no opener, a search opened by Ctrl+K, leaves none: a namesake of its field is no opener.
    at = openers.get(layer as never) ?? null;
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
 * else the page home. An opener that is off by now, as "Long Rest for the
 * party" is with nobody left to rest, takes no focus and counts as gone.
 * `scope` is where to look for the opener again.
 */
export function returnTarget(opener: Opener | null, scope: HTMLElement | null = document.body): HTMLElement | null {
  const chained = openerChain(opener);
  const found = findOpener(scope, chained);
  if (canFocus(found) && (found as HTMLButtonElement).disabled !== true) return found;
  const home = chained?.home;
  const fromHome = home?.isConnected ? homeOf(home) : null;
  if (canFocus(fromHome)) return fromHome;
  return pageHome(chained?.el.isConnected ? chained.el : null);
}

/** Focuses `el` where it is, without scrolling the page under it. Returns whether focus landed. */
export function focusThere(el: HTMLElement | null): boolean {
  if (!el) return false;
  // A heading outside the room, the page home there, may take no focus of its own.
  if (el.tagName === "H1" && !el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

/**
 * Focuses `el` now, and once more in the next task where focus is not on it
 * by then. For what a pick in a sheet over the whole screen shows on the
 * map: while that sheet is closing, everything outside it is inert and
 * takes no focus, and the page then sends focus to what opened the sheet.
 *
 * `over` runs after the second try, landed or not. An `el` that left the
 * page before it gets neither, so a request for focus waits for the next
 * one drawn.
 */
export function focusTwice(el: HTMLElement | null, over?: () => void): void {
  focusThere(el);
  setTimeout(() => {
    if (!el?.isConnected) return;
    if (document.activeElement !== el) focusThere(el);
    over?.();
  }, 0);
}

/** Whether the focus is on nothing but the page. */
export function focusLost(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body;
}

/**
 * Return on close for a layer that unmounts as it closes, the token window
 * and the map panes (contract 1.2, D-261222-092). The opener is read as
 * the layer is first drawn, before a field inside takes focus. When the
 * layer unmounts with focus inside it or on the page, focus goes to the
 * opener, found again, else its home, else the page home, once the commit
 * is done, so a target that the same commit draws can take it. Every way of closing gets this, a Close button, Escape
 * and a selection let go of on the map alike. After a press on the map
 * focus goes to the page home whatever the opener, so Space holds the map
 * and never presses the row that opened the window (`wentToMap`).
 *
 * - `active` false, or `given` false, stands the hook aside while the
 *   layer draws nothing, and turning it true reads a new opener.
 * - `successor` names a layer that takes this one's place in the same
 *   commit, such as the token window of the next token selected, which
 *   then takes the focus that was inside this one.
 *
 * Returns what a layer already open calls when a control sends focus into
 * it again, before focus moves: that control is its opener from then on.
 */
export function useReturnOnClose(root: RefObject<HTMLElement | null>, given: boolean | { active?: boolean; successor?: () => HTMLElement | null } = {}): () => void {
  const options = typeof given === "boolean" ? { active: given } : given;
  const active = options.active ?? true;
  const successor = useRef(options.successor);
  successor.current = options.successor;
  const [first] = useState(() => (active ? openerNow() : null));
  const firstUsed = useRef(false);
  const own = useRef<Opener | null>(null);
  useLayoutEffect(() => {
    const el = root.current;
    if (!active || !el) return;
    // The first render's reading counts once: a layer shown again later has a new opener.
    const early = firstUsed.current ? null : first;
    firstUsed.current = true;
    const opener = early && !el.contains(early.el) ? early : openerNow();
    own.current = opener && el.contains(opener.el) ? null : opener;
    rememberLayerOpener(el, own.current);
    return () => {
      const back = own.current;
      // Focus elsewhere, on a control the viewer chose, stays there. Focus on the page, which a tap on the map leaves, never does (contract 1.2).
      const inside = el.contains(document.activeElement);
      if (!inside && !focusLost()) return;
      queueMicrotask(() => {
        // Still on the page: React's development double mount, not a close.
        if (el.isConnected) return;
        // Something else took focus in the same commit, such as a sheet the close opened.
        if (!focusLost()) return;
        const next = successor.current?.();
        // One token's window giving way to another's is no close: focus that was inside goes on to the new one, and focus a tap left on the page stays there, where Space still holds the map.
        if (canFocus(next)) {
          if (inside) focusThere(next);
          return;
        }
        focusThere(wentToMap() ? pageHome() : returnTarget(back));
      });
    };
  }, [root, active, first]);
  return useCallback(() => {
    const el = root.current;
    const now = openerNow();
    if (!el || !now || el.contains(now.el)) return;
    own.current = now;
    rememberLayerOpener(el, now);
  }, [root]);
}
