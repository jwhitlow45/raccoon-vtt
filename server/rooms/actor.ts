import type { FastifyBaseLogger } from "fastify";
import { acknowledgmentValueHash, changedFor } from "#shared/changedFor.ts";
import { keys, parseKey, readEntity, type EntityKey } from "#shared/keys.ts";
import { pressStands } from "#shared/presses.ts";
import { ID_TIME_REFUSED, idTime, isSealedShape, sealedId, type IdKey } from "#shared/ids.ts";
import { lineNumber, MAX_LOG_LINES } from "#shared/logRings.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import { admitLimits, exploredReserve, BLOCK_SAVES_TOO_FAST, blocksAtQuota, blocksRoomTooFull, HARD, LIMITS, ROLLING_TOO_FAST, roomAtQuota, sizeRemedy, SOUND_LIMITS, type LimitCheck, type LimitKind, type LimitSender } from "#shared/limits.ts";
import { FAR_TREATMENT, opKind as limitKind, restoresToggles } from "#shared/farLine.ts";
import { serverDraw, type Draw } from "#shared/dice/roll.ts";
import { DM_CHARACTERS_OP_VERSION, DM_CHARACTERS_SNAPSHOT_VERSION, OP_VERSION, PARTY_OP_VERSION, PLAYER_LIMITS_SNAPSHOT_VERSION, withTodaysSrdIds } from "#shared/migrate.ts";
import { sightPiecesCheck } from "#shared/visionLimits.ts";
import type { FallRecord, HandoutPage, LogEntry, MapVideo, RoomState, Token, Viewer } from "#shared/model.ts";
import { canApply, doorReachPassed, landingsMet, touchLanding, MOVE_PLAYERS_FIRST_BACK, type PermissionDeps } from "#shared/permissions.ts";
import { placedToken } from "#shared/players.ts";
import { carriedGroup, holderOf, linkHolds, onHolder } from "#shared/rules/attach.ts";
import { footprintGround } from "#shared/rules/heights.ts";
import { landedElevation } from "#shared/rules/movement.ts";
import { eventReach, gridOfToken, inSightOfNonOwners, projectEntity, seatView, seenByNonOwners, stableStringify, visibleAssetIds, type ProjectedState } from "#shared/project.ts";
import { ASK_LOST, clientOpSchema, FORGET_ASK, isGroupFrame, isPoseOp, isPreviewId, isResizeOp, MAX_REFUSED_IDS, serverOnlyOpSchema, type EphEvent, type GroupFrame, type Op, type OpOf, type RefusalCode, type RestoreEntry, type ServerMessage, type ServerOnlyOp } from "#shared/protocol.ts";
import { mintedIds, recordedIds } from "#shared/newIds.ts";
import { addsReservedEntryId } from "#shared/reservedIds.ts";
import { RESERVED_ID } from "#shared/reducer/tx.ts";
import { applyOp } from "#shared/reducer.ts";
import { restoreAddedAssets } from "#shared/referencedAssets.ts";
import { hpUndoRestore } from "#shared/reducer/hpUndo.ts";
import { CHANGED_SINCE, DEPENDED_ON, PARENT_GONE, restoreReferenceConflicts } from "#shared/reducer/misc.ts";
import { stampedAt } from "#shared/reducer/tokens.ts";
import { splitCheck } from "#shared/rules/walls.ts";
import { pitsMoved, withPitsCounted } from "#shared/rules/pitCount.ts";
import { trapsLiveOn } from "#shared/rules/traps.ts";
import { JOIN_CHANGED, joinChanged, WING_MOVED, wingClash, wingFootprint, type WingFootprint } from "#shared/rules/wingClear.ts";
import { floorProblem, levelTakenWords, mainFloorId, onPlayersScene, playersSee, startFloor } from "#shared/rules/floors.ts";
import { renewOpenDisplay } from "../auth/displaySessions.ts";
import { checkDisplayGrant, checkGrant } from "../auth/grants.ts";
import type { RoomGateway } from "./gateway.ts";
import { roomStoredBytes } from "../assets/quota.ts";
import { DEFAULT_PREVIEW_POOL_MB, OFF_ALLOWANCE_BYTES, OP_RATE, PreviewPool, SnapshotBudget, TokenBucket, type Clock, type PoolSocket, type WaitingRequest } from "./budgets.ts";
import { CloseWrites } from "./closeWrites.ts";
import { CLOSE, clientKey, sessionOfKey, type ClientKey, type Connection } from "./connection.ts";
import { counted } from "./counted.ts";
import { DEVELOPMENT_ROOM_SECRET_KEY } from "../config.ts";
import { heldIds, idRow, IdGate, idsSince, loadIdRows, pruneIds, recordedRow, recordIds, seedRows, SERVER_MEMBER, type IdRow } from "./createIds.ts";
import { RoomIdKeys } from "./idKeys.ts";
import { reidDue, reidRoom, renamedOp } from "./reid.ts";
import { newV7Ids } from "./newIdPaths.ts";
import { olderPageJoins, olderPagePlaces } from "./olderPage.ts";
import { PageCopies } from "./pageCopies.ts";
import { isDiceOp, resolveDice } from "./dice.ts";
import { rideEndOps } from "./rideEnd.ts";
import { cancelLost, cancelPreviews, holdsPreview, Outbox, rejudgePreviews, routeEphemeral, sweepPreviews } from "./ephemeral.ts";
import { chargeCancels, holdFrame, routedForm, type HeldFrame, type RosterVersion } from "./gestures.ts";
import { exploreOps, floorsExplored } from "./explore.ts";
import { buildSnapshot, publishBatch, takeKeptRejects, type Reject, type Restored, type Stamped } from "./fanout.ts";
import { compactLink, wholeLink, type ViewLink } from "./viewRing.ts";
import type { SocketFilter } from "./gateway.ts";
import {
  ARCHIVE_ALWAYS,
  archiveAdmitted,
  assetIdsOf,
  batchCommitted,
  commitBatch,
  CommitOutcomeUnknown,
  loadAssetFacts,
  loadReceipts,
  loadRoom,
  probeBatch,
  readWatermark,
  setReadOnly,
  snapshotJson,
  snapshotSlices,
  writeSnapshotJson,
  type ArchiveGuard,
  type AssetFact,
  type BatchWrite,
  type LoadedRoom,
  type OpRecord,
  type PieceOrigins,
  type Pool,
  type ProbeFailure,
  type ReceiptRow,
  type RoomInfo,
} from "./persistence.ts";
import { admissionCost, DAY_MS, ReceiptBook, tagOf, type Receipt, type ReceiptCaps, type Take } from "./receipts.ts";
import { layerCharge } from "./memorySize.ts";
import { forgetAllOps, forgetSceneOp, mapStepOps, memoryGrowth, type DoorTouch } from "./remember.ts";
import { meetOps } from "./meet.ts";
import { NO_TURN_ALERTS, type TurnAlertSink } from "../push/types.ts";
import { TurnWatch } from "./turnWatch.ts";
import { growthBound, layerCap, measuredFromStored, memoryReserves, scenesOverByNumbering, shareOp, shedOf, SizeGuard, storedBytes, touchedScenes, widestPerPlayerReserve, type FarJudge, type GuardMark } from "./sizeGuard.ts";
import { climbOf, fallsKept, fallsRestored, keptFrom, MOVED_SINCE, NOT_NEWEST, TRAPPED_ON_THE_WAY, partysGone, placedBack, plannedOn, poseRestore, posesAfter, ridesChanged, UndoStacks, withoutFallCards, type UndoEntry, type Walk } from "./undo.ts";
import { changedCreatures, describeHpEvent, describeOp, tallyOf, wingLabel } from "./undoLabels.ts";
import { undoScope } from "#shared/undoScope.ts";
import type { HistoryDirection, HistoryMessage, HistoryScope, OpAcknowledgment, StackHistoryCommand } from "#shared/undoContract.ts";
import { dmHistoryValues, dmPoseRestore } from "./undoDm.ts";
import { retainedSaveOutcome } from "#shared/saveOutcomes.ts";
import { soundDue, soundStep, type Playing } from "#shared/sound.ts";
import { isPlayingRefusal } from "#shared/reducer/sound.ts";
import { isStairsRefusal, restoredLinkWords, restoreStairsWords } from "#shared/rules/floorLinks.ts";
import { ownEntry } from "#shared/records.ts";
import { SAVE_CANNOT_REOPEN, type SaveOutcomeTransition } from "#shared/saveOutcomeContract.ts";
import { cutText, UNSTORABLE_TEXT, unstorableAt } from "#shared/storable.ts";
import { dbFields, errorCode, refusesContent } from "../dbErrors.ts";

/**
 * The single writer of one loaded room (design sections 7.2, 7.3, 7.6, 7.7,
 * 10.4 and 16.2).
 *
 * One queue carries ops, `hello`s and room-level commands, in the order of
 * the moments they arrived at. Each command is handled synchronously
 * against the staged state, so nothing can interleave between a snapshot
 * and the events after it. Every command belongs to the batch of the 20 ms
 * tick of the number clock it arrived in, which commits in one transaction
 * once that tick has passed. The queue does not wait for commits: the next
 * batch builds on the state the last one closed with, and commits run one
 * at a time in tick order, so nothing is published or acknowledged until
 * its rows and every earlier batch's are durable. After the commit, every
 * connection gets one `ev` with the batch's changes for its viewer plus
 * that client's acks and refusals, and every snapshot and resent ack the
 * batch's devices asked for is answered then too.
 */
export type Logger = Pick<FastifyBaseLogger, "info" | "warn" | "error" | "debug">;

export type ActorOptions = {
  batchMs: number;
  queueCap: number;
  /**
   * The snapshot's mark (#mark): every this many ms on the server clock,
   * offset per room by a hash of its id, the room builds its snapshot, and
   * every third mark writes it. Tests that want no mark pass a non-finite
   * one.
   */
  snapshotEveryMs: number;
  /** The rows stored since the last written snapshot past which any mark writes (SNAPSHOT_BACKSTOP_ROWS), lowered only by tests. */
  snapshotBackstopRows: number;
  /** Tests only: a write once this many ops were stored since the last one. Absent, or not finite, it is off. */
  snapshotOps?: number;
  /** Tests only: a write this long after the first batch with ops since the last one. Absent, or not finite, it is off. */
  snapshotIdleMs?: number;
  grantRecheckMs: number;
  /** How often the room's previews and rosters are swept by the clock (ephemeral.ts sweepPreviews): once a second. Null for none, for a test that sweeps by hand. */
  previewSweepMs: number | null;
  roomOpsPerSec: number;
  /** The room storage quota. 0 disables the read-only switch. */
  quotaBytes: number;
  retryBaseMs: number;
  retryMaxMs: number;
  now: Clock;
  /**
   * The clock room numbers follow (docs/design/design-v1-room-count.md): each
   * number a device gets is at least its reading, and batches close on its
   * grid of `batchMs`. Null reads `now`. Tests that pin small numbers pass
   * one that stands still, with `standingClock`, so numbers count by one and
   * a batch closes `batchMs` after it opens. Any clock passed is one apart
   * from `now`, the same function too.
   */
  numberClock: Clock | null;
  /**
   * Tests only: the room's clocks may stand still while its timers run, as
   * a hand-moved clock or a standing number clock does, so a batch timer
   * that fires with the number clock where it was armed makes the batch due
   * at once (#armTimer). Absent, as on every room the server runs, a timer
   * that fires short of its tick always waits once more.
   */
  standingClock?: boolean;
  /**
   * Tests only: a walk that needs the batch's sight commits the batch first
   * and runs after it, as before the steps ran in place, so a test can hold
   * the two builds' stored rows side by side.
   */
  walkCloses: boolean;
  /** The size guard's byte limits (design 10.5) and the stored bound a batch's close sheds to (#shed), lowered only by tests that fill a room. */
  sizeLimits: { stateLimit?: number; sceneLimit?: number; storedLimit?: number };
  /** The dice's draw (docs/design/design-v1-dice.md 4.2). Only tests script it. */
  draw: Draw;
  /** The receipt caps (docs/design/design-v1-dice.md 1.2), lowered only by tests that fill a room's day. */
  receiptCaps: Partial<ReceiptCaps>;
  /** The map step (remember.ts), which only tests replace, to make its op one the schema or the reducer refuses. */
  mapStep: typeof mapStepOps;
  /** A scene's forgetting when its map step op is refused (remember.ts forgetSceneOp), which only tests replace, to make it refused too. */
  forgetScene: typeof forgetSceneOp;
  /** The meet step (meet.ts), which only tests replace, to make it throw. */
  meetStep: typeof meetOps;
  /** The memory estimate's scan (remember.ts), which only tests wrap, to see which scan each estimate asks for. */
  memoryGrowth: typeof memoryGrowth;
  /** The build of the snapshot a room's first commit here carries (#countSnapshot), which only tests replace, to make it throw. */
  snapshotJson: typeof snapshotJson;
  /** A mark's build of the snapshot, in pieces read across turns (#mark), which only tests replace, to see each build. */
  snapshotSlices: typeof snapshotSlices;
  /** Asked before each write to the log archive (persistence.ts ArchiveGuard). The app passes the asset volume's free-disk check. */
  archiveGuard: ArchiveGuard;
  /**
   * The server's ANIMATED_MAPS switch (server/config.ts animatedMapsOn).
   * Off, no op may bring in a video the room does not already name
   * (shared/permissions.ts PermissionDeps.animatedMaps).
   */
  animatedMaps: boolean;
  /**
   * The server's ROOM_SOUND switch (server/config.ts roomSoundOn). Off, no op
   * may add, edit or play a sound file (shared/permissions.ts
   * PermissionDeps.roomSound), the server's tick never runs, and a room
   * loads with any sound that names a file stopped.
   */
  roomSound: boolean;
  /**
   * The id gate (createIds.ts) on a new thing's id. Off only in tests that
   * send fixture ids, which are neither version 7 nor sealed under a key,
   * and then no id is recorded.
   */
  idGate: boolean;
  /** The ROOM_SECRET_KEY the room's id keys derive from (idKeys.ts). Tests run with the development key. */
  idSecret: Buffer;
  /**
   * Whether a room stored below SEALED_IDS_SNAPSHOT_VERSION gives its ids
   * anew as it loads (reid.ts), which stores it at today's version. Off
   * only in tests of an older format's first commit, which that snapshot
   * takes the place of.
   */
  reidAtLoad: boolean;
  /**
   * Where the room's turn watch hands each turn alert
   * (docs/design/design-v1-turn-alerts.md 4.7): the push sender while the
   * server's TURN_ALERTS switch is on. With NO_TURN_ALERTS the room keeps
   * no watch at all.
   */
  turnAlerts?: TurnAlertSink;
};

/** How often a loaded room builds its snapshot (#mark), whatever changed. */
export const SNAPSHOT_EVERY_MS = 10_000;

/** How many rows stored since the last written snapshot make any mark write, not only every third. */
export const SNAPSHOT_BACKSTOP_ROWS = 2_000;

/**
 * Where a room's marks fall in their period: a fixed hash of its id
 * (32-bit FNV-1a), so rooms loaded together build at different times.
 */
export function markOffset(roomId: string, every: number): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < roomId.length; i++) {
    hash ^= roomId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % every;
}

export const DEFAULT_ACTOR_OPTIONS: ActorOptions = {
  batchMs: 20,
  queueCap: 500,
  snapshotEveryMs: SNAPSHOT_EVERY_MS,
  snapshotBackstopRows: SNAPSHOT_BACKSTOP_ROWS,
  grantRecheckMs: 60_000,
  previewSweepMs: 1_000,
  roomOpsPerSec: 60,
  quotaBytes: 0,
  retryBaseMs: 250,
  retryMaxMs: 5_000,
  now: Date.now,
  numberClock: null,
  walkCloses: false,
  sizeLimits: {},
  draw: serverDraw,
  receiptCaps: {},
  mapStep: mapStepOps,
  forgetScene: forgetSceneOp,
  meetStep: meetOps,
  memoryGrowth,
  snapshotJson,
  snapshotSlices,
  archiveGuard: ARCHIVE_ALWAYS,
  animatedMaps: false,
  roomSound: false,
  idGate: true,
  idSecret: DEVELOPMENT_ROOM_SECRET_KEY,
  reidAtLoad: true,
  turnAlerts: NO_TURN_ALERTS,
};

export type ActorDeps = {
  pool: Pool;
  info: RoomInfo;
  log: Logger;
  budget: SnapshotBudget;
  /** The server's preview memory pool, which every room shares (budgets.ts PreviewPool). A pool of the room's own otherwise. */
  previews?: PreviewPool;
  gateway: RoomGateway;
  options?: Partial<ActorOptions>;
  /** Called whenever the room may be idle: no sockets, nothing queued, nothing in flight. */
  onIdle?: (actor: RoomActor) => void;
  /** The manager's, so shutdown can wait for a closing socket's last-seen stamp. An actor of its own otherwise. */
  closeWrites?: CloseWrites;
  /** What the room keeps of the batches the database refused, the manager's (RefusalRecord). Without one a refused batch only retries. */
  refusals?: RefusalRecord;
};

/**
 * A culprit of a refused batch (docs/design/design.md 7.2): its sender, a
 * member or one HTTP roster change, the op it names when a member sent
 * it, its signature, what failed and where, and for a join the member it
 * would add (joinKey).
 */
export type Culprit = { sender: string; member: { key: ClientKey; n: number; memberId: string; player: boolean } | null; signature: string; join: string | null };

/** A probe's culprits as read by the room's record (RefusalRecord.judge): reload, or keep retrying for `reason`. */
export type Judgment = { reload: true } | { reload: false; reason: string };

/**
 * What a room keeps across its loads of the batches the database refused
 * for what they hold (docs/design/design.md 7.2), held by its manager: the
 * refused ops not settled yet, each player's strikes, the room's reloads,
 * the last refused batch's signature, and a count since the server
 * started.
 */
export interface RefusalRecord {
  /** Whether a member's op is refused at the gate: `listed` while it is a culprit not settled, `struck` while its player is struck. */
  gate(key: ClientKey, n: number, memberId: string, player: boolean, now: number): "listed" | "struck" | null;
  /** A stored watermark of `key` at `n`: every refusal of the client's at or below it is settled. */
  settle(key: ClientKey, n: number): void;
  /** Reads a probe's culprits by the systematic rule and the bounds, and for a reload lists them and notes the reload and any strike. */
  judge(culprits: readonly Culprit[], now: number): Judgment;
  /** Whether a join with this key (joinKey) was refused for the room within the last 10 minutes. */
  joinRefused(key: string, now: number): boolean;
  /** Counts one more refused batch, and answers the count since the server started. */
  count(): number;
  /** The count since the server started. */
  readonly refused: number;
  /** Has the manager unload the room once its shutdown ends, so the next socket loads it afresh. */
  reload(): void;
}

/** The actor stamped on roster ops the server applies on its own (design 8.1: roster changes come over HTTP). */
export const SERVER_ACTOR: Viewer = { memberId: "server", role: "dm" };

export class SysOpRefused extends Error {
  readonly code: RefusalCode;
  constructor(code: RefusalCode, message: string) {
    super(message);
    this.name = "SysOpRefused";
    this.code = code;
  }
}

/**
 * A roster change the database refused for what it holds (#probe): the
 * room refused it and reloaded, and trying it again would meet the same
 * refusal, so its request is answered as failed rather than busy.
 */
export class SysOpUnstorable extends SysOpRefused {
  constructor() {
    super("invalid", OP_FAULT_WORDS);
    this.name = "SysOpUnstorable";
  }
}

/**
 * A room whose replay stopped early holds a state that is missing the ops
 * after the failure, while their rows still sit in the database. Any write
 * would reuse their sequence numbers, so the room refuses every change,
 * roster changes from the server included.
 */
export class RoomReplayFailed extends SysOpRefused {
  constructor(roomId: string) {
    super("forbidden", `room ${roomId} could not be fully loaded and is read-only`);
    this.name = "RoomReplayFailed";
  }
}

export class ActorClosedError extends Error {
  constructor(roomId: string) {
    super(`room ${roomId} is no longer loaded`);
    this.name = "ActorClosedError";
  }
}

/**
 * A client's op numbers: `staged` the highest the room has handled, `closed`
 * the highest in a batch that has closed, and `committed` the highest in a
 * batch that has landed.
 */
type Watermark = { sessionId: string; clientId: string; staged: number; closed: number; committed: number };

/**
 * The room as a reader that arrived at a moment answers from (RoomActor.asOf):
 * the committed state after every batch through `tick`, its storage seq,
 * the number its frames carried, and `through`, where reads of the log and
 * receipts stop.
 */
export type RoomView = { readonly tick: number; readonly state: RoomState; readonly seq: number; readonly pub: number; readonly through: number };

/** How long published views are kept by their tick, past which a reader that asks then answers busy. One that waits takes its view whenever its tick is covered. */
export const RETAIN_MS = 2_000;
/** The most readers a room holds waiting for their view, past which one answers busy. */
export const MAX_WAITING_READERS = 200;
/** How long after its arrival a waiting reader gives up. */
export const READER_DEADLINE_MS = 10_000;
/** The most views the ring keeps: every tick within RETAIN_MS at the 20 ms grid, plus the newest one older. */
export const MAX_VIEWS = 102;

/**
 * The most live frames a socket's queue holds while their tick is not yet
 * covered (RoomActor.ephemeral), and their charges by kind (gestures.ts
 * heldCharge), never their bytes: a full socket's (design 7.6), over the
 * 140 frames and about 364 KiB its previews send at their most in
 * RETAIN_MS, and an off socket's, within its 64 KiB.
 */
export const MAX_HELD_FRAMES = 160;
export const MAX_HELD_BYTES = 400 * 1024;
export const MAX_HELD_BYTES_OFF = OFF_ALLOWANCE_BYTES;

/**
 * The most a room's held frames may send any one receiver once their tick
 * is covered, each counted at its most by its kind and what its routing
 * may cancel (gestures.ts heldSends, chargeCancels), never by what it names:
 * about 26 group frames at 100 tokens. So a tick's release hands its 63
 * receivers at most 164 MiB of messages, and each receiver 2.6 MiB, far
 * below a socket's send buffer bound (ws.ts DEFAULT_BUFFERED_LIMIT). Moves
 * take the place of older ones while they wait (heldSlot), and a gesture
 * whose start and end both wait goes whole, so a room's honest drags
 * through a stalled tick hold a few frames each.
 */
export const MAX_ROOM_HELD_SENDS = 2_660 * 1024;
/**
 * The share of the room's count one member's held frames may take, all its
 * sockets together (D-261126-265, D-261126-271): over what an honest
 * member's devices hold through a stall (gestures.ts HONEST_MEMBER_SENDS,
 * 1,043 KiB). So one member's frames, whatever they show, never drop
 * another's, and two members at their share still leave a third its
 * drag's start and move. A DM's view as a player counts as the DM.
 */
export const MEMBER_HELD_SHARE = 1_080 * 1024;

/** A socket's held frames in arrival order, their charges, and the member whose share they count in (MEMBER_HELD_SHARE). */
type HeldQueue = { list: HeldFrame[]; bytes: number; readonly member: string };

/** A reader waiting for its tick to be covered (RoomActor.asOf): its tick, its answer, its deadline, and the end of its abort's watch. */
type Waiter = { a: number; resolve: (view: RoomView) => void; reject: (err: Error) => void; timer: NodeJS.Timeout; stop: () => void };

/** A live frame as a socket sent it. */
type EphMessage = { sceneId: string; e: EphEvent | GroupFrame };
/** Where a DM sends players' maps: a frame of Follow me, Bring everyone here or a ping's Look here. */
type FocusEvent = Extract<EphEvent, { k: "focus" }>;


/** The kinds an off socket may not send (design 7.6): every drag, ruler and area preview. */
function previewKind(e: EphEvent | GroupFrame): boolean {
  return e.k.startsWith("drag") || e.k === "groupEnd" || e.k.startsWith("ruler") || e.k.startsWith("aoe");
}

/** A reader the room cannot answer as of its arrival: too old, past the waiting bound, past its deadline, or the room closed. Answered 503 `busy`. */
export class ViewBusyError extends Error {
  readonly retryAfter = 1;
  constructor(reason: string) {
    super(reason);
    this.name = "ViewBusyError";
  }
}

/**
 * A client's gesture whose asks are still coming (#answerAsk): its undo
 * group, the part it waits for next, when its last part came, the room as
 * its ops so far would leave it, and each layer's estimate with their
 * growth.
 */
type AskChain = { group: string; next: number; at: number; state: RoomState; totals: Map<string, number>; over: boolean; wing?: WingFootprint };

/**
 * An ask being read (#readAsk): the op and where its sender stands, its
 * chain, the next of its ops to read, the context they read in, the
 * clocks it arrived at, which its answer's number comes from, and a
 * wing's refusal.
 */
type AskRead = { key: ClientKey; wm: Watermark; n: number; op: OpOf<"build.ask">; group: string; viewer: Viewer; chain: AskChain; next: number; ctx: { seq: number; at: string }; moment: Moment; refused?: string };

/** How long a gesture's asks wait for their next part before the server lets them go (MD4-ASTRA-6): the device sends every part at once. */
export const ASK_CHAIN_MS = 30_000;

/**
 * How long one turn of reading an ask runs before it lets the event loop
 * go, past the op it is reading (MD4-ASTRA-7). One op takes about as long
 * as a batch holding that op alone.
 */
const ASK_TURN_MS = 8;

/**
 * How long the drain handles queued commands in one turn of the event loop
 * before it lets the loop go, as an ask's reading does. The open batch
 * stays open meanwhile, and its timer does not close it while commands of
 * its tick wait.
 */
const DRAIN_TURN_MS = 8;

/**
 * How long one turn of a mark's snapshot build runs before it lets the
 * event loop go (#mark), as the drain's and an ask's turns do. A room near
 * its size line builds in a few turns instead of one long one.
 */
const SNAPSHOT_TURN_MS = 8;

/** How many closed batches may wait for their commits, half a second of ticks, before the drain waits for the oldest to land. */
export const MAX_PENDING_BATCHES = 25;

/**
 * How far a counted op's number may run ahead of the server's clock and
 * still be its lines' time (#atOf). Answers that share a millisecond run
 * ahead by one each, and a room whose numbers lead by more, after the clock
 * was set back, dates its lines by the clock.
 */
const AT_LEAD_MS = 1_000;

/** A room that loads with numbers this far ahead of the clock warns the operator once. */
const NUMBERS_AHEAD_WARN_MS = 5 * 60_000;

/** The failed attempt from which a batch's commit logs one error line with its code, about 28 s in (#runCommit). */
const COMMIT_FAILING_ATTEMPT = 10;

/** What a device is told when its op threw before it was staged (#commandFailed), or the database refused it (#probe). */
export const OP_FAULT_WORDS = "That change could not be made: something went wrong on the server.";
/** The third fault refusal within this window closes the device's socket (#faultsPastLimit). */
const FAULT_REFUSALS_WINDOW_MS = 60_000;
const FAULT_REFUSALS_BEFORE_CLOSE = 3;

/** The most of a fault's message and stack one log line keeps (#fault). */
const FAULT_MESSAGE_CHARS = 300;
const FAULT_STACK_CHARS = 2_000;

/**
 * An asset lookup that has started and whose op has not been processed yet
 * (docs/design/design-v1-dm-tools.md 3.19): the room's deletion generation when it
 * started, and the asset ids it reads.
 */
type Lookup = { gen: number; ids: ReadonlySet<string> };

/** What a deletion step on a loaded room runs: see RoomActor.deletionStep. */
export type DeletionRun<T> = (state: RoomState, seq: number) => Promise<{ deleted: readonly string[]; result: T }>;

type Command = (
  | { t: "op"; conn: Connection; n: number; raw: unknown; group: string | undefined; groupScope: "setup" | undefined; facts: Map<string, AssetFact>; lookup: Lookup | null; admitted?: Admitted | null; requeued?: boolean; lookupRefused?: true }
  | { t: "hello"; conn: Connection; clientId: string; resumeFrom: number; sceneId: string | undefined; ackDetails: boolean; sealIds: boolean; stored: number; admission: Admission }
  | { t: "snapshot"; conn: Connection; key: ClientKey; admission: Admission }
  | { t: "sys"; op: ServerOnlyOp; from: SysFrom; resolve: () => void; reject: (err: Error) => void }
  | { t: "step"; run: DeletionRun<unknown>; resolve: (value: unknown) => void; reject: (err: Error) => void }
  /** The server's music tick (docs/design/design-v1-music.md 6.4): its step is worked out when the queue reaches it, never before. `gone`: a member came back after the 15 minutes that stop the sound. */
  | { t: "soundTick"; gone?: true }
  /** A device's ask after a reconnect whether the room recorded its own uncertain creates' ids (#processIds). */
  | { t: "ids"; conn: Connection; k: number; ids: readonly string[] }
  /** The marked scenes' fixed shares, written at a room's first load on this format (#processShare). */
  | { t: "share" }
) & {
  /** The clocks when it was queued (#enqueue), which it is handled with, however long it waited. */
  moment?: Moment;
  /** A socket's command's arrival on that socket's own clock, which its op rate reads (Connection.now). */
  socketAt?: number;
};

type StepCommand = Extract<Command, { t: "step" }>;

/**
 * Who submitted a server-only op (RoomActor.sys): `gateway` for a roster
 * change an HTTP request made, which can be refused for what it holds
 * (docs/design/design.md 7.2), and `server` for the room's own keeping, a
 * step, such as a kind the grants no longer hold or an image cleanup.
 */
export type SysFrom = "gateway" | "server";

/**
 * The command a piece of a batch came from (docs/design/design.md 7.2, the
 * probe): a member's op by its client key and `n`, or a roster change an
 * HTTP request made. Steps have none: the close's and a walk's server ops,
 * the server's own `sys` commands, the music's tick and a scene's share.
 * `order` is the order the room handled the commands in, and `kind` the
 * op's type as sent.
 */
type Origin = { readonly order: number; readonly kind: string | undefined } & (
  | { readonly sender: "member"; readonly key: ClientKey; readonly n: number; readonly memberId: string; readonly player: boolean }
  | { readonly sender: "gateway"; readonly id: number; readonly cmd: Extract<Command, { t: "sys" }> }
);

/** The server's clock and the number clock, read together, once for each command (#moment). */
type Moment = { now: number; number: number };

/**
 * A request a batch answers at its close (#answerReads): a snapshot, the
 * hello's or a delayed one's, with its place in the snapshot budget, the
 * ack of an op resent after its commit with the history after it, or a
 * device's `ids` ask (#processIds).
 */
type Read = { conn: Connection; key: ClientKey; resent?: number; admission?: Admission; ids?: { k: number; memberId: string; ids: string[] } };

/**
 * A snapshot request's place in the snapshot budget every room shares,
 * decided once, as it arrives at `at` (#admit). It fits, its spend counted
 * then, and the bytes it sends count once it is sent. Or the budget delays
 * it by `delay` ms, and it comes due on the clock from then (Delayed). The
 * publish that answers it carries this out and never asks the budget
 * again, so no room's work before then can change it. `resyncs` is how
 * many resyncs its socket had been sent as it arrived: one sent since
 * asks the client for a new hello, and the request is answered no more
 * (#resync).
 */
type Admission =
  | { at: number; resyncs: number; kind: "fits"; sent: (bytes: number) => void }
  | { at: number; resyncs: number; kind: "waits"; delay: number; wait: Delayed };

/**
 * What the room keeps of one wait of a delayed snapshot request of an
 * open socket (#awaitDue): from its arrival or its last due time until it
 * comes due, until a newer request of its client takes its place, or until
 * its socket closes. The budget holds the request itself (`request`). `ended`
 * is that moment on the server's clock, the last its `wait` frames are
 * sent for (`end`), and `next` the timer of the next one (#sendWaits). A
 * resync of its socket leaves it to come due with no answer (#resync).
 * `joined` says the command that answers it is in the queue at the moment
 * numbered `after`, so the snapshot it comes due to joins the queue behind
 * that command.
 */
type Delayed = {
  conn: Connection;
  request: WaitingRequest;
  ended: number | null;
  next: NodeJS.Timeout | null;
  end: (at: number) => void;
  joined: (after: number) => void;
};

/**
 * Where a batch's explore and map steps last ran (#stepInPlace): the state
 * they left, how far into `touched` and `doors` they read, and how many
 * answers came before them. A batch with no walk that needs its sight
 * keeps the start it opened with.
 */
type StepCursor = { before: RoomState; touched: number; doors: number; answered: number };

type Batch = {
  /** Its map step measured every memory layer, so its commit settles a measure the room owed (#capsPending). */
  measured?: true;
  /** The last command whose reduce changed the room's name, null for a step, absent while none did: the name is probed with it. */
  nameFrom?: Origin | null;
  /** The tick on the number clock whose commands the batch holds (#tickOf). */
  tick: number;
  history?: Map<string, HistoryMessage>;
  before: RoomState;
  ops: OpRecord[];
  touched: EntityKey[];
  global: boolean;
  acks: Map<ClientKey, number[]>;
  ackDetails: Map<ClientKey, OpAcknowledgment[]>;
  rejects: Map<ClientKey, Reject[]>;
  /** What each client's undos and redos in the batch took back, for its toast. */
  restored: Map<ClientKey, Restored[]>;
  /** Each player client's ops whose trap step refuses their Undo move, for the bar (docs/design/design-v1-traps.md 6.5). */
  trapped: Map<ClientKey, number[]>;
  /** Each client's ops that wrote a sync record without `at`, with the `at` written (docs/design/design-v1-resync.md 3.4). */
  stamped: Map<ClientKey, Stamped[]>;
  /** Each player client's walks the real build stopped short, landed at their last clear spot (docs/design/design-v1-map-discovery.md 6). */
  blocked: Map<ClientKey, number[]>;
  /** The doors players' `door.set` touched, whose remembered states the map step drops (5.3, MD-O-6). */
  doors: DoorTouch[];
  /** The running estimate of each layer's memory since the step cursor, by layerKey (5.3, the ask): what it holds plus what each op could add. */
  estimate: Map<string, number>;
  watermarks: Map<ClientKey, number>;
  /** The requests answered once the batch commits, in the order they came. */
  reads: Read[];
  step: StepCursor;
  /** Sockets that close once this batch is published to them, each with its refusal of its third fault (#closeOnPublish). */
  closing: Connection[];
  sys: Array<{ resolve: () => void; reject: (err: Error) => void }>;
  /** The receipts of the tagged ops this batch settles (docs/design/design-v1-dice.md 1.2), durable with it. */
  receipts: Receipt[];
  /** The roll receipts its asks for saves took, durable with it. */
  takes: Take[];
  /** The ids its applied ops brought (createIds.ts), recorded with it. */
  ids: IdRow[];
  timer: NodeJS.Timeout | null;
  /** The close's moment on the server's clock (#closeMoment), which the previews its publish judges are timed by. */
  closeAt: number;
  /** Its timer has fired: it closes once no command of its tick waits to be handled or read (#closeIfDue). */
  due: boolean;
  /** Its timer fired under a test's standing clock before the clock reached its tick (#armTimer), so its view takes the tick the clock read (#runCommit). */
  standing?: true;
  /** How many members' ops the batch answered since it opened, taken or refused. */
  answered: number;
  state: RoomState;
  seq: number;
  /** The number the batch's frames carry, fixed at its close (#closeNumbers). */
  pub: number;
  /** The stored room number at its close, which the commit writes as `rooms.pub`. */
  stored: number;
};

/** `number` is the one the op's envelope took (#reduce). */
type Reduced = { ok: true; number: number; /** It wrote a Log line. */ logged?: true; /** It passed a concentration check (shared/reducer.ts Applied). */ answered?: true; inverse: RestoreEntry[] | null; changed: boolean; trapped?: true; trapWrote?: ReadonlySet<string>; walksDropped?: ReadonlySet<string>; falls?: FallRecord[] } | { ok: false; code: RefusalCode; message: string; ids?: readonly string[]; unseen?: true };

/** A walk's prepared result, which #reduce shows its judgment before the install. */
type Prepared = { state: RoomState; touched: readonly EntityKey[]; log: readonly LogEntry[] };

/** Whether a walk run after its steps changed what a player who owns nothing sees (#walkShows). */
type WalkJudge = (before: RoomState, result: Prepared) => boolean;

/** #reduce's answer for a walk its judgment found changing nothing a player sees: nothing was installed. */
const UNSEEN: Reduced = { ok: false, code: "invalid", message: "", unseen: true };

/** A viewer no member is, who owns nothing: what every player sees. */
const NOBODY: Viewer = { memberId: "", role: "player" };

/**
 * Everything the steps before a walk change (#stepInPlace), taken before
 * they run, so a walk refused or changing nothing a player sees puts them
 * back: the staged room, the batch's lengths, its global flag, step cursor
 * and memory estimate, and the size guard's own fields.
 */
type StepsMark = { batch: Batch; staged: { state: RoomState; seq: number }; ops: number; touched: number; doors: number; global: boolean; step: StepCursor; estimate: Map<string, number>; measured: boolean; guard: GuardMark };

