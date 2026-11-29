/*
 * What this browser wants of turn alerts, and what it knows the server
 * holds, kept in one IndexedDB store (D-261129-430). Web Storage gives no
 * order across tabs, so a write could reach another tab after a newer one.
 * IndexedDB runs readwrite transactions over one store one at a time, in
 * the order they were begun, and each reads what the ones before it
 * committed, so the store has one record per thing and the last one written
 * is the newest. Each of the person's actions is one transaction, begun in
 * its handler, that takes the next `seq` from the store's counter, so the
 * seqs follow the order the browser received the actions in. The server
 * keeps the highest order it applied for each room (D-261129-431), and the
 * seqs are those orders, under the store's `epoch` (D-261129-432).
 */

/** Wide enough for every millisecond until the year 5000, so epochs compare as text in the order they were made. */
const EPOCH_TIME_DIGITS = 9;

/** An order the server compares: the store's epoch, then a seq from its counter. */
export type Order = { epoch: string; seq: number };

/** The endpoint a room's row is under, as the server last answered: null for none, "" where a request may have stored one or not. */
export type RowState = string | null;

/**
 * A room's newest Open or Leave, and its row. `gen` and `at` are the
 * endpoint gen the row's PUT carried and when its answer came, kept only
 * while `row` is that PUT's endpoint, so a room open soon after skips the
 * same PUT (LP67-BUCKET-2).
 */
export type RoomRecord = { open: boolean; seq: number; row: RowState; gen?: number; at?: number };

/**
 * The switch's newest tap. `done` says its work ended: a tap on whose
 * turning on is under way, or whose tab closed first, is not done yet.
 */
export type SwitchRecord = { on: boolean; seq: number; tap: string; done: boolean };

/**
 * The endpoint the server's rows were last stored under, sent as
 * `replaces` once the browser's endpoint changes, and the endpoint this
 * device uses now with its `gen`, the seq drawn as the device took it up.
 * A row takes a PUT's endpoint only when the PUT's gen is above the row's,
 * so a PUT under an older endpoint that lands late never puts it back.
 */
export type EndpointRecord = { stored: string | null; adopted: string | null; gen: number };

export type IntentState = {
  /**
   * The store's own id, made with it and kept through every new epoch, so a
   * call can tell the store it began on from one the browser made since
   * (D-261129-457). "" for a store with no meta record yet, which takes an
   * id with its first write.
   */
  id: string;
  /**
   * Made with the store, so a store the browser evicted starts above every
   * order of the store before it (D-261129-432). The server keeps each
   * session's highest, and answers a request under a lower one with its
   * own, which the store then moves above.
   */
  epoch: string;
  counter: number;
  /**
   * The store is new to this browser: IndexedDB made it empty, as on first
   * use or after the browser evicted the one before. Until a tab clears it,
   * a browser subscription the store does not know is the lost store's, and
   * goes before this store's first request (TURNALERTB-SOL-13).
   */
  fresh: boolean;
  switch: SwitchRecord | null;
  rooms: Map<string, RoomRecord>;
  endpoint: EndpointRecord;
  /** Endpoints a key change unsubscribed, newest last, until a renewal names them (TURNALERTB-SOL-03). */
  dropped: string[];
};

/**
 * Whether the page can use the store. `loading` is IndexedDB opening, at
 * the page's load or again after a failed transaction or a lost
 * connection. `failed` is an open that failed or took too long there, tried
 * again at the next action. `blocked` is a browser where IndexedDB will not
 * open at all, as in some private windows, for the page's life.
 */
export type StoreStatus = "loading" | "ready" | "failed" | "blocked";

/** A transaction asked for while the store is not ready, or one that failed. Nothing it would have written was kept. */
export class StoreUnavailable extends Error {
  readonly status: StoreStatus;
  constructor(status: StoreStatus) {
    super(`turn alerts store ${status}`);
    this.status = status;
  }
}

