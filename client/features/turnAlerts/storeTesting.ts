import { emptyState, indexedDbStore, type IntentState, type IntentStore, stateOf } from "./store.ts";

/*
 * IndexedDB as the tests see it, under the real store (store.ts): one
 * database every tab of a browser shares, whose transactions run one at a
 * time in the order they were begun, each on what the ones before it
 * committed. `step` is awaited before each one runs, so a test or the model
 * decides when work resumes, but never in what order transactions run. A
 * closed tab's transactions that have not run never do, as the browser
 * aborts them with the page.
 */

export type SharedStore = {
  /**
   * A tab's store. `blocked` is a tab where IndexedDB will not open. `opened`
   * holds the tab's open until it resolves, as a slow open does.
   */
  tab(options?: { blocked?: boolean; opened?: Promise<void>; openTimeoutMs?: number }): IntentStore & { close(): void };
  /** The database as committed now. */
  now(): IntentState;
  /**
   * The browser drops the database between two transactions, as eviction
   * does, and closes every connection to it: the next open makes a new
   * store, under a new epoch.
   */
  evict(): void;
  /** Transactions begun and not yet run. */
  pending(): number;
  /** The next `count` transactions to run, in any tab, after `skip` that run as usual, abort as WebKit's lost connection does. */
  failNext(count?: number, skip?: number): void;
  /** Every transaction aborts and every open errors until `heal()`, as a browser whose storage stopped answering. */
  breakAll(): void;
  heal(): void;
  /** Every open begun from now waits until the returned function is called, as an open that takes its time after a lost connection. */
  holdOpens(): () => void;
};

type Life = { closed: boolean };
type Job = { run: () => void; life: Life };
type Handler = ((this: unknown, ev: unknown) => unknown) | null;

const lostConnection = () => new DOMException("Connection to Indexed Database server lost. Refresh the page to try again", "UnknownError");

export function sharedStore(step: () => Promise<void> = () => Promise.resolve()): SharedStore {
  /** The records, or null with no database. */
  let records: Map<string, unknown> | null = null;
  const queue: Job[] = [];
  const connections = new Set<{ fire(): void }>();
  let failing = 0;
  let skipping = 0;
  let broken = false;
  /** What opens begun now wait for, from `holdOpens`. */
  let opening: Promise<void> | null = null;
  let running = false;
  const pump = async () => {
    if (running) return;
    running = true;
    try {
      while (queue.length > 0) {
        await step();
        const job = queue.shift()!;
        if (!job.life.closed) job.run();
      }
    } finally {
      running = false;
    }
  };

  const connection = (life: Life) => {
    const handle = {
      closed: false,
      onclose: null as Handler,
      onversionchange: null as Handler,
      /** The browser closes it, as eviction does. */
      fire() {
        handle.closed = true;
        handle.onclose?.call(handle, {});
      },
      close() {
        handle.closed = true;
        connections.delete(handle);
      },
      transaction(_name: string, mode: IDBTransactionMode) {
        if (handle.closed) throw new DOMException("The database connection is closing.", "InvalidStateError");
        const writes: Array<() => void> = [];
        const reads: Array<() => void> = [];
        let aborted = false;
        const tx = {
          error: null as DOMException | null,
          oncomplete: null as Handler,
          onabort: null as Handler,
          abort() {
            aborted = true;
          },
          objectStore: () => ({
            getAll() {
              const req = { result: null as unknown, onsuccess: null as Handler };
              reads.push(() => {
                req.result = [...(records ?? new Map<string, unknown>())].map(([key, value]) => ({ key, value: structuredClone(value) }));
                req.onsuccess?.call(req, {});
              });
              return req;
            },
            put: (v: { key: string; value: unknown }) => void writes.push(() => records?.set(v.key, structuredClone(v.value))),
            delete: (key: string) => void writes.push(() => records?.delete(key)),
          }),
        };
        queue.push({
          life,
          run: () => {
            if (!handle.closed && !broken && failing > 0 && skipping > 0) skipping -= 1;
            else if (handle.closed || broken || failing > 0) {
              if (!handle.closed && !broken) failing -= 1;
              tx.error = lostConnection();
              tx.onabort?.call(tx, {});
              return;
            }
            for (const read of reads) read();
            if (aborted) {
              tx.onabort?.call(tx, {});
              return;
            }
            if (mode === "readwrite") for (const write of writes) write();
            tx.oncomplete?.call(tx, {});
          },
        });
        void pump();
        return tx;
      },
    };
    connections.add(handle);
    return handle;
  };

  /** A tab's IDBFactory: only `open`, as store.ts uses it. */
  const factory = (life: Life, blocked: boolean, opened: Promise<void>): IDBFactory => {
    const open = () => {
      const req = { result: null as unknown, error: null as unknown, onupgradeneeded: null as Handler, onsuccess: null as Handler, onerror: null as Handler, onblocked: null as Handler };
      // Only a held open takes the extra step, so every other open answers at the same point as before, and recorded runs replay alike.
      const hold = opening;
      void (hold ? opened.then(() => hold) : opened).then(() => {
        if (life.closed) return;
        if (blocked || broken) {
          req.error = new DOMException("The operation failed for reasons unrelated to the database itself", "UnknownError");
          req.onerror?.call(req, {});
          return;
        }
        if (records === null) {
          const made = new Map<string, unknown>();
          records = made;
          req.result = { createObjectStore: () => ({ put: (v: { key: string; value: unknown }) => void made.set(v.key, structuredClone(v.value)) }) };
          req.onupgradeneeded?.call(req, {});
        }
        req.result = connection(life);
        req.onsuccess?.call(req, {});
      });
      return req;
    };
    return { open } as unknown as IDBFactory;
  };

  return {
    tab(options = {}) {
      const life: Life = { closed: false };
      const store = indexedDbStore(factory(life, options.blocked === true, options.opened ?? Promise.resolve()), { openTimeoutMs: options.openTimeoutMs ?? 60_000 });
      return { ...store, close: () => void (life.closed = true) };
    },
    now: () => (records === null ? emptyState("", true) : stateOf([...records].map(([key, value]) => ({ key, value: structuredClone(value) })), () => "")),
    evict() {
      records = null;
      for (const conn of [...connections]) {
        connections.delete(conn);
        conn.fire();
      }
    },
    pending: () => queue.length,
    failNext(count = 1, skip = 0) {
      failing += count;
      skipping = skip;
    },
    breakAll() {
      broken = true;
    },
    heal() {
      broken = false;
    },
    holdOpens() {
      let release!: () => void;
      opening = new Promise<void>((resolve) => (release = resolve));
      return () => {
        opening = null;
        release();
      };
    },
  };
}
