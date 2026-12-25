import { foldsSlot, type FoldSurface } from "../../lib/folds.ts";

/**
 * The one fold of a card that asks a player for a roll: Fail instead, which
 * few saves need and nobody should tap by mistake. It starts shut, and stays
 * as this device last left it.
 */
export const ROLL_CARD_FOLDS: FoldSurface<"fail"> = { key: "rvtt.rollCardFolds", sections: ["fail"], starts: () => ({ fail: false }) };
export const rollCardFoldsSlot = foldsSlot(ROLL_CARD_FOLDS);
