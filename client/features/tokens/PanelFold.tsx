import type { ReactNode } from "react";
import { GROUP_FOLD, InGroup } from "../../components/Panel.tsx";
import { Fold } from "../../components/kinds/index.ts";
import type { OwnIcon } from "../../components/kinds/signs.ts";
import { GAPS } from "../../lib/kindLooks.ts";

/** A fold's own line, in the box of its group (components/Panel.tsx GROUP_BOX): where focus goes once a press in the fold took its button away. */
export const FOLD_LINE = `${GROUP_FOLD}, [data-kind="openLine"]`;

/**
 * One of the folds of a creature's panel or page. Its sections part by space
 * alone, since the fold's line heads them.
 */
export function PanelFold(props: { title: string; value?: string; icon?: OwnIcon; fold: { open: boolean; onToggle(): void }; search?: string; children: ReactNode }) {
  return (
    <div data-panel-group="" style={{ minWidth: 0 }}>
      <Fold title={props.title} value={props.value} icon={props.icon} search={props.search} {...props.fold}>
        <InGroup.Provider value={true}>{props.children}</InGroup.Provider>
      </Fold>
    </div>
  );
}

/**
 * What a fight changes turn by turn, open under the name with no line of its
 * own: Hit Points, Conditions and the Reaction, one under the other.
 */
export function FightParts(props: { children: ReactNode }) {
  return (
    <InGroup.Provider value={true}>
      <div data-fight-parts="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: GAPS.groups, paddingBottom: GAPS.groups, minWidth: 0 }}>
        {props.children}
      </div>
    </InGroup.Provider>
  );
}
