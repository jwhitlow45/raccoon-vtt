import type { Point } from "../../lib/camera.ts";
import type { View } from "../../lib/view.ts";
import { cellWord, isHex, type Grid } from "#shared/rules/grid.ts";
import { hexAt, hexCenter, hexInScene, sameHex, sceneHexSpan, type Hex } from "#shared/rules/hex.ts";
import { nudgeStep } from "../../canvas/boardPick.ts";

/**
 * The placement marker, which stands in for the tap of a DM who places by
 * keys alone: where it stands, how an arrow moves it and what is said of
 * it. It stands on a cell's or a hex's middle and never leaves the scene,
 * whatever the walls beside it. Kept free of React and of what is being
 * placed, so its rules run under plain Node tests.
 */
export type Marker = {
  /** The tool it places for. */
  tool: string;
  /** The middle of its cell, the world point the next tap would land on. */
  at: Point;
  /** How far it stands from where it started, counted as the arrows show it: right and down count up. */
  steps: { x: number; y: number };
  /** Whether the last press met the scene's edge. */
  edge: boolean;
  /** Whether the last press moved it at all, which a press at the edge may not. */
  moved: boolean;
  sceneId: string;
};

type Bounds = { w: number; h: number };

/** A cell by its column and row, on squares as on hexes. */
type Cell = Hex;

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(lo, hi), Math.max(lo, n));

function cellAt(grid: Grid, p: Point): Cell {
  return isHex(grid) ? hexAt(grid, p) : { col: Math.floor(p.x), row: Math.floor(p.y) };
}

function middleOf(grid: Grid, c: Cell): Point {
  return isHex(grid) ? hexCenter(grid, c) : { x: c.col + 0.5, y: c.row + 0.5 };
}

function inside(grid: Grid, bounds: Bounds, c: Cell): boolean {
  if (isHex(grid)) return hexInScene(grid, bounds, c);
  return c.col >= 0 && c.row >= 0 && c.col < bounds.w && c.row < bounds.h;
}

/**
 * A cell of the scene, moved in by one where it stands just past its
 * line's end, or null: every second line of hexes is one shorter, so the
 * last hex of a long one has none straight across in the lattice's
 * numbering.
 */
function slipIn(grid: Grid, bounds: Bounds, c: Cell): Cell | null {
  if (inside(grid, bounds, c)) return c;
  if (!isHex(grid)) return null;
  const slipped = grid.orient === "rows" ? { col: c.col - 1, row: c.row } : { col: c.col, row: c.row - 1 };
  return inside(grid, bounds, slipped) ? slipped : null;
}

/** The scene's cell nearest a point, by clamping each axis into the scene. */
function cellNear(grid: Grid, bounds: Bounds, p: Point): Cell {
  const at = cellAt(grid, { x: clamp(p.x, 0, bounds.w), y: clamp(p.y, 0, bounds.h) });
  const span = isHex(grid) ? sceneHexSpan(grid, bounds) : { cols: bounds.w, rows: bounds.h };
  const c = { col: clamp(at.col, 0, span.cols - 1), row: clamp(at.row, 0, span.rows - 1) };
  // A scene too small for one whole hex keeps the first one, as it holds nothing better.
  return slipIn(grid, bounds, c) ?? c;
}

/** The marker as it first shows, on the cell nearest `middle`, the ground in the middle of the map in view. */
export function markerStart(grid: Grid, bounds: Bounds, middle: Point, tool: string, sceneId: string): Marker {
  return { tool, at: middleOf(grid, cellNear(grid, bounds, middle)), steps: { x: 0, y: 0 }, edge: false, moved: false, sceneId };
}

/** The marker in a scene whose size or grid another device changed meanwhile: the same marker while it still stands on a cell's middle inside it. */
export function markerWithin(grid: Grid, bounds: Bounds, m: Marker): Marker {
  const at = middleOf(grid, cellNear(grid, bounds, m.at));
  return Math.hypot(at.x - m.at.x, at.y - m.at.y) < 1e-9 ? m : { ...m, at };
}

const ARROWS: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];

