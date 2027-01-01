import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CHUNK_CELLS, type EdgeFeature, type RoomState, type Token, type Viewer } from "#shared/model.ts";
import { canApply } from "#shared/permissions.ts";
import { inSightOfNonOwners, isPartyMember, playersSeeGround } from "#shared/project.ts";
import { MAX_ROUTE_PIECES, MAX_ROUTE_REACH, type Op } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { carriedGroup, walkerFor } from "#shared/rules/attach.ts";
import { LEDGE_IN_THE_WAY, groundUnder, legBlocker, ownWalk } from "#shared/rules/movement.ts";
import { footprintRect, snapStep } from "#shared/rules/footprint.ts";
import { encodeHeights, footprintGround } from "#shared/rules/heights.ts";
import type { Point, Rect } from "#shared/rules/geom.ts";
import { pieceReach, routeFeet, routePoints, routeStop, straightCost, type RoutePiece, type RoutePoint } from "#shared/rules/route.ts";
import { DM, P1, actor, chance, effect, env, int, pick, reveal, rng, template, token } from "#shared/testutil.ts";
import { dragOf, groupDragOf, settledAt } from "../movement/dragTesting.ts";
import { dropLanding, dropView, routeTarget, walkerOf } from "../movement/drop.ts";
import { worldFor } from "../movement/press.ts";
import { findRoute } from "#shared/rules/walk.ts";
import { walkersCut, walkersFor } from "./walk.ts";
import { onTurn, world } from "../movement/testing.ts";
import { tokenStop, type RulerStop } from "../measure/ruler.ts";
import { measureWalk } from "../measure/walkRuler.ts";
import { copyFor } from "./testing.ts";
import { SQUARES } from "#shared/rules/grid.ts";
import { wall } from "#shared/discoveryTestutil.ts";

/**
 * The planner's walks of attached tokens against the server (reviews
 * AT-ASTRA-13, AT-O-26, AT-ASTRA-16 and AT-ASTRA-17, the attach side of
 * movement's drop tests): riders on a holder that straddles a step or stands
 * wholly on a plateau at its edge, a rider on a cart that straddles a step
 * among walls that send a walk off it and back over it, holders that drag
 * a creature beside them and riders that drag one, among walls and raised
 * ground, beside the holder too, under both diagonal rules. Each drag is
 * planned on the mover's own copy as the board plans it, by the board's own
 * drag stops (dragTesting.ts), and its op must pass the server's check and
 * the route check the drop runs (route.ts routeStop), apply, land where the
 * picture showed it, and store the cost the picture and the frames read.
 * The search never finds a route that check refuses. Two checks of the
 * walk's own read every sent leg apart from the rule's code: no leg's
 * straight line crosses a wall, and no piece after the walk first clears
 * the holder crosses a ledge.
 */

type Layout = "straddle" | "plateau" | "cart" | "beside";

/** `aim`, on a cart, is a drop point that lands a creature squeezed in its gap, or one it reaches only off the cart and back over it. */
type Case = { state: RoomState; mover: string; who: Viewer; walls: RoomState["buildChunks"]; layout: Layout; aim?: Point };

function grappled(id: string, over: Partial<Token>): Token {
  return token(id, { name: id, size: "small", actor: { inline: actor({ effects: [effect(`g${id}`, { key: "grappled" })] }) }, ...over });
}

/** A random case, or one of `only`'s layout: a cart's with its walls, or with a gap a Large or Huge creature squeezes through. */
function randomCase(r: () => number, only?: Layout | "gap"): Case {
  const hx = int(r, 4, 12);
  const hy = int(r, 4, 12);
  const edges: Record<string, EdgeFeature> = {};
  const heights: Record<string, number> = {};
  const picked = pick<Layout>(r, ["straddle", "straddle", "plateau", "cart", "beside"]);
  const layout = only === "gap" ? "cart" : (only ?? picked);
  const right = chance(r, 0.5);
  // The ground's 10 ft step, as far as the scene goes: under the horse's middle, at the horse's own side for a plateau, along a cart's middle.
  const step = layout === "plateau" ? (right ? hx : hx + 2) : layout === "cart" ? hx + 2 : hx + 1;
  for (let y = 0; y < 30; y++) for (let x = right ? step : 0; x < (right ? 30 : step); x++) heights[`${x},${y}`] = 10;
  // Raised cells and walls around it.
  for (let i = int(r, 0, 4); i > 0; i--) heights[`${int(r, hx - 4, hx + 5)},${int(r, hy - 4, hy + 5)}`] = pick(r, [5, 15]);
  for (let i = int(r, 0, 3); i > 0; i--) {
    const at = int(r, hx - 4, hx + 5);
    const from = int(r, hy - 4, hy + 2);
    for (let v = from; v < from + int(r, 1, 5); v++) edges[chance(r, 0.5) ? `${at},${v},w` : `${v},${at},n`] = { kind: "wall" };
  }
  // Now and then a wall right across the scene, so a walk past it finds no way and is held at it, straight.
  if (chance(r, 0.3)) {
    const at = int(r, hx - 4, hx + 6);
    for (let v = 0; v < 30; v++) edges[`${at},${v},w`] = { kind: "wall" };
  }
  // Beside the horse, outside its footprint, a short wall or a raised square that a leg bent at the first square clear of it would miss.
  if (layout === "beside") {
    const side = pick(r, [hx - 1, hx, hx + 2, hx + 3]);
    const along = pick(r, [hy - 2, hy + 2, hy + 3]);
    if (chance(r, 0.5)) edges[chance(r, 0.5) ? `${side},${along},w` : `${along},${side},n`] = { kind: "wall" };
    else heights[`${side},${along}`] = pick(r, [5, 20]);
  }
  if (layout === "cart") return cartCase(r, hx, hy, right, edges, heights, only === "cart" ? "walls" : only === "gap" ? "gap" : null);
  const flies = chance(r, 0.15);
  const horse = token("horse", { name: "Warhorse", kind: "npc", size: "large", ownerIds: chance(r, 0.7) ? ["p1"] : [], x: hx, y: hy, elevation: flies ? 20 : 10, actor: { inline: actor({ speeds: { walk: 60 } }) } });
  // An independent ride: a drag of a controlled mount's rider moves the mount instead (Stage.tsx), so the board never walks her alone.
  const bree = token("bree", { name: "Bree", kind: "pc", ownerIds: ["p1"], x: hx + int(r, 0, 1), y: hy + int(r, 0, 1), elevation: horse.elevation, actor: { inline: actor({ speeds: { walk: 30 } }) }, attached: { to: "horse", kind: "ride" } });
  const shape = r();
  const tokens: Token[] = [horse];
  let mover = "bree";
  if (shape < 0.5) tokens.push(bree);
  else if (shape < 0.75) {
    // The horse drags a goblin beside it, and is the one moved.
    tokens.push(grappled("goblin", { x: hx - 1, y: hy + int(r, 0, 1), attached: { to: "horse", kind: "drag" } }));
    horse.ownerIds = ["p1"];
    mover = "horse";
  } else {
    // Bree, on the horse, drags a kobold standing beside it.
    tokens.push(bree, grappled("kobold", { x: right ? hx - 1 : hx + 2, y: bree.y, attached: { to: "bree", kind: "drag" } }));
  }
  tokens.push(token("gob", { name: "Goblin", x: 25, y: 25 }));
  // A token of the player's far off, on its own ground, to drag in a group with the mover.
  tokens.push(token("mate", { name: "Mate", kind: "pc", ownerIds: ["p1"], x: 25, y: 2, elevation: right ? 10 : 0 }));
  return roomOf(r, edges, heights, tokens, mover, layout);
}

/**
 * A 4 by 4 cart at the horse's spot, at 10 ft, along whose middle the step
 * runs, with Bree on its low half: Medium, or now and then Large or Huge,
 * so she squeezes (review AT-ASTRA-19). Now and then a Medium Bree sits on
 * its first row and the walls keep her from walking across it or down it
 * on it, so a walk to the rest of it leaves the cart and comes back over it
 * (review AT-ASTRA-16): along the step down to the first row, and under
 * the first row from beside the cart on. Now and then, below the cart, a
 * wall beside the step leaves a gap on the low ground between them, one
 * size too narrow for a Large or Huge Bree, which she squeezes through.
 * `force` asks for the walls or the gap.
 */
