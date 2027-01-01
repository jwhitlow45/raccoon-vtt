import { attaches, draggedWalkFull, dragsEndClear, fileEndsWithHolder, fileGoesDirectWhereFar, floorsOps, followsHexByHex, followsInSingleFile, followsInSingleFileOnHexes, hiddenTowStands, seatsApart, seatsApartOnHexes, seatsFromSnappedFull, seatsOnSqueeze, seatsWhereDropped, walksRoutes, walksThatReturn } from "../migrate.ts";
import type { RoomState, Token, Viewer } from "../model.ts";
import { inSightOfNonOwners } from "../project.ts";
import type { Op, OpOf } from "../protocol.ts";
import { movementRules, type BuildState } from "../ruleHooks.ts";
import { attachReachFt, carriedGroup, footprintInScene, fullRect, linkHolds, moveGroups, onHolder, overlaps, publicMembers, seatedAt, seatSpot, squeezedSeatsApart, walkerFor, type SeenByAll } from "./attach.ts";
import { footprintRect, footprintSize, occupiedHexes, placedOnHex, snapStep, tokenRefHex, type PlacedToken } from "./footprint.ts";
import type { Point, Rect } from "./geom.ts";
import { isHex, sceneGrid, SQUARES, type Grid } from "./grid.ts";
import { hexDistance, hexInScene, hexKey, hexLine, hexNeighbors, type Hex, type HexGrid } from "./hex.ts";
import { sameScene } from "./floors.ts";
import { climbKeepsSqueeze, landingOf } from "./floorLinks.ts";
import { footing, footprintGround } from "./heights.ts";
import { groundUnder, hexFullStop, hexStandAt, hexStandHexes, hexStandPlace, landing, legSpots, legStop, offGridWallThrough, onSqueezedLattice, storedBuild, walkEnd, type MovingToken } from "./movement.ts";
import { fileRoutes, followerTrace, hexFileClasses, hexFileRoutes, pieceReach, routeLattice, routeWalkers, walkAt, walkSqueezes, type FileAlong, type FilePoint as AlongPoint, type RoutePoint, type WalkTrace } from "./route.ts";
import { ownEntry } from "../records.ts";
import { compareText } from "../order.ts";

/**
 * One description of a move (contract section 1, docs/design/design-v1-attach.md
 * 9): each token an op moves, where from and to, along which walk, how,
 * and, for a token that moved only because its holder did, which holder.
 * `planMove` reads it from the op and the state before, so the reducer
 * places a holder's group by it and traps can see the walk before it
 * happens. `describeMove` reads it after, and equals the plan for every op
 * nothing rewrote (a test checks that on random moves).
 *
 * What another viewer can observe of a group's move reads only its public
 * members (8.0), so each entry says which pass it walks in: `public` for a
 * named token every player sees and a group's public members, `private`
 * for the rest, a visible token carried by a holder players cannot see
 * among them, which follows its holder all the same (the carried-object
 * reveal).
 */

export type Pose = { sceneId: string; x: number; y: number; elevation: number };

/** How a token moved: walked, teleported, moved to another scene or floor by the DM, reshaped in place, or up or down stairs (docs/design/design-v1-floors.md phase 2). */
export type MoveHow = "walk" | "teleport" | "scene" | "reshape" | "climb";

export type MovedToken = {
  tokenId: string;
  from: Pose;
  to: Pose;
  /** The footprint's top-left corner from `from` to `to`, both included: two points for a straight leg. */
  route: RoutePoint[];
  /** The walk's trace along `route` (route.ts WalkTrace): its walker at each point, by its own walk or as its holder takes it along. */
  trace: WalkTrace;
  how: MoveHow;
  /** The direct holder, for a token that moved only because its holder did. */
  carriedBy?: string;
  pass: "public" | "private";
  /** Whether the move leaves it squeezed, which only its own `token.move` does, or an update that keeps its place. */
  squeezed?: true;
  /** Whether it walks in single file behind its group's lead (`singleFile`), so a trap's cut of the walk keeps its own walk (traps.ts cutOp). */
  file?: true;
  /**
   * How far along its group's lead's walk each point of `route` is reached,
   * where the walk goes a point a hex (route.ts FileAlong): on hexes from
   * op version 62 for a walk in single file, and for what follows one by
   * it, so a trap's step and an area's sweep read each such walk at the
   * lead's moments. None where `route` has a point per point of the lead's.
   */
  along?: readonly FileAlong[];
  /**
   * Its walk as its place carries it, where a rider's dropped seat
   * (`DroppedSeat`), on it or up its chain of seats, moves only the walk's
   * end: it rides on its own seat until the walk ends and takes the dropped
   * one on arriving. From change format 64 too where a drag that cannot end
   * on its walk's end lands beside its holder (`settledDrag`). Every reader
   * of a moved token's way reads it through `wayOf`.
   */
  carried?: { route: RoutePoint[]; trace: WalkTrace };
  /** Whether its holder lets go of it where the walk leaves it, a drag with no spot to end on in reach (`settledDrag`). */
  letGo?: true;
};

/**
 * A moved token's way as every reader of it reads it (reviews HEXOP-ASTRA-1
 * to 3): `route` and `trace` as it goes, to where it arrives, `to`. They
 * differ from the move's own only where a dropped seat moved a rider, or
 * what rides on her, at the walk's end (MovedToken `carried`): she rides on
 * her own seat until the walk ends, so the trap step, an area's sweep, the
 * path a turn records and the walking ruler read her there at every moment
 * before she arrives, as the cut op that a stop short makes, which drops the
 * seat, lands her. What hangs from her by a drag walks as her place carries
 * her (`withCarried`), so the wall test of a dragged creature reads its own
 * route, and one players cannot see stops where it must unseen. From
 * change format 64 they differ too where a dragged creature's walk could
 * not end where it went and it lands beside its holder (`settledDrag`): it
 * walks its walk and arrives on the spot it lands on.
 */
export function wayOf<T extends Pick<MovedToken, "route" | "trace" | "carried">>(m: T): T {
  return m.carried ? { ...m, route: m.carried.route, trace: m.carried.trace } : m;
}

/**
 * What a trap's cut op carries (traps.ts cutOp): the groups the trap step
 * stopped, by their named tokens, where it judged every walker's stand
 * (review FU45BR-OPUS-12), the walks in single file it keeps (review
 * FU45B-ASTRA-01), and from op version 38 the walks of their own of the
 * walkers every player sees beside them (review FU45B-ASTRA-10): each
 * creature's own walk to where the trap step had it at the stop, index by
 * index with its holder's cut walk. The cut op lands its holder full size
 * where the stop stands full, so the op alone would take them by their
 * places, on walks neither the server's wall check nor the trap step read,
 * to spots no stand test judged. Only the reducer makes a cut op, and a
 * symbol key never comes off the wire, so no client can send one.
 */
const TRAP_CUT: unique symbol = Symbol("trapCut");

/**
 * Walks a trap's cut keeps, by token id, each point at the height the trap
 * step had it at, and on a walk hex by hex how far along the cut lead's
 * walk it is reached (traps.ts cutAlong), so the cut op's walk is read at
 * its lead's moments as the uncut op's was (review HEXFILE-OPUS-1).
 */
type CutWalks = ReadonlyMap<string, readonly FilePoint[]>;

type TrapCut = { readonly [TRAP_CUT]?: { readonly stopped: ReadonlySet<string>; readonly file: CutWalks | null; readonly own: CutWalks | null } };

/** `op` as a trap's cut (`TRAP_CUT`): the groups it stopped, the walks in single file it keeps, and the other walks of their own. */
export function withTrapCut<T extends Op>(op: T, stopped: ReadonlySet<string>, file: CutWalks | null, own: CutWalks | null): T {
  return { ...op, [TRAP_CUT]: { stopped, file, own } };
}

/**
 * A trapdoor's drop (docs/design/design-v1-floors.md phase 4, 4.6), as the
 * reducer plans it: a climb's move, so what sits on the victim rides down
 * with it and what it drags stays, to the floor below, where no end leads.
 * Only the reducer makes one (reducer/floorLinks.ts dropThrough), and a
 * symbol key never comes off the wire, so no client can send one.
 */
const DROP: unique symbol = Symbol("drop");

type Dropped = { readonly [DROP]?: Pose };

/** A `token.climb` that lands its creature at `to`, a trapdoor's drop (`DROP`). */
export function withDrop<T extends OpOf<"token.climb">>(op: T, to: Pose): T {
  return { ...op, [DROP]: to };
}

/** A stopped group's part of a trap's cut (`TRAP_CUT`), and whom the trap step judged: each it stopped that every player sees. */
type GroupCut = { file?: CutWalks | undefined; own?: CutWalks | undefined; judged: (t: { id: string }) => boolean };

/** The op's envelope as the plan reads it: the version it was stored at, if any. */
type Versioned = { opVersion?: number };

function poseOf(token: Pick<Token, "sceneId" | "x" | "y" | "elevation">): Pose {
  return { sceneId: token.sceneId, x: token.x, y: token.y, elevation: token.elevation };
}

/** A named token's own move: where the op puts it, along which walk, how, and whether it ends squeezed. */
type Named = { token: Token; to: Pose; route: RoutePoint[]; trace: WalkTrace; how: MoveHow; squeezed?: true };

