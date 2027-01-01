import { SIZE_CELLS, type Character, type Member, type RoomState, type Scene, type SceneId, type SceneMap, type Token } from "#shared/model.ts";
import { partyMarked } from "#shared/players.ts";
import { ownEntry } from "#shared/records.ts";
import { sameScene } from "#shared/rules/floors.ts";
import { footprintRect, occupiedHexes, sizeCategory, type PlacedToken } from "#shared/rules/footprint.ts";
import type { Grid } from "#shared/rules/grid.ts";
import { drawnSpot } from "#shared/rules/nudge.ts";
import { HEX_R, hexAt, hexCenter, hexDistance, hexKey, hexNeighbors, snapAnchor, type Hex, type HexGrid } from "#shared/rules/hex.ts";
import type { Rect } from "./camera.ts";
import { labelOf, labelText, type Labels } from "./labels.ts";

/**
 * Scene geometry and the fail-closed gate for drawing a scene. Local helpers
 * until shared/rules (footprints) lands. They follow design sections 5, 9.1
 * and 13.3.
 */

export const MAX_SCENE_CELLS = 200;

/** Footprint in cells. `custom` uses the token's own w and h, bounded to 0.5 to 20. */
export function footprint(token: Pick<Token, "size" | "w" | "h">): { w: number; h: number } {
  if (token.size === "custom") {
    const clamp = (v: number | undefined) => Math.min(20, Math.max(0.5, Number.isFinite(v) ? v! : 1));
    return { w: clamp(token.w), h: clamp(token.h) };
  }
  const side = SIZE_CELLS[token.size] ?? 1;
  return { w: side, h: side };
}

/**
 * Snaps a token's top-left corner: half cells for footprints under one cell
 * (Tiny), whole cells otherwise. A whole-cell corner puts odd-size tokens on
 * square centers and even-size tokens on grid intersections, as the feature
 * list asks, with no special case.
 *
 * On hexes (docs/design/design-v1-hex-grids.md 4.2) the box's middle goes to the
 * nearest anchor of its size, a hex's center or for Large and Gargantuan
 * the corner their top three hexes share, ties as the rules break them.
 * The size is read from the box alone, as the rules read a custom size by
 * its longer side: Small and Medium share a box and one hex, so nothing is
 * lost. The answer is the rules' own spot (footprint.ts placedOnHex), so a
 * drop the board sends is one the server reads on the same hexes.
 */
export function snapPosition(g: Grid, x: number, y: number, size: { w: number; h: number }): { x: number; y: number } {
  if (g.shape === "hex") {
    const a = snapAnchor(g, sizeCategory({ size: "custom", w: size.w, h: size.h }), { x: x + size.w / 2, y: y + size.h / 2 });
    return { x: a.x - size.w / 2 + 0, y: a.y - size.h / 2 + 0 };
  }
  const step = Math.min(size.w, size.h) < 1 ? 0.5 : 1;
  return { x: Math.round(x / step) * step, y: Math.round(y / step) * step };
}

/**
 * Where a token is drawn (docs/design/design-v1-snap-off.md 6.1): its stored
 * top-left moved by its nudge, in eighths of a square. Only drawing reads
 * this. Every rule reads the stored spot. On hexes it is the stored spot,
 * since a nudge is only valid on squares. A caller with no grid at hand
 * passes null and trusts the server's one pass (reducer/tokens.ts keepNudges),
 * which keeps no nudge on a hex scene. The formula is the shared one
 * (rules/nudge.ts drawnSpot), so the board and the reducer never disagree.
 */
export function drawnAt(g: Pick<Grid, "shape"> | null, token: Pick<Token, "x" | "y" | "nudge">): { x: number; y: number } {
  return drawnSpot(g, token);
}

/**
 * A drawn point back in rules coordinates: the point less the token's
 * nudge. A dragged node sits at the drawn spot, so every rules read of a
 * node goes through here (design 6.3).
 */