/** What step 5 of the id gate reads a live op with (newIdPaths.ts): the op as sent, whether its socket holds a key, and what that socket holds. */
type FreshIds = { clientOp: Op; keyed: boolean; held: ReadonlyMap<EntityKey, unknown> | null };

const NO_ID_TIMES: ReadonlyMap<string, number> = new Map();

/**
 * The DM's ops that ask before players' remembered map is forgotten
 * (docs/design/design-v1-map-discovery.md 5.3): every op with a `forget` field,
 * the builder's tools, Clear the build, a paste and a Universal VTT import.
 * The DM's device sends a label or stamp edited from its panel with the
 * yes already, so it forgets silently, as every other op does.
 */
const ASK_OPS = new Set<Op["t"]>(["build.paint", "build.erase", "build.rect", "build.poly", "build.edge", "build.label", "build.clear", "build.walls", "build.stamps", "build.height", "build.stairs", "build.rough"]);

/** The refusal of a yes to forgetting that names a step no longer heading the stack (5.3). */
export const FORGET_STALE = "That is no longer the step you were asked about. Try again.";

/** A tagged op past admission (docs/design/design-v1-dice.md 1.2): whatever becomes of it from here writes its receipt. */
type Admitted = { memberId: string; player: boolean; tag: string; part: number };

/** Ops a room at its storage quota still accepts (design 10.5): deletions, and the one move a deletion needs first. A room whose replay failed accepts none. */
const DELETIONS = new Set<Op["t"]>([
  "token.delete",
  "scene.delete",
  // The players' scene is deleted only once they are moved (permissions.ts MOVE_PLAYERS_FIRST), so a full room must still move them. It writes one field of the room's meta, and adds nothing.
  "room.setPlayerScene",
  "character.delete",
  "monster.delete",
  "template.delete",
  "drawing.delete",
  "drawing.clear",
  "handout.close",
  "encounter.remove",
  "encounter.end",
  "fog.discard",
  "build.clear",
  "token.deleteMany",
  "journal.delete",
  "pin.remove",
  "roll.close",
  // A document's images are freed through the library's delete, which works at the quota too (docs/design/design-v1-pdf-handouts.md 3.3).
  "handoutDoc.delete",
  // The space a room at its quota most needs back, which a block's players may free too (docs/design/design-v1-companion-stat-blocks.md 3.6).
  "companionBlock.delete",
  // A player's Withdraw and the DM's Dismiss of an ask for saves free a waiting ask (docs/design/design-v1-player-save-spell.md 5.4).
  "cast.close",
  // A full room can always fall silent and free a sound's space (docs/design/design-v1-music.md 6.2). Quieter volumes pass
  // through quietensSound, and the server's tick is its own command.
  "music.stop",
  "music.pause",
  "loop.stop",
  "sound.stopAll",
  "sound.delete",
  "playlist.delete",
]);

/**
 * A volume op that only turns sound down, which a room at its quota still
 * accepts beside DELETIONS (docs/design/design-v1-music.md 6.2): every value
 * it sets is at most the current one, so nothing grows and a full room can
 * still quieten what plays.
 */
function quietensSound(op: Op, state: RoomState): boolean {
  const playing = state.playing;
  if (op.t === "sound.mix") {
    const volume = playing?.volume ?? { music: 100, effects: 100 };
    return (op.music === undefined || op.music <= volume.music) && (op.effects === undefined || op.effects <= volume.effects);
  }
  if (op.t === "loop.set") {
    const loop = playing && Object.hasOwn(playing.loops, op.id) ? playing.loops[op.id] : undefined;
    return loop !== undefined && op.volume <= loop.volume;
  }
  return false;
}

/**
 * A companion stat block's ops, which a player's save budget counts and the size refusals word for blocks, and every op
 * that writes a character's own stat block, removing it included (docs/design/design-v1-pc-stats.md 4.1), so creating and
 * deleting characters cannot churn stored blocks either.
 */
function isBlockOp(op: Op): boolean {
  return op.t === "companionBlock.create" || op.t === "companionBlock.update" || op.t === "companionBlock.delete" || writesPcStats(op);
}

/** A block save, which a guard's refusal answers in the block's own words (docs/design/design-v1-companion-stat-blocks.md 3.4). */
function isBlockSave(op: Op): boolean {
  return op.t === "companionBlock.create" || op.t === "companionBlock.update" || savesPcStats(op);
}

/** A sync record rides with the block and is written by the same people, so a patch naming it alone counts too (docs/design/design-v1-resync.md 4). */
function writesPcStats(op: Op): boolean {
  return (op.t === "character.create" && op.character.stats !== undefined) || (op.t === "character.update" && (op.patch.stats !== undefined || op.patch.ddbSync !== undefined));
}

/**
 * Removing a character's block and nothing else, which a room at its quota accepts as it accepts deleting a companion's,
 * so BLOCKS_AT_QUOTA's "Deleting a stat block still works" holds for both (docs/design/design-v1-companion-stat-blocks.md 3.6).
 */
function removesPcStats(op: Op): boolean {
  return op.t === "character.update" && op.patch.stats === null && Object.keys(op.patch).length === 1;
}

/** A character's block written rather than removed: the size guard's refusal of it reads in the block's words. */
function savesPcStats(op: Op): boolean {
  return (op.t === "character.create" && op.character.stats !== undefined) || (op.t === "character.update" && ((op.patch.stats !== undefined && op.patch.stats !== null) || op.patch.ddbSync !== undefined));
}

const NO_FACTS: Map<string, AssetFact> = new Map();
const NO_IDS: ReadonlySet<string> = new Set();

export class RoomActor {
  readonly roomId: string;
  /** Never unloaded to make space. The admin page's pin changes it at once (RoomManager.setPinned). */
  pinned: boolean;
  readonly createdIp: string | null;
  readonly loadedAt: number;
  /** True when replay stopped early: the room serves reads only and writes no snapshots. */
  readonly replayFailed: boolean;
  lastOpAt: number;
  readOnly: boolean;
  retrying = false;
  #pool: Pool;
  #log: Logger;
  #budget: SnapshotBudget;
  #gateway: RoomGateway;
  #opts: ActorOptions;
  #onIdle: ((actor: RoomActor) => void) | undefined;
  #closeWrites: CloseWrites;
  #refusals: RefusalRecord | null;
  #committed: { state: RoomState; seq: number; pub: number; through: number };
  /** The stored room number the last commit wrote, which an abandoned batch's answers go back to. */
  #committedStored: number;
  #staged: { state: RoomState; seq: number };
  /**
   * The stored room number (counted.ts), which every row's envelope and
   * `rooms.pub` are written from, never `seq`, which storage alone reads. It
   * moves only for a member's op the room answers, taken or refused, and a
   * member change applied over HTTP (#countAnswer, #reduce), and at the
   * close of a batch that answered one (#closeNumbers), never for an op the
   * server makes to keep its books. The two are never compared.
   */
  #pub: number;
  /**
   * The highest number any device was sent or any answer took, in memory
   * only, so a device's read never moves what is stored. A counted answer
   * takes the larger of this plus one and the number clock. It rises
   * whenever #pub does, so it is never below it, and a load sets it to #pub:
   * the clock has passed every number handed out before.
   */
  #handed: number;
  #numberClock: Clock;
  /** Whether a test gave the room a number clock of its own (ActorOptions.numberClock), apart from the server's clock. */
  readonly #ownNumberClock: boolean;
  /** Whether a test said the room's clocks may stand still while its timers run (ActorOptions.standingClock). */
  readonly #standingClock: boolean;
  /** The clocks the command being handled was queued with, which its number, its lines' times and `lastOpAt` come from. */
  #moment: Moment | null = null;
  /** Who sent the command being handled (#originOf), null for a step, set by the drain as #moment is. */
  #origin: Origin | null = null;
  /** The command each op record, receipt, take and id row came from, by the piece itself (#tag): one with none is a step's. */
  #origins = new WeakMap<object, Origin>();
  /** How many commands the room has handled, which orders their origins. */
  #handled = 0;
  /** The published views readers answer from (#keepView), oldest first, the load's first until it ages out. */
  #views: Array<{ view: RoomView; load: boolean; link: ViewLink }>;
  /** Readers waiting for their tick to be covered (asOf), at most MAX_WAITING_READERS. */
  #waiting = new Set<Waiter>();
  /** Each socket's live frames held until their ticks are covered, in arrival order (ephemeral). */
  #held = new Map<Connection, HeldQueue>();
  /** What every held frame of the room may send one receiver at the most (MAX_ROOM_HELD_SENDS). */
  #heldSends = 0;
  /** The same for each member's held frames, by the member its queue counts for (MEMBER_HELD_SHARE). */
  #memberSends = new Map<string, number>();
  /** The steps before the walk being handled, until it installs (#markSteps): put back if it is refused or throws first. */
  #walkMark: StepsMark | null = null;
  /** Whether this load has logged a walk reduced again without its steps that still changed what players see. */
  #toldWalkMoved = false;
  /** Deletion steps waiting for the open batch to commit (#runStep), in the order they came. */
  #parked: StepCommand[] = [];
  /**
   * Whether the room was loaded from a snapshot below
   * NUMBERING_SNAPSHOT_VERSION, or one whose records its load dropped or
   * mended (LoadedRoom `strays`), and still needs one at today's version,
   * which its next commit carries (#countSnapshot).
   */
  #countSnapshotDue: boolean;
  /**
   * The room owes a measure of every memory layer against its cap: a
   * load's measure failed, here or at an earlier load (load). Every
   * snapshot carries it, so a restart measures again, until a commit whose
   * map step measured every layer (#remember) clears it.
   */
  #capsPending = false;
  /**
   * The ids this load gave anew (reid.ts), by their old ones, until the
   * oldest edit a page still sends could be: a DM's op naming an old one is
   * answered as naming the new one (#named). Only things no player could
   * name are renamed, so a player's op is never read through it.
   */
  #renamed: { ids: ReadonlyMap<string, string>; until: number } | null = null;
  /** The owed measure as the stored snapshot row holds it (caps_pending), so a stop stores the room once a batch that stored no op cleared it (#writeNow). */
  #storedCapsPending = false;
  #snapshotSeq: number;
  #opsSinceSnapshot = 0;
  #snapshotTimer: NodeJS.Timeout | null = null;
  /** The next mark's timer (#armMark), and the index on the room's grid of the last mark handled, null until the first is placed. */
  #markTimer: NodeJS.Timeout | null = null;
  /** The mark whose build is being read (#mark): a later mark's build takes its place. */
  #markBuild = 0;
  #lastMark: number | null = null;
  /** The quota check after a stored snapshot or a deletion (#recheckQuota), and whether another was asked for while it ran. */
  #quotaCheck: Promise<void> | null = null;
  #quotaAgain = false;
  /** Whether the last snapshot write failed, so a run of failures warns once. */
  #writesFailing = false;
  #snapshotting: Promise<void> | null = null;
  #batch: Batch | null = null;
  /** The closed batches whose commits have not landed, in tick order: the first is in flight, and the rest wait their turn. */
  #pending: Batch[] = [];
  #inFlight: Batch | null = null;
  #inFlightDone: Promise<void> | null = null;
  #queue: Command[] = [];
  #draining = false;
  /** The drain's next turn, once it let the event loop go with commands still queued (DRAIN_TURN_MS). */
  #drainTurn: NodeJS.Immediate | null = null;
  /** When this turn of the event loop's DRAIN_TURN_MS ends: set by its first drain, cleared once the loop reaches its immediates. */
  #turnEnds: number | null = null;
  /** The newest moment the drain took a command at, and the newest tick a batch closed at, which a delayed snapshot never goes behind. */
  #lastTaken: Moment | null = null;
  #lastClosedTick = Number.NEGATIVE_INFINITY;
  /** Whether this load has logged a batch closed with the clock short of its tick (#armTimer). */
  #toldClockBehind = false;
  #closed = false;
  #closing: Promise<void> | null = null;
  #watermarks = new Map<ClientKey, Watermark>();
  #connections = new Set<Connection>();
  #clients = new Map<ClientKey, Connection>();
  /** The current wait of each open socket's delayed snapshot request, by the key its client goes by (Delayed). */
  #delayed = new Map<ClientKey, Delayed>();
  /** How many resyncs each socket was sent, which its requests from before the latest go unanswered for (Admission). */
  #resyncs = new WeakMap<Connection, number>();
  /**
   * Table displays that have had a snapshot, the only ones DM sockets count.
   * A display is counted once it can receive events, not when its socket
   * opens: a DM device answers a rise in the count with its camera at once
   * (docs/design/design-v1-dm-tools.md 3.1), and a `view` that reached a display
   * still waiting for its snapshot was dropped, so a display that connected
   * or reconnected while following the DM showed Fit the map instead.
   */
  #shownDisplays = new WeakSet<Connection>();
  /** The last focus a DM's device sent while Follow me was on, kept for a player who arrives (#keepFocus, #catchUp), or null for none. */
  #lastFocus: { key: ClientKey; sceneId: string; e: FocusEvent } | null = null;
  /** Sockets that have had their first snapshot, after which alone a socket is caught up (#catchUp). */
  #arrived = new WeakSet<Connection>();
  #undo = new UndoStacks();
  #committedHistory = new Map<string, HistoryMessage>();
  /**
   * Ids of the log's lines the archive holds (room_log): read once as the
   * room loads, then each committed batch whose lines it wrote. A shed takes
   * only lines named here (#shed), so the archive's pages still hold them.
   */
  #archived = new Set<string>();
  /** Whether this load has logged that the room stays past its stored bound (#shed). */
  #toldStoredOver = false;
  #sentHistory = new WeakMap<Connection, number>();
  #groupScopes = new Map<ClientKey, { group: string; scope: HistoryScope; declared: boolean }>();
  /**
   * The creatures each client's newest HP gesture has reached. An entry for
   * several tokens reaches a creature once, however many of them play it,
   * and a player's device cannot always tell that two do (#hitAlready).
   * Kept past a socket's close, since the next one sends the rest of a
   * gesture again.
   */
  #hits = new Map<ClientKey, { group: string; by: Map<string, Hit> }>();
  /** Which tokens are behind their character's page, for the copies that follow a new name or picture on it. */
  readonly #pageCopies = new PageCopies();
  /** Each client's last Undo or Redo refused with FORGET_ASK, and the step it asked about (docs/design/design-v1-map-discovery.md 5.3). */
  #forgetAsks = new Map<ClientKey, { n: number; head: string }>();
  /**
   * Each client's gesture whose asks are still coming (`build.ask` with
   * `more`, AskChain). A chain ends at its last part, at the client's next
   * op of another group, at any refusal of the client's ops, when its
   * socket goes, and ASK_CHAIN_MS after its last part, so no abandoned
   * gesture keeps a copy of the room (MD4-ASTRA-6). A part that finds no
   * chain is refused with ASK_LOST, never read as a first part.
   */
  #asking = new Map<ClientKey, AskChain>();
  /**
   * Each client's undo group last refused with FORGET_ASK, whose later ops
   * go unmade with it unless they carry the yes (5.3): a gesture is asked
   * about once, and none of it applies before the answer. Cleared by the
   * client's next op of another group and when its socket goes.
   */
  #askRefused = new Map<ClientKey, string>();
  /**
   * Each client's undo group whose asks carried a wing's clear and were
   * answered, so the group's Setup step is named for the wing (undoLabels.ts
   * wingLabel) rather than for its first op. Cleared by the client's next op
   * of another group and when its socket goes, as #askRefused is.
   */
  #wingGroups = new Map<ClientKey, { group: string; sceneId: string }>();
  /**
   * When each session's last fault refusals came, for the throttle (#faultsPastLimit). Keyed by session and not
   * by client key: a client picks its own client id, so a key that held it would give each fresh id a throttle
   * of its own, and a map that grows with them. Gone with the room's unload.
   */
  #faultRefusals = new Map<string, number[]>();
  /**
   * The ask being read over several turns (#readAsk). The room's queue
   * waits on it as on a step, so its sender's later ops stay behind it.
   */
  #reading: AskRead | null = null;
  #sizes: SizeGuard;
  #roomRate: TokenBucket;
  /** Each player member's op rate across their sockets, made at their first op (#rateOf). */
  #memberRates = new Map<string, TokenBucket>();
  /** Each member's budget of block saves (docs/design/design-v1-companion-stat-blocks.md 3.5), made at their first save. */
  #blockSaves = new Map<string, TokenBucket>();
  /** Each member's budget of tagged ops (docs/design/design-v1-dice.md 4.4), by role, made at their first. */
  #rollBudgets = new Map<string, TokenBucket>();
  /** Every receipt younger than 24 hours, and the staged ones (docs/design/design-v1-dice.md 1.2). */
  #receipts: ReceiptBook;
  /** The ids of new things the room still refuses again, and the staged ones (createIds.ts). */
  #ids: IdGate;
  /** The room's id keys (idKeys.ts): each member's, sent to their keyed sockets and read by the gate, and the server's. */
  readonly #idKeys: RoomIdKeys;
  #recheckTimer: NodeJS.Timeout | null = null;
  #sweepTimer: NodeJS.Timeout | null = null;
  #previews: PreviewPool;
  #poolSockets = new WeakMap<Connection, PoolSocket>();
  #reconciling: Promise<void> | null = null;
  #visibleCache = new Map<string, { seq: number; ids: Set<string> }>();
  #stagedVisibleCache = new Map<string, { seq: number; ids: Set<string> }>();
  /**
   * The deletion barrier (docs/design/design-v1-dm-tools.md 3.19). An op's asset
   * facts are read before it joins the queue, so a deletion can run between
   * the read and the op. Each deletion takes a new generation, a counter of
   * its own since a deletion moves no room seq. `#lookups` holds every
   * lookup whose op is not processed yet, and `#deleted` keeps a deleted id
   * with its generation only while an older such lookup asked for it, so a
   * fact read before the deletion is dropped when its op arrives, and the
   * record never holds more than the outstanding lookups read.
   */
  #deletionGen = 0;
  #lookups = new Set<Lookup>();
  #deleted = new Map<string, number>();
  /** A deletion step's statement in flight: the queue waits for it. */
  #stepRunning: Promise<void> | null = null;
  /**
   * The server's music tick (docs/design/design-v1-music.md 6.4): the timer
   * that queues the next `soundTick`, when a member socket was last open
   * (the room's last commit at load, MUS-OPUS-16), and a refused step's
   * back-off: the `playing` rev it was refused at and until when, so a step
   * that keeps failing ticks once a minute at most, and logs once a run.
   */
  #soundTimer: NodeJS.Timeout | null = null;
  #soundTimerAt: number | null = null;
  #lastMemberAt: number;
  #soundBackoff: { rev: number; until: number } | null = null;
  /** The run whose refused step was logged last, so a step that keeps failing logs once a run. */
  #soundRefusedRun: string | null | undefined = undefined;
  /** The room's turn alerts (turnWatch.ts), from the end of its load on, and none with the server's switch off. */
  #turnWatch: TurnWatch | null = null;

