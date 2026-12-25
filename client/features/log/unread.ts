import { newestWords } from "#shared/chatEdits.ts";
import type { LogEntry, Member } from "#shared/model.ts";
import { compareLogIds } from "#shared/keys.ts";
import { cutText } from "#shared/storable.ts";
import { personName } from "./format.ts";

/**
 * What Chat says while it is closed (features section 16): a count of
 * messages from others on its button, and a toast for a whisper to you,
 * which someone expects an answer to. Events (moves, turns, damage) count
 * for neither: the map and the strip already show them. Nor does an edit,
 * which is a line of its own too: its message was news, and its row says
 * that it changed.
 */

export function latestLogId(log: readonly LogEntry[]): string | null {
  return log[log.length - 1]?.id ?? null;
}

const after = (entry: LogEntry, id: string | null) => id === null || compareLogIds(entry.id, id) > 0;

/** Chat and whispers from someone else newer than the last entry seen. */
export function unreadCount(log: readonly LogEntry[], seenId: string | null, me: string): number {
  let n = 0;
  for (const e of log) if (e.kind !== "event" && e.revises === undefined && e.from !== me && after(e, seenId)) n++;
  return n;
}

/** Whispers to `me` from someone else, newer than `afterId`, oldest first. */
export function newWhispersTo(log: readonly LogEntry[], afterId: string | null, me: string): LogEntry[] {
  return log.filter((e) => e.kind === "whisper" && e.revises === undefined && e.from !== me && (e.to ?? []).includes(me) && after(e, afterId));
}

/** The whispers to `me` from someone else that lines newer than `afterId` edited, each with its newest words. */
export function editedWhispersTo(log: readonly LogEntry[], afterId: string | null, me: string): LogEntry[] {
  const named = new Set(log.flatMap((e) => (e.revises !== undefined && after(e, afterId) ? [e.revises] : [])));
  return named.size === 0 ? [] : newWhispersTo(log, null, me).flatMap((e) => (named.has(e.id) ? [{ ...e, text: newestWords(log, e) }] : []));
}

const PREVIEW_CHARS = 80;

export function whisperToastText(entry: LogEntry, members: Readonly<Record<string, Member | undefined>>): string {
  const text = (entry.text ?? "").replace(/\s+/g, " ").trim();
  const short = text.length > PREVIEW_CHARS ? `${cutText(text, PREVIEW_CHARS - 1).trimEnd()}…` : text;
  return `${personName(members, entry.from)} whispers: ${short}`;
}

/** The badge text: a count, capped so it stays one small pill. */
export function badgeText(count: number): string | null {
  if (count <= 0) return null;
  return count > 9 ? "9+" : String(count);
}
