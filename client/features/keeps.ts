import type { RoomState } from "#shared/model.ts";
import type { StoreApi } from "zustand/vanilla";
import type { RoomScope } from "../state/scope.ts";

/*
 * What a tool's store keeps over a reload (docs/design/design-v1-reload-keeps.md 3),
 * said beside the store itself. Each choice comes with the check that reads
 * it back, since the record may be another build's. What a store leaves out
 * starts over: the gesture under way, and whatever shows players something
 * at once.
 */

export type Keeps = {
  /** The choices as they stand, for the record: ids, numbers and words of the app's own, never a name anybody gave. */
  now(scope: RoomScope): unknown;
  /** A record's choices as this build reads them, with the way to put them back, or null where one of them cannot be read. */
  read(raw: unknown): { choices: unknown; put(scope: RoomScope): void } | null;
  /** Back to what the tool starts with. */
  startOver(scope: RoomScope): void;
  /** Lets go of a choice the room no longer holds. */
  settle?(scope: RoomScope, view: RoomState): void;
};

export type Check<T> = (x: unknown) => x is T;

/** One of the app's own words. All of them are named, so a word added to the type without being added here fails to compile. */
export function wordOf<T extends string>(words: Readonly<Record<T, true>>): Check<T> {
  return (x): x is T => typeof x === "string" && Object.hasOwn(words, x);
}

/** One of a row's choices. */
export function oneOf<T extends string | number>(choices: readonly { value: T }[]): Check<T> {
  return (x): x is T => choices.some((c) => c.value === x);
}

export const isOn: Check<boolean> = (x) => typeof x === "boolean";

/** An id, which only the room can say more of. None of the app's is near this long. */
export const isId: Check<string> = (x): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;

/** A stepper's value: from `min` to `max` in steps of `step`. */
export function steps(min: number, max: number, step = 1): Check<number> {
  return (x): x is number => typeof x === "number" && x >= min && x <= max && Number.isInteger(x / step);
}

export function orNull<T>(check: Check<T>): Check<T | null> {
  return (x): x is T | null => x === null || check(x);
}

/** Keeps the fields of a store that have a check here, all of them or none. */
export function keepsOf<S extends object, K extends keyof S & string>(storeIn: (scope: RoomScope) => StoreApi<S>, checks: { readonly [P in K]: Check<S[P]> }): Keeps {
  const names = Object.keys(checks) as K[];
  const choicesOf = (from: Readonly<Pick<S, K>>) => {
    const choices: Partial<S> = {};
    for (const name of names) choices[name] = from[name];
    return choices;
  };
  const isKept = (raw: unknown): raw is Pick<S, K> => typeof raw === "object" && raw !== null && names.every((name) => Object.hasOwn(raw, name) && checks[name]((raw as Record<K, unknown>)[name]));
  return {
    now: (scope) => choicesOf(storeIn(scope).getState()),
    read(raw) {
      if (!isKept(raw)) return null;
      const choices = choicesOf(raw);
      return { choices, put: (scope) => storeIn(scope).setState(choices) };
    },
    startOver(scope) {
      const store = storeIn(scope);
      store.setState(choicesOf(store.getInitialState()));
    },
  };
}

/** The keeps of a tool whose choices stand in several stores. One that cannot be read costs them all. */
export function together(parts: Readonly<Record<string, Keeps>>): Keeps {
  const all = Object.entries(parts);
  return {
    now: (scope) => Object.fromEntries(all.map(([name, keeps]) => [name, keeps.now(scope)])),
    read(raw) {
      if (typeof raw !== "object" || raw === null) return null;
      const read = all.flatMap(([name, keeps]) => {
        const part = Object.hasOwn(raw, name) ? keeps.read((raw as Record<string, unknown>)[name]) : null;
        return part ? [{ name, part }] : [];
      });
      if (read.length < all.length) return null;
      return {
        choices: Object.fromEntries(read.map(({ name, part }) => [name, part.choices])),
        put: (scope) => read.forEach(({ part }) => part.put(scope)),
      };
    },
    startOver: (scope) => all.forEach(([, keeps]) => keeps.startOver(scope)),
    settle: (scope, view) => all.forEach(([, keeps]) => keeps.settle?.(scope, view)),
  };
}
