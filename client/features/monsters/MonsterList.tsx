import type { CSSProperties } from "react";
import type { CustomMonster } from "#shared/model.ts";
import type { SrdMonster, StatBlockMonster } from "#shared/srd/monsters.ts";
import { sizeAndType } from "#shared/statBlock.ts";
import { GoRow } from "../../components/kinds/index.ts";
import { Row } from "../../components/Row.tsx";
import { Tag, TAGS_GAP } from "../../components/Tag.tsx";
import { theme } from "../../lib/theme.ts";

/**
 * The list a monster browser shows: the room's own monsters, marked, a
 * character's companion stat blocks, marked with whose they are, and the
 * SRD's, each a card row with its size, type and CR. The Monsters panel and
 * the stat block picker on a token share it.
 */

export const SIZE_WORD: Record<SrdMonster["size"], string> = {
  tiny: "Tiny",
  small: "Small",
  medium: "Medium",
  large: "Large",
  huge: "Huge",
  gargantuan: "Gargantuan",
};

/** The widest a tag naming a character draws in a row or field, so a long name leaves room for what the row is about. */
export const SOURCE_TAG_PX = 88;

export type Listed = { key: string; view: StatBlockMonster } & ({ source: "room"; monster: CustomMonster } | { source: "srd"; srd: SrdMonster });

/**
 * A row of any list: a room monster, an SRD monster, or a character's
 * companion stat block, which `tag` marks with whose it is, such as "Bree's"
 * (docs/design/design-v1-companion-stat-blocks.md 6.1). A known form in Take a
 * shape (docs/design/design-v1-known-forms.md 5.1 and 5.2) has its own name for
 * what a tap does, `label`, such as "Wild Shape as Wolf", and a `tag` for a
 * form the picked Druid level may not take. In the step that chooses them a
 * row is a toggle, `pressed`, and `disabled` once the list is full.
 */
export type ListedRow = { key: string; view: StatBlockMonster; source: "room" | "srd" | "block"; tag?: string; label?: string; pressed?: boolean; disabled?: boolean };

/**
 * Card rows, a gap apart, as every list of rows that are buttons is
 * (components/Row.tsx). With `subpages`, a pick opens the monster as the
 * panel's subpage, and each row carries its key as an opener id
 * ("monster-room:" and the room monster's id, or "monster-srd:" and the
 * SRD id), so Back finds it after an edit renames or moves it and tells
 * apart two monsters of one name (features/panels.ts useSubpageFocus).
 */
export function MonsterList(props: { items: readonly ListedRow[]; onPick(key: string): void; subpages?: boolean }) {
  return (
    <ul style={ROWS}>
      {props.items.map((m) => (
        <li key={m.key}>
          <MonsterRow item={m} onPick={props.onPick} subpages={props.subpages} />
        </li>
      ))}
    </ul>
  );
}

/** A list of card rows: a gap apart, with no bullets. */
export const ROWS: CSSProperties = { listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(1) };

/** One of MonsterList's rows, for a caller that keeps other rows in the same list, such as Take a shape's known forms step. */
export function MonsterRow(props: { item: ListedRow; onPick(key: string): void; subpages?: boolean }) {
  const m = props.item;
  const end = (
    <span style={{ display: "flex", alignItems: "center", gap: TAGS_GAP }}>
      {m.source === "room" ? (
        <RoomBadge />
      ) : m.tag ? (
        // A character's name, of any length: cut so the row keeps room for the block's own name. A known form's mark is a few fixed words that say why, such as "Over CR 1/4", so it reads whole.
        <Tag tone="muted" cut={m.source === "block" ? SOURCE_TAG_PX : undefined}>
          {m.tag}
        </Tag>
      ) : null}
      <span style={{ fontSize: theme.font.small, color: theme.color.textMuted, whiteSpace: "nowrap" }}>CR {m.view.cr}</span>
    </span>
  );
  if (m.pressed !== undefined || m.disabled) {
    return <Row onClick={() => props.onPick(m.key)} label={m.label} pressed={m.pressed} disabled={m.disabled} title={m.view.name} detail={sizeAndType(m.view)} trailing={end} />;
  }
  return (
    <GoRow index={!props.subpages} onClick={() => props.onPick(m.key)} label={m.label} opener={props.subpages ? `monster-${m.key}` : undefined} detail={sizeAndType(m.view)} value={end}>
      {m.view.name}
    </GoRow>
  );
}

/** Marks the room's own monster among the SRD's: a status, so a muted Tag rather than the accent, which means "act here". */
export function RoomBadge() {
  return <Tag tone="muted">This room</Tag>;
}
