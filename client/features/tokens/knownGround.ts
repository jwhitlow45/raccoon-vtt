import { sightOf, tileKey } from "#shared/keys.ts";
import { FOG_SUBCELLS, type RoomState, type Scene } from "#shared/model.ts";
import { decodeTile, getBit, TILE_SUB } from "#shared/rules/fog.ts";
import { seenFogBits } from "#shared/rules/vision.ts";
import { visionOn } from "../vision/sightMode.ts";
import type { Point } from "./factory.ts";

/**
 * The ground a player's copy of the room shows on a scene with fog. Its fog
 * tiles hold what the DM revealed and what was explored as one, and with
 * party vision its sight holds what is seen now. On a per-player scene both
 * are this player's own.
 */
export type KnownGround = {
  /** Whether the ground right under a point shows. */
  at(p: Point): boolean;
  /** The middle of the nearest square whose middle shows, or null on a map that shows none. */
  nearest(to: Point): Point | null;
};

/** Null where the scene has no fog, so all of it shows. */
export function knownGround(view: RoomState, scene: Pick<Scene, "id" | "bounds" | "fogEnabled" | "vision">): KnownGround | null {
  if (!scene.fogEnabled) return null;
  const sight = visionOn(scene) ? sightOf(view) : undefined;
  const read = new Map<string, Uint8Array[]>();
  const layersOf = (tx: number, ty: number): Uint8Array[] => {
    const key = tileKey(scene.id, tx, ty);
    let layers = read.get(key);
    if (!layers) {
      const [fog, seen] = [view.fogTiles[key], sight?.[key]];
      read.set(key, (layers = [fog && decodeTile(fog.bits), seen && seenFogBits(seen)].filter((bits) => !!bits)));
    }
    return layers;
  };
  const shows = (sx: number, sy: number) => {
    const [tx, ty] = [Math.floor(sx / TILE_SUB), Math.floor(sy / TILE_SUB)];
    return layersOf(tx, ty).some((bits) => getBit(bits, sx - tx * TILE_SUB, sy - ty * TILE_SUB));
  };
  const at = (p: Point) => p.x > 0 && p.y > 0 && p.x < scene.bounds.w && p.y < scene.bounds.h && touched(p.y).every((sy) => touched(p.x).every((sx) => shows(sx, sy)));
  return {
    at,
    nearest(to) {
      let best: Point | null = null;
      let least = Infinity;
      for (let y = 0.5; y < scene.bounds.h; y++) {
        for (let x = 0.5; x < scene.bounds.w; x++) {
          const away = (x - to.x) ** 2 + (y - to.y) ** 2;
          if (away >= least || !at({ x, y })) continue;
          best = { x, y };
          least = away;
        }
      }
      return best;
    },
  };
}

/** The fog sub-cells a coordinate touches: two where it lies on a line between them, as the middle of a square does. */
function touched(v: number): number[] {
  const sub = v * FOG_SUBCELLS;
  const [before, after] = [Math.ceil(sub) - 1, Math.floor(sub)];
  return before === after ? [after] : [before, after];
}
