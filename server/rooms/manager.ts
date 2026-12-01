import type pg from "pg";
import { LIMITS } from "#shared/limits.ts";
import { MAX_OP_AGE_MS } from "#shared/pendingOps.ts";
import { ActorClosedError, DEFAULT_ACTOR_OPTIONS, RoomActor, type ActorOptions, type Culprit, type DeletionRun, type Judgment, type Logger, type RefusalRecord } from "./actor.ts";
import { ActorGateway } from "./actorGateway.ts";
import { DEFAULT_PREVIEW_POOL_MB, PreviewPool, SnapshotBudget, type Clock, type SnapshotBudgetLimits } from "./budgets.ts";
import { CloseWrites } from "./closeWrites.ts";
import { CLOSE, type ClientKey } from "./connection.ts";
import { TooBusyError } from "./errors.ts";
import { RoomNotFoundError } from "./gateway.ts";

export { TooBusyError } from "./errors.ts";
import { pruneIds } from "./createIds.ts";
import { pruneReceipts, pruneWatermarks, roomInfo, type RoomInfo } from "./persistence.ts";

/**
 * Loads rooms on demand, once each, and unloads them when idle or to make
 * space (design 10.5 and 16.2).
 *
 * The eviction rule keeps two idle rooms from taking turns evicting each
 * other: only a room loaded for at least ten minutes with no op for ten
 * minutes may be evicted, oldest first, and a pinned room is never evicted.
 * When nothing qualifies the load is refused and the caller's socket closes
 * with 4011. A pinned room that must load may evict the oldest unpinned
 * room whatever its age, so a pinned room's table always gets in.
 */
export type ManagerOptions = {
  maxLoaded: number;
  maxPerCreatorIp: number;
  minLoadedMs: number;
  minIdleMs: number;
  /** How long a room with no sockets and nothing to do stays loaded. */
  idleUnloadMs: number;
  /** How long close() waits for actors to finish and write snapshots, and for deletes in flight: 16 s, so the stop's other steps fit in its 25 s (design 15.4). */
  closeTimeoutMs: number;
  /** How long close() then waits for its one read of what every room it touched has stored: 2 s. */
  auditTimeoutMs: number;
  snapshotBudget: Partial<SnapshotBudgetLimits>;
  /** The server's preview memory pool in MiB, PREVIEW_POOL_MB (budgets.ts PreviewPool). */
  previewPoolMb: number;
  actor: Partial<ActorOptions>;
  now: Clock;
  /** The most ops a room's refusal list holds unsettled (RoomRefusals), lowered only by tests. */
  refusalCap: number;
};

export const DEFAULT_MANAGER_OPTIONS: ManagerOptions = {
  maxLoaded: LIMITS.loadedRooms,
  maxPerCreatorIp: LIMITS.loadedRoomsPerCreatorIp,
  minLoadedMs: 10 * 60_000,
  minIdleMs: 10 * 60_000,
  idleUnloadMs: 60_000,
  closeTimeoutMs: 16_000,
  auditTimeoutMs: 2_000,
  snapshotBudget: {},
  previewPoolMb: DEFAULT_PREVIEW_POOL_MB,
  actor: {},
  now: Date.now,
  refusalCap: 128,
};

type Entry = {
  roomId: string;
  loading: Promise<RoomActor>;
  actor: RoomActor | null;
  loadedAt: number;
  pinned: boolean;
  createdIp: string | null;
  unloading: Promise<void> | null;
  idleTimer: NodeJS.Timeout | null;
};

/**
 * A room the shutdown cannot show saved, and why (server/shutdown.ts names
 * each): its stored snapshot is behind its last stored change, its unload or
 * delete was still running at the deadline, or the read that checks it
 * failed.
 */
export type UnsavedRoom = { roomId: string; why: "snapshot behind" | "timed out" | "not checked" };

const DAY_MS = 24 * 60 * 60_000;

/**
 * A deletion of asset rows for one room (docs/design/design-v1-dm-tools.md 3.19),
 * in the form each state of the room needs.
 */
export type DeletionStep<T> = {
  /**
   * The room is loaded: runs on its actor's queue once the batch being
   * staged has committed, with the committed state (RoomActor.deletionStep),
   * and returns the asset ids whose rows it deleted.
   */
  loaded: DeletionRun<T>;
  /** The room is not loaded: runs under the room's lock, which a load waits for, so the room cannot load halfway through. */
  unloaded: () => Promise<T>;
};

