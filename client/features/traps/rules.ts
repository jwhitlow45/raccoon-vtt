import { LIMITS } from "#shared/limits.ts";
import { MIN_HEIGHT_FT, type BuildChunk, type CellRect, type RoomState, type Token, type Trap, type TrapArea, type TrapCheck, type TrapRig, type TrapZone } from "#shared/model.ts";
import type { TrapInput } from "#shared/protocol.ts";
import { footprintRect, hexAnchor, occupiedHexes, type PlacedToken } from "#shared/rules/footprint.ts";
import { onSqueezedLattice, ownWalk } from "#shared/rules/movement.ts";
import { routeWalk } from "#shared/rules/route.ts";
import { cornerAt, hexAt, hexCenter, hexCorners, hexInScene, hexNeighbors, sceneHexSpan, HEX_R, type Hex, type HexGrid } from "#shared/rules/hex.ts";
import { groundAt, rangeGround } from "#shared/rules/heights.ts";
import { inRects, pitFloorOf, rectHexes, trapCreature, wireHexes } from "#shared/rules/traps.ts";
import { ABILITY_NAMES, choiceText } from "#shared/rules/skills.ts";
import { damageTypeName } from "#shared/rules/damage.ts";
import { CONDITIONS } from "#shared/srd/conditions.ts";
import { LEVEL_BANDS, TRAP_PRESET_IDS, trapPreset, type LevelBand } from "#shared/srd/traps.ts";
import type { AskFill } from "../rolls/logic.ts";
import { DECOR_MIN_PX } from "../../lib/tokenView.ts";
import { BADGE_PX, trapBadgeBox } from "./badge.ts";
import { findDoor, segmentDistance, type Point } from "../doors/doors.ts";
import { cellWord, isHex, type Grid } from "#shared/rules/grid.ts";
import { ownEntry } from "#shared/records.ts";

/*
 * The Trap tool's rules (docs/design/design-v1-traps.md 4.1 and 4.2), as plain
 * functions for node --test: snapping the zone being drawn, finding the
 * trap under a tap, a new trap from Blank, Alarm or an SRD preset, the
 * pane's one-line summaries, and what Ask to search and Ask to disarm fill.
 *
 * On a hex scene (docs/design/design-v1-hex-grids.md phase H2) a zone's
 * rectangles are of hex keys, a column and a row, drawn from the hex under
 * each end of the drag, and a wire's ends snap to hex corners, which lie on
 * the 1/64 lattice the server keeps them on.
 */

export type ZoneKind = "squares" | "wire" | "door";

/** A trap the tool starts from: blank, an alarm, or an SRD preset's id. */
export const START_BLANK = "blank";
export const START_ALARM = "alarm";

export const BAND_NAMES: Record<LevelBand, string> = { "1-4": "Levels 1–4", "5-10": "Levels 5–10", "11-16": "Levels 11–16", "17-20": "Levels 17–20" };

/** The Start from choices, Blank and Alarm first, then the SRD's traps in its order. */
export function startChoices(): { value: string; label: string; detail?: string }[] {
  const presets = TRAP_PRESET_IDS.map((id) => {
    const p = trapPreset(id, "1-4")!;
    return { value: id, label: p.name };
  });
  return [{ value: START_BLANK, label: "Blank" }, { value: START_ALARM, label: "Alarm", detail: "a note only" }, ...presets];
}

/** The zone kind a start picks, or null for one that leaves the choice as it is. */
export function startKind(start: string): ZoneKind | null {
  const preset = trapPreset(start, "1-4");
  return preset ? preset.zone.kind : null;
}

export function zoneKind(zone: TrapZone): ZoneKind {
  return "cells" in zone ? "squares" : "wire" in zone ? "wire" : "door";
}

// ------------------------------------------------------------ drawing a zone

type Bounds = { w: number; h: number };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * The squares between where a drag began and where it is, snapped to whole
 * cells and kept on the scene. A side stops at 20 cells, counted from the
 * cell the drag began on, so the rectangle never jumps away from it.
 */
export function rectBetween(g: Grid, a: Point, b: Point, bounds: Bounds): CellRect {
  const side = LIMITS.trapRectSide;
  const keys = keySpan(g, bounds);
  const [ax, ay] = keyAt(g, a, keys);
  const [bx, by] = keyAt(g, b, keys);
  const w = Math.min(Math.abs(bx - ax) + 1, side);
  const h = Math.min(Math.abs(by - ay) + 1, side);
  const rect = { x: bx < ax ? ax - w + 1 : ax, y: by < ay ? ay - h + 1 : ay, w, h };
  return isHex(g) ? onSceneHexes(g, rect, bounds, [{ col: ax, row: ay }, { col: bx, row: by }]) : rect;
}

/**
 * The squares a tap places (4.1): the start's own size when it is a
 * preset on squares (a Hidden Pit's 2 x 2), else one square, its corner on
 * the tapped square and kept inside the scene.
 */
export function tapRect(g: Grid, at: Point, start: string, band: LevelBand, bounds: Bounds): CellRect {
  const zone = trapPreset(start, band)?.zone;
  const keys = keySpan(g, bounds);
  const w = Math.min(zone?.kind === "squares" ? zone.w : 1, keys.w);
  const h = Math.min(zone?.kind === "squares" ? zone.h : 1, keys.h);
  const [x, y] = keyAt(g, at, keys);
  const rect = { x: clamp(x, 0, keys.w - w), y: clamp(y, 0, keys.h - h), w, h };
  return isHex(g) ? onSceneHexes(g, rect, bounds) : rect;
}

/**
 * A rectangle of hex keys kept to the scene's hexes, as the server asks
 * (reducer/traps.ts trapProblem). A short line's last key lies inside the
 * span of keys but off the scene (hex.ts hexInScene): the last column's
 * on hex rows, the last row's on hex columns. A tap's keeps its size by
 * moving back where that fits it. Otherwise the rectangle gives up its
 * last column on hex rows, or its last row on hex columns, while it holds
 * such a key. A drag compares that shrunk rectangle with its valid endpoint
 * lines and keeps the most hexes. An equal area favors the line containing
 * the outermost dragged hex, the pointer's hex when both ends are on that
 * edge. Empty staggered lines give way to the line before.
 */
