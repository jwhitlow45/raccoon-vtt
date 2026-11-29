import { copyState, emptyState, type IntentState, type IntentStore, memoryStore, newEpoch } from "./store.ts";

/*
 * IndexedDB as the tests see it (store.ts): one database every tab of a
 * browser shares, whose transactions run one at a time in the order they
 * were begun, each on what the ones before it committed. `step` is awaited
 * before each one runs, so a test or the model decides when work resumes,
 * but never in what order transactions run. A closed tab's transactions
 * that have not run never do, as the browser aborts them with the page.
 */

export type SharedStore = {
  /** A tab's view of the database. `blocked` is a tab where IndexedDB cannot open, which keeps the store in its memory. */
  tab(options?: { blocked?: boolean }): IntentStore & { close(): void };
  /** The database as committed now. */
  now(): IntentState;
  /** The browser drops the database between two transactions, as eviction does: the next one finds a new store, under a new epoch. */
  evict(): void;
  /** Transactions begun and not yet run. */
  pending(): number;
};

export function sharedStore(step: () => Promise<void> = () => Promise.resolve()): SharedStore {
  let state = emptyState(newEpoch());
  type Job = { run: () => void; tab: { closed: boolean } };
  const queue: Job[] = [];
  let running = false;
  const pump = async () => {
    if (running) return;
    running = true;
    try {
      while (queue.length > 0) {
        await step();
        const job = queue.shift()!;
        if (!job.tab.closed) job.run();
      }
    } finally {
      running = false;
    }
  };
  const begin = <T>(tab: { closed: boolean }, work: (s: IntentState) => { result: T; commit: IntentState | null }): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      queue.push({
        tab,
        run: () => {
          let out: { result: T; commit: IntentState | null };
          try {
            out = work(copyState(state));
          } catch (err) {
            reject(err);
            return;
          }
          if (out.commit) state = out.commit;
          resolve(out.result);
        },
      });
      void pump();
    });
  return {
    tab(options = {}) {
      const life = { closed: false };
      if (options.blocked) {
        const mem = memoryStore();
        return { ...mem, close: () => void (life.closed = true) };
      }
      return {
        update: (change) =>
          begin(life, (s) => {
            const result = change(s);
            return { result, commit: s };
          }),
        read: () => begin(life, (s) => ({ result: s, commit: null })),
        close: () => void (life.closed = true),
      };
    },
    now: () => copyState(state),
    evict: () => void (state = emptyState(newEpoch())),
    pending: () => queue.length,
  };
}
