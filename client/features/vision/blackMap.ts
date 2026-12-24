import { sightOf, viewMapsOf } from "#shared/keys.ts";
import type { RoomState, Scene } from "#shared/model.ts";
import { parseSenses, type Senses } from "#shared/rules/vision.ts";
import { visionOn } from "./sightMode.ts";

/*
 * Whether a scene's map is all black. A new player took it for a broken
 * page, and a DM had no way to know (scenes/blackForPlayers.ts). Read from
 * one copy of the room alone, a player's or a DM's, so a player's answer
 * holds nothing their map does not show them already.
 */

/**
 * How long the map must have been black before anybody is told. A move to a
 * scene, whose sight comes a moment after it, or a door that shuts for a
 * moment says nothing.
 */
export const BLACK_MS = 3_000;

type Tiles = Readonly<Record<string, unknown>> | undefined;

/** Whether a map of tiles holds one of the scene. A tile with nothing revealed or seen in it is never kept (shared/model.ts FogTile, SightTile). */
function anyTile(tiles: Tiles, sceneId: string): boolean {
  const prefix = `${sceneId}:`;
  for (const key in tiles) if (key.startsWith(prefix)) return true;
  return false;
}

/** Whether nothing of the scene's map shows in this copy: it has fog, no spot is revealed or explored, and with party vision nobody sees one now. */
export function mapIsBlack(view: RoomState, scene: Pick<Scene, "id" | "fogEnabled" | "vision">): boolean {
  if (!scene.fogEnabled) return false;
  if (anyTile(view.fogTiles, scene.id) || anyTile(view.exploredTiles, scene.id) || anyTile(viewMapsOf(view).exploredAny, scene.id)) return false;
  return !(visionOn(scene) && anyTile(sightOf(view), scene.id));
}

/** Whether a creature sees nothing on a scene that is Dark for want of a light: it carries none and has no sense that does without. */
export function needsLight(of: { light?: { bright: number; dim: number } | undefined; senses: Senses }): boolean {
  const { light, senses } = of;
  const lit = light !== undefined && (light.bright > 0 || light.dim > 0);
  return !lit && senses.darkvision === 0 && senses.blindsight === 0 && senses.truesight === 0;
}

/** The senses of an actor as its line on the sheet gives them. */
export const sensesOf = (actor: { senses?: unknown } | undefined): Senses => parseSenses(actor?.senses);
