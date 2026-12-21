import { FOG_SUBCELLS, type Token } from "#shared/model.ts";
import { onHolder } from "#shared/rules/attach.ts";
import { footprintRect, footprintSubcells, type FootprintToken } from "#shared/rules/footprint.ts";
import type { Grid } from "#shared/rules/grid.ts";
import type { Ground } from "#shared/rules/held.ts";
import type { SegmentIndex } from "#shared/rules/segments.ts";
import { clipFootprint } from "#shared/rules/vision.ts";
import type { Footprint } from "../../features/areas/volume.ts";
import { footprintCells, type GroundCell } from "../../lib/groundCells.ts";
import { atDragSpot, drawnAt, footprint, rulesSpot, type ViewToken } from "../../lib/scene.ts";
import { drawnStandBase, type DrawnHeights, type DrawnSource } from "../../lib/view.ts";
import type { DragSpot } from "../../state/localDrags.ts";
import { pillReach } from "../../features/measure/pillPlace.ts";
import { dragTagPill } from "../dragTag.ts";
import type { CellBox, FogView } from "./fogView.ts";

/**
 * The stand rule (docs/design/design-v1-isometric-view.md 5.2, D-261026-5), the
 * security rule of the isometric view: for a player on a scene with fog,
 * a thing that stands up stands only when every fog sub-cell under its
 * Top-down footprint is revealed to that viewer. Anything else lies flat
 * on the ground stage under the fog, as Top-down draws it, so Isometric
 * never shows a player more than Top-down does. Everything on the DM's
 * device, or on a scene without fog, stands (`FogView.all`).
 *
 * Every caller that stands something up asks here, and the board routes
 * whatever is refused to the ground stage (`splitTokens`), so no upright
 * path can skip the test.
 *
 * On a hex scene a creature's footprint is its hexes (docs/design/design-v1-hex-grids.md
 * 4.2), which reach past its drawn box at their points, so the rule reads
 * the fog sub-cells inside those hexes (footprint.ts footprintSubcells),
 * beside the box its art is drawn in. It reads every one of them, not
 * only those the server's wall clip keeps (HX-D10): a creature with a wall
 * through its hexes then needs more of its ground revealed to stand, never
 * less, so the rule fails closed whatever walls a player's device holds.
 * The DM's dimming reads the clipped ones, as the server withholds by them.
 */

/** Whether a box in cells stands for this viewer: every sub-cell it touches is revealed. */
export function boxStands(fog: FogView, box: CellBox): boolean {
  return fog.boxClear(box);
}

type BoxToken = Pick<ViewToken, "x" | "y" | "size" | "w" | "h" | "squeeze" | "rotation" | "kind" | "nudge">;

/**
 * The two boxes a token covers in Top-down: the body as it is drawn,
 * turned by its rotation about its middle as TokenNode.tsx's TokenBody
 * turns the art and its clip, and the footprint the rules read (snapped,
 * and squeezed while it squeezes). Testing both fails closed whichever of
 * the two a later change draws. On hexes the second is the box around the
 * fog sub-cells of its hexes (`subcellBox(footprintSubcells(...))`).
 *
 * A nudged token is drawn off its stored spot (docs/design/design-v1-snap-off.md
 * 6.2), so the body is at the drawn spot and the footprint at the stored
 * one. `at` is a drawn point, a ghost's frame, whose rules spot is
 * `rulesSpot` of it. Without `at` both read the token as it stands.
 */
export function tokenBoxes(g: Grid, token: BoxToken, at?: { x: number; y: number }): [CellBox, CellBox] {
  const drawn = at ?? drawnAt(g, token);
  const spot = at ? rulesSpot(token, at) : token;
  const body = turnedBody(drawn, footprint(token), token.rotation, token.kind === "object");
  if (g.shape === "hex") return [body, subcellBox(footprintSubcells(g, { ...token, x: spot.x, y: spot.y }))];
  const rule = footprintRect(g, { ...token, x: spot.x, y: spot.y });
  return [body, { x0: rule.x, y0: rule.y, x1: rule.x + rule.w, y1: rule.y + rule.h }];
}

