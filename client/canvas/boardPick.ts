import { DEFAULT_SETTINGS, type BuildChunk, type RoomState, type Scene, type Token } from "#shared/model.ts";
import type { FootprintToken } from "#shared/rules/footprint.ts";
import { sceneGrid, type Grid } from "#shared/rules/grid.ts";
import { drawnSpot } from "#shared/rules/nudge.ts";
import { screenToView, viewToScreen, type Camera, type GroundMap, type Insets, type Point, type Size } from "../lib/camera.ts";
import { footprint, type ViewToken } from "../lib/scene.ts";
import { cellsMeeting, footprintCells, ruleBoundPoint } from "../lib/groundCells.ts";
import { sceneWalls } from "#shared/rules/walls.ts";
import type { StairReader } from "../lib/stairRuns.ts";
import { arrowStep, drawnFootprintGround, drawnHeights, flatHeights, heightsDetail, heightsStand, K, pickWalk, standScale, standSurface, surfaceAt, TOP_DOWN, toView, toWorld, viewBox, type DrawnHeights, type DrawnSource, type PickHit, type PickSource, type View } from "../lib/view.ts";
import { scopeSlot, type RoomScope } from "../state/scope.ts";
import { FogView } from "./relief/fogView.ts";
import { creatureStands, seatedStandBase, type SeatedToken } from "./relief/stand.ts";
import { cappedBase } from "./relief/standee.ts";

/**
 * What a press on the board means (docs/design/design-v1-isometric-view.md 6.1):
 * the view on screen, its camera, the scene's grid and the drawn heights
 * this viewer may see. A press becomes a world point once, through
 * `pickGround`, and every slop and grab radius compares screen distances
 * through the same view, so the rules after it run as in Top-down.
 */
export type BoardPick = PickSource & {
  /** What the drawn heights read, in feet, for a standee's base (view.ts drawnBase). Null on flat ground. */
  src: DrawnSource | null;
  feetPerCell: number;
  /** The canvas's height in px, which caps how far a standee's lift draws (relief/standee.ts cappedBase). */
  canvasHeight: number;
  /**
   * The board as it would draw at another camera, built again the way the
   * board builds it: the zoom decides whether heights stand at all (the
   * stand threshold, Low power's too) and how far a lift may rise, so
   * whatever reads the board at a zoom other than this one's reads it
   * through here, never a copy with only its camera swapped (ISO34-ASTRA-13).
   */
  at(camera: Camera): BoardPick;
  /** The zoom from which this board's heights stand (view.ts standScale), Low power's when it is on. */
  standScale: number;
  /** This viewer's tokens, where a seated token's ring finds its holder's base (`tokenBase`). */
  tokens?: RoomState["tokens"];
};

/**
 * The board's pick, per Room page (client/state/scope.ts), for the tools
 * and the tap handlers that run outside the canvas's own code. The canvas
 * sets `read` (canvas/Stage.tsx), and it reads the camera a gesture asked
 * for, so a press right after a pan means what is about to show.
 */
export const boardPickSlot = scopeSlot(() => ({ read: null as (() => BoardPick | null) | null }));

/** Top-down's pick, with no heights: what a tool reads before the canvas has measured itself, and in tests. */
export function flatPick(camera: Camera, bounds: { w: number; h: number } = { w: 0, h: 0 }, grid: Grid = sceneGrid({})): BoardPick {
  return { camera, view: TOP_DOWN, grid, heights: flatHeights(bounds, grid), src: null, feetPerCell: 5, canvasHeight: Infinity, at: (c) => flatPick(c, bounds, grid), standScale: standScale(false) };
}

/** The board's pick in this Room, or Top-down's at the tool's camera. */
export function boardPickOf(ctx: { scope: RoomScope; camera(): Camera }): BoardPick {
  return ctx.scope.get(boardPickSlot).read?.() ?? flatPick(ctx.camera());
}

