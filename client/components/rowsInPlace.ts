import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { usePanelShown } from "../features/panels.ts";
import { inPlace, PressGuard, rowsMoved } from "../lib/pressAgain.ts";

const LIST = "list";

/**
 * The guard for a list whose rows move (lib/pressAgain.ts), as the props of
 * an element around it. `rows` names the rows drawn, in order, and what
 * stands in each: once one of them moves or holds another control, a press
 * in the list does nothing for a moment. A row that joins at the end starts
 * none, so a card that has just come up can be pressed at once. The guard
 * takes the click itself, which a tap, a mouse, Enter, Space and a screen
 * reader all end in, before any control in the list hears it.
 */
export function usePressGuard(rows: readonly string[]): { onClickCapture(e: MouseEvent): void } {
  const [guard] = useState(() => new PressGuard());
  const drawn = useRef(rows);
  useLayoutEffect(() => {
    const was = drawn.current;
    drawn.current = rows;
    if (rowsMoved(was, rows)) guard.moved(LIST, performance.now());
  });
  const onClickCapture = useCallback(
    (e: MouseEvent) => {
      if (!guard.refuses(LIST, e.timeStamp)) return;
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
 * the DM is about to tap (D-261223-138). The list sorts itself anew when it
 * is next opened: they are let go as its panel closes, or its group, whose
 * `open` the caller passes.
 */
export function useHeldRows<T>(open = true): HeldRows<T> {
  const shown = usePanelShown() && open;
  const [held, setHeld] = useState<ReadonlyMap<string, HeldRow<T>>>(new Map());
  useEffect(() => {
    if (!shown) setHeld((h) => (h.size === 0 ? h : new Map()));
  }, [shown]);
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
