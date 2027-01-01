/** One value with useSyncExternalStore's shape, so it has one source and every reader follows it. */
export class Value<T> {
  #value: T;
  readonly #listeners = new Set<() => void>();
  constructor(value: T) {
    this.#value = value;
  }
  readonly get = (): T => this.#value;
  readonly set = (next: T): void => {
    if (Object.is(next, this.#value)) return;
    this.#value = next;
    for (const listener of [...this.#listeners]) listener();
  };
  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
}

export type ServerSwitch = {
  /** Asks the server, once a page load. */
  ask(): Promise<boolean>;
  /** What the server said, or null until it has. */
  now(): boolean | null;
  /** Follows the switch. The first reader asks the server. */
  subscribe(listener: () => void): () => void;
  /** Forgets the answer, so a test can give another. */
  resetForTests(): void;
};

/**
 * A part of the app that the server's owner turns on, as GET /api/config
 * says it. `read` gives null where the server could not be read: that
 * counts as off, the safe answer, and the next reader asks again.
 */
export function serverSwitch(read: () => Promise<boolean | null>): ServerSwitch {
  const value = new Value<boolean | null>(null);
  let asked: Promise<boolean> | null = null;
  const ask = () =>
    (asked ??= read().then((on) => {
      if (on === null) asked = null;
      value.set(on === true);
      return on === true;
    }));
  return {
    ask,
    now: value.get,
    subscribe(listener) {
      void ask();
      return value.subscribe(listener);
    },
    resetForTests() {
      asked = null;
      value.set(null);
    },
  };
}