/**
 * The world point a press at `screen` means, for the rules: the first
 * drawn ground its ray meets (view.ts pickGround), moved toward the hit
 * cell's center as far as `hexAt` needs to name that cell
 * (groundCells.ts ruleBoundPoint), so a placement or a tap reads the hex
 * whose surface showed under the finger. In Top-down nothing stands, so
 * the press stays where it fell and names `hexAt`'s hex as it always has,
 * though a rounded edge's sliver lies in its neighbor's canonical polygon.
 */
export function pressAt(pick: BoardPick, screen: Point): Point {
  return pressHit(pick, screen).rule;
}

/** A press's hit: the walk's geometric point, height and cell, and the point the rules read (`pressAt`). */
export function pressHit(pick: BoardPick, screen: Point): PickHit & { rule: Point } {
  const hit = pickWalk(pick, screen);
  return { ...hit, rule: pick.view.kind === "topDown" ? hit.point : ruleBoundPoint(pick.grid, hit.cell, hit.point) };
}

/** A cell's drawn ground in cells of height, under a world point: 0 in Top-down, off the scene and below the stand threshold. */
export function drawnAt(pick: Pick<BoardPick, "view" | "heights">, p: Point): number {
  if (pick.view.kind === "topDown") return 0;
  return pick.heights.atPoint(p);
}

/** The view shown with its drawn ground at a world point, in cells: what a mark standing on the ground reads, such as a pin's tip (pins/rules.ts PinView). */
export function viewGround(pick: Pick<BoardPick, "view" | "heights">): { view: View; ground: (x: number, y: number) => number } {
  return { view: pick.view, ground: (x, y) => drawnAt(pick, { x, y }) };
}

/** Where a world point at height `z` cells shows on screen. */
export function screenAt(pick: Pick<BoardPick, "view" | "camera">, p: Point, z = 0): Point {
  return viewToScreen(pick.camera, toView(pick.view, p, z));
}

/**
 * How far a world point stands from a press, in screen pixels: what every
 * slop and grab radius compares (6.1). In Top-down it is the world distance
 * times the scale, as it always was. In Isometric it is the point at its
 * drawn ground, or at `z` cells, through the view, against the press's own
 * screen point, so a handle on a raised top is reached where it draws.
 */
export function pressGap(pick: Pick<BoardPick, "view" | "camera" | "heights">, press: { world: Point; screen: Point }): (p: Point, z?: number) => number {
  if (pick.view.kind === "topDown") {
    const scale = pick.camera.scale;
    return (p) => Math.hypot(p.x - press.world.x, p.y - press.world.y) * scale;
  }
  return (p, z) => {
    const at = screenAt(pick, p, z ?? drawnAt(pick, p));
    return Math.hypot(at.x - press.screen.x, at.y - press.screen.y);
  };
}

/**
 * Where a token's ring draws, in cells of height: a standee's base as its
 * standee draws it (view.ts drawnStandBase, on a stair's tread when it
 * stands on the ground, a seated token on its holder's by relief/stand.ts
 * seatCarrier, its lift capped by relief/standee.ts cappedBase), or for a
 * creature that lies flat under the fog (`stands` false, 5.2) the drawn
 * ground under it, where the ground stage lays its picture. What stands by
 * a ring reads this one: box select, the chrome over a token, a switch's
 * held point and a drag's grab. The rules keep the logical base. 0 in
 * Top-down.
 */
export function tokenBase(pick: Pick<BoardPick, "view" | "grid" | "src" | "feetPerCell" | "camera" | "canvasHeight" | "heights" | "tokens">, token: SeatedToken, stands = true): number {
  if (pick.view.kind === "topDown" || !pick.src) return 0;
  const tokens = pick.tokens;
  const base = seatedStandBase(pick.src, pick.heights, pick.grid, pick.feetPerCell, token, (id) => tokens?.[id]);
  return drawnRing(pick, stands)(base, standSurface(pick.heights, footprintCells(pick.grid, token)));
}

/**
 * The height a token's ring draws at, from its base over a drawn ground:
 * its lift capped while it stands, and the ground while it lies flat. A
 * drag casts its ray at it (isoDrag.ts DragPlan.drawn), so the grab, taken
 * from `tokenBase` with the same `stands`, and every move agree.
 */
