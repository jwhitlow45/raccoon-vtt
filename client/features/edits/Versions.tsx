import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { useStore } from "zustand";
import type { EditRoom } from "#shared/edits.ts";
import type { RoomState } from "#shared/model.ts";
import { ownEntry } from "#shared/records.ts";
import { Act, Acts, aboutOf, Remove } from "../../components/kinds/index.ts";
import { useAnswersOnceRead } from "../../components/useAnswers.ts";
import { copyText, SELECTED_NOTE, type CopyResult } from "../../lib/clipboard.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { askWords, CHOICES, choicesOf, GONE, isGone, mayStillSave, settleEdit, type Choice, type KeptEdit } from "./kept.ts";
import { markedPart, partIn, partName, partWords, samePart, type SavedPart } from "./parts.ts";
import { pageSeen } from "./readers.ts";
import { useEdits } from "./useEdits.ts";

/** What `settle` hears of a press: `drawn` is the room as the versions and the words beside them showed it. */
type OnSettle = (choice: Choice, drawn: EditRoom) => void;

/**
 * One text or list its writer saved and the room does not hold: why, their
 * version, and beside it the room's where both changed the same thing, with
 * the ways to settle it. One still on its way, with no copy on the device,
 * is there to be copied. In the field it was typed in, in the dialog
 * Unsaved writing (Unsaved.tsx), and in an editor whose Save it met, which
 * sees to the choice itself (`onSettle`).
 */
export function Versions(props: { edit: KeptEdit; onSettle?: OnSettle }) {
  const { edit } = props;
  const { kept, host } = useEdits();
  const room = useRoomView((s) => s.view);
  const you = useRoomView((s) => s.you);
  const loose = useStore(kept.store, (s) => s.loose.has(edit.id));
  if (!room) return null;
  if (edit.sent !== null) return <Yours edit={edit} why={`${ON_ITS_WAY} ${LOOSE}`} />;
  const settle = props.onSettle ?? ((choice: Choice, drawn: EditRoom) => settleEdit(kept, host, edit, choice, {}, drawn));
  const discard = (
    <Remove about={aboutOf(edit.id, edit.parts)} onRemove={() => settle("discard", room)}>
      Discard yours
    </Remove>
  );
  const gone = isGone(room, edit);
  if (gone || !mayStillSave(room, you, edit)) {
    const why = gone ? GONE : NOT_YOURS;
    return (
      <Yours edit={edit} why={loose ? `${why} ${LOOSE}` : why}>
        {discard}
      </Yours>
    );
  }
  return (
    <Ways edit={edit} room={room} loose={loose} settle={settle}>
      {discard}
    </Ways>
  );
}

function Ways({ edit, room, loose, settle, children }: { edit: KeptEdit; room: RoomState; loose: boolean; settle: OnSettle; children: ReactNode }) {
  const copy = useCopy(edit);
  const parts = (Object.entries(edit.parts) as [SavedPart, { base: unknown; mine: unknown }][]).map(([part, { base, mine }]) => {
    const { now, joined } = partIn(room, edit, part);
    // A date has no version of the room's beside it: the time moves by itself, and it is only the calendar under it that changed.
    return { part, base, mine, now, clashes: joined === null && part !== "at" };
  });
  const clashes = parts.some((p) => p.clashes);
  // Only where they meet is there something to choose, and what else was written goes with any choice, but for a date, which goes with the calendar it was typed in.
  const shown = clashes ? parts.filter((p) => p.clashes || p.part === "at") : parts.filter((p) => !samePart(p.now, p.mine));
  const ways = choicesOf(room, edit);
  const may = ways.some(([prefer]) => prefer === "mine");
  const why = askWords(room, edit);
  // A choice is one of what stood here, once it could be read, and of all that goes with it. Of a journal page the words are about all that is on it.
  const page = edit.target.t === "journal.update" ? ownEntry(room.journal, edit.target.pageId) : undefined;
  const read = useAnswersOnceRead(aboutOf(why, edit.parts, shown.map((p) => p.now), page && pageSeen(page)));
  const press = (choice: Choice) => (e: MouseEvent) => {
    if (read(e.timeStamp)) settle(choice, room);
  };
  return (
    <div ref={copy.box} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      <p style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body }}>{loose ? `${why} ${LOOSE}` : why}</p>
      {shown.map((p) => (
        <div key={p.part} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
          {partName(edit.target, p.part) ? <h4 style={{ margin: 0, fontSize: theme.font.body14 }}>{partName(edit.target, p.part)}</h4> : null}
          {p.clashes ? <Version title="In the room" base={p.base} value={p.now} part={p.part} paired /> : null}
          <Version title="Yours" base={p.base} value={p.mine} part={p.part} paired={p.clashes} />
        </div>
      ))}
      <Acts label={edit.name}>
        {clashes ? (
          ways.map(([prefer]) => (
            <Act key={prefer} onClick={press(prefer)}>
              {CHOICES[prefer]}
            </Act>
          ))
        ) : may ? (
          <Act onClick={press("mine")}>Save yours</Act>
        ) : null}
        {loose ? copy.act : null}
        {children}
      </Acts>
      {loose ? copy.said : null}
    </div>
  );
}

