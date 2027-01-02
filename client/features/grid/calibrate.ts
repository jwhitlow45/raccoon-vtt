import type { SceneMap } from "#shared/model.ts";
import { isHex, SQUARES, type Grid } from "#shared/rules/grid.ts";
import { HEX_R, HEX_S, hexAt, hexCenter } from "#shared/rules/hex.ts";

/**
 * Grid alignment math (design section 5).
 *
 * Alignment edits only `cellPx` and `originPx`, both in the canonical pixel
 * space of the map's `full` variant. The DM works in world cells on the
 * canvas, and the map image is placed there by the scene's current
 * calibration, so a world point converts to a canonical pixel through that
 * calibration alone. Which variant the device happens to show (a phone shows
 * the half-size `mobile` one) never enters the math, because every variant
 * is stretched to the same world rectangle.
 */

export type Point = { x: number; y: number };

/** Map fields the math needs. */
export type Calibration = Pick<SceneMap, "cellPx" | "originPx">;
export type MapSize = Pick<SceneMap, "widthPx" | "heightPx">;

/** An image's size alone, which a grid lined up on it is sent with. */
export function sizeOf(map: MapSize): MapSize {
  return { widthPx: map.widthPx, heightPx: map.heightPx };
}
/** The grid a scene keeps on new art of its old image's shape, and how many times larger the new art is (scenes/create.ts `replacement`). */
export type KeptGrid = Calibration & { scale: number };

/** Squares per side of the alignment box. Three squares average out a hand-placed corner. */
export const BOX_CELLS = 3;

/** The schema's bounds for cellPx (shared/protocol.ts). */
export const MIN_CELL_PX = 1;
export const MAX_CELL_PX = 16_384;

/** The largest scene side in cells (design 10.5). */
const MAX_SCENE_CELLS = 200;

/**
 * A box over BOX_CELLS x BOX_CELLS squares of the map art, in canonical
 * pixels: its top-left corner and its side. On hexes (HX-D12) it holds the
 * 7 hexes of one and its six neighbors, `size` its side 3 hexes across
 * their flats, and its other side HEX_BOX_DEPTH of that: 3 by 2.89 cells
 * on hex rows, 2.89 by 3 on hex columns. It keeps that shape however it is
 * dragged, resized or nudged.
 */
export type CalBox = { x: number; y: number; size: number };

/** The hex box's depth over its width: two rows apart plus a corner above and below, over 3 hexes across. */
export const HEX_BOX_DEPTH = (2 * HEX_S + 2 * HEX_R) / BOX_CELLS;

/** The box's sides in canonical pixels, by the scene's grid. */
export function boxSides(box: CalBox, g: Grid): { w: number; h: number } {
  if (!isHex(g)) return { w: box.size, h: box.size };
  return g.orient === "rows" ? { w: box.size, h: box.size * HEX_BOX_DEPTH } : { w: box.size * HEX_BOX_DEPTH, h: box.size };
}

/**
 * The box the grid tool starts with, or moves to on a tap, at a world
 * point under the current calibration: the 3 by 3 squares around the
 * cell there, or the 7 hexes around the hex there.
 */
export function boxAt(cal: Calibration, g: Grid, at: Point): CalBox {
  if (!isHex(g)) return boxAtCell(cal, Math.floor(at.x) - 1, Math.floor(at.y) - 1);
  const c = worldToCanonical(cal, hexCenter(g, hexAt(g, at)));
  const size = BOX_CELLS * cal.cellPx;
  const { w, h } = boxSides({ x: 0, y: 0, size }, g);
  return { x: c.x - w / 2, y: c.y - h / 2, size };
}

/** The boxes placed by a calibration, which each stands for. A box moved, drawn or resized by hand is a new object, so it has none. */
const standing = new WeakMap<CalBox, Calibration>();

/**
 * A box placed on the cells of `cal`, standing for exactly that grid. Read
 * back from the box alone, an origin a hair off the image's edge would
 * snap onto it (ORIGIN_SNAP), and the scene's own grid would look like a
 * change waiting for Apply.
 */
export function standingBox(cal: Calibration, box: CalBox): CalBox {
  standing.set(box, { cellPx: cal.cellPx, originPx: cal.originPx });
  return box;
}

/** The boxes whose last step was stopped at the image's edge. */
const atEdge = new WeakSet<CalBox>();

export function stoppedAtEdge(box: CalBox): boolean {
  return atEdge.has(box);
}