export type IntentStore = {
  /**
   * One readwrite transaction, begun now on the open connection: `change`
   * sees the state as every transaction begun before it left it, and what
   * it changes commits at once, or not at all. It rejects with
   * StoreUnavailable when the store is not ready, and when it fails, and it
   * is never tried again on its own, so it can never land after a newer
   * action of another tab (TURNALERTB-SOL-14).
   */
  update<T>(change: (state: IntentState) => T): Promise<T>;
  /** The state as committed now, as a copy. A read that fails is read once more once the connection opens again. */
  read(): Promise<IntentState>;
  status(): StoreStatus;
  /** The status once the store is no longer loading. */
  settled(): Promise<StoreStatus>;
  /**
   * Opens IndexedDB again where it failed, as at the next room open, with
   * the status left failed until it opens. The status once this open, or
   * one already under way, is done.
   */
  retry(): Promise<StoreStatus>;
  /** Called at each change of the status. */
  watch(listener: (status: StoreStatus) => void): () => void;
};

/** The next seq from the store's counter. */
export function draw(state: IntentState): number {
  state.counter += 1;
  return state.counter;
}

/**
 * An epoch: the time it was made, as zero-padded base36 milliseconds, then
 * random characters, so two epochs compare as text in the order they were
 * made, and two made in one millisecond still differ. `above` is an epoch
 * the new one must pass, as the server's after it refused this store's,
 * which mends an epoch made while the clock had stepped back.
 */
export function newEpoch(above?: string, now: number = Date.now()): string {
  const floor = above === undefined ? 0 : parseInt(above.slice(0, EPOCH_TIME_DIGITS), 36) + 1;
  const time = Math.max(now, Number.isFinite(floor) ? floor : 0).toString(36).padStart(EPOCH_TIME_DIGITS, "0");
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let random = "";
  for (const b of bytes) random += (b % 36).toString(36);
  return `${time}${random}`;
}

export function emptyState(epoch: string, fresh = false, id = ""): IntentState {
  return { id, epoch, counter: 0, fresh, switch: null, rooms: new Map(), endpoint: { stored: null, adopted: null, gen: 0 }, dropped: [] };
}

/** A store's id: random enough that two stores of one browser never share one. */
export function storeId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += (b % 36).toString(36);
  return out;
}

export function copyState(state: IntentState): IntentState {
  return {
    id: state.id,
    epoch: state.epoch,
    counter: state.counter,
    fresh: state.fresh,
    switch: state.switch ? { ...state.switch } : null,
    rooms: new Map([...state.rooms].map(([id, r]) => [id, { ...r }])),
    endpoint: { ...state.endpoint },
    dropped: [...state.dropped],
  };
}

// ---- the store as IndexedDB keeps it: one record per key

const ROOM = "room:";
type Stored = { key: string; value: unknown };

/** The records a state is kept as. */
export function recordsOf(state: IntentState): Map<string, string> {
  const out = new Map<string, string>();
  const meta = { id: state.id, epoch: state.epoch, counter: state.counter };
  out.set("meta", JSON.stringify(state.fresh ? { ...meta, fresh: true } : meta));
  if (state.switch) out.set("switch", JSON.stringify(state.switch));
  out.set("endpoint", JSON.stringify(state.endpoint));
  if (state.dropped.length > 0) out.set("dropped", JSON.stringify(state.dropped));
  for (const [id, room] of state.rooms) out.set(`${ROOM}${id}`, JSON.stringify(room));
  return out;
}

