import { isHex, type Grid } from "#shared/rules/grid.ts";
import { cornerAt, hexAt, hexCorners } from "#shared/rules/hex.ts";
import { groundAnchor } from "../../canvas/anchors.ts";
import { drawnAt, tokenBase, type BoardPick } from "../../canvas/boardPick.ts";
import type { Camera, Point } from "../../lib/camera.ts";
import { footprint } from "../../lib/scene.ts";
import type { Ghost } from "./placers.ts";
import type { Box } from "./reveal.ts";

/** A pin's ghost, a ring round its point: its radius on screen, in the chrome's px, since a pin draws at one size at every zoom. */
const PIN_RING_PX = 9;
/** Enough sides that a ring reads as round at the closest zoom. */
const RING_SIDES = 48;

/** What the placement marker draws: each ghost's ring as an SVG path, the box round them all, and the box of the cell the marker aims at. All in the px of `camera`. */
export type GhostShapes = { rings: readonly string[]; box: Box; aim: Box };

/**
 * The ghosts where the board would draw what they become. A token's ring is
 * its footprint's, at the base its standee's ring would stand on
 * (boardPick.ts tokenBase), so in Isometric it lies on raised ground, a
 * stair's tread or flat ground as the token will. `camera` is the chrome's
 * camera, or the canvas's own, and `pick` the board at the same view.
 */
export function ghostShapes(pick: BoardPick, camera: Camera, ghosts: readonly Ghost[], at: Point): GhostShapes {
  const shapes = ghosts.map((g) => (g.kind === "token" ? tokenRing(pick, camera, g.token) : pinRing(pick, camera, g.at)));
  const aim = boxOf(cellCorners(pick.grid, at).map((p) => groundAnchor(camera, pick, p, drawnAt(pick, at))));
  const box = shapes.length > 0 ? boxOf(shapes.flat()) : aim;
  return { rings: shapes.map(pathOf), box, aim };
}

function tokenRing(pick: BoardPick, camera: Camera, input: Extract<Ghost, { kind: "token" }>["token"]): Point[] {
  // On flat ground a planned token names no elevation, which its drawn base needs as a number.
  const token = { ...input, elevation: input.elevation ?? 0 };
  const base = tokenBase(pick, token);
  const { w, h } = footprint(token);
  return round((x, y) => groundAnchor(camera, pick, { x: token.x + (w / 2) * (1 + x), y: token.y + (h / 2) * (1 + y) }, base));
}

function pinRing(pick: BoardPick, camera: Camera, at: Point): Point[] {
  const tip = groundAnchor(camera, pick, at, drawnAt(pick, at));
  return round((x, y) => ({ x: tip.x + x * PIN_RING_PX, y: tip.y + y * PIN_RING_PX }));
}

/** Points round a unit circle, through `to`. */
function round(to: (x: number, y: number) => Point): Point[] {
  return Array.from({ length: RING_SIDES }, (_, i) => to(Math.cos((2 * Math.PI * i) / RING_SIDES), Math.sin((2 * Math.PI * i) / RING_SIDES)));
}

function cellCorners(grid: Grid, at: Point): Point[] {
  if (isHex(grid)) return hexCorners(grid, hexAt(grid, at)).map((c) => cornerAt(grid, c));
  const x = Math.floor(at.x);
  const y = Math.floor(at.y);
  return [{ x, y }, { x: x + 1, y }, { x: x + 1, y: y + 1 }, { x, y: y + 1 }];
}

function boxOf(points: readonly Point[]): Box {
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const p of points) {
    box.x0 = Math.min(box.x0, p.x);
    box.y0 = Math.min(box.y0, p.y);
    box.x1 = Math.max(box.x1, p.x);
    box.y1 = Math.max(box.y1, p.y);
  }
  return box;
}

const pathOf = (points: readonly Point[]) => `M${points.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}Z`;
