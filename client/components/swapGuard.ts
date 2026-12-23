import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { SwapGuard } from "../lib/secondTap.ts";

/**
 * The guard for a place whose content a tap swaps (lib/secondTap.ts), as the
 * props of an element around it. `shows` names what the place holds now,
 * such as the page or the question it shows. A list whose rows move takes
 * `usePressGuard` (rowsInPlace.ts), which refuses taps on every row.
 */
export function useSwapGuard(shows: string): { onClickCapture(e: MouseEvent): void } {
  const [guard] = useState(() => new SwapGuard());
  const drawn = useRef(shows);
  useLayoutEffect(() => {
    if (drawn.current === shows) return;
    drawn.current = shows;
    guard.swapped(performance.now());
  }, [guard, shows]);
  const onClickCapture = useCallback(
    (e: MouseEvent) => {
      // By a key or a screen reader: no spot on the screen.
      if (e.detail === 0 || !guard.refuses({ x: e.clientX, y: e.clientY, at: e.timeStamp })) return;
      // A checkbox would turn by itself.
      e.preventDefault();
      e.stopPropagation();
    },
    [guard],
  );
  return { onClickCapture };
}