/** The boxes of a draft whose size step took other cell numbers than the grid it grew from. */
const renumbered = new WeakSet<CalBox>();

export function renumberedBox(box: CalBox): boolean {
  return renumbered.has(box);
}

/** A calibration on the same picture `k` times as wide. */
export function scaledCalibration({ cellPx, originPx }: Calibration, k: number): Calibration {
  return { cellPx: cellPx * k, originPx: { x: originPx.x * k, y: originPx.y * k } };
}

/** A box on the same picture `k` times as wide, standing for the same grid of it. */
export function scaledBox(box: CalBox, k: number, g: Grid): CalBox {
  const next = standingBox(scaledCalibration(calibrationFromBox(box, g), k), { x: box.x * k, y: box.y * k, size: box.size * k });
  if (renumbered.has(box)) renumbered.add(next);
  return next;
}

/** The box each size step came from and which way it went. A move or a drag makes a box with none. */
const cameFrom = new WeakMap<CalBox, { box: CalBox; way: number }>();

/**
 * A box after one nudge of it, standing for `cal`, the grid it showed, with
 * that step made. A move adds its step to the origin, so the axis it leaves
 * alone keeps its number. A size step grows the cells about the box's
 * middle, so the lines never jump under it. An origin moved a whole cell
 * along draws the same lines and gives every place on the map the next
 * cell's number, so `edge` says what may happen to it:
 *
 * - "free": anything, on a map that came with its own grid.
 * - "stop": it keeps the numbers and stops at the image's edge. An origin
 *   before the image would mark an ordinary map as one that came with its
 *   grid (shared/rules/grid.ts `cameWithGrid`).
 * - "reduce": with nothing on the scene to move against, a size step takes
 *   the first origin at or after the edge that draws the same lines. A move
 *   still stops there.
 *
 * Hexes always stop, since the server holds them there (`HEX_ORIGIN`).
 */
export function steppedBox(cal: Calibration, box: CalBox, dx: number, dy: number, dsize: number, g: Grid = SQUARES, edge: "free" | "stop" | "reduce" = "free"): CalBox {
  // The opposite size step goes back to the box itself, since a stop or a hold at the edge would not undo by arithmetic.
  const last = dsize === 0 ? undefined : cameFrom.get(box);
  if (last && last.way === -Math.sign(dsize)) return last.box;
  // A box dragged by hand can stand a few pixels off the lines it shows (ORIGIN_SNAP), so the step is taken from them.
  const on = onLines(cal, box, g);
  const next = nudgeBox(on, dx, dy, dsize, g);
  // A size step at the smallest or largest cell is no step, so the opposite one has nothing of it to undo.
  if (dx === 0 && dy === 0 && next.size === on.size) return box;
  let { cellPx, originPx } = cal;
  let numbers = renumbered.has(box);
  if (dsize !== 0) {
    cellPx = round(Math.min(MAX_CELL_PX, Math.max(MIN_CELL_PX, next.size / BOX_CELLS)), 4);
    const k = cellPx / cal.cellPx;
    const { w, h } = boxSides(on, g);
    const mid = { x: on.x + w / 2, y: on.y + h / 2 };
    originPx = { x: mid.x - (mid.x - originPx.x) * k, y: mid.y - (mid.y - originPx.y) * k };
    if (edge === "reduce") {
      // A hair before the corner is held there, since the next line in would cut the art's first cells out.
      const hair = (v: number) => v > -ORIGIN_SNAP * cellPx && v < ORIGIN_SNAP * cellPx;
      const both = hair(originPx.x) && hair(originPx.y);
      const held = (v: number) => v < 0 && (isHex(g) ? both : v > -ORIGIN_SNAP * cellPx);
      const to = reducedOrigin(originPx, cellPx, g);
      const grown = originPx;
      originPx = isHex(g) ? (both ? { x: Math.max(0, originPx.x), y: Math.max(0, originPx.y) } : to) : { x: held(originPx.x) ? 0 : to.x, y: held(originPx.y) ? 0 : to.y };
      // Whole cells apart, so half a cell tells them from a hold at the corner.
      numbers ||= Math.abs(originPx.x - grown.x) > cellPx / 2 || Math.abs(originPx.y - grown.y) > cellPx / 2;
    }
  }
  // A move leaves the other axis as it was, to the last digit. Adding 0 makes the -0 a hair under zero rounds to 0.
  const tidy = (v: number, step: number) => (step !== 0 || dsize !== 0 ? round(v + step, 6) + 0 : v);
  const to = { x: tidy(originPx.x, dx), y: tidy(originPx.y, dy) };
  const stops = isHex(g) || edge !== "free";
  const held = stops ? { x: Math.max(0, to.x), y: Math.max(0, to.y) } : to;
  const stepped = standingBox({ cellPx, originPx: held }, { x: next.x + held.x - to.x, y: next.y + held.y - to.y, size: next.size });
  // Under a hundredth of a pixel is rounding, not a stop the DM would see.
  if (held.x - to.x > 0.01 || held.y - to.y > 0.01) atEdge.add(stepped);
  if (numbers) renumbered.add(stepped);
  if (dsize !== 0) cameFrom.set(stepped, { box, way: Math.sign(dsize) });
  return stepped;
}

