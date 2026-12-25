import { editHash, readersOf, type EditRoom, type Readers } from "#shared/edits.ts";
import type { JournalAccess, JournalBlock, JournalPage, RoomState } from "#shared/model.ts";
import type { JournalBlockInput } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import type { KeptEdit } from "./kept.ts";
import { samePart, type SavedPart } from "./parts.ts";

/**
 * A journal page as its writer saw it: who could read it, and a hash of the
 * text on it. Two changes of one page may each be harmless and together
 * show players what a DM wrote for DMs alone, such as a line added while
 * another DM shares the page. So an edit of a page keeps this, and its
 * writer is asked before such a save (kept.ts).
 */
export type PageSeen = { readonly readers: Readers; readonly blocks: string };

/** `nowOf` is what the room holds once this page's unanswered saves are in it. */
export function pageSeen(page: JournalPage, nowOf: (part: SavedPart) => unknown = () => undefined): PageSeen {
  const access = (nowOf("access") ?? page.access) as JournalAccess;
  const blocks = (nowOf("blocks") ?? page.blocks.map((b) => ({ id: b.id, text: b.text, ...(b.secret ? { secret: true } : {}) }))) as JournalBlockInput[];
  const revealed = new Set(readersOf(page).revealed);
  // As the room stores them: a secret stays revealed for as long as it is one.
  const stored = blocks.map((b): JournalBlock => ({ id: b.id, text: b.text, ...(b.secret ? { secret: { revealed: revealed.has(b.id) } } : {}) }));
  return { readers: readersOf({ access, blocks: stored }), blocks: editHash(blocks) };
}

/** Whether `to` lets a player read what `from` did not. */
const wider = (from: JournalAccess, to: JournalAccess): boolean => to !== "dm" && from !== "all" && !samePart(from, to);

/** What a save would now show to players that its writer, or whoever changed the page meanwhile, wrote for fewer, in words for the writer. Null for nothing. */
export function exposed(room: Pick<EditRoom, "journal"> & Partial<Pick<RoomState, "members">>, edit: Pick<KeptEdit, "target" | "parts" | "seen">): string | null {
  const page = edit.target.t === "journal.update" ? ownEntry(room.journal, edit.target.pageId) : undefined;
  if (!page || !edit.seen) return null;
  const { access, ...written } = edit.parts;
  const nameOf = (to: JournalAccess, all: string, one: string) => (typeof to === "object" ? (ownEntry(room.members ?? {}, to.member)?.name ?? one) : all);
  const to = (access?.mine ?? page.access) as JournalAccess;
  if (access && !samePart(to, page.access) && wider(access.base as JournalAccess, to) && pageSeen(page).blocks !== edit.seen.blocks) return `The text of this page has changed. Saving shows it to ${nameOf(to, "everyone", "one player")}.`;
  if (to === "dm" || Object.keys(written).length === 0) return null;
  if (!access && wider(edit.seen.readers.access, page.access)) return `${nameOf(page.access, "Everyone", "One player")} can read this page now. Saving shows them what you wrote.`;
  const [was, now] = [new Set(edit.seen.readers.revealed), new Set(readersOf(page).revealed)];
  const base = new Map(((written.blocks?.base ?? []) as JournalBlockInput[]).map((b) => [b.id, b.text]));
  const shown = ((written.blocks?.mine ?? []) as JournalBlockInput[]).some((b) => now.has(b.id) && !was.has(b.id) && base.get(b.id) !== b.text);
  return shown ? "A secret you changed has been revealed. Saving shows the players what you wrote." : null;
}
