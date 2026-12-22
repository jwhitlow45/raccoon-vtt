import { occupiedCells, occupiedHexes, tokenRefHex, type PlacedToken } from "#shared/rules/footprint.ts";
import { isHex, type Grid } from "#shared/rules/grid.ts";
import { hexAt, hexInScene, sceneHexSpan } from "#shared/rules/hex.ts";

/**
 * Where a thing is, in words a screen reader can say. Columns are letters
 * from the left (A to Z, then AA, AB and on, spreadsheet order) and rows are numbers from the top, so a cell
 * reads "D5". The words follow the map seen from above and unturned: the
 * Isometric view and its turns never reach this file, so they cannot change
 * a cell's name.
 *
 * Squares name the cells `occupiedCells` gives, so a squeeze counts. Hexes
 * name `tokenRefHex` over the offset keys `sceneHexSpan` counts, so a hex
 * scene's columns and rows are the ones its keys run over, not a rectangle
 * worked from the bounds.
 */

export type SceneBounds = { w: number; h: number };

const LETTERS = 26;

/** Column 0 is A, 25 is Z, 26 is AA, 51 is AZ, 52 is BA. A negative or fractional index has no letters. */
export function columnLetters(index: number): string {
  if (!Number.isInteger(index) || index < 0) return "";
  let rest = index;
  let out = "";
  for (;;) {
    out = String.fromCharCode(65 + (rest % LETTERS)) + out;
    rest = Math.floor(rest / LETTERS) - 1;
    if (rest < 0) return out;
  }
}

/** The column a name stands for, or null when it is not capital letters. The inverse of `columnLetters`. */
export function columnIndex(letters: string): number | null {
  if (!/^[A-Z]+$/.test(letters)) return null;
  let n = 0;
  for (const ch of letters) n = n * LETTERS + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** A cell by its column and row index, "D5" for 3 and 4. */
export function cellName(col: number, row: number): string {
  return `${columnLetters(col)}${row + 1}`;
}

/** The cell that holds a world point, named, or null when it lies off the map. Doors and walls read this. */
export function cellNameAt(g: Grid, bounds: SceneBounds, p: { x: number; y: number }): string | null {
  if (isHex(g)) {
    const h = hexAt(g, p);
    return hexInScene(g, bounds, h) ? cellName(h.col, h.row) : null;
  }
  const col = Math.floor(p.x);
  const row = Math.floor(p.y);
  return col >= 0 && row >= 0 && col < bounds.w && row < bounds.h ? cellName(col, row) : null;
}

export const OFF_MAP = "off the map";

/**
 * The cells a token stands in: "D5", "D5 through E6" for a footprint of
 * several squares (its first and last), or "off the map" when any cell of
 * the footprint lies outside the scene. A hex footprint reads as its
 * reference hex, whatever the size.
 */
export function cellWords(g: Grid, bounds: SceneBounds, token: PlacedToken): string {
  if (isHex(g)) {
    if (!occupiedHexes(g, token).every((h) => hexInScene(g, bounds, h))) return OFF_MAP;
    const ref = tokenRefHex(g, token);
    return cellName(ref.col, ref.row);
  }
  const cells = occupiedCells(g, token);
  const first = cells[0];
  const last = cells[cells.length - 1];
  if (!first || !last) return OFF_MAP;
  for (const c of cells) if (c.x < 0 || c.y < 0 || c.x >= bounds.w || c.y >= bounds.h) return OFF_MAP;
  const a = cellName(first.x, first.y);
  const b = cellName(last.x, last.y);
  return a === b ? a : `${a} through ${b}`;
}

/** "10 ft up" or "5 ft down", null at ground level. */
export function elevationWords(elevation: number): string | null {
  if (elevation > 0) return `${elevation} ft up`;
  if (elevation < 0) return `${-elevation} ft down`;
  return null;
}

/**
 * A token's whole position: its cells, then ", 10 ft up" or ", 5 ft down"
 * when it is off the ground, then " on Upper floor" when it stands on a
 * floor other than the one shown (pass that floor's name as `floor`).
 */
export function positionWords(g: Grid, bounds: SceneBounds, token: PlacedToken & { elevation: number }, floor?: string): string {
  const up = elevationWords(token.elevation);
  return `${cellWords(g, bounds, token)}${up ? `, ${up}` : ""}${floor ? ` on ${floor}` : ""}`;
}

/**
 * The sentence that tells a reader how the map is laid out, said where the
 * map's focus target receives focus and by the Outliner tree. `isometric`
 * adds that the names follow the map before any turn.
 */
export function frameWords(g: Grid, bounds: SceneBounds, isometric = false): string {
  let cols: number;
  let rows: number;
  let lead: string;
  if (isHex(g)) {
    const span = sceneHexSpan(g, bounds);
    cols = span.cols;
    rows = span.rows;
    lead = `${cols} columns and ${rows} rows of hexes`;
  } else {
    cols = Math.ceil(bounds.w);
    rows = Math.ceil(bounds.h);
    lead = `${cols} by ${rows} squares`;
  }
  const last = cols > 0 ? `A to ${columnLetters(cols - 1)}` : "none";
  const sentence = `${lead}, columns ${last} from left to right and rows 1 to ${rows} from top to bottom.`;
  return isometric ? `${sentence} Columns and rows follow the map seen from above, before any turn.` : sentence;
}