/** The box moved onto the grid it shows. It keeps its own size, since one rebuilt from a rounded cell size would drift as the sizes add up. */
function onLines(cal: Calibration, box: CalBox, g: Grid): CalBox {
  const { w, h } = boxSides(box, g);
  const cell = canonicalToWorld(cal, { x: box.x + w / 2, y: box.y + h / 2 });
  const at = isHex(g) ? boxAt(cal, g, cell) : boxAtCell(cal, Math.floor(cell.x) - 1, Math.floor(cell.y) - 1);
  const its = boxSides(at, g);
  return { x: at.x + (its.w - w) / 2, y: at.y + (its.h - h) / 2, size: box.size };
}

/**
 * Of the origins that draw `cal`'s lines, the one nearest `saved` that is not
 * before the image, so that what stands on the scene keeps its place on the
 * art. On hexes one before the image leaves `cal` as it is.
 */
export function nearestLines(cal: Calibration, saved: Point, g: Grid = SQUARES): Calibration {
  const { cellPx, originPx: o } = cal;
  const whole = (v: number, to: number, step: number) => round(v + Math.round((to - v) / step) * step, 6) + 0;
  if (!isHex(g)) {
    const axis = (v: number, to: number) => {
      const at = whole(v, to, cellPx);
      return at < -0.01 ? round(at + cellPx, 6) : Math.max(0, at);
    };
    return { cellPx, originPx: { x: axis(o.x, saved.x), y: axis(o.y, saved.y) } };
  }
  const rows = g.orient === "rows";
  const [along, across] = rows ? [o.x, o.y] : [o.y, o.x];
  const [toAlong, toAcross] = rows ? [saved.x, saved.y] : [saved.y, saved.x];
  const rowPx = HEX_S * cellPx;
  const down = Math.round((toAcross - across) / rowPx);
  // The server refuses any origin below 0, so only a rounding rest counts as 0.
  const rest = (v: number) => (v < 0 && v > -1e-4 ? 0 : v);
  const a = rest(whole(along + (down * cellPx) / 2, toAlong, cellPx));
  const b = rest(round(across + down * rowPx, 6) + 0);
  return a < 0 || b < 0 ? cal : { cellPx, originPx: rows ? { x: a, y: b } : { x: b, y: a } };
}

/** The first origin at or after the image's corner that draws the same lines: whole cells away, or on hexes whole rows, each half a hex along, and then whole hexes. */
function reducedOrigin(origin: Point, cellPx: number, g: Grid): Point {
  const within = (v: number, step: number) => (step - mod(v, step) < 1e-3 ? 0 : mod(v, step));
  if (!isHex(g)) return { x: within(origin.x, cellPx), y: within(origin.y, cellPx) };
  const rows = g.orient === "rows";
  const [along, across] = rows ? [origin.x, origin.y] : [origin.y, origin.x];
  const rowPx = HEX_S * cellPx;
  const b = within(across, rowPx);
  const a = within(along + (Math.round((b - across) / rowPx) * cellPx) / 2, cellPx);
  return rows ? { x: a, y: b } : { x: b, y: a };
}

/** Whether a canonical point lies in the box. */
export function insideBox(box: CalBox, g: Grid, p: Point): boolean {
  const { w, h } = boxSides(box, g);
  return p.x >= box.x && p.x <= box.x + w && p.y >= box.y && p.y <= box.y + h;
}

export function worldToCanonical(cal: Calibration, p: Point): Point {
  return { x: p.x * cal.cellPx + cal.originPx.x, y: p.y * cal.cellPx + cal.originPx.y };
}

export function canonicalToWorld(cal: Calibration, p: Point): Point {
  return { x: (p.x - cal.originPx.x) / cal.cellPx, y: (p.y - cal.originPx.y) / cal.cellPx };
}