export function rulesSpot(token: Pick<Token, "nudge">, p: { x: number; y: number }): { x: number; y: number } {
  const n = token.nudge;
  if (!n) return { x: p.x, y: p.y };
  return { x: p.x - n.x / 8, y: p.y - n.y / 8 };
}

/**
 * Where a drag of a token drawn at `at` aims, in rules coordinates, unsnapped
 * (design 6.3): its rules spot, or for a free drag the drawn point itself,
 * so the drop counts it in the box under the token as drawn
 * (SNAP-OPUS3-01). The drag's route, its outline, what follows it and every
 * other device's preview of it read this.
 */
export function dragAim(token: Pick<Token, "nudge">, at: { x: number; y: number }, free: boolean): { x: number; y: number } {
  return free ? { x: at.x, y: at.y } : rulesSpot(token, at);
}

/**
 * A token as another device's drag frame reads it (design 5.6 and 6.3). A
 * frame carries the drawn point. An ordinary drag aims at that point less
 * the nudge, so the token keeps its nudge. A free drag aims at the box under
 * the point (`free`), and a drop's end carries the landing as drawn with its
 * new placement, which the bound keeps in the landing's box (`ended`). For
 * those the token reads with no nudge, so `rulesSpot` of it is the point
 * itself. Every reader of a frame's point, the ghost's shadow and ground,
 * its ruler and what follows it, takes the token through here
 * (SNAPBUILD-ASTRA-02).
 */
export function framedToken<T extends Pick<Token, "nudge">>(token: T, frame: { free?: boolean; ended?: boolean }): T {
  if (!token.nudge || (!frame.free && !frame.ended)) return token;
  const { nudge: _drawnOnly, ...rest } = token;
  return rest as T;
}

/** Where another device's drag frame aims its token, in rules coordinates, unsnapped (`framedToken`). */
export function frameAim(token: Pick<Token, "nudge">, frame: { x: number; y: number; free?: boolean; ended?: boolean }): { x: number; y: number } {
  return rulesSpot(framedToken(token, frame), frame);
}

/**
 * A token at a drag's spot (state/localDrags.ts DragSpot): there, squeezed
 * as the spot's landing is where it says, else as the token is. A lone
 * drag's lead may land squeezed half a cell off the grid, or out of a
 * squeeze, so whatever reads its box mid-drag reads the landing's, not the
 * stored one (SNAPBUILD-ASTRA-04).
 */
export function atDragSpot<T extends Pick<Token, "x" | "y" | "squeeze">>(token: T, spot: { x: number; y: number; squeeze?: boolean }): T {
  if (spot.squeeze === undefined) return { ...token, x: spot.x, y: spot.y };
  const { squeeze: _stored, ...rest } = token;
  return (spot.squeeze ? { ...rest, x: spot.x, y: spot.y, squeeze: true } : { ...rest, x: spot.x, y: spot.y }) as T;
}

/**
 * The dashed outline of a nudged token's rules box (docs/design/design-v1-snap-off.md
 * section 4, "Where it counts"): the box every rule counts it in, on the
 * board, in cells. While this device drags it, `spot` is where the drop
 * would land it (state/localDrags.ts), so the outline stands on the grid
 * apart from the art under the pointer (SNAPBUILD-ASTRA-03), squeezed where
 * the landing squeezes (`atDragSpot`). Null for a token with no nudge and on
 * hexes, where the rules box is where it is drawn.
 */
export function rulesOutline(g: Grid, token: PlacedToken & Pick<Token, "nudge">, spot?: { x: number; y: number; squeeze?: boolean }): { x: number; y: number; w: number; h: number } | null {
  if (!token.nudge || g.shape === "hex") return null;
  const r = footprintRect(g, spot ? atDragSpot(token, spot) : token);
  return { x: r.x, y: r.y, w: r.w, h: r.h };
}