/**
 * The marker after an arrow, `by` cells: by the screen in Isometric and
 * along the lattice's numbering on hexes, as an arrow moves a Medium token
 * (canvas/boardPick.ts nudgeStep, state/shortcuts.ts hexNudge). A press
 * past the scene's edge goes as far as it can.
 */
export function markerStep(grid: Grid, bounds: Bounds, view: View, m: Marker, arrow: readonly [number, number], by: 1 | 5): Marker {
  const [dx, dy] = nudgeStep(view, arrow[0], arrow[1]);
  let cell = cellAt(grid, m.at);
  let { x, y } = m.steps;
  let made = 0;
  for (; made < by; made++) {
    const wanted = { col: cell.col + dx, row: cell.row + dy };
    const next = slipIn(grid, bounds, wanted);
    // Past the end of its own line, the slip only leads back to where it stands: that is the edge.
    if (!next || sameHex(next, cell)) break;
    x += arrow[0];
    y += arrow[1];
    if (next !== wanted) {
      // The slip into a shorter line is a step of its own, counted by the arrow that would make it.
      const slip = ARROWS.find((a) => {
        const s = nudgeStep(view, a[0], a[1]);
        return s[0] === next.col - wanted.col && s[1] === next.row - wanted.row;
      });
      x += slip?.[0] ?? 0;
      y += slip?.[1] ?? 0;
    }
    cell = next;
  }
  return { ...m, at: made > 0 ? middleOf(grid, cell) : m.at, steps: { x, y }, edge: made < by, moved: made > 0 };
}

/** The marker counting its steps anew from where it stands, once the view turned and the arrows mean other ways. */
export function markerRecounted(m: Marker): Marker {
  return { ...m, steps: { x: 0, y: 0 }, edge: false, moved: false };
}

/** ", at G7", the cell the marker stands on as the Outliner and the spoken moves name a creature's (lib/cellWords.ts), and from a taken cell the free one it goes to (host.ts standsAt), or nothing for a cell off the map. */
const atCell = (cell: string | null) => (cell === null ? "" : `, at ${cell}`);

/** Said as the marker shows. */
export function markerShown(cell: string | null): string {
  return `In the middle of the view${atCell(cell)}.`;
}

export const MARKER_TURNED = "The view turned. Steps count from here.";
/** After a scene or a floor change, which lets go of what waited (canvas/Stage.tsx deactivates the tool for it). */
export const MARKER_STOPPED = "The marker stopped. Another map is showing, so pick what to place again.";
const MAP_ENDS = "The map ends here.";

/**
 * What is said after a press: how far the marker stands from where it
 * started and on which cell, then the ground there where that is raised. A press that
 * the edge cut short says so after, and one the edge stopped says only that.
 */
export function markerWords(m: Marker, unit: "square" | "hex", groundFt: number, cell: string | null): string {
  if (m.edge && !m.moved) return MAP_ENDS;
  const parts = [`${stepsWords(m.steps, unit)}${atCell(cell)}.`];
  if (groundFt > 0) parts.push(`On ground ${groundFt} ft up.`);
  if (m.edge) parts.push(MAP_ENDS);
  return parts.join(" ");
}

function stepsWords(steps: Marker["steps"], unit: "square" | "hex"): string {
  const ways = [
    { n: Math.abs(steps.x), way: steps.x > 0 ? "right" : "left" },
    { n: Math.abs(steps.y), way: steps.y > 0 ? "down" : "up" },
  ].filter((w) => w.n > 0);
  const [first, second] = ways;
  if (!first) return "Back where it started";
  const word = first.n === 1 ? unit : unit === "hex" ? "hexes" : "squares";
  return `${first.n} ${word} ${first.way}${second ? ` and ${second.n} ${second.way}` : ""} from where it started`;
}

/** The marker's own name for a screen reader. */
export function markerName(what: string): string {
  return `Placement marker for ${what}`;
}

/** Its description, which says its keys. */
export function markerDescription(grid: Grid): string {
  return `Arrow keys move it, and Shift with an arrow moves it 5 ${cellWord(grid, true)}. Enter places, Escape stops placing.`;
}