/** The tokens the op names and moves, with where it puts each. Ops that move nothing give none. */
function namedMoves(op: Op, before: RoomState, env: Versioned): Named[] {
  // Its walk off a holder on the ground as every walk of it reads it (attach.ts walkerFor), a straight leg its one piece.
  const walked = (token: Token, to: Pose, how: MoveHow, pieces: readonly (readonly [number, number, number, 0 | 1])[] = [[to.x, to.y, 0, 0]]): Named => {
    const trace = routeWalkers(before.buildChunks, walkerFor(before, token, seenIn(before, env), { opVersion: env.opVersion, to }), pieces, to.elevation);
    return { token, to, how, trace, route: trace.map(({ x, y, elevation }) => ({ x, y, elevation })) };
  };
  const straight = (token: Token, to: Pose, how: MoveHow): Named => walked(token, to, how);
  switch (op.t) {
    case "token.move": {
      const token = ownEntry(before.tokens, op.tokenId);
      if (!token) return [];
      const to: Pose = { sceneId: token.sceneId, x: op.x, y: op.y, elevation: op.elevation ?? token.elevation };
      const named = op.route && walksRoutes(env.opVersion) ? walked(token, to, "walk", op.route) : straight(token, to, op.teleport !== undefined ? "teleport" : "walk");
      return [op.squeeze ? { ...named, squeezed: true } : named];
    }
    case "token.moveMany":
      return op.moves.flatMap((m) => {
        const token = ownEntry(before.tokens, m.tokenId);
        return token ? [straight(token, { sceneId: token.sceneId, x: m.x, y: m.y, elevation: m.elevation ?? token.elevation }, "walk")] : [];
      });
    case "token.update": {
      const token = ownEntry(before.tokens, op.tokenId);
      const p = op.patch;
      if (!token || (p.x === undefined && p.y === undefined && p.elevation === undefined && p.sceneId === undefined && p.size === undefined && p.w === undefined && p.h === undefined)) return [];
      const to: Pose = { sceneId: p.sceneId ?? token.sceneId, x: p.x ?? token.x, y: p.y ?? token.y, elevation: p.elevation ?? token.elevation };
      const placed = p.x !== undefined || p.y !== undefined || p.size !== undefined || p.w !== undefined || p.h !== undefined;
      const named = straight(token, to, to.sceneId !== token.sceneId ? "scene" : placed ? "reshape" : "walk");
      // A change of height alone leaves a squeeze where it is (reducer/tokens.ts SQUEEZE_FIELDS).
      return [!placed && p.sceneId === undefined && token.squeeze === true ? { ...named, squeezed: true } : named];
    }
    case "token.attach": {
      // A drag leaves the creature where it stands. The rest step onto their seat, a walk.
      const token = ownEntry(before.tokens, op.tokenId);
      if (!token || !onHolder(op.kind) || !attaches(env.opVersion)) return [];
      // A seat is at its holder's elevation, whatever the op says (4.1).
      const elevation = ownEntry(before.tokens, op.to)?.elevation ?? op.elevation;
      return [straight(token, { sceneId: token.sceneId, x: op.x, y: op.y, elevation }, "walk")];
    }
    case "token.detach": {
      const token = ownEntry(before.tokens, op.tokenId);
      if (!token || op.x === undefined || op.y === undefined || !attaches(env.opVersion)) return [];
      return [straight(token, { sceneId: token.sceneId, x: op.x, y: op.y, elevation: op.elevation ?? token.elevation }, "walk")];
    }
    case "token.climb": {
      const token = ownEntry(before.tokens, op.tokenId);
      // A trapdoor's drop lands where the reducer put it, full size (docs/design/design-v1-floors.md phase 4, 4.6).
      const dropped = (op as Dropped)[DROP];
      if (dropped) return token ? [straight(token, dropped, "climb")] : [];
      // The same squares of the far floor, on the ground its end keeps (docs/design/design-v1-floors.md phase 2, 3), shifted where
      // the far end lies on other squares, and 5 ft over it for a flight through an opening (phase 4, 5, 8.2).
      const link = ownEntry(before.floorLinks, op.linkId);
      const far = link && ownEntry(before.floorLinks, link.pair);
      if (!token || !link || !far || link.sceneId !== token.sceneId) return [];
      const named = straight(token, { sceneId: link.to, ...landingOf(before, token, link, far) }, "climb");
      return [climbKeepsSqueeze(before, token, link, named.to, env.opVersion) ? { ...named, squeezed: true } : named];
    }
    default:
      return [];
  }
}

/**
 * Every token an op moves (contract 3.1): the tokens it names, where it
 * puts them, and since op version 14 what each carries, split by the
 * nearest named ancestor (moveGroups). Each carried token follows the walk
 * its own holder took, offset by its place, top down: what sits on its
 * holder takes the holder's change of elevation, and a dragged creature
 * keeps to its own ground behind a holder that walked on the ground, else
 * takes the holder's change but never sinks below the ground (5.1). Where
 * the holder's walk squeezes, what sits on it takes the seat the holder's
 * stand there gives it instead of its offset, from op version 29
 * (`squeezedSeats`, D-261029-52 on hexes, D-261029-53 on squares). A
 * teleport leaves what it drags, and a scene change takes everything.
 *
 * On squares, from op version 38, a walk that ends squeezed takes what it
 * drags in single file instead of by its place (`singleFile`), and seats
 * what sits on it on squeezed squares of its own (`endSeatsApart`). On
 * hexes, from op version 51, it takes the creatures of one hex it drags so,
 * and seats what sits on it on hexes of its own wherever it stands
 * squeezed.
 *
 * On a player's walk on a scene whose walls stop moves, a dragged creature
 * outside the public members stops where its own leg test stops it, and
 * what it carries stops with it (4.2): the public members' legs are the
 * permissions' to test, so no landing or refusal reads a hidden one. From
 * op version 38, on a move, it also stands only where no wall passes
 * through its box off its grid (`standsBack`).
 * Sorted by token id.
 */
/** Whether every player sees a token in this state, by the op's envelope. */
function seenIn(state: RoomState, env: Versioned): (t: { id: string }) => boolean {
  return (t) => {
    const token = ownEntry(state.tokens, t.id);
    return token !== undefined && inSightOfNonOwners(state, token, env);
  };
}

export function planMove(op: Op, before: RoomState, actor: Viewer, env: Versioned): MovedToken[] {
  const returns = walksThatReturn(env.opVersion);
  return planWalks(op, before, actor, env).filter((m) => takesAlong(m) || (returns && leftStart(m)) || m.letGo === true);
}

/** Whether the move writes a token of its plan: every token it names, and one it takes along that ends somewhere else. */
export function takesAlong(moved: MovedToken): boolean {
  return moved.carriedBy === undefined || !samePose(moved.from, moved.to);
}

/**
 * Whether a walk leaves where it starts on the way, by its route or by its
 * way as every reader reads it (`wayOf`), wherever it ends: from op
 * version 63 one that comes back there counts as a walk (migrate.ts
 * walksThatReturn), so a rider whose mount loops back, or whose dropped
 * seat is her own start, is read on the squares or hexes between.
 */
export function leftStart(moved: Pick<MovedToken, "route" | "carried">): boolean {
  const start = moved.route[0];
  if (!start) return false;
  const away = (p: RoutePoint) => p.x !== start.x || p.y !== start.y || p.elevation !== start.elevation;
  return moved.route.some(away) || (moved.carried?.route.some(away) ?? false);
}

/**
 * Which tokens of a plan (`planWalks`) the move walks, whatever their final
 * pose: each it writes (`takesAlong`), and from op version 38 each in
 * single file and each that links one to its lead, as what carries it
 * (review FU45B-ASTRA-07 and FU45B-ASTRA-08). A walk in the file that ends
 * where it started still walks its holder's line on the way, so the
 * walls, the reach, the trap step and a cut read it as any walk, and only
 * the writes skip it.
 */
export function walkedIn(plan: readonly MovedToken[], opVersion: number | undefined): (moved: MovedToken) => boolean {
  const returns = walksThatReturn(opVersion);
  const byId = new Map(plan.map((m) => [m.tokenId, m]));
  const chain = new Set<string>();
  for (const m of plan) {
    if (m.file !== true) continue;
    for (let at: MovedToken | undefined = m; at && !chain.has(at.tokenId); at = at.carriedBy !== undefined ? byId.get(at.carriedBy) : undefined) chain.add(at.tokenId);
  }
  return (moved) => takesAlong(moved) || chain.has(moved.tokenId) || (returns && leftStart(moved));
}

/**
 * `planMove` with the tokens a move takes along that end where they
 * started kept in: what judges where each ends reads them too, as the
 * permission rule's reach of a creature in single file does (review
 * FU45B-ASTRA-04), though the move writes none of them.
 */
export function planWalks(op: Op, before: RoomState, actor: Viewer, env: Versioned): MovedToken[] {
  const named = namedMoves(op, before, env);
  if (named.length === 0) return [];
  const seen = seenIn(before, env);
  const out: MovedToken[] = [];
  const names = new Set(named.map((n) => n.token.id));
  // An attach names its holder too, which stays where it stands (8.0): the step onto the seat takes along nothing at or above
  // it, even round a loop the new link closes through a link the player's check cannot see.
  if (op.t === "token.attach") names.add(op.to);
  const groups = attaches(env.opVersion) ? moveGroups(before.tokens, [...names]) : new Map<string, string[]>();
  // A hidden creature in tow takes the stand test where a move leaves it, as the permission rule judges one every player sees (D-261101-274).
  const stands = (op.t === "token.move" || op.t === "token.moveMany") && hiddenTowStands(env.opVersion);
  // On a trap's cut, one every player sees in a group the trap stopped stands where the trap step's stop judged it, as its walker:
  // no stand test moves it on. Every other group's walk ends as the op says, and is judged as any move is.
  const cut = (op as TrapCut)[TRAP_CUT];
  // Where a token sitting on the named one was dropped, which it sits on where the walk ends full size (`DroppedSeat`).
  const dropped = op.t === "token.move" && op.seat && seatsWhereDropped(env.opVersion) ? op.seat : undefined;
  for (const n of named) {
    out.push({ tokenId: n.token.id, from: poseOf(n.token), to: n.to, route: n.route, trace: n.trace, how: n.how, pass: seen(n.token) ? "public" : "private", ...(n.squeezed ? { squeezed: true as const } : {}) });
    const members = groups.get(n.token.id) ?? [];
    if (members.length <= 1) continue;
    const shown = new Set(publicMembers(before.tokens, n.token.id, seen, names));
    const stopped = cut?.stopped.has(n.token.id) === true ? { file: cut.file ?? undefined, own: cut.own ?? undefined, judged: seen } : undefined;
    out.push(...followGroup(before, out[out.length - 1]!, members, (id, holderId) => shown.has(id) && shown.has(holderId), (id) => seen({ id }), actor.role !== "dm", env, stands, stopped, dropped));
  }
  return out.sort((a, b) => compareText(a.tokenId, b.tokenId));
}

