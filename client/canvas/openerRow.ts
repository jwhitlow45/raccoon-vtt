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
 */
export function showListWithOpener(list: HTMLElement): void {
  list.parentElement?.querySelector(`[${OPENER_ROW_ATTR}]`)?.scrollIntoView({ block: "nearest" });
  const first = [...list.querySelectorAll<HTMLElement>("button")].filter((b) => b.offsetTop + b.offsetHeight - list.offsetTop <= SHOWN_PX);
  (list.offsetHeight > SHOWN_PX ? (first.at(-1) ?? list) : list).scrollIntoView({ block: "nearest" });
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