/**
 * Where a standee stands (docs/design/design-v1-snap-off.md 6.2): its art
 * on its drawn box, and its base on the ground under the cells of its rules
 * footprint, so a nudge that leans over a ledge never stands it on the
 * ledge it is not on.
 */
export function standeeFooting(g: Grid, token: Pick<ViewToken, "x" | "y" | "size" | "w" | "h" | "squeeze" | "nudge">): { box: { x: number; y: number; w: number; h: number }; cells: GroundCell[] } {
  const fp = footprint(token);
  const at = drawnAt(g, token);
  return { box: { x: at.x, y: at.y, w: fp.w, h: fp.h }, cells: footprintCells(g, token) };
}

/**
 * The cells under a standee this device drags, at its drag's spot
 * (state/localDrags.ts), whose ground its base, its decor and its rules
 * outline stand on. A spot that names no squeeze reads the full footprint,
 * as a drop that clears the squeeze lands it. A lone drag's landing that
 * squeezes reads the one cell it squeezes into, as `standeeFooting` does
 * once it lands, so a higher neighbor never lifts it (SNAPBUILD-ASTRA-05).
 */
export function dragFootingCells(g: Grid, token: Pick<ViewToken, "x" | "y" | "size" | "w" | "h" | "squeeze">, spot: DragSpot): GroundCell[] {
  return footprintCells(g, spot.squeeze === undefined ? { ...token, x: spot.x, y: spot.y, squeeze: undefined } : atDragSpot(token, spot));
}

/** A token as its drawn base reads it: its footprint, and the link it may sit on a holder by. */
export type SeatedToken = FootprintToken & Partial<Pick<Token, "id" | "sceneId" | "attached">>;

/**
 * The token whose drawn base a token takes (docs/design/design-v1-iso-depth.md
 * 5.4): itself, or for one that sits on its holder (rules/attach.ts
 * onHolder) its holder's, and so down its holders, as `holderOf` finds
 * them. A rider shares its holder's elevation, so the two stood at one
 * height until the stand surface put each on the tread under its own
 * middle, and a Medium rider on a Large mount across a stair floated over
 * the mount's back (ISOBUILD-ASTRA-02). The standees, the rings' readers
 * (canvas/boardPick.ts tokenBase) and the drag's seat (canvas/isoDrag.ts
 * dragPlan) all read this one.
 */
export function seatCarrier(token: SeatedToken, holderOf: (id: string) => SeatedToken | undefined): SeatedToken {
  let at = token;
  const seen = new Set<string>();
  for (;;) {
    const link = at.attached;
    if (!link || !onHolder(link.kind) || at.id === undefined) return at;
    // A loop of links the rules let stand (rules/attach.ts) ends where it closes.
    seen.add(at.id);
    const holder = seen.has(link.to) ? undefined : holderOf(link.to);
    if (!holder || holder.sceneId !== at.sceneId) return at;
    at = holder;
  }
}

/** A token's drawn base in cells (view.ts drawnStandBase), standing where its seat's carrier stands (`seatCarrier`). */
export function seatedStandBase(src: DrawnSource, heights: DrawnHeights, g: Grid, feetPerCell: number, token: SeatedToken, holderOf: (id: string) => SeatedToken | undefined): number {
  const at = seatCarrier(token, holderOf);
  return drawnStandBase(src, heights, footprintCells(g, at), at.elevation, feetPerCell);
}

/**
 * Where a token this device drags stands mid-drag, in cells of drawn
 * height (relief/IsoBoard.tsx): on its holder's base while it rides with
 * its holder's own drag, or keeps its seat at its spot, where the drag
 * finds its ring (isoDrag.ts dragPlan's seat), else on the stand base of
 * its own landing there. `seated` says which, for the seat it draws with.
 */
