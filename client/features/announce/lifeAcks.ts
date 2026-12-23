import { createStore, type StoreApi } from "zustand/vanilla";
import type { LifeState } from "#shared/model.ts";
import { scopeSlot } from "../../state/scope.ts";

/*
 * Which life notices this device acknowledged with OK (FE-10, D-159), kept
 * through a reload. A notice is a card: `life|<character>|<h>`, `h` the
 * hash of the life word. Its mark is the hash of the life line's id while
 * the live log holds the line, else `state`, the notice read from state
 * alone. A notice is acknowledged when a kept mark equals its mark, or its
 * mark is `state` and any mark is kept for the card, so a long fight that
 * pushes the line out of the live ring never brings the notice back. A new
 * line, a new fall, is a new mark: a character dying again after healing
 * gets its notice again.
 *
 * Only hashes of ids and the life word are kept, never a name or a cause,
 * as the Dismissal contract keeps its keys (D-091).
 */

export const LIFE_ACKS_KEY = "rvtt.lifeAcks";
/** As many rooms as Home lists (lib/knownRooms.ts) and the Dismissal contract keeps. */
const MAX_ROOMS = 8;
/** Far past the characters one player plays in one room. */
const MAX_KEYS = 32;

export const STATE_MARK = "state";

type Entry = { room: string; member: string; keys: string[] };
type Stored = { v: 1; rooms: Entry[] };

/** 8 hex digits of 32-bit FNV-1a. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export function lifeCardId(characterId: string, life: Exclude<LifeState, "alive">): string {
  return `life|${characterId}|${fnv1a(life)}`;
}

export function lifeMark(lineId: string | null): string {
  return lineId === null ? STATE_MARK : fnv1a(lineId);
}

/** Whether the kept keys (`<card>#<mark>`) cover a notice's card and mark. */
export function acknowledged(keys: readonly string[], card: string, mark: string): boolean {
  const prefix = `${card}#`;
  return keys.some((k) => k === `${prefix}${mark}` || (mark === STATE_MARK && k.startsWith(prefix)));
}

/** The keys after OK on a notice: a line's mark replaces the card's kept one, and `state` never replaces a kept mark. */
export function withAcknowledged(keys: readonly string[], card: string, mark: string): string[] {
  const prefix = `${card}#`;
  const had = keys.some((k) => k.startsWith(prefix));
  if (mark === STATE_MARK && had) return [...keys];
  const out = keys.filter((k) => !k.startsWith(prefix));
  out.push(`${prefix}${mark}`);
  return out.slice(-MAX_KEYS);
}

function parse(raw: string | null): Stored {
  if (raw === null) return { v: 1, rooms: [] };
  try {
    const v = JSON.parse(raw) as Partial<Stored> | null;
    if (!v || v.v !== 1 || !Array.isArray(v.rooms)) return { v: 1, rooms: [] };
    const rooms = v.rooms.filter((r): r is Entry => !!r && typeof r.room === "string" && typeof r.member === "string" && Array.isArray(r.keys) && r.keys.every((k) => typeof k === "string"));
    return { v: 1, rooms: rooms.slice(0, MAX_ROOMS) };
  } catch {
    return { v: 1, rooms: [] };
  }
}

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The kept keys for a room and member. Storage that fails reads as none. */
export function readLifeAcks(room: string, member: string, from: Storage | null = storage()): string[] {
  try {
    const stored = parse(from?.getItem(LIFE_ACKS_KEY) ?? null);
    return stored.rooms.find((r) => r.room === room && r.member === member)?.keys ?? [];
  } catch {
    return [];
  }
}

/** Writes one room's keys, newest room first, read and merged so another room's entry is kept. A failed write keeps the page's memory alone. */
export function writeLifeAcks(room: string, member: string, keys: readonly string[], to: Storage | null = storage()): void {
  if (!to) return;
  try {
    const stored = parse(to.getItem(LIFE_ACKS_KEY));
    const rooms = [{ room, member, keys: [...keys] }, ...stored.rooms.filter((r) => r.room !== room || r.member !== member)].slice(0, MAX_ROOMS);
    to.setItem(LIFE_ACKS_KEY, JSON.stringify({ v: 1, rooms }));
  } catch {
    // Private mode or full storage: the acknowledgment lasts for the page.
  }
}

/** Forget and a room's delete drop what every member acknowledged there on this device (lib/knownRooms.ts forgetRoom). */
export function forgetLifeAcks(room: string, from: Storage | null = storage()): void {
  try {
    const stored = parse(from?.getItem(LIFE_ACKS_KEY) ?? null);
    const rooms = stored.rooms.filter((r) => r.room !== room);
    if (rooms.length !== stored.rooms.length) from?.setItem(LIFE_ACKS_KEY, JSON.stringify({ v: 1, rooms }));
  } catch {
    // Storage refused: what is stored only hides notices.
  }
}

/**
 * The page's copy, per Room scope, so "view as a player" keeps none of its
 * own (it shows no notice). Read once the room and member are known, before
 * the notice first draws.
 */
export type LifeAcks = { store: StoreApi<{ owner: string | null; keys: readonly string[] }>; load(room: string, member: string): void; ok(card: string, mark: string): void; dispose(): void };

export function createLifeAcks(): LifeAcks {
  const store = createStore<{ owner: string | null; keys: readonly string[] }>(() => ({ owner: null, keys: [] }));
  let room = "";
  let member = "";
  const onStorage = (e: StorageEvent) => {
    if (e.key !== LIFE_ACKS_KEY && e.key !== null) return;
    if (store.getState().owner !== null) store.setState({ keys: readLifeAcks(room, member) });
  };
  return {
    store,
    load(r, m) {
      const owner = `${r}|${m}`;
      if (store.getState().owner === owner) return;
      if (store.getState().owner === null && typeof window !== "undefined") window.addEventListener("storage", onStorage);
      room = r;
      member = m;
      store.setState({ owner, keys: readLifeAcks(r, m) });
    },
    ok(card, mark) {
      if (store.getState().owner === null) return;
      // Merged with what another tab may have written since this page read it.
      const merged = [...new Set([...readLifeAcks(room, member), ...store.getState().keys])];
      const keys = withAcknowledged(merged, card, mark);
      store.setState({ keys });
      writeLifeAcks(room, member, keys);
    },
    dispose() {
      if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
      store.setState({ owner: null });
    },
  };
}

export const lifeAcksSlot = scopeSlot(createLifeAcks, (acks) => acks.dispose());