/**
 * The outline round a creature's hexes on a hex scene, the selected token's
 * outline (docs/design/design-v1-hex-grids.md 3, "a hex outline when selected"):
 * one closed loop of points in cells, `[x0, y0, x1, y1, ...]`, clockwise on
 * screen, along the sides no two of its hexes share. A footprint's 1, 3, 7
 * or 12 hexes are joined without holes, so its outline is one loop.
 */
export function hexFootprintOutline(g: HexGrid, token: PlacedToken): number[] {
  return hexOutline(g, occupiedHexes(g, token));
}

/**
 * The outer outline of a set of joined hexes without holes, as one closed
 * loop. Corners are worked out from centers for drawing only: no rule
 * reads them.
 */
export function hexOutline(g: HexGrid, hexes: readonly Hex[]): number[] {
  const held = new Set(hexes.map(hexKey));
  return outerLoop(g, hexes, (h) => held.has(hexKey(h)));
}

/**
 * The outline round every hex within `steps` of a set of hexes, as one
 * closed loop: an emanation's on a hex scene (docs/design/design-v1-hex-grids.md
 * HX-D11). Only the ring of hexes exactly `steps` out is walked, so a
 * 1,000 ft emanation costs the hexes round its edge, not the thousands
 * inside it.
 */
export function hexBallOutline(g: HexGrid, from: readonly Hex[], steps: number): number[] {
  const away = (h: Hex) => from.reduce((d, f) => Math.min(d, hexDistance(g, f, h)), Infinity);
  const ring = new Map<string, Hex>();
  for (const f of from) for (const h of hexRing(g, f, steps)) if (away(h) === steps) ring.set(hexKey(h), h);
  return outerLoop(g, [...ring.values()], (h) => away(h) <= steps);
}

/** The hexes exactly `k` steps from one, round the ring from its north-west corner, clockwise on hex rows. */
export function hexRing(g: HexGrid, center: Hex, k: number): Hex[] {
  if (k <= 0) return [center];
  let h = center;
  for (let i = 0; i < k; i++) h = hexNeighbors(g, h)[4]!;
  const out: Hex[] = [];
  for (let side = 0; side < 6; side++) {
    for (let i = 0; i < k; i++) {
      out.push(h);
      h = hexNeighbors(g, h)[side]!;
    }
  }
  return out;
}

/**
 * The loop along the sides of `edge`'s hexes whose hex across is not
 * `inside`, each run in its hex's own clockwise turning and chained end to
 * start. Every corner of a hex tiling turns, so no two sides run on straight.
 */
function outerLoop(g: HexGrid, edge: readonly Hex[], inside: (h: Hex) => boolean): number[] {
  const key = (p: { x: number; y: number }) => `${Math.round(p.x * 4096)},${Math.round(p.y * 4096)}`;
  const next = new Map<string, { x: number; y: number }>();
  let first: { x: number; y: number } | undefined;
  for (const h of edge) {
    const c = hexCenter(g, h);
    const pts = hexPoints(g, h);
    for (let i = 0; i < 6; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % 6]!;
      // The hex across a side has its center mirrored through the side's middle.
      if (inside(hexAt(g, { x: a.x + b.x - c.x, y: a.y + b.y - c.y }))) continue;
      next.set(key(a), b);
      first ??= a;
    }
  }
  const loop: { x: number; y: number }[] = [];
  let at = first;
  for (let guard = 0; at && guard <= next.size; guard++) {
    loop.push(at);
    at = next.get(key(at));
    if (at && key(at) === key(loop[0]!)) break;
  }
  return loop.flatMap((p) => [p.x, p.y]);
}