export function dragSpotBase<T extends ViewToken>(
  input: {
    src: DrawnSource;
    heights: DrawnHeights;
    grid: Grid;
    feetPerCell: number;
    holderOf: (id: string) => T | undefined;
    /** This device's drag spots, by token id. */
    spots: Readonly<Record<string, DragSpot | undefined>>;
    /** Whether a token keeps its seat with its corner at a spot (movement/drop.ts seenSeat). */
    keepsSeat: (token: T, spot: DragSpot) => boolean;
    /** The elevation in feet the drop would land a token at, at a spot (movement/drop.ts previewLanding). */
    landing: (token: T, spot: DragSpot) => number;
  },
  token: T,
  spot: DragSpot,
): { base: number; seated: boolean } {
  const seen = new Set<string>();
  const at = (t: T, s: DragSpot): { base: number; seated: boolean } => {
    seen.add(t.id);
    const link = t.attached;
    const holder = link && onHolder(link.kind) && !seen.has(link.to) ? input.holderOf(link.to) : undefined;
    const holderSpot = holder ? input.spots[holder.id] : undefined;
    if (holder && holderSpot) return { base: at(holder, holderSpot).base, seated: true };
    // Off its holder's footprint a token stands on its own, unless the holder moves with it.
    if (holder && input.keepsSeat(t, s)) return { base: seatedStandBase(input.src, input.heights, input.grid, input.feetPerCell, holder, input.holderOf), seated: true };
    return { base: drawnStandBase(input.src, input.heights, dragFootingCells(input.grid, t, s), input.landing(t, s), input.feetPerCell), seated: false };
  };
  return at(token, spot);
}

/** One box around both of a token's boxes, for a flat ghost's clip and the DM's dimming. */
export function tokenBox(g: Grid, token: BoxToken, at?: { x: number; y: number }): CellBox {
  const [body, rule] = tokenBoxes(g, token, at);
  return { x0: Math.min(body.x0, rule.x0), y0: Math.min(body.y0, rule.y0), x1: Math.max(body.x1, rule.x1), y1: Math.max(body.y1, rule.y1) };
}

/** The box in cells around fog sub-cells, each its whole square. */
function subcellBox(subs: readonly (readonly [number, number])[]): CellBox {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [sx, sy] of subs) {
    x0 = Math.min(x0, sx);
    y0 = Math.min(y0, sy);
    x1 = Math.max(x1, sx + 1);
    y1 = Math.max(y1, sy + 1);
  }
  return { x0: x0 / FOG_SUBCELLS, y0: y0 / FOG_SUBCELLS, x1: x1 / FOG_SUBCELLS, y1: y1 / FOG_SUBCELLS };
}

/**
 * On the DM's device, whether a standee draws dimmed (5.4): no sub-cell
 * under it is revealed in `fog`, the fog the DM's map draws, or never
 * where the scene has no fog (null). That fog holds the party's explored
 * ground on a per-player scene, so a creature on ground a player explored
 * stays bright, as the DM's map shows that ground (D-261026-18). On hexes
 * it reads the sub-cells of the creature's hexes alone, those the scene's
 * sight walls `clip` keeps (vision.ts sightClipOf and clipFootprint), the
 * server's footprint test (project.ts footprintFogged). So a standee dims
 * exactly when players are withheld it, whatever the corners of its drawn
 * body or the ground past a wall through its hex hold (D-261026-24).
 */
export function dimmedForDm(fog: FogView | null, g: Grid, token: BoxToken, clip: SegmentIndex | null): boolean {
  if (fog === null) return false;
  if (g.shape !== "hex") return !fog.boxAny(tokenBox(g, token));
  return !clipFootprint(g, token, clip).kept.some(([sx, sy]) => fog.revealed(sx, sy));
}

/**
 * Whether both of a token's boxes stand: on hexes its drawn body and every
 * fog sub-cell inside its hexes, each one as the server reads it.
 */
function tokenStands(fog: FogView, g: Grid, token: BoxToken, at?: { x: number; y: number }): boolean {
  if (g.shape === "hex") {
    const [body] = tokenBoxes(g, token, at);
    const spot = at ? rulesSpot(token, at) : token;
    return boxStands(fog, body) && footprintSubcells(g, { ...token, x: spot.x, y: spot.y }).every(([sx, sy]) => fog.revealed(sx, sy));
  }
  const [body, rule] = tokenBoxes(g, token, at);
  return boxStands(fog, body) && boxStands(fog, rule);
}

