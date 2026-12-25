import type { ReactNode } from "react";
import { Help } from "../../components/Panel.tsx";
import { theme } from "../../lib/theme.ts";
import { NoteField, type NoteOf } from "../edits/NoteField.tsx";
import { Section } from "./ui.tsx";

/**
 * A token's notes in one section (features section 5,
 * docs/design/design-v1-token-panel.md 3.8): one for everyone who can see the
 * token, such as "wears the stolen guard's tabard", the card's notes,
 * which the DM and the card's owners read, and one for the DM alone, such
 * as "the real duke is in the cellar". The first is the token's own
 * `notes`, which the DM and the token's owners write. The card's are its
 * actor's `notes`. The last is its actor's `dmNotes`, which no player
 * projection carries (design 7.3), so it shows only on a DM's device.
 * Each starts two rows tall and still resizes, and none replaces what
 * someone else wrote there meanwhile (features/edits/NoteField.tsx).
 *
 * Players who cannot write the note read it as text, and see no section at
 * all while there is nothing for them.
 */
export function TokenNotes(props: {
  notes: string | undefined;
  canEdit: boolean;
  /** Where the note for everyone is saved. */
  of: NoteOf;
  /** The card's notes, for the DM and the card's owners whose copy holds them, as a field or as text. */
  card?: ReactNode;
  /** The DM's note, shown and written only when the viewer is a DM. */
  dm: { notes: string; of: NoteOf } | null;
}) {
  const { notes, canEdit, dm } = props;
  if (!canEdit && !notes && !dm && !props.card) return null;
  return (
    // No label of its own: the Notes group's heading names it.
    <Section>
      <Labeled label="For everyone" hint={canEdit ? "Every player who can see this token reads it." : undefined}>
        {canEdit ? (
          <NoteField of={props.of} label="Note for everyone" rows={2} value={notes ?? ""} maxLength={4000} placeholder="What anyone at the table may know" clean={(typed) => (typed.trim() ? typed : "")} />
        ) : (
          <p style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{notes || "None."}</p>
        )}
      </Labeled>
      {props.card ? (
        <Labeled label="On the card" hint="The DM and whoever owns this card read it.">
          {props.card}
        </Labeled>
      ) : null}
      {dm ? (
        <Labeled label="For DMs only" hint="Never sent to players, the token's owners included.">
          <NoteField of={dm.of} label="Note for DMs only" rows={2} value={dm.notes} maxLength={4000} placeholder="Only DMs see this" />
        </Labeled>
      ) : null}
    </Section>
  );
}

/** A note's audience above it, since a text box needs the panel's full width. */
function Labeled(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div style={{ display: "grid", gap: theme.space(1) }}>
      <div style={{ display: "grid", gap: theme.space(0.5) }}>
        <div style={{ fontSize: theme.font.body14 }}>{props.label}</div>
        {props.hint ? <Help>{props.hint}</Help> : null}
      </div>
      {props.children}
    </div>
  );
}
