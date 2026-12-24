import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { isAlwaysPressed } from "../lib/doubleTap.ts";
import { inPlace, PressGuard, rowsMoved, SteeredPresses } from "../lib/pressAgain.ts";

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
  return !e.isTrusted || steered;
}

/** What a guard reads of a press. */
export type GuardedPress = Pick<globalThis.MouseEvent, "isTrusted" | "timeStamp">;

/**
 * Whether a guard refuses the press now on its way at the place `key`. One
 * it refuses is no press: a third quick tap is measured from the first, as
 * the second was, and half a second after that first one a tap counts
 * again, however many came between.
 */
export function refusesPress<Key>(guard: PressGuard<Key>, key: Key, press: GuardedPress): boolean {
  if (alwaysCounts(press) || !guard.refuses(key, press.timeStamp, pressedBefore)) return false;
  pressedAt = pressedBefore;
  return true;
}

// As the file loads and not with the first guard, which a press may bring up. A test loads it with no window.
if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => presses.key(e.key), true);
  window.addEventListener(
    "click",
    (e) => {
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
 * none, so a card that has just come up can be pressed at once. The guard
 * takes the click itself, which a tap, a mouse, Enter, Space and a screen
 * reader all end in, before any control in the list hears it. A press by
 * keys on a control the person went to by keys always counts. `hangs` says
 * the list hangs from its top, so its last row's leaving moves no other.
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
