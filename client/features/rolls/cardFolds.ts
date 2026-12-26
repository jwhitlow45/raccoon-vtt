import { useState } from "react";
import { foldsSlot, useFolds, type FoldSurface } from "../../lib/folds.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";

/**
 * The one fold of a card that asks a player for a roll: Fail instead, which
 * few saves need and nobody should tap by mistake. It starts shut, and on a
 * new request as this device last left one.
 */
export const ROLL_CARD_FOLDS: FoldSurface<"fail"> = { key: "rvtt.rollCardFolds", sections: ["fail"], starts: () => ({ fail: false }) };
export const rollCardFoldsSlot = foldsSlot(ROLL_CARD_FOLDS);

/** Whether each creature's fold of each request stands open, for as long as this page is. */
const failFoldsSlot = scopeSlot(() => new Map<string, boolean>());

/**
 * Fail instead for one creature of one request (logic.ts draftKey). A card
 * that asks two creatures has two, and opening one leaves the other shut:
 * under it stands the button that fails that creature's save.
 */
export function useFailFold(key: string): { open: boolean; onToggle(): void } {
  const kept = useScoped(failFoldsSlot);
  const device = useFolds(rollCardFoldsSlot)("fail");
  const [open, setOpen] = useState(() => {
    const start = kept.get(key) ?? device.open;
    kept.set(key, start);
    return start;
  });
  return {
    open,
    onToggle() {
      const next = !open;
      kept.set(key, next);
      setOpen(next);
      if (device.open !== next) device.onToggle();
    },
  };
}