/** How far from a right angle a turn may be and still be drawn as one, so a stored 90 reads as exactly 90. */
const RIGHT_ANGLE_EPS = 1e-12;

/**
 * The box of a body w by h with its corner at `at`, turned by `rotation`
 * degrees about its middle: the rectangle's corners for an object, whose
 * clip is square, and the ellipse's extent for anything else. A turn that
 * is not finite draws unturned, as Top-down draws it. A circle, and any
 * body at a right angle, gets an exact box, so a token on a sub-cell line
 * touches no sub-cell past it: rounding in the general form would push its
 * edge a hair over the line.
 */
export function turnedBody(at: { x: number; y: number }, size: { w: number; h: number }, rotation: number, square: boolean): CellBox {
  const rad = ((Number.isFinite(rotation) ? rotation : 0) * Math.PI) / 180;
  const c = snapUnit(Math.abs(Math.cos(rad)));
  const s = snapUnit(Math.abs(Math.sin(rad)));
  if (s === 0 || (!square && size.w === size.h)) return { x0: at.x, y0: at.y, x1: at.x + size.w, y1: at.y + size.h };
  const cx = at.x + size.w / 2;
  const cy = at.y + size.h / 2;
  const a = size.w / 2;
  const b = size.h / 2;
  if (c === 0) return { x0: cx - b, y0: cy - a, x1: cx + b, y1: cy + a };
  const hx = square ? a * c + b * s : Math.sqrt(a * a * c * c + b * b * s * s);
  const hy = square ? a * s + b * c : Math.sqrt(a * a * s * s + b * b * c * c);
  return { x0: cx - hx, y0: cy - hy, x1: cx + hx, y1: cy + hy };
}

function snapUnit(v: number): number {
  return v < RIGHT_ANGLE_EPS ? 0 : v > 1 - RIGHT_ANGLE_EPS ? 1 : v;
}

/**
 * Whether a creature stands up as a standee. Party members and tokens every
 * player sees (`aboveFog`, lib/scene.ts drawsAboveFog) draw above the fog
 * in Top-down, so they stand wherever they are.
 */
export function creatureStands(fog: FogView, g: Grid, token: ViewToken, aboveFog: boolean): boolean {
  if (fog.all || aboveFog) return true;
  return tokenStands(fog, g, token);
}

/**
 * Whether another member's drag ghost stands at one eased frame, judged at
 * that frame's spot, so a ghost whose path crosses fog lies flat on every
 * frame it is over fog. Its name tag is judged by its own box.
 */
export function ghostStands(fog: FogView, g: Grid, token: ViewToken, at: { x: number; y: number }): boolean {
  if (fog.all) return true;
  return tokenStands(fog, g, token, at);
}

/**
 * Whether a standing ghost's name tag stands too: by the box of the pill
 * Top-down draws for it at this zoom (dragTag.ts dragTagPill), anywhere its
 * slide along the screen's edge can put it (pillPlace.ts pillReach). At low
 * zoom that pill covers many cells, all of which must be revealed, since
 * Top-down draws it under the fog.
 */
export function ghostTagStands(fog: FogView, token: Pick<ViewToken, "size" | "w" | "h">, at: { x: number; y: number }, name: string, scale: number, boardPx: number | null): boolean {
  if (fog.all) return true;
  // Its outline, 1.5 px wide, is centered on the pill's edge, so half of it lies outside the box.
  const edge = 1 / scale;
  const r = pillReach({ ...dragTagPill(token, at, name, scale), boardPx });
  return boxStands(fog, { x0: r.x0 - edge, y0: r.y0 - edge, x1: r.x1 + edge, y1: r.y1 + edge });
}

/** Which tokens stand as standees and which lie flat under the fog, for the board's two stages. */
export function splitTokens<T extends ViewToken>(fog: FogView, g: Grid, tokens: readonly T[], aboveFog: (t: T) => boolean): { standing: T[]; flat: T[] } {
  const standing: T[] = [];
  const flat: T[] = [];
  for (const t of tokens) (creatureStands(fog, g, t, aboveFog(t)) ? standing : flat).push(t);
  return { standing, flat };
}

