/**
 * Where a device keeps what its people wrote and the room does not hold yet
 * (kept.ts), apart from the rest of it so Home can clear it without the
 * room's code.
 *
 * Each text has an entry of its own in local storage, under the room, the
 * member who wrote it and the format it is written in: whoever joins on the
 * same device as someone else is another member, and is never shown it. It
 * ends with the seat it was written from: signed out, taken out of the room,
 * the room deleted, or Forget on Home. What nobody settles ends after
 * KEPT_DAYS. Leave room keeps it, since the device stays signed in.
 *
 * Beside the texts lie short notes of what became of them: that the room took
 * what was sent of one (kept.ts markLanded), and the new id of a thing that
 * one names by its old id (noteIds). They hold none of what was written.
 *
 * An entry of another format, from a page older or newer than this one, is
 * left alone: it is not shown, it counts toward MOST_KEPT, and it ends as
 * all others do. Every format holds its `at`.
 */
const PREFIX = "rvtt.edits.";
/** Counted up as an entry is no longer what a page before it reads. */
export const FORMAT = "v1.";

/** What the names of a member's entries begin with. */
export const placeOfEdits = (roomId: string, memberId: string): string => `${PREFIX}${roomId}.${memberId}.`;

export const KEPT_DAYS = 30;
/** The most one member's entries take of the device's storage, in characters. Past it the page alone holds the rest, as with a full storage. */
export const MOST_KEPT = 1_000_000;

export type DeviceStorage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

function browserStorage(): DeviceStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The names of the entries that begin so. */
export function entriesOf(storage: DeviceStorage, prefix: string): string[] {
  return Array.from({ length: storage.length }, (_, i) => storage.key(i) ?? "").filter((key) => key.startsWith(prefix));
}

/** Drops the entries whose names begin so, or of them those that `drops` picks by what they hold. */
export function dropEntries(storage: DeviceStorage | null, prefix: string, drops: (text: string) => boolean = () => true): void {
  try {
    if (storage) for (const key of entriesOf(storage, prefix)) if (drops(storage.getItem(key) ?? "")) storage.removeItem(key);
  } catch {
    // Storage that is blocked keeps nothing.
  }
}

/** Drops what every member of the room wrote on this device. */
export function forgetKeptEdits(roomId: string, storage: DeviceStorage | null = browserStorage()): void {
  dropEntries(storage, `${PREFIX}${roomId}.`);
}

/** Drops what is past its days in every room, also in ones this device never opens again. */
export function sweepKeptEdits(now: number = Date.now(), storage: DeviceStorage | null = browserStorage()): void {
  dropEntries(storage, PREFIX, (text) => !(now - writtenAt(text) <= KEPT_DAYS * 86_400_000));
}

function writtenAt(text: string): number {
  try {
    const at = (JSON.parse(text) as { at?: unknown } | null)?.at;
    return typeof at === "number" ? at : Number.NaN;
  } catch {
    return Number.NaN;
  }
}
