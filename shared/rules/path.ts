import type { Encounter, PathPrior, PathStop, Token, TokenPath, TurnStart } from "../model.ts";
import { MAX_PATH_CORNERS, MAX_PATH_STOPS } from "../protocol.ts";
import type { DiagonalCounter, DistanceSettings } from "./distance.ts";
import { footprintRect, footprintSize, isSqueezed, occupiedHexes, snapStep, type PlacedToken } from "./footprint.ts";
import type { Grid } from "./grid.ts";
import { hexSubcells } from "./hex.ts";
import { hexPiece, hexPieceSpots, hexRouteFeet, legSteps, routeFeet, routeLattice, standingAt, straightCost, type LegCost, type SizedSpot } from "./route.ts";

/**
 * A creature's path on its turn (features section 4, design 6): the rules
 * the reducer records legs by, the projection filters by, and the client
 * draws and measures by.
 *
 * A path lives on its token, tagged with the turn it belongs to, so a move
 * writes only the token. From change format 65 a turn's end takes every
 * path off, and Previous puts back those of the turn it resumes
 * (shared/migrate.ts walksEndWithTurn). Before then the turn passing wrote
 * nothing, so a room may still hold a path from an earlier turn, which
 * counts as empty wherever it is read: a path whose tag is not the turn
 * under way always does.
 *
 * Its stops are the turn's legs on the floor the creature stands on. What
 * the turn took on floors it left is summed in `prior`
 * (docs/design/design-v1-floors.md phase 2, 5): each helper here that
 * counts stops counts this floor's alone, and a reader adds `prior` once,
 * or starts its 5-10-5 count from it.
 */

/** Where a token stands, as a path counts it. Facing is not movement. */
export type Spot = { x: number; y: number; elevation: number };

export function sameSpot(a: Spot, b: Spot): boolean {
  return a.x === b.x && a.y === b.y && a.elevation === b.elevation;
}

/** The start of the turn under way, when its moves are recorded: the active row's, named by its seq. */
export function turnUnderWay(encounter: Pick<Encounter, "activeEntryId" | "turnStart"> | null | undefined): (TurnStart & { seq: number }) | null {
  const start = encounter?.turnStart;
  if (!encounter || !start || start.seq === undefined || start.entryId !== encounter.activeEntryId) return null;
  return start as TurnStart & { seq: number };
}

/**
 * The token's path when it belongs to the turn under way: tagged with the
 * turn's seq, which only the turn's own moves can write. That is the turn's
 * creature's, and a controlled mount's moves on its rider's turn
 * (docs/design/design-v1-attach.md 7.2), so older paths read as before.
 */
export function pathThisTurn(encounter: Pick<Encounter, "activeEntryId" | "turnStart"> | null | undefined, token: Pick<Token, "id" | "path">): TokenPath | null {
  const turn = turnUnderWay(encounter);
  const path = token.path;
  return turn && path && path.turn === turn.seq ? path : null;
}

/**
 * Whether two stops were made at one size (docs/design/design-v1-token-window.md
 * 8.7): a stop without a footprint was made at the size now (`now`). A leg
 * whose ends differ is a resize's, or legs joined across one. A squeeze
 * keeps the size, so a move into or out of one is a leg at one size.
 * Without `now`, a stop with a footprint and one without differ.
 */
export function oneSize(a: Pick<PathStop, "footprint">, b: Pick<PathStop, "footprint">, now?: { w: number; h: number }): boolean {
  const sa = a.footprint ?? now;
  const sb = b.footprint ?? now;
  if (!sa || !sb) return sa === sb;
  return sa.w === sb.w && sa.h === sb.h;
}

/**
 * Whether the leg from `a` to `b` changed the creature's footprint rather
 * than moved it (docs/design/design-v1-token-window.md 8.7): a resize, whose ends
 * differ in size wherever it left the creature, or a squeeze taken or left
 * where the creature stands. Neither is movement, so the reducer never
 * counts such a leg and "Last move uses no Speed" has nothing to mark on it. A move
 * into or out of a squeeze goes somewhere, and is a move. `now` is the
 * footprint now, which a stop without one was made at.
 */
