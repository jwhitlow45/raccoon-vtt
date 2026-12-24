import { useCallback, useEffect, useLayoutEffect, useRef, type MouseEvent } from "react";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { pressedOn, usePressGuard } from "./rowsInPlace.ts";

/** A press's place on screen. */
export type PressPlace = { x: number; y: number };

/** How a card came up by a press elsewhere: which card, where that press landed, and when the card was drawn, or null until it is. */
export type Opening = PressPlace & { id: string; at: number | null };

/** The second tap of a double tap lands this close to the first: a button's height. */
const NEAR_PX = 44;

/** Whether a press in the card is the other half of a double tap on what opened it, whose card came up under the finger. */
export function secondTapOnOpener(opening: Opening, press: PressPlace & { at: number }): boolean {
  if (opening.at === null || press.at - opening.at >= PRESS_AGAIN_MS) return false;
  return Math.hypot(press.x - opening.x, press.y - opening.y) <= NEAR_PX;
}

/**
 * The guard for a card that stands alone, clear of the chips that open it. A
 * card that takes another's place, after Later or Send, takes no press for a
 * moment, as a list whose rows moved (rowsInPlace.ts). One the person asked
 * for by a press elsewhere is what they mean to press next, so there only a
 * press near that one is refused. `opens` is called with the card's id as the
 * press asks for it. `drawn` is false while the card is up but folded.
 */
export function useOpenedCardGuard(shown: string | null, drawn: boolean): { guard: { onClickCapture(e: MouseEvent): void }; opens(id: string): void } {
  const replaced = usePressGuard(shown === null ? [] : [shown]);
  const lastPress = useRef<PressPlace>({ x: 0, y: 0 });
  const opening = useRef<Opening | null>(null);
  useEffect(() => {
    // On the page: the summary that opens the card may stand in the dock, which passes no event on.
    const onPress = (e: globalThis.MouseEvent) => {
      lastPress.current = { x: e.clientX, y: e.clientY };
    };
    document.addEventListener("click", onPress, true);
    return () => document.removeEventListener("click", onPress, true);
  }, []);
  useLayoutEffect(() => {
    const o = opening.current;
    if (!o) return;
    if (o.id !== shown) opening.current = null;
    else if (drawn) o.at ??= performance.now();
  }, [shown, drawn]);
  const opens = useCallback((id: string) => {
    opening.current = { id, ...lastPress.current, at: null };
  }, []);
  const { onClickCapture: refuseReplaced } = replaced;
  const onClickCapture = useCallback(
    (e: MouseEvent) => {
      const o = opening.current;
      if (o === null || o.at === null) return refuseReplaced(e);
      // A press by keys has no place, and it acts on the control that has the focus.
      if (e.detail === 0 || !pressedOn(e.currentTarget, e.target)) return;
      if (!secondTapOnOpener(o, { x: e.clientX, y: e.clientY, at: e.timeStamp })) return;
      e.preventDefault();
      e.stopPropagation();
    },
    [refuseReplaced],
  );
  return { guard: { onClickCapture }, opens };
}