/**
 * How a group's members follow its lead's walk, top down (`follow`):
 * `members` the lead first, then what it takes along, each after its
 * holder, `isPublic` whether a member and its link to its holder are
 * every player's, and `seenToken` whether every player sees the member
 * itself, whatever its link. Where the walk lines them up in single file,
 * or seats its passengers apart, those are worked out for the group at
 * once, the public members before the rest, so no public place reads a
 * hidden one.
 * `cut` is the group's part of a trap's cut that stopped it (`GroupCut`),
 * and `dropped` the op's `seat` (`DroppedSeat`): a player's names only a
 * member every player sees on a link they see, so a seat naming a hidden
 * one is ignored as an unknown id is, and a rider dragging a creature the
 * actor sees keeps her own seat (review HEXOP-OPUS2-2).
 */
function followGroup(before: RoomState, lead: MovedToken, members: readonly string[], isPublic: (id: string, holderId: string) => boolean, seenToken: (id: string) => boolean, byPlayer: boolean, env: Versioned, stands = false, cut?: GroupCut, dropped?: DroppedSeat): MovedToken[] {
  const pub = (id: string) => {
    const link = ownEntry(before.tokens, id)?.attached;
    return link !== undefined && isPublic(id, link.to);
  };
  const file: ReadonlyMap<string, readonly FilePoint[]> | null = cut?.file ?? singleFile(before, lead, members.slice(1), pub, env);
  const scene = ownEntry(before.scenes, lead.from.sceneId);
  const g = scene ? sceneGrid(scene) : SQUARES;
  const apart = new Map<string, SeatsApart | null>();
  const seatsOn = (holder: MovedToken) => {
    let seats = apart.get(holder.tokenId);
    if (seats === undefined) apart.set(holder.tokenId, (seats = endSeatsApart(before, holder, members, pub, env)));
    return seats;
  };
  const out: MovedToken[] = [];
  const walked = new Map<string, MovedToken>([[lead.tokenId, lead]]);
  // Each walk as it followed, before a drag that cannot end there lands (`settledDrag`): what it drags follows that walk, and the
  // file's walks go index by index with these, so only where a drag arrives moves. What sits on it lands with it.
  const walks = new Map<string, MovedToken>([[lead.tokenId, lead]]);
  // Where a member follows its holder's walk, or null where its holder has not walked yet.
  const followOf = (id: string): MovedToken | null => {
    const member = ownEntry(before.tokens, id)!;
    const link = member.attached!;
    const holderMove = (onHolder(link.kind) ? walked : walks).get(link.to);
    if (!holderMove) return null;
    const own = file?.get(id);
    // Behind the nearest one up its chain in the file, through what carries it too, no further along than it where a wall stopped it
    // (review FU45B-ASTRA-03 and FU45B-ASTRA-05).
    let up: MovedToken | undefined = holderMove;
    while (up && !file?.has(up.tokenId) && up.carriedBy !== undefined) up = walks.get(up.carriedBy);
    const upOwn = up ? file?.get(up.tokenId) : undefined;
    // A trap's cut keeps each walk in the file where the trap step had it, behind its holder already, so no holder's walk in the
    // move, which the private pass may stop short, moves it on (review FU45B-ASTRA-12).
    const walk = own && up && upOwn && !cut ? behindStop(g, member, own, upOwn, up.route) : own;
    // A rider with a creature hanging from her by a drag the actor sees keeps the seat her place carries her to, as the device that
    // sends a seat keeps it (client movement/riderSeat.ts): what she drags walks by her place, and a seat across the mount would
    // take it onto the mount or across a wall the drop never read. One players cannot see never decides it (review HEXOP-OPUS2-2).
    const dragsSeen = () => carriedGroup(before.tokens, id).some((d) => d !== id && ownEntry(before.tokens, d)?.attached?.kind === "drag" && (!byPlayer || pub(d)));
    const seat = dropped?.tokenId === id && holderMove === lead && (!byPlayer || pub(id)) && !dragsSeen() ? dropped : undefined;
    const how: Following = { file: walk, kept: cut?.own?.get(id), seats: seatsOn, stands: stands && cut?.judged(member) !== true };
    return withCarried(follow(before, member, holderMove, pub(id), byPlayer, env, { ...how, ...(seat ? { seat } : {}) }), before, member, holderMove, lead, pub(id), seenToken(id), byPlayer, env, how);
  };
  const rest = members.slice(1);
  for (const [i, id] of rest.entries()) {
    const member = ownEntry(before.tokens, id)!;
    const followed = followOf(id);
    if (!followed) continue;
    walks.set(id, followed);
    // What a drag landing beside its holder keeps clear of: those the move has left, and where those still to follow would follow
    // to, each whose holder has walked.
    const others = () => [...walked.values(), ...rest.slice(i + 1).flatMap((o) => followOf(o) ?? [])];
    const moved = dragsEndClear(env.opVersion) ? settledDrag(before, member, followed, walked, env, others) : followed;
    walked.set(id, moved);
    out.push(moved);
  }
  return out;
}

/**
 * Where each creature the lead's walk drags along walks when it follows in
 * single file, on the lead's own walk that ends squeezed as the op says:
 * from op version 38 on squares (route.ts fileRoutes, D-261101-250), where
 * every dragged member of the group goes, and from op version 51 on hexes
 * (route.ts hexFileRoutes, D-261107-172), where those of one hex go as each
 * class of them decides (route.ts hexFileClasses, D-261107-252), and from
 * op version 62 hex by hex from the hex the lead starts on (migrate.ts
 * followsHexByHex), each holding its last hex to the lead's end from op
 * version 63 (migrate.ts fileEndsWithHolder) and going straight onto the
 * lead's start where the way by the one ahead ends out of a hex step of its
 * holder (migrate.ts fileGoesDirectWhereFar). The public ones go first.
 * Null where they follow by their places.
 */
function singleFile(before: RoomState, lead: MovedToken, members: readonly string[], pub: (id: string) => boolean, env: Versioned): Map<string, FilePoint[]> | null {
  if (lead.squeezed !== true || lead.how !== "walk" || lead.carriedBy !== undefined) return null;
  const scene = ownEntry(before.scenes, lead.from.sceneId);
  const standing = ownEntry(before.tokens, lead.tokenId);
  if (!scene || !standing) return null;
  const g = sceneGrid(scene);
  if (isHex(g) ? !followsInSingleFileOnHexes(env.opVersion) : !followsInSingleFile(env.opVersion)) return null;
  const dragged = members.map((id) => ownEntry(before.tokens, id)!).filter((t) => t.attached?.kind === "drag");
  if (dragged.length === 0) return null;
  const shown = dragged.filter((t) => pub(t.id));
  const rest = dragged.filter((t) => !pub(t.id));
  if (!isHex(g)) return fileRoutes(standing, lead.route, [shown, rest]);
  const classes = hexFileClasses(shown, rest);
  return classes[0].length > 0 || classes[1].length > 0 ? hexFileRoutes(g, standing, lead.route, classes, followsHexByHex(env.opVersion), fileEndsWithHolder(env.opVersion), fileGoesDirectWhereFar(env.opVersion)) : null;
}

/** Where each passenger of a holder sits apart from the others at point `i` of the holder's walk, by id, or null at a point where each takes its nearest alone. */
type SeatsApart = (i: number) => ReadonlyMap<string, Point> | null;

/**
 * Where what sits on `holder` sits apart from the others on it, the public
 * passengers first (attach.ts squeezedSeatsApart), on the holder's own
 * walk: from op version 38 on squares, where its walk ends squeezed, each
 * on a squeezed square of its own where there are enough (D-261101-251),
 * and from op version 51 on hexes, at every point where it stands
 * squeezed, the walk's end as the op says, each on a placement of its own
 * whose hexes are free (D-261107-173). Null where each takes its nearest
 * alone.
 */
function endSeatsApart(before: RoomState, holder: MovedToken, members: readonly string[], pub: (id: string) => boolean, env: Versioned): SeatsApart | null {
  if (holder.how !== "walk" || holder.carriedBy !== undefined) return null;
  const scene = ownEntry(before.scenes, holder.from.sceneId);
  const standing = ownEntry(before.tokens, holder.tokenId);
  if (!scene || !standing) return null;
  const g = sceneGrid(scene);
  if (isHex(g) ? !seatsApartOnHexes(env.opVersion) : !seatsApart(env.opVersion) || holder.squeezed !== true) return null;
  const seated = members.map((id) => ownEntry(before.tokens, id)!).filter((t) => t.attached?.to === holder.tokenId && onHolder(t.attached.kind));
  if (seated.length < 2) return null;
  const classes = [seated.filter((t) => pub(t.id)), seated.filter((t) => !pub(t.id))];
  const last = holder.route.length - 1;
  if (!isHex(g)) {
    const end = squeezedSeatsApart(g, standing, holder.route[last]!, classes, env.opVersion);
    return (i) => (i === last ? end : null);
  }
  // The build its op version reads, as `squeezedSeats` reads it: on hexes the lattice decides, so it changes nothing there today.
  const squeezedAt = walkSqueezes(storedBuild(before, env.opVersion), standing, holder.route, holder.trace, holder.squeezed === true, env.opVersion);
  const known = new Map<number, Map<string, Point>>();
  return (i) => {
    if (i === 0 || squeezedAt[i] !== true) return null;
    let seats = known.get(i);
    if (!seats) known.set(i, (seats = squeezedSeatsApart(g, standing, holder.route[i]!, classes, env.opVersion)));
    return seats;
  };
}

