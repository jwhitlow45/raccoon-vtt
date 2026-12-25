/**
 * Puts two changes of one text or list together: `theirs`, which the room
 * holds, and `mine`, which this page made of the same `base`. Null means
 * both changed the same thing in two ways, and only a person can say which
 * one stays. Nothing either of them wrote is dropped without that.
 */

type Hunk = { from: number; to: number; lines: readonly string[] };

const linesOf = (text: string): string[] => (text === "" ? [] : text.replace(/\r\n?/g, "\n").split("\n"));

/** What turns `a` into `b`: runs of `a`'s lines and what stands in their place, in order. A run changed into as many lines counts line by line. */
function hunksOf(a: readonly string[], b: readonly string[]): Hunk[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const rows = a.length - start - end;
  const cols = b.length - start - end;
  // The length of the longest common run of lines from each pair on, row by row.
  const width = cols + 1;
  const longest = new Uint16Array((rows + 1) * width);
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      longest[i * width + j] = a[start + i] === b[start + j] ? longest[(i + 1) * width + j + 1]! + 1 : Math.max(longest[(i + 1) * width + j]!, longest[i * width + j + 1]!);
    }
  }
  const out: Hunk[] = [];
  let i = 0;
  let j = 0;
  while (i < rows || j < cols) {
    if (i < rows && j < cols && a[start + i] === b[start + j]) {
      i++;
      j++;
      continue;
    }
    const from = i;
    const at = j;
    while ((i < rows || j < cols) && !(i < rows && j < cols && a[start + i] === b[start + j])) {
      if (j >= cols || (i < rows && longest[(i + 1) * width + j]! >= longest[i * width + j + 1]!)) i++;
      else j++;
    }
    const lines = b.slice(start + at, start + j);
    if (lines.length === i - from) lines.forEach((line, k) => out.push({ from: start + from + k, to: start + from + k + 1, lines: [line] }));
    else out.push({ from: start + from, to: start + i, lines });
  }
  return out;
}

const sameLines = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((line, i) => line === b[i]);

/** What stands where both changed the same thing, once a person said so. */
export type Prefer = "mine" | "theirs" | "both";

/** What stands in place of the lines `from` to `to` after the changes in it. */
function changed(lines: readonly string[], from: number, to: number, hunks: readonly Hunk[]): string[] {
  const out: string[] = [];
  let at = from;
  for (const h of hunks) {
    out.push(...lines.slice(at, h.from), ...h.lines);
    at = h.to;
  }
  return [...out, ...lines.slice(at, to)];
}

/**
 * Two changes of one text, joined by line, which is a paragraph where
 * people write notes. Lines both added in the same place stay both,
 * theirs first. Null where both changed the same lines, unless `prefer`
 * says what stands there.
 */
export function joinText(base: string, theirs: string, mine: string, prefer?: Prefer): string | null {
  if (mine === base) return theirs;
  if (theirs === base || theirs === mine) return mine;
  const lines = linesOf(base);
  const a = hunksOf(lines, linesOf(theirs));
  const b = hunksOf(lines, linesOf(mine));
  const out: string[] = [];
  let at = 0;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const [x, y] = [a[i], b[j]];
    // An added run stands before what replaces the line after it.
    const first = !y || (x && (x.from < y.from || (x.from === y.from && x.to <= y.to))) ? x! : y;
    const { from } = first;
    let { to } = first;
    // The next change goes with every change of either side that overlaps it, and with the other's own adding of the same lines.
    const goes = (h: Hunk | undefined) => h !== undefined && (h === first || (h.from < to && from < h.to) || (h.from === from && h.to === to && sameLines(h.lines, first.lines)));
    const [x0, y0] = [i, j];
    while (goes(a[i]) || goes(b[j])) to = Math.max(to, goes(a[i]) ? a[i++]!.to : b[j++]!.to);
    const t = changed(lines, from, to, a.slice(x0, i));
    const m = changed(lines, from, to, b.slice(y0, j));
    out.push(...lines.slice(at, from));
    at = to;
    if (j === y0 || sameLines(t, m)) out.push(...t);
    else if (i === x0) out.push(...m);
    else if (prefer === undefined) return null;
    else out.push(...(prefer === "mine" ? [] : t), ...(prefer === "theirs" ? [] : m));
  }
  out.push(...lines.slice(at));
  return out.join("\n");
}

