import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { fieldStyle } from "../../components/Field.tsx";
import { useHeld } from "../../components/Held.tsx";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { SAVED_VALUE_ATTR } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";
import { useScoped } from "../../state/scope.ts";
import { useDraft } from "../tokens/ui.tsx";
import { inSight, keptEditsSlot, unsavedOf, unsavedText, type KeptEdit, type SaveEnd } from "./kept.ts";
import { joinPart, samePart, type SavedPart } from "./parts.ts";
import { useEdits } from "./useEdits.ts";
import { Versions } from "./Versions.tsx";

/** Which note a field writes. `name` is what it is called away from the field: "Card notes of Bree". */
export type NoteOf = { name: string; target: KeptEdit["target"]; part: SavedPart };

/** The versions of one part this device keeps unsaved. */
function useUnsavedHere({ target, part }: Pick<NoteOf, "target" | "part">): KeptEdit[] {
  const edits = useStore(useScoped(keptEditsSlot).store, (s) => s.edits);
  return useMemo(() => unsavedOf(edits).filter((e) => part in e.parts && samePart(e.target, target)), [edits, target, part]);
}

/** This much of the versions on the screen shows what they are and that there is a choice. */
const IN_SIGHT = 0.5;

/** One of them, under the field it was typed in. */
function Here({ edit }: { edit: KeptEdit }) {
  const { kept, host } = useEdits();
  const box = useRef<HTMLDivElement>(null);
  const latest = useRef(edit);
  latest.current = edit;
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return inSight(kept, host, latest.current, false);
    const observer = new IntersectionObserver((entries) => inSight(kept, host, latest.current, entries.at(-1)!.intersectionRatio >= IN_SIGHT), { threshold: IN_SIGHT });
    observer.observe(box.current!);
    return () => {
      observer.disconnect();
      if (kept.untold.has(latest.current.id)) inSight(kept, host, latest.current, false);
    };
  }, [kept, host]);
  return (
    <div ref={box} style={{ marginTop: theme.space(2) }}>
      <Versions edit={edit} />
    </div>
  );
}

/**
 * A note as a field of several lines, saved as the person leaves it. What
 * they typed is theirs from the first key on: a change saved elsewhere
 * meanwhile is said under the field, never put into it, and leaving the
 * field joins the two or shows both (kept.ts). `clean` gives the text as
 * the room stores it, where that is not every text a person may type.
 */
export function NoteField(props: { of: NoteOf; label: string; value: string; rows?: number; maxLength: number; placeholder?: string; clean?(typed: string): string }) {
  const { of, label, value } = props;
  const { save } = useEdits();
  const [draft, setDraft, focus, leave, box] = useDraft(value);
  // What the note held where the typing began, null while nobody types.
  const [base, setBase] = useState<string | null>(null);
  const disabled = useHeld(false);
  const typing = useRef(false);
  const stop = () => {
    typing.current = false;
    setBase(null);
  };
  // The field shows the room's note again however a save ended, unless the person types on: a version of theirs that is not in it stands under the field.
  const unsaved = useUnsavedHere(of);
  const now = useRef(of);
  now.current = of;
  const ended = (end: SaveEnd) => {
    if (!typing.current) focus.reset();
    const stands = box.current !== null && now.current.part === of.part && samePart(now.current.target, of.target);
    return end.kind === "unsaved" && stands ? "here" : undefined;
  };
  const commit = () => {
    stop();
    const mine = props.clean ? props.clean(draft) : draft;
    save({ name: of.name, target: of.target, parts: { [of.part]: { base: base ?? value, mine } } }, ended);
  };
  leave.current = commit;
  const changed = base !== null && base !== value && draft !== value;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)" }}>
      <textarea
        ref={box}
        aria-label={label}
        value={draft}
        {...{ [SAVED_VALUE_ATTR]: value }}
        rows={props.rows ?? 3}
        maxLength={props.maxLength}
        placeholder={props.placeholder}
        disabled={disabled}
        onFocus={focus.onFocus}
        onChange={(e) => {
          if (base === null) setBase(value);
          typing.current = true;
          focus.onType();
          setDraft(e.target.value);
        }}
        onBlur={() => {
          if (focus.onBlur()) commit();
        }}
        // Enter adds a line here, so only Escape is ours. It drops the edit.
        onKeyDown={(e) => {
          if (focus.onKeyDown(e)) stop();
        }}
        style={{ ...fieldStyle({ disabled }), width: "100%", padding: theme.space(3), resize: "vertical", lineHeight: theme.leading.body }}
      />
      {/* On the page before it has words, or a screen reader would miss them. */}
      <div role="status" style={{ position: "relative", fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted, marginTop: changed ? theme.space(1) : 0 }}>
        {changed ? (joinPart(of.part, base, value, draft) ? KEEPS : ASKS) : null}
        {/* The versions under it are seen, and a screen reader hears of them here. */}
        {unsaved.length > 0 ? <span style={VISUALLY_HIDDEN}>{unsavedText(unsaved)}</span> : null}
      </div>
      {unsaved.map((edit) => (
        <Here key={edit.id} edit={edit} />
      ))}
    </div>
  );
}

/** Under the field, so what is being typed never moves. The encounter editor's words (features/encounters/editing.ts elsewhereWords). */
export const KEEPS = "This note has changed. Saving keeps those changes and adds yours.";
export const ASKS = "This note has changed where you changed it. Once you leave the field, both versions show here to choose from.";