function onSceneHexes(g: HexGrid, r: CellRect, bounds: Bounds, drag?: readonly [Hex, Hex]): CellRect {
  const off = (q: CellRect) => {
    for (let row = q.y; row < q.y + q.h; row++) for (let col = q.x; col < q.x + q.w; col++) if (!hexInScene(g, bounds, { col, row })) return true;
    return false;
  };
  const rows = g.orient === "rows";
  const along = (q: CellRect) => (rows ? q.x : q.y);
  const back = (q: CellRect): CellRect => (rows ? { ...q, x: q.x - 1 } : { ...q, y: q.y - 1 });
  if (!drag) {
    for (let q = r; ; q = back(q)) {
      if (!off(q)) return q;
      if (along(q) === 0) break;
    }
  }
  let out = r;
  while (off(out)) {
    if (rows ? out.w > 1 : out.h > 1) out = rows ? { ...out, w: out.w - 1 } : { ...out, h: out.h - 1 };
    else if (along(out) > 0) out = back(out);
    // A one-hex-wide scene has empty odd lines, so a preset must give up its other side too.
    else if (rows ? out.h > 1 : out.w > 1) out = rows ? { ...out, h: out.h - 1 } : { ...out, w: out.w - 1 };
    // A line with no hex at all, on a scene under two hexes across, gives way to the line before it.
    else if (rows ? out.y > 0 : out.x > 0) out = rows ? { ...out, y: out.y - 1 } : { ...out, x: out.x - 1 };
    else break;
  }
  if (drag && off(r)) {
    const edgeEnd = (rows ? drag[0].col > drag[1].col : drag[0].row > drag[1].row) ? drag[0] : drag[1];
    const edge = { col: clamp(edgeEnd.col, r.x, r.x + r.w - 1), row: clamp(edgeEnd.row, r.y, r.y + r.h - 1) };
    for (const end of drag) {
      const line = rows ? { ...r, y: clamp(end.row, r.y, r.y + r.h - 1), h: 1 } : { ...r, x: clamp(end.col, r.x, r.x + r.w - 1), w: 1 };
      if (off(line)) continue;
      const area = line.w * line.h;
      const bestArea = out.w * out.h;
      const holdsEdge = edge.col >= line.x && edge.col < line.x + line.w && edge.row >= line.y && edge.row < line.y + line.h;
      if (area > bestArea || (area === bestArea && holdsEdge)) out = line;
    }
  }
  return out;
}

/** The keys a scene's cells run over: its cells, or on hexes the columns and rows of its hex keys (hex.ts sceneHexSpan). */
function keySpan(g: Grid, bounds: Bounds): Bounds {
  if (!isHex(g)) return bounds;
  const span = sceneHexSpan(g, bounds);
  return { w: span.cols, h: span.rows };
}

/** The key of the cell or hex under a point, kept within the scene's keys. */
function keyAt(g: Grid, p: Point, keys: Bounds): [number, number] {
  if (!isHex(g)) return [clamp(Math.floor(p.x), 0, keys.w - 1), clamp(Math.floor(p.y), 0, keys.h - 1)];
  const h = hexAt(g, p);
  return [clamp(h.col, 0, keys.w - 1), clamp(h.row, 0, keys.h - 1)];
}

/** Whether a point is a wire's end: a cell corner or an edge midpoint, never a cell's center. */
function wireSpot(x: number, y: number): boolean {
  return Number.isInteger(x * 2) && Number.isInteger(y * 2) && (Number.isInteger(x) || Number.isInteger(y));
}

/** The wire end nearest a point: a cell corner or an edge midpoint, on the scene. On hexes, the nearest hex corner on the scene. */
export function wireEnd(g: Grid, p: Point, bounds: Bounds): [number, number] {
  const x = clamp(p.x, 0, bounds.w);
  const y = clamp(p.y, 0, bounds.h);
  if (isHex(g)) return nearestCorner(g, { x, y }, bounds, () => true) ?? [x, y];
  const candidates: [number, number][] = [
    [Math.round(x), Math.round(y)],
    [Math.round(x), Math.min(bounds.h, Math.floor(y) + 0.5)],
    [Math.min(bounds.w, Math.floor(x) + 0.5), Math.round(y)],
  ];
  let best = candidates[0]!;
  let bestD = Infinity;
  for (const c of candidates) {
    const d = Math.hypot(c[0] - x, c[1] - y);
    if (d < bestD) {
      best = c;
      bestD = d;
    }
  }
  return best;
}

const wireLength = (a: readonly [number, number], b: readonly [number, number]) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/**
 * A wire from one snapped end toward a point, or null while it is shorter
 * than half a cell. One drawn past 20 cells stops at the end nearest the
 * 20-cell mark along the drag that keeps it within 20.
 */
export function wireBetween(g: Grid, a: [number, number], to: Point, bounds: Bounds): { a: [number, number]; b: [number, number] } | null {
  let b = wireEnd(g, to, bounds);
  const max = LIMITS.trapWireMax;
  if (wireLength(a, b) > max) {
    const len = Math.hypot(to.x - a[0], to.y - a[1]);
    const target = { x: a[0] + ((to.x - a[0]) * max) / len, y: a[1] + ((to.y - a[1]) * max) / len };
    if (isHex(g)) {
      const end = nearestCorner(g, target, bounds, (c) => wireLength(a, c) <= max);
      return end && wireLength(a, end) >= LIMITS.trapWireMin ? { a, b: end } : null;
    }
    let best: [number, number] | null = null;
    let bestD = Infinity;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const c: [number, number] = [Math.round(target.x * 2) / 2 + dx / 2, Math.round(target.y * 2) / 2 + dy / 2];
        if (!wireSpot(c[0], c[1]) || c[0] < 0 || c[1] < 0 || c[0] > bounds.w || c[1] > bounds.h || wireLength(a, c) > max) continue;
        const d = Math.hypot(c[0] - target.x, c[1] - target.y);
        if (d < bestD) {
          best = c;
          bestD = d;
        }
      }
    }
    if (!best) return null;
    b = best;
  }
  return wireLength(a, b) < LIMITS.trapWireMin ? null : { a, b };
}

