import type { ComponentProps, ReactNode } from "react";
import { Fold } from "../../components/kinds/index.ts";
import { Markdown } from "../../components/Markdown.tsx";
import { AbilityGrid } from "../monsters/AbilityGrid.tsx";
import { SrdCredit, StatBlockView } from "../monsters/StatBlockView.tsx";
import { blockParts, namesWords } from "./blockParts.ts";
import { useFold } from "./useFold.ts";

/**
 * A creature's stat block on its token's panel, in parts that fold: what it
 * does in a fight first, then its abilities and skills, both open, so a save
 * is no tap farther than in a block shown whole, then its traits. Each says
 * what it holds while it is shut, and stays as this device left it. The
 * Monsters panel shows the block whole (monsters/StatBlockView.tsx), as this
 * does for one written without actions.
 */
export function MonsterParts(props: ComponentProps<typeof StatBlockView>) {
  const fold = useFold();
  const parts = blockParts(props.view.statBlock);
  if (!parts) return <StatBlockView {...props} />;
  const { abilities } = parts;
  return (
    <div style={{ minWidth: 0 }}>
      <Markdown text={parts.title} />
      <Fold level={4} title="Actions" value={namesWords(parts.actionNames)} {...fold("block.attacks")}>
        <Text>{parts.actions}</Text>
      </Fold>
      <Fold level={4} title="Abilities and skills" value={abilities.value} {...fold("block.abilities")}>
        <Text>{abilities.before}</Text>
        <AbilityGrid abilities={abilities.boxes} roll={props.roll} />
        <Text>{abilities.after}</Text>
      </Fold>
      {parts.traits === null ? null : (
        <Fold level={4} title="Traits" value={namesWords(parts.traitNames)} {...fold("block.traits")}>
          <Text>{parts.traits}</Text>
        </Fold>
      )}
      {props.source === "srd" && props.credit ? <SrdCredit /> : null}
    </div>
  );
}

/** The Markdown in a box of its own, so the fold's gaps see one thing. */
function Text(props: { children: string }): ReactNode {
  return props.children.trim() === "" ? null : (
    <div style={{ minWidth: 0 }}>
      <Markdown text={props.children} />
    </div>
  );
}
