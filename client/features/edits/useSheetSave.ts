import { useEffect, useRef, useState } from "react";
import { useAnswersOnceRead } from "../../components/useAnswers.ts";
import type { KeptEdit } from "./kept.ts";
import { joinPart, samePart, type SavedPart } from "./parts.ts";
import { useEdits } from "./useEdits.ts";

/** A list as the sheet opened on it, as the room holds it now, and as the sheet would save it. */
type Lists = { base: unknown; now: unknown; mine: unknown };

/**
 * What a sheet says of its list once someone changed it since the sheet
 * opened. `what` is the thing with its verb, "These classes have", and
 * `held` what the room holds, in words. The rest are the encounter editor's
 * (features/encounters/editing.ts elsewhereWords), which never say where,
 * since an Undo of the person's own makes a change too.
 */
export function sheetNews(what: string, part: SavedPart, { base, now, mine }: Lists, held: string): { replaces: boolean; text: string } | null {
  if (samePart(now, base) || samePart(now, mine) || samePart(mine, base)) return null;
  if (joinPart(part, base, now, mine) !== null) return { replaces: false, text: `${what} changed. Saving keeps those changes and adds yours.` };
  return { replaces: true, text: `${what} changed: ${held || "none"}. Saving replaces that with yours.` };
}

/**
 * The save of a sheet that sends a whole list and waits for the answer:
 * taken closes it, and one the room did not take leaves it open as it was,
 * with the reason. Closed before the answer comes, it leaves that to the
 * edits this device keeps (kept.ts).
 *
 * A press on Save that replaces someone's change counts only once the news of it has
 * stood there to be read. Until then the room refuses it like any other.
 */
export function useSheetSave(of: Pick<KeptEdit, "name" | "target"> & { part: SavedPart; news: { replaces: boolean; text: string } | null; onClose(): void }) {
  const { save } = useEdits();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const read = useAnswersOnceRead(of.news?.text ?? "");
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return {
    sending,
    error,
    setError,
    submit({ base, now, mine }: Lists) {
      setError(null);
      setSending(true);
      const from = of.news?.replaces && read(performance.now()) ? now : base;
      save({ name: of.name, target: of.target, parts: { [of.part]: { base: from, mine } } }, (end) => {
        if (!mounted.current) return false;
        if (end.kind === "saved") {
          of.onClose();
          return false;
        }
        setSending(false);
        setError(end.edit.why ?? null);
        return true;
      });
    },
  };
}
