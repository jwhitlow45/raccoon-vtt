import { stableStringify } from "#shared/project.ts";
import { useNewsOnceRead } from "../../components/useAnswers.ts";
import type { KeptEdit } from "./kept.ts";
import { joinPart, samePart, type SavedPart } from "./parts.ts";
import { useEditorSave } from "./useEditorSave.ts";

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
 * with the reason.
 *
 * A press on Save that replaces someone's change counts only once the news
 * of it has stood there to be read. Until then the room refuses it like any
 * other, and one pressed under the keyboard, which hides the news, brings
 * it up.
 */
export function useSheetSave(of: Pick<KeptEdit, "name" | "target"> & { part: SavedPart; now: unknown; news: { replaces: boolean; text: string } | null; onClose(): void }) {
  const edit = useEditorSave({ name: of.name, onSaved: of.onClose, onDiscard: of.onClose });
  const news = useNewsOnceRead(of.news ? stableStringify([of.news, of.now]) : "");
  return {
    sending: edit.saving,
    error: edit.problem,
    discard: edit.discard,
    onNews: news.onNews,
    submit({ base, now, mine }: Lists) {
      if (of.news && news.brings()) return;
      const from = of.news?.replaces && news.answers(performance.now()) ? now : base;
      edit.save(of.target, { [of.part]: { base: from, mine } });
    },
  };
}