/**
 * The hex corner on the scene nearest a point that `keep` takes, among the
 * corners of the hex holding it and its six neighbors, or null for none.
 * Corners come from hex.ts cornerAt, on the 1/64 lattice.
 */
function nearestCorner(g: HexGrid, p: Point, bounds: Bounds, keep: (c: [number, number]) => boolean): [number, number] | null {
  const h = hexAt(g, p);
  let best: [number, number] | null = null;
  let bestD = Infinity;
  for (const near of [h, ...hexNeighbors(g, h)]) {
    for (const corner of hexCorners(g, near)) {
      const c = cornerAt(g, corner);
      const end: [number, number] = [c.x, c.y];
      if (c.x < 0 || c.y < 0 || c.x > bounds.w || c.y > bounds.h || !keep(end)) continue;
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (d < bestD - 1e-9) {
        best = end;
        bestD = d;
      }
    }
  }
  return best;
}

/** Cells the rectangles cover, a cell two share counted once. */
export function rectsCells(rects: readonly CellRect[]): number {
  const seen = new Set<string>();
  for (const r of rects) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) seen.add(`${x},${y}`);
  return seen.size;
}

/** The rectangles with one more added, or why it does not fit: at most 8 rectangles and 400 cells, in the scene's cell word. */
export function withRect(g: Grid, rects: readonly CellRect[], rect: CellRect): { ok: true; rects: CellRect[] } | { ok: false; why: string } {
  const word = cellWord(g, true);
  if (rects.length >= LIMITS.trapRects) return { ok: false, why: `A trap holds at most ${LIMITS.trapRects} rectangles of ${word}.` };
  const next = [...rects, rect];
  if (rectsCells(next) > LIMITS.trapCells) return { ok: false, why: `A trap's ${word} are at most ${LIMITS.trapCells} ${isHex(g) ? "hexes" : "cells"}.` };
  return { ok: true, rects: next };
}

// ------------------------------------------------------------ where a trap lies

export type Box = { x0: number; y0: number; x1: number; y1: number };

/** A trap's zone on the map in cells, or null for a door trap whose door is gone. On hexes, the box round its hexes. */
export function zoneBox(g: Grid, trap: Pick<Trap, "zone" | "sceneId">, chunks: Readonly<Record<string, BuildChunk>>): Box | null {
  const zone = trap.zone;
  if ("cells" in zone && isHex(g)) return hexesBox(g, rectHexes(zone.cells));
  if ("cells" in zone) {
    let box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (const r of zone.cells) box = { x0: Math.min(box.x0, r.x), y0: Math.min(box.y0, r.y), x1: Math.max(box.x1, r.x + r.w), y1: Math.max(box.y1, r.y + r.h) };
    return box;
  }
  if ("wire" in zone) {
    const { a, b } = zone.wire;
    return { x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]) };
  }
  const door = findDoor(chunks, trap.sceneId, zone.door);
  return door ? { x0: Math.min(door.a.x, door.b.x), y0: Math.min(door.a.y, door.b.y), x1: Math.max(door.a.x, door.b.x), y1: Math.max(door.a.y, door.b.y) } : null;
}

/** The box round some hexes: each a cell across its flat sides and HEX_R from its center to a point. */
export function hexesBox(g: HexGrid, hexes: readonly Hex[]): Box {
  const half = g.orient === "rows" ? { x: 0.5, y: HEX_R } : { x: HEX_R, y: 0.5 };
  let box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const h of hexes) {
    const c = hexCenter(g, h);
    box = { x0: Math.min(box.x0, c.x - half.x), y0: Math.min(box.y0, c.y - half.y), x1: Math.max(box.x1, c.x + half.x), y1: Math.max(box.y1, c.y + half.y) };
  }
  return box;
}