/**
 * A walk in single file (`own`) cut where its holder, whose own walk in the
 * file is `holderOwn`, stopped (`stoppedAtWalls`), as it walked `walked`:
 * the walks are index by index with the lead's, so the holder stopped a
 * share of the way along its piece, and this walk stops as far along its
 * own, on its own lattice, short rather than past it. Taken whole where
 * the holder walked its whole walk. On hexes the share counts hex steps,
 * the holder in the file being of one hex as the creature is. From op
 * version 62 each walk on hexes goes a point a hex (route.ts FileAlong),
 * each behind the one ahead of it by the hexes between their starts, so
 * the same index is as many hex steps along, short of the holder's. Such
 * walks differ in length, so each is read held at its end.
 */
function behindStop(g: Grid, member: MovingToken, mine: readonly FilePoint[], theirs: readonly FilePoint[], walked: readonly Point[]): readonly FilePoint[] {
  const m = walked.length - 1;
  if (m === 0) return mine.slice(0, 1);
  const own = held(mine, walked.length)!;
  const holderOwn = held(theirs, walked.length)!;
  const end = walked[m]!;
  if (m === holderOwn.length - 1 && end.x === holderOwn[m]!.x && end.y === holderOwn[m]!.y) return mine;
  if (isHex(g)) {
    const hexOf = (p: Point) => tokenRefHex(g, { ...member, x: p.x, y: p.y });
    const whole = hexDistance(g, hexOf(holderOwn[m - 1]!), hexOf(holderOwn[m]!));
    const share = whole === 0 ? 1 : hexDistance(g, hexOf(holderOwn[m - 1]!), hexOf(end)) / whole;
    const line = hexLine(g, hexOf(own[m - 1]!), hexOf(own[m]!));
    const k = Math.floor(share * (line.length - 1) + 1e-9);
    const at = k === 0 ? own[m - 1]! : k === line.length - 1 ? own[m]! : placedOnHex(g, member, line[k]!);
    return [...own.slice(0, m), at];
  }
  const reach = (a: Point, b: Point) => Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  const whole = reach(holderOwn[m - 1]!, holderOwn[m]!);
  const share = whole === 0 ? 1 : reach(holderOwn[m - 1]!, end) / whole;
  const from = own[m - 1]!;
  const to = own[m]!;
  let at: Point = from;
  for (const spot of legSpots({ ...member, x: from.x, y: from.y }, to)) if (reach(from, spot) <= share * reach(from, to) + 1e-9) at = spot;
  return [...own.slice(0, m), at];
}

/** A point of a walk in single file, at the height a trap's cut read it at where it carries one (`TRAP_CUT`), and how far along the lead's walk it is reached where it goes hex by hex. */
type FilePoint = AlongPoint & { elevation?: number };

/**
 * How a member follows: its single-file walk where it has one, else on a
 * trap's cut the walk of its own the trap step judged it on (`kept`), the
 * holder's squeezed seats apart, whether a hidden one takes the stand
 * test, and where it was dropped on its holder (`seat`).
 */
type Following = { file?: readonly FilePoint[] | undefined; kept?: readonly FilePoint[] | undefined; seats?: (holder: MovedToken) => SeatsApart | null; stands?: boolean; seat?: DroppedSeat };

/**
 * A `token.move`'s `seat` (LP40-HEX-SEAT, migrate.ts seatsWhereDropped): the
 * token sitting on the moved one that a drag pressed on it dropped, and the
 * stored place it was dropped at, on the square or hex under the finger. The
 * drag aims the moved token at a stand that holds that square or hex
 * (client drop.ts seatedStand), where its place alone would carry it to the
 * seat nearest that, a hex off the finger where one stand fits.
 */
type DroppedSeat = { tokenId: string; x: number; y: number };

function samePose(a: Pose, b: Pose): boolean {
  return a.sceneId === b.sceneId && a.x === b.x && a.y === b.y && a.elevation === b.elevation;
}

/**
 * How a carried token follows its holder's actual walk, or null when it
 * stays (a dragged creature a teleport leaves). On a player's walk
 * (`byPlayer`) a dragged creature outside the public members stops at walls.
 */
function follow(before: RoomState, member: Token, holder: MovedToken, isPublic: boolean, byPlayer: boolean, env: Versioned, how: Following = {}): MovedToken | null {
  const kind = member.attached!.kind;
  const from = poseOf(member);
  const pass = isPublic ? "public" : "private";
  const ox = member.x - holder.from.x;
  const oy = member.y - holder.from.y;
  // A climb takes what sits on it up or down with it and lets go of what it drags, as a teleport does (docs/design/design-v1-floors.md phase 2, 3).
  if ((holder.how === "teleport" || holder.how === "climb") && !onHolder(kind)) return null;
  // In single file, or on a trap's cut where the trap step judged it, its own walk, whatever its link (review FU45B-ASTRA-11), held
  // at its end past it: a walk hex by hex (route.ts FileAlong) may have fewer points than a holder's that goes so too.
  const own = held(how.file ?? how.kept, holder.route.length);
  // Its holder's walk, held at its last point where the private pass stopped it short, so a walk of its own runs to its end: the
  // landing of one players see never reads the walls that stopped a holder they cannot see (review FU45B-ASTRA-12).
  const along = held(holder.route, own?.length ?? 0)!;
  // How far along the lead's walk each point is reached, where a walk of its own or its holder's goes hex by hex.
  const reached = own?.some((p) => p.along) ? alongOf(own) : holder.along ? held(holder.along, along.length) : undefined;
  if (holder.how === "scene" || onHolder(kind)) {
    // What sits on its holder keeps its height above it at every point, and a scene change takes all by the holder's change. On a
    // cut it lands where the stop judged it, and a holder players cannot see stops where that seat holds (traps.ts seatingWalk).
    const oz = member.elevation - holder.from.elevation;
    const apart = onHolder(kind) ? how.seats?.(holder) : null;
    const seats = onHolder(kind) ? squeezedSeats(before, member, holder, env, apart ? (i) => apart(i)?.get(member.id) : undefined) : null;
    const route = along.map((p, i) => {
      const kept = i > 0 ? own?.[i] : undefined;
      return kept ? { x: kept.x, y: kept.y, elevation: kept.elevation ?? p.elevation + oz } : { ...(seats?.[i] ?? { x: p.x + ox, y: p.y + oy }), elevation: p.elevation + oz };
    });
    const seat = how.seat ? droppedSeat(before, member, holder, how.seat) : null;
    const carried = seat ? { route: route.slice(), trace: followerTrace(member, route.slice()) } : null;
    if (seat) route[route.length - 1] = { ...seat, elevation: route[route.length - 1]!.elevation };
    if (!onHolder(kind) && floorChange(before, member, holder, env)) route[route.length - 1] = draggedOntoFloor(before.buildChunks, member, route[route.length - 1]!, holder.to.sceneId);
    const last = route[route.length - 1]!;
    return { tokenId: member.id, from, to: { sceneId: holder.to.sceneId, ...last }, route, trace: followerTrace(member, route), how: holder.how, carriedBy: holder.tokenId, pass, ...(reached ? { along: reached } : {}), ...(carried ? { carried } : {}) };
  }
  const elevationAt = draggedHeight(before, member, holder);
  // The holder where each point is reached: at the same index, or on a walk hex by hex where the lead's walk is as far along, and
  // where the walk ends as the holder ends it, since what it drags takes its holder's change all the way.
  const final = along.length - 1;
  const holderAt = reached && own?.some((p) => p.along) ? along.map((p, i) => (i === final ? p : { ...p, elevation: heightAlong(holder, reached[i]!) })) : along;
  let route: RoutePoint[] = [{ x: member.x, y: member.y, elevation: member.elevation }];
  // Its own walk where it has one, else the holder's offset by its place.
  for (const [i, p] of holderAt.entries()) {
    if (i === 0) continue;
    const at = own?.[i] ?? { x: p.x + ox, y: p.y + oy };
    // On a trap's cut, at the height the trap step had it, which a creature that has not moved yet keeps (review FU45B-ASTRA-06).
    route.push({ x: at.x, y: at.y, elevation: own?.[i]?.elevation ?? elevationAt(at.x, at.y, p.elevation) });
  }
  if (!isPublic && byPlayer && holder.how === "walk") route = stoppedAtWalls(before, member, route, holderAt, elevationAt, env, how.stands === true);
  const last = route[route.length - 1]!;
  return {
    tokenId: member.id,
    from,
    to: { sceneId: member.sceneId, ...last },
    route,
    trace: followerTrace(member, route),
    how: holder.how,
    carriedBy: holder.tokenId,
    pass,
    ...(how.file ? { file: true as const } : {}),
    ...(reached ? { along: reached.slice(0, route.length) } : {}),
  };
}

/**
 * A dragged creature's height standing at `x`, `y` with its holder at
 * `holderElevation` (`follow`, docs/design/design-v1-attach.md 5.1): its own
 * ground, under its own footprint as it walks (route.ts followerTrace),
 * behind a holder whose walk starts on the ground, as a holder walking off
 * its own mount walks once clear of it (attach.ts walkerFor), else the
 * holder's change of elevation, never below the ground there.
 */
function draggedHeight(before: RoomState, member: Token, holder: Pick<MovedToken, "trace" | "from">): (x: number, y: number, holderElevation: number) => number {
  const chunks = before.buildChunks;
  const grounded = footing(chunks, holder.trace[0]!) === "ground";
  const self = followerTrace(member, [poseOf(member)])[0]!;
  return (x, y, holderElevation) => {
    const ground = groundUnder(chunks, self, { x, y });
    return grounded ? ground : Math.max(member.elevation + (holderElevation - holder.from.elevation), ground);
  };
}

