import { sightOf, tileKey } from "#shared/keys.ts";
import { FOG_SUBCELLS, type RoomState, type Scene } from "#shared/model.ts";
import { decodeTile, getBit, TILE_CELLS, TILE_SUB, tilesAcross } from "#shared/rules/fog.ts";
import { seenFogBits } from "#shared/rules/vision.ts";
import { visionOn } from "../vision/sightMode.ts";
import type { Bounds, Point } from "./factory.ts";

/**
 * The ground a player's copy of the room shows on a scene with fog. Its fog
 * tiles hold what the DM revealed and what was explored as one, and with
 * party vision its sight holds what is seen now. On a per-player scene both
 * are this player's own.
 */
export type KnownGround = {
  /** Whether the ground right under a point shows. */
  at(p: Point): boolean;
  /**
   * The spot of a creature this size nearest a point, by its middle, whose
   * middle shows and which `takes` takes, or null. `spots` gives the spots
   * whose middles lie in a box. Only the tiles that show something are read,
   * the nearest first, and none past the best spot found.
   */
  nearest(to: Point, size: Bounds, spots: (box: Box) => Iterable<Point>, takes: (p: Point) => boolean): Point | null;
  /** Whether there is any such spot, from the first one found. */
  any(size: Bounds, spots: (box: Box) => Iterable<Point>, takes: (p: Point) => boolean): boolean;
};

export type Box = Point & Bounds;

/** Null where the scene has no fog, so all of it shows. */
export function knownGround(view: RoomState, scene: Pick<Scene, "id" | "bounds" | "fogEnabled" | "vision">): KnownGround | null {
  if (!scene.fogEnabled) return null;
  const sight = visionOn(scene) ? sightOf(view) : undefined;
  const { bounds } = scene;
  const read = new Map<string, Uint8Array[]>();
  const layersOf = (key: string): Uint8Array[] => {
    let layers = read.get(key);
    if (!layers) {
      const [fog, seen] = [view.fogTiles[key], sight?.[key]];
      read.set(key, (layers = [fog && decodeTile(fog.bits), seen && seenFogBits(seen)].filter((bits) => !!bits)));
    }
    return layers;
  };
  const shows = (sx: number, sy: number) => {
    const [tx, ty] = [Math.floor(sx / TILE_SUB), Math.floor(sy / TILE_SUB)];
    return layersOf(tileKey(scene.id, tx, ty)).some((bits) => getBit(bits, sx - tx * TILE_SUB, sy - ty * TILE_SUB));
  };
  const at = (p: Point) => p.x > 0 && p.y > 0 && p.x < bounds.w && p.y < bounds.h && touched(p.y).every((sy) => touched(p.x).every((sx) => shows(sx, sy)));
  return groundOf(bounds, at, () => {
    const prefix = `${scene.id}:`;
    const keys = new Set([...Object.keys(view.fogTiles), ...Object.keys(sight ?? {})].filter((key) => key.startsWith(prefix)));
    return [...keys].map((key) => key.slice(prefix.length).split(",").map(Number));
  });
}

/** All of a map, for one that hides nothing of itself. */
export function wholeGround(bounds: Bounds): KnownGround {
  const at = (p: Point) => p.x > 0 && p.y > 0 && p.x < bounds.w && p.y < bounds.h;
  return groundOf(bounds, at, () => Array.from({ length: tilesAcross(bounds.h) }, (_, ty) => Array.from({ length: tilesAcross(bounds.w) }, (_, tx) => [tx, ty])).flat());
}

/** The ground `at` says, found in `tiles`, which come as their two numbers and are cut to the map. */
function groundOf(bounds: Bounds, at: KnownGround["at"], tiles: () => number[][]): KnownGround {
  const boxes = () =>
    tiles().flatMap(([tx = NaN, ty = NaN]): Box[] => {
      const [x, y] = [tx * TILE_CELLS, ty * TILE_CELLS];
      const box = { x, y, w: Math.min(TILE_CELLS, bounds.w - x), h: Math.min(TILE_CELLS, bounds.h - y) };
      return box.w > 0 && box.h > 0 ? [box] : [];
    });
  return {
    at,
    nearest(to, size, spots, takes) {
      let best: Point | null = null;
      let least = Infinity;
      for (const { box, away } of boxes().map((box) => ({ box, away: fromBox(to, box) })).sort((a, b) => a.away - b.away)) {
        if (away >= least) break;
        const here: { spot: Point; away: number }[] = [];
        for (const spot of spots(box)) {
          const middle = { x: spot.x + size.w / 2, y: spot.y + size.h / 2 };
          const far = (middle.x - to.x) ** 2 + (middle.y - to.y) ** 2;
          if (far < least && at(middle)) here.push({ spot, away: far });
        }
        const found = here.sort((a, b) => a.away - b.away).find((one) => takes(one.spot));
        if (found) ({ spot: best, away: least } = found);
      }
      return best;
    },
    any(size, spots, takes) {
      for (const box of boxes()) for (const spot of spots(box)) if (at({ x: spot.x + size.w / 2, y: spot.y + size.h / 2 }) && takes(spot)) return true;
      return false;
    },
  };
}

/** How far a point is from a box, squared. */
function fromBox(p: Point, box: Box): number {
  const [dx, dy] = [Math.max(box.x - p.x, 0, p.x - box.x - box.w), Math.max(box.y - p.y, 0, p.y - box.y - box.h)];
  return dx * dx + dy * dy;
}

/** The fog sub-cells a coordinate touches: two where it lies on a line between them, as the middle of a square does. */
function touched(v: number): number[] {
  const sub = v * FOG_SUBCELLS;
  const [before, after] = [Math.ceil(sub) - 1, Math.floor(sub)];
  return before === after ? [after] : [before, after];
}