function cartCase(r: () => number, hx: number, hy: number, right: boolean, edges: Record<string, EdgeFeature>, heights: Record<string, number>, force: "walls" | "gap" | null): Case {
  const size = force === "walls" ? "medium" : force === "gap" ? pick(r, ["large", "huge"] as const) : pick(r, ["medium", "medium", "large", "huge"] as const);
  const side = size === "huge" ? 3 : size === "large" ? 2 : 1;
  const walled = side === 1 && (force === "walls" || (force === null && chance(r, 0.6)));
  if (walled) {
    for (let y = 0; y <= hy; y++) edges[`${hx + 2},${y},w`] = { kind: "wall" };
    for (let x = right ? hx - 1 : 0; x < (right ? 30 : hx + 5); x++) edges[`${x},${hy + 1},n`] = { kind: "wall" };
  }
  // The gap's low side starts at `gap`: past the step on the low half's side, as wide as the squeezed footprint.
  const gap = right ? hx + 2 - Math.max(1, side - 1) : hx + 2;
  const gapped = force === "gap" || (force === null && chance(r, 0.5));
  if (gapped) for (let y = hy + 4; y < 30; y++) edges[`${right ? gap : gap + Math.max(1, side - 1)},${y},w`] = { kind: "wall" };
  const wagon = token("cart", { name: "Cart", kind: "object", size: "gargantuan", x: hx, y: hy, elevation: 10 });
  // On the low half, or as much of it as she covers.
  const x = right ? hx + (side === 1 ? int(r, 0, 1) : 0) : hx + 4 - side - (side === 1 ? int(r, 0, 1) : 0);
  const bree = token("bree", { name: "Bree", kind: "pc", size, ownerIds: ["p1"], x, y: hy + (walled ? 0 : int(r, 0, 4 - side)), elevation: 10, actor: { inline: actor({ speeds: { walk: 30 } }) }, attached: { to: "cart", kind: "carry" } });
  const tokens = [wagon, bree, token("gob", { name: "Goblin", x: 25, y: 25 }), token("mate", { name: "Mate", kind: "pc", ownerIds: ["p1"], x: 25, y: 2, elevation: right ? 10 : 0 })];
  const c = roomOf(r, edges, heights, tokens, "bree", "cart");
  // Half a square inside the full footprint that is squeezed into the gap, as a finger off the squares drops it (drop.ts squeezedSpot).
  if (gapped && side > 1) return { ...c, aim: { x: gap - 1 + 0.2, y: hy + int(r, 5, 10) + 0.3 } };
  // Or past the wall under her row, on the cart's low half, which she reaches only off the cart and back over it.
  return force === "walls" ? { ...c, aim: { x, y: hy + int(r, 2, 3) } } : c;
}

function roomOf(r: () => number, edges: Record<string, EdgeFeature>, heights: Record<string, number>, tokens: Token[], mover: string, layout: Layout): Case {
  let state = world({ blockMovement: chance(r, 0.75), edges, heights, tokens });
  state.meta.settings = { ...state.meta.settings, diagonal: pick(r, ["five", "fiveTen"] as const) };
  for (const [i, op] of ([{ t: "encounter.start", entries: [{ id: "e1", tokenId: mover, value: 20 }, { id: "e2", tokenId: "gob", value: 5 }] }, { t: "encounter.next" }] as Op[]).entries()) {
    const out = applyOp(state, op, DM, env(i + 1));
    assert.ok(out.ok);
    state = out.state;
  }
  return { state, mover, who: chance(r, 0.8) ? P1 : DM, walls: world({ edges }).buildChunks, layout };
}

const seenAll = (state: RoomState) => (t: { id: string }) => state.tokens[t.id] !== undefined && inSightOfNonOwners(state, state.tokens[t.id]!, {});

/** The server's own test of a plain leg (permissions.ts legCheck), walked off a holder every player sees on the ground (rules/attach.ts walkerFor). */
function plainLegStop(state: RoomState, tokenId: string, to: { x: number; y: number; elevation?: number }): string | null {
  const token = state.tokens[tokenId]!;
  const end = { x: to.x, y: to.y, elevation: to.elevation ?? token.elevation };
  if (state.scenes[token.sceneId]!.blockMovement !== true || (end.x === token.x && end.y === token.y)) return null;
  return legBlocker(state, walkerFor(state, token, seenAll(state)), end);
}

/**
 * Two reads of a walk a player sends, apart from the rule's code (reviews
 * AT-ASTRA-16 and AT-ASTRA-17), its start and then each piece's end, or
 * where null. No piece's straight line crosses a wall, judged on the walls
 * alone for the token with no holder, so no leg bends round one. And no
 * piece from the walk's first stop clear of its holder on crosses a ledge,
 * judged for the token off no holder, so a walk that comes back over the
 * holder crosses no step under it. `reentered` hears of a walk that does
 * come back over it.
 */
function walkFault(c: Case, tokenId: string, points: readonly RoutePoint[], reentered: () => void = () => {}): string | null {
  const token = c.state.tokens[tokenId]!;
  const walker = walkerFor(c.state, token, seenAll(c.state));
  const holder = walker.offHolder ? footprintRect(SQUARES, walker.offHolder) : null;
  const { offHolder: _holder, ...cleared } = walker;
  const wallsOnly: RoomState = { ...c.state, buildChunks: c.walls };
  let clear = false;
  let back = false;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const squeeze = i === 1 ? token.squeeze : undefined;
    if (legBlocker(wallsOnly, ownWalk({ ...token, attached: undefined, x: a.x, y: a.y, elevation: a.elevation, squeeze }), points[i]!) === "wall") return `piece ${i - 1} crosses a wall`;
    if (!holder) continue;
    const on = overlaps(footprintRect(SQUARES, { ...token, x: a.x, y: a.y, squeeze: undefined }), holder);
    back ||= clear && on;
    clear ||= !on;
    if (clear && legBlocker(c.state, { ...cleared, x: a.x, y: a.y, elevation: a.elevation, squeeze }, points[i]!) === "ledge") return `piece ${i - 1}, after the walk cleared its holder, crosses a ledge`;
  }
  const end = points[points.length - 1]!;
  if (holder && (back || (clear && overlaps(footprintRect(SQUARES, { ...token, x: end.x, y: end.y, squeeze: undefined }), holder)))) reentered();
  return null;
}

function overlaps(a: Rect, b: Rect): boolean {
  const EPS = 1e-9;
  return a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;
}

/**
 * Where a drag goes: up to 5 squares off, or now and then for a rider on a
 * cart, on the cart or just past it, so a walk may leave it and come back
 * over it, and now and then off the squares, where a creature that
 * squeezes drops squeezed (drop.ts squeezedSpot).
 */
function target(r: () => number, c: Case): Point {
  const mover = c.state.tokens[c.mover]!;
  const wagon = c.state.tokens.cart;
  if (c.aim && chance(r, 0.8)) return c.aim;
  if (c.layout === "cart" && wagon && chance(r, 0.6)) {
    const off = chance(r, 0.4) ? 0.2 : 0;
    return { x: Math.min(28, wagon.x + int(r, -1, 6) + off), y: Math.min(28, wagon.y + (chance(r, 0.5) ? int(r, 1, 5) : int(r, 4, 12)) + off) };
  }
  return { x: Math.max(0, Math.min(28, mover.x + int(r, -5, 5))), y: Math.max(0, Math.min(28, mover.y + int(r, -5, 5))) };
}

/** Whether a move's route is the one the search found, piece for piece. */
function sameRoute(route: readonly RoutePiece[] | undefined, found: readonly RoutePiece[]): boolean {
  return route !== undefined && route.length === found.length && route.every((p, i) => p.every((v, k) => v === found[i]![k]));
}

