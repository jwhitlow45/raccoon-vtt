import { useEffect, useRef, useState } from "react";
import type { EditRoom, EditTarget } from "#shared/edits.ts";
import { uuidv7 } from "#shared/ids.ts";
import type { OnRemint, OpRefusal } from "../../state/types.ts";
import { useRoomActions, useRoomView } from "../../state/view.ts";
import { draftsEdits, GONE, inSight, settleEdit, whyUnsaved, type Choice, type KeptEdit, type SaveHow, type Written } from "./kept.ts";
import { idOf, madeParts, type MakeOp } from "./parts.ts";
import type { PageSeen } from "./readers.ts";
import { useDraftsEdits, useEdits } from "./useEdits.ts";

/**
 * The save of an editor that fills a dialog or a sheet of its own. What
 * became of it is read from the edits this device keeps (kept.ts) by the
 * key of the draft, so an editor that a turn of the device draws afresh
 * with the same draft waits, asks and closes as the first one did. Where
 * the save meets someone else's change of the same thing, `clash` holds
 * both versions for the editor to show in place of its fields
 * (Versions.tsx VersionsPage), and the fields keep what was typed. One that
 * ends after the editor closed waits for its writer in Unsaved writing.
 */
export function useEditorSave(of: {
  name: string;
  /** Left out where the editor's draft is drawn once, and lives with it. */
  draft?: string;
  /** The editor closes as the save goes out, unless it goes nowhere. Otherwise it stays until the answer. */
  atOnce?: boolean;
  /** For an editor that can be drawn afresh with the same draft: whether it is still open, wherever it is drawn. */
  stillOpen?(): boolean;
  /** With the edit as the room took it, and null where the editor closes before that. */
  onSaved(edit: KeptEdit | null): void;
  onRefused?(refusal: OpRefusal): void;
  onRemint?: OnRemint;
  onDiscard(): void;
}) {
  const { kept, host, save } = useEdits();
  const actions = useRoomActions();
  const [own] = useState(uuidv7);
  const draft = of.draft ?? own;
  const { out, asks } = useDraftsEdits(draft);
  const problem = useRoomView((s) => (asks && s.view ? whyUnsaved(s.view, asks) : null));
  const [aside, setAside] = useState<string | null>(null);
  // Answers arrive between renders.
  const latest = useRef({ of, draft });
  latest.current = { of, draft };
  const drawn = useRef(true);
  const open = () => drawn.current || latest.current.of.stillOpen?.() === true;
  useEffect(() => {
    drawn.current = true;
    return () => {
      drawn.current = false;
      const left = open() ? null : draftsEdits(kept, latest.current.draft).asks;
      if (left) inSight(kept, host, left.id, false);
    };
  }, [kept, host]);

  const send = (go: (how: SaveHow) => void) => {
    let over = false;
    go({
      draft,
      onRemint: (ids) => latest.current.of.onRemint?.(ids),
      onEnd: (end) => {
        over = true;
        if (!open()) return false;
        if (end.kind === "saved") latest.current.of.onSaved(end.edit);
        else if (end.kind === "unsaved" && end.refusal) latest.current.of.onRefused?.(end.refusal);
        return end.kind === "unsaved";
      },
    });
    if (!over && of.atOnce) of.onSaved(null);
  };
  /** Lets go of what the room did not take of this draft, for an editor closed with its changes thrown away or with none. */
  const discard = () => {
    const { asks: left } = draftsEdits(kept, draft);
    if (left) settleEdit(kept, host, left, "discard");
  };
  const clash = asks && problem === null && asks.id !== aside ? asks : null;

  return {
    saving: out !== null,
    clash,
    /** Why the room does not have the last save, unless it met someone else's change. */
    problem: problem && (problem.startsWith("Not saved") ? problem : `Not saved. ${problem}`),
    /** Whether the thing left the room meanwhile. */
    gone: problem === GONE,
    /** A new thing's id: the one its last save had, which the room may come to hold after all, or one made now. The room takes a new id only within minutes of its making (docs/design/design-v1-player-limits.md 3.4), and an editor can stay open far longer. */
    newId: (): string => (asks?.make ? idOf(asks.target) : actions.newId()),
    back: () => setAside(clash?.id ?? null),
    discard,
    /** `seen` is a journal page as the person was shown it (readers.ts). */
    save(target: EditTarget, parts: Written["parts"], seen?: PageSeen) {
      if (Object.keys(parts).length > 0) return send((how) => save({ name: of.name, target, parts, ...(seen ? { seen } : {}) }, how));
      discard();
      of.onSaved(null);
    },
    /** Saves a new thing. */
    create(make: MakeOp) {
      send((how) => save({ name: of.name, ...madeParts(make), make }, how));
    },
    /** `drawn` is the room as the choice was drawn. */
    settle(choice: Choice, drawn: EditRoom) {
      if (clash && choice !== "discard") return send((how) => settleEdit(kept, host, clash, choice, how, drawn));
      discard();
      of.onDiscard();
    },
  };
}
