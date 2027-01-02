import { useEffect } from "react";
import { useStore } from "zustand";
import type { AssetRow } from "../../../lib/api.ts";
import { useRoomScope, type RoomScope } from "../../../state/scope.ts";
import { useRoomStore, useRoomUi, useRoomView } from "../../../state/view.ts";
import { tokenImageNow } from "../../images/library.ts";
import { builderSlot } from "../store.ts";
import { libraryFootprint, ROOM_IMAGE, type ChosenArt } from "./rules.ts";
import { stampSlot } from "./store.ts";

/*
 * One of the room's images that was the stamp to place before a reload
 * (docs/design/design-v1-reload-keeps.md 3). Nothing in the room's state
 * says that an unused image is still there, and a co-DM may have deleted
 * it, after which the server refuses each stamp of it. So it is chosen
 * again only once the room's list of images has it.
 */

/** The list's answer. An image that is gone gives Select in Stamp mode, as a tool comes back with its choices or not at all. In another mode only the stamp goes, since the mode in use needs none, and so it does under the open picker, where the DM is choosing another already. */
export function imageAnswered(scope: RoomScope, ui: { setTool(id: string): void }, unseen: ChosenArt, row: Pick<AssetRow, "id" | "width" | "height"> | null): void {
  const { store } = scope.get(stampSlot);
  const now = store.getState();
  if (now.unseen !== unseen) return;
  store.setState({ unseen: null });
  // Another stamp was picked while the list was on its way.
  if (now.chosen !== null) return;
  if (row) store.setState({ chosen: { art: { assetId: row.id }, ...libraryFootprint(row.width, row.height), name: ROOM_IMAGE } });
  else if (!now.pickerOpen && scope.get(builderSlot).store.getState().mode === "stamp") ui.setTool("select");
}

/** Asks the list while the builder's row is drawn. An image not yet seen goes with the tool, or the tool would be put down the next time it is taken up. */
export function useKeptImage(): void {
  const scope = useRoomScope();
  const room = useRoomStore();
  const ui = useRoomUi();
  const roomId = useRoomView((s) => s.roomId);
  const { store } = scope.get(stampSlot);
  const unseen = useStore(store, (s) => s.unseen);
  useEffect(() => {
    if (unseen === null || !("assetId" in unseen.art)) return;
    let asking = true;
    void tokenImageNow(roomId, unseen.art.assetId).then((row) => {
      if (asking) imageAnswered(scope, ui, unseen, row);
    });
    return () => {
      asking = false;
      if (room.getState().local.tool !== "build") store.setState({ unseen: null });
    };
  }, [unseen, roomId, scope, ui, room, store]);
}
