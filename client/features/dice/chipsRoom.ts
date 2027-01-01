import { useLayoutEffect, useState, type RefObject } from "react";
import { theme } from "../../lib/theme.ts";
import { scopeSlot } from "../../state/scope.ts";

/** A row of controls with the gap to the next. */
export const ROW = theme.touch + theme.space(1);

/** Rows the pinned result leaves the panel under it where it can. With two, any scroll offset shows one whole row there, as under the tracker's round header (encounter/logic.ts ROWS_UNDER_HEADER). */
const ROWS_LEFT = 2;

/** One row of chips and the top of the next, so a very short panel still shows that there is more. */
const LEAST_CHIPS = ROW + theme.space(4);

/** Two rows of chips and the edge of the third, which show even where the box then takes more than half of the panel: applying the damage is what comes next. */
const SOME_CHIPS = 2 * ROW + theme.space(2);

/** How the chips, or the words of an attack, stand in the Dice panel's newest roll: null as everywhere else, a number of px where they scroll in a space of their own that tall, and "loose" where the whole box scrolls with the panel. */
export type ChipsRoom = number | "loose" | null;

/**
 * The newest roll's chips where its box is pinned at the top of the Dice
 * panel. Pinned, the box covers what the person scrolled to, so it takes no
 * more than half of the panel, or what SOME_CHIPS need: where all of them
 * have no room, as on a phone or at a large interface size, they scroll in a
 * space of their own. More creatures stands under that space, so a finger
 * that taps it again and again never meets a chip. Where even then no whole
 * row would show under the box, it lets go of the panel's top, and nothing
 * in it scrolls by itself. What holds still under the box is resultSpace.ts.
 *
 * An Attack's comparison with its targets (against.ts) stands where the
 * chips would and keeps to the same limits, its words for the chips.
 *
 * `chips` is their full height, `more` the button's line, and `rest` what
 * else stands in the box, without the words under the chips: they come and
 * go with a press, and nothing may move then. A scroller with no height is
 * hidden, so nothing is decided.
 */
export function chipsRoom(px: { scroller: number; rest: number; chips: number; more: number }): ChipsRoom {
  if (px.scroller === 0) return null;
  const left = px.scroller - px.rest - px.more;
  const half = Math.floor(px.scroller / 2) - px.rest - px.more;
  const most = Math.min(left - ROWS_LEFT * ROW, Math.max(SOME_CHIPS, half));
  if (px.chips <= most) return null;
  if (Math.min(px.chips, LEAST_CHIPS) + ROW > left) return "loose";
  return Math.max(LEAST_CHIPS, most);
}

/** Whether the newest roll's box is pinned over the panel's top, which it covers then, and not let go of it (chipsRoom). */
export function linePinned(line: Element): boolean {
  return getComputedStyle(line).position === "sticky";
}

/** The roll whose result the Dice panel last showed. */
export type ShownRoll = { roll: string | null };

/**
 * Per Room page, so a panel closed and opened again on the same roll stays
 * where it is. The panel keeps this apart from the record it shares with
 * the turn card (apply.ts): the card draws a roll's chips with the
 * server's answer, and the panel only once its thrown dice have landed.
 */
export const shownRollSlot = scopeSlot<ShownRoll>(() => ({ roll: null }));

/**
 * chipsRoom for the chips in `space`, or for an attack's words there, where
 * they stand in the Dice panel's newest roll (Roller.tsx LastResult), which gives what it last showed as
 * `shown`, and null on every other surface. A new `roll` starts at its
 * first chip, and one the panel has not shown yet, in a box let go of the
 * panel's top, brings the panel back there, or its result would go unseen.
 * `drawn` changes with the chips drawn. The box's own size is not watched,
 * since it follows from the answer.
 */
export function useChipsRoom(space: RefObject<HTMLElement | null>, roll: string | null, drawn: string, shown: ShownRoll | undefined): ChipsRoom {
  const [room, setRoom] = useState<ChipsRoom>(null);
  useLayoutEffect(() => {
    if (space.current) space.current.scrollTop = 0;
  }, [space, roll]);
  useLayoutEffect(() => {
    // Told on the first draw, with chips or without: a creature that comes into view later never moves the panel.
    const fresh = shown !== undefined && shown.roll !== roll;
    if (shown) shown.roll = roll;
    const chips = space.current;
    // An attack's words are a row of their own.
    const row = chips?.closest<HTMLElement>("[data-apply-to]") ?? chips;
    // Found from the chips, since a ref on the box is not set yet where both mount in one commit.
    const box = row?.closest<HTMLElement>("[data-dice-last]");
    const scroller = box?.closest<HTMLElement>("[data-pane-body]");
    if (!chips || !row || !box || !scroller) {
      setRoom(null);
      return;
    }
    const measure = () => {
      const button = row.querySelector<HTMLElement>("[data-more-creatures]");
      return chipsRoom({
        scroller: scroller.clientHeight,
        rest: box.offsetHeight - row.offsetHeight + (row === chips ? 0 : parseFloat(getComputedStyle(row).paddingBottom) || 0),
        chips: chips.scrollHeight,
        more: button ? button.offsetHeight + theme.space(1) : 0,
      });
    };
    const first = measure();
    setRoom(first);
    if (first === "loose" && fresh) scroller.scrollTop = 0;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setRoom(measure()));
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [space, roll, drawn]); // eslint-disable-line react-hooks/exhaustive-deps
  return room;
}