/**
 * Whether a line in cells stands, a tether's: every sub-cell it can paint
 * is revealed, by its stroke's half width `r` in cells with round caps
 * (strokeSubcells). With no width, every sub-cell the segment passes
 * through, corners included, so a line that grazes a fogged corner stays
 * flat.
 */
export function lineStands(fog: FogView, a: { x: number; y: number }, b: { x: number; y: number }, r = 0): boolean {
  if (fog.all) return true;
  let ok = true;
  strokeSubcells(a, b, r, (sx, sy) => {
    if (!fog.revealed(sx, sy)) ok = false;
    return ok;
  });
  return ok;
}

type P = { x: number; y: number };

/**
 * Every sub-cell whose closed square lies within `r` cells of the segment,
 * row by row, until `visit` says stop: what a stroke of half width r with
 * round caps can paint. Closed squares fail closed: a line along a
 * sub-cell line, or through a corner, counts the sub-cells on both sides
 * of it, and a stroke whose edge only touches a square counts it.
 * Returns the number of candidate squares checked, for the tether bench.
 */
export function strokeSubcells(a: P, b: P, r: number, visit: (sx: number, sy: number) => boolean): number {
  const k = FOG_SUBCELLS;
  const s = 1 / k;
  // Float slack, so a square the stroke's edge touches is never missed.
  const near = Math.max(0, r) + 1e-9;
  const x0 = Math.floor((Math.min(a.x, b.x) - near) * k) - 1;
  const x1 = Math.floor((Math.max(a.x, b.x) + near) * k);
  const y0 = Math.floor((Math.min(a.y, b.y) - near) * k) - 1;
  const y1 = Math.floor((Math.max(a.y, b.y) + near) * k);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let checked = 0;
  for (let sy = y0; sy <= y1; sy++) {
    // Only this row's expanded strip can meet the stroke. The final gap
    // test keeps round caps and closed corner touches identical to a full scan.
    const t0 = dy === 0 ? 0 : (sy * s - near - a.y) / dy;
    const t1 = dy === 0 ? 1 : ((sy + 1) * s + near - a.y) / dy;
    const lo = Math.max(0, Math.min(t0, t1));
    const hi = Math.min(1, Math.max(t0, t1));
    if (hi < lo) continue;
    const left = Math.max(x0, Math.floor((Math.min(a.x + lo * dx, a.x + hi * dx) - near) * k) - 1);
    const right = Math.min(x1, Math.floor((Math.max(a.x + lo * dx, a.x + hi * dx) + near) * k));
    for (let sx = left; sx <= right; sx++) {
      checked++;
      if (squareGap(a, b, sx * s, sy * s, s) <= near && !visit(sx, sy)) return checked;
    }
  }
  return checked;
}

/** The distance from the segment a to b to the closed square at x, y of side s: 0 where they meet. */
function squareGap(a: P, b: P, x: number, y: number, s: number): number {
  if (segmentMeetsBox(a, b, x, y, x + s, y + s)) return 0;
  let d = Math.min(boxGap(a, x, y, s), boxGap(b, x, y, s));
  for (const c of [{ x, y }, { x: x + s, y }, { x, y: y + s }, { x: x + s, y: y + s }]) d = Math.min(d, segmentGap(c, a, b));
  return d;
}

/** Whether the segment meets the closed box: Liang and Barsky's clip, which keeps a part of it. */
function segmentMeetsBox(a: P, b: P, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let lo = 0;
  let hi = 1;
  for (const [p, q] of [[-dx, a.x - x0], [dx, x1 - a.x], [-dy, a.y - y0], [dy, y1 - a.y]] as const) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) lo = Math.max(lo, t);
    else hi = Math.min(hi, t);
    if (lo > hi) return false;
  }
  return true;
}

function boxGap(p: P, x: number, y: number, s: number): number {
  return Math.hypot(Math.max(x - p.x, 0, p.x - x - s), Math.max(y - p.y, 0, p.y - y - s));
}

