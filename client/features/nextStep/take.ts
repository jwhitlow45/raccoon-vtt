import type { RoomScope } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions } from "../../state/types.ts";
import type { RoomViewStore } from "../../state/view.ts";
import { panelFocusSlot } from "../../pages/mapFocus.ts";
import { sendJoin } from "../encounter/joinAway.ts";
import { openNewCharacter } from "../tokens/characterPage.ts";
import { placeMine } from "../tokens/placeMine.ts";
import { focusPlaced } from "../tokens/placement.ts";
import { stepOf, type StepButton } from "./nextStep.ts";

type Page = {
  scope: RoomScope;
  room: Pick<RoomViewStore, "getState">;
  actions: Pick<RoomActions, "newId" | "dispatch">;
  ui: Pick<RoomUi, "openPanel" | "select" | "notify">;
};

/**
 * What a step's button does, the same from the notice and the toast of Find
 * my token. It reads the room as it is at the press, since a toast can
 * outlive the step it was made for, and then does nothing: a player the DM
 * gave a character meanwhile is not sent to make another. The button leaves
 * with its press, so focus goes where the step goes on: the panel it
 * opened, or the token it placed.
 */
export function takeStep(page: Page, does: StepButton["does"]): void {
  const { scope, room, actions, ui } = page;
  const { view, you, sceneId } = room.getState();
  if (!view || !you) return;
  switch (does.t) {
    case "create":
      if (stepOf({ view, you, sceneId }, false)?.kind !== "make") return;
      openNewCharacter(scope, ui, view.characters);
      scope.get(panelFocusSlot).focus?.("characters");
      return;
    case "place": {
      const character = view.characters[does.characterId];
      if (character && placeMine(scope, actions, ui, { view, you, shownId: sceneId, character })) focusPlaced(scope);
      return;
    }
    case "join": {
      const token = view.tokens[does.tokenId];
      if (!token) return;
      sendJoin(scope, room, actions, token);
      ui.openPanel("tracker");
      scope.get(panelFocusSlot).focus?.("tracker");
    }
  }
}
