import { collectionOf, compareLogIds, holderTileKey, parseKey, readEntity, revOf, keys, type EntityKey } from "../keys.ts";
import { cutLine, DM_LINE_BASE, dmNumbered, droppedLines, lineNumber, MAX_ASKED, MAX_LOG, neverRead, PARTY_LINE_BASE, PARTY_SLOT, partyIndex, rosterRanks, withCheck } from "../logRings.ts";
import { checksName, dmCharacters, logsByAudience, marksChecks, meetsNumbers } from "../migrate.ts";
import type {
  CheckMarks,
  Actor,
  Character,
  Effect,
  FogTile,
  LogEntry,
  LogEvent,
  LineParts,
  Numbering,
  RoomClock,
  RoomMeta,
  RoomState,
  Scene,
  Token,
  TokenKind,
  Viewer,
} from "../model.ts";
import { characterOnLine, hashValue, lineReader, listsStripped, playerAnswers, seenMark, type CharacterOnLine, type LineReach, type SeenMark } from "../project.ts";
import type { ActorTarget, RefusalCode, RestoreEntry } from "../protocol.ts";
import { autoWallsOf } from "../rules/autoWalls.ts";
import { decodeTile } from "../rules/fog.ts";
import type { ActorEvent } from "../rules/hp.ts";
import { markFinished, markWritable } from "../writable.ts";
import { Book, type Reminder } from "./reminded.ts";
import { characterPlaysAs } from "../players.ts";
import { namesPrototypeMember, ownEntry, readsOwnKeys } from "../records.ts";
import { compareById } from "../order.ts";

/**
 * The envelope the server stamps on every op: the only source of time and
 * derived ids (design 2). Replay adds `opVersion`, the version the op was
 * stored with, so an older op keeps a rule it was applied under where the
 * reducer's own output changed since (shared/migrate.ts). Live ops leave it
 * out and take today's rules.
 */
export type Env = {
  seq: number;
  at: string;
  opVersion?: number;
  /**
   * The op as it would apply with no trap step (docs/design/design-v1-traps.md
   * 6.7): what the server's limits measure, so a trap going off never
   * changes whether an op passes. Never stored and never replayed.
   */
  withoutTraps?: true;
  /**
   * An op that takes the room's count as it stands without moving it
   * (server/rooms/counted.ts): the server's own explore, remember and music
   * ops. Its `seq` is a number an answered op may hold already, so a line it
   * wrote could share that op's id. None writes one, and Tx refuses any it
   * tries (UNCOUNTED_LINE). Replay sets it from the row's op version.
   */
  uncounted?: true;
};

/** The refusal of a log or trap line written under an uncounted envelope (Env.uncounted). */
export const UNCOUNTED_LINE = "an op that does not move the room count writes no log line";

export { DM_LINE_BASE, MAX_LOG } from "../logRings.ts";

export class Refuse extends Error {
  code: RefusalCode;
  constructor(code: RefusalCode, message: string) {
    super(message);
    this.code = code;
  }
}

export function gone(what: string): Refuse {
  return new Refuse("gone", `${what} is not here`);
}

export function invalid(message: string): Refuse {
  return new Refuse("invalid", message);
}

/** A thing with the named fields as sent, one that was not sent taken away, and every other field as it stands. */
export function withFields<T extends object>(there: T, sent: T, only: readonly (keyof T)[]): T {
  const next = { ...there };
  for (const field of only) {
    if (sent[field] === undefined) delete next[field];
    else next[field] = sent[field];
  }
  return next;
}

/**
 * What a put of a light, a stamp, a label or a pin stores: the thing as
 * sent, or from change format 80 the one that stands with the fields the
 * put is about (`only`), so another DM's change to the rest stays. One deleted meanwhile stays
 * deleted, refused in words, since a page says nothing of a thing that is
 * gone.
 */
export function putOver<T extends object>(what: "light" | "stamp" | "label" | "pin", there: T | undefined, sent: T, only: readonly (keyof T)[] | undefined): T {
  if (only === undefined) return sent;
  if (!there) throw invalid(`Not saved. That ${what} was deleted.`);
  return withFields(there, sent, only);
}

/** The refusal of a new entity whose id names a member of Object.prototype (checkNewId). */
export const RESERVED_ID = "that id is reserved";

/**
 * Refuses a new entity whose id names a member of Object.prototype
 * (records.ts), such as "constructor", which the server's and the clients'
 * own maps keyed by entity id would read as the prototype's member. Writing
 * "__proto__" would set the record's prototype rather than add an entry.
 * Ops stored before ids were checked made such ids, a handout named
 * "constructor" or a token whose "__proto__" set the prototype of the
 * room's tokens until their next copy, and replay makes them again.
 */
function checkNewId(id: string, env: Env): void {
  if (readsOwnKeys(env.opVersion) && namesPrototypeMember(id)) throw invalid(RESERVED_ID);
}

/** The refusal of an op that would write more log lines than a line's number can count (Tx.sharedIndex, Tx.dmIndex). */
export const TOO_MANY_LINES = "That step writes too many log lines at once.";

/** The largest number a log line takes within its op: six digits, as a line id's schema allows. */
const MAX_LINE_INDEX = 999_999;

export type ResolvedActor = {
  holder: "token" | "character";
  id: string;
  actor: Actor;
  /** The creature kind the HP rules care about: a character is a PC, and one that is the DM's own an NPC (shared/players.ts characterPlaysAs). */
  kind: TokenKind;
  token?: Token;
  character?: Character;
};

/**
 * One op's working set: a copy-on-write view of the state that records the
 * value every touched entity had before, bumps revs, flags the `global`
 * cases from design 7.2 step 8, and numbers log entries from the envelope.
 *
 * Handlers never mutate entity objects. They build new ones and `write` them,
 * so untouched entities keep their identity for the client's rendering.
 */
