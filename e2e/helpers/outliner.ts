import type { Locator } from "playwright-core";

/**
 * The first Outliner row in `panel` by its name: a line of the list's tree
 * (client/features/outliner/OutlinerPanel.tsx), not a button. Only the
 * lines near the view are drawn, so search for a row first where the
 * screen is short or the list is long.
 */
export function outlinerRow(panel: Locator, name: RegExp): Locator {
  return panel.getByRole("treeitem", { name }).first();
}