describe("a drag of an attached token plans the walk the server takes and stores what the picture read (review AT-ASTRA-13)", () => {
  test("random riders, holders and draggers on straddling holders, steps and walls", () => {
    let moved = 0;
    let routed = 0;
    let off = 0;
    let farRoutes = 0;
    let held = 0;
    let reentered = 0;
    let squeezed = 0;
    let offStep = 0;
    let seatedStep = 0;
    const walked = { plateau: 0, cart: 0 };
    // Past the first 400, a rider on a cart with the walls that send her off it and back over it (review AT-ASTRA-16), then a Large or Huge one with a gap to squeeze through (review AT-ASTRA-19).
    for (let seed = 1; seed <= 550; seed++) {
      const r = rng(seed);
      const c = randomCase(r, seed > 475 ? "gap" : seed > 400 ? "cart" : undefined);
      const mover = c.state.tokens[c.mover]!;
      const raw = target(r, c);
      const copy = c.who.role === "dm" ? c.state : copyFor(c.state, c.who);
      const drag = dragOf(copy, c.who.role, c.mover, raw);
      const where = `seed ${seed} (${c.who.memberId} drags ${c.mover} to ${raw.x},${raw.y}, ${drag.answer.kind})`;
      if (!drag.op) continue;
      const op = drag.op as Op;
      const allowed = canApply(op, c.who, c.state, { canUseAsset: () => true });
      assert.ok(allowed.ok, `${where}: ${allowed.ok ? "" : allowed.message} for ${JSON.stringify(op)}`);
      const blocks = c.state.scenes[mover.sceneId]!.blockMovement === true;
      const route = op.t === "token.move" ? op.route : undefined;
      if (blocks && route && op.t === "token.move") {
        // The route as the server walks it, off a holder every player sees on the ground (rules/attach.ts walkerFor).
        const walker = walkerFor(c.state, mover, seenAll(c.state));
        assert.equal(routeStop(c.state, walker, route, op.elevation ?? mover.elevation), null, `${where}: the route check refuses ${JSON.stringify(op)}`);
      }
      // And a player's plain leg as the server's own leg test walks it, not only as canApply judges it. The DM's drop goes through.
      if (c.who.role === "player" && !route && op.t === "token.move") assert.equal(plainLegStop(c.state, c.mover, op), null, `${where}: the leg test stops ${JSON.stringify(op)}`);
      if (c.who.role === "player" && blocks && op.t === "token.move") {
        const landing = op.elevation ?? mover.elevation;
        const points = route ? routePoints(c.state.buildChunks, walkerFor(c.state, mover, seenAll(c.state)), route, landing) : [{ x: mover.x, y: mover.y, elevation: mover.elevation }, { x: op.x, y: op.y, elevation: landing }];
        assert.equal(walkFault(c, c.mover, points), null, `${where}: ${JSON.stringify(op)}`);
        if (c.layout === "plateau" || c.layout === "cart") walked[c.layout]++;
      }
      const found = drag.answer.kind === "route" ? drag.answer.route.pieces : null;
      if (blocks && found && found.length <= MAX_ROUTE_PIECES) {
        // The search finds only routes the check takes (review AT-ASTRA-16), judged on the mover's copy as the drop judges it, and the drop takes it unless it reaches too far.
        const view = dropView(copy, c.who.role);
        const end = found[found.length - 1]!;
        const at = { x: end[0], y: end[1] };
        const walking = walkerOf(view, view.tokens[c.mover]!);
        const landing = dropLanding(view, view.tokens[c.mover]!, at);
        assert.equal(routeStop(view, walking, found, landing), null, `${where}: the search found a route the check refuses, ${JSON.stringify(found)}`);
        if (c.who.role === "player") assert.equal(walkFault(c, c.mover, routePoints(c.state.buildChunks, walkerFor(c.state, mover, seenAll(c.state)), found, landing), () => reentered++), null, `${where}: the search found ${JSON.stringify(found)}`);
        if (!drag.plan.stop && !sameRoute(route, found)) {
          const walked = routePoints(view.buildChunks, walking, found, landing);
          const reach = walked.slice(1).reduce((sum, p, i) => sum + pieceReach(walked[i]!, p, view.meta.settings.feetPerCell), 0);
          assert.ok(reach > MAX_ROUTE_REACH, `${where}: the drop left a route the check takes, ${JSON.stringify(found)} for ${JSON.stringify(op)}`);
          farRoutes++;
        }
      }
      const applied = applyOp(c.state, op, c.who, env(10));
      assert.ok(applied.ok, `${where}: ${applied.ok ? "" : applied.message}`);
      const after = applied.state.tokens[c.mover]!;
      assert.deepEqual(drag.preview.to, { x: after.x, y: after.y }, `${where}: the picture showed another spot`);
      const before = mover.path?.stops.length ?? 1;
      const stored = (after.path?.stops ?? []).slice(before).reduce((sum, s) => sum + (s.cost ?? 0), 0);
      assert.equal(drag.preview.read.dragFt, stored, `${where}: the band read another cost than the one stored, ${JSON.stringify(op)}`);
      assert.equal(drag.frame.ft, stored, `${where}: the frames sent another cost than the one stored`);
      // A walk that leaves a holder on the ground starts on the ground under the walker's own footprint, however high its
      // seat stands above it, so what it walked reads from there: along its route's pieces, or straight (review LP12-AT-4).
      // One that keeps its seat starts at the seat (review FU20A-OP-7). A ride's dismount splits its walk, and a squeeze
      // reads other footprints, so a carry that ends full size is read.
      const seat = walkerFor(c.state, mover, seenAll(c.state));
      const ground = groundUnder(c.state.buildChunks, mover, mover);
      if (seat.offHolder && ground !== mover.elevation && op.t === "token.move" && mover.attached?.kind !== "ride" && !mover.squeeze && !after.squeeze) {
        const landing = op.elevation ?? mover.elevation;
        const seated = after.attached?.to === mover.attached?.to;
        const start = { x: mover.x, y: mover.y, elevation: seated ? mover.elevation : ground };
        const rules = c.state.meta.settings;
        const walked = route
          ? routeFeet([start, ...routePoints(c.state.buildChunks, seat, route, landing).slice(1)], route.map(([, , extra, swim]) => ({ extra, swim })), rules, { h: 0, v: 0 }, { swimSpeed: false, step: snapStep(mover) }).moved
          : straightCost(SQUARES, after, start, { x: op.x, y: op.y, elevation: landing }, rules, { h: 0, v: 0 }).moved;
        const storedMoved = (after.path?.stops ?? []).slice(before).reduce((sum, s) => sum + (s.moved ?? 0), 0);
        assert.equal(storedMoved, walked, `${where}: the walk ${seated ? "on" : "off"} the holder counted ${storedMoved} ft where it walked ${walked} from ${seated ? "its seat" : "the ground under it"}, ${JSON.stringify(op)}`);
        if (seated) seatedStep++;
        else offStep++;
      }
      moved++;
      if (drag.answer.kind === "none") held++;
      if (op.t === "token.move" && op.route) routed++;
      if (mover.attached && !after.attached) off++;
      if (mover.attached && after.squeeze) squeezed++;
    }
    // A run that never walks off a mount, along a route, held at a wall, back over a cart or squeezed off one tests nothing.
    assert.ok(moved > 200 && routed > 30 && off > 60 && held > 10 && reentered > 10 && squeezed > 20 && walked.plateau > 20 && walked.cart > 20 && offStep > 60 && seatedStep > 40, JSON.stringify({ moved, routed, off, held, reentered, squeezed, farRoutes, walked, offStep, seatedStep }));
  });

  test("random group drags of the same with a token of the player's far off: each leg is one the server's leg test takes, and the label reads what it stores", () => {
    let groups = 0;
    let legs = 0;
    let heldBack = 0;
    let groupOff = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const r = rng(seed);
      const c = randomCase(r);
      const mover = c.state.tokens[c.mover]!;
      const raw = target(r, c);
      const copy = c.who.role === "dm" ? c.state : copyFor(c.state, c.who);
      const drag = groupDragOf(copy, c.who.role, [c.mover, "mate"], raw);
      const where = `seed ${seed} (${c.who.memberId} drags ${c.mover} and mate to ${raw.x},${raw.y})`;
      heldBack += drag.plan.held.length;
      if (!drag.op) continue;
      const op = drag.op as Op;
      const allowed = canApply(op, c.who, c.state, { canUseAsset: () => true });
      assert.ok(allowed.ok, `${where}: ${allowed.ok ? "" : allowed.message} for ${JSON.stringify(op)}`);
      const moves = op.t === "token.moveMany" ? op.moves : op.t === "token.move" ? [op] : [];
      if (c.who.role === "player") for (const m of moves) assert.equal(plainLegStop(c.state, m.tokenId, m), null, `${where}: the leg test stops ${JSON.stringify(m)}`);
      if (c.who.role === "player" && c.state.scenes[mover.sceneId]!.blockMovement === true) {
        for (const m of moves) {
          const from = c.state.tokens[m.tokenId]!;
          const points = [{ x: from.x, y: from.y, elevation: from.elevation }, { x: m.x, y: m.y, elevation: m.elevation ?? from.elevation }];
          assert.equal(walkFault(c, m.tokenId, points), null, `${where}: ${JSON.stringify(m)}`);
        }
      }
      const applied = applyOp(c.state, op, c.who, env(10));
      assert.ok(applied.ok, `${where}: ${applied.ok ? "" : applied.message}`);
      for (const m of moves) assert.deepEqual([applied.state.tokens[m.tokenId]!.x, applied.state.tokens[m.tokenId]!.y], [m.x, m.y], `${where}: ${m.tokenId} landed elsewhere`);
      // The mover's label and frames read the cost its leg stores, a dismount on its own turn included (review AT-ASTRA-15).
      const lead = moves.find((m) => m.tokenId === c.mover);
      if (lead) {
        const before = mover.path?.stops.length ?? 1;
        const stored = (applied.state.tokens[c.mover]!.path?.stops ?? []).slice(before).reduce((sum, s) => sum + (s.cost ?? 0), 0);
        assert.deepEqual([drag.label.dragFt, drag.frame.ft], [stored, stored], `${where}: the label and the frames read another cost than the one stored, ${JSON.stringify(op)} ${JSON.stringify({ label: drag.label.dragFt, frame: drag.frame.ft, stored, from: [mover.x, mover.y, mover.elevation], stops: applied.state.tokens[c.mover]!.path?.stops.slice(before) })}`);
        if (mover.attached && !applied.state.tokens[c.mover]!.attached) groupOff++;
      }
      groups++;
      legs += moves.length;
    }
    assert.ok(groups > 200 && heldBack > 30 && groupOff > 40, JSON.stringify({ groups, legs, heldBack, groupOff }));
  });
});

