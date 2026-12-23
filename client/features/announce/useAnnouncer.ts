import { useEffect } from "react";
import { speechRootsSlot } from "../../lib/modalDialog.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomStore, useRoomUi } from "../../state/view.ts";
import { subscribeSayMoves, sayMoves } from "../device/settings.ts";
import { viewAsSlot } from "../dm/viewAs.tsx";
import { ownNamesSlot } from "../log/ownNames.ts";
import { createHostReader, type HostState } from "./host.ts";
import { lifeAcksSlot } from "./lifeAcks.ts";
import { announcerSlot } from "./service.ts";
import { shownCardsSlot } from "./shownCards.ts";

/**
 * Runs the announcer's reader for this Room page. Mounted above the page's
 * gates (Room.tsx Announcements), so its cursor and baseline stay current
 * behind a blackout and an ended page, and never in "view as a player",
 * whose Room is a preview (A11).
 */
export function useAnnounceHost(): void {
  const store = useRoomStore();
  const scope = useRoomScope();
  const ui = useRoomUi();
  useEffect(() => {
    const announcer = scope.get(announcerSlot);
    const viewAs = scope.get(viewAsSlot);
    const shown = scope.get(shownCardsSlot);
    const speech = scope.get(speechRootsSlot);
    const own = scope.get(ownNamesSlot);
    const acks = scope.get(lifeAcksSlot);
    const read = createHostReader({
      announcer,
      previewing: () => viewAs.store.getState().target !== null,
      sayMoves,
      shownCards: () => {
        const { cards, root } = shown.getState();
        if (!root || root.closest("[inert]") !== null) return [];
        // Behind a modal the card is out of reach, so it says nothing for the room.
        const top = speech.top();
        return top === null || top.contains(root) ? cards : [];
      },
      ownNames: () => own.getState().names,
      acks: { load: acks.load, keys: () => acks.store.getState().keys },
      notify: (text) => ui.notify(text, "info"),
    });
    const now = () => read(store.getState() as HostState);
    now();
    const offs = [store.subscribe(now), viewAs.store.subscribe(now), subscribeSayMoves(now)];
    return () => {
      for (const off of offs) off();
    };
  }, [store, scope, ui]);
}