export class RoomManager {
  readonly gateway: ActorGateway;
  readonly budget: SnapshotBudget;
  /** Every room's sockets share it. */
  readonly previews: PreviewPool;
  readonly options: ManagerOptions;
  /** What closing sockets still write, which shutdown waits for before the pool ends (server/shutdown.ts). */
  readonly closeWrites = new CloseWrites();
  #pool: pg.Pool;
  #log: Logger;
  #entries = new Map<string, Entry>();
  /**
   * Per-room locks. A load waits for one before it creates its entry, so
   * work under the lock on a room that is not loaded (a deletion step, the
   * admin page's pin) never overlaps the room's loading.
   */
  #locks = new Map<string, Promise<void>>();
  #closing = false;
  #unsavedAtClose: readonly UnsavedRoom[] | null = null;
  /** Every room this process loaded or began to delete, kept for the life of the process: the rooms its stop answers for. */
  #touched = new Set<string>();
  /** Rooms whose replay failed when they last loaded, which are never snapshotted by design. */
  #unsavable = new Set<string>();
  /** Each delete in flight, until the database answers it. */
  #deletions = new Map<string, Promise<void>>();
  #pruneTimer: NodeJS.Timeout;
  #deleteListeners: Array<(roomId: string) => void> = [];
  /** What each room this process loaded keeps of the batches the database refused, across its loads (RoomRefusals). */
  #refusals = new Map<string, RoomRefusals>();

  constructor(deps: { pool: pg.Pool; log: Logger; options?: Partial<ManagerOptions> }) {
    this.#pool = deps.pool;
    this.#log = deps.log;
    this.options = { ...DEFAULT_MANAGER_OPTIONS, ...deps.options };
    this.budget = new SnapshotBudget(this.options.snapshotBudget, this.options.now, deps.log);
    this.previews = new PreviewPool(this.options.previewPoolMb, deps.log);
    this.gateway = new ActorGateway(this, deps.pool);
    this.#pruneTimer = setInterval(() => void this.prune(), DAY_MS);
    this.#pruneTimer.unref();
    // Receipts go by their own time alone (persistence.ts pruneReceipts), so their sweep runs at start too, and a
    // server restarted more often than daily still deletes them on time.
    void this.#pruneReceipts();
  }

  /** The rooms' clock, the one their ops' moments read, which a reader's arrival reads too (server/app.ts). */
  serverTime(): number {
    return (this.options.actor.now ?? DEFAULT_ACTOR_OPTIONS.now)();
  }

  /** The last tick at or before `at` on the rooms' grid: the tick a reader that arrived then answers as of (RoomActor.asOf). */
  arrivalTick(at: number): number {
    const batchMs = this.options.actor.batchMs ?? DEFAULT_ACTOR_OPTIONS.batchMs;
    return Math.floor(at / batchMs) * batchMs;
  }

