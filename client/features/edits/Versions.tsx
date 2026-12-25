import type { CSSProperties, ReactNode } from "react";
import { Act, Acts, aboutOf, Remove } from "../../components/kinds/index.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { markedLines } from "./join.ts";
import { chosen, settleEdit, TOO_LONG_TOGETHER, type Choice, type KeptEdit } from "./kept.ts";
import { joinPart, partName, partNow, partWords, samePart, type SavedPart } from "./parts.ts";
import { useEdits } from "./useEdits.ts";

/**
 * One text or list its writer saved and the room does not hold: why, their
 * version, and beside it the room's where both changed the same thing, with
 * the ways to settle it. In the field it was typed in, and in the dialog
 * Unsaved writing (Unsaved.tsx).
 */
export function Versions(props: { edit: KeptEdit }) {
  const { edit } = props;
  const { kept, host } = useEdits();
  const room = useRoomView((s) => s.view);
  if (!room) return null;
  const parts = (Object.entries(edit.parts) as [SavedPart, { base: unknown; mine: unknown }][]).map(([part, { base, mine }]) => {
    const now = partNow(room, edit.target, part);
    return { part, base, mine, now, clashes: now !== undefined && joinPart(part, base, now, mine) === null };
  });
  const gone = parts.some((p) => p.now === undefined);
  const clashes = parts.some((p) => p.clashes);
  // Only where they meet is there something to choose, and what else was written goes with any choice.
  const shown = clashes ? parts.filter((p) => p.clashes) : parts.filter((p) => !samePart(p.now, p.mine));
  const [mine, rest] = [chosen(room, edit, "mine"), chosen(room, edit, "theirs")];
  const settle = (choice: Choice) => settleEdit(kept, host, edit, choice);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <p style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body }}>{gone ? GONE : mine === null ? TOO_LONG_TOGETHER : (edit.why ?? (clashes ? CHANGED : NEVER))}</p>
      {shown.map((p) => (
        <div key={p.part} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
          {partName(edit.target, p.part) ? <h4 style={{ margin: 0, fontSize: theme.font.body14 }}>{partName(edit.target, p.part)}</h4> : null}
          {p.clashes ? <Version title="In the room" base={p.base} value={p.now} part={p.part} /> : null}
          <Version title="Yours" base={p.base} value={p.mine} part={p.part} />
        </div>
      ))}
      <Acts label={edit.name}>
        {gone ? null : clashes ? (
          <>
            {chosen(room, edit, "both") ? <Act onClick={() => settle("both")}>Keep both</Act> : null}
            {mine ? <Act onClick={() => settle("mine")}>Use yours</Act> : null}
            {rest && Object.keys(rest).length > 0 ? <Act onClick={() => settle("theirs")}>Use the room's</Act> : null}
          </>
        ) : mine ? (
          <Act onClick={() => settle("mine")}>Save yours</Act>
        ) : null}
        <Remove about={aboutOf(edit.id)} onRemove={() => settle("discard")}>
          Discard yours
        </Remove>
      </Acts>
    </div>
  );
}

const GONE = "What this belongs to is no longer in the room.";
const CHANGED = "The room's version changed too, in the same place. Changes in other places are kept whichever you use.";
const NEVER = "This did not reach the room.";

function Version(props: { title: string; part: SavedPart; base: unknown; value: unknown }): ReactNode {
  const { title, part } = props;
  const lines = markedLines(partWords(part, props.base), partWords(part, props.value));
  return (
    <figure style={{ margin: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
      <figcaption style={{ fontSize: theme.font.small, fontWeight: theme.weight.strong }}>{title}</figcaption>
      {/* Focusable, since a long one scrolls and holds nothing that takes the focus. */}
      <div tabIndex={0} role="group" aria-label={title} style={BOX}>
        {lines.every(({ line }) => line === "") ? (
          <span style={{ color: theme.color.textMuted }}>Nothing written.</span>
        ) : (
          lines.map(({ line, changed }, i) => (
            <div key={i} data-changed={changed ? "" : undefined} style={changed ? CHANGED_LINE : LINE}>
              {line === "" ? "\u00a0" : line}
            </div>
          ))
        )}
      </div>
    </figure>
  );
}

const BOX: CSSProperties = {
  maxHeight: "30vh",
  overflowY: "auto",
  overscrollBehavior: "contain",
  padding: theme.space(2),
  border: `${theme.line.border}px solid ${theme.color.border}`,
  borderRadius: theme.radius.md,
  fontSize: theme.font.body14,
  lineHeight: theme.leading.body,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
  userSelect: "text",
  WebkitUserSelect: "text",
};
const LINE: CSSProperties = { color: theme.color.textMuted, paddingInlineStart: theme.space(2), borderInlineStart: "3px solid transparent" };
const CHANGED_LINE: CSSProperties = { ...LINE, color: theme.color.text, borderInlineStartColor: theme.color.accent };
