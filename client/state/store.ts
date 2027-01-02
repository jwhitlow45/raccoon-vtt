import { CorrectionAnnouncements, ownCorrection, type OwnCorrection } from "../features/log/corrections.ts";
import { historyCommandSchema, type HistoryDirection, type HistoryMessage, type UndoGroupOptions } from "#shared/undoContract.ts";
import { blockerText, EMPTY_HISTORY, HistoryController, refusalSentence, type HistoryActivation, type HistoryCommand } from "./history.ts";
import { createStore, type StoreApi } from "zustand/vanilla";
import { scopeSlot } from "./scope.ts";
import { idKeyFromText, isUuidv7, sealedId, uuidv7, type IdKey } from "#shared/ids.ts";
import { parseKey, readEntity } from "#shared/keys.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import { ID_RETRY_FAILED, overNotice, REVEAL_CHANGED } from "#shared/limits.ts";
import { ALREADY_APPLIED, ROLL_TOO_OLD } from "#shared/landings.ts";
import { NO_TYPED_TOTALS } from "#shared/permissions.ts";
import { PRESS_CHANGED } from "#shared/presses.ts";
import { placedToken } from "#shared/players.ts";
import { endSentence } from "#shared/logText.ts";
import { JOIN_CHANGED } from "#shared/rules/wingClear.ts";
import type { InitEntry, LogEntry, RoomState, SceneId, Viewer } from "#shared/model.ts";
import { mainFloorId } from "#shared/rules/floors.ts";
import { ZERO_HP_UNCONSCIOUS_ID } from "#shared/rules/hp.ts";
import { applyChanges, projectLogEntry, type ProjectedState } from "#shared/project.ts";
import {
  clientOpSchema,
  FORGET_ASK,
  MAX_IDS_ASKED,
  type ClientMessage,
  type ClientOp,
  type EphEventOut,
  type RefusalCode,
  type ServerMessage,
} from "#shared/protocol.ts";
import { nestedIdsIn } from "#shared/newIds.ts";
import { holdsTurn, opReads, reads, satisfies } from "#shared/reads.ts";
import { applyOp } from "#shared/reducer.ts";
import type { ConnectionState } from "../lib/connection.ts";
import { pointerWords } from "../lib/pointerWords.ts";
import { freshIds, idTimeRefused, mintedOf, newIdsIn, newIdsOfOp, ownIdTime, renamed, sentIdDead, unsentIdStale } from "./ids.ts";
import { rekeySync } from "#shared/rules/pcSync.ts";
import { wellFormedDeep } from "#shared/storable.ts";
import { applyEph, clearTokens, floorEph, keepFloors, keepLocal, keepMembers, nextFloorExpiry, NO_FLOOR_EPHEMERAL, offOtherFloors, onEveryFloor, onFloor, sweepEph, type FloorEphemeral } from "./ephemeral.ts";
import { SCENE_LOAD_IDLE, sceneLoadFailureText, stepSceneLoad, type SceneLoad, type SceneLoadEvent } from "./sceneLoad.ts";
import { floorViewOf } from "./floorView.ts";
import { followsTurn } from "../features/encounter/followTurn.ts";
import { heldHere, nextFloor, pickOf, type FloorPick } from "../features/floors/follow.ts";
import { hpLeftAsItWas } from "./hpAnswer.ts";
import { shareRecord, shareState } from "./share.ts";
import { mapOnFloor, openingLocal, standing, standingLocal, type Place, type RoomNow } from "../lib/place.ts";
import { backoffDelay, realClock, Timer, type Clock } from "./timing.ts";
import { addToSelection, bringToken, doneSelecting, keepSelected, selectToken, setMultiSelect, showActions, tapToken } from "./selection.ts";
import { canonicalPanelId, panelById, panelOffered } from "../features/panels.ts";
import { claimShown, toolShown } from "../features/modules/gate.ts";
import { changesIn } from "../lib/chunkLoad.ts";
import { EMPTY_EPHEMERAL, MAX_REFUSED, type Ended, type FloorAim, type OnAnswer, type OnRemint, type OpAnswer, type OpRefusal, type PendingOp, type ReloadHeld, type ReloadHold, type RoomView, type TakenHow, type Toast, type ToastAction, type ToastDie, type ToastSends, type UnknownCause, type You, hasButtons, holdsPlace } from "./types.ts";
import { crossWide, INITIAL_LOCAL, measureSplit, panelChanges, withoutBelow, withoutPanel, withoutSheets, withPanel, withPanelList, withSheetExpanded, withSheetHidden, withSide, withSidePanelHidden, withSplit, withSwap, type LocalUi, type PanelHold, type PanelHow, type SideStand } from "./panels.ts";
import { capitalized } from "#shared/text.ts";

export type { PendingOp } from "./types.ts";

/**
 * The token bar's Place freely once (docs/design/design-v1-snap-off.md 4): the
 * token whose next drag drops between squares, or null. Per device and never
 * stored, so it lives beside the room's local state in the Room's scope, and
 * the canvas (canvas/Stage.tsx) turns it off after that drag, a drag of
 * another token, a cancel, a tool change, a selection change and a scene
 * change.
 */
export const placeFreelySlot = scopeSlot(() => createStore<{ tokenId: string | null }>(() => ({ tokenId: null })));

/**
 * The line this device's own drag label adds for snap off, or null: "Placing
 * freely" while the drag drops between squares, else why Alt does nothing
 * there (features/movement/free.ts). The canvas writes it, and the ruler
 * layer draws it under the drag's label.
 */