export function reshapeLeg(a: PathStop, b: PathStop, now: { w: number; h: number; squeeze?: true }): boolean {
  if (!oneSize(a, b, now)) return true;
  return sameSpot(a, b) && (a.footprint ?? now).squeeze !== (b.footprint ?? now).squeeze;
}

/**
 * The path with one more stop. Once it holds MAX_PATH_STOPS, the oldest
 * corner whose two legs lie at one size goes, so they read as one straight
 * leg, and the start and the latest moves stay as they were. A resize's
 * stop and the stop before it are never such a corner, so a joined leg
 * never spans a resize while another corner remains. Where none does, as
 * in a turn of a move and a resize after another until the path is full,
 * the oldest corner goes all the same. `now` is the size the creature has
 * now, which a stop without a footprint was made at (oneSize).
 *
 * The joined leg does not count only when neither leg counted, so the
 * distance never drops a leg that did. And the corner players who do not
 * own the creature could not see keeps them from the joined leg's mark, as
 * it did while it was there: their line already joined the two legs, and
 * the mark would now tell them how the creature moved out of their sight.
 * The joined stop keeps the later stop's other fields, its size with them.
 */
export function withStop(path: TokenPath, stop: PathStop, now?: { w: number; h: number }, walk?: Walked): TokenPath {
  const stops = [...path.stops, stop];
  const start = priorDiag(path);
  while (stops.length > MAX_PATH_STOPS) {
    let i = 1;
    while (i < stops.length - 1 && !(oneSize(stops[i - 1]!, stops[i]!, now) && oneSize(stops[i]!, stops[i + 1]!, now))) i++;
    if (i === stops.length - 1) i = 1;
    const corner = stops[i]!;
    const { uncounted: _uncounted, ...next } = stops[i + 1]!;
    const joined: PathStop = corner.uncounted === true && stops[i + 1]!.uncounted === true ? { ...next, uncounted: true } : next;
    // A joined leg was carried only when both its legs were (docs/design/design-v1-attach.md 7.2).
    if (corner.carried !== true) delete joined.carried;
    if (corner.seen !== true || corner.joinedUnseen === true) joined.joinedUnseen = true;
    if (walk) joinWalked(stops, i, joined, walk, start);
    stops.splice(i, 2, joined);
  }
  if (walk) capCorners(stops);
  return keepPrior(path, stops);
}

/** A path of the same turn with these stops, keeping what earlier floors took (`prior`). */
export function keepPrior(path: Pick<TokenPath, "turn" | "prior">, stops: PathStop[]): TokenPath {
  return path.prior ? { turn: path.turn, prior: path.prior, stops } : { turn: path.turn, stops };
}

/** The 5-10-5 count the turn's earlier floors left (`prior.diag`), where this floor's count runs on from. */
export function priorDiag(path: Pick<TokenPath, "prior"> | null | undefined): DiagonalCounter {
  const diag = path?.prior?.diag;
  return { h: diag?.[0] ?? 0, v: diag?.[1] ?? 0 };
}

/** The same for what players who do not own the creature could count (`prior.seenDiag`). */
export function priorSeenDiag(path: Pick<TokenPath, "prior"> | null | undefined): DiagonalCounter {
  const diag = path?.prior?.seenDiag;
  return { h: diag?.[0] ?? 0, v: diag?.[1] ?? 0 };
}

/**
 * The path's legs on this floor folded into `prior`
 * (docs/design/design-v1-floors.md phase 2, 5.3): the feet walked and
 * taken by its counted legs, their 5-10-5 diagonals, and those players who
 * do not own it could count (publicCounters), each added to what earlier
 * floors left, so every reader counts each leg exactly once. `token` is
 * the creature as it stood on this floor, whose size a stop without a
 * footprint was made at. The stored path's, which holds the marks of who
 * saw each stop.
 */
