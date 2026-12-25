/**
 * Where a device keeps what its people wrote and the room does not hold yet
 * (kept.ts), apart from the rest of it so Home can clear it without the
 * room's code.
 *
 * One entry in local storage for each member of a room: whoever joins on the
 * same device as someone else is another member, and is never shown it. It
 * ends with the seat it was written from: signed out, taken out of the room,
 * the room deleted, or Forget on Home. What nobody settles ends after
 * KEPT_DAYS. Leave room keeps it, since the device stays signed in.
 */
const PREFIX = "rvtt.edits.";

export const keyOfEdits = (roomId: string, memberId: string): string => `${PREFIX}${roomId}.${memberId}`;

export const KEPT_DAYS = 30;
/** The most one member's entry takes of the device's storage, in characters. Past it the page alone holds the rest, as with a full storage. */
export const MOST_KEPT = 1_000_000;

export const isOver = (edit: { at: number }, now: number): boolean => now - edit.at > KEPT_DAYS * 86_400_000;

type Storage = Pick<globalThis.Storage, "getItem"> & Partial<Pick<globalThis.Storage, "setItem" | "removeItem" | "key" | "length">>;

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function keysOf(storage: Storage): string[] {
  return Array.from({ length: storage.length ?? 0 }, (_, i) => storage.key?.(i) ?? "").filter((key) => key.startsWith(PREFIX));
}

/** Drops what every member of the room wrote on this device. */
export function forgetKeptEdits(roomId: string, storage: Storage | null = browserStorage()): void {
  try {
    if (storage) for (const key of keysOf(storage)) if (key.startsWith(`${PREFIX}${roomId}.`)) storage.removeItem?.(key);
  } catch {
    // Storage that is blocked keeps nothing.
  }
}

/** Drops what is past its days in every room, also in ones this device never opens again. */
export function sweepKeptEdits(now: number = Date.now(), storage: Storage | null = browserStorage()): void {
  try {
    if (!storage) return;
    for (const key of keysOf(storage)) {
      const edits = parsed(storage.getItem(key));
      const left = edits.filter((edit) => !isOver(edit, now));
      if (left.length === 0) storage.removeItem?.(key);
      else if (left.length < edits.length) storage.setItem?.(key, JSON.stringify(left));
    }
  } catch {
    // Storage that is blocked keeps nothing.
  }
}

function parsed(raw: string | null): { at: number }[] {
  try {
    const list: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(list) ? list.filter((edit) => typeof (edit as { at?: unknown } | null)?.at === "number") : [];
  } catch {
    return [];
  }
}