export const dragLineSlot = scopeSlot(() => createStore<{ line: string | null }>(() => ({ line: null })));
export { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";

/**
 * The optimistic client (design section 7.4): `confirmed` is the last
 * projected state from the server, `pending` the ops sent or queued but not
 * yet answered, and `view` is `confirmed` with every pending op the client
 * can predict replayed through the shared reducer. Components read only
 * `view` and the other RoomView fields.
 *
 * The socket (socket.ts) owns the connection and feeds server messages in.
 * The store owns the op queue: numbering, sending in order, the answers,
 * retries, and resending after a reconnect.
 */

/**
 * Whether an op could land before a builder gesture waiting on its asks
 * (MD4-ASTRA-9, MD4-ASTRA-13): a builder edit other than the asks, and an
 * Undo or Redo of the top of the sender's stack, whose step may be a
 * builder one, the forget toast's included. An undo aimed at one op (`of`,
 * `log`) takes back only that op.
 */
function overtakes(op: ClientOp): boolean {
  if (op.t === "undo") return op.of === undefined && op.log === undefined;
  if (op.t === "redo") return true;
  return op.t.startsWith("build.") && op.t !== "build.ask";
}

/** How many edits some pending ops are: one each, but a gesture's asks one together. */
function editsIn(ops: readonly PendingOp[]): number {
  const asked = new Set(ops.flatMap((p) => (p.op.t === "build.ask" ? [p.group ?? `#${p.n}`] : [])));
  return ops.filter((p) => p.op.t !== "build.ask").length + asked.size;
}

/** An op that has had no answer this long is resent with everything after it (design 7.4). */
export const OP_ANSWER_MS = 10_000;
/** How long an op waiting on a reading of the server's time waits before it takes fresh ids anyway (PendingOp.waitClock). */
export const CLOCK_WAIT_MS = 2_000;
/** How soon an `ids` ask goes again after an answer that says an id is pending, and after no answer at all. */
export const IDS_AGAIN_MS = 1_000;
export const IDS_UNANSWERED_MS = 5_000;
/**
 * How long a create whose answer a reconnect lost waits for the room's
 * final word on its ids (receiveIds). Past it, it is unknown as before:
 * the snapshot holds what it did, if anything.
 */
export const IDS_SETTLE_MS = 2 * 60_000;
/** The store's own `time` and `ids` frames count their `k` from here, clear of the sound engine's, which counts up from 1. */
const OWN_K = 2 ** 50;
const MIB = 1024 * 1024;
const MAX_TOASTS = 3;
export const SETUP_SAVED = "Saved. To undo it, open Setup history in the Menu.";
const TOO_LARGE_TO_UNDO = "This change is too large to undo.";
/**
 * What the forget question says when the answer to its Go ahead was lost
 * with the connection (RoomView.forgetAsk): the snapshot after holds what
 * the server made of it, but not whether it refused.
 */
export const FORGET_UNSURE = "The connection dropped before the server answered. Check that the map shows your change, and make it again if not.";
/**
 * How long a toast (`notify`) stays on screen. The height readout
 * (features/builder/heights) stays as long, so a note and a reading that
 * show together go together.
 */
export const TOAST_MS = 5_000;

/** How long a toast with a button stays (types.ts ToastAction). */
export const ACTION_TOAST_MS = 12_000;

/**
 * How long each toast has left, counted from when it was first drawn
 * (`shownAt`), so a toast that comes or goes never gives the others more
 * time: TOAST_MS, or ACTION_TOAST_MS for one with a button. Counted from
 * each change instead, a stack that keeps changing, as whispers and
 * refusals arriving in turn, kept every toast up long past its time.
 *
 * A toast not drawn yet has its whole time left, and one shown whole has
 * what it had left as it stopped (`pausedAt`). Neither `runs`, so neither
 * gets a timer, and neither runs out unseen (docs/design/design-v1-bar-compact.md
 * 3.5, review BC-OPUS-35). Nor does one whose button waits on a builder
 * gesture's asks (MD4-ASTRA-14): while a hold stands (`heldSince`, the
 * store's `buildHeldSince`) its time stands at what it had left as the hold
 * began, or as it was first drawn during it, so no render during a long
 * hold finds it run out. The hold's end gives it back the time it ran
 * (waitedToasts), which is the same time.
 */
export function toastsLeft(toasts: readonly Toast[], now: number, heldSince?: number): { id: number; ms: number; runs: boolean }[] {
  return toasts.map((t) => {
    const whole = hasButtons(t) ? ACTION_TOAST_MS : TOAST_MS;
    // One whose button waits on the server stays until the answer, which starts its time again or closes it (pressToast).
    if (t.shownAt === undefined || t.busy !== undefined) return { id: t.id, ms: whole, runs: false };
    const waits = heldSince !== undefined && t.action?.ready !== undefined;
    const at = Math.min(t.pausedAt ?? now, waits ? Math.max(heldSince, t.shownAt) : Infinity);
    return { id: t.id, ms: Math.max(0, t.shownAt + whole - at), runs: t.pausedAt === undefined && t.action?.ready?.() !== false };
  });
}

/** The toasts with each of `ids` drawn for the first time stamped `now`, starting its time. The same array when none is new. */
export function drawnToasts(toasts: readonly Toast[], ids: readonly number[], now: number): readonly Toast[] {
  if (!toasts.some((t) => t.shownAt === undefined && ids.includes(t.id))) return toasts;
  return toasts.map((t) => (t.shownAt === undefined && ids.includes(t.id) ? { ...t, shownAt: now } : t));
}

/**
 * The toasts with one held while it shows whole, its time stopped at
 * `now`, or let go, its start moved on by the time it was held so it runs
 * on from what it had left. A toast not drawn yet, or already in that
 * state, stays as it is. The same array when nothing changes.
 */
export function heldToasts(toasts: readonly Toast[], id: number, held: boolean, now: number, heldSince?: number): readonly Toast[] {
  const at = toasts.findIndex((t) => t.id === id);
  const toast = toasts[at];
  if (!toast || toast.shownAt === undefined || (toast.pausedAt !== undefined) === held) return toasts;
  const { pausedAt, ...rest } = toast;
  // The builder hold refunds its own interval when it ends. A collapse
  // refunds only the expanded time before that hold, so overlaps count once.
  const until = heldSince !== undefined && toast.action?.ready ? Math.min(now, heldSince) : now;
  const next: Toast = held ? { ...toast, pausedAt: now } : { ...rest, shownAt: toast.shownAt + Math.max(0, until - (pausedAt ?? now)) };
  return toasts.map((t, i) => (i === at ? next : t));
}

/**
 * The toasts after a builder hold that stood from `from` until `now`
 * (holdBuild): each drawn toast whose button waits on the hold (`ready`)
 * gets back the time it ran during the hold, so it runs on from what it
 * had left, as toastsLeft showed it through the hold (MD4-ASTRA-14). A long or offline wait for a gesture's asks
 * then never takes it away before the DM can press it. The time a toast
 * was held whole already counts for nothing. The same array when nothing
 * changes.
 */
export function waitedToasts(toasts: readonly Toast[], from: number, now: number): readonly Toast[] {
  const ran = (t: Toast) => (t.action?.ready && t.shownAt !== undefined ? Math.max(0, (t.pausedAt ?? now) - Math.max(from, t.shownAt)) : 0);
  if (!toasts.some((t) => ran(t) > 0)) return toasts;
  return toasts.map((t) => {
    const ms = ran(t);
    return ms > 0 ? { ...t, shownAt: t.shownAt! + ms } : t;
  });
}

/**
 * The toasts with one more added. Past MAX_TOASTS, only the oldest whose
 * words the log keeps and that has no button to hold it (types.ts
 * holdsPlace) gives way, as when a stack runs past its room
 * (canvas/barDock.ts fitToasts, review FU22B-OP-4), so a refusal, an error
 * or a trap's Save and damage is never pushed off by the toasts that follow
 * it (reviews LP18-TO-1 and LP18-ASTRA-01). With none such older than the
 * new one, the stack grows past three instead, and scrolls where it runs
 * past its room. Each still goes with its own time. The new toast always
 * stays.
 */
export function withToast(toasts: readonly Toast[], toast: Toast): Toast[] {
  let out = [...toasts, toast];
  while (out.length > MAX_TOASTS) {
    const plain = out.slice(0, -1).findIndex((t) => t.logged === true && !holdsPlace(t));
    if (plain === -1) break;
    out = out.filter((_, i) => i !== plain);
  }
  return out;
}

/** The toasts with the one of the log line `line` saying `text`, in its place and with its time running on. The same array where none is. */
export function rewordedToasts(toasts: readonly Toast[], line: string, text: string): readonly Toast[] {
  return toasts.some((t) => t.line === line && t.text !== text) ? toasts.map((t) => (t.line === line ? { ...t, text } : t)) : toasts;
}

const NO_OP: NoOp = { t: "none" };
/** What stands in this page's own queue meanwhile, where every op is a real one: one that is never predicted (shared/reads.ts), and never sent. */
const TAKEN_BACK: ClientOp = { t: "log.revise", id: "0:0", kind: "chat", text: "-" };

/** What a toast's button that waits on the server says when its send threw, which no answer explains. */
export const SEND_FAILED = "That could not be sent.";

/**
 * The toasts once the answer to a toast's busy button came (types.ts
 * ToastSend): null, taken, closes it. Words of a refusal show in it, its
 * button live again, and its time starts again from `now`, so the words
 * stay as long as a new toast's, held still if it shows whole. A toast
 * gone meanwhile stays gone. The same array when nothing changes.
 */
export function settledToasts(toasts: readonly Toast[], id: number, words: string | null, now: number): readonly Toast[] {
  const toast = toasts.find((t) => t.id === id);
  if (!toast) return toasts;
  if (words === null) return toasts.filter((t) => t.id !== id);
  const { busy: _busy, ...rest } = toast;
  const next: Toast = { ...rest, said: words, ...(toast.shownAt !== undefined ? { shownAt: now } : {}), ...(toast.pausedAt !== undefined ? { pausedAt: now } : {}) };
  return toasts.map((t) => (t.id === id ? next : t));
}

/** Options for one dispatched op. */
export type DispatchOptions = UndoGroupOptions & {
  /**
   * An undo group id. Ops dispatched with the same group, one after
   * another, undo as one step: one brush stroke, or one room sent in bands.
   */
  group?: string;
  /** Told what became of the op once it settles (OpAnswer), with the reason when it was refused and how an `unknown` came about. */
  onAnswer?: OnAnswer;
  /**
   * The caller says itself what became of the op, so the store shows no
   * toast for its answer: "Teleport here" takes the stopped walk back with
   * an undo, and "Undid moving Thorn." would read as if the teleport had
   * been taken back.
   * Confirmed DM Setup saves still announce where their Undo lives.
   * Retained history blockers still announce the action needed to proceed.
   */
  quiet?: boolean;
  /**
   * A gesture's last `build.ask`: the ops it holds on the device until it
   * is answered (builder/ask.ts), none once the gesture was cancelled.
   * Refused with `forget`, the forget question asks about these, and its
   * yes sends them.
   */
  holds?: () => readonly ClientOp[];
  /**
   * Told when the store gives the op's new things fresh ids (OnRemint): a
   * sender that holds an id it made, such as an editor waiting on its
   * save, moves to the new one.
   */
  onRemint?: OnRemint;
  /**
   * Asked as the op goes out: false takes it back, as `takeBack` does. For
   * a sender that may learn too late that the op is wanted no more, such as
   * a page that wakes with its connection (features/edits/kept.ts).
   */
  stands?: () => boolean;
};

export type RoomStoreState = RoomView & {
  /** The server's projected state, from the snapshot and every `ev` since. */
  confirmed: ProjectedState | null;
  /** The `seq` of the last snapshot or `ev`. */
  seq: number;
  /** Ops sent or queued, oldest first. A refusal or an ack removes one in the same update that applies its batch. */
  pending: readonly PendingOp[];
  /**
   * How many creates wait on the room's answer about their ids after a reconnect. They are out of `pending`, but a
   * reload would lose them, so a page that reloads for new code waits on this as it waits on `pending`.
   */
  idsSettling: number;
  renamedIds: ReadonlyMap<string, string>;
  sceneLoad: SceneLoad;
  /** Every held floor's ephemeral events (ephemeral.ts FloorEphemeral). `ephemeral` is the floor shown's. */
  ephemeralFloors: FloorEphemeral;
  /**
   * The last `ev` applied: its count, and the seqs of the correction lines
   * this device's own Undo or Redo answered in it, whose op's lines the
   * "Undid …" toast says, so the announcer does not (announce/readers.ts).
   */
  lastEv?: { n: number; ownCorrectionSeqs: readonly number[] };
};

type Snapshot = Extract<ServerMessage, { t: "snapshot" }>;
type Ev = Extract<ServerMessage, { t: "ev" }>;
type Reject = Extract<ServerMessage, { t: "refusals" }>["rejects"][number];
/** A builder op the server asked about (FORGET_ASK), with the gesture it belongs to. */
type ForgetAskOp = { n: number; op: ClientOp; group?: string; groupScope?: "setup" };

/**
 * Where the store sends ops. `send` returns false when the socket is not
 * open. `reminted` hears the fresh ids of queued ops, old to new, before
 * any op goes out under them (OnRemint).
 */
export type Outbox = { send(msg: OutgoingMessage): boolean; reminted?: OnRemint };

/**
 * What goes out under the number of an op taken back, since the room takes a
 * page's numbers without a gap. No op has this name, so the room refuses it
 * before it reads anything of its own, and that settles the number. An op
 * the schema knows could always meet a state in which it does something: an
 * imported room can hold a line under any id.
 */
export type NoOp = { readonly t: "none" };

type OpFrame = Extract<ClientMessage, { t: "op" }>;
/** A frame on its way out. Whatever reads its op by name meets NoOp too, which the tables by op name (shared/protocol.ts) do not hold. */
export type OutgoingMessage = Exclude<ClientMessage, OpFrame> | (Omit<OpFrame, "op"> & { readonly op: ClientOp | NoOp });

/** UI state setters for `local` (design section 14.1). They never touch the room. */
export type RoomUi = {
  openHistory?(target: { scope: "play" | "setup"; direction?: "undo" | "redo" } | null): void;
  /**
   * Picks a tool. A tool of a part hidden on this device is refused, unless
   * `borrow` says it serves another part's draft, as the Area tool aims a
   * trap's rig with Areas hidden (docs/design/design-v1-features.md 8,
   * D-261127-302, 303). The borrow lasts until the next tool change.
   */
  setTool(id: string, opts?: { borrow?: true }): void;
  /**
   * Selects a token, leaving its action bar as it is. Null lets go. `opens`
   * marks the viewer's own opening, such as a token just placed or
   * duplicated, which may move the map once so an upright phone's strip
   * clears the token (docs/design/design-v1-bar-compact.md 3.6).
   */
  select(tokenId: string | null, opts?: { opens?: boolean }): void;
  /** A tap on a token, on the map or its initiative row: select it and open its action bar (selection.ts). `add` adds it to the selection. */
  tap(tokenId: string | null, add?: boolean): void;
  /** Adds tokens to the selection, from a box dragged over them. */
  selectMany(tokenIds: readonly string[]): void;
  /** Selects a token and opens its bar, adding it to a Multi-select group rather than taking it out (selection.ts bringToken). */
  bring(tokenId: string): void;
  /** Drops tokens that are gone from the selection. */
  keepSelected(present: (tokenId: string) => boolean): void;
  setMultiSelect(on: boolean): void;
  /** Ends "Multi-select" and lets go of the group, as its Done does (selection.ts doneSelecting). */
  doneSelecting(): void;
  showActions(open: boolean): void;
  /**
   * Opens a panel, in the pane `how` asks for or the one its rules choose
   * (state/panels.ts withPanel, docs/design/design-v1-split-panel.md 5.1).
   * A panel of a part hidden on this device is refused, unless `link` says
   * a link in shared content opens it, as a pin opens its journal page,
   * which then shows once (docs/design/design-v1-features.md 8, D-261127-129).
   */
  openPanel(id: string, how?: PanelHow, opts?: { link?: true }): void;
  closePanel(): void;
  /**
   * Opens or closes the side panel's second panel (state/panels.ts withSplit,
   * withoutBelow): the role's start panel below the open one, or `pair`,
   * a split this device stored. Storing it is the page's (pages/splitPanes.ts).
   */
  splitPanels(on: boolean, pair?: { top: string; below: string }): void;
  /** The side panel's two panels change places. */
  swapPanels(): void;
  /** Whether the side panel holds two panels, as the Room page measured it, null while unknown (state/panels.ts withSplitFits). */
  fitSplit(fits: boolean | null): void;
  /** Opens or closes a phone's list of every panel. Opening a panel takes the list's place. */
  showPanelList(open: boolean): void;
  /** Closes whatever sheet stands over a phone's map, a panel or the list of panels, in one change. */
  closeSheets(): void;
  /** Hides a phone's open panel with its state kept, or shows it again (state/panels.ts withSheetHidden). */
  hideSheet(hidden: boolean): void;
  /** Fills the screen with a phone's upright sheet, or brings it back to its normal height (state/panels.ts withSheetExpanded). */
  expandSheet(on: boolean): void;
  /** Hides or shows the side panel from 900 px up. Storing the choice is the page's (pages/sidePanel.ts). */
  hideSidePanel(hidden: boolean): void;
  /** Puts the side panel back as it stood (state/panels.ts withSide), as Chat's button does. */
  placeSide(stand: SideStand): void;
  /** The layout crossed 900 px, wider or narrower (state/panels.ts crossWide). */
  crossWide(wide: boolean): void;
  /** Names what may hold up a change that takes a panel off the page, or no longer does, as null (state/panels.ts PanelHold). The Room page's own. */
  holdPanels(by: PanelHold | null): void;
  /** View as a player opened over this room, or closed (RoomView.viewingAs). */
  setViewingAs(on: boolean): void;
  /** One form or upload holds this page's own reload, as `what`, or no longer does, as null (RoomView.reloadHeld). Each is its own `key` (state/reloadHold.ts). */
  holdReload(key: symbol, what: ReloadHold | null): void;
  /** Everything that holds it now, for Leave room, which loses the same (panels/leaveQuestion.ts). */
  reloadHolds(): readonly ReloadHold[];
  /**
   * A short note from this page rather than the server, for this device
   * only: why a drag did nothing, or a whisper that arrived while the Log
   * is closed. Someone else's D20 Test leads with its die, and a reminder
   * may carry one button, or a row of buttons that wait on the server
   * (types.ts ToastSends). `logged` says the log keeps its words too, or
   * in which line by its id, and `quiet` that a live region already said
   * them (types.ts Toast).
   */
  notify(text: string, tone?: Toast["tone"], die?: ToastDie, action?: ToastAction | ToastSends, logged?: boolean | string, quiet?: boolean): void;
  /** New words for the toast of a log line, where one is still up (Toast `line`). Nothing says them aloud again. */
  rewordToast(line: string, text: string): void;
  dismissToast(id: number): void;
  /**
   * A press on a toast's button that waits on the server (types.ts
   * ToastSend): nothing while one of its buttons is busy, else that one is
   * busy until its answer, which closes the toast or shows its refusal
   * (settledToasts). A player preview, whose toasts never carry such
   * buttons, leaves it out.
   */
  pressToast?(id: number, index: number): void;
  /** The toast layer drew these toasts: each drawn for the first time starts its time (toastsLeft). */
  toastsDrawn(ids: readonly number[]): void;
  /** A toast shown whole stops its time, and runs on from what it had left once it shrinks back (heldToasts, docs/design/design-v1-bar-compact.md 3.5). */
  holdToast(id: number, held: boolean): void;
  /** Hides the X-card with this id on this device (features/xcard). */
  dismissXcard(id: number): void;
  /** The map has followed the focus event with this id, or chosen not to, so none up to it moves the map again (RoomView.followedFocus). */
  followFocus(id: number): void;
  /**
   * The DM's answer to the forget question (RoomView.forgetAsk): yes sends
   * each op again with `forget`, under its own undo group, and no lets
   * them go, as refused, and takes back what the server took of their
   * gestures. A yes while a builder gesture waits on its asks does nothing,
   * and the question stays.
   */
  answerForget(yes: boolean): void;
};

/** What a press asked for a scene or floor for: `to` as in RoomActions.showFloor and switchScene. */
type Press = { to?: FloorAim };

/** A DM's switch to another scene (RoomStore.wantFloor). */
export type Wanted = Press & { floor: SceneId | null };

export type RoomStore = {
  readonly store: StoreApi<RoomStoreState>;
  /** Fresh for every page load and kept only in memory, so a reload never reuses an `n` (design 7.4). */
  readonly clientId: string;
  readonly ui: RoomUi;

  // From the page.

  /** Queues an op, shows its predicted result at once, and sends it when the socket allows. Returns its `n`, or null when the op is malformed. */
  dispatch(op: ClientOp | HistoryCommand, opts?: DispatchOptions): number | null;
  /**
   * Queues several ops in order as `dispatch` queues each, with one view
   * rebuild and one send for all of them. Returns each one's `n`, or null
   * where `dispatch` would have refused it, and the rest still go.
   */
  dispatchMany(entries: readonly { op: ClientOp; opts?: DispatchOptions }[]): (number | null)[];
  /** Takes back an op that waits for the connection (types.ts RoomActions). */
  takeBack(n: number): void;
  /** Shows an op on top of an unanswered one (types.ts RoomActions). */
  showOver(n: number, op: ClientOp | null): void;
  activateHistory(direction: HistoryDirection, options?: HistoryActivation): boolean;
  applyHistory(message: HistoryMessage, connection?: number): void;
  /**
   * A builder gesture waiting on its asks (builder/ask.ts, D-261027-07):
   * until the returned release is called, `dispatch` refuses every op that
   * could land before it (`overtakes`), whoever sends it, so none does.
   */
  holdBuild(cancel: () => void): () => void;
  /** Cancels the newest builder gesture waiting on its asks, as Undo does then. False when none waits. */
  cancelHeld(): boolean;
  /** Shows one of this device's own ephemeral events, as if it had come back from the server. It happened on the floor shown. */
  recordLocalEph(e: EphEventOut): void;
  /**
   * Shows another floor this device holds of the scene projected
   * (RoomActions.showFloor, docs/design/design-v1-floors.md 7.3): a DM's
   * pick, or a player's, which holds until their followed creature changes
   * floor or their turn starts. Null is a player's Back. It sends nothing.
   * `to` as in RoomActions.
   */
  showFloor(sceneId: SceneId | null, to?: FloorAim): void;
  /**
   * A DM's switch to another scene, kept until that scene's snapshot lands:
   * the floor to show then, which the socket asks for by its main floor (the
   * `scene` message names a main floor), or null for the main floor itself,
   * and what the switch is for (RoomActions.switchScene). Null forgets it.
   */
  wantFloor(want: Wanted | null): void;
  /** A table display in Follow the DM: it shows the floor of the DM's latest view while it holds that floor (features/floors/displayFloor.ts). */
  followDm(on: boolean): void;

  // From the socket.

  setOutbox(outbox: Outbox | null): void;
  /** The outbox has room again for the op it could not send: sends what waits. */
  flushOutbox(): void;
  /** Drops ops too old to save and says where the server should resume. Call right before sending `hello`. */
  prepareHello(): { clientId: string; resumeFrom: number };
  /** The server's `refusals`, just ahead of the snapshot that settles their ops (applySnapshot). */
  keepRefusals(rejects: readonly Reject[]): void;
  /** `serverVersion` is the op version the server's `build` said ahead of this snapshot, left out when it said none. */
  applySnapshot(msg: Snapshot, serverVersion?: number): void;
  applyEv(msg: Ev): void;
  /** `retry` for one op: `busy` or `gap` (design 7.4). Scene retries are the socket's. */
  retryOps(n: number): void;
  /** An event from `from` on the floor `sceneId`, which this device holds. */
  receiveEph(from: string, sceneId: SceneId, e: EphEventOut): void;
  /** `displays` is the number of table display sockets, which the server sends DM sockets only. */
  setPresence(online: string[], displays?: number): void;
  /** The server's `access` signal: what DM views show about getting in changed. */
  accessChanged(): void;
  /** The server has a build this page would reload for, or no longer does (RoomView.updateWaiting). */
  setUpdateWaiting(on: boolean): void;
  /** The server's `joinRequests` signal: a join request was made, answered or ended (design 5.3). */
  joinRequestsChanged(): void;
  /** The server's `xcard` message: someone tapped the X-card. */
  receiveXcard(at: string): void;
  /** The server's `clock` message, its time as it sent a snapshot: one more reading of how far its clock is from this page's. */
  receiveClock(at: string): void;
  /** The server's answer to a `time` frame, its clock in ms: one more reading, which an op waiting to take fresh ids waits for (PendingOp.waitClock). */
  receiveTime(at: number): void;
  /** The server's answer to an `ids` ask: which of this member's uncertain creates the room recorded (design-v1-player-limits.md 3.4). */
  receiveIds(msg: Extract<ServerMessage, { t: "ids" }>): void;
  /** The server's time as this page reckons it (RoomView.serverOffset), never ahead of it, or the device's own clock before any reading. New ids are dated by it. */
  serverNow(): number;
  /**
   * A new thing's id, made now by the server's time as this page reckons
   * it: version 8, sealed under the id key of the page's latest snapshot
   * (shared/ids.ts sealedId), or version 7 while the page holds no key, as
   * before its first snapshot.
   */
  newId(): string;
  /** When this page made one of its own ids, read under its key (ids.ts ownIdTime), or null for any it cannot read. */
  ownIdTime(id: string): number | null;
  /** The socket lost its snapshot (it closed, or the server asked for a resync): hold ops until the next snapshot. */
  suspend(): void;
  setConnection(state: ConnectionState): void;
  setYou(you: You): void;
  setEnded(ended: Ended): void;
  /** A step of a scene switch (sceneLoad.ts). A switch that fails says so in a toast. */
  trackScene(e: SceneLoadEvent): void;

  /** Stops every timer. The store still answers reads. */
  dispose(): void;
};

export type RoomStoreOptions = {
  roomId: string;
  you: You | null;
  clock?: Clock;
  random?: () => number;
  clientId?: string;
  /**
   * A table display's store from the start, whatever its snapshots call it:
   * View as the TV's (features/dm/PlayerPreview.tsx), which the server
   * answers with `you` as a player's. It follows the party's floors as a TV
   * does. Left out, each snapshot's own role says.
   */
  display?: true;
  /**
   * Where the page before this one was (lib/place.ts). The store starts on
   * it, and the first snapshot drops what of it is gone.
   */
  place?: Place | null;
  /**
   * Tests only: told of each op that brings an id `newId` made for the
   * first time in a field that holds no new thing's id (newIdsIn), a roll
   * tag's, a group save's plan or page, or a fog op's. Later ops may name
   * such an id anywhere. Left out, a store under node:test throws on one,
   * and a page whose storage holds NEW_ID_CHECK_FLAG, as the e2e runs set
   * it, logs it as an error (defaultNewIdCheck).
   */
  newIdCheck?: (problem: string) => void;
};

/** The storage key that turns the new-id check on in a page (e2e/harness.ts ConsoleWatch). */
export const NEW_ID_CHECK_FLAG = "raccoon:newIdCheck";

/**
 * The new-id check where a store's maker names none: every store a test
 * makes finds a field the table of new-id fields left out, and so does
 * every page an e2e run opens. Elsewhere none.
 */
function defaultNewIdCheck(): ((problem: string) => void) | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined>; execArgv?: readonly string[] } }).process;
  if (proc?.env?.NODE_TEST_CONTEXT !== undefined || proc?.execArgv?.includes("--test")) {
    return (problem) => {
      throw new Error(`raccoon: ${problem}`);
    };
  }
  try {
    if (globalThis.localStorage?.getItem(NEW_ID_CHECK_FLAG) === "1") return (problem) => console.error(`raccoon: ${problem}`);
  } catch {
    // Storage the page may not read: no check.
  }
  return undefined;
}