/** A hex's six points from its center, clockwise on screen for both orientations. */
function hexPoints(g: HexGrid, h: Hex): { x: number; y: number }[] {
  const c = hexCenter(g, h);
  const half = HEX_R / 2;
  const rows = [
    { x: 0, y: -HEX_R },
    { x: 0.5, y: -half },
    { x: 0.5, y: half },
    { x: 0, y: HEX_R },
    { x: -0.5, y: half },
    { x: -0.5, y: -half },
  ];
  // Swapping x and y mirrors the turning, so columns run the rows' points backward to stay clockwise.
  const pts = g.orient === "rows" ? rows : rows.map((p) => ({ x: p.y, y: p.x })).reverse();
  return pts.map((p) => ({ x: c.x + p.x, y: c.y + p.y }));
}

/**
 * Where the map image goes, in world cells (design section 5). Every
 * variant, the phone one included, is stretched to this rectangle, so all
 * devices agree with the grid printed on the art. Null when the calibration
 * cannot be drawn.
 */
export function mapWorldRect(map: SceneMap): Rect | null {
  const { widthPx, heightPx, cellPx, originPx } = map;
  const finite = [widthPx, heightPx, cellPx, originPx?.x, originPx?.y].every((v) => Number.isFinite(v));
  if (!finite || cellPx <= 0 || widthPx <= 0 || heightPx <= 0) return null;
  return { x: -originPx.x / cellPx, y: -originPx.y / cellPx, width: widthPx / cellPx, height: heightPx / cellPx };
}

export function validBounds(bounds: unknown): bounds is { w: number; h: number } {
  if (!bounds || typeof bounds !== "object") return false;
  const { w, h } = bounds as { w: unknown; h: unknown };
  const ok = (v: unknown) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= MAX_SCENE_CELLS;
  return ok(w) && ok(h);
}

/**
 * What the canvas may draw (design section 13.3). It fails closed:
 *
 * - `wait`: no snapshot has been applied (or the scene is unreadable), so
 *   nothing from any scene is drawn: no map, no build, no tokens.
 * - `blackout`: a player during a blackout sees black before anything else.
 * - `noScene`: the snapshot is in, but there is no scene to show yet.
 * - `ready`: draw it. `fog` is true unless the scene says `fogEnabled: false`
 *   in so many words, so a missing or malformed field means fog.
 */
export type SceneGate =
  | { kind: "wait" }
  | { kind: "blackout" }
  | { kind: "noScene" }
  | { kind: "ready"; scene: Scene; fog: boolean };

export function sceneGate(input: { view: RoomState | null; sceneId: string | null; role: "dm" | "player" }): SceneGate {
  const { view, sceneId, role } = input;
  if (!view) return { kind: "wait" };
  if (role === "player" && view.meta?.view?.blackout === true) return { kind: "blackout" };
  if (!sceneId) return { kind: "noScene" };
  const scene = view.scenes?.[sceneId];
  if (!scene) return { kind: "noScene" };
  if (!validBounds(scene.bounds)) return { kind: "wait" };
  return { kind: "ready", scene, fog: scene.fogEnabled !== false };
}

/** Where a selection was made: the scene projected (RoomView.projectedSceneId) and the floor shown. */
export type SelectionOn = { scene: SceneId; floor: SceneId };

/**
 * Where a selection stands after the gate changes, and what the change
 * does to it: a new scene lets go of it, and so does losing the scene,
 * since the tokens selected stand on the one before. A player's blackout
 * does neither (LPD-PLAYER-7). It is a pause with the same scene behind
 * it, and letting go there took each player's selection, and the token
 * bar with it, whenever the DM paused the game.
 *
 * The scene is the scene projected, which a switch of floors leaves alone
 * (docs/design/design-v1-floors.md 7.3), so a switch keeps the tokens
 * selected on the floor now shown (`floor`) and drops the rest: a tracker
 * or search row on another floor shows it and selects its creature, and a
 * player's device follows a selected companion upstairs (FLRBUILD-ASTRA-04).
 * A group move then names one floor's tokens, as the server asks. A start
 * floor moved within the scene changes the scene projected of a player's
 * device without changing the scene, which `sameScene` tells on the view.
 */