export function drawnRing(pick: Pick<BoardPick, "camera" | "canvasHeight">, stands: boolean): (base: number, ground: number) => number {
  if (!stands) return (_base, ground) => ground;
  return (base, ground) => cappedBase(base, ground, pick.camera.scale, pick.canvasHeight);
}

/** Which tokens stand as standees for this pick's viewer, by the stand rule (relief/stand.ts creatureStands) with one read of the fog for them all. */
export function standsFor(pick: Pick<BoardPick, "src" | "grid">, aboveFog: (t: ViewToken) => boolean): (t: ViewToken) => boolean {
  const src = pick.src;
  if (!src?.fog) return () => true;
  const fog = new FogView(src.fog, src.sceneId, src.bounds);
  return (t) => creatureStands(fog, pick.grid, t, aboveFog(t));
}

/** The highest drawn ground under a footprint, in cells (view.ts drawnFootprintGround): where a ghost of it stands. 0 in Top-down. */
export function groundUnder(pick: Pick<BoardPick, "view" | "grid" | "src" | "feetPerCell">, token: Omit<FootprintToken, "elevation">): number {
  if (pick.view.kind === "topDown" || !pick.src) return 0;
  return drawnFootprintGround(pick.src, footprintCells(pick.grid, token)) / pick.feetPerCell;
}

/** The highest drawn ground under a world rectangle's cells, in cells, down in a pit when every cell is: where an outline row's box stands. 0 in Top-down. */
export function groundIn(pick: Pick<BoardPick, "view" | "src" | "feetPerCell">, rect: { x: number; y: number; width: number; height: number }): number {
  if (pick.view.kind === "topDown" || !pick.src) return 0;
  // Its far edges left out, as a footprint's are, so a box ending on a cell line reads no cell past it.
  const box = { x0: rect.x, y0: rect.y, x1: Math.max(rect.x, rect.x + rect.width - 1e-9), y1: Math.max(rect.y, rect.y + rect.height - 1e-9) };
  return drawnFootprintGround(pick.src, cellsMeeting(pick.src.grid, box, null)) / pick.feetPerCell;
}

/**
 * Where a token's ring's center shows on screen: its drawn box's middle
 * (docs/design/design-v1-snap-off.md 6.2) where its ring draws, at the base
 * its rules footprint gives (`tokenBase`).
 */
export function ringCenter(pick: Pick<BoardPick, "view" | "grid" | "camera" | "src" | "feetPerCell" | "canvasHeight" | "heights" | "tokens">, token: SeatedToken & Partial<Pick<Token, "nudge">>, stands = true): Point {
  const fp = footprint(token);
  const at = drawnSpot(pick.grid, token);
  return screenAt(pick, { x: at.x + fp.w / 2, y: at.y + fp.h / 2 }, tokenBase(pick, token, stands));
}

/** The highest drawn ground inside a world rectangle, in cells, at least 0: how far a fit raises its box's top (docs/design/design-v1-isometric-view.md 4.2). */
export function liftIn(heights: DrawnHeights, rect: { x: number; y: number; width: number; height: number }): number {
  if (heights.high <= 0) return 0;
  const { w, h } = heights.bounds;
  if (rect.x <= 0 && rect.y <= 0 && rect.x + rect.width >= w && rect.y + rect.height >= h) return heights.high;
  let top = 0;
  for (const c of heights.cellsIn({ x0: rect.x, y0: rect.y, x1: rect.x + rect.width, y1: rect.y + rect.height })) top = Math.max(top, heights.atCell(c));
  return top;
}

/**
 * How far the drawn ground inside a world rectangle reaches over the top of
 * the box the rectangle has at 0, in cells of height, at least 0. High
 * ground away from that top reaches less far than it is high (`liftIn`).
 */
export function riseIn(heights: DrawnHeights, view: View, rect: { x: number; y: number; width: number; height: number }): number {
  if (view.kind === "topDown" || heights.high <= 0) return 0;
  const top = viewBox(view, rect).y;
  let rise = 0;
  for (const c of heights.cellsIn({ x0: rect.x, y0: rect.y, x1: rect.x + rect.width, y1: rect.y + rect.height })) {
    const ground = heights.atCell(c);
    if (ground <= rise) continue;
    rise = Math.max(rise, ground - (Math.min(...heights.polygon(c).map((p) => toView(view, p).y)) - top) / K);
  }
  return rise;
}

