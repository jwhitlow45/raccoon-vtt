import type { Character, RoomState } from "#shared/model.ts";
import type { TokenInput } from "#shared/protocol.ts";
import type { RoomScope } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions, You } from "../../state/types.ts";
import { placeOnGround } from "../movement/ground.ts";
import { clearMiddle } from "../placing/start.ts";
import { NO_ROOM, placementScene, playerToken } from "./playerCharacters.ts";
import { noRoomFor } from "./spots.ts";

/*
 * A player's token put down for a character of theirs. Apart from the
 * Characters panel, whose code loads when it opens, since the notice over a
 * new player's map places one with the panel closed (features/nextStep).
 */

/** The token a player puts down for a character of theirs, in the middle of the map they are looking at, or null with nothing to place. No room there is said here, for each way to ask. */
export function myToken(scope: RoomScope, ui: Pick<RoomUi, "notify">, input: Omit<Parameters<typeof playerToken>[0], "center"> & { view: Pick<RoomState, "buildChunks"> }): TokenInput | null {
  const token = playerToken({ ...input, center: clearMiddle(scope, input.scene.bounds) });
  if (token === NO_ROOM) {
    ui.notify(noRoomFor(input.character.name));
    return null;
  }
  return token && placeOnGround(input.view.buildChunks, token);
}

/**
 * Puts the token down and selects it. It goes on the floor they show, when
 * that is one of the players' scene (design-v1-floors.md 8.3). False when
 * nothing was placed: the room does not allow it, there is no scene for
 * players, the character is there already, or nothing there has room for it.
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
