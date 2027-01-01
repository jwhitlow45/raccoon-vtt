import { keys, parseKey, readEntity, type EntityKey } from "#shared/keys.ts";
import type { Character, Fall, FallRecord, RoomState, Token } from "#shared/model.ts";
import { partysCharacter, playedCharacter } from "#shared/players.ts";
import { MAX_KEPT_ROUTES, MAX_RESTORE_ENTRIES, onPlayerUndoStack, type Op, type OpOf, type RefusalCode, type RestoreEntry } from "#shared/protocol.ts";

/** A route as `token.move` carries it. */
export type KeptRoute = NonNullable<OpOf<"token.move">["route"]>;
/** The climb a step made, as its restore carries it (UndoEntry.climb). */
export type ClimbRecord = NonNullable<OpOf<"sys.restore">["climb"]>;
import { ownEntry } from "#shared/records.ts";
import { shownEndsOf } from "#shared/reducer/falls.ts";
import { guardMatches } from "#shared/reducer/misc.ts";
import { guardHash } from "#shared/reducer/tx.ts";
import { LIMITS } from "#shared/limits.ts";
import { inSightOfNonOwners, stableStringify } from "#shared/project.ts";
import { holderOf } from "#shared/rules/attach.ts";
import { addTally, describeTally, type Tally } from "./undoLabels.ts";
import { randomUUID } from "node:crypto";
import { MAX_NAMED_OPS, type HistoryBlocker, type HistoryDirection, type HistoryMessage, type HistoryScope, type ScopeHistory } from "#shared/undoContract.ts";
import { undoScope } from "#shared/undoScope.ts";
import { areasAcross, asPutBack, attributesConflict, historyConflicts, mergeDmHistory, type DmHistoryValues } from "./undoDm.ts";
import type { SaveOutcomeIdentity } from "#shared/saveOutcomeContract.ts";
import { cutText } from "#shared/storable.ts";

/**
 * Per-member undo and redo stacks (design 7.7). They hold the inverses the
 * reducer returned, the last 50 per stack, in memory only: a restart loses
 * them, and that is fine because only the resolved `sys.restore` op is ever
 * logged.
 *
 * DMs keep independent Play and Setup pairs. Players keep only their own
 * drawing, movement and resize history. Recording clears only that scope's
 * Redo. Other scopes remain guarded against the current room.
 */
export const UNDO_DEPTH = 50;

/**
 * The fields a move sets: a squeeze too, which stops a token in a narrow opening (docs/design/design-v1-maps-vision.md 4.1),
 * and where it is drawn in its box after a drop between squares (docs/design/design-v1-snap-off.md 5.5).
 */
type Place = Pick<Token, "x" | "y" | "elevation" | "rotation" | "squeeze" | "nudge">;

/**
 * Where a token stands: its scene and its place there, the path of its
 * turn that got it there, and its footprint's size. The scene counts
 * because the DM can send a token to another scene without changing its
 * place, and a spot on one map means nothing on another. The path counts
 * because a token moved away and back stands where it stood, with legs on
 * its path that a move's undo, which puts back the path it had, would
 * erase. The size counts because a resize can leave the place as it was
 * (docs/design/design-v1-token-window.md 8.7), and an undo of a move or a resize
 * would put back a footprint someone changed since.
 */
export type Pose = Place &
  Pick<Token, "sceneId" | "size" | "w" | "h"> & {
    path: string;
    attached: string;
    /**
     * The token rode along when the step was made by a chain not every
     * player sees (docs/design/design-v1-attach.md 8.3): a silent passenger, which
     * its undo and redo take back quietly or leave as it is, and which never
     * answers. Fixed when the step is made, so no hidden change since can
     * turn it into a token the answer reads. Not part of the comparison.
     */
    silent?: true;
    /**
     * The op named the token: a root of its groups (shared/rules/attach.ts
     * moveGroups), which never rides as a passenger. Kept so a redo built
     * from the step classes its passengers by the same roots.
     */
    root?: true;
  };

/** Which tokens the step's player sees now: a pose holds a link only as their copy shows it (docs/design/design-v1-attach.md 8.3). */
export type Shows = (tokenId: string) => boolean;

/**
 * One undo step: the restore that takes it back, what it did in words
 * (undoLabels.ts) for the toast that names it, and the gesture it came
 * from, if any.
 *
 * A player's token moves and resizes also keep `poses`, where and how big
 * the step left each token. Such a step takes back the move or the resize
 * alone (poseRestore), so it is refused only when someone moved or resized
 * the token since, not when the DM changed its HP.
 *
 * `origin` is the client op that made the step, the newest one of a merged
 * gesture. An undo that names it (the token bar's "Undo move") takes back
 * this step or nothing: the button's device cannot see an undo or a new
 * step from the member's other devices, and must not take back an older
 * step in its place.
 */
export type UndoEntry = {
  id?: string;
  retained?: HistoryBlocker;
  values?: DmHistoryValues;
  saveOutcome?: SaveOutcomeIdentity;
  entries: RestoreEntry[];
  label: string;
  group?: string;
  gesture?: { group: string; client?: string; declared: boolean };
  poses?: Record<string, Pose>;
  origin?: Origin;
  tally?: Tally;
  /** The first op's own phrase, kept while `label` names the step by its tally, for when a later op of the group ends the tally. */
  opLabel?: string;
  /**
   * The step is a teleport's move (docs/design/design-v1-maps-vision.md 4.1), so
   * its redo is built with `teleport` and skips the wall and ledge test, as
   * the teleport did. Undone and redone it stays one.
   */
  teleport?: true;
  /**
   * The routes of the step's walks, by token, in the order the moves were
   * made (docs/design/design-v1-movement.md 7.4), a plain move kept as one piece.
   * A redo built from the step carries them, so a player's redo meets the
   * walls along each piece. Kept only while every move the step merged left
   * one, and `routed` once one of them walked a real route: a step of plain
   * moves alone redoes as before, by the straight leg.
   */
  routes?: Record<string, KeptRoute[]>;
  routed?: true;
  /**
   * A trap's public springing stopped one of the step's tokens or told its
   * players (docs/design/design-v1-traps.md 6.5): a player's undo of it is refused
   * and the step dropped. One trapped op marks a whole merged gesture.
   */
  trapped?: true;
  /**
   * The controlled rides a player's step ended or made, each with its
   * turn's seq (docs/design/design-v1-attach.md 8.3). Its undo and its redo carry
   * them, so a ride put back on the same turn shares the turn again.
   */
  rides?: Ride[];
  /**
   * The step is a climb (docs/design/design-v1-floors.md phase 2, 8): the
   * climber, the end it took by id, rev and `made`, and the floors it went
   * from and to, read by the server off the op and the room before it,
   * never sent by a device. Its undo and redo carry it on the restore, so
   * permissions let the climber, what rode with it and their areas cross
   * between those two floors and no others. Undone and redone it stays
   * one, and it never merges with another step, either way: each climb
   * finds its own stairs.
   */
  climb?: ClimbRecord;
  /**
   * The falls through openings the step made (docs/design/design-v1-floors.md
   * phase 4, 4.5), beside `climb`, never inside it: one record a root the
   * player received at the op whose key stays in the inverse, read by the
   * server off the reducer's `falls`. Its undo and redo carry them on the
   * restore, with the card the undo removed, and it never merges with
   * another step, either way.
   */
  falls?: FallRecord[];
  /** The tokens the step took off the board while their character was the party's, for placedBack. */
  partys?: string[];
  /** The step's ops that wrote Log lines, by their numbers, which its Undo and Redo name (shared/undoContract.ts RestoreHistoryFields). */
  ops?: number[];
};

