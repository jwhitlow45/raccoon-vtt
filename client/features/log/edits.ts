import { EDIT_WINDOW_MS, EDITS_MAX, editMatches, editsOf, inEditWindow, isEditableRoot } from "#shared/chatEdits.ts";
import { mergeLog } from "#shared/logText.ts";
import type { LogEntry } from "#shared/model.ts";
import { cutText } from "#shared/storable.ts";

/*
 * Edited messages as Chat draws them, and which of one's own may be edited,
 * as plain functions of the lines this device holds. The rules for what is
 * an edit of what are the server's own (shared/chatEdits.ts).
 */

/** The number of the change that wrote a line, which an id borrowed on its way is always past (useConfirmedSeq). */
export function seqOf(id: string): number {
  return Number(id.slice(0, id.indexOf(":")));
}

export type EditContext = {
  me: string;
  /** This member's live log, edits included. */
  log: readonly LogEntry[];
  /** The last change the server confirmed. */
  confirmed: number;
  /** The server's time as this page reckons it, in ms. */
  now: number;
  /** View as a player, which sends nothing. */
  preview: boolean;
  /** The message whose edit is open, by id, or null with none. */
  open: string | null;
};

/** Whether `message` offers Edit but for its time and the open edit: one's own, written by the server, still in the live log, and edited fewer times than it can be. */
function editable(message: LogEntry, ctx: EditContext): boolean {
  if (ctx.preview || message.from !== ctx.me || !isEditableRoot(message) || seqOf(message.id) > ctx.confirmed) return false;
  const live = ctx.log.find((line) => line.id === message.id);
  return live !== undefined && editsOf(ctx.log, live).length < EDITS_MAX;
}

/** Whether the row of `message` offers Edit. While an edit is open its own row alone does, past its time too, so there is always a way back to it. */
export function canEdit(message: LogEntry, ctx: EditContext): boolean {
  if (ctx.preview) return false;
  if (ctx.open !== null) return message.id === ctx.open;
  return inEditWindow(message.at, ctx.now) && editable(message, ctx);
}

/**
 * How long until the first of `messages` starts or stops offering Edit, in
 * ms, or null where none will. One starts where its time is further ahead of
 * the page's clock than the window is long (inEditWindow).
 */
export function editTurn(messages: readonly LogEntry[], ctx: EditContext): number | null {
  let first: number | null = null;
  for (const message of messages) {
    const ahead = Date.parse(message.at) - ctx.now;
    // The window's last moment still counts, so it is over one past it.
    const wait = ahead > EDIT_WINDOW_MS ? ahead - EDIT_WINDOW_MS : ahead + EDIT_WINDOW_MS + 1;
    if (wait > 0 && (first === null || wait < first) && editable(message, ctx)) first = wait;
  }
  return first;
}

/** What an edited row says beside its newest words: when those came, and the words before them, oldest first. `sent` is the message itself, which an edit alone does not know. */
export type EditedMark = { readonly at: string; readonly alone: boolean; readonly earlier: readonly { id: string; at: string; text: string; sent: boolean }[] };

export type Folded = {
  /** The rows' lines. An edited message has its newest words, at its own place and time. */
  lines: LogEntry[];
  edited: ReadonlyMap<string, EditedMark>;
  /** For each line folded away, the id of the row that says it now. */
  into: ReadonlyMap<string, string>;
  /** `seams` (historyWindow.ts), each moved to the next line still drawn where its own was folded away. */
  seams: string[];
};

/** Which edits of a message that is not here belong in one row: those alike in everything an edit copies from it. */
function aloneKey(edit: LogEntry): string {
  return JSON.stringify([edit.revises, edit.from, edit.kind, [...new Set(edit.to)].sort()]);
}

/**
 * Each edit into its message. An edit whose message is not among `lines`
 * stands alone, at the place of the first such edit, and one that matches no
 * message it names is a message of its own, whatever it claims.
 */
