import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from "react";
import { isAlwaysPressed } from "../lib/doubleTap.ts";
import { pressedByPerson } from "../lib/handedClick.ts";
import { inPlace, PressGuard, RISEN_MS, rowsMoved, SteeredPresses } from "../lib/pressAgain.ts";

const LIST = "list";

/** What the browser draws over the page, clear of the element it stands in. */
const OVER_THE_PAGE = "dialog, [popover]";

/**
 * Whether a press landed on the list itself. React also hands the list the
 * presses in whatever its rows open: a dialog or a card drawn elsewhere on
 * the page, and a menu that stands in its row but is drawn over the page.
 * Those hold still while the rows move, so the list has no say over them.
 * Nor has it over what always takes a press, such as the X-card.
 */
export function pressedOn(list: Pick<Element, "contains" | "closest">, target: EventTarget): boolean {
  const pressed = target as Element;
  return !isAlwaysPressed(pressed) && list.contains(pressed) && pressed.closest(OVER_THE_PAGE) === list.closest(OVER_THE_PAGE);
}

/** The page's presses by keys, and whether the click now on its way was steered (lib/pressAgain.ts `SteeredPresses`). */
const presses = new SteeredPresses();
let steered = false;

/** When the person made the press now on its way, and the last one before it that no guard refused. */
let pressedAt = Number.NEGATIVE_INFINITY;
let pressedBefore = Number.NEGATIVE_INFINITY;

/**
 * Whether a press counts however lately something moved: one by keys, on a
 * control that the person went to by keys, and a script's click, which is
 * no press at all. A button that counted makes one itself, as on the hidden
 * field that opens the file picker.
 *
 * The page judges each press once, at the window, and every guard reads
 * that answer. Enter on a button outside a list may hand the focus into the
 * list, where Enter again is its twin.
 */
function alwaysCounts(e: GuardedPress): boolean {
  return pressedByPerson(e) === undefined || steered;
}

/** What a guard reads of a press. */
export type GuardedPress = Parameters<typeof pressedByPerson>[0];

/**
 * Whether a guard refuses the press now on its way at the place `key`. One
 * it refuses is no press: a third quick tap is measured from the first, as
 * the second was, and half a second after that first one a tap counts
 * again, however many came between.
 */
export function refusesPress<Key>(guard: PressGuard<Key>, key: Key, press: GuardedPress): boolean {
  if (alwaysCounts(press) || !guard.refuses(key, pressedByPerson(press)!, pressedBefore)) return false;
  pressedAt = pressedBefore;
  return true;
}

/** When a card that came up by itself first showed, on the page's clock as an event's `timeStamp` is. Empty until it shows. */
export const ROSE_ATTR = "data-rvtt-rose";

/**
 * The ref of a card that comes up by itself: a roll the DM asks for, a
 * death save, a notice, a toast. It takes no press for its first half
 * second (lib/pressAgain.ts RISEN_MS), on any of its buttons or beside
 * them, or a tap on its way to what stood there would answer a card nobody
 * has read. A press by keys is as blind, also one after Tab, since the
 * focus may have gone on into a card that was not there when the person
 * reached for the key. Nothing shows the wait: it is over before anybody
 * could have aimed at the card.
 *
 * The page refuses the press at the window, before any control hears it,
 * so a card needs no more than this ref. One that comes up folded away
 * counts from when it first shows. Going away and coming back starts
 * nothing, since it has been seen. `asked`, read as it first shows, says
 * the person opened it by a press elsewhere, and means to press it next.
 */
export function rises(card: HTMLElement | null, asked?: () => boolean): (() => void) | undefined {
  if (card === null || card.hasAttribute(ROSE_ATTR)) return undefined;
  const shows = () => card.getClientRects().length > 0;
  const rose = () => card.setAttribute(ROSE_ATTR, `${asked?.() ? -Infinity : performance.now()}`);
  if (shows()) {
    rose();
    return undefined;
  }
  card.setAttribute(ROSE_ATTR, "");
  const observer = new ResizeObserver(() => {
    if (!shows()) return;
    rose();
    observer.disconnect();
  });
  observer.observe(card);
  return () => {
    observer.disconnect();
    // Not seen yet, so a ref that takes it up again starts over.
    if (card.getAttribute(ROSE_ATTR) === "") card.removeAttribute(ROSE_ATTR);
  };
}

/** For a card that stays in place as something else comes up in it, such as the next turn's. */
export function risesAnew(card: HTMLElement | null): (() => void) | undefined {
  card?.removeAttribute(ROSE_ATTR);
  return rises(card);
}

