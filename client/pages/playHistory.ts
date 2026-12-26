import { usePreview } from "../features/dm/previewContext.ts";
import { EMPTY_HISTORY } from "../state/history.ts";
import { useRoomView } from "../state/view.ts";

/** One of the two as a button or a menu's row shows it: what it would take back or bring back, after the verb, and whether it can. */
type Step = { what: string; off: boolean };

/** The DM's Undo and Redo of play, for the top bar's buttons (RoomChrome.tsx UndoButtons) and for Redo's row in the DM menu where the bar has no room for it. */
export function usePlayHistory(): { undo: Step; redo: Step } {
  const history = useRoomView((s) => s.history ?? EMPTY_HISTORY);
  const online = useRoomView((s) => s.connection === "open");
  const held = useRoomView((s) => s.buildHeldSince !== undefined);
  const preview = usePreview() !== null;
  const disabled = !online || preview || history.pending > 0;
  const none = (direction: "undo" | "redo") => history.ready && !history.summary?.play[direction].head;
  const what = (direction: "undo" | "redo") => {
    const head = history.summary?.play[direction].head;
    return head ? `your last play or board change: ${head.label}` : "your last play or board change";
  };
  return {
    undo: { what: what("undo"), off: preview || (!held && (disabled || none("undo"))) },
    redo: { what: what("redo"), off: disabled || held || none("redo") },
  };
}
