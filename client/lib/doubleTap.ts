import { NEAR_PX, PRESS_AGAIN_MS, secondTapReach, STAYING_KEYS } from "./pressAgain.ts";

/**
 * The second half of a double tap, all over the page. The first tap opens a
 * sheet, closes one, turns to another page or lets a sheet at the screen's
 * foot grow, and the second lands on whatever stands there by then: a red
 * button nobody has read, or a creature on the map behind.
 *
 * So within half a second and a finger's width of the first, a tap counts
 * only on the control it pressed or on one that stood in that same spot
 * before it, with nothing over it. On open ground it counts where nothing
 * came, went or moved, and a little aside of a control that did where that
 * ground was in sight before. A refused press reaches nothing on the page,
 * so a control that acts as the finger comes down never hears of it.
 *
 * The map hears every press, since a pan or a pinch may start with one.
 * It asks `isEcho` whether that press's tap is meant for it.
 *
 * One tap may do it alone. The map acts as the finger lifts, and the browser
 * sends the mouse's events and the click only after that, to what stands
 * there by then: a button of the card that very tap has opened. Those count
 * for nothing where their press began on the map and something else came up.
 *
 * It knows only what this finger or key pressed. A list that another device
 * changes, or whose rows change places under the keyboard's focus, has a
 * guard of its own besides (components/rowsInPlace.ts), and so has a control
 * that the same press turns on and off again. A question that closes by
 * itself tells it where (`quietPlace`).
 */

/** Names what a place shows, for one that shows something else without going away: a dialog's step or a panel's page. */
export const SHOWS_ATTR = "data-shows";

/** Marks a question while it stands in a place, such as "Discard changes?", which the same buttons then answer. */
export const ASKS = { "data-asks": "" } as const;

/** Marks what lies under everything else, the map. It hears a tap that lands on it because something went, and does nothing with it (`isEcho`), while keys there belong to the page. */
export const GROUND = { "data-press-ground": "" } as const;

/** Marks what no press is ever refused on, such as the X-card. */
export const ALWAYS_PRESSED = { "data-press-always": "" } as const;

/** Whether an element is one that no press is ever refused on. */
export function isAlwaysPressed(el: Pick<PressEl, "closest"> | null): boolean {
  return el?.closest("[data-press-always]") != null;
}

const echoes = new WeakSet<Event>();

/** Whether a press on the map is the second half of a double tap that another control, or a creature, took the first of: the map may be dragged or pinched with it, and its tap means nothing. */
export function isEcho(pointerdown: Event): boolean {
  return echoes.has(pointerdown);
}

/** Marks a press on the map so, for the second tap on a creature (canvas/secondTap.ts). */
export function markEcho(pointerdown: Event): void {
  echoes.add(pointerdown);
}

/** A place on the screen that something left at `since`, and whether it had the focus. */
type Quiet = { box: Box; since: number; keys: boolean };
let quiets: Quiet[] = [];

/** Something the person has pressed or a key, what they set in a field, which a phone's own picker does with no press the page hears of, or the way back, which on Android may reach a dialog as its `cancel` alone, for the length of its own task. */
let press: object | null = null;

/** Counts all the page does until this task is over as the person's own doing. */
function ownTask(): void {
  const own = {};
  press = own;
  setTimeout(() => {
    if (press === own) press = null;
  }, 0);
}

/** Does what a press began and a timer finishes, such as closing the sheet that a swipe has slid out, as the person's own doing. */
export function asOwnPress(act: () => void): void {
  ownTask();
  act();
}

/** Whether the page is at work on what the person did just now, a press or a change to a field, so that what goes, goes by their hand. */
export function byOwnPress(): boolean {
  return press !== null;
}

/**
 * For what left the screen by itself, such as a question whose answer would
 * mean something else by now. A press already on its way to it would land on
 * what comes up in its place, so for half a second from `since` a press in
 * `box` counts for nothing, and one that began there before counts for
 * nothing when it is let go. A press anywhere else counts at once.
 *
 * `keys` is whether it had the focus, which has gone elsewhere by itself too.
 * Enter and Space then wait as long, or until another key steers them.
 */