type RulerCounts = { rulers: number; legs: number; offHolder: number; fogged: number; shared: number; sharedFogged: number; lit: number; trailing: number; towed: number; partyTowed: number; compared: number; revealed: number; dmFogLit: number };

/**
 * One random walking ruler of two or three legs against the drags it stands
 * for (the walk of `seed`): the DM's own on the room, or a player's on their
 * copy, each leg must read what the drag to its stop read, made from where
 * the drags before it left the token, and a shared one must read the same on
 * the DM's room as on a player's copy. `lamps` adds now and then an area on
 * a lamp the mover, a creature it drags or its holder carries, `drags`
 * keeps the creatures a holder drags, `party` now and then (or, "always",
 * always) makes one of them another player's, `fog` sets whether the fog is
 * on, and `carts` asks for a cart's layout. Without the first two, the walk
 * is the one review round 10 drew.
 */
function rulerSeed(seed: number, opts: { lamps: boolean | "towed"; drags: boolean; carts: boolean; party?: boolean | "always"; fog?: boolean; lifted?: boolean }, n: RulerCounts): void {
  const r = rng(seed);
  const drawn = randomCase(r, opts.carts ? "cart" : undefined);
  // A ruler has no turn (docs/design/design-v1-movement.md 3.3): it leaves out other creatures' spaces and a dismount's half Speed.
  // So here every creature is an ally, whose space costs a drag nothing, and every rider is carried, so no drag reads what a
  // ruler leaves out. A creature a holder drags stays, and so does its extra foot.
  const tokens: Record<string, Token> = Object.fromEntries(
    Object.values(drawn.state.tokens)
      .filter((t) => opts.drags || t!.attached?.kind !== "drag")
      .map((t): [string, Token] => [t!.id, { ...t!, disposition: "ally", ...(t!.attached?.kind === "ride" ? { attached: { to: t!.attached.to, kind: "carry" } } : {}) }]),
  );
  // Now and then a lamp holds an area that slows: on the mover, which it never costs since it goes where the mover goes
  // (review AT-ASTRA-28), or else on a creature the mover drags or on the mover's holder, which it costs, going where the
  // lamp goes (reviews AT-ASTRA-26 and AT-SOL-6).
  const towed = Object.values(tokens).find((t) => t.attached?.kind === "drag" && t.attached.to === drawn.mover)?.id;
  // `lamps: "towed"` puts it on such a creature whenever there is one.
  const lampOn = opts.lamps && chance(r, 0.5) ? (opts.lamps === "towed" && towed ? towed : chance(r, 0.7) ? drawn.mover : (towed ?? tokens[drawn.mover]!.attached?.to)) : undefined;
  if (lampOn) {
    const under = tokens[lampOn]!;
    tokens.lamp = token("lamp", { name: "Lamp", kind: "object", size: "tiny", x: under.x, y: under.y, elevation: under.elevation, attached: { to: lampOn, kind: "carry" } });
  }
  // Now and then the creature the mover drags is p2's, a party member p1's copy holds no owners of, which players see wherever
  // a leg takes it, the fog included (review AT-SOL-7).
  const partyTowed = towed !== undefined && (opts.party === "always" || (opts.party === true && chance(r, 0.5)));
  if (partyTowed) tokens[towed] = { ...tokens[towed]!, ownerIds: ["p2"] };
  // Every other ruler is the DM's, often of a creature outside the party, which players see only where the fog is lifted.
  const who = seed % 2 === 0 ? DM : drawn.who;
  if (who.role === "dm" && chance(r, 0.6)) tokens[drawn.mover] = { ...tokens[drawn.mover]!, kind: "npc", ownerIds: [] };
  const c: Case = { ...drawn, who, state: { ...drawn.state, tokens, scenes: { ...drawn.state.scenes }, fogTiles: { ...drawn.state.fogTiles }, templates: { ...drawn.state.templates } } };
  if (lampOn) c.state.templates.glow = template("glow", { shape: "emanation", size: pick(r, [5, 10, 15]), attachedTo: "lamp", includeOrigin: true, slows: { kind: pick(r, ["difficult", "quarter"] as const) } });
  // Now and then fog, lifted only over a patch about the start, or over part of a cart, so later legs walk into it and out
  // of it, on the cart and off it, and a passenger the fog hides walks off as a token with no holder.
  const fog = opts.fog ?? chance(r, 0.5);
  if (fog) {
    const start = c.state.tokens[c.mover]!;
    const wagon = c.state.tokens.cart;
    c.state.scenes.s1 = { ...c.state.scenes.s1!, fogEnabled: true };
    const patch = wagon && chance(r, 0.7) ? { x: wagon.x + int(r, 0, 2), y: wagon.y + int(r, 0, 2), w: int(r, 1, 3), h: int(r, 1, 3) } : { x: Math.max(0, start.x - int(r, 0, 3)), y: Math.max(0, start.y - int(r, 0, 3)), w: int(r, 2, 6), h: int(r, 2, 6) };
    reveal(c.state, "s1", patch);
    // Fog on but lifted everywhere, so players' copies hold the whole build and a shared ruler is held to one answer.
    if (opts.lifted) reveal(c.state, "s1", { x: 0, y: 0, ...c.state.scenes.s1!.bounds });
  }
  const dm = c.who.role === "dm";
  // Drags on squares only: a ruler's stop is a square's center, never a squeezed spot.
  const onSquares: Case = { ...c, aim: undefined };
  let room = c.state;
  const stops: RulerStop[] = [tokenStop(SQUARES, room.tokens[c.mover]!)];
  const read: number[] = [];
  // A player's ruler reads the copy it starts on: a token a drag brings into view later is in none of its legs.
  const startCopy = dm ? c.state : copyFor(c.state, c.who);
  let revealed = false;
  for (let i = int(r, 2, 3); i > 0; i--) {
    const copy = dm ? room : copyFor(room, c.who);
    revealed ||= Object.keys(copy.tokens).some((id) => startCopy.tokens[id] === undefined);
    const drag = dragOf(copy, c.who.role, c.mover, target(r, { ...onSquares, state: room }));
    if (!drag.op || drag.plan.stop) break;
    const applied = applyOp(room, drag.op as Op, c.who, env(10 + read.length));
    if (!applied.ok) break;
    const landed = applied.state.tokens[c.mover]!;
    if (landed.squeeze) break;
    const { x, y } = tokenStop(SQUARES, landed);
    stops.push({ x, y });
    read.push(drag.preview.read.dragFt);
    if (room.tokens[c.mover]!.attached && !landed.attached) n.offHolder++;
    room = applied.state;
  }
  if (read.length < 2) return;
  // The DM's own ruler walks as the DM's drag does, a player's as the player's drag does. The DM's own ruler also knows what
  // players do not: DM-only areas and an area's reach past a secret door, which these rooms have none of, and under the fog
  // the ground a party member's drag keeps off and an area on a token players do not see. So here only under fog can it read
  // more than the DM's drag, and not for a lamp the mover carries, whose area goes where the mover goes however hidden
  // (review AT-O-37).
  const ruler = measureWalk({ view: startCopy, sceneId: "s1", stops, viewer: { role: c.who.role }, everything: dm });
  // A player's copy holds the build only where their fog is lifted (docs/design/design-v1-map-discovery.md 5.2): past it a drag
  // lands at the real ground's height, which the copy the ruler started on cannot know. So a player's ruler is held to its
  // drags where every cell about its walk is held.
  // Every cell about the walk, three cells past its stops, held on a copy.
  const xs = stops.map((s) => s.x);
  const ys = stops.map((s) => s.y);
  const holdsWalk = (view: RoomState): boolean => {
    if (!fog) return true;
    const seen = playersSeeGround(view, "s1");
    for (let y = Math.max(0, Math.floor(Math.min(...ys)) - 3); y <= Math.floor(Math.max(...ys)) + 3; y++) {
      for (let x = Math.max(0, Math.floor(Math.min(...xs)) - 3); x <= Math.floor(Math.max(...xs)) + 3; x++) if (x < c.state.scenes.s1!.bounds.w && y < c.state.scenes.s1!.bounds.h && !seen(x, y)) return false;
    }
    return true;
  };
  const onHeld = holdsWalk(startCopy);
  if (revealed) n.revealed++;
  else if ((!dm && onHeld) || (dm && (!fog || (!carriedGroup(c.state.tokens, c.mover).some((id) => isPartyMember(c.state, c.state.tokens[id]!)) && (!lampOn || lampOn === drawn.mover))))) {
    assert.deepEqual(ruler?.legs.map((leg) => leg.ft), read, `seed ${seed} (${c.who.memberId}'s ruler for ${c.mover} through ${JSON.stringify(stops.slice(1))})`);
    n.compared++;
    if (dm && fog && lampOn === drawn.mover) n.dmFogLit++;
  }
  n.rulers++;
  n.legs += read.length;
  if (fog) n.fogged++;
  if (lampOn === c.mover) n.lit++;
  if (lampOn !== undefined && lampOn === towed) n.trailing++;
  if (partyTowed) n.partyTowed++;
  if (Object.values(c.state.tokens).some((t) => t?.attached?.kind === "drag" && t.attached.to === c.mover)) n.towed++;
  // Shared, the DM's ruler reads on the DM's room what it reads on a player's copy that shows the creature where it starts
  // (review AT-SOL-5). Under the fog a ruler reads its own device's build, which on a player's copy is only the ground they
  // hold (docs/design/design-v1-map-discovery.md 6, Rulers), so there the two are compared where the copy holds every cell about
  // the walk (MD2-O-11).
  const copy = copyFor(c.state, P1);
  if (!dm || !copy.tokens[c.mover] || !holdsWalk(copy)) return;
  if (fog) n.sharedFogged++;
  const theirs = measureWalk({ view: copy, sceneId: "s1", stops, viewer: { role: "player" }, everything: false });
  const ours = measureWalk({ view: c.state, sceneId: "s1", stops, viewer: { role: "dm" }, everything: false });
  assert.deepEqual(theirs?.legs.map((leg) => leg.ft), ours?.legs.map((leg) => leg.ft), `seed ${seed} (the shared ruler for ${c.mover} through ${JSON.stringify(stops.slice(1))})`);
  n.shared++;
}