/** The tokens of UndoEntry.partys among a step's `entries`, read off the room before it and after. */
export function partysGone(entries: readonly RestoreEntry[], before: RoomState, after: RoomState): string[] {
  return entries.flatMap(({ key }) => {
    const parsed = parseKey(key);
    const was = parsed?.kind === "token" && !ownEntry(after.tokens, parsed.id) ? ownEntry(before.tokens, parsed.id) : undefined;
    const character = was && playedCharacter(before, was);
    return character && partysCharacter(before, character) ? [was.id] : [];
  });
}

/**
 * What an undo or a redo puts back, with an open token of `partys` hidden
 * where the DM keeps its character by then, as a new one is
 * (shared/players.ts placedToken). One that stood open while the DM kept
 * its character was opened on purpose, and comes back open.
 */
export function placedBack(state: RoomState, entries: RestoreEntry[], partys: readonly string[] = []): RestoreEntry[] {
  const gone = new Set(partys.filter((id) => !ownEntry(state.tokens, id)).map(keys.token));
  return entries.map((entry) => {
    const token = gone.has(entry.key) ? (entry.value as Token | null) : null;
    if (token?.visibility !== "all" || !("ref" in token.actor)) return entry;
    // A character the same step brings back is read as it comes back.
    const key = keys.character(token.actor.ref);
    const back = entries.find((e) => e.key === key);
    const character = (back ? back.value : playedCharacter(state, token)) as Character | null | undefined;
    return character && !partysCharacter(state, character) ? { ...entry, value: { ...token, visibility: "dm" } } : entry;
  });
}

/** A controlled ride on one turn's list of mounts. */
export type Ride = { seq: number; mount: string; rider: string };

/** One walk an op made, for the step's routes: the token, its route, and whether it bent or cost extra (UndoEntry.routes). */
export type Walk = { tokenId: string; route: KeptRoute; routed: boolean };

/** A client op: the client it came from (connection.ts clientKey) and its `n`. */
export type Origin = { client: string; n: number };

type Stacks = { undo: UndoEntry[]; redo: UndoEntry[] };
type MemberHistory = { play: Stacks; setup: Stacks; serial: number; latest: UndoEntry | null };
export type RecordHistory = { scope?: HistoryScope; values?: DmHistoryValues; declared?: boolean; saveOutcome?: SaveOutcomeIdentity; climb?: ClimbRecord; falls?: FallRecord[]; partys?: string[]; /** The op's number, where it wrote a Log line or answered a concentration check. */ op?: number; /** That answer is a step even with no entity of its own (shared/reducer/tx.ts answered). */ answered?: true };

export class UndoStacks {
  #members = new Map<string, MemberHistory>();
  #orders = new WeakMap<UndoEntry, number>();
  #order = 0;
  readonly epoch = randomUUID();

  /**
   * Whether an applied op by this role goes on the stack at all. A scene's
   * new thumbnail alone does not: a DM device uploads it in the background
   * (docs/design/design-v1-maps-vision.md 3.3), and Ctrl+Z must take back what the
   * DM did, not a picture nobody asked for. Nor does an ask to change a
   * roll or its end (docs/design/design-v1-roll-request.md 7.5): the ask is the
   * player's, so a DM's undo of Keep would bring back an ask the player was
   * told was settled. Keep stands, as the Allow's roll does. Nor does a
   * close of an ask for saves, for the same reason.
   */
  static records(role: "dm" | "player", op: Op, before?: RoomState): boolean {
    if (before) return role === "dm" ? undoScope(op, before) !== "none" : onPlayerUndoStack(op);
    if (op.t.startsWith("sys.")) return false;
    if (op.t === "roll.change") return false;
    if ((op.t === "roll.ask" || op.t === "roll.close") && op.reason === "savePage") return false;
    // A dismissal answers the player, as Keep does, and a withdrawal is the player's own (docs/design/design-v1-player-save-spell.md 5.6).
    if (op.t === "cast.close") return false;
    if (op.t === "scene.update" && Object.keys(op.patch).every((field) => field === "thumb")) return false;
    if (role === "dm") return true;
    return onPlayerUndoStack(op);
  }

