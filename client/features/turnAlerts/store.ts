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

/** A room's newest Open or Leave, and its row. */
export type RoomRecord = { open: boolean; seq: number; row: RowState };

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
   * Made with the store, so a store the browser evicted, or a page's
   * memory, starts above every order of the store before it
   * (D-261129-432). The server keeps each session's highest, and answers a
   * request under a lower one with its own, which the store then moves
   * above.
   */
  epoch: string;
  counter: number;
  switch: SwitchRecord | null;
  rooms: Map<string, RoomRecord>;
  endpoint: EndpointRecord;
  /** Endpoints a key change unsubscribed, newest last, until a renewal names them (TURNALERTB-SOL-03). */
  dropped: string[];
};

export type IntentStore = {
  /**
   * One readwrite transaction, begun now: `change` sees the state as every
   * transaction begun before it left it, and what it changes commits at
   * once, or not at all.
   */
  update<T>(change: (state: IntentState) => T): Promise<T>;
  /** The state as committed now, as a copy. */
  read(): Promise<IntentState>;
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

export function emptyState(epoch: string): IntentState {
  return { epoch, counter: 0, switch: null, rooms: new Map(), endpoint: { stored: null, adopted: null, gen: 0 }, dropped: [] };
}

export function copyState(state: IntentState): IntentState {
  return {
    epoch: state.epoch,
    counter: state.counter,
    switch: state.switch ? { ...state.switch } : null,
    rooms: new Map([...state.rooms].map(([id, r]) => [id, { ...r }])),
    endpoint: { ...state.endpoint },
    dropped: [...state.dropped],
  };
}

/**
 * The store in this page's memory alone, where IndexedDB cannot open, as in
 * an old private mode. Each page load is a new epoch, so the server takes
 * its orders as newer than any page's before it.
 */
export function memoryStore(epoch: string = newEpoch()): IntentStore {
  let state = emptyState(epoch);
  return {
    update: (change) => {
      // On a copy, so a change that throws commits nothing, as a transaction would.
      const next = copyState(state);
      try {
        const result = change(next);
        state = next;
        return Promise.resolve(result);
      } catch (err) {
        return Promise.reject(err);
      }
    },
    read: () => Promise.resolve(copyState(state)),
  };
}

// ---- the store as IndexedDB keeps it: one record per key

const ROOM = "room:";
type Stored = { key: string; value: unknown };

/** The records a state is kept as. */
export function recordsOf(state: IntentState): Map<string, string> {
  const out = new Map<string, string>();
  out.set("meta", JSON.stringify({ epoch: state.epoch, counter: state.counter }));
  if (state.switch) out.set("switch", JSON.stringify(state.switch));
  out.set("endpoint", JSON.stringify(state.endpoint));
  if (state.dropped.length > 0) out.set("dropped", JSON.stringify(state.dropped));
  for (const [id, room] of state.rooms) out.set(`${ROOM}${id}`, JSON.stringify(room));
  return out;
}

/** The state its records say, or a new store's where they hold none. */
export function stateOf(records: readonly Stored[], epoch: () => string): IntentState {
  const by = new Map(records.map((r) => [r.key, r.value]));
  const meta = by.get("meta") as { epoch?: unknown; counter?: unknown } | undefined;
  if (!meta || typeof meta.epoch !== "string" || typeof meta.counter !== "number") return emptyState(epoch());
  const state = emptyState(meta.epoch);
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
    if (typeof r?.open === "boolean" && typeof r.seq === "number") state.rooms.set(key.slice(ROOM.length), { open: r.open, seq: r.seq, row: typeof r.row === "string" ? r.row : null });
  }
  return state;
}

const DB_NAME = "raccoon.turnAlerts";
const STORE = "state";

/**
 * The store in IndexedDB. It opens as the page loads, and a transaction
 * asked for before it has opened waits, then begins in the order asked as
 * soon as it opens. Once open, each transaction begins at the call, so its
 * place among every tab's transactions is the moment it was asked for.
 * Where IndexedDB cannot open, or a transaction fails, or the browser
 * closes the database, the page goes on in its memory, from what it last
 * read, under a new epoch.
 */
export function indexedDbStore(idb: IDBFactory): IntentStore {
  let fallback: IntentStore | null = null;
  const memory = (): IntentStore => (fallback ??= memoryStore());
  /** The open database, opened again after another tab or the browser closes it, or null where IndexedDB will not open. */
  let db: IDBDatabase | null = null;
  let opening: Promise<IDBDatabase | null> | null = null;
  const open = (): Promise<IDBDatabase | null> =>
    (opening ??= new Promise<IDBDatabase | null>((resolve) => {
      let req: IDBOpenDBRequest;
      try {
        req = idb.open(DB_NAME, 1);
      } catch {
        resolve(null);
        return;
      }
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore(STORE, { keyPath: "key" });
        store.put({ key: "meta", value: { epoch: newEpoch(), counter: 0 } });
      };
      req.onsuccess = () => {
        const opened = req.result;
        const lost = () => {
          if (db === opened) db = null;
          opening = null;
        };
        // Another tab deletes or upgrades the database, or the browser drops it: this page lets go, and its next transaction opens it again.
        opened.onversionchange = () => {
          opened.close();
          lost();
        };
        opened.onclose = lost;
        db = opened;
        resolve(opened);
      };
      req.onerror = () => resolve(null);
      // An older connection in another tab holds the database open: this page waits, as that tab closes at its versionchange.
      req.onblocked = () => undefined;
    }));
  void open();
  const transact = <T>(mode: IDBTransactionMode, change: (state: IntentState) => T): Promise<T> => {
    const run = (conn: IDBDatabase | null): Promise<T> => {
      if (fallback || !conn) return memory().update(change);
      let tx: IDBTransaction;
      try {
        tx = conn.transaction(STORE, mode);
      } catch {
        return memory().update(change);
      }
      const store = tx.objectStore(STORE);
      return new Promise<T>((resolve, reject) => {
        let result: T;
        const all = store.getAll();
        all.onsuccess = () => {
          const records = all.result as Stored[];
          const state = stateOf(records, newEpoch);
          const before = recordsOf(state);
          try {
            result = change(state);
          } catch (err) {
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
        tx.onabort = () => reject(tx.error ?? new DOMException("transaction aborted", "AbortError"));
      }).catch((err: unknown) => {
        // A change that threw is the caller's to hear. A store that failed under it leaves this page in its memory.
        if (!(err instanceof DOMException)) throw err;
        return memory().update(change);
      });
    };
    // Begun at the call where the database is open, so its place among every tab's transactions is the moment it was asked for.
    if (db || fallback) return run(db);
    return open().then(run);
  };
  return {
    update: (change) => transact("readwrite", change),
    read: () => transact("readonly", copyState),
  };
}