export type ListRule<T> = {
  /** Names an item in all three lists. Two items of one list never share a key. */
  key(item: T): string;
  same(a: T, b: T): boolean;
  /** Joins two changes of one item, or null where they cannot be. Left out, two different changes never can. */
  join?(base: T, theirs: T, mine: T): T | null;
};

/**
 * Two changes of one list, joined by item. An item one side removed and the
 * other changed cannot be joined. The order is mine where I moved items,
 * else theirs, and what the other side added stands after the item it was
 * added after. `prefer` says what stands where the two cannot be joined, and
 * both of a removed item and a changed one is the changed one. Two changes
 * of one item cannot both stand, so that is still null.
 */
export function joinList<T>(base: readonly T[], theirs: readonly T[], mine: readonly T[], rule: ListRule<T>, prefer?: Prefer): T[] | null {
  const byKey = (list: readonly T[]) => new Map(list.map((item) => [rule.key(item), item]));
  const [was, t, m] = [byKey(base), byKey(theirs), byKey(mine)];
  if (was.size !== base.length || t.size !== theirs.length || m.size !== mine.length) return null;
  const kept = new Map<string, T>();
  for (const key of new Set([...t.keys(), ...m.keys()])) {
    const [b, x, y] = [was.get(key), t.get(key), m.get(key)];
    if (x !== undefined && y !== undefined) {
      if (rule.same(x, y) || (b !== undefined && rule.same(y, b))) kept.set(key, x);
      else if (b !== undefined && rule.same(x, b)) kept.set(key, y);
      else {
        const joined = (b === undefined ? null : rule.join?.(b, x, y)) ?? (prefer === "mine" ? y : prefer === "theirs" ? x : null);
        if (joined === null) return null;
        kept.set(key, joined);
      }
    } else {
      const one = (x ?? y)!;
      if (b === undefined) kept.set(key, one);
      // The other side removed it.
      else if (!rule.same(one, b)) {
        if (prefer === undefined) return null;
        if (prefer === "both" || (prefer === "mine") === (y !== undefined)) kept.set(key, one);
      }
    }
  }
  const order = (list: ReadonlyMap<string, T>, other: ReadonlyMap<string, T>) => [...list.keys()].filter((key) => other.has(key));
  const moved = !sameLines(order(was, m), order(m, was));
  const [first, second] = moved ? [m, t] : [t, m];
  const keys = [...first.keys()].filter((key) => kept.has(key));
  let after: string | undefined;
  for (const key of second.keys()) {
    if (!kept.has(key)) continue;
    if (!keys.includes(key)) {
      let at = after === undefined ? 0 : keys.indexOf(after) + 1;
      while (at < keys.length && !was.has(keys[at]!) && !second.has(keys[at]!)) at++;
      keys.splice(at, 0, key);
    }
    after = key;
  }
  return keys.map((key) => kept.get(key)!);
}

/** The lines of a changed text, each with whether the change wrote it, so a long one shows where to look. */
export function markedLines(base: string, text: string): { line: string; changed: boolean }[] {
  const lines = linesOf(text);
  const changed = new Set<number>();
  let shift = 0;
  for (const hunk of hunksOf(linesOf(base), lines)) {
    hunk.lines.forEach((_, i) => changed.add(hunk.from + shift + i));
    shift += hunk.lines.length - (hunk.to - hunk.from);
  }
  return lines.map((line, i) => ({ line, changed: changed.has(i) }));
}
