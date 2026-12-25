import { useCallback, useSyncExternalStore, type RefObject } from "react";
import { speechRootsSlot } from "../../lib/modalDialog.ts";
import { useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";

/**
 * Whether the reader can see Chat now, for what counts as read once it has
 * been in Chat's view. They can't
 * - while Chat is closed, or behind another tab of the side panel (`shown`),
 * - while the page itself is hidden, as behind another browser tab,
 * - under View as a player, a whole Room page over the DM's own, which is no
 *   modal of this room's (PlayerPreview.tsx `speech`),
 * - under anything modal: a dialog, a handout, the X-card, a sheet. One that
 *   Chat itself is in, as a phone's sheet that fills the screen, hides
 *   nothing of it.
 */
export function useChatInSight(chat: RefObject<Element | null>, shown: boolean): boolean {
  const modals = useScoped(speechRootsSlot);
  const viewingAs = useRoomView((s) => s.viewingAs === true);
  const subscribe = useCallback(
    (changed: () => void) => {
      const leave = modals.subscribe(changed);
      document.addEventListener("visibilitychange", changed);
      return () => {
        leave();
        document.removeEventListener("visibilitychange", changed);
      };
    },
    [modals],
  );
  const open = useCallback(() => {
    const top = modals.top();
    return document.visibilityState !== "hidden" && (top === null || top.contains(chat.current));
  }, [modals, chat]);
  return useSyncExternalStore(subscribe, open, () => false) && shown && !viewingAs;
}
