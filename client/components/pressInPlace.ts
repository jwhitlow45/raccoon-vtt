import { useCallback, useRef, type MouseEvent } from "react";
import { PRESS_AGAIN_MS, type Place } from "../lib/pressAgain.ts";
import { pressedOn } from "./rowsInPlace.ts";

/** A press in a list: when, and where the list stood then. */
export type ListPress = Place & { at: number };

/** A list that shifts by no more than this, such as by a border, still has the same control under the finger. */
const SHIFT_PX = 4;

/** Whether the second of two presses is a double tap's other half, made in a list that has moved since the first. */
export function movedBetween(first: ListPress | null, second: ListPress): boolean {
  if (first === null || second.at - first.at >= PRESS_AGAIN_MS) return false;
  return Math.abs(first.top - second.top) > SHIFT_PX || Math.abs(first.left - second.left) > SHIFT_PX;
}

/**
 * The guard for a list that keeps its rows but moves whole, since what
 * stands over it grows or goes with the press: the party's strip over the
 * side panel, or the chips over the bar's Conditions. It goes on the element
 * around the list. Where the list stood still both presses count, so quick
 * ticks down a list are never lost. One whose rows change places takes
 * `usePressGuard` (rowsInPlace.ts). A press by keys passes: it acts on the
 * control that has the focus, wherever that stands now.
 */
export function usePressInPlace(): { onClickCapture(e: MouseEvent): void } {
  const last = useRef<ListPress | null>(null);
  const onClickCapture = useCallback((e: MouseEvent) => {
    if (e.detail === 0 || !pressedOn(e.currentTarget, e.target)) return;
    const { top, left } = e.currentTarget.getBoundingClientRect();
    const press = { at: e.timeStamp, top, left };
    if (movedBetween(last.current, press)) {
      // A checkbox would turn by itself.
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    last.current = press;
  }, []);
  return { onClickCapture };
}
