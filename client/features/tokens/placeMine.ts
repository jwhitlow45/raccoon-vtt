import type { Character, RoomState } from "#shared/model.ts";
import type { RoomScope } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions, You } from "../../state/types.ts";
import { requestPan } from "../encounter/pan.ts";
import { placeOnGround } from "../movement/ground.ts";
import { clearMiddle } from "../placing/start.ts";
import { knownGround } from "./knownGround.ts";
import { placementScene, playerToken } from "./playerCharacters.ts";
import { noRoomFor } from "./spots.ts";

/*
 * A player's token put down for a character of theirs. Apart from the
 * Characters panel, whose code loads when it opens, since the notice over a
 * new player's map places one with the panel closed (features/nextStep).
 */

/** Why a player's character goes nowhere, by what ownSpot.ts answers and without a word on what a black map hides. */
export function notPlacedWords(why: "noRoom" | "noGround", who: string): string {
  return why === "noRoom" ? noRoomFor(who) : `You can't see any of this map yet. The DM puts ${who} on it.`;
}

/**
 * Puts a player's token down where ownSpot.ts says, selects it and takes
 * the device to it: to its floor where that is not the one they show, and
 * the map to the token where the middle they look at is black. Each way to
 * ask comes here, the form that makes the character too. False when nothing
 * was placed, with the words said where there is a reason: the room does not
 * allow it, there is no scene for players, the character is there already,
 * or nothing there has room for it or shows.
 */
export function placeMine(
  scope: RoomScope,
  actions: Pick<RoomActions, "newId" | "dispatch" | "showFloor">,
  ui: Pick<RoomUi, "select" | "notify">,
  input: { view: RoomState; you: You; shownId: string | null; character: Character },
): boolean {
  const { view, you, shownId, character } = input;
  const scene = placementScene(view, shownId, you.role === "dm");
  if (!scene) return false;
  const center = clearMiddle(scope, scene.bounds);
  const made = playerToken({ view, scene, character, memberId: you.memberId, center, id: actions.newId() });
  if (made === null) return false;
  if (typeof made === "string") {
    ui.notify(notPlacedWords(made, character.name));
    return false;
  }
  const token = placeOnGround(view.buildChunks, made);
  if (actions.dispatch({ t: "token.create", token }) === null) return false;
  // A floor the player picked would hold otherwise, since the creature their device follows may be new and on the floor it followed already.
  if (shownId !== null && token.sceneId !== shownId) actions.showFloor(token.sceneId, [token.id]);
  ui.select(token.id, { opens: true });
  if (knownGround(view, scene)?.at(center) === false) requestPan(scope, { sceneId: token.sceneId, how: "showIfHidden", tokenId: token.id, by: "hand" });
  return true;
}
