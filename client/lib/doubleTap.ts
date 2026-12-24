import { PRESS_AGAIN_MS, SteeredPresses } from "./pressAgain.ts";

/**
 * The second half of a double tap, all over the page. The first tap opens a
 * sheet, closes one, turns to another page or lets a sheet at the screen's
 * foot grow, and the second lands on whatever stands there by then: a red
 * button nobody has read, or a creature on the map behind.
 *
 * So the second tap is refused where the spot under the first one changed
 * hands. A list whose rows change places among themselves has a guard of its
 * own (components/rowsInPlace.ts), since only it can tell them apart. A
 * refused press reaches nothing on the page, so a control that acts as the
 * finger comes down, as the map does, never hears of it.
 */

/** Names what a place shows, for one that shows something else without going away: a dialog's step or a panel's page. */
export const SHOWS_ATTR = "data-shows";

/** Marks a question while it stands in a place, such as "Discard changes?", which the same buttons then answer. */
export const ASKS = { "data-asks": "" } as const;

/** Marks what lies under everything else, the map. A tap that lands on it because something went is refused, while keys there belong to the page. */
export const GROUND = { "data-press-ground": "" } as const;

/** Marks what no press is ever refused on, such as the X-card. */
export const ALWAYS_PRESSED = { "data-press-always": "" } as const;

const PLACE = `dialog, [popover], [${SHOWS_ATTR}], [data-press-ground]`;
const CONTROL = "button, a[href], label, summary, input, select, textarea, [role='button'], [role='tab'], [role='option'], [role^='menuitem']";
const TEXT = "textarea, [contenteditable='true'], input:not([type='checkbox'], [type='radio'], [type='button'], [type='submit'], [type='range'])";

/** A thumb's second tap lands this close to its first: a button's height. */
const NEAR_PX = 44;

/** What this reads of an element, so a test can stand in for the browser. */
export type PressEl = {
  closest(selector: string): PressEl | null;
  querySelector(selector: string): unknown;
  contains(other: PressEl | null): boolean;
  matches(selector: string): boolean;
  getAttribute(name: string): string | null;
  readonly isConnected: boolean;
};

/** Where a press landed: the place around it, what that showed, and whether it asked something. */
type Under = { place: PressEl | null; shows: string | null; asks: boolean };

type Press = Under & {
  /** The spot, or null for a press by keys. */
  spot: { x: number; y: number } | null;
  /** The control pressed, or null on open ground. */
  control: PressEl | null;
  /** When it was let go. */
  at: number;
};

function under(el: PressEl | null): Under {
  const place = el?.closest(PLACE) ?? null;
  return { place, shows: place?.getAttribute(SHOWS_ATTR) ?? null, asks: (place?.querySelector("[data-asks]") ?? null) !== null };
}

/** The map is no place for keys: they act on the control that has the focus, or on the whole page. */
function underKeys(u: Under): Under {
  return u.place?.matches("[data-press-ground]") ? { place: null, shows: null, asks: false } : u;
}

const samePlace = (a: Under, b: Under) => a.place === b.place && a.shows === b.shows && a.asks === b.asks;

/** Whether the spot a press landed on belongs to something else by now: another place, or what came where its control stood before that moved. */
export function changedHands(press: Under & { control: PressEl | null }, now: PressEl | null): boolean {
  if (!samePlace(press, under(now))) return true;
  // A control that is gone for good says nothing: a chip taken off a row brings up the next on purpose.
  return press.control !== null && press.control.isConnected && !press.control.contains(now);
}

type PointerLike = Event & { clientX: number; clientY: number; isPrimary: boolean; button: number };
type KeyLike = Event & { key: string; repeat: boolean; isComposing: boolean };