export class Tx {
  state: RoomState;
  /** The room as the op found it, which no write changes. */
  readonly initial: RoomState;
  readonly env: Env;
  readonly actor: Viewer;
  global = false;
  log: LogEntry[] = [];
  private readonly copied = new Set<keyof RoomState>();
  private readonly before = new Map<EntityKey, unknown>();
  private readonly order: EntityKey[] = [];
  /** Keys this op wrote only for bookkeeping (see bumpWalls), which its inverse leaves out. */
  private readonly bookkeeping = new Set<EntityKey>();
  /** Whether the op passed a concentration check, or took such an answer back or brought it again, which only the check's line tells. */
  answered = false;
  /** The tokens whose walk dropWalk took off, by key. */
  private readonly droppedWalks = new Set<EntityKey>();
  private logIndex = 0;
  private dmLineIndex = 0;
  /**
   * The lines this op wrote whose readers wait for its end (settleLog), in
   * the order written: each line some player may read, numbered with the
   * shared lines for now, an event line with the DM's number it takes should
   * no player or only some read it then, and the players' trap lines, which
   * count with the shared lines.
   */
  private readonly unsettled: ({ line: LogEntry; dmIndex: number } | { trapSeen: LogEntry })[] = [];
  private settled = false;
  /** The record of the running turn's reminders as the op has it so far (reminded.ts), read from the room when first needed. */
  private book: Book | null = null;
  /** The reminders the op wrote, each with the record of the turn it belongs to. */
  private readonly reminders = new Map<LogEntry, { book: Book; reminder: Reminder }>();
  private readonly frozenReach = new Map<LogEntry, LineReach>();

  constructor(state: RoomState, actor: Viewer, env: Env) {
    this.initial = state;
    this.state = { ...state };
    markWritable(this.state);
    this.actor = actor;
    this.env = env;
  }

  /**
   * The op is done: its state and the collections it copied take no more
   * writes, so the rules' caches may keep answers about them (writable.ts).
   */
  finish(): void {
    this.settleLog();
    markFinished(this.state);
    for (const name of this.copied) markFinished(this.state[name] as object);
  }

  read(key: EntityKey): unknown {
    return readEntity(this.state, key);
  }

  private collection<K extends keyof RoomState>(name: K): RoomState[K] {
    if (!this.copied.has(name)) {
      const current = this.state[name];
      this.state[name] = (Array.isArray(current) ? [...current] : { ...(current as object) }) as RoomState[K];
      markWritable(this.state[name] as object);
      this.copied.add(name);
    }
    return this.state[name];
  }

  write(key: EntityKey, value: unknown): void {
    this.bookkeeping.delete(key);
    this.put(key, value);
  }

  /**
   * Moves a scene's walls version forward, so the rules caches keyed on it
   * (walls, area coverage) drop what they hold. The version only ever goes
   * up: a cache keyed on a version it saw before would serve walls that are
   * gone.
   *
   * This is bookkeeping, not an edit, so it stays out of the op's inverse
   * unless the op also changed the scene for real. Otherwise every build op
   * would put the scene in its undo guard, and a second DM device painting
   * another corner of the map would block this one's undo (design 7.7).
   */
  bumpWalls(sceneId: string): void {
    const scene = this.scene(sceneId);
    this.writeBookkeeping(keys.scene(scene.id), { ...scene, wallsVersion: scene.wallsVersion + 1 });
  }

  /**
   * Writes something the op changes only as bookkeeping, which its inverse
   * leaves out unless the op also wrote the key for real: the walls
   * version, and the party's explored layer, which has no undo at all
   * (docs/design/design-v1-maps-vision.md 4.3.3).
   */
  writeBookkeeping(key: EntityKey, value: unknown): void {
    if (!this.before.has(key)) this.bookkeeping.add(key);
    this.put(key, value);
  }

  private put(key: EntityKey, value: unknown): void {
    const parsed = parseKey(key);
    if (!parsed) throw new Error(`unknown entity key ${key}`);
    const line = parsed.kind === "log" || parsed.kind === "trapLog" || parsed.kind === "trapSeen";
    const at = line ? lineAt(this.state[parsed.kind] ?? [], parsed.id, value === null) : -1;
    const prev = line ? (at >= 0 ? this.state[parsed.kind]![at]! : null) : readEntity(this.state, key);
    if (!this.before.has(key)) {
      this.before.set(key, prev);
      this.order.push(key);
    }
    let next = value;
    if (next !== null && parsed.kind !== "meta" && parsed.kind !== "encounterHistory" && parsed.kind !== "saveOutcome" && !isLine(parsed.kind)) {
      next = { ...(next as object), rev: (revOf(prev) ?? 0) + 1 };
    }
    switch (parsed.kind) {
      case "meta":
        if (next === null) throw new Error("the room meta cannot be removed");
        this.state.meta = next as RoomMeta;
        break;
      case "encounter":
        this.state.encounter = (next as RoomState["encounter"]) ?? null;
        break;
      case "encounterHistory":
        this.state.encounterHistory = (next as RoomState["encounterHistory"]) ?? [];
        break;
      case "clock":
        // No clock is no field (keys.ts writeEntity), so an undone start leaves the room as it was.
        if (next === null) delete this.state.clock;
        else this.state.clock = next as RoomClock;
        break;
      case "playing":
        // Absent and null are both silence (docs/design/design-v1-music.md 6.1). Its rev counts every write, which a tick's `from` names.
        this.state.playing = (next as RoomState["playing"]) ?? null;
        break;
      case "numbering":
        // As the clock: none made is no field (keys.ts writeEntity).
        if (next === null) delete this.state.numbering;
        else this.state.numbering = next as Numbering;
        break;
      case "log":
      case "trapLog":
      case "trapSeen": {
        // A DM line counts past its op's shared lines (addLog), so a later shared line of the op goes before it, in id
        // order, as the client's copy keeps it (keys.ts withLine).
        const log = this.collection(parsed.kind);
        if (next === null) {
          if (at >= 0) log.splice(at, 1);
        } else if (at >= 0) {
          log[at] = next as LogEntry;
        } else {
          log.splice(lineSlot(log, parsed.id), 0, next as LogEntry);
        }
        break;
      }
      default: {
        const name = collectionOf(key);
        if (!name) throw new Error(`unknown entity key ${key}`);
        const map = this.collection(name) as Record<string, unknown>;
        const id = mapIdOf(parsed);
        if (next === null) delete map[id];
        else {
          if (prev === null) checkNewId(id, this.env);
          map[id] = next;
        }
      }
    }
    if (isGlobalChange(parsed.kind, prev, next) || changesRise(parsed.kind, prev, next)) this.global = true;
  }