export function selectionScene(before: SelectionOn | null, gate: SceneGate, projected: SceneId | null, view: Pick<RoomState, "scenes"> | null): { on: SelectionOn | null; letGo: boolean; floor: SceneId | null } {
  if (gate.kind === "blackout") return { on: before, letGo: false, floor: null };
  if (gate.kind !== "ready") return { on: null, letGo: before !== null, floor: null };
  const on = { scene: projected ?? gate.scene.id, floor: gate.scene.id };
  const kept = before !== null && (before.scene === on.scene || (view !== null && sameScene(view, before.scene, on.scene)));
  if (!kept) return { on, letGo: true, floor: null };
  return { on, letGo: false, floor: before.floor === on.floor ? null : on.floor };
}

/**
 * Room's answer to a change of the gate (selectionScene) on the store's
 * selection: it lets go, or keeps what stands on the floor now shown.
 * Returns where the selection stands, for the next change.
 */
export function settleSelection(
  before: SelectionOn | null,
  gate: SceneGate,
  room: { projectedSceneId: SceneId | null; view: Pick<RoomState, "scenes" | "tokens"> | null },
  ui: { select(tokenId: null): void; keepSelected(present: (tokenId: string) => boolean): void },
): SelectionOn | null {
  const next = selectionScene(before, gate, room.projectedSceneId, room.view);
  const tokens = room.view?.tokens;
  if (next.letGo) ui.select(null);
  else if (next.floor !== null) ui.keepSelected((id) => ownEntry(tokens, id)?.sceneId === next.floor);
  return next.on;
}

/**
 * A token as the client's view holds it. Player projections add `aboveFog`
 * (design section 7.3): true when a player owns the token or the DM exempted
 * it from the fog, the tokens drawn above the fog so the party always sees
 * itself. A creature revealed on its turn is not among them (design 13.4).
 */
export type ViewToken = Token & { aboveFog?: boolean };

export function drawsAboveFog(
  token: ViewToken,
  role: "dm" | "player",
  members: Record<string, Member | undefined>,
  characters?: Readonly<Record<string, Pick<Character, "ownerIds" | "party"> | undefined>>,
): boolean {
  if (typeof token.aboveFog === "boolean") return token.aboveFog;
  // A DM's view carries the raw fields instead, so apply the same rule,
  // party membership included (docs/design/design-v1-maps-vision.md 4.3.2).
  // A player's token without the derived field stays below the fog.
  if (role !== "dm") return false;
  if (token.fogExempt || token.partyVision === true) return true;
  const byPlayer = (ids: readonly string[] | undefined) => (ids ?? []).some((id) => members[id]?.kind === "player");
  // A player character's token is usually owned through its character, which
  // players' projections count too (shared/project.ts playerOwned).
  const character = token.actor && "ref" in token.actor ? characters?.[token.actor.ref] : undefined;
  if (byPlayer(token.ownerIds) || byPlayer(character?.ownerIds)) return true;
  return character !== undefined && characters !== undefined && partyMarked({ characters }, token);
}

/**
 * A token's name as this viewer reads it, from the view's label map
 * (state/labels.ts): "Goblin 3", and on a DM's device "Goblin (3)" for a
 * creature the party has not seen and "Orc (as Goblin 2)" for a disguise.
 * Players' projections already carry the public name. A token missing
 * from the map is named from its own fields (labels.ts labelOf).
 */
export function displayName(token: Pick<Token, "name" | "number"> & { id?: string }, labels: Labels): string {
  return labelText(labelOf(labels, token));
}

/**
 * What a screen reader calls a token's actions: the bar is the board's
 * accessible face of a token, since the board itself is a picture. A token
 * drawn between squares says so (docs/design/design-v1-snap-off.md section 4),
 * because its picture sits off the square its rules count.
 */
export function actionsName(token: Pick<Token, "name" | "number" | "nudge"> & { id?: string }, labels: Labels): string {
  return `${displayName(token, labels)} actions${token.nudge ? ", placed between squares" : ""}`;
}