/** A box over the BOX_CELLS squares that start at cell (cx, cy) under the current calibration. */
export function boxAtCell(cal: Calibration, cx: number, cy: number): CalBox {
  const corner = worldToCanonical(cal, { x: cx, y: cy });
  return { x: corner.x, y: corner.y, size: BOX_CELLS * cal.cellPx };
}

/**
 * The box a drag between two world points draws. Map squares are square,
 * so the box is too: its side is the larger of the two spans, and it grows
 * from the point where the drag started, toward the finger.
 */
export function boxFromDrag(cal: Calibration, from: Point, to: Point, g: Grid = SQUARES): CalBox {
  const a = worldToCanonical(cal, from);
  const b = worldToCanonical(cal, to);
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  // On hexes the box keeps its shape: the finger sets whichever side it pulls farther, the other follows.
  const size = !isHex(g) ? Math.max(dx, dy) : g.orient === "rows" ? Math.max(dx, dy / HEX_BOX_DEPTH) : Math.max(dy, dx / HEX_BOX_DEPTH);
  const { w, h } = boxSides({ x: 0, y: 0, size }, g);
  return {
    x: b.x < a.x ? a.x - w : a.x,
    y: b.y < a.y ? a.y - h : a.y,
    size,
  };
}

export type Corner = "nw" | "ne" | "sw" | "se";

/** The box's corner, in canonical pixels. */
export function boxCorner(box: CalBox, corner: Corner, g: Grid = SQUARES): Point {
  const { w, h } = boxSides(box, g);
  return {
    x: corner === "nw" || corner === "sw" ? box.x : box.x + w,
    y: corner === "nw" || corner === "ne" ? box.y : box.y + h,
  };
}

const OPPOSITE: Record<Corner, Corner> = { nw: "se", ne: "sw", sw: "ne", se: "nw" };

/** Drags one corner to a world point, keeping the opposite corner where it is. */
export function resizeBox(cal: Calibration, box: CalBox, corner: Corner, to: Point, g: Grid = SQUARES): CalBox {
  const fixed = boxCorner(box, OPPOSITE[corner], g);
  const fixedWorld = canonicalToWorld(cal, fixed);
  return boxFromDrag(cal, fixedWorld, to, g);
}

/** Moves the box by canonical pixels and grows it about its center, keeping its shape. */
export function nudgeBox(box: CalBox, dx: number, dy: number, dsize = 0, g: Grid = SQUARES): CalBox {
  const size = Math.min(BOX_CELLS * MAX_CELL_PX, Math.max(BOX_CELLS * MIN_CELL_PX, box.size + dsize));
  const before = boxSides(box, g);
  const after = boxSides({ ...box, size }, g);
  return { x: box.x + dx - (after.w - before.w) / 2, y: box.y + dy - (after.h - before.h) / 2, size };
}

function round(v: number, places: number): number {
  const f = 10 ** places;
  return Math.round(v * f) / f;
}

/** `v` modulo `m` in [0, m), with float noise next to m folded back to 0. */
function mod(v: number, m: number): number {
  const r = ((v % m) + m) % m;
  return m - r < 1e-6 ? 0 : r;
}

/** An origin this close to the image's edge, as a fraction of a cell, is taken as on it. */
export const ORIGIN_SNAP = 0.05;

/**
 * The calibration the box describes. The origin is moved to the first grid
 * intersection at or right of and below the image's top-left corner, so
 * cell (0, 0) is the first whole square of the art and a margin before the
 * first printed line falls outside the scene.
 *
 * A hand-drawn box never lands exactly on the lines. On art whose squares
 * start at its edge, a box a hair above or left of a line put the origin
 * just under a whole cell, and the scene lost the art's first row or column
 * (LP5-OPS-4). So an origin within ORIGIN_SNAP of a cell from 0 or from a
 * whole cell is 0. A real margin is wider than that and is kept. A box
 * placed by a calibration, or nudged from one, stands for it instead
 * (`standingBox`, `steppedBox`).
 */
export function calibrationFromBox(box: CalBox, g: Grid = SQUARES): Calibration {
  const placed = standing.get(box);
  if (placed) return placed;
  const cellPx = round(Math.min(MAX_CELL_PX, Math.max(MIN_CELL_PX, box.size / BOX_CELLS)), 4);
  if (isHex(g)) return hexCalibration(box, g.orient, cellPx);
  return { cellPx, originPx: { x: snappedOrigin(box.x, cellPx), y: snappedOrigin(box.y, cellPx) } };
}