export function foldPrior(g: Grid, token: PlacedToken, path: TokenPath, rules: DistanceSettings): PathPrior {
  const was = path.prior;
  const start = priorDiag(path);
  const counter = { ...start };
  let moved = 0;
  let cost = 0;
  for (let i = 1; i < path.stops.length; i++) {
    if (path.stops[i]!.uncounted === true) continue;
    const t = legTaken(g, token, path.stops[i - 1]!, path.stops[i]!, rules, counter);
    moved += t.moved;
    cost += t.cost;
    counter.h += t.diag[0];
    counter.v += t.diag[1];
  }
  const seen = publicCounters(g, token, path.stops, rules, true, priorSeenDiag(path));
  const prior: PathPrior = { moved: (was?.moved ?? 0) + moved, cost: (was?.cost ?? 0) + cost, seenDiag: [seen.h, seen.v] };
  if (counter.h !== 0 || counter.v !== 0) prior.diag = [counter.h, counter.v];
  return prior;
}

/**
 * What a path's joins and readers need since op version 13
 * (docs/design/design-v1-movement.md 6.2): the token as it stands now, whose size
 * a stop without a footprint was made at, the room's distance rules, and
 * the grid of the scene it walks.
 */
export type Walked = { token: PlacedToken; rules: DistanceSettings; grid: Grid };

/**
 * A joined leg's accounting (6.2, "Joins"): `moved`, `cost` and `diag` are
 * the sums over its counted parts, all parts when none counted, a part
 * without them first given them from its geometry with the counters at its
 * place. Its corners are both legs' with the one that goes, and it was seen
 * whole only when both legs were and that corner was seen.
 */
function joinWalked(stops: readonly PathStop[], i: number, joined: PathStop, walk: Walked, start: DiagonalCounter): void {
  const corner = stops[i]!;
  const next = stops[i + 1]!;
  const counter = pathCounters(walk.grid, walk.token, stops.slice(0, i), walk.rules, start);
  const a = legTaken(walk.grid, walk.token, stops[i - 1]!, corner, walk.rules, counter);
  if (corner.uncounted !== true) {
    counter.h += a.diag[0];
    counter.v += a.diag[1];
  }
  const b = legTaken(walk.grid, walk.token, corner, next, walk.rules, counter);
  const counted = [corner.uncounted !== true ? a : null, next.uncounted !== true ? b : null].filter((p): p is LegCost => p !== null);
  const parts = counted.length > 0 ? counted : [a, b];
  joined.moved = parts.reduce((n, p) => n + p.moved, 0);
  joined.cost = parts.reduce((n, p) => n + p.cost, 0);
  const diag: [number, number] = [parts.reduce((n, p) => n + p.diag[0], 0), parts.reduce((n, p) => n + p.diag[1], 0)];
  if (diag[0] !== 0 || diag[1] !== 0) joined.diag = diag;
  else delete joined.diag;
  joined.via = [...(corner.via ?? []), corner.x, corner.y, ...(next.via ?? [])];
  if (corner.routeSeen === true && next.routeSeen === true && corner.seen === true) joined.routeSeen = true;
  else delete joined.routeSeen;
}

/** A path keeps at most MAX_PATH_CORNERS corners: past that the oldest legs lose theirs and draw straight. Accounting never changes. */
function capCorners(stops: PathStop[]): void {
  let corners = stops.reduce((n, s) => n + (s.via?.length ?? 0) / 2, 0);
  for (let i = 1; i < stops.length && corners > MAX_PATH_CORNERS; i++) {
    const via = stops[i]!.via;
    if (!via) continue;
    corners -= via.length / 2;
    const { via: _via, ...rest } = stops[i]!;
    stops[i] = rest;
  }
}

/**
 * What the leg ending at `to` took, as readers count it (6.2): its stored
 * `moved`, `cost` and `diag` since op version 13, else its geometry as a
 * straight leg with the 5-10-5 count at its place (`counter`, read only),
 * as before. A leg that holds only a `cost`, such as attach's mount legs,
 * keeps it beside its geometry's feet.
 */
export function legTaken(g: Grid, token: PlacedToken, from: PathStop, to: PathStop, rules: DistanceSettings, counter: DiagonalCounter): LegCost {
  if (to.moved !== undefined) return { moved: to.moved, cost: to.cost ?? to.moved, diag: to.diag ?? [0, 0] };
  const geometry = straightCost(g, token, from, to, rules, counter);
  return to.cost !== undefined ? { ...geometry, cost: to.cost } : geometry;
}