const noRulers = (): RulerCounts => ({ rulers: 0, legs: 0, offHolder: 0, fogged: 0, shared: 0, sharedFogged: 0, lit: 0, trailing: 0, towed: 0, partyTowed: 0, compared: 0, revealed: 0, dmFogLit: 0 });

describe("a walking ruler reads each leg as the drag it stands for (reviews AT-ASTRA-25, AT-SOL-5, AT-ASTRA-26, AT-O-31 and AT-O-32)", () => {
  test("random rulers of two and three legs, the DM's own on the room and a player's on their copy: each leg reads what the drag to its stop read, made from where the drags before it left the token, and a shared one reads the same on every copy", () => {
    const n = noRulers();
    for (let seed = 1; seed <= 400; seed++) rulerSeed(seed, { lamps: seed % 3 === 0 ? "towed" : true, drags: true, carts: seed > 250, party: true }, n);
    assert.ok(n.rulers > 150 && n.compared > 130 && n.offHolder > 40 && n.fogged > 60 && n.shared > 60 && n.lit > 40 && n.trailing > 10 && n.towed > 20 && n.partyTowed > 10 && n.dmFogLit > 10, JSON.stringify(n));
  });

  test("random rulers of a creature dragging another player's into the fog: each leg tows it and is cut where it meets a wall as its drag is, on a player's copy too", () => {
    // A player's copy holds no owners of another player's creature, so a ruler that judged where a leg leaves it by owners
    // took it for hidden in the fog, where players always see a party member (review AT-SOL-7).
    const n = noRulers();
    for (let seed = 1; seed <= 300; seed++) rulerSeed(seed, { lamps: false, drags: true, carts: false, party: "always", fog: true }, n);
    assert.ok(n.partyTowed > 60 && n.compared > 40, JSON.stringify(n));
  });

  test("random rulers on a scene with fog on, lifted everywhere: a shared one reads the same on the DM's room as on a player's copy, which holds every cell about the walk (MD2-O-11)", () => {
    const n = noRulers();
    for (let seed = 1; seed <= 200; seed++) rulerSeed(seed, { lamps: seed % 3 === 0 ? "towed" : true, drags: true, carts: seed > 120, party: true, fog: true, lifted: true }, n);
    assert.ok(n.sharedFogged > 40 && n.compared > 60, JSON.stringify(n));
  });

  test("two walks a wider sweep found read the same shared on the DM's room as on a player's copy: a creature dragged in the fog, and one a leg drags into it", () => {
    // Seed 138: Bree drags a kobold the fog hides where the ruler starts, which a player's copy never holds, so no leg of the
    // shared ruler sees it, on either device. Seed 1162: the horse's first leg drags its goblin into the fog, so neither
    // device's next leg is cut where the goblin would be stopped.
    // Both walk under the fog, where since map discovery a shared ruler reads each device's own build, the ground a player
    // holds on theirs (docs/design/design-v1-map-discovery.md 6, Rulers), so the two are no longer held to one answer.
    const n = noRulers();
    for (const seed of [138, 1162]) rulerSeed(seed, { lamps: seed % 3 !== 0, drags: seed % 5 !== 0, carts: seed % 8 > 4 }, n);
    assert.deepEqual([n.fogged, n.shared], [2, 0], JSON.stringify(n));
  });

  test("the walk of seed 5678 as review round 10 drew it, whose route the search found and the drop refused, reads as its drags", () => {
    // Its first leg's route the drop does not take, so the drag goes straight, 15 ft where the route reads 20.
    const n = noRulers();
    rulerSeed(5678, { lamps: false, drags: false, carts: false }, n);
    assert.equal(n.compared, 1, JSON.stringify(n));
  });
});

describe("the server takes a walk that comes back over a cart only when no piece after it cleared the cart crosses a ledge (review AT-ASTRA-16)", () => {
  test("random routes off a cart round its walls and back over it, then on, as any client might send them", () => {
    let taken = 0;
    let refused = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const c = randomCase(r, "cart");
      if (c.state.scenes.s1!.blockMovement !== true) continue;
      const bree = c.state.tokens.bree!;
      const wagon = c.state.tokens.cart!;
      // Off the cart past the end of the wall under its first row, down past that wall, back onto the cart's low half, then anywhere near.
      const west = bree.x < wagon.x + 2;
      const out = west ? wagon.x - 2 : wagon.x + 5;
      const back = west ? wagon.x + int(r, 0, 1) : wagon.x + int(r, 2, 3);
      const row = wagon.y + int(r, 2, 3);
      const end = { x: Math.max(0, Math.min(28, wagon.x + int(r, -2, 6))), y: Math.max(0, Math.min(28, wagon.y + int(r, 1, 5))) };
      const route: [number, number, number, 0 | 1][] = [
        [out, bree.y, 0, 0],
        [out, row, 0, 0],
        [back, row, 0, 0],
      ];
      if (end.x !== back || end.y !== row) route.push([end.x, end.y, 0, 0]);
      const elevation = footprintGround(c.state.buildChunks, { ...bree, x: end.x, y: end.y, squeeze: undefined });
      const op: Op = { t: "token.move", tokenId: "bree", x: end.x, y: end.y, elevation, route };
      const answer = canApply(op, P1, c.state, { canUseAsset: () => true });
      const where = `seed ${seed}: ${JSON.stringify(op)}`;
      if (!answer.ok) {
        if (answer.message === LEDGE_IN_THE_WAY) refused++;
        continue;
      }
      assert.equal(walkFault(c, "bree", routePoints(c.state.buildChunks, walkerFor(c.state, bree, seenAll(c.state)), route, elevation)), null, where);
      taken++;
    }
    assert.ok(taken > 30 && refused > 30, JSON.stringify({ taken, refused }));
  });
});

