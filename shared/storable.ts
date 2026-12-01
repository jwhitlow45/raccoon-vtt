/**
 * Text that Postgres can store as jsonb, where a room keeps its snapshot,
 * its ops and its log (db/schema.sql). jsonb refuses two things a
 * JavaScript string can hold: half of a surrogate pair alone, and U+0000.
 * The rules here keep both out of what a room stores, so its commits keep
 * working.
 */

/*
 * LONE_SURROGATE, BROKEN_CHARACTER, whole and storable are copies of
 * core/rules/text.ts's, which storable.core.test.ts holds them equal to.
 * They are not imported: text.ts builds zod schemas when it loads, and the
 * first page preloads this module (its importers use cutText), so an import
 * would put zod on a page that has no other use for it.
 */

/** Half of a surrogate pair alone: a high half with no low half after it, or a low half with no high half before it. */
export const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const LONE_SURROGATES = new RegExp(LONE_SURROGATE.source, "g");

/** The words for text that holds half a character. A person meets them only from a page that missed wellFormed. */
export const BROKEN_CHARACTER = "the text holds a broken character, such as half an emoji. Type it again";

/**
 * The words of the server's own walk (unstorableAt), which refuses what the
 * schema's text rules let through. Apart from BROKEN_CHARACTER, so a test
 * tells which of the two refused.
 */
export const UNSTORABLE_TEXT = "the change holds text the room cannot store, such as half an emoji. Type it again";

/** Whether `text` holds no half of a surrogate pair alone. */
export function whole(text: string): boolean {
  return !LONE_SURROGATE.test(text);
}

/** Whether jsonb can store `text`: whole, with no U+0000. */
export function storable(text: string): boolean {
  return !text.includes("\u0000") && whole(text);
}

/**
 * `text` with each half character replaced by U+FFFD, as
 * String.prototype.toWellFormed does. Written out, since the phones the
 * app supports include browsers from before toWellFormed.
 */
export function wellFormed(text: string): string {
  return whole(text) ? text : text.replace(LONE_SURROGATES, "�");
}

/** At most `max` UTF-16 units of `text`, never ending inside a surrogate pair. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 0) return "";
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/**
 * Every string in a value, keys included, made well formed (wellFormed),
 * for an op a page is about to send. The value itself when nothing
 * changes, which is nearly always.
 */
export function wellFormedDeep<T>(value: T): T {
  if (typeof value === "string") return wellFormed(value) as T;
  if (Array.isArray(value)) {
    let out: unknown[] | null = null;
    value.forEach((item, i) => {
      const next = wellFormedDeep(item);
      if (next !== item) (out ??= [...value])[i] = next;
    });
    return (out ?? value) as T;
  }
  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    let changed = false;
    const entries = Object.entries(value).map(([key, item]) => {
      const k = wellFormed(key);
      const next = wellFormedDeep(item);
      if (k !== key || next !== item) changed = true;
      return [k, next] as const;
    });
    return (changed ? Object.fromEntries(entries) : value) as T;
  }
  return value;
}

/**
 * Where in a parsed value the first string or key jsonb cannot store sits,
 * in the order the value is written, as a dotted path, or null when every
 * one can be stored. The walk visits
 * each value once, without recursion, so its cost follows the size of the
 * message, which its own limit already bounds (a socket frame's
 * MAX_FRAME_BYTES, a request body's limit).
 */
export function unstorableAt(value: unknown): string | null {
  type Node = { value: unknown; key: string | number | null; up: Node | null; badKey?: true };
  const path = (node: Node | null): string => {
    const keys: Array<string | number> = [];
    for (let n = node; n !== null; n = n.up) if (n.key !== null) keys.push(n.key);
    return keys.reverse().join(".");
  };
  const stack: Node[] = [{ value, key: null, up: null }];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    if (node.badKey) return path(node);
    const v = node.value;
    if (typeof v === "string") {
      if (!storable(v)) return path(node);
    } else if (Array.isArray(v)) {
      for (let i = v.length - 1; i >= 0; i--) stack.push({ value: v[i], key: i, up: node });
    } else if (v !== null && typeof v === "object") {
      // Pushed last to first, so they are read in their written order: each key just before its value.
      const entries = Object.entries(v);
      for (let i = entries.length - 1; i >= 0; i--) {
        const [key, item] = entries[i]!;
        stack.push({ value: item, key, up: node });
        if (!storable(key)) stack.push({ value: undefined, key: wellFormed(key), up: node, badKey: true });
      }
    }
  }
  return null;
}
