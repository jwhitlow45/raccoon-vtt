import { chunkKey } from "#shared/keys.ts";
import { CHUNK_CELLS, type RoomState, type Scene } from "#shared/model.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import { hexAt, hexCenter } from "#shared/rules/hex.ts";
import { ownWalk, pointClear, putDownClear } from "#shared/rules/movement.ts";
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
 * an undo. So where no such spot is left, the rest stack on the nearest
 * one, or are left out where not even that holds them, and the answer is
 * shorter than `count`: the caller says who (`noRoomFor`). `spill` is for
 * creatures that lend the party no sight: a dozen goblins in a closet go
 * past its walls, where the DM can see how many there are. With `ground`,
 * every spot has its middle on ground this takes (ownSpot.ts).
 *
 * Everything that puts a token down near a point asks this, the ghosts that
 * show it included, so none can forget the walls.
 */
export function spotsRound(
  view: SpotsView,
  scene: SpotsScene,
  input: { center: Point; footprint: Bounds; count?: number; occupied?: ReturnType<typeof occupiedBoxes>; spill?: boolean; ground?: (p: Point) => boolean },
): Point[] {
  const { center, footprint, ground } = input;
  const side = tapSide(view, scene, footprint, center);
  return spreadPositions({
    grid: sceneGrid(scene),
    center,
    footprint,
    count: input.count ?? 1,
    bounds: scene.bounds,
    occupied: input.occupied ?? occupiedBoxes(Object.values(view.tokens), scene.id),
    side: ground ? onGround(side, center, footprint, ground) : side,
    spill: input.spill,
  });
}

/** Who was left out where spotsRound came back short, for the line that says so. */
export function noRoomFor(who: string): string {
  return `No room here for ${who}.`;
}

/**
 * What may stand at a spot wherever it is, with no tap to be on a side of:
 * `foot`, whether its middle is out of every pillar, `beside`, whether it is
 * out of the pillars' squares too, and `body`, whether no wall runs through it.
 */
export function standsClear(view: SpotsView, scene: SpotsScene, fp: Bounds): Record<"foot" | "beside" | "body", (p: Point) => boolean> {
  const walls = sceneWalls(scene, view.buildChunks);
  if (walls.stored.n === 0) return { foot: () => true, beside: () => true, body: () => true };
  const state = { scenes: { [scene.id]: scene as Scene }, buildChunks: view.buildChunks };
  const middle = (p: Point) => ({ x: p.x + fp.w / 2, y: p.y + fp.h / 2 });
  const foot = (p: Point) => pillarAt(view, scene, middle(p)) !== "in";
  return { foot, beside: (p) => pillarAt(view, scene, middle(p)) === null, body: (p) => foot(p) && putDownClear(state, ownWalk({ sceneId: scene.id, size: "custom", ...fp, ...p, elevation: 0 }), middle(p))(p) };
}

/** The tap's side with only the ground `ground` takes, which alone decides where no wall stands. */
function onGround(side: TapSide | undefined, tap: Point, fp: Bounds, ground: (p: Point) => boolean): TapSide {
  const takes = (p: Point) => ground({ x: p.x + fp.w / 2, y: p.y + fp.h / 2 });
  if (!side) return { at: tap, start: tap, sees: takes, accept: takes };
  return { ...side, sees: (p) => takes(p) && side.sees(p), accept: (p) => takes(p) && side.accept(p) };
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
  const pillar = pillarAt(view, scene, finger);
  const beside = pillar ? besidePillar(scene, walls, finger, pillar === "in") : null;
  if (pillar === "in" && !beside) return { at: finger, start: finger, sees: () => false, accept: () => false };
  // The square's middle, so the spots hold still while the pointer moves inside it. A wall off the grid can have the middle on its other side, and then the finger says which side is meant. So it does for a hex whose middle is off the map, from where a line goes round the walls' ends.
  const at = beside ?? (onMap(scene, middle) && pointClear(walls, finger, middle) ? middle : finger);
  const state = { scenes: { [scene.id]: scene as Scene }, buildChunks: view.buildChunks };
  const creature = ownWalk({ sceneId: scene.id, size: "custom", ...fp, x: at.x - fp.w / 2, y: at.y - fp.h / 2, elevation: 0 });
  return {
    at,
    start: at === middle ? tap : at,
    sees: (p) => pointClear(walls, at, { x: p.x + fp.w / 2, y: p.y + fp.h / 2 }),
    accept: putDownClear(state, creature, at),
  };
}

/** Where a point stands about a pillar, which is narrower than its square: in it, on the strip of floor beside it in that square, or in another square. */
function pillarAt(view: SpotsView, scene: SpotsScene, p: Point): "in" | "beside" | null {
  const [x, y] = [Math.floor(p.x), Math.floor(p.y)];
  if (view.buildChunks[chunkKey(scene.id, Math.floor(x / CHUNK_CELLS), Math.floor(y / CHUNK_CELLS))]?.cells[`${x},${y}`] !== "pillar") return null;
  const reach = 0.5 - PILLAR_INSET;
  return Math.abs(p.x - x - 0.5) < reach && Math.abs(p.y - y - 0.5) < reach ? "in" : "beside";
}

const ROUND = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]] as const;

/**
 * For a tap in a pillar's square, the middle of the nearest square round it
 * on the finger's side of every wall, or null where walls or other pillars
 * close each way there. From inside the pillar the way crosses the pillar's
 * own sides and nothing else, since nobody stands in one. From the strip
 * beside it the way is clear, round a corner of the pillar where need be:
 * through the pillar it could come out past walls that end at it.
 */
function besidePillar(scene: SpotsScene, walls: WallSet, finger: Point, inside: boolean): Point | null {
  const [cx, cy] = [Math.floor(finger.x) + 0.5, Math.floor(finger.y) + 0.5];
  const reach = 0.5 - PILLAR_INSET;
  // A pillar's side is no wall, door or window of its own. One of those may run from corner to corner through it or along a side, and stops the way out.
  const ownSide = (k: number) => walls.featureAt(k) === null && Array.from(walls.stored.xy.subarray(4 * k, 4 * k + 4)).every((v, i) => Math.abs(v - (i % 2 === 0 ? cx : cy)) === reach);
  const strip = 0.5 - PILLAR_INSET / 2;
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([dx, dy]) => ({ x: cx + dx! * strip, y: cy + dy! * strip }));
  const starts = inside ? [] : [finger, ...corners.filter((c) => pointClear(walls, finger, c))];
  const away = (p: Point) => Math.hypot(p.x - finger.x, p.y - finger.y);
  return (
    ROUND.map(([dx, dy]) => ({ x: cx + dx, y: cy + dy }))
      .filter((to) => onMap(scene, to) && (inside ? pointClear(walls, finger, to, ownSide) : starts.some((from) => pointClear(walls, from, to))))
      .sort((a, b) => away(a) - away(b))[0] ?? null
  );
}

function onMap(scene: SpotsScene, p: Point): boolean {
  return p.x > 0 && p.y > 0 && p.x < scene.bounds.w && p.y < scene.bounds.h;
}

function pullIn(v: number, span: number): number {
  return Math.min(Math.max(EDGE, v), span - EDGE);
}