  get loadedRoomIds(): string[] {
    return [...this.#entries.values()].filter((e) => !e.unloading).map((e) => e.roomId);
  }

  /** The room's actor if it is loaded right now, without loading it. */
  get(roomId: string): RoomActor | null {
    const entry = this.#entries.get(roomId);
    return entry && !entry.unloading && entry.actor && !entry.actor.closed ? entry.actor : null;
  }

  /** True while any room is retrying a commit (design 7.2): `/healthz` reports it as degraded. */
  degraded(): boolean {
    for (const entry of this.#entries.values()) if (entry.actor?.retrying) return true;
    return false;
  }

  /**
   * The loaded actor, loading the room when needed. Throws RoomNotFoundError
   * when the room has no row or no snapshot, and TooBusyError when nothing
   * can be unloaded to make space.
   */
  async acquire(roomId: string): Promise<RoomActor> {
    for (let attempt = 0; attempt < 4; attempt++) {
      if (this.#closing) throw new TooBusyError();
      const existing = this.#entries.get(roomId);
      if (existing) {
        if (existing.unloading) {
          await existing.unloading.catch(() => undefined);
          continue;
        }
        const actor = await existing.loading;
        if (!actor.closed) return actor;
        continue;
      }
      const info = await roomInfo(this.#pool, roomId);
      if (!info) throw new RoomNotFoundError(roomId);
      // Checked and the entry created in one synchronous step, so a lock
      // taken meanwhile is always seen. The row is read again after it,
      // since what ran under the lock may have changed it. Waiting is not
      // an attempt.
      const lock = this.#locks.get(roomId);
      if (lock) {
        await lock;
        attempt--;
        continue;
      }
      if (this.#entries.has(roomId)) continue;
      return this.#load(info).loading;
    }
    throw new TooBusyError();
  }

  /**
   * Runs `fn` holding the room's lock. A load waits for the lock before it
   * creates its entry, so a room not loaded when `fn` starts stays unloaded
   * until it ends. A room already loaded is not stopped by it.
   */
  async withRoomLock<T>(roomId: string, fn: () => Promise<T>): Promise<T> {
    for (let held = this.#locks.get(roomId); held; held = this.#locks.get(roomId)) await held;
    let release!: () => void;
    this.#locks.set(roomId, new Promise<void>((resolve) => (release = resolve)));
    try {
      return await fn();
    } finally {
      this.#locks.delete(roomId);
      release();
    }
  }

  /**
   * A deletion step for one room (docs/design/design-v1-dm-tools.md 3.19): on its
   * actor's queue when it is loaded, otherwise under the room's lock. A
   * room that unloads or loads while the step waits is looked at again, so
   * the step always runs in the form the room's state needs.
   */
  async deletionStep<T>(roomId: string, step: DeletionStep<T>): Promise<T> {
    for (;;) {
      const entry = this.#entries.get(roomId);
      if (entry) {
        if (entry.unloading) {
          await entry.unloading.catch(() => undefined);
          continue;
        }
        const actor = await entry.loading.catch(() => null);
        if (!actor || actor.closed) {
          await (entry.unloading ?? Promise.resolve()).catch(() => undefined);
          if (this.#entries.get(roomId) === entry && !entry.unloading) await new Promise((r) => setTimeout(r, 10));
          continue;
        }
        try {
          return await actor.deletionStep(step.loaded);
        } catch (err) {
          if (err instanceof ActorClosedError) continue;
          throw err;
        }
      }
      const outcome = await this.withRoomLock(roomId, async () =>
        // Loaded while the lock was awaited: the actor's form, outside the lock.
        this.#entries.has(roomId) ? { again: true as const } : { again: false as const, result: await step.unloaded() },
      );
      if (!outcome.again) return outcome.result;
    }
  }

  /**
   * The admin page's pin (docs/design/design-v1-dm-tools.md 3.18): the row, and
   * the loaded room at once, so a pinned room is never evicted from that
   * moment. Under the room's lock, so a load that read the row before the
   * change cannot create the room with the old value. False when there is
   * no such room.
   */
  async setPinned(roomId: string, pinned: boolean): Promise<boolean> {
    return this.withRoomLock(roomId, async () => {
      const result = await this.#pool.query("update rooms set pinned = $2 where id = $1", [roomId, pinned]);
      if (result.rowCount !== 1) return false;
      const entry = this.#entries.get(roomId);
      if (entry) {
        entry.pinned = pinned;
        if (entry.actor) entry.actor.pinned = pinned;
        else
          void entry.loading.then(
            (actor) => {
              actor.pinned = pinned;
            },
            () => undefined,
          );
      }
      return true;
    });
  }

  /** Runs `fn` against the loaded actor, loading once more if the room unloaded underneath it. */
  async withRoom<T>(roomId: string, fn: (actor: RoomActor) => Promise<T> | T): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const actor = await this.acquire(roomId);
      try {
        return await fn(actor);
      } catch (err) {
        if (err instanceof ActorClosedError && attempt < 2) continue;
        throw err;
      }
    }
  }

  closeAllSockets(code: number): void {
    for (const entry of this.#entries.values()) entry.actor?.closeSockets({ all: true }, code);
  }

  /** Called as a room is about to be deleted, loaded or not, so work reading it outside the actor (archive scans) stops. */
  onDelete(listener: (roomId: string) => void): void {
    this.#deleteListeners.push(listener);
  }

  /**
   * A room's deletion (the gateway's): `remove` unloads it through
   * unloadForDelete and deletes its row. A stop waits for it until the
   * database answers, and then reads whether the room is gone.
   */
  async deleting<T>(roomId: string, remove: () => Promise<T>): Promise<T> {
    this.#touched.add(roomId);
    let settle!: () => void;
    const done = new Promise<void>((resolve) => (settle = resolve));
    this.#deletions.set(roomId, done);
    try {
      return await remove();
    } finally {
      settle();
      if (this.#deletions.get(roomId) === done) this.#deletions.delete(roomId);
    }
  }

  /**
   * Closes the room's sockets with 4009 and drops it from memory ahead of
   * deleting its rows. It writes the room's snapshot as any unload does, so
   * a delete that fails, however often it is tried again, leaves the room
   * saved on disk. A delete that succeeds pays one snapshot write, which its
   * row's cascade removes.
   */
  async unloadForDelete(roomId: string): Promise<void> {
    for (const listener of this.#deleteListeners) listener(roomId);
    const entry = this.#entries.get(roomId);
    if (!entry) return;
    await (entry.unloading ?? this.#unload(entry, { code: CLOSE.roomClosed, snapshot: true }));
  }

  /**
   * Unloads a room whose actor dropped batches the database refused and
   * began its own shutdown (docs/design/design.md 7.2). Its entry is marked
   * unloading at once, so no acquire hands out the closing actor, and goes
   * once that shutdown ends, so the next socket loads the room afresh.
   */
  reload(roomId: string): void {
    const entry = this.#entries.get(roomId);
    if (entry) void this.#unload(entry, { code: CLOSE.restarting, snapshot: false, flush: false });
  }

  /** How many batches the database refused in a room since the server started, and how many refused ops its list holds unsettled. */
  refusalCounts(roomId: string): { refused: number; listed: number } {
    const record = this.#refusals.get(roomId);
    return { refused: record?.refused ?? 0, listed: record?.listed ?? 0 };
  }

  #refusalsOf(roomId: string): RoomRefusals {
    let record = this.#refusals.get(roomId);
    if (!record) {
      record = new RoomRefusals(roomId, this.options.refusalCap, this.#log, () => this.reload(roomId));
      this.#refusals.set(roomId, record);
    }
    return record;
  }

  /** Unloads one room on request (tests and the admin tools). Without the snapshot it behaves like a crash. */
  async unload(roomId: string, code: number = CLOSE.evicted, snapshot = true): Promise<void> {
    const entry = this.#entries.get(roomId);
    if (!entry) return;
    if (entry.unloading) {
      await entry.unloading.catch(() => undefined);
      return;
    }
    await this.#unload(entry, { code, snapshot, flush: snapshot });
  }

  /**
   * Shutdown (design 15.4): sockets already closed with 1012 by the socket
   * layer, actors finish and write snapshots, and deletes in flight get the
   * database's answer, bounded in time. Then one read of what is stored
   * checks every room this process touched: each that still exists must
   * have its snapshot at its last stored change, and one deleted counts as
   * done. It answers from the database alone, whatever went wrong on the
   * way (a snapshot write an actor logged and got past, an unload that
   * threw, a delete that failed), and leaves out rooms this process never
   * touched, so an older crash's lag fails no stop. A room it touched but
   * never loaded (its load failed, or only a delete of it failed) that was
   * already behind is named all the same. It resolves with every
   * room it cannot show saved and never rejects, so one room's failure
   * stops no other room's snapshot, and the stop names them all and exits 1
   * (server/shutdown.ts).
   */
  async close(): Promise<readonly UnsavedRoom[]> {
    this.#closing = true;
    clearInterval(this.#pruneTimer);
    const settled = (async () => {
      await Promise.all([...this.#entries.values()].map((entry) => entry.unloading ?? this.#unload(entry, { code: CLOSE.restarting, snapshot: true })));
      // A delete may begin while the stop unloads its room, and waits for that unload.
      while (this.#deletions.size > 0) await Promise.all(this.#deletions.values());
    })();
    if ((await within(settled, this.options.closeTimeoutMs)) === "late") this.#log.error({ rooms: this.#entries.size + this.#deletions.size }, "room shutdown did not finish in time");
    const late = new Set([...this.#entries.keys(), ...this.#deletions.keys()]);
    const unsaved: UnsavedRoom[] = [...late].map((roomId) => ({ roomId, why: "timed out" }));
    const checked = [...this.#touched].filter((roomId) => !late.has(roomId) && !this.#unsavable.has(roomId));
    if (checked.length > 0) {
      const behind = this.#pool.query<{ id: string }>(
        `select r.id from rooms r
           left join room_snapshots s on s.room_id = r.id
           left join lateral (select max(o.seq) as seq from room_ops o where o.room_id = r.id) o on true
         where r.id = any($1::text[]) and coalesce(s.seq, 0) < coalesce(o.seq, 0)`,
        [checked],
      );
      behind.catch(() => undefined);
      const read = await within(behind, this.options.auditTimeoutMs);
      if (read === "late") this.#log.error({ rooms: checked.length }, "room snapshots could not be checked at shutdown");
      else if (read instanceof Error) this.#log.error({ err: read, rooms: checked.length }, "room snapshots could not be checked at shutdown");
      if (read === "late" || read instanceof Error) unsaved.push(...checked.map((roomId) => ({ roomId, why: "not checked" as const })));
      else unsaved.push(...read.rows.map((row) => ({ roomId: row.id, why: "snapshot behind" as const })));
    }
    if (unsaved.length > 0) this.#log.error({ rooms: unsaved }, "rooms not saved at shutdown");
    this.#unsavedAtClose = unsaved;
    return unsaved;
  }

  /** What the last close() could not show saved, or null before it has finished. */
  get unsavedAtClose(): readonly UnsavedRoom[] | null {
    return this.#unsavedAtClose;
  }

  #load(info: RoomInfo): Entry {
    const now = this.options.now();
    const active = [...this.#entries.values()].filter((e) => !e.unloading);
    if (active.length >= this.options.maxLoaded) this.#evictOne(active, info.pinned);
    if (info.createdIp !== null) {
      const sameIp = active.filter((e) => e.createdIp === info.createdIp && !e.unloading);
      if (sameIp.length >= this.options.maxPerCreatorIp) this.#evictOne(sameIp, info.pinned);
    }
    const entry: Entry = {
      roomId: info.roomId,
      loading: Promise.reject(new Error("unset")),
      actor: null,
      loadedAt: now,
      pinned: info.pinned,
      createdIp: info.createdIp,
      unloading: null,
      idleTimer: null,
    };
    this.#touched.add(info.roomId);
    entry.loading.catch(() => undefined);
    entry.loading = RoomActor.load({
      pool: this.#pool,
      info,
      log: this.#log,
      budget: this.budget,
      previews: this.previews,
      gateway: this.gateway,
      options: this.options.actor,
      onIdle: (actor) => this.#onIdle(entry, actor),
      closeWrites: this.closeWrites,
      refusals: this.#refusalsOf(info.roomId),
    })
      .then((actor) => {
        if (!actor) throw new RoomNotFoundError(info.roomId);
        entry.actor = actor;
        if (actor.replayFailed) this.#unsavable.add(info.roomId);
        else this.#unsavable.delete(info.roomId);
        this.#log.info({ roomId: info.roomId, seq: actor.committed.seq, readOnly: actor.readOnly }, "room loaded");
        // A room nobody connects to after loading still has to leave memory eventually.
        this.#onIdle(entry, actor);
        return actor;
      })
      .catch((err: unknown) => {
        if (this.#entries.get(info.roomId) === entry) this.#entries.delete(info.roomId);
        throw err;
      });
    this.#entries.set(info.roomId, entry);
    return entry;
  }

  /** Picks and evicts one room from `candidates` under the design 10.5 rule, or throws TooBusyError. */
  #evictOne(candidates: Entry[], forPinned: boolean): void {
    const now = this.options.now();
    const loaded = candidates.filter((e) => e.actor !== null && !e.pinned && !e.unloading);
    const eligible = forPinned
      ? loaded
      : loaded.filter((e) => now - e.loadedAt >= this.options.minLoadedMs && now - e.actor!.lastOpAt >= this.options.minIdleMs);
    eligible.sort((a, b) => a.loadedAt - b.loadedAt);
    const victim = eligible[0];
    if (!victim) throw new TooBusyError();
    this.#log.info({ roomId: victim.roomId, forPinned }, "unloading a room to make space");
    void this.#unload(victim, { code: CLOSE.evicted, snapshot: true });
  }

  #unload(entry: Entry, opts: { code: number; snapshot: boolean; flush?: boolean }): Promise<void> {
    if (entry.unloading) return entry.unloading;
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = null;
    }
    entry.unloading = (async () => {
      try {
        const actor = await entry.loading.catch(() => null);
        if (actor) await actor.shutdown(opts);
      } catch (err) {
        this.#log.error({ err, roomId: entry.roomId }, "room unload failed");
      } finally {
        if (this.#entries.get(entry.roomId) === entry) this.#entries.delete(entry.roomId);
      }
    })();
    return entry.unloading;
  }

  #onIdle(entry: Entry, actor: RoomActor): void {
    if (entry.unloading || entry.idleTimer || this.#closing) return;
    entry.idleTimer = setTimeout(() => {
      entry.idleTimer = null;
      if (!entry.unloading && actor.idle) void this.#unload(entry, { code: CLOSE.evicted, snapshot: true });
    }, this.options.idleUnloadMs);
  }

  /** The daily cleanup of rows past their use, of every room, loaded or not. */
  async prune(): Promise<void> {
    try {
      const n = await pruneWatermarks(this.#pool);
      if (n > 0) this.#log.info({ rows: n }, "pruned stale client watermarks");
    } catch (err) {
      this.#log.warn({ err }, "watermark prune failed");
    }
    await this.#pruneReceipts();
    // A room loaded again prunes its own rows then, and one that never is keeps them until this.
    try {
      const n = await pruneIds(this.#pool, this.options.now());
      if (n > 0) this.#log.info({ rows: n }, "pruned old id rows");
    } catch (err) {
      this.#log.warn({ err }, "id row prune failed");
    }
  }

  async #pruneReceipts(): Promise<void> {
    try {
      const n = await pruneReceipts(this.#pool);
      if (n > 0) this.#log.info({ rows: n }, "pruned old roll receipts");
    } catch (err) {
      this.#log.warn({ err }, "receipt prune failed");
    }
  }
}

/** How far back the systematic rule, a strike and a room's bound look (RoomRefusals), and how long a strike lasts. */
const REFUSAL_WINDOW_MS = 10 * 60_000;
/** The reloads a room makes for refused batches within the window, past which a refused batch keeps retrying instead. */
const ROOM_RELOADS = 5;
/** The reloads one player's ops cause within the window that strike them. */
const STRIKE_RELOADS = 3;

/**
 * What one room keeps of the batches the database refused for what they
 * held (docs/design/design.md 7.2), for the life of the process, across
 * the room's loads, which each read it.
 *
 * The list holds the refused ops by client key and `n`, which name one op,
 * since a client id lives one page load and never uses an `n` twice. An
 * entry leaves only once its refusal settles, as a stored watermark at or
 * past its `n` says, or once no device can still hold its op
 * (MAX_OP_AGE_MS), so a culprit never meets the room again unrefused. A
 * restart loses it, which costs one more reload when the op comes back.
 * The room's reloads, each player's share of them and the last refused
 * batch's signature bound how often the room reloads: past a bound, a
 * refused batch keeps retrying, as every failed commit did before. A join
 * the database refused is kept for 10 minutes by the member it would add,
 * since every attempt at it is a new command with a new member id.
 */
class RoomRefusals implements RefusalRecord {
  readonly #roomId: string;
  readonly #cap: number;
  readonly #log: Logger;
  readonly #onReload: () => void;
  /** Each client's refused ops not settled yet, by `n`, with when each was listed. */
  #listed = new Map<ClientKey, Map<number, number>>();
  #size = 0;
  /** When the room reloaded for a refused batch. */
  #reloads: number[] = [];
  /** When each player's ops caused a reload, and until when each struck player stays struck. */
  #caused = new Map<string, number[]>();
  #struck = new Map<string, number>();
  /** The last refused batch with culprits: its first culprit's signature and its senders. */
  #last: { at: number; signature: string; senders: ReadonlySet<string> } | null = null;
  /** The joins refused with a reload, by the member they would add (actor.ts joinKey), and when. */
  #joins = new Map<string, number>();
  refused = 0;

  constructor(roomId: string, cap: number, log: Logger, onReload: () => void) {
    this.#roomId = roomId;
    this.#cap = cap;
    this.#log = log;
    this.#onReload = onReload;
  }

  get listed(): number {
    return this.#size;
  }

  gate(key: ClientKey, n: number, memberId: string, player: boolean, now: number): "listed" | "struck" | null {
    const until = player ? this.#struck.get(memberId) : undefined;
    if (until !== undefined) {
      if (now < until) return "struck";
      this.#struck.delete(memberId);
    }
    if (this.#size === 0) return null;
    this.#expire(now);
    return this.#listed.get(key)?.has(n) === true ? "listed" : null;
  }

  settle(key: ClientKey, n: number): void {
    const ops = this.#listed.get(key);
    if (!ops) return;
    for (const listed of ops.keys()) {
      if (listed > n) continue;
      ops.delete(listed);
      this.#size--;
    }
    if (ops.size === 0) this.#listed.delete(key);
  }

  judge(culprits: readonly Culprit[], now: number): Judgment {
    const senders = new Set(culprits.map((c) => c.sender));
    const signature = culprits[0]!.signature;
    const last = this.#last;
    this.#last = { at: now, signature, senders };
    // A refusal two senders meet alike, together or one after the other, reads as the build's: refusing them would refuse every member.
    const repeated = last !== null && now - last.at <= REFUSAL_WINDOW_MS && last.signature === signature && ![...senders].some((s) => last.senders.has(s));
    if (senders.size >= 2 || repeated) return { reload: false, reason: "the same refusal from two senders" };
    this.#reloads = this.#reloads.filter((at) => now - at < REFUSAL_WINDOW_MS);
    if (this.#reloads.length >= ROOM_RELOADS) return { reload: false, reason: "reload bound reached" };
    if (this.#size > 0) this.#expire(now);
    const fresh = culprits.flatMap((c) => (c.member !== null && this.#listed.get(c.member.key)?.has(c.member.n) !== true ? [c.member] : []));
    if (this.#size + fresh.length > this.#cap) return { reload: false, reason: "refusal list full" };
    // A join comes back as a new command with a new member id, so it is kept by the member it would add.
    for (const [key, at] of this.#joins) if (now - at >= REFUSAL_WINDOW_MS) this.#joins.delete(key);
    for (const c of culprits) if (c.join !== null) this.#joins.set(c.join, now);
    for (const member of fresh) {
      let ops = this.#listed.get(member.key);
      if (!ops) this.#listed.set(member.key, (ops = new Map()));
      ops.set(member.n, now);
      this.#size++;
    }
    this.#reloads.push(now);
    // One sender, by the rule above. A DM is never struck: the room's bound alone holds a DM.
    const member = culprits[0]!.member;
    if (member?.player) {
      const caused = [...(this.#caused.get(member.memberId) ?? []).filter((at) => now - at < REFUSAL_WINDOW_MS), now];
      this.#caused.set(member.memberId, caused);
      if (caused.length >= STRIKE_RELOADS) {
        this.#caused.delete(member.memberId);
        this.#struck.set(member.memberId, now + REFUSAL_WINDOW_MS);
        this.#log.error({ roomId: this.#roomId, memberId: member.memberId }, "player's ops refused for 10 minutes: 3 reloads");
      }
    }
    return { reload: true };
  }

  joinRefused(key: string, now: number): boolean {
    const at = this.#joins.get(key);
    if (at === undefined) return false;
    if (now - at < REFUSAL_WINDOW_MS) return true;
    this.#joins.delete(key);
    return false;
  }

  count(): number {
    return ++this.refused;
  }

  reload(): void {
    this.#onReload();
  }

  /** Lets go of the refusals no device can still resend. */
  #expire(now: number): void {
    for (const [key, ops] of this.#listed) {
      for (const [n, at] of ops) {
        if (now - at < MAX_OP_AGE_MS) continue;
        ops.delete(n);
        this.#size--;
      }
      if (ops.size === 0) this.#listed.delete(key);
    }
  }
}

/** `work`'s value, or its error, if it settles within `ms`, else "late". */
async function within<T>(work: Promise<T>, ms: number): Promise<T | Error | "late"> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work.catch((err: unknown) => (err instanceof Error ? err : new Error(String(err)))),
      new Promise<"late">((resolve) => {
        timer = setTimeout(() => resolve("late"), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