/** The state its records say, or a new store's where they hold no meta record, as one whose records the browser cleared. */
export function stateOf(records: readonly Stored[], epoch: () => string): IntentState {
  const by = new Map(records.map((r) => [r.key, r.value]));
  const meta = by.get("meta") as { id?: unknown; epoch?: unknown; counter?: unknown; fresh?: unknown } | undefined;
  if (!meta || typeof meta.epoch !== "string" || typeof meta.counter !== "number") return emptyState(epoch(), true);
  const state = emptyState(meta.epoch, meta.fresh === true, typeof meta.id === "string" ? meta.id : "");
  state.counter = meta.counter;
  const sw = by.get("switch") as SwitchRecord | undefined;
  if (sw && typeof sw.on === "boolean" && typeof sw.seq === "number") state.switch = { on: sw.on, seq: sw.seq, tap: String(sw.tap), done: sw.done === true };
  const ep = by.get("endpoint") as EndpointRecord | undefined;
  if (ep && typeof ep.gen === "number") state.endpoint = { stored: typeof ep.stored === "string" ? ep.stored : null, adopted: typeof ep.adopted === "string" ? ep.adopted : null, gen: ep.gen };
  const dropped = by.get("dropped");
  if (Array.isArray(dropped)) state.dropped = dropped.filter((e): e is string => typeof e === "string");
  for (const [key, value] of by) {
    if (!key.startsWith(ROOM)) continue;
    const r = value as RoomRecord;
    if (typeof r?.open !== "boolean" || typeof r.seq !== "number") continue;
    const room: RoomRecord = { open: r.open, seq: r.seq, row: typeof r.row === "string" ? r.row : null };
    if (room.row && typeof r.gen === "number" && typeof r.at === "number") Object.assign(room, { gen: r.gen, at: r.at });
    state.rooms.set(key.slice(ROOM.length), room);
  }
  return state;
}

const DB_NAME = "raccoon.turnAlerts";
const STORE = "state";

/** How long an open may take before the page counts the store as failed and says to reload. */
export const OPEN_TIMEOUT_MS = 5_000;

/**
 * The store in IndexedDB. It opens as the page loads, and nothing waits on
 * it: a transaction begins only on an open connection, at the call, so its
 * place among every tab's transactions is the moment it was asked for
 * (TURNALERTB-SOL-14). A transaction that fails, or a connection the
 * browser closes, has the page open IndexedDB again, loading meanwhile. An
 * open that errors is tried once more, and one that takes longer than
 * OPEN_TIMEOUT_MS fails. A failed store's open is tried again with the
 * status left failed, so the page keeps the failed line, and a Leave or Off
 * made meanwhile goes to the journal at once, rather than reading as
 * loading for as long as the open may take (LP67-FAILED-3). Where the first
 * open errors twice, IndexedDB is
 * blocked here. There is no second store in the page's memory: a page
 * without the shared store changes no intent and sends nothing
 * (TA-B-OPUS-15, TURNALERTB-SOL-01).
 */