export function boxCenter(box: Box): Point {
  return { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
}

/**
 * Where a trap's badge sits, in cells (Badge): inside its zone's box by its
 * top left corner, at a wire's middle, or on its door's. Null for a door
 * that is gone.
 */
export function trapBadgeAt(g: Grid, trap: Pick<Trap, "zone" | "sceneId">, chunks: Readonly<Record<string, BuildChunk>>, scale: number): { x: number; y: number } | null {
  const zone = trap.zone;
  if ("cells" in zone) {
    const box = zoneBox(g, trap, chunks)!;
    const s = 1 / scale;
    return { x: box.x0 + (BADGE_PX / 2 + 2) * s, y: box.y0 + (BADGE_PX / 2 + 2) * s };
  }
  if ("wire" in zone) return { x: (zone.wire.a[0] + zone.wire.b[0]) / 2, y: (zone.wire.a[1] + zone.wire.b[1]) / 2 };
  return findDoor(chunks, trap.sceneId, zone.door)?.mid ?? null;
}

/**
 * The trap under a tap at `scale` pixels a cell: one whose badge covers the
 * point, else one whose squares hold it, or whose wire or door lies within
 * `slop` cells of it. The badge goes first: it keeps its size on screen and
 * draws over every zone, so on small squares it reaches past its own trap's.
 * Of several, the nearest, then the last made (the higher id), which draws
 * on top. All of it is read on Top-down's flat cells, since the board shows
 * Top-down while the Trap tool is out (features/view/choice.ts topDownTool).
 */
export function trapAt<T extends Pick<Trap, "id" | "zone" | "sceneId"> & Partial<Pick<Trap, "found">>>(g: Grid, traps: readonly T[], chunks: Readonly<Record<string, BuildChunk>>, p: Point, slop: number, scale: number): T | null {
  return nearestTrap(traps, (t) => badgeDistance(g, t, chunks, p, scale), Infinity) ?? nearestTrap(traps, (t) => trapDistance(g, t, chunks, p), slop);
}

function nearestTrap<T extends Pick<Trap, "id">>(traps: readonly T[], distance: (trap: T) => number, reach: number): T | null {
  let best: T | null = null;
  let bestD = Infinity;
  for (const trap of traps) {
    const d = distance(trap);
    if (d === Infinity || d > reach) continue;
    if (d < bestD || (d === bestD && best !== null && trap.id > best.id)) {
      best = trap;
      bestD = d;
    }
  }
  return best;
}

/** How far a point on a trap's badge, or on the eye beside it, lies from the badge's middle, in cells. Infinity off them. */
function badgeDistance(g: Grid, trap: Pick<Trap, "zone" | "sceneId"> & Partial<Pick<Trap, "found">>, chunks: Readonly<Record<string, BuildChunk>>, p: Point, scale: number): number {
  const at = trapBadgeAt(g, trap, chunks, scale);
  if (!at) return Infinity;
  const box = trapBadgeBox(at, scale, trap.found === true);
  return p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1 ? Math.hypot(p.x - at.x, p.y - at.y) : Infinity;
}

function trapDistance(g: Grid, trap: Pick<Trap, "zone" | "sceneId">, chunks: Readonly<Record<string, BuildChunk>>, p: Point): number {
  const zone = trap.zone;
  if ("cells" in zone && isHex(g)) {
    const h = hexAt(g, p);
    return inRects(zone.cells, h.col, h.row) ? 0 : Infinity;
  }
  if ("cells" in zone) return zone.cells.some((r) => p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h) ? 0 : Infinity;
  if ("wire" in zone) return segmentDistance(p, { x: zone.wire.a[0], y: zone.wire.a[1] }, { x: zone.wire.b[0], y: zone.wire.b[1] });
  const door = findDoor(chunks, trap.sceneId, zone.door);
  return door ? segmentDistance(p, door.a, door.b) : Infinity;
}

/** The ground under a trap's squares: the highest, as a footprint stands on the highest ground under it. */
export function zoneGround(chunks: Readonly<Record<string, BuildChunk>>, sceneId: string, rects: readonly CellRect[]): number {
  let top = -Infinity;
  for (const r of rects) top = Math.max(top, rangeGround(chunks, sceneId, { x0: r.x, y0: r.y, x1: r.x + r.w, y1: r.y + r.h }));
  return top === -Infinity ? 0 : top;
}

/** A pit's floor for a depth under the lid's ground, stopping at the height rules' −100 ft. */
export function pitFloor(ground: number, depth: number): number {
  return Math.max(MIN_HEIGHT_FT, Math.round(ground - depth));
}

/** The creatures on a trap's squares now, for Set it off with none selected: never an object or the dead (6.2). A wire or a door has none standing on it. */
export function tokensOn(g: Grid, trap: Pick<Trap, "zone" | "sceneId">, view: Pick<RoomState, "characters"> & { tokens: Readonly<Record<string, Token | undefined>> }): string[] {
  const zone = trap.zone;
  if (!("cells" in zone)) return [];
  const out: string[] = [];
  for (const t of Object.values(view.tokens)) {
    if (!t || t.sceneId !== trap.sceneId || !trapCreature(view, t)) continue;
    if (isHex(g)) {
      if (occupiedHexes(g, t).some((h) => inRects(zone.cells, h.col, h.row))) out.push(t.id);
      continue;
    }
    const f = footprintRect(g, t);
    if (zone.cells.some((r) => f.x < r.x + r.w && f.x + f.w > r.x && f.y < r.y + r.h && f.y + f.h > r.y)) out.push(t.id);
  }
  return out.sort();
}

// ------------------------------------------------------------ the drag label

/** A trap as a player's view holds it: no state, and `disarmed` once the DM disarms it (shared/project.ts ProjectedTrap). */
export type SeenTrap = Pick<Trap, "id" | "name" | "zone" | "sceneId"> & { state?: Trap["state"]; disarmed?: true };

/**
 * Whether a drag's label warns of a trap (4.5): for the DM every armed
 * one, and for a player every found one not disarmed, which is every trap
 * their view holds that the DM did not disarm. Client only: it reads only
 * what the viewer already holds.
 */
export function warnsOf(trap: SeenTrap, role: "dm" | "player"): boolean {
  return role === "dm" ? trap.state === "armed" : trap.disarmed !== true;
}

const EPS = 1e-9;

/** Which side of the line a-b the point is on: 1, -1, or 0 on it. */
function side(ax: number, ay: number, bx: number, by: number, px: number, py: number): number {
  const v = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  return v > EPS ? 1 : v < -EPS ? -1 : 0;
}

function segmentsMeet(a: Point, b: Point, c: readonly [number, number], d: readonly [number, number]): boolean {
  const d1 = side(c[0], c[1], d[0], d[1], a.x, a.y);
  const d2 = side(c[0], c[1], d[0], d[1], b.x, b.y);
  const d3 = side(a.x, a.y, b.x, b.y, c[0], c[1]);
  const d4 = side(a.x, a.y, b.x, b.y, d[0], d[1]);
  if (d1 * d2 > 0 || d3 * d4 > 0) return false;
  if (d1 !== 0 || d2 !== 0) return true;
  // Along the wire's own line: they meet only where they overlap.
  return Math.max(a.x, b.x) >= Math.min(c[0], d[0]) - EPS && Math.min(a.x, b.x) <= Math.max(c[0], d[0]) + EPS && Math.max(a.y, b.y) >= Math.min(c[1], d[1]) - EPS && Math.min(a.y, b.y) <= Math.max(c[1], d[1]) + EPS;
}

/** Positions along a polyline of a token's top-left corners, every quarter cell, the start first. */
function samples(points: readonly Point[]): Point[] {
  const out: Point[] = points.length > 0 ? [points[0]!] : [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) * 4));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

/**
 * The traps a drag's walk crosses, in the order it meets them: squares its
 * footprint is on anywhere past where it starts, and wires the line through
 * its footprint's middle crosses, by the same orientation rule the server
 * reads (shared/rules/traps.ts walkEvents). `points` are the token's top
 * left corners along the walk, the start first, and `fp` its footprint
 * with whether it stands squeezed where it starts (`squeeze`, the token's
 * own flag). A door trap goes off when the door opens, never on a walk.
 */
