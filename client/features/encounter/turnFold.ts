import { EDGE, SUMMARY_ROW, windowCover, type BarFacts, type Box, type Chrome } from "../../canvas/barDock.ts";
import { clearBeforeFloor, underFloor, type Cover } from "../../canvas/clearMap.ts";
import type { Size } from "../../lib/camera.ts";

/**
 * Whether the turn card, drawn open in `card`, would leave the map under
 * the least worth framing in, beside the bars, a sideways screen's sheet
 * and the token window as they stand. It counts every cover before
 * clearMap drops any: clearMap would drop the card itself, the last of
 * them, and never find it in the way. In the interface's px, at which a
 * readable cell is the same at every interface size.
 */
export function openCardHidesMap(a: { map: Size; chrome: Pick<Chrome, "top" | "bottom" | "sheet">; window: Pick<BarFacts, "box" | "laneLeft" | "freeRight" | "mode" | "resizes"> | null; card: Box }): boolean {
  const { map, chrome } = a;
  const covers: Cover[] = [
    ...(chrome.sheet > 0 ? [{ box: { left: map.width - chrome.sheet, top: 0, width: chrome.sheet, height: map.height }, edge: "right" as const }] : []),
    ...(a.window ? [windowCover(a.window, 1)] : []),
    { box: a.card, edge: null },
  ];
  return underFloor(map, clearBeforeFloor(map, { top: chrome.top, right: 0, bottom: chrome.bottom, left: 0 }, covers, 1), 1);
}

export type TurnFit = "open" | "folded" | "hidden";

/**
 * How the turn card stands against a bar that shares the lane: open where
 * that clears the bar, else its row, and with other cards its row in any
 * case, which the column cuts below them. Alone, with no room for the row
 * either, it is left out. `open` is its height when last drawn open, 0
 * before that.
 */
export function turnFitBy(a: { top: number; alone: boolean; open: number; bar: Pick<Box, "top" | "height"> | null }): TurnFit {
  const { bar } = a;
  const fits = (height: number) => bar === null || bar.top >= a.top + height + EDGE || bar.top + bar.height + EDGE <= a.top;
  const row = fits(SUMMARY_ROW);
  if (row && (a.open === 0 || fits(a.open))) return "open";
  return row || !a.alone ? "folded" : "hidden";
}

/** How the turn card makes way for one map pane, `of` that pane, that turn, and the map and bars it was placed in (pages/fold.ts PaneCard `stand`). */
export type PaneFit = { of: string; fit: TurnFit };

const LESS: readonly TurnFit[] = ["open", "folded", "hidden"];

/**
 * How far the turn card has made way for the pane that stands, given how it
 * stands against it `now`. It only ever makes more way. The camera fits the
 * map beside the cards as they are drawn, and a pane stands by its thing on
 * the map. So a card that folds can move the map, and the pane with it out of
 * its way, and a card that opened again for that would bring the pane back,
 * for ever. The next pane or turn starts anew, and so does a change of the
 * map's size or the bars, which no card makes.
 */
export function madeWay(was: PaneFit | null, of: string | null, now: TurnFit): PaneFit | null {
  if (of === null) return null;
  const held = was?.of === of ? was : { of, fit: "open" as const };
  return LESS.indexOf(now) > LESS.indexOf(held.fit) ? { of, fit: now } : held;
}

/**
 * How the card is drawn beside that pane in that turn (`over`, what an `of`
 * begins with). As the side panel's edge is dragged, the card stays as it is
 * until it and the pane are judged on the map's new size, or it would read
 * open for as long as the two stand on different ones.
 */
export function drawnBeside(way: PaneFit | null, over: string | null): TurnFit {
  return way !== null && over !== null && way.of.startsWith(`${over} `) ? way.fit : "open";
}
