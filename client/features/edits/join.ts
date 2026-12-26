/**
 * Puts two changes of one text or list together: `theirs`, which the room
 * holds, and `mine`, which this page made of the same `base`. Null means
 * that only a person can say what stands: both changed the same thing in two
 * ways, or it is not certain which of it is the same. Nothing either of them
 * wrote is dropped without that, and nothing is there twice.
 */

/** Lines `from` to `to` of a text, and what stands in their place. */
type Hunk = { from: number; to: number; lines: readonly string[] };

const linesOf = (text: string): string[] => (text === "" ? [] : text.replace(/\r\n?/g, "\n").split("\n"));

/** The most pairs of lines one comparison looks at, some 2,000 changed lines on each side: a few hundredths of a second and 8 MB. */
const MOST_PAIRS = 4_000_000;

/** What turns `a` into `b`: runs of `a`'s lines and what stands in their place, in order. Too long to compare, all from the first changed line to the last is one run, and `exact` is false. */
function hunksOf(a: readonly string[], b: readonly string[]): { hunks: Hunk[]; exact: boolean } {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const rows = a.length - start - end;
  const cols = b.length - start - end;
  if (rows * cols > MOST_PAIRS) return { hunks: [{ from: start, to: start + rows, lines: b.slice(start, start + cols) }], exact: false };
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
    out.push({ from: start + from, to: start + i, lines: b.slice(start + at, start + j) });
  }
  return { hunks: out, exact: true };
}

/** The same for a join: a run changed into as many lines counts line by line, so two people who changed two lines of it do not meet. */
function changesOf(a: readonly string[], b: readonly string[]): Hunk[] {
  const { hunks, exact } = hunksOf(a, b);
  if (!exact) return hunks;
  return hunks.flatMap((hunk) => (hunk.lines.length === hunk.to - hunk.from ? hunk.lines.map((line, k) => ({ from: hunk.from + k, to: hunk.from + k + 1, lines: [line] })) : [hunk]));
}

const sameLines = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((line, i) => line === b[i]);
/** An empty line says nothing of whose text it is in. */
const written = (line: string) => line.trim() !== "";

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

/** How many lines both begin with, up to the last one that says something. */
function sameStart(a: readonly string[], b: readonly string[]): number {
  let same = 0;
  for (let i = 0; i < a.length && i < b.length && a[i] === b[i]; i++) if (written(a[i]!)) same = i + 1;
  return same;
}

/**
 * What stands where `t` and `m` both took the place of `was`, or null where
 * that is not certain. Lines both begin or end with are the same ones, as
 * after an answer that was lost: the room holds what this page sent, and
 * the text went on from there. Two additions both stay, theirs first.
 */
function certain(was: readonly string[], t: readonly string[], m: readonly string[]): string[] | null {
  if (sameLines(t, m)) return [...t];
  const start = sameStart(t, m);
  const end = sameStart(t.slice(start).toReversed(), m.slice(start).toReversed());
  const [theirs, mine] = [t.slice(start, t.length - end), m.slice(start, m.length - end)];
  const around = (lines: readonly string[]) => [...t.slice(0, start), ...lines, ...t.slice(t.length - end)];
  if (was.length === 0) return around([...theirs, ...mine]);
  if (start + end === 0) return null;
  if (sameLines(theirs, was)) return around(mine);
  if (sameLines(mine, was)) return around(theirs);
  // One of them wrote on. A line of `was` in it is one that the other took out.
  const more = theirs.length === 0 ? mine : mine.length === 0 ? theirs : null;
  return more && !more.some((line) => written(line) && was.includes(line)) ? around(more) : null;
}

/** Two texts' changes of the same lines put together, or null where both changed the same ones and `prefer` does not say what stands. */
function merged(lines: readonly string[], a: readonly Hunk[], b: readonly Hunk[], prefer: Prefer | undefined): string[] | null {
  const out: string[] = [];
  // With both, what each wrote in lines that touch stays together, theirs first.
  let held: string[] = [];
  let open = false;
  const close = () => {
    out.push(...held);
    [held, open] = [[], false];
  };
  let at = 0;
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const [x, y] = [a[i], b[j]];
    // An added run stands before what replaces the line after it.
    const first = !y || (x && (x.from < y.from || (x.from === y.from && x.to <= y.to))) ? x! : y;
    const { from } = first;
    let { to } = first;
    const [x0, y0] = [i, j];
    // The next change goes with every change of either side that overlaps it or adds in the same place, and with one beside it that wrote one of the same lines.
    const goes = (h: Hunk | undefined, others: readonly Hunk[]) =>
      h !== undefined && (h === first || (h.from < to && from < h.to) || (h.from === from && h.to === to) || (h.from <= to && from <= h.to && others.some((o) => o.lines.some((line) => written(line) && h.lines.includes(line)))));
    for (;;) {
      if (goes(a[i], b.slice(y0, j))) to = Math.max(to, a[i++]!.to);
      else if (goes(b[j], a.slice(x0, i))) to = Math.max(to, b[j++]!.to);
      else break;
    }
    const t = changed(lines, from, to, a.slice(x0, i));
    const m = changed(lines, from, to, b.slice(y0, j));
    if (from > at) close();
    out.push(...lines.slice(at, from));
    at = to;
    const alone = j === y0 ? "theirs" : i === x0 ? "mine" : null;
    const one = alone === "theirs" ? t : alone === "mine" ? m : certain(lines.slice(from, to), t, m);
    if (one === null && prefer === undefined) return null;
    if (prefer === "both" && (one === null || (open && alone))) {
      open = true;
      if (alone !== "mine") out.push(...t);
      if (alone !== "theirs") held.push(...m);
      continue;
    }
    close();
    out.push(...(one ?? (prefer === "mine" ? m : t)));
  }
  close();
  return [...out, ...lines.slice(at)];
}

