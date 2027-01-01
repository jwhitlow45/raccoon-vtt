import { useCallback } from "react";
import { openlySeen } from "../../canvas/firstSight.ts";
import { fitSlot } from "../../canvas/fitSlot.ts";
import { scopeSlot, useRoomScope } from "../../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi } from "../../state/view.ts";
import { usePreview } from "../dm/previewContext.ts";
import { sayFindNone } from "../nextStep/take.ts";
import { findTokenCamera, nextOwnToken } from "./findToken.ts";

/**
 * The token Find my token found last, one for the Room: the top bar's
 * button, the name menu's item and the search's row go through one cycle of
 * the player's tokens. Held by each, a menu that closes with its pick would
 * find the first token every time.
 */
const findSlot = scopeSlot(() => ({ lastId: null as string | null }));

/**
 * What a press of Find my token does, the same from the top bar, the name
 * menu and the search: the next token the player owns on this scene comes
 * to the middle of the map nothing covers, zoomed in until it is easy to
 * see (findToken.ts), selected and with its action bar open, so the next
 * tap is the thing they came to do.
 *
 * With none here it says the step that gets them one, with its button
 * where one press does it (features/nextStep), even after they dismissed
 * the notice that says the same: a press asks. The toast goes once another
 * press would say something else.
 */
export function useFindMine(): () => void {
  const store = useRoomStore();
  const ui = useRoomUi();
  const actions = useRoomActions();
  const scope = useRoomScope();
  const preview = usePreview() !== null;
  return useCallback(() => {
    const { view, you, sceneId } = store.getState();
    if (!view || !you || !sceneId) return;
    const last = scope.get(findSlot);
    const token = nextOwnToken({ view, sceneId, memberId: you.memberId, lastId: last.lastId });
    if (!token) {
      sayFindNone({ scope, room: store, actions, ui }, preview);
      return;
    }
    last.lastId = token.id;
    // A token on another floor this device holds: that floor shows first, and the camera stays, since floors line up square for square (docs/design/design-v1-floors.md 7.3, D-261107-222).
    if (token.sceneId !== sceneId) actions.showFloor(token.sceneId, [token.id]);
    // A tap on the token, as the tracker row does, but one that never takes it out of a Multi-select group.
    ui.bring(token.id);
    // Its ring where it draws at the zoom found, on a platform, down in a pit or high in the air: a player's own token always stands.
    scope.get(fitSlot).show?.(token.sceneId, (now) => {
      const there = now.token(token.id);
      return there ? findTokenCamera(now, now.pick, there) : null;
    }, (room) => openlySeen(room, token.id));
  }, [store, ui, actions, scope, preview]);
}