  remove(key: EntityKey): void {
    this.write(key, null);
  }

  /**
   * Takes the walk off a creature outside the turn under way, as every op
   * from version 65 ends (shared/migrate.ts walksEndWithTurn): a mount that
   * left its rider's turn, or a walk of the turn a room stored before then.
   * It is written as any change is, and the key joins `walksDropped`, so a
   * player's undo step and its pose checks can leave the walk's removal out
   * (Applied.walksDropped).
   */
  dropWalk(tokenId: string): void {
    const key = keys.token(tokenId);
    const token = readEntity(this.state, key) as Token | null;
    if (!token || token.path === undefined) return;
    const { path: _path, ...rest } = token;
    this.write(key, rest);
    this.droppedWalks.add(key);
  }

  /** The tokens whose walk dropWalk took off in this op, by key. */
  walksDropped(): ReadonlySet<EntityKey> {
    return this.droppedWalks;
  }

  /**
   * Takes DM lines out of the log for `sys.shed` (shared/reducer/shed.ts)
   * in one pass, each written as any removed line is, and keeps the newest
   * as `dmLogShed`. That field is bookkeeping as `reminded` is: no key names
   * it, so no projection, undo guard or size measure reads it.
   */
  shedLines(ids: readonly string[]): void {
    if (ids.length === 0) return;
    this.writeLog(ids.map((id) => [id, null] as const));
    this.state.dmLogShed = ids.at(-1)!;
  }

  /**
   * Appends a log entry with an id derived from the envelope, so a replay
   * never inserts it twice. The log keeps each audience's lines apart
   * (shared/logRings.ts), each fixed by who reads the line in the room as
   * the op leaves it (settleLog). Until then the op reads its lines in the
   * order it wrote them, a line no player could ever read (neverRead) the
   * DM's at once, and the rest counted with the shared lines. Ops stored
   * before op version 19 kept one ring for every line, numbered in order,
   * and replay so.
   */
  addLog(entry: Omit<LogEntry, "id" | "at">): LogEntry {
    if (!logsByAudience(this.env.opVersion)) {
      const full = this.appendLine(entry, this.sharedIndex());
      const log = this.collection("log");
      for (const old of log.slice(0, Math.max(0, log.length - MAX_LOG))) this.write(keys.log(old.id), null);
      return full;
    }
    const event = entry.kind === "event" && entry.data !== undefined;
    // A line no player reads is the DM's alone at once, and keeps no list of who saw, as a settled DM line keeps none (settleLog).
    if (event && neverRead(entry.data!)) return this.appendLine({ ...entry, data: listsStripped(entry.data!) }, this.dmIndex(), cutLine);
    const line = this.appendLine(entry, this.sharedIndex());
    this.unsettled.push({ line, dmIndex: event ? this.dmIndex() : -1 });
    return line;
  }

