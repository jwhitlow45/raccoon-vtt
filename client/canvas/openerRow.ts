import { GAPS } from "../lib/kindLooks.ts";

/** Marks the row of a card whose button has its list open under it, which stays in view while the list scrolls (TokenActionBar.tsx PlayRow). */
export const OPENER_ROW_ATTR = "data-opener-row";

/** How much of a list its opening brings into view, in px: two rows of condition tiles. */
const SHOWN_PX = 160;

/**
 * Brings the start of a list just opened in a card into view, in a window
 * shrunk short or one scrolled past it (docs/design/design-v1-token-window.md
 * 5.7). It goes no further than the first rows: a card that scrolled to the
 * list's end would put a condition where the button that opened it was, and
 * a second press there, meant to close the list, would put it on.
 *
 * In a card with no room for those rows its start wins, right under the row
 * with its button, and in one with no room for that row either, the list's
 * first line does.
 */
export function showListWithOpener(list: HTMLElement): void {
  const opener = list.parentElement?.querySelector<HTMLElement>(`[${OPENER_ROW_ATTR}]`);
  opener?.scrollIntoView({ block: "nearest" });
  const first = [...list.querySelectorAll<HTMLElement>("button")].filter((b) => b.offsetTop + b.offsetHeight - list.offsetTop <= SHOWN_PX);
  (list.offsetHeight > SHOWN_PX ? (first.at(-1) ?? list) : list).scrollIntoView({ block: "nearest" });
  const start = startOf(list);
  if (opener) {
    // The row begins to stay over the list only once the card has measured it, and the card's scroll padding holds it from then on.
    start.style.scrollMarginTop = `${(opener.style.position === "sticky" ? 0 : opener.offsetHeight) + GAPS.dense}px`;
    start.scrollIntoView({ block: "nearest" });
    start.style.scrollMarginTop = "";
  }
  start.scrollIntoView({ block: "nearest" });
}

/** The first thing in a list, down to one no taller than its first rows: a browser leaves what is taller than the card where it is. */
function startOf(list: HTMLElement): HTMLElement {
  let start = list;
  for (let next: Element | null = list; next && start.offsetHeight > SHOWN_PX; next = start.firstElementChild) start = next as HTMLElement;
  return start;
}

/** How far apart two presses land that mean one spot, in px: a thumb rolls a little, and a mouse that opened a list and waits has not moved. */
const SAME_SPOT_PX = 16;
/** How long after opening a list a press on that spot still means its button. Later the list has been read, and the press is for what stands there. */
const MEANS_THE_BUTTON_MS = 2_000;

/**
 * Tells the second press on the spot where a press opened a list, once
 * something else stands there: it means the button that was there. Only the
 * very next press counts.
 */
export class SecondPress {
  #last: { x: number; y: number; at: number; list: string | null } | null = null;

  /** Whether this press, which finds `list` open, is that second one. */
  closes(press: { x: number; y: number; at: number }, list: string | null): boolean {
    const last = this.#last;
    this.#last = { ...press, list };
    if (list === null || last === null || last.list === list) return false;
    return press.at - last.at <= MEANS_THE_BUTTON_MS && Math.hypot(press.x - last.x, press.y - last.y) <= SAME_SPOT_PX;
  }
}
