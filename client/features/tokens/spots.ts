import { chunkKey } from "#shared/keys.ts";
import { CHUNK_CELLS, type RoomState, type Scene } from "#shared/model.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import { hexAt, hexCenter } from "#shared/rules/hex.ts";
import { coreWalled, ownWalk, pointClear, walkEnds } from "#shared/rules/movement.ts";
import { MOVEMENT, stepOffWalls } from "#shared/rules/segments.ts";
import { PILLAR_INSET, sceneWalls, type WallSet } from "#shared/rules/walls.ts";
import { occupiedBoxes, spreadPositions, type Bounds, type Point, type TapSide } from "./factory.ts";

export type SpotsView = Pick<RoomState, "tokens" | "buildChunks">;
export type SpotsScene = Pick<Scene, "id" | "bounds" | "gridShape" | "autoWalls">;

/**
 * Where `count` creatures of one footprint go round a point of a scene: the
 * nearest free spots with a straight line to the point that crosses no wall
 * or closed door. A character on the far side of a wall would show its
 * players the ground out there, and they keep what they explored even after
 * an undo. So where no such spot is left, the rest stack on the tapped
 * square. `spill` is for creatures that lend the party no sight: a dozen
 * goblins in a closet go past its walls, where the DM can see how many
 * there are.
 *
 * Everything that puts a token down near a point asks this, the ghosts that
 * show it included, so none can forget the walls.
 */
export function spotsRound(
  view: SpotsView,
  scene: SpotsScene,
  input: { center: Point; footprint: Bounds; count?: number; occupied?: ReturnType<typeof occupiedBoxes>; spill?: boolean },
): Point[] {
  const { center, footprint } = input;
  return spreadPositions({
    grid: sceneGrid(scene),
    center,
    footprint,
    count: input.count ?? 1,
    bounds: scene.bounds,
    occupied: input.occupied ?? occupiedBoxes(Object.values(view.tokens), scene.id),
    side: tapSide(view, scene, footprint, center),
    spill: input.spill,
  });
}

/** Keeps a point off the scene's own edge, where a wall may run. */
const EDGE = 1 / 64;

/** The tap's side of the scene's walls for a creature of this footprint, or undefined where nothing stands in the way of one. */
function tapSide(view: SpotsView, scene: SpotsScene, fp: Bounds, tap: Point): TapSide | undefined {
  const walls = sceneWalls(scene, view.buildChunks);
  if (walls.stored.n === 0) return undefined;
  const pulled = { x: pullIn(tap.x, scene.bounds.w), y: pullIn(tap.y, scene.bounds.h) };
  const finger = stepOffWalls(pulled.x, pulled.y, walls.storedIndex, MOVEMENT) ?? pulled;
  const grid = sceneGrid(scene);
  const middle = isHex(grid) ? hexCenter(grid, hexAt(grid, finger)) : { x: Math.floor(finger.x) + 0.5, y: Math.floor(finger.y) + 0.5 };
  // The square's middle, so the spots hold still while the pointer moves inside it. A wall off the grid can have the middle on its other side, and then the finger says which side is meant.
  const at = besidePillar(view, scene, walls, finger) ?? (pointClear(walls, finger, middle) ? middle : finger);
  const state = { scenes: { [scene.id]: scene as Scene }, buildChunks: view.buildChunks };
  const standing = walkEnds(state, ownWalk({ sceneId: scene.id, size: "custom", ...fp, x: at.x - fp.w / 2, y: at.y - fp.h / 2, elevation: 0 }));
  return {
    at,
    // A creature sees from its middle. A larger one's walls through its own space count too, or it would stand half outside.
    accept: (p) => pointClear(walls, at, { x: p.x + fp.w / 2, y: p.y + fp.h / 2 }) && !coreWalled(state, standing(p)),
  };
}

/**
 * For a tap on a pillar, the middle of the square beside it nearest the
 * finger, or null for any other tap. Nobody stands in a pillar, and from
 * inside one every way out would cross it.
 */
function besidePillar(view: SpotsView, scene: SpotsScene, walls: WallSet, finger: Point): Point | null {
  const [x, y] = [Math.floor(finger.x), Math.floor(finger.y)];
  if (view.buildChunks[chunkKey(scene.id, Math.floor(x / CHUNK_CELLS), Math.floor(y / CHUNK_CELLS))]?.cells[`${x},${y}`] !== "pillar") return null;
  const rim = 0.5 - PILLAR_INSET / 2;
  const [cx, cy] = [x + 0.5, y + 0.5];
  const open = [[1, 0], [0, 1], [-1, 0], [0, -1]]
    .map(([dx, dy]) => ({ from: { x: cx + dx! * rim, y: cy + dy! * rim }, to: { x: cx + dx!, y: cy + dy! } }))
    .filter(({ from, to }) => to.x > 0 && to.y > 0 && to.x < scene.bounds.w && to.y < scene.bounds.h && pointClear(walls, from, to))
    .map(({ to }) => to);
  const away = (p: Point) => Math.hypot(p.x - finger.x, p.y - finger.y);
  return open.sort((a, b) => away(a) - away(b))[0] ?? null;
}

function pullIn(v: number, span: number): number {
  return Math.min(Math.max(EDGE, v), span - EDGE);
}