/**
 * The height a dragged creature takes at a spot of `sceneId` its move
 * leaves it on, given its holder's height there: on its own scene by the
 * drag's rule (`draggedHeight`), and where its holder took it to another
 * floor or scene as it follows there (`follow`), on the ground under its own
 * space on another floor where it stood on its ground, else its height over
 * its holder, never below that ground (`draggedOntoFloor`), and on another
 * scene by its holder's change of height alone (review FLR4INT-ASTRA-04).
 */
function landingHeight(before: RoomState, member: Token, holder: Pick<MovedToken, "trace" | "from">, sceneId: string, env: Versioned): (x: number, y: number, holderElevation: number) => number {
  if (sceneId === member.sceneId) return draggedHeight(before, member, holder);
  const over = (holderElevation: number) => member.elevation + (holderElevation - holder.from.elevation);
  if (!floorsOps(env.opVersion) || !sameScene(before, member.sceneId, sceneId)) return (_x, _y, holderElevation) => over(holderElevation);
  return (x, y, holderElevation) => draggedOntoFloor(before.buildChunks, member, { x, y, elevation: over(holderElevation) }, sceneId).elevation;
}

/**
 * `moved`, a member of a group, where its holder's dropped seat moved only
 * the end of the holder's walk (MovedToken `carried`): what rides on the
 * holder takes the seat with it on arriving, its walk as the holder's place
 * carries it kept as its own `carried`. What the holder drags walks as its
 * place carries it, the same follow of the holder's carried walk, so one
 * players cannot see stops where that walk meets a wall, unseen (review
 * HEXOP-ASTRA-3), and arrives beside her seat (`besideSeat`). A drag is no
 * seat, so the seat never moves it onto the mount. A drag the actor sees
 * keeps her own seat (`followGroup`), so on a player's move only one on a
 * link players cannot see gets here: one players cannot see itself arrives
 * beside her seat, and one they see, as a goblin a hidden owl on her drags,
 * ends where her place carries it (`shown`, review HEXOP-OPUS4-2).
 */
function withCarried(moved: MovedToken | null, before: RoomState, member: Token, holder: MovedToken, lead: MovedToken, isPublic: boolean, shown: boolean, byPlayer: boolean, env: Versioned, how: Following): MovedToken | null {
  if (!holder.carried) return moved;
  const end = holder.carried.route[holder.carried.route.length - 1]!;
  const was = follow(before, member, { ...holder, route: holder.carried.route, trace: holder.carried.trace, to: { ...holder.to, x: end.x, y: end.y, elevation: end.elevation } }, isPublic, byPlayer, env, how);
  const kind = member.attached?.kind;
  // One every player sees, dragged on a link they cannot see (by a hidden owl on her), ends where her place carries it, as with no
  // seat, so its landing never tells where the hidden one sits (review HEXOP-OPUS4-2).
  if (kind === undefined || !onHolder(kind)) return was && !shown ? besideSeat(before, member, was, holder, lead, env) : was;
  if (!moved || !was) return moved;
  const same = was.route.length === moved.route.length && was.route.every((p, i) => p.x === moved.route[i]!.x && p.y === moved.route[i]!.y && p.elevation === moved.route[i]!.elevation);
  return same ? moved : { ...moved, carried: { route: was.route, trace: was.trace } };
}

/**
 * A holder up a dragged creature's chain as the move leaves it
 * (`dragEnd`): its walk, where it ends, and whether it stands squeezed
 * there, which only the named token's own move leaves it.
 */
export type HolderEnd = { move: Pick<MovedToken, "tokenId" | "from" | "trace">; at: Pose; squeezed: boolean };

/** Where a dragged creature ends instead of its walk's end (`dragEnd`), whether its holder lets go of it there, and whether no spot holds at all (`stayed`). */
export type DragEnd = RoutePoint & { letGo: boolean; stayed: boolean };

/**
 * Where a creature a move drags along ends, from change format 64
 * (D-261120-006, migrate.ts dragsEndClear), or null where its walk's end
 * holds. One rule for every place its end is set: by its place, in single
 * file, beside a dropped seat, on another floor, and where a trap's stop
 * leaves it (traps.ts), so the trap step reads it where the move puts it.
 *
 * An end holds where its whole footprint lies inside the scene, on its own
 * squares or hexes (a stand of its size, or of the size one smaller where
 * it can squeeze, as a route's stops are), and off what its holder and each
 * holder up its chain stand on there (`chain`, its direct holder first).
 * By its place a walk can end past the scene's edge where its holder walks
 * up to it (HEXOP-EDGE-1), half a square or a hex corner off its grid
 * where its holder comes out of a squeeze (LP45-DRAG-1), or on its rider's
 * hex inside the mount (LP45-DRAG-2). Then it takes the nearest full-size
 * stand that holds, in its holder's reach, at the height a drag takes it to
 * there, a step from its end through no wall or ledge and standing clear,
 * as besideSeat finds one, off where the move leaves the others it takes
 * along that it reads (`others`). With none in reach its holder lets go of
 * it on the nearest that holds out of reach. Where its holder is itself a
 * drag that landed off its own walk's end (`keepInReach`), an end out of
 * its reach there moves the same way, so what a drag drags comes along
 * where the drag lands. With
 * none at all its holder lets go of it at the last spot of its walk that
 * holds (`lastHolding`), or where its walk ends where none does, and where
 * it stood on a change of floor or scene, which walks nothing. Its way
 * (`wayOf`) stays the walk its place or the file gives it, so a wall on it
 * still refuses a player's move as before, and only where it arrives moves.
 *
 * One every player sees is judged by the holders every player sees alone,
 * so where it ends never tells where a hidden holder stands, and one they
 * see on a link they cannot see ends where its place carries it, as beside
 * a dropped seat (review HEXOP-OPUS4-2).
 * The owner's move and the DM's take one rule, and canApply reads the plan,
 * so it judges the move as the reducer makes it.
 */
export function dragEnd(before: RoomState, member: Token, end: RoutePoint, sceneId: string, chain: readonly HolderEnd[], env: Versioned, keepInReach = false, others: () => readonly MovedToken[] = () => []): DragEnd | null {
  const scene = ownEntry(before.scenes, sceneId);
  const direct = chain[0];
  if (!scene || !direct || member.attached?.kind !== "drag") return null;
  const g = sceneGrid(scene);
  const seen = seenIn(before, env);
  const reads = seen(member) ? (id: string) => seen({ id }) : () => true;
  // One every player sees on a link they cannot see ends where its place carries it, as beside a dropped seat (review HEXOP-OPUS4-2):
  // where it would land instead turns on walls and stands round a holder they cannot see.
  if (!reads(direct.move.tokenId)) return null;
  const stands: PlacedToken[] = chain.flatMap((h) => {
    const token = ownEntry(before.tokens, h.move.tokenId);
    if (!token || !reads(token.id)) return [];
    const { squeeze: _squeeze, ...full } = token;
    return [{ ...full, x: h.at.x, y: h.at.y, ...(h.squeezed ? { squeeze: true as const } : {}) }];
  });
  const { squeeze: _own, ...self } = member;
  const holds = (p: Point): boolean => {
    const stand = standOf(g, self, p);
    return stand !== null && stand.cells.every((c) => cellInScene(g, scene.bounds, c)) && stands.every((h) => !sharesCell(g, stand.cells, h));
  };
  const settings = before.meta.settings;
  const holder = ownEntry(before.tokens, direct.move.tokenId);
  if (!holder) return null;
  const reachOf = { ...holder, x: direct.at.x, y: direct.at.y, elevation: direct.at.elevation, sceneId };
  if (holds(end) && (!keepInReach || linkHolds(g, settings, "drag", { ...self, sceneId, x: end.x, y: end.y, elevation: end.elevation }, reachOf))) return null;
  const height = landingHeight(before, member, direct.move, sceneId, env);
  const at = (p: Point) => ({ ...self, sceneId, x: p.x, y: p.y, elevation: height(p.x, p.y, direct.at.elevation) });
  const build = storedBuild(before, env.opVersion);
  // A step from its end there, as it walks, through no wall or ledge, standing clear, on the floor or scene it ends on.
  const from = followerTrace({ ...member, sceneId }, [end])[0]!;
  const steps = (p: Point): boolean => movementRules.legBlocker(build, from, { x: p.x, y: p.y, elevation: at(p).elevation, squeeze: false }) === null && !offGridWallThrough(build, walkEnd(build, from, p));
  // Clear too of where the move leaves the others it takes along that it reads, so it never moves onto one of them. One every player
  // sees reads only those whose walks are every player's (MovedToken `pass`).
  const taken: PlacedToken[] = others().flatMap((m) => {
    const token = ownEntry(before.tokens, m.tokenId);
    if (!token || !reads(token.id) || (seen(member) && m.pass !== "public") || m.to.sceneId !== sceneId) return [];
    const { squeeze: _squeeze, ...full } = token;
    return [{ ...full, x: m.to.x, y: m.to.y }];
  });
  const clear = (p: Point) => {
    const stand = standOf(g, self, p);
    return stand !== null && taken.every((o) => !sharesCell(g, stand.cells, o));
  };
  const near = spotsNear(g, self, reachOf, settings.feetPerCell)
    .filter((p) => holds(p) && clear(p) && steps(p))
    .sort((a, b) => (a.x - end.x) ** 2 + (a.y - end.y) ** 2 - ((b.x - end.x) ** 2 + (b.y - end.y) ** 2) || a.y - b.y || a.x - b.x);
  const inReach = near.find((p) => linkHolds(g, settings, "drag", at(p), reachOf));
  const best = inReach ?? near[0];
  if (best) return { x: best.x, y: best.y, elevation: at(best).elevation, letGo: inReach === undefined, stayed: false };
  return { ...end, letGo: true, stayed: true };
}

/**
 * `moved`, a dragged member of a group, where it ends (`dragEnd`), each
 * holder up its chain as the move leaves it (`walked`). Where it ends off
 * its walk's end it walks that walk as its place or the file carries it
 * and arrives on the spot, as beside a dropped seat (MovedToken
 * `carried`): every reader of its way reads the walk the permission rule
 * and the device's drop judge, and only where it arrives moves.
 */
