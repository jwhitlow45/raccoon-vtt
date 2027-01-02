import { editHash } from "./edits.ts";
import type { JournalAccess, Pin, RoomState } from "./model.ts";
import type { OpOf } from "./protocol.ts";
import { ownEntry, withFields } from "./records.ts";

/**
 * Who reads a map pin, and what the pane that saves one showed of that
 * (docs/design/design-v1-two-at-once.md 6). The pane's own line, its save and
 * the room's check all go by this file.
 */
export type PinRoom = Pick<RoomState, "pins" | "journal">;

/**
 * Who may read a pin, where the players can see its place at all: DMs alone
 * ("dm") where it is DM only or its page is or was deleted, else its page's
 * readers, and everybody ("all") where it links none (shared/project.ts
 * projectPinCtx).
 */
export function pinReaders(pin: Pick<Pin, "visibility" | "pageId">, journal: PinRoom["journal"]): JournalAccess {
  if (pin.visibility === "dm") return "dm";
  return pin.pageId === undefined ? "all" : (ownEntry(journal, pin.pageId)?.access ?? "dm");
}

type PinSave = Pick<OpOf<"pin.put">, "pin" | "only">;

const savedReaders = (room: PinRoom, pin: Pin, save: PinSave): JournalAccess => pinReaders(save.only ? withFields<PinSave["pin"]>(pin, save.pin, save.only) : save.pin, room.journal);

/**
 * What a save of a pin goes by, hashed as its `expect` carries it: the pin's
 * words and page, whether it is DM only, who reads it as it stands, and who
 * will once it is saved, so a page opened to players meanwhile counts as a
 * change of each pin that links it. Its place and color tell nobody
 * anything and are left out. Null where the pin is gone.
 */
export function pinExpect(room: PinRoom, save: PinSave): string | null {
  const pin = ownEntry(room.pins, save.pin.id);
  return pin ? editHash({ label: pin.label ?? null, page: pin.pageId ?? null, dmOnly: pin.visibility === "dm", reads: pinReaders(pin, room.journal), saved: savedReaders(room, pin, save) }) : null;
}

/** The refusal of a save made from a pin that changed since. */
export const PIN_CHANGED = "Not saved. Another change to this pin came first.";

/**
 * Whether a save of a pin may land: one that leaves it to DMs always does,
 * so hiding a pin works whatever came first, and any other while the pin is
 * as its pane showed it, or players could read words that were not meant
 * for them. A pin that is gone is the reducer's to refuse.
 */
export function pinSaveFits(room: PinRoom, op: OpOf<"pin.put">): boolean {
  const pin = ownEntry(room.pins, op.pin.id);
  return op.expect === undefined || !pin || savedReaders(room, pin, op) === "dm" || pinExpect(room, op) === op.expect;
}
