import type { Character, RoomState } from "#shared/model.ts";
import type { TokenInput } from "#shared/protocol.ts";
import type { RoomScope } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions, You } from "../../state/types.ts";
import { requestPan } from "../encounter/pan.ts";
import { placeOnGround } from "../movement/ground.ts";
import { clearMiddle } from "../placing/start.ts";
import { knownGround } from "./knownGround.ts";
import { NO_GROUND, NO_ROOM, placementScene, playerToken } from "./playerCharacters.ts";
import { noRoomFor } from "./spots.ts";

/*
 * A player's token put down for a character of theirs. Apart from the
 * Characters panel, whose code loads when it opens, since the notice over a
 * new player's map places one with the panel closed (features/nextStep).
 */

/**
 * The token a player puts down for a character of theirs, as near the
 * middle of the map they are looking at as ownSpot.ts allows, or null with
 * nothing to place. A spot that is none is said here, for each way to ask.
 * So is where the map goes: with the middle black, the token may stand out
 * of sight.
 */
export function myToken(scope: RoomScope, ui: Pick<RoomUi, "notify">, input: Omit<Parameters<typeof playerToken>[0], "center">): TokenInput | null {
  const { view, scene, character } = input;
  const center = clearMiddle(scope, scene.bounds);
  const token = playerToken({ ...input, center });
  if (token === NO_ROOM) ui.notify(noRoomFor(character.name));
  if (token === NO_GROUND) ui.notify(noGroundFor(character.name));
  if (token === null || typeof token === "string") return null;
  if (knownGround(view, scene)?.at(center) === false) requestPan(scope, { sceneId: token.sceneId, how: "showIfHidden", tokenId: token.id, by: "hand" });
  return placeOnGround(view.buildChunks, token);
}

/** Why a player's character goes nowhere on a black map, without a word on what lies under it. */
export function noGroundFor(who: string): string {
  return `You can't see any of this map yet. The DM puts ${who} on it.`;
}

/**
 * Puts the token down and selects it. It goes on the floor they show, when
 * that is one of the players' scene (design-v1-floors.md 8.3). False when
 * nothing was placed: the room does not allow it, there is no scene for
 * players, the character is there already, or nothing there has room for it
 * or shows.
 */
export function placeMine(
  scope: RoomScope,
  actions: Pick<RoomActions, "newId" | "dispatch">,
  ui: Pick<RoomUi, "select" | "notify">,
  input: { view: RoomState; you: You; shownId: string | null; character: Character },
): boolean {
  const { view, you, character } = input;
  const scene = placementScene(view, input.shownId, you.role === "dm");
  const token = scene ? myToken(scope, ui, { view, scene, character, memberId: you.memberId, id: actions.newId() }) : null;
  if (!token || actions.dispatch({ t: "token.create", token }) === null) return false;
  ui.select(token.id, { opens: true });
  return true;
}
