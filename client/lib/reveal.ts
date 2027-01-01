import { effectiveZoom, type ZoomedElement } from "../features/device/layout.ts";

/**
 * Bringing a control into view inside the box that scrolls it, before
 * focus moves there. The fight alerts column scrolls as a whole
 * (features/encounter/InitiativeStrip.tsx), and keeps its scroll position
 * while a sheet folds it. Focus moved with `preventScroll`, which every
 * caller uses so the page itself never jumps, left a card that had
 * scrolled out of the column focused but out of sight, and out of a
 * finger's reach.
 *
 * Only the nearest box that scrolls up and down moves: scrollIntoView
 * would also scroll any `overflow: hidden` ancestor that clips the
 * target, the room's own frame among them. Positions come from the
 * offset chain, in the box's own pixels, so the interface size's CSS zoom
 * needs no sums of its own.
 */

/** The parts of an element these read. The DOM's types in a test's fake elements. */
type Node = Omit<ZoomedElement, "getBoundingClientRect"> & {
  parentElement: Node | null;
  offsetParent: Node | null;
  offsetTop: number;
  offsetHeight: number;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  getBoundingClientRect(): { top: number; bottom: number; left: number; right: number; width: number };
  scrollTo?(options: { top: number; behavior: "smooth" | "auto" }): void;
  matches?(selector: string): boolean;
};

type StyleOf = (el: Node) => { overflowY: string; scrollPaddingTop: string; scrollPaddingBottom: string; getPropertyValue?(name: string): string };

const styleOf: StyleOf = (el) => getComputedStyle(el as unknown as Element);

/** The nearest ancestor that scrolls up and down and has more than it shows. */
export function scrollBox(el: HTMLElement | Node, style: StyleOf = styleOf): Node | null {
  for (let box = (el as Node).parentElement; box; box = box.parentElement) {
    const overflow = style(box).overflowY;
    if ((overflow === "auto" || overflow === "scroll") && box.scrollHeight > box.clientHeight) return box;
  }
  return null;
}

/** What a stuck quick band covers for the element that inherits it, in the panel's own px (globals.css, features/tokens/QuickBand.tsx). */
const QUICK_BAND = "--quick-band";

/**
 * How much of `box`'s top is covered for `target`, in the box's own px: its
 * scroll padding, and the quick band stuck above the target. Only what
 * stands below a band inherits its height, so a field in the band itself is
 * never read as hidden under it. The band stands in the panel's own scroll
 * area, so a list or a menu that scrolls inside the panel counts none.
 */
export function coveredTop(target: HTMLElement | Node, box: HTMLElement | Node, style: StyleOf = styleOf): number {
  const padding = parseFloat(style(box as Node).scrollPaddingTop) || 0;
  if ((box as Node).matches?.("[data-pane-body]") !== true) return padding;
  return padding + (parseFloat(style(target as Node).getPropertyValue?.(QUICK_BAND) ?? "") || 0);
}

/** Where `el` starts in `box`'s scrolled content, or null when `box` is not on its offset chain. */
function topIn(el: Node, box: Node): number | null {
  let top = 0;
  let node: Node | null = el;
  while (node && node !== box) {
    top += node.offsetTop;
    node = node.offsetParent;
  }
  return node === box ? top : null;
}

/**
 * Scrolls `el`'s scroll box just enough that `el` shows inside it, clear
 * of the box's scroll-padding and a stuck quick band (coveredTop): down to
 * its foot when it lies below, up to its head when it lies above or is
 * taller than the room.
 */
export function revealInScrollBox(el: Node, style: StyleOf = styleOf): void {
  const box = scrollBox(el, style);
  if (!box) return;
  const top = topIn(el, box);
  if (top === null) return;
  const padTop = coveredTop(el, box, style);
  const padBottom = parseFloat(style(box).scrollPaddingBottom) || 0;
  const viewTop = box.scrollTop + padTop;
  const viewBottom = box.scrollTop + box.clientHeight - padBottom;
  const bottom = top + el.offsetHeight;
  if (top < viewTop || bottom - top > viewBottom - viewTop) box.scrollTop = top - padTop;
  else if (bottom > viewBottom) box.scrollTop = bottom - box.clientHeight + padBottom;
}

/**
 * Scrolls `el`'s scroll box so that `el` starts `margin` px below the box's
 * head, as far as the box goes, and moves nothing else: a panel opened on
 * one of its sections. scrollIntoView would also scroll the sheet's own
 * frame when the box cannot go that far, taking the sheet's header out of
 * sight. The box need not be on `el`'s offset chain, so the distance comes
 * from the screen, divided by the interface size's zoom. The box's drawn
 * height over offsetHeight is no measure of that zoom: offsetHeight is
 * rounded to whole pixels, so a line 1,600 px away landed 1.5 px out
 * (D-261223-155).
 */
export function startInScrollBox(target: HTMLElement | Node, margin: number, smooth = false, style: StyleOf = styleOf): void {
  const el = target as Node;
  const box = scrollBox(el, style);
  if (!box) return;
  const b = box.getBoundingClientRect();
  const zoom = effectiveZoom(box, b.width);
  const wanted = box.scrollTop + (el.getBoundingClientRect().top - b.top) / zoom - margin;
  const top = Math.max(0, Math.min(wanted, box.scrollHeight - box.clientHeight));
  if (box.scrollTo) box.scrollTo({ top, behavior: smooth ? "smooth" : "auto" });
  else box.scrollTop = top;
}

/**
 * Scrolls `el`'s scroll box just enough that `el` shows whole, clear of the
 * box's scroll-padding and a stuck quick band (coveredTop), as
 * scrollIntoView's "nearest" would, and moves nothing else. Unlike
 * revealInScrollBox it reads the screen, so it works where the box is not
 * on `el`'s offset chain, and divides out the interface size's zoom as
 * startInScrollBox does.
 */
