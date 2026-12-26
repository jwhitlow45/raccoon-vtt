import { useEffect, useMemo } from "react";
import type { RoomState, Token } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { footprintSize } from "#shared/rules/footprint.ts";
import type { RoutePiece } from "#shared/rules/route.ts";
import { WorkBudget, type WalkRoute } from "#shared/rules/walk.ts";
import { routeLegCheck, routeWorld, routeWorldUnits, type RouteWorld } from "#shared/rules/hexWalk.ts";
import type { PublicWorld } from "#shared/rules/walkWorld.ts";
import { isHex } from "#shared/rules/grid.ts";
import { drawnSpot } from "#shared/rules/nudge.ts";
import { announcerSlot } from "../announce/service.ts";
import { walkersCut, walkersFor, walkersOfGroup } from "../attach/walk.ts";
import { dragAim, rulesSpot, snapPosition } from "../../lib/scene.ts";
import { localDragSlot } from "../../state/localDrags.ts";
import type { OpAnswer } from "../../state/types.ts";
import { useRoomScope, type RoomScope } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions } from "../../state/types.ts";
import { useRoomActions, useRoomStore, useRoomUi, type RoomViewStore } from "../../state/view.ts";
import { cutForWalkers, dropGrid, dropMode, dropView, goesStraight, groupOffsetOnScene, heldShortOfCreature, keptOnScene, keyStep, ledgeHold, namedFollower, planGroup, planLands, planOne, planWalk, pressedAim, previewView, routeLanding, routeTarget, sameCut, samePose, type Aim, type DropPlan, type DropToken, type DropView, type Found, type Point, type Pose, type Role, type Stop, type WalkersCut } from "./drop.ts";
import { frameFields as routeFrame, groupReading, walkPreview, type DragReach } from "./preview.ts";
import { freeDrop, type FreeDrop } from "./free.ts";
import { moveNotesSlot, type MoveHow, type NoteRoom } from "./moveHelp.ts";
import { pressPlan, worldFor } from "./press.ts";
import { meetsCreature, RouteDrag, type RouteAnswer } from "./routeDrag.ts";
import { BOARD_WORK } from "./boardWork.ts";
import type { RouteJob, RouteWork } from "./routeWork.ts";
import { sendPlan } from "./send.ts";
import { holdSlot, reachSlot, reachTurn, rememberShown, routeSlot, sameHold, shownLeavesSlot, stopNoteSlot, turnLeavesSlot, type DragRoute, type Hold as StoredHold, type ShownLeaves } from "./store.ts";
import { labelsOf } from "../../state/labels.ts";

/** Where a drag's preview is held, and what holds it. */
type Hold = { at: Point; blocker: Stop["blocker"] };

/**
 * The part of a Konva node a drag reads and moves. The node sits where the
 * token is drawn, which a placement between squares moves off its stored
 * spot (docs/design/design-v1-snap-off.md 6.3), so every read here goes
 * back to rules coordinates by `rulesSpot` and every write comes out by
 * `drawnAt` of the token at that spot.
 */
type DragNode = { x(): number; y(): number; position(p: Point): void };

/**
 * How a drop is let go (docs/design/design-v1-snap-off.md 6.4): `free` while
 * Alt is held or the token bar's Place freely once is pressed, and `inPlace` where the
 * viewer may change where the lead is drawn without a move, the DM or an
 * owner who may move it.
 */
export type Release = { free: boolean; inPlace: boolean };

/**
 * What the map canvas (client/canvas/Stage.tsx) asks of walls, ledges and
 * routes while a token is dragged and dropped
 * (docs/design/design-v1-maps-vision.md 4.1, docs/design/design-v1-movement.md 3.1).
 * Kept here so the canvas needs a line for each step of a drag.
 */