function settledDrag(before: RoomState, member: Token, moved: MovedToken, walked: ReadonlyMap<string, MovedToken>, env: Versioned, others: () => readonly MovedToken[]): MovedToken {
  if (member.attached?.kind !== "drag") return moved;
  const chain: HolderEnd[] = [];
  for (let at = walked.get(member.attached.to); at && chain.length <= walked.size; at = at.carriedBy !== undefined ? walked.get(at.carriedBy) : undefined) chain.push({ move: at, at: at.to, squeezed: at.squeezed === true });
  const n = moved.route.length;
  // A holder that is itself a drag that landed off its own walk's end takes what it drags along there. Beside a rider a dropped seat
  // moved, besideSeat already sets down what she drags, and keeps one a wall stopped unseen where it stopped.
  const direct = walked.get(member.attached.to);
  const way = direct ? wayOf(direct).route : [];
  const wayEnd = way[way.length - 1];
  const arrivedOff = direct !== undefined && wayEnd !== undefined && ownEntry(before.tokens, direct.tokenId)?.attached?.kind === "drag" && (wayEnd.x !== direct.to.x || wayEnd.y !== direct.to.y);
  const clearOf = () => others().filter((m) => m.tokenId !== member.id && !chain.some((h) => h.move.tokenId === m.tokenId));
  const settled = dragEnd(before, member, moved.route[n - 1]!, moved.to.sceneId, chain, env, arrivedOff, clearOf);
  if (!settled) return moved;
  const { letGo, stayed, ...found } = settled;
  // With no spot that holds beside its end, its holder lets go of it at the last spot of its walk that does (`lastHolding`).
  const back = stayed && moved.how !== "scene" ? lastHolding(before, member, moved, chain, env) : null;
  if (stayed && moved.how !== "scene" && !back) return { ...moved, letGo: true };
  const landed = back ?? found;
  if (stayed && moved.how === "scene") {
    const route = [moved.route[0]!];
    const { carried: _carried, ...rest } = moved;
    return { ...rest, to: poseOf(member), route, trace: followerTrace(member, route), letGo: true, ...(moved.along ? { along: moved.along.slice(0, 1) } : {}) };
  }
  // One that walked nothing stands where it stood until the move ends, its way a walk of no length, and then arrives on the spot.
  if (n < 2) {
    const route = [moved.route[0]!, landed];
    const still = [moved.route[0]!, moved.route[0]!];
    return {
      ...moved,
      to: { ...moved.to, ...landed },
      route,
      trace: followerTrace(member, route),
      carried: { route: still, trace: followerTrace(member, still) },
      ...(letGo ? { letGo: true as const } : {}),
      ...(moved.along ? { along: held(moved.along, 2)! } : {}),
    };
  }
  const route = [...moved.route.slice(0, -1), landed];
  return {
    ...moved,
    to: { ...moved.to, ...landed },
    route,
    trace: followerTrace(member, route),
    carried: moved.carried ?? { route: moved.route, trace: moved.trace },
    ...(letGo ? { letGo: true as const } : {}),
    ...(moved.along ? { along: held(moved.along, route.length)!.slice(0, route.length) } : {}),
  };
}

/**
 * The last spot of a dragged creature's walk whose end holds (`dragEnd`),
 * back from its end along each leg's spots as a walk steps them
 * (movement.ts legSpots, on hexes the hexes of its line), at the height a
 * drag takes it to there, or null where none does, its start included.
 */
function lastHolding(before: RoomState, member: Token, moved: MovedToken, chain: readonly HolderEnd[], env: Versioned): RoutePoint | null {
  const scene = ownEntry(before.scenes, moved.to.sceneId);
  if (!scene) return null;
  const g = sceneGrid(scene);
  const height = draggedHeight(before, member, chain[0]!.move);
  const route = moved.route;
  const holdsAt = (p: Point) => dragEnd(before, member, { x: p.x, y: p.y, elevation: 0 }, moved.to.sceneId, chain, env) === null;
  for (let k = route.length - 1; k >= 1; k--) {
    const a = route[k - 1]!;
    const b = route[k]!;
    const spots = isHex(g) ? hexLine(g, tokenRefHex(g, { ...member, x: a.x, y: a.y }), tokenRefHex(g, { ...member, x: b.x, y: b.y })).map((h, i, line) => (i === 0 ? a : i === line.length - 1 ? b : placedOnHex(g, member, h))) : legSpots({ ...member, x: a.x, y: a.y }, b);
    for (let i = spots.length - 2; i >= 0; i--) {
      const p = spots[i]!;
      if (holdsAt(p)) return i === 0 ? a : { x: p.x, y: p.y, elevation: height(p.x, p.y, (chain[0]!.at).elevation) };
    }
  }
  return null;
}

/** The cells a creature's stand at a stored position takes, or null off its own grid: of its size, or squeezed one size smaller where it can squeeze, as a route's stops stand (route.ts routeLattice, movement.ts onSqueezedLattice). */
function standOf(g: Grid, self: PlacedToken, p: Point): { cells: readonly (Hex | Rect)[] } | null {
  const there = { ...self, x: p.x, y: p.y };
  if (isHex(g)) {
    const stand = hexStandAt(g, there, p, onSqueezedLattice(g, there, p));
    const placed = hexStandPlace(g, there, stand);
    return Math.abs(placed.x - p.x) < 1e-6 && Math.abs(placed.y - p.y) < 1e-6 ? { cells: hexStandHexes(g, stand) } : null;
  }
  const on = (v: number, step: number) => Math.abs(v / step - Math.round(v / step)) < 1e-9;
  const step = routeLattice(there);
  if (!on(p.x, step) || !on(p.y, step)) return null;
  // Off its full grid it stands squeezed, as a creature that squeezes may, sides apart along a corridor's middle.
  const full = on(p.x, snapStep(there)) && on(p.y, snapStep(there));
  return { cells: [footprintRect(g, full ? there : { ...there, squeeze: true })] };
}

function cellInScene(g: Grid, bounds: { w: number; h: number }, c: Hex | Rect): boolean {
  if ("col" in c) return hexInScene(g as HexGrid, bounds, c);
  return c.x >= -1e-9 && c.y >= -1e-9 && c.x + c.w <= bounds.w + 1e-9 && c.y + c.h <= bounds.h + 1e-9;
}

/** Whether a stand's cells share a square or hex with what a holder stands on: its squeezed ones while it squeezes. */
function sharesCell(g: Grid, cells: readonly (Hex | Rect)[], holder: PlacedToken): boolean {
  if (isHex(g)) {
    const taken = new Set(occupiedHexes(g, holder).map(hexKey));
    return cells.some((c) => "col" in c && taken.has(hexKey(c)));
  }
  const b = footprintRect(g, holder);
  return cells.some((c) => !("col" in c) && c.x < b.x + b.w - 1e-9 && b.x < c.x + c.w - 1e-9 && c.y < b.y + b.h - 1e-9 && b.y < c.y + c.h - 1e-9);
}

/**
 * Every full-size stand on its own grid that can lie in a drag's reach of
 * `around`, whatever the sizes, as besideSeat bounds them: on hexes the
 * rings of hexes out to two footprints and the reach and one more, at its
 * own size's anchors, and on squares its box within the reach of the
 * other's, a cell more either way, on its own size's lattice. A creature a
 * move takes along is stored full size, so a squeezed stand would land it
 * off its grid (LP45-DRAG-1).
 */
function spotsNear(g: Grid, self: PlacedToken, around: PlacedToken, feetPerCell: number): Point[] {
  const reach = attachReachFt(feetPerCell) / feetPerCell;
  const spots: Point[] = [];
  if (isHex(g)) {
    const rings = 2 + 2 + Math.ceil(reach) + 1;
    let ring = [tokenRefHex(g, around)];
    const seen = new Set(ring.map(hexKey));
    const add = (h: Hex) => spots.push(placedOnHex(g, self, h));
    add(ring[0]!);
    for (let d = 0; d < rings; d++) {
      const next = ring.flatMap((h) => hexNeighbors(g, h)).filter((h) => !seen.has(hexKey(h)) && seen.add(hexKey(h)) !== undefined);
      next.forEach(add);
      ring = next;
    }
    return spots;
  }
  const step = snapStep(self);
  const size = footprintSize(self);
  const box = fullRect(g, around);
  const first = (v: number) => Math.floor(v / step) * step;
  for (let y = first(box.y - size.h - reach - 1); y <= box.y + box.h + reach + 1; y += step) {
    for (let x = first(box.x - size.w - reach - 1); x <= box.x + box.w + reach + 1; x += step) spots.push({ x, y });
  }
  return spots;
}

/**
 * Where a creature players cannot see that a seated rider drags arrives
 * (reviews HEXOP-OPUS2-2, HEXOP-ASTRA-4, HEXOP-OPUS4-1, HEXOP-ASTRA-6): off
 * the mount and in her reach where she sits. Its walk as her place carries
 * her (`was`) ends beside her own seat, which the dropped seat may leave
 * squares or hexes off, so where that walk went all the way it takes, of
 * every spot that can be in her reach whatever the sizes, the one nearest
 * its end that keeps its whole footprint inside the scene, off the mount's
 * stand and in her reach there, at the height a drag takes it to there, a
 * step from that end through no wall or ledge, standing clear, and its
 * walk holds to there at its end. Stopped short, or
 * with no such spot, it ends where its walk does, as one its holder leaves
 * behind, and lets go there out of reach (reducer/attach.ts linkPass). The
 * walls are those its op version reads (`storedBuild`), as the private pass
 * reads them (`stoppedAtWalls`). Only one players cannot see gets here
 * (`withCarried`), so no player reads it.
 */