/**
 * Ids an op carries that `newId` may make outside its new-id fields:
 * roll tags (kept version 7 or sealed, they reach only their roller or a
 * target's players with a line that states the time), a group save's plan
 * and page, and fog op ids, which only DMs hold.
 */
function keptIdsOf(op: ClientOp | HistoryCommand): Set<string> {
  const kept = new Set<string>();
  const walk = (v: unknown, field: string | null): void => {
    if (typeof v === "string") {
      if (field === "tag") kept.add(v);
      return;
    }
    if (Array.isArray(v)) for (const x of v) walk(x, field);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(op, null);
  if (op.t === "actor.outcome") {
    kept.add(op.plan);
    if (op.page) kept.add(op.page.id);
  }
  if (op.t === "fog.draft") for (const f of op.add ?? []) kept.add(f.id);
  if (op.t === "fog.live") for (const f of op.ops) kept.add(f.id);
  return kept;
}

/** Top-level fields of a room that are one record, not a collection by id. */
const SINGLE_RECORDS: ReadonlySet<string> = new Set(["meta", "encounter", "clock", "playing", "numbering"]);

/**
 * `next` with each collection that changed since `prev` and lists its keys
 * out of code-unit order rebuilt in that order, so every list drawn in a
 * collection's order reads the same after a live change as after a reload,
 * whose snapshot comes sorted. A live change adds its key at the end, and a
 * pending create replayed into the view does too. Collections in order, and
 * those `prev` holds as they are, are kept as they are.
 */
export function inIdOrder<T extends object>(next: T, prev: T | null): T {
  let out: Record<string, unknown> | null = null;
  const before = prev as Record<string, unknown> | null;
  for (const [field, value] of Object.entries(next)) {
    if (SINGLE_RECORDS.has(field) || value === null || typeof value !== "object" || Array.isArray(value)) continue;
    if (before && before[field] === value) continue;
    const keys = Object.keys(value);
    let ordered = true;
    for (let i = 1; i < keys.length && ordered; i++) ordered = keys[i - 1]! < keys[i]!;
    if (ordered) continue;
    const record = value as Record<string, unknown>;
    out ??= { ...(next as Record<string, unknown>) };
    out[field] = Object.fromEntries(keys.sort().map((id) => [id, record[id]]));
  }
  return (out ?? next) as T;
}

/** Every string an op carries, each once: what the test hook looks for `newId`'s ids among. */
function stringsOf(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === "string") out.add(value);
  else if (Array.isArray(value)) for (const x of value) stringsOf(x, out);
  else if (value && typeof value === "object") for (const [k, x] of Object.entries(value)) {
    out.add(k);
    stringsOf(x, out);
  }
  return out;
}

/**
 * Whether a refusal is the normal result of two people acting at once,
 * which needs no explanation: the thing was deleted or hidden under you,
 * and the view simply snaps back.
 */
function isRace(code: RefusalCode): boolean {
  return code === "gone";
}

/**
 * The refusals the server words for touch ("Tap Roll instead"). A mouse
 * reads Click in them. Only the exact sentences are reworded: a refusal can
 * carry a name, and one named "Tap" keeps it.
 */
const TAP_REFUSALS: ReadonlySet<string> = new Set([NO_TYPED_TOTALS, JOIN_CHANGED]);

function tapRefusalWords(message: string): string {
  return TAP_REFUSALS.has(message) ? pointerWords(message) : message;
}

/** The refusals of a press that came too late, which saves nothing and whose sentence says itself what did not happen (docs/design/design-v1-one-roll-once.md 6). */
const SAVES_NOTHING: ReadonlySet<string> = new Set([...Object.values(PRESS_CHANGED), REVEAL_CHANGED, ALREADY_APPLIED, ROLL_TOO_OLD, "nothing to publish"]);

/**
 * The toast for a refused op. A quota refusal says itself what is full,
 * the room or one scene (shared/limits.ts), so it is shown as it is: a
 * scene at one of its caps is not a full room.
 */
export function refusalText(code: RefusalCode, message: string): string {
  const detail = tapRefusalWords(message).trim().replace(/\.$/, "");
  const sentence = detail ? `${capitalized(detail)}.` : "";
  if (SAVES_NOTHING.has(message)) return sentence;
  switch (code) {
    case "quota":
      return sentence ? `Not saved. ${sentence}` : "Not saved.";
    case "forbidden":
      return sentence || "You are not allowed to do that.";
    default:
      return sentence ? `Not saved. ${sentence}` : "Not saved.";
  }
}

/** A refusal as its op's sender hears it. */
function refusalOf(r: Reject): OpRefusal {
  return { code: r.code, message: r.message, text: refusalText(r.code, r.message), ...(r.ids ? { ids: r.ids } : {}) };
}

/**
 * The toast that answers an undo or redo (design 7.7). Undo always says
 * what it took back, because the last change may be one the person forgot,
 * and a refusal reads as its own sentence: "Not saved." would be wrong,
 * since nothing was being saved.
 */
export function undoAnswer(t: "undo" | "redo", answer: { what: string | undefined } | { refused: string }, scope: "play" | "setup" = "play"): { text: string; tone: Toast["tone"] } {
  if ("what" in answer) {
    const verb = t === "undo" ? "Undid" : "Redid";
    return { text: answer.what ? endSentence(`${verb}${scope === "setup" ? " setup:" : ""} ${answer.what}`) : `${verb} your last ${t === "undo" ? "change" : "undone change"}.`, tone: "info" };
  }
  const text = refusalSentence(answer.refused);
  if (!text) return { text: `Could not ${t}.`, tone: "error" };
  return { text, tone: /^nothing to /i.test(text) ? "info" : "error" };
}

/** The entity keys an op names, for the `busy` spinners of ops that wait. */
function readKeys(op: ClientOp, state: RoomState): string[] {
  const r = opReads(op, state);
  return "never" in r ? [] : r.keys.map((k) => k.key);
}

/**
 * Whether an op that can change the turn waits for its answer
 * (shared/reads.ts holdsTurn). It is read from the ops still pending, never
 * kept, so an ack, a refusal and a snapshot that settles a lost ack each
 * end it as they take the op off the list. Meanwhile the turn controls and
 * every action that sends a turn's record show busy and send nothing: the
 * record on screen may be the turn the op ends.
 */
export function turnPending(s: { pending?: readonly { op: ClientOp }[]; confirmed?: ProjectedState | null }): boolean {
  const room = s.confirmed ?? {};
  return s.pending?.some((p) => holdsTurn(p.op, room)) ?? false;
}

/** A fight's rows as an action that adds creatures to it reads them: who has a row. */
/** A row a start or add still on its way names no `hidden` when it leaves it to the token. */
export type FightRow = Pick<InitEntry, "id" | "tokenId" | "characterId"> & Partial<Pick<InitEntry, "hidden">>;
export type FightRows = { readonly entries: readonly FightRow[] };

/**
 * The fight the room holds once the ops still pending land, for an action
 * that adds creatures to it: the view's fight with the pending starts,
 * adds and ends run over it in order. A start or an end shows only once
 * the server takes it (holdsTurn), so an action that read the view alone
 * would send a second start or an add behind an end, which the server
 * refuses, and leave its creatures out. Null with no fight on or on its
 * way.
 */
export function fightAhead(s: { view?: { readonly encounter?: FightRows | null } | null; pending?: readonly { op: ClientOp }[] }): FightRows | null {
  const shown = s.view?.encounter ?? null;
  let rows: readonly FightRow[] | null = shown?.entries ?? null;
  let changed = false;
  // The ids of `rows`, so an add the view already shows, predicted onto the shown fight, counts once. That fight's rows
  // can also hold an add predicted past an end and a start still waiting, which belongs to the new fight.
  let ids: Set<string> | null = null;
  for (const { op } of s.pending ?? []) {
    // A second start would be refused, since the first makes the fight, and an add with no fight before it too.
    if (op.t === "encounter.start" && rows === null) {
      rows = op.entries;
      ids = null;
      changed = true;
    } else if (op.t === "encounter.add" && rows !== null) {
      const seen = (ids ??= new Set(rows.map((e) => e.id)));
      const more = op.entries.filter((e) => !seen.has(e.id));
      for (const e of more) seen.add(e.id);
      if (more.length > 0) {
        rows = [...rows, ...more];
        changed = true;
      }
    } else if (op.t === "encounter.end") {
      rows = null;
      ids = null;
      changed = true;
    }
  }
  if (!changed) return shown;
  return rows === null ? null : { entries: rows };
}

/**
 * The predicted op's log lines as the viewer's projection keeps them, by
 * the projection's own rules (shared/project.ts projectLogEntry): a player
 * keeps its shared lines and their own copies, without part readers, the
 * parts they could not read or the DM line a copy names, and with what
 * they may read of each event, such as HP and a hidden roll's mark, and
 * the DM keeps every line but the copies. No area reminder is shown ahead:
 * whether one reaches this viewer rests on the turn's record of who read
 * what (shared/reducer/reminded.ts), which only the server holds, so the
 * confirmed log brings it.
 */
export function predictedLines(state: RoomState, viewer: Viewer, seq: number, sceneId: string | null): RoomState {
  const prefix = `${seq}:`;
  if (!state.log.some((e) => e.id.startsWith(prefix))) return state;
  const log: LogEntry[] = [];
  for (const entry of state.log) {
    if (!entry.id.startsWith(prefix)) log.push(entry);
    else {
      const kept = keptLine(state, entry, viewer, sceneId);
      if (kept) log.push(kept);
    }
  }
  return { ...state, log };
}

function keptLine(state: RoomState, entry: LogEntry, viewer: Viewer, sceneId: string | null): LogEntry | null {
  if (entry.data?.type === "area") return null;
  return projectLogEntry(state, entry, viewer, { sceneId });
}

/**
 * Replays pending ops on top of `confirmed` (design 7.4). An op is replayed
 * only when the view holds everything it reads. An op whose target is gone,
 * or that the reducer refuses for any reason, is skipped: the server's
 * answer settles it either way.
 */
