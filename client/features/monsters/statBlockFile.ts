import { readStatBlockFile, STAT_BLOCK_FILE_BYTES, type StatBlockFileRead } from "#core/rules/dnd5e/statBlockFile.ts";
import type { StatBlock } from "#shared/model.ts";
import { issueText, placeOf } from "./draft.ts";

/**
 * Opening a stat block file in the monster editor
 * (docs/design/design-v1-stat-block-file.md 2): the read, its words, when a
 * read may start and when its answer may fill the fields, and the window's
 * drop guard, kept free of React so their rules run under plain Node.
 *
 * The file is untrusted and read on this device only. Its size is checked
 * before a byte is read, and core's reader (core/rules/dnd5e/statBlockFile.ts)
 * checks everything else. A refusal's issues are turned into words here and
 * never kept: each one carries the value it refused, which can be the whole
 * parsed file nested some 32,000 deep, so no issue reaches state, a log or
 * the words themselves.
 */

export const FILE_LABEL = "Open a stat block file";
export const FILE_REPLACE_LABEL = "Open a file and replace every field";
/** The picker's filter on a computer. A phone or an iPad gets none, since their file apps grey out JSON (as the Universal VTT picker, uvtt/ImportDialog.tsx). */
export const FILE_ACCEPT = ".json,application/json";
export const READING_TEXT = "Reading the file…";
export const DROP_TEXT = "Drop the file to read it";
export const REFUSED_TEXT = "This file could not be read.";
export const FIELDS_TEXT = "Its stat block has lines this app cannot take:";
/** How many of a refused block's distinct lines show before "And {n} more." */
export const FIELD_LINES_SHOWN = 5;

/** What a pick or a drop comes to: a block that fills every field with its read-back, or a refusal's lines, the fields left as they were. */
export type FileOutcome = { kind: "read"; block: StatBlock; text: string; srd: string | null } | { kind: "refused"; lines: readonly string[] };
/** What the editor keeps to show: the outcome without its block. */
export type FileNotice = { kind: "read"; text: string; srd: string | null } | { kind: "refused"; lines: readonly string[] };

const refused = (line: string): FileOutcome => ({ kind: "refused", lines: [line] });

/** Two or more files dropped at once. */
export const ONE_FILE: FileOutcome = refused("Drop one file at a time.");
/** The browser could not hand over the file's bytes, such as a file moved or deleted after it was picked. */
const NOT_OPENED: FileOutcome = refused("The file could not be opened. Try again.");