  /**
   * Records the inverse of a freshly applied op.
   *
   * Ops sent under one undo group (one brush stroke, one big room sent in
   * bands) are one step: an inverse whose group matches the newest entry's
   * is merged into it, so undo takes the whole gesture back at once. Only
   * the newest entry merges, so a group interrupted by another op starts a
   * new step rather than reaching back past it. So does an op that finds an
   * entity changed by someone else since the gesture's last op touched it
   * (mergeInverses).
   *
   * A cascade (a character deleted with its tokens on every scene) can touch
   * more entities than one `sys.restore` may carry, and the server refuses a
   * restore it could not replay. Such an op empties the stack instead, like
   * any action an editor cannot undo: skipping it would let the next undo
   * revert an older, unrelated change. A merged group that would grow past
   * that size starts a new step instead. A merged step keeps the label of
   * the gesture's first op, unless its ops added, moved or changed more
   * than one token between them, or renamed a folder on its scenes (`tally`,
   * undoLabels.ts), when it names how many ("adding 6 tokens") or the folder.
   * A grouped step of one op is named the same way, so renaming a folder that
   * holds one scene reads as the rename and not as moving that scene.
   * It keeps where its last op left each token, and names its last op as its
   * origin.
   */
  push(memberId: string, inverse: RestoreEntry[], label: string, group?: string, poses?: Record<string, Pose>, origin?: Origin, tally?: Tally, teleport = false, walk?: Walk, rides?: Ride[], trapped = false, history: RecordHistory = {}): "recorded" | "none" | "too-large" {
    const saveOutcome = history.saveOutcome;
    const lasting = saveOutcome !== undefined || history.answered === true;
    if (inverse.length === 0 && !lasting) return "none";
    // Reducers can write a new revision without changing a value. Compare the
    // entire inverse before recording so a no-effect edit preserves Redo,
    // while an effective edit keeps all its guards for an atomic restore.
    if (!lasting && inverse.every((entry) => entry.expectRev === null
      ? entry.value === null
      : entry.expectRev === undefined && entry.expectHash !== undefined && guardMatches(entry, entry.value ?? null))) return "none";
    // The lifecycle remains one Play step even when damage rounds to zero or
    // a caller supplies a surrounding gesture's group and setup scope.
    if (saveOutcome) group = undefined;
    label = cutText(label, 200);
    const member = this.#member(memberId);
    const s = member[saveOutcome ? "play" : history.scope ?? "play"];
    member.serial++;
    s.redo = [];
    if (inverse.length > MAX_RESTORE_ENTRIES) {
      s.undo = [];
      member.latest = null;
      return "too-large";
    }
    const top = s.undo.at(-1);
    // A climb's or a fall's step stands alone either way: its undo must start where its stairs or its hole are (D-261119-107).
    const climbs = history.climb !== undefined || top?.climb !== undefined || (history.falls?.length ?? 0) > 0 || top?.falls !== undefined;
    if (group !== undefined && top?.group === group && !top.saveOutcome && !climbs && member.latest === top && (top.poses === undefined) === (poses === undefined)) {
      const merged = mergeInverses(top.entries, inverse);
      if (merged && merged.length <= MAX_RESTORE_ENTRIES) {
        top.entries = merged;
        if (top.poses && poses) top.poses = { ...top.poses, ...poses };
        if (origin) top.origin = origin;
        else delete top.origin;
        const whole = addTally(top.tally, tally);
        if (whole) top.tally = whole;
        else delete top.tally;
        const named = whole && describeTally(whole);
        if (named) top.label = cutText(named, 200);
        else if (!whole && top.opLabel !== undefined) top.label = top.opLabel;
        // A walk merged into a teleport's step is tested again on redo.
        if (!teleport) delete top.teleport;
        withWalk(top, walk);
        withRides(top, rides);
        if (trapped) top.trapped = true;
        withPartys(top, history.partys);
        withOp(top, history.op);
        if (top.gesture && history.declared) top.gesture.declared = true;
        const values = mergeDmHistory(top.values, history.values);
        if (values) top.values = values;
        else delete top.values;
        delete top.retained;
        this.#identify(top);
        return "recorded";
      }
    }
    const named = group !== undefined && tally ? describeTally(tally) : undefined;
    const entry: UndoEntry = group === undefined ? { entries: inverse, label } : { entries: inverse, label: cutText(named ?? label, 200), group };
    if (named !== undefined && named !== label) entry.opLabel = label;
    if (teleport) entry.teleport = true;
    if (walk) {
      entry.routes = { [walk.tokenId]: [walk.route] };
      if (walk.routed) entry.routed = true;
    }
    withRides(entry, rides);
    if (trapped) entry.trapped = true;
    const recorded = withExtras(group !== undefined && tally ? { ...entry, tally } : entry, poses, origin);
    if (saveOutcome) recorded.saveOutcome = { ...saveOutcome };
    if (history.climb) recorded.climb = { ...history.climb };
    if (history.falls && history.falls.length > 0) recorded.falls = history.falls.map((record) => ({ ...record }));
    if (group !== undefined) recorded.gesture = { group, ...(origin ? { client: origin.client } : {}), declared: history.declared === true };
    if (history.values) recorded.values = history.values;
    withPartys(recorded, history.partys);
    withOp(recorded, history.op);
    this.#identify(recorded);
    member.latest = recorded;
    s.undo.push(recorded);
    if (s.undo.length > UNDO_DEPTH) s.undo.splice(0, s.undo.length - UNDO_DEPTH);
    return "recorded";
  }

  /** Removes the newest entry. Live restores use consume after validation or an explicit conflict drop. */
  popUndo(memberId: string, scope: HistoryScope = "play"): UndoEntry | null {
    return this.#pop(memberId, "undo", scope);
  }

  popRedo(memberId: string, scope: HistoryScope = "play"): UndoEntry | null {
    return this.#pop(memberId, "redo", scope);
  }

  /**
   * The step an undo or a redo would take now, left on its stack. The actor
   * reads the images it names before the undo joins the queue
   * (docs/design/design-v1-dm-tools.md 2.6).
   */
  peek(memberId: string, which: HistoryDirection, scope: HistoryScope = "play"): UndoEntry | null {
    return this.#members.get(memberId)?.[scope][which].at(-1) ?? null;
  }

  /** Whether the newest undo entry is the step this client op made. */
  newestIs(memberId: string, origin: Origin): boolean {
    const top = this.peek(memberId, "undo")?.origin;
    return top !== undefined && top.client === origin.client && top.n === origin.n;
  }