export function replayPending(input: {
  confirmed: ProjectedState;
  seq: number;
  pending: readonly PendingOp[];
  viewer: Viewer | null;
  sceneId: string | null;
}): { state: RoomState; waiting: string[] } {
  let state = input.confirmed as unknown as RoomState;
  const waiting: string[] = [];
  const viewer = input.viewer;
  input.pending.flatMap((p) => (p.over ? [p, { ...p, op: p.over }] : [p])).forEach((p, i) => {
    let predicted = false;
    if (viewer) {
      try {
        if (satisfies(reads(p.op, state), state as unknown as ProjectedState, viewer, { sceneId: input.sceneId })) {
          predicted = true;
          const seq = input.seq + 1 + i;
          const op = p.op.t === "token.create" ? { ...p.op, token: placedToken(state, p.op.token) } : p.op;
          const result = applyOp(state, op, viewer, { seq, at: new Date(p.at).toISOString() });
          if (result.ok) state = predictedLines(result.state, viewer, seq, input.sceneId);
        }
      } catch {
        // A projection can lack fields the reducer assumes. Not predicting is always safe.
        predicted = false;
      }
    }
    if (!predicted) {
      try {
        waiting.push(...readKeys(p.op, state));
      } catch {
        // Nothing to mark.
      }
    }
  });
  return { state, waiting };
}

const EMPTY_BUSY: Readonly<Record<string, true>> = Object.freeze({});

/** The panel a page that reloaded had open, by its id of today, or null where this role is not offered it. A player's Time and Sound had their reason as they opened. */
function panelKept(asked: string, role: "dm" | "player"): string | null {
  const panel = panelById(canonicalPanelId(asked));
  return panel && panelOffered(panel, role, false, { clock: true, sound: true }) ? panel.id : null;
}