/** How a view meets the ground at 0, for the camera's keep in view (lib/camera.ts keepInView): none in Top-down, whose rule reads the scene's box. */
export function groundMapOf(view: View): GroundMap | undefined {
  if (view.kind === "topDown") return undefined;
  return { toGround: (v) => toWorld(view, v), toView: (p) => toView(view, p) };
}

const ARROW_OF: Readonly<Record<string, string>> = { "0,-1": "ArrowUp", "1,0": "ArrowRight", "0,1": "ArrowDown", "-1,0": "ArrowLeft" };

/**
 * An arrow key's square step, which the keys give as Top-down's (state/shortcuts.ts),
 * as the view shows the map (ISO-D11, view.ts arrowStep): in Isometric Up
 * moves toward the map edge facing up and to the right, and so round.
 */
export function nudgeStep(view: View, dx: number, dy: number): readonly [number, number] {
  const key = ARROW_OF[`${dx},${dy}`];
  return (key ? arrowStep(view, key) : null) ?? [dx, dy];
}

/** The press's point in view space, for a test against a box that stands up, such as a label's (builder/labelShape.ts). */
export function pressView(pick: Pick<BoardPick, "camera">, screen: Point) {
  return screenToView(pick.camera, screen);
}

/**
 * The board's pick for a viewer (canvas/Stage.tsx): Top-down's identity, or
 * in Isometric the drawn heights of the ground this viewer may see. A
 * player on a scene with fog is held to their fog, so terrain they have not
 * seen never moves a press.
 */
export function boardPickFor(
  input: {
    /** Its tokens too, where they are known, for a seated token's ring (`tokenBase`). */
    room: (Pick<RoomState, "buildChunks" | "fogTiles" | "meta"> & Partial<Pick<RoomState, "tokens">>) | null;
    /** Its automatic walls rule too, by which the walls point its stairs (shared/rules/walls.ts). */
    scene: Pick<Scene, "id" | "bounds" | "gridShape" | "autoWalls">;
    role: "dm" | "player";
    /** Whether the scene draws fog for this viewer. */
    fog: boolean;
    view: View;
    camera: Camera;
    lowPower: boolean;
    /** The canvas's height in px, for the lift's cap: none when absent. */
    canvasHeight?: number;
  },
  memo: DrawnHeightsMemo,
): BoardPick {
  const { scene, room, camera, view } = input;
  const grid = sceneGrid(scene);
  const at = (c: Camera) => boardPickFor({ ...input, camera: c }, memo);
  if (view.kind === "topDown") return { ...flatPick(camera, scene.bounds, grid), canvasHeight: input.canvasHeight ?? Infinity, at, standScale: standScale(input.lowPower) };
  const feetPerCell = room?.meta.settings.feetPerCell ?? DEFAULT_SETTINGS.feetPerCell;
  const fog = input.role === "player" && input.fog ? (room?.fogTiles ?? NO_FOG) : null;
  const chunks = room?.buildChunks ?? NO_CHUNKS;
  // The stairs' directions as the walls give them, the same reader the board's relief reads (docs/design/design-v1-iso-depth.md 5.2): sceneWalls keeps one set while the build is the same.
  const { src, heights } = memo.get({ chunks, sceneId: scene.id, bounds: scene.bounds, grid, fog, feetPerCell, scale: camera.scale, lowPower: input.lowPower, stairs: sceneWalls(scene, chunks) });
  return { camera, view, grid, heights, src, feetPerCell, canvasHeight: input.canvasHeight ?? Infinity, at, standScale: standScale(input.lowPower), ...(room?.tokens ? { tokens: room.tokens } : {}) };
}

const NO_FOG: RoomState["fogTiles"] = {};
const NO_CHUNKS: RoomState["buildChunks"] = {};