export function indexedDbStore(idb: IDBFactory, options: { openTimeoutMs?: number } = {}): IntentStore {
  const timeoutMs = options.openTimeoutMs ?? OPEN_TIMEOUT_MS;
  let status: StoreStatus = "loading";
  const listeners = new Set<(next: StoreStatus) => void>();
  const become = (next: StoreStatus) => {
    if (status === next) return;
    status = next;
    for (const listener of [...listeners]) listener(next);
  };
  let db: IDBDatabase | null = null;
  /** Each connect, so the answer of one a later connect replaced is closed rather than used. */
  let connects = 0;

  /** One open: the connection, "error" where IndexedDB refused, or "late" past the timeout. A connection that arrives late is closed. */
  const openOnce = (): Promise<IDBDatabase | "error" | "late"> =>
    new Promise((resolve) => {
      let done = false;
      const finish = (got: IDBDatabase | "error" | "late") => {
        if (done) {
          if (typeof got === "object") got.close();
          return;
        }
        done = true;
        clearTimeout(timer);
        resolve(got);
      };
      const timer = setTimeout(() => finish("late"), timeoutMs);
      // Node, where the unit tests load this file, would wait on the timer of an open that never answers. A page has nothing to keep alive.
      (timer as { unref?: () => void }).unref?.();
      let req: IDBOpenDBRequest;
      try {
        req = idb.open(DB_NAME, 1);
      } catch {
        finish("error");
        return;
      }
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: "key" });
        store.put({ key: "meta", value: { id: storeId(), epoch: newEpoch(), counter: 0, fresh: true } });
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish("error");
      // An older connection in another tab holds the database open: this page waits, as that tab closes at its versionchange, or times out.
      req.onblocked = () => undefined;
    });

  const connect = async (first: boolean): Promise<StoreStatus> => {
    const mine = ++connects;
    let got = await openOnce();
    if (got === "error") got = await openOnce();
    if (mine !== connects) {
      if (typeof got === "object") got.close();
      return status;
    }
    if (typeof got !== "object") {
      become(got === "error" && first ? "blocked" : "failed");
      return status;
    }
    const opened = got;
    // Another tab deletes or upgrades the database, or the browser drops the connection: the page opens it again.
    opened.onversionchange = () => {
      opened.close();
      lost(opened);
    };
    opened.onclose = () => lost(opened);
    db = opened;
    become("ready");
    return status;
  };
  let settling = connect(true);
  /** A failed store's open under way, which a second retry joins. */
  let retrying: Promise<StoreStatus> | null = null;

  /** The connection failed under a transaction or closed: no tap is taken until it opens again. */
  const lost = (conn: IDBDatabase) => {
    if (db !== conn) return;
    db = null;
    try {
      conn.close();
    } catch {
      // Closed already.
    }
    become("loading");
    settling = connect(false);
  };

  const transact = <T>(mode: IDBTransactionMode, change: (state: IntentState) => T): Promise<T> => {
    const conn = db;
    if (status !== "ready" || !conn) return Promise.reject(new StoreUnavailable(status));
    let tx: IDBTransaction;
    try {
      tx = conn.transaction(STORE, mode);
    } catch {
      lost(conn);
      return Promise.reject(new StoreUnavailable(status));
    }
    const store = tx.objectStore(STORE);
    return new Promise<T>((resolve, reject) => {
      let result: T;
      let threw = false;
      const all = store.getAll();
      all.onsuccess = () => {
        const records = all.result as Stored[];
        const state = stateOf(records, newEpoch);
        const before = recordsOf(state);
        // A store with no meta record takes its id, and so its meta record, with its first write.
        if (mode === "readwrite" && state.id === "") state.id = storeId();
        try {
          result = change(state);
        } catch (err) {
          // A change that threw is the caller's to hear, and the store is fine.
          threw = true;
          tx.abort();
          reject(err);
          return;
        }
        if (mode === "readonly") return;
        const after = recordsOf(state);
        for (const [key, value] of after) if (before.get(key) !== value || records.length === 0) store.put({ key, value: JSON.parse(value) as unknown });
        for (const key of before.keys()) if (!after.has(key)) store.delete(key);
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => {
        if (threw) return;
        lost(conn);
        reject(new StoreUnavailable(status));
      };
    });
  };

  return {
    update: (change) => transact("readwrite", change),
    read: () =>
      transact("readonly", copyState).catch((err: unknown) => {
        if (!(err instanceof StoreUnavailable)) throw err;
        // Reads change nothing, so one is safe to ask again once the connection is back, which a sibling's failure may already have brought.
        return (status === "loading" ? settling : Promise.resolve(status)).then((now) => (now === "ready" ? transact("readonly", copyState) : Promise.reject(new StoreUnavailable(now))));
      }),
    status: () => status,
    settled: () => (status === "loading" ? settling : Promise.resolve(status)),
    retry() {
      if (status === "loading") return settling;
      if (status !== "failed") return Promise.resolve(status);
      retrying ??= connect(false).finally(() => (retrying = null));
      return retrying;
    },
    watch(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Where the page has no IndexedDB at all: nothing is stored, so nothing is changed or sent (D-261129-438). */
export function blockedStore(): IntentStore {
  const refuse = () => Promise.reject(new StoreUnavailable("blocked"));
  return {
    update: refuse,
    read: refuse,
    status: () => "blocked",
    settled: () => Promise.resolve("blocked"),
    retry: () => Promise.resolve("blocked" as const),
    watch: () => () => undefined,
  };
}
