import { editHash } from "./edits.ts";
import type { JournalAccess, Pin, RoomState } from "./model.ts";
import type { OpOf } from "./protocol.ts";
import { pinReaders } from "./project.ts";
import { ownEntry, withFields } from "./records.ts";
import { deletedWords } from "./reducer/tx.ts";

/**
 * Who reads a map pin, and what the pane that saves one showed of that
 * (docs/design/design-v1-two-at-once.md 6). The pane's own line, its save and
 * the room's check all go by this file.
 */
export type PinRoom = Pick<RoomState, "pins" | "journal">;

/** Who reads a pin is the projection's own rule (shared/project.ts). */
export { pinReaders };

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

/** The fields of a pin that are its words or say who reads it. A save that changes one names what it was made from. */
const TOLD: ReadonlySet<string> = new Set(["label", "pageId", "visibility"]);

/**
 * The `pin.put` of a pane's Done: the pin, the fields its DM changed (`only`)
 * and, where one of those is its words or says who reads it, what the pane
 * showed of it (`shown`). None of that for a pin that is gone, which the room
 * refuses anyway.
 */
export function pinDone(shown: PinRoom, pin: PinSave["pin"], only: NonNullable<PinSave["only"]>): OpOf<"pin.put"> {
  const op: OpOf<"pin.put"> = { t: "pin.put", pin, only };
  const expect = only.some((field) => TOLD.has(field)) ? pinExpect(shown, op) : null;
  return expect === null ? op : { ...op, expect };
}

/** The refusal of a save made from a pin that changed since. */
export const PIN_CHANGED = "Another change to this pin came first.";

/**
 * Why a save made from a pin may not land, or null. One that leaves it to
 * DMs does, so hiding a pin works whatever came first, and any other while
 * the pin is as its pane showed it, or players could read words that were
 * not meant for them. A pin deleted meanwhile stays deleted, though the save
 * holds all of it: without `expect` a whole pin is a new one.
 */
export function pinSaveRefusal(room: PinRoom, op: OpOf<"pin.put">): string | null {
  if (op.expect === undefined) return null;
  const pin = ownEntry(room.pins, op.pin.id);
  if (!pin) return deletedWords("pin");
  return savedReaders(room, pin, op) === "dm" || pinExpect(room, op) === op.expect ? null : PIN_CHANGED;
}