/**
 * The hex box's calibration (section 4.1): its middle is a hex center,
 * and the origin, the canonical pixel of world (0, 0), is reduced to the
 * first one at or after the image's top-left that puts a hex center there,
 * so it is never negative and the scene starts at the art's first whole
 * row. Hex rows are written along x, and hex columns read them mirrored.
 * Moving the origin down one row shifts the row half a hex, so the row's
 * parity carries into x. An origin within ORIGIN_SNAP of a cell from the
 * image's edge, or from the next row, is on the edge, as a square box's is.
 */
function hexCalibration(box: CalBox, orient: "rows" | "columns", cellPx: number): Calibration {
  const { w, h } = boxSides(box, { shape: "hex", orient });
  const slack = cellPx * ORIGIN_SNAP;
  return { cellPx, originPx: hexOrigin({ x: box.x + w / 2, y: box.y + h / 2 }, orient, cellPx, slack, slack) };
}

/**
 * The origin of hexes of `cellPx` with a center at `mid`, reduced to the
 * first row at or after the image's top-left (section 4.1). An origin
 * within `low` of the image's edge folds onto it, and one within `high`
 * under the next row or hex starts there instead.
 */
function hexOrigin(mid: Point, orient: "rows" | "columns", cellPx: number, low: number, high: number): Point {
  const [along, across] = orient === "rows" ? [mid.x, mid.y] : [mid.y, mid.x];
  const rowPx = HEX_S * cellPx;
  const first = across - HEX_R * cellPx;
  let row = Math.floor(first / rowPx);
  let b = first - row * rowPx;
  if (b >= rowPx - high) {
    b = 0;
    row += 1;
  } else if (b <= low) b = 0;
  const odd = ((row % 2) + 2) % 2 === 1;
  let a = mod(along - (odd ? 1 : 0.5) * cellPx, cellPx);
  if (a <= low || a >= cellPx - high) a = 0;
  const ox = round(orient === "rows" ? a : b, 2);
  const oy = round(orient === "rows" ? b : a, 2);
  return { x: ox, y: oy };
}

function snappedOrigin(v: number, cellPx: number): number {
  const origin = round(mod(v, cellPx), 2);
  const slack = cellPx * ORIGIN_SNAP;
  return origin <= slack || origin >= cellPx - slack ? 0 : origin;
}

/** A measured origin this close under a whole cell, as a fraction of a cell or at least FOUND_SNAP_PX, is taken as on the image's edge. */
export const FOUND_SNAP = 0.01;
export const FOUND_SNAP_PX = 1;

/**
 * The calibration a grid found in the map's pixels describes
 * (docs/design/design-v1-grid-detect.md section 6). The detector places the lines
 * to a fraction of a pixel, so its origin is kept as measured. The wide
 * snap of a hand-drawn box (ORIGIN_SNAP) would move a line found 6 px in
 * onto the image's edge, off the drawn lines.
 *
 * Only an origin just under a whole cell folds to 0. That is a line found
 * a hair before the image's edge, which would otherwise start cell (0, 0)
 * one square in, and the art's first row or column would fall outside the
 * scene (the LP5-OPS-4 case). An origin just past 0 keeps that square
 * already.
 */
export function calibrationFromFind(found: { cellPx: number; originPx: Point }): Calibration {
  const cellPx = round(Math.min(MAX_CELL_PX, Math.max(MIN_CELL_PX, found.cellPx)), 4);
  const slack = Math.max(FOUND_SNAP_PX, cellPx * FOUND_SNAP);
  const origin = (v: number) => {
    const o = round(mod(v, cellPx), 2);
    return o >= cellPx - slack ? 0 : o;
  };
  return { cellPx, originPx: { x: origin(found.originPx.x), y: origin(found.originPx.y) } };
}

/**
 * The calibration a hex grid found in the map's pixels describes
 * (docs/design/design-v1-grid-detect.md 10.7): its center taken as a hex center
 * and the origin reduced as Line up grid's hex box reduces it, so Apply
 * and the box agree. As for a square find, the measured origin is kept:
 * only one just under a whole row or hex folds onto the image's edge
 * (FOUND_SNAP), never the box's ORIGIN_SNAP.
 */
export function calibrationFromHexFind(found: { cellPx: number; center: Point; orient: "rows" | "columns" }): Calibration {
  const cellPx = round(Math.min(MAX_CELL_PX, Math.max(MIN_CELL_PX, found.cellPx)), 4);
  return { cellPx, originPx: hexOrigin(found.center, found.orient, cellPx, 0, Math.max(FOUND_SNAP_PX, cellPx * FOUND_SNAP)) };
}