export function quietPlace(box: Box, since: number, keys: boolean): void {
  quiets = [...quiets.filter((q) => since - q.since < PRESS_AGAIN_MS), { box, since, keys }];
}

const PLACE = `dialog, [popover], [${SHOWS_ATTR}], [data-press-ground]`;
const CONTROL = "button, a[href], label, summary, input, select, textarea, [role='button'], [role='tab'], [role='option'], [role='treeitem'], [role^='menuitem']";
const TEXT = "textarea, [contenteditable='true'], input:not([type='checkbox'], [type='radio'], [type='button'], [type='submit'], [type='range'])";

/** A mouse stays put in a double click. Its next click a little further on is aimed, such as at the first row of a menu it has just opened. */
export const NEAR_MOUSE_PX = 8;

/** On ground, a second tap further than this from the first is no slip of the finger but aimed. */
const ASIDE_PX = 22;

/** How far apart the spots round a press are looked at for what stands there: less than the narrowest control. */
const LOOK_PX = 11;

/** What this reads of an element, so a test can stand in for the browser. */
export type PressEl = {
  closest(selector: string): PressEl | null;
  querySelector(selector: string): unknown;
  contains(other: PressEl | null): boolean;
  matches(selector: string): boolean;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): Box;
};

/** What takes a press at a spot now. */
type ElementAt = (x: number, y: number) => PressEl | null;
type Box = { left: number; top: number; right: number; bottom: number };
type Spot = { x: number; y: number };

/** The place around an element, what that showed, and whether it asked something. */
type Under = { place: PressEl | null; shows: string | null; asks: boolean };

/** A control as it stood. */
type Stood = Under & { box: Box };

type Seen = Spot & { el: PressEl | null; control: PressEl | null };

