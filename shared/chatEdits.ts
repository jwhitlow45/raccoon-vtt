import { compareLogIds } from "./keys.ts";
import { inLiveLog, lineAudience } from "./logRings.ts";
import type { LogEntry, RoomState, Viewer } from "./model.ts";
import type { OpOf } from "./protocol.ts";

/**
 * The rules of an edited chat message. An edit is a new log line, never a
 * change to the message: it copies the message's kind, sender and
 * recipients from the stored line, holds the new words and names the
 * message in `revises`. So the archive, which writes each line once, never
 * rewrites a row, and the rings, the archive's streams and the projection
 * file an edit as the message or whisper it is.
 *
 * The permission check, the reducer, import, the export and the client all
 * read these rules from here, and each of them checks for itself.
 */

/** How long after its message an edit may come. Exactly this long still passes. */
export const EDIT_WINDOW_MS = 15 * 60_000;

/** The most edits one message takes. */
export const EDITS_MAX = 5;

/**
 * The one refusal of an edit of anything but the actor's own message: an id
 * never written, another's line, a line that no longer lies in the actor's
 * live log and one whose kind or recipients differ from the op's all read
 * the same, so an edit never tells anyone whether a line they cannot read
 * exists.
 */
export const EDIT_GONE = "message is not here";
export const EDIT_TOO_OLD = "Messages can be edited for 15 minutes after sending.";
export const EDIT_TOO_MANY = `This message has been edited ${EDITS_MAX} times, the most it can be.`;

type Sent = Pick<LogEntry, "kind" | "to">;

/**
 * Whether a line is a message its author may edit, by who reads it alone: a
 * chat every member reads, or a whisper with recipients of its own. A chat
 * a hand-made backup brought in for some readers only is none, since an
 * edit of it would be a chat everyone reads. An edit is none either, so
 * every edit names the first message.
 */
export function isEditableRoot(line: Pick<LogEntry, "id" | "kind" | "to" | "data" | "revises">): boolean {
  return line.revises === undefined && hasEditableAudience(line);
}

function hasEditableAudience(line: Pick<LogEntry, "id" | "kind" | "to" | "data">): boolean {
  if (line.kind === "whisper") return line.to !== undefined && line.to.length > 0;
  return line.kind === "chat" && lineAudience(line) === "shared";
}

/** Whether two messages go to the same people: the same kind, and for a whisper the same recipients in any order. */
export function sameAudience(a: Sent, b: Sent): boolean {
  if (a.kind !== b.kind) return false;
  const [mine, theirs] = [new Set(a.to), new Set(b.to)];
  return mine.size === theirs.size && [...mine].every((id) => theirs.has(id));
}

/**
 * Whether `edit` is an edit of `message`: it names it, and its kind, sender
 * and readers are the message's own. A backup or a line from elsewhere can
 * claim any id, so nothing shows, counts or files a line as an edit by its
 * `revises` alone.
 */
export function editMatches(edit: LogEntry, message: Pick<LogEntry, "id" | "kind" | "from" | "to" | "data" | "revises">): boolean {
  return edit.revises === message.id && edit.from !== undefined && edit.from === message.from && hasEditableAudience(edit) && isEditableRoot(message) && sameAudience(edit, message);
}

/** A message's edits in a log in id order, oldest first. They all follow the message. */
export function editsOf(log: readonly LogEntry[], message: LogEntry): LogEntry[] {
  const out: LogEntry[] = [];
  for (let i = log.length - 1; i >= 0; i--) {
    const line = log[i]!;
    if (compareLogIds(line.id, message.id) <= 0) break;
    if (editMatches(line, message)) out.push(line);
  }
  return out.reverse();
}

/** The words a message reads now: its newest edit's, else its own. */
export function newestWords(log: readonly LogEntry[], message: LogEntry): string {
  return (editsOf(log, message).at(-1) ?? message).text ?? "";
}

/**
 * Whether an edit at `now`, in milliseconds, comes in time for a message
 * sent `at`. The two may stand either way round, since a line and a clock
 * come from different machines, and an imported line may hold any time: one
 * that does not parse, or lies further ahead, is out of time too.
 */
export function inEditWindow(at: string, now: number): boolean {
  return Math.abs(now - Date.parse(at)) <= EDIT_WINDOW_MS;
}

/**
 * The message a `log.revise` names, where the actor may edit it: their own,
 * an editable root, sent to the very people the op names, and in their live
 * log. Null for everything else (EDIT_GONE).
 *
 * The op names the kind and recipients because an id alone can mislead: a
 * line a device predicted borrows an id the server may give another line,
 * and words written for one person would then replace a public message.
 *
 * It reads one line and, only once that line is the actor's own and one
 * they read, where their live log starts, which reads no line they do not
 * get. So the answer rests on nothing the actor cannot see.
 */
export function messageToEdit(room: Pick<RoomState, "log" | "members" | "dmLogShed">, actor: Viewer, op: Pick<OpOf<"log.revise">, "id" | "kind" | "to">): LogEntry | null {
  const line = lineById(room.log, op.id);
  if (!line || line.from !== actor.memberId || !isEditableRoot(line) || !sameAudience(op, line)) return null;
  return inLiveLog(room, actor, line.id) ? line : null;
}

/** The line `id` of a log in id order, as every room keeps its own (logRings.ts logsInIdOrder). */
function lineById(log: readonly LogEntry[], id: string): LogEntry | null {
  let lo = 0;
  let hi = log.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (compareLogIds(log[mid]!.id, id) < 0) lo = mid + 1;
    else hi = mid;
  }
  const line = log[lo];
  return line?.id === id ? line : null;
}
