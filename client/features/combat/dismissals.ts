import type { Settled } from "#shared/model.ts";

/*
 * The turn-start cards and turn cards this device dismissed, kept in local
 * storage so Dismiss and Done last through a reload and into a new tab
 * (designs/fe dismissal contract). A dismissal is a card id and the mark of
 * what the card showed, kept per room for this device's member there.
 *
 * Writes from two tabs of the same room take turns under one Web Lock: each
 * reads what is stored, applies only its own changes and writes, so the
 * stored entry is the truth. A tab hears another's write through the
 * `storage` event and only updates its own copy, never writing in answer,
 * so two tabs never undo each other's drops or write back and forth.
 *
 * Plain functions over a storage the caller passes, as lib/knownRooms.ts
 * keeps, and one class that holds a page's copy, so the tests run two tabs
 * without a DOM.
 */

export const DISMISSED_KEY = "rvtt.dismissedCards";
/** The lock both stores' writes take. */
export const DISMISS_LOCK = "rvtt.dismissedCards";
/** As many rooms as lib/knownRooms.ts lists. */
export const MAX_DISMISS_ROOMS = 8;
export const MAX_DISMISS_KEYS = 32;
/** A longer key stays in the page's memory only. Card ids are short, so only a stray one is this long. */
export const MAX_KEY_CHARS = 160;
/** The mark of a prompt nobody settled. */
export const OPEN = "open";
/** The turn card's only mark: it shows no result. */
export const TURN_MARK = "turn";

export type StorageLike = Pick<Storage, "getItem" | "setItem">;
/** Web Locks as navigator.locks offers them, where the browser has them. */
export type LockLike = { request(name: string, run: () => void): Promise<unknown> };
/** Each card's kept mark, by card id. */
export type Marks = ReadonlyMap<string, string>;
/** A change to one card's dismissal: its new mark, or null to drop it. */
export type MarkChange = readonly [id: string, mark: string | null];

type RoomEntry = { room: string; member: string; at: number; keys: string[] };
type Stored = { v: 1; rooms: RoomEntry[] };