function segmentGap(p: P, a: P, b: P): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** What the area stand rule reads of a player's live ground (rules/held.ts deviceGround). */
export type LiveSub = Pick<Ground, "subLive">;

/** Sub-cells read between looks at the clock. */
const STAND_CHECK = 4096;

/**
 * Whether an area stands as its real shape for this viewer
 * (docs/design/design-v1-iso-area-shapes.md 4.4 and 9, D-261027-06): on a
 * player's device on a scene with fog, only when every fog sub-cell of its
 * footprint, the wall-clipped plan before the ground cut (volume.ts), is
 * revealed and on that player's live ground, in sight or revealed by the
 * DM. Ground the player only remembers counts as not revealed, so an area
 * over it lies flat under the fog as Top-down draws it. Everything stands
 * for a viewer who sees all the ground. The test runs in slices: `run`
 * says null while it has more to read, and the answer once it is done.
 */
export class VolumeStand {
  readonly fog: FogView;
  readonly live: LiveSub | null;
  readonly #fp: Footprint;
  #run = 0;
  #sx = -1;
  #result: boolean | null;

  constructor(fog: FogView, live: LiveSub | null, fp: Footprint) {
    this.fog = fog;
    this.live = live;
    this.#fp = fp;
    this.#result = fog.all ? true : null;
  }

  /** The answer, or null while it is still being read. */
  get result(): boolean | null {
    return this.#result;
  }

  /** Reads on until `deadline` (a `performance.now()` time), and says the answer, or null if it stopped first. */
  run(deadline = Infinity): boolean | null {
    if (this.#result !== null) return this.#result;
    const runs = this.#fp.runs;
    const { fog, live } = this;
    let read = 0;
    for (; this.#run < runs.length; this.#run += 3, this.#sx = -1) {
      const sy = runs[this.#run]!;
      const end = runs[this.#run + 2]!;
      for (let sx = this.#sx < 0 ? runs[this.#run + 1]! : this.#sx; sx < end; sx++) {
        if (!fog.revealed(sx, sy) || (live !== null && !live.subLive(sx, sy))) return (this.#result = false);
        if (++read % STAND_CHECK === 0 && performance.now() > deadline) {
          this.#sx = sx + 1;
          return null;
        }
      }
    }
    return (this.#result = true);
  }
}

/** The stand rule for an area at once (`VolumeStand`), for the tests and for small footprints. */
export function volumeStands(fog: FogView, live: LiveSub | null, fp: Footprint): boolean {
  return new VolumeStand(fog, live, fp).run()!;
}

/**
 * Which caught creatures' rings draw at their standee's base
 * (docs/design/design-v1-iso-area-shapes.md 4.4, D-261026-31): each creature an
 * area whose volume stands catches, when that creature stands by the
 * stand rule itself, never by `drawsAboveFog` alone. Every other ring
 * stays on the ground with its area or its flat creature, under the fog,
 * as Top-down draws it. By creature, the colors of its rings in the order
 * of the areas, and every area and creature pair as `area|creature`.
 */
export function ringsAtBase(areas: readonly { id: string; color: string; caught: readonly string[] }[], tokens: ReadonlyMap<string, ViewToken>, fog: FogView, g: Grid): { byToken: Map<string, string[]>; pairs: Set<string> } {
  const byToken = new Map<string, string[]>();
  const pairs = new Set<string>();
  const stands = new Map<string, boolean>();
  const standsByRule = (id: string) => {
    let ok = stands.get(id);
    if (ok === undefined) {
      const t = tokens.get(id);
      stands.set(id, (ok = t !== undefined && creatureStands(fog, g, t, false)));
    }
    return ok;
  };
  for (const a of areas) {
    for (const id of a.caught) {
      if (!standsByRule(id)) continue;
      pairs.add(`${a.id}|${id}`);
      const list = byToken.get(id);
      if (list) list.push(a.color);
      else byToken.set(id, [a.color]);
    }
  }
  return { byToken, pairs };
}