/**
 * "Cells across by cells down": the art is that many squares edge to edge,
 * so the origin is its corner. Squares are square, so the two sizes are
 * averaged, and `mismatch` (0 for a perfect fit) says how far apart they
 * were, as a fraction, for a warning when the counts look wrong.
 */
export function calibrationFromCounts(map: MapSize, across: number, down: number): Calibration & { mismatch: number } {
  const byWidth = map.widthPx / across;
  const byHeight = map.heightPx / down;
  const cellPx = round(Math.min(MAX_CELL_PX, Math.max(MIN_CELL_PX, (byWidth + byHeight) / 2)), 4);
  const mismatch = Math.abs(byWidth - byHeight) / Math.max(byWidth, byHeight);
  return { cellPx, originPx: { x: 0, y: 0 }, mismatch };
}

/**
 * How many squares the image spans under its grid, for "Or count the
 * squares" to start from: the whole squares from the grid's first line on,
 * as fitBounds counts them. Image size over cell size would count a margin
 * before the first line or after the last as part of a square, so a map
 * lined up just now would show counts that do not match it (LP3-TABLE-3).
 * Not the scene's size: a Universal VTT import with a fractional origin
 * also covers the partial square before the image
 * (docs/design/design-v1-maps-vision.md section 3.1, step 3), and the DM can size
 * a scene past its image. Either would show counts the image does not have.
 */
export function imageSquares(map: MapSize & Calibration): { across: number; down: number } {
  const { w, h } = fitBounds(map);
  return { across: w, down: h };
}

/** Float error this short of a whole cell, or of a hex's far edge, still counts it. */
const FIT_SLACK = 0.02;

/**
 * The scene size that covers the whole cells of the map, from cell (0, 0)
 * to the last one that fits. A sliver of float error does not cost a cell.
 *
 * On hexes the scene must hold every hex wholly inside the art, and a hex
 * scene's size counts differently (docs/design/design-v1-hex-grids.md 4.1):
 * a height holds a row only when the row's whole hex fits, and a width
 * holds one hex fewer in odd rows, which stand out half a hex. So art 12.5
 * hexes wide and 7.2 tall needs a scene 13 wide and 8 tall, where the
 * square count (12 by 7) would leave out the last row and the last hex of
 * every odd row. A single row has no odd row, so it takes its hexes' count
 * as the width and no half hex, as a file name's counts read it
 * (server/assets/kinds.ts `nameGrid`).
 */
export function fitBounds(map: MapSize & Calibration, grid: Grid = SQUARES): { w: number; h: number } {
  const clamp = (n: number) => Math.min(MAX_SCENE_CELLS, Math.max(1, n));
  const across = (map.widthPx - map.originPx.x) / map.cellPx;
  const down = (map.heightPx - map.originPx.y) / map.cellPx;
  if (!isHex(grid)) return { w: clamp(Math.floor(across + FIT_SLACK)), h: clamp(Math.floor(down + FIT_SLACK)) };
  // The rows lattice's terms: columns mirror it with x and y swapped (shared/rules/hex.ts).
  const rows = grid.orient === "rows";
  const along = rows ? across : down;
  const deep = rows ? down : across;
  const lines = Math.max(0, Math.floor((deep + FIT_SLACK - 2 * HEX_R) / HEX_S) + 1);
  const even = Math.floor(along + FIT_SLACK);
  // Odd rows stand out half a hex, so art under a hex and a half wide has none, and a last odd row holds nothing to cover.
  const odd = Math.floor(along - 0.5 + FIT_SLACK);
  const covered = odd > 0 || lines % 2 === 1 ? lines : lines - 1;
  const reach = { w: clamp(Math.max(even, odd > 0 && lines > 1 ? odd + 1 : 0)), h: clamp(Math.ceil(covered <= 0 ? 0 : (covered - 1) * HEX_S + 2 * HEX_R)) };
  return rows ? reach : { w: reach.h, h: reach.w };
}

/** Whether two calibrations draw the same grid, to the precision the app stores. */
export function sameCalibration(a: Calibration, b: Calibration): boolean {
  return (
    Math.abs(a.cellPx - b.cellPx) < 1e-3 &&
    Math.abs(a.originPx.x - b.originPx.x) < 1e-2 &&
    Math.abs(a.originPx.y - b.originPx.y) < 1e-2
  );
}