/** The browser's local storage, or null where it is missing or refused (private mode, blocked site data). */
export function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The browser's Web Locks, or null in a browser without them. */
export function browserLocks(): LockLike | null {
  try {
    return typeof navigator === "undefined" || typeof window === "undefined" ? null : ((navigator as { locks?: LockLike }).locks ?? null);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------ marks

/**
 * What a prompt showed: `open` while nobody settled it, else 8 hex digits of
 * FNV-1a over the stored result, so storage holds no total or outcome.
 */
export function resultMark(settled: Pick<Settled, "state" | "total" | "outcome"> | undefined): string {
  if (!settled) return OPEN;
  const text = `${settled.state}|${settled.total ?? ""}|${settled.outcome ?? ""}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export type CardKind = "turn" | "deathSave" | "regeneration" | "recharge";

/** The card's kind from its id (state.ts promptId and turnId). */
export function cardKind(id: string): CardKind {
  if (id.startsWith("turn|")) return "turn";
  if (id.endsWith("|deathSave")) return "deathSave";
  if (id.endsWith("|regeneration")) return "regeneration";
  return "recharge";
}

/**
 * Whether a kept mark hides a card showing `mark`: the same mark, or a
 * Dismiss of an open recharge or Regeneration, which hides the result that
 * settles it too. A death save's result shows again (D-261222-024).
 */
export function covers(kept: string, mark: string, kind: CardKind): boolean {
  return kept === mark || (kept === OPEN && (kind === "recharge" || kind === "regeneration"));
}

/** The one reader of a dismissal: whether this device hides the card `id` while it shows `mark`. */
export function isDismissed(marks: Marks, id: string, mark: string): boolean {
  const kept = marks.get(id);
  return kept !== undefined && covers(kept, mark, cardKind(id));
}

/**
 * The changes a draw makes to the kept marks: a card its kept mark no
 * longer covers drops it, so a later result equal to an old one still
 * shows, and an open recharge or Regeneration hiding its result moves on to
 * that result's mark, so an undo that reopens the prompt shows it
 * (D-261222-085 r2, D-261222-026).
 */
export function rekey(marks: Marks, drawn: readonly { id: string; mark: string }[]): MarkChange[] {
  const out: MarkChange[] = [];
  for (const { id, mark } of drawn) {
    const kept = marks.get(id);
    if (kept === undefined || kept === mark) continue;
    if (!covers(kept, mark, cardKind(id))) out.push([id, null]);
    else if (kept === OPEN) out.push([id, mark]);
  }
  return out;
}

/** Marks with changes applied. */
export function applyChanges(marks: Marks, changes: Iterable<MarkChange>): Map<string, string> {
  const next = new Map(marks);
  for (const [id, mark] of changes) {
    if (mark === null) next.delete(id);
    else next.set(id, mark);
  }
  return next;
}

// ------------------------------------------------------------ storage

function splitKey(key: string): [id: string, mark: string] | null {
  const at = key.lastIndexOf("#");
  return at > 0 && at < key.length - 1 ? [key.slice(0, at), key.slice(at + 1)] : null;
}

function storable(id: string, mark: string): boolean {
  return id.length + 1 + mark.length <= MAX_KEY_CHARS;
}

/** What storage held, keeping only well formed entries: anything could have written there. */
export function parseDismissals(raw: string | null): Stored {
  const out: Stored = { v: 1, rooms: [] };
  if (!raw) return out;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return out;
  }
  const rooms = data && typeof data === "object" ? (data as { rooms?: unknown }).rooms : undefined;
  if (!Array.isArray(rooms)) return out;
  const seen = new Set<string>();
  for (const item of rooms) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.room !== "string" || typeof r.member !== "string" || !Array.isArray(r.keys) || seen.has(r.room)) continue;
    seen.add(r.room);
    const keys = r.keys.filter((k): k is string => typeof k === "string" && k.length <= MAX_KEY_CHARS && splitKey(k) !== null).slice(-MAX_DISMISS_KEYS);
    out.rooms.push({ room: r.room, member: r.member, at: typeof r.at === "number" && Number.isFinite(r.at) ? r.at : 0, keys });
  }
  out.rooms = out.rooms.slice(0, MAX_DISMISS_ROOMS);
  return out;
}

/** The kept marks a stored set holds for this room and member. Another member's entry holds none of theirs. */
export function marksIn(stored: Stored, room: string, member: string): Map<string, string> {
  const entry = stored.rooms.find((r) => r.room === room);
  const marks = new Map<string, string>();
  if (!entry || entry.member !== member) return marks;
  for (const key of entry.keys) {
    const split = splitKey(key);
    if (split) marks.set(split[0], split[1]);
  }
  return marks;
}

/** This room's kept marks for this member, read now. Storage that fails gives none. */
export function readDismissals(storage: StorageLike | null, room: string, member: string): Map<string, string> {
  try {
    return marksIn(parseDismissals(storage?.getItem(DISMISSED_KEY) ?? null), room, member);
  } catch {
    return new Map();
  }
}

/**
 * The stored set with one page's changes applied to its room, by card: each
 * change replaces the card's key or drops it, and no other key moves. The
 * room goes first as the newest, a key past the 32 most recent goes, and a
 * room past the 8 newest goes. A member other than the entry's starts it
 * afresh.
 */
export function mergeDismissals(stored: Stored, room: string, member: string, changes: Iterable<MarkChange>, now: number): Stored {
  const entry = stored.rooms.find((r) => r.room === room);
  const marks = entry && entry.member === member ? marksIn(stored, room, member) : new Map<string, string>();
  const order = [...marks.keys()];
  for (const [id, mark] of changes) {
    const at = order.indexOf(id);
    if (at >= 0) order.splice(at, 1);
    marks.delete(id);
    if (mark !== null && storable(id, mark)) {
      marks.set(id, mark);
      order.push(id);
    }
  }
  const keys = order.map((id) => `${id}#${marks.get(id)}`).slice(-MAX_DISMISS_KEYS);
  const others = stored.rooms.filter((r) => r.room !== room);
  const rooms = keys.length > 0 ? [{ room, member, at: now, keys }, ...others] : others;
  return { v: 1, rooms: rooms.slice(0, MAX_DISMISS_ROOMS) };
}

/** The stored set without the room's entry, as Forget and a room's delete leave it (D-261222-089). */
export function forgetDismissals(stored: Stored, room: string): Stored {
  return { v: 1, rooms: stored.rooms.filter((r) => r.room !== room) };
}

/**
 * Writes the set. Storage that is full drops the oldest other room's entry
 * and tries once more, then gives up quietly (D-261222-090). Whether it
 * wrote.
 */
export function writeDismissals(storage: StorageLike, stored: Stored, room: string | null): boolean {
  try {
    storage.setItem(DISMISSED_KEY, JSON.stringify(stored));
    return true;
  } catch {
    const oldest = stored.rooms.findLast((r) => r.room !== room);
    if (!oldest) return false;
    try {
      storage.setItem(DISMISSED_KEY, JSON.stringify({ v: 1, rooms: stored.rooms.filter((r) => r !== oldest) }));
      return true;
    } catch {
      return false;
    }
  }
}

/** Writes still waiting for the lock, which a page going away runs at once. */
const waitingRuns = new Set<() => void>();
let hidesHooked = false;

/**
 * A page that goes away drops the lock requests it made, so a Done pressed
 * just before a reload would be lost. Its waiting writes run as it hides,
 * without the lock: a second tab writing in that moment is far rarer than a
 * quick reload.
 */
function hookPageHide(): void {
  if (hidesHooked || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  hidesHooked = true;
  window.addEventListener("pagehide", () => {
    for (const run of [...waitingRuns]) run();
  });
}

/** Runs `run` under the stores' lock where the browser has Web Locks, else at once. */
export function underLock(locks: LockLike | null, run: () => void): void {
  if (!locks) {
    run();
    return;
  }
  let done = false;
  const once = () => {
    if (done) return;
    done = true;
    waitingRuns.delete(once);
    run();
  };
  waitingRuns.add(once);
  hookPageHide();
  // A lock refused leaves the page's memory as it is.
  locks.request(DISMISS_LOCK, once).catch(() => undefined);
}

/**
 * One page's copy of its room's dismissals for one member. Its memory
 * changes at once. Its writes wait for the lock and keep, until written,
 * every change this page made, along with a key too long to store and a
 * write that full storage refused, which stay in this page's memory alone
 * (dismissal build note R5-01). A change another tab stored sets the memory
 * to the stored entry with those still applied.
 */
export class DismissalsSync {
  readonly room: string;
  readonly member: string;
  readonly #storage: StorageLike | null;
  readonly #locks: LockLike | null;
  readonly #now: () => number;
  readonly #onChange: (marks: Marks) => void;
  #memory: Map<string, string>;
  /** Changes not yet stored, by card, each the latest this page made for it. */
  readonly #pending = new Map<string, { mark: string | null }>();
  /** The cards as this page last drew them, with what each shows. */
  #drawn: readonly { id: string; mark: string }[] = [];
  #queued = false;
  #listening = 0;
  #unlisten: (() => void) | null = null;

  constructor(deps: { room: string; member: string; storage: StorageLike | null; locks: LockLike | null; now?: () => number; onChange?: (marks: Marks) => void }) {
    this.room = deps.room;
    this.member = deps.member;
    this.#storage = deps.storage;
    this.#locks = deps.locks;
    this.#now = deps.now ?? Date.now;
    this.#onChange = deps.onChange ?? (() => {});
    this.#memory = readDismissals(this.#storage, this.room, this.member);
  }

  get marks(): Marks {
    return this.#memory;
  }

  /** Applies changes in memory now, and stores them once the lock is this page's. */
  change(changes: readonly MarkChange[]): void {
    if (changes.length === 0) return;
    this.#memory = applyChanges(this.#memory, changes);
    for (const [id, mark] of changes) this.#pending.set(id, { mark });
    this.#onChange(this.#memory);
    if (!this.#storage || this.#queued) return;
    this.#queued = true;
    underLock(this.#locks, () => {
      this.#queued = false;
      this.#flush();
    });
  }

  /**
   * The page drew its cards: a key one no longer covers goes, and an open
   * one hiding a result moves on to it (rekey). Only a change of the cards
   * calls this, never a change heard from another tab.
   */
  draw(drawn: readonly { id: string; mark: string }[]): void {
    this.#drawn = drawn;
    this.change(rekey(this.#memory, drawn));
  }

  #flush(): void {
    const storage = this.#storage;
    if (!storage) return;
    let stored: Stored;
    try {
      stored = parseDismissals(storage.getItem(DISMISSED_KEY));
    } catch {
      return;
    }
    const taken = [...this.#pending];
    const next = mergeDismissals(stored, this.room, this.member, taken.map(([id, p]) => [id, p.mark] as const), this.#now());
    if (!writeDismissals(storage, next, this.room)) return;
    for (const [id, p] of taken) if (this.#pending.get(id) === p && (p.mark === null || storable(id, p.mark))) this.#pending.delete(id);
  }

  /** This page's changes not yet stored, for the tests. */
  get waiting(): ReadonlyMap<string, string | null> {
    return new Map([...this.#pending].map(([id, p]) => [id, p.mark]));
  }

  /**
   * Another tab stored a change: memory becomes what is stored now, with this
   * page's unstored changes on it. What is stored now, not the event's value,
   * which a later write of this page's may have passed. Nothing is written.
   */
  heard(): void {
    let stored: Map<string, string>;
    try {
      stored = marksIn(parseDismissals(this.#storage?.getItem(DISMISSED_KEY) ?? null), this.room, this.member);
    } catch {
      return;
    }
    const memory = applyChanges(stored, [...this.#pending].map(([id, p]) => [id, p.mark] as const));
    /*
     * An open key heard while its recharge or Regeneration shows a result
     * moves on to that result here as well, so an undo still shows the
     * prompt it reopens, though a tab that closed before storing its own
     * move left the key open. In memory alone: nothing here writes.
     */
    for (const [id, mark] of rekey(memory, this.#drawn)) if (mark !== null) memory.set(id, mark);
    this.#memory = memory;
    this.#onChange(this.#memory);
  }

  /** Hears other tabs' writes while anyone listens. Returns the way to stop. */
  listen(target: Pick<Window, "addEventListener" | "removeEventListener"> | null): () => void {
    if (!target || !this.#storage) return () => {};
    if (this.#listening++ === 0) {
      const onStorage = (e: StorageEvent) => {
        if (e.storageArea !== null && e.storageArea !== (this.#storage as unknown)) return;
        if (e.key === DISMISSED_KEY || e.key === null) this.heard();
      };
      target.addEventListener("storage", onStorage);
      this.#unlisten = () => target.removeEventListener("storage", onStorage);
    }
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (--this.#listening === 0) {
        this.#unlisten?.();
        this.#unlisten = null;
      }
    };
  }
}

/**
 * Forget and a room's delete clear the room's dismissals and Opportunity
 * Attacks rows on this device (D-261222-089, D-261222-098). Once now, so the
 * entry is gone at once, and once more under the lock, after any write
 * another tab had already begun.
 */
export function forgetRoomCards(room: string, storage: StorageLike | null, locks: LockLike | null = null): void {
  if (!storage) return;
  const forget = () => {
    try {
      const stored = parseDismissals(storage.getItem(DISMISSED_KEY));
      if (stored.rooms.some((r) => r.room === room)) writeDismissals(storage, forgetDismissals(stored, room), null);
      const shown = parseShown(storage.getItem(SHOWN_KEY));
      if (shown.entries.some((e) => roomOf(e.key) === room)) writeShown(storage, forgetShown(shown, room));
    } catch {
      // Storage refused: what is stored only hides cards.
    }
  };
  forget();
  if (locks) underLock(locks, forget);
}

// ------------------------------------------------------------ the turn card's shown rows

/**
 * The Opportunity Attacks rows this device has shown, per room and viewer
 * (opportunity.ts, D-261222-098): the turn's seq and the row ids, so a
 * reload or a new tab announces no old row and brings back no dismissed
 * turn card.
 */
export const SHOWN_KEY = "rvtt.opportunityShown";
export const MAX_SHOWN_ENTRIES = 8;
export const MAX_SHOWN_IDS = 64;

type ShownEntry = { key: string; turn: number; ids: string[] };
type ShownStored = { v: 1; entries: ShownEntry[] };

/** The room of a jobs key, `room|role|member`. */
function roomOf(key: string): string {
  return key.split("|")[0] ?? "";
}

export function parseShown(raw: string | null): ShownStored {
  const out: ShownStored = { v: 1, entries: [] };
  if (!raw) return out;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return out;
  }
  const entries = data && typeof data === "object" ? (data as { entries?: unknown }).entries : undefined;
  if (!Array.isArray(entries)) return out;
  const seen = new Set<string>();
  for (const item of entries) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    if (typeof e.key !== "string" || typeof e.turn !== "number" || !Array.isArray(e.ids) || seen.has(e.key)) continue;
    seen.add(e.key);
    out.entries.push({ key: e.key, turn: e.turn, ids: e.ids.filter((x): x is string => typeof x === "string").slice(-MAX_SHOWN_IDS) });
  }
  out.entries = out.entries.slice(0, MAX_SHOWN_ENTRIES);
  return out;
}

/** The rows a viewer's entry holds, or null. Storage that fails gives null. */
export function readShown(storage: StorageLike | null, key: string): { turn: number; ids: ReadonlySet<string> } | null {
  try {
    const entry = parseShown(storage?.getItem(SHOWN_KEY) ?? null).entries.find((e) => e.key === key);
    return entry ? { turn: entry.turn, ids: new Set(entry.ids) } : null;
  } catch {
    return null;
  }
}

/**
 * The stored rows with one page's rows of a turn added: the same turn's
 * ids join, a later turn's replace an earlier one's, and an earlier turn's
 * leave a later one stored. The 64 newest ids and the 8 newest entries stay.
 */
export function mergeShown(stored: ShownStored, key: string, turn: number, ids: readonly string[]): ShownStored {
  const entry = stored.entries.find((e) => e.key === key);
  const others = stored.entries.filter((e) => e.key !== key);
  if (entry && entry.turn > turn) return stored;
  const base = entry && entry.turn === turn ? entry.ids : [];
  const merged = [...base, ...ids.filter((id) => !base.includes(id))].filter((id, i, all) => all.indexOf(id) === i).slice(-MAX_SHOWN_IDS);
  return { v: 1, entries: [{ key, turn, ids: merged }, ...others].slice(0, MAX_SHOWN_ENTRIES) };
}

export function forgetShown(stored: ShownStored, room: string): ShownStored {
  return { v: 1, entries: stored.entries.filter((e) => roomOf(e.key) !== room) };
}

function writeShown(storage: StorageLike, stored: ShownStored): void {
  storage.setItem(SHOWN_KEY, JSON.stringify(stored));
}

/** Stores a turn's shown rows by a locked read, merge and write. Storage that fails keeps nothing: the jobs' memory holds them. */
export function storeShown(storage: StorageLike | null, locks: LockLike | null, key: string, turn: number, ids: readonly string[]): void {
  if (!storage) return;
  underLock(locks, () => {
    try {
      writeShown(storage, mergeShown(parseShown(storage.getItem(SHOWN_KEY)), key, turn, ids));
    } catch {
      // As above.
    }
  });
}