/** `rises` for every card in a stack that others fill, as `cardsIn` lists them. */
export function useCardsRise(stack: RefObject<HTMLElement | null>, cardsIn: (stack: HTMLElement) => readonly HTMLElement[]): void {
  useLayoutEffect(() => {
    const el = stack.current;
    if (!el) return;
    const look = () => {
      for (const card of cardsIn(el)) rises(card);
    };
    look();
    const observer = new MutationObserver(look);
    observer.observe(el, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [stack, cardsIn]);
}

/** Whether a card that comes up by itself has stood long enough by `at` for a press to be meant for it. */
export function hasStood(card: Pick<Element, "getAttribute">, at: number): boolean {
  const rose = card.getAttribute(ROSE_ATTR);
  return rose !== null && rose !== "" && at - Number(rose) >= RISEN_MS;
}

/** Whether a press on `target` landed in a card that had just come up by itself. */
export function pressedUnread(press: GuardedPress, target: Element): boolean {
  const at = pressedByPerson(press);
  if (at === undefined || isAlwaysPressed(target)) return false;
  const card = target.closest(`[${ROSE_ATTR}]`);
  if (card === null || hasStood(card, at)) return false;
  // Pressed, it shows, whatever the browser has said of its size.
  if (card.getAttribute(ROSE_ATTR) === "") card.setAttribute(ROSE_ATTR, `${at}`);
  return true;
}

/** Whether a dialog that came up by itself, such as the X-card, stands unread over the page at `at`. */
function dialogUnread(at: number): boolean {
  return [...document.querySelectorAll(`dialog[open][${ROSE_ATTR}]`)].some((dialog) => !hasStood(dialog, at));
}

// As the file loads and not with the first guard, which a press may bring up. A test loads it with no window.
if (typeof window !== "undefined") {
  window.addEventListener(
    "keydown",
    (e) => {
      // Escape closes a dialog as its Close does, and the browser closes none for a key the page has taken.
      if (e.key === "Escape" && e.isTrusted && dialogUnread(e.timeStamp)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      presses.key(e.key);
    },
    true,
  );
  window.addEventListener(
    "click",
    (e) => {
      if (pressedByPerson(e) === undefined) return;
      // No press at all, so no guard counts from it either. The page itself, which a click may also land on, is in no card.
      const target = e.target as Partial<Element> | null;
      if (target?.closest !== undefined && pressedUnread(e, target as Element)) {
        // A checkbox would turn by itself.
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      // A click handed on was counted as the browser's own came.
      if (!e.isTrusted) return;
      steered = presses.press(e.detail);
      pressedBefore = pressedAt;
      pressedAt = e.timeStamp;
    },
    true,
  );
}

/**
 * The guard for a list whose rows move (lib/pressAgain.ts), as the props of
 * an element around it. `rows` names the rows drawn, in order, and what
 * stands in each: once one of them moves or holds another control, a press
 * in the list does nothing for a moment. A row that joins at the end starts
 * none here, since a card that comes up by itself keeps presses off on its
 * own (`rises`). The guard takes the click itself, which a tap, a mouse,
 * Enter, Space and a screen reader all end in, before any control in the
 * list hears it. A press by keys on a control the person went to by keys
 * always counts. `hangs` says the list hangs from its top, so its last
 * row's leaving moves no other.
 */
export function usePressGuard(rows: readonly string[], hangs = false): { onClickCapture(e: MouseEvent): void } {
  const [guard] = useState(() => new PressGuard());
  const drawn = useRef(rows);
  useLayoutEffect(() => {
    const was = drawn.current;
    drawn.current = rows;
    if (rowsMoved(was, rows, hangs)) guard.moved(LIST, performance.now());
  });
  const onClickCapture = useCallback(
    (e: MouseEvent) => {
      if (!pressedOn(e.currentTarget, e.target)) return;
      if (!refusesPress(guard, LIST, e)) return;
      // A checkbox would turn by itself.
      e.preventDefault();
      e.stopPropagation();
    },
    [guard],
  );
  return { onClickCapture };
}

/** A row pressed here: what draws it once the room no longer lists it, and the height it had. */
export type HeldRow<T> = { value: T; height: number };

export type HeldRows<T> = {
  held: ReadonlyMap<string, HeldRow<T>>;
  /** Holds a row pressed here in its place, `row` being its box now. */
  hold(key: string, value: T, row: HTMLElement | null): void;
  /** Lets it go, where the press came to nothing. */
  release(key: string): void;
};

/**
 * The rows held where they stand once a press in them has shown something
 * to players or let someone in. The row says what happened instead of
 * moving to its new group or off the list, so the rows under it wait where
 * the next tap is about to land. The list sorts itself anew when it is next
 * opened: the rows are let go once `open` is false, which the caller passes,
 * since a list may stay mounted while nobody sees it.
 */
export function useHeldRows<T>(open: boolean): HeldRows<T> {
  const [held, setHeld] = useState<ReadonlyMap<string, HeldRow<T>>>(new Map());
  useEffect(() => {
    if (!open) setHeld((h) => (h.size === 0 ? h : new Map()));
  }, [open]);
  const hold = useCallback((key: string, value: T, row: HTMLElement | null) => setHeld((h) => new Map(h).set(key, { value, height: row?.offsetHeight ?? 0 })), []);
  const release = useCallback(
    (key: string) =>
      setHeld((h) => {
        if (!h.has(key)) return h;
        const next = new Map(h);
        next.delete(key);
        return next;
      }),
    [],
  );
  return { held, hold, release };
}

/** The keys of a list's rows in the places they hold on screen: the room's, `live`, as it orders them until a row is held, and then where they stood, the held ones among them. */
export function useRowPlaces(live: readonly string[], held: ReadonlyMap<string, unknown>): readonly string[] {
  const drawn = useRef<readonly string[]>([]);
  const rows = held.size === 0 ? live : inPlace(drawn.current, [...live, ...held.keys()]);
  useLayoutEffect(() => {
    drawn.current = rows;
  });
  return rows;
}