export function crossedTraps<T extends Pick<Trap, "id" | "zone">>(g: Grid, traps: readonly T[], fp: { w: number; h: number; squeeze?: boolean }, points: readonly Point[]): T[] {
  if (traps.length === 0 || points.length < 2) return [];
  // A box reads as its size by its longer side on hexes (footprint.ts sizeCategory), as every rule reads a custom size there.
  if (isHex(g)) return crossedOnHexes(g, traps, { size: "custom", w: fp.w, h: fp.h, x: 0, y: 0 }, fp.squeeze === true, points);
  const at = samples(points);
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of at) {
    x0 = Math.min(x0, p.x);
    y0 = Math.min(y0, p.y);
    x1 = Math.max(x1, p.x + fp.w);
    y1 = Math.max(y1, p.y + fp.h);
  }
  const hits: { trap: T; at: number }[] = [];
  for (const trap of traps) {
    const zone = trap.zone;
    if ("cells" in zone) {
      const rects = zone.cells.filter((r) => r.x < x1 - EPS && r.x + r.w > x0 + EPS && r.y < y1 - EPS && r.y + r.h > y0 + EPS);
      if (rects.length === 0) continue;
      const j = at.findIndex((p, i) => i > 0 && rects.some((r) => p.x < r.x + r.w - EPS && p.x + fp.w > r.x + EPS && p.y < r.y + r.h - EPS && p.y + fp.h > r.y + EPS));
      if (j > 0) hits.push({ trap, at: j });
    } else if ("wire" in zone) {
      const { a, b } = zone.wire;
      if (Math.max(a[0], b[0]) < x0 || Math.min(a[0], b[0]) > x1 || Math.max(a[1], b[1]) < y0 || Math.min(a[1], b[1]) > y1) continue;
      for (let j = 1; j < at.length; j++) {
        const p = { x: at[j - 1]!.x + fp.w / 2, y: at[j - 1]!.y + fp.h / 2 };
        const q = { x: at[j]!.x + fp.w / 2, y: at[j]!.y + fp.h / 2 };
        if (side(a[0], a[1], b[0], b[1], p.x, p.y) === 0) continue;
        if (segmentsMeet(p, q, a, b)) {
          hits.push({ trap, at: j });
          break;
        }
      }
    }
  }
  return hits.sort((m, n) => m.at - n.at || (m.trap.id < n.trap.id ? -1 : 1)).map((h) => h.trap);
}

/**
 * crossedTraps on hexes, read as the server walks a leg there
 * (shared/rules/route.ts routeWalk): a spot a hex along the hex line
 * between each piece's reference hexes, at the size the piece walks at, so
 * a squeezed walk takes only its squeezed hexes (HX7-CROSSES-SQUEEZE), the
 * leg's last as it lands. The walk starts squeezed as the token stands
 * (`squeezed`, its own flag), as the server's walk starts, since a full
 * token may stand on a squeeze's anchors after a drag or a placement off
 * the grid (review FU37-ASTRA-01). Each later point stands squeezed where
 * it lies on a squeeze's anchors, as a route's stops do and as the drop
 * that lands there sends it (movement.ts onSqueezedLattice). A zone's
 * rectangles are of hex keys, met where any hex of the footprint is one, and a wire is
 * crossed by the line between two spots' anchors.
 */
function crossedOnHexes<T extends Pick<Trap, "id" | "zone">>(g: HexGrid, traps: readonly T[], token: PlacedToken, squeezed: boolean, points: readonly Point[]): T[] {
  const standing = (p: Point, i: number): PlacedToken => ({ ...token, x: p.x, y: p.y, ...((i === 0 ? squeezed : onSqueezedLattice(g, token, p)) ? { squeeze: true as const } : {}) });
  const trace = points.map((p, i) => ownWalk({ ...standing(p, i), sceneId: "", elevation: 0 }));
  const end = trace[trace.length - 1]!;
  const spots = routeWalk(g, trace, { buildChunks: {} }, undefined, { endSqueezed: end.squeeze === true }).map(
    (s, j, all): PlacedToken => ({ ...token, x: s.x, y: s.y, ...((j === all.length - 1 ? end.squeeze === true : s.squeezed === true) ? { squeeze: true as const } : {}) }),
  );
  const hits: { trap: T; at: number }[] = [];
  for (const trap of traps) {
    const zone = trap.zone;
    if ("cells" in zone) {
      const j = spots.findIndex((p, i) => i > 0 && occupiedHexes(g, p).some((h) => inRects(zone.cells, h.col, h.row)));
      if (j > 0) hits.push({ trap, at: j });
    } else if ("wire" in zone) {
      const { a, b } = zone.wire;
      for (let j = 1; j < spots.length; j++) {
        const p = hexAnchor(g, spots[j - 1]!);
        const q = hexAnchor(g, spots[j]!);
        if (side(a[0], a[1], b[0], b[1], p.x, p.y) === 0) continue;
        if (segmentsMeet(p, q, a, b)) {
          hits.push({ trap, at: j });
          break;
        }
      }
    }
  }
  return hits.sort((m, n) => m.at - n.at || (m.trap.id < n.trap.id ? -1 : 1)).map((h) => h.trap);
}

/** "Crosses Hidden Pit", "Crosses Hidden Pit and Falling Net", "Crosses Hidden Pit and 2 more". */
export function crossesText(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  if (names.length === 1) return `Crosses ${names[0]}`;
  if (names.length === 2) return `Crosses ${names[0]} and ${names[1]}`;
  return `Crosses ${names[0]} and ${names.length - 1} more`;
}

// ------------------------------------------------------------ a new trap

/** A blank trap's rig: it goes off for party creatures stepping onto it, stops them and hits them, and does nothing else until the DM says. */
function blankRig(squares: boolean): TrapRig {
  return { on: squares ? ["enter"] : [], who: "party", floor: false, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false };
}

/**
 * An alarm: a line in the DM's log and nothing players can see. It never
 * stops the creature, whose player would notice, never marks itself found,
 * and arms again for the next creature.
 */
function alarmRig(squares: boolean): TrapRig {
  return { ...blankRig(squares), resets: "nextTurn", stops: false, foundOnSpring: false };
}

/** The keys of the hexes a wire meets, as one rectangle of at most 20 a side: a preset's hexes to draw start there. */
function wireKeys(g: HexGrid, wire: { a: [number, number]; b: [number, number] }): CellRect {
  const hexes = wireHexes(g, wire);
  const x0 = Math.max(0, Math.min(...hexes.map((h) => h.col)));
  const y0 = Math.max(0, Math.min(...hexes.map((h) => h.row)));
  const x1 = Math.max(...hexes.map((h) => h.col)) + 1;
  const y1 = Math.max(...hexes.map((h) => h.row)) + 1;
  return { x: x0, y: y0, w: Math.max(1, Math.min(x1 - x0, LIMITS.trapRectSide)), h: Math.max(1, Math.min(y1 - y0, LIMITS.trapRectSide)) };
}