  /**
   * Fixes the audience of every line the op wrote by the real projection of
   * the room as the op leaves it (lineReach), so a line counts for exactly
   * the players who read it when it arrives:
   *
   * - A line every player may read counts on from 0 in the op, with the
   *   players' trap lines, and with the readers of each part not all of them
   *   could read (LineParts).
   * - A line no player could read counts on from DM_LINE_BASE, as the DM's
   *   trap lines do, so it never moves the id of a line a player gets, and
   *   is cut to its ring's bound (cutLine). Each event line took its number
   *   there when written, so the DM's lines keep the op's order.
   * - A line only some players could read is such a DM line, and each
   *   reader gets a copy of their own: the line as they read it, naming the
   *   DM line it copies, cut as DM lines are, in that reader's own run from
   *   PARTY_LINE_BASE, so the ids each player gets in one op count on
   *   without a gap whatever the op wrote for others. A reader whose run of
   *   PARTY_SLOT is full in this op gets no more copies, a cap only an op
   *   ending thousands of effects on creatures they alone see comes near,
   *   and each other reader's copies and the DM line stay as they are.
   * - An area's reminder is not written when every reader already read a
   *   matching one this turn (reminded.ts). One every player reads is held
   *   back only by one every player read, so it reaches each player alike
   *   whatever any of them read before as their own copy, and may remind
   *   such a player again. A party line's copies go only to the readers
   *   who still need it, each counting only their own.
   *
   * Each ring then drops only its own oldest, once, so a line never pushes
   * out one a viewer holds who could not read it.
   *
   * An HP line's source is stored as its reach gives it (`data`): a shared
   * line's the DM's pair and every reader's own view, and a DM line's the
   * DM's view alone (docs/design/design-v1-damage-source.md 3.4), so every
   * such line is written again, or it would keep every creature its writer
   * recorded.
   */
  private settleLog(): void {
    if (this.settled || !logsByAudience(this.env.opVersion)) return;
    this.settled = true;
    const reachOf = lineReader(this.state, this.env.opVersion);
    const reaches = this.unsettled.map((u): LineReach | null => {
      if (!("line" in u) || u.line.kind !== "event") return null;
      const frozen = this.frozenReach.get(u.line);
      if (frozen) return frozen;
      if (!this.reminders.has(u.line)) return reachOf(u.line);
      return dmNumbered(u.line.id) ? { audience: "dm" } : reachOf(u.line);
    });
    // A reminder settles here even when every reader gets it, so the record learns who read it.
    if (this.reminders.size > 0 || reaches.some((r) => r !== null && (r.audience !== "shared" || r.parts !== undefined || r.data !== undefined))) {
      // Only an op whose trap step wrote a players' line meets their log, which a room from before traps lacks.
      const held = new Set<LogEntry>(this.unsettled.some((u) => "trapSeen" in u) ? this.collection("trapSeen") : []);
      const writes: LogWrite[] = [];
      for (const u of this.unsettled) {
        if ("line" in u) writes.push([u.line.id, null]);
        else if (held.has(u.trapSeen)) this.write(keys.trapSeen(u.trapSeen.id), null);
      }
      const write = (entry: Omit<LogEntry, "id" | "at">, index: number, fit?: (line: LogEntry) => LogEntry): LogEntry => {
        const line = this.lineOf(entry, index, fit);
        writes.push([line.id, line]);
        return line;
      };
      const ranks = rosterRanks(this.state.members);
      const copies = new Map<string, number>();
      const settled = new Map<LogEntry, LogEntry[]>();
      let index = 0;
      this.unsettled.forEach((u, i) => {
        if (!("line" in u)) {
          // A trap line its ring dropped in this same op stays dropped.
          if (held.has(u.trapSeen)) {
            const id = this.lineId(index);
            this.write(keys.trapSeen(id), { ...u.trapSeen, id });
          }
          index++;
          return;
        }
        const { id: _id, at: _at, ...entry } = u.line;
        const reminded = this.reminders.get(u.line);
        const reach = reminded ? reminded.book.narrow(reminded.reminder, reaches[i]!) : (reaches[i] ?? { audience: "shared" });
        if (reach === null) {
          settled.set(u.line, []);
          return;
        }
        const stored = reach.data ? { ...entry, data: reach.data } : entry;
        // The reach tells who reads each part of the event. What the room keeps of a check goes with every line of it.
        const check = entry.parts?.check ? { check: entry.parts.check } : undefined;
        if (reach.audience === "shared") {
          settled.set(u.line, [write(reach.parts ? { ...stored, parts: { ...reach.parts, ...check } } : stored, index++)]);
          reminded?.book.record(reminded.reminder, "shared");
          return;
        }
        // The copies name who read it, so the DM's line keeps no list of who saw it (docs/design/design-v1-per-player-vision.md 6.5).
        const dmLine = write(stored.data ? { ...stored, data: listsStripped(stored.data) } : stored, u.dmIndex, cutLine);
        const lines = [dmLine];
        const readers: string[] = [];
        if (reach.audience === "party") {
          for (const [reader, view, parts] of reach.views) {
            const count = copies.get(reader) ?? 0;
            if (count >= PARTY_SLOT) continue;
            copies.set(reader, count + 1);
            lines.push(write({ kind: entry.kind, to: [reader], data: view, copyOf: dmLine.id, ...(parts || check ? { parts: { ...parts, ...check } } : {}) }, partyIndex(ranks.get(reader)!, count), cutLine));
            readers.push(reader);
          }
        }
        settled.set(u.line, lines);
        reminded?.book.record(reminded.reminder, reach.audience === "dm" ? "dm" : readers);
      });
      this.writeLog(writes);
      this.log = this.log.flatMap((e) => settled.get(e) ?? [e]);
      // A number a line held only until now was never in the room, so the op never touched it.
      const inLog = new Set(this.state.log.map((e) => e.id));
      const unused = new Set<EntityKey>();
      for (const u of this.unsettled) {
        const key = "line" in u ? keys.log(u.line.id) : keys.trapSeen(u.trapSeen.id);
        const gone = "line" in u ? !inLog.has(u.line.id) : readEntity(this.state, key) === null;
        if (this.before.get(key) === null && gone) unused.add(key);
      }
      for (const key of unused) this.before.delete(key);
      if (unused.size > 0) {
        let kept = 0;
        for (const key of this.order) if (!unused.has(key)) this.order[kept++] = key;
        this.order.length = kept;
      }
    }
    this.writeLog(droppedLines(this.collection("log"), this.state.members).map((id) => [id, null]));
    this.keepReminders();
  }

  /**
   * Keeps the record of the turn running as the op leaves it (reminded.ts)
   * in the room. It is no entity: no key names it, so no projection, undo
   * guard or size measure ever reads it, and replay rebuilds it from the
   * snapshot it was stored in.
   */
  private keepReminders(): void {
    if (!this.book?.changed) return;
    const value = this.book.value(this.state.members);
    if (value) this.state.reminded = value;
    else delete this.state.reminded;
  }

  /**
   * Writes lines of the room log as `write` would one at a time, in their
   * order, in one pass over the log, so an op that writes or drops
   * thousands of lines, such as a turn that ends every effect in a large
   * room, takes time in proportion to them rather than to their square.
   */
  private writeLog(writes: readonly LogWrite[]): void {
    if (writes.length === 0) return;
    const log = this.collection("log");
    const last = new Map<string, LogEntry | null>();
    for (const [id, line] of writes) {
      const key = keys.log(id);
      this.bookkeeping.delete(key);
      if (!this.before.has(key)) {
        this.before.set(key, lineIn(log, id));
        this.order.push(key);
      }
      last.set(id, line);
    }
    const added = [...last.values()].filter((line): line is LogEntry => line !== null).sort((a, b) => compareLogIds(a.id, b.id));
    const next: LogEntry[] = [];
    let i = 0;
    for (const e of log) {
      if (last.has(e.id)) continue;
      while (i < added.length && compareLogIds(added[i]!.id, e.id) < 0) next.push(added[i++]!);
      next.push(e);
    }
    while (i < added.length) next.push(added[i++]!);
    markWritable(next);
    this.state.log = next;
  }

