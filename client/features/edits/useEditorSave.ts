import { useEffect, useRef, useState } from "react";
import type { EditTarget } from "#shared/edits.ts";
import type { OpRefusal } from "../../state/types.ts";
import { usePreview } from "../dm/previewContext.ts";
import { GONE, isGone, meets, settleEdit, type Choice, type KeptEdit, type KeptParts, type OnSaveEnd, type SaveEnd } from "./kept.ts";
import { exposed, type PageSeen } from "./readers.ts";
import { useEdits } from "./useEdits.ts";

/**
 * The save of an editor that fills a dialog of its own: it sends the parts
 * the person changed, each with what it was made from. Where the save meets
 * someone else's change of the same thing, `clash` holds both versions for
 * the editor to show in place of its fields (Versions.tsx VersionsPage), and
 * the fields keep what was typed. One that ends after the editor closed
 * waits for its writer in Unsaved writing (kept.ts).
 */
export function useEditorSave(of: {
  name: string;
  target: EditTarget;
  /** The editor closes as the save goes out, unless it goes nowhere. Otherwise it stays until the answer. */
  atOnce?: boolean;
  /** For an editor that a turn of the device draws afresh with the same draft: whether it is still open then, to close as the room has the save. */
  stillOpen?(): boolean;
  onSaved(): void;
  /** The fields stay, with why. Without words the answer was lost, and the room does not hold it. */
  onProblem(why: string | undefined, refusal: OpRefusal | undefined): void;
  onDiscard(): void;
}) {
  const { kept, host, save } = useEdits();
  // In "view as a player" nothing is sent, and the preview says so itself.
  const viewingAs = usePreview() !== null;
  const [saving, setSaving] = useState(false);
  const [clash, setClash] = useState<KeptEdit | null>(null);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  // Answers arrive between renders.
  const latest = useRef(of);
  latest.current = of;

  const ended = (end: SaveEnd): boolean => {
    if (end.kind === "saved") {
      setSaving(false);
      if (open.current || latest.current.stillOpen?.()) latest.current.onSaved();
      return false;
    }
    if (!open.current) return false;
    setSaving(false);
    const { edit } = end;
    const room = host.room.getState().view;
    const gone = room !== null && isGone(room, edit);
    const refusal = end.refusal ?? (gone ? { code: "gone" as const, message: GONE, text: GONE } : undefined);
    const met = !refusal && room !== null && meets(room, edit);
    setClash(met ? edit : null);
    const shows = room && exposed(room, edit);
    if (!met && !viewingAs) latest.current.onProblem(edit.why ?? (shows ? `Not saved. ${shows}` : undefined), refusal);
    return true;
  };
  const send = (go: (onEnd: OnSaveEnd) => void) => {
    let over = false;
    setSaving(true);
    go((end) => {
      over = true;
      return ended(end);
    });
    if (!over && of.atOnce) of.onSaved();
  };

  return {
    saving,
    clash,
    back: () => setClash(null),
    /** `seen` is a journal page as the person was shown it (readers.ts). */
    save(parts: KeptParts, seen?: PageSeen) {
      if (Object.keys(parts).length === 0) return of.onSaved();
      send((onEnd) => save({ name: of.name, target: of.target, parts, ...(seen ? { seen } : {}) }, onEnd));
    },
    settle(choice: Choice) {
      if (choice === "discard" || !clash) return of.onDiscard();
      send((onEnd) => settleEdit(kept, host, clash, choice, onEnd));
    },
  };
}