export function foldEdits(lines: readonly LogEntry[], seams: readonly string[] = []): Folded {
  if (!lines.some((line) => line.revises !== undefined)) return { lines: [...lines], edited: new Map(), into: new Map(), seams: [...seams] };
  const byId = new Map(lines.map((line) => [line.id, line]));
  const edits = new Map<string, LogEntry[]>();
  const alone = new Map<string, string>();
  const into = new Map<string, string>();
  for (const line of lines) {
    if (line.revises === undefined) continue;
    const message = byId.get(line.revises);
    if (message) {
      if (!editMatches(line, message)) continue;
      edits.set(message.id, [...(edits.get(message.id) ?? []), line]);
      into.set(line.id, message.id);
      continue;
    }
    if (line.from === undefined || !isEditableRoot({ ...line, revises: undefined })) continue;
    const key = aloneKey(line);
    const first = alone.get(key);
    if (first === undefined) alone.set(key, line.id);
    else into.set(line.id, first);
    const row = first ?? line.id;
    edits.set(row, [...(edits.get(row) ?? []), line]);
  }
  const edited = new Map<string, EditedMark>();
  const out: LogEntry[] = [];
  const cuts = new Set(seams);
  const moved: string[] = [];
  let seam = false;
  for (const line of lines) {
    seam ||= cuts.has(line.id);
    if (into.has(line.id)) continue;
    if (seam) moved.push(line.id);
    seam = false;
    const own = edits.get(line.id);
    if (!own) {
      out.push(line);
      continue;
    }
    const newest = own.at(-1)!;
    const isAlone = line.revises !== undefined;
    const before = isAlone ? own.slice(0, -1) : [line, ...own.slice(0, -1)];
    edited.set(line.id, { at: newest.at, alone: isAlone, earlier: before.map((e) => ({ id: e.id, at: e.at, text: e.text ?? "", sent: e === line && !isAlone })) });
    out.push({ ...line, text: newest.text });
  }
  return { lines: out, edited, into, seams: moved };
}

/** The edits among `lines` of messages among `held` that `held` lacks. No other line comes with them, nor an edit that would stand on its own. */
export function editsBeside(held: readonly LogEntry[], lines: readonly LogEntry[]): LogEntry[] {
  const edits = lines.filter((line) => line.revises !== undefined);
  if (edits.length === 0) return [];
  const byId = new Map(held.map((line) => [line.id, line]));
  return edits.filter((line) => {
    const message = byId.get(line.revises!);
    return message !== undefined && !byId.has(line.id) && editMatches(line, message);
  });
}

/** Lines read apart from the live log (panels/historyWindow.ts), with the live log's edits of the messages among them, so an edit just saved shows on a message further back too. */
export function withLiveEdits(held: readonly LogEntry[], live: readonly LogEntry[]): readonly LogEntry[] {
  const missing = editsBeside(held, live);
  return missing.length === 0 ? held : mergeLog(held, missing);
}

/** How much of a message a button's name says. */
const NAME_CHARS = 40;

export type RowButtons = { edit?: string; edited?: string };

/**
 * The names of the rows' Edit and Edited buttons. Each says which message it
 * is about, and where two would still read alike, as after "Yes" twice in
 * one minute, each after the first takes a number. `time` words a time as
 * the rows do, and `name` names a member.
 */
export function buttonNames(folded: Pick<Folded, "lines" | "edited">, offers: (message: LogEntry) => boolean, time: (at: string) => string, name: (id: string | undefined) => string): ReadonlyMap<string, RowButtons> {
  const out = new Map<string, RowButtons>();
  const seen = new Map<string, number>();
  const words = (start: string, text: string) => {
    const said = text.replace(/\s+/g, " ").trim();
    const rest = said.length > NAME_CHARS ? `${cutText(said, NAME_CHARS).trimEnd()}…` : said;
    const n = (seen.get(`${start}: ${rest}`) ?? 0) + 1;
    seen.set(`${start}: ${rest}`, n);
    return `${start}${n > 1 ? `, ${n}` : ""}: ${rest}`;
  };
  for (const line of folded.lines) {
    if (line.kind === "event") continue;
    const mark = folded.edited.get(line.id);
    const opens = mark !== undefined && mark.earlier.length > 0;
    const offer = offers(line);
    if (!offer && !opens) continue;
    out.set(line.id, {
      ...(opens ? { edited: words(`Edited at ${time(mark.at)}, ${name(line.from)}`, line.text ?? "") } : {}),
      ...(offer ? { edit: words(`Edit your ${line.kind === "whisper" ? "whisper" : "message"} from ${time(line.at)}`, line.text ?? "") } : {}),
    });
  }
  return out;
}