/**
 * A holder towing one or two creatures beside it, on its side, ahead or
 * behind, among walls right across the scene with doors one to three
 * squares wide in them, and short walls about (review LP12-AT-2). Now and
 * then one of the creatures is one players cannot see, which tows unseen.
 * With `relief`, raised blocks 5 or 10 ft high stand about, and a creature
 * may be held up off its ground (review FU20A-ASTRA-3).
 */
function towCase(r: () => number, relief = false): { state: RoomState; who: Viewer; towed: string[] } {
  const edges: Record<string, EdgeFeature> = {};
  for (let i = int(r, 1, 3); i > 0; i--) {
    const at = int(r, 4, 24);
    const across = chance(r, 0.5);
    const gaps = new Set<number>();
    for (let g = int(r, 1, 3); g > 0; g--) {
      const from = int(r, 1, 26);
      for (let w = int(r, 1, 3); w > 0; w--) gaps.add(from + w - 1);
    }
    for (let v = 0; v < 30; v++) if (!gaps.has(v)) edges[across ? `${v},${at},n` : `${at},${v},w`] = { kind: "wall" };
  }
  for (let i = int(r, 0, 3); i > 0; i--) {
    const at = int(r, 4, 24);
    const from = int(r, 4, 22);
    for (let v = from; v < from + int(r, 1, 4); v++) edges[chance(r, 0.5) ? `${at},${v},w` : `${v},${at},n`] = { kind: "wall" };
  }
  const size = pick(r, ["medium", "medium", "large"] as const);
  const side = size === "large" ? 2 : 1;
  const hx = int(r, 6, 20);
  const hy = int(r, 6, 20);
  const holder = token("kira", { name: "Kira", kind: "pc", size, ownerIds: ["p1"], x: hx, y: hy, actor: { inline: actor({ speeds: { walk: 30 } }) } });
  const tokens: Token[] = [holder];
  const towed: string[] = [];
  // Places beside the holder's footprint: west, east, north, south, and the corners.
  const spots = [[-1, 0], [side, 0], [0, -1], [0, side], [-1, -1], [side, side], [-1, side], [side, -1]] as const;
  const used = new Set<number>();
  for (let i = chance(r, 0.25) ? 2 : 1; i > 0; i--) {
    let k = int(r, 0, spots.length - 1);
    while (used.has(k)) k = (k + 1) % spots.length;
    used.add(k);
    const [ox, oy] = spots[k]!;
    const id = `gob${i}`;
    tokens.push(grappled(id, { name: `Goblin ${i}`, x: hx + ox, y: hy + oy, attached: { to: "kira", kind: "drag" }, ...(i === 2 && chance(r, 0.4) ? { visibility: "dm" as const } : {}) }));
    towed.push(id);
  }
  const heights: Record<string, number> = {};
  if (relief) {
    // Blocks clear of where they all start, so each starts on the ground or held up over it.
    const starts = new Set(tokens.flatMap((t) => footprintCells(t)));
    for (let i = int(r, 3, 8); i > 0; i--) {
      const feet = pick(r, [5, 10]);
      const across = chance(r, 0.5);
      const long = int(r, 1, 8);
      const wide = int(r, 1, 2);
      const bx = hx + int(r, -6, 6);
      const by = hy + int(r, -6, 6);
      for (let y = by; y < by + (across ? wide : long); y++) for (let x = bx; x < bx + (across ? long : wide); x++) if (x >= 0 && y >= 0 && x < 30 && y < 30 && !starts.has(`${x},${y}`)) heights[`${x},${y}`] = feet;
    }
    for (const [k, t] of tokens.entries()) if (k > 0 && chance(r, 0.5)) tokens[k] = { ...t, elevation: pick(r, [5, 10]) };
  }
  let state = world({ edges, tokens, heights });
  // True distance too, whose routes are pulled taut past corners.
  state.meta.settings = { ...state.meta.settings, diagonal: pick(r, ["five", "fiveTen", "euclid"] as const) };
  for (const [i, op] of ([{ t: "encounter.start", entries: [{ id: "e1", tokenId: "kira", value: 20 }] }, { t: "encounter.next" }] as Op[]).entries()) {
    const out = applyOp(state, op, DM, env(i + 1));
    assert.ok(out.ok);
    state = out.state;
  }
  return { state, who: chance(r, 0.85) ? P1 : DM, towed };
}

/** A token's squares by cell key. */
function footprintCells(t: Token): string[] {
  const r = footprintRect(SQUARES, t);
  const out: string[] = [];
  for (let y = Math.floor(r.y); y < Math.ceil(r.y + r.h); y++) for (let x = Math.floor(r.x); x < Math.ceil(r.x + r.w); x++) out.push(`${x},${y}`);
  return out;
}

