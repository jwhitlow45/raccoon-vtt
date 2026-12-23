import { foldsSlot, type FoldSurface } from "../../lib/folds.ts";

export const ENCOUNTER_SECTIONS = ["placement", "party", "budget"] as const;
export type EncounterSection = (typeof ENCOUNTER_SECTIONS)[number];

/** The encounter editor's folds. All start shut on every width: each says what it holds in its line, and the monsters are what the editor is for. */
export const ENCOUNTER_FOLDS: FoldSurface<EncounterSection> = {
  key: "rvtt.encounterFolds",
  sections: ENCOUNTER_SECTIONS,
  starts: () => ({ placement: false, party: false, budget: false }),
};
export const encounterFoldsSlot = foldsSlot(ENCOUNTER_FOLDS);