/** The cells a wire's box covers, at least one: a preset's squares to draw start there. */
function wireCells(wire: { a: [number, number]; b: [number, number] }): CellRect {
  const x0 = Math.floor(Math.min(wire.a[0], wire.b[0]));
  const y0 = Math.floor(Math.min(wire.a[1], wire.b[1]));
  const x1 = Math.max(x0 + 1, Math.ceil(Math.max(wire.a[0], wire.b[0])));
  const y1 = Math.max(y0 + 1, Math.ceil(Math.max(wire.a[1], wire.b[1])));
  return { x: x0, y: y0, w: Math.min(x1 - x0, LIMITS.trapRectSide), h: Math.min(y1 - y0, LIMITS.trapRectSide) };
}

/**
 * A new trap as the tool makes it (4.1), from Blank, Alarm or a preset at
 * a party level. The zone is the one drawn, whatever kind the preset has:
 * a squares-only rule (its triggers, its pit, hitting everyone on it) falls
 * away on a wire or a door. A preset's squares to draw start as its own
 * squares, and its cone at the zone's middle, aimed east, for the DM to
 * place.
 */
export function newTrapInput(input: { grid: Grid; id: string; sceneId: string; start: string; band: LevelBand; zone: TrapZone; chunks: Readonly<Record<string, BuildChunk>> }): TrapInput {
  const { zone, grid } = input;
  const squares = "cells" in zone;
  const base = { id: input.id, sceneId: input.sceneId, zone };
  if (input.start === START_ALARM) return { ...base, name: "Alarm", rig: alarmRig(squares) };
  const preset = trapPreset(input.start, input.band);
  if (!preset) return { ...base, name: "Trap", rig: blankRig(squares) };
  const box = zoneBox(grid, { zone, sceneId: input.sceneId }, input.chunks);
  const center = box ? boxCenter(box) : { x: 0, y: 0 };
  let hits: TrapRig["hits"] = "trigger";
  if (preset.hits === "draw") {
    if ("cells" in zone) hits = { cells: zone.cells.map((r) => ({ ...r })) };
    else if ("wire" in zone) hits = { cells: [isHex(grid) ? wireKeys(grid, zone.wire) : wireCells(zone.wire)] };
  } else if (typeof preset.hits === "object") {
    // The ground of the hex or square under the zone's middle (H3 on hexes).
    const under = isHex(grid) ? hexAt(grid, center) : { col: Math.floor(center.x), row: Math.floor(center.y) };
    const ground = groundAt(input.chunks, input.sceneId, under.col, under.row);
    hits = { area: { shape: "cone", size: preset.hits.cone, origin: { x: center.x, y: center.y, z: ground }, yaw: 0, includeOrigin: false } };
  }
  const { on, ...rest } = preset.rig;
  const rig: TrapRig = { ...rest, on: squares ? (on.length > 0 ? on : ["enter"]) : [], hits };
  if (squares && preset.pitDepth !== undefined) rig.pit = { floor: pitFloor(zoneGround(input.chunks, input.sceneId, zone.cells), preset.pitDepth) };
  return { ...base, name: preset.name, rig };
}

/**
 * The pane's first line (4.1): "From Hidden Pit, levels 1–4", the party
 * level read back from the save's DC and the damage, or the preset's name
 * alone once they no longer match any level's.
 */
export function presetLine(rig: Pick<TrapRig, "preset" | "save" | "damage" | "below">): string | null {
  if (!rig.preset) return null;
  const any = trapPreset(rig.preset, "1-4");
  if (!any) return null;
  const exact = LEVEL_BANDS.find((b) => {
    const p = trapPreset(rig.preset!, b)!;
    return p.rig.save?.dc === rig.save?.dc && damageKey(p.rig.damage) === damageKey(rig.damage);
  });
  // A trapdoor's level reads off what the floor below left of it (intoPatch), its falling part gone,
  // where that names one level: a spiked pit's spikes do, a plain pit's nothing does not.
  const left = rig.below === true && !exact ? pitBands(rig.preset).filter((b) => b.dc === rig.save?.dc && damageKey(b.rest) === damageKey(rig.damage)) : [];
  const band = exact ?? (left.length === 1 ? left[0]!.band : undefined);
  return band ? `From ${any.name}, ${BAND_NAMES[band].toLowerCase()}` : `From ${any.name}`;
}

// ------------------------------------------------------------ the pane's lines

const TRIGGER_WORDS: Record<TrapRig["on"][number], string> = {
  enter: "A creature steps onto it",
  turnStart: "starts its turn on it",
  turnEnd: "ends its turn on it",
  leave: "steps off it",
};

export const TRIGGER_ORDER: readonly TrapRig["on"][number][] = ["enter", "turnStart", "turnEnd", "leave"];

export const WHO_WORDS: Record<TrapRig["who"], string> = { party: "Party creatures", others: "Other creatures", any: "Any creature" };

/** "Steps onto it or starts its turn on it, party creatures on the floor". */
export function triggerSummary(trap: Pick<Trap, "zone"> & { rig: TrapRig }): string {
  const rig = trap.rig;
  const kind = zoneKind(trap.zone);
  const how =
    kind === "wire"
      ? "Crossed"
      : kind === "door"
        ? "Opened"
        : TRIGGER_ORDER.filter((t) => rig.on.includes(t))
            .map((t, i) => (i === 0 ? TRIGGER_WORDS[t].replace(/^A creature /, "") : TRIGGER_WORDS[t]))
            .join(" or ")
            .replace(/^./, (c) => c.toUpperCase());
  const who = [WHO_WORDS[rig.who].toLowerCase(), rig.minSize ? "Small or larger" : null, rig.floor ? "on the floor" : null].filter(Boolean).join(", ");
  return `${how}, by ${who}`;
}

/**
 * "Goes off once, stops the creature" or "Arms again at the start of the
 * next turn, 3 uses left": the words of the pane's own switch and uses
 * field, one wording per idea (docs/design/design-v1-look-pass-2.md 2.10).
 * A trapdoor (`below`, docs/design/design-v1-floors.md phase 4, 4.6) names
 * the floor it drops to, `below` its name, or null on the lowest floor,
 * where it drops no one.
 */