  /**
   * After a restore applied: its own inverse goes on the opposite stack,
   * under the same label and origin, since a step undone and redone is
   * still the one its op made. It carries no group, so nothing sent later
   * merges into a step that was undone and redone. A fall's records come
   * in `history.falls`, as fallsRestored made them for the opposite stack.
   * `walked` is the step as it was undone or redone.
   */
  pushRestored(memberId: string, from: "undo" | "redo", inverse: RestoreEntry[], label: string, poses?: Record<string, Pose>, origin?: Origin, teleport = false, walked?: Pick<UndoEntry, "routes" | "routed" | "rides" | "gesture" | "saveOutcome" | "climb" | "ops"> & Partial<Pick<UndoEntry, "entries">>, history: RecordHistory = {}): void {
    for (const { key, value } of inverse) {
      const was = value === null && parseKey(key)?.kind === "token" ? walked?.entries?.find((entry) => entry.key === key)?.value : null;
      const now = history.values?.after[key];
      if (was && now) this.#meetPutBack(key, was as Token, now as Token);
    }
    const saveOutcome = walked?.saveOutcome ?? history.saveOutcome;
    label = cutText(label, 200);
    const member = this.#member(memberId);
    const s = member[saveOutcome ? "play" : history.scope ?? "play"];
    member.serial++;
    member.latest = null;
    if (inverse.length > MAX_RESTORE_ENTRIES) {
      s.undo = [];
      s.redo = [];
      return;
    }
    const target = from === "undo" ? s.redo : s.undo;
    const entry: UndoEntry = teleport ? { entries: inverse, label, teleport: true } : { entries: inverse, label };
    // Undone and redone, the step keeps the routes its walks took.
    if (walked?.routes) entry.routes = walked.routes;
    if (walked?.routed) entry.routed = true;
    if (walked?.rides) entry.rides = walked.rides;
    // What its lines are about stays what its first ops did.
    if (walked?.ops) entry.ops = walked.ops;
    // A climb undone is still one, so its redo crosses back by the same stairs, and every later undo and redo after it.
    if (walked?.climb) entry.climb = walked.climb;
    // So is a fall, its records with the part of the card the undo took off, so the redo puts back that part and no other (4.5).
    if (history.falls && history.falls.length > 0) entry.falls = history.falls.map((record) => ({ ...record }));
    if (walked?.gesture && !saveOutcome) entry.gesture = walked.gesture;
    if (saveOutcome) entry.saveOutcome = { ...saveOutcome };
    const recorded = withExtras(entry, poses, origin);
    if (history.values) recorded.values = history.values;
    withPartys(recorded, history.partys);
    this.#identify(recorded);
    target.push(recorded);
    if (target.length > UNDO_DEPTH) target.splice(0, target.length - UNDO_DEPTH);
  }

  /**
   * The steps from before a token was deleted meet it as it came back, `now`,
   * where that is not as it stood, `was` (undoDm.ts asPutBack). Each expects
   * what the step after it held, so without this the next Undo would call the
   * token changed by somebody, and its way out, to redo the deletion, would
   * lead back here. They go on from the token as it is: one that came back
   * hidden stays hidden through them. Every DM's steps are read, for any of
   * them may have made one.
   */
  #meetPutBack(key: EntityKey, was: Token, now: Token): void {
    const like = asPutBack(was, now);
    if (!like) return;
    // The guard of each state the older steps left, with the guard of the same state beside the token as it came back.
    const left = new Map([[guardHash(key, was), guardHash(key, now)]]);
    const steps = new Set([...this.#members.values()].flatMap((member) => [member.play, member.setup].flatMap((stacks) => [...stacks.undo, ...stacks.redo])));
    for (let more = true; more; ) {
      more = false;
      for (const step of steps) {
        const entry = step.entries.find((e) => e.key === key && e.expectHash !== undefined && left.has(e.expectHash));
        if (!entry) continue;
        const token = entry.value as Token | null;
        const back = token && like(token);
        step.entries = step.entries.map((e) => (e === entry ? { ...e, value: back, expectHash: left.get(e.expectHash!)! } : e));
        const after = step.values?.after[key];
        if (after) step.values = { ...step.values!, after: { ...step.values!.after, [key]: like(after as Token) } };
        if (token && !left.has(guardHash(key, token))) left.set(guardHash(key, token), guardHash(key, back));
        steps.delete(step);
        more = true;
      }
    }
  }

  depth(memberId: string, scope: HistoryScope = "play"): { undo: number; redo: number } {
    const s = this.#members.get(memberId)?.[scope];
    return { undo: s?.undo.length ?? 0, redo: s?.redo.length ?? 0 };
  }

  clear(memberId: string): void {
    const member = this.#member(memberId);
    member.play = { undo: [], redo: [] };
    member.setup = { undo: [], redo: [] };
    member.latest = null;
    member.serial++;
  }

  groupScope(memberId: string, client: string, group: string): { group: string; scope: HistoryScope; declared: boolean } | undefined {
    const member = this.#members.get(memberId);
    if (!member) return undefined;
    for (const scope of ["play", "setup"] as const) {
      for (const entry of [...member[scope].undo, ...member[scope].redo]) {
        if (entry.gesture?.group === group && entry.gesture.client === client) return { group, scope, declared: entry.gesture.declared };
      }
    }
    return undefined;
  }

  #member(memberId: string): MemberHistory {
    let s = this.#members.get(memberId);
    if (!s) {
      s = { play: { undo: [], redo: [] }, setup: { undo: [], redo: [] }, serial: 0, latest: null };
      this.#members.set(memberId, s);
    }
    return s;
  }

