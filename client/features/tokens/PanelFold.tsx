import type { ReactNode } from "react";
import { GROUP_FOLD, InGroup } from "../../components/Panel.tsx";
import { Fold } from "../../components/kinds/index.ts";
import type { OwnIcon } from "../../components/kinds/signs.ts";
import { GAPS } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";

/** A fold's own line, in the box of its group (components/Panel.tsx GROUP_BOX): where focus goes once a press in the fold took its button away. */
export const FOLD_LINE = `${GROUP_FOLD}, [data-kind="openLine"]`;

/**
 * One of the folds of a creature's panel or page. Its sections part by space
 * alone, since the fold's line heads them. `above` stands over that line
 * whether it is open or shut. `usesOf` marks the fold of a character's Uses,
 * whose line takes the focus of what `above` asked (combat/UsesSection.tsx usesHome).
 */
export function PanelFold(props: { above?: ReactNode; usesOf?: string; title: string; value?: string; icon?: OwnIcon; fold: { open: boolean; onToggle(): void }; search?: string; children: ReactNode }) {
  return (
    <div data-panel-group="" data-uses-of={props.usesOf} style={{ minWidth: 0 }}>
      {props.above}
      <Fold title={props.title} value={props.value} icon={props.icon} search={props.search} {...props.fold}>
        <InGroup.Provider value={true}>{props.children}</InGroup.Provider>
      </Fold>
    </div>
  );
}

/** Hit Points, open under the name with no line of its own. It takes no room while the section draws nothing (HpSection.tsx). */
export function HpPart(props: { children: ReactNode }) {
  return <InGroup.Provider value={true}>{props.children}</InGroup.Provider>;
}

/**
 * What else a fight changes turn by turn, open: Conditions and the
 * Reaction, one under the other. Under the stat block's fold (`line`) a line
 * parts them from it, as every fold's own line does. Under Hit Points,
 * which is open too, space alone does.
 */
export function FightParts(props: { line: boolean; children: ReactNode }) {
  return (
    <InGroup.Provider value={true}>
      <div
        data-fight-parts=""
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1fr)",
          gap: GAPS.groups,
          paddingTop: props.line ? GAPS.groups : GAPS.sections - GAPS.groups,
          paddingBottom: GAPS.groups,
          borderTop: props.line ? `${theme.line.border}px solid ${theme.color.border}` : undefined,
          minWidth: 0,
        }}
      >
        {props.children}
      </div>
    </InGroup.Provider>
  );
}
