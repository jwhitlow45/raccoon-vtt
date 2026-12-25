import type { ReactNode } from "react";
import { Fold } from "../../components/kinds/index.ts";

/** The folded parts of the Dice panel: a creature's groups by their fold's name, and Recent rolls. */
export const OPTION_FOLD = "[data-option-fold]";

/** The line that folds one, where focus goes. */
export const OPTION_FOLD_LINE = `${OPTION_FOLD} [data-kind="openLine"]`;

/**
 * A folded part of the Dice panel, one under the other with a line between
 * them. Its box is the group a roll's menu hands focus back to when the
 * roll's own button is gone (useRollModeMenu.tsx).
 */
export function OptionFold(props: { name: string; title: string; value?: string; fold: { open: boolean; onToggle(): void }; search?: string; children: ReactNode }) {
  return (
    <div data-panel-group="" data-option-fold={props.name} style={{ minWidth: 0 }}>
      <Fold title={props.title} value={props.value || undefined} search={props.search} {...props.fold}>
        {props.children}
      </Fold>
    </div>
  );
}