  #identify(entry: UndoEntry): void {
    entry.id = randomUUID();
    this.#orders.set(entry, ++this.#order);
  }

  #pop(memberId: string, direction: HistoryDirection, scope: HistoryScope): UndoEntry | null {
    const member = this.#member(memberId);
    const entry = member[scope][direction].pop() ?? null;
    if (entry) {
      member.serial++;
      member.latest = null;
    }
    return entry;
  }

  consume(memberId: string, direction: HistoryDirection, scope: HistoryScope, head: string): boolean {
    if (this.peek(memberId, direction, scope)?.id !== head) return false;
    return this.#pop(memberId, direction, scope) !== null;
  }

  discard(memberId: string, direction: HistoryDirection, scope: HistoryScope, head: string): boolean {
    const step = this.peek(memberId, direction, scope);
    return step?.retained !== undefined && this.consume(memberId, direction, scope, head);
  }

  /** Every conflict must match a value actually left by this member's other scope. */
  retain(memberId: string, direction: HistoryDirection, scope: HistoryScope, state: RoomState, dependencies: readonly string[] = []): HistoryBlocker | null {
    const member = this.#member(memberId);
    const step = this.peek(memberId, direction, scope);
    if (!step) return null;
    const conflicts = [...historyConflicts(state, step.entries, step.values), ...dependencies.map((key) => ({ key, current: readEntity(state, key), pose: false }))];
    if (conflicts.length === 0) return null;
    const other = scope === "play" ? "setup" : "play";
    const candidates = (["undo", "redo"] as const).flatMap((which) => member[other][which].map((entry, index, stack) => ({ entry, direction: which, buried: index < stack.length - 1 })));
    const matched = conflicts.map((conflict) => candidates.filter(({ entry }) => attributesConflict(conflict, entry.values)).sort((a, b) => (this.#orders.get(b.entry) ?? 0) - (this.#orders.get(a.entry) ?? 0))[0]);
    if (matched.some((candidate) => !candidate)) return null;
    const newest = matched.filter((candidate) => candidate !== undefined).sort((a, b) => (this.#orders.get(b.entry) ?? 0) - (this.#orders.get(a.entry) ?? 0))[0]!;
    const blocker: HistoryBlocker = { scope: other, direction: newest.direction, label: newest.entry.label, buried: newest.buried };
    if (stableStringify(step.retained ?? null) !== stableStringify(blocker)) {
      step.retained = blocker;
      member.serial++;
    }
    return blocker;
  }

  summary(memberId: string, role: "dm" | "player", seq: number, watermark: number): HistoryMessage {
    const member = this.#members.get(memberId);
    const scope = (which: HistoryScope): ScopeHistory => {
      const stack = (direction: HistoryDirection) => {
        const entries = member?.[which][direction] ?? [];
        const head = entries.at(-1);
        return { depth: entries.length, head: head ? { id: head.id!, label: head.label, ...(head.retained ? { retained: { ...head.retained } } : {}) } : null };
      };
      return { undo: stack("undo"), redo: stack("redo") };
    };
    return { t: "history", epoch: this.epoch, seq, serial: member?.serial ?? 0, watermark, play: scope("play"), ...(role === "dm" ? { setup: scope("setup") } : {}) };
  }

  summaries(): Map<string, HistoryMessage> {
    return new Map([...this.#members.keys()].map((id) => [id, this.summary(id, "dm", 0, 0)]));
  }
}

/**
 * A merged step's routes: the walk joins its token's list in order. A move
 * that left none, such as a group's, or a list past MAX_KEPT_ROUTES, drops
 * them all, and the step redoes as plain moves do, by the straight leg.
 */
function withWalk(entry: UndoEntry, walk: Walk | undefined): void {
  if (!entry.routes || !walk) {
    delete entry.routes;
    delete entry.routed;
    return;
  }
  const list = [...(entry.routes[walk.tokenId] ?? []), walk.route];
  if (list.length > MAX_KEPT_ROUTES) {
    delete entry.routes;
    delete entry.routed;
    return;
  }
  entry.routes = { ...entry.routes, [walk.tokenId]: list };
  if (walk.routed) entry.routed = true;
}

/** A merged step's rides: each new one joins the list once, up to the most a turn shares. */
function withRides(entry: UndoEntry, rides: readonly Ride[] | undefined): void {
  if (!rides || rides.length === 0) return;
  const list = [...(entry.rides ?? [])];
  for (const ride of rides) {
    if (list.length >= LIMITS.turnMounts) break;
    if (!list.some((r) => r.seq === ride.seq && r.mount === ride.mount && r.rider === ride.rider)) list.push(ride);
  }
  entry.rides = list;
}

/**
 * The controlled rides an op ended or made on the turn under way, from the
 * turn's list of mounts before and after it (docs/design/design-v1-attach.md 8.3).
 */
export function ridesChanged(before: RoomState, after: RoomState): Ride[] {
  const was = before.encounter?.turnStart;
  const now = after.encounter?.turnStart;
  const out: Ride[] = [];
  for (const start of [was, now]) {
    if (!start || start.seq === undefined) continue;
    const other = start === was ? now : was;
    for (const mount of start.mounts ?? []) {
      const kept = other?.seq === start.seq && (other.mounts ?? []).includes(mount);
      if (!kept && !out.some((r) => r.seq === start.seq && r.mount === mount)) out.push({ seq: start.seq, mount, rider: start.tokenId });
    }
  }
  return out;
}

function withPartys(entry: UndoEntry, partys: readonly string[] = []): void {
  if (partys.length > 0) entry.partys = [...(entry.partys ?? []), ...partys];
}

function withOp(entry: UndoEntry, op: number | undefined): void {
  if (op !== undefined) entry.ops = [...(entry.ops ?? []), op].slice(-MAX_NAMED_OPS);
}

function withExtras(entry: UndoEntry, poses: Record<string, Pose> | undefined, origin: Origin | undefined): UndoEntry {
  const out = poses ? { ...entry, poses } : entry;
  return origin ? { ...out, origin } : out;
}

function placeOf(token: Place): Place {
  const place: Place = { x: token.x, y: token.y, elevation: token.elevation, rotation: token.rotation };
  if (token.squeeze) place.squeeze = true;
  if (token.nudge) place.nudge = { x: token.nudge.x, y: token.nudge.y };
  return place;
}

function poseOf(token: Token, shows: Shows): Pose {
  const link = token.attached && shows(token.attached.to) ? stableStringify(token.attached) : "";
  return { sceneId: token.sceneId, ...placeOf(token), ...sizeOf(token), path: stableStringify(token.path ?? null), attached: link };
}

/** A token's footprint size: Custom's width and height only where it has them. */
function sizeOf(token: Pick<Token, "size" | "w" | "h">): Pick<Token, "size" | "w" | "h"> {
  return { size: token.size, ...(token.w !== undefined ? { w: token.w } : {}), ...(token.h !== undefined ? { h: token.h } : {}) };
}

/** `path`: whether the paths are compared, which they are not where the player's copy shows no path (poseRestore). */
function samePose(a: Pose, b: Pose, path = true): boolean {
  return (
    a.sceneId === b.sceneId &&
    a.x === b.x &&
    a.y === b.y &&
    a.elevation === b.elevation &&
    a.rotation === b.rotation &&
    a.squeeze === b.squeeze &&
    a.nudge?.x === b.nudge?.x &&
    a.nudge?.y === b.nudge?.y &&
    a.size === b.size &&
    a.w === b.w &&
    a.h === b.h &&
    (!path || a.path === b.path) &&
    a.attached === b.attached
  );
}

/**
 * The climb a `token.climb` makes, for its step: the end it takes as it
 * stands before the op, the floors from and to, and both ends as its
 * player is shown them (`shown`), by which their undo and redo find them.
 */
export function climbOf(before: RoomState, op: Op): ClimbRecord | undefined {
  if (op.t !== "token.climb") return undefined;
  const link = ownEntry(before.floorLinks, op.linkId);
  const pair = link && ownEntry(before.floorLinks, link.pair);
  const token = ownEntry(before.tokens, op.tokenId);
  return link && pair && token ? { tokenId: token.id, linkId: link.id, rev: link.rev, made: link.made, from: token.sceneId, to: link.to, shown: shownEndsOf(link, pair) } : undefined;
}

/**
 * A player's inverse without its fall cards (docs/design/design-v1-floors.md
 * phase 4, 4.5), on the op's step and on every undone or redone one: a
 * card is the DM's, and the step settles one only through its records
 * (`falls`), so a player's undo never puts back a card the DM settled or
 * one the room evicted, and their restore holds no key a player may not write.
 */
export function withoutFallCards(inverse: RestoreEntry[]): RestoreEntry[] {
  return inverse.some(isFallCard) ? inverse.filter((entry) => !isFallCard(entry)) : inverse;
}

function isFallCard(entry: RestoreEntry): boolean {
  return parseKey(entry.key)?.kind === "fall";
}

/**
 * The fall records a player's step keeps (4.5, D-261119-120): those of
 * roots the player received at the op whose own key stays in the step's
 * inverse, after the trap step's keys left it. Any other faller, a hidden
 * creature the walk dragged in or a trapdoor's victim that went on through
 * a hole, gets none: it crosses back only as a silent passenger does, or
 * stays where it is, and its card is never the player's to remove.
 */
export function fallsKept(falls: readonly FallRecord[] | undefined, inverse: readonly RestoreEntry[], received: Shows): FallRecord[] {
  if (!falls || falls.length === 0) return [];
  const inStep = new Set(inverse.map((entry) => entry.key));
  return falls.filter((record) => inStep.has(keys.token(record.tokenId)) && received(record.tokenId));
}

/**
 * The records an undone or redone fall carries onto the opposite stack
 * (4.5, D-261119-107): after an undo each holds the part of its card the
 * undo took off (reducer/falls.ts restoreFallCards), so its redo puts back
 * that part and no other: the whole card where it went, the card with only
 * those tokens where it stays, and none where the undo took nothing off or
 * the card had gone already (applied, dismissed or evicted), so damage
 * applied is never asked for twice. A part never names a creature the card
 * still names, since an undo takes a creature off whole. After a redo none
 * holds one: the undo trims a card by its id. `before` and `after` are the
 * room around the restore. Undo histories do not outlive a restart, so
 * every restore it reads ran by today's rule.
 */
export function fallsRestored(falls: readonly FallRecord[] | undefined, from: HistoryDirection, before: RoomState, after: RoomState): FallRecord[] | undefined {
  if (!falls || falls.length === 0) return undefined;
  return falls.map(({ card: _card, ...record }) => {
    const was = from === "undo" ? ownEntry(before.falls, record.fallId) : undefined;
    if (!was) return record;
    const now = ownEntry(after.falls, record.fallId);
    const part = now ? partTaken(was, now) : { ...was };
    return part ? { ...record, card: part } : record;
  });
}

/** The card with only the tokens it named before the undo and no longer does, or undefined where it lost none. */
function partTaken(was: Fall, now: Fall): Fall | undefined {
  const kept = new Set([now.tokenId, ...(now.riders ?? [])]);
  const [first, ...riders] = [was.tokenId, ...(was.riders ?? [])].filter((id) => !kept.has(id));
  if (first === undefined) return undefined;
  const { riders: _riders, ...rest } = was;
  return { ...rest, tokenId: first, ...(riders.length > 0 ? { riders } : {}) };
}

/** The tokens an op names, the roots of its groups (docs/design/design-v1-attach.md 8.2): every other token it moves rides on one of them. */
export function namedTokens(op: Op): string[] {
  if (op.t === "token.moveMany") return op.moves.map((m) => m.tokenId);
  return "tokenId" in op && typeof op.tokenId === "string" ? [op.tokenId] : [];
}

/** The roots a step's poses name (Pose.root). */
export function rootsOf(poses: Record<string, Pose> | undefined): Set<string> {
  return new Set(Object.entries(poses ?? {}).flatMap(([id, pose]) => (pose.root ? [id] : [])));
}

/**
 * How a step classes its passengers (Pose.silent), with `roots` the tokens
 * it named. An op's are read off `planned`, the state the move was planned
 * on, before a wall or the link pass broke any link on the way: a hidden
 * creature dragged into a wall and out of reach still carried its torch
 * along a chain no player sees. A restore's are the step's it takes back
 * (`kept`), so nothing changed since turns a silent one into one that
 * answers, through the undo and every redo after it.
 */
export type Passengers = { roots: ReadonlySet<string>; planned: RoomState } | { roots: ReadonlySet<string>; kept: Record<string, Pose>; planned: RoomState };

/** An op's passengers, by the state before it. */
export function plannedOn(before: RoomState, op: Op): Passengers {
  return { roots: new Set(namedTokens(op)), planned: before };
}

/**
 * A restore's passengers, as the step it takes back classed them, and a
 * token the step never held, which a link made since brought into the
 * restore, by how it rode in `before`, the state the restore found: a
 * torch handed to a hidden imp after the step is as silent there as one
 * the imp held all along (docs/design/design-v1-attach.md 8.3).
 */
export function keptFrom(poses: Record<string, Pose>, before: RoomState): Passengers {
  return { roots: rootsOf(poses), kept: poses, planned: before };
}

/**
 * Where each token an op or a restore touched stands in `state`, the state
 * it left, its link as the player's copy shows it, and whether it rode
 * along as a silent passenger (Passengers). Without `passengers`, each
 * token's nearest holder in the step stands for its root, in `state`.
 */
export function posesAfter(state: RoomState, inverse: RestoreEntry[], shows: Shows = () => true, passengers?: Passengers): Record<string, Pose> {
  const restoring = new Set<string>();
  for (const entry of inverse) {
    const parsed = parseKey(entry.key);
    if (parsed?.kind === "token") restoring.add(parsed.id);
  }
  const roots = passengers?.roots;
  const silent = (id: string) => {
    if (!passengers) return silentPassenger(state, id, restoring);
    const kept = "kept" in passengers ? passengers.kept[id] : undefined;
    return kept ? kept.silent === true : silentPassenger(passengers.planned, id, restoring, roots);
  };
  const poses: Record<string, Pose> = {};
  for (const id of restoring) {
    const token = state.tokens[id];
    if (!token) continue;
    const pose = poseOf(token, shows);
    if (roots?.has(id)) pose.root = true;
    if (silent(id)) pose.silent = true;
    poses[id] = pose;
  }
  return poses;
}

/**
 * Whether a token is carried in `state` under a root of the step by a chain not
 * every player sees (docs/design/design-v1-attach.md 8.3): a hidden passenger,
 * one only some players see, or a visible one with a hidden token or link
 * anywhere between it and its root, however deep, so a visible light on a
 * visible torch on a hidden imp is as silent as the torch. Such a
 * passenger never answers an undo: it rides back silently or stays. A
 * root itself never is.
 */
function silentPassenger(state: RoomState, tokenId: string, restoring: ReadonlySet<string>, roots?: ReadonlySet<string>): boolean {
  if (roots?.has(tokenId)) return false;
  let token = state.tokens[tokenId];
  const visited = new Set<string>([tokenId]);
  let open = true;
  while (token) {
    const holder = holderOf(state.tokens, token);
    if (!holder || visited.has(holder.id)) return false;
    visited.add(holder.id);
    if (!inSightOfNonOwners(state, token, {}) || !inSightOfNonOwners(state, state.tokens[holder.id]!, {})) open = false;
    if (roots ? roots.has(holder.id) : restoring.has(holder.id)) return !open;
    // Carried by a token the step did not move, it rode on no root of the step.
    if (!restoring.has(holder.id)) return false;
    token = state.tokens[holder.id];
  }
  return false;
}

/** `quiet` names the silent passengers among the entries, which the restore's checks leave alone (shared/permissions.ts). */
export type PoseRestore = { ok: true; entries: RestoreEntry[]; quiet?: string[] } | { ok: false; code: RefusalCode; message: string };

/**
 * Whether a silent passenger of the step still rides under the group now:
 * up its links, through tokens of the step, to one that is not a silent
 * passenger, the step's named tokens and their public members. One the DM
 * took off since, or whose own holder left the group, stays where it is.
 */
function stillUnder(state: RoomState, tokenId: string, restoring: ReadonlySet<string>, silent: ReadonlySet<string>): boolean {
  const visited = new Set<string>([tokenId]);
  for (let up = holderOf(state.tokens, state.tokens[tokenId]!)?.id; up !== undefined && !visited.has(up); up = state.tokens[up] ? holderOf(state.tokens, state.tokens[up]!)?.id : undefined) {
    visited.add(up);
    if (!restoring.has(up)) return false;
    if (!silent.has(up)) return true;
  }
  return false;
}

/**
 * The restore for a step of a player's token moves or resizes (features
 * 13): each token goes back to where and how big the step found it, with
 * the path of its turn as it was there (features 4), and everything else
 * about it stays as it is now, so damage the DM dealt since survives the
 * undo. It is refused only when the token stands somewhere other than
 * where the step left it, at another size, or its path is not what the
 * step left, because someone moved or resized it since, to another scene
 * or away and back included, or marked its move. It never puts a token
 * back on another scene, only in its place on this one, but for a climb's
 * (UndoEntry.climb), which takes the climber, what rode with it and their
 * areas back across the stairs between the climb's two floors, and a
 * fall's (UndoEntry.falls), which does the same between each record's.
 *
 * A token the player cannot see now answers as if it were gone, before its
 * position is looked at, so a refusal never tells a player that a creature
 * hidden from them has moved. Its path is looked at only while their copy
 * shows one (`pathShown`): a path of a row they cannot see, or of a turn
 * gone by, never reaches them, so a refusal never tells a player that the
 * DM marked a leg there (docs/design/design-v1-attach.md 8.3). The restore is
 * guarded by the token's value now, like every other (design 7.7), and
 * replays the same way.
 */
export function poseRestore(state: RoomState, step: UndoEntry & { poses: Record<string, Pose> }, visible: (tokenId: string) => boolean, pathShown: (tokenId: string) => boolean = () => true): PoseRestore {
  const tokens: { key: string; before: Token; current: Token; left: Pose | undefined }[] = [];
  const quiet: RestoreEntry[] = [];
  const quietIds: string[] = [];
  const restoring = new Set<string>();
  for (const entry of step.entries) {
    const parsed = parseKey(entry.key);
    if (parsed?.kind === "token") restoring.add(parsed.id);
  }
  const silent = new Set([...restoring].filter((id) => step.poses[id]?.silent === true));
  const crosses = crossing([...(step.climb ? [step.climb] : []), ...(step.falls ?? [])]);
  const across = step.climb !== undefined || (step.falls?.length ?? 0) > 0;
  for (const entry of step.entries) {
    const parsed = parseKey(entry.key);
    // An attach's rows and the turn's list stay as they are: the undo takes back the link and the seat only (docs/design/design-v1-attach.md 8.3).
    if (parsed?.kind === "encounter") continue;
    // A climb's or a fall's areas go back with the creatures they follow now, read from the room once those are known (below), not from the step.
    if (across && parsed?.kind === "template") continue;
    if (parsed?.kind !== "token") return { ok: false, code: "invalid", message: "only token moves and resizes undo this way" };
    const current = state.tokens[parsed.id];
    const before = entry.value as Token | null | undefined;
    // A walk the op took off only because its creature left the turn under way (shared/reducer/tx.ts dropWalk) is
    // bookkeeping: the undo neither checks that creature nor puts the walk back (D-261121-128).
    if (walkDroppedOnly(before, step.poses[parsed.id])) continue;
    // A silent passenger of the step rides back quietly while it is still under the group, and is left as it is otherwise,
    // gone or not. Either way it never answers (docs/design/design-v1-attach.md 8.3).
    if (silent.has(parsed.id)) {
      const back = current && stillUnder(state, parsed.id, restoring, silent) ? quietlyBack(current, before, step.poses[parsed.id], visible, crosses) : null;
      if (back && current) {
        quiet.push({ key: entry.key, value: back, expectHash: guardHash(entry.key, current) });
        quietIds.push(parsed.id);
      }
      continue;
    }
    // A passenger gone since, or one the player cannot see now and no longer under the group, is left out: it rode
    // along, and no answer reads it.
    if ((!current || !visible(parsed.id)) && before?.attached && restoring.has(before.attached.to)) continue;
    if (!current || !visible(parsed.id)) return { ok: false, code: "gone", message: "that is not here" };
    if (!before) return { ok: false, code: "invalid", message: "only token moves and resizes undo this way" };
    tokens.push({ key: entry.key, before, current, left: step.poses[parsed.id] });
  }
  if (tokens.some((t) => !t.left || !samePose(poseOf(t.current, visible), t.left, pathShown(t.current.id)))) return { ok: false, code: "invalid", message: MOVED_SINCE };
  const moved = [...tokens.map((t) => ({ key: t.key, value: putBack(t.current, t.before, (id) => state.tokens[id] !== undefined, crosses), expectHash: guardHash(t.key, t.current) })), ...quiet];
  return {
    ok: true,
    entries: [...moved, ...(across ? areasAcross(state, moved) : [])],
    ...(quietIds.length > 0 ? { quiet: quietIds } : {}),
  };
}

/**
 * Whether the step changed a token only by taking its walk off: the same
 * floor, place, size and link before and after (`left`), a walk before and
 * none after. Only the walk's end with its turn does that (Tx.dropWalk),
 * since every move and resize of a player's step changes its place, size
 * or link.
 */
function walkDroppedOnly(before: Token | null | undefined, left: Pose | undefined): boolean {
  if (!before || !left || before.path === undefined || left.path !== "null") return false;
  return samePose(poseOf(before, () => true), left, false);
}

/**
 * Whether a climb's restore may take a creature from one floor to the
 * other (docs/design/design-v1-floors.md phase 2, 8): only between the two
 * floors it joined, either way, so an undo and a redo both cross. A fall's
 * record crosses as a climb does, each between its own two floors (phase
 * 4, 4.5). A step that is neither never changes a floor.
 */
function crossing(ways: readonly Pick<ClimbRecord, "from" | "to">[]): (now: string, back: string) => boolean {
  return (now, back) => now !== back && ways.some((way) => (now === way.from && back === way.to) || (now === way.to && back === way.from));
}

/**
 * A silent passenger's way back (docs/design/design-v1-attach.md 8.3): by the
 * displacement the step gave it, its own holder's actual move, from
 * wherever it sits now, so a visible torch on an invisible holder floats
 * back as it floated out. Its path goes back with it only where it still
 * stands as the step left it. Null when it has nothing to take back. It
 * keeps the nudge it has now, which the reducer's pass keeps only where it
 * still holds (docs/design/design-v1-snap-off.md 5.5).
 */
function quietlyBack(current: Token, before: Token | null | undefined, left: Pose | undefined, shows: Shows, crosses: (now: string, back: string) => boolean): Token | null {
  if (!before || !left || current.sceneId !== left.sceneId) return null;
  // A climb's passenger crosses back to the floor it left by the same offsets (docs/design/design-v1-floors.md phase 2, 8).
  const across = crosses(left.sceneId, before.sceneId);
  if (before.sceneId !== left.sceneId && !across) return null;
  const dx = left.x - before.x;
  const dy = left.y - before.y;
  const dz = left.elevation - before.elevation;
  const still = samePose(poseOf(current, shows), left);
  if (!across && dx === 0 && dy === 0 && dz === 0 && !still) return null;
  const out: Token = { ...current, sceneId: before.sceneId, x: current.x - dx, y: current.y - dy, elevation: current.elevation - dz };
  delete out.squeeze;
  if (still) {
    if (before.path) out.path = before.path;
    else delete out.path;
  }
  return out;
}

/**
 * The token as it is now, back where it stood before, at the size it had,
 * with the path it had there: the leg the move added, or the resize's stop,
 * goes with it. So does a squeeze: undoing a move into a corridor takes it
 * off, and undoing one out of it puts it back. So does where it was drawn
 * in its box: undoing a drop between squares from a square leaves none.
 * So does its floor, where a climb crossed (`crosses`): the ground under
 * both ends is fixed while the stairs stand (D-261109-106), so its place
 * there is on the ground as it is now.
 */
function putBack(current: Token, before: Token, exists: (tokenId: string) => boolean, crosses: (now: string, back: string) => boolean): Token {
  const { path: _path, squeeze: _squeeze, nudge: _nudge, w: _w, h: _h, attached: _attached, ...rest } = current;
  const out: Token = { ...rest, ...placeOf(before), ...sizeOf(before) };
  if (crosses(current.sceneId, before.sceneId)) out.sceneId = before.sceneId;
  if (before.path) out.path = before.path;
  // The link goes back with the seat (docs/design/design-v1-attach.md 8.3). One to a holder the player cannot see now comes back
  // too, and the link pass keeps it only where it holds, so the player's answer is the one with no hidden holder at all.
  // One to a holder deleted since stays off, since a player's restore never refuses on a link.
  if (before.attached && exists(before.attached.to)) out.attached = before.attached;
  return out;
}

/** The refusal of a move's or a resize's undo. Like CHANGED_SINCE, it does not say who. */
export const MOVED_SINCE = "it was moved or resized since";
/** Why a player's undo of a step a trap stopped or told them about is refused (docs/design/design-v1-traps.md 6.5). */
export const TRAPPED_ON_THE_WAY = "something happened on the way. Ask the DM";

/** The refusal of an undo meant for a step that is no longer the newest, undone or covered by another device's change. */
export const NOT_NEWEST = "could not undo that move: it is no longer your newest change";

/**
 * One restore that undoes `older` and then `newer`, which was applied after
 * it, or null when the two cannot be one step. An entity both touched goes
 * back to the value it had before `older`, guarded by what `newer` left
 * there, because that is what it holds now when nobody else has changed it
 * since.
 *
 * That chain holds only if nobody changed the entity between the two ops
 * either: what `newer` found there must be what `older` left, which is what
 * the older entry's guard describes. Another DM painting the same chunk in
 * the middle of a stroke breaks it, and a merged step would then restore
 * over their paint without a word. Such an op starts a new step instead, so
 * each undo checks its own guard and the older one refuses.
 */
export function mergeInverses(older: RestoreEntry[], newer: RestoreEntry[]): RestoreEntry[] | null {
  const byKey = new Map(older.map((e) => [e.key, e]));
  for (const entry of newer) {
    const first = byKey.get(entry.key);
    if (!first) {
      byKey.set(entry.key, entry);
      continue;
    }
    if (!guardMatches(first, entry.value ?? null)) return null;
    const { value: _later, ...guard } = entry;
    byKey.set(entry.key, { ...guard, value: first.value });
  }
  return [...byKey.values()];
}