export function afterSummary(rig: TrapRig, pitDepth: number | null, opened = false, below: string | null = null): string {
  const parts = [rig.resets === "never" ? "Goes off once" : "Arms again at the start of the next turn"];
  if (rig.usesLeft !== undefined) parts.push(rig.usesLeft === 0 ? "no uses left" : `${rig.usesLeft} ${rig.usesLeft === 1 ? "use" : "uses"} left`);
  if (rig.stops) parts.push("stops the creature");
  if (opened) parts.push("its pit is open");
  else if (pitDepth !== null) parts.push(`opens a ${pitDepth} ft pit`);
  else if (rig.below === true) parts.push(below === null ? "drops to no floor" : `drops to ${below}`);
  return parts.join(", ");
}

// A trapdoor (docs/design/design-v1-floors.md phase 4, 4.6): a pit that opens onto the floor below.

/** The Into choice's name, under Opens a pit, where the trap's floor has a floor below. */
export const INTO_GROUP = "Into";

/** Into's first choice, the pit that lowers the trap's own squares. Its other is the floor below's name. */
export const A_PIT = "A pit";

/** Into's help while it drops to the floor below, in place of the pit's depth. */
export function intoHelp(below: string): string {
  return `Creatures standing on it fall to ${below}, onto the same squares.`;
}

/** The server's refusal of a trapdoor on a floor with none below it, which the pane shows where a stored one has none. */
export function noFloorUnder(floor: string): string {
  return `There is no floor below ${floor}.`;
}

/** A floor's own name, else its scene's, for the words: "Cellar". */
export function floorWord(view: Pick<RoomState, "scenes">, sceneId: string): string {
  const scene = ownEntry(view.scenes, sceneId);
  return scene?.floor?.name ?? scene?.name ?? "this floor";
}

/** What Into reads off the rig: a pit, the floor below, or neither while Opens a pit is off. */
export function intoOf(rig: Pick<TrapRig, "pit" | "below">): "pit" | "below" | null {
  return rig.below === true ? "below" : rig.pit !== undefined ? "pit" : null;
}

type Damage = NonNullable<TrapRig["damage"]>;
type IntoPatch = { pit: { floor: number } | null; below: true | null; damage?: Damage | null; note?: string | null };

const damageKey = (d: TrapRig["damage"]) => (d ?? []).map((p) => `${p.formula} ${p.type}`).join(",");

/** A pit preset's levels, each with its falling part (the first Bludgeoning part) and its other parts, or none for a preset that opens no pit. */
function pitBands(preset: string | undefined): { band: LevelBand; falling: Damage[number]; rest: Damage; note: string | undefined; dc: number | undefined }[] {
  if (!preset) return [];
  return LEVEL_BANDS.flatMap((band) => {
    const p = trapPreset(preset, band);
    const damage = p?.rig.damage ?? [];
    const at = damage.findIndex((d) => d.type === "bludgeoning");
    if (!p || p.pitDepth === undefined || at < 0) return [];
    return [{ band, falling: damage[at]!, rest: damage.filter((_, i) => i !== at), note: p.rig.note, dc: p.rig.save?.dc }];
  });
}

/**
 * The rig's patch for an Into choice: the floor below clears the pit, and
 * a pit clears the trapdoor and starts 10 ft deep, as Opens a pit does, so
 * a rig never holds both (protocol.ts PIT_OR_BELOW).
 *
 * One drop deals its falling damage once, from the fall card
 * (D-261121-101). So the floor below takes a pit preset's falling part and
 * its pit words off the stored rig, but only while both its damage and its
 * note are still one level's preset, as made, or the 10 ft pit A pit
 * writes back over a level's other parts. The rig stores no level, so
 * anything the DM changed in either leaves the whole trap as written.
 * Back to a pit, a trap from a pit preset that holds no Bludgeoning part
 * becomes the 10 ft pit it starts as: the 10 ft drop's falling part, and
 * the levels 1-4 pit words where it holds none, whatever its level was
 * (SOL-03). Trapdoors stored before v0.4.0 keep the damage they hold.
 */
export function intoPatch(choice: "pit" | "below", ground: number, rig?: Pick<TrapRig, "preset" | "damage" | "note" | "save">): IntoPatch {
  const bands = pitBands(rig?.preset);
  if (choice === "below") {
    const patch: IntoPatch = { pit: null, below: true };
    const level =
      bands.find((b) => b.note !== undefined && b.note === rig?.note && b.dc === rig?.save?.dc && damageKey([b.falling, ...b.rest]) === damageKey(rig?.damage)) ??
      // The exact 10 ft pit that A pit writes back, whatever level's other parts it keeps (PUB46-SOL-04).
      bands.find((b) => bands[0]!.note !== undefined && bands[0]!.note === rig?.note && b.dc === rig?.save?.dc && damageKey([bands[0]!.falling, ...b.rest]) === damageKey(rig?.damage));
    if (level) {
      patch.damage = level.rest.length > 0 ? level.rest.map((d) => ({ ...d })) : null;
      patch.note = null;
    }
    return patch;
  }
  const patch: IntoPatch = { pit: { floor: pitFloor(ground, 10) }, below: null };
  const ten = bands[0];
  if (ten && !(rig?.damage ?? []).some((d) => d.type === "bludgeoning")) {
    patch.damage = [{ ...ten.falling }, ...(rig?.damage ?? []).map((d) => ({ ...d }))];
    if (rig?.note === undefined && ten.note !== undefined) patch.note = ten.note;
  }
  return patch;
}

/** The rig's patch for the Opens a pit switch: on, the 10 ft pit that A pit makes (intoPatch), off, neither a pit nor a trapdoor. */
export function opensPitPatch(on: boolean, ground: number, rig: Pick<TrapRig, "preset" | "damage" | "note" | "save">): IntoPatch {
  return on ? intoPatch("pit", ground, rig) : { pit: null, below: null };
}

/** An open pit's line in the pane, where its depth no longer reads: "Opened: its floor is at −10 ft.", with a true minus. */
export function openedLine(pit: { floor: number }): string {
  const floor = pitFloorOf(pit);
  return `Opened: its floor is at ${floor < 0 ? `\u2212${-floor}` : floor} ft.`;
}