/** What the drawn heights of a board read: the room's build, the scene, and the fog a player is held to. */
export type DrawnInput = {
  chunks: Readonly<Record<string, BuildChunk>>;
  sceneId: string;
  bounds: { w: number; h: number };
  /** The scene's grid: drawn heights read its cells, hexes on a hex scene. */
  grid: Grid;
  /** A player's fog on a scene with fog on, else null: the DM and a scene without fog see all the ground. */
  fog: RoomState["fogTiles"] | null;
  feetPerCell: number;
  scale: number;
  lowPower: boolean;
  /** The stairs' direction reader (lib/stairRuns.ts StairReader), whose identity says when the stairs changed. None, no stair steps. */
  stairs?: StairReader | null;
};

/**
 * Drawn heights made again only when what they read changes: the store
 * replaces the build and the fog on every change, so the same objects mean
 * the same heights. A pick, a box select and each drag frame read these.
 */
export class DrawnHeightsMemo {
  #last: { input: DrawnInput; stand: boolean; detail: boolean; src: DrawnSource; heights: DrawnHeights } | null = null;

  get(input: DrawnInput): { src: DrawnSource; heights: DrawnHeights } {
    const stand = heightsStand(input.scale, input.lowPower);
    // Keyed on the detail and the stairs' reader too, so picks and drags step exactly where the relief draws steps (R2-01).
    const detail = heightsDetail(input.scale, input.lowPower);
    const last = this.#last;
    if (
      last &&
      last.stand === stand &&
      last.detail === detail &&
      (last.input.stairs ?? null) === (input.stairs ?? null) &&
      last.input.chunks === input.chunks &&
      last.input.fog === input.fog &&
      last.input.sceneId === input.sceneId &&
      last.input.grid === input.grid &&
      last.input.bounds.w === input.bounds.w &&
      last.input.bounds.h === input.bounds.h &&
      last.input.feetPerCell === input.feetPerCell
    ) {
      return last;
    }
    const src: DrawnSource = { chunks: input.chunks, sceneId: input.sceneId, bounds: { w: input.bounds.w, h: input.bounds.h }, grid: input.grid, fog: input.fog, stand, detail };
    const next = { input, stand, detail, src, heights: drawnHeights(src, input.feetPerCell, input.stairs ?? null) };
    this.#last = next;
    return next;
  }
}

/**
 * The world point a turn or a switch keeps still (4.2), with its drawn
 * height in the view before and after: the selected token's ring while it
 * shows in the clear part of the canvas, else where a press at that part's
 * middle meets the drawn ground. Whether the token stands is each view's
 * own (`stands`, by its pick): Top-down has no fog to lay it flat under,
 * and Isometric may (ISO34-ASTRA-12).
 */
export function heldPoint(was: BoardPick, now: BoardPick, selected: SeatedToken | undefined, viewport: Size, insets: Insets, stands: (pick: BoardPick) => boolean = () => true): { at: Point; before: number; after: number } {
  const clear = { x0: insets.left, y0: insets.top, x1: viewport.width - insets.right, y1: viewport.height - insets.bottom };
  if (selected && ringShows(was, selected, viewport, insets, stands(was))) {
    const fp = footprint(selected);
    return { at: { x: selected.x + fp.w / 2, y: selected.y + fp.h / 2 }, before: tokenBase(was, selected, stands(was)), after: tokenBase(now, selected, stands(now)) };
  }
  const press = pickWalk(was, { x: (clear.x0 + clear.x1) / 2, y: (clear.y0 + clear.y1) / 2 });
  // The surface the press met in the view after, a stair's tread where one steps, as the walk meets treads.
  return { at: press.point, before: press.z, after: now.view.kind === "topDown" ? 0 : surfaceAt(now.heights, press.point) };
}

/** Whether a token's ring shows in the part of the canvas `insets` leave clear. */
export function ringShows(pick: BoardPick, token: SeatedToken, viewport: Size, insets: Insets, stands: boolean): boolean {
  const ring = ringCenter(pick, token, stands);
  return ring.x >= insets.left && ring.x <= viewport.width - insets.right && ring.y >= insets.top && ring.y <= viewport.height - insets.bottom;
}
