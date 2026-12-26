import { editHash, readersOf, shownOf, type EditRoom, type Readers } from "#shared/edits.ts";
import type { JournalAccess, JournalPage, RoomState } from "#shared/model.ts";
import type { JournalBlockInput } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import type { KeptEdit } from "./kept.ts";
import { samePart } from "./parts.ts";

/**
 * A journal page as its writer saw it: who could read it, and a hash of what
 * they read there. Two changes of one page may each be harmless and together
 * show players what a DM wrote for DMs alone, such as a line added while
 * another DM shares the page. So an edit of a page keeps this until the room
 * has the text it came with, and its writer is asked before such a save
 * (kept.ts).
 */
export type PageSeen = { readonly readers: Readers; readonly shown: string };

export const pageSeen = (page: JournalPage): PageSeen => ({ readers: readersOf(page), shown: editHash(shownOf(page)) });

/** Whether `to` lets a player read what `from` did not. */
export const wider = (from: JournalAccess, to: JournalAccess): boolean => to !== "dm" && from !== "all" && !samePart(from, to);

/** What a save would now show to players that its writer, or whoever changed the page meanwhile, wrote for fewer, in words for the writer. Null for nothing. */
export function exposed(room: Pick<EditRoom, "journal"> & Partial<Pick<RoomState, "members">>, edit: Pick<KeptEdit, "target" | "parts" | "seen">): string | null {
  const page = edit.target.t === "journal.update" ? ownEntry(room.journal, edit.target.pageId) : undefined;
  if (!page) return null;
  const { access, ...written } = edit.parts;
  const to = (access?.mine ?? page.access) as JournalAccess;
  const nameOf = (all: string, one: string) => (typeof to === "object" ? (ownEntry(room.members ?? {}, to.member)?.name ?? one) : all);
  const now = pageSeen(page);
  // Shared by this very save, so the writer must have seen all that it shares.
  if (wider(page.access, to)) return edit.seen.every((seen) => samePart(seen, now)) ? null : `This page has changed. Saving shows it to ${nameOf("everyone", "one player")} as it is now.`;
  if (to === "dm" || Object.keys(written).length === 0) return null;
  if (!access && edit.seen.some((seen) => wider(seen.readers.access, page.access))) return `${nameOf("Everyone", "One player")} can read this page now. Saving shows them what you wrote.`;
  const base = new Map(((written.blocks?.base ?? []) as JournalBlockInput[]).map((b) => [b.id, b.text]));
  const changed = ((written.blocks?.mine ?? []) as JournalBlockInput[]).filter((b) => now.readers.revealed.includes(b.id) && base.get(b.id) !== b.text);
  return changed.some((b) => edit.seen.some((seen) => !seen.readers.revealed.includes(b.id))) ? "A secret you changed has been revealed. Saving shows the players what you wrote." : null;
}
