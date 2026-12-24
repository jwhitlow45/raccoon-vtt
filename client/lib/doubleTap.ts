import { PRESS_AGAIN_MS, SteeredPresses } from "./pressAgain.ts";

/**
 * The second half of a double tap, all over the page. The first tap opens a
 * sheet, closes one, turns to another page or lets a sheet at the screen's
 * foot grow, and the second lands on whatever stands there by then: a red
 * button nobody has read, or a creature on the map behind.
 *
 * So the second tap is refused where the spot under the first one changed
 * hands, unless it lands on the control the first pressed or on one that
 * stood under the second tap's own spot all along. A refused press reaches
 * nothing on the page, so a control that acts as the finger comes down, as
 * the map does, never hears of it.
 *
 * It knows only what this finger or key pressed. A list that another device
 * changes, or whose rows change places under the keyboard's focus, has a
 * guard of its own besides (components/rowsInPlace.ts), and so has a control
 * that the same press turns on and off again.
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
const CONTROL = "button, a[href], label, summary, input, select, textarea, [role='button'], [role='tab'], [role='option'], [role='treeitem'], [role^='menuitem']";
const TEXT = "textarea, [contenteditable='true'], input:not([type='checkbox'], [type='radio'], [type='button'], [type='submit'], [type='range'])";

/** A thumb's second tap lands this close to its first: a button's height. */
const NEAR_PX = 44;

/** A mouse stays put in a double click. Its next click a little further on is aimed, such as at the first row of a menu it has just opened. */
const NEAR_MOUSE_PX = 8;

/** What this reads of an element, so a test can stand in for the browser. */
export type PressEl = {
  closest(selector: string): PressEl | null;
  querySelector(selector: string): unknown;
  contains(other: PressEl | null): boolean;
  matches(selector: string): boolean;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): Box;
  querySelectorAll(selector: string): Iterable<PressEl>;
  readonly isConnected: boolean;
};

type Box = { left: number; top: number; right: number; bottom: number };
type Spot = { x: number; y: number };

/** Where a press landed: the place around it, what that showed, and whether it asked something. */
type Under = { place: PressEl | null; shows: string | null; asks: boolean };

type Press = Under & {
  /** The spot, or null for a press by keys. */
  spot: Spot | null;
  /** The control pressed, or null on open ground. */
  control: PressEl | null;
  /** The controls that stood beside it within a finger's reach, and where. */
  beside: ReadonlyMap<PressEl, Box>;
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

/** How far a spot lies from a box: 0 inside it. */
const reach = (spot: Spot, box: Box) => Math.hypot(Math.max(box.left - spot.x, 0, spot.x - box.right), Math.max(box.top - spot.y, 0, spot.y - box.bottom));

/** The controls a second tap may land on because they stood there before the first. One the first spot lies in was under what the finger pressed, and nobody aimed at it. */
function besideOf(control: PressEl | null, place: PressEl | null, spot: Spot, page: PressEl): Map<PressEl, Box> {
  const beside = new Map<PressEl, Box>();
  if (control === null) return beside;
  for (const other of (place ?? page).querySelectorAll(CONTROL)) {
    if (other === control) continue;
    const box = other.getBoundingClientRect();
    const away = reach(spot, box);
    if (away > 0 && away <= NEAR_PX) beside.set(other, box);
  }
  return beside;
}

/**
 * Whether a second tap on `pressed`, made at `spot`, is no longer meant for
 * what stands there. `now` is what stands where the first landed.
 */
function changedHands(first: Press, now: PressEl | null, pressed: PressEl | null, spot: Spot): boolean {
  if (!samePlace(first, under(now))) return true;
  if (first.control === null || first.control.contains(now) || pressed === first.control) return false;
  // The control went or moved. The second tap is meant for what stood under itself before the first, and for nothing that came, moved or grew to there. Nor for bare ground, since a phone hands a tap that nearly meets a button on to it.
  const stood = pressed === null ? undefined : first.beside.get(pressed);
  return stood === undefined || reach(spot, stood) > 0;
}

type PointerLike = Event & { clientX: number; clientY: number; isPrimary: boolean; button: number; pointerType: string };
type KeyLike = Event & { key: string; repeat: boolean; isComposing: boolean };

/** Starts the guard for the page. `elementAt` is what stands at a spot now. */
export function refuseDoubleTaps(host: EventTarget = window, elementAt: (x: number, y: number) => PressEl | null = (x, y) => document.elementFromPoint(x, y) as PressEl | null, page = document.body as unknown as PressEl): void {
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
    const control = target?.closest(CONTROL) ?? null;
    const near = e.pointerType === "mouse" ? NEAR_MOUSE_PX : NEAR_PX;
    refusing = !always(target) && soon(e.timeStamp) && last!.spot !== null && Math.hypot(x - last!.spot.x, y - last!.spot.y) <= near && changedHands(last!, elementAt(last!.spot.x, last!.spot.y), control, { x, y });
    if (refusing) return refuse(e);
    const here = under(target);
    last = { ...here, spot: { x, y }, control, beside: besideOf(control, here.place, { x, y }, page), at: e.timeStamp };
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
    last = { ...here, spot: null, control, beside: new Map(), at: e.timeStamp };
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