export function hitsSummary(g: Grid, rig: TrapRig): string {
  if (rig.hits === "trigger") return "The creature that set it off";
  if (rig.hits === "zone") return "Everyone on the trap";
  if ("cells" in rig.hits) return `Everyone in ${rectsCells(rig.hits.cells)} drawn ${cellWord(g, rectsCells(rig.hits.cells) !== 1)}`;
  return `Everyone in a ${rig.hits.area.size} ft ${rig.hits.area.shape}`;
}

/** "Dexterity save, DC 13, 2d10 Bludgeoning, half on a pass", as the group save's fill line reads (4.4). */
export function saveSummary(rig: TrapRig): string {
  const parts: string[] = [];
  if (rig.save) parts.push(`${ABILITY_NAMES[rig.save.ability]} save, DC ${rig.save.dc}`);
  else parts.push("No save");
  if (rig.damage) parts.push(rig.damage.map((d) => `${d.formula} ${damageTypeName(d.type)}`).join(" + "));
  if (rig.save && rig.damage) parts.push(rig.save.onPass === "half" ? "half on a pass" : "none on a pass");
  if (rig.conditions) parts.push(`${rig.conditions.map((c) => CONDITIONS[c].name).join(" and ")} on a fail`);
  if (!rig.damage && !rig.conditions) return rig.save ? `${parts[0]}, no effect yet` : NONE;
  return parts.join(", ");
}

/** "Wisdom (Perception) DC 15: the pressure plate". */
export function checkText(check: TrapCheck): string {
  return `${choiceText(check)} DC ${check.dc}${check.what ? `: ${check.what}` : ""}`;
}

/** Every empty summary in the pane reads this, whatever its group holds. */
export const NONE = "None";

export function findSummary(rig: TrapRig): string {
  const parts = rig.find.map(checkText);
  if (rig.disarm?.check) parts.push(`disarm ${checkText(rig.disarm.check)}`);
  return parts.length > 0 ? parts.join(", ") : NONE;
}

/** Message: its line, else "Only a click", else None. */
export function readSummary(rig: Pick<TrapRig, "message" | "sound">): string {
  return rig.message ?? (rig.sound ? `Only a ${rig.sound}` : NONE);
}

/** Map effects: "2 things", or None. */
export function alsoSummary(rig: Pick<TrapRig, "actions">): string {
  const n = rig.actions.length;
  return n === 0 ? NONE : `${n} ${n === 1 ? "thing" : "things"}`;
}

/** The DM note's first line, or None. */
export function noteSummary(rig: Pick<TrapRig, "note">): string {
  return rig.note ? (rig.note.split("\n")[0] ?? NONE) : NONE;
}

/**
 * The toast when a toast's Save and damage cannot start the group save,
 * since the open one holds work: where to go instead, and that nothing is
 * lost without asking (docs/design/design-v1-look-pass-2.md D26).
 */
export const GROUP_SAVE_HELD = "A group save is already open. Use Save and damage on the trap's card, which asks before replacing it.";

// ------------------------------------------------------------ asking for rolls

/**
 * Ask to search (4.2): Request a roll filled with its first find check and
 * its DC, and a second check of the same DC as the other choice. The note
 * is "Search", never the trap's name, which players may not know.
 */
export function searchFill(rig: Pick<TrapRig, "find">): AskFill | null {
  const first = rig.find[0];
  if (!first) return null;
  const choices = rig.find.filter((c) => c.dc === first.dc).map((c) => (c.skill ? { ability: c.ability, skill: c.skill } : { ability: c.ability }));
  const unique = choices.filter((c, i) => choices.findIndex((o) => o.ability === c.ability && o.skill === c.skill) === i);
  return { test: { kind: "check", choices: unique }, dc: first.dc, note: "Search" };
}

/** Ask to disarm: its disarm check, with the note "Disarm". None without a check. */
export function disarmFill(rig: Pick<TrapRig, "disarm">): AskFill | null {
  const check = rig.disarm?.check;
  if (!check) return null;
  return { test: { kind: "check", choices: [check.skill ? { ability: check.ability, skill: check.skill } : { ability: check.ability }] }, dc: check.dc, note: "Disarm" };
}

// ------------------------------------------------------------ text fields

/** A single line as the trap's fields take it: trimmed, and cut to `max` without splitting a character. Empty is null. */
export function cleanLine(text: string, max: number): string | null {
  let s = text.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (s.length > max) {
    s = s.slice(0, max);
    if (/[\ud800-\udbff]$/.test(s)) s = s.slice(0, -1);
    s = s.trim();
  }
  return s === "" ? null : s;
}

/** The DM note: line breaks kept, other control characters dropped, cut to 1,000 without splitting a character. */
export function cleanNote(text: string): string {
  let s = text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim();
  if (s.length > LIMITS.trapNoteChars) {
    s = s.slice(0, LIMITS.trapNoteChars);
    if (/[\ud800-\udbff]$/.test(s)) s = s.slice(0, -1);
  }
  return s;
}

/** The area a trap hits, from an area tool draft's template, without its caster, owner or look. */
export function trapAreaOf(t: TrapArea): TrapArea {
  return {
    shape: t.shape,
    size: t.size,
    ...(t.width !== undefined ? { width: t.width } : {}),
    ...(t.height !== undefined ? { height: t.height } : {}),
    origin: { x: t.origin.x, y: t.origin.y, z: t.origin.z },
    yaw: t.yaw,
    ...(t.pitch !== undefined ? { pitch: t.pitch } : {}),
    ...(t.faceOffset !== undefined ? { faceOffset: { ...t.faceOffset } } : {}),
    ...(t.anchor !== undefined ? { anchor: t.anchor } : {}),
    includeOrigin: t.includeOrigin,
  };
}

/**
 * Whether a trap's name shows on the map at this zoom, in screen px per
 * square: only where a Medium creature's name shows (canvas/useBoardText.ts,
 * which drops a token's name under DECOR_MIN_PX), so a crowded map zoomed
 * out keeps its badges and no names that run into each other and the
 * creatures' (docs/design/design-v1-traps.md 4.1).
 */
export function trapNameShown(scale: number): boolean {
  return scale >= DECOR_MIN_PX;
}
