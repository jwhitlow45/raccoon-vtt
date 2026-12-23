import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { useReloadHold } from "../../state/reloadHold.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { handoutDraftSlot } from "./draft.ts";

/**
 * What Show a handout says while a picture is on its way into its draft,
 * null with none. For the Room page rather than the form, since the upload
 * goes on when the form is gone, and the form that opens next is still busy
 * with it.
 */
export const handoutUploadSlot = scopeSlot(() => createStore<{ status: string | null }>(() => ({ status: null })));

/** Holds the page's own reload while a picture uploads, and while `open` says a form is up and it holds something picked or typed. Cancel closes a form and keeps its draft, but holds nothing more, as the notice's words promise. */
export function useHandoutHold(open: boolean): void {
  const dm = useRoomView((s) => s.you?.role === "dm");
  const uploading = useStore(useScoped(handoutUploadSlot), (s) => s.status !== null);
  const filled = useStore(useScoped(handoutDraftSlot), (s) => s.pick !== null || s.title.trim() !== "");
  useReloadHold(dm && (uploading || (open && filled)), uploading ? "upload" : "typed", uploading ? undefined : "show or cancel your handout");
}

/** The hold for the DM panel's form, beside the page: the draft stays open while its panel is shut, and an upload goes on. */
export function HandoutHold(): null {
  useHandoutHold(useStore(useScoped(handoutDraftSlot), (s) => s.open));
  return null;
}