export function createRoomStore(options: RoomStoreOptions): RoomStore {
  const clock = options.clock ?? realClock;
  const random = options.random ?? Math.random;
  const clientId = options.clientId ?? uuidv7();

  /**
   * Merges one server time, read as it arrives, into the offset
   * (RoomView.serverOffset). The network only delays a reading, so the
   * highest is the best, and one sent late never lowers it. While this
   * page's monotonic clock stands still, as it can through a sleep, the true
   * offset grows, and the first reading after it takes over (D-261031-181).
   */
  const withServerReading = (offset: number | undefined, at: unknown): number | undefined => {
    const stamped = typeof at === "string" ? Date.parse(at) : Number.NaN;
    return Number.isFinite(stamped) ? Math.max(offset ?? -Infinity, stamped - clock.elapsed()) : offset;
  };

  const initialLocal: LocalUi = options.place ? openingLocal(options.place, (id) => panelKept(id, options.you?.role ?? "player")) : INITIAL_LOCAL;
  const store = createStore<RoomStoreState>()(() => ({
    roomId: options.roomId,
    you: options.you,
    view: null,
    floorView: null,
    sceneId: null,
    projectedSceneId: null,
    connection: "connecting",
    online: [],
    accessVersion: 0,
    joinRequestsVersion: 0,
    snapshots: 0,
    ephemeral: EMPTY_EPHEMERAL,
    ephemeralFloors: NO_FLOOR_EPHEMERAL,
    busy: EMPTY_BUSY,
    toasts: [],
    ended: null,
    local: initialLocal,
    confirmed: null,
    confirmedReady: false,
    seq: 0,
    pending: [],
    idsSettling: 0,
    renamedIds: new Map(),
    viewingAs: false,
    reloadHeld: null,
    updateWaiting: false,
    refused: [],
    trapped: [],
    sceneLoad: SCENE_LOAD_IDLE,
    history: EMPTY_HISTORY,
  }));

  /** The forms and uploads that hold this page's own reload now (RoomUi.holdReload). */
  const reloadHolds = new Map<symbol, ReloadHold>();
  const corrections = new CorrectionAnnouncements();
  let nextN = 1;
  let terminal = 0;
  let outbox: Outbox | null = null;
  /** A snapshot is applied on the current socket, so ops may go out. */
  let ready = false;
  /** When each op went out on the current socket. Kept out of the store, so sending causes no render. */
  const sentAt = new Map<number, number>();
  /**
   * The `refusals` that came ahead of the next snapshot, by `n`, which it
   * settles (protocol.ts). Each is this page's own and final, as no `n` is
   * settled twice, so one that came for a hello the socket lost still holds.
   */
  let keptRefusals = new Map<number, Reject>();
  let retryAttempt = 0;
  const retryTimer = new Timer(clock);
  const answerTimer = new Timer(clock);
  const sweepTimer = new Timer(clock);
  let toastSeq = 0;
  /**
   * The newest op the server took of each recent undo group, so a no to the
   * forget question can take back the part of a gesture that went before
   * the asked op: a stroke sends as it goes, so its first ops may fit
   * (`answerForget`). A gesture known whole asks first (builder/ask.ts), so
   * none of it is taken before the question.
   */
  const takenInGroup = new Map<string, number>();
  /** The groups with a part recorded in Setup history whose SETUP_SAVED is still to come (savedNow), and the newest groups that had theirs. */
  const savedOwed = new Set<string>();
  const savedSaid = new Set<string>();
  /** What cancels each builder gesture waiting on its asks, oldest first (holdBuild). Since when one has waited is the state's `buildHeldSince`. */
  const held: (() => void)[] = [];
  const holdEnded = () => {
    const since = get().buildHeldSince;
    if (held.length > 0 || since === undefined) return;
    // Clearing the hold's start redraws the toast layer, which arms the timers it held back (toastsLeft).
    store.setState({ toasts: waitedToasts(get().toasts, since, Date.now()), buildHeldSince: undefined });
  };
  let disposed = false;

  const get = () => store.getState();

  /** Ops written to a socket at least once, so a reconnect tells an uncertain send from one never sent (ids.ts sentIdDead). */
  const wrote = new WeakSet<PendingOp>();
  /**
   * Creates whose answer a reconnect lost while its watermark covers them
   * (docs/design/design-v1-player-limits.md 3.4): the room's record of this
   * member's ids says whether each landed. Out of `pending`, since the
   * server settled their numbers, and told nothing until that answer.
   */
  let settling: { p: PendingOp; since: number }[] = [];
  /** Publishes how many creates settle (RoomStoreState.idsSettling), after each change to the list. */
  const publishSettling = (): void => {
    if (get().idsSettling !== settling.length) store.setState({ idsSettling: settling.length });
  };
  /** The `ids` asks still unanswered, by `k`. */
  const idsAsked = new Set<number>();
  let ownK = OWN_K;
  const idsTimer = new Timer(clock);
  const clockTimer = new Timer(clock);
  /** The MiB the DM's over-limit notice last said on this page, or null while the room is under its far line. */
  let overShown: number | null = null;

  const serverNow = () => {
    const offset = get().serverOffset;
    return offset === undefined ? clock.now() : clock.elapsed() + offset;
  };

  /** The id key the latest snapshot brought (shared/ids.ts), which new ids are sealed under, or null before one brings it. Only the latest is kept. */
  let idKey: IdKey | null = null;
  /** Tests only (RoomStoreOptions.newIdCheck): each id `newId` made, and those an op has brought already. */
  const newIdCheck = options.newIdCheck ?? defaultNewIdCheck();
  const made = newIdCheck ? new Set<string>() : null;
  const introduced = new Set<string>();
  const newId = (): string => {
    // The room's reckoning holds fractions of a millisecond from the monotonic clock, and an id the whole one under it.
    const at = Math.floor(serverNow());
    const id = idKey === null ? uuidv7(at) : sealedId(idKey, at);
    made?.add(id);
    return id;
  };

  const retainedNotices = new Map<string, string>();
  const historyRefusals = new Map<string, { head: string; toast: number | null }>();
  const history = new HistoryController({
    context: () => ({ seq: get().seq, terminal, issued: nextN - 1, enabled: ready && get().connection === "open" && !get().ended, live: get().connection === "open" && !get().ended, dm: get().you?.role === "dm" }),
    send: (command, opts) => room.dispatch(command, opts),
    changed: (value) => {
      store.setState({ history: value });
      if (!value.summary || get().you?.role !== "dm") return;
      for (const scope of ["play", "setup"] as const) for (const direction of ["undo", "redo"] as const) {
        const head = value.summary[scope]?.[direction].head;
        const key = `${scope}:${direction}`;
        const signature = JSON.stringify(head ?? null);
        if (head?.retained) {
          const action = { label: "Review step", run: () => ui.openHistory?.({ scope, direction }) };
          const refusal = historyRefusals.get(key);
          if (refusal?.head === head.id) {
            const toasts = get().toasts;
            if (refusal.toast === null) {
              // A quiet caller has no terminal toast to enrich. The retained
              // step still needs its blocker and Review action, once per refusal.
              const text = blockerText(head.retained);
              const id = ++toastSeq;
              historyRefusals.set(key, { head: head.id, toast: id });
              store.setState({ toasts: withToast(toasts.filter((toast) => toast.text !== text), { id, text, tone: "info", action }) });
            } else if (toasts.some((toast) => toast.id === refusal.toast && !toast.action)) {
              store.setState({ toasts: toasts.map((toast) => toast.id === refusal.toast ? { ...toast, action } : toast) });
            }
            retainedNotices.set(key, signature);
            continue;
          }
          // A summary can precede its refusal. Let that command's answer supply the one announcement.
          if (get().pending.some(({ op }) => op.t === direction && op.head === head.id && (op.scope ?? "play") === scope)) continue;
        }
        if (retainedNotices.get(key) === signature) continue;
        retainedNotices.set(key, signature);
        if (head?.retained) pushToast(blockerText(head.retained), "info", undefined, { label: "Review step", run: () => ui.openHistory?.({ scope, direction }) });
      }
    },
    notify: (text) => pushToast(text, "info"),
  }, clock);

  /**
   * Rebuilds the view from `confirmed` and `pending`, sharing every entity
   * that did not change. Prediction reads the scene projected, never the
   * floor shown, so a switch of floors never un-predicts an op pending on
   * another floor (docs/design/design-v1-floors.md 10, FLR32-OPUS-04).
   */
  function derive(next: Pick<RoomStoreState, "confirmed" | "seq" | "pending" | "you" | "projectedSceneId">): Pick<RoomStoreState, "view" | "busy"> {
    const prev = get();
    if (!next.confirmed) return { view: null, busy: EMPTY_BUSY };
    let state = next.confirmed as unknown as RoomState;
    let busy: Readonly<Record<string, true>> = EMPTY_BUSY;
    if (next.pending.length > 0) {
      const replay = replayPending({
        confirmed: next.confirmed,
        seq: next.seq,
        pending: next.pending,
        viewer: next.you,
        sceneId: next.projectedSceneId,
      });
      state = replay.state;
      if (replay.waiting.length > 0) busy = shareRecord(prev.busy, Object.fromEntries(replay.waiting.map((k) => [k, true as const])));
    }
    return { view: shareState(prev.view, inIdOrder(state, next.confirmed as unknown as RoomState)), busy };
  }

  /** A player's pick of floor, or a Look here's (follow.ts FloorPick). A DM's pick is the floor shown itself. */
  let pick: FloorPick | null = options.place?.pick ?? null;
  /** A table display's store: its snapshot's `you.role`, or the `display` option. Its rules are a player's, and it follows the party's floors. */
  let display = options.display === true;
  /** A display in Follow the DM (followDm), and the floor of the DM's latest view. */
  let followingDm = false;
  let dmViewFloor: SceneId | null = null;
  /** A DM's switch to another scene, whose floor shows once that scene's snapshot lands (wantFloor). */
  let wanted: Wanted | null = null;
  /** Where the page before was, until the first snapshot has said what of it stands. */
  let opening = options.place ?? null;
  // The floor by its name also where it is the main one: without it `to` is lost, and a display would follow a DM whom the app took down to a hidden creature.
  if (opening?.scene) wanted = { floor: opening.map?.floor ?? opening.scene, ...(opening.map?.alone ? {} : { to: "floor" }) };

  /**
   * The floor shown after a change and everything that reads it
   * (docs/design/design-v1-floors.md 7.3): the floor by the role's rule
   * (features/floors/follow.ts), the board's cut of the view, the floor's
   * own ephemeral events, and the switch for the polite status. `shown` is
   * the floor shown before, or the one the change asks for. `press` is there
   * where a press of this device's asked for it, with what it was for.
   */
  function floorState(next: { view: RoomStoreState["view"]; before: RoomStoreState["view"]; you: You | null; anchor: SceneId | null; shown: SceneId | null; press?: Press; selected: readonly string[]; floors: FloorEphemeral }): Pick<RoomStoreState, "sceneId" | "floorView" | "floorFollow" | "floorShift" | "opened" | "ephemeral" | "ephemeralFloors"> {
    const s = get();
    const out = nextFloor({
      role: next.you?.role ?? "player",
      display,
      memberId: next.you?.memberId ?? "",
      view: next.view,
      before: next.before,
      anchor: next.anchor,
      shown: next.shown,
      pick,
      selected: next.selected,
      dmFloor: followingDm ? dmViewFloor : null,
      followsTurn: next.you?.role === "dm" && followsTurn(),
    });
    pick = out.pick;
    const held = new Set(heldHere(next.view, next.anchor).map((f) => f.id));
    // Nothing of a floor this device no longer holds stays to draw.
    const floors = keepFloors(next.floors, (id) => held.has(id));
    // One change can take away the floor a DM looks at and pass the turn to a creature on another. Landing anywhere but on the main floor is a switch then too, and not the loss of the floor alone.
    const taken = next.you?.role === "dm" && next.anchor === s.projectedSceneId && out.sceneId !== next.anchor;
    const within = s.sceneId !== null && out.sceneId !== null && s.sceneId !== out.sceneId && (held.has(s.sceneId) || taken);
    const aim = next.press?.to ? { to: next.press.to } : {};
    const shift = within ? { n: (s.floorShift?.n ?? 0) + 1, tokenId: out.movedBy, byItself: out.sceneId !== next.shown, ...aim } : s.floorShift;
    const opened = within || s.sceneId === out.sceneId ? s.opened : next.press && out.sceneId !== null ? { sceneId: out.sceneId, ...aim } : null;
    const follow = out.follow === null ? null : s.floorFollow && s.floorFollow.sceneId === out.follow.sceneId && s.floorFollow.tokenId === out.follow.tokenId ? s.floorFollow : out.follow;
    return {
      sceneId: out.sceneId,
      floorView: floorViewOf(next.view, out.sceneId, s.floorView),
      floorFollow: follow,
      floorShift: shift,
      opened,
      ephemeral: floorEph(floors, out.sceneId),
      ephemeralFloors: floors,
    };
  }

  /** The floor state again over the view as it stands, after a pick, the selection, or an event that names a floor. */
  function refloor(over: { shown?: SceneId | null; press?: Press; floors?: FloorEphemeral; extra?: Partial<RoomStoreState> } = {}): void {
    const s = get();
    const local = over.extra?.local ?? s.local;
    const next = floorState({
      view: s.view,
      before: s.view,
      you: s.you,
      anchor: s.projectedSceneId,
      shown: over.shown !== undefined ? over.shown : s.sceneId,
      press: over.press,
      selected: local.selectedIds,
      floors: over.floors ?? s.ephemeralFloors,
    });
    const changed = (Object.keys(next) as (keyof typeof next)[]).some((k) => next[k] !== s[k]);
    if (changed || over.extra) store.setState({ ...over.extra, ...next });
    armSweep();
  }

  /** Puts TAKEN_BACK in the place of each op that is not out on this socket and was taken back, or whose sender no longer stands by it. */
  function emptyTakenBack(): void {
    const { pending } = get();
    const unsent = (p: PendingOp) => p.op !== TAKEN_BACK && !sentAt.has(p.n) && (p.takenBack === true || p.stands?.() === false);
    if (pending.some(unsent)) commit({ pending: pending.map((p) => (unsent(p) ? emptied(p) : p)) });
  }
  const emptied = ({ n, at }: PendingOp): PendingOp => ({ n, op: TAKEN_BACK, at, quiet: true, takenBack: true });

  /** One store update with a fresh view. */
  /**
   * Tells each settled op's sender what became of it (OpAnswer), after the
   * store holds the settled state, so a sender that reads the view sees it.
   * Each op is told once: it has left `pending` by then.
   */
  function tell(ops: readonly PendingOp[], answer: (p: PendingOp) => OpAnswer, refusal?: (p: PendingOp) => OpRefusal | undefined, unknown?: UnknownCause, taken?: ReadonlyMap<number, TakenHow>): void {
    for (const p of ops) {
      const a = answer(p);
      if (a === "unknown" && unknown) p.onAnswer?.(a, undefined, unknown);
      else if (a === "taken" && taken?.has(p.n)) p.onAnswer?.(a, undefined, undefined, taken.get(p.n));
      else p.onAnswer?.(a, refusal?.(p));
    }
  }

  /**
   * What this device says of its own ops the server refused, in an `ev` or
   * in the `refusals` ahead of a snapshot: a toast in the refusal's words,
   * an Undo or Redo's answer, or the builder ops the forget question asks
   * about, which it returns. A quiet op, or one no longer pending, says
   * nothing.
   */
  function refusalNotices(rejects: readonly Reject[], pending: readonly PendingOp[], from: readonly Toast[]): { toasts: readonly Toast[]; asks: ForgetAskOp[] } {
    let toasts = from;
    const asks: ForgetAskOp[] = [];
    // A second undo answer reads as the first, so it replaces the first as a new toast and each press visibly lands.
    const renew = (text: string, tone: Toast["tone"]) => {
      toasts = withToast(toasts.filter((t) => t.text !== text), { id: ++toastSeq, text, tone });
      return toastSeq;
    };
    for (const r of rejects) {
      const sent = pending.find((p) => p.n === r.n);
      const op = sent?.op;
      const historyKey = (op?.t === "undo" || op?.t === "redo") && op.head ? `${op.scope ?? "play"}:${op.t}` : null;
      if (historyKey && op && "head" in op && op.head) historyRefusals.set(historyKey, { head: op.head, toast: null });
      if (!op || sent.quiet) continue;
      if (r.code === "forget" && (op.t === "undo" || op.t === "redo") && "head" in op && typeof op.head === "string") {
        // The undo toast's confirm (docs/design/design-v1-map-discovery.md 5.3): a yes names the refused step's n, which the server checks still heads the stack.
        const expected = op.head;
        const scope = "scope" in op ? op.scope as "play" | "setup" | undefined : undefined;
        // Pressed while a builder gesture waits on its asks, it does nothing and the toast stays, as the store would refuse its step (`overtakes`).
        const action = { label: op.t === "undo" ? "Forget and undo" : "Forget and redo", run: () => { room.activateHistory(op.t, { expected, scope, forget: r.n, ...(op.t === "undo" && op.of !== undefined ? { of: op.of } : {}) }); }, ready: () => held.length === 0 && get().connection === "open" && !get().history?.pending };
        toasts = withToast(toasts.filter((t) => t.text !== FORGET_ASK), { id: ++toastSeq, text: FORGET_ASK, tone: "info", action });
        continue;
      }
      if (r.code === "forget") {
        const group = sent.group !== undefined ? { group: sent.group, ...(sent.groupScope ? { groupScope: sent.groupScope } : {}) } : {};
        // A gesture's ask stands for the ops it holds, which the question asks about and its yes sends.
        if (op.t === "build.ask") for (const held of sent.holds?.() ?? []) asks.push({ n: r.n, op: held, ...group });
        else asks.push({ n: r.n, op, ...group });
        continue;
      }
      // An ask refused for any other reason says nothing: the gesture's own ops, refused the same, say it.
      if (op.t === "build.ask") continue;
      if (op.t === "undo" || op.t === "redo") {
        const answer = undoAnswer(op.t, { refused: r.message });
        const toast = renew(answer.text, answer.tone);
        if (historyKey && op.head) historyRefusals.set(historyKey, { head: op.head, toast });
        continue;
      }
      if (isRace(r.code)) continue;
      const text = refusalText(r.code, r.message);
      if (!toasts.some((t) => t.text === text)) toasts = withToast(toasts, { id: ++toastSeq, text, tone: "error" });
    }
    return { toasts, asks };
  }

  /**
   * The forget question once its Go ahead's ops are settled by something
   * other than their answers (RoomView.forgetAsk): a snapshot that covers
   * them or their expiry. It closes, as an answer closes it, so Cancel and
   * Close never stay dead, and says the outcome is not known when any of
   * them was settled with its answer lost. While it waits on any, it only
   * marks a lost answer, so the close says so whenever it comes.
   */
  function askSettled(lost: readonly PendingOp[], pending: readonly PendingOp[]): Pick<RoomStoreState, "forgetAsk"> | Record<string, never> {
    const ask = get().forgetAsk;
    const sending = ask?.sending;
    if (!ask || !sending) return {};
    const unsure = ask.unsure === true || sending.some((n) => lost.some((p) => p.n === n));
    if (sending.some((n) => pending.some((p) => p.n === n))) return unsure && !ask.unsure ? { forgetAsk: { ...ask, unsure: true } } : {};
    if (unsure) pushToast(FORGET_UNSURE, "info");
    return { forgetAsk: null };
  }

  /**
   * One store update with a fresh view, and the floor shown after it. A
   * patch's `sceneId` is the floor it asks to show, which the role's rule
   * may overrule (follow.ts), and its `ephemeralFloors` replace every
   * floor's events. `press` is what a press asked for that floor for, and
   * `settle` what the floor shown decides, in the same change.
   */
  function commit(patch: Partial<RoomStoreState>, press?: Press, settle?: (now: RoomNow) => Partial<RoomStoreState>): void {
    const s = get();
    const next = {
      confirmed: patch.confirmed !== undefined ? patch.confirmed : s.confirmed,
      seq: patch.seq ?? s.seq,
      pending: patch.pending ?? s.pending,
      you: patch.you !== undefined ? patch.you : s.you,
      projectedSceneId: patch.projectedSceneId !== undefined ? patch.projectedSceneId : s.projectedSceneId,
    };
    const derived = derive(next);
    const floor = floorState({
      view: derived.view,
      before: s.view,
      you: next.you,
      anchor: next.projectedSceneId,
      shown: patch.sceneId !== undefined ? patch.sceneId : s.sceneId,
      press,
      selected: (patch.local ?? s.local).selectedIds,
      floors: patch.ephemeralFloors ?? s.ephemeralFloors,
    });
    const settled = settle?.({ you: next.you, view: derived.view, sceneId: floor.sceneId, projectedSceneId: next.projectedSceneId });
    store.setState({ ...patch, projectedSceneId: next.projectedSceneId, ...derived, ...floor, ...settled });
    history.refresh();
  }

  /** Every floor's events, and the floor shown's as `ephemeral`. */
  function setEphemeral(floors: FloorEphemeral, extra: Partial<RoomStoreState> = {}): void {
    const s = get();
    const ephemeral = floorEph(floors, s.sceneId);
    if (floors !== s.ephemeralFloors || ephemeral !== s.ephemeral) store.setState({ ...extra, ephemeralFloors: floors, ephemeral });
    else if (Object.keys(extra).length > 0) store.setState(extra);
    armSweep();
  }

  function armSweep(): void {
    if (disposed) return;
    const due = nextFloorExpiry(get().ephemeralFloors);
    if (due === null) {
      sweepTimer.clear();
      return;
    }
    if (sweepTimer.pending && sweepTimer.due === due) return;
    sweepTimer.set(Math.max(0, due - clock.now()), () => {
      const now = clock.now();
      setEphemeral(onEveryFloor(get().ephemeralFloors, (eph) => sweepEph(eph, now)));
    });
  }

  function pushToast(text: string, tone: Toast["tone"] = "error", die?: ToastDie, action?: ToastAction | ToastSends, logged: boolean | string = false, quiet = false): void {
    const toasts = get().toasts;
    // A toast whose buttons send stands for its own roll, so a second roll that reads the same still brings its Apply to chips.
    const sends = action !== undefined && "buttons" in action && action.buttons.length > 0;
    const of = action !== undefined && "run" in action ? action.of : undefined;
    if (!sends && toasts.some((t) => t.text === text && t.action?.of === of)) return;
    const buttons = action === undefined ? {} : "buttons" in action ? (action.buttons.length > 0 ? { actions: action.buttons, actionsLabel: action.label } : {}) : { action };
    store.setState({ toasts: withToast(toasts, { id: ++toastSeq, text, tone, ...(die ? { die } : {}), ...buttons, ...(logged ? { logged: true as const } : {}), ...(typeof logged === "string" ? { line: logged } : {}), ...(quiet ? { quiet: true as const } : {}) }) });
  }

  // ------------------------------------------------------------ sending

  /**
   * Whether a group owed its SETUP_SAVED has it now, none of its ops being
   * in `left`. A dungeon's ops are answered in many frames and stand as one
   * step in Setup history, so the DM hears of it once, at the end.
   */
  function savedNow(left: readonly PendingOp[]): boolean {
    const done = [...savedOwed].filter((group) => !left.some((p) => p.group === group));
    for (const group of done) savedHeard(group);
    return done.length > 0;
  }

  /** A later part of `group`, such as a dungeon's key page, says nothing of its own. */
  function savedHeard(group: string): void {
    savedOwed.delete(group);
    savedSaid.add(group);
    if (savedSaid.size > 32) savedSaid.delete(savedSaid.values().next().value!);
  }

  /** Sends every op not yet sent on this socket, oldest first, and stops at the first that cannot go, or that waits on the server's time. */
  function flush(): void {
    if (!ready || !outbox || retryTimer.pending || disposed) return;
    emptyTakenBack();
    const now = clock.now();
    for (const p of get().pending) {
      if (p.waitClock) break;
      if (sentAt.has(p.n)) continue;
      const op = p.takenBack ? NO_OP : p.op;
      if (!outbox.send(p.group === undefined ? { t: "op", n: p.n, op } : { t: "op", n: p.n, op, g: p.group, ...(p.groupScope ? { groupScope: p.groupScope } : {}) })) break;
      sentAt.set(p.n, now);
      wrote.add(p);
    }
    armAnswerTimer();
  }

  // ------------------------------------------------------------ ids (docs/design/design-v1-player-limits.md 3.4)

  /**
   * Fresh ids for what `pick` names of each op in `list`, renamed in every
   * op of it, for `commit` to take as it is, with `told` telling each such
   * op's sender and moving the selection, to call after it. An op whose own ids change is a
   * new send: the copy that went out under the old ones, if any, can never
   * be taken (ids.ts sentIdDead), so it is no longer one this page wrote.
   * An op that only names them, as a move of a token made offline, keeps
   * what it was.
   */
  function reminted(list: readonly PendingOp[], pick: (p: PendingOp) => readonly string[]): { list: readonly PendingOp[]; ids: Pick<RoomStoreState, "renamedIds">; told: () => void } {
    const now = serverNow();
    const renames = new Map<string, string>();
    const owners: { onRemint: OnRemint; ids: ReadonlyMap<string, string> }[] = [];
    const own = new Set<PendingOp>();
    for (const p of list) {
      const ids = pick(p);
      if (ids.length === 0) continue;
      const fresh = freshIds(ids, now, idKey);
      for (const [from, to] of fresh) renames.set(from, to);
      own.add(p);
      if (p.onRemint) owners.push({ onRemint: p.onRemint, ids: fresh });
    }
    if (renames.size === 0) return { list, ids: withRenames(renames), told: () => {} };
    const out = list.map((p) => {
      const op = renamedOp(p.op, renames);
      const over = p.over && renamedOp(p.over, renames);
      if (op === p.op && over === p.over) return p;
      const next: PendingOp = { ...p, op, ...(over ? { over } : {}) };
      if (wrote.has(p) && !own.has(p)) wrote.add(next);
      return next;
    });
    const told = () => {
      const local = get().local;
      const selectedIds = renamed(local.selectedIds, renames);
      const selectedId = local.selectedId === null ? null : (renames.get(local.selectedId) ?? local.selectedId);
      if (selectedIds !== local.selectedIds || selectedId !== local.selectedId) setLocal({ ...local, selectedId, selectedIds });
      outbox?.reminted?.(renames);
      for (const o of owners) o.onRemint(o.ids);
    };
    return { list: out, ids: withRenames(renames), told };
  }

  /** The ids this page's things have by now (RoomView `renamedIds`), with `renames` in it. */
  function withRenames(renames: ReadonlyMap<string, string>): Pick<RoomStoreState, "renamedIds"> {
    const { renamedIds } = get();
    return { renamedIds: renames.size === 0 ? renamedIds : new Map([...[...renamedIds].map(([from, to]) => [from, renames.get(to) ?? to] as const), ...renames]) };
  }

  /** `p` as it goes again at the end of the queue. Its sender still knows it by its first number (takeBack, showOver). */
  const renumbered = (p: PendingOp): PendingOp => ({ ...p, n: nextN++, first: p.first ?? p.n });
  const isOp = (p: PendingOp, n: number): boolean => (p.first ?? p.n) === n && !p.takenBack;

  /** `p` once it no longer waits on the server's time, and with no ids named for its retry. */
  function unwaited(p: PendingOp): PendingOp {
    if (!p.waitClock) return p;
    const { waitClock: _waited, named: _named, ...rest } = p;
    return rest;
  }

  /**
   * `op` with the renamed ids swapped, and its sync record's entries for a
   * renamed roll or class resource moved to the new id's hash
   * (shared/rules/pcSync.ts rekeySync), which no plain rename reaches.
   */
  function renamedOp(op: ClientOp, renames: ReadonlyMap<string, string>): ClientOp {
    const next = renamed(op, renames);
    if (next === op || next.t !== "character.update" || !next.patch.ddbSync) return next;
    const ddbSync = rekeySync(next.patch.ddbSync, renames);
    return ddbSync === next.patch.ddbSync ? next : { ...next, patch: { ...next.patch, ddbSync } };
  }

  /**
   * The ids of an unsent op that go under fresh ids before it leaves
   * (docs/design/design-v1-player-limits.md 3.4), by the fields that hold a
   * new thing's id (shared/newIds.ts newIdsOf): a minted one this page's
   * key cannot read or the room would refuse by its time, at dispatch a
   * version 7 one only, a recorded version 7 one, and a version 7 one in a
   * nested field that the server's own frames (`confirmed`, never the view
   * with pending changes) show the entity lacks. A keys field's id is never
   * judged here: an upsert's key may be an old thing the page does not
   * hold, so only the room's refusal names which are new (retryOf).
   */
  function unsentRemints(op: ClientOp, now: number, atDispatch: boolean, confirmed: RoomState | null): string[] {
    if (atDispatch && idKey === null) return [];
    const n = newIdsOfOp(op);
    const out = atDispatch ? n.minted.filter(isUuidv7) : n.minted.filter((id) => unsentIdStale(id, now, idKey));
    if (idKey !== null) {
      out.push(...n.recorded.filter(isUuidv7));
      for (const at of n.nested) {
        if (!isUuidv7(at.id)) continue;
        if (!nestedIdsIn(at.key, confirmed ? readEntity(confirmed, at.key) : null).has(at.id)) out.push(at.id);
      }
    }
    return [...new Set(out)];
  }

  /** The ids an op's one retry makes again: every minted one, every recorded version 7 one, and those the room's refusal named. */
  function retryRemints(p: PendingOp): string[] {
    const n = newIdsOfOp(p.op);
    const carried = new Set(newIdsIn(p.op));
    return [...new Set([...n.minted, ...n.recorded.filter(isUuidv7), ...(p.named ?? []).filter((id) => carried.has(id))])];
  }

  /**
   * The op again after the room refused its ids for their time, version or
   * key (ids.ts idTimeRefused): once, at the end of the queue, waiting
   * unsent for a reading of the server's time before it takes fresh ids
   * (clockCame), with the ids the refusal named kept until then
   * (retryRemints). Null once its one retry is spent, or for an op with no
   * field of a new thing's id, which is refused as it stands.
   */
  function retryOf(p: PendingOp, named: readonly string[] | undefined): PendingOp | null {
    if (p.retried || newIdsIn(p.op).length === 0) return null;
    return { ...renumbered(p), retried: true, waitClock: true, ...(named && named.length > 0 ? { named } : {}) };
  }

  /** What a refusal of `p` reads as: one for its ids' time, once its retry is spent, in ID_RETRY_FAILED's words. */
  function asTold(p: PendingOp | undefined, r: Reject): Reject {
    return p && idTimeRefused(r) && newIdsIn(p.op).length > 0 ? { ...r, message: ID_RETRY_FAILED } : r;
  }

  /** Asks for a reading of the server's time, for the ops waiting on one. Without an answer they go anyway once CLOCK_WAIT_MS has passed. */
  function askTime(): void {
    if (ready && outbox) outbox.send({ t: "time", k: ++ownK });
    if (!clockTimer.pending) clockTimer.set(CLOCK_WAIT_MS, clockCame);
  }

  /** A reading of the server's time came, or the wait ran out: each op waiting on one takes fresh ids, and the queue goes on. */
  function clockCame(): void {
    clockTimer.clear();
    const s = get();
    if (!s.pending.some((p) => p.waitClock)) return;
    const { list, ids, told } = reminted(s.pending, (p) => (p.waitClock ? retryRemints(p) : []));
    commit({ pending: list.map(unwaited), ...ids });
    told();
    flush();
  }

  /**
   * Asks the room which of the creates still settling it recorded for this
   * member (receiveIds), several frames for many. One that has waited
   * IDS_SETTLE_MS for a final answer is unknown, as every op a reconnect
   * settled was before. Without a socket the next snapshot asks.
   */
  function askIds(): void {
    idsTimer.clear();
    const now = clock.now();
    const gave = settling.filter((x) => now - x.since >= IDS_SETTLE_MS);
    if (gave.length > 0) {
      settling = settling.filter((x) => !gave.includes(x));
      publishSettling();
      tell(gave.map((x) => x.p), () => "unknown", undefined, "snapshot");
    }
    if (settling.length === 0 || !ready || !outbox) return;
    const ids = [...new Set(settling.flatMap((x) => mintedOf(x.p.op)))];
    for (let i = 0; i < ids.length; i += MAX_IDS_ASKED) {
      const k = ++ownK;
      if (outbox.send({ t: "ids", k, ids: ids.slice(i, i + MAX_IDS_ASKED) })) idsAsked.add(k);
    }
    idsTimer.set(IDS_UNANSWERED_MS, askIds);
  }

  function resendAll(): void {
    sentAt.clear();
    flush();
  }

  /** One timer for the oldest unanswered op, so a quiet socket costs nothing. */
  function armAnswerTimer(): void {
    if (!ready || retryTimer.pending || disposed || sentAt.size === 0) {
      answerTimer.clear();
      return;
    }
    let oldest = Number.POSITIVE_INFINITY;
    for (const t of sentAt.values()) oldest = Math.min(oldest, t);
    const due = oldest + OP_ANSWER_MS;
    if (answerTimer.pending && answerTimer.due === due) return;
    answerTimer.set(Math.max(0, due - clock.now()), () => {
      const now = clock.now();
      if ([...sentAt.values()].some((t) => now - t >= OP_ANSWER_MS)) resendAll();
      else armAnswerTimer();
    });
  }

  /**
   * An op as `dispatch` queues it, numbered, or null where it refuses it at
   * input with its toast. Its new things' version 7 ids go under ids sealed
   * now (unsentRemints), and `tells` gets the call that tells its sender,
   * to make once it is queued. `renames` carries the ids made again so far
   * in one `dispatchMany`: each op names them as they are now, so a move
   * queued after its token's create names the create's new id, and each
   * takes in the ids this op makes again.
   */
  function queued(op: ClientOp | HistoryCommand, opts: DispatchOptions | undefined, tells: (() => void)[], renames: Map<string, string>): PendingOp | null {
    // Nothing that could land before a builder gesture waiting on its asks goes, whoever sends it (D-261027-07).
    if (held.length > 0 && overtakes(op)) return null;
    if (opts?.groupScope && (!opts.group || get().you?.role !== "dm")) {
      pushToast("Only a DM can declare a grouped setup change.");
      return null;
    }
    // Hiding or editing the automatic Unconscious makes it an ordinary condition under a fresh id, which the room asks of
    // the device (docs/design/design-v1-player-limits.md 6.1). One rule here covers every control that edits a condition.
    if (op.t === "actor.effect.update" && op.effectId === ZERO_HP_UNCONSCIOUS_ID && op.as === undefined) op = { ...op, as: newId() };
    // Text a person typed or pasted, or a cut of it, may hold half a character, which the text rules refuse because the
    // room's database cannot store it. It goes as U+FFFD instead, so the person never meets that refusal.
    op = wellFormedDeep(op);
    const parsed = op.t === "undo" || op.t === "redo" ? historyCommandSchema.safeParse(op) : clientOpSchema.safeParse(op);
    if (!parsed.success) {
      console.error("raccoon: refusing to send a malformed op", op, parsed.error);
      pushToast("That change could not be sent.");
      return null;
    }
    if (made) checkIntroduced(parsed.data);
    let sent = parsed.data;
    if (sent.t !== "undo" && sent.t !== "redo") {
      // Its sender is told every id this op went under anew: those made again before it in the batch that it names, and its own.
      const used = new Map<string, string>();
      if (renames.size > 0) {
        const named = stringsOf(sent);
        sent = renamedOp(sent, renames);
        for (const [from, to] of renames) if (named.has(from)) used.set(from, to);
      }
      const stale = unsentRemints(sent, serverNow(), true, get().confirmed as unknown as RoomState | null);
      if (stale.length > 0) {
        const fresh = freshIds(stale, serverNow(), idKey);
        sent = renamedOp(sent, fresh);
        for (const [from, to] of fresh) {
          used.set(from, to);
          renames.set(from, to);
        }
      }
      const onRemint = opts?.onRemint;
      if (onRemint && used.size > 0) tells.push(() => onRemint(used));
    }
    const pendingOp: PendingOp = { n: nextN++, op: sent, at: clock.now() };
    if (opts?.group !== undefined) pendingOp.group = opts.group;
    if (opts?.groupScope !== undefined) pendingOp.groupScope = opts.groupScope;
    if (opts?.onAnswer !== undefined) pendingOp.onAnswer = opts.onAnswer;
    if (opts?.quiet === true) pendingOp.quiet = true;
    if (opts?.holds !== undefined) pendingOp.holds = opts.holds;
    if (opts?.onRemint !== undefined) pendingOp.onRemint = opts.onRemint;
    if (opts?.stands !== undefined) pendingOp.stands = opts.stands;
    return pendingOp;
  }

  /**
   * The test hook (RoomStoreOptions.newIdCheck): the first op that brings an
   * id `newId` made must bring it in a field that holds a new thing's id
   * (newIdsIn), a roll tag, a group save's plan or page, or a fog op. That
   * finds a field the table of those fields left out. Later ops name it
   * anywhere, as a move or delete of a token made earlier does. A builder's
   * ask brings none: the room reads its ops and keeps nothing, and the ops
   * the gesture sends after it bring the same ids.
   */
  function checkIntroduced(op: ClientOp | HistoryCommand): void {
    if (op.t === "build.ask") return;
    const carried = [...stringsOf(op)].filter((x) => made!.has(x) && !introduced.has(x));
    if (carried.length === 0) return;
    const fields = new Set([...newIdsIn(op), ...keptIdsOf(op)]);
    for (const id of carried) {
      if (!fields.has(id)) newIdCheck!(`${op.t} first brings ${id}, made by newId, outside a field of a new thing's id`);
      introduced.add(id);
    }
  }

  // ------------------------------------------------------------ the store object

  const setLocal = (local: LocalUi) => {
    const was = get().local;
    if (local === was) return;
    // A player's device follows the creature they select (follow.ts), so a new selection can change the floor shown.
    if (local.selectedIds !== was.selectedIds && get().view !== null) refloor({ extra: { local } });
    else store.setState({ local });
  };

  const panels = panelChanges(() => get().local, setLocal);

  const ui: RoomUi = {
    openHistory: (historyReview) => store.setState({ historyReview }),
    setTool(id, opts) {
      const local = get().local;
      const role = get().you?.role;
      const borrow = opts?.borrow === true;
      if (role && !borrow && !toolShown(id, role)) return;
      if (local.tool === id && (local.toolBorrowed === true) === borrow) return;
      const { toolBorrowed: _was, ...rest } = local;
      store.setState({ local: borrow ? { ...rest, tool: id, toolBorrowed: true } : { ...rest, tool: id } });
    },
    select(tokenId, opts) {
      setLocal(selectToken(get().local, tokenId, opts?.opens === true));
    },
    tap(tokenId, add) {
      setLocal(tapToken(get().local, tokenId, add));
    },
    selectMany(tokenIds) {
      setLocal(addToSelection(get().local, tokenIds));
    },
    bring(tokenId) {
      setLocal(bringToken(get().local, tokenId));
    },
    keepSelected(present) {
      setLocal(keepSelected(get().local, present));
    },
    setMultiSelect(on) {
      setLocal(setMultiSelect(get().local, on));
    },
    doneSelecting() {
      setLocal(doneSelecting(get().local));
    },
    showActions(open) {
      setLocal(showActions(get().local, open));
    },
    openPanel(asked, how, opts) {
      // A stale caller's old id ("time", "sound") opens the panel that took its place, so local state never holds an id the registry lacks.
      const id = canonicalPanelId(asked);
      const role = get().you?.role;
      if (role && opts?.link !== true && !claimShown("panel", id, role)) return;
      panels.change((local) => withPanel(local, id, how, panelById(id)?.narrowOnly === true));
    },
    splitPanels(on, pair) {
      panels.change((local) => (on ? withSplit(local, get().you?.role ?? "player", pair) : withoutBelow(local)));
    },
    swapPanels() {
      setLocal(withSwap(get().local));
    },
    fitSplit(fits) {
      measureSplit(panels.change, get().local, fits);
    },
    showPanelList(open) {
      panels.change((local) => withPanelList(local, open));
    },
    closePanel() {
      panels.change(withoutPanel);
    },
    closeSheets() {
      panels.change(withoutSheets);
    },
    hideSheet(hidden) {
      setLocal(withSheetHidden(get().local, hidden));
    },
    expandSheet(on) {
      setLocal(withSheetExpanded(get().local, on));
    },
    hideSidePanel(hidden) {
      setLocal(withSidePanelHidden(get().local, hidden));
    },
    placeSide(stand) {
      panels.change((local) => withSide(local, stand));
    },
    crossWide(wide) {
      setLocal(crossWide(get().local, wide));
    },
    holdPanels: panels.hold,
    setViewingAs(viewingAs) {
      if (get().viewingAs !== viewingAs) store.setState({ viewingAs });
    },
    holdReload(key, what) {
      if (what === null) reloadHolds.delete(key);
      else reloadHolds.set(key, what);
      const kinds = [...reloadHolds.values()];
      // One that names itself first, since the others can be seen on the page.
      const reloadHeld: ReloadHeld | null = kinds.find((k) => typeof k === "object") ?? (kinds.includes("typed") ? "typed" : kinds.length > 0 ? "upload" : null);
      if (get().reloadHeld !== reloadHeld) store.setState({ reloadHeld });
    },
    reloadHolds() {
      return [...reloadHolds.values()];
    },
    notify(text, tone = "info", die, action, logged, quiet) {
      pushToast(text, tone, die, action, logged, quiet);
    },
    rewordToast(line, text) {
      const toasts = rewordedToasts(get().toasts, line, text);
      if (toasts !== get().toasts) store.setState({ toasts });
    },
    dismissToast(id) {
      const toasts = get().toasts;
      if (toasts.some((t) => t.id === id)) store.setState({ toasts: toasts.filter((t) => t.id !== id) });
    },
    pressToast(id, index) {
      const toast = get().toasts.find((t) => t.id === id);
      const button = toast?.actions?.[index];
      if (!toast || !button || toast.busy !== undefined) return;
      store.setState({ toasts: get().toasts.map((t) => (t.id === id ? { ...t, busy: index } : t)) });
      const settle = (words: string | null) => {
        const toasts = settledToasts(get().toasts, id, words, Date.now());
        if (toasts !== get().toasts) store.setState({ toasts: [...toasts] });
      };
      let sent: PromiseLike<string | null>;
      try {
        sent = button.send();
      } catch {
        settle(SEND_FAILED);
        return;
      }
      Promise.resolve(sent).then(settle, () => settle(SEND_FAILED));
    },
    toastsDrawn(ids) {
      const toasts = drawnToasts(get().toasts, ids, Date.now());
      if (toasts !== get().toasts) store.setState({ toasts: [...toasts] });
    },
    holdToast(id, held) {
      const toasts = heldToasts(get().toasts, id, held, Date.now(), get().buildHeldSince);
      if (toasts !== get().toasts) store.setState({ toasts: [...toasts] });
    },
    dismissXcard(id) {
      if ((get().xcardDismissed ?? 0) < id) store.setState({ xcardDismissed: id });
    },

    followFocus(id) {
      if ((get().followedFocus ?? 0) < id) store.setState({ followedFocus: id });
    },
    answerForget(yes) {
      const ask = get().forgetAsk;
      if (!ask || ask.sending) return;
      // A yes sends again what `dispatch` refuses while a builder gesture waits on its asks (`overtakes`): the question stays for a press once it is answered, as the forget toast's button does (MD4-LK-7).
      if (yes && held.length > 0) return;
      if (!yes) {
        store.setState({ forgetAsk: null });
        // The gesture stays unmade whole: its ops the server took are one undo step, taken back quietly.
        const groups = new Set(ask.asks.flatMap((a) => (a.group !== undefined ? [a.group] : [])));
        for (const group of groups) {
          const n = takenInGroup.get(group);
          // Setup has no origin-matched Undo. Do not guess which current head belongs to this partial gesture.
          if (n !== undefined && ask.asks.some((a) => a.group === group && a.groupScope === "setup")) {
            pushToast("Some setup changes were saved. Undo them in Setup history.", "info");
            continue;
          }
          if (n !== undefined) room.activateHistory("undo", { of: n, quiet: true });
        }
        return;
      }
      const sending: number[] = [];
      for (const { op, group, groupScope } of ask.asks) {
        // A gesture's ask was answered by the question itself: its ops go again with the yes.
        if (op.t === "undo" || op.t === "redo" || op.t === "build.ask") continue;
        const n = room.dispatch({ ...op, forget: true } as ClientOp, group !== undefined ? { group, ...(groupScope ? { groupScope } : {}) } : undefined);
        if (n !== null) sending.push(n);
      }
      store.setState({ forgetAsk: sending.length > 0 ? { asks: ask.asks, sending } : null });
    },
  };

  const room: RoomStore = {
    store,
    clientId,
    ui,

    activateHistory(direction, options) {
      if (held.length > 0 && options?.of === undefined) return false;
      return history.activate(direction, options);
    },

    applyHistory(message, connection) {
      history.receive(message, connection);
    },

    dispatch(op, opts) {
      const tells: (() => void)[] = [];
      const renames = new Map<string, string>();
      const pendingOp = queued(op, opts, tells, renames);
      if (!pendingOp) return null;
      commit({ pending: [...get().pending, pendingOp], ...withRenames(renames) });
      for (const tell of tells) tell();
      flush();
      return pendingOp.n;
    },

    // One commit for all: each commit rebuilds the view over every pending op, so a dungeon's 100 dispatched one at a
    // time cost the square of the count in one task (dungeon generator phase 2, D-261107-263).
    dispatchMany(entries) {
      const added: PendingOp[] = [];
      const tells: (() => void)[] = [];
      const renames = new Map<string, string>();
      const ns = entries.map(({ op, opts }) => {
        const pendingOp = queued(op, opts, tells, renames);
        if (pendingOp) added.push(pendingOp);
        return pendingOp?.n ?? null;
      });
      if (added.length === 0) return ns;
      commit({ pending: [...get().pending, ...added], ...withRenames(renames) });
      for (const tell of tells) tell();
      flush();
      return ns;
    },

    holdBuild(cancel) {
      // Toast times are wall-clock times (toastsDrawn), so the hold's is too.
      // Published, so the toast layer drops the timer it armed before the hold for a toast whose button now waits, and stops its time (toastsLeft).
      if (held.length === 0) store.setState({ buildHeldSince: Date.now() });
      held.push(cancel);
      return () => {
        const at = held.indexOf(cancel);
        if (at < 0) return;
        held.splice(at, 1);
        holdEnded();
      };
    },

    cancelHeld() {
      const cancel = held.pop();
      if (cancel === undefined) return false;
      cancel();
      holdEnded();
      return true;
    },

    recordLocalEph(e) {
      const s = get();
      const you = s.you;
      if (!you || s.sceneId === null) return;
      const floors = offOtherFloors(s.ephemeralFloors, s.sceneId, you.memberId, e);
      setEphemeral(onFloor(floors, s.sceneId, (eph) => applyEph(eph, you.memberId, e, clock.now(), { local: true, role: you.role })));
    },

    showFloor(sceneId, to) {
      const s = get();
      if (!s.view || !s.you || display) return;
      const held = heldHere(s.view, s.projectedSceneId);
      if (s.you.role === "dm") {
        if (sceneId !== null && held.some((f) => f.id === sceneId)) refloor({ shown: sceneId, press: { to } });
        return;
      }
      pick = pickOf(sceneId, s.floorFollow ?? null, held);
      refloor({ shown: pick?.sceneId ?? s.floorFollow?.sceneId ?? s.sceneId });
    },

    wantFloor(want) {
      wanted = want;
    },

    followDm(on) {
      if (followingDm === on) return;
      followingDm = on;
      if (get().view !== null) refloor();
    },

    takeBack(n) {
      const { pending } = get();
      if (!pending.some((p) => isOp(p, n))) return;
      commit({
        pending: pending.map((p) => {
          if (!isOp(p, n)) return p;
          const next: PendingOp = { ...p, takenBack: true };
          if (wrote.has(p)) wrote.add(next);
          return next;
        }),
      });
      emptyTakenBack();
      // It may have held up the ones after it (PendingOp `waitClock`).
      flush();
    },

    showOver(n, op) {
      const { pending } = get();
      if (!pending.some((p) => isOp(p, n) && (p.over ?? null) !== op)) return;
      commit({
        pending: pending.map((p) => {
          if (!isOp(p, n)) return p;
          const { over: _was, ...rest } = p;
          const next: PendingOp = op === null ? rest : { ...rest, over: op };
          if (wrote.has(p)) wrote.add(next);
          return next;
        }),
      });
    },

    setOutbox(next) {
      outbox = next;
    },

    flushOutbox() {
      flush();
    },

    prepareHello() {
      const now = clock.now();
      const pending = get().pending;
      const fresh = pending.filter((p) => now - p.at <= MAX_OP_AGE_MS);
      const lost = pending.filter((p) => !fresh.includes(p));
      if (lost.length > 0) {
        for (const p of lost) sentAt.delete(p.n);
        commit({ pending: fresh, ...askSettled(lost, fresh) });
        tell(lost, () => "unknown", undefined, "expired");
      }
      // A gesture's asks are one edit, since the gesture's ops never left the device (builder/ask.ts).
      const dropped = editsIn(changesIn(lost));
      if (dropped > 0) {
        pushToast(dropped === 1 ? "1 offline edit was too old to save." : `${dropped} offline edits were too old to save.`, "info");
      }
      return { clientId, resumeFrom: fresh[0]?.n ?? nextN };
    },

    keepRefusals(rejects) {
      for (const r of rejects) keptRefusals.set(r.n, r);
    },

    applySnapshot(msg, serverVersion) {
      const s = get();
      corrections.snapshot((msg.state as ProjectedState).log);
      // A table display's projection is a player's who owns nothing (docs/design/design-v1-dm-tools.md 3.1), so its rules are a player's.
      const you: You = { memberId: msg.you.memberId, role: msg.you.role === "dm" ? "dm" : "player" };
      display = options.display === true || msg.you.role === "display";
      // The scene the server projects: a DM's main floor, a player's or a display's start floor as sent, or null behind a blackout (D-261107-288).
      const projectedSceneId = msg.you.sceneId;
      // A DM keeps the floor shown while the new snapshot holds it, or shows the floor a switch asked for once it lands.
      const view = msg.state as unknown as RoomState;
      const asked = wanted?.floor && projectedSceneId !== null && mainFloorId(view, wanted.floor) === projectedSceneId ? wanted.floor : null;
      // The switch lands with this snapshot, or is kept while it is still on its way behind it. What it is for says
      // nothing of a scene that comes instead, one picked just before it or the players' where it is gone: that opens for this DM alone.
      const { requested } = s.sceneLoad;
      const lands = asked !== null || requested === projectedSceneId;
      const press: Press | null = lands ? wanted : wanted && requested !== null ? {} : null;
      if (lands || requested === null) wanted = null;
      const sceneId = asked ?? s.sceneId;
      // Everything up to the watermark is already in the snapshot. A higher
      // watermark than anything sent would mean a reused clientId: never
      // hand out an `n` the server already considers settled.
      nextN = Math.max(nextN, msg.watermark + 1);
      terminal = Math.max(terminal, msg.watermark);
      // The snapshot holds what the server made of these, but not whether it refused one: an answer the server
      // sent was lost with the socket. One it kept while this socket held no snapshot came just ahead.
      const kept = keptRefusals;
      keptRefusals = new Map();
      const retries: PendingOp[] = [];
      const reasons = new Map<number, Reject>();
      const refusedNow = s.pending.filter((p) => {
        const r = p.n <= msg.watermark ? kept.get(p.n) : undefined;
        if (!r) return false;
        const again = idTimeRefused(r) ? retryOf(p, r.ids) : null;
        if (again) retries.push(again);
        else reasons.set(p.n, asTold(p, r));
        return again === null;
      });
      const settled = s.pending.filter((p) => p.n <= msg.watermark && !kept.has(p.n));
      // A create whose answer was lost may have been refused, so the room's record of ids says whether it landed (askIds).
      const uncertain = settled.filter((p) => mintedOf(p.op).length > 0);
      // What another window of this person made meanwhile from the same edit (features/edits/kept.ts) is there under the
      // id this one would make it with. A fresh id would make it twice, so the snapshot is this one's answer.
      const things = Object.values(msg.state as object).filter((x): x is object => typeof x === "object" && x !== null);
      const there = s.pending.filter((p) => p.n > msg.watermark && mintedOf(p.op).some((id) => things.some((of) => Object.hasOwn(of, id))));
      const lost = [...settled.filter((p) => !uncertain.includes(p)), ...there];
      settling = [...settling, ...uncertain.map((p) => ({ p, since: clock.now() }))];
      publishSettling();
      idsAsked.clear();
      // The clock frame just ahead of every snapshot is a fresh reading of the server's time. An unsent op whose ids
      // it would refuse, or nearly, takes fresh ones in place, so offline work goes as it was made, and so does one
      // sent under ids that can never be taken. An uncertain send that could still land keeps its ids.
      // The key is this snapshot's alone: one made under a changed ROOM_SECRET_KEY reads nothing under it, so those ids go again too.
      idKey = msg.you.idKey === undefined ? null : idKeyFromText(msg.you.idKey);
      const now = serverNow();
      const fresh = reminted([...s.pending.filter((p) => p.n > msg.watermark).map((p) => (there.includes(p) ? emptied(p) : p)), ...retries], (p) =>
        p.waitClock ? retryRemints(p) : wrote.has(p) ? mintedOf(p.op).filter((id) => sentIdDead(id, now, idKey)) : unsentRemints(p.op, now, false, msg.state as unknown as RoomState),
      );
      const pending = fresh.list.map(unwaited);
      sentAt.clear();
      retryTimer.clear();
      retryAttempt = 0;
      history.snapshot();
      ready = true;
      // A reconnect to the same scene keeps this device's own previews on each of its floors. Anything else starts empty.
      const ephemeralFloors = projectedSceneId === s.projectedSceneId ? onEveryFloor(s.ephemeralFloors, keepLocal) : NO_FLOOR_EPHEMERAL;
      // The server sends `access` only to a socket holding a snapshot, and
      // every snapshot ends a time without one: the first connection (the
      // room renders, and a DM view may fetch, before the first snapshot), a
      // reconnect, or a resync such as a scene switch. A signal may have been
      // missed in any of them, so each snapshot counts as one and the DM views
      // ask again.
      const accessVersion = s.accessVersion + 1;
      const joinRequestsVersion = s.joinRequestsVersion + 1;
      const settledAsk = askSettled(settled, pending);
      // Of what the page before had selected, only what stands on its floor counts for the floor a player's page follows.
      const back = opening;
      opening = null;
      const local = back?.map ? { local: standingLocal(s.local, back.map, mapOnFloor(back.map, view.tokens)) } : {};
      let answered: Pick<RoomStoreState, "toasts" | "refused"> & Partial<Pick<RoomStoreState, "forgetAsk">> | Record<string, never> = {};
      if (refusedNow.length > 0) {
        // Read after askSettled, whose closing toast the store holds by then.
        const notices = refusalNotices(refusedNow.map((p) => reasons.get(p.n)!), s.pending, get().toasts);
        const ask = "forgetAsk" in settledAsk ? settledAsk.forgetAsk : (s.forgetAsk ?? null);
        answered = {
          toasts: notices.toasts,
          refused: [...(s.refused ?? []), ...refusedNow.map((p) => p.n)].slice(-MAX_REFUSED),
          ...(notices.asks.length > 0 ? { forgetAsk: { asks: [...(ask && !ask.sending ? ask.asks : []), ...notices.asks] } } : {}),
        };
      }
      commit({
        confirmed: inIdOrder(msg.state as ProjectedState, null),
        confirmedReady: true,
        seq: msg.seq,
        pending,
        ...fresh.ids,
        you,
        sceneId,
        projectedSceneId,
        ephemeralFloors,
        accessVersion,
        joinRequestsVersion,
        snapshots: (s.snapshots ?? 0) + 1,
        serverVersion,
        ...local,
        ...settledAsk,
        ...answered,
      }, press ?? undefined, back ? (now) => ({ local: standingLocal(s.local, back.map, standing(back, now).map) }) : undefined);
      // Told after the commit, so a sender that looks at the view finds this snapshot in it, and the refused first,
      // as an answer that came settles its op before the snapshot settles the rest with none.
      tell(refusedNow, () => "refused", (p) => {
        const r = reasons.get(p.n)!;
        return refusalOf(r);
      });
      tell(lost, () => "unknown", undefined, "snapshot");
      fresh.told();
      if (savedNow(pending) && you.role === "dm") pushToast(SETUP_SAVED, "info");
      // The DM is told once the room is past its far line, and again as the MiB over it changes (design 15).
      const over = you.role === "dm" && msg.over ? Math.ceil(msg.over.bytes / MIB) : null;
      if (over !== overShown) {
        overShown = over;
        if (over !== null) pushToast(overNotice(over));
      }
      askIds();
      armSweep();
      flush();
    },

    applyEv(msg) {
      const s = get();
      if (!s.confirmed) return;
      const confirmed = inIdOrder(applyChanges(s.confirmed, msg.changes), s.confirmed);
      const settled = new Set<number>(msg.acks ?? []);
      for (const r of msg.rejects ?? []) settled.add(r.n);
      for (const n of settled) terminal = Math.max(terminal, n);
      // A create refused for its ids' time goes once more (retryOf), untold. Every other refusal is told.
      const retries: PendingOp[] = [];
      const retried = new Set<number>();
      const rejects = (msg.rejects ?? []).flatMap((r) => {
        const sent = s.pending.find((p) => p.n === r.n);
        const again = sent && idTimeRefused(r) ? retryOf(sent, r.ids) : null;
        if (!again) return [asTold(sent, r)];
        retries.push(again);
        retried.add(r.n);
        return [];
      });
      let pending = s.pending;
      let refused = s.refused;
      let trapped = s.trapped;
      let toasts = s.toasts;
      const toast = (text: string, tone: Toast["tone"]) => {
        if (!toasts.some((t) => t.text === text)) toasts = withToast(toasts, { id: ++toastSeq, text, tone });
      };
      // Two undos of one kind of change read the same. The answer to the
      // second replaces the first as a new toast, so each press visibly lands.
      const renew = (text: string, tone: Toast["tone"]) => {
        toasts = withToast(toasts.filter((t) => t.text !== text), { id: ++toastSeq, text, tone });
        return toastSeq;
      };
      const accepted = s.pending.filter((p) => msg.acks?.includes(p.n) && !msg.rejects?.some((r) => r.n === p.n));
      const ownCorrections: OwnCorrection[] = accepted.flatMap(({ n, op }) => {
        const restored = msg.restored?.find((r) => r.n === n);
        return restored && (op.t === "undo" || op.t === "redo") && !op.log && !op.discard
          ? [ownCorrection(op.t, op.scope ?? "play", restored.what)]
          : [];
      });
      const ownDetails = (msg.ackDetails ?? []).filter((detail) => accepted.some((p) => p.n === detail.n));
      let saved = false;
      for (const detail of ownDetails) {
        const group = accepted.find((p) => p.n === detail.n)!.group;
        const tooLarge = detail.changed && detail.tooLarge === true;
        if (tooLarge && group !== undefined) savedHeard(group);
        if (tooLarge || detail.scope !== "setup" || !detail.changed || detail.recorded !== true) continue;
        if (group === undefined) saved = true;
        else if (!savedSaid.has(group)) savedOwed.add(group);
      }
      if (savedNow([...s.pending.filter((p) => !settled.has(p.n)), ...retries])) saved = true;
      if (ownDetails.some((detail) => detail.changed && detail.tooLarge === true)) {
        toasts = toasts.filter((toast) => toast.text !== SETUP_SAVED);
        renew(TOO_LARGE_TO_UNDO, "info");
      } else if (s.you?.role === "dm" && saved) {
        renew(SETUP_SAVED, "info");
      }
      // Builder ops the server asked about (FORGET_ASK), one question for all of them, and a question answered once its ops are.
      const asks: ForgetAskOp[] = [];
      let forgetAsk = s.forgetAsk ?? null;
      if (forgetAsk?.sending && forgetAsk.sending.every((n) => settled.has(n) || !pending.some((p) => p.n === n))) {
        if (forgetAsk.unsure) toast(FORGET_UNSURE, "info");
        forgetAsk = null;
      }
      if (settled.size > 0) {
        const restored = new Map((msg.restored ?? []).map((r) => [r.n, r.what]));
        for (const n of msg.acks ?? []) {
          const sent = pending.find((p) => p.n === n);
          // An ask the server took changed nothing, so a no has nothing of it to take back.
          if (sent?.group !== undefined && sent.op.t !== "build.ask") {
            takenInGroup.delete(sent.group);
            takenInGroup.set(sent.group, n);
            if (takenInGroup.size > 32) takenInGroup.delete(takenInGroup.keys().next().value!);
          }
          const op = sent?.op;
          if ((op?.t !== "undo" && op?.t !== "redo") || sent?.quiet) continue;
          const answer = undoAnswer(op.t, { what: restored.get(n) }, "scope" in op && op.scope === "setup" ? "setup" : "play");
          renew("discard" in op && op.discard ? "Discarded this step. The game stays as it is." : answer.text, answer.tone);
        }
        const notices = refusalNotices(rejects, pending, toasts);
        toasts = notices.toasts;
        asks.push(...notices.asks);
        pending = [...pending.filter((p) => !settled.has(p.n)), ...retries];
        if (rejects.length) refused = [...(refused ?? []), ...rejects.map((r) => r.n)].slice(-MAX_REFUSED);
        if (msg.trapped?.length) trapped = [...(trapped ?? []), ...msg.trapped].slice(-MAX_REFUSED);
        for (const n of settled) sentAt.delete(n);
        retryAttempt = 0;
      }
      const matched: string[] = [];
      for (const correction of corrections.take(confirmed.log, s.you?.role === "dm", confirmed as RoomState, ownCorrections, matched)) {
        toasts = withToast(toasts, { id: ++toastSeq, text: correction.text, tone: "info", logged: true });
      }
      // An `ev` that touches a token settles any drag preview of it (design 7.6).
      const touchedTokens = new Set<string>();
      for (const change of msg.changes) {
        const parsed = parseKey(change.key);
        if (parsed?.kind === "token") touchedTokens.add(parsed.id);
      }
      const ephemeralFloors = onEveryFloor(s.ephemeralFloors, (eph) => clearTokens(eph, touchedTokens));
      // The server moves players by sending the new scene's contents in an
      // ordinary `ev` rather than a resync, so a player's and a display's
      // projected scene follows the room's start floor here, and none behind
      // a blackout, which keeps the start floor in meta (FLR32-ASTRA-07).
      // The floor shown then follows by its rule, so the page never points
      // at a floor the view no longer holds.
      const projectedSceneId = s.you?.role === "player" ? (confirmed.meta.view?.blackout === true ? null : confirmed.meta.playerSceneId) : s.projectedSceneId;
      if (asks.length > 0) forgetAsk = { asks: [...(forgetAsk && !forgetAsk.sending ? forgetAsk.asks : []), ...asks] };
      // A line this event brings was stamped by the server as it committed.
      let serverOffset = s.serverOffset;
      for (const change of msg.changes) {
        if (!("value" in change) || !change.key.startsWith("log:")) continue;
        serverOffset = withServerReading(serverOffset, (change.value as { at?: unknown } | null)?.at);
      }
      const lastEv = { n: (s.lastEv?.n ?? 0) + 1, ownCorrectionSeqs: matched.map((id) => Number(id.split(":")[0])) };
      commit({ confirmed, seq: msg.seq, pending, refused, trapped, toasts, ephemeralFloors, projectedSceneId, forgetAsk, lastEv, ...(serverOffset === s.serverOffset ? {} : { serverOffset }) });
      const refusedNow = new Map(rejects.map((r) => [r.n, refusalOf(r)]));
      const taken = new Map<number, TakenHow>();
      const say = (n: number, how: TakenHow) => taken.set(n, { ...taken.get(n), ...how });
      for (const { n, at } of msg.stamped ?? []) say(n, { at });
      for (const n of msg.blocked ?? []) say(n, { blocked: true });
      for (const { n, changed } of ownDetails) if (!changed) say(n, { idle: true });
      const hpChanges = s.you?.role === "player" ? accepted.flatMap(({ n, op }) => (op.t === "actor.hp" ? [{ n, target: op.target }] : [])) : [];
      for (const { n, target } of hpChanges) if (hpLeftAsItWas(target, s.confirmed, confirmed, msg.changes, hpChanges.map((change) => change.target))) say(n, { idle: true });
      tell(
        s.pending.filter((p) => settled.has(p.n) && !retried.has(p.n)),
        (p) => (refusedNow.has(p.n) ? "refused" : "taken"),
        (p) => refusedNow.get(p.n),
        undefined,
        taken,
      );
      if (get().ephemeralFloors !== s.ephemeralFloors) armSweep();
      if (retries.length > 0) askTime();
      armAnswerTimer();
    },

    retryOps(n) {
      if (!get().pending.some((p) => p.n === n)) return;
      // Later retries in the same burst ride on the resend already scheduled.
      if (retryTimer.pending) return;
      answerTimer.clear();
      retryTimer.set(backoffDelay(retryAttempt++, random), resendAll);
    },

    receiveEph(from, sceneId, e) {
      const s = get();
      if (e.k === "dragStart" || e.k === "dragMove" || e.k === "dragEnd") {
        // A preview of a token this view cannot show has nothing to draw.
        if (!s.view?.tokens[e.tokenId]) return;
      }
      const held = heldHere(s.view, s.projectedSceneId);
      // The server sends only what this device holds. One that crossed a change of floors has nothing left to draw on.
      if (!held.some((f) => f.id === sceneId)) return;
      const role = s.you?.role ?? "player";
      const floors = onFloor(s.ephemeralFloors, sceneId, (eph) => applyEph(eph, from, e, clock.now(), { local: false, role }));
      // Look here, Bring everyone here and Follow me take a player's device to the DM's floor (7.3), and a display following the DM goes with its view.
      if (e.k === "focus" && role === "player" && !display) {
        if (sceneId !== s.sceneId) pick = pickOf(sceneId, s.floorFollow ?? null, held);
        refloor({ shown: sceneId, floors });
        return;
      }
      if (e.k === "view" && display) {
        dmViewFloor = sceneId;
        refloor({ floors });
        return;
      }
      setEphemeral(floors);
    },

    setPresence(online, displays) {
      const s = get();
      const members = new Set(online);
      setEphemeral(onEveryFloor(s.ephemeralFloors, (eph) => keepMembers(eph, members)), { online, displays: displays ?? 0 });
    },

    setUpdateWaiting(updateWaiting) {
      if (get().updateWaiting !== updateWaiting) store.setState({ updateWaiting });
    },

    accessChanged() {
      store.setState({ accessVersion: get().accessVersion + 1 });
    },

    joinRequestsChanged() {
      store.setState({ joinRequestsVersion: get().joinRequestsVersion + 1 });
    },

    receiveXcard(at) {
      store.setState({ xcard: { id: (get().xcard?.id ?? 0) + 1, at } });
    },

    receiveClock(at) {
      const s = get();
      const serverOffset = withServerReading(s.serverOffset, at);
      if (serverOffset !== s.serverOffset) store.setState({ serverOffset });
    },

    receiveTime(at) {
      const s = get();
      // As every reading, the highest offset wins: the network only delays one (withServerReading).
      const serverOffset = Math.max(s.serverOffset ?? Number.NEGATIVE_INFINITY, at - clock.elapsed());
      if (serverOffset !== s.serverOffset) store.setState({ serverOffset });
      clockCame();
    },

    receiveIds(msg) {
      if (!idsAsked.delete(msg.k)) return;
      const held = new Set(msg.held);
      const notHeld = new Set(msg.notHeld);
      const landed: PendingOp[] = [];
      const again: PendingOp[] = [];
      settling = settling.filter(({ p }) => {
        const ids = mintedOf(p.op);
        // One op's ids are recorded together, as it applies, so one not held means none is.
        if (ids.some((id) => notHeld.has(id))) again.push(p);
        else if (ids.every((id) => held.has(id))) landed.push(p);
        else return true;
        return false;
      });
      if (again.length > 0) {
        // Never recorded, so never taken: it goes again under fresh ids, at the end of the queue, with the work it holds.
        const queued = again.map(renumbered);
        const fresh = reminted([...get().pending, ...queued], (p) => (queued.includes(p) ? mintedOf(p.op) : []));
        commit({ pending: fresh.list, ...fresh.ids });
        fresh.told();
      }
      // Only once a create sent again is in `pending`, so a page that waits on both to reload never sees it in neither.
      publishSettling();
      tell(landed, () => "unknown", undefined, "snapshot");
      if (settling.length > 0 && idsAsked.size === 0) idsTimer.set(IDS_AGAIN_MS, askIds);
      flush();
    },

    serverNow,

    newId,

    ownIdTime: (id) => ownIdTime(id, idKey),

    suspend() {
      ready = false;
      // History invalidation publishes synchronously too. Gate confirmed-state
      // consumers before that first notification can expose the old snapshot.
      store.setState({ confirmedReady: false });
      history.suspend();
      sentAt.clear();
      retryTimer.clear();
      answerTimer.clear();
      emptyTakenBack();
      const s = get();
      // Remote previews stop arriving with the socket. This device's own stay.
      setEphemeral(onEveryFloor(s.ephemeralFloors, keepLocal));
    },

    setConnection(connection) {
      if (get().connection !== connection) store.setState({ connection });
      history.refresh();
    },

    setYou(you) {
      const s = get();
      if (s.you?.memberId === you.memberId && s.you.role === you.role) return;
      commit({ you });
    },

    trackScene(e) {
      const s = get();
      const { load, failed } = stepSceneLoad(s.sceneLoad, e);
      if (load !== s.sceneLoad) store.setState({ sceneLoad: load });
      if (failed) pushToast(sceneLoadFailureText(failed, s.view?.scenes[failed.sceneId]?.name));
    },

    setEnded(ended) {
      ready = false;
      retryTimer.clear();
      answerTimer.clear();
      store.setState({ ended, confirmedReady: false });
      history.suspend();
    },

    dispose() {
      disposed = true;
      ready = false;
      outbox = null;
      retryTimer.clear();
      answerTimer.clear();
      sweepTimer.clear();
      idsTimer.clear();
      clockTimer.clear();
      history.dispose();
    },
  };
  return room;
}