/** The lines with words in them that a join holds more often than either of the texts it is made of: both wrote them, and nothing says whether they are one. */
function twice(joined: readonly string[], ...texts: readonly (readonly string[])[]): Set<string> {
  const count = (list: readonly string[]) => {
    const n = new Map<string, number>();
    for (const line of list) n.set(line, (n.get(line) ?? 0) + 1);
    return n;
  };
  const counts = texts.map(count);
  return new Set([...count(joined)].flatMap(([line, n]) => (written(line) && counts.every((c) => (c.get(line) ?? 0) < n) ? [line] : [])));
}

/**
 * Two changes of one text, joined by line, which is a paragraph where
 * people write notes. Null where both changed the same lines, or both wrote
 * the same line in two places, unless `prefer` says what stands there.
 */
export function joinText(base: string, theirs: string, mine: string, prefer?: Prefer): string | null {
  if (mine === base) return theirs;
  if (theirs === base || theirs === mine) return mine;
  const lines = linesOf(base);
  const [ts, ms] = [linesOf(theirs), linesOf(mine)];
  const [a, b] = [changesOf(lines, ts), changesOf(lines, ms)];
  const joined = merged(lines, a, b, prefer);
  if (joined === null) return null;
  const doubled = twice(joined, lines, ts, ms);
  if (doubled.size === 0) return joined.join("\n");
  if (prefer === undefined) return null;
  // It stays where the person chose, or where the room has it.
  const once = (hunks: readonly Hunk[]) => hunks.map((h) => ({ ...h, lines: h.lines.filter((line) => !doubled.has(line)) }));
  return merged(lines, prefer === "mine" ? once(a) : a, prefer === "mine" ? b : once(b), prefer)!.join("\n");
}

export type ListRule<T> = {
  /** Names an item in all three lists. Two items of one list never share a key. */
  key(item: T): string;
  same(a: T, b: T): boolean;
  /** Joins two changes of one item, or null where they cannot be. Left out, two different changes never can. */
  join?(base: T, theirs: T, mine: T): T | null;
};

/** The items that both added, each with other items ahead of it. `one` and `other` are the two orders of what is in both. */
function placedApart(was: ReadonlyMap<string, unknown>, one: readonly string[], other: readonly string[]): Set<string> {
  if (sameLines(one, other)) return new Set();
  return new Set(
    one.filter((key, at) => {
      if (was.has(key)) return false;
      const ahead = new Set(other.slice(0, other.indexOf(key)));
      return ahead.size !== at || !one.slice(0, at).every((k) => ahead.has(k));
    }),
  );
}

/**
 * Two changes of one list, joined by item. An item one side removed and the
 * other changed cannot be joined, nor can two orders, nor one item that both
 * added in two places. The order is the one of the side that moved items, and what the other side added stands after
 * the item it was added after. `prefer` says what stands where the two
 * cannot be joined, the order apart from the items, and both of a removed
 * item and a changed one is the changed one. Two changes of one item cannot
 * both stand, nor two orders, so that is still null, as is any list that
 * names an item twice.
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
  const order = (list: ReadonlyMap<string, T>) => [...list.keys()].filter((key) => was.has(key) && t.has(key) && m.has(key));
  const [before, one, other] = [order(was), order(t), order(m)];
  const moved = !sameLines(other, before);
  const clash = moved && !sameLines(one, before) && !sameLines(one, other);
  const placed = placedApart(was, [...t.keys()].filter((key) => m.has(key)), [...m.keys()].filter((key) => t.has(key)));
  if ((clash || placed.size > 0) && (prefer === undefined || prefer === "both")) return null;
  const [first, second] = moved && !(clash && prefer === "theirs") ? [m, t] : [t, m];
  // Those of the other side go in again where it has them.
  const elsewhere = first !== (prefer === "mine" ? m : t);
  const keys = [...first.keys()].filter((key) => kept.has(key) && !(elsewhere && placed.has(key)));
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

/** The lines of a changed text, each with whether the change wrote it, so a long one shows where to look. Null where they are too long to compare. */
export function markedLines(base: string, text: string): { line: string; changed: boolean }[] | null {
  const lines = linesOf(text);
  const { hunks, exact } = hunksOf(linesOf(base), lines);
  if (!exact) return null;
  const changed = new Set<number>();
  let shift = 0;
  for (const hunk of hunks) {
    hunk.lines.forEach((_, i) => changed.add(hunk.from + shift + i));
    shift += hunk.lines.length - (hunk.to - hunk.from);
  }
  return lines.map((line, i) => ({ line, changed: changed.has(i) }));
}