/**
 * The true 5-10-5 counters after these stops' counted legs: the sum of
 * their diagonals, a leg that does not count taking none, run on from
 * `start`, which a reader gives as the count earlier floors left
 * (priorDiag).
 */
export function pathCounters(g: Grid, token: PlacedToken, stops: readonly PathStop[], rules: DistanceSettings, start: DiagonalCounter = { h: 0, v: 0 }): DiagonalCounter {
  const counter = { h: start.h, v: start.v };
  for (let i = 1; i < stops.length; i++) {
    if (stops[i]!.uncounted === true) continue;
    const t = legTaken(g, token, stops[i - 1]!, stops[i]!, rules, counter);
    counter.h += t.diag[0];
    counter.v += t.diag[1];
  }
  return counter;
}

/**
 * Whether players who do not own the creature saw the leg ending at stop
 * `i` whole (7.3): both its ends seen, not joined across a stop they could
 * not see, and every spot of it seen (`routeSeen`). On a stored path, the
 * DM's, that reads the marks. A player's copy carries `routeSeen` only on
 * legs seen whole (stopsForOwners, stopsForNonOwners), and no other marks.
 */
export function seenWhole(stops: readonly PathStop[], i: number, stored: boolean): boolean {
  const stop = stops[i];
  if (!stop || i === 0 || stop.routeSeen !== true) return false;
  return !stored || (stops[i - 1]!.seen === true && stop.seen === true && stop.joinedUnseen !== true);
}

/**
 * Whether a player who does not own the creature saw it at a stop: every
 * such player did (`seen`), or on a per-player scene the stop's list names
 * them (docs/design/design-v1-per-player-vision.md 6.5).
 */
function sawStop(stop: PathStop, reader: string | undefined): boolean {
  return stop.seen === true || (reader !== undefined && stop.seenBy?.includes(reader) === true);
}

/**
 * The stops players who do not own the token get: those they could see,
 * without the marks that say so. A leg reaches them as uncounted only when
 * they saw both its ends. Otherwise their line joins two stops with unseen
 * ones between, and the mark would tell them how the creature moved where
 * they could not see it. So all they read, the trail and the distance
 * alike, comes from what they saw. `reader` is the player reading, whom a
 * stop's list may name on a per-player scene. A leg's corners still reach
 * them only where every player saw it whole (seenWhole).
 */
export function stopsForNonOwners(stops: readonly PathStop[], reader?: string): PathStop[] {
  const out: PathStop[] = [];
  for (const [i, stop] of stops.entries()) {
    if (!sawStop(stop, reader)) continue;
    const wholeLegSeen = i > 0 && sawStop(stops[i - 1]!, reader) && stop.joinedUnseen !== true;
    const plain = plainStop(stop, wholeLegSeen && stop.uncounted === true);
    // A leg's bends reach them only when they saw it whole, and never what it took: they read its length from what they received (7.3).
    if (seenWhole(stops, i, true)) {
      if (stop.via) plain.via = [...stop.via];
      plain.routeSeen = true;
    }
    out.push(plain);
  }
  return out;
}

/**
 * The stops an owner gets: every one, with what each leg took and its
 * bends, without the marks of who could see it. `routeSeen` stays on the
 * legs other players saw whole, so the owner's device starts a 5-10-5
 * route from the counters every device starts it from (5.5).
 */
export function stopsForOwners(stops: readonly PathStop[]): PathStop[] {
  return stops.map((stop, i) => {
    const plain = plainStop(stop, stop.uncounted === true);
    if (stop.via) plain.via = [...stop.via];
    if (stop.moved !== undefined) plain.moved = stop.moved;
    if (stop.cost !== undefined) plain.cost = stop.cost;
    if (stop.diag) plain.diag = [stop.diag[0], stop.diag[1]];
    if (seenWhole(stops, i, true)) plain.routeSeen = true;
    return plain;
  });
}

/*
 * A stop without the marks of who could see it. Its size goes with it to
 * owners and others alike: it is the size the creature had where they saw
 * it, so it tells them nothing they could not see, and every viewer's
 * trail and feet read each stop at its own size.
 */