export type DragStops = {
  /**
   * A drag of `tokenId` began: an earlier note about this token goes. A drag
   * led by a mount names the token it was pressed on (`pressed`), whose
   * dropped middle the mount's stand keeps on it (drop.ts pressedAim).
   */
  start(tokenId: string, pressed?: DropToken): void;
  /**
   * A frame of a lone token's drag. Its route is searched toward the spot
   * under the finger. While no route reaches it for a player whose walls
   * stop moves, the preview stays on the last clear spot before the wall
   * or the ledge, so a drop never bounces back, and so it does where a
   * creature the token drags beside it would meet one
   * (docs/design/design-v1-attach.md 4.2).
   */
  frame(node: DragNode, token: DropToken, free?: boolean): void;
  /** What a frame sends others besides where the token is: the route's corners and the leg's cost (6.5), and where a cut walk lands. */
  frameFields(tokenId: string): { x?: number; y?: number; path?: number[]; ft?: number };
  /** What a group drag's frame of one of its named tokens at `at` sends besides where it is: the leg's cost, as its label reads it (review AT-ASTRA-15). */
  groupFields(token: DropToken, at: Point): { ft?: number };
  /**
   * The offset a group drag lands by when its pressed node is `dx`, `dy` off where it was drawn: a player's cut back so that every
   * member stands inside the scene (drop.ts groupOffsetOnScene), so the board's spots and labels read the spot the drop lands on.
   */
  groupOffset(named: readonly DropToken[], dx: number, dy: number): { dx: number; dy: number };
  /**
   * An arrow key's press: where it puts the token, and the rest of its
   * group, by the rules, a step of one square, never searched round a wall,
   * what it walks over counted (drop.ts planPress), and sends it. It is
   * planned and sent through the board's route work (routeWork.ts): at once
   * while the frame has budget left, else at the next frame's turn, ahead
   * of everything but the drag.
   */
  press(node: DragNode, token: DropToken, group: readonly DropToken[]): void;
  /**
   * The drop: `land` hears its plan once its route is known, at once when
   * it is, else when the search settles, the token waiting at the ghost.
   * `lost` hears it instead if the route goes first, whoever ends it, so
   * the tokens can go back and the others hear that the drag is over. One
   * of the two is heard, once.
   */
  drop(node: DragNode, token: DropToken, group: readonly DropToken[], land: (plan: DropPlan, free: Omit<FreeDrop, "plan">) => void, release?: Release, lost?: () => void): void;
  /**
   * Sends the plan's moves, and says what stopped any of them (send.ts).
   * `onAnswer` hears what became of each op sent (OpAnswer). Returns the
   * `n` of each op sent.
   */
  send(plan: DropPlan, onAnswer?: (op: ClientOp, answer: OpAnswer) => void): number[];
  /** The drag ended without a drop. An earlier drop still waiting for its route, which a drag refused before its `start` finds, waits on. */
  cancel(): void;
  /** The board went away, or this member's role changed: a drop still waiting never lands. */
  end(): void;
};

const NOTHING: DropPlan = { moves: [], stop: null, held: [] };

/** The parts of the room a drag's world is built from: when one changes during the drag, the world is built again (9, "A door closes during a drag"). */
type Basis = Pick<RoomState, "buildChunks" | "templates" | "tokens" | "fogTiles" | "exploredTiles"> & { scene: unknown };

function basisOf(view: RoomState, sceneId: string): Basis {
  return { buildChunks: view.buildChunks, templates: view.templates, tokens: view.tokens, fogTiles: view.fogTiles, exploredTiles: view.exploredTiles, scene: view.scenes[sceneId] };
}

function sameBasis(a: Basis, b: Basis): boolean {
  return a.buildChunks === b.buildChunks && a.templates === b.templates && a.tokens === b.tokens && a.fogTiles === b.fogTiles && a.exploredTiles === b.exploredTiles && a.scene === b.scene;
}



/** The search's answer as the planner takes it, the creature that closes the way by its token, read from the world searched. A search still running has none yet. */
function found(answer: Exclude<RouteAnswer, { kind: "searching" }>, world: PublicWorld | null): Found {
  if (answer.kind !== "none") return answer.kind === "route" ? { kind: "route", route: answer.route, ...(answer.ledge ? { ledge: true as const } : {}) } : answer;
  const { creature, ...none } = answer;
  const id = creature !== undefined ? world?.spaces[creature]?.id : undefined;
  return id !== undefined ? { ...none, creature: id } : none;
}


/**
 * A lone drag's walk. `held` is where the preview holds at a wall when no
 * route reaches the finger's spot, and `walkers` where it holds because a
 * creature the token drags would meet one. `straight` is the straight
 * walk's own route to where the drop would land when it goes straight,
 * checked a few steps at a time on the frame's budget, so the label reads
 * what the drop will count.
 */
type Walk = {
  tokenId: string;
  drag: RouteDrag;
  world: PublicWorld | null;
  basis: Basis;
  token: Token;
  target: Point | null;
  held: Pose | null;
  walkers: WalkersCut | null;
  waiting: boolean;
  node: DragNode | null;
  drawn: DropToken | null;
  straight: { to: Pose; job: RouteJob; pieces: RoutePiece[] | null } | null;
};

/** What a drag's stops read and write: the room, its actions, the board's UI, the room's scope and the board's route work. */
export type DragDeps = {
  store: Pick<RoomViewStore, "getState" | "subscribe">;
  actions: Pick<RoomActions, "dispatch" | "newId">;
  ui: Pick<RoomUi, "notify" | "showActions">;
  scope: Pick<RoomScope, "get">;
  role: Role;
  work: RouteWork;
};

