import { useLayoutEffect, useState, type RefObject } from "react";
import { theme } from "../../lib/theme.ts";

/** A row of controls with the gap to the next. */
const ROW = theme.touch + theme.space(1);

/** Rows the pinned result leaves the panel under it. With two, any scroll offset shows one whole row there, as under the tracker's round header (encounter/logic.ts ROWS_UNDER_HEADER). */
const ROWS_LEFT = 2;

/** One row of chips and the top of the next, so a very short panel still shows that there is more. */
const LEAST_CHIPS = ROW + theme.space(4);

/**
 * The tallest the newest roll's chips and More creatures may stand, pinned
 * at the top of the Dice panel, or null where all of them fit. While it is
 * pinned, a box as tall as the panel's scroller covers all of it, so a panel
 * too short for the whole box, as on a sideways phone, scrolls the chips in
 * a space of their own.
 * `rest` is what stands with them in the box: the result, the words and the
 * padding. A scroller with no height is hidden, so nothing is decided.
 */
export function chipsCap(room: { scroller: number; rest: number; chips: number }): number | null {
  if (room.scroller === 0) return null;
  const cap = Math.max(LEAST_CHIPS, room.scroller - room.rest - ROWS_LEFT * ROW);
  return room.chips <= cap ? null : cap;
}

/**
 * chipsCap for `chips` where they stand in the Dice panel's pinned box
 * (Roller.tsx LastResult), and null on every other surface. A new `roll`
 * starts at its first chip.
 */
export function useChipsCap(chips: RefObject<HTMLElement | null>, roll: string | null, drawn: boolean): number | null {
  const [cap, setCap] = useState<number | null>(null);
  useLayoutEffect(() => {
    const run = chips.current;
    // Found from the chips, since a ref on the box is not set yet where both mount in one commit.
    const pinned = run?.closest<HTMLElement>("[data-dice-last]");
    const scroller = pinned?.closest<HTMLElement>("[data-pane-body]");
    if (!pinned || !run || !scroller) {
      setCap(null);
      return;
    }
    run.scrollTop = 0;
    const measure = () => setCap(chipsCap({ scroller: scroller.clientHeight, rest: pinned.offsetHeight - run.offsetHeight, chips: run.scrollHeight }));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    // The box's own size follows the chips' and the words'.
    observer.observe(scroller);
    observer.observe(pinned);
    return () => observer.disconnect();
  }, [chips, roll, drawn]);
  return cap;
}
