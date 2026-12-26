import { editHash, readersOf, shownOf, type EditRoom, type Readers } from "#shared/edits.ts";
import type { JournalAccess, JournalPage, RoomState } from "#shared/model.ts";
import type { JournalBlockInput } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";
import type { KeptEdit, KeptParts } from "./kept.ts";
import { samePart } from "./parts.ts";

/**
 * A journal page as its writer left it: who may read it, which of its
 * secrets they may, and a hash of what they read there. Who may read a text
 * is part of what its writer saved. Two changes of one page may each be
 * harmless and together show players what a DM wrote for DMs alone, such as
 * a line added while another DM shares the page. So an edit of a page keeps
 * this for each save in it until the room has the text it came with, however
 * often it is sent again, and its writer is asked before a save that would
 * show more (kept.ts).
 */
export type PageSeen = Readers & { readonly shown: string };

export const pageSeen = (page: JournalPage): PageSeen => ({ ...readersOf(page), shown: editHash(shownOf(page)) });

/** The same once a save has said who may read the page, which goes for all its writer saved before. */
export const pageLeft = (seen: readonly PageSeen[], { access }: KeptParts): readonly PageSeen[] => (access ? seen.map((s) => ({ ...s, access: access.mine as JournalAccess })) : seen);

/** Whether `to` lets a player read what `from` did not. */
export const wider = (from: JournalAccess, to: JournalAccess): boolean => to !== "dm" && from !== "all" && !samePart(from, to);

/** What a save would show to players that nobody meant for them, in words for its writer: what is so by now, and what saving does then. */
export type Exposure = { readonly now: string; readonly shows: string };

/**
 * What the room would show to players once it has `becomes`, that neither
 * the writer of the edit saved for them nor the room shows them already: the
 * writer's own words, or someone else's that the writer has not seen.
 */
export function exposed(room: Pick<EditRoom, "journal"> & Partial<Pick<RoomState, "members">>, { target, parts, seen }: Pick<KeptEdit, "target" | "parts" | "seen">, becomes: KeptParts): Exposure[] {
  const page = target.t === "journal.update" ? ownEntry(room.journal, target.pageId) : undefined;
  const to = (becomes.access?.mine ?? page?.access) as JournalAccess;
  if (!page || to === "dm") return [];
  const nameOf = (all: string, one: string) => (typeof to === "object" ? (ownEntry(room.members ?? {}, to.member)?.name ?? one) : all);
  const them = { shows: `shows it to ${nameOf("everyone", "one player")} as it is now.` };
  const held = new Map(page.blocks.map((b) => [b.id, b]));
  const hidden = (b: JournalBlockInput) => held.get(b.id)?.secret?.revealed === false;
  const began = new Map(((parts.blocks?.base ?? []) as JournalBlockInput[]).map((b) => [b.id, b]));
  // A save leaves a secret revealed or hidden as it is, and a new one is hidden.
  const readable = ((becomes.blocks?.mine ?? []) as JournalBlockInput[]).filter((b) => !b.secret || held.get(b.id)?.secret?.revealed);
  const written = readable.filter((b) => hidden(b) || held.get(b.id)?.text !== b.text);
  const out: Exposure[] = [];
  // The parts of it that this very save shares were there to be read before.
  if (wider(page.access, to) && seen.some((s) => s.shown !== editHash(shownOf(page)))) out.push({ now: "This page has changed.", ...them });
  if (readable.some((b) => hidden(b) && !(began.get(b.id)?.secret && began.get(b.id)!.text === held.get(b.id)!.text))) out.push({ now: "A secret you opened has changed.", ...them });
  if ((becomes.title || becomes.folder || written.length > 0) && seen.some((s) => wider(s.access, to))) out.push({ now: `${nameOf("Everyone", "One player")} can read this page now.`, shows: "shows them what you wrote." });
  else if (written.some((b) => b.secret && seen.some((s) => !s.revealed.includes(b.id)))) out.push({ now: "A secret you changed has been revealed.", shows: "shows the players what you wrote." });
  return out;
}