  private constructor(deps: ActorDeps, loaded: Pick<LoadedRoom, "state" | "seq" | "pub" | "through" | "snapshotSeq" | "snapshotVersion" | "replayFailed" | "stateBytes" | "strays">, receipts: readonly ReceiptRow[], ids: { since: number | null; sealedSince?: number | null; rows: readonly IdRow[] } = { since: null, rows: [] }) {
    this.roomId = deps.info.roomId;
    this.pinned = deps.info.pinned;
    this.createdIp = deps.info.createdIp;
    this.readOnly = deps.info.readOnly || loaded.replayFailed;
    this.replayFailed = loaded.replayFailed;
    this.#pool = deps.pool;
    this.#log = deps.log;
    this.#closeWrites = deps.closeWrites ?? new CloseWrites();
    this.#refusals = deps.refusals ?? null;
    this.#budget = deps.budget;
    this.#previews = deps.previews ?? new PreviewPool(DEFAULT_PREVIEW_POOL_MB, deps.log);
    this.#gateway = deps.gateway;
    this.#opts = { ...DEFAULT_ACTOR_OPTIONS, ...deps.options };
    this.#onIdle = deps.onIdle;
    this.loadedAt = this.#opts.now();
    this.lastOpAt = this.loadedAt;
    this.#lastMemberAt = deps.info.lastActiveAt ?? this.loadedAt;
    this.#committed = { state: loaded.state, seq: loaded.seq, pub: loaded.pub, through: loaded.through };
    this.#staged = this.#committed;
    this.#pub = loaded.pub;
    this.#handed = loaded.pub;
    this.#committedStored = loaded.pub;
    this.#numberClock = this.#opts.numberClock ?? this.#opts.now;
    this.#ownNumberClock = (this.#opts.numberClock ?? null) !== null;
    // The load's view answers every reader that arrived before it, since nothing changed while the room was unloaded.
    this.#views = [{ view: { tick: this.#readerTick(this.loadedAt), ...this.#committed }, load: true, link: wholeLink(this.#committed.state) }];
    this.#standingClock = this.#opts.standingClock === true;
    // A clock set back across a restart, or an imported file, leaves numbers ahead of it, and the room counts by one
    // until the clock passes them. The operator is told once, as the room loads.
    const aheadMs = loaded.pub - this.#numberClock();
    if (aheadMs > NUMBERS_AHEAD_WARN_MS) this.#log.warn({ roomId: this.roomId, aheadMs }, "room numbers are ahead of the server's clock: check the clock");
    // A room whose replay failed writes no snapshot at all, so a fixed build can still rebuild it from its rows.
    // From the numbering upgrade on, and so for the automatic Unconscious upgrade (persistence.ts automaticUpgrade): a
    // room loaded across it is saved with its first commit, so its converted ids are stored once. And across openings
    // between floors and walks that end with their turn, so an older build refuses a room once its first op of change
    // format 64, or of 65, is stored.
    // And across the DM's characters upgrade (dmCharactersUpgrade), so its marks and counts are stored once.
    // Or once its load dropped or mended records its stored state still holds (persistence.ts withoutStrays).
    this.#countSnapshotDue = !loaded.replayFailed && (loaded.snapshotVersion < DM_CHARACTERS_SNAPSHOT_VERSION || loaded.strays === true);
    this.#snapshotSeq = loaded.snapshotSeq;
    this.#opsSinceSnapshot = loaded.seq - loaded.snapshotSeq;
    this.#sizes = new SizeGuard(this.#opts.sizeLimits);
    this.#sizes.accept(loaded.state);
    this.#sizes.stateMeasured(measuredFromStored(loaded.stateBytes, loaded.state), loaded.state);
    // A room this build saved keeps its layers within their caps already. One from before measures every layer once, so
    // a map held above its scene's fixed share forgets its oldest tiles at the room's first batch.
    if (loaded.snapshotVersion >= PLAYER_LIMITS_SNAPSHOT_VERSION) this.#sizes.capsMeasured(loaded.state);
    // A room past the far line is told to its operator once, as it loads, and to its DM by the snapshot's `over`.
    if (this.#sizes.over > 0) this.#log.warn({ roomId: this.roomId, overBytes: this.#sizes.over }, "room is over its far size limit: creates and growing edits are refused until it is smaller");
    // A room saved before creature numbers may hold a scene their reserve puts over its limit, so the operator is told
    // once for each, as the room loads, by ids alone.
    for (const sceneId of scenesOverByNumbering(loaded.state, this.#sizes.sceneLimit)) {
      this.#log.warn({ roomId: this.roomId, sceneId }, "a scene is over its size limit once creature numbers are reserved");
    }
    // Every budget, window and receipt time a queued command meets reads the moment it arrived at (#time).
    const time = () => this.#time();
    this.#roomRate = new TokenBucket(this.#opts.roomOpsPerSec, this.#opts.roomOpsPerSec * 2, time);
    this.#receipts = new ReceiptBook(time, this.#opts.receiptCaps);
    // Who admitted a stored receipt is read from the member's kind now, which the DM grants keep (reconcileKinds).
    this.#receipts.load(
      receipts.map((r) => ({
        memberId: r.memberId,
        tag: r.tag,
        part: r.part,
        state: r.state,
        ...(r.seq !== null ? { seq: r.seq } : {}),
        ...(r.code !== null ? { code: r.code as RefusalCode } : {}),
        ...(r.message !== null ? { message: r.message } : {}),
        at: Date.parse(r.at),
        player: loaded.state.members[r.memberId]?.kind !== "dm",
        ...(r.ask ? { ask: r.ask } : {}),
      })),
    );
    this.#ids = new IdGate(time, ids.since, ids.sealedSince ?? null);
    this.#idKeys = new RoomIdKeys(this.#opts.idSecret, this.roomId);
    this.#ids.load(ids.rows);
    // A clock set back after this server first started on this build leaves the cutover ahead of it, and every id
    // dated before the cutover is refused until the clock passes it. The operator is told once, as the room loads.
    const cutoverAheadMs = ids.since === null ? 0 : ids.since - this.#opts.now();
    if (cutoverAheadMs > 0) this.#log.warn({ roomId: this.roomId, aheadMs: cutoverAheadMs }, "the ids cutover is ahead of the server's clock: check the clock");
    this.#recheckTimer = setInterval(() => void this.#recheckGrants(), this.#opts.grantRecheckMs);
    this.#recheckTimer.unref();
    if (this.#opts.previewSweepMs !== null) {
      this.#sweepTimer = setInterval(() => this.sweepPreviews(), this.#opts.previewSweepMs);
      this.#sweepTimer.unref();
    }
  }

  /** Loads the room (design 16.2) and reconciles its DM labels with the grants that exist. Null when the room has no snapshot. */
  static async load(deps: ActorDeps): Promise<RoomActor | null> {
    const roomId = deps.info.roomId;
    const opts = { ...DEFAULT_ACTOR_OPTIONS, ...deps.options };
    const stored = await loadRoom(
      deps.pool,
      roomId,
      (seq, reason) => {
        deps.log.error({ roomId, seq, reason }, "room replay failed, serving it read-only");
      },
      undefined,
      () => admitArchive(opts.archiveGuard, deps.log, roomId, opts.now),
    );
    if (!stored) return null;
    // The gate's rows first, from the ids the room held as stored, then the room's first load on this build gives its
    // ids anew (reid.ts), sealed under the server's key, before anything reads the receipts it rewrites.
    const ids = await loadIds(deps.pool, roomId, stored, opts.now());
    let loaded = stored;
    const reid = opts.reidAtLoad && reidDue(stored);
    let capsPending = stored.capsPending === true;
    let renamed: ReadonlyMap<string, string> = new Map();
    if (reid) {
      const serverKey = new RoomIdKeys(opts.idSecret, roomId).server.key;
      // The load stores the room at today's version, which a later load takes as having its memory layers within their
      // caps, so every load that gives ids anew measures them here first, on what it stores. Where the measure fails the
      // ids are given anew all the same, and the snapshot is marked as owing the measure (caps_pending), so each load's
      // first batch measures every layer until one commits.
      const capped = layersCapped(stored, opts, deps.log, roomId);
      capsPending = capped === null;
      // What to keep is read from the room as stored: an id players held only in a layer the measure forgot keeps it.
      const done = await reidRoom(deps.pool, roomId, capped ?? stored, () => sealedId(serverKey, opts.now()), stored.state, capsPending);
      loaded = done.loaded;
      renamed = done.renames;
      deps.log.info({ roomId, renamed: done.renamed, rows: done.rows, capsPending }, "room ids given anew at its first load on this build");
    }
    // The receipts younger than 24 hours, so a restart keeps the duplicate rule and the day's caps (docs/design/design-v1-dice.md 1.2).
    const receipts = await loadReceipts(deps.pool, roomId, new Date(opts.now() - DAY_MS));
    const info = await recheckQuotaOnLoad(deps, opts.quotaBytes);
    const archived = await archivedLines(deps.pool, roomId, loaded.state.log).catch((err: unknown) => {
      // Knowing of no line sheds none, which only leaves the room fuller.
      deps.log.warn({ err, roomId }, "archived log lines unread");
      return new Set<string>();
    });
    const actor = new RoomActor({ ...deps, info }, loaded, receipts, ids);
    actor.#archived = archived;
    // The load stored the room with its count, so no commit needs to carry a snapshot. The rest of what the stored
    // version decides, as whether the caps were measured, still goes by the version it had, but for a room that owes
    // its measure: its first batch measures every layer.
    if (reid) actor.#countSnapshotDue = false;
    if (renamed.size > 0) actor.#renamed = { ids: renamed, until: opts.now() + MAX_OP_AGE_MS };
    if (capsPending) {
      actor.#capsPending = true;
      actor.#storedCapsPending = true;
      actor.#sizes.capsUnmeasured();
    }
    await actor.reconcileKinds();
    // Only now, so nothing the load committed, as a kind its grants no longer hold, can alert (design-v1-turn-alerts.md 4.5).
    actor.#watchTurns();
    if (actor.#countedWrites()) actor.#scheduleCountedWrite();
    else actor.#armMark();
    // A room loaded long after its last commit starts silent, one loaded soon after catches up, and with the switch off
    // nothing that names a file plays (docs/design/design-v1-music.md 6.4). Its tick runs once now, sockets or none.
    if (!actor.replayFailed && soundOf(actor.#staged.state) !== null) actor.#enqueue({ t: "soundTick" });
    if (!actor.replayFailed && shareOp(actor.#staged.state) !== null) actor.#enqueue({ t: "share" });
    return actor;
  }

  /**
   * The committed state, its storage seq, `pub`, the number its last batch's
   * frames carried, and `through`, where reads of the log and receipts stop:
   * the stored number at that commit, at or above the number of every op the
   * state holds and below any op still staged. In a room whose replay
   * failed it stays where the replay stopped, since the stored number also
   * takes the numbers of the rows it could not replay.
   */
  get committed(): { state: RoomState; seq: number; pub: number; through: number } {
    return this.#committed;
  }

  get closed(): boolean {
    return this.#closed;
  }

  get connectionCount(): number {
    return this.#connections.size;
  }

  get queueLength(): number {
    return this.#queue.length;
  }

  /** Sessions with a socket open in this room right now, for the DM devices list. */
  openSessionIds(): Set<string> {
    const ids = new Set<string>();
    for (const conn of this.#connections) if (!conn.closed) ids.add(conn.sessionId);
    return ids;
  }

  /**
   * Members with a socket open. A table display is no member, so it is never
   * listed (docs/design/design-v1-dm-tools.md 3.1), and a DM's view as a player is
   * no socket of that player's (docs/design/design-v1-per-player-vision.md 7.4),
   * and one as the party or the TV is nobody's.
   * The `presence` message, the join page's Online tags and the music's
   * members rule all read it, so they always agree.
   */
  onlineMemberIds(): Set<string> {
    const ids = new Set<string>();
    for (const conn of this.#connections) if (!conn.closed && !conn.display && conn.previewBy === null) ids.add(conn.memberId);
    return ids;
  }

  /** Whether a member's page or a table display has a socket open. A DM's preview is nobody in the room. */
  #anyoneHere(): boolean {
    for (const conn of this.#connections) if (conn.previewBy === null) return true;
    return false;
  }

  /** Nothing to do and nobody listening: the manager may unload (design 16.2). */
  get idle(): boolean {
    return (
      this.#connections.size === 0 &&
      this.#queue.length === 0 &&
      this.#drainTurn === null &&
      this.#batch === null &&
      this.#pending.length === 0 &&
      this.#snapshotting === null &&
      this.#quotaCheck === null &&
      this.#stepRunning === null &&
      this.#parked.length === 0 &&
      this.#reading === null
    );
  }

  /** How many views the ring keeps (asOf), for its tests. */
  get viewCount(): number {
    return this.#views.length;
  }

  /** How many deleted asset ids the barrier keeps for outstanding lookups, for its tests. */
  get deletionRecordSize(): number {
    return this.#deleted.size;
  }

  /** How many delayed snapshot requests of open sockets the room follows, for its tests. */
  get delayedRequests(): number {
    return this.#delayed.size;
  }

  /** How many clients' gestures still ask or were refused, and whether an ask is being read, for its tests (MD4-ASTRA-6). */
  get askState(): { asking: number; refused: number; reading: boolean } {
    return { asking: this.#asking.size, refused: this.#askRefused.size, reading: this.#reading !== null };
  }

  // Connections.

  attach(conn: Connection): boolean {
    if (this.#closed) return false;
    const member = conn.previewBy === null && !conn.display;
    // Counted before this one comes in. A room that only a preview kept loaded had no tick that stops its music.
    const wereGone = member && this.#membersGone();
    this.#connections.add(conn);
    // A preview is nobody in the room: no one hears it open or close, and the music does not wait for it.
    if (conn.previewBy === null) {
      this.#broadcastPresence(conn);
      if (member) this.#lastMemberAt = this.#opts.now();
    }
    if (wereGone && !this.replayFailed && soundOf(this.#staged.state) !== null) this.#enqueue({ t: "soundTick", gone: true });
    this.#armSoundTick();
    return true;
  }

  /** When the next music tick is due, in the actor's clock, or null for none: for its tests. */
  get soundTickAt(): number | null {
    return this.#soundTimerAt;
  }

  /** The server's clock, the one every op's time reads, for the `time` frame (docs/design/design-v1-music.md 5.1). */
  serverTime(): number {
    return this.#opts.now();
  }

  detach(conn: Connection): void {
    if (!this.#connections.delete(conn)) return;
    const key = conn.key;
    if (key !== null) {
      if (this.#clients.get(key) === conn) this.#clients.delete(key);
      // A gesture's asks die with the socket that sent them: the device asks again on its next one (MD4-ASTRA-6).
      this.#asking.delete(key);
      this.#askRefused.delete(key);
      this.#wingGroups.delete(key);
    }
    // A socket's delayed request is found by its socket, not by Connection.key, which is null until its hello is handled.
    // Its client's close drops it. One the room closed waits on in the budget as it was, with nothing owed to the socket:
    // the moment the room closes a socket follows how far its queue has got, so it must not decide what the session's
    // budget spends or counts.
    for (const [request, delayed] of this.#delayed) {
      if (delayed.conn !== conn) continue;
      this.#delayed.delete(request);
      this.#letGo(delayed);
      if (conn.closedWith === null) this.#budget.drop(delayed.request.id, this.#opts.now());
    }
    // Its previews end on every screen, its held frames and rosters go, and only then its share of the preview pool.
    cancelPreviews(conn, this.#connections);
    const held = this.#held.get(conn);
    for (const frame of held?.list ?? []) this.#unhold(held!, frame);
    this.#held.delete(conn);
    conn.releasePreviews?.();
    if (conn.previewBy === null) {
      this.#broadcastPresence();
      // The members rule counts from the last member socket's close (6.4), and no tick runs in a room nobody is in.
      if (!conn.display) this.#lastMemberAt = this.#opts.now();
    }
    this.#armSoundTick();
    this.#maybeIdle();
    // A socket makes no HTTP request in its whole life, so the session's last
    // sight (the DM devices list) is stamped when it goes, not when it came.
    this.#closeWrites.run(
      () => this.#pool.query("update sessions set last_seen_at = now() where id = $1", [conn.sessionId]),
      (err) => this.#log.warn({ err, roomId: this.roomId }, "last seen update failed"),
    );
  }

  /**
   * A page's `turnSeen` (docs/design/design-v1-turn-alerts.md 4.5 step 4):
   * the member's own turn notice showed while the page was visible, so that
   * turn's alert is held back on every device of theirs. Not an op, so it
   * waits on nothing and stores nothing. One naming any other turn changes
   * nothing, and the socket is answered nothing either way.
   */
  turnSeen(conn: Connection, msg: { round: number; entry: string }): void {
    // A DM's view as a player carries that player's member id, so only the member's own sockets may speak for them.
    if (conn.display || conn.previewBy !== null) return;
    this.#turnWatch?.seen(conn.memberId, { round: msg.round, entry: msg.entry });
  }

  /**
   * The X-card (docs/design/design-v1-dm-tools.md 3.11) to every socket of the
   * room: DMs on any scene, players behind a blackout, and table displays.
   * The message names no one, the sender's own device gets it too, and
   * nothing about it is stored.
   */
  xcard(at: string): void {
    for (const conn of this.#connections) if (!conn.closed) conn.send({ t: "xcard", at });
  }

  /**
   * The `access` signal (design 10.2) to every DM socket that has its
   * snapshot. A socket still waiting for one asks the server for everything
   * once it opens, so it needs no signal.
   */
  notifyAccess(): void {
    for (const conn of this.#connections) {
      if (!conn.closed && conn.role === "dm" && conn.held !== null) conn.send({ t: "access" });
    }
  }

  /**
   * The `joinRequests` signal (docs/design/design-v1-join-requests.md 5.3)
   * to every DM socket that has its snapshot, never a table display or a
   * View as preview, which must learn nothing about who is asking. Both of
   * those read as `'player'` (connection.ts), so the role alone keeps them
   * out, as it does for `access`, and ws.itest.ts holds the rule.
   */
  notifyJoinRequests(): void {
    for (const conn of this.#connections) {
      if (!conn.closed && conn.role === "dm" && conn.held !== null) conn.send({ t: "joinRequests" });
    }
  }

  closeSockets(filter: SocketFilter, code: number): void {
    for (const conn of this.#connections) {
      if ("all" in filter || filter.sessionIds.includes(conn.sessionId)) conn.close(code);
    }
    if (code === CLOSE.grantRevoked) void this.reconcileKinds();
  }

  // Inbound messages. Each one runs its database reads first, then joins the queue.

  async hello(conn: Connection, msg: { clientId: string; resumeFrom: number; sceneId?: string | undefined; ackDetails?: true | undefined; sealIds?: true | undefined; opVersion?: number | undefined }): Promise<void> {
    const key = clientKey(conn.sessionId, msg.clientId);
    const fresh = conn.helloCount === 0;
    if (fresh) conn.pausesFirst = !conn.display && (conn.role !== "dm" || conn.previewBy !== null) && !rereadsLogPages(msg.opVersion);
    conn.helloCount++;
    conn.opVersion = msg.opVersion;
    if (conn.closed) return;
    // The budget every room shares is asked as the hello arrives, before its watermark read, so the work of this room or
    // another one the session is in, and how long the shared pool keeps the read waiting, cannot change its answer
    // (Admission). A hello takes the place of its client's delayed request then too, instead of spending the budget
    // twice, so how long its turn in the queue takes never lets that request run first. A preview's request goes by its
    // socket's own key (Connection.key once its hello is handled).
    const at = this.#opts.now();
    const request = conn.previewBy === null ? key : `preview|${conn.id}`;
    // A hello older than an open socket of its client, its current one or one whose snapshot request waits, leaves that
    // socket's request alone and is refused below, as #processHello would refuse it: under the same key, its own request
    // would take the newer one's place in the budget.
    const stale = this.#newerOf(conn, key) !== null;
    if (!stale) {
      // Found by its id in the budget, so a hello finds its client's request after the room unloaded and loaded again.
      this.#budget.drop(this.#requestId(request), at);
      const replaced = this.#delayed.get(request);
      if (replaced) {
        this.#delayed.delete(request);
        this.#letGo(replaced);
      }
    }
    // A hello past the abuse rule closes the session's sockets in this room as it arrives, so the sockets that close are
    // the ones open then, never one that came while the hello waited its turn in the queue.
    if (fresh && this.#pastAbuseRule(conn, at)) {
      this.closeSockets({ sessionIds: [conn.sessionId] }, CLOSE.abuse);
      return;
    }
    if (stale) {
      conn.close(CLOSE.replaced, "a newer socket holds this client");
      return;
    }
    // A socket closed before its hello joins the queue keeps what the budget spent for it, and a delayed request of one
    // the room closed comes due as it would have (detach).
    const admission = this.#admit(conn, request, at);
    // A request that would wait past its session's or address's bound on requests waiting at once
    // (SnapshotBudget.mayWait) closes its socket as it arrives, as a socket past its frame budget closes (ws.ts).
    if (admission === null) {
      conn.close(CLOSE.abuse, "too many waiting");
      return;
    }
    let stored = 0;
    // A preview sends no ops, so it has no watermark to read (docs/design/design-v1-per-player-vision.md 7.4).
    if (conn.previewBy === null && !this.#watermarks.has(key)) {
      try {
        stored = await readWatermark(this.#pool, this.roomId, { sessionId: conn.sessionId, clientId: msg.clientId });
      } catch (err) {
        // Guessing 0 could strand the client behind a gap forever, so the
        // socket is dropped and the client's reconnect tries again.
        this.#log.warn({ err, roomId: this.roomId }, "watermark read failed");
        conn.close(1011, "try again");
        return;
      }
    }
    if (conn.closed) return;
    const moment = this.#clocks();
    this.#enqueue({ t: "hello", conn, clientId: msg.clientId, resumeFrom: msg.resumeFrom, sceneId: msg.sceneId, ackDetails: msg.ackDetails === true, sealIds: msg.sealIds === true, stored, admission }, moment);
    if (admission.kind === "waits") admission.wait.joined(moment.number);
  }

  /** `group` is the undo group the client sent the op under (design 7.7): ops of one gesture undo as one step. */
  async op(conn: Connection, n: number, sent: unknown, group?: string, groupScope?: "setup"): Promise<void> {
    if (this.#queue.length >= this.#opts.queueCap || this.#closed) {
      conn.send({ t: "retry", n, code: "busy" });
      return;
    }
    const raw = this.#named(conn, sent);
    const ids = [...new Set([...assetIdsOf(raw), ...this.#restoreAssetIds(conn, raw)])];
    let facts = NO_FACTS;
    let lookup: Lookup | null = null;
    if (ids.length > 0) {
      // The asset lookup is a database read, so an op over its socket's lookup rate is turned away before it: a flood
      // of asset ops must not hold the pool connections this room's commits need. The rate is the socket's own, spent
      // as its asset ops arrive, so the check reads nothing of how far the queue has got. The op turned away still
      // joins the queue, with no lookup, where it counts toward the abuse rule and is answered `busy` in its turn.
      if (!conn.lookupRate.take()) {
        this.#enqueue({ t: "op", conn, n, raw, group, groupScope, facts: NO_FACTS, lookup: null, lookupRefused: true });
        return;
      }
      // Registered with the deletion generation before the read starts, in
      // this same synchronous step, so no deletion can run between the two
      // and find the lookup missing.
      lookup = { gen: this.#deletionGen, ids: new Set(ids) };
      this.#lookups.add(lookup);
      facts = await loadAssetFacts(this.#pool, ids).catch((err: unknown) => {
        this.#log.warn({ err, roomId: this.roomId }, "asset lookup failed");
        return new Map<string, AssetFact>();
      });
    }
    if (conn.closed || this.#queue.length >= this.#opts.queueCap || this.#closed) {
      if (lookup) this.#endLookup(lookup);
      if (!conn.closed) conn.send({ t: "retry", n, code: "busy" });
      return;
    }
    this.#enqueue({ t: "op", conn, n, raw, group, groupScope, facts, lookup });
  }

  /** A DM's op as the room names its things now, through the ids its load gave anew (#renamed) while they last. */
  #named(conn: Connection, raw: unknown): unknown {
    const renamed = this.#renamesFor(conn);
    return renamed === null ? raw : renamedOp(raw, renamed);
  }

  /** The ids this load gave anew, by their old ones, as far as a connection reads through them: a DM's, while they last (#renamed). */
  #renamesFor(conn: Connection): ReadonlyMap<string, string> | null {
    const renamed = this.#renamed;
    if (renamed === null || conn.role !== "dm" || conn.previewBy !== null) return null;
    if (this.#opts.now() > renamed.until) {
      this.#renamed = null;
      return null;
    }
    return renamed.ids;
  }

  /**
   * The images the step an undo or a redo would take would put back, read
   * with the op's other asset facts, so a restore never brings back a
   * reference to an image deleted since (docs/design/design-v1-dm-tools.md 2.6).
   * The step, or what it would add, may change before the op is processed
   * (an op ahead of it in the queue). The queue step then answers `busy`,
   * and the client's retry reads again.
   */
  #restoreAssetIds(conn: Connection, raw: unknown): string[] {
    if (raw === null || typeof raw !== "object") return [];
    const { t, log, scope, head, discard } = raw as { t?: unknown; log?: unknown; scope?: unknown; head?: unknown; discard?: unknown };
    if ((t !== "undo" && t !== "redo") || log !== undefined) return [];
    if ((scope !== undefined && scope !== "play" && scope !== "setup") || discard === true || conn.display || conn.previewBy !== null) return [];
    if (conn.role !== "dm" && scope === "setup") return [];
    const step = this.#undo.peek(conn.memberId, t, scope ?? "play");
    if (!step || step.id !== head) return [];
    const entries = conn.role === "dm" ? dmPoseRestore(this.#staged.state, step.entries, step.values) : step.entries;
    return restoreAddedAssets(entries, this.#staged.state).map((ref) => ref.assetId.toLowerCase());
  }

  /**
   * Runs a deletion step on this room's queue (docs/design/design-v1-dm-tools.md
   * 3.19). A step that finds a batch being staged or a commit not yet landed
   * waits: the queue goes on with the commands of the step's own tick, which
   * may join its batch, and holds before the first of a later tick. Once
   * every batch through the step's tick has landed and none is open, it
   * runs, so the committed state `run` gets equals the staged one and
   * nothing it relies on can still be abandoned. If the room shuts down
   * first, the step is refused once and runs nothing. While `run` is
   * awaited the queue waits, so no op is applied meanwhile. The ids it
   * returns as deleted are recorded under a new deletion generation, and a
   * room that went read-only at its quota checks its size again at once.
   */
  deletionStep<T>(run: DeletionRun<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (this.#closed) {
        reject(new ActorClosedError(this.roomId));
        return;
      }
      this.#enqueue({ t: "step", run, resolve: resolve as (value: unknown) => void, reject });
    });
  }

  #runStep(cmd: StepCommand): void {
    if (this.#batch || this.#pending.length > 0) {
      // The batch closes at its own tick, not because of the step (#runParked runs it once every commit before it lands).
      this.#parked.push(cmd);
      return;
    }
    // Started in a microtask, so the queue is marked as held before `run` can settle, even by throwing at once.
    this.#stepRunning = Promise.resolve().then(async () => {
      let deleted = 0;
      try {
        const { deleted: ids, result } = await cmd.run(this.#committed.state, this.#committed.seq);
        this.#recordDeletion(ids);
        deleted = ids.length;
        cmd.resolve(result);
      } catch (err) {
        cmd.reject(err as Error);
      } finally {
        this.#stepRunning = null;
        this.#drain();
      }
      if (deleted > 0) await this.#recheckQuota();
    });
  }

  /**
   * Runs the first parked step once every commit before it has landed and
   * no batch is open, so the committed state it reads is the staged one
   * (#runStep). A batch of its tick opened meanwhile keeps it parked until
   * that batch lands too. True when one started, which holds the queue.
   */
  #runParked(): boolean {
    if (this.#parked.length === 0 || this.#batch || this.#pending.length > 0 || this.#stepRunning || this.#reading || this.#closed) return false;
    this.#runStep(this.#parked.shift()!);
    return true;
  }

  /** Keeps only the deleted ids an outstanding lookup, older than this deletion by construction, asked for. */
  #recordDeletion(ids: readonly string[]): void {
    if (ids.length === 0) return;
    const gen = ++this.#deletionGen;
    for (const raw of ids) {
      const id = raw.toLowerCase();
      for (const lookup of this.#lookups) {
        if (lookup.ids.has(id)) {
          this.#deleted.set(id, gen);
          break;
        }
      }
    }
  }

  /**
   * The op's facts as they stand at the front of the queue: a fact for an
   * asset deleted since its lookup started is dropped, so permissions answer
   * `gone` as for an asset that never existed. The lookup is done then, and
   * each deleted id no other older lookup asked for leaves the record.
   */
  #settleFacts(lookup: Lookup | null, facts: Map<string, AssetFact>): Map<string, AssetFact> {
    if (!lookup) return facts;
    let settled = facts;
    for (const id of lookup.ids) {
      const gen = this.#deleted.get(id);
      if (gen !== undefined && gen > lookup.gen && settled.has(id)) {
        if (settled === facts) settled = new Map(facts);
        settled.delete(id);
      }
    }
    this.#endLookup(lookup);
    return settled;
  }

  #endLookup(lookup: Lookup): void {
    if (!this.#lookups.delete(lookup)) return;
    for (const id of lookup.ids) {
      const gen = this.#deleted.get(id);
      if (gen === undefined) continue;
      let wanted = false;
      for (const other of this.#lookups) {
        if (other.gen < gen && other.ids.has(id)) {
          wanted = true;
          break;
        }
      }
      if (!wanted) this.#deleted.delete(id);
    }
  }

  /**
   * A live frame (design 7.6) as it arrives, `at` on its socket's clock,
   * which is the server's: a test may give a socket its own. A group frame
   * binds here to its gesture's roster (gestures.ts), and keeps that
   * version until it routes or drops. The socket layer has already counted
   * it against the socket's ephemeral rate.
   */
  ephemeral(conn: Connection, msg: EphMessage, at = conn.now()): void {
    if (conn.held === null) return;
    // An old page on an off socket still sends drags: they go nowhere, as a page told it is off sends none.
    if (conn.pace === "off" && previewKind(msg.e)) return;
    let version: RosterVersion | null = null;
    if (isGroupFrame(msg.e)) {
      const bound = conn.gestures.arrive(msg.e, at);
      // No room for its roster while every version is pinned: the frame goes, and its gesture asks again later.
      if (bound === "refused") return;
      version = bound;
    }
    // Under a number clock of a test's own, ticks do not follow the server's clock, so a frame routes as it arrives,
    // against the committed room.
    if (this.#ownNumberClock) {
      this.#route(conn, this.#committed.state, { sceneId: msg.sceneId, e: msg.e, version, at });
      return;
    }
    // Routed against the room as of its arrival, once that is covered (asOf), after the socket's frames before it. Until
    // then it waits in its socket's bounded queue, and past the bound it drops, as an empty bucket drops it.
    const arrived = this.#opts.now();
    const a = this.#readerTick(arrived);
    let frames = this.#held.get(conn);
    if (frames === undefined && this.#covered(a)) {
      this.#route(conn, this.#viewAt(a)?.state ?? null, { sceneId: msg.sceneId, e: msg.e, version, at });
      return;
    }
    // It waits in its kept form, charged by its kind and what its routing may cancel (gestures.ts holdFrame, chargeCancels).
    const frame = holdFrame(msg.sceneId, msg.e, version, arrived, a, at);
    frames ??= { list: [], bytes: 0, member: conn.previewBy ?? conn.memberId };
    if (this.#elided(conn, frames, frame)) return;
    const older = this.#replaced(frames.list, frame);
    chargeCancels(frame, frames.list, conn.previewsSent, older);
    const most = conn.pace === "off" ? MAX_HELD_BYTES_OFF : MAX_HELD_BYTES;
    const count = frames.list.length - (older ? 1 : 0);
    const freed = older?.sends ?? 0;
    const member = this.#memberSends.get(frames.member) ?? 0;
    if (
      count >= MAX_HELD_FRAMES ||
      frames.bytes - (older?.bytes ?? 0) + frame.bytes > most ||
      this.#heldSends - freed + frame.sends > MAX_ROOM_HELD_SENDS ||
      member - freed + frame.sends > MEMBER_HELD_SHARE
    ) {
      conn.gestures.release(version);
      return;
    }
    if (older) {
      frames.list.splice(frames.list.indexOf(older), 1);
      this.#unhold(frames, older);
      conn.gestures.release(older.version);
    }
    frames.list.push(frame);
    frames.bytes += frame.bytes;
    this.#heldSends += frame.sends;
    this.#memberSends.set(frames.member, member - freed + frame.sends);
    this.#held.set(conn, frames);
  }

  /** A held frame leaves its queue's counts: its charge, and what it may send, the room's and its member's. */
  #unhold(frames: HeldQueue, frame: HeldFrame): void {
    frames.bytes -= frame.bytes;
    this.#heldSends -= frame.sends;
    const left = (this.#memberSends.get(frames.member) ?? 0) - frame.sends;
    if (left > 0) this.#memberSends.set(frames.member, left);
    else this.#memberSends.delete(frames.member);
  }

  /**
   * A gesture's end or cancel whose start still waits, with nothing of the
   * gesture sent from the socket (D-261126-265): the gesture leaves the
   * queue whole, its moves included, and the end with it, and the rosters
   * they bound are let go. Receivers would only see it appear and vanish,
   * and the op shows where it ended. It reads that gesture alone.
   */
  #elided(conn: Connection, frames: HeldQueue, frame: HeldFrame): boolean {
    const slot = frame.slot;
    if (slot === null || !slot.closes || conn.previewsSent.has(slot.key) || !frames.list.some((f) => f.slot?.key === slot.key && f.slot.opens)) return false;
    for (let i = frames.list.length - 1; i >= 0; i--) {
      const held = frames.list[i]!;
      if (held.slot?.key !== slot.key) continue;
      frames.list.splice(i, 1);
      this.#unhold(frames, held);
      conn.gestures.release(held.version);
    }
    conn.gestures.release(frame.version);
    if (frames.list.length === 0) this.#held.delete(conn);
    return true;
  }

  /**
   * The held frame a newer one takes the place of (D-261126-208): its slot's
   * last frame, when that is a move, ruler or area the newer one may replace,
   * of the same token or id on the same floor. A start, an end, a cancel or
   * a move that carries a roster between them stays, and so the newer frame
   * waits after it.
   */
  #replaced(list: readonly HeldFrame[], frame: HeldFrame): HeldFrame | null {
    const slot = frame.slot;
    if (slot === null || !slot.replaces) return null;
    for (let i = list.length - 1; i >= 0; i--) {
      const older = list[i]!;
      if (older.slot?.key !== slot.key) continue;
      return older.slot.replaceable && older.sceneId === frame.sceneId && older.names === frame.names ? older : null;
    }
    return null;
  }

  /** Every socket's previews and rosters past their age go, by the clock alone (ephemeral.ts sweepPreviews). */
  sweepPreviews(now?: number): void {
    sweepPreviews(this.#connections, now);
  }

  /** What a socket's queue holds while its ticks are not covered: its frames and their charges, and what they all may send, its member's and the room's, for its tests. */
  heldOf(conn: Connection): { frames: number; bytes: number; memberSends: number; roomSends: number } {
    const held = this.#held.get(conn);
    return { frames: held?.list.length ?? 0, bytes: held?.bytes ?? 0, memberSends: this.#memberSends.get(conn.previewBy ?? conn.memberId) ?? 0, roomSends: this.#heldSends };
  }

  /** A DM's `scene` request (design 7.1): counted against the snapshot budget's abuse rule, then answered with `resync`. */
  scene(conn: Connection): void {
    // Outside the queue, so it reads the clock.
    const delayed = this.#budget.delay(this.#budget.keys(conn.sessionId, conn.ip, this.pinned)) > 0;
    if (this.#budget.request(conn.sessionId, delayed)) {
      this.closeSockets({ sessionIds: [conn.sessionId] }, CLOSE.abuse);
      return;
    }
    this.#resync(conn, "scene");
  }

  /** A device's `ids` ask after a reconnect, answered in queue order (#processIds). */
  ids(conn: Connection, msg: { k: number; ids: readonly string[] }): void {
    this.#enqueue({ t: "ids", conn, k: msg.k, ids: msg.ids });
  }

  // Server-side commands.

  /**
   * Applies a roster op through the queue and resolves once it is durable.
   * Only the HTTP gateway passes `gateway` (SysFrom): every other caller's
   * op is a step of the room's own.
   */
  sys(op: ServerOnlyOp, from: SysFrom = "server"): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.#closed) {
        reject(new ActorClosedError(this.roomId));
        return;
      }
      this.#enqueue({ t: "sys", op, from, resolve, reject });
    });
  }

  /**
   * Runs `fn` on the room and its count as of `at`, when the reader
   * arrived: a reader as asOf takes one, counted among the waiting
   * readers, bounded by its deadline and its signal, and answered busy if
   * the room stops first.
   */
  read<T>(fn: (state: RoomState, pub: number) => T, at = this.#opts.now(), opts: { signal?: AbortSignal } = {}): Promise<T> {
    if (this.#closed) return Promise.reject(new ActorClosedError(this.roomId));
    return this.asOf(at, opts).then((view) => fn(view.state, view.pub));
  }

  /**
   * The room as of a reader that arrived at `at` on the server's clock: the
   * newest published view whose tick is at most `at`'s whole ticks, once
   * every command that arrived before then is handled and every batch
   * through it has published. Rejects with ViewBusyError when it cannot.
   */
  asOf(at: number, opts: { signal?: AbortSignal } = {}): Promise<RoomView> {
    if (this.#closed) return Promise.reject(new ViewBusyError("the room is closing"));
    const signal = opts.signal;
    if (signal?.aborted) return Promise.reject(new ViewBusyError("the reader is gone"));
    const a = this.#readerTick(at);
    if (this.#covered(a)) return this.#viewFor(a);
    // Its age is judged as it asks, as a covered reader's is (#viewAt), never by how long it waits after: so whether it
    // is answered never follows how long the commits before its tick take, only its deadline does.
    if (this.#opts.now() - a > RETAIN_MS) return Promise.reject(new ViewBusyError("the reader's view is past its retention"));
    if (this.#waiting.size >= MAX_WAITING_READERS) return Promise.reject(new ViewBusyError("too many readers wait"));
    return new Promise<RoomView>((resolve, reject) => {
      const waiter: Waiter = {
        a,
        resolve,
        reject,
        timer: setTimeout(() => this.#endWaiter(waiter, new ViewBusyError("the reader waited past its deadline")), Math.max(0, at + READER_DEADLINE_MS - this.#opts.now())),
        stop: () => undefined,
      };
      waiter.timer.unref?.();
      if (signal) {
        const gone = () => this.#endWaiter(waiter, new ViewBusyError("the reader is gone"));
        signal.addEventListener("abort", gone, { once: true });
        waiter.stop = () => signal.removeEventListener("abort", gone);
      }
      this.#waiting.add(waiter);
    });
  }

  /** The whole ticks of a reader's arrival: the newest tick at or before it, whose batch holds only commands that came before it. */
  #readerTick(at: number): number {
    return Math.floor(at / this.#opts.batchMs) * this.#opts.batchMs;
  }

  /**
   * Whether every command that arrived before `a` is handled and every
   * batch through `a` has published: none waits in the queue or is being
   * read, and no batch of a tick at or before it is open or committing.
   */
  #covered(a: number): boolean {
    if (this.#reading !== null && this.#reading.moment.number < a) return false;
    const head = this.#queue[0];
    if (head !== undefined && (head.moment?.number ?? Number.NEGATIVE_INFINITY) < a) return false;
    if (this.#batch !== null && this.#batch.tick <= a) return false;
    // Every closed batch, not only the oldest: behind a clock set back, a later one can hold a lower tick.
    return this.#pending.every((b) => b.tick > a);
  }

  /**
   * The newest published view at or before tick `a`, once it is covered:
   * busy when `a` is older than RETAIN_MS. The load's view answers every
   * reader before the load, aged from the load's end, and a later reader
   * of a room that published nothing since, aged from its own tick.
   */
  #viewFor(a: number): Promise<RoomView> {
    const view = this.#viewAt(a);
    return view === null ? Promise.reject(new ViewBusyError("the reader's view is past its retention")) : Promise.resolve(view);
  }

  /** `aged` false for a reader that waited, whose view the ring holds as its tick is covered whatever its age (#endWaiter). */
  #viewAt(a: number, aged = true): RoomView | null {
    for (let i = this.#views.length - 1; i >= 0; i--) {
      const entry = this.#views[i]!;
      if (!entry.load && entry.view.tick > a) continue;
      if (!aged) return entry.view;
      // The load's view ages from the load's end for a reader that came before it, and from the reader's tick after.
      const age = this.#opts.now() - (entry.load ? Math.max(a, this.loadedAt) : a);
      return age > RETAIN_MS ? null : entry.view;
    }
    return null;
  }

  #endWaiter(waiter: Waiter, err: ViewBusyError | null): void {
    if (!this.#waiting.delete(waiter)) return;
    clearTimeout(waiter.timer);
    waiter.stop();
    if (err) {
      waiter.reject(err);
      return;
    }
    // Answered by the publish or the turn of the queue that covered its tick, before any later view joins the ring
    // (#serveCovered), so the newest view through its tick is still there, however long it waited.
    const view = this.#viewAt(waiter.a, false);
    if (view === null) waiter.reject(new ViewBusyError("the reader's view is gone"));
    else waiter.resolve(view);
  }

  /**
   * A batch's view joins the ring as it publishes. The ring keeps every
   * view whose tick is within RETAIN_MS of the clock and the newest one
   * older, the load's counting as the oldest, and never more than MAX_VIEWS.
   */
  #keepView(view: RoomView): void {
    // Each published state keeps alive what was worked out for it, such as each scene's sight (shared/rules/vision.ts
    // keys its results by the state), outside those caches' byte caps. Readers and frames nearly always take the newest
    // view, so a view a newer one follows keeps only what it differs by from that one (viewRing.ts): the same room to
    // read, while the published state, what was worked out for it and its copies of the records a batch wrote go once
    // nothing else holds them. A reader that holds an older view across an await keeps every newer view's delta alive
    // through it, and its first read of each field rebuilds that field through each delta up to the newest view.
    const link = wholeLink(view.state);
    const newest = this.#views.at(-1);
    if (newest) this.#views[this.#views.length - 1] = { ...newest, view: { ...newest.view, state: compactLink(newest.link, link) } };
    this.#views.push({ view, load: false, link });
    const floor = this.#numberClock() - RETAIN_MS;
    let first = this.#views.findIndex((entry) => !entry.load && entry.view.tick >= floor);
    if (first < 0) first = this.#views.length;
    const drop = Math.max(first - 1, this.#views.length - MAX_VIEWS, 0);
    if (drop > 0) this.#views.splice(0, drop);
  }

  /** Answers the readers and routes the held frames whose ticks are covered now, after a publish or a turn of the queue. */
  #serveCovered(): void {
    for (const waiter of [...this.#waiting]) if (this.#covered(waiter.a)) this.#endWaiter(waiter, null);
    this.#releaseFrames();
  }

  /**
   * Routes each socket's held frames, in order, whose ticks are covered,
   * dropping those past RETAIN_MS. What they send goes once every frame is
   * routed, each receiver's together (ephemeral.ts Outbox), and waits as a
   * record of 4 bytes a message.
   */
  #releaseFrames(): void {
    if (this.#held.size === 0) return;
    const now = this.#opts.now();
    const out = new Outbox();
    try {
      this.#releaseInto(now, out);
    } finally {
      out.deliver();
    }
  }

  #releaseInto(now: number, out: Outbox): void {
    for (const [conn, frames] of this.#held) {
      while (frames.list.length > 0) {
        const frame = frames.list[0]!;
        if (conn.closed || conn.held === null || now - frame.arrived > RETAIN_MS) {
          frames.list.shift();
          this.#unhold(frames, frame);
          conn.gestures.release(frame.version);
          continue;
        }
        if (!this.#covered(frame.a)) break;
        frames.list.shift();
        this.#unhold(frames, frame);
        this.#routeFrame(conn, frame, out);
      }
      if (frames.list.length === 0) this.#held.delete(conn);
    }
  }

  /** A live frame routed against the view of its tick: the newest published one, since it routes before the next publish. */
  #routeFrame(conn: Connection, frame: HeldFrame, out: Outbox): void {
    this.#route(conn, this.#viewAt(frame.a)?.state ?? null, { ...frame, e: routedForm(frame.e) }, out);
  }

  /** Routes a frame against `state`, none when its view is gone, a group frame by the version it bound, which it then lets go. */
  #route(conn: Connection, state: RoomState | null, frame: { sceneId: string; e: EphEvent | GroupFrame; version: RosterVersion | null; at: number; leaves?: boolean }, out?: Outbox): void {
    try {
      if (state === null) return;
      routeEphemeral(state, conn, frame.sceneId, frame.e, this.#connections, frame.at, frame.version, out, frame.leaves ?? true);
      if (frame.e.k === "focus") this.#keepFocus(conn, state, frame.sceneId, frame.e);
    } finally {
      conn.gestures.release(frame.version);
    }
  }

  /**
   * Keeps a focus a DM's device sent while Follow me is on, in memory and in
   * place of the last one, so a player who arrives starts where the others
   * were last sent (#catchUp). Only one on a floor all players saw in
   * `state`, the room it routed against, is kept: the players in the room
   * were sent it too, so an arrival learns nothing they did not, and a DM
   * who looks at a closed floor does not replace the one they were sent. It
   * is kept by its sender's client and not its socket, so it goes out as
   * that DM's again once the page reconnects (#behind).
   */
  #keepFocus(conn: Connection, state: RoomState, sceneId: string, e: FocusEvent): void {
    if (conn.role !== "dm" || conn.key === null) return;
    if (state.meta.view.follow && playersSee(state, sceneId)) this.#lastFocus = { key: conn.key, sceneId, e };
  }

  /**
   * The open page that stands behind a kept focus: the one that sent it,
   * or, once that has gone, any DM's. A page that opens or reloads sends no
   * focus until its DM moves the map (client/features/dm/camera.ts
   * sentAsOpened), and a second DM may only look on, so without this an
   * arrival would start elsewhere than the players who still stand there.
   */
  #behind(key: ClientKey): Connection | null {
    const sender = this.#clients.get(key);
    const stands = (c: Connection) => !c.closed && c.role === "dm";
    return sender && stands(sender) ? sender : ([...this.#clients.values()].find(stands) ?? null);
  }

  /**
   * Drops the kept focus once the committed room has Follow me off, or the
   * players on another scene than its floor's. Each commit runs it ahead of
   * the snapshots it answers, so an arrival is judged by the room it sees.
   */
  #dropFocus(): void {
    const { state } = this.#committed;
    if (this.#lastFocus !== null && !(state.meta.view.follow && onPlayersScene(state, this.#lastFocus.sceneId))) this.#lastFocus = null;
  }

  /**
   * Sends a player's socket the kept focus right after its first snapshot,
   * and nothing after a later one, which would pull back a map its player
   * has moved. It goes through the relay for that one receiver, against the
   * state its snapshot was built from, so what a live focus withholds is
   * withheld here too, and a DM's socket is sent none. A table display
   * follows the DM's `view` instead, and a DM's view as a player is not that
   * player's device.
   */
  #catchUp(conn: Connection): void {
    if (this.#arrived.has(conn)) return;
    this.#arrived.add(conn);
    const focus = this.#lastFocus;
    if (focus === null || conn.display || conn.previewBy !== null) return;
    const sender = this.#behind(focus.key);
    if (sender === null) return;
    routeEphemeral(this.#committed.state, sender, focus.sceneId, focus.e, [conn]);
  }

  /** The assets a player's projection refers to (design 11.2) as of a reader that arrived at `at`, cached per view seq. */
  async visibleAssets(memberId: string, at: number): Promise<Set<string>> {
    const view = await this.asOf(at);
    const cached = this.#visibleCache.get(memberId);
    if (cached && cached.seq === view.seq) return cached.ids;
    const ids = visibleAssetIds(view.state, { memberId, role: "player" }, { sceneId: null });
    this.#visibleCache.set(memberId, { seq: view.seq, ids });
    return ids;
  }

  /** How many receipts the room holds younger than 24 hours, staged ones included, and one member's: for the receipt tests. */
  receiptCounts(memberId?: string): { room: number; member: number; players: number } {
    return { room: this.#receipts.size, member: memberId === undefined ? 0 : this.#receipts.countOf(memberId), players: this.#receipts.players };
  }

  /**
   * A member labelled `dm` with no current DM grant becomes a player, so a
   * grant removed in the database alone (the admin CLI, an expired epoch)
   * is never undone by this room's next snapshot.
   */
  reconcileKinds(): Promise<void> {
    // A room whose replay failed cannot write the relabel, and the load must not wait on one.
    if (this.#closed || this.replayFailed) return Promise.resolve();
    this.#reconciling ??= (async () => {
      try {
        const { rows } = await this.#pool.query<{ member_id: string }>(
          `select distinct g.member_id from grants g join rooms r on r.id = g.room_id
           where g.room_id = $1 and g.role = 'dm' and g.epoch = r.dm_epoch`,
          [this.roomId],
        );
        const granted = new Set(rows.map((r) => r.member_id));
        for (const member of Object.values(this.#staged.state.members)) {
          if (member.kind === "dm" && !granted.has(member.id)) {
            await this.sys({ t: "sys.memberSetKind", memberId: member.id, kind: "player" }).catch(() => undefined);
          }
        }
      } catch (err) {
        this.#log.warn({ err, roomId: this.roomId }, "member kind reconcile failed");
      } finally {
        this.#reconciling = null;
      }
    })();
    return this.#reconciling;
  }

  /**
   * Stops the room (design 15.4 and 16.2): sockets close with `code`, queued
   * work is dropped (clients keep those ops pending and resend them), the
   * accumulating batch commits, the in-flight commit finishes its current
   * attempt, and the committed state is written as the snapshot. `settle`
   * writes none but waits for one already being written, as a reload needs
   * (#probe).
   */
  shutdown(opts: { code: number; snapshot: boolean; flush?: boolean; settle?: boolean }): Promise<void> {
    this.#closing ??= (async () => {
      this.#closed = true;
      if (this.#drainTurn) clearImmediate(this.#drainTurn);
      this.#drainTurn = null;
      if (this.#recheckTimer) clearInterval(this.#recheckTimer);
      if (this.#sweepTimer) clearInterval(this.#sweepTimer);
      this.#clearSoundTimer();
      this.#turnWatch?.close();
      if (this.#snapshotTimer) clearTimeout(this.#snapshotTimer);
      if (this.#markTimer) clearTimeout(this.#markTimer);
      // The budget keeps each request waiting as it was, as it keeps one whose socket the room closed (detach).
      for (const d of this.#delayed.values()) this.#letGo(d);
      this.#delayed.clear();
      // An ask being read goes unanswered, as queued work does: its client asks again after it reconnects.
      this.#reading = null;
      // Readers waiting for their view answer busy, and held frames go with the sockets.
      for (const waiter of [...this.#waiting]) this.#endWaiter(waiter, new ViewBusyError("the room is closing"));
      this.#held.clear();
      this.#heldSends = 0;
      this.#memberSends.clear();
      for (const conn of this.#connections) conn.close(opts.code);
      const queued = this.#queue;
      this.#queue = [];
      for (const cmd of queued) {
        if (cmd.t === "sys" || cmd.t === "step") cmd.reject(new ActorClosedError(this.roomId));
        if (cmd.t === "op" && cmd.lookup) this.#endLookup(cmd.lookup);
      }
      // A step waiting for the batch below never runs: the room it would delete from is going.
      for (const cmd of this.#parked.splice(0)) cmd.reject(new ActorClosedError(this.roomId));
      if (this.#batch && (opts.flush ?? true)) this.#commitNow();
      else if (this.#batch) {
        // Simulating a crash: the accumulating batch is lost like it would be.
        if (this.#batch.timer) clearTimeout(this.#batch.timer);
        for (const s of this.#batch.sys) s.reject(new ActorClosedError(this.roomId));
        this.#receipts.abandoned(this.#batch.receipts, this.#batch.takes);
        this.#ids.abandoned(this.#batch.ids);
        this.#batch = null;
      }
      // Every closed batch commits in turn, the one just closed last.
      while (this.#inFlightDone) await this.#inFlightDone;
      // A deletion statement already sent finishes before the room leaves memory, so a reload never overlaps it.
      if (this.#stepRunning) await this.#stepRunning;
      if (opts.snapshot) {
        // A periodic snapshot already being written holds an older commit, which a stop must not leave as the room's last:
        // once it ends, the newest is written if the stored one is still behind (LP44-OPS-1).
        if (this.#snapshotting) await this.#snapshotting;
        await this.#writeNow();
      } else if (opts.settle) {
        // The next load reads the snapshot and then the rows after it, so a write landing between the two could leave it a
        // gap its prune made, or the snapshot moved back. It ends first.
        while (this.#snapshotting) await this.#snapshotting;
      }
    })().finally(() => this.#sizes.release());
    return this.#closing;
  }

  // The queue.

  /** `moment` is the clocks as the command arrived, read now unless its sender read them for it (hello). */
  #enqueue(cmd: Command, moment = this.#clocks()): void {
    // A command's number, times and tick are its arrival's, so commands that waited behind a commit or a deletion step
    // and are handled in one millisecond once it ends keep the times and the batch they came at. The music's tick is
    // stamped too: only its step reads the clock as the queue reaches it, since the step is for that moment.
    cmd.moment = moment;
    if ("conn" in cmd) cmd.socketAt = cmd.conn.now();
    this.#queue.push(cmd);
    this.#drain();
  }

  /**
   * Puts a command among the waiting ones by its moment, after the last
   * whose moment is at most its own, so the queue stays in the order
   * commands arrived in.
   */
  #insertByMoment(cmd: Command & { moment: Moment }): void {
    let at = this.#queue.length;
    while (at > 0 && (this.#queue[at - 1]!.moment?.number ?? Number.NEGATIVE_INFINITY) > cmd.moment.number) at--;
    this.#queue.splice(at, 0, cmd);
  }

  #drain(): void {
    // One DRAIN_TURN_MS for every drain in a turn of the event loop, and once a turn is owed, a command that arrives or a
    // commit that lands only waits for it. A turn that delivers many arrivals, one drain each, would otherwise hold the
    // loop for all of their handling end to end, past any bound, once they come faster than the room handles them.
    if (this.#draining || this.#closed || this.#drainTurn !== null) return;
    this.#draining = true;
    if (this.#turnEnds === null) {
      this.#turnEnds = performance.now() + DRAIN_TURN_MS;
      setImmediate(() => (this.#turnEnds = null));
    }
    const until = this.#turnEnds;
    try {
      // Backpressure: past MAX_PENDING_BATCHES closed batches waiting, handling waits for the oldest to land.
      while (this.#pending.length < MAX_PENDING_BATCHES && this.#stepRunning === null && this.#reading === null && !this.#closed) {
        if (this.#runParked()) break;
        const cmd = this.#queue[0];
        if (!cmd) break;
        // One reading for the whole command, its fault's refusal included (#moment): the one it was queued with.
        const moment = cmd.moment ?? this.#clocks();
        const tick = this.#tickOf(moment);
        // A command of a later tick closes the open batch before it is taken, so a batch holds one tick's commands.
        if (this.#batch && tick > this.#batch.tick) {
          this.#commitNow();
          continue;
        }
        // A parked deletion step holds the queue at its tick's edge until every batch through that tick has landed.
        const parked = this.#parked[0];
        if (parked && tick > this.#tickOf(parked.moment ?? moment)) break;
        if (performance.now() >= until) {
          this.#drainTurn ??= setImmediate(() => {
            this.#drainTurn = null;
            this.#drain();
          });
          break;
        }
        this.#queue.shift();
        this.#lastTaken = moment;
        // Caught here and not by each caller: a drain also runs from a timer, a turn or a commit's end, where nothing else would catch it.
        const batch = this.#batch;
        const records = batch?.ops.length ?? 0;
        this.#moment = moment;
        this.#origin = this.#originOf(cmd);
        try {
          this.#handle(cmd);
        } catch (err) {
          this.#commandFailed(cmd, err, batch, records);
        } finally {
          this.#moment = null;
          this.#origin = null;
        }
      }
    } finally {
      this.#draining = false;
    }
    this.#closeIfDue();
    this.#serveCovered();
    this.#maybeIdle();
  }

  /**
   * A command that threw costs only its sender. An op whose own handling
   * threw before it was staged is refused and its socket stays open, so a
   * throw that repeats on every resend cannot loop the device through
   * reconnects (THROW-REFUSE). After staging, as for any other command, the
   * socket closes with 1011 as a fault on the message path closes it
   * (ws.ts), a server command is refused, and the queue goes on. Nothing is
   * undone, as on that path.
   *
   * What stays whole: the room's state took all of an op or none of it,
   * since #reduce stages a state and its batch record together, and a
   * staged op is stored with its batch. Its number is settled here with it,
   * so the device's resend is answered from the watermark and never applied
   * twice. The batch gets its commit timer, so what was staged is stored
   * and the room can still unload.
   *
   * What may not be: an op that threw after it was staged can lack its ack
   * details, its receipt and its undo step, so it is not on its sender's
   * stack. A deletion step is not refused here: its own failure is answered
   * in #runStep, and parking it behind a batch does not throw.
   */
  #commandFailed(cmd: Command, err: unknown, before: Batch | null, records: number): void {
    let keepOpen = false;
    if (cmd.t === "op") {
      const joined = this.#settleStaged(cmd, before, records);
      const key = cmd.conn.key;
      const wm = key === null ? undefined : this.#watermarks.get(key);
      // A requeued op's fault came from the commit that cleared the way for it, not from the op, so its device reconnects and resends.
      if (!joined && !cmd.requeued && key !== null && wm && wm.staged < cmd.n) {
        keepOpen = this.#refuseFault(cmd.conn, key, wm, cmd.n, cmd.admitted ?? null);
      }
    }
    const conn = cmd.t === "op" || cmd.t === "hello" || cmd.t === "snapshot" ? cmd.conn : null;
    this.#fault("room command failed", err, conn, cmd.t === "op" ? opKind(cmd.raw) : cmd.t === "sys" ? cmd.op.t : cmd.t, keepOpen);
    if (cmd.t === "sys") cmd.reject(err instanceof Error ? err : new Error(String(err)));
    this.#scheduleCommit();
  }

  /**
   * Refuses an op that threw before it was staged. False when the refusal
   * itself failed, and its socket then closes at once. The third in a window
   * (#faultsPastLimit) closes `conn` too, but only once it was sent the
   * batch that carries the refusal (#closeOnPublish): a socket closed at
   * once would never learn why, since a batch that commits before its device
   * is back reaches no socket of that device.
   */
  #refuseFault(conn: Connection | null, key: ClientKey, wm: Watermark, n: number, admitted: Admitted | null): boolean {
    let batch: Batch;
    try {
      batch = this.#refuse(key, wm, n, "invalid", OP_FAULT_WORDS, admitted);
    } catch {
      return false;
    }
    if (this.#faultsPastLimit(sessionOfKey(key)) && conn) this.#closeOnPublish(conn, batch);
    return true;
  }

  /**
   * Closes a socket with 1011 once `batch` is published to it (#runCommit),
   * so the refusal the batch carries for it arrives first, in its place
   * among the client's other answers. Meanwhile it reads nothing
   * (Connection.closing), so a client cannot fault again while it waits.
   * A batch is dropped only as the room shuts down, at a stop or a reload
   * (#abandon), which closes every socket, and a socket that goes first
   * needs nothing more. A socket that holds no snapshot then, as a scene
   * resync leaves one or as one waiting on a delayed snapshot is, is sent
   * what it kept for that snapshot just ahead of the close (#closeWithKept).
   */
  #closeOnPublish(conn: Connection, batch: Batch): void {
    if (conn.closed) return;
    conn.closing = true;
    batch.closing.push(conn);
  }

  /**
   * Closes a socket the room closes for its faults, sending first the
   * refusals it kept for a snapshot it will never get (fanout.ts
   * takeKeptRejects), as a snapshot sends them ahead of itself (#snapshot).
   * The device keeps them across its reconnect and shows them with its next
   * snapshot, which settles their ops. A send that fails still closes it.
   */
  #closeWithKept(conn: Connection): void {
    const kept = takeKeptRejects(conn);
    if (kept.length > 0) {
      try {
        conn.send({ t: "refusals", rejects: kept });
      } catch (err) {
        this.#log.warn({ err, roomId: this.roomId }, "refusals before a close failed");
      }
    }
    conn.close(1011, "internal error");
  }

  /**
   * Counts a fault refusal against the session, the device's, so neither a
   * reconnect nor a fresh client id resets it. True from the third within
   * FAULT_REFUSALS_WINDOW_MS, whose socket then closes so a crafted client
   * cannot fill the error log faster than it can reconnect.
   */
  #faultsPastLimit(session: string): boolean {
    const now = this.#time();
    const recent = (this.#faultRefusals.get(session) ?? []).filter((at) => now - at < FAULT_REFUSALS_WINDOW_MS);
    recent.push(now);
    this.#faultRefusals.set(session, recent);
    return recent.length >= FAULT_REFUSALS_BEFORE_CLOSE;
  }

  /**
   * Settles an op's number when its record joined the batch before it threw,
   * and says whether one did. Read from the batch and not from the staged
   * seq, which the steps a walk runs first move before the walk itself is
   * applied (#processOp).
   */
  #settleStaged(cmd: Extract<Command, { t: "op" }>, before: Batch | null, records: number): boolean {
    const key = cmd.conn.key;
    const wm = key === null ? undefined : this.#watermarks.get(key);
    const batch = this.#batch;
    if (key === null || !wm || !batch) return false;
    const joined = batch === before ? batch.ops.slice(records) : batch.ops;
    if (!joined.some((record) => record.actor !== SERVER_ACTOR)) return false;
    if (wm.staged < cmd.n) wm.staged = cmd.n;
    batch.watermarks.set(key, Math.max(batch.watermarks.get(key) ?? 0, cmd.n));
    return true;
  }

  /**
   * Who sent a command (Origin): a member's op once its socket said hello,
   * and a roster change from the HTTP gateway. Everything else is a step.
   */
  #originOf(cmd: Command): Origin | null {
    const order = ++this.#handled;
    if (cmd.t === "op") {
      const key = cmd.conn.key;
      return key === null ? null : { order, kind: opKind(cmd.raw), sender: "member", key, n: cmd.n, memberId: cmd.conn.memberId, player: cmd.conn.viewer.role === "player" };
    }
    if (cmd.t === "sys" && cmd.from === "gateway") return { order, kind: cmd.op.t, sender: "gateway", id: ++gatewaySenders, cmd };
    return null;
  }

  /** Records the command being handled as where a piece of the batch came from (#origins). */
  #tag(piece: object): void {
    if (this.#origin !== null) this.#origins.set(piece, this.#origin);
  }

  /**
   * Logs a fault at error level with the room, the member and the kind of
   * work, never an op's contents, and closes the socket it came from. The
   * message and stack are logged alone, since a logged error object would
   * carry every field the thrower attached to it.
   */
  #fault(what: string, err: unknown, conn: Connection | null, kind?: string, keepOpen = false): void {
    const error = err instanceof Error ? err : new Error(String(err));
    // Capped, since a message can quote what a sender wrote, such as an id, and a fault repeated per op must not flood the log.
    this.#log.error({ roomId: this.roomId, memberId: conn?.memberId, kind, message: error.message.slice(0, FAULT_MESSAGE_CHARS), stack: error.stack?.slice(0, FAULT_STACK_CHARS) }, what);
    if (!keepOpen) conn?.close(1011, "internal error");
  }

  #handle(cmd: Command): void {
    switch (cmd.t) {
      case "op":
        try {
          return this.#processOp(cmd, this.#settleFacts(cmd.lookup, cmd.facts));
        } finally {
          // Steps a walk never installed go once the op is answered: a refused walk leaves none of them, and they go before a
          // throw's refusal settles anything (#commandFailed).
          this.#restoreSteps();
        }
      case "hello":
        return this.#processHello(cmd);
      case "snapshot":
        if (this.#snapshotOwed(cmd.conn, cmd.key)) this.#readSnapshot(cmd.conn, cmd.key, cmd.admission);
        return;
      case "sys":
        return this.#processSys(cmd);
      case "step":
        return this.#runStep(cmd);
      case "soundTick":
        return this.#processSoundTick(cmd.gone);
      case "ids":
        return this.#processIds(cmd);
      case "share":
        return this.#processShare();
    }
  }

  /**
   * Writes each marked scene's fixed share of the pool for remembered maps
   * that has none yet (sizeGuard.ts shareOp), by one server op in a batch
   * of its own, at a room's first load on this format. Reserved and never
   * refused, as the map step's ops are.
   */
  #processShare(): void {
    if (this.replayFailed) return;
    const op = shareOp(this.#staged.state);
    if (op === null) return;
    const batch = this.#ensureBatch();
    this.#appendServerOp(batch, op, "share");
    this.#scheduleCommit();
  }

  /**
   * Which of a device's own uncertain creates the room recorded
   * (createIds.ts heldIds): `held`, so it landed whatever became of it
   * since, or `notHeld`, so the device sends it again under a new id. A
   * read of the batch it joins, in queue order, after every op the device
   * sent before it, and read once that batch has committed, so each of
   * those ops is committed or refused by then. Only the asker's own reasons
   * answer `pending`, and the device asks again: its socket's op rate, at
   * the ask's arrival, and the device's old socket still open, since an op
   * from a closed socket is dropped and one from an open socket may still
   * come. A failed read answers `pending` too. Only the sender's own ids and
   * rows are read, and a DM's ask reads an id the load gave anew as held.
   */
  #processIds(cmd: Extract<Command, { t: "ids" }>): void {
    const conn = cmd.conn;
    if (conn.closed || conn.closing || conn.display || conn.previewBy !== null) return;
    const key = conn.key;
    const ids = [...new Set(cmd.ids)];
    const oldOpen = [...this.#connections].some((c) => c !== conn && !c.closed && c.key === key);
    if (key === null || !conn.opRate.allow(1, cmd.socketAt ?? conn.now()) || oldOpen) {
      conn.send({ t: "ids", k: cmd.k, held: [], notHeld: [], pending: ids });
      return;
    }
    this.#ensureBatch().reads.push({ conn, key, ids: { k: cmd.k, memberId: conn.memberId, ids } });
    this.#scheduleCommit();
  }

  /** An `ids` ask's answer, read once its batch committed (#processIds). */
  #answerIds(conn: Connection, ask: { k: number; memberId: string; ids: string[] }): void {
    const pending = () => conn.send({ t: "ids", k: ask.k, held: [], notHeld: [], pending: ask.ids });
    // A DM's old id the load gave anew was in the room, so it landed, whether or not its row has expired since. Read as
    // not held, the device would make the create again under a fresh id (receiveIds remints), a second copy.
    const renamed = this.#renamesFor(conn);
    heldIds(this.#pool, this.roomId, ask.memberId, ask.ids).then(
      (rows) => {
        const held = (id: string) => rows.has(id) || renamed?.has(id) === true;
        conn.send({ t: "ids", k: ask.k, held: ask.ids.filter(held), notHeld: ask.ids.filter((id) => !held(id)), pending: [] });
      },
      (err: unknown) => {
        this.#log.warn({ err, roomId: this.roomId }, "ids ask failed, answered pending");
        pending();
      },
    );
  }

  /**
   * Whether a walk needs the batch's explore and map steps run first: a
   * move on a floor where traps go off (traps.ts trapsLiveOn, a floor
   * players see now, docs/design/design-v1-floors.md 7.7), with fog and
   * party vision on there, while the batch holds an answer since its steps
   * last ran, taken or refused, and only where a public member of the walk
   * leaves where it stands: a token it names, or one that token carries or
   * drags, that players who own nothing see, whose target or any point of
   * whose route is off its spot. Its stop reads the party's sight as the
   * room has it before the move (traps.ts stopGround), so that sight must be
   * explored and remembered as a commit would leave it. A trap stops only
   * walkers, each a public member of its group (traps.ts), so a walk with no
   * public member that moves reads no stop ground. Every such walk needs
   * them, with or without a trap armed on its way, since whether a trap is
   * armed there is not every player's to know. `op` is the walk as parsed.
   */
  #walkNeedsSteps(op: Op): boolean {
    const batch = this.#batch;
    // A batch with no answer since its steps holds at most the music's tick or a cleanup's remember, neither of which
    // moves the fog, the explored ground or the sight a stop reads, and a mid-batch explore only ever follows an answer.
    if (!batch || answeredSinceStep(batch) === 0) return false;
    if (op.t !== "token.move" && op.t !== "token.moveMany") return false;
    const state = this.#staged.state;
    const moves: ReadonlyArray<{ tokenId: string; x: number; y: number; elevation?: number | undefined; route?: ReadonlyArray<readonly [number, number, number, number]> | undefined }> = op.t === "token.move" ? [op] : op.moves;
    const named = new Set(moves.map((m) => m.tokenId));
    return moves.some((m) => {
      const token = ownEntry(state.tokens, m.tokenId);
      const scene = token === undefined ? undefined : state.scenes[token.sceneId];
      if (!token || !scene || !scene.fogEnabled || scene.vision?.on !== true || !trapsLiveOn(state, scene.id)) return false;
      const off = (x: number, y: number) => x !== token.x || y !== token.y;
      const leaves = off(m.x, m.y) || (m.elevation !== undefined && m.elevation !== token.elevation) || (m.route ?? []).some(([x, y]) => off(x, y));
      if (!leaves) return false;
      return carriedGroup(state.tokens, m.tokenId, named).some((id) => {
        const member = ownEntry(state.tokens, id);
        return member !== undefined && seenByNonOwners(state, member, { opVersion: OP_VERSION });
      });
    });
  }

  /**
   * Whether a walk's prepared result changes what a player who owns
   * nothing sees, from the room just before it: an entity it touched as
   * that player's projection holds it, or a line it wrote that reaches a
   * player as written.
   */
  #walkShows(before: RoomState, result: Prepared): boolean {
    for (const key of result.touched) {
      if (acknowledgmentValueHash(key, projectEntity(key, before, NOBODY, { sceneId: null })) !== acknowledgmentValueHash(key, projectEntity(key, result.state, NOBODY, { sceneId: null }))) return true;
    }
    return result.log.some((line) => line.data === undefined || reachesPlayers(eventReach(result.state, line.data)));
  }

  #markSteps(batch: Batch): StepsMark {
    return { batch, staged: this.#staged, ops: batch.ops.length, touched: batch.touched.length, doors: batch.doors.length, global: batch.global, step: batch.step, estimate: new Map(batch.estimate), measured: batch.measured === true, guard: this.#sizes.mark() };
  }

  /** Puts back what the steps before a walk changed (StepsMark), when they ran and the walk has not installed. */
  #restoreSteps(): void {
    const mark = this.#walkMark;
    if (mark === null) return;
    this.#walkMark = null;
    const batch = mark.batch;
    batch.ops.length = mark.ops;
    batch.touched.length = mark.touched;
    batch.doors.length = mark.doors;
    batch.global = mark.global;
    batch.step = mark.step;
    batch.estimate.clear();
    for (const [layer, bytes] of mark.estimate) batch.estimate.set(layer, bytes);
    // A map step put back measured nothing, so the commit settles no owed measure (#capsPending).
    if (mark.measured) batch.measured = true;
    else delete batch.measured;
    this.#staged = mark.staged;
    this.#sizes.restore(mark.guard, mark.staged.state);
    // Its entries were read at seqs the walk's own op takes again.
    this.#stagedVisibleCache.clear();
  }

  // The op pipeline of design 7.2, in its order.

  #processOp(cmd: Extract<Command, { t: "op" }>, facts: Map<string, AssetFact>): void {
    const conn = cmd.conn;
    cmd.requeued = false;
    if (conn.closed || conn.closing) return;
    const key = conn.key;
    const wm = key === null ? undefined : this.#watermarks.get(key);
    if (key === null || !wm) {
      conn.close(CLOSE.authFailure, "op before hello");
      return;
    }
    const n = cmd.n;
    // The socket's own rate reads its arrival on the socket's clock, the server's but in tests that give a socket its own.
    const arrived = cmd.socketAt ?? conn.now();
    // Every op message counts toward the sustained-abuse rule, duplicates and gaps included.
    if (conn.opRate.count(arrived)) {
      conn.close(CLOSE.abuse, "op rate");
      return;
    }
    // Turned away at its socket's lookup rate as it arrived (#op): answered in its turn, spending nothing.
    if (cmd.lookupRefused) {
      conn.send({ t: "retry", n, code: "busy" });
      return;
    }
    if (n <= wm.closed) {
      // An op of a closed batch: answered at the open batch's publish like every read, which comes after the op's own by
      // tick order, with the history after it (#answerReads).
      this.#ensureBatch().reads.push({ conn, key, resent: n });
      this.#scheduleCommit();
      return;
    }
    // An op of the open batch: its answer comes with the batch.
    if (n <= wm.staged) return;
    if (n > wm.staged + 1) {
      conn.send({ t: "retry", n, code: "gap" });
      return;
    }
    if (!conn.opRate.allow(1, arrived) || !this.#rateOf(conn).take()) {
      conn.send({ t: "retry", n, code: "busy" });
      return;
    }
    // An op the database refused before, resent after the reload, and every op of a player struck for the reloads theirs
    // caused, is refused before anything reads it (docs/design/design.md 7.2), outside the fault limit.
    const gated = this.#refusals?.gate(key, n, conn.memberId, conn.viewer.role === "player", this.#time()) ?? null;
    if (gated !== null) {
      if (gated === "listed") this.#log.warn({ roomId: this.roomId, memberId: conn.memberId, kind: opKind(cmd.raw) }, "op refused: the database refused it before");
      this.#refuse(key, wm, n, "invalid", OP_FAULT_WORDS);
      return;
    }
    const viewer = conn.viewer;
    const parsed = clientOpSchema.safeParse(cmd.raw);
    if (!parsed.success) {
      this.#refuse(key, wm, n, "invalid", parsed.error.issues[0]?.message ?? "invalid op");
      return;
    }
    // Backs up the text rules, which refuse what jsonb cannot store so the room's commits keep working (shared/storable.ts).
    // The frame's size bounds the walk.
    if (unstorableAt(parsed.data) !== null) {
      this.#refuse(key, wm, n, "invalid", UNSTORABLE_TEXT);
      return;
    }
    // A page left open across the dragon turtle's rename still names the old id, which nothing would rename once stored.
    const clientOp = withTodaysSrdIds(parsed.data);
    const trackedOutcome = clientOp.t === "actor.outcome" && clientOp.page !== undefined;
    if (cmd.groupScope !== undefined && (cmd.group === undefined || viewer.role !== "dm")) {
      this.#refuse(key, wm, n, "forbidden", "only the DM may declare a setup gesture with a group");
      return;
    }
    const lastGroup = this.#groupScopes.get(key);
    const priorGroup = cmd.group === undefined || lastGroup?.group === cmd.group ? lastGroup : this.#undo.groupScope(viewer.memberId, key, cmd.group);
    const sameGroup = !trackedOutcome && cmd.group !== undefined && priorGroup?.group === cmd.group;
    const declaredSetup = !trackedOutcome && (cmd.groupScope === "setup" || (sameGroup && priorGroup.declared));
    this.#endAsks(key, cmd.group);
    if (this.#wingGroups.get(key)?.group !== cmd.group) this.#wingGroups.delete(key);
    // The rest of a gesture the DM was asked about goes unmade with it, unless sent with the yes (5.3).
    const refusedGroup = this.#askRefused.get(key);
    if (refusedGroup !== undefined) {
      if (cmd.group !== refusedGroup) this.#askRefused.delete(key);
      else if ((ASK_OPS.has(clientOp.t) || clientOp.t === "build.ask") && (clientOp as { forget?: true }).forget !== true) {
        this.#refuse(key, wm, n, "forget", FORGET_ASK);
        return;
      }
    }
    if (clientOp.t === "build.ask") {
      // An ask reads each op it carries as the op would apply, so it costs the sender's rate and the room's one op apiece (MD4-ASTRA-7).
      const more = clientOp.ops.length - 1;
      if (more > 0 && (!conn.opRate.wouldAllow(more, arrived) || this.#rateOf(conn).tokens < more)) {
        conn.send({ t: "retry", n, code: "busy" });
        return;
      }
      if (more > 0) {
        conn.opRate.allow(more, arrived);
        this.#rateOf(conn).take(more);
      }
      this.#answerAsk(key, wm, n, clientOp, cmd.group, viewer);
      return;
    }
    let op: Op = clientOp;
    let restoredFrom: "undo" | "redo" | null = null;
    let step: UndoEntry | null = null;
    let fromLog = false;
    let historyScope: HistoryScope = "play";
    let historyHead: string | undefined;
    let saveOutcomeMissing = false;
    // Lifecycle retention and the stored restore must use the same envelope
    // time, including an Undo that arrives exactly at the retention limit.
    // Nothing between here and #reduce moves the numbers, so this is the
    // number the op takes there.
    const at = this.#atOf(this.#nextNumber());
    if (op.t === "undo" && op.log !== undefined) {
      // Taking an HP change back from the log (features section 10): not a
      // step of anyone's stack, but a restore built from the log line and
      // the creature as it stands now, which is checked, stored and replayed
      // like every other (design 7.7).
      const decision = canApply(op, viewer, this.#staged.state, this.#permissionDeps(viewer, facts));
      if (!decision.ok || op.of !== undefined) {
        this.#refuse(key, wm, n, decision.ok ? "invalid" : decision.code, decision.ok ? "an undo names one step" : decision.message);
        return;
      }
      const built = hpUndoRestore(this.#staged.state, op.log);
      const label = built.event ? describeHpEvent(built.event, this.#staged.state) : null;
      if (!built.ok) {
        this.#refuse(key, wm, n, built.code, label ? `could not undo ${label}: ${built.message}` : `could not undo that change: ${built.message}`);
        return;
      }
      const checked = checkServerOp({ t: "sys.restore", entries: built.entries, from: "undo", deps: true, undid: op.log, ops: [lineNumber(op.log)] });
      if (!checked.ok) {
        this.#refuse(key, wm, n, "invalid", checked.message);
        return;
      }
      restoredFrom = "undo";
      fromLog = true;
      step = { entries: built.entries, label: label ?? "an HP change" };
      op = checked.op;
    } else if (op.t === "undo" || op.t === "redo") {
      const command = op;
      historyScope = op.scope ?? "play";
      historyHead = op.head;
      const allowed = canApply(op, viewer, this.#staged.state, this.#permissionDeps(viewer, facts));
      if (!allowed.ok || conn.display || conn.previewBy !== null) {
        this.#refuse(key, wm, n, "forbidden", allowed.ok ? "undo history is unavailable in this view" : allowed.message);
        return;
      }
      const next = this.#undo.peek(viewer.memberId, op.t, historyScope);
      if (!next || next.id !== historyHead) {
        this.#refuse(key, wm, n, "invalid", historyScope === "play" ? "Play history changed. Check the next change." : "Setup history changed. Check the next change.");
        return;
      }
      // Admission failures preserve both directions, including a retained step being discarded.
      if (this.replayFailed || this.readOnly) {
        this.#refuse(key, wm, n, "quota", this.replayFailed ? "the room could not be fully loaded and is read-only" : roomAtQuota(viewer.role));
        return;
      }
      if (op.discard) {
        if (!this.#undo.discard(viewer.memberId, op.t, historyScope, historyHead)) {
          this.#refuse(key, wm, n, "invalid", "only a retained step can be discarded");
          return;
        }
        wm.staged = n;
        const batch = this.#ensureBatch();
        this.#countAnswer(batch);
        push(batch.acks, key, n);
        if (this.#clients.get(key)?.ackDetails) push(batch.ackDetails, key, { n, scope: "none", changed: false, recorded: false });
        batch.watermarks.set(key, n);
        this.#scheduleCommit();
        return;
      }
      // Origin matching is additional to the head check for the token bar's Undo move.
      if (op.t === "undo" && op.of !== undefined && !this.#undo.newestIs(viewer.memberId, { client: key, n: op.of })) {
        this.#refuse(key, wm, n, "invalid", NOT_NEWEST);
        return;
      }
      // The images this step would put back must have been read with the op (#restoreAssetIds). A step that changed since,
      // under an op of the same member ahead of this one stays untouched until the retry reads its assets.
      const adapted = viewer.role === "dm" ? dmPoseRestore(this.#staged.state, next.entries, next.values) : next.entries;
      const asked = cmd.lookup?.ids ?? NO_IDS;
      if (restoreAddedAssets(adapted, this.#staged.state).some((ref) => !asked.has(ref.assetId.toLowerCase()))) {
        conn.send({ t: "retry", n, code: "busy" });
        return;
      }
      step = next;
      // A move a trap stopped, or that showed its player a line, is the DM's to take back (docs/design/design-v1-traps.md 6.5). The step is dropped, as a failed guard drops it.
      if (op.t === "undo" && viewer.role === "player" && step.trapped) {
        this.#undo.consume(viewer.memberId, op.t, historyScope, historyHead);
        this.#refuse(key, wm, n, "invalid", `could not undo ${step.label}: ${TRAPPED_ON_THE_WAY}`);
        return;
      }
      restoredFrom = op.t;
      let entries = adapted;
      let quiet: string[] | undefined;
      if (step.poses) {
        const state = this.#staged.state;
        const shown = (id: string) => (viewer.role === "dm" ? (state.tokens[id] ?? null) : (projectEntity(keys.token(id), state, viewer, { sceneId: state.meta.playerSceneId }) as Partial<Token> | null));
        const moved = poseRestore(state, { ...step, poses: step.poses }, (id) => shown(id) !== null, (id) => shown(id)?.path !== undefined);
        if (!moved.ok) {
          this.#undo.consume(viewer.memberId, op.t, historyScope, historyHead);
          this.#refuse(key, wm, n, moved.code, `could not ${op.t} ${step.label}: ${moved.message}`);
          return;
        }
        entries = moved.entries;
        quiet = moved.quiet;
      }
      entries = placedBack(this.#staged.state, entries, step.partys);
      // `deps` turns on the reference checks (design 7.7). It is stored with the op, so replay checks it the same way.
      // A redo of walks around walls keeps their routes, which only permissions read (docs/design/design-v1-movement.md 7.4).
      const routes = op.t === "redo" && step.routed && step.routes ? { routes: step.routes } : {};
      // A controlled ride the step ended or made shares its turn again when put back on that turn (docs/design/design-v1-attach.md 8.3).
      const rides = step.poses && step.rides && step.rides.length > 0 ? { rides: step.rides } : {};
      // A player's climb crosses back by the stairs its step names, which permissions find on the climber's floor
      // (docs/design/design-v1-floors.md phase 2, 8). The DM's restore is the generic one, with the floor check after.
      const climb = step.poses && step.climb ? { climb: step.climb } : {};
      // A fall's crosses back by the hole its records name, server-built as a climb's is (docs/design/design-v1-floors.md phase 4, 4.5).
      const falls = step.poses && step.falls && step.falls.length > 0 ? { falls: step.falls } : {};
      let saveOutcome: SaveOutcomeTransition | undefined;
      if (step.saveOutcome) {
        const record = retainedSaveOutcome(this.#staged.state, step.saveOutcome.id, at);
        if (record) {
          saveOutcome = { ...step.saveOutcome, expectRevision: record.revision, state: op.t === "undo" ? "undone" : "applied" };
        } else if (entries.length === 0) {
          this.#undo.consume(viewer.memberId, op.t, historyScope, historyHead);
          this.#refuse(key, wm, n, "invalid", `could not ${op.t} ${step.label}: this save can no longer reopen`);
          return;
        } else {
          saveOutcomeMissing = true;
        }
      }
      // The reducer refuses a restore that takes the players' floor away (misc.ts checkReferences), but reads where they
      // are after the restore's writes. The redo of a delete that left them on no scene writes that too, so it would pass
      // there and take their scene again (LP43-SCENE-1). Read on the room as it stands, here only, so stored restores
      // replay as they ran.
      if (takesPlayersFloor(this.#staged.state, entries)) {
        const reason = this.#failedHistory(viewer, op.t, historyScope, step, "invalid", MOVE_PLAYERS_FIRST_BACK);
        this.#refuse(key, wm, n, "invalid", `could not ${op.t} ${step.label}: ${reason}`);
        return;
      }
      // A DM's restore carries the head its command named, which its clock line carries, so the sending device knows the line
      // for its own (docs/design/design-v1-calendar-c2c3.md 4.6). A second command naming that head in this batch is refused above.
      const checked = checkServerOp({ t: "sys.restore", entries, from: op.t, scope: historyScope, ...(viewer.role === "dm" ? { correction: { label: step.label }, claim: historyHead, ...(step.ops ? { ops: step.ops } : {}) } : {}), deps: true, ...(step.teleport ? { teleport: true as const } : {}), ...routes, ...rides, ...climb, ...falls, ...(quiet ? { quiet } : {}), ...(saveOutcome ? { saveOutcome } : {}) });
      if (!checked.ok) {
        this.#undo.consume(viewer.memberId, op.t, historyScope, historyHead);
        this.#refuse(key, wm, n, "invalid", checked.message);
        return;
      }
      if (viewer.role === "dm" && !this.#forgetAnswered(key, wm, n, command as StackHistoryCommand, checked.op as OpOf<"sys.restore">, viewer, at)) return;
      op = checked.op;
    }
    // A tag already settled is answered from its receipt, before anything else is looked at (docs/design/design-v1-dice.md 4.2).
    const tagged = tagOf(op);
    if (tagged) {
      const settled = this.#receipts.find(viewer.memberId, tagged.tag, tagged.part);
      if (settled) {
        const scope = undoScope(clientOp, this.#staged.state);
        this.#answerFromReceipt(key, wm, n, settled, scope === "none" ? "none" : declaredSetup ? "setup" : scope);
        return;
      }
    }
    if (this.replayFailed) {
      this.#refuse(key, wm, n, "quota", "the room could not be fully loaded and is read-only");
      return;
    }
    if (this.readOnly && !DELETIONS.has(op.t) && !removesPcStats(op) && !quietensSound(op, this.#staged.state)) {
      this.#refuse(key, wm, n, "quota", isBlockSave(op) ? blocksAtQuota(viewer.role) : roomAtQuota(viewer.role));
      return;
    }
    // The ids the device made for new things meet the gate (createIds.ts) after a receipt answered a resend and before
    // admission, so an op it refuses spends no receipt. An undo or redo brings back ids the room took already.
    const minted = this.#opts.idGate ? mintedIds(clientOp) : [];
    const recorded = this.#opts.idGate ? recordedIds(clientOp) : [];
    // An op type's ids are minted or recorded (ID_RULES), never both. A minted id is read under the sender's own key, and
    // its row is held from the time read.
    let mintedTimes = NO_ID_TIMES;
    if (minted.length > 0) {
      const verdict = this.#ids.check(minted, { memberId: viewer.memberId, role: viewer.role }, { keyed: conn.sealIds, key: this.#idKeys.member(viewer.memberId).key });
      if (!verdict.ok) {
        this.#refuse(key, wm, n, verdict.code, verdict.message);
        return;
      }
      mintedTimes = verdict.times;
    } else {
      const verdict = this.#ids.checkRecorded(recorded, conn.sealIds);
      if (!verdict.ok) {
        this.#refuse(key, wm, n, verdict.code, verdict.message);
        return;
      }
    }
    // Step 5 reads the op as the device sent it, before the server turns a dice op into its own.
    const fresh: FreshIds | null = this.#opts.idGate ? { clientOp, keyed: conn.sealIds, held: conn.held } : null;
    /*
     * Admission (docs/design/design-v1-dice.md 1.2), before any permission check, so an op that permissions refuse later has
     * paid for its receipt: the day's caps must have room for one more, then the member's budget is charged. A refusal
     * here leaves no receipt, draws nothing and applies nothing, so refused traffic never spends the room's day. Past
     * this point every outcome writes the op's receipt, in the batch that settles it. Refused, never `busy`, so the
     * device's later ops go on, as with block saves.
     */
    let admitted: Admitted | null = null;
    if (tagged) {
      const player = viewer.role === "player";
      const full = this.#receipts.refusal(viewer.memberId, player);
      if (full !== null) {
        this.#refuse(key, wm, n, "quota", full);
        return;
      }
      if (!this.#rollBudget(viewer).take(admissionCost(op))) {
        this.#refuse(key, wm, n, "quota", ROLLING_TOO_FAST);
        return;
      }
      admitted = { memberId: viewer.memberId, player, ...tagged };
      cmd.admitted = admitted;
    }
    /*
     * A player's block saves past their budget (docs/design/design-v1-companion-stat-blocks.md 3.5) are refused, never answered
     * `busy`: a refusal advances the op sequence, so the device's moves and HP changes after it go on at once, while `busy`
     * would hold every later op behind the save. A delete counts, so creating and deleting cannot churn the op log.
     */
    if (viewer.role === "player" && isBlockOp(op) && !this.#blockSaveBudget(viewer.memberId).take()) {
      this.#refuse(key, wm, n, "quota", BLOCK_SAVES_TOO_FAST, admitted);
      return;
    }
    op = withAssetSizes(op, facts);
    // A server whose sound is off starts none, and a room at its storage limit takes a move for adding nothing.
    if (this.#opts.roomSound === false || this.readOnly) op = withoutMoveSound(op);
    // A player's copy may lack the ground their creatures land on (docs/design/design-v1-map-discovery.md 6), so the real build sets their heights.
    if (viewer.role === "player") op = landedOp(op, this.#staged.state);
    else if (olderPage(conn)) op = olderPagePlaces(op, this.#staged.state);
    // The steps before a walk (#walkNeedsSteps) run here, once every check that reads only the op and its sender has
    // passed and just before its permission check, which reads where they leave the batch's start. The walk's number and
    // time are its arrival's (#moment), read before their work.
    let judge: WalkJudge | null = null;
    if (!restoredFrom && this.#walkNeedsSteps(op)) {
      if (this.#opts.walkCloses) {
        // The old order, for the tests that compare the two: the batch closes, its steps run at the close, and the walk
        // opens the next. Marked while it closes: a throw from the close is a fault outside the op (#commandFailed).
        cmd.requeued = true;
        this.#commitNow();
        cmd.requeued = false;
      } else {
        this.#walkMark = this.#markSteps(this.#batch!);
        this.#stepInPlace(this.#batch!);
        judge = (before, result) => this.#walkShows(before, result);
      }
    }
    // What the press brings about stands already, such as by the same press on another device (shared/presses.ts).
    if (viewer.role === "dm" && pressStands(this.#staged.state, op)) {
      this.#takeIdle(key, wm, n, conn.ackDetails ? { scope: declaredSetup ? "setup" : undoScope(op, this.#staged.state), changed: false, recorded: false } : null);
      return;
    }
    // A player's press that says what its roll did is judged by what they were sent, so the open batch goes out first
    // (docs/design/design-v1-one-roll-once.md 1.4). Else a hit that hides again before it reaches them could refuse it, and a
    // close for such a hit alone would itself show it. Marked while it closes, as a throw from the close is not the press's.
    // The batch closes as of just before the press, whose number is then the one it takes where no batch was open: a later
    // one, past the moment its line is dated by, would say that something was.
    if (viewer.role === "player" && op.t === "actor.hp" && op.landed !== undefined) {
      const { now, number } = this.#now();
      cmd.requeued = true;
      this.#commitNow({ now, number: number - 1 });
      cmd.requeued = false;
    }
    const deps = this.#permissionDeps(viewer, facts);
    let decision = canApply(op, viewer, this.#staged.state, deps);
    // The touch rule (docs/design/design-v1-map-discovery.md 6, MD-R9-1): a player's walk the real build stops lands at its last
    // clear spot, stored as the move made, whatever the build their device holds let it send. Asked only after a refusal,
    // since it runs the check itself. A redo stays refused: its step is gone, as for any refused redo.
    let blocked = false;
    if (!decision.ok && viewer.role === "player" && !restoredFrom) {
      const landed = touchLanding(op, viewer, this.#staged.state, deps);
      const again = landed ? canApply(landed.op, viewer, this.#staged.state, deps) : null;
      if (landed && again?.ok) {
        op = landed.op;
        decision = again;
        blocked = true;
      }
    }
    if (!decision.ok) {
      // A door the player reached but that is gone or moved since they saw it refreshes for everyone who shares that memory (5.3, MD-O-6).
      if (op.t === "door.set" && decision.code === "gone" && viewer.role === "player" && doorReachPassed(op, viewer, this.#staged.state, deps)) {
        this.#ensureBatch().doors.push({ sceneId: op.sceneId, door: op.door, memberId: viewer.memberId });
      }
      const reason = restoredFrom && step && !fromLog ? this.#failedHistory(viewer, restoredFrom, historyScope, step, decision.code, decision.message) : decision.message;
      const message = restoredFrom && step ? `could not ${restoredFrom} ${step.label}: ${reason}` : reason;
      this.#refuse(key, wm, n, decision.code, message, admitted);
      return;
    }
    const reached = this.#hitAlready(key, cmd.group, op);
    if (reached) {
      this.#takeIdle(key, wm, n, reached.detail);
      return;
    }
    // A live op only: a restore replays what was stored, and stored ops apply as stored. Only once the op is permitted, since
    // it reads the stored list the op replaces, which its sender may not see: an earlier refusal would tell them what the list
    // holds (RULES-PRIV-04).
    if (!restoredFrom && addsReservedEntryId(clientOp, this.#staged.state)) {
      this.#refuse(key, wm, n, "invalid", RESERVED_ID, admitted);
      return;
    }
    // Only once the op is permitted too, for the same reason: this reads the character's tokens. A redo or an undo puts back what the room took already.
    if (!restoredFrom && olderPage(conn) && olderPageJoins(op, this.#staged.state)) {
      this.#refuse(key, wm, n, "invalid", ID_TIME_REFUSED, admitted);
      return;
    }
    // The server rolls, only now that the op is permitted, so no refusal depends on the dice (docs/design/design-v1-dice.md 4.2).
    if (isDiceOp(op)) {
      const resolved = resolveDice(op, this.#staged.state, viewer, { draw: this.#opts.draw });
      if (!resolved.ok) {
        this.#refuse(key, wm, n, resolved.code, resolved.message, admitted);
        return;
      }
      const checked = checkServerOp(resolved.op);
      if (!checked.ok) {
        this.#refuse(key, wm, n, "invalid", checked.message, admitted);
        return;
      }
      op = checked.op;
    }
    const before = this.#staged.state;
    const naturalScope = undoScope(op, before);
    const actionScope = naturalScope === "none" ? "none" : declaredSetup ? "setup" : naturalScope;
    if (sameGroup && actionScope !== "none" && actionScope !== priorGroup.scope) {
      this.#refuse(key, wm, n, "invalid", "this gesture's undo scope was fixed by its first accepted part", admitted);
      return;
    }
    // A live op only: a restore puts back what was stored.
    if (!restoredFrom) {
      const settled = this.#pageCopies.settle(op, before, key, cmd.group);
      if (settled === null) {
        this.#takeIdle(key, wm, n, conn.ackDetails ? { scope: actionScope, changed: false, recorded: false } : null);
        return;
      }
      op = settled.t === "token.create" ? { ...settled, token: placedToken(before, settled.token) } : settled;
    }
    // The DM's builder ops ask before players' remembered map is forgotten, unless sent with the yes (5.3).
    const asks = viewer.role === "dm" && ASK_OPS.has(op.t) && (op as { forget?: true }).forget !== true;
    // A step that takes back or brings back a move, an HP change from the log, or a DM's hide, show or lock, is bookkeeping as the
    // change was. Only a DM's restore is read for toggles: it reads stored fields, so a player's work never grows with hidden ones.
    const restoresBookkeeping = step?.poses !== undefined || fromLog || (viewer.role === "dm" && restoresToggles(op, before));
    let reduced = this.#reduce(op, viewer, asks, at, mintedTimes, restoresBookkeeping, recorded, fresh, judge);
    if (!reduced.ok && reduced.unseen) {
      // The walk changes nothing a player sees: only its steps go, and it is reduced once without them, as where they
      // never ran. Their absence changes nothing either (the steps only add explored ground), which is logged if not.
      this.#restoreSteps();
      reduced = this.#reduce(op, viewer, asks, at, mintedTimes, restoresBookkeeping, recorded, fresh, (again, result) => {
        if (this.#walkShows(again, result) && !this.#toldWalkMoved) {
          this.#toldWalkMoved = true;
          this.#log.warn({ roomId: this.roomId }, "walk result moved by its steps");
        }
        return true;
      });
    }
    // A move that the room has no space for with its sound goes without it, rather than be refused over its music.
    const still = reduced.ok ? op : withoutMoveSound(op);
    if (still !== op) {
      op = still;
      reduced = this.#reduce(op, viewer, asks, at, mintedTimes, restoresBookkeeping, recorded, fresh, judge);
    }
    if (!reduced.ok && reduced.code === "forget" && cmd.group !== undefined) this.#askRefused.set(key, cmd.group);
    if (!reduced.ok) {
      // A restore that failed says which step it was, so a refused undo is never a riddle.
      const reason = restoredFrom && step && !fromLog ? this.#failedHistory(viewer, restoredFrom, historyScope, step, reduced.code, reduced.message) : reduced.message;
      const message = restoredFrom && step ? `could not ${restoredFrom} ${step.label}: ${reason}` : reason;
      this.#refuse(key, wm, n, reduced.code, message, admitted, reduced.ids);
      return;
    }
    wm.staged = n;
    const batch = this.#ensureBatch();
    push(batch.acks, key, n);
    let recording: ReturnType<UndoStacks["push"]> = "none";
    if (blocked) push(batch.blocked, key, n);
    // A door a player opened or closed, whether or not it changed, shows as it is to everyone who shares that memory (5.3, MD-O-6).
    if (op.t === "door.set" && viewer.role === "player") batch.doors.push({ sceneId: op.sceneId, door: op.door, memberId: viewer.memberId });
    if (reduced.trapped && viewer.role === "player") push(batch.trapped, key, n);
    const stamped = stampedAt(op, this.#staged.state);
    if (stamped !== undefined) push(batch.stamped, key, { n, at: stamped });
    batch.watermarks.set(key, n);
    if (admitted) this.#stageReceipt(batch, admitted, { state: "committed", seq: reduced.number });
    if (cmd.group !== undefined && actionScope !== "none" && !trackedOutcome) this.#groupScopes.set(key, { group: cmd.group, scope: actionScope, declared: cmd.groupScope === "setup" || (sameGroup && priorGroup.declared) });
    if (restoredFrom && step) {
      push(batch.restored, key, { n, what: saveOutcomeMissing ? cutText(step.label, 200 - SAVE_CANNOT_REOPEN.length) + SAVE_CANNOT_REOPEN : step.label });
      const all = reduced.inverse ?? (op.t === "sys.restore" && op.saveOutcome ? [] : null);
      const inverse = all && viewer.role === "player" ? withoutDroppedWalks(all, reduced.walksDropped, this.#staged.state) : all;
      // A change taken back from the log goes on no stack. Redone, it would come back with no line to say so, and its own line
      // would read as taken back for good. The DM deals it again instead, which the log records.
      if (!fromLog && historyHead !== undefined) this.#undo.consume(viewer.memberId, restoredFrom, historyScope, historyHead);
      // A player's undone or redone step keeps no fall card either, and its records carry the part of a card an undo took off (undo.ts fallsRestored).
      const restored = inverse && step.poses ? withoutFallCards(inverse) : inverse;
      const falls = step.poses ? fallsRestored(step.falls, restoredFrom, before, this.#staged.state) : undefined;
      if (restored && !fromLog) this.#undo.pushRestored(viewer.memberId, restoredFrom, restored, step.label, step.poses ? posesAfter(this.#staged.state, restored, this.#shows(viewer), keptFrom(step.poses, before)) : undefined, step.origin, step.teleport === true, step, { scope: historyScope, ...(viewer.role === "dm" ? { values: dmHistoryValues(restored, before, this.#staged.state, historyScope === "play") } : {}), ...(falls ? { falls } : {}), partys: partysGone(restored, before, this.#staged.state) });
    } else if (actionScope !== "none" && UndoStacks.records(viewer.role, op, before) && (reduced.inverse || trackedOutcome)) {
      // Players keep their existing pose and trap rules. DM history independently records eligible token poses and
      // keeps every other inverse, including trap effects, under its original whole-value guard.
      const pose = viewer.role === "player" && (isPoseOp(op) || isResizeOp(op));
      const trapWrote = reduced.trapWrote;
      const allEntries = viewer.role === "player" ? withoutDroppedWalks(reduced.inverse ?? [], reduced.walksDropped, this.#staged.state) : (reduced.inverse ?? []);
      // Nor a fall's card, which the step settles by its records alone (docs/design/design-v1-floors.md phase 4, 4.5).
      const inverse = pose ? withoutFallCards(trapWrote ? allEntries.filter((e) => !trapWrote.has(e.key)) : allEntries) : allEntries;
      const poses = pose ? posesAfter(this.#staged.state, inverse, this.#shows(viewer), plannedOn(before, op)) : undefined;
      // One record a root the player received at the op whose key the step kept (D-261119-120), read off the room before it.
      const falls = pose ? fallsKept(reduced.falls, inverse, this.#shows(viewer, before)) : [];
      // A teleport's step remembers it, so its redo passes the wall again (docs/design/design-v1-maps-vision.md 4.1).
      const teleport = op.t === "token.move" && op.teleport !== undefined;
      // A player's walk keeps its route for the redo (docs/design/design-v1-movement.md 7.4), a plain move as its one straight piece.
      const walk: Walk | undefined =
        poses && op.t === "token.move" && !teleport ? { tokenId: op.tokenId, route: op.route ?? [[op.x, op.y, 0, 0]], routed: op.route !== undefined } : undefined;
      const rides = poses ? ridesChanged(before, this.#staged.state) : undefined;
      // A climb's step names the stairs it took, read here off the room before it, never from the device (undo.ts UndoEntry.climb).
      const climb = climbOf(before, op);
      const wing = this.#wingGroups.get(key);
      const label = wing !== undefined && wing.group === cmd.group ? wingLabel(before, wing.sceneId) : describeOp(clientOp, before, viewer, this.#staged.state);
      recording = this.#undo.push(viewer.memberId, inverse, label, trackedOutcome ? undefined : cmd.group, poses, { client: key, n }, tallyOf(clientOp, before, this.#staged.state), teleport, walk, rides, reduced.trapped === true, { scope: viewer.role === "dm" ? actionScope : "play", declared: declaredSetup, ...(op.t === "actor.outcome" && op.page ? { saveOutcome: { id: op.page.id, plan: op.plan } } : {}), ...(viewer.role === "dm" ? { values: dmHistoryValues(inverse, before, this.#staged.state, actionScope === "play") } : {}), ...(climb ? { climb } : {}), ...(falls.length > 0 ? { falls } : {}), ...(reduced.logged || reduced.answered ? { op: reduced.number } : {}), ...(reduced.answered ? { answered: true as const } : {}), partys: partysGone(inverse, before, this.#staged.state) });
    }
    const detail: Hit["detail"] = conn.ackDetails ? { scope: actionScope, changed: reduced.changed, recorded: recording === "recorded", ...(recording === "too-large" ? { tooLarge: true as const } : {}) } : null;
    if (detail) push(batch.ackDetails, key, { n, ...detail });
    this.#keepHit(key, cmd.group, op, before, detail);
    if (!restoredFrom) this.#pageCopies.took(op, before, key, cmd.group);
    this.#scheduleCommit();
  }

  /** Answers an op that is taken with nothing to do, and so is not stored. */
  #takeIdle(key: ClientKey, wm: Watermark, n: number, detail: Hit["detail"]): void {
    wm.staged = n;
    const batch = this.#ensureBatch();
    this.#countAnswer(batch);
    push(batch.acks, key, n);
    if (detail) push(batch.ackDetails, key, { n, ...detail });
    batch.watermarks.set(key, n);
    this.#scheduleCommit();
  }

  /**
   * A gesture's earlier damage or healing that reached this op's creature by
   * another token of it. The op is then taken with nothing to do and
   * answered as that one was, so the answer does not tell the sender that
   * the two are one creature.
   */
  #hitAlready(key: ClientKey, group: string | undefined, op: Op): Hit | null {
    const hit = group === undefined ? null : hitOf(op, this.#staged.state);
    const kept = this.#hits.get(key);
    const was = hit && kept?.group === group ? kept?.by.get(hit.creature) : undefined;
    return hit && was && was.target !== hit.target ? was : null;
  }

  #keepHit(key: ClientKey, group: string | undefined, op: Op, before: RoomState, detail: Hit["detail"]): void {
    const hit = group === undefined ? null : hitOf(op, before);
    if (group === undefined || !hit) return;
    let kept = this.#hits.get(key);
    if (kept?.group !== group) this.#hits.set(key, (kept = { group, by: new Map() }));
    if (!kept.by.has(hit.creature)) kept.by.set(hit.creature, { target: hit.target, detail });
  }

  /** Every key a recorded id may have been made under: each current member's and the room's server key. */
  #allIdKeys(): IdKey[] {
    return [...Object.keys(this.#staged.state.members).map((memberId) => this.#idKeys.member(memberId).key), this.#idKeys.server.key];
  }

  #failedHistory(viewer: Viewer, direction: HistoryDirection, scope: HistoryScope, step: UndoEntry, code: RefusalCode, reason: string): string {
    if (code === "quota" || code === "forget") return reason;
    const dependencies = [DEPENDED_ON, PARENT_GONE, MOVE_PLAYERS_FIRST_BACK].includes(reason) ? restoreReferenceConflicts(this.#staged.state, dmPoseRestore(this.#staged.state, step.entries, step.values)) : [];
    const attributable = reason === CHANGED_SINCE || reason === MOVED_SINCE || dependencies.length > 0;
    const blocker = viewer.role === "dm" && attributable ? this.#undo.retain(viewer.memberId, direction, scope, this.#staged.state, dependencies) : null;
    if (blocker) {
      const verb = blocker.direction === "undo" ? "Undo" : "Redo";
      return blocker.buried ? `${verb} the ${blocker.scope} steps through ${blocker.label} first` : `${verb} the ${blocker.scope} step first: ${blocker.label}`;
    }
    // A sound playing under the use the step would take from it (docs/design/design-v1-music.md 6.6) keeps the step, so
    // once the DM stops it the same Undo works. So does a DM's step that stairs refuse (docs/design/design-v1-floors.md
    // phase 2, 8, D-261109-108), placed by another DM: once they go, the same Undo works.
    const stairs = isStairsRefusal(reason);
    // A floor the restore would bring back whose level a floor added or moved since holds keeps the step too, so freeing the
    // level lets the same Undo or Redo work. The words come from the step, as floorProblem names only the scene.
    const taken = code === "invalid" && viewer.role === "dm" ? levelTakenWords(this.#staged.state, step.entries, direction) : null;
    if (step.id && !isPlayingRefusal(reason) && !(stairs && viewer.role === "dm") && taken === null) this.#undo.consume(viewer.memberId, direction, scope, step.id);
    if (taken !== null) return taken;
    if (reason === CHANGED_SINCE && viewer.role === "dm") return changedCreatures(this.#staged.state, dmPoseRestore(this.#staged.state, step.entries, step.values)) ?? reason;
    if (!stairs) return reason;
    // Stairs the restore would put back are not there to remove: the words name what stands in their way instead (FL2-OPUS-2).
    const absent = restoredLinkWords(this.#staged.state, step.entries);
    // Only history knows who placed the stairs, and it can be trimmed or lost, so a restore's words are true whoever did.
    return absent ?? restoreStairsWords(reason);
  }

  /** Which tokens a viewer sees in the staged room, or in `state`, as their undo's poses read links (undo.ts poseOf). */
  #shows(viewer: Viewer, state: RoomState = this.#staged.state): (tokenId: string) => boolean {
    return (id) => viewer.role === "dm" || projectEntity(keys.token(id), state, viewer, { sceneId: state.meta.playerSceneId }) !== null;
  }

  /**
   * The bucket an op spends beside its socket's: a player's spends their
   * member's own, at one socket's numbers, and the DM's and the server's
   * spend the room's.
   */
  #rateOf(conn: Connection): TokenBucket {
    if (conn.viewer.role !== "player") return this.#roomRate;
    let bucket = this.#memberRates.get(conn.viewer.memberId);
    if (!bucket) {
      bucket = new TokenBucket(OP_RATE.perSec, OP_RATE.burst, () => this.#time());
      this.#memberRates.set(conn.viewer.memberId, bucket);
    }
    return bucket;
  }

  #blockSaveBudget(memberId: string): TokenBucket {
    let bucket = this.#blockSaves.get(memberId);
    if (!bucket) {
      bucket = new TokenBucket(1000 / LIMITS.companionBlockWriteRefillMs, LIMITS.companionBlockWriteBurst, () => this.#time());
      this.#blockSaves.set(memberId, bucket);
    }
    return bucket;
  }

  /** Each member's budget of tagged ops (docs/design/design-v1-dice.md 4.4), by the role they act in. */
  #rollBudget(viewer: Viewer): TokenBucket {
    const key = `${viewer.role}:${viewer.memberId}`;
    let bucket = this.#rollBudgets.get(key);
    if (!bucket) {
      const dm = viewer.role === "dm";
      bucket = new TokenBucket(1000 / (dm ? LIMITS.dmRollRefillMs : LIMITS.playerRollRefillMs), dm ? LIMITS.dmRollBurst : LIMITS.playerRollBurst, () => this.#time());
      this.#rollBudgets.set(key, bucket);
    }
    return bucket;
  }

  /**
   * A refusal. One after admission (`admitted`) writes the op's receipt with
   * the same words, so the same tag sent again is refused again.
   */
  #refuse(key: ClientKey, wm: Watermark, n: number, code: RefusalCode, message: string, admitted: Admitted | null = null, ids?: readonly string[]): Batch {
    // Any refusal ends the client's gesture still asking: a later part then finds no chain and is refused, so none is read on a guess.
    this.#asking.delete(key);
    wm.staged = n;
    const batch = this.#ensureBatch();
    this.#countAnswer(batch);
    const words = cutText(message, 200);
    push(batch.rejects, key, ids && ids.length > 0 ? { n, code, message: words, ids: [...ids.slice(0, MAX_REFUSED_IDS)] } : { n, code, message: words });
    batch.watermarks.set(key, n);
    if (admitted) this.#stageReceipt(batch, admitted, { state: "refused", code, message: words });
    this.#scheduleCommit();
    return batch;
  }

  #stageReceipt(batch: Batch, admitted: Admitted, outcome: Pick<Receipt, "state" | "seq" | "code" | "message">): void {
    const receipt: Receipt = { memberId: admitted.memberId, tag: admitted.tag, part: admitted.part, player: admitted.player, at: this.#time(), ...outcome };
    this.#receipts.stage(receipt);
    batch.receipts.push(receipt);
    this.#tag(receipt);
  }

  /**
   * A tagged op whose tag is settled (docs/design/design-v1-dice.md 1.2), whatever
   * its `n`: a committed one is answered with its ack and no change, a
   * refused one with the same refusal. It spends no budget and draws
   * nothing, so any retry with the same tag within 24 hours is safe.
   */
  #answerFromReceipt(key: ClientKey, wm: Watermark, n: number, receipt: Receipt, scope: OpAcknowledgment["scope"]): void {
    if (receipt.state === "refused") {
      this.#refuse(key, wm, n, receipt.code ?? "invalid", receipt.message ?? "refused");
      return;
    }
    wm.staged = n;
    const batch = this.#ensureBatch();
    this.#countAnswer(batch);
    push(batch.acks, key, n);
    if (this.#clients.get(key)?.ackDetails) push(batch.ackDetails, key, { n, scope, changed: false, recorded: false });
    batch.watermarks.set(key, n);
    this.#scheduleCommit();
  }

  /**
   * The ask before an Undo or a Redo of the DM's (docs/design/design-v1-map-discovery.md
   * 5.3): a preflight of the step it would take, left on its stack. A step
   * that would put a layer's estimate past its cap is refused with
   * FORGET_ASK, and the yes names the refused op's `n`. A yes for a step
   * that no longer heads the stack is refused as stale, so it never
   * forgets for another step. True when the op goes on.
   */
  #forgetAnswered(key: ClientKey, wm: Watermark, n: number, op: StackHistoryCommand, restore: OpOf<"sys.restore">, viewer: Viewer, at: string): boolean {
    const asked = this.#forgetAsks.get(key);
    let confirmed = false;
    if (op.forget !== undefined) {
      if (asked && asked.n === op.forget && asked.head === op.head) {
        confirmed = true;
      } else {
        this.#refuse(key, wm, n, "invalid", FORGET_STALE);
        return false;
      }
    }
    const result = applyOp(this.#staged.state, restore, viewer, { seq: this.#nextNumber(), at });
    const over = result.ok && this.#memoryEstimate(result.state, result.touched, false)?.over;
    if (!over || confirmed) {
      this.#forgetAsks.delete(key);
      return true;
    }
    this.#forgetAsks.set(key, { n, head: op.head });
    this.#refuse(key, wm, n, "forget", FORGET_ASK);
    return false;
  }

  /**
   * Each layer's running estimate with what an op could add (5.3): its
   * memory as the batch found it, charged, and every op's growth since.
   * `over` when one would pass its cap. Null when the op adds nothing.
   * `applied` when `after` may be staged, so its map step can reuse a
   * complete scan. A copy that is only read and thrown away (an undo's
   * preflight, an ask) takes the cheaper scan that skips unheld ground.
   */
  #memoryEstimate(after: RoomState, touched: readonly EntityKey[], applied: boolean, from: { before: RoomState; totals: ReadonlyMap<string, number> } | null = null): { over: boolean; next: ReadonlyMap<string, number>; commit: () => void } | null {
    const growth = this.#opts.memoryGrowth(from?.before ?? this.#staged.state, after, touched, applied);
    if (growth.size === 0) return null;
    const estimate = this.#ensureBatch().estimate;
    const next = new Map<string, number>();
    let over = false;
    for (const [layer, bytes] of growth) {
      const [sceneId, member] = JSON.parse(layer) as [string, string | null];
      const scene = after.scenes[sceneId]!;
      const total = (from?.totals.get(layer) ?? estimate.get(layer) ?? layerCharge(this.#staged.state, this.#staged.state.scenes[sceneId] ?? scene, member)) + bytes;
      next.set(layer, total);
      if (total > this.#sizes.memoryCap(after, scene, member)) over = true;
    }
    return { over, next, commit: () => next.forEach((total, layer) => estimate.set(layer, total)) };
  }

  /**
   * Ends a client's ask state that its next op leaves behind (MD4-ASTRA-6):
   * a chain of another undo group, and every chain past ASK_CHAIN_MS.
   */
  #endAsks(key: ClientKey, group: string | undefined): void {
    const now = this.#time();
    for (const [k, chain] of this.#asking) if ((k === key && chain.group !== group) || now - chain.at > ASK_CHAIN_MS) this.#asking.delete(k);
  }

  /**
   * A gesture's ask (`build.ask`, docs/design/design-v1-map-discovery.md 5.3): the
   * ops of a DM's builder gesture, read in turn on a copy of the room as
   * they would apply, each layer's estimate taking each one's growth, as
   * #reduce reads one op. Nothing is applied, logged or stored. The asks of
   * one undo group read on one copy, part after part, so a gesture past one
   * ask asks in parts and its last ask answers: past a layer's cap it is
   * refused with FORGET_ASK, and so is the rest of its group (#askRefused),
   * else taken with no change. An op that would be refused for itself is
   * left out, as it will be refused when it comes. A part after the first
   * whose chain is gone, after a restart or any of the ends #asking names,
   * is refused with ASK_LOST, and the device asks again from the start
   * (MD4-ASTRA-5). The reading yields every ASK_TURN_MS (#readAsk).
   */
  #answerAsk(key: ClientKey, wm: Watermark, n: number, op: OpOf<"build.ask">, group: string | undefined, viewer: Viewer): void {
    if (viewer.role !== "dm" || viewer === SERVER_ACTOR) {
      this.#refuse(key, wm, n, "forbidden", "only the DM builds");
      return;
    }
    if (group === undefined) {
      this.#refuse(key, wm, n, "invalid", "an ask goes with its gesture's undo group");
      return;
    }
    const known = this.#asking.get(key);
    this.#asking.delete(key);
    let chain: AskChain;
    if (op.part === 0) chain = { group, next: 0, at: this.#time(), state: this.#staged.state, totals: new Map<string, number>(), over: false };
    else if (known && known.group === group && known.next === op.part) chain = known;
    else {
      this.#refuse(key, wm, n, "invalid", ASK_LOST);
      return;
    }
    // Read from a turn of its own, so no turn holds the end of what came before, such as an earlier part's answer, and an op of this one.
    const number = this.#nextNumber();
    const read: AskRead = { key, wm, n, op, group, viewer, chain, next: 0, ctx: { seq: number, at: this.#atOf(number) }, moment: this.#now() };
    this.#reading = read;
    setImmediate(() => this.#readOn(read));
  }

  /**
   * Reads an ask's ops for one turn: at least one, and on while the turn
   * is under ASK_TURN_MS (MD4-ASTRA-7). True once all are read or the
   * gesture is past a cap. A turn takes as long as its longest op, about a
   * batch's time with that op alone.
   */
  #readAsk(read: AskRead): boolean {
    const { op, chain } = read;
    if (read.next === 0 && op.clear) {
      // A wing's ask (docs/design: dungeon generator phase 3, 3.6): its join as planned, and every part's footprint so far clear,
      // read against the room as it stands now, since its own ops are only asked and another's may land between parts.
      const now = this.#staged.state;
      chain.wing = wingFootprint(now, op.sceneId, op.ops, op.clear, chain.wing);
      if (joinChanged(now, op.sceneId, op.clear)) read.refused = JOIN_CHANGED;
      else if (wingClash(now, op.sceneId, [], op.clear, chain.wing) !== null) read.refused = WING_MOVED;
      if (read.refused !== undefined) return true;
    }
    const until = performance.now() + ASK_TURN_MS;
    while (read.next < op.ops.length && !chain.over) {
      const inner = op.ops[read.next++]!;
      if (inner.sceneId !== op.sceneId) continue;
      const result = applyOp(chain.state, inner, read.viewer, read.ctx);
      if (result.ok) {
        const memory = this.#memoryEstimate(result.state, result.touched, false, { before: chain.state, totals: chain.totals });
        memory?.next.forEach((total, layer) => chain.totals.set(layer, total));
        if (memory?.over) chain.over = true;
        chain.state = result.state;
      }
      if (performance.now() >= until) break;
    }
    return read.next >= op.ops.length || chain.over;
  }

  /** The next turn of an ask being read, and its answer once read, after which the queue goes on. */
  #readOn(read: AskRead): void {
    if (this.#reading !== read || this.#closed) return;
    // Its answer, or its fault's refusal, takes its number from when the ask came, as every queued command does (#enqueue).
    this.#moment = read.moment;
    try {
      if (!this.#readAsk(read)) {
        setImmediate(() => this.#readOn(read));
        return;
      }
      this.#reading = null;
      this.#finishAsk(read);
    } catch (err) {
      // A command of its own, read outside the queue, so it fails as a queued one does. Its socket is still the client's
      // current one, since a hello from a new socket waits behind the reading, and the gesture's later ops go with it.
      this.#reading = null;
      this.#asking.delete(read.key);
      // Before #finishAsk staged the ask, it is refused as an op that threw before staging is, and its socket stays.
      const conn = this.#clients.get(read.key) ?? null;
      let keepOpen = false;
      if (read.wm.staged < read.n) {
        keepOpen = this.#refuseFault(conn, read.key, read.wm, read.n, null);
      } else {
        // Past staging its number is settled with it, so the resend after the reconnect is answered from the watermark.
        const batch = this.#batch;
        if (batch) batch.watermarks.set(read.key, Math.max(batch.watermarks.get(read.key) ?? 0, read.n));
      }
      this.#fault("ask read failed", err, conn, "build.ask", keepOpen);
      // A batch the reading began (#memoryEstimate) would otherwise wait for another command to commit it.
      this.#scheduleCommit();
    } finally {
      this.#moment = null;
    }
    this.#drain();
  }

  /** An ask read whole: a part with more to come keeps its chain while its socket stays, and the last answers for the gesture. */
  #finishAsk(read: AskRead): void {
    const { key, wm, n, op, group, chain } = read;
    // A refused wing drops its chain: the parts after it find none, and the device takes the first refusal as final.
    if (read.refused !== undefined) {
      this.#refuse(key, wm, n, "invalid", read.refused);
      return;
    }
    // Taken or asked about, the wing's ops come next in this group, the yes or not.
    if (op.clear && this.#clients.has(key)) this.#wingGroups.set(key, { group, sceneId: op.sceneId });
    if (op.more) {
      if (this.#clients.has(key)) this.#asking.set(key, { ...chain, next: op.part + 1, at: this.#time() });
    } else if (chain.over) {
      // Kept only while its socket stays, as a chain is (MD4-ASTRA-12).
      if (this.#clients.has(key)) this.#askRefused.set(key, group);
      this.#refuse(key, wm, n, "forget", FORGET_ASK);
      return;
    }
    wm.staged = n;
    const batch = this.#ensureBatch();
    this.#countAnswer(batch);
    push(batch.acks, key, n);
    if (this.#clients.get(key)?.ackDetails) push(batch.ackDetails, key, { n, scope: "none", changed: false, recorded: false });
    batch.watermarks.set(key, n);
    this.#scheduleCommit();
  }

  /**
   * Steps 7 and 8: reduce on the staged state, then check the limits on what
   * came out. `asks` refuses with FORGET_ASK an op that would pass a layer's
   * cap. A counted op (counted.ts) reduces with the next number (#nextNumber)
   * and the time made from it, an uncounted one with the stored number as
   * it stands and the clock.
   *
   * An op that passes is installed in one step with nothing in it that can
   * throw, everything it needs made before: its row joins the batch with
   * the staged state, `seq` and the numbers moving, and the fan-out's keys.
   * So a throw before the install leaves no trace of the op and no gap in
   * `seq`, and its refusal (#refuseFault) takes a number once. A throw
   * after it keeps all of the op, its row once and its keys, whose number
   * #settleStaged settles, and the next op's numbers stay above it.
   */
  #reduce(op: Op, viewer: Viewer, asks = false, given?: string, minted: ReadonlyMap<string, number> = NO_ID_TIMES, restoresBookkeeping = false, recorded: readonly string[] = [], fresh: FreshIds | null = null, judge: WalkJudge | null = null): Reduced {
    const counts = counted(op.t, OP_VERSION);
    const moment = this.#now();
    const number = counts ? this.#nextNumber() : this.#pub;
    const at = given ?? (counts ? this.#atOf(number) : new Date(moment.now).toISOString());
    const result = applyOp(this.#staged.state, op, viewer, counts ? { seq: number, at } : { seq: number, at, uncounted: true });
    if (!result.ok) return result;
    // Step 5 of the id gate (createIds.ts): a version 7 id of a new thing in a field the clock does not read refuses the
    // whole op, which leaves no row. A keyed socket is told which ids, so its one retry makes exactly those again.
    if (fresh) {
      const found = newV7Ids(fresh.clientOp, this.#staged.state, viewer, fresh.held);
      const refused = found.length > 0 ? this.#ids.refusesV7(fresh.keyed) : null;
      if (refused) return fresh.keyed ? { ...refused, ids: found } : refused;
    }
    // The limits read the op as it would apply with no trap step: what a trap writes is reserved or counted ahead, so a
    // springing never changes whether an op passes (docs/design/design-v1-traps.md 6.7). The room stored is the op's real result.
    const measured = result.withoutTraps ? result.withoutTraps() : result;
    if (!measured.ok) return measured;
    // A DM's op that lands creatures on another floor, by a fall or a trapdoor's drop (docs/design/design-v1-floors.md
    // phase 4, 4.2, 4.6), meets that floor's limits too, as a DM's climb does (FL2-ASTRA-03). A player's never does, for
    // the reasons a climb's does not.
    const landed = viewer.role === "dm" ? landingFloors(this.#staged.state, measured.state, measured.touched) : [];
    const sceneIds = [...new Set([...scenesOf(op, this.#staged.state, measured.state, viewer.role), ...landed])];
    const before = this.#staged.state;
    // A player's op meets their seats over their own view and the far line, the DM's and the server's the caps over what
    // no seat holds (shared/limits.ts admitLimits). `before` with no scene too, so a show past the room's handout pages
    // says that showing counts them again.
    const kind = limitKind(op, restoresBookkeeping);
    const sender: LimitSender = viewer.role === "player" ? { role: "player", memberId: viewer.memberId, viewOf: (state) => seatView(state, viewer.memberId) } : { role: "dm" };
    const limits: LimitCheck = admitLimits(measured.state, sceneIds[0] ?? null, before, sender, kind);
    if (!limits.ok) return limits;
    for (const sceneId of sceneIds.slice(1)) {
      const more = admitLimits(measured.state, sceneId, before, sender, kind);
      if (!more.ok) return more;
    }
    // A scene's floors fit together after every op, undo, redo and restore (docs/design/design-v1-floors.md 9,
    // D-261107-221): checked here on the server's own state, never in the reducer, which a device replays on its copy.
    for (const sceneId of floorsWritten(measured.touched, sceneIds, before, measured.state)) {
      const problem = floorProblem(measured.state, sceneId);
      if (problem !== null) return { ok: false, code: "invalid", message: problem };
    }
    // The split's counting pass (docs/design/design-v1-maps-vision.md 2.1), on every scene whose walls the op may have changed. Over a
    // cap it refuses with `quota` before any piece is built. Both it and the sight cap read every pit border as raised, so a
    // pit trap counts its walls from the start and opening one never raises a count (docs/design/design-v1-traps.md 6.7).
    const moved = [...new Set([...wallsMoved(this.#staged.state, measured.state), ...pitsMoved(this.#staged.state, measured.state, trapsTouched(measured.touched))])];
    for (const sceneId of moved) {
      const split = splitCheck(withPitsCounted(measured.state, sceneId), sceneId);
      if (!split.ok) return split;
    }
    // The cap on a vision scene's potential sight pieces (docs/design/design-v1-maps-vision.md 2.4), on every scene whose walls or
    // vision the op may have changed.
    for (const sceneId of new Set([...sceneIds, ...moved])) {
      const sight = sightPiecesCheck(withPitsCounted(measured.state, sceneId), sceneId, withPitsCounted(this.#staged.state, sceneId));
      if (!sight.ok) return sight;
    }
    // Every scene the op wrote into, read from what it touched, so no op's growth escapes its scenes' bounds.
    const grown = [...new Set([...sceneIds, ...touchedScenes(this.#staged.state, measured.state, measured.touched), ...touchedScenes(this.#staged.state, result.state, result.touched)])];
    const size = this.#bytesMeet(op, kind, viewer, measured.state, grown, growthBound(this.#staged.state, measured.state, measured.touched));
    // The state limit is what refuses a block save here, since the projected scene leaves blocks out: it says what to do.
    if (!size.ok) {
      const refused = withFloorWords(op, this.#staged.state, size, this.#sizes.refusedScene);
      return isBlockSave(op) ? { ...refused, message: blocksRoomTooFull(viewer.role) } : refused;
    }
    // Only the DM's ops grow players' memory by what they build: a player's door is touched, which drops its entries.
    // An op that asks is refused only past a cap, so it is scanned as applied: nearly every one goes on to its map step.
    const memory = viewer.role === "dm" && viewer !== SERVER_ACTOR ? this.#memoryEstimate(result.state, result.touched, true) : null;
    if (asks && memory?.over) return { ok: false, code: "forget", message: FORGET_ASK };
    // The room stored is the real one, larger only by what a public springing changed, which every viewer sees anyway: the
    // guard counts that too, so its bounds stay bounds of what is stored.
    const springing = measured !== result ? growthBound(measured.state, result.state, [...new Set([...measured.touched, ...result.touched])]) : null;
    // A walk after its steps is judged on its prepared result, before anything is installed (W).
    if (judge && !judge(this.#staged.state, result)) return UNSEEN;
    // So is a group save whose roll had landed where it lands now (docs/design/design-v1-one-roll-once.md 1.4).
    const met = landingsMet(this.#staged.state, viewer, op, result.log);
    if (met) return met;
    // From the install on, the steps a walk ran first stay with it.
    this.#walkMark = null;
    const batch = this.#ensureBatch();
    const seq = this.#staged.seq + 1;
    const record: OpRecord = { seq, pub: number, at, actor: viewer, op, log: result.log };
    // The install. The op's ids and the roll its ask took join the batch with it, so no op is stored without them.
    batch.ops.push(record);
    this.#tag(record);
    if (result.state.meta.name !== before.meta.name) batch.nameFrom = this.#origin;
    this.#staged = { state: result.state, seq };
    this.#pageCopies.applied(before, result.state, result.touched);
    this.#sizes.accept(result.state);
    // Ids recorded without the gate are the server's rows, outside every budget and every device's ask. Only a version 7
    // or 8 id the gate does not hold yet gets one: no other can come back in a live create, and a plan applied again keeps
    // its first row. A version 8 one is held past every time it reads to under any current member's key or the server's
    // (createIds.ts recordedRow), so whoever's key reads it meets the row before the clock would pass it.
    const rows = [...minted].map(([id, time]) => idRow(id, viewer.memberId, moment.now, time));
    for (const id of recorded) {
      if (this.#ids.taken(id)) continue;
      const time = idTime(id);
      if (time !== null) rows.push(idRow(id, SERVER_MEMBER, moment.now, time));
      else if (isSealedShape(id)) rows.push(recordedRow(id, moment.now, this.#allIdKeys()));
    }
    if (rows.length > 0) {
      this.#ids.stage(rows);
      batch.ids.push(...rows);
      for (const row of rows) this.#tag(row);
    }
    if (op.t === "cast.ask" && op.cast.damage) {
      const take = this.#receipts.take(viewer.memberId, op.cast.damage.tag, op.cast.id);
      batch.takes.push(take);
      this.#tag(take);
    }
    if (counts) {
      this.#pub = this.#handed = number;
      batch.answered++;
    }
    for (const key of result.touched) batch.touched.push(key);
    if (result.global) batch.global = true;
    if (springing !== null) this.#sizes.grew(springing, grown);
    memory?.commit();
    if (counts) this.lastOpAt = moment.now;
    // An area's reminder is judged on the sight this op left, not cut to explored ground (pendingGround), so that sight
    // is explored at once: a later op in the batch that looks away must not leave the line resting on ground never held.
    // Only for a line some player reads as written: one no player reads rests on nothing anyone holds.
    if (result.log.some((e) => e.data?.type === "area" && reachesPlayers(eventReach(result.state, e.data)))) this.#exploreNow(batch);
    // Both values are lazy. History reads the inverse, while only an opted-in sender needs semantic acknowledgment hashes.
    return {
      ok: true,
      number,
      ...(result.log.length > 0 ? { logged: true as const } : {}),
      ...(result.answered ? { answered: true as const } : {}),
      get inverse() {
        return result.inverse;
      },
      get changed() {
        return changedFor(op, before, result.state, result.touched);
      },
      ...(result.trapped ? { trapped: true as const } : {}),
      ...(result.trapWrote ? { trapWrote: result.trapWrote } : {}),
      ...(result.walksDropped ? { walksDropped: result.walksDropped } : {}),
      ...(result.falls ? { falls: result.falls } : {}),
    };
  }

  /**
   * The byte lines an op meets (sizeGuard.ts): none for a deletion or the
   * server's own op. A move of the players' scene that leaves the room's
   * reserves no larger is never refused, so cleanup never needs new room.
   * One that starts the scene's sound adds a run, which meets the far line
   * alone, as the scene's sound sent by itself does. A player's op meets
   * only the far line, with per-player vision's reserves at their widest.
   * The DM's meets the near lines over their part and the far line, at the
   * widest when the op raises them, so a lone DM cannot build what later
   * joins would carry past it. An exempt kind (a move, a turn, HP, a roll, a
   * chat line), whoever sends it, meets the far line alone and reads it
   * whole, past the reserve other ops stop short of.
   */
  #bytesMeet(op: Op, kind: LimitKind, viewer: Viewer, next: RoomState, grown: readonly string[], growth: number): LimitCheck {
    const before = this.#staged.state;
    const move = op.t === "room.setPlayerScene" && roomReserves(next) <= roomReserves(before) ? op : undefined;
    if (kind.far === "deletion" || FAR_TREATMENT[op.t] === "server" || (move && move.sound === undefined)) {
      this.#sizes.counted(next, grown, growth, before);
      return { ok: true };
    }
    // The DM's other adds read the room as a player's do, at the widest, on the DM's line, so the room kept for the players
    // (shared/limits.ts keptForPlayers) is there whatever the roster: read at today's, the DM's adds could fill what a
    // player's then lack. The DM's bookkeeping, a move of the players and who sees for themselves (`own`) spend room for the
    // players' own play, so they read today's roster and the players' line, as before. A DM's undo or redo puts back only
    // what the room held before, so it reads the players' line at the widest, the players' scene's and a Per player
    // scene's alike (D-261116-027).
    const restore = FAR_TREATMENT[op.t] === "restore" && kind.far !== "exempt";
    const exempt = kind.far === "exempt" || move !== undefined;
    const far: FarJudge = viewer.role === "player" || restore ? "widest" : widestPerPlayerReserve(next) > widestPerPlayerReserve(before) ? "widestDm" : kind.far === "exempt" || FAR_TREATMENT[op.t] === "own" ? "today" : "dmAdd";
    const answer = this.#sizes.check(next, grown, growth, before, viewer.role, far, exempt, viewer.role === "player" ? viewer.memberId : undefined);
    return answer.ok ? answer : { ...answer, message: sizeRemedy(answer.message, viewer.role) };
  }

  /**
   * The number the next counted answer takes: the number clock as the
   * command read it, or one past the highest number handed out when that is
   * later, so numbers only ever rise. A preflight that reads an op as it
   * would apply reads it too, in the same command, so it gets the same one.
   */
  #nextNumber(): number {
    return Math.max(this.#handed + 1, this.#now().number);
  }

  /**
   * A counted op's time: its number as a date while that is the clock or up
   * to AT_LEAD_MS ahead of it, so a line's time and number agree, and the
   * clock otherwise. Under a standing number clock, and with numbers far
   * ahead of a clock set back, lines are dated by the clock, which sound
   * starts and save outcome retention read.
   */
  #atOf(number: number): string {
    const now = this.#now().now;
    const lead = number - now;
    return new Date(lead >= 0 && lead <= AT_LEAD_MS ? number : now).toISOString();
  }

  /** The server's clock as the command being handled read it, its arrival's, or the clock now outside a command. */
  #time(): number {
    return this.#moment?.now ?? this.#opts.now();
  }

  /** The clocks the command being handled read, or a reading now for work outside a command. */
  #now(): Moment {
    return this.#moment ?? this.#clocks();
  }

  /** The server's clock and the number clock, read once when they are the same clock, so a number and its time agree. */
  #clocks(): Moment {
    const now = this.#opts.now();
    return { now, number: this.#ownNumberClock ? this.#numberClock() : now };
  }

  /** The tick a moment's commands belong to: the first multiple of `batchMs` on the number clock after it. */
  #tickOf(moment: Moment): number {
    return (Math.floor(moment.number / this.#opts.batchMs) + 1) * this.#opts.batchMs;
  }

  /**
   * An answer that stores no row of its own takes a number, a refusal or a
   * taken op answered without one, as #reduce gives one to an op it
   * installs. `lastOpAt`, which eviction reads, moves with it.
   */
  #countAnswer(batch: Batch): void {
    const number = this.#nextNumber();
    this.#pub = this.#handed = number;
    batch.answered++;
    this.lastOpAt = this.#now().now;
  }

  #permissionDeps(viewer: Viewer, facts: Map<string, AssetFact>): PermissionDeps {
    return {
      // Where the batch's steps last left the room: its start, or the state the steps before a walk left (#stepInPlace).
      batchBefore: this.#batch?.step.before,
      canUseAsset: (memberId, assetId, kind) => {
        const fact = facts.get(assetId.toLowerCase());
        if (!fact || fact.roomId !== this.roomId || fact.kind !== kind) return false;
        // A video row whose facts did not check filled nothing, so the op still holds the client's numbers (withAssetSizes).
        if (kind === "video" && fact.video === undefined) return false;
        if (kind === "sound" && fact.audio === undefined) return false;
        if (viewer.role === "dm") return true;
        if (fact.uploaders.includes(memberId)) return true;
        return this.#stagedVisibleAssets(memberId).has(fact.id);
      },
      // A restore puts back only an image that is still a row of this room, of the kind its place takes
      // (docs/design/design-v1-dm-tools.md 2.6). Its facts were read with the op, and the barrier dropped any deleted since.
      restoredAssetUsable: (assetId, kind) => {
        const fact = facts.get(assetId.toLowerCase());
        return fact !== undefined && fact.roomId === this.roomId && fact.kind === kind;
      },
      animatedMaps: this.#opts.animatedMaps,
      roomSound: this.#opts.roomSound,
      rollTag: (memberId, tag) => this.#receipts.rollTag(memberId, tag),
    };
  }

  #stagedVisibleAssets(memberId: string): Set<string> {
    const cached = this.#stagedVisibleCache.get(memberId);
    if (cached && cached.seq === this.#staged.seq) return cached.ids;
    const ids = visibleAssetIds(this.#staged.state, { memberId, role: "player" }, { sceneId: null });
    this.#stagedVisibleCache.set(memberId, { seq: this.#staged.seq, ids });
    return ids;
  }

  #processSys(cmd: Extract<Command, { t: "sys" }>): void {
    const op = cmd.op;
    const members = this.#staged.state.members;
    // Already done: a join retried after its member arrived, or a removal of a member already gone.
    if ((op.t === "sys.memberJoin" && members[op.member.id]) || (op.t === "sys.memberRemove" && !members[op.memberId])) {
      cmd.resolve();
      return;
    }
    // A join the database refused, sent again with a new id, as the join page does after a late answer and a person does by
    // hand, is refused before it reaches the database, so it neither reloads the room nor reads as a second sender.
    if (cmd.from === "gateway" && op.t === "sys.memberJoin" && this.#refusals?.joinRefused(joinKey(op.member), this.#time())) {
      this.#log.warn({ roomId: this.roomId, kind: op.t }, "op refused: the database refused it before");
      cmd.reject(new SysOpUnstorable());
      return;
    }
    if (op.t === "sys.memberSetKind") {
      const member = this.#staged.state.members[op.memberId];
      if (!member) {
        cmd.reject(new SysOpRefused("gone", "member is not here"));
        return;
      }
      if (member.kind === op.kind) {
        cmd.resolve();
        return;
      }
    }
    if (this.replayFailed) {
      cmd.reject(new RoomReplayFailed(this.roomId));
      return;
    }
    const checked = checkServerOp(op);
    if (!checked.ok) {
      cmd.reject(new SysOpRefused("invalid", checked.message));
      return;
    }
    const reduced = this.#reduce(checked.op, SERVER_ACTOR);
    if (!reduced.ok) {
      cmd.reject(new SysOpRefused(reduced.code, reduced.message));
      return;
    }
    if (op.t === "sys.memberSetKind") this.#clearHistory(op.memberId);
    this.#ensureBatch().sys.push(cmd);
    this.#scheduleCommit();
  }

  // Hello and snapshots (design 7.2 and 10.4).

  #processHello(cmd: Extract<Command, { t: "hello" }>): void {
    const conn = cmd.conn;
    if (conn.closed || conn.closing) return;
    const key = clientKey(conn.sessionId, cmd.clientId);
    // Which of two sockets of one client is older goes by their ids, never by the order their hellos come in, since a
    // hello may wait on its watermark read before it joins the queue. A hello older than its client's current socket
    // is refused before it touches anything of the client's.
    const current = this.#rivalOf(conn, key);
    if (current !== null && current.id > conn.id) {
      conn.close(CLOSE.replaced, "a newer socket holds this client");
      return;
    }
    conn.ackDetails = cmd.ackDetails;
    conn.sealIds = cmd.sealIds;
    if (conn.previewBy !== null) {
      this.#previewHello(conn, cmd);
      return;
    }
    // What this socket kept is the client's it answered for until now, which a hello for another client never takes.
    if (conn.clientId !== null && conn.clientId !== cmd.clientId) takeKeptRejects(conn);
    // An older socket of the client is closed first, in this step, so nothing it holds outlives its share of the pool,
    // and its share passes to this one when this one's role may hold it.
    const replaced = current;
    if (replaced) this.#closeReplaced(replaced);
    conn.clientId = cmd.clientId;
    conn.held = null;
    this.#clients.set(key, conn);
    this.#admitPreviews(conn, replaced);
    if (conn.role === "dm") {
      const state = this.#staged.state;
      const asked = cmd.sceneId !== undefined && state.scenes[cmd.sceneId] ? cmd.sceneId : state.meta.playerSceneId;
      // A DM's projection covers every floor of the scene they view, so it is named by its main floor whichever floor
      // the device asks for or the players start on (docs/design/design-v1-floors.md 10, D-261107-288).
      conn.sceneId = asked === null ? null : mainFloorId(state, asked);
    }
    let wm = this.#watermarks.get(key);
    if (!wm) {
      wm = { sessionId: conn.sessionId, clientId: cmd.clientId, staged: cmd.stored, closed: cmd.stored, committed: cmd.stored };
      this.#watermarks.set(key, wm);
      // The stored watermark answers every op at or below it, a refused one included.
      if (cmd.stored > 0) this.#refusals?.settle(key, cmd.stored);
    }
    const settled = cmd.resumeFrom - 1;
    if (settled > wm.closed) {
      // The client says every lower n is settled: raise through the batch
      // and answer once that is durable, so the watermark it gets back is
      // one it can rely on.
      if (settled > wm.staged) wm.staged = settled;
      const batch = this.#ensureBatch();
      batch.watermarks.set(key, Math.max(batch.watermarks.get(key) ?? 0, wm.staged));
    }
    this.#readSnapshot(conn, key, cmd.admission);
  }

  /**
   * The client's current socket other than `conn`, still open, when both
   * take part in replacement (design 7.6): a table display's sockets and a
   * preview's never replace one another or are replaced, and go by their
   * key as before.
   */
  #rivalOf(conn: Connection, key: ClientKey): Connection | null {
    if (conn.previewBy !== null || conn.display) return null;
    const current = this.#clients.get(key);
    return current !== undefined && current !== conn && !current.closed ? current : null;
  }

  /** An open socket of the client newer than `conn`, as its hello arrives: the current one, or one whose snapshot request waits. */
  #newerOf(conn: Connection, key: ClientKey): Connection | null {
    if (conn.previewBy !== null || conn.display) return null;
    const waiting = this.#delayed.get(key)?.conn;
    for (const other of [this.#rivalOf(conn, key), waiting]) {
      if (other && other !== conn && !other.closed && other.id > conn.id) return other;
    }
    return null;
  }

  /**
   * A socket a newer one of its client replaces (design 7.6): the room
   * closes it, so its close counts as the room's (detach), with a code its
   * page reconnects from, and detaches it now, which cancels its previews and
   * drops its held frames and rosters. Its share of the preview pool stays
   * for the replacement to take or give back (#admitPreviews).
   */
  #closeReplaced(old: Connection): void {
    const share = old.releasePreviews;
    old.releasePreviews = null;
    old.close(CLOSE.replaced, "replaced by a newer socket");
    this.detach(old);
    old.releasePreviews = share;
  }

  /**
   * A socket's share of the preview pool, decided as its hello names its
   * client (budgets.ts PreviewPool): once for the socket, so a resync's or a
   * scene switch's hello keeps it, and `takes` tells a page that reads it.
   * A table display and a preview send no previews and take none.
   */
  #admitPreviews(conn: Connection, replaced: Connection | null): void {
    if (conn.display || conn.previewBy !== null) return;
    if (conn.pace !== null) {
      // A socket that already holds its share keeps it, and the one it replaced gives its own back.
      replaced?.releasePreviews?.();
    } else {
      const socket = this.#poolSocket(conn);
      const from = replaced?.releasePreviews ? (this.#poolSockets.get(replaced) ?? null) : null;
      if (replaced) replaced.releasePreviews = null;
      conn.pace = this.#previews.admit(socket, from);
      conn.releasePreviews = () => {
        conn.releasePreviews = null;
        this.#previews.release(socket);
      };
    }
    if (conn.takesFrames) conn.send({ t: "takes", groups: true, pace: conn.pace });
  }

  /** The pool's view of a socket, made once for it: raising it sends the page its new pace. */
  #poolSocket(conn: Connection): PoolSocket {
    const known = this.#poolSockets.get(conn);
    if (known) return known;
    const socket: PoolSocket = {
      id: conn.id,
      role: conn.role === "dm" ? "dm" : "player",
      roomId: this.roomId,
      promote: () => {
        if (conn.closed) return false;
        conn.pace = "full";
        if (conn.takesFrames) conn.send({ t: "takes", groups: true, pace: "full" });
        return true;
      },
    };
    this.#poolSockets.set(conn, socket);
    return socket;
  }

  /**
   * A DM's view as one player (docs/design/design-v1-per-player-vision.md 7.4),
   * the party or the TV (docs/design/design-v1-audience-previews.md 5):
   * its snapshot through the snapshot budget like any other, under a key of
   * its own (Connection.key), so it never becomes the current socket of its
   * DM's client, never takes that client's acknowledgments or watermark,
   * and never cancels that client's delayed snapshot (review R2-SEC-6).
   */
  #previewHello(conn: Connection, cmd: Extract<Command, { t: "hello" }>): void {
    conn.clientId = cmd.clientId;
    conn.held = null;
    if (!this.#previewStands(conn, this.#staged.state)) return;
    this.#readSnapshot(conn, conn.key!, cmd.admission);
  }

  /**
   * A snapshot asked for, by a hello or as a delayed one comes due, joins
   * the open batch as a read (opening one if none is), and is built from
   * the committed state once that batch commits, with its number
   * (#answerReads). So each number a device gets is a tick at or after its
   * own request, and a request waits behind a commit being retried, as an
   * op does. Its place in the snapshot budget was settled as it arrived.
   */
  #readSnapshot(conn: Connection, key: ClientKey, admission: Admission): void {
    this.#ensureBatch().reads.push({ conn, key, admission });
    this.#scheduleCommit();
  }

  /**
   * Whether a fresh socket's hello that arrives at `at` is past the abuse
   * rule (SnapshotBudget.request). Only such a hello counts toward it, never
   * a delayed request that comes due.
   */
  #pastAbuseRule(conn: Connection, at: number): boolean {
    const over = this.#budget.delay(this.#budget.keys(conn.sessionId, conn.ip, this.pinned), at) > 0;
    return this.#budget.request(conn.sessionId, over, at);
  }

  /**
   * A snapshot request's place in the snapshot budget (Admission), read as
   * it arrives at `at` under the key it goes by: delayed while its session
   * or address is over budget then, and counted at once otherwise. Null for
   * one that would wait past its keys' bound on requests waiting at once
   * (SnapshotBudget.mayWait).
   */
  #admit(conn: Connection, key: ClientKey, at: number): Admission | null {
    const keys = this.#budget.keys(conn.sessionId, conn.ip, this.pinned);
    const resyncs = this.#resyncsOf(conn);
    const delay = this.#budget.delay(keys, at);
    if (delay <= 0) return { at, resyncs, kind: "fits", sent: this.#budget.reserve(keys, at) };
    if (!this.#budget.mayWait(keys, at)) return null;
    const request = this.#budget.wait(this.#requestId(key), keys, at + delay, at);
    return { at, resyncs, kind: "waits", delay, wait: this.#awaitDue(conn, key, request, resyncs) };
  }

  /** A delayed request's id in the budget: this room's id and the key its client goes by here (WaitingRequest). */
  #requestId(key: ClientKey): string {
    return `${this.roomId}|${key}`;
  }

  /** Stops a wait's frames, and leaves its request to the budget with nothing owed to the room any more. */
  #letGo(delayed: Delayed): void {
    delayed.end(this.#opts.now());
    delayed.request.onDue = null;
  }

  #resyncsOf(conn: Connection): number {
    return this.#resyncs.get(conn) ?? 0;
  }

  /**
   * A delayed request's wait (Delayed), on the clock from its arrival
   * whenever the batch that answers it publishes. The budget decides each
   * due time (SnapshotBudget), whatever has become of the socket or the
   * room by then, as a request that arrives at the due time, and tells the
   * room while it follows the request. The snapshot or the next wait then
   * joins the queue where #delayedMoment places it, which follows how far
   * the room's queue has got and so never decides its place in the budget:
   * behind the command that answers the request, at the earliest at that
   * command's moment (Delayed.joined), and once that command has joined: a
   * hello joins after its watermark read.
   */
  #awaitDue(conn: Connection, key: ClientKey, request: WaitingRequest, resyncs: number): Delayed {
    let after: number | null = null;
    let join: ((after: number) => void) | null = null;
    const delayed: Delayed = {
      conn,
      request,
      ended: null,
      next: null,
      end: (at) => {
        delayed.ended ??= at;
        if (delayed.next) conn.cancel(delayed.next);
        delayed.next = null;
      },
      joined: (at) => {
        after = at;
        join?.(at);
      },
    };
    request.onDue = (outcome) => {
      delayed.end(outcome.at);
      if (this.#delayed.get(key) === delayed) this.#delayed.delete(key);
      request.onDue = null;
      const admission: Admission =
        outcome.kind === "waits"
          ? { at: outcome.at, resyncs, kind: "waits", delay: outcome.delay, wait: this.#awaitDue(conn, key, request, resyncs) }
          : { at: outcome.at, resyncs, kind: "fits", sent: outcome.sent };
      join = (from) => {
        if (this.#closed || conn.closed) return;
        const moment = this.#delayedMoment(Math.max(outcome.at, from));
        this.#insertByMoment({ t: "snapshot", conn, key, moment, admission });
        if (admission.kind === "waits") admission.wait.joined(moment.number);
        this.#drain();
      };
      if (after !== null) join(after);
    };
    this.#delayed.set(key, delayed);
    return delayed;
  }

  /** Whether a snapshot asked for on `conn` is still owed: a preview is never its client's current socket, and its key is its own (Connection.key). */
  #snapshotOwed(conn: Connection, key: ClientKey): boolean {
    return !conn.closed && (conn.previewBy !== null || this.#clients.get(key) === conn);
  }

  /**
   * Whether a preview's player is still a player on the roster. One who is not ends the preview: another player means a new socket.
   * A preview of the party or the TV views as nobody on it (shared/protocol.ts PREVIEW_IDS), so it stands whoever comes and goes.
   */
  #previewStands(conn: Connection, state: RoomState): boolean {
    if (conn.previewBy === null || isPreviewId(conn.memberId) || state.members[conn.memberId]?.kind === "player") return true;
    conn.close(CLOSE.authFailure, "the previewed player left");
    return false;
  }

  /**
   * A snapshot of the committed state, sent at the close of the batch `pub`
   * numbers (#answerReads), unless the snapshot budget delayed it as it was
   * asked for (Admission).
   */
  #snapshot(conn: Connection, key: ClientKey, pub: number, admission: Admission): void {
    if (conn.closed || admission.resyncs !== this.#resyncsOf(conn)) return;
    if (admission.kind === "waits") {
      this.#sendWaits(conn, admission);
      return;
    }
    const wm = this.#watermarks.get(key);
    // A member's own socket that asked takes their id key with every snapshot (buildSnapshot says which), so a changed
    // ROOM_SECRET_KEY reaches it at its next one.
    const snapshot = buildSnapshot(this.#committed.state, this.#handOut(pub), conn, wm?.committed ?? 0, (memberId) => this.#idKeys.member(memberId).text);
    // A DM's alone: by how much the room is past its far line at the last exact reading, absent under it.
    const over = this.#sizes.over;
    const message: ServerMessage = conn.role === "dm" && conn.previewBy === null && over > 0 ? { ...snapshot.message, over: { bytes: over } } : snapshot.message;
    // Ahead of the snapshot, which settles the ops they name with no answer, so the page says why each was refused.
    const refused = takeKeptRejects(conn);
    if (refused.length > 0) conn.send({ t: "refusals", rejects: refused });
    // Ahead of the snapshot, so the page has re-anchored its reckoning of this server's time before anything the
    // snapshot sets off can mint a first Apply (D-261031-181). Read after the build, so the network is all it trails by.
    conn.send({ t: "clock", at: new Date(this.#opts.now()).toISOString() });
    // The older page's own room, paused, for the moment before the snapshot: a pause empties the Log pages it holds and
    // the one on its way, and the snapshot right behind it ends the pause.
    if (conn.pausesFirst) {
      conn.pausesFirst = false;
      const { meta } = snapshot.message.state as ProjectedState;
      conn.send({ t: "ev", seq: snapshot.message.seq, changes: [{ key: keys.meta, value: { ...meta, view: { ...meta.view, blackout: true } } }] });
    }
    const bytes = conn.send(message);
    conn.held = snapshot.held;
    this.#sendHistory(conn, pub);
    // A device that takes a snapshot drops every other screen's preview it showed (client/state/store.ts keepLocal), so
    // the server counts it as holding none, and an end it missed while it resynced leaves nothing behind (review
    // PV3-ASTRA-4).
    conn.previewsHeld.clear();
    conn.helloPending = false;
    conn.helloAllowed = false;
    admission.sent(bytes);
    this.#sendPresence(conn, this.#online(), this.#displayCount());
    if (conn.display && !this.#shownDisplays.has(conn)) {
      this.#shownDisplays.add(conn);
      this.#broadcastPresence(conn);
    }
    this.#catchUp(conn);
  }

  /**
   * A delayed request's answer, sent as the batch that holds it publishes:
   * a `wait` frame with its delay, then one each 2 s after its arrival with
   * what is left of the delay then, each once its time has come and while
   * the request still waits. Those whose time came while the batch
   * committed go at once, so the frames are the same however long its
   * commit took, while its socket is still its client's. One a newer hello
   * of its client in this room has taken over by then gets none
   * (#snapshotOwed).
   */
  #sendWaits(conn: Connection, admission: Extract<Admission, { kind: "waits" }>): void {
    const { at, delay, wait } = admission;
    conn.send({ t: "wait", ms: delay });
    const from = (k: number): void => {
      if (this.#resyncsOf(conn) !== admission.resyncs) return;
      for (; 2000 * k < delay; k++) {
        const time = at + 2000 * k;
        const now = this.#opts.now();
        if (time > (wait.ended ?? now)) {
          if (wait.ended === null) {
            const next = k;
            wait.next = conn.after(time - now, () => {
              wait.next = null;
              from(next);
            });
          }
          return;
        }
        conn.send({ t: "wait", ms: delay - 2000 * k });
      }
    };
    from(1);
  }

  /**
   * A delayed snapshot's moment as it joins the queue: `from`, its due time
   * or the moment of the command that answers its request when that is
   * later, or the newest moment the drain took or the newest tick a batch
   * closed at when either is later, so it joins no closed batch and goes
   * behind no command taken. A moment equal to a closed tick belongs to the
   * next tick. Under a number clock of its own, a test's, it is the clocks
   * as it joins.
   */
  #delayedMoment(from: number): Moment {
    if (this.#ownNumberClock) return this.#clocks();
    const at = Math.max(from, this.#lastTaken?.number ?? Number.NEGATIVE_INFINITY, this.#lastClosedTick);
    return { now: at, number: at };
  }

  #resync(conn: Connection, reason: string): void {
    // The client says hello again over this socket at once. Answered after the resync, a request from before it, its
    // hello's own or a delayed one, would close the socket as an unexpected hello (ws.ts), so none is answered (#snapshot).
    // The socket's requests are found by the socket, whose key is null until its hello is handled. A delayed one still
    // asks the budget at its due time, as one whose socket closed does, unless the new hello takes its place first.
    this.#resyncs.set(conn, this.#resyncsOf(conn) + 1);
    conn.held = null;
    conn.helloAllowed = true;
    conn.helloPending = false;
    conn.send({ t: "resync", reason });
  }

  // Batches (design 7.2).

  #ensureBatch(): Batch {
    if (!this.#batch) {
      // A batch begins on the staged state, where the newest closed batch ends, whether or not its commit has landed.
      const before = this.#staged.state;
      this.#batch = {
        tick: this.#tickOf(this.#now()),
        before,
        ops: [],
        touched: [],
        global: false,
        acks: new Map(),
        ackDetails: new Map(),
        rejects: new Map(),
        restored: new Map(),
        trapped: new Map(),
        stamped: new Map(),
        blocked: new Map(),
        doors: [],
        estimate: new Map(),
        watermarks: new Map(),
        reads: [],
        step: { before, touched: 0, doors: 0, answered: 0 },
        closing: [],
        sys: [],
        receipts: [],
        takes: [],
        ids: [],
        timer: null,
        closeAt: 0,
        due: false,
        answered: 0,
        state: before,
        seq: this.#staged.seq,
        pub: 0,
        stored: 0,
      };
    }
    return this.#batch;
  }

  /** Arms the open batch's timer when it has none (#armTimer): every command that opens a batch or joins one ends here. */
  #scheduleCommit(): void {
    const batch = this.#batch;
    if (batch && batch.timer === null && !batch.due) this.#armTimer(batch, false);
  }

  /**
   * The batch's timer, for its tick on the number clock, whoever opened the
   * batch and however many answers joined it. One that fires with the clock
   * short of the tick, early or with the clock set back, waits once more, at
   * most a tick, and then the batch is due whatever the clock reads, which
   * is logged once a load. Under a test's clocks that may stand still
   * (ActorOptions.standingClock), a clock that stood still since the timer
   * was armed, as a standing number clock does, makes its batch due a tick
   * after it opened. Every other room always takes the rule above. A due
   * batch closes once no command of its tick waits (#closeIfDue).
   */
  #armTimer(batch: Batch, again: boolean): void {
    const armedAt = this.#numberClock();
    const wait = again ? Math.min(this.#opts.batchMs, batch.tick - armedAt) : Math.max(0, batch.tick - armedAt);
    batch.timer = setTimeout(() => {
      batch.timer = null;
      if (this.#batch !== batch || this.#closed) return;
      const clock = this.#numberClock();
      const standing = clock === armedAt && this.#standingClock;
      if (clock < batch.tick && !standing) {
        if (!again) {
          this.#armTimer(batch, true);
          return;
        }
        if (!this.#toldClockBehind) {
          this.#toldClockBehind = true;
          this.#log.warn({ roomId: this.roomId, behindMs: batch.tick - clock }, "clock behind the batch tick");
        }
      }
      if (standing && clock < batch.tick) batch.standing = true;
      batch.due = true;
      this.#closeIfDue();
      this.#maybeIdle();
    }, wait);
  }

  /**
   * Closes the open batch once its timer has fired and no command of its
   * tick waits in the queue or is being read: a drain that let the loop go,
   * an ask read over several turns or a commit the queue waits on holds it
   * open, and its tick's commands join it once they are handled.
   */
  #closeIfDue(): void {
    const batch = this.#batch;
    if (!batch?.due || this.#reading !== null) return;
    const next = this.#queue[0];
    if (next && this.#tickOf(next.moment ?? this.#clocks()) <= batch.tick) return;
    this.#commitNow();
  }

  /** Closes the open batch, at its own close moment (#closeMoment) unless it closes ahead of its tick, at `closing`. */
  #commitNow(closing?: Moment): void {
    const batch = this.#batch;
    if (!batch) return;
    this.#batch = null;
    if (batch.timer) clearTimeout(batch.timer);
    batch.timer = null;
    this.#lastClosedTick = Math.max(this.#lastClosedTick, batch.tick);
    // The close's moment: the batch's tick, or the clock when it reads earlier, as a clock set back does, never how late
    // the timer or the queue came to it. Read before the steps below, whose work a number must not carry, and the moment
    // their server ops are dated by.
    const close = closing ?? this.#closeMoment(batch);
    batch.closeAt = close.now;
    const outer = this.#moment;
    this.#moment = close;
    try {
      // A room whose replay failed keeps its stored tail for a fixed build and writes no row of its own: the next seq is
      // one that tail holds, or a gap in it.
      if (!this.replayFailed && (answeredSinceStep(batch) > 0 || batch.doors.length > batch.step.doors)) this.#explore(batch);
      if (!this.replayFailed && (batch.ops.length > 0 || batch.answered > 0)) this.#rideEnd(batch);
      if (!this.replayFailed && (batch.answered > 0 || batch.doors.length > 0)) this.#meet(batch);
      if (!this.replayFailed) this.#shed(batch);
    } finally {
      this.#moment = outer;
    }
    batch.state = this.#staged.state;
    batch.seq = this.#staged.seq;
    for (const [key, n] of batch.watermarks) {
      const wm = this.#watermarks.get(key);
      if (wm && wm.closed < n) wm.closed = n;
    }
    this.#closeNumbers(batch, close.number);
    try {
      batch.history = this.#undo.summaries();
    } catch (err) {
      // The batch goes on with the last heads stored: dropped here, it would leave the room ahead of what is stored. A
      // stale head only makes the next Undo say that history changed.
      this.#fault("undo summaries failed", err, null);
      batch.history = this.#committedHistory;
    }
    this.#pending.push(batch);
    this.#nextCommit();
  }

  /**
   * A batch's close moment: its tick on each clock, or the clock where it
   * reads earlier. Under a test's number clock apart from the server's, the
   * server's clock is read as it stands.
   */
  #closeMoment(batch: Batch): Moment {
    const now = this.#opts.now();
    const own = this.#ownNumberClock;
    return { now: own ? now : Math.min(now, batch.tick), number: Math.min(own ? this.#numberClock() : now, batch.tick) };
  }

  /** Starts the oldest waiting batch's commit, when none is in flight: commits run one at a time, in tick order. */
  #nextCommit(): void {
    const batch = this.#pending[0];
    if (this.#inFlight !== null || batch === undefined) return;
    this.#inFlight = batch;
    this.#inFlightDone = this.#runCommit(batch);
  }

  /**
   * The close's numbers. The batch's frames carry its close moment, its
   * tick, or the highest number handed out when that is later, so every
   * number the batch's answers took is at or below its frames'. A batch
   * that answered a member stores that number and hands it out, whether or
   * not the member is still there to be sent it. One that answered no one
   * stores nothing new and hands the number out only as one of its frames
   * goes to a device (#handOut): a batch with a read always sends one, a
   * tick or a cleanup only when someone holds what it changed.
   */
  #closeNumbers(batch: Batch, close: number): void {
    batch.pub = Math.max(this.#handed, close);
    if (batch.answered > 0) this.#pub = this.#handed = batch.pub;
    else if (batch.reads.length > 0) this.#handed = batch.pub;
    batch.stored = this.#pub;
  }

  /**
   * The batch's explore and map steps run in place before a walk that
   * needs the sight they leave (#walkNeedsSteps), exactly as a commit's end
   * runs them, from where they last ran, and the cursor moves to what they
   * leave. The walk is then handled in the same pass, so it keeps its place
   * among the ops and nothing waits on it. What a new batch would start
   * afresh starts afresh here too: the memory estimate, the state the
   * permission checks read as the batch's start, and the count of answers
   * since the steps last ran (#walkNeedsSteps). The rows stored and the
   * state left are those of a commit just before the walk, in one
   * transaction, but for its meeting: the meet step runs only at the close,
   * on what the batch publishes (#meet), since the party may hold a
   * creature here that no frame shows. A walk that is refused, throws, or
   * changes nothing shared puts the steps back (#restoreSteps).
   */
  #stepInPlace(batch: Batch): void {
    // As #commitNow skips its own: the tail a failed replay left holds the next seq.
    if (this.replayFailed) return;
    this.#explore(batch);
    batch.step = { before: this.#staged.state, touched: batch.touched.length, doors: batch.doors.length, answered: batch.answered };
    batch.estimate.clear();
  }

  /**
   * The explore step (docs/design/design-v1-maps-vision.md 4.3.3): what the party
   * now sees on the player scene that its explored layer lacks goes into
   * that layer, by one server-made op at the end of the same batch, so
   * players never see sight outside the ground they have explored, and by
   * one more right after any op that wrote an area's reminder, whose line
   * rests on the sight of that moment (docs/design/design-v1-map-discovery.md
   * decision 13). Replay applies the stored bits and never computes sight.
   *
   * It runs none of an op's checks. It only ever adds bits the party sees,
   * on tiles inside the scene, and never refuses: a refused explore would
   * leave the party's sight standing in fog. The room for it was reserved
   * by every earlier op's size check (sizeGuard.ts), and its growth only
   * spends that reserve. The protocol schema still checks it, because
   * replay checks every stored op against it.
   *
   * It runs at the end of every batch that answered something, a refusal
   * included, and of none that only kept the room's books (the music's
   * tick, the cleanup's remember), which move no one's sight. So sight a
   * loaded state never explored is explored at the room's first answer,
   * whatever that answer was. It runs before a walk that needs its sight
   * too (#stepInPlace), and each run reads from where the last one stopped.
   * The meet step runs only at the close (#meet).
   */
  #explore(batch: Batch): void {
    try {
      if (answeredSinceStep(batch) > 0) this.#exploreNow(batch);
      this.#remember(batch);
    } catch (err) {
      // The batch commits all the same: its ops are staged, and a batch dropped here would leave the room ahead of what is
      // stored. So the steps fail closed as the map step does (rule 9): the scenes the batch wrote on forget their ground.
      this.#fault("explore or map step failed, forgetting the scenes the batch wrote on", err, null);
      try {
        for (const op of forgetAllOps({ before: batch.step.before, after: this.#staged.state, touched: touchedSinceStep(batch) })) this.#appendServerOp(batch, op, "map step's forgetting");
      } catch (again) {
        this.#fault("map step's forgetting failed", again, null);
      }
    }
  }

  /**
   * The meet step (meet.ts, shared/numbering.ts), once at the batch's
   * close, after the explore and map steps whose sight it reads: the
   * creatures the party holds in the state the batch publishes, beside
   * another of their shown name, take their numbers, by `sys.meet` ops at
   * the end of the same batch, so no frame ever holds a number the party's
   * copy does not give. Never inside the batch, as the steps before a walk
   * run (#stepInPlace): the party may hold a creature there that no frame
   * shows. It reads from the batch's start and every key the batch touched,
   * whatever the steps' cursor, so a member's or character's change before
   * a walk still counts. Like the explore it is never refused and runs none
   * of an op's checks: its writes spend a reserve every size check holds
   * (sizeGuard.ts). A step that throws fails closed, whether working out
   * its ops or applying one: it is logged and the batch commits without
   * them, since a throw out of the close would leave every answer of the
   * batch unsent and nothing stored.
   */
  #meet(batch: Batch): void {
    try {
      for (const op of this.#opts.meetStep(batch.before, this.#staged.state, batch.touched)) this.#appendServerOp(batch, op, "meet step");
    } catch (err) {
      this.#log.error({ err, roomId: this.roomId }, "meet step failed, the batch commits with nothing numbered");
    }
  }

  /**
   * The ride's end (rideEnd.ts), once at the batch's close, after the
   * explore and map steps and before the meet step and the commit: every
   * area or kept ruler a player put on a creature their own view no longer
   * holds goes, by `sys.rideEnd` ops at the end of the same batch, so no
   * frame carries one past the batch that hid its creature. It writes no
   * line and runs none of an op's checks, since it only removes. A step that
   * throws is logged and the batch commits without it: the next close
   * finds the same riders.
   */
  #rideEnd(batch: Batch): void {
    try {
      for (const op of rideEndOps(this.#staged.state)) this.#appendServerOp(batch, op, "ride end");
    } catch (err) {
      this.#log.error({ err, roomId: this.roomId }, "ride end step failed, the batch commits without it");
    }
  }

  /**
   * The explore step on the staged state now, inside the batch: before its end where an op wrote an area's reminder.
   * One op for each floor that explores (docs/design/design-v1-floors.md 7.5), all read off the state before the first,
   * with every floor's joins to its holder list pending (phase 4, 7.2, D-261119-100): a player one floor adds borrows
   * sight through an opening into the other floor's column in the same pass, whatever the floors' order. With no
   * opening no floor's op reads another's, so each is what it would be on its own.
   */
  #exploreNow(batch: Batch): void {
    for (const op of exploreOps(this.#staged.state, floorsExplored(this.#staged.state))) this.#appendServerOp(batch, op, "explore");
  }

  /**
   * The map step (docs/design/design-v1-map-discovery.md 5.3), after the explore:
   * what players remember of each scene's build, by one `sys.remember` per
   * scene at the end of the same batch, so no frame ever holds an edit made
   * out of their sight. Like the explore it is never refused and runs none
   * of an op's checks: memory counts at its caps, which every check
   * reserved, and the step keeps each layer within its cap by forgetting
   * whole fog tiles. A layer cap that may have fallen since the step last
   * measured every layer (a marked scene's fixed share, a join) has every
   * layer measured against it.
   */
  #remember(batch: Batch): void {
    let ops: ReturnType<typeof mapStepOps>;
    const after = this.#staged.state;
    let lowered = false;
    try {
      lowered = this.#sizes.capsMoved(after);
      ops = this.#opts.mapStep({
        before: batch.step.before,
        after,
        touched: touchedSinceStep(batch),
        doors: batch.step.doors === 0 ? batch.doors : batch.doors.slice(batch.step.doors),
        cap: (scene, layer) => this.#sizes.memoryCap(after, scene, layer),
        everyLayer: lowered,
      });
    } catch (err) {
      lowered = false;
      // Fail closed (rule 9): the layers of the scenes the batch wrote on forget their ground rather than show the edit.
      this.#log.error({ err, roomId: this.roomId }, "map step failed, forgetting the scenes it wrote on");
      try {
        ops = forgetAllOps({ before: batch.step.before, after: this.#staged.state, touched: touchedSinceStep(batch) });
      } catch (again) {
        this.#log.error({ err: again, roomId: this.roomId }, "map step's forgetting failed");
        return;
      }
    }
    let held = true;
    for (const op of ops) {
      if (this.#appendServerOp(batch, op, "map step")) continue;
      // A step the schema or the reducer refuses fails closed like a throw (rule 9), for its own scene alone: the
      // other scenes' steps stand, and this one's layers forget all but their sight before anything is published.
      const forget = this.#opts.forgetScene(this.#staged.state, op.sceneId);
      if (forget && !this.#appendServerOp(batch, forget, "map step's forgetting")) held = false;
    }
    // Answered only once the step ran and every op, or its forgetting, went in, as the load's measure (layersCapped):
    // a step that throws, or a forgetting refused too, may leave a layer over its cap, which the next batch measures.
    if (lowered && held) {
      this.#sizes.capsMeasured(after);
      batch.measured = true;
    }
  }

  /**
   * The close's last step (design 1.4): the room's stored bytes, read
   * exactly at every close, start the guard's measure, and where they pass
   * HARD.storedBytes one `sys.shed` takes what sizeGuard.ts shedOf names
   * first. No op is ever refused for the stored bound: a room with nothing
   * left to shed stays past it, which the operator is told once a load.
   */
  #shed(batch: Batch): void {
    let state = this.#staged.state;
    let stored = storedBytes(state);
    const bound = this.#opts.sizeLimits.storedLimit ?? HARD.storedBytes;
    if (stored > bound) {
      const shed = shedOf(state, stored, this.#archived, batch.before, bound);
      if (shed && this.#appendServerOp(batch, { t: "sys.shed", ...shed }, "shed")) {
        state = this.#staged.state;
        stored = storedBytes(state);
      }
      if (stored > bound && !this.#toldStoredOver) {
        this.#toldStoredOver = true;
        this.#log.warn({ roomId: this.roomId, storedBytes: stored }, "room is past its stored bound and has nothing left to shed");
      }
    }
    this.#sizes.stateMeasured(measuredFromStored(stored, state), state);
    // Lines leave the log by their rings too, so the ids kept are trimmed to those it holds once they could fill it twice.
    if (this.#archived.size > 2 * MAX_LOG_LINES) {
      const held = new Set(state.log.map((e) => e.id));
      for (const id of this.#archived) if (!held.has(id)) this.#archived.delete(id);
    }
  }

  /**
   * Appends a server-made op to the batch on the staged state, as stored and
   * replayed, logging rather than refusing one that fails. False when it
   * failed, so the map step can fail closed. Its kinds are uncounted
   * (counted.ts): it reduces at the stored number as it stands, never the
   * higher one handed out, and moves neither. A meeting names no scene, so
   * its growth goes to the floors of the creatures it wrote.
   */
  #appendServerOp(batch: Batch, op: OpOf<"sys.explore"> | OpOf<"sys.remember"> | OpOf<"sys.meet"> | OpOf<"sys.rideEnd"> | OpOf<"sys.share"> | OpOf<"sys.shed">, what: string): boolean {
    // Never reached while #commitNow skips the explore there: the tail a failed replay left holds the next seq, or a gap.
    if (this.replayFailed) {
      this.#log.error({ roomId: this.roomId }, `${what} op skipped, the room's replay failed`);
      return false;
    }
    const checked = checkServerOp(op);
    if (!checked.ok) {
      this.#log.error({ roomId: this.roomId, message: checked.message }, `${what} op does not validate`);
      return false;
    }
    const state = this.#staged.state;
    const seq = this.#staged.seq + 1;
    // Dated by the command it runs for, or by the batch's close moment at the close (#commitNow).
    const at = new Date(this.#now().now).toISOString();
    const result = applyOp(state, checked.op, SERVER_ACTOR, { seq: this.#pub, at, uncounted: true });
    if (!result.ok) {
      this.#log.error({ roomId: this.roomId, message: result.message }, `${what} op refused`);
      return false;
    }
    const grew = growthBound(state, result.state, result.touched);
    batch.ops.push({ seq, pub: this.#pub, at, actor: SERVER_ACTOR, op: checked.op, log: result.log });
    if (result.state.meta.name !== state.meta.name) batch.nameFrom = null;
    this.#staged = { state: result.state, seq };
    this.#sizes.accept(result.state);
    for (const key of result.touched) batch.touched.push(key);
    if (result.global) batch.global = true;
    this.#sizes.grew(grew, op.t === "sys.meet" ? creatureFloors(result.state, result.touched) : op.t === "sys.rideEnd" || op.t === "sys.share" || op.t === "sys.shed" ? [] : [op.sceneId]);
    return true;
  }

  async #runCommit(batch: Batch): Promise<void> {
    const write: BatchWrite = {
      ops: batch.ops,
      watermarks: [...batch.watermarks].map(([key, n]) => {
        const wm = this.#watermarks.get(key)!;
        return { sessionId: wm.sessionId, clientId: wm.clientId, n };
      }),
      ...(batch.state.meta.name !== batch.before.meta.name ? { name: batch.state.meta.name } : {}),
      receipts: batch.receipts.map((r) => ({
        memberId: r.memberId,
        tag: r.tag,
        part: r.part,
        state: r.state,
        seq: r.seq ?? null,
        code: r.code ?? null,
        message: r.message ?? null,
        at: new Date(r.at).toISOString(),
      })),
      takes: batch.takes,
      ids: batch.ids,
      // The stored number, never the frames' when only a read or a tick raised them past it: a restart counts on from
      // here, and the clock has passed any number handed out above it.
      pub: batch.stored,
    };
    const snapshot = await this.#countSnapshot(batch, write);
    if (snapshot !== null && typeof snapshot !== "function") {
      this.#abandon(batch, snapshot.closed);
      return;
    }
    const release = snapshot;
    const lines = batch.ops.some((r) => r.log.length > 0);
    // A batch of reads alone writes nothing: it waits only for its turn behind the batches closed before it.
    const stores = write.ops.length > 0 || write.watermarks.length > 0 || batch.receipts.length > 0 || write.name !== undefined || write.snapshot !== undefined;
    let attempt = 0;
    // Once a COMMIT's answer is lost, the batch may be durable, so nothing is
    // written again until a read says whether it is. A failed read proves
    // nothing either way: writing on a guess would hit the batch's own rows
    // and fail on their keys forever. So the read is retried with the same
    // backoff until it answers.
    let outcomeUnknown = false;
    // The archive the last probe that read the batch was given, which its answer holds for (#probe), and what of the batch
    // was logged once: as refused, which counts it too, and a probe that ended.
    let probed: boolean | undefined | null = null;
    const told = { refused: false, ended: false };
    while (stores) {
      try {
        if (outcomeUnknown) {
          if (await batchCommitted(this.#pool, this.roomId, write)) {
            this.#log.warn({ roomId: this.roomId, seq: batch.seq }, "commit answer lost, batch found committed");
            break;
          }
          outcomeUnknown = false;
        }
        // Asked again on every attempt, since free space can come back or run out between them.
        write.archive = !lines || (await admitArchive(this.#opts.archiveGuard, this.#log, this.roomId, this.#opts.now));
        await commitBatch(this.#pool, this.roomId, write);
        break;
      } catch (err) {
        if (err instanceof CommitOutcomeUnknown) outcomeUnknown = true;
        if (this.#closed) {
          release?.();
          this.#abandon(batch, err);
          return;
        }
        this.retrying = true;
        if (!outcomeUnknown && this.#refusals !== null && refusesContent(err) && write.archive !== probed) {
          const read = await this.#probe(batch, write, err, told, release);
          if (read === "closed") {
            release?.();
            this.#abandon(batch, err);
            return;
          }
          if (read === "dropped") return;
          if (read !== "ended") probed = write.archive;
        }
        this.#log.warn({ err, roomId: this.roomId, attempt, outcomeUnknown }, outcomeUnknown ? "batch outcome unknown, reading it back" : "batch commit failed, retrying");
        // A failure read as other that keeps on, as an unknown permanent code would, is named once in the error log.
        if (attempt === COMMIT_FAILING_ATTEMPT - 1) this.#log.error({ roomId: this.roomId, code: errorCode(err), attempt: attempt + 1 }, "batch commit keeps failing");
        await sleep(Math.min(this.#opts.retryMaxMs, this.#opts.retryBaseMs * 2 ** attempt));
        attempt++;
      }
    }
    this.retrying = false;
    if (write.archive) for (const r of batch.ops) for (const line of r.log) this.#archived.add(line.id);
    // Reads stop at the stored number, which every op the state holds is at or below. The frames' number can be one no op
    // took, which an op staged in the same millisecond takes next. A room whose replay failed applies no op, so its reads
    // stay where its replay stopped while refusals take numbers.
    this.#committed = { state: batch.state, seq: batch.seq, pub: batch.pub, through: this.replayFailed ? this.#committed.through : batch.stored };
    this.#dropFocus();
    if (batch.measured) this.#capsPending = false;
    this.#committedStored = batch.stored;
    this.#committedHistory = batch.history ?? new Map();
    this.#receipts.committed(batch.receipts, batch.takes);
    this.#ids.committed(batch.ids);
    for (const [key, n] of batch.watermarks) {
      const wm = this.#watermarks.get(key);
      if (wm && wm.committed < n) wm.committed = n;
      this.#refusals?.settle(key, n);
    }
    if (batch.ops.length > 0) this.#opsSinceSnapshot += batch.ops.length;
    // Its quota check runs without holding the queue, as a deletion step's does.
    if (write.snapshot) {
      this.#snapshotStored(write.snapshot.seq, write.snapshot.capsPending === true);
      void this.#recheckQuota();
    }
    release?.();
    // Nothing from here on throws out of the commit: no one awaits it, and the next commit waits until its end. The publish is
    // caught here, each owed snapshot and resync on its own socket, and the rest sets timers or drains the queue, which
    // catches per command (#drain) and whose flush cannot throw (#commitNow).
    try {
      // Read by the fan-out as it builds each frame, so the number is handed out only by a batch that sends one (#closeNumbers).
      const handOut = () => this.#handOut(batch.pub);
      publishBatch(
        {
          get pub() {
            return handOut();
          },
          before: batch.before,
          after: batch.state,
          touched: batch.touched,
          global: batch.global,
          acks: batch.acks,
          ackDetails: batch.ackDetails,
          rejects: batch.rejects,
          restored: batch.restored,
          trapped: batch.trapped,
          stamped: batch.stamped,
          blocked: batch.blocked,
        },
        this.#connections,
        (key) => this.#clients.get(key),
        (conn, delivered) => this.#sendHistory(conn, batch.pub, delivered),
        // A preview over a creature or stairs the batch took from a screen's copy ends there now (docs/design/design-v1-floors.md phase 3, 4.4).
        (conn, lost) => cancelLost(conn, lost, this.#connections, batch.closeAt),
      );
      // Every batch judges the held drags and live rulers again, whatever it changed: a lock, a Hide, a move to another
      // floor or a re-projection can each take away what one showed (docs/design/design-v1-per-player-vision.md 7.2,
      // docs/design/design-v1-floors.md 8.1). A preview's age is read at the batch's close moment, its tick.
      if (holdsPreview(this.#connections)) rejudgePreviews(batch.state, this.#connections, batch.closeAt);
      for (const conn of this.#connections) this.#previewStands(conn, batch.state);
    } catch (err) {
      // The batch is stored, but which sockets it reached is unknown: each one takes the committed room afresh as it reconnects.
      this.#fault("batch publish failed, closing the room's sockets", err, null);
      for (const conn of this.#connections) conn.close(1011, "internal error");
    }
    // The batch's view joins the ring at its tick, never below the newest view's, so a reader that arrived before a
    // batch's tick never takes it, behind a clock set back too. A batch that closed under a test's standing clock
    // before the clock reached its tick is viewed at the tick the clock read then, so a reader after its commit at that
    // reading takes it. The frames held for it route once it leaves the pending list, as the drain serves the covered.
    const own = batch.standing ? Math.min(batch.tick, this.#readerTick(batch.closeAt)) : batch.tick;
    const tick = Math.max(own, this.#views.at(-1)?.view.tick ?? own);
    this.#keepView({ tick, state: this.#committed.state, seq: this.#committed.seq, pub: this.#committed.pub, through: this.#committed.through });
    for (const s of batch.sys) s.resolve();
    this.#answerReads(batch);
    // After the batch and any snapshot it owed them, so each of these sockets was sent its last refusal (#closeOnPublish).
    for (const conn of batch.closing) this.#closeWithKept(conn);
    // After the owed snapshots, so a device that just took one on a scene this batch deleted is sent back too.
    this.#resyncOrphanedDms();
    // Every commit places the next tick (6.4). One that changed what plays moved its rev, which lifts a refused step's back-off.
    this.#armSoundTick();
    this.#turnWatch?.commit(this.#committed.state);
    if (batch.ops.length > 0 && this.#countedWrites()) this.#scheduleCountedWrite();
    // The next batch's commit starts, and the queue resumes if it held on this one: backpressure, a parked deletion step.
    this.#pending.shift();
    this.#inFlight = null;
    this.#inFlightDone = null;
    this.#nextCommit();
    // The readers and frames this batch covered are served at once, even when the drain's turn waits for the next.
    this.#serveCovered();
    this.#drain();
  }

  /**
   * Answers the reads a batch carried, after its own frames, from the
   * committed state it left and with its number: each snapshot still owed,
   * and each resent op's ack with the history after it. A socket that went,
   * or that is waiting for a snapshot again, is sent no ack: that snapshot's
   * watermark settles the op.
   */
  #answerReads(batch: Batch): void {
    for (const read of batch.reads) {
      const { conn, key } = read;
      try {
        if (read.ids !== undefined) {
          if (!conn.closed && !conn.closing) this.#answerIds(conn, read.ids);
        } else if (read.resent !== undefined) {
          if (conn.closed || conn.closing || conn.held === null) continue;
          conn.send({ t: "ev", seq: this.#handOut(batch.pub), changes: [], acks: [read.resent] });
          this.#sendHistory(conn, batch.pub);
        } else if (read.admission !== undefined && this.#snapshotOwed(conn, key) && conn.held === null) {
          this.#snapshot(conn, key, batch.pub, read.admission);
        }
      } catch (err) {
        this.#fault("snapshot failed", err, conn, read.resent === undefined ? "hello" : "resend");
      }
    }
  }

  /**
   * The snapshot a room loaded from one below NUMBERING_SNAPSHOT_VERSION
   * writes in the transaction of its first commit here that answered
   * something (persistence.ts commitBatch), refusals and watermarks alone
   * included. From then an older build refuses the room, before a number
   * past its own sequence could reach a device. A row of op version 60
   * alone would not make it refuse: it would load the rows before that one
   * and stop there. It is the batch's state at the batch's seq, built once
   * here, before any attempt, so every database retry sends the same bytes.
   *
   * The batch never commits without it. A build that throws, a bug, is
   * logged at every attempt and tried again on the commit's backoff, so a
   * build that always throws holds the room's commits until a fixed build:
   * the price of no older build ever loading the room part way. A room that
   * closes meanwhile abandons the batch, whose clients resend it. A running
   * snapshot write finishes first, and this one holds `#snapshotting` until
   * its commit ends, so the two never write the row at once. The release it
   * returns lets go of that hold, and the room records the write
   * (#snapshotStored) only once the commit is confirmed.
   */
  async #countSnapshot(batch: Batch, write: BatchWrite): Promise<(() => void) | null | { closed: unknown }> {
    if (!this.#countSnapshotDue || (write.ops.length === 0 && write.watermarks.length === 0)) return null;
    let json: string | undefined;
    for (let attempt = 0; json === undefined; attempt++) {
      try {
        json = this.#opts.snapshotJson(batch.state);
      } catch (err) {
        this.#log.error({ err, roomId: this.roomId, seq: batch.seq, attempt }, "snapshot build failed, the batch waits for it");
        if (this.#closed) return { closed: err };
        this.retrying = true;
        await sleep(Math.min(this.#opts.retryMaxMs, this.#opts.retryBaseMs * 2 ** attempt));
      }
    }
    while (this.#snapshotting) await this.#snapshotting;
    // A snapshot write that landed meanwhile was at today's version.
    if (!this.#countSnapshotDue) return null;
    write.snapshot = { seq: batch.seq, json, capsPending: this.#capsPending && !batch.measured };
    let done!: () => void;
    const held = new Promise<void>((resolve) => (done = resolve));
    this.#snapshotting = held;
    return () => {
      if (this.#snapshotting === held) this.#snapshotting = null;
      done();
    };
  }

  /**
   * Histories are frozen with the commit, so a delayed snapshot never pairs
   * an old view with staged heads. `pub` is the number of the batch whose
   * close sends it, the one the frame just before it carries.
   */
  #sendHistory(conn: Connection, pub: number, delivered = true): void {
    if (conn.closed || conn.held === null || conn.display || conn.previewBy !== null) return;
    const stored = this.#committedHistory.get(conn.memberId);
    const empty = { undo: { head: null, depth: 0 }, redo: { head: null, depth: 0 } };
    const { setup, ...common } = stored ?? { t: "history" as const, epoch: this.#undo.epoch, seq: 0, serial: 0, watermark: 0, play: empty, setup: empty };
    if (!delivered && this.#sentHistory.get(conn) === common.serial) return;
    if (!delivered) conn.send({ t: "ev", seq: this.#handOut(pub), changes: [] });
    const watermark = conn.key === null ? 0 : (this.#watermarks.get(conn.key)?.committed ?? 0);
    conn.send({ ...common, seq: pub, watermark, ...(conn.role === "dm" ? { setup: setup ?? empty } : {}) });
    this.#sentHistory.set(conn, common.serial);
  }

  /** `pub` as it goes to a device: the highest number handed out takes it (#handed). */
  #handOut(pub: number): number {
    if (pub > this.#handed) this.#handed = pub;
    return pub;
  }

  /** The batches dropped with `batch` (#abandon): it and every batch after it, closed or open. */
  #droppedWith(batch: Batch): Batch[] {
    const from = this.#pending.indexOf(batch);
    return [...(from < 0 ? [batch] : this.#pending.slice(from)), ...(this.#batch ? [this.#batch] : [])];
  }

  /**
   * Probes a batch Postgres refused for what it holds, and reads the answer
   * (docs/design/design.md 7.2, "The database refuses what the batch
   * holds"). `ended`: the probe met another error or its deadline, and the
   * batch retries as before. `cleared`: no piece failed. `kept`: what failed
   * is a step's, or reads as the build's or past a bound, so the batch keeps
   * retrying with one error line. `closed`: the room began to close
   * meanwhile. `dropped`: the culprits are refused, the batch and every one
   * after it dropped, and the room reloads. `told` is what of the batch was
   * logged, each once.
   */
  async #probe(batch: Batch, write: BatchWrite, err: unknown, told: { refused: boolean; ended: boolean }, release: (() => void) | null): Promise<"ended" | "cleared" | "kept" | "closed" | "dropped"> {
    const refusals = this.#refusals!;
    const answer = await probeBatch(this.#pool, this.roomId, write, this.#pieceOrigins(batch, write));
    if (this.#closed) return "closed";
    if (answer.ended) {
      // The probe's own error, which the commit's retry line does not show.
      if (!told.ended) this.#log.warn({ err: answer.err, roomId: this.roomId }, "batch refused by the database, probe ended");
      told.ended = true;
      return "ended";
    }
    if (answer.failures.length === 0) return "cleared";
    const culprits = answer.failures.filter((f): f is ProbeFailure<Origin> & { origin: Origin } => f.origin !== null);
    const named = culprits.length > 0 ? culprits : answer.failures;
    const count = told.refused ? refusals.refused : refusals.count();
    const line = {
      roomId: this.roomId,
      ...dbFields(named[0]!.err),
      pieces: [...new Set(named.map((f) => f.piece))],
      kinds: [...new Set(named.map((f) => f.origin?.kind ?? f.record?.op.t).filter((k) => k !== undefined))],
      memberIds: [...new Set(culprits.flatMap((f) => (f.origin.sender === "member" ? [f.origin.memberId] : [])))],
    };
    const kept = (reason: string): "kept" => {
      if (!told.refused) this.#log.error({ ...line, dropped: { batches: 0, ops: 0 }, count }, `batch refused by the database, retrying: ${reason}`);
      told.refused = true;
      return "kept";
    };
    // Only a server bug fails a step alone: the reload would build the same step again.
    if (culprits.length === 0) return kept("no member's change to refuse");
    const judged = refusals.judge(
      culprits.map((f) => ({
        sender: f.origin.sender === "member" ? `member:${f.origin.memberId}` : `gateway:${f.origin.id}`,
        member: f.origin.sender === "member" ? { key: f.origin.key, n: f.origin.n, memberId: f.origin.memberId, player: f.origin.player } : null,
        signature: JSON.stringify([...Object.values(dbFields(f.err)), f.piece, f.origin.kind ?? null]),
        join: f.origin.sender === "gateway" && f.origin.cmd.op.t === "sys.memberJoin" ? joinKey(f.origin.cmd.op.member) : null,
      })),
      this.#opts.now(),
    );
    if (!judged.reload) return kept(judged.reason);
    const dropped = this.#droppedWith(batch);
    this.#log.error({ ...line, dropped: { batches: dropped.length, ops: dropped.reduce((sum, b) => sum + b.ops.length, 0) }, count }, "batch refused by the database, reloading the room");
    release?.();
    // A refused roster change answers its request with the refusal, so the gateway does not try it again.
    for (const f of culprits) if (f.origin.sender === "gateway") f.origin.cmd.reject(new SysOpUnstorable());
    this.#abandon(batch, err);
    // Never awaited here: a stop that began before may be waiting for this very commit. The manager's unload awaits it and
    // logs a failure. Every socket closes with 1012 and reconnects at once to the room loaded afresh.
    this.shutdown({ code: CLOSE.restarting, snapshot: false, flush: false, settle: true }).catch(() => undefined);
    refusals.reload();
    return "dropped";
  }

  /** Which command each piece of a batch's write came from (#origins), for the probe. */
  #pieceOrigins(batch: Batch, write: BatchWrite): PieceOrigins<Origin> {
    const of = (piece: object): Origin | null => this.#origins.get(piece) ?? null;
    return { ops: write.ops.map(of), receipts: batch.receipts.map(of), takes: batch.takes.map(of), ids: batch.ids.map(of), name: write.name === undefined ? null : (batch.nameFrom ?? null) };
  }

  /**
   * Drops a batch that could not commit while the room was shutting down,
   * or that the database refused for what it holds (#probe), and every
   * batch after it, closed or open, since each was built on it. Their
   * clients still hold those ops and resend them. The room takes no command
   * after it, so watermarks stay: the next load reads them from the table.
   */
  #abandon(batch: Batch, err: unknown): void {
    this.retrying = false;
    const dropped = this.#droppedWith(batch);
    this.#log.error({ err, roomId: this.roomId, ops: dropped.reduce((sum, b) => sum + b.ops.length, 0), batches: dropped.length }, "batches dropped");
    this.#staged = this.#committed;
    this.#sizes.accept(this.#committed.state);
    // The numbers it handed out stay handed out: only the stored one goes back.
    this.#pub = this.#committedStored;
    for (const b of dropped) {
      if (b.timer) clearTimeout(b.timer);
      // The batch's receipts go with it and give back their slots (docs/design/design-v1-dice.md 1.2). Their clients resend the ops.
      this.#receipts.abandoned(b.receipts, b.takes);
      this.#ids.abandoned(b.ids);
      for (const s of b.sys) s.reject(new ActorClosedError(this.roomId));
    }
    this.#pending = [];
    this.#batch = null;
    this.#inFlight = null;
    this.#inFlightDone = null;
  }

  /** A DM whose scene was deleted under them gets a fresh hello, which lands on the player scene. */
  #resyncOrphanedDms(): void {
    for (const conn of this.#connections) {
      if (conn.role === "dm" && conn.held !== null && conn.sceneId !== null && !this.#committed.state.scenes[conn.sceneId]) {
        conn.sceneId = null;
        // Caught per socket, as an owed snapshot is: it runs at a commit's end, which nothing awaits.
        try {
          this.#resync(conn, "scene deleted");
        } catch (err) {
          this.#fault("resync failed", err, conn, "resync");
        }
      }
    }
  }

  // Snapshots (design 16.2).

  /**
   * Places the next mark: the first time after the last mark handled that is
   * a whole number of periods past the room's offset (markOffset). A test
   * that sets snapshotOps or snapshotIdleMs keeps that schedule instead.
   */
  #armMark(): void {
    const every = this.#opts.snapshotEveryMs;
    if (this.#closed || this.replayFailed || this.#countedWrites() || !Number.isFinite(every) || every <= 0) return;
    const offset = markOffset(this.roomId, every);
    this.#lastMark ??= Math.floor((this.#opts.now() - offset) / every);
    const at = offset + (this.#lastMark + 1) * every;
    this.#markTimer = setTimeout(() => {
      this.#markTimer = null;
      this.#mark();
    }, Math.max(0, at - this.#opts.now()));
    this.#markTimer.unref();
  }

  /**
   * A mark builds the snapshot of the committed state whatever changed, and
   * writes that build at every third mark, counted on the room's grid, when
   * rows were stored since the last write that landed, or at any mark once
   * those rows reach snapshotBackstopRows. A write still running skips the
   * write, never the build. The build reads its pieces (snapshotSlices) in
   * turns of SNAPSHOT_TURN_MS, the first at once, and what to write is
   * decided once it is read: a write that landed meanwhile, at a stop,
   * leaves nothing to write.
   */
  #mark(): void {
    if (this.#closed || this.#lastMark === null) return;
    const every = this.#opts.snapshotEveryMs;
    const index = Math.floor((this.#opts.now() - markOffset(this.roomId, every)) / every);
    // A timer that fired before its mark waits for it. A clock set back counts the marks from where it reads now.
    if (index === this.#lastMark) return this.#armMark();
    const third = index < this.#lastMark || Math.floor(index / 3) > Math.floor(this.#lastMark / 3);
    this.#lastMark = index;
    this.#armMark();
    const { state, seq } = this.#committed;
    const capsPending = this.#capsPending;
    const build = ++this.#markBuild;
    const slices = this.#opts.snapshotSlices(state);
    const pieces: string[] = [];
    const turn = (): void => {
      if (this.#closed || this.#markBuild !== build) return;
      const until = performance.now() + SNAPSHOT_TURN_MS;
      try {
        for (let next = slices.next(); !next.done; next = slices.next()) {
          pieces.push(next.value);
          if (performance.now() >= until) {
            setImmediate(turn);
            return;
          }
        }
      } catch (err) {
        this.#log.error({ err, roomId: this.roomId, seq }, "snapshot build failed");
        return;
      }
      const json = pieces.join("");
      const rows = seq - this.#snapshotSeq;
      if (this.#snapshotting || rows <= 0) return;
      if (third || rows >= this.#opts.snapshotBackstopRows) void this.#write(seq, json, capsPending);
    };
    turn();
  }

  /** Whether a test asked for writes by its count or its wait (snapshotOps, snapshotIdleMs) in place of the marks. */
  #countedWrites(): boolean {
    return Number.isFinite(this.#opts.snapshotOps) || Number.isFinite(this.#opts.snapshotIdleMs);
  }

  /** Tests only: a write once snapshotOps ops were stored since the last one, or snapshotIdleMs after the first of them. */
  #scheduleCountedWrite(): void {
    if (this.replayFailed || this.#closed) return;
    const { snapshotOps, snapshotIdleMs } = this.#opts;
    if (snapshotOps !== undefined && Number.isFinite(snapshotOps) && this.#opsSinceSnapshot >= snapshotOps) {
      void this.#writeNow();
      return;
    }
    if (snapshotIdleMs !== undefined && Number.isFinite(snapshotIdleMs) && this.#opsSinceSnapshot > 0 && !this.#snapshotTimer) {
      this.#snapshotTimer = setTimeout(() => {
        this.#snapshotTimer = null;
        void this.#writeNow();
      }, snapshotIdleMs);
    }
  }

  /**
   * A write of the committed state as it stands, at a stop or by a test's
   * count, unless one is running or the stored one is current: its seq, and
   * its owed measure, which a batch of refusals alone can clear with no op.
   */
  #writeNow(): Promise<void> {
    if (this.#snapshotting) return this.#snapshotting;
    if (this.replayFailed) return Promise.resolve();
    const { state, seq } = this.#committed;
    if (seq <= this.#snapshotSeq && this.#capsPending === this.#storedCapsPending) return Promise.resolve();
    let json: string;
    try {
      json = snapshotJson(state);
    } catch (err) {
      this.#log.error({ err, roomId: this.roomId, seq }, "snapshot write failed");
      return Promise.resolve();
    }
    return this.#write(seq, json, this.#capsPending);
  }

  /**
   * Stores `json`, the committed state at `seq`, as the room's snapshot,
   * with the owed measure (#capsPending) as it stood when `json` was built.
   * `#snapshotting` holds until the statements end, and the quota check
   * runs after it lets go, so a slow check never holds back the next write.
   * A failed write is logged, and the first of a failing run warns too.
   */
  #write(seq: number, json: string, capsPending: boolean): Promise<void> {
    let landed = false;
    let write!: Promise<void>;
    write = (async () => {
      try {
        await writeSnapshotJson(this.#pool, this.roomId, seq, json, capsPending);
        landed = true;
        this.#writesFailing = false;
        this.#snapshotStored(seq, capsPending);
      } catch (err) {
        this.#log.error({ err, roomId: this.roomId, seq }, "snapshot write failed");
        if (!this.#writesFailing) {
          this.#writesFailing = true;
          this.#log.warn({ roomId: this.roomId, rows: this.#committed.seq - this.#snapshotSeq }, "snapshot writes are failing: the replay tail grows");
        }
      } finally {
        if (this.#snapshotting === write) this.#snapshotting = null;
      }
    })();
    this.#snapshotting = write;
    // A test's count places its next write first, before a commit waiting on this one takes the hold (#countSnapshot).
    return write
      .then(() => {
        if (!this.#closed && this.#countedWrites()) this.#scheduleCountedWrite();
        return landed ? this.#recheckQuota() : undefined;
      })
      .then(() => this.#maybeIdle());
  }

  /**
   * What a stored snapshot changes in the room, written by #write or with a
   * commit: it is at today's version, so no commit needs to carry one
   * (#countSnapshot), and the rows to replay start after it. The size guard
   * is not told: it measures the staged state at each close (#shed).
   */
  #snapshotStored(seq: number, capsPending: boolean): void {
    this.#countSnapshotDue = false;
    this.#snapshotSeq = seq;
    this.#storedCapsPending = capsPending;
    this.#opsSinceSnapshot = this.#committed.seq - seq;
  }

  /** The quota check after a stored snapshot or a deletion, one at a time: one asked for while it runs runs once more after it. */
  #recheckQuota(): Promise<void> {
    if (this.#quotaCheck) {
      this.#quotaAgain = true;
      return this.#quotaCheck;
    }
    const check = (async () => {
      do {
        this.#quotaAgain = false;
        await this.#checkQuota().catch((err: unknown) => this.#log.warn({ err, roomId: this.roomId }, "quota recheck failed"));
      } while (this.#quotaAgain);
      this.#quotaCheck = null;
    })();
    this.#quotaCheck = check;
    return check;
  }

  /**
   * A room at its storage quota becomes read-only except for deletions (design 10.5), and recovers when it shrinks.
   * The log archive is left out of the quota (quota.ts): it keeps every line for good and nothing in the room deletes
   * it, so the free-disk floor bounds it instead.
   */
  async #checkQuota(): Promise<void> {
    if (this.#opts.quotaBytes <= 0 || this.replayFailed) return;
    const stored = await roomStoredBytes(this.#pool as Parameters<typeof roomStoredBytes>[0], this.roomId);
    const over = stored >= this.#opts.quotaBytes;
    if (over !== this.readOnly) {
      this.readOnly = over;
      await setReadOnly(this.#pool, this.roomId, over);
      this.#log.info({ roomId: this.roomId, stored }, over ? "room reached its quota, now read-only" : "room back under its quota");
    }
  }

  // Presence and grants.

  #online(): string[] {
    return [...this.onlineMemberIds()].sort();
  }

  #displayCount(): number {
    let n = 0;
    for (const conn of this.#connections) if (!conn.closed && conn.display && this.#shownDisplays.has(conn)) n++;
    return n;
  }

  /**
   * DM sockets also learn how many table displays are open, so a DM device sends its camera only while one is. They get
   * a frame each time a socket comes or goes, the same list too: the list of DM devices asks again on it, and a second
   * device of one DM changes nothing in it (client/features/dm/Access.tsx).
   * Anyone else is sent no frame like their last one. It says nothing new, and its arrival alone would tell their page
   * that something had connected or gone, such as a table display or somebody's second device.
   */
  #sendPresence(conn: Connection, online: string[], displays: number): void {
    const said = online.join();
    if (conn.role !== "dm" && said === conn.presenceSaid) return;
    // A DM's too, since a DM made a player keeps the socket, and with it the list they last had.
    conn.presenceSaid = said;
    conn.send(conn.role === "dm" ? { t: "presence", online, displays } : { t: "presence", online });
  }

  #broadcastPresence(except?: Connection): void {
    const online = this.#online();
    const displays = this.#displayCount();
    for (const conn of this.#connections) {
      if (conn !== except && conn.held !== null) this.#sendPresence(conn, online, displays);
    }
  }

  async #recheckGrants(): Promise<void> {
    if (this.#closed) return;
    for (const conn of [...this.#connections]) {
      if (conn.closed) continue;
      if (conn.display) {
        await this.#recheckDisplay(conn);
        continue;
      }
      let grant: Awaited<ReturnType<typeof checkGrant>>;
      try {
        grant = await checkGrant(this.#pool as Parameters<typeof checkGrant>[0], this.#gateway, conn.sessionId, this.roomId);
      } catch (err) {
        this.#log.warn({ err, roomId: this.roomId }, "grant recheck failed");
        continue;
      }
      if (conn.closed) continue;
      if (!grant) {
        conn.close(CLOSE.grantRevoked);
        continue;
      }
      // A preview stands only while its DM's grant does (docs/design/design-v1-per-player-vision.md 7.4).
      if (conn.previewBy !== null) {
        if (grant.memberId !== conn.previewBy || grant.role !== "dm") conn.close(CLOSE.grantRevoked);
        continue;
      }
      if (grant.memberId !== conn.memberId || grant.role !== conn.role) {
        for (const memberId of new Set([conn.memberId, grant.memberId])) this.#clearHistory(memberId);
        conn.memberId = grant.memberId;
        conn.role = grant.role;
        this.#resync(conn, "role");
      }
    }
    await this.reconcileKinds();
  }

  /** Role changes invalidate histories immediately, including copies frozen by a pending commit. */
  #clearHistory(memberId: string): void {
    this.#undo.clear(memberId);
    const empty = this.#undo.summary(memberId, "dm", 0, 0);
    this.#committedHistory.set(memberId, empty);
    for (const b of this.#pending) b.history?.set(memberId, empty);
    this.#batch?.history?.set(memberId, empty);
    for (const [key, conn] of this.#clients) if (conn.memberId === memberId) {
      this.#groupScopes.delete(key);
      this.#forgetAsks.delete(key);
    }
  }

  /**
   * A table display (docs/design/design-v1-dm-tools.md 3.1) closes with 4001 when
   * its grant is gone or stale or its session was deleted or expired, and
   * otherwise renews its session, so a connected display never expires.
   */
  async #recheckDisplay(conn: Connection): Promise<void> {
    try {
      const grant = await checkDisplayGrant(this.#pool, this.#gateway, conn.sessionId, this.roomId);
      if (conn.closed) return;
      if (!grant) {
        conn.close(CLOSE.grantRevoked);
        return;
      }
      await renewOpenDisplay(this.#pool, conn.sessionId);
    } catch (err) {
      this.#log.warn({ err, roomId: this.roomId }, "display recheck failed");
    }
  }

  #maybeIdle(): void {
    if (!this.#closed && this.idle) this.#onIdle?.(this);
  }

  // The server moves the music on (docs/design/design-v1-music.md 6.4).

  /** Whether a member's socket is open: a table display alone keeps the music going only until the members rule stops it, with a DM's preview open beside it too. */
  #membersHere(): boolean {
    return this.onlineMemberIds().size > 0;
  }

  /** Whether the last member's socket closed so long ago that the room's sound is over. */
  #membersGone(): boolean {
    return !this.#membersHere() && this.#opts.now() >= this.#lastMemberAt + SOUND_LIMITS.membersGoneMs;
  }

  #clearSoundTimer(): void {
    if (this.#soundTimer) clearTimeout(this.#soundTimer);
    this.#soundTimer = null;
    this.#soundTimerAt = null;
  }

  /** Starts the turn watch on the room as loaded. A room whose replay failed applies no op, so its turn never moves. */
  #watchTurns(): void {
    const sink = this.#opts.turnAlerts ?? NO_TURN_ALERTS;
    if (sink === NO_TURN_ALERTS || this.replayFailed || this.#closed) return;
    this.#turnWatch = new TurnWatch({ roomId: this.roomId, sink, now: this.#opts.now, log: this.#log }, this.#committed.state);
  }

  /**
   * Places the timer for the next `soundTick`: the schedule's due time, or
   * when the members rule stops the sound, held back while a refused step
   * waits out its minute. Only while a socket is open, a display's
   * included and a DM's preview left out, so a room nobody is in keeps no
   * timer, and never with the switch off. Called after each commit, at load
   * and as sockets come and go.
   */
  #armSoundTick(): void {
    if (this.#closed || this.replayFailed || !this.#opts.roomSound || !this.#anyoneHere()) {
      this.#clearSoundTimer();
      return;
    }
    const playing = soundOf(this.#staged.state);
    if (playing === null) {
      this.#clearSoundTimer();
      return;
    }
    let due = soundDue(playing, soundsOfState(this.#staged.state));
    if (!this.#membersHere()) {
      const gone = this.#lastMemberAt + SOUND_LIMITS.membersGoneMs;
      due = due === null ? gone : Math.min(due, gone);
    }
    if (due !== null && this.#soundBackoff && this.#soundBackoff.rev === playing.rev) due = Math.max(due, this.#soundBackoff.until);
    if (due === null) {
      this.#clearSoundTimer();
      return;
    }
    this.#clearSoundTimer();
    this.#soundTimerAt = due;
    this.#soundTimer = setTimeout(() => {
      this.#soundTimer = null;
      this.#soundTimerAt = null;
      if (!this.#closed) this.#enqueue({ t: "soundTick" });
    }, Math.max(0, due - this.#opts.now()));
    this.#soundTimer.unref?.();
  }

  /**
   * The tick, as the queue reaches it (D-261102-466): it joins the batch of
   * the moment its timer queued it, and is computed from the staged state
   * and the clock as the queue reaches it, so a Play, Skip or Stop queued
   * before it always wins and replay never recomputes, and stored as the
   * `sys.sound` it worked out, with the rev it read as `from`. It stops the
   * music, the loops and the effects 15 minutes after the last member
   * socket closed, also where the first one back found them over (`gone`),
   * and anything that names a file while the server's switch is off. A refused step logs once a run and waits for a commit to
   * `playing` or a minute (MUS-OPUS-42).
   */
  #processSoundTick(gone = false): void {
    if (this.#closed || this.replayFailed) return;
    const state = this.#staged.state;
    const playing = soundOf(state);
    if (playing === null) return;
    const now = this.#opts.now();
    if (this.#soundBackoff && this.#soundBackoff.rev === playing.rev && now < this.#soundBackoff.until) {
      this.#armSoundTick();
      return;
    }
    let op: ServerOnlyOp;
    const silent = !this.#opts.roomSound || gone || this.#membersGone();
    if (silent) {
      // With the switch off only the built-in effects may sound, and they are past by the time anyone could hear them again.
      op = { t: "sys.sound", from: playing.rev, music: null, loops: {}, effects: [] };
    } else {
      const step = soundStep(playing, soundsOfState(state), now);
      if (!step.changed) {
        this.#armSoundTick();
        return;
      }
      // The stored run is the DM's whole one, with its order and place, which checkServerOp holds to the schema below.
      op = { t: "sys.sound", from: playing.rev, music: step.music as OpOf<"sys.sound">["music"] };
    }
    const checked = checkServerOp(op);
    const reduced = checked.ok ? this.#reduce(checked.op, SERVER_ACTOR) : { ok: false as const, code: "invalid" as const, message: checked.message };
    if (!reduced.ok) {
      const run = playing.music?.run ?? null;
      if (this.#soundRefusedRun !== run) this.#log.warn({ roomId: this.roomId, code: reduced.code, message: reduced.message }, "the music's step was refused");
      this.#soundRefusedRun = run;
      this.#soundBackoff = { rev: playing.rev, until: now + SOUND_LIMITS.tickBackoffMs };
      this.#armSoundTick();
      return;
    }
    this.#soundBackoff = null;
    this.#soundRefusedRun = undefined;
    this.#ensureBatch();
    this.#scheduleCommit();
  }
}

/** What plays in a state, or null when nothing does: no music, no loops and no effects in either list. */
function soundOf(state: RoomState): Playing | null {
  const playing = state.playing;
  if (!playing) return null;
  if (playing.music === null && Object.keys(playing.loops).length === 0 && playing.effects.length === 0 && (playing.dmEffects ?? []).length === 0) return null;
  return playing;
}

function soundsOfState(state: RoomState): NonNullable<RoomState["sounds"]> {
  return state.sounds ?? {};
}

/**
 * Whether a page that says this op version in its hello reads the pages of
 * the Log it loaded again once the server's version changes, as every build
 * does from op version 73. An older page keeps them until it reloads, and
 * drops them at a pause.
 */
function rereadsLogPages(opVersion: number | undefined): boolean {
  return opVersion !== undefined && opVersion >= PARTY_OP_VERSION;
}

/** Whether a line's readers (eventReach) hold any player. */
function reachesPlayers(reach: ReturnType<typeof eventReach>): boolean {
  return reach === "all" || reach.length > 0;
}

/** The members' ops a batch answered since its steps last ran (StepCursor), which the steps count, as a new batch's own would. */
function answeredSinceStep(batch: Batch): number {
  return batch.answered - batch.step.answered;
}

/** The keys the batch's ops touched since its steps last ran, which the next steps read. */
function touchedSinceStep(batch: Batch): EntityKey[] {
  return batch.step.touched === 0 ? batch.touched : batch.touched.slice(batch.step.touched);
}

/** The floors of the creatures a server op wrote, each once. */
function creatureFloors(state: RoomState, touched: readonly EntityKey[]): string[] {
  const floors = new Set<string>();
  for (const key of touched) {
    const parsed = parseKey(key);
    const token = parsed?.kind === "token" ? ownEntry(state.tokens, parsed.id) : undefined;
    if (token) floors.add(token.sceneId);
  }
  return [...floors];
}

/** How one op of an HP gesture named its creature, and the details it was answered with, if its page asks for them. */
type Hit = { target: string; detail: Omit<OpAcknowledgment, "n"> | null };

/** Whom damage or healing reaches, and the target that names it: the character a token plays, else the token itself. Null for any other op. */
function hitOf(op: Op, state: RoomState): { creature: string; target: string } | null {
  if (op.t !== "actor.hp" || (op.change.kind !== "damage" && op.change.kind !== "heal")) return null;
  if ("characterId" in op.target) return { creature: keys.character(op.target.characterId), target: keys.character(op.target.characterId) };
  const target = keys.token(op.target.tokenId);
  const token = ownEntry(state.tokens, op.target.tokenId);
  return { creature: token && "ref" in token.actor ? keys.character(token.actor.ref) : target, target };
}

function push<T>(map: Map<ClientKey, T[]>, key: ClientKey, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/** Whether the socket's page is of a build from before op version 74, which does not say what its copies between a character and its tokens are. */
function olderPage(conn: Connection): boolean {
  return conn.opVersion === undefined || conn.opVersion < DM_CHARACTERS_OP_VERSION;
}

/**
 * A player's op that puts creatures down on a scene with fog on, each at
 * the height the real build gives it, in place of the one their device
 * worked out from the ground it holds (MD3-D-14): a walk up a stair onto a
 * platform the party never saw, a Teleport here or a group's drag onto one,
 * a Get off beside it, or a token placed on it lands on it, not inside it.
 * Every other op goes as sent.
 */
function landedOp(op: Op, state: RoomState): Op {
  switch (op.t) {
    case "token.move":
      return landedMove(op, state);
    case "token.moveMany": {
      const moves = op.moves.map((move) => landedMove(move, state));
      return moves.every((move, i) => move === op.moves[i]) ? op : { ...op, moves };
    }
    case "token.detach":
      return landedGetOff(op, state);
    case "token.create":
      return landedPlacement(op, state);
    default:
      return op;
  }
}

/**
 * One move landed as a drop lands it (rules/movement.ts landedElevation,
 * client drop.ts dropLanding). A move that keeps its spot sets a height
 * alone, so it goes as sent.
 */
function landedMove<T extends { tokenId: string; x: number; y: number; elevation?: number; squeeze?: boolean }>(move: T, state: RoomState): T {
  const token = state.tokens[move.tokenId];
  if (!token || state.scenes[token.sceneId]?.fogEnabled !== true || (move.x === token.x && move.y === token.y)) return move;
  const at = { x: move.x, y: move.y, squeeze: move.squeeze === true };
  const elevation = seatedLanding(state, token, at) ?? landedElevation(state.buildChunks, token, at);
  return move.elevation === elevation ? move : { ...move, elevation };
}

/** A Get off with a place lands off its holder there, as the device lands it (client attach/detach.ts getOffPlace). */
function landedGetOff(op: OpOf<"token.detach">, state: RoomState): OpOf<"token.detach"> {
  const token = state.tokens[op.tokenId];
  const holder = token ? (holderOf(state.tokens, token) as Token | undefined) : undefined;
  if (op.x === undefined || op.y === undefined || !token || !holder || state.scenes[token.sceneId]?.fogEnabled !== true) return op;
  const elevation = landedElevation(state.buildChunks, token, { x: op.x, y: op.y }, holder);
  return op.elevation === elevation ? op : { ...op, elevation };
}

/**
 * A player's own token stands on the ground where they place it, as the
 * device places it (client movement/ground.ts placeOnGround): a player's
 * plain token never carries a height of its own. A companion takes its
 * character's token's height, which reads no build, so it goes as sent.
 */
function landedPlacement(op: OpOf<"token.create">, state: RoomState): OpOf<"token.create"> {
  const input = op.token;
  if (input.companion || state.scenes[input.sceneId]?.fogEnabled !== true) return op;
  const ground = footprintGround(state.buildChunks, { ...input, squeeze: undefined });
  return (input.elevation ?? 0) === ground ? op : { ...op, token: { ...input, elevation: ground } };
}

/**
 * Where a creature seated on a holder every player sees lands, as a drop
 * lands it (client drop.ts dropLanding): at the holder's height while the
 * link still holds there, else off the holder. Null for any other token,
 * which lands by its own footing. The seen test is the one the leg check
 * walks it by (permissions.ts walkerFor's), so the height and the check agree.
 */
function seatedLanding(state: RoomState, token: Token, at: { x: number; y: number; squeeze: boolean }): number | null {
  const link = token.attached;
  const holder = link && onHolder(link.kind) ? (holderOf(state.tokens, token) as Token | undefined) : undefined;
  if (!link || !holder || !inSightOfNonOwners(state, token, {}) || !inSightOfNonOwners(state, holder, {})) return null;
  if (linkHolds(gridOfToken(state, token), state.meta.settings, link.kind, { ...token, x: at.x, y: at.y, elevation: holder.elevation }, holder)) return holder.elevation;
  return landedElevation(state.buildChunks, token, at, holder);
}

/**
 * The room with every memory layer kept within its cap, as the map step's
 * measure of every layer leaves it (#remember with `everyLayer`), for a
 * load that stores the room before its first batch. A step the schema or
 * the reducer refuses forgets all of its scene's layers but their sight,
 * as there. Null where a layer may be left unmeasured: the step threw, or
 * a forgetting was refused too.
 */
function layersCapped(loaded: LoadedRoom, opts: ActorOptions, log: Logger, roomId: string): LoadedRoom | null {
  let state = loaded.state;
  let ops: OpOf<"sys.remember">[];
  try {
    const before = state;
    ops = opts.mapStep({ before, after: before, touched: [], cap: (scene, layer) => layerCap(before, scene, layer), everyLayer: true });
  } catch (err) {
    log.error({ err, roomId }, "map step failed at load, the room is stored as owing the measure and its first batch measures every layer");
    return null;
  }
  const at = new Date(opts.now()).toISOString();
  const applied = (op: OpOf<"sys.remember">): boolean => {
    const checked = checkServerOp(op);
    const result = checked.ok ? applyOp(state, checked.op, SERVER_ACTOR, { seq: loaded.pub, at, uncounted: true }) : null;
    if (!result?.ok) return false;
    state = result.state;
    return true;
  };
  for (const op of ops) {
    if (applied(op)) continue;
    const forget = opts.forgetScene(state, op.sceneId);
    if (forget && !applied(forget)) {
      log.error({ roomId, sceneId: op.sceneId }, "map step's forgetting refused at load, the room is stored as owing the measure");
      return null;
    }
  }
  return state === loaded.state ? loaded : { ...loaded, state };
}

/**
 * Server-built ops skip `clientOpSchema`, but replay checks every stored op
 * against the protocol schema (design 16.2). One that does not match would
 * apply now and stop the room's next load, leaving it read-only. Checking
 * here refuses it while that refusal is still cheap.
 */
function checkServerOp(op: ServerOnlyOp): { ok: true; op: ServerOnlyOp } | { ok: false; message: string } {
  const parsed = serverOnlyOpSchema.safeParse(op);
  if (parsed.success) return { ok: true, op: parsed.data };
  return { ok: false, message: `server op ${op.t} does not validate: ${parsed.error.issues[0]?.message ?? "invalid"}` };
}

/**
 * The ids of HTTP roster changes as senders of refused batches (#probe), one
 * for each command and unique for the process, since the room's record of
 * refusals outlives every load and a load's handling order starts again.
 */
let gatewaySenders = 0;

/**
 * A join as the database refused it, for the room's record (D-261201-186):
 * the member's name, color and kind, never its id or times, which every
 * attempt makes new.
 */
function joinKey(member: { name: string; color: string; kind: string }): string {
  return JSON.stringify([member.name, member.color, member.kind]);
}

/** An op's kind for the log, read from the op as its client sent it, so only a word shaped like a kind is kept. */
function opKind(raw: unknown): string | undefined {
  const t = raw !== null && typeof raw === "object" ? (raw as { t?: unknown }).t : undefined;
  return typeof t === "string" && /^[a-z][A-Za-z]{0,30}(\.[a-z][A-Za-z]{0,30}){0,2}$/.test(t) ? t : undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** The archive guard's answer, with the operator's warning when it refuses. */
async function admitArchive(guard: ArchiveGuard, log: Logger, roomId: string, now: Clock): Promise<boolean> {
  const ok = await archiveAdmitted(guard);
  if (!ok) warnArchiveSkipped(log, roomId, now());
  return ok;
}

const ARCHIVE_WARN_MS = 60_000;
/** Each room's refused archive writes since its last warning. */
const archiveSkips = new Map<string, { at: number; since: number }>();

/**
 * Warns that a room's log lines were not archived, at most once a minute per
 * room, with how many writes were refused since the last warning: a short
 * disk refuses every batch, and a warning each time would fill the log with
 * the same line (and maybe the disk it is short of).
 */
export function warnArchiveSkipped(log: Logger, roomId: string, now: number): void {
  const last = archiveSkips.get(roomId);
  if (last && now - last.at < ARCHIVE_WARN_MS) {
    last.since++;
    return;
  }
  log.warn({ roomId, refused: (last?.since ?? 0) + 1 }, ARCHIVE_SKIPPED);
  archiveSkips.delete(roomId);
  archiveSkips.set(roomId, { at: now, since: 0 });
  // Rooms warned about long ago are forgotten, oldest first, so the map stays as small as the rooms short of disk now.
  // A count still waiting for its room's next warning is told as it goes, or those refusals would never be.
  for (const [room, seen] of archiveSkips) {
    if (now - seen.at < ARCHIVE_WARN_MS) break;
    archiveSkips.delete(room);
    if (seen.since > 0) log.warn({ roomId: room, refused: seen.since }, ARCHIVE_SKIPPED);
  }
}

const ARCHIVE_SKIPPED = "free disk is under the floor or could not be read, so log lines were not archived";

/** What the room reserves for players' explored ground and memory, every floor of the players' scene counted. */
function roomReserves(state: RoomState): number {
  return exploredReserve(state) + memoryReserves(state).whole;
}

/**
 * The id gate's start (createIds.ts): the server's cutover, the room's gate
 * rows, and at a room's first load on this build rows for the ids its state
 * holds that the clock could still pass, written now. Rows past both their
 * times go first. A room whose replay failed writes nothing.
 */
async function loadIds(pool: Pool, roomId: string, loaded: LoadedRoom, now: number): Promise<{ since: number | null; sealedSince: number | null; rows: IdRow[] }> {
  const { since, sealedSince } = await idsSince(pool, now);
  const seeds = !loaded.replayFailed && loaded.snapshotVersion < PLAYER_LIMITS_SNAPSHOT_VERSION ? seedRows(loaded.state, now) : [];
  if (!loaded.replayFailed) {
    await recordIds(pool, roomId, seeds);
    await pruneIds(pool, now, roomId);
  }
  const rows = await loadIdRows(pool, roomId, now);
  const stored = new Set(rows.map((r) => r.id));
  return { since, sealedSince, rows: [...rows, ...seeds.filter((r) => !stored.has(r.id))] };
}

/**
 * A room that went read-only at its quota is measured again as it loads,
 * before anyone can write to it: what the quota counts can have changed
 * since the flag was stored (the log archive once counted, and no longer
 * does), and a room nobody can write to might never get the op and
 * snapshot that would measure it otherwise. Only the stored quota flag
 * changes here. A failed replay keeps the room read-only on its own.
 */
async function recheckQuotaOnLoad(deps: ActorDeps, quotaBytes: number): Promise<RoomInfo> {
  const { info } = deps;
  if (!info.readOnly || quotaBytes <= 0) return info;
  const stored = await roomStoredBytes(deps.pool as Parameters<typeof roomStoredBytes>[0], info.roomId);
  if (stored >= quotaBytes) return info;
  await setReadOnly(deps.pool, info.roomId, false);
  deps.log.info({ roomId: info.roomId, stored }, "room back under its quota as it loaded");
  return { ...info, readOnly: false };
}

/**
 * `scene.setMap`, `scene.create` (a floor's own map too), a phase list and a
 * phase added to one carry the map's canonical size, and a handout's pages each page's, which
 * only the asset row knows (design 5). The row's
 * values replace whatever the client sent, before authorization sees the
 * op. An asset the room cannot use keeps the client's numbers, and
 * authorization refuses it. A map's or a phase's video takes every fact but
 * its id from its row the same way (docs/design/design-v1-animated-maps.md
 * 9.2), so players' devices judge playback by what the server checked.
 */
function withAssetSizes(op: Op, facts: Map<string, AssetFact>): Op {
  // A sound's length is the one its file's frames give, which every device schedules by (docs/design/design-v1-music.md 4.2).
  if (op.t === "sound.create") {
    const fact = facts.get(op.assetId.toLowerCase());
    return fact && fact.kind === "sound" && fact.audio ? { ...op, ms: fact.audio.ms } : op;
  }
  // A handout's page sizes lay out the viewer before any image loads (docs/design/design-v1-pdf-handouts.md 3.1).
  if (op.t === "handout.show" && "pages" in op.handout) return { ...op, handout: { ...op.handout, pages: pagesWithSizes(op.handout.pages, facts) } };
  if (op.t === "handoutDoc.create") return { ...op, doc: { ...op.doc, pages: pagesWithSizes(op.doc.pages, facts) } };
  const sized = <T extends { assetId: string; widthPx: number; heightPx: number; video?: MapVideo | undefined }>(place: T): T => withVideoFacts(withMapSize(place, facts), facts);
  // A phase's size decides its grid, so it comes from the asset row too (docs/design/design-v1-maps-vision.md 3.4).
  if (op.t === "scene.update" && op.patch.phases) {
    const phases = op.patch.phases.map(sized);
    return { ...op, patch: { ...op.patch, phases } };
  }
  if (op.t === "scene.update" && op.patch.phase && "add" in op.patch.phase) {
    return { ...op, patch: { ...op.patch, phase: { add: sized(op.patch.phase.add) } } };
  }
  if (op.t === "scene.setMap" && op.map) return { ...op, map: sized(op.map) };
  if (op.t === "scene.create" && op.scene.map) return { ...op, scene: { ...op.scene, map: sized(op.scene.map) } };
  // A floor from a file brings its map in `floor.own`, as a new scene does in `scene` (docs/design/design-v1-floors.md phase 3, 3.4).
  if (op.t === "scene.create" && op.floor?.own?.map) return { ...op, floor: { ...op.floor, own: { ...op.floor.own, map: sized(op.floor.own.map) } } };
  return op;
}

/** A move of the players without the scene's sound (docs/design/design-v1-two-at-once.md 3.2), or any other op as it is. */
function withoutMoveSound(op: Op): Op {
  if (op.t !== "room.setPlayerScene" || op.sound === undefined) return op;
  const { sound: _sound, ...move } = op;
  return move;
}

/** A map's or a phase's still at its row's size, where the row is a map image. */
function withMapSize<T extends { assetId: string; widthPx: number; heightPx: number }>(place: T, facts: Map<string, AssetFact>): T {
  const fact = facts.get(place.assetId.toLowerCase());
  return fact && fact.kind === "map" ? { ...place, widthPx: fact.width, heightPx: fact.height } : place;
}

/** A map's or a phase's video with its row's facts, where the row is a video whose facts checked (persistence.ts assetFactOf). */
function withVideoFacts<T extends { video?: MapVideo | undefined }>(place: T, facts: Map<string, AssetFact>): T {
  if (place.video === undefined) return place;
  const fact = facts.get(place.video.assetId.toLowerCase());
  return fact && fact.kind === "video" && fact.video ? { ...place, video: { assetId: place.video.assetId, ...fact.video } } : place;
}

/** Each page's size from its asset row, where the row is a handout image. */
function pagesWithSizes(pages: HandoutPage[], facts: Map<string, AssetFact>): HandoutPage[] {
  return pages.map((page) => {
    const fact = facts.get(page.assetId.toLowerCase());
    return fact && fact.kind === "handout" ? { ...page, width: fact.width, height: fact.height } : page;
  });
}

/**
 * The scenes whose walls an op may have changed, for the split's counting
 * pass. Every op that writes geometry moves its scene's walls version
 * (build ops, automatic walls, and restores of either), and a new scene
 * (a duplicate) brings its chunks with it.
 */
/** The trap ids among an op's touched keys. */
function trapsTouched(touched: readonly string[]): string[] {
  const out: string[] = [];
  for (const key of touched) if (key.startsWith("trap:")) out.push(key.slice(5));
  return out;
}

/**
 * A player's inverse without what the op wrote only to take a walk off a
 * creature outside the turn under way (Applied.walksDropped): that removal
 * is bookkeeping, so their Undo or Redo never puts the walk back and never
 * checks the creature for it. A creature the op changed otherwise keeps its
 * entry, with its path as the op left it.
 */
function withoutDroppedWalks(entries: RestoreEntry[], dropped: ReadonlySet<string> | undefined, after: RoomState): RestoreEntry[] {
  if (!dropped || dropped.size === 0) return entries;
  const out: RestoreEntry[] = [];
  for (const entry of entries) {
    const was = entry.value as Token | null;
    if (!dropped.has(entry.key) || !was) {
      out.push(entry);
      continue;
    }
    const now = readEntity(after, entry.key) as Token | null;
    const { path: _path, ...rest } = was;
    const value: Token = now?.path === undefined ? rest : { ...rest, path: now.path };
    if (now && stableStringify({ ...value, rev: 0 }) === stableStringify({ ...now, rev: 0 })) continue;
    out.push({ ...entry, value });
  }
  return out;
}

/**
 * The ids of `log`'s lines the archive holds (room_log), read as the room
 * loads, so a shed takes only lines the archive's pages still return
 * (RoomActor #shed).
 */
async function archivedLines(pool: Pool, roomId: string, log: readonly LogEntry[]): Promise<Set<string>> {
  if (log.length === 0) return new Set();
  const { rows } = await pool.query<{ id: string }>("select id from room_log where room_id = $1 and id = any($2::text[])", [roomId, log.map((e) => e.id)]);
  return new Set(rows.map((r) => r.id));
}

function wallsMoved(before: RoomState, after: RoomState): string[] {
  if (before.scenes === after.scenes) return [];
  const out: string[] = [];
  for (const [id, scene] of Object.entries(after.scenes)) {
    const was = before.scenes[id];
    if (!was || was.wallsVersion !== scene.wallsVersion) out.push(id);
  }
  return out;
}

/**
 * The floors whose invariants an op may have broken (floorProblem): each
 * scene record and opened mark it wrote, gone ones included, and each scene
 * whose limits it pushed. floorProblem checks a floor's whole scene, so one
 * floor of each stands for the rest. Then the floor of each build chunk and
 * each end of stairs it wrote, before and after, so any op that changes
 * the ground under stairs meets their check, whatever op it is
 * (docs/design/design-v1-floors.md phase 2, 3, D-261109-106).
 */
function floorsWritten(touched: readonly EntityKey[], sceneIds: readonly string[], before: RoomState, after: RoomState): string[] {
  const out = new Set(sceneIds);
  for (const key of touched) {
    const parsed = parseKey(key);
    if (parsed?.kind === "scene" || parsed?.kind === "opened") out.add(parsed.id);
    else if (parsed?.kind === "chunk") out.add(parsed.sceneId);
    else if (parsed?.kind === "floorLink") {
      for (const end of [ownEntry(before.floorLinks, parsed.id), ownEntry(after.floorLinks, parsed.id)]) if (end) out.add(end.sceneId);
    }
  }
  return [...out];
}

/**
 * The refusal of an add that would take a scene past its budget, in the
 * words of the floors the scene holds (docs/design/design-v1-floors.md 9):
 * every floor counts toward the one scene's budget, its exploring room
 * among them.
 */
export function floorFullWords(scene: string): string {
  return `${scene} is too full for another floor. Delete unused floors or clear some of the build.`;
}

/** Whether a restore's entries remove the floor the players are on in `before`, the room it would apply to. */
function takesPlayersFloor(before: RoomState, entries: readonly RestoreEntry[]): boolean {
  const start = startFloor(before);
  if (start === null || !ownEntry(before.scenes, start)) return false;
  const key = keys.scene(start);
  return entries.some((entry) => entry.key === key && entry.value == null);
}

/** A size refusal as the DM reads it: an add of a floor that the scene's own budget refused (`scene`, SizeGuard.refusedScene) says so, and any other stays. */
function withFloorWords(op: Op, before: RoomState, refused: Extract<LimitCheck, { ok: false }>, scene: string | null): Extract<LimitCheck, { ok: false }> {
  if (op.t !== "scene.create" || op.floor === undefined || scene === null || scene !== mainFloorId(before, op.floor.beside)) return refused;
  const beside = before.scenes[op.floor.beside];
  return beside ? { ...refused, message: floorFullWords(beside.name) } : refused;
}

/** The floors creatures the op wrote stand on now, where it took them from another. */
function landingFloors(before: RoomState, after: RoomState, touched: readonly EntityKey[]): string[] {
  const out = new Set<string>();
  for (const key of touched) {
    const parsed = parseKey(key);
    if (parsed?.kind !== "token") continue;
    const was = ownEntry(before.tokens, parsed.id);
    const now = ownEntry(after.tokens, parsed.id);
    if (was && now && was.sceneId !== now.sceneId) out.add(now.sceneId);
  }
  return [...out];
}

/** The scenes whose per-scene limits an op can push, for admitLimits (design 10.5). */
function scenesOf(op: Op, before: RoomState, after: RoomState, by: Viewer["role"]): string[] {
  const out = new Set<string>();
  const tokenScene = (id: string) => {
    const t = before.tokens[id] ?? after.tokens[id];
    if (t) out.add(t.sceneId);
  };
  switch (op.t) {
    case "scene.create":
      out.add(op.scene.id);
      break;
    case "scene.update":
    case "scene.setMap":
    case "scene.setGrid":
    case "scene.setPhase":
    case "drawing.clear":
    case "fog.draft":
    case "fog.publish":
    case "fog.discard":
    case "fog.live":
    case "fog.reset":
    case "build.paint":
    case "build.erase":
    case "build.rect":
    case "build.poly":
    case "build.edge":
    case "build.label":
    case "build.clear":
    case "build.walls":
    case "build.stamps":
    case "build.lights":
    case "build.height":
    case "build.stairs":
    case "build.rough":
    case "door.set":
      out.add(op.sceneId);
      break;
    case "scene.duplicate":
      // Only the copy's counts are new. The scenes after the original move in the order and change nothing else.
      out.add(op.newSceneId);
      break;
    case "token.create":
      out.add(op.token.sceneId);
      break;
    case "token.update":
      tokenScene(op.tokenId);
      if (op.patch.sceneId !== undefined) out.add(op.patch.sceneId);
      break;
    case "token.move":
      tokenScene(op.tokenId);
      break;
    case "token.moveMany":
      for (const m of op.moves) tokenScene(m.tokenId);
      break;
    // Wave 5: a group edit can grow every scene it names a token on, and a pin counts on its scene.
    case "token.updateMany":
      for (const id of op.tokenIds) tokenScene(id);
      break;
    case "pin.put":
      out.add(op.pin.sceneId);
      break;
    case "template.create":
      out.add(op.template.sceneId);
      break;
    case "template.update": {
      const t = before.templates[op.templateId];
      if (t) out.add(t.sceneId);
      break;
    }
    case "drawing.create":
      out.add(op.drawing.sceneId);
      break;
    // A climb puts its creature on the far floor, whose cap on lit token lights a DM's climb can pass (FL2-ASTRA-03), so
    // a DM's meets that floor's limits. A player's does not: that cap never refuses a player, a climb raises no other
    // count there, and a far floor already over one would answer in words about a floor the player may not hold
    // (docs/design/design-v1-floors.md phase 2, 4). floorProblem reads both floors from either.
    case "token.climb": {
      tokenScene(op.tokenId);
      const link = ownEntry(before.floorLinks, op.linkId);
      if (link && by === "dm") out.add(link.to);
      break;
    }
    case "floorLink.put":
      out.add(op.link.sceneId);
      out.add(op.link.to);
      break;
    case "floorLink.update":
    case "floorLink.delete": {
      const link = ownEntry(before.floorLinks, op.linkId);
      if (link) {
        out.add(link.sceneId);
        out.add(link.to);
      }
      break;
    }
    // A pit can never open under stairs (3).
    case "trap.create":
      out.add(op.trap.sceneId);
      break;
    case "trap.update": {
      const trap = ownEntry(before.traps, op.trapId);
      if (trap) out.add(trap.sceneId);
      break;
    }
    case "sys.restore":
      for (const entry of op.entries) {
        const parsed = parseKey(entry.key);
        if (!parsed) continue;
        if (parsed.kind === "chunk" || parsed.kind === "fog" || parsed.kind === "fogDraft") out.add(parsed.sceneId);
        else if (parsed.kind === "scene") out.add(parsed.id);
        else if (
          parsed.kind === "token" ||
          parsed.kind === "template" ||
          parsed.kind === "drawing" ||
          parsed.kind === "label" ||
          parsed.kind === "stamp" ||
          parsed.kind === "light" ||
          parsed.kind === "pin" ||
          parsed.kind === "trap"
        ) {
          // A player's undo or redo of a climb names neither floor (FL2-SOL-05): it moves creatures and their areas between
          // two floors of one scene and raises no count a floor keeps for itself, so a floor's limits could only answer it
          // from counts the player may not hold, as the far floor's would a climb (token.climb below). The scene's own
          // counts, the size guard and the floor check read what the restore touched and do not start here.
          // So does one of a fall (phase 4, 4.5), which crosses as a climb does.
          if ((op.climb || op.falls) && by === "player" && (parsed.kind === "token" || parsed.kind === "template")) continue;
          const restored = entry.value as { sceneId?: string } | null | undefined;
          if (restored?.sceneId) out.add(restored.sceneId);
          const current = readEntity(after, entry.key) as { sceneId?: string } | null;
          if (current?.sceneId) out.add(current.sceneId);
        } else if (parsed.kind === "floorLink") {
          // Both floors an end joins, as it was put back and as it was (docs/design/design-v1-floors.md phase 2, 3).
          for (const end of [entry.value, readEntity(before, entry.key), readEntity(after, entry.key)] as ({ sceneId?: string; to?: string } | null | undefined)[]) {
            if (end?.sceneId) out.add(end.sceneId);
            if (end?.to) out.add(end.to);
          }
        }
      }
      break;
    default:
      break;
  }
  return [...out];
}