  /**
   * The number of the op's next line counted with the shared lines, which
   * stay below PARTY_LINE_BASE, where the copies' runs start. An op that
   * would write more is refused: the most an op writes in play is about
   * one a removed effect, some 80,000 in the largest room (logRings.ts).
   * Ops stored before op version 19 numbered every line this way, and
   * replay as they were.
   */
  private sharedIndex(): number {
    if (this.logIndex >= PARTY_LINE_BASE && logsByAudience(this.env.opVersion)) throw invalid(TOO_MANY_LINES);
    return this.logIndex++;
  }

  /** The number of the op's next DM line, from DM_LINE_BASE, refused past the six digits a line's number may have. */
  private dmIndex(): number {
    if (DM_LINE_BASE + this.dmLineIndex > MAX_LINE_INDEX) throw invalid(TOO_MANY_LINES);
    return DM_LINE_BASE + this.dmLineIndex++;
  }

  /** Writes a log line numbered `index` in this op, as `fit` makes it, and keeps it for the archive. */
  private appendLine(entry: Omit<LogEntry, "id" | "at">, index: number, fit?: (line: LogEntry) => LogEntry): LogEntry {
    const full = this.lineOf(entry, index, fit);
    this.write(keys.log(full.id), full);
    this.log.push(full);
    return full;
  }

  /** A log line numbered `index` in this op, as `fit` makes it. */
  private lineOf(entry: Omit<LogEntry, "id" | "at">, index: number, fit: (line: LogEntry) => LogEntry = (line) => line): LogEntry {
    return fit({ id: this.lineId(index), at: this.env.at, ...entry });
  }

  /** A line's id from the envelope, refused under an uncounted one, whose number another op's lines may hold (Env.uncounted). */
  private lineId(index: number): string {
    if (this.env.uncounted === true) throw invalid(UNCOUNTED_LINE);
    return `${this.env.seq}:${index}`;
  }

  addEvent(data: LogEvent, check?: CheckMarks): LogEntry {
    return this.addLog({ kind: "event", data, ...(check ? { parts: { check } } : {}) });
  }

  addCorrection(data: Extract<LogEvent, { type: "correction" }>, views: [string, LogEvent, LineParts][]): void {
    const line = this.addEvent(data);
    this.frozenReach.set(line, views.length ? { audience: "party", views } : { audience: "dm" });
  }

  /**
   * Writes an area's reminder (areaTriggers.ts) for the turn running now,
   * so a turn's end written before Next starts the next turn is the ending
   * turn's. The op's end holds it back from each reader who already read a
   * matching one this turn (settleLog, reminded.ts). Only ops from op
   * version 19 keep the record. Older ones read the log before writing.
   */
  addReminder(data: Extract<LogEvent, { type: "area" }>, once: boolean): void {
    const line = this.addEvent(data);
    if (!logsByAudience(this.env.opVersion)) return;
    this.book ??= new Book(this.state.reminded);
    this.reminders.set(line, { book: this.book, reminder: { templateId: data.templateId, tokenId: data.tokenId, trigger: data.trigger, once } });
    // A reminder no player could ever read took the DM's number at once (addLog), and settles with the rest, as the DM's.
    if (dmNumbered(line.id)) this.unsettled.push({ line, dmIndex: Number(line.id.slice(line.id.indexOf(":") + 1)) });
  }

  /** A turn starts: Next, the removal of the acting row, or Previous. Its reminders start an empty record (reminded.ts). */
  startTurn(): void {
    if (logsByAudience(this.env.opVersion)) this.book = new Book(undefined, true);
  }

  /**
   * Appends a line to one of the trap logs (docs/design/design-v1-traps.md 6.3),
   * numbered from the envelope, so lines of every log sort together and a
   * replay never writes one twice. The players' lines share the shared
   * log's count, since every player gets both. The DM's lines count on
   * their own from DM_LINE_BASE, with the room log's DM lines, so a line
   * only the DM sees never moves the id of a later line a player gets, and
   * the DM's merged log never meets two lines with one id. Each log keeps
   * only its own newest `keep`, so a line one audience cannot see never
   * pushes out one it could. Trap lines never reach the stored log. A
   * players' line may take a new number when the op is done, with the
   * shared lines it counts among (settleLog), so only the DM's are named
   * elsewhere, as an occurrence names its line.
   */
  addTrapLine(ring: "trapLog" | "trapSeen", data: LogEvent, keep: number): LogEntry {
    const index = ring === "trapLog" ? this.dmIndex() : this.sharedIndex();
    const line: LogEntry = { id: this.lineId(index), at: this.env.at, kind: "event", data };
    const key = ring === "trapLog" ? keys.trapLog : keys.trapSeen;
    this.write(key(line.id), line);
    if (ring === "trapSeen") this.unsettled.push({ trapSeen: line });
    const lines = this.collection(ring);
    for (const old of lines.slice(0, Math.max(0, lines.length - keep))) this.write(key(old.id), null);
    return line;
  }

  /**
   * The creature a line is about, as every line about one names it: a token
   * with whether players who do not own it could see it now, after this op's
   * own changes (design 7.3), and on a per-player scene which sight holders
   * could (project.ts seenMark), or a character, beside the token players
   * read it by where that token does not say whose it is (characterOnLine).
   */
  about(resolved: ResolvedActor): ({ tokenId: string } & SeenMark) | CharacterOnLine {
    if (resolved.holder === "token") {
      const token = ownEntry(this.state.tokens, resolved.id);
      return token ? { tokenId: resolved.id, ...seenMark(this.state, token, this.env, "here") } : { characterId: resolved.id };
    }
    const character = ownEntry(this.state.characters, resolved.id);
    if (!character) return { characterId: resolved.id };
    return characterOnLine(this.state, character, resolved.token && ownEntry(this.state.tokens, resolved.token.id), this.env);
  }