export function nearInScrollBox(target: HTMLElement | Node, style: StyleOf = styleOf): void {
  const el = target as Node;
  const box = scrollBox(el, style);
  if (!box) return;
  const b = box.getBoundingClientRect();
  const zoom = effectiveZoom(box, b.width);
  const viewTop = b.top + coveredTop(el, box, style) * zoom;
  const viewBottom = b.top + (box.clientHeight - (parseFloat(style(box).scrollPaddingBottom) || 0)) * zoom;
  const r = el.getBoundingClientRect();
  let by = 0;
  if (r.top < viewTop || r.bottom - r.top > viewBottom - viewTop) by = r.top - viewTop;
  else if (r.bottom > viewBottom) by = r.bottom - viewBottom;
  if (by === 0) return;
  box.scrollTop = Math.max(0, Math.min(box.scrollTop + by / zoom, box.scrollHeight - box.clientHeight));
}

/** The least of what has opened that comes into view where all of it has no room, as a share of the room. */
const OPENED_SHARE = 0.5;

/**
 * Shows what has just opened under the control that opened it. `whole`
 * holds both, and `last` is what opened where `whole` goes on under it. The
 * scroll box goes down just far enough for its foot, where a step has its
 * button, so the control moves no more than it must, and stays in sight.
 * What is higher than the room can't show its foot, so it comes up to half
 * the room. The box stays where it is once that much is in sight.
 *
 * It says whether there is room for all of it.
 */
export function showOpened(whole: HTMLElement | Node, last: HTMLElement | Node = whole, style: StyleOf = styleOf): boolean {
  const el = whole as Node;
  const box = scrollBox(el, style);
  if (!box) return true;
  const b = box.getBoundingClientRect();
  const zoom = effectiveZoom(box, b.width);
  const viewTop = b.top + coveredTop(el, box, style) * zoom;
  const viewBottom = b.top + (box.clientHeight - (parseFloat(style(box).scrollPaddingBottom) || 0)) * zoom;
  const head = el.getBoundingClientRect().top;
  const end = last.getBoundingClientRect().bottom;
  const room = viewBottom - viewTop;
  const fits = end - head <= room;
  const foot = fits ? end : head + room * OPENED_SHARE;
  const by = Math.min(foot - viewBottom, head - viewTop);
  if (by > 0) box.scrollTop = Math.min(box.scrollTop + by / zoom, box.scrollHeight - box.clientHeight);
  return fits;
}

/** How far `el`'s foot lies below what its scroll box shows clear of the scroll-padding, on the screen. 0 where it shows or no box scrolls. */
export function belowScrollBox(target: HTMLElement | Node, style: StyleOf = styleOf): number {
  const el = target as Node;
  const box = scrollBox(el, style);
  if (!box) return 0;
  const b = box.getBoundingClientRect();
  const zoom = effectiveZoom(box, b.width);
  const viewBottom = b.top + (box.clientHeight - (parseFloat(style(box).scrollPaddingBottom) || 0)) * zoom;
  return Math.max(0, el.getBoundingClientRect().bottom - viewBottom);
}

/** Scrolls `el`'s scroll box by a distance on the screen, and gives what takes that back where nothing else has scrolled it since. */
export function shiftScrollBox(target: HTMLElement | Node, by: number, style: StyleOf = styleOf): () => void {
  const box = scrollBox(target, style);
  if (!box) return () => {};
  const from = box.scrollTop;
  box.scrollTop = from + by / effectiveZoom(box, box.getBoundingClientRect().width);
  const to = box.scrollTop;
  return () => {
    // What had been added may be gone by now, and the box with less to scroll stopped short of `to` by itself.
    if (Math.abs(box.scrollTop - Math.min(to, box.scrollHeight - box.clientHeight)) <= 1) box.scrollTop = from;
  };
}

/** Whether some of `el` shows inside its scroll box, or it has none. */
export function visibleInScrollBox(target: HTMLElement | Node, style: StyleOf = styleOf): boolean {
  const el = target as Node;
  const box = scrollBox(el, style);
  if (!box) return true;
  const r = el.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  return r.bottom > b.top && r.top < b.bottom;
}

/**
 * Whether a person can read `el` where its scroll box stands: all of it
 * shows, or as much as fills half the box, for what is higher than that. A
 * few px of it at the box's edge tell nobody anything.
 */
export function readableInScrollBox(target: HTMLElement | Node, style: StyleOf = styleOf): boolean {
  const el = target as Node;
  const box = scrollBox(el, style);
  if (!box) return true;
  const b = box.getBoundingClientRect();
  const zoom = effectiveZoom(box, b.width);
  const viewTop = b.top + coveredTop(el, box, style) * zoom;
  const viewBottom = b.top + (box.clientHeight - (parseFloat(style(box).scrollPaddingBottom) || 0)) * zoom;
  const r = el.getBoundingClientRect();
  const shows = Math.min(r.bottom, viewBottom) - Math.max(r.top, viewTop);
  return shows >= Math.min(r.bottom - r.top, (viewBottom - viewTop) / 2) - 1;
}

/**
 * Brings `el` into view in its scroll box, then focuses it without moving
 * anything else. True when focus landed on it and it shows.
 */
export function revealAndFocus(el: HTMLElement | null | undefined): boolean {
  if (!el) return false;
  const node = el as unknown as Node;
  revealInScrollBox(node);
  if (!visibleInScrollBox(node)) return false;
  el.focus({ preventScroll: true });
  return el.ownerDocument.activeElement === el;
}
