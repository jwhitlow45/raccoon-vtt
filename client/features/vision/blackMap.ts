import { sightOf, viewMapsOf } from "#shared/keys.ts";
import type { FogTile, RoomState, Scene } from "#shared/model.ts";
import { perPlayerScene } from "#shared/project.ts";
import { decodeTile, showsSpot } from "#shared/rules/fog.ts";
import { parseSenses, seenFogBits, type Senses } from "#shared/rules/vision.ts";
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

/** Whether a map of tiles shows a spot of the scene inside its map. `bitsOf` reads a tile in the fog's bit layout, null for one that can't be read. */
function anySpot<T>(tiles: Readonly<Record<string, T | undefined>> | undefined, scene: Pick<Scene, "id" | "bounds">, bitsOf: (tile: T) => Uint8Array | null): boolean {
  const prefix = `${scene.id}:`;
  for (const key in tiles) {
    const tile = tiles[key];
    if (!tile || !key.startsWith(prefix)) continue;
    const [tx = NaN, ty = NaN] = key.slice(prefix.length).split(",").map(Number);
    if (showsSpot(bitsOf(tile), tx, ty, scene.bounds)) return true;
  }
  return false;
}

const fogBits = (tile: FogTile) => decodeTile(tile.bits);

/**
 * Whether nothing of the scene's map shows in this copy: it has fog, no spot
 * is revealed or explored, and with party vision nobody sees one now.
 * `sharedOnly` leaves out, on a scene with sight for each player, what one
 * of them alone explored or sees, which a DM's copy holds beside the rest.
 */
export function mapIsBlack(view: RoomState, scene: Pick<Scene, "id" | "fogEnabled" | "vision" | "bounds">, sharedOnly = false): boolean {
  if (!scene.fogEnabled) return false;
  const { exploredAny, sightAll } = viewMapsOf(view);
  const apart = sharedOnly && perPlayerScene(scene);
  if ([view.fogTiles, view.exploredTiles, apart ? undefined : exploredAny].some((tiles) => anySpot(tiles, scene, fogBits))) return false;
  return !(visionOn(scene) && anySpot(apart ? sightAll : sightOf(view), scene, seenFogBits));
}

/** Whether a creature sees nothing on a scene that is Dark for want of a light: it carries none and has no sense that does without. */
export function needsLight(of: { light?: { bright: number; dim: number } | undefined; senses: Senses }): boolean {
  const { light, senses } = of;
  const lit = light !== undefined && (light.bright > 0 || light.dim > 0);
  return !lit && senses.darkvision === 0 && senses.blindsight === 0 && senses.truesight === 0;
}

/** The senses of an actor as its line on the sheet gives them. */
export const sensesOf = (actor: { senses?: unknown } | undefined): Senses => parseSenses(actor?.senses);
