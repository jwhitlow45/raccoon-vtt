import { foldsSlot, type FoldSurface } from "../../lib/folds.ts";

export const INITIATIVE_SECTIONS = ["add", "values", "hp", "settings"] as const;
export type InitiativeSection = (typeof INITIATIVE_SECTIONS)[number];

/**
 * What stands under Initiative's order: who joins, the values, the HP
 * changes and the fight's settings. All start shut on every width, since the
 * order is what the panel is for and each says in its line what it holds.
 * The values open by themselves while a row still waits for one
 * (panels/TrackerPanel.tsx useValuesOpen).
 */
export const INITIATIVE_FOLDS: FoldSurface<InitiativeSection> = {
  key: "rvtt.initiativeFolds",
  sections: INITIATIVE_SECTIONS,
  starts: () => ({ add: false, values: false, hp: false, settings: false }),
};
export const initiativeFoldsSlot = foldsSlot(INITIATIVE_FOLDS);
