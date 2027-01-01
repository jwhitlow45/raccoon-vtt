import { handoutPages } from "#shared/handouts.ts";
import type { Handout, HandoutDoc, Member } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { capitalized } from "#shared/text.ts";
import type { AssetRow } from "../../lib/api.ts";
import type { OpRefusal } from "../../state/types.ts";
import { docShowing } from "../images/library.ts";
import { audienceText, pageCountText } from "./handouts.ts";
import type { RecentHandout, RecentPick, RecentRoom, RecentShow } from "./recent.ts";

/*
 * The DM panel's two lists of handouts, Showing now and Recent handouts
 * (docs/design/design-v1-qol.md 3, Q11), over Q0's recent.ts: what they read
 * of the room, and each row's words. Plain functions, for node --test.
 */

/**
 * The room as the list reads it: its members, its documents and what shows
 * now, and the handout images the library lists, or null before this device
 * has listed them, when an image is offered and the server's own check on
 * the show decides (D-261106-208).
 */
export function recentRoomOf(
  view: { members: Record<string, Member | undefined>; handoutDocs: Record<string, HandoutDoc | undefined>; handouts: Record<string, Handout | undefined> },
  library: readonly Pick<AssetRow, "id" | "kind">[] | null,
): RecentRoom {
  return {
    members: view.members,
    handoutDocs: view.handoutDocs,
    handouts: view.handouts,
    images: library ? new Set(library.filter((a) => a.kind === "handout").map((a) => a.id)) : null,
  };
}

/** One entry's key in the list, by what it shows: an image or a document is listed once. */
export function entryKey(entry: RecentPick): string {
  return entry.kind === "image" ? `image:${entry.assetId}` : `doc:${entry.docId}`;
}

/** Whom a row's handout goes to: "the party", "Pat", "Pat and Ana", "Pat, Ana and Lee". */
export function whomText(to: RecentHandout["to"], members: Record<string, Member | undefined>): string {
  return to === "all" ? "the party" : audienceText(to, members);
}

/** "To Pat, 3 pages": whom it goes to, and how many pages where there are several. */
export function toWords(to: RecentHandout["to"], pages: number, members: Record<string, Member | undefined>): string {
  return `To ${whomText(to, members)}${pages > 1 ? `, ${pageCountText(pages)}` : ""}`;
}

/**
 * A row's words: the line under its title before and after a Show, and the
 * whole names of its two buttons for a screen reader ("Show Cragmaw map to
 * Pat"). `to` is the audience a re-show sends, as recent.ts `offerable`
 * gives it, so no name of a player who has left stands there.
 */
export function rowWords(row: { title: string; to: RecentHandout["to"]; pages: number }, members: Record<string, Member | undefined>): { to: string; shown: string; show: string; hide: string } {
  const to = toWords(row.to, row.pages, members);
  return { to, shown: `Shown ${to[0]!.toLowerCase()}${to.slice(1)}`, show: `Show ${row.title} to ${whomText(row.to, members)}`, hide: `Hide ${row.title}` };
}

/**
 * What a handout showing now would be shown again as once it is hidden, or
 * null for pages no document of the room holds any more, which nothing here
 * can offer again.
 */
export function entryOfShowing(h: Handout, docs: Record<string, HandoutDoc | undefined>): RecentHandout | null {
  const show = { title: h.title, to: h.to, at: Date.parse(h.shownAt) || 0 };
  const pages = handoutPages(h);
  if (!h.pages && pages[0]) return { ...show, kind: "image", assetId: pages[0].assetId };
  const doc = Object.values(docs).find((d) => d !== undefined && docShowing(d, [h]));
  return doc ? { ...show, kind: "doc", docId: doc.id } : null;
}

/** A row pressed in one of the lists, held in its place there: what its Show sends, and the handout that shows or showed it last. */
export type HeldShow = { entry: RecentHandout; handoutId: string };

/** The handouts showing now that a held row stands for, which the Showing list leaves out. */
export function heldShowing(held: ReadonlyMap<string, { value: HeldShow }>, handouts: Record<string, Handout | undefined>): ReadonlySet<string> {
  return new Set([...held.values()].map((h) => h.value.handoutId).filter((id) => handouts[id] !== undefined));
}

/** The showing a show op makes, for recent.ts `rememberShow` once the server takes it: what it shows, its title as sent and its audience. */
export function shownOf(op: Extract<ClientOp, { t: "handout.show" }>, pick: RecentPick): RecentShow {
  const what: RecentPick = pick.kind === "image" ? { kind: "image", assetId: pick.assetId } : { kind: "doc", docId: pick.docId };
  return { ...what, title: op.handout.title, to: op.handout.to };
}

/** The words of a refused re-show, in its row, the DM menu's toast and the search's alike. */
const NOT_SHOWN = "That handout could not be shown.";

/**
 * A refused or unsure re-show's words in its row. A refusal is the one
 * sentence, since the store's own words ("Not saved. That is not here.")
 * speak of a save, not a showing. Only a full room's reason follows it,
 * which the DM can act on.
 */
export function reshowProblem(answer: "refused" | "unknown", refusal?: Partial<OpRefusal>): string {
  // One that did show leaves the list, since it shows now, so these words stay only where it did not.
  if (answer === "unknown") return "It may not have shown. Try again.";
  const reason = refusal?.code === "quota" ? (refusal.message ?? "").trim().replace(/\.$/, "") : "";
  return reason ? `${NOT_SHOWN} ${capitalized(reason)}.` : NOT_SHOWN;
}