function plainStop(stop: PathStop, uncounted: boolean): PathStop {
  const out: PathStop = { x: stop.x, y: stop.y, elevation: stop.elevation };
  if (uncounted) out.uncounted = true;
  if (stop.footprint) out.footprint = { w: stop.footprint.w, h: stop.footprint.h, ...(stop.footprint.squeeze ? { squeeze: true as const } : {}) };
  return out;
}

/**
 * The ground a viewer's fog reveals, as a private leg's check reads it:
 * whether any part of a cell is revealed, and whether one fog sub-cell is,
 * by its scene-wide raster index.
 */
export type Ground = { cell(x: number, y: number): boolean; sub(sx: number, sy: number): boolean };

/**
 * Whether every spot of the leg ending at `to` lies on ground that `ground`
 * reveals (docs/design/design-v1-per-player-vision.md 6.5): each cell under the
 * creature's footprint, at the size the stop was made at, at every step of
 * the route's lattice along each straight part its corners draw. On a
 * per-player scene an owner gets a private leg's corners only where this
 * holds for ground their own fog reveals, so one co-owner's memory never
 * draws for another.
 *
 * The lattice is the one the leg was walked at, read from its stops' own
 * sizes, the finer of the two for a leg joined across a resize. The
 * token's size now would sample a Tiny creature's half-cell walk at whole
 * cells once it grew, and skip cells the walk crossed (review PV1-ASTRA-1).
 *
 * On hexes a cell is no measure: one holds parts of several hexes, so a
 * hex wholly under the fog would read as revealed beside a revealed part of
 * its neighbor (review HX2-ASTRA-01). There each spot is one a walk on
 * hexes passes (route.ts hexPiece), and every hex of the footprint there
 * must hold a revealed sub-cell, as shared ground reads a hex (project.ts
 * `seenAtEvery`).
 */
export function legOnGround(g: Grid, token: PlacedToken, from: PathStop, to: PathStop, ground: Ground): boolean {
  const covered =
    g.shape === "hex"
      ? (t: PlacedToken) => occupiedHexes(g, t).every((h) => hexSubcells(g, h).some(([sx, sy]) => ground.sub(sx, sy)))
      : (t: PlacedToken) => {
          const r = footprintRect(g, t);
          for (let y = Math.floor(r.y); y < Math.ceil(r.y + r.h); y++) for (let x = Math.floor(r.x); x < Math.ceil(r.x + r.w); x++) if (!ground.cell(x, y)) return false;
          return true;
        };
  for (const spot of legSpots(g, token, from, to)) if (!covered(spot)) return false;
  return true;
}

/**
 * One spot of a leg's walk: the creature as it stood there, at the size the
 * stop holds, and its elevation. `jump` marks a spot that starts the walk
 * again rather than stepping on from the spot before, as a hex part joined
 * across a resize walks at both its ends' sizes.
 */
export type LegSpot = PlacedToken & { elevation: number; jump?: true };

/**
 * The spots a leg's walk passes, in order, its first the stop it starts at
 * (docs/design/design-v1-opportunity-attacks.md 4, "Spots"): on squares each
 * straight part from `legParts` sampled by `legSteps` on the leg's lattice,
 * on hexes each hex `hexPiece` passes, each spot at the size its stop holds.
 * A hex part joined across a resize is walked at both its ends' sizes,
 * since which size crossed which hex is not stored. Heights follow
 * `legParts`: every spot of a part stands at its end's elevation, so a
 * climb is counted once. `legOnGround` reads the same walk.
 */
export function legSpots(g: Grid, token: PlacedToken, from: PathStop, to: PathStop): LegSpot[] {
  const out: LegSpot[] = [{ ...standingAt(token, from), elevation: from.elevation }];
  if (g.shape === "hex") {
    for (const [a, b] of legParts(from, to)) {
      const sizes = oneSize(a, b) ? [standingAt(token, b)] : [standingAt(token, a), standingAt(token, b)];
      sizes.forEach((walker, w) => {
        hexPieceSpots(hexPiece(g, walker, a, b)).forEach((p, k) => {
          const spot: LegSpot = { ...walker, x: p.x, y: p.y, elevation: b.elevation };
          // The second size walks the part again from its start, so its first spot is no step on from the first size's last.
          if (w > 0 && k === 0) spot.jump = true;
          out.push(spot);
        });
      });
    }
    return out;
  }
  const lattice = Math.min(routeLattice(sizedAt(token, from)), routeLattice(sizedAt(token, to)));
  for (const [a, b] of legParts(from, to)) {
    const steps = legSteps(a, b, lattice);
    for (let k = 1; k <= steps.n; k++) out.push({ ...standingAt(token, { ...b, ...steps.at(k) }), elevation: b.elevation });
  }
  return out;
}