  /**
   * Marks the lines of the ops an Undo took back, or clears them for a Redo,
   * so each damage (model.ts LogEvent) and the check it asked for
   * (CheckMarks) says itself whether it stands, for as long as the log holds
   * it. A check that one of the ops passed is open again, or passed again.
   * The HP Log's Undo of one line (`undid`) marks that creature's alone.
   */
  markUndone(ops: readonly number[], undone: boolean, undid?: string): void {
    const log = this.collection("log");
    const own = undid === undefined ? undefined : lineIn(log, undid)?.data;
    const named = new Set(ops);
    const writes: LogWrite[] = [];
    for (const line of log) {
      const { data } = line;
      if (data?.type !== "hp" && data?.type !== "concentration") continue;
      // Only the DM reads an HP line's mark, so a reader's own copy keeps none.
      const theirs = named.has(lineNumber(line.id)) && !(data.type === "hp" ? data.back || line.copyOf !== undefined : data.ended);
      // A copy may name the token alone, where its reader is not told whose it is.
      const taken = theirs && !(own?.type === "hp" && !(own.tokenId !== undefined ? data.tokenId === own.tokenId : data.characterId === own.characterId));
      if (data.type === "concentration") {
        const { undone: was, passed, ...rest } = line.parts?.check ?? {};
        const answer = passed && named.has(passed.op) ? { op: passed.op, ...(undone ? { undone } : {}) } : passed;
        if (!taken && answer === passed) continue;
        if (answer !== passed) this.answered = true;
        writes.push([line.id, withCheck(line, { ...rest, ...((taken ? undone : was) ? { undone: true } : {}), ...(answer ? { passed: answer } : {}) })]);
      } else if (taken) {
        const { undone: _was, ...rest } = data;
        writes.push([line.id, { ...line, data: undone ? { ...rest, undone: true } : rest }]);
      }
    }
    this.writeLog(writes);
  }

  /** Marks a concentration check as passed by this op, on its line and on every reader's copy of it. */
  passCheck(id: string): void {
    const log = this.collection("log");
    const line = lineIn(log, id);
    if (line?.data?.type !== "concentration") return;
    const whole = line.copyOf ?? line.id;
    const lines = log.filter((e) => e.id === whole || e.copyOf === whole);
    this.writeLog(lines.map((e) => [e.id, withCheck(e, { ...e.parts?.check, passed: { op: this.env.seq } })]));
    this.answered = true;
  }

  /** Stamps rule events with the actor that produced them (about) and logs each one. */
  addActorEvents(resolved: ResolvedActor, events: ActorEvent[]): void {
    const target = this.about(resolved);
    for (const event of events) {
      const asks = event.type === "concentration" && !event.ended && dmCharacters(this.env.opVersion) ? { asks: !event.hidden && playerAnswers(this.state, target, this.env) ? ("pc" as const) : ("dm" as const) } : {};
      this.addEvent({ ...event, ...asks, ...target } as LogEvent, event.type === "concentration" && !event.ended && checksName(this.env.opVersion) ? { on: this.concentrationsOf(resolved), ...(marksChecks(this.env.opVersion) ? { marked: true as const } : {}) } : undefined);
    }
  }

  /**
   * The concentrations a check asks about, by effect: those players may know
   * of, or the hidden ones where there are no others. A creature has more
   * than one only when two people add one at once, so the first two are kept.
   */
  private concentrationsOf({ holder, id }: ResolvedActor): Effect["id"][] {
    const worn = ownEntry(this.state.tokens, id)?.actor;
    const actor = holder === "character" ? ownEntry(this.state.characters, id)?.actor : worn && "inline" in worn ? worn.inline : undefined;
    const all = (actor?.effects ?? []).filter((e) => e.key === "concentrating");
    const shown = all.filter((e) => !e.hiddenFromPlayers);
    return (shown.length > 0 ? shown : all).slice(0, MAX_ASKED).map((e) => e.id);
  }

  touched(): EntityKey[] {
    return [...this.order];
  }

  /**
   * The absolute restore that undoes this op: every touched entity's prior
   * value, guarded by what the op left there (design 7.7), so an undo never
   * lands on top of a later change by someone else. A removed entity must
   * still be absent. Any other is guarded by the hash of its value without
   * its bookkeeping fields (guardHash), not by its rev: a restore writes a
   * new rev, so a rev guard would refuse the next undo of the same entity
   * even though nobody else touched it. Log entries are left out, because
   * the log is a record of what happened, undo included. An op that only
   * answered a check still has something to take back, which its restore
   * names it for (markUndone).
   */
  inverse(): RestoreEntry[] | null {
    const entries: RestoreEntry[] = [];
    for (const key of this.order) {
      // The creature number count only goes up (shared/numbering.ts), so no undo puts it back.
      if (key.startsWith("log:") || key.startsWith("trapLog:") || key.startsWith("trapSeen:") || key.startsWith("saveOutcome:") || key === keys.numbering || this.bookkeeping.has(key)) continue;
      const after = readEntity(this.state, key);
      const entry: RestoreEntry = { key, value: this.before.get(key) ?? null };
      if (after === null) entry.expectRev = null;
      else entry.expectHash = guardHash(key, after, this.env.opVersion);
      entries.push(entry);
    }
    return entries.length === 0 && !this.answered ? null : entries;
  }

  // Lookups that refuse with `gone` when the entity is missing.

