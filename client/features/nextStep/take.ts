import type { RoomScope } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions } from "../../state/types.ts";
import type { RoomViewStore } from "../../state/view.ts";
import { panelFocusSlot } from "../../pages/mapFocus.ts";
import { sendJoin } from "../encounter/joinAway.ts";
import { openNewCharacter } from "../tokens/characterPage.ts";
import { placeMine } from "../tokens/placeMine.ts";
import { focusPlaced } from "../tokens/placement.ts";
import { announcerSlot } from "../announce/service.ts";
import { nextStepSlot } from "./memory.ts";
import { findNone, saysNoToken, stepOf, type StepButton } from "./nextStep.ts";

type Page = {
  scope: RoomScope;
  room: Pick<RoomViewStore, "getState">;
  actions: Pick<RoomActions, "newId" | "dispatch" | "showFloor">;
  ui: Pick<RoomUi, "openPanel" | "select" | "notify">;
};

type AskingPage = Page & { room: Pick<RoomViewStore, "getState" | "subscribe">; ui: Pick<RoomUi, "notify" | "dismissToast"> };

/**
 * What a step's button does, the same from the notice and the toast of Find
 * my token. It reads the room as it is at the press, since a button stands
 * until the page is drawn again, and then does nothing: a player the DM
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

/**
 * Find my token's toast when the player has none here: the step that gets
 * them one, with its button. It stands only while another press would say
 * the same. A token that comes onto the map, from the notice, the player's
 * other device or the DM, takes the toast away at once, so its words are
 * never false and its button never does nothing.
 *
 * While the notice that says the same step stands, no toast repeats it: the
 * notice wears a ring for a moment and is said again. A toast that came first
 * goes as that notice shows (NextStepNotice.tsx).
 *
 * It watches the room itself and not from a component, since the top bar
 * may leave the page while the toast stands.
 */
export function sayFindNone(page: AskingPage, preview: boolean): void {
  const { scope, room, ui } = page;
  const said = findNone(room.getState(), preview);
  if (!said) return;
  const memory = scope.get(nextStepSlot);
  if (memory.drawn && saysNoToken(memory.drawn)) {
    memory.point?.();
    scope.get(announcerSlot).say([{ key: `find-none:${++memory.pointed}`, text: memory.drawn.words, channel: "room", kind: "notice" }]);
    return;
  }
  const { text, button } = said;
  ui.notify(text, "info", undefined, button ? { label: button.text, run: () => takeStep(page, button.does) } : undefined);
  const toast = room.getState().toasts.find((t) => t.text === text);
  if (!toast) return;
  const end = () => {
    stop();
    ui.dismissToast(toast.id);
  };
  const stop = room.subscribe((s) => {
    if (!s.toasts.some((t) => t.id === toast.id)) return stop();
    const now = findNone(s, preview);
    if (now?.text !== text || !sameButton(now.button, button)) end();
  });
  memory.endToast = end;
}

/** Two characters may have one name, so a button's words do not tell whose it is. */
function sameButton(a: StepButton | null, b: StepButton | null): boolean {
  return JSON.stringify(a?.does) === JSON.stringify(b?.does);
}