/** Starts the guard for the page. `elementAt` is what stands at a spot now. */
export function refuseDoubleTaps(host: EventTarget = window, elementAt: (x: number, y: number) => PressEl | null = (x, y) => document.elementFromPoint(x, y) as PressEl | null): void {
  const presses = new SteeredPresses();
  let last: Press | null = null;
  /** Set while a refused finger's or mouse's press is still sending its events. */
  let refusing = false;
  let refusedClickAt = Number.NEGATIVE_INFINITY;
  let refusedKey: string | null = null;

  const soon = (at: number): boolean => last !== null && at - last.at < PRESS_AGAIN_MS;
  const always = (el: PressEl | null): boolean => el?.closest("[data-press-always]") != null;
  // At the window first, and nothing else at the window either: a popover there would close on the press.
  const on = (type: string, listener: (e: Event) => void) => host.addEventListener(type, listener, { capture: true, passive: false });
  const refuse = (e: Event) => {
    e.stopImmediatePropagation();
    // Keeps a field behind from taking the focus and raising the keyboard, and a checkbox from turning.
    if (e.cancelable) e.preventDefault();
  };

  on("pointerdown", (event) => {
    const e = event as PointerLike;
    if (!e.isPrimary || e.button !== 0) return;
    const target = e.target as PressEl | null;
    const { clientX: x, clientY: y } = e;
    presses.press(1);
    refusing = !always(target) && soon(e.timeStamp) && last!.spot !== null && Math.hypot(x - last!.spot.x, y - last!.spot.y) <= NEAR_PX && changedHands(last!, elementAt(last!.spot.x, last!.spot.y));
    if (refusing) return refuse(e);
    last = { ...under(target), spot: { x, y }, control: target?.closest(CONTROL) ?? null, at: e.timeStamp };
  });
  on("pointerup", (event) => {
    const e = event as PointerLike;
    if (!e.isPrimary) return;
    if (refusing) return refuse(e);
    if (last === null || last.spot === null) return;
    // A drag is no tap.
    if (Math.hypot(e.clientX - last.spot.x, e.clientY - last.spot.y) > NEAR_PX) last = null;
    else last.at = e.timeStamp;
  });
  on("pointercancel", (event) => {
    if (!(event as PointerLike).isPrimary) return;
    // The browser took the finger to scroll, and sends no click.
    if (refusing) refuse(event);
    else if (last?.spot) last = null;
    refusing = false;
  });
  for (const type of ["mousedown", "mouseup"]) {
    on(type, (e) => {
      if (refusing) refuse(e);
    });
  }
  // Not prevented: the finger may be starting to scroll.
  for (const type of ["touchstart", "touchend"]) {
    on(type, (e) => {
      if (refusing) e.stopImmediatePropagation();
    });
  }
  on("click", (e) => {
    // A click by a key, a screen reader or the page's own code comes with no finger.
    if (!refusing || (e as UIEvent).detail === 0) return;
    refuse(e);
    refusing = false;
    refusedClickAt = e.timeStamp;
  });
  on("dblclick", (e) => {
    if (e.timeStamp - refusedClickAt < 50) refuse(e);
  });

  on("keydown", (event) => {
    const e = event as KeyLike;
    presses.key(e.key);
    // A held Enter's repeats are kept from pressing in lib/heldKey.ts.
    if ((e.key !== "Enter" && e.key !== " ") || e.repeat || e.isComposing) return;
    const target = e.target as PressEl | null;
    // The page itself as the target, or a field a word is typed in.
    if (typeof target?.closest !== "function" || (e.key === " " && target.matches(TEXT)) || target.matches("textarea")) return;
    const here = underKeys(under(target));
    const steered = presses.press(0);
    const control = target.closest(CONTROL);
    if (!steered && control !== null && !always(target) && soon(e.timeStamp) && !samePlace(underKeys(last!), here)) {
      refusedKey = e.key;
      return refuse(e);
    }
    last = { ...here, spot: null, control, at: e.timeStamp };
  });
  on("keyup", (event) => {
    const e = event as KeyLike;
    if (refusedKey === e.key) {
      refusedKey = null;
      // Some browsers click as Space comes up, whatever became of its keydown.
      return refuse(e);
    }
    if (last !== null && last.spot === null && (e.key === "Enter" || e.key === " ")) last.at = e.timeStamp;
  });
}