describe("a holder's route search walks the creatures it drags beside it with it (review LP12-AT-2)", () => {
  test("random tows through doors: a route found is one every creature it drags follows, and with none the note names one exactly when the holder alone has a way", () => {
    let opens = 0;
    let routes = 0;
    let rerouted = 0;
    let named = 0;
    let noneAlone = 0;
    let hiddenTows = 0;
    for (let seed = 1; seed <= 800; seed++) {
      const r = rng(seed);
      const c = towCase(r);
      const kira = c.state.tokens.kira!;
      const raw = { x: Math.max(0, Math.min(27, kira.x + int(r, -8, 8))), y: Math.max(0, Math.min(27, kira.y + int(r, -8, 8))) };
      const copy = c.who.role === "dm" ? c.state : copyFor(c.state, c.who);
      const drag = dragOf(copy, c.who.role, "kira", raw);
      const where = `seed ${seed} (${c.who.memberId} drags kira to ${raw.x},${raw.y})`;
      if (drag.op) {
        const op = drag.op as Op;
        const allowed = canApply(op, c.who, c.state, { canUseAsset: () => true });
        assert.ok(allowed.ok, `${where}: ${allowed.ok ? "" : allowed.message} for ${JSON.stringify(op)}`);
        const applied = applyOp(c.state, op, c.who, env(10));
        assert.ok(applied.ok, `${where}: ${applied.ok ? "" : applied.message}`);
        assert.deepEqual(drag.preview.to, { x: applied.state.tokens.kira!.x, y: applied.state.tokens.kira!.y }, `${where}: the picture showed another spot`);
        if (c.state.tokens.gob2?.visibility === "dm") hiddenTows++;
      }
      if (c.who.role !== "player") continue;
      const view = dropView(copy, "player");
      const walkers = walkersFor(view, "kira", "player");
      const target = routeTarget(view, view.tokens.kira!, raw);
      const input = worldFor(view, view.tokens.kira!, "player").input;
      const { towed: _towed, ...own } = input;
      const alone = findRoute(own, target);
      const aloneCut = alone && alone !== "none" ? walkersCut(view, view.tokens.kira!, target, alone, "player") : null;
      if (drag.answer.kind === "open") {
        // Open ground for the holder is open only where they all walk the straight leg with it.
        assert.equal(walkersCut(view, view.tokens.kira!, target, null, "player"), null, `${where}: the straight leg leaves a creature behind`);
        opens++;
      } else if (drag.answer.kind === "route") {
        // The way found is one they all follow, so the drop is never cut where one of them meets a wall.
        assert.equal(walkersCut(view, view.tokens.kira!, target, drag.answer.route, "player"), null, `${where}: the route ${JSON.stringify(drag.answer.route.pieces)} leaves a creature behind`);
        routes++;
        if (aloneCut) rerouted++;
      } else if (drag.answer.kind === "none") {
        const follower = drag.plan.stop?.follower;
        if (alone === "none") {
          assert.equal(follower, undefined, `${where}: no way for the holder alone, yet the note names ${follower}`);
          noneAlone++;
        } else if (drag.plan.stop) {
          assert.ok(walkers.some((w) => w.name === follower), `${where}: the holder alone has a way, and the note names ${follower}`);
          assert.equal(drag.hold?.noWay, true, `${where}: the hold reads no way through`);
          named++;
        }
      }
    }
    // A run that never reroutes a tow, names one left behind or finds no way at all tests nothing.
    assert.ok(opens > 50 && routes > 300 && rerouted > 80 && named > 20 && noneAlone > 15 && hiddenTows > 20, JSON.stringify({ opens, routes, rerouted, named, noneAlone, hiddenTows }));
  });

  test("random tows over raised ground, a creature now and then held up off its ground: each step is tested as the move puts it, on its own ground, so the server takes every drag sent (review FU20A-ASTRA-3)", () => {
    let sent = 0;
    let aloft = 0;
    let routes = 0;
    let cuts = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const r = rng(seed);
      const c = towCase(r, true);
      const kira = c.state.tokens.kira!;
      const raw = { x: Math.max(0, Math.min(27, kira.x + int(r, -8, 8))), y: Math.max(0, Math.min(27, kira.y + int(r, -8, 8))) };
      const copy = c.who.role === "dm" ? c.state : copyFor(c.state, c.who);
      const drag = dragOf(copy, c.who.role, "kira", raw);
      if (!drag.op) continue;
      const where = `seed ${seed} (${c.who.memberId} drags kira to ${raw.x},${raw.y})`;
      const op = drag.op as Op;
      const allowed = canApply(op, c.who, c.state, { canUseAsset: () => true });
      assert.ok(allowed.ok, `${where}: ${allowed.ok ? "" : allowed.message} for ${JSON.stringify(op)}`);
      const applied = applyOp(c.state, op, c.who, env(10));
      assert.ok(applied.ok, `${where}: ${applied.ok ? "" : applied.message}`);
      assert.deepEqual(drag.preview.to, { x: applied.state.tokens.kira!.x, y: applied.state.tokens.kira!.y }, `${where}: the picture showed another spot`);
      sent++;
      if (c.towed.some((id) => c.state.tokens[id]!.elevation > 0)) aloft++;
      if (drag.answer.kind === "none") cuts++;
      if (drag.answer.kind !== "route") continue;
      // The way found is one they all follow as the move puts them, so the drop is never cut where one of them meets a ledge.
      const view = dropView(copy, c.who.role);
      const cut = walkersCut(view, view.tokens.kira!, routeTarget(view, view.tokens.kira!, raw), drag.answer.route, c.who.role);
      assert.equal(cut, null, `${where}: the route ${JSON.stringify(drag.answer.route.pieces)} leaves a creature behind`);
      routes++;
    }
    // A run that never sends a drag of a creature held up, or round raised ground, or one cut where none found a way, tests nothing.
    assert.ok(sent > 300 && aloft > 160 && routes > 220 && cuts > 40, JSON.stringify({ sent, aloft, routes, cuts }));
  });

  test("a cut where no way was found is one the server takes whole, else the plain leg there, else a stand further back (review FU20A-CUTSTOP)", () => {
    // Relief seed 65: a Large holder's straight walk, cut at (18, 11) up on 10 ft ground, sent its own route there, which a ledge stops.
    const r65 = rng(65);
    const relief = towCase(r65, true);
    const k65 = relief.state.tokens.kira!;
    const raw65 = { x: Math.max(0, Math.min(27, k65.x + int(r65, -8, 8))), y: Math.max(0, Math.min(27, k65.y + int(r65, -8, 8))) };
    // Rugged ground under Large holders (Opus's probe, seeds 602, 1064 and 1257): each cut a straight walk's own route that
    // the server took only as the whole leg's, never as the shorter cut. In seed 4508 no cut route passes there, and the plain leg does.
    // Seeds 1064 and 4508 walk to a squeeze, where from op version 38 the goblin follows in single file (D-261101-250): seed 1016
    // stands for 1064's kind, holding where it stands, and 4508 keeps its cut with a stub across the goblin's ways onto Kira's line.
    const cases = [{ where: "relief seed 65", state: relief.state, who: relief.who, raw: raw65 }, ...[602, 1016, 1257].map((seed) => ({ where: `rugged seed ${seed}`, ...ruggedTow(seed) })), { where: "rugged seed 4508", ...stubbed4508() }];
    const sent: Record<string, Op | null> = {};
    for (const { where, state, who, raw } of cases) {
      const drag = dragOf(copyFor(state, who), "player", "kira", raw);
      assert.equal(drag.answer.kind, "none", where);
      assert.ok(drag.plan.stop, `${where}: the walk is held`);
      const kira = state.tokens.kira!;
      sent[where] = drag.op as Op | null;
      if (!drag.op) {
        // Held where it stands: no stand on the way is one the server takes.
        assert.deepEqual(drag.preview.to, { x: kira.x, y: kira.y }, where);
        continue;
      }
      const allowed = canApply(drag.op as Op, who, state, { canUseAsset: () => true });
      assert.ok(allowed.ok, `${where}: ${allowed.ok ? "" : allowed.message} for ${JSON.stringify(drag.op)}`);
      const applied = applyOp(state, drag.op as Op, who, env(10));
      assert.ok(applied.ok, where);
      assert.deepEqual(drag.preview.to, { x: applied.state.tokens.kira!.x, y: applied.state.tokens.kira!.y }, `${where}: the picture showed another spot`);
      // The leg drawn and priced is the one sent, a plain leg drawn straight (review FU20A-SOL-R3-1).
      const route = (drag.op as Op & { t: "token.move" }).route ?? [];
      assert.deepEqual(drag.preview.corners, route.slice(0, -1).map(([x, y]) => ({ x, y })), `${where}: the corners drawn`);
      const stops = applied.state.tokens.kira!.path!.stops;
      assert.deepEqual([drag.preview.read.dragFt, drag.frame.ft], [stops.at(-1)!.cost, stops.at(-1)!.cost], `${where}: the feet read`);
    }
    // On a busy device the straight leg's own route is checked frames after the hold first stands, cut with no route, at the
    // same spot the plain leg's cut takes: the picture then follows the plain cut, drawn straight and priced as sent, which on
    // difficult ground costs what the plain leg does, not the route's doubled feet (review FU20A-SOL-R3-1).
    for (const budget of [5, 20, 80]) {
      const { state, who, raw } = stubbed4508();
      for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const key = `s1:${cx},${cy}`;
        state.buildChunks[key] = { ...(state.buildChunks[key] ?? { sceneId: "s1", cx, cy, rev: 1, cells: {}, edges: {} }), rough: "d".repeat(CHUNK_CELLS * CHUNK_CELLS) };
      }
      const drag = dragOf(copyFor(state, who), "player", "kira", raw, { budget, frames: 20_000 });
      const op = drag.op as Op & { t: "token.move" };
      assert.deepEqual([op.x, op.y, op.route], [21, 16.5, undefined], `budget ${budget}`);
      const applied = applyOp(state, op, who, env(10));
      assert.ok(applied.ok);
      const stops = applied.state.tokens.kira!.path!.stops;
      assert.deepEqual([drag.preview.to, drag.preview.corners, drag.preview.read.dragFt], [{ x: 21, y: 16.5 }, [], stops.at(-1)!.cost], `budget ${budget}: the leg drawn and priced is the plain one sent`);
    }
    // Each kind of cut: a shorter route, a stand further back, the plain leg, and none at all.
    assert.deepEqual(
      Object.fromEntries(Object.entries(sent).map(([where, op]) => [where, op && op.t === "token.move" ? [op.x, op.y, op.route?.length ?? 0] : null])),
      { "relief seed 65": [18.5, 11, 1], "rugged seed 602": [16.5, 13, 1], "rugged seed 1016": null, "rugged seed 1257": [12, 8.5, 1], "rugged seed 4508": [21, 16.5, 0] },
    );
  });

  test("seeds 1064 and 4508 walk Kira to a squeeze, so the goblin follows in single file and the server takes the walk whole (D-261101-250)", () => {
    for (const seed of [1064, 4508]) {
      const { state, who, raw } = ruggedTow(seed);
      const drag = dragOf(copyFor(state, who), "player", "kira", raw);
      const op = drag.op as Op & { t: "token.move" };
      assert.ok(op && op.squeeze === true && drag.plan.stop === null, `seed ${seed}: squeezed, held nowhere`);
      assert.ok(canApply(op, who, state, { canUseAsset: () => true }).ok, `seed ${seed}: the server takes it`);
      const applied = applyOp(state, op, who, env(10));
      assert.ok(applied.ok && applied.state.tokens.gob1!.attached?.to === "kira", `seed ${seed}: the goblin still in tow`);
      assert.deepEqual(drag.preview.to, { x: applied.state.tokens.kira!.x, y: applied.state.tokens.kira!.y }, `seed ${seed}: the picture showed another spot`);
    }
  });
});

