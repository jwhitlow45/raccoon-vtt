import type { ReactNode } from "react";
import { Fold } from "../../components/kinds/index.ts";

/** The folded parts of the Dice panel: a creature's groups by their fold's name, and Recent rolls. */
export const OPTION_FOLD = "[data-option-fold]";

/** One of them by its fold's name. */
export const optionFold = (name: string) => `[data-option-fold="${name}"]`;

const FOLD_LINE = '[data-kind="openLine"]';

/** The line that folds one, where focus goes: any of them, or the one named. */
export const OPTION_FOLD_LINE = `${OPTION_FOLD} ${FOLD_LINE}`;
export const optionFoldLine = (name: string) => `${optionFold(name)} ${FOLD_LINE}`;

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