export function useDragStops(role: Role): DragStops {
  const store = useRoomStore();
  const actions = useRoomActions();
  const ui = useRoomUi();
  const scope = useRoomScope();
  const stops = useMemo(() => dragStops({ store, actions, ui, scope, role, work: BOARD_WORK }), [store, actions, ui, scope, role]);
  // A drop still waiting for its route when the board goes away never lands.
  useEffect(() => () => stops.end(), [stops]);
  return stops;
}

/** The drag's stops, free of React, so dragStops.test.ts drives them under Node. */
export function dragStops(deps: DragDeps): DragStops {
  const { store, actions, ui, scope, role, work } = deps;
  /** The room as this viewer's drops read it, with who every player sees (drop.ts dropView). */
  const seenView = (view: RoomState | null | undefined): DropView | null => (view ? dropView(view, role) : null);
  /**
   * The room as the drag's picture reads it, its held preview and its line,
   * which nothing checks after them (drop.ts previewView). The search, the
   * drop and a press read `seenView`, as the gates they are.
   */
  const pictureView = (view: RoomState | null | undefined): DropView | null => (view ? previewView(dropView(view, role)) : null);
  const holds = scope.get(holdSlot);
  const notes = scope.get(stopNoteSlot);
  const routes = scope.get(routeSlot);
  const reaches = scope.get(reachSlot);
  const shownLeaves = scope.get(shownLeavesSlot);
  const turnLeaves = scope.get(turnLeavesSlot);
  const drags = scope.get(localDragSlot);
  const moveNotes = scope.get(moveNotesSlot);
  const noteRoom: NoteRoom = { store, announcer: scope.get(announcerSlot), notify: (text, spoken) => ui.notify(text, "info", undefined, undefined, false, spoken), role };
  /** Where the finger is, before a hold moved the preview back to the wall: the drop's own spot, with the pressed token's middle when it sits on the lead. */
  let raw: ({ tokenId: string } & Aim) | null = null;
  /** The node's own point that `raw` was aimed from, and whether that frame was free, so a drop whose free state changed since aims again from it (SNAP-OPUS4-02). */
  let rawFrom: { node: Point; free: boolean } | null = null;
  /** The token the drag was pressed on, when a mount it sits on leads the drag. */
  let pressedOn: { leadId: string; token: DropToken } | null = null;
  const aimAt = (view: DropView, token: DropToken, at: Point): { tokenId: string } & Aim => ({ tokenId: token.id, ...pressedAim(view, token, pressedOn?.leadId === token.id ? pressedOn.token : null, at) });
  /**
   * A node's point as a drop reads it: in rules coordinates, or for a free
   * drag the drawn point itself, so the ghost, the route's target and the
   * plan all read the box under where the token is drawn (SNAP-OPUS3-01).
   */
  const ruled = (token: DropToken, at: Point, free: boolean): Point => dragAim(token, at, free);
  /** A rules spot written to the node: where the token is drawn there, with its nudge. */
  const drawnThere = (token: DropToken, at: Point): Point => drawnSpot(null, { x: at.x, y: at.y, nudge: token.nudge });
  /** The lone drag's search, its world and what the world was built from. */
  let walk: Walk | null = null;
  /*
   * The leg test runs again only when the finger crosses into another
   * quarter cell, the finest step a drop snaps by (half cells, and the
   * squeezed spots half a cell off the grid), or the room changed, never on
   * every pointer frame. The walls are derived once per build and cached
   * across drags (walls.ts sceneWalls), so a frame costs at most one drop's
   * leg tests.
   */
  let memo: { view: DropView; token: DropToken; qx: number; qy: number; mode: string; closedBy: RouteWorld | null; named: number; stop: Stop | null; lands: Pose } | null = null;
  /**
   * The same for the creatures a holder drags beside it
   * (docs/design/design-v1-attach.md 4.2): where along the holder's walk to
   * `target`, its route or else the straight leg, the first of them would
   * meet a wall. Asked again only for a new spot, a new route or a
   * changed room.
   */
  let walkMemo: { view: DropView; token: DropToken; target: Point; route: Pick<WalkRoute, "pieces"> | null; stop: (WalkersCut & Hold) | null } | null = null;
  const walkersHold = (view: DropView, token: DropToken, target: Point, route: Pick<WalkRoute, "pieces"> | null): (WalkersCut & Hold) | null => {
    if (walkMemo && walkMemo.view === view && walkMemo.token === token && walkMemo.route === route && walkMemo.target.x === target.x && walkMemo.target.y === target.y) return walkMemo.stop;
    const stop = walkersCut(view, token, target, route, role);
    walkMemo = { view, token, target: { x: target.x, y: target.y }, route, stop };
    return stop;
  };
  const setHold = (next: StoredHold | null) => {
    if (!sameHold(holds.getState().hold, next)) holds.setState({ hold: next });
  };
  const setRoute = (next: DragRoute | null) => {
    if (routes.getState().route !== next) routes.setState({ route: next });
  };
  /** The rings of the creatures whose reach the walk leaves, and the height it lands at, written only when they change. */
  const setReach = (tokenId: string, ids: readonly string[], elevation: number) => {
    const was = reaches.getState().reach;
    if (ids.length === 0 ? was === null : was?.tokenId === tokenId && was.elevation === elevation && was.ids.length === ids.length && was.ids.every((id, i) => id === ids[i])) return;
    reaches.setState({ reach: ids.length === 0 ? null : { tokenId, ids, elevation } });
  };
  /** What the drag's line reads of Opportunity Attacks: this viewer, and what the turn's leg jobs have told it, whether they run on this page among it. */
  const reachNow = (): DragReach | null => {
    const you = store.getState().you;
    const turn = turnLeaves.getState();
    return you ? { viewer: { memberId: you.memberId, role: you.role }, shown: turn.on, turn } : null;
  };
  /**
   * The lead's landing for what follows it (state/localDrags.ts): where its
   * line ends, squeezed or not, so its rules outline, its aura and the
   * "In area" lists read the box the drop lands it in, not the box under
   * the pointer with the squeeze it has now (SNAPBUILD-ASTRA-04).
   */
  const setLanding = (tokenId: string, to: Pose) => {
    const spots = drags.getState().spots;
    const was = spots[tokenId];
    const squeeze = to.squeeze === true;
    if (was && was.x === to.x && was.y === to.y && was.squeeze === squeeze) return;
    drags.setState({ spots: { ...spots, [tokenId]: { x: to.x, y: to.y, squeeze } } });
  };
  /**
   * Drops and presses waiting for the frame's budget to land, in the order
   * they came. A new drag or a press lands them first. The board ending
   * drops them: one cancelled never sends or lands, even from a turn
   * already under way (review ASTRA-16).
   */
  const landings: { job: RouteJob; live: boolean }[] = [];
  const later = (land: (budget: WorkBudget) => void) => {
    const waiting = {
      live: true,
      job: {
        first: true,
        run: (budget: WorkBudget) => {
          const k = landings.indexOf(waiting);
          if (k >= 0) landings.splice(k, 1);
          if (waiting.live) {
            waiting.live = false;
            land(budget);
          }
          return true;
        },
      } as RouteJob,
    };
    landings.push(waiting);
    work.run(waiting.job);
  };
  /** What the drop that waits for its route hears if it never lands (`drop`). Null with none waiting. */
  let lost: (() => void) | null = null;
  /** Ends the walk's search. A drop that waited for it hears so. */
  const leaveWalk = () => {
    const tell = lost;
    lost = null;
    walk?.drag.cancel();
    walk = null;
    tell?.();
  };
  /**
   * Clears the drag's search and preview. A new drag or a key press first
   * lands a drop still waiting for its route (`land`), so it is never thrown
   * away with no move and no word to the others. The board going away
   * cancels it.
   */
  const reset = (land = false) => {
    if (land && walk?.waiting) walk.drag.flush();
    // A drop or a press still waiting for its frame lands first too, the flush's one exception to the budget, or with no landing wanted it goes.
    for (const waiting of landings.splice(0)) {
      work.drop(waiting.job);
      if (land) waiting.job.run(WorkBudget.all());
      waiting.live = false;
    }
    clear();
  };
  const clear = () => {
    raw = null;
    rawFrom = null;
    pressedOn = null;
    memo = null;
    walkMemo = null;
    if (walk) goStraight(walk, null);
    setHold(null);
    setRoute(null);
    if (reaches.getState().reach !== null) reaches.setState({ reach: null });
    leaveWalk();
  };

  /** The last answer `shown` read, kept while the room and the token are the same, since the picture reads it every frame. */
  let shownMemo: { answer: RouteAnswer; view: DropView; token: DropToken; target: Point; out: { answer: RouteAnswer; target: Point; ledge: Pose | null } } | null = null;
  /**
   * The answer and the spot the picture reads, as the drop goes (drop.ts
   * planWalk): a walk a ledge holds short of `target` goes along its route
   * to where it can stand at the ledge's foot (drop.ts ledgeHold), which is
   * `ledge`, or as the straight leg where it can stand nowhere on it.
   */
  const shown = (view: DropView, token: DropToken, target: Point, answer: RouteAnswer): { answer: RouteAnswer; target: Point; ledge: Pose | null } => {
    if (answer.kind !== "route" || !answer.ledge) return { answer, target, ledge: null };
    if (dropMode(role, view.scenes[token.sceneId]) !== "walk") return { answer: { kind: "none", capped: false }, target, ledge: null };
    if (shownMemo && shownMemo.answer === answer && shownMemo.view === view && shownMemo.token === token && samePose(shownMemo.target, target)) return shownMemo.out;
    const held = ledgeHold(view, token, answer.route.pieces);
    const out = held ? { answer: { ...answer, route: { ...answer.route, pieces: held.pieces } }, target: held.at, ledge: held.at.squeeze ? { x: held.at.x, y: held.at.y, squeeze: true as const } : { x: held.at.x, y: held.at.y } } : { answer: { kind: "none" as const, capped: false }, target, ledge: null };
    shownMemo = { answer, view, token, target, out };
    return out;
  };

  /** The board's picture of the walk: the line, the label and, while a drop waits, the ghost's words. */
  const publish = (w: Walk) => {
    const view = pictureView(store.getState().floorView);
    if (!view || !w.target || walk !== w) return;
    const { answer, target } = shown(view, w.token, w.target, w.drag.answer);
    const straight = w.straight?.pieces ? { to: w.straight.to, pieces: w.straight.pieces } : null;
    const { leaving, lands, ...walked } = walkPreview({ labels: labelsOf(store.getState()), view, token: w.token, target, answer, held: w.held, walkers: w.walkers, world: w.world, role, straight, reach: reachNow() });
    const route: DragRoute = { tokenId: w.token.id, ...walked, searching: answer.kind === "searching", waiting: w.waiting };
    setRoute(route);
    setReach(route.tokenId, leaving, lands);
    setLanding(route.tokenId, { ...route.to, ...(route.squeeze ? { squeeze: true } : {}) });
  };

  /** The straight walk to `to` checked for what it walks over, or none wanted (null). */
  const goStraight = (w: Walk, to: Pose | null) => {
    if (w.straight && to && samePose(w.straight.to, to)) return;
    if (w.straight) work.drop(w.straight.job);
    w.straight = null;
    const world = w.drag.world;
    if (!to || !world) return;
    const check = routeLegCheck(world, to, true);
    const straight: NonNullable<Walk["straight"]> = {
      to,
      pieces: null,
      job: {
        first: true,
        run: (budget) => {
          if (w.straight !== straight) return true;
          const late = (units = 1) => {
            budget.charge(units);
            return budget.spent;
          };
          if (!check.run(late)) return false;
          straight.pieces = check.open || check.stopped || !check.route ? null : check.route.pieces;
          // The hold reads the checked walk too, where a creature the token drags cuts it.
          if (straight.pieces) refresh(w);
          return true;
        },
      },
    };
    w.straight = straight;
    work.run(straight.job);
  };

  /**
   * Where the preview stands for the drag's answer now. A drop with no
   * route, or with one it would not take, goes as the straight leg, and the
   * picture ends where that leg lands: held at the last clear spot before
   * the wall, squeezed, or snapped, the line and the label with it.
   */
  const follow = (view: DropView, w: Walk | null, node: DragNode, token: DropToken, aimed: Point) => {
    const { answer, target, ledge } = shown(view, token, aimed, w ? w.drag.answer : { kind: "open" });
    const holdAt = (at: Pose | null, walkers: WalkersCut | null = null) => {
      if (!w || (samePose(w.held, at) && sameCut(w.walkers, walkers))) return;
      w.held = at;
      w.walkers = walkers;
      publish(w);
    };
    const mode = dropMode(role, view.scenes[token.sceneId]);
    if (!raw || raw.tokenId !== token.id || !goesStraight(view, token, target, answer, view.meta.settings.feetPerCell)) {
      // The walk itself is clear: the preview, its line and its label stop where a creature it drags would meet a wall.
      const cut = raw?.tokenId === token.id && mode === "walk" && answer.kind !== "searching" ? walkersHold(view, token, target, answer.kind === "route" ? answer.route : null) : null;
      // A walk a ledge holds short of the finger's spot holds at the ledge's foot, and the mark says so (drop.ts planWalk's note).
      const stop = cut ?? (ledge && { at: ledge, blocker: "ledge" as const });
      if (stop) node.position(drawnThere(token, stop.at));
      holdAt(null, cut);
      setHold(stop ? { tokenId: token.id, at: stop.at, blocker: stop.blocker } : null);
      if (w) goStraight(w, null);
      return;
    }
    // The picture ends where planOne lands, not at the spot under the pointer (review MV-O-24).
    // On hexes a drop snaps to the nearest anchor, whose lines cross quarter cells, so it is asked again for each spot the drop snaps to.
    const hex = isHex(dropGrid(view, token));
    const qx = hex ? target.x : Math.floor(raw.x * 4);
    const qy = hex ? target.y : Math.floor(raw.y * 4);
    // Past the creature that closes the way the walk holds short of it, as the drop does (drop.ts planWalk), read in the world searched.
    const named = answer.kind === "none" ? (answer.creature ?? -1) : -1;
    const closedBy = mode === "walk" && named >= 0 ? (w?.drag.world ?? null) : null;
    if (!memo || memo.view !== view || memo.token !== token || memo.qx !== qx || memo.qy !== qy || memo.mode !== mode || memo.closedBy !== closedBy || memo.named !== named) {
      const straight = planOne(view, token, raw, mode);
      const plan = closedBy ? heldShortOfCreature(view, token, straight, raw, (at) => meetsCreature(closedBy, at, named)) : straight;
      memo = { view, token, qx, qy, mode, closedBy, named, stop: plan.stop, lands: planLands(plan, token) };
    }
    if (w) goStraight(w, memo.lands);
    // The drop walks the straight leg to where it lands, along its own route once that is checked and taken (drop.ts
    // planWalk), and is cut where a creature the token drags would meet a wall (cutForWalkers): the hold reads that walk.
    const checked = w?.straight?.pieces && samePose(w.straight.to, memo.lands) ? (w.straight as { pieces: RoutePiece[] }) : null;
    const taken = checked ? routeLanding(view, token, memo.lands, checked.pieces, view.meta.settings.feetPerCell) : null;
    const cut = mode === "walk" ? walkersHold(view, token, memo.lands, taken && !taken.cut ? checked : null) : null;
    const stop: Hold | null = cut ?? memo.stop;
    if (stop) node.position(drawnThere(token, stop.at));
    holdAt(memo.lands, cut);
    // No way the creatures it drags can follow, or one that closes the way: the hold says so, and the drop's note names it (drop.ts namedFollower).
    const noWay = answer.kind === "none" && (answer.follower !== undefined || answer.creature !== undefined);
    // A ledge holds the walk short though the straight leg meets a wall first, and the drop's note names the ledge (drop.ts atLedge).
    const overLedge = mode === "walk" && w?.drag.answer.kind === "route" && w.drag.answer.ledge === true && !cut;
    setHold(stop ? { tokenId: token.id, at: stop.at, blocker: overLedge ? "ledge" : stop.blocker, ...(noWay ? { noWay: true as const } : {}) } : null);
  };

  /** The preview again for the drag's answer now: held where its walk holds, and drawn. */
  const refresh = (w: Walk) => {
    const now = pictureView(store.getState().floorView);
    if (walk === w && !w.waiting && now && w.node && w.drawn && w.target) follow(now, w, w.node, w.drawn, w.target);
    publish(w);
  };

  /** The drag's search for this token, begun on its first frame and told when the room changes under it. */
  const walkFor = (view: DropView, dropToken: DropToken): Walk | null => {
    const token = view.tokens[dropToken.id];
    if (!token) return null;
    const basis = basisOf(view, token.sceneId);
    if (!walk || walk.tokenId !== token.id) {
      leaveWalk();
      const w: Walk = { tokenId: token.id, drag: null as unknown as RouteDrag, world: null, basis, token, target: null, held: null, walkers: null, waiting: false, node: null, drawn: null, straight: null };
      w.drag = new RouteDrag(
        () => {
          const now = seenView(store.getState().floorView) ?? view;
          w.world = worldFor(now, w.token, role);
          return w.world?.input ?? null;
        },
        work,
        // An answer that came in a later frame holds the preview at the wall as one that came at once does.
        () => refresh(w),
      );
      walk = w;
    } else if (!sameBasis(walk.basis, basis)) {
      walk.basis = basis;
      walk.token = token;
      goStraight(walk, null);
      walk.drag.rebuild();
    }
    return walk;
  };

  const attempts = new Map<string, number>();
  /** The line the drop being landed just kept, for the send that follows it to retire if the server refuses the move. */
  let keptLine: ShownLeaves | null = null;
  /** How the token in the plan about to be sent was moved, which every drop and press sets first, for the note after it (moveHelp.ts). Null for a group, whose moves get none. */
  let how: MoveHow | null = null;
  const send = (plan: DropPlan, onAnswer?: (op: ClientOp, answer: OpAnswer) => void): number[] => {
    // A line speaks for the leg its own drop sends, so it goes with that move's refusal: left kept, it would bind a later same-turn move to the same square and silence its DM toast.
    const line = keptLine;
    keptLine = null;
    const moved = how;
    const sent = sendPlan(plan, {
      labels: labelsOf(store.getState()),
      dispatch: (op, opts) => {
        const note = moved && op.t === "token.move" ? moveNotes.sent(noteRoom, op.tokenId, moved) : null;
        return actions.dispatch(op, {
          ...opts,
          onAnswer: (answer, ...rest) => {
            opts?.onAnswer?.(answer, ...rest);
            onAnswer?.(op, answer);
            note?.(answer);
            if (line && answer === "refused" && (op.t === "token.move" ? op.tokenId === line.tokenId : op.t === "token.moveMany" && op.moves.some((m) => m.tokenId === line.tokenId))) shownLeaves.setState((s) => ({ shown: s.shown.filter((l) => l !== line) }));
          },
        });
      },
      newId: () => actions.newId(),
      note: (note) => notes.setState({ note, busy: false }),
      shownNote: () => notes.getState().note,
      standing: (id) => {
        const t = store.getState().confirmed?.tokens[id];
        return t ? { sceneId: t.sceneId, x: t.x, y: t.y } : null;
      },
      attempts,
      notify: (text) => ui.notify(text),
      showActions: (open) => ui.showActions(open),
    });
    // Nothing went out (no moves, or every dispatch declined), so no leg will come for the line.
    if (line && sent.length === 0) shownLeaves.setState((s) => ({ shown: s.shown.filter((l) => l !== line) }));
    return sent;
  };

  return {
    start(tokenId, pressed) {
      reset(true);
      pressedOn = pressed && pressed.id !== tokenId ? { leadId: tokenId, token: pressed } : null;
      const s = notes.getState();
      if (s.note?.tokenId === tokenId && !s.busy) notes.setState({ note: null });
    },
    frame(node, token, free = false) {
      // The preview always follows the finger, its time counted against the frame's budget all the same.
      work.within(() => {
        const at = { x: node.x(), y: node.y() };
        rawFrom = { node: at, free };
        raw = { tokenId: token.id, ...ruled(token, at, free) };
        const view = seenView(store.getState().floorView);
        if (!view) {
          setHold(null);
          return;
        }
        raw = aimAt(view, token, raw);
        const w = walkFor(view, token);
        const target = routeTarget(view, token, raw);
        if (w) {
          const moved = !w.target || w.target.x !== target.x || w.target.y !== target.y;
          w.target = target;
          w.node = node;
          w.drawn = token;
          w.drag.aim(target);
          if (moved) publish(w);
        }
        follow(previewView(view), w, node, token, target);
      });
    },
    frameFields(tokenId) {
      const route = routes.getState().route;
      if (!route || route.tokenId !== tokenId) return {};
      return routeFrame(route);
    },
    groupFields(token, at) {
      const view = seenView(store.getState().floorView);
      const full = view?.tokens[token.id];
      if (!view || !full) return {};
      const spot = rulesSpot(full, at);
      return { ft: groupReading(view, full, keptOnScene(view, full, snapPosition(dropGrid(view, full), spot.x, spot.y, footprintSize(full))), role).dragFt };
    },
    groupOffset(named, dx, dy) {
      const view = seenView(store.getState().floorView);
      return view ? groupOffsetOnScene(view, named.map((t) => view.tokens[t.id] ?? t), dx, dy) : { dx, dy };
    },
    press(node, drawn, drawnGroup) {
      const asked = raw?.tokenId === drawn.id ? { x: raw.x, y: raw.y } : rulesSpot(drawn, { x: node.x(), y: node.y() });
      // A drop still waiting lands first, and the press steps on from where it put the token.
      reset(true);
      later((budget) => {
        const view = seenView(store.getState().floorView);
        if (!view) return;
        const plan = pressPlan(view, drawn, asked, drawnGroup, role, budget);
        how = drawnGroup.length > 1 ? null : "keys";
        send(plan);
      });
    },
    drop(node, token, group, land, release = { free: false, inPlace: false }, onLost) {
      // A drop's work, its time counted against the frame's budget, and its landing queued as route work when the budget is spent.
      work.within(() => {
        const free = release.free && group.length <= 1;
        // The last frame aimed by the free state it had then: a drop let go with Alt pressed or released since aims again from that frame's node point (SNAP-OPUS4-02).
        const finger = raw?.tokenId === token.id && rawFrom ? rawFrom.node : null;
        const from = finger && rawFrom?.free !== free ? finger : null;
        const spot = raw?.tokenId === token.id && !from ? raw : null;
        /*
         * Where the lead was let go, drawn: what a free drop places it at, and an ordinary one measures its jitter from.
         * The last frame's own point, since a preview held at a wall has moved the node back there and Konva leaves it
         * at the drop (SNAPBUILD-ASTRA-01). A drag with no frame, a group's, reads the node.
         */
        const letGo = finger ?? { x: node.x(), y: node.y() };
        const pressedId = pressedOn?.leadId === token.id ? pressedOn.token.id : token.id;
        const view = seenView(store.getState().floorView);
        if (!view) {
          reset();
          land(NOTHING, { place: null, placed: false });
          return;
        }
        const pointed = ruled(token, letGo, free);
        const at: Aim = spot ?? aimAt(view, token, pointed);
        const mode = dropMode(role, view.scenes[token.sceneId]);
        const lead = view.tokens[token.id] ?? token;
        const placed = (now: DropView, plan: DropPlan) => {
          const named = group.map((t) => now.tokens[t.id] ?? t);
          const out = freeDrop({ grid: dropGrid(now, token), lead: now.tokens[token.id] ?? lead, pressedId, named: named.length > 0 ? named : [lead], plan, release: letGo, free, inPlace: release.inPlace });
          how = group.length > 1 ? null : "drag";
          land(out.plan, { place: out.place, placed: out.placed });
        };
        const w = group.length > 1 ? null : walkFor(view, token);
        if (!w) {
          reset();
          // A group moves by the pointer's own offset, each token snapped by its own box. The snapped seat of a token pressed on
          // the lead is a lone drag's aim (drop.ts pressedAim), and as a group's offset it moved them all (review LP39FIX-SOL-01).
          placed(view, group.length > 1 ? planGroup(view, group, pointed.x - token.x, pointed.y - token.y, mode, walkersOfGroup(view, group, role)) : planOne(view, token, at, mode));
          return;
        }
        const target = routeTarget(view, token, at);
        w.target = target;
        w.waiting = true;
        raw = null;
        memo = null;
        setHold(null);
        lost = onLost ?? null;
        w.drag.drop(target, (answer) => {
          // The landing is route work too: a straight drop counts what its straight leg walks over (drop.ts planWalk).
          later((budget) => {
            lost = null;
            const now = seenView(store.getState().floorView) ?? view;
            goStraight(w, null);
            if (walk === w) walk = null;
            // What the line named at the drop, kept for this turn and the leg it lands, so the DM's toast skips that leg (docs/design/design-v1-opportunity-attacks.md 1).
            const shown = routes.getState().route;
            const marks = reaches.getState().reach;
            if (shown?.tokenId === token.id && marks?.tokenId === token.id) {
              const jobs = turnLeaves.getState();
              const turn = reachTurn(jobs.key, now.encounter, Object.values(jobs.movers)[0]?.turn);
              const line = { tokenId: token.id, turn, after: jobs.last, x: shown.to.x, y: shown.to.y, elevation: marks.elevation, ids: marks.ids };
              shownLeaves.setState((s) => ({ shown: rememberShown(s.shown, line) }));
              keptLine = line;
            }
            setRoute(null);
            if (marks !== null) reaches.setState({ reach: null });
            const world = w.world;
            const account = world
              ? (to: Point) => {
                  const own = routeWorld(world.input);
                  budget.charge(routeWorldUnits(own));
                  return keyStep(own, to, (units) => budget.charge(units));
                }
              : undefined;
            const nowMode = dropMode(role, now.scenes[token.sceneId]);
            const searched = found(answer, world);
            // A straight drop past the creature named is held short of it (drop.ts heldShortOfCreature), read in the world searched.
            const named = answer.kind === "none" ? (answer.creature ?? -1) : -1;
            let closedBy: RouteWorld | null = null;
            const inTheWay =
              world && named >= 0 && searched.kind === "none" && searched.creature !== undefined
                ? (to: Point) => {
                    if (!closedBy) {
                      closedBy = routeWorld(world.input);
                      budget.charge(routeWorldUnits(closedBy));
                    }
                    return meetsCreature(closedBy, to, named);
                  }
                : undefined;
            placed(now, namedFollower(now, labelsOf(store.getState()), cutForWalkers(now, token, planWalk(now, token, at, nowMode, searched, now.meta.settings.feetPerCell, account, inTheWay), walkersFor(now, token.id, role), nowMode), searched));
            // A landing that never reached send (the board put the token back, or the plan had no moves) leaves a line no leg will bind.
            if (keptLine) {
              const gone = keptLine;
              keptLine = null;
              shownLeaves.setState((s) => ({ shown: s.shown.filter((l) => l !== gone) }));
            }
          });
        });
        // Still searching: the drop waits at the ghost, which says so.
        if (walk === w) publish(w);
      });
    },
    send,
    cancel() {
      // `start` lands every drop that waits, so one that waits now is older than this drag, which never started.
      if (!walk?.waiting) clear();
    },
    end: () => reset(),
  };
}