/** A file's size in whole KiB, rounded up so it never reads as the cap, or in MiB to one place past 1,024 KiB. */
export function sizeText(bytes: number): string {
  const kib = Math.ceil(bytes / 1024);
  return kib > 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MiB` : `${kib.toLocaleString("en-US")} KiB`;
}

function tooBig(bytes: number): FileOutcome {
  return refused(`The file is ${sizeText(bytes)}, and a stat block file is at most ${STAT_BLOCK_FILE_BYTES / 1024} KiB.`);
}

/** The few parts of a zod issue the words read. Never its `input`, which only tells a missing value from one of the wrong kind. */
type FieldIssue = { readonly code: string; readonly path: readonly PropertyKey[]; readonly message: string; readonly origin?: string; readonly maximum?: unknown; readonly minimum?: unknown; readonly input?: unknown };

/**
 * A refused block's lines, in the editor's words. Only issues under
 * `statBlock` that name a field count, with `statBlock` cut, so issueText's
 * whole-block line never sees one. A value missing and a value of the wrong
 * kind are told apart by the value the reader keeps on the issue, and a
 * choice outside a list gets its own words. issueText words the rest, and
 * each line shows once.
 */
export function fieldLines(issues: readonly FieldIssue[]): string[] {
  const out: string[] = [];
  for (const issue of issues) {
    if (issue.path[0] !== "statBlock" || issue.path.length < 2) continue;
    const path = issue.path.slice(1);
    let text: string;
    if (issue.code === "invalid_type") text = issue.input === undefined ? `${placeOf(path)} is missing.` : `${placeOf(path)} holds the wrong kind of value.`;
    else if (issue.code === "invalid_value") text = `${placeOf(path)} is not one of the choices it can take.`;
    else {
      // A new issue with only what issueText reads, so nothing it is handed carries the refused value.
      const [line] = issueText([{ code: issue.code, path, message: issue.message, origin: issue.origin, maximum: issue.maximum, minimum: issue.minimum }]);
      if (line === undefined) continue;
      text = line;
    }
    if (!out.includes(text)) out.push(text);
  }
  return out;
}

/** The words for each of the reader's answers. */
export function outcomeOf(result: StatBlockFileRead, bytes: number): FileOutcome {
  if (result.ok) {
    const { statBlock, srd } = result.file;
    return {
      kind: "read",
      block: statBlock,
      text: `Read ${statBlock.name} from the file. Check every field below before you save.`,
      srd: srd ? `The file marks it as a creature from the SRD ${srd.version}.` : null,
    };
  }
  switch (result.problem) {
    case "empty":
      return refused("The file is empty.");
    case "tooBig":
      return tooBig(bytes);
    case "notText":
    case "notFile":
      return refused("It is not a stat block file.");
    case "notJson":
      return refused("It is not a stat block file, or its JSON is broken.");
    case "newerVersion":
    case "newerSchema":
      return refused("It was saved in a newer format than this app reads. An update to the app may read it.");
    case "otherSystem":
      return refused("It holds a stat block for another game. This app reads D&D 5e stat blocks.");
    case "halfCharacter":
      return refused("Its text holds half a character, which a stat block cannot hold.");
    case "badSrd":
      return refused("Its SRD mark is not one this app can read.");
    case "unknownKey":
      return refused("It holds fields a stat block file does not have.");
    case "fields": {
      const lines = fieldLines(result.issues ?? []);
      // Never empty from core's reader, whose block has no rule above its fields. Should one come, the file still says why it was refused.
      if (lines.length === 0) return refused("It is not a stat block file.");
      const more = lines.length - FIELD_LINES_SHOWN;
      return { kind: "refused", lines: [FIELDS_TEXT, ...lines.slice(0, FIELD_LINES_SHOWN), ...(more > 0 ? [`And ${more} more.`] : [])] };
    }
  }
}

/** The part of a File the read uses, so a test can hand it a fake one. */
export type FileLike = { readonly size: number; arrayBuffer(): Promise<ArrayBuffer> };

/**
 * Reads a picked or dropped file. Its size is checked before a byte is
 * read, so a file of any size costs nothing to refuse. It never rejects,
 * so the editor's read always ends: whatever throws, in the browser's read
 * or after it, is a file that could not be opened.
 */
export async function readFile(file: FileLike): Promise<FileOutcome> {
  if (file.size > STAT_BLOCK_FILE_BYTES) return tooBig(file.size);
  try {
    const bytes = await file.arrayBuffer();
    return outcomeOf(readStatBlockFile(new Uint8Array(bytes)), bytes.byteLength);
  } catch {
    return NOT_OPENED;
  }
}

/** The outcome as the editor shows it, its block gone into the fields. */
export function noticeOf(outcome: FileOutcome): FileNotice {
  return outcome.kind === "read" ? { kind: "read", text: outcome.text, srd: outcome.srd } : outcome;
}

/*
 * When a read may start and fill. A read starts only in an editor that is
 * open, not held by a save, not asking whether to discard, not gone and
 * not in preview, and never beside another read. One that answers after
 * the editor left any of those states, or after it was dropped, fills
 * nothing. While one runs, Save is busy and refuses a press, so a read and
 * a save never overlap.
 */

/** The editor's states that decide whether a file may be read now. */
export type ReadGate = { open: boolean; held: boolean; leaving: boolean; gone: boolean; preview: boolean };

/** `reading` is the ticket of the read in progress. `last` numbers them, so an answer can tell whether it is still the one awaited. */
export type Reads = { readonly reading: number | null; readonly last: number };

export const NO_READS: Reads = { reading: null, last: 0 };

/** Whether the editor's state lets a read start or fill. */
export function readable(gate: ReadGate): boolean {
  return gate.open && !gate.held && !gate.leaving && !gate.gone && !gate.preview;
}

/** Starts a read, or answers null where the editor may not start one now. */
export function startRead(reads: Reads, gate: ReadGate): { reads: Reads; ticket: number } | null {
  if (reads.reading !== null || !readable(gate)) return null;
  const ticket = reads.last + 1;
  return { reads: { reading: ticket, last: ticket }, ticket };
}

/** A read's answer: it fills only while it is the read in progress and the editor may still take it. Either way that read is over. */
export function finishRead(reads: Reads, ticket: number, gate: ReadGate): { reads: Reads; fill: boolean } {
  if (reads.reading !== ticket) return { reads, fill: false };
  return { reads: { ...reads, reading: null }, fill: readable(gate) };
}

/** Throws away the read in progress, as the editor leaves a state that may take one. Its answer then fills nothing. */
export function dropRead(reads: Reads): Reads {
  return reads.reading === null ? reads : { ...reads, reading: null };
}

/** Whether Save must wait: a read in progress could replace the fields it would send. */
export function saveWaits(reads: Reads): boolean {
  return reads.reading !== null;
}

/*
 * Drops. While an editor is open, a listener on the window stops the
 * browser opening a dropped file in the tab, which would lose the draft.
 * A drag with no files passes untouched, so text still drops into a field.
 * A file dropped anywhere in this editor's own dialog element, its dimmed
 * backdrop included, is read as a pick, while the editor may read. One
 * dropped in another dialog over it, outside every dialog, or while the
 * editor may not read, is stopped and ignored.
 */

/** What the guard reads of a drag event, so a test can hand it a fake one. */
export type DragLike = {
  readonly type: string;
  readonly target: unknown;
  readonly relatedTarget?: unknown;
  readonly dataTransfer: { readonly types: ArrayLike<string>; readonly files: ArrayLike<File>; dropEffect: string } | null;
  preventDefault(): void;
};

export type DropWindow = {
  addEventListener(type: string, listener: (event: DragLike) => void): void;
  removeEventListener(type: string, listener: (event: DragLike) => void): void;
};

export type DropEditor = {
  /** Whether `target` is inside this editor's own dialog element. */
  inside(target: unknown): boolean;
  /** Whether the editor may start a read now. */
  takes(): boolean;
  /** Files are dragged over this editor while it may read them, or no longer are. */
  dragging(over: boolean): void;
  /** One file dropped where the editor takes it, to read as a pick. */
  pick(file: File): void;
  /** Two or more files dropped there, or none the browser could hand over. */
  refuse(outcome: FileOutcome): void;
};

export const DRAG_EVENTS = ["dragenter", "dragover", "dragleave", "drop", "dragend"] as const;

/** The timers the guard waits with, the page's own by default, so a test can run them by hand. */
export type DropClock = { setTimeout(run: () => void, ms: number): unknown; clearTimeout(timer: unknown): void };

const PAGE_CLOCK: DropClock = {
  setTimeout: (run, ms) => globalThis.setTimeout(run, ms),
  clearTimeout: (timer) => globalThis.clearTimeout(timer as ReturnType<typeof globalThis.setTimeout>),
};

/**
 * How long a dragleave with no related target waits before it clears the
 * outline. Older Safari versions may send no relatedTarget on a dragleave,
 * even between the editor's own parts, and the dragenter or dragover on the
 * next part comes within a frame, so only a leave nothing follows is a drag
 * leaving the window.
 */
export const LEAVE_MS = 100;

function holdsFiles(event: DragLike): boolean {
  return event.dataTransfer !== null && Array.from(event.dataTransfer.types).includes("Files");
}

/** Adds the guard's listeners to `win`, and answers the function that removes them all, with a leave still waiting. */
export function guardDrops(win: DropWindow, editor: DropEditor, clock: DropClock = PAGE_CLOCK): () => void {
  let leaving: unknown = null;
  const stay = () => {
    if (leaving === null) return;
    clock.clearTimeout(leaving);
    leaving = null;
  };
  const listener = (event: DragLike) => {
    if (event.type === "dragleave") {
      if (event.relatedTarget != null) return;
      stay();
      leaving = clock.setTimeout(() => {
        leaving = null;
        editor.dragging(false);
      }, LEAVE_MS);
      return;
    }
    stay();
    if (event.type === "dragend") return editor.dragging(false);
    if (!holdsFiles(event)) return;
    event.preventDefault();
    const takes = editor.inside(event.target) && editor.takes();
    if (event.type === "drop") {
      editor.dragging(false);
      if (!takes) return;
      const files = Array.from(event.dataTransfer!.files);
      const [file] = files;
      if (files.length === 1 && file) editor.pick(file);
      else editor.refuse(ONE_FILE);
      return;
    }
    event.dataTransfer!.dropEffect = takes ? "copy" : "none";
    editor.dragging(takes);
  };
  for (const type of DRAG_EVENTS) win.addEventListener(type, listener);
  return () => {
    stay();
    for (const type of DRAG_EVENTS) win.removeEventListener(type, listener);
  };
}