/** The page of an editor whose Save met someone else's change of the same thing. It takes the focus, since the Save that brought it up is gone. */
export function VersionsPage(props: { edit: KeptEdit; onSettle: OnSettle }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus({ preventScroll: true }), []);
  return (
    <div ref={box} tabIndex={-1} role="group" aria-label="Not saved" style={{ outline: "none" }}>
      <Versions {...props} />
    </div>
  );
}

/** What a person wrote where it can no longer be saved, to be copied out. */
export function Yours(props: { edit: KeptEdit; why?: string; children?: ReactNode }) {
  const { edit } = props;
  const copy = useCopy(edit);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
      {props.why ? <p style={{ margin: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body }}>{props.why}</p> : null}
      <div ref={copy.box} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(2) }}>
        {copy.parts.map((p) => (
          <Version key={p.part} title={p.name === null ? "Yours" : `Yours: ${p.name}`} base={p.base} value={p.mine} part={p.part} />
        ))}
      </div>
      <Acts label={edit.name}>
        {copy.act}
        {props.children}
      </Acts>
      {copy.said}
    </div>
  );
}

/** Copies all of an edit, or selects `box` where the browser copies nothing. */
function useCopy(edit: KeptEdit) {
  const room = useRoomView((s) => s.view);
  const [copied, setCopied] = useState<CopyResult | "failed" | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const parts = (Object.entries(edit.parts) as [SavedPart, { base: unknown; mine: unknown }][]).map(([part, { base, mine }]) => ({ part, base, mine, name: partName(edit.target, part) }));
  const text = parts.map((p) => (p.name === null ? "" : `${p.name}\n`) + partWords(p.part, p.mine, room)).join("\n\n");
  return {
    box,
    parts,
    act: (
      <Act icon="copy" faces={COPY_FACES} onClick={() => void copyText(text, box.current).then(setCopied)}>
        {copied === "copied" ? "Copied" : "Copy yours"}
      </Act>
    ),
    said: <div role="status" style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>{copied === "selected" ? SELECTED_NOTE : null}</div>,
  };
}

const COPY_FACES = [{ icon: "copy", words: "Copied" }] as const;
const ON_ITS_WAY = "The room has not answered yet.";
const NOT_YOURS = "You can no longer change this, so it cannot be saved.";
const UNMARKED = "Too long to mark what changed.";
const LOOSE = "This device could not store it. It is only on this page.";

/** `paired` stands over or under the other version, so both are short enough to leave the buttons that choose in sight. */
function Version(props: { title: string; part: SavedPart; base: unknown; value: unknown; paired?: boolean }): ReactNode {
  const { title, part } = props;
  const room = useRoomView((s) => s.view);
  const { base, value } = props;
  // The room is a new one with every change in it, and only these three give a part its words.
  const [members, monsters, sounds] = [room?.members, room?.monsters, room?.sounds];
  const { lines, marked } = useMemo(() => markedPart(part, base, value, members && monsters && sounds ? { members, monsters, sounds } : null), [part, base, value, members, monsters, sounds]);
  return (
    <figure style={{ margin: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(1) }}>
      <figcaption style={{ fontSize: theme.font.small }}>
        <strong style={{ fontWeight: theme.weight.strong }}>{title}</strong>
        {marked ? null : <span style={{ color: theme.color.textMuted }}>{` ${UNMARKED}`}</span>}
      </figcaption>
      {/* Focusable, since a long one scrolls and holds nothing that takes the focus. */}
      <div tabIndex={0} role="group" aria-label={title} style={props.paired ? { ...BOX, maxHeight: "20vh" } : BOX}>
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
