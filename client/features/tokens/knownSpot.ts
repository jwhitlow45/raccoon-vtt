import { FOG_SUBCELLS, type RoomState } from "#shared/model.ts";
import { placedOnHex } from "#shared/rules/footprint.ts";
import { isHex, sceneGrid, type Grid } from "#shared/rules/grid.ts";
import { hexAt, hexCenter, type HexGrid } from "#shared/rules/hex.ts";
import { standsInScene } from "#shared/rules/sceneEdge.ts";
import { freeAt, occupiedBoxes, type Bounds, type Point } from "./factory.ts";
import type { Box, KnownGround } from "./knownGround.ts";
import { standsClear, type SpotsScene } from "./spots.ts";

/**
 * The spot for a creature nearest a point, anywhere on the ground that
 * shows, or null where none of it holds one. A free space that no wall runs
 * through comes first, however far, then one with somebody on it. Only a
 * creature too large for every such space leans through the walls, over the
 * middle of a square, as one does in a passage it is put down in (spots.ts).
 * Where so little shows that it holds no square's middle either, the spot is
 * off the grid, over any part that shows.
 */
export function knownSpot(view: RoomState, scene: SpotsScene, ground: KnownGround, to: Point, size: Bounds): Point | null {
  const { inside, clear, onGrid, overSquares, overParts } = spotKinds(view, scene, size);
  const free = freeAt(sceneGrid(scene), size, occupiedBoxes(Object.values(view.tokens), scene.id));
  return (
    ground.nearest(to, size, onGrid, (p) => inside(p) && free(p) && clear.body(p)) ??
    ground.nearest(to, size, onGrid, (p) => inside(p) && clear.body(p)) ??
    ground.nearest(to, size, overSquares, (p) => inside(p) && clear.foot(p)) ??
    ground.nearest(to, size, overParts, (p) => inside(p) && clear.beside(p))
  );
}

/**
 * Whether `knownSpot` finds any, without looking for the nearest. A space
 * with somebody on it counts there, so no token matters here. The spots over
 * the middles of squares read no wall and are there on nearly every map, so
 * they are asked first.
 */
export function holdsSpot(view: Pick<RoomState, "tokens" | "buildChunks">, scene: SpotsScene, ground: KnownGround, size: Bounds): boolean {
  const { inside, clear, onGrid, overSquares, overParts } = spotKinds(view, scene, size);
  return (
    ground.any(size, overSquares, (p) => inside(p) && clear.foot(p)) ||
    ground.any(size, onGrid, (p) => inside(p) && clear.body(p)) ||
    ground.any(size, overParts, (p) => inside(p) && clear.beside(p))
  );
}

/** The spots a creature this size may stand on, by kind, and what each has to pass. */
function spotKinds(view: Pick<RoomState, "tokens" | "buildChunks">, scene: SpotsScene, size: Bounds) {
  const grid = sceneGrid(scene);
  return {
    clear: standsClear(view, scene, size),
    inside: (p: Point) => standsInScene(grid, scene.bounds, { size: "custom", ...size, ...p }),
    onGrid: gridSpots(grid, size),
    overSquares: middleSpots(grid, size),
    overParts: latticeSpots(PART, overMiddle({ x: PART / 2, y: PART / 2 }, size), size),
  };
}

/** The fog's sub-cell, the smallest part of a map that shows. */
const PART = 1 / FOG_SUBCELLS;

type Spots = (box: Box) => Generator<Point>;

/** Every spot on the scene's grid for a creature this size, as a drop snaps it, with its middle in the box. */
function gridSpots(grid: Grid, size: Bounds): Spots {
  if (isHex(grid)) return hexSpots(grid, size, (hex) => placedOnHex(grid, { size: "custom", ...size, x: 0, y: 0 }, hex));
  const step = Math.min(size.w, size.h) < 1 ? 0.5 : 1;
  return latticeSpots(step, { x: 0, y: 0 }, size);
}

/** The spots over the middle of each square or hex. */
function middleSpots(grid: Grid, size: Bounds): Spots {
  if (isHex(grid)) return hexSpots(grid, size, (hex) => overMiddle(hexCenter(grid, hex), size));
  return latticeSpots(1, overMiddle({ x: 0.5, y: 0.5 }, size), size);
}

const overMiddle = (p: Point, size: Bounds) => ({ x: p.x - size.w / 2, y: p.y - size.h / 2 });

function latticeSpots(step: number, from: Point, size: Bounds): Spots {
  return function* (box) {
    const first = { x: from.x + size.w / 2, y: from.y + size.h / 2 };
    for (let j = Math.ceil((box.y - first.y) / step); first.y + j * step < box.y + box.h; j++) {
      for (let i = Math.ceil((box.x - first.x) / step); first.x + i * step < box.x + box.w; i++) yield { x: from.x + i * step, y: from.y + j * step };
    }
  };
}

function hexSpots(grid: HexGrid, size: Bounds, spotOn: (hex: { col: number; row: number }) => Point): Spots {
  return function* (box) {
    // A Large creature's middle is a corner of its hex, which can lie in the row or column just before the box.
    const [a, b] = [hexAt(grid, box), hexAt(grid, { x: box.x + box.w, y: box.y + box.h })];
    for (let row = a.row - 1; row <= b.row + 1; row++) {
      for (let col = a.col - 1; col <= b.col + 1; col++) {
        const spot = spotOn({ col, row });
        const [x, y] = [spot.x + size.w / 2, spot.y + size.h / 2];
        if (x >= box.x && y >= box.y && x < box.x + box.w && y < box.y + box.h) yield spot;
      }
    }
  };
}
