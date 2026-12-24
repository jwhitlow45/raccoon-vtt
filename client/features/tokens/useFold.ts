import { usePreview } from "../dm/previewContext.ts";
import { usePanelFolds, type FoldKey } from "./panelFolds.ts";

/**
 * A fold of a creature's panel, page or card, as a Fold takes it. A viewer's
 * tap is what this device remembers. "View as a player" reads what is
 * stored and never writes it.
 */
export function useFold(): (key: FoldKey) => { open: boolean; onToggle(): void } {
  const { folds, slot } = usePanelFolds();
  const preview = usePreview() !== null;
  return (key) => ({ open: folds[key], onToggle: () => slot.tap(key, !folds[key], !preview) });
}