type Press = Under & {
  /** The spot, or null for a press by keys. */
  spot: Spot | null;
  /** The control pressed, or null on open ground, and where it stood. */
  control: PressEl | null;
  box: Box | null;
  /** The other controls in sight within a finger's reach. */
  beside: ReadonlyMap<PressEl, Stood>;
  /** Which control was in sight at each spot looked at, round the press. */
  seen: readonly Seen[];
  /** Where all that was in sight there stood. */
  boxes: ReadonlyMap<PressEl, Box>;
  /** When it was let go, or when it began while it is still down. */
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

/** Whether a control's place shows what it did, as far as a press on that same control goes. A question that went away asks nothing of it any more. */
const placeStays = (was: Under, now: Under) => was.shows === now.shows && (was.asks || !now.asks);

const holds = (box: Box, spot: Spot) => spot.x >= box.left && spot.x <= box.right && spot.y >= box.top && spot.y <= box.bottom;

/** The control an element belongs to. A field in its label is one control with it. */
function controlOf(el: PressEl | null): PressEl | null {
  const control = el?.closest(CONTROL) ?? null;
  return control?.matches("input, select, textarea") ? (control.closest("label") ?? control) : control;
}

/** What is in sight round a spot, so that what lies under something else is not. */
function lookRound(control: PressEl | null, spot: Spot, near: number, elementAt: ElementAt): Pick<Press, "beside" | "seen" | "boxes"> {
  const beside = new Map<PressEl, Stood>();
  const boxes = new Map<PressEl, Box>();
  const seen: Seen[] = [];
  const steps = Math.ceil(near / LOOK_PX) + 1;
  for (let i = -steps; i <= steps; i++) {
    for (let j = -steps; j <= steps; j++) {
      if (Math.hypot(i, j) > steps) continue;
      const [x, y] = [spot.x + i * LOOK_PX, spot.y + j * LOOK_PX];
      const el = elementAt(x, y);
      const other = controlOf(el);
      seen.push({ x, y, el, control: other });
      for (const one of [el, other, under(el).place]) if (one !== null && !boxes.has(one)) boxes.set(one, one.getBoundingClientRect());
      if (other !== null && other !== control && !beside.has(other)) beside.set(other, { ...under(other), box: other.getBoundingClientRect() });
    }
  }
  return { beside, seen, boxes };
}

const apart = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

/** What was in sight nearest to a spot, of the spots looked at in a box or anywhere. */
function nearestTo(spot: Spot, seen: readonly Seen[], box?: Box): Seen | null {
  let nearest: Seen | null = null;
  for (const at of seen) if ((!box || holds(box, at)) && (nearest === null || apart(at, spot) < apart(nearest, spot))) nearest = at;
  return nearest;
}

function isIn(el: PressEl, box: Box): boolean {
  const is = el.getBoundingClientRect();
  return is.left === box.left && is.top === box.top && is.right === box.right && is.bottom === box.bottom;
}

/** Whether what stood in a box is still there and takes a press. What fades out keeps its box and takes none. */
function stillStands(el: PressEl, box: Box, seen: readonly Seen[], elementAt: ElementAt): boolean {
  if (!isIn(el, box)) return false;
  return seen.some((at) => el.contains(elementAt(at.x, at.y)));
}

/**
 * Whether something that has gone or moved since lay over a spot of what
 * stands there now, which `shows` tells of a spot looked at. Those stand
 * too far apart to tell at the very edge of what went, but its box does.
 * What was in sight in that box lay over it, not under.
 */
function wasCovered({ boxes, seen }: Press, shows: (at: Seen) => boolean, spot: Spot, elementAt: ElementAt): boolean {
  for (const [el, box] of boxes) {
    if (holds(box, spot) && !seen.some((at) => holds(box, at) && shows(at)) && !stillStands(el, box, seen, elementAt)) return true;
  }
  return false;
}

/** Whether a second tap on `target`, made at `spot`, is meant for what stands there. */
function meant(first: Press, target: PressEl | null, spot: Spot, elementAt: ElementAt): boolean {
  const pressed = controlOf(target);
  const here = under(target);
  if (pressed === null) {
    if (!samePlace(first, here)) return false;
    // What stands where the first landed.
    const now = elementAt(first.spot!.x, first.spot!.y);
    if (first.control === null || first.control.contains(now)) return true;
    // The control under the first went or moved, and nothing came up there. Ground beside it that was in sight all along may be meant, as a creature on the map is right after the button that asks for one. Not so close to the first tap: a phone hands one that nearly meets a button on to that, and the next to the ground.
    const shows = (at: Seen | null) => at?.el === target;
    return samePlace(first, under(now)) && apart(first.spot!, spot) > ASIDE_PX && shows(nearestTo(spot, first.seen)) && !wasCovered(first, shows, spot, elementAt);
  }
  if (pressed === first.control) return placeStays(first, here);
  const stood = first.beside.get(pressed);
  if (stood === undefined || !holds(stood.box, spot) || !placeStays(stood, here)) return false;
  const shows = (at: Seen | null) => at?.control === pressed;
  return shows(nearestTo(spot, first.seen, stood.box)) && !wasCovered(first, shows, spot, elementAt);
}

type PointerLike = Event & { clientX: number; clientY: number; isPrimary: boolean; button: number; pointerType: string };
/** How far from the last press the next one may ever count as its second half. */
const reach = (e: PointerLike) => (e.pointerType === "mouse" ? NEAR_MOUSE_PX : NEAR_PX);
/**
 * How far that is `after` ms later, by what the tap lands on. Whoever sees a
 * control come up may aim at it. Ground that has just come free shows nothing
 * to aim at, so there a tap a button's height off has still slipped, and with
 * the eraser on it would take a drawing away.
 */
const reachOn = (control: PressEl | null, near: number, after: number) => (control === null ? near : Math.min(near, secondTapReach(after)));
type KeyLike = Event & { key: string; repeat: boolean; isComposing: boolean };

/** Starts the guard for the page. `elementAt` is what stands at a spot now. */
export function refuseDoubleTaps(host: EventTarget = window, elementAt: ElementAt = (x, y) => document.elementFromPoint(x, y) as PressEl | null): void {
  let last: Press | null = null;
  /** Set while a refused finger's or mouse's press is still sending its events. */
  let refusing = false;
  /** Set while the map hears a press whose tap means nothing. */
  let echoing = false;
  /** Set while a press is down that ends as it began, whatever goes meanwhile: one the map has heard, which would go on believing in a finger, or one on what is never refused. */
  let endsHeard = false;
  /** What a finger's or a pen's press that began on the map found there, until its click. A mouse's click goes to what was under both its ends, so it never lands on what came up between them. */
  let fromMap: Press | null = null;
  let refusedClickAt = Number.NEGATIVE_INFINITY;
  let refusedKey: string | null = null;
  quiets = [];
  const quietAt = (at: number) => quiets.filter((q) => at - q.since < PRESS_AGAIN_MS);

  const pointed = (target: PressEl | null, spot: Spot, near: number, at: number): Press => {
    const control = controlOf(target);
    return { ...under(target), spot, control, box: control?.getBoundingClientRect() ?? null, ...lookRound(control, spot, near, elementAt), at };
  };
  const keyed = (target: PressEl | null, at: number): Press => ({ ...underKeys(under(target)), spot: null, control: controlOf(target), box: null, beside: new Map(), seen: [], boxes: new Map(), at });
  /**
   * The wait counts from the release, since most controls act only then. What
   * a hold as long as the wait opened, such as a roll's options, has been in
   * view under the finger, so the next press may mean it. What the release
   * itself opens or uncovers has not, such as the map behind a Close held
   * just as long. So after such a hold the next press is measured against
   * what stood there at the release, which this sees before the page acts.
   */
  const letGo = (at: number, standing: () => Press) => {
    if (at - last!.at >= PRESS_AGAIN_MS) last = standing();
    else last!.at = at;
  };
  const soon = (at: number): boolean => last !== null && at - last.at < PRESS_AGAIN_MS;
  // At the window first, and nothing else at the window either: a popover there would close on the press.
  const on = (type: string, listener: (e: Event) => void) => host.addEventListener(type, listener, { capture: true, passive: false });
  const refuse = (e: Event) => {
    e.stopImmediatePropagation();
    // Keeps a field behind from taking the focus and raising the keyboard, and a checkbox from turning.
    if (e.cancelable) e.preventDefault();
  };

  /** Whether what follows a tap on the map has landed on something that came up meanwhile. A browser hands a tap that nearly meets a button on to that, which stood beside it all along. */
  const cameUp = (target: PressEl | null): boolean => {
    if (fromMap === null || isAlwaysPressed(target)) return false;
    const control = controlOf(target);
    if (control === null) return under(target).place !== fromMap.place;
    const stood = fromMap.beside.get(control);
    return stood === undefined || !isIn(control, stood.box);
  };

  // Before the rest, which may refuse the press.
  for (const type of ["pointerdown", "pointerup", "click", "keydown", "keyup", "input", "popstate", "cancel"]) on(type, ownTask);

  on("pointerdown", (event) => {
    const e = event as PointerLike;
    if (!e.isPrimary || e.button !== 0) return;
    const target = e.target as PressEl | null;
    const { clientX: x, clientY: y } = e;
    const control = controlOf(target);
    const near = reach(e);
    const second = () => soon(e.timeStamp) && last!.spot !== null && apart({ x, y }, last!.spot) <= reachOn(control, near, e.timeStamp - last!.at) && !meant(last!, target, { x, y }, elementAt);
    // A bar of buttons may stand in the map's own element.
    const onMap = control === null && under(target).place?.matches("[data-press-ground]") === true;
    const always = isAlwaysPressed(target);
    const refused = !always && (quietAt(e.timeStamp).some((q) => holds(q.box, { x, y })) || second());
    endsHeard = onMap || always;
    echoing = refused && onMap;
    refusing = refused && !echoing;
    fromMap = null;
    if (echoing) echoes.add(event);
    if (refusing) return refuse(e);
    const press = pointed(target, { x, y }, near, e.timeStamp);
    if (onMap && e.pointerType !== "mouse") fromMap = press;
    if (!echoing) last = press;
  });
  on("pointerup", (event) => {
    const e = event as PointerLike;
    if (!e.isPrimary) return;
    if (refusing) return refuse(e);
    // A right click is no press here, and the menu it opens as it is let go stands to be picked from.
    if (e.button !== 0) return;
    const spot = last?.spot ?? null;
    if (spot === null) return;
    // A drag is no tap.
    if (apart({ x: e.clientX, y: e.clientY }, spot) > NEAR_PX) last = null;
    // What it was on left while it was down, and its click would go to what came up there.
    else if (!endsHeard && quiets.some((q) => q.since >= last!.at && holds(q.box, spot))) {
      refusing = true;
      refuse(e);
    } else if (!echoing) letGo(e.timeStamp, () => pointed(elementAt(spot.x, spot.y), spot, reach(e), e.timeStamp));
  });
  on("pointercancel", (event) => {
    if (!(event as PointerLike).isPrimary) return;
    // The browser took the finger to scroll, and sends no click.
    if (refusing) refuse(event);
    else if (last?.spot) last = null;
    refusing = false;
    fromMap = null;
  });
  for (const type of ["mousedown", "mouseup"]) {
    on(type, (e) => {
      if (refusing || cameUp(e.target as PressEl | null)) refuse(e);
      // The map hears it, and the focus stays where the first tap put it, such as in the field of the reply that it opened.
      else if (echoing && type === "mousedown") e.preventDefault();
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
    if ((e as UIEvent).detail === 0) return;
    const refused = refusing || cameUp(e.target as PressEl | null);
    refusing = false;
    fromMap = null;
    if (!refused) return;
    refuse(e);
    refusedClickAt = e.timeStamp;
  });
  on("dblclick", (e) => {
    if (e.timeStamp - refusedClickAt < 50) refuse(e);
  });

  on("keydown", (event) => {
    const e = event as KeyLike;
    // Nobody reaches for another key in a double tap, so what comes after Tab, a digit or Escape is meant. One held since before, as an arrow that pans the map, was not reached for.
    if (!STAYING_KEYS.has(e.key) && !e.repeat) {
      last = null;
      quiets = quiets.map((q) => ({ ...q, keys: false }));
    }
    // A held Enter's repeats are kept from pressing in lib/heldKey.ts.
    if ((e.key !== "Enter" && e.key !== " ") || e.repeat || e.isComposing) return;
    const target = e.target as PressEl | null;
    // The page itself as the target, or a field a word is typed in.
    if (typeof target?.closest !== "function" || (e.key === " " && target.matches(TEXT)) || target.matches("textarea")) return;
    const here = underKeys(under(target));
    const control = controlOf(target);
    const stays = (was: Press) => (control === was.control ? placeStays : samePlace)(underKeys(was), here);
    if (!isAlwaysPressed(target) && (quietAt(e.timeStamp).some((q) => q.keys) || (control !== null && soon(e.timeStamp) && !stays(last!)))) {
      refusedKey = e.key;
      return refuse(e);
    }
    last = keyed(target, e.timeStamp);
  });
  on("keyup", (event) => {
    const e = event as KeyLike;
    if (refusedKey === e.key) {
      refusedKey = null;
      // Some browsers click as Space comes up, whatever became of its keydown.
      return refuse(e);
    }
    if (last !== null && last.spot === null && (e.key === "Enter" || e.key === " ")) {
      const target = e.target as PressEl | null;
      letGo(e.timeStamp, () => keyed(typeof target?.closest === "function" ? target : null, e.timeStamp));
    }
  });
}