function besideSeat(before: RoomState, member: Token, was: MovedToken, holder: MovedToken, lead: MovedToken, env: Versioned): MovedToken {
  const scene = ownEntry(before.scenes, was.to.sceneId);
  const rider = ownEntry(before.tokens, holder.tokenId);
  const walker = ownEntry(before.tokens, lead.tokenId);
  if (!scene || !rider || !walker || !holder.carried || was.route.length !== holder.route.length) return was;
  const g = sceneGrid(scene);
  const settings = before.meta.settings;
  const end = was.route[was.route.length - 1]!;
  const seat = holder.route[holder.route.length - 1]!;
  const own = holder.carried.route[holder.carried.route.length - 1]!;
  // Its walk went all the way where it ends at its place beside her own seat: a wall the private pass stopped it at holds it there.
  if (Math.abs(end.x - (own.x + member.x - holder.from.x)) > 1e-9 || Math.abs(end.y - (own.y + member.y - holder.from.y)) > 1e-9) return was;
  const build = storedBuild(before, env.opVersion);
  const { squeeze: _seated, ...sat } = rider;
  const there = { ...sat, x: seat.x, y: seat.y, elevation: seat.elevation };
  const { squeeze: _squeeze, ...full } = walker;
  const mount = { ...full, x: lead.to.x, y: lead.to.y };
  const { squeeze: _goblin, ...self } = member;
  // At the height a drag takes it to there (review HEXOP-OPUS4C-2): on a rise's top or a pit's floor, never inside the ground.
  const height = draggedHeight(before, member, holder);
  const at = (p: Point) => ({ ...self, x: p.x, y: p.y, elevation: height(p.x, p.y, seat.elevation) });
  const from = was.trace[was.trace.length - 1]!;
  // One test of a spot: its whole footprint inside the scene, in her reach, off the mount, and a step there from the walk's end at
  // that height through no wall or ledge, standing clear (reviews HEXOP-ASTRA-4, HEXOP-OPUS4C-2).
  const fits = (p: Point): boolean => {
    const placed = at(p);
    if (!footprintInScene(g, scene.bounds, placed) || !linkHolds(g, settings, "drag", placed, there) || overlaps(g, placed, mount)) return false;
    return movementRules.legBlocker(build, from, { x: p.x, y: p.y, elevation: placed.elevation, squeeze: false }) === null && !offGridWallThrough(build, walkEnd(build, from, p));
  };
  if (fits(end)) return was;
  // Every spot in her reach, bounded as attach.ts getOffSpot bounds a place to get off: by both footprints and the reach.
  const spots: Point[] = [];
  const reach = attachReachFt(settings.feetPerCell) / settings.feetPerCell;
  if (isHex(g)) {
    // A footprint reaches at most two hexes from its reference hex, so a hex of it in her reach lies within both reaches, the
    // reach in hexes and one more, of her seat's.
    const rings = 2 + 2 + Math.ceil(reach) + 1;
    let ring = [tokenRefHex(g, there)];
    const seen = new Set(ring.map(hexKey));
    for (let d = 0; d < rings; d++) {
      const next = ring.flatMap((h) => hexNeighbors(g, h)).filter((n) => !seen.has(hexKey(n)) && seen.add(hexKey(n)) !== undefined);
      for (const h of next) spots.push(placedOnHex(g, self, h));
      ring = next;
    }
  } else {
    // Its box within the reach of hers, one more cell either way for the snap, on the grid it snaps to.
    const step = snapStep(self);
    const size = footprintSize(self);
    const box = fullRect(g, there);
    const first = (v: number) => Math.floor(v / step) * step;
    for (let y = first(box.y - size.h - reach - 1); y <= box.y + box.h + reach + 1; y += step) {
      for (let x = first(box.x - size.w - reach - 1); x <= box.x + box.w + reach + 1; x += step) spots.push({ x, y });
    }
  }
  const best = spots
    .filter(fits)
    .sort((a, b) => (a.x - end.x) ** 2 + (a.y - end.y) ** 2 - ((b.x - end.x) ** 2 + (b.y - end.y) ** 2) || a.y - b.y || a.x - b.x)[0];
  if (!best) return was;
  const landed = { x: best.x, y: best.y, elevation: at(best).elevation };
  const route = [...was.route.slice(0, -1), landed];
  return { ...was, to: { ...was.to, ...landed }, route, trace: followerTrace(member, route), carried: { route: was.route, trace: was.trace } };
}

/**
 * Where a token sitting on the walker sits where the walk ends, dropped at
 * `seat` (`DroppedSeat`), or null where its own seat stands: only on a walk
 * that ends full size, since a squeeze seats what sits on the walker apart
 * (`endSeatsApart`), and only where the dropped place is itself a seat of
 * the walker's stand there (attach.ts seatSpot: on hexes an anchor of its
 * size on the stand's hexes, on squares its box inside the stand on its own
 * grid). It reads that token, the walker and the op alone, so who else sits
 * on the walker never moves it.
 */
function droppedSeat(before: RoomState, member: Token, holder: MovedToken, seat: DroppedSeat): Point | null {
  if (holder.how !== "walk" || holder.squeezed === true || holder.carriedBy !== undefined || holder.route.length < 2) return null;
  const scene = ownEntry(before.scenes, holder.from.sceneId);
  const standing = ownEntry(before.tokens, holder.tokenId);
  if (!scene || !standing) return null;
  const { squeeze: _squeeze, ...full } = standing;
  const end = holder.route[holder.route.length - 1]!;
  const { squeeze: _own, ...seated } = member;
  const spot = seatSpot(sceneGrid(scene), { ...seated, x: seat.x, y: seat.y }, { ...full, x: end.x, y: end.y });
  return spot && Math.abs(spot.x - seat.x) < 1e-9 && Math.abs(spot.y - seat.y) < 1e-9 ? { x: seat.x, y: seat.y } : null;
}

/** How far along the lead's walk each point of a walk hex by hex is reached, a point a stop put off its own points taking the one before. */
function alongOf(walk: readonly FilePoint[]): FileAlong[] {
  const out: FileAlong[] = [];
  for (const p of walk) out.push(p.along ?? out[out.length - 1] ?? [0, 0, 1]);
  return out;
}

/** `walk` held at its last point up to `length` points, or as it is where it has as many. */
function held<T>(walk: readonly T[] | undefined, length: number): readonly T[] | undefined {
  if (!walk || walk.length >= length) return walk;
  return [...walk, ...Array.from({ length: length - walk.length }, () => walk[walk.length - 1]!)];
}

/**
 * A holder's height where its group's lead's walk is `at` (route.ts
 * FileAlong): between the ends of the leg it is on then (route.ts
 * walkAt), on a walk of its own hex by hex by how far the lead has gone
 * between the moments it reaches them, else between the points of the
 * lead's piece by its share, as a walk's spots rise between them. The
 * device reads a holder up the chain so (route.ts fileHeightsAlong), so a
 * rat a dragged goblin drags comes down with them on the server as on the
 * device (review HEXFILE-OPUS-8).
 */
function heightAlong(holder: MovedToken, at: FileAlong): number {
  return walkAt(holder, at).elevation;
}

/** A holder's move to another floor of the member's scene, by an op of the floors' version (migrate.ts floorsOps). */
function floorChange(before: RoomState, member: Token, holder: MovedToken, env: Versioned): boolean {
  return holder.how === "scene" && floorsOps(env.opVersion) && sameScene(before, member.sceneId, holder.to.sceneId) && member.sceneId !== holder.to.sceneId;
}

/**
 * Where a dragged creature lands when its holder moves to another floor
 * (docs/design/design-v1-floors.md 7.4, FLRBUILD-ASTRA-08): one that stood on
 * its ground lands on the ground under its own full space there, since the
 * floors' ground differs square by square, and one in the air keeps its
 * height over its holder, never below the ground there. What sits on its
 * holder keeps its carried height. Moves to another scene keep the rule
 * stored moves were made under: the holder's change of height for all.
 */
function draggedOntoFloor(chunks: RoomState["buildChunks"], member: Token, landed: RoutePoint, sceneId: string): RoutePoint {
  const { squeeze: _squeeze, ...full } = member;
  const ground = footprintGround(chunks, { ...full, x: landed.x, y: landed.y, sceneId });
  return { ...landed, elevation: member.elevation === footprintGround(chunks, member) ? ground : Math.max(landed.elevation, ground) };
}

/**
 * Where what sits on a holder sits at each point of the holder's walk when
 * that walk squeezes, and on hexes on any walk (D-261029-52 on hexes,
 * D-261029-53 on squares), or null where the offset holds all the way: for
 * ops stored before version 29 (migrate.ts seatsOnSqueeze), for a walk on
 * squares that neither squeezes nor starts squeezed, whose offset keeps it
 * on its seat, for a change of scene or shape, which no squeeze survives,
 * and for a holder another token carries, since only a token's own move
 * takes a squeeze (reducer/tokens.ts carriedAlong). From op version 41 a
 * walk on squares whose holder starts off its snap grid seats it too, by
 * the holder's snapped box (attach.ts seatedAt, migrate.ts
 * seatsFromSnappedFull), since its offset rounds it onto the next square
 * on a walk by half a square (RIDER-LED-HALF-SEAT). At each point it sits where the
 * holder's stand there seats it (attach.ts seatedAt): on its own seat
 * where the holder stands full size, and where it squeezes on the seat
 * nearest that on the squares or hexes it squeezes onto. So a rider sits
 * on its mount's square or hex through a corridor one wide, its light and
 * sight with it, and is on its own seat again past it, and the walk's
 * route, sweeps and ruler read it there. On squares, from op version 36,
 * the holder stands squeezed only at the walk's ends and full size between,
 * even along the first piece of a walk that starts squeezed, where its
 * trace keeps the squeeze, so never squeezed there by the walls (route.ts
 * walkSqueezes, D-261101-180), and the area and trap sweeps find a rider
 * between the ends where no wall decides. A device's route search and cut
 * read what the rider drags by the same seat (route.ts seatShift). On
 * hexes its own seat is the anchor nearest its place, so every walk there
 * seats it, and one nudged off its anchor sits on it again, as a device
 * reads it (review DP34-OPUS-10). Its link reads the full footprint
 * (docs/design/design-v1-attach.md 5.1), which every such seat lies in, so it
 * never lets go mid-corridor. `apart` is its seat at a point of the walk
 * where it takes one apart from the others on the holder (`endSeatsApart`).
 */
