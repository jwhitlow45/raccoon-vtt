import { useRef, useState } from "react";

/*
 * Names for the rows of a list whose values carry none of their own, such as
 * a party's levels. A place in the list is no name: with another row gone, a
 * press, a typed number or a yes meant for one row would reach the one that
 * took its place.
 */

export type Row<T> = { id: string; value: T };

/** What makes two values the same row, each a reading of the value, from the closest to the loosest. */
export type Likeness<T> = readonly ((value: T) => string)[];

let made = 0;
const newRow = <T>(value: T): Row<T> => ({ id: `row-${++made}`, value });

/**
 * The rows of a list that was changed from outside, which says only what it
 * holds now. A value keeps the row it had where a reading finds as many of
 * it on both sides, paired in their order. Where it could be any of several,
 * it is a new row: nothing meant for one of them may then reach another.
 */
export function followRows<T>(rows: readonly Row<T>[], next: readonly T[], alike: Likeness<T>): Row<T>[] {
  const ids = new Map<number, string>();
  let left = [...rows];
  for (const reading of alike) {
    const open = next.flatMap((value, at) => (ids.has(at) ? [] : [{ at, reads: reading(value) }]));
    for (const reads of new Set(open.map((o) => o.reads))) {
      const now = open.filter((o) => o.reads === reads);
      const before = left.filter((row) => reading(row.value) === reads);
      if (now.length !== before.length) continue;
      now.forEach((o, i) => ids.set(o.at, before[i]!.id));
      left = left.filter((row) => !before.includes(row));
    }
  }
  return next.map((value, at) => (ids.has(at) ? { id: ids.get(at)!, value } : newRow(value)));
}

export type Rows<T> = {
  rows: readonly Row<T>[];
  /** Changes the row's own value, or others with it, never how many there are. */
  change(id: string, to: (values: T[], index: number) => readonly T[]): void;
  remove(id: string): void;
  /** Puts more values at the end. */
  append(to: (values: T[]) => readonly T[]): void;
};

/**
 * The rows of `values`, which the caller holds, by names that stay while
 * they stand. Each change reads the list as it is by then and not as it was
 * drawn, so a number typed in a row, which its field sends as it leaves the
 * page, does nothing once the row has gone. `alike` stays the same between
 * two draws.
 */
export function useRows<T>(values: readonly T[], alike: Likeness<T>, onChange: (values: T[]) => void): Rows<T> {
  const [held, setHeld] = useState(() => ({ values, rows: followRows<T>([], values, alike) }));
  let drawn = held;
  if (held.values !== values) {
    drawn = { values, rows: followRows(held.rows, values, alike) };
    setHeld(drawn);
  }
  const now = useRef({ rows: drawn.rows, onChange });
  now.current = { rows: drawn.rows, onChange };
  const put = (rows: Row<T>[]) => {
    const next = rows.map((row) => row.value);
    now.current = { ...now.current, rows };
    setHeld({ values: next, rows });
    now.current.onChange(next);
  };
  const valuesNow = () => now.current.rows.map((row) => row.value);
  return {
    rows: drawn.rows,
    change(id, to) {
      const { rows } = now.current;
      const index = rows.findIndex((row) => row.id === id);
      if (index < 0) return;
      const next = to(valuesNow(), index);
      if (next.some((value, i) => value !== rows[i]!.value)) put(rows.map((row, i) => ({ id: row.id, value: next[i]! })));
    },
    remove(id) {
      const { rows } = now.current;
      const next = rows.filter((row) => row.id !== id);
      if (next.length < rows.length) put(next);
    },
    append(to) {
      const { rows } = now.current;
      const next = to(valuesNow());
      if (next.length > rows.length) put([...rows, ...next.slice(rows.length).map(newRow)]);
    },
  };
}