  scene(id: string): Scene {
    const scene = ownEntry(this.state.scenes, id);
    if (!scene) throw gone("scene");
    return scene;
  }

  token(id: string): Token {
    const token = ownEntry(this.state.tokens, id);
    if (!token) throw gone("token");
    return token;
  }

  character(id: string): Character {
    const character = ownEntry(this.state.characters, id);
    if (!character) throw gone("character");
    return character;
  }

  resolveActor(target: ActorTarget): ResolvedActor {
    if ("tokenId" in target) {
      const token = this.token(target.tokenId);
      if ("ref" in token.actor) {
        const character = this.character(token.actor.ref);
        return { holder: "character", id: character.id, actor: character.actor, kind: this.kindOf(character), token, character };
      }
      return { holder: "token", id: token.id, actor: token.actor.inline, kind: token.kind, token };
    }
    const character = this.character(target.characterId);
    return { holder: "character", id: character.id, actor: character.actor, kind: this.kindOf(character), character };
  }

  /** The kind a character counts as. Every character is a PC to an op stored before version 74. */
  private kindOf(character: Character): TokenKind {
    return dmCharacters(this.env.opVersion) ? characterPlaysAs(this.state, character, this.actor.memberId) : "pc";
  }

  /** Like resolveActor, but undefined for a dangling reference instead of a refusal, for side effects on rows. */
  tryResolveActor(target: ActorTarget): ResolvedActor | undefined {
    try {
      return this.resolveActor(target);
    } catch (err) {
      if (err instanceof Refuse) return undefined;
      throw err;
    }
  }

  /** Writes a changed actor back to whatever holds it. */
  putActor(resolved: ResolvedActor, actor: Actor): void {
    if (resolved.holder === "character") {
      const character = this.character(resolved.id);
      this.write(keys.character(character.id), { ...character, actor });
    } else {
      const token = this.token(resolved.id);
      this.write(keys.token(token.id), { ...token, actor: { inline: actor } });
    }
  }

  /**
   * Every actor in the room, by id, for scans such as re-anchoring durations.
   * Map order would differ after a jsonb round trip, and the log ids a scan
   * produces must come out the same on replay.
   */
  actors(): ResolvedActor[] {
    const out: ResolvedActor[] = [];
    for (const character of Object.values(this.state.characters)) {
      out.push({ holder: "character", id: character.id, actor: character.actor, kind: this.kindOf(character), character });
    }
    for (const token of Object.values(this.state.tokens)) {
      if ("inline" in token.actor) out.push({ holder: "token", id: token.id, actor: token.actor.inline, kind: token.kind, token });
    }
    return out.sort(compareById);
  }
}

/**
 * What an undo guard compares: the entity's value without the fields that
 * only count changes. A rev moves on every write, a restore's included, and
 * a scene's walls version moves on every build op anywhere on the scene.
 * Neither means someone changed what the undo would put back. Nor does a
 * scene's thumbnail, which a DM device uploads in the background whenever
 * it likes (docs/design/design-v1-maps-vision.md 3.3), so a thumbnail that lands
 * between a rename and its undo never makes the undo refuse.
 *
 * Nor do creature numbers (shared/numbering.ts): the table gives them at a
 * batch's end, so a meeting between a move and its undo never makes the
 * undo refuse. A scene's numbers are left out always, and a creature's
 * number and mark from op version 60, the version `opVersion` names, the
 * live one when absent. A stored restore from before hashed a creature's
 * number with it, and replays so. Nor does a kind that goes by the token's
 * character (model.ts Token `kindFollows`), which no one set on the token.
 *
 * The meta and the encounter history have none of these fields, so their
 * hash is the plain value hash older stored restores were guarded with, and
 * those still replay exactly as they applied. A scene from before
 * thumbnails or numbers has neither, so leaving them out changes no stored
 * scene guard.
 */
export function guardHash(key: EntityKey, value: unknown, opVersion?: number): string {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return hashValue(value);
  const kind = parseKey(key)?.kind;
  const scene = kind === "scene";
  const token = kind === "token" && meetsNumbers(opVersion);
  if (!("rev" in value) && !(scene && ("wallsVersion" in value || "thumb" in value || "numbers" in value)) && !(token && ("number" in value || "met" in value))) return hashValue(value);
  const { rev: _rev, ...rest } = value as Record<string, unknown>;
  if (scene) {
    delete rest.wallsVersion;
    delete rest.thumb;
    delete rest.numbers;
  }
  if (token) {
    delete rest.number;
    delete rest.met;
    if (rest.kindFollows === true) delete rest.kind;
  }
  return hashValue(rest);
}

/** The kinds that are lines of a log: kept in order, with no rev, and never put back by an undo. */
function isLine(kind: string): boolean {
  return kind === "log" || kind === "trapLog" || kind === "trapSeen";
}

/** A line written to the room log, or null for one removed (Tx.writeLog). */
type LogWrite = readonly [id: string, line: LogEntry | null];

/**
 * Where the line `id` is, or would go, in a log: the first place whose line
 * does not sort before it. Each log is kept in id order, since an op writes
 * only lines of its own seq, the newest, and a line is never put back.
 */