function squeezedSeats(before: RoomState, member: Token, holder: MovedToken, env: Versioned, apart?: (i: number) => Point | undefined): (Point | null)[] | null {
  if (!seatsOnSqueeze(env.opVersion) || holder.carriedBy !== undefined || (holder.how !== "walk" && holder.how !== "teleport")) return null;
  const scene = ownEntry(before.scenes, member.sceneId);
  const standing = ownEntry(before.tokens, holder.tokenId);
  if (!scene || !standing) return null;
  // By the build its op version reads (movement.ts storedBuild): an op stored before 36 judges a point between the walk's ends by
  // the narrow-space test, and one stored before 66 reads it without the scene's sides, so its seats replay as they were made.
  const squeezedAt = walkSqueezes(storedBuild(before, env.opVersion), standing, holder.route, holder.trace, holder.squeezed === true, env.opVersion);
  const g = sceneGrid(scene);
  // From op version 41 a holder that starts off its snap grid carries its seats by its snapped box (attach.ts seatedAt), not its offset.
  if (!isHex(g) && !squeezedAt.some((s) => s) && !(seatsFromSnappedFull(env.opVersion) && offSnapGrid(g, standing))) return null;
  // Where the holder stands squeezed, the seat it takes apart from the others on it, where it has one (followGroup).
  return holder.route.map((p, i) => (i === 0 ? null : (apart?.(i) ?? seatedAt(g, member, standing, p, squeezedAt[i]!, env.opVersion))));
}

/** Whether a token's stored box lies off the box it snaps to, along either axis: a Large creature half a square off the grid of squares. */
function offSnapGrid(g: Grid, token: Token): boolean {
  const box = footprintRect(g, token);
  return box.x !== token.x || box.y !== token.y;
}

/**
 * A routed walk's reach as the 300-square cap reads it (docs/design/design-v1-movement.md
 * 10, review R7-OPUS-1): piece by piece, the largest over the walker and
 * its public members, each on its own elevation path as the move takes it
 * along (`follow`), so a creature it drags over ground that rises and falls
 * counts its climbs, which the walker's own path never shows. A token on a
 * holder some player cannot see is not among them (L3-SOL-39), so no hidden
 * path decides the cap. The server's check (permissions.ts routeFits) and
 * the client's, of a route before it sends it (drop.ts landingOf), are this
 * one rule. A player's route on a scene with fog on counts no climbs or
 * falls (MD2-O-13): the trace reads the real ground's heights, so counting
 * them would refuse a route in place by the heights of ground the player
 * never touched. The cap only bounds the work a route costs, and its
 * squares across the ground do that alone. `squeezed` is whether the move
 * ends squeezed, so what sits on the walker is read on the seat the move
 * gives it there (review DP34-OPUS-3), and what it drags in single file
 * on squares (`singleFile`).
 */
export function checkSetReach(before: RoomState, token: Pick<Token, "id" | "sceneId" | "x" | "y" | "elevation">, trace: WalkTrace, seen: SeenByAll, feetPerCell: number, role: Viewer["role"], squeezed = false): number {
  const route = trace.map(({ x, y, elevation }) => ({ x, y, elevation }));
  const lead: MovedToken = { tokenId: token.id, from: poseOf(token), to: { sceneId: token.sceneId, ...route[route.length - 1]! }, route, trace, how: "walk", pass: "public", ...(squeezed ? { squeezed: true as const } : {}) };
  const walks = [lead, ...followGroup(before, lead, publicMembers(before.tokens, token.id, seen, new Set([token.id])), () => true, () => true, false, {})];
  // Infinite feet per square make every rise no reach.
  const perSquare = role === "player" && ownEntry(before.scenes, token.sceneId)?.fogEnabled === true ? Infinity : feetPerCell;
  // Each walk's reach on each piece of the lead's walk, `sums[i]` on the piece its point i closes, which a point at a piece's start
  // does for the piece before. A walk in single file hex by hex (route.ts FileAlong) has more points than the lead's, so its legs
  // count on the lead's piece each ends on, never by index, where they would stand for later pieces and count those twice (review
  // HEXFILE-OPUS-2).
  const points = route.length;
  const perPiece = walks.map((w) => {
    const sums = new Array<number>(points).fill(0);
    for (let k = 1; k < w.route.length; k++) {
      const at = w.along?.[k];
      const closes = at ? (at[1] === 0 && at[0] > 0 ? at[0] : at[0] + 1) : k;
      sums[Math.min(closes, points - 1)]! += pieceReach(w.route[k - 1]!, w.route[k]!, perSquare);
    }
    return sums;
  });
  let reach = 0;
  for (let i = 1; i < points; i++) reach += Math.max(...perPiece.map((sums) => sums[i]!));
  return reach;
}

/**
 * A dragged creature outside the public members, on a player's walk where
 * walls stop moves (4.2): its own offset walk up to its first piece the
 * leg test stops, which it ends at the last clear spot of, as a lone
 * token's drop lands (design 9.8), on its own ground there. It is stored
 * full size wherever it stops (reducer/tokens.ts carriedAlong), so on hexes
 * from op version 32 each piece ends full size, never squeezed where it
 * lies on a squeeze's anchors, and a stopped piece ends at the last stand
 * of its line where it stands full size (movement.ts hexFullStop,
 * migrate.ts draggedWalkFull). On squares its walk is judged by its core,
 * which a corridor one square wide lets through, so it keeps the drop's
 * landing at every op version: refusing only a stopped walk's squeezed
 * landing there would part it from the walk that is not stopped. With
 * `stands`, a move's from op version 38, where it ends it then takes the
 * stand test too (`standsBack`).
 */
function stoppedAtWalls(before: RoomState, member: Token, route: RoutePoint[], holderRoute: readonly RoutePoint[], elevationAt: (x: number, y: number, holderElevation: number) => number, env: Versioned, stands = false): RoutePoint[] {
  const scene = ownEntry(before.scenes, member.sceneId);
  if (scene?.blockMovement !== true) return route;
  // Its stands on hexes as the op was written under (movement.ts storedBuild).
  const build = storedBuild(before, env.opVersion);
  // A creature a holder drags beside it walks as itself, since a drag is no seat (route.ts followerTrace).
  const trace = followerTrace(member, route);
  const full = draggedWalkFull(env.opVersion) && isHex(sceneGrid(scene));
  let kept = route;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1]!;
    const b = full ? { ...route[i]!, squeeze: false } : route[i]!;
    const at = trace[i - 1]!;
    if (movementRules.legBlocker(build, at, b) === null) continue;
    const stop = (full ? hexFullStop(build, at, b) : null) ?? landing(build, at, b, "walk");
    kept = route.slice(0, i);
    if (stop.x !== a.x || stop.y !== a.y) kept.push({ x: stop.x, y: stop.y, elevation: elevationAt(stop.x, stop.y, holderRoute[i - 1]!.elevation) });
    break;
  }
  return stands ? standsBack(build, member, kept, holderRoute, elevationAt) : kept;
}

/**
 * A hidden creature's walk in tow as it ends where it may stand
 * (migrate.ts hiddenTowStands, D-261101-274): where its walk ends off its
 * grid with a wall through its box outside a real narrow space
 * (movement.ts offGridWallThrough), the last spot back along its last
 * piece that its leg and its stand both take, as a public one's walk is cut
 * (client drop.ts standingBack), else that piece's start. Only a creature
 * with a side a squeeze shrinks can meet it, and only it and what it
 * carries move for it: no refusal, landing or public walk reads it. What
 * players may still see is the private pass's own reveal, as for a leg
 * that stops it: a token they see that it carries steps back with it
 * (8.0), and one hidden only by sight still lights the ground around it.
 */
function standsBack(build: BuildState, member: Token, route: RoutePoint[], holderRoute: readonly RoutePoint[], elevationAt: (x: number, y: number, holderElevation: number) => number): RoutePoint[] {
  const n = route.length;
  if (n < 2) return route;
  const from = followerTrace(member, route)[n - 2]!;
  if (!offGridWallThrough(build, walkEnd(build, from, route[n - 1]!))) return route;
  const spots = legSpots(from, route[n - 1]!);
  for (let k = spots.length - 2; k > 0; k--) {
    const spot = { ...spots[k]!, elevation: elevationAt(spots[k]!.x, spots[k]!.y, holderRoute[n - 2]!.elevation) };
    if (legStop(build, from, spot) === null && !offGridWallThrough(build, walkEnd(build, from, spot))) return [...route.slice(0, n - 1), spot];
  }
  return route.slice(0, n - 1);
}

/**
 * The same description after the op (contract 3.1, step 4 of 3.6): the
 * plan, each token where the op left it. It equals the plan whenever the
 * reducer placed every token as planned, which a test checks on random
 * moves. A token the op deleted has no entry.
 */
export function describeMove(op: Op, before: RoomState, after: RoomState, actor: Viewer, env: Versioned): MovedToken[] {
  const out: MovedToken[] = [];
  for (const moved of planMove(op, before, actor, env)) {
    const token = ownEntry(after.tokens, moved.tokenId);
    if (token) out.push({ ...moved, to: poseOf(token) });
  }
  return out;
}

/** The tokens of a group that sit on their holders all the way down, the holder first: what a ground change lifts with it (5.2). */
export function ridingGroup(tokens: RoomState["tokens"], holderId: string): string[] {
  return carriedGroup(tokens, holderId, new Set(), (child) => child.attached !== undefined && onHolder(child.attached.kind));
}