/** The creature as it stood at a stop, at the size the stop holds where that differs from its size now. */
function sizedAt(token: PlacedToken, stop: PathStop): PlacedToken {
  if (!stop.footprint) return token;
  const { w, h, squeeze } = stop.footprint;
  return { size: "custom", w, h, x: stop.x, y: stop.y, ...(squeeze ? { squeeze } : {}) };
}

/**
 * The 5-10-5 counters a route's search starts from (5.5, "History"): the
 * diagonals of this turn's earlier counted legs that players who do not own
 * the creature saw whole, read from their geometry, the stop and its
 * corners. So which diagonal of a new route costs 10 ft never depends on a
 * leg only the owners saw. `stored` says the stops are the DM's, which
 * hold the marks of who saw what. The count runs on from `start`, which a
 * reader gives as what players could count on earlier floors
 * (priorSeenDiag).
 */
export function publicCounters(g: Grid, token: PlacedToken, stops: readonly PathStop[], rules: DistanceSettings, stored: boolean, start: DiagonalCounter = { h: 0, v: 0 }): DiagonalCounter {
  const counter = { h: start.h, v: start.v };
  for (let i = 1; i < stops.length; i++) {
    if (stops[i]!.uncounted === true || !seenWhole(stops, i, stored)) continue;
    const t = legGeometry(g, token, stops[i - 1]!, stops[i]!, rules, counter);
    counter.h += t.diag[0];
    counter.v += t.diag[1];
  }
  return counter;
}

/**
 * What a leg takes read from its geometry alone, its stops and corners, as
 * players who do not own the creature read it (7.3). A route at one size
 * uses its lattice and rounds once. A straight leg or one joined across
 * a resize reads each part by `straightCost`. The 5-10-5 count runs on
 * from `counter` (read only).
 */
export function legGeometry(g: Grid, token: PlacedToken, from: PathStop, to: PathStop, rules: DistanceSettings, counter: DiagonalCounter): LegCost {
  if (to.via?.length && oneSize(from, to, footprintSize(token))) {
    // A route's corners do not inherit its final squeeze. Hex anchors identify each stand, while square routes count
    // their half-cell coordinates without snapping a corner to the final footprint. Round once for the whole route.
    const points = [from, ...legParts(from, to).map(([, b]) => b)];
    const start = standingAt(token, from);
    const pieces = points.slice(1).map(() => ({ extra: 0, swim: 0 as const }));
    return g.shape === "hex"
      ? hexRouteFeet(g, start, points, isSqueezed(standingAt(token, to)), pieces, rules, counter, { swimSpeed: false })
      : routeFeet(points, pieces, rules, counter, { swimSpeed: false, step: snapStep(start) });
  }
  const running = { ...counter };
  let moved = 0;
  for (const [a, b] of legParts(from, to)) {
    const t = straightCost(g, token, a, b, rules, running);
    moved += t.moved;
    running.h += t.diag[0];
    running.v += t.diag[1];
  }
  return { moved, cost: moved, diag: rules.diagonal === "fiveTen" ? [running.h - counter.h, running.v - counter.v] : [0, 0] };
}

/**
 * A leg as the straight parts its stops and corners draw (6.2's `via`). The
 * corners carry no height: they stand at the leg's start, and the last part
 * takes the stop's, so a walk up a stair counts its rise once.
 */
export function legParts(from: PathStop, to: PathStop): [SizedSpot, SizedSpot][] {
  const via = to.via ?? [];
  const spots: SizedSpot[] = [from];
  for (let k = 0; k + 1 < via.length; k += 2) spots.push({ x: via[k]!, y: via[k + 1]!, elevation: from.elevation, ...(to.footprint ? { footprint: to.footprint } : {}) });
  spots.push(to);
  return spots.slice(1).map((b, i) => [spots[i]!, b]);
}