function lineSlot(log: readonly LogEntry[], id: string): number {
  let lo = 0;
  let hi = log.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (compareLogIds(log[mid]!.id, id) < 0) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The line `id` of a log, or null. */
function lineIn(log: readonly LogEntry[], id: string): LogEntry | null {
  const line = log[lineSlot(log, id)];
  return line?.id === id ? line : null;
}

/**
 * Where the line `id` is in a log, or -1. A load and an import put each log
 * in id order (logsInIdOrder), so a line is found by its id. A line to be
 * removed is looked for in the whole log should that fail, so a log out of
 * order still loses the lines a trim drops, and no trim can loop.
 */
function lineAt(log: readonly LogEntry[], id: string, removing: boolean): number {
  const at = lineSlot(log, id);
  if (log[at]?.id === id) return at;
  return removing ? log.findIndex((e) => e.id === id) : -1;
}

/** Whether a tile's new bits lack any bit it had. An unreadable tile counts as clearing, which only re-projects more. */
function clearsBits(before: FogTile, after: FogTile): boolean {
  if (before.bits === after.bits) return false;
  const a = decodeTile(before.bits);
  const b = decodeTile(after.bits);
  if (!a || !b) return true;
  for (let i = 0; i < a.length; i++) if ((a[i]! & ~b[i]!) !== 0) return true;
  return false;
}

function mapIdOf(parsed: NonNullable<ReturnType<typeof parseKey>>): string {
  switch (parsed.kind) {
    case "chunk":
      return `${parsed.sceneId}:${parsed.cx},${parsed.cy}`;
    case "fog":
    case "explored":
    case "sight":
    case "sightAll":
    case "fogAll":
    case "exploredAny":
      return `${parsed.sceneId}:${parsed.tx},${parsed.ty}`;
    case "exploredBy":
      return holderTileKey(parsed.sceneId, parsed.memberId, parsed.tx, parsed.ty);
    case "fogDraft":
    case "holders":
      return parsed.sceneId;
    case "encounter":
    case "encounterHistory":
    case "clock":
    case "playing":
    case "numbering":
    case "meta":
      throw new Error("singleton");
    default:
      return parsed.id;
  }
}

/**
 * The client replays ops on projected state (design 7.4), where a player's
 * view of a token they do not own has no `ownerIds`. The flag only matters
 * on the server, so a missing list compares as empty instead of throwing.
 */
function sameIds(a: string[] | undefined, b: string[] | undefined): boolean {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((id, i) => id === y[i]);
}

/**
 * Design 7.2 step 8: settings, members, scene membership, `fogEnabled`,
 * automatic walls, fog tiles and ownership changes invalidate every
 * projection in scope, so the fan-out re-projects everything instead of
 * only the touched keys. So does a blackout turned on or off: it takes the
 * whole table out of players' projections and puts it back (design 13.3).
 *
 * Wave 4 (docs/design/design-v1-maps-vision.md 4.3.3 and 4.3.5): turning vision on
 * or off, or changing its light, changes the rule for every creature on the
 * scene, so it is global like `fogEnabled`. Exploring only adds to the
 * explored layer and is not: the actor finds what it reveals. Clearing
 * explored bits, by a hide or a reset, can withhold anything there again,
 * so it is.
 *
 * Per-player vision (docs/design/design-v1-per-player-vision.md 6.7): a scene
 * switching between whole party and per player, and any change of a holder
 * list, change whose sight and fog every player has, so they are global
 * too. A holder's layer is as the party's: only clearing it is.
 *
 * Hex grids (docs/design/design-v1-hex-grids.md HX-D21): a scene's grid shape
 * decides which sub-cells every token stands on, so a switch can put a
 * token under fog or out of sight without it moving. It is global too, and
 * so is its undo or redo, which writes the scene the same way.
 *
 * Several floors (docs/design/design-v1-floors.md 8.1): a floor's place in
 * its scene, its level or its main floor, and a scene gaining or losing
 * floors, renumber every floor a player holds, so they are global, as an
 * add and a removal already are. A floor's name is its scene key's alone,
 * and its height is in changesRise.
 */
/**
 * A floor's height is global too (docs/design/design-v1-floors.md phase 3,
 * 4.3): it is the `rise` a player's copy of each end of a climb up to it
 * carries, and those are other keys. Heights change rarely, so the whole
 * re-projection costs little.
 */
function changesRise(kind: string, prev: unknown, next: unknown): boolean {
  return kind === "scene" && prev !== null && next !== null && (prev as Scene).floor?.height !== (next as Scene).floor?.height;
}

function isGlobalChange(kind: string, prev: unknown, next: unknown): boolean {
  switch (kind) {
    case "member":
    case "fog":
    case "holders":
      return true;
    case "explored":
    case "exploredBy":
      return prev !== null && (next === null || clearsBits(prev as FogTile, next as FogTile));
    case "meta": {
      const a = prev as RoomMeta | null;
      const b = next as RoomMeta;
      return (
        a === null ||
        a.playerSceneId !== b.playerSceneId ||
        a.view.blackout !== b.view.blackout ||
        JSON.stringify(a.settings) !== JSON.stringify(b.settings)
      );
    }
    case "scene": {
      // A change of automatic walls changes the walls of every chunk, and so
      // which hidden secret doors players see as walls (section 2.1).
      const a = prev as Scene | null;
      const b = next as Scene | null;
      return (
        a === null ||
        b === null ||
        a.fogEnabled !== b.fogEnabled ||
        autoWallsOf(a) !== autoWallsOf(b) ||
        (a.vision?.on ?? false) !== (b.vision?.on ?? false) ||
        a.vision?.light !== b.vision?.light ||
        (a.vision?.perPlayer === true) !== (b.vision?.perPlayer === true) ||
        a.gridShape !== b.gridShape ||
        a.floor?.level !== b.floor?.level ||
        a.floor?.of !== b.floor?.of
      );
    }
    case "token": {
      const a = prev as Token | null;
      const b = next as Token | null;
      if (a === null || b === null) return false;
      return a.sceneId !== b.sceneId || !sameIds(a.ownerIds, b.ownerIds);
    }
    case "character": {
      const a = prev as Character | null;
      const b = next as Character | null;
      if (a === null || b === null) return false;
      // The DM's party mark changes what every player gets of its tokens, their sight, the order and the floors, as an owner does.
      return !sameIds(a.ownerIds, b.ownerIds) || (a.party === true) !== (b.party === true);
    }
    default:
      return false;
  }
}
