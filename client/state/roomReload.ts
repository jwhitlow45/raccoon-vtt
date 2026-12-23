import { useStore } from "zustand";
import { usePreview } from "../features/dm/previewContext.ts";
import { unsavedChanges } from "../lib/chunkLoad.ts";
import type { RoomView } from "./types.ts";
import { useRoomStore } from "./view.ts";

/** What a Reload button in a room asks before it reloads (components/LoadBoundary.tsx ReloadButton). */
export type RoomReload = {
  pending: number;
  connection: RoomView["connection"];
  viewingAs: boolean;
  /** The button stands inside View as a player, so its reload closes the view and the page comes back as the DM's own. */
  leavesView: boolean;
};

/**
 * What this room's reload waits for. Inside View as a player that is the
 * DM's own room behind it: the reload takes that page too, with its
 * changes the server has not answered yet, and the preview's own store
 * never holds any (D-261223-135). The view being open holds nothing there,
 * since the DM pressed Reload in it.
 */
export function useRoomReload(): RoomReload {
  const preview = usePreview();
  const here = useRoomStore();
  const room = preview?.dmRoom ?? here;
  const pending = useStore(room, unsavedChanges);
  const connection = useStore(room, (s) => s.connection);
  const viewingAs = useStore(room, (s) => s.viewingAs === true);
  return { pending, connection, viewingAs: viewingAs && preview === null, leavesView: preview !== null };
}
