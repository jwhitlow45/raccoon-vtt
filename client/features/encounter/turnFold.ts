import { EDGE, SUMMARY_ROW, type Box } from "../../canvas/barDock.ts";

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
