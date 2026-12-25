import type { EditTarget } from "#shared/edits.ts";
import { joinPart, partName, samePart, type SavedPart } from "./parts.ts";

/** A part as the editor opened it, as the room holds it now, and as the editor would save it. */
export type PartNow = { part: SavedPart; base: unknown; now: unknown; mine: unknown };

/**
 * What an open editor says once someone changed the thing it edits, or null
 * for nothing to say. `what` is the thing with its verb, "This stat block
 * has". The words never say who, since the room does not tell, nor where,
 * since an Undo of the person's own makes a change too.
 */
export function editNews(what: string, target: EditTarget, parts: readonly PartNow[]): string | null {
  const changed = parts.filter(({ base, now, mine }) => !samePart(now, base) && !samePart(now, mine));
  if (changed.length === 0) return null;
  const both = changed.filter(({ part, base, now, mine }) => joinPart(part, base, now, mine) === null);
  if (both.length === 0) return `${what} changed. Saving keeps those changes and adds yours.`;
  const names = both.flatMap(({ part }) => partName(target, part) ?? []);
  return `${what} changed where you changed it${names.length > 0 ? `: ${names.join(", ")}` : ""}. Save shows both versions to choose from.`;
}
