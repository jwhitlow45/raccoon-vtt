import { LIMITS } from "#shared/limits.ts";
import type { Character, RoomState, Scene } from "#shared/model.ts";
import { floorsOf, onPlayersScene } from "#shared/rules/floors.ts";
import type { TokenInput } from "#shared/protocol.ts";
import { ownsCharacter } from "./access.ts";
import { characterToken, sizeFootprint, type Point } from "./factory.ts";
import { spotsRound, type SpotsScene } from "./spots.ts";

/**
 * A player's own characters, when the room lets players create them
 * (`playersCreateCharacters`, features 15). The server decides for real
 * (shared/permissions.ts). These only keep the buttons honest about it.
 */

type View = Pick<RoomState, "meta" | "characters" | "members" | "tokens" | "scenes">;

/** Whether this player may make another character now, and why not when they may not. */
export function newCharacterState(view: View, memberId: string): { allowed: true } | { allowed: false; reason: "off" | "full" } {
  if (view.meta.settings.playersCreateCharacters !== true) return { allowed: false, reason: "off" };
  const owned = Object.values(view.characters).filter((c) => !!c && ownsCharacter(memberId, c)).length;
  return owned >= LIMITS.charactersPerPlayer ? { allowed: false, reason: "full" } : { allowed: true };
}

/** Whether the character already has a token on the scene. */
export function onScene(view: Pick<RoomState, "tokens">, characterId: string, sceneId: string): boolean {
  return Object.values(view.tokens).some((t) => !!t && t.sceneId === sceneId && "ref" in t.actor && t.actor.ref === characterId);
}

/** Whether the character has a token on any floor of the scene, the one a player's copy holds. */
export function onSceneFloors(view: Pick<RoomState, "tokens" | "scenes">, characterId: string, sceneId: string): boolean {
  return floorsOf(view, sceneId).some((floor) => onScene(view, characterId, floor.id));
}

/**
 * The floor a player's new token goes on (docs/design/design-v1-floors.md
 * 8.3): the floor they show while it is a floor of the players' scene they
 * hold, else the start floor (always, for a DM). A player's copy holds exactly their floors.
 */
export function placementScene(view: Pick<RoomState, "meta" | "scenes">, shownId: string | null, dm = false): Scene | undefined {
  const start = view.meta.playerSceneId;
  if (!start) return undefined;
  // A DM placing a token for a player puts it where the players start, not on a floor they may be looking at in private.
  const shown = !dm && shownId ? view.scenes[shownId] : undefined;
  return shown && onPlayersScene(view, shown.id) ? shown : view.scenes[start];
}

export const NO_ROOM = "noRoom";

/**
 * The token a player puts on the map for their own character: at the middle
 * of what they are looking at, moved aside from other tokens on that side of
 * the walls they know, and kept inside the scene, as the server requires.
 * Null when the room does not allow it or the character is there already,
 * and NO_ROOM where nothing on that side of the walls holds it.
 */
export function playerToken(input: {
  view: View & Pick<RoomState, "buildChunks">;
  scene: SpotsScene;
  character: Pick<Character, "id" | "name" | "size" | "defaultImage" | "ownerIds">;
  memberId: string;
  center: Point;
  id: string;
}): TokenInput | typeof NO_ROOM | null {
  const { view, scene, character } = input;
  if (view.meta.settings.playersCreateCharacters !== true || !onPlayersScene(view, scene.id)) return null;
  if (!ownsCharacter(input.memberId, character) || onSceneFloors(view, character.id, scene.id)) return null;
  const [at] = spotsRound(view, scene, { center: input.center, footprint: sizeFootprint(character.size) });
  return at ? characterToken(view, character, { id: input.id, sceneId: scene.id, at }) : NO_ROOM;
}