/**
 * Seed 4508 with a stub across the goblin's ways into single file, the route's and the straight walk's, which neither Kira's
 * core nor the goblin's walks beside her meet: the goblin cannot follow in single file, so the walk is cut by its place.
 */
function stubbed4508(): { state: RoomState; who: Viewer; raw: Point } {
  const out = ruggedTow(4508);
  wall(out.state, "fu45bk000000", [1101 / 64, 16.625], [1101 / 64, 1085 / 64]);
  return out;
}

/** The room with these ground heights in feet by cell key and every other square at 0, its chunks' heights encoded as the store keeps them. */
function withHeights(state: RoomState, heights: Readonly<Record<string, number>>): RoomState {
  const chunks = { ...state.buildChunks };
  const feet = new Map<string, number[]>();
  for (const [key, v] of Object.entries(heights)) {
    const [x, y] = key.split(",").map(Number) as [number, number];
    const cx = Math.floor(x / CHUNK_CELLS);
    const cy = Math.floor(y / CHUNK_CELLS);
    const at = `s1:${cx},${cy}`;
    chunks[at] ??= { sceneId: "s1", cx, cy, rev: 1, cells: {}, edges: {} };
    if (!feet.has(at)) feet.set(at, new Array<number>(CHUNK_CELLS * CHUNK_CELLS).fill(0));
    feet.get(at)![(y - cy * CHUNK_CELLS) * CHUNK_CELLS + (x - cx * CHUNK_CELLS)] = v;
  }
  for (const [at, f] of feet) chunks[at] = { ...chunks[at]!, heights: encodeHeights(f) };
  return { ...state, buildChunks: chunks };
}

describe("a holder's route search keeps the creatures it drags beside it to ground players have seen (review FU20A-ASTRA-4)", () => {
  test("random tows by the fog's edge: two rooms that differ only in the heights of squares players have not seen give the same search answer, the follower it names included", () => {
    let compared = 0;
    let towedAway = 0;
    let routes = 0;
    let named = 0;
    let walkerReads = 0;
    for (let seed = 1; seed <= 500; seed++) {
      const r = rng(seed);
      const c = towCase(r);
      const kira = c.state.tokens.kira!;
      const side = kira.size === "large" ? 2 : 1;
      // Fog lifted over the holder's start, its towed creatures there most often, and a few strips about it the walk can keep to.
      const fogged: RoomState = { ...c.state, scenes: { ...c.state.scenes, s1: { ...c.state.scenes.s1!, fogEnabled: true } }, fogTiles: { ...c.state.fogTiles } };
      const margin = chance(r, 0.8) ? 1 : 0;
      reveal(fogged, "s1", { x: kira.x - margin, y: kira.y - margin, w: side + 2 * margin, h: side + 2 * margin });
      for (let i = int(r, 1, 3); i > 0; i--) {
        const across = chance(r, 0.5);
        const long = int(r, 4, 12);
        const wide = int(r, 1, 3);
        const x = kira.x + int(r, across ? -long : -2, 2);
        const y = kira.y + int(r, across ? -2 : -long, 2);
        reveal(fogged, "s1", { x: Math.max(0, x), y: Math.max(0, y), w: across ? long : wide, h: across ? wide : long });
      }
      const seen = playersSeeGround(fogged, "s1");
      const lit = (x: number, y: number) => x >= 0 && y >= 0 && x < 30 && y < 30 && seen(x, y);
      // A walker's diagonal step on seen ground reads the square in the corner it cuts, which it alone is answerable for, so
      // the heights change only under the fog away from such corners: squares with seen ground on one side at most.
      const dark: string[] = [];
      for (let y = 0; y < 30; y++) for (let x = 0; x < 30; x++) if (!lit(x, y) && !((lit(x - 1, y) || lit(x + 1, y)) && (lit(x, y - 1) || lit(x, y + 1)))) dark.push(`${x},${y}`);
      const heights = (): Record<string, number> => Object.fromEntries(dark.filter(() => chance(r, 0.35)).map((key) => [key, 10]));
      const a = withHeights(fogged, heights());
      const b = withHeights(fogged, heights());
      const role = c.who.role;
      const near = chance(r, 0.7);
      let raw = { x: Math.max(0, Math.min(27, kira.x + int(r, -8, 8))), y: Math.max(0, Math.min(27, kira.y + int(r, -8, 8))) };
      // Most drags end on ground players have seen, where a way can be found at all.
      for (let k = 0; near && k < 20 && !lit(raw.x, raw.y); k++) raw = { x: Math.max(0, Math.min(27, kira.x + int(r, -8, 8))), y: Math.max(0, Math.min(27, kira.y + int(r, -8, 8))) };
      const answers = [a, b].map((room) => {
        const copy = role === "dm" ? room : copyFor(room, c.who);
        const view = dropView(copy, role);
        const input = worldFor(view, view.tokens.kira!, role).input;
        const target = routeTarget(view, view.tokens.kira!, raw);
        const { towed, ...own } = input;
        return { towed: towed?.length ?? 0, alone: settledAt(own, target), both: settledAt(input, target) };
      });
      const [inA, inB] = answers as [(typeof answers)[0], (typeof answers)[0]];
      if (inA.towed === 0) continue;
      // The walker's own way reads the room as the walker's rules do, apart from what it drags (reviews MV-O-21 and LP12-AT-2).
      if (JSON.stringify(inA.alone) !== JSON.stringify(inB.alone)) {
        walkerReads++;
        continue;
      }
      const where = `seed ${seed} (${c.who.memberId} drags kira to ${raw.x},${raw.y})`;
      assert.deepEqual(inB.both, inA.both, `${where}: the fog's heights changed the answer`);
      compared++;
      if (JSON.stringify(inA.both) !== JSON.stringify(inA.alone)) towedAway++;
      if (inA.both.kind === "route") routes++;
      if (inA.both.kind === "none" && inA.both.follower !== undefined) named++;
    }
    // A run that never sends a tow round the fog, finds a way or names one left behind tests nothing.
    assert.ok(compared > 300 && towedAway > 80 && routes > 70 && named > 50 && walkerReads < 40, JSON.stringify({ compared, towedAway, routes, named, walkerReads }));
  });
});

/**
 * Opus's rugged tow probe (review FU20A-CUTSTOP): a Medium, Large or Huge
 * holder dragging a grappled goblin on its side, on its turn, over scattered
 * raised squares 1 to 10 ft high, with a wall or two across the scene that
 * leave a 10 ft gap, dragged up to 45 ft off.
 */
function ruggedTow(seed: number): { state: RoomState; who: Viewer; raw: Point } {
  const r = rng(seed);
  const edges: Record<string, EdgeFeature> = {};
  for (let i = int(r, 0, 2); i > 0; i--) {
    const at = int(r, 4, 24);
    const across = chance(r, 0.5);
    const gap = int(r, 1, 26);
    for (let v = 0; v < 30; v++) if (v !== gap && v !== gap + 1) edges[across ? `${v},${at},n` : `${at},${v},w`] = { kind: "wall" };
  }
  const heights: Record<string, number> = {};
  for (let k = int(r, 10, 40); k > 0; k--) heights[`${int(r, 0, 27)},${int(r, 0, 27)}`] = pick(r, [1, 3, 5, 10]);
  const size = pick(r, ["large", "large", "huge", "medium"] as const);
  const side = size === "huge" ? 3 : size === "large" ? 2 : 1;
  const hx = int(r, 6, 18);
  const hy = int(r, 6, 18);
  const kira = token("kira", { name: "Kira", kind: "pc", size, ownerIds: ["p1"], x: hx, y: hy, actor: { inline: actor({ speeds: { walk: 60 } }) } });
  const [ox, oy] = pick(r, [[-1, 0], [side, 0], [0, -1], [0, side]] as const);
  const gob = grappled("gob1", { name: "Goblin", x: hx + ox, y: hy + oy, attached: { to: "kira", kind: "drag" } });
  for (const [t, w] of [[kira, side], [gob, 1]] as const) for (let y = t.y; y < t.y + w; y++) for (let x = t.x; x < t.x + w; x++) delete heights[`${x},${y}`];
  const state = onTurn(world({ edges, heights, tokens: [kira, gob] }), "kira");
  const raw = { x: Math.max(0, Math.min(26, hx + int(r, -9, 9))), y: Math.max(0, Math.min(26, hy + int(r, -9, 9))) };
  return { state, who: P1, raw };
}
