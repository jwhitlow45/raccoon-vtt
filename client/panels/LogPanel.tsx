import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";
import type { LogEntry } from "#shared/model.ts";
import { describeEvent, displayLog, secretRunText } from "#shared/logText.ts";
import { MAX_CHAT, type ClientOp } from "#shared/protocol.ts";
import { Empty } from "../components/Empty.tsx";
import { Icon } from "../components/Icon.tsx";
import { Act, ActionRow, Acts, ChooseLong, Leave, Line, Main, Remove, TurnOnInBar, TypeAlone } from "../components/kinds/index.ts";
import { wear } from "../components/kinds/look.ts";
import { usePressGuard } from "../components/rowsInPlace.ts";
import { stickyPaneFoot } from "../components/Sheet.tsx";
import {
  mergeLog,
  personName,
  secretRuns,
  targetKey,
  whisperHeading,
  type LogNames,
  type LogRow,
} from "../features/log/format.ts";
import { buttonNames, canEdit, editTurn, foldEdits, withLiveEdits, type EditContext, type EditedMark, type RowButtons } from "../features/log/edits.ts";
import { EDIT_NO_LONGER, cancelEdit, editing, openEdit, saveEdit, saveOff } from "../features/log/editSession.ts";
import { addressed, chatComposerSlot, choices, compose, composerOp, ended, goesOn, layerKey, putBack, receiver, replying, replyLine, replyName, returnedLine, setAside, topLayer, typed, waiting, writtenBy, type ComposerLayer, type EditLayer } from "../features/log/composer.ts";
import { sendChat } from "../features/log/send.ts";
import { useChatInSight } from "../features/log/chatInSight.ts";
import { ALL_SEEN, outOfView, waitingFor, waitingPlace, waitingText, waitingWhispersSlot, whispersSeen, type OutOfView } from "../features/log/waiting.ts";
import { canUndoLogLine } from "../features/encounter/hpLog.ts";
import { useConfirmedSeq } from "../features/encounter/hooks.ts";
import { usePreview } from "../features/dm/previewContext.ts";
import { ExportLog } from "../features/log/ExportLog.tsx";
import { useLogNames } from "../features/log/names.ts";
import { useOwnNames } from "../features/log/ownNames.ts";
import { TakeBack } from "../features/encounter/HpLog.tsx";
import type { PanelProps } from "../features/panels.ts";
import { historyKey, HistoryWindow, type HistoryState } from "./historyWindow.ts";
import { logPage, pageErrorText } from "./olderLog.ts";
import { VISUALLY_HIDDEN } from "../lib/a11y.ts";
import { memberInk } from "../lib/accent.ts";
import { atTime } from "../lib/atTime.ts";
import { effectiveZoom } from "../features/device/layout.ts";
import { keyboardViewNow } from "../lib/keyboardInset.ts";
import { startInScrollBox } from "../lib/reveal.ts";
import { useScheme } from "../lib/scheme.ts";
import { isComposing } from "../lib/composing.ts";
import { SHOWS_ATTR } from "../lib/doubleTap.ts";
import { fieldHome, leaveField } from "../lib/escape.ts";
import { theme } from "../lib/theme.ts";
import { useScoped } from "../state/scope.ts";
import type { DispatchOptions } from "../state/store.ts";
import { serverNow } from "../state/timing.ts";
import type { ToastAction } from "../state/types.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";

const EMPTY_LOG: LogEntry[] = [];
const NO_EXPORT = "Not available while viewing as a player.";

/** The least height the composer leaves the lines while it sticks to the pane's foot: a chat line under its name, and the gap to the composer. */
const LINE_ROOM = 52;
/** How far under the pane's top the newest line stands at the log's end, in a pane too short for that. */
const LINE_TOP = theme.space(1);

/** The outline around the message being edited, how far out it stands, and the room both need beside the row. */
const EDITED_LINE = 2;
const EDITED_OUT = 4;
const EDITED_ROOM = EDITED_LINE + EDITED_OUT + 2;
/** The least the lines keep while one of them is edited, less than LINE_ROOM: the writer's name and most of the message's first line, on a phone on its side. */
const EDITING_ROOM = 40;
/** The least the way to a whisper out of view leaves the lines, about one line of text. In a lower pane it waits for room, and only a screen reader is told at once. */
const WAITING_ROOM = 36;
/** Between the last line and the composer. */
const LIST_GAP = theme.space(2);
/** How near its end a reader of the log follows it. */
const NEAR_END = 48;
/** A line of a message's words. */
const WORDS_LINE = theme.font.body14 * theme.leading.body;
/** That way's height, a button's, with the gap under it. */
const WAITING_LINE = theme.touch + theme.space(2);

/** The nearest ancestor that scrolls: the sheet's body on phones, the side panel on wide screens. */
function scrollParent(el: HTMLElement | null): HTMLElement | null {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return null;
}

/** How far a pane is scrolled past where `part` stands at its top, as the newest line does at the log's end in a short pane, in the pane's own px. Below 0 it is not there yet. */
function pastTop(pane: HTMLElement, part: Element): number {
  const box = pane.getBoundingClientRect();
  return LINE_TOP - (part.getBoundingClientRect().top - box.top) / effectiveZoom(pane, box.width);
}

/** How far down the pane a row stands, with the room for its outline over it, in px on the screen. Below 0 its top is out of view. */
function roomOver(pane: HTMLElement, row: Element): number {
  return row.getBoundingClientRect().top - EDITED_ROOM - pane.getBoundingClientRect().top;
}

/**
 * The log (features section 16): chat, whispers, and the room's events in
 * one list, each event rendered with this viewer's own names. The live
 * view holds the newest lines the room keeps for this viewer
 * (shared/logRings.ts). Older ones come a page at a time from the archive,
 * projected for this viewer by the server, into a window of at most 500
 * rows (historyWindow.ts, docs/design/design-v1-log-history.md 5.3). Past that the
 * window parts from the live log, and Show newer and Back to latest bring
 * the reader back.
 */
export default function LogPanel(props: PanelProps) {
  // The party's view is no member's: it holds no line, the server refuses it an archive page, and nobody would hear it chat (docs/design/design-v1-audience-previews.md 3). The log's own hooks ask for a page as they mount, so they stay out.
  return usePreview()?.kind === "party" ? <Empty>{PARTY_LOG}</Empty> : <Log {...props} />;
}

/** What the log says while the DM views the room as the party. */
export const PARTY_LOG = "The party's view has no log. Each player reads the lines meant for them: view as a player to read theirs.";

function Log(props: PanelProps) {
  const roomId = useRoomView((s) => s.roomId);
  const you = useRoomView((s) => s.you);
  const sceneId = useRoomView((s) => s.sceneId);
  const blackout = useRoomView((s) => s.view?.meta.view.blackout ?? false);
  const serverVersion = useRoomView((s) => s.serverVersion);
  const mainLog = useRoomView((s) => s.view?.log ?? EMPTY_LOG);
  const hpUndoLogIds = useRoomView((s) => s.view?.meta.hpUndoLogIds);
  // An older server supplies no archive retention, so only its live lines
  // offer Undo. A new server keeps loaded pages current without a refetch.
  const retainedIds = useMemo(() => hpUndoLogIds ?? mainLog.map((entry) => entry.id), [hpUndoLogIds, mainLog]);
  const confirmedSeq = useConfirmedSeq();
  // Trap lines keep logs of their own, so no players' line ever pushes out a DM's, and read in among the rest (docs/design/design-v1-traps.md 6.3).
  const trapLog = useRoomView((s) => s.view?.trapLog ?? EMPTY_LOG);
  const trapSeen = useRoomView((s) => s.view?.trapSeen ?? EMPTY_LOG);
  const log = useMemo(() => (trapLog.length + trapSeen.length === 0 ? mainLog : mergeLog(mergeLog(trapLog, trapSeen), mainLog)), [mainLog, trapLog, trapSeen]);
  const viewNames = useLogNames();
  const traps = useRoomView((s) => s.view?.traps);
  const known = useOwnNames();
  const names = useMemo<LogNames>(() => ({ ...viewNames, traps: traps ?? {}, known }), [viewNames, traps, known]);
  const me = you?.memberId ?? "";
  const loaded = useRoomView((s) => s.view != null);

  const [chatOnly, setChatOnly] = useState(false);
  const [exporting, setExporting] = useState(false);
  // The file comes from the server by this device's own grant, which in "view as a player" is the DM's.
  const preview = usePreview();
  const dm = you?.role === "dm";
  // In "view as a player" the pages are that player's, as the preview's socket gives the rest (docs/design/design-v1-per-player-vision.md 7.4).
  const viewer = { sceneId: dm && !preview ? sceneId : null, previewOf: preview?.memberId ?? null };
  // Whose window it is. A page for any other room, viewer, projecting scene or preview, or from a server of another version, never lands in it.
  const key = historyKey({ roomId, memberId: me, role: you?.role ?? "", sceneId, previewOf: viewer.previewOf, blackout, serverVersion });
  const asked = useRef({ roomId, viewer });
  asked.current = { roomId, viewer };

  const listRef = useRef<HTMLOListElement>(null);
  const atEnd = useRef(true);
  const sentRef = useRef(false);
  // The rows in the reader's view, and the page they were taken among: the first still drawn is put back only once
  // that page has changed, since a commit that only drew new live lines can come between.
  const anchor = useRef<{ seen: RowPlace[]; rows: HistoryState["rows"] } | null>(null);
  const composerRef = useRef<HTMLInputElement>(null);
  const winRef = useRef<HistoryWindow | null>(null);
  const [win] = useState(
    () =>
      new HistoryWindow({
        key,
        fetch: (ask, signal) => logPage(asked.current.roomId, ask, asked.current.viewer, { signal }),
        // The rows in the reader's view stay where they are while rows go in or out around them.
        // New live lines leave a reader at the end, or one who just sent, to follow them to the bottom instead.
        beforeMove: (why) => {
          if (why === "live" && (atEnd.current || sentRef.current)) return;
          const seen = visibleRows(listRef.current);
          const rows = winRef.current?.state.rows;
          anchor.current = seen.length > 0 && rows ? { seen, rows } : null;
        },
      }),
  );
  winRef.current = win;
  useEffect(() => () => win.dispose(), [win]);
  const [subscribe, snapshot] = useMemo(() => [(listener: () => void) => win.subscribe(listener), () => win.state] as const, [win]);
  const history = useSyncExternalStore(subscribe, snapshot, snapshot);
  useLayoutEffect(() => win.sync(key, mainLog, log.length), [win, key, mainLog, log.length]);
  // A window kept for another viewer is never drawn, even for the one render before sync starts it over.
  const mine = history.key === key;
  const apart = mine && history.mode === "history";
  const held = mine ? history.rows : EMPTY_LOG;
  // The live log's edits as they come, and the ones it has dropped since.
  const heldEdits = mine ? history.edits : EMPTY_LOG;

  // Cached revert records may outlive retention. Check the live undo ids,
  // and include loaded take-backs even when they are outside the live tail.
  const allEntries = useMemo(() => (apart ? withLiveEdits(held, mergeLog(heldEdits, log)) : held.length > 0 ? mergeLog(held, log) : log), [apart, held, heldEdits, log]);
  const undoable = (entry: LogEntry): boolean => canUndoLogLine(names, allEntries, entry, retainedIds, confirmedSeq);

  const seams = mine ? history.seams : undefined;
  const folded = useMemo(() => foldEdits(chatOnly ? allEntries.filter((e) => e.kind !== "event") : displayLog(allEntries), seams), [allEntries, chatOnly, seams]);
  const entries = useMemo(() => secretRuns(folded.lines, folded.seams), [folded]);

  // Edit comes to a message as its time starts and leaves it as that is up, with nothing else to draw the list anew.
  const slot = useScoped(chatComposerSlot);
  const open = useStore(slot, (s) => (s.composer.writer === me ? (openEdit(s.composer)?.message.id ?? null) : null));
  // The message whose words are in the field. Under a reply its edit waits, and the lines are the reply's to read.
  const inField = useStore(slot, (s) => {
    const top = s.composer.writer === me ? topLayer(s.composer) : null;
    return top?.kind === "edit" ? top.message.id : null;
  });
  const serverOffset = useRoomView((s) => s.serverOffset);
  const [, setTick] = useState(0);
  const now = serverNow({ serverOffset });
  const edits: EditContext = { me, log: mainLog, confirmed: confirmedSeq, now, preview: preview !== null, open };
  const turn = editTurn(mainLog, edits);
  const turnsAt = turn === null ? null : Math.ceil(now + turn);
  useEffect(() => {
    if (turnsAt === null) return;
    return atTime(turnsAt, () => serverNow({ serverOffset }), () => setTick((n) => n + 1));
  }, [turnsAt, serverOffset]);
  const buttons = buttonNames(folded, (message) => canEdit(message, edits), time, (id) => personName(names.members, id));

  /*
   * A pane can be so short that the composer, stuck to its foot, covers
   * every line: a phone held sideways at a large interface size, or a small
   * one with a notice over the log. There the composer scrolls with the
   * lines, and the log's end has the newest line at the pane's top with the
   * composer under it. A reader who went on to the composer, to write, stays
   * at it, and so does one who has just sent: Message and Send stood whole
   * there, and cut in half they look broken. With no line yet, the end is
   * wherever the pane stands.
   */
  const [short, setShort] = useState(false);
  const [roomForWaiting, setRoomForWaiting] = useState(false);
  const shortRef = useRef(short);
  const atComposer = useRef(false);
  // Whether the focus in the composer means somebody writes there. A phone's Back hides the keyboard and leaves the focus, so a drag or a wheel in the pane ends it, as sending does, until the field is focused, tapped or typed in again (as lib/keyboardInset.ts useFieldInView).
  const atField = useRef(false);
  // Whether a send was the last thing done here. Over the on-screen keyboard the message that went shows, since typing on brings the field back. Without one the field stays.
  const sent = useRef(false);
  const staysAtField = () => sent.current && keyboardViewNow() === null;
  const underEdit = useRef(false);
  underEdit.current = inField !== null;
  const editedRow = useRef((): HTMLElement | null => null);
  // Where the composer scrolls there is no room for both, and the field, which holds the message's words, is the one in view.
  editedRow.current = () => (inField === null || shortRef.current ? null : rowOf(listRef.current, folded.into.get(inField) ?? inField));
  // Whether the reader has the message being edited in view, or has scrolled on past it to read what came since.
  const seesEdited = useRef(false);
  // Where the pane stopped for that message, or for a whisper the reader asked for, short of the log's end, and how far down it the message stands (roomOver). A reader still there follows the end again once the edit is over and a new row comes.
  const stopped = useRef<{ at: number; id: string; over: number } | null>(null);
  // Whispers to this member that no notice told of (features/log/waiting.ts), and which of them a look at the pane found out of view.
  const waitsSlot = useScoped(waitingWhispersSlot);
  const waits = useStore(waitsSlot);
  const waiting = useMemo(() => waitingFor(mainLog, waits, me), [mainLog, waits, me]);
  const [out, setOut] = useState<OutOfView>(ALL_SEEN);
  const inSight = useChatInSight(listRef, props.shown);
  /** Marks what came into view as seen, and returns whether any still waits. */
  const look = useRef((): boolean => false);
  look.current = () => {
    const el = scrollParent(listRef.current);
    // What nobody can see is neither read nor out of view, and is not said where nobody hears it.
    if (!el || !inSight || el.clientHeight === 0 || (waiting.length === 0 && out === ALL_SEEN)) return waiting.length > 0;
    const pane = el.getBoundingClientRect();
    const zoom = effectiveZoom(el, pane.width);
    const bottom = bottomOf(el);
    // What the list can show of its last line, which has a gap to the composer.
    const fits = (Math.max((bottom - pane.top) / zoom, WAITING_ROOM) - LIST_GAP) * zoom;
    const seen = new Set<string>();
    let up: boolean | null = null;
    for (const { id } of waiting) {
      const row = rowOf(listRef.current, id);
      const box = row?.getBoundingClientRect();
      const words = row?.querySelector("[data-message-words]")?.getBoundingClientRect();
      // Seen by its beginning, down to the first line of its words, and in a low list by as much of that as fits. 2 px are rounding.
      if (box && words && box.top > pane.top - 2 && bottom - box.top > Math.min(words.top + WORDS_LINE * zoom - box.top, fits) - 2) seen.add(id);
      else up ??= box !== undefined && box.top < pane.top;
    }
    const left = waiting.filter((e) => !seen.has(e.id));
    const next = outOfView(out, left, up ?? false, names.members);
    if (next !== out) setOut(next);
    whispersSeen(waitsSlot, seen);
    return left.length > 0;
  };
  const stopAt = (el: HTMLElement, row: HTMLElement) => {
    stopped.current = { at: el.scrollTop, id: row.getAttribute("data-log-id")!, over: roomOver(el, row) };
  };
  const lastRow = useRef<string | null>(null);
  const toEnd = (el: HTMLElement) => {
    const newest = listRef.current?.lastElementChild as HTMLElement | null | undefined;
    if (shortRef.current && !atComposer.current) {
      stopped.current = null;
      if (newest) startInScrollBox(newest, LINE_TOP);
      return;
    }
    const edited = seesEdited.current ? editedRow.current() : null;
    el.scrollTop = el.scrollHeight;
    // New lines push the message being edited up as far as the pane's top, and no further.
    const past = edited ? -roomOver(el, edited) : 0;
    if (past > 0) el.scrollTop -= past / effectiveZoom(el, el.getBoundingClientRect().width);
    stopped.current = null;
    if (edited && past > 0) stopAt(el, edited);
    // Between a keyboard and a notice there can be less room than the field and what stands under it: then the field shows from its top.
    const over = shortRef.current && composerRef.current ? pastTop(el, composerRef.current) : 0;
    if (over > 0) el.scrollTop -= over;
  };
  /** Where the lines in view end on the screen: at the composer, or with the pane where that has scrolled out of it. */
  const bottomOf = (el: HTMLElement): number => {
    const pane = el.getBoundingClientRect();
    const end = pane.top + el.clientHeight * effectiveZoom(el, pane.width);
    const foot = composerRef.current?.closest("form");
    return foot ? Math.min(end, foot.getBoundingClientRect().top) : end;
  };
  /** Where the reader is: at the log's end or not, and past its newest line, at a composer that scrolls. */
  const read = (el: HTMLElement) => {
    const newest = listRef.current?.lastElementChild;
    const edited = editedRow.current();
    // 2 px are rounding, here and below.
    seesEdited.current = edited !== null && roomOver(el, edited) > -2 && edited.getBoundingClientRect().top < bottomOf(el);
    // Whoever leaves it reads on, by the scrollbar too, which leaves the focus in the field.
    if (edited !== null && !seesEdited.current) atField.current = false;
    if (stopped.current !== null && Math.abs(el.scrollTop - stopped.current.at) < 2) return;
    stopped.current = null;
    const past = !shortRef.current ? null : newest ? pastTop(el, newest) : 0;
    const left = el.scrollHeight - el.scrollTop - el.clientHeight;
    atEnd.current = past === null ? left < NEAR_END : past > -NEAR_END;
    // Nearer the composer, all the way down, than the newest line's place. 2 px are rounding.
    atComposer.current = past !== null && past > Math.max(2, left);
  };

  // Stay at the bottom while the reader is there, and always after sending.
  // The scroll container is the sheet or side panel around this panel, and
  // the composer is sticky at its bottom, so "the end" means scrolled all
  // the way down, never an element scrolled into view under the composer.
  useEffect(() => {
    const el = scrollParent(listRef.current);
    const foot = composerRef.current?.closest("form");
    if (!el || !foot) return;
    const taken = () => {
      atField.current = true;
      sent.current = false;
    };
    // A sent message showed itself, and whoever goes on typing sees the field again.
    const typed = () => {
      taken();
      if (!shortRef.current || !atEnd.current || atComposer.current) return;
      atComposer.current = true;
      toEnd(el);
    };
    const dragged = () => {
      atField.current = false;
      sent.current = false;
    };
    atField.current = foot.contains(document.activeElement);
    let height = 0;
    let footHeight = 0;
    // The body gets shorter under a notice, a header's second row or the keyboard, and the composer taller with a reply. Neither scrolls anything, so the newest line would slip under the composer.
    const resized = () => {
      // Hidden with its sheet, the pane has no height to go by.
      if (el.clientHeight === 0) return;
      const grew = el.clientHeight > height;
      const sawEdited = seesEdited.current;
      const wasShort = shortRef.current;
      // Without the way to a whisper, which has to find room and never makes the composer scroll.
      const room = el.clientHeight - foot.offsetHeight + (foot.querySelector("[data-waiting]") ? WAITING_LINE : 0);
      const next = room < (underEdit.current ? EDITING_ROOM : LINE_ROOM);
      setRoomForWaiting(room >= WAITING_LINE + WAITING_ROOM);
      // Under the keyboard, which comes up for the field, and in a panel opened for a reply, the field stays in view. Just made short, as by a phone's turn, the pane has its newest line in view.
      const writing = (atField.current && foot.contains(document.activeElement)) || (height !== 0 && next === wasShort && atComposer.current) || staysAtField();
      height = el.clientHeight;
      footHeight = foot.offsetHeight;
      shortRef.current = next;
      setShort(next);
      // A pane that grows can reach the log's end with a reader who was further up, by a scroll of the browser's own or by none, as one can whose lines get shorter by a turn. One that only shrinks brings nobody there, though the top of a long newest line may stand near its own.
      const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 2;
      if (!atEnd.current && (grew || bottom)) read(el);
      atComposer.current = writing;
      // The composer gets shorter as an edit ends, which leaves its message where the reader has it. Not under a composer that scrolls and is written in, nor in a pane just made short.
      const kept = stopped.current !== null && (!next || (wasShort && !writing));
      if (atEnd.current && !kept) toEnd(el);
      // The keyboard coming up for an edit, or its line over the field, would otherwise cover the very message. A reader who has moved on to other lines stays with those, unless they write.
      if (sawEdited || writing) showEdited.current();
      // Where the composer sticks or lets go, it does so with the next draw, which looks for itself.
      if (next === wasShort) look.current();
    };
    const onScroll = () => {
      if (el.clientHeight === 0) return;
      // Told after the body changed its height, of a scroll from before: no reader left the end by it.
      if (height !== 0 && el.clientHeight !== height) return resized();
      // Nor by one to the end from before the composer grew over it, as with the way to a whisper longer than the list.
      if (atEnd.current && stopped.current === null && foot.offsetHeight > footHeight) return resized();
      read(el);
      look.current();
    };
    resized();
    // Drawn within the same frame, so the composer never shows over the lines first.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => flushSync(resized));
    observer?.observe(el);
    observer?.observe(foot);
    el.addEventListener("scroll", onScroll, { passive: true });
    for (const type of ["focusin", "click"]) foot.addEventListener(type, taken);
    foot.addEventListener("input", typed);
    for (const type of ["touchmove", "wheel"]) el.addEventListener(type, dragged, { passive: true });
    return () => {
      observer?.disconnect();
      el.removeEventListener("scroll", onScroll);
      for (const type of ["focusin", "click"]) foot.removeEventListener(type, taken);
      foot.removeEventListener("input", typed);
      for (const type of ["touchmove", "wheel"]) el.removeEventListener(type, dragged);
    };
  }, []);
  useLayoutEffect(() => {
    const kept = anchor.current;
    const el = scrollParent(listRef.current);
    const last = listRef.current?.lastElementChild?.getAttribute("data-log-id") ?? null;
    const noNewRow = last === lastRow.current;
    lastRow.current = last;
    if (kept) {
      // The rows have not moved yet: a commit of new live lines came first.
      if (kept.rows === history.rows) return;
      // Rows went in or out around the reader: hold their place instead of jumping.
      anchor.current = null;
      // A row may have gone into another: an edit into its message, once that is loaded. That one may stand a page up, so any other row the reader sees is held before it.
      const still = kept.seen.find((place) => rowOf(listRef.current, place.id)) ?? { ...kept.seen[0]!, id: folded.into.get(kept.seen[0]!.id) ?? "" };
      const row = rowOf(listRef.current, still.id);
      if (el && row) {
        // Measured on the screen, which the interface size makes larger than what scrolls.
        el.scrollTop += (row.getBoundingClientRect().top - still.top) / effectiveZoom(el);
        // The rows may have made the body taller too, which would otherwise pull a reader who had been at the end down again.
        read(el);
        // A send the held place outranked never scrolls the reader down at a later line.
        sentRef.current = false;
        return;
      }
    }
    // A Save's answer ends the edit and brings its line in one draw. An edit is no new row to follow, so the message stays where the reader has it. In a full log the line pushes the oldest row out, so it is the row that is held and not the scroll.
    const writing = atField.current && (composerRef.current?.closest("form")?.contains(document.activeElement) ?? false);
    const stop = noNewRow && !sentRef.current && !(shortRef.current && writing) ? stopped.current : null;
    const held = stop ? rowOf(listRef.current, stop.id) : null;
    if (el && stop && held) {
      el.scrollTop += (roomOver(el, held) - stop.over) / effectiveZoom(el, el.getBoundingClientRect().width);
      stopped.current = { ...stop, at: el.scrollTop };
      return;
    }
    // Somebody who writes stays at the composer, whatever the last scroll told, and who has sent sees the message go in, over the composer where that scrolls.
    if (writing || sentRef.current) atComposer.current = writing || staysAtField();
    if (el && (atEnd.current || sentRef.current)) toEnd(el);
    sentRef.current = false;
  }, [entries, folded, history.rows]);

  /** Scrolls the least that shows a whole row, or a taller one from its top, over the composer, which sticks to the foot of what scrolls unless that is too short. */
  const showRow = (row: HTMLElement | null) => {
    const el = scrollParent(listRef.current);
    const foot = composerRef.current?.closest("form");
    if (!el || !row || !foot) return;
    const box = row.getBoundingClientRect();
    const pane = el.getBoundingClientRect();
    const under = box.bottom + EDITED_ROOM - (shortRef.current ? pane.bottom : foot.getBoundingClientRect().top);
    const by = Math.min(Math.max(under, 0), roomOver(el, row));
    if (by === 0) return;
    // Measured on the screen, which the interface size makes larger than what scrolls.
    el.scrollTop += by / effectiveZoom(el, pane.width);
    read(el);
  };
  /** Shows the row of an edit that begins or ends. It moves a reader who was at the end, and who has not left it by that. */
  const showForEdit = (row: HTMLElement | null) => {
    const el = scrollParent(listRef.current);
    if (!el || !row) return;
    const following = atEnd.current;
    showRow(row);
    if (!following || atEnd.current) return;
    atEnd.current = true;
    stopAt(el, row);
  };
  const showEdited = useRef(() => {});
  showEdited.current = () => {
    const row = editedRow.current();
    if (!row) return;
    showForEdit(row);
    seesEdited.current = true;
  };
  useLayoutEffect(() => showEdited.current(), [inField]);
  // The whisper the reader asked for. The live log it is in may have to be drawn first.
  const wanted = useRef<string | null>(null);
  const showWanted = () => {
    const row = wanted.current === null ? null : rowOf(listRef.current, wanted.current);
    const el = scrollParent(listRef.current);
    if (!row || !el) return;
    wanted.current = null;
    startInScrollBox(row, LINE_TOP);
    read(el);
    // With no other to go to, the way here goes, and the log's end is as much nearer. A whisper a little longer than the list has its beginning in view, which that end would push out.
    const left = el.scrollHeight - el.scrollTop - el.clientHeight - (look.current() ? 0 : WAITING_LINE);
    atEnd.current = left < NEAR_END;
    if (atEnd.current && left > 2) stopAt(el, row);
    const reply = row.querySelector<HTMLElement>("[data-reply]");
    if (reply) reply.focus({ preventScroll: true });
    else leaveField(listRef.current);
  };
  useLayoutEffect(showWanted, [entries]);
  const away = waiting.filter((e) => out.ids.includes(e.id));
  const toWaiting = () => {
    wanted.current = out.ids[0] ?? null;
    if (apart) win.latest();
    else showWanted();
  };

  // An edit that ends on screen puts focus on its message's row, and never in the field, which may hold a message to everyone again. Focus that has moved on elsewhere stays there.
  const endedEdit = useStore(slot, (s) => s.endedEdit);
  const [saved, setSaved] = useState(false);
  if (open !== null && saved) setSaved(false);
  useLayoutEffect(() => {
    if (endedEdit === null) return;
    slot.setState({ endedEdit: null });
    setSaved(endedEdit.saved);
    const home = fieldHome(listRef.current);
    const at = document.activeElement;
    if (at !== null && at !== document.body && at !== home && !composerRef.current?.closest("form")?.contains(at)) return;
    const row = rowOf(listRef.current, folded.into.get(endedEdit.id) ?? endedEdit.id);
    const button = row?.querySelector<HTMLElement>("[data-edit]") ?? row?.querySelector<HTMLElement>("[data-edited]");
    if (button) button.focus({ preventScroll: true });
    else leaveField(listRef.current);
    // Where the composer scrolls, the reader was at the field, with the row out of view.
    if (shortRef.current) showForEdit(row ?? null);
  }, [endedEdit, slot, folded]);

  // After all that moves the reader for these lines: a whisper that came into view with them never shows as waiting, and one that was only scrolled past on the way does.
  useLayoutEffect(() => void look.current(), [waiting, entries, inSight, short]);

  // A hidden sheet or pane keeps the panel mounted, so the reader's place would outlast it. Shown again, it is at the newest line, as each opening is (features/panels.ts opensAtEnd). After the sheet's own effects, since a closed one has no box to scroll.
  const { shown } = props;
  const wasHidden = useRef(!shown);
  useEffect(() => {
    if (!shown) {
      wasHidden.current = true;
      return;
    }
    if (!wasHidden.current) return;
    wasHidden.current = false;
    if (win.state.mode === "history") win.latest();
    atEnd.current = true;
    // Opened for a reply, whose field took the focus already, it is at that field.
    atComposer.current = composerRef.current?.closest("form")?.contains(document.activeElement) ?? false;
    const el = scrollParent(listRef.current);
    if (el) toEnd(el);
  }, [shown, win]);

  // A button that has nothing left to do goes, and the focus it held moves to what took its place.
  const navigated = useRef<"older" | "newer" | null>(null);
  const startRef = useRef<HTMLParagraphElement>(null);
  const latestRef = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const lost = document.activeElement === null || document.activeElement === document.body;
    if (!lost) return;
    if (navigated.current === "older" && (history.start || history.unavailable)) startRef.current?.focus();
    if (navigated.current === "newer" && history.end) latestRef.current?.focus();
  }, [history.start, history.unavailable, history.end]);

  const backToLatest = () => {
    navigated.current = null;
    win.latest();
    sentRef.current = true;
    composerRef.current?.focus({ preventScroll: true });
    // The focus goes there for the button that leaves, and the reader to the newest line.
    atField.current = false;
  };

  return (
    // A flex column, whose children are no wider than the sheet. An auto grid column grows to its widest unbreakable
    // child, here the composer's select and its field beside Send, and on a narrow phone at a large interface size it
    // pushed Send, Export and the times past the screen's edge. As tall as its pane, so the composer stands at the
    // foot under a short log too.
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100%", gap: LIST_GAP, fontSize: theme.font.body14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), flexWrap: "wrap" }}>
        {loaded ? (
          <Older
            state={history}
            startRef={startRef}
            onLoad={() => {
              navigated.current = "older";
              win.older();
            }}
          />
        ) : null}
        <div style={{ flex: 1 }} />
        {/* One part of the row, so on a phone it goes to the next line whole and leaves neither alone there. */}
        <Line>
          <Act icon="download" why={preview ? NO_EXPORT : undefined} title={preview ? NO_EXPORT : "Save the log as a Markdown file."} onClick={() => setExporting(true)}>
            Export…
          </Act>
          <TurnOnInBar search="log.chat-only" on={chatOnly} onChange={setChatOnly}>
            Messages only
          </TurnOnInBar>
        </Line>
      </div>
      {entries.length === 0 ? <Empty>No messages yet. Messages, whispers and the log of what happens at the table show here.</Empty> : null}
      <ol ref={listRef} aria-label={apart ? "Log history" : "Log"} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(2) }}>
        {entries.map(({ entry, times }) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            times={times}
            names={names}
            me={me}
            dm={dm}
            canUndo={dm && undoable(entry)}
            canReply={preview === null}
            mark={folded.edited.get(entry.id) ?? null}
            buttons={buttons.get(entry.id)}
            edited={entry.id === open}
            onOpened={showRow}
            onEdit={() => compose(slot, me, (s) => editing(s, mainLog.find((e) => e.id === entry.id) ?? entry, mainLog), true)}
          />
        ))}
      </ol>
      {apart ? (
        <Newer
          state={history}
          latestRef={latestRef}
          onNewer={() => {
            navigated.current = "newer";
            win.newer();
          }}
          onLatest={backToLatest}
        />
      ) : null}
      {/* What a page did, said once it lands, never how many lines it held. */}
      <span role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
        {history.said}
      </span>
      <span role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
        {away.length > 0 ? out.said : ""}
      </span>
      {exporting ? <ExportLog onClose={() => setExporting(false)} /> : null}
      <Composer
        names={names}
        me={me}
        saved={saved}
        shown={shown}
        waiting={away.length > 0 && roomForWaiting ? <WaitingLine waiting={away} up={out.up} members={names.members} onShow={toWaiting} /> : null}
        inputRef={composerRef}
        scrolls={short}
        onSend={() => {
          sentRef.current = true;
          atField.current = false;
          sent.current = true;
          // A message goes to the live log, so the reader goes there with it.
          if (apart) win.latest();
        }}
      />
    </div>
  );
}

/** A row by its line's id, and where its top is on screen. */
type RowPlace = { id: string; top: number };

/** The rows in view of the list's scroll container, from the top. Where they stand is on the screen, which the interface size makes larger than the container's own height. */
function visibleRows(list: HTMLOListElement | null): RowPlace[] {
  const el = scrollParent(list);
  if (!list || !el) return [];
  const { top, width } = el.getBoundingClientRect();
  const bottom = top + el.clientHeight * effectiveZoom(el, width);
  const seen: RowPlace[] = [];
  for (const row of list.children) {
    const box = row.getBoundingClientRect();
    if (box.top >= bottom) break;
    const id = (row as HTMLElement).dataset.logId;
    if (id !== undefined && box.bottom > top) seen.push({ id, top: box.top });
  }
  return seen;
}

function rowOf(list: HTMLOListElement | null, id: string): HTMLElement | null {
  return list?.querySelector<HTMLElement>(`[data-log-id="${CSS.escape(id)}"]`) ?? null;
}

const muted: CSSProperties = { margin: 0, color: theme.color.textMuted, fontSize: theme.font.small, lineHeight: theme.leading.body };

function Failed(props: { state: HistoryState; dir: "older" | "newer" }) {
  const failed = props.state.failed;
  if (failed?.dir !== props.dir) return null;
  return (
    <span role="alert" style={{ color: theme.color.dangerText, fontSize: theme.font.small }}>
      {pageErrorText(failed.dir, failed.error)}
    </span>
  );
}

function Older(props: { state: HistoryState; startRef: Ref<HTMLParagraphElement>; onLoad(): void }) {
  const { state } = props;
  if (state.start) {
    return (
      <p ref={props.startRef} tabIndex={-1} style={muted}>
        This is the start of the log.
      </p>
    );
  }
  if (state.unavailable) {
    return (
      <p ref={props.startRef} tabIndex={-1} style={muted}>
        Older messages are not available on this server yet.
      </p>
    );
  }
  return (
    <>
      <Act onClick={props.onLoad} busy={state.loading === "older"} busyWords="Loading" disabled={state.loading === "newer"}>
        Show older
      </Act>
      <Failed state={state} dir="older" />
    </>
  );
}

/** Under a window apart from the live log: the next newer page, and the way back to the live log. */
function Newer(props: { state: HistoryState; latestRef: Ref<HTMLButtonElement>; onNewer(): void; onLatest(): void }) {
  const { state } = props;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), flexWrap: "wrap" }}>
      <Acts>
        {!state.end ? (
          <Act onClick={props.onNewer} busy={state.loading === "newer"} busyWords="Loading" disabled={state.loading === "older"}>
            Show newer
          </Act>
        ) : null}
        <Act ref={props.latestRef} icon="arrowDown" onClick={props.onLatest}>
          Back to latest
        </Act>
      </Acts>
      <Failed state={state} dir="newer" />
    </div>
  );
}

function time(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

type EntryRowProps = LogRow & {
  names: LogNames;
  me: string;
  dm: boolean;
  canUndo: boolean;
  canReply: boolean;
  /** What an edited message says beside its newest words, or null for any other line. */
  mark: EditedMark | null;
  /** What its Edit and Edited are called, each only where the row has it. */
  buttons: RowButtons | undefined;
  /** Whether it is the message being edited now. */
  edited: boolean;
  onEdit(): void;
  /** Its earlier words have just come up under it. */
  onOpened(row: HTMLElement | null): void;
};

function EntryRow(props: EntryRowProps) {
  const { entry, names, me, mark, buttons } = props;
  const scheme = useScheme();
  const [earlier, setEarlier] = useState(false);
  const earlierId = useId();
  const rowRef = useRef<HTMLLIElement>(null);
  const { onOpened } = props;
  const opened = useRef(onOpened);
  opened.current = onOpened;
  useLayoutEffect(() => {
    if (earlier) opened.current(rowRef.current);
  }, [earlier]);
  if (entry.kind === "event") {
    if (!entry.data) return null;
    return (
      <li data-log-id={entry.id} style={{ display: "flex", alignItems: "center", gap: theme.space(2), color: theme.color.textMuted, fontSize: theme.font.small, lineHeight: theme.leading.body }}>
        {/* A name with no break in it, such as an 80-letter one, wraps anywhere rather than run past a narrow panel, as a chat line does. A line of several rolls puts each on its own line. */}
        <span style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere", whiteSpace: "pre-line" }}>{props.times > 1 && entry.data.type === "dice" ? secretRunText(personName(names.members, entry.data.by), props.times) : describeEvent(entry.data, names, props.dm)}</span>
        {/* The DM takes an HP change back from the log (features section 10). */}
        {props.canUndo ? <TakeBack logId={entry.id} /> : null}
        <time dateTime={entry.at} style={{ flex: "none", fontVariantNumeric: "tabular-nums" }}>
          {time(entry.at)}
        </time>
      </li>
    );
  }
  const whisper = entry.kind === "whisper";
  const from = entry.from !== undefined ? names.members[entry.from] : undefined;
  // The server sends a whisper to nobody but its sender and those it is for, so one from someone else is to this member.
  const reply = props.canReply && whisper && from !== undefined && from.id !== me;
  const alone = mark?.alone ?? false;
  const editedName = mark ? buttons?.edited : undefined;
  const { style: quiet, ...quietMarks } = wear("actQuiet");
  return (
    <li
      ref={rowRef}
      data-log-id={entry.id}
      style={{
        display: "grid",
        gap: theme.space(0.5),
        lineHeight: theme.leading.body,
        ...(props.edited ? { outline: `${EDITED_LINE}px solid ${theme.color.accent}`, outlineOffset: EDITED_OUT, borderRadius: theme.radius.sm } : {}),
        ...(whisper ? { borderLeft: `${theme.line.stripe}px solid ${theme.color.accentSoft}`, paddingLeft: theme.space(2) } : {}),
      }}
    >
      {whisper ? (
        <span style={{ fontSize: theme.font.small, color: theme.color.accentSoft, fontStyle: "italic" }}>
          {whisperHeading(entry, names.members, me)}
          {alone ? ", edit of an earlier whisper" : null}
        </span>
      ) : alone ? (
        <span style={{ fontSize: theme.font.small, color: theme.color.textMuted, fontStyle: "italic" }}>Edit of an earlier message</span>
      ) : null}
      {/* At a large size of text the buttons go under the name, all of them together: one alone would stand under Edited, and its reach would take presses meant for Edited. */}
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: theme.space(2) }}>
        <span style={{ minWidth: 0, display: "flex", alignItems: "baseline", gap: theme.space(2), overflowWrap: "anywhere" }}>
          <strong style={{ color: memberInk(from?.color, scheme) }}>{personName(names.members, entry.from)}</strong>
          <time dateTime={entry.at} style={{ flex: "none", color: theme.color.textMuted, fontSize: theme.font.small, fontVariantNumeric: "tabular-nums" }}>
            {time(entry.at)}
          </time>
        </span>
        {editedName || reply || buttons?.edit ? (
          <div style={{ flex: "1 0 auto", display: "flex", alignItems: "center", gap: theme.space(2) }}>
            {editedName ? (
              <button type="button" {...quietMarks} aria-label={editedName} aria-expanded={earlier} aria-controls={earlier ? earlierId : undefined} data-edited="" onClick={() => setEarlier((on) => !on)} style={{ ...quiet, ...ROW_ACT, display: "inline-flex", alignItems: "center", gap: theme.space(1), paddingInline: 0, color: theme.color.textMuted, fontSize: theme.font.small }}>
                Edited
                <Icon name={earlier ? "chevronUp" : "chevronDown"} size="sm" />
              </button>
            ) : null}
            {reply ? <ReplyTo memberId={from.id} name={personName(names.members, from.id)} me={me} /> : null}
            {buttons?.edit ? (
              <div style={ROW_END}>
                <Line>
                  <Act quiet icon="edit" aria-label={buttons.edit} data-edit="" onClick={props.onEdit}>
                    Edit
                  </Act>
                </Line>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <span data-message-words="" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
        {entry.text}
      </span>
      {mark && earlier ? (
        <ul id={earlierId} aria-label="Earlier words" style={{ listStyle: "none", margin: 0, padding: `${theme.space(1)}px 0 0`, display: "grid", gap: theme.space(0.5), borderTop: `${theme.line.border}px solid ${theme.color.border}`, color: theme.color.textMuted, fontSize: theme.font.small }}>
          {mark.earlier.map((e) => (
            <li key={e.id} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {e.sent ? "Sent" : "Edited"} {time(e.at)}: {e.text}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** An act on a message's name line. Its 44 px reach over the lines above and below it, where there is nothing to press, so the line gets no taller. */
const ROW_ACT: CSSProperties = { flex: "none", marginBlock: -theme.space(3) };
/** One at the line's end: Reply or Edit, of which a message has one at most. */
const ROW_END: CSSProperties = { ...ROW_ACT, marginInlineStart: "auto" };

/**
 * Two controls here are drawn by hand. "Edited" stands in a line of small
 * text, where the box of an Open would be larger than what it is about, so
 * it wears a quiet act's look with the arrow of an Open. The way to a
 * waiting whisper must stay one line high, since the room it needs is known
 * before it is drawn (WAITING_LINE), and so cuts a long name.
 */
const WORDS_ALONE: CSSProperties = { display: "inline-flex", alignItems: "center", gap: theme.space(1), minWidth: theme.touch, minHeight: theme.touch, padding: 0, border: "none", borderRadius: theme.radius.sm, background: "transparent", color: theme.color.text, font: "inherit", textAlign: "start", cursor: "pointer" };

/**
 * Reply on a whisper to this member, as on its toast (useLogUnread.ts),
 * which never comes while Chat shows.
 */
function ReplyTo(props: { memberId: string; name: string; me: string }) {
  const { memberId, name, me } = props;
  const slot = useScoped(chatComposerSlot);
  return (
    <div style={ROW_END}>
      <Line>
        <Act quiet icon="reply" aria-label={`Reply to ${name}`} data-rvtt-action={`reply:${memberId}`} data-reply="" onClick={() => compose(slot, me, (s) => replying(s, memberId, name), true)}>
          Reply
        </Act>
      </Line>
    </div>
  );
}

/** The way to a whisper to this member that waits out of view (features/log/waiting.ts). A name too long for it is cut, and whole in what a screen reader hears. */
function WaitingLine(props: { waiting: readonly LogEntry[]; up: boolean; members: LogNames["members"]; onShow(): void }) {
  const { waiting, up, members } = props;
  return (
    <button type="button" aria-label={waitingPlace(waiting, members, up)} data-waiting="" onClick={props.onShow} style={{ ...WORDS_ALONE, justifySelf: "start", maxWidth: "100%", fontWeight: theme.weight.strong }}>
      <Icon name={up ? "arrowUp" : "arrowDown"} size="sm" />
      <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{waitingText(waiting, members)}</span>
    </button>
  );
}

/** The way out of an edit and its Save, under the field. */
function EditActions(props: { saving: boolean; ready: boolean; onCancel(): void }) {
  return (
    <ActionRow
      leave={
        <Leave aria-label="Cancel editing" onClick={props.onCancel}>
          Cancel
        </Leave>
      }
      main={
        <Main submit aria-label="Save edit" busy={props.saving} busyWords="Saving" disabled={!props.ready && !props.saving}>
          Save
        </Main>
      }
    />
  );
}

/** What an edit's line calls its message. */
function editWhat(edit: EditLayer): string {
  return edit.message.kind === "whisper" ? "whisper" : "message";
}

/**
 * What a line over the field says, and beside it the one button that acts on
 * it, where there is one. The next message's line can take its place with
 * the same button in it, so the line names whose it is (`of`) and the second
 * half of a double tap reaches nothing there (lib/doubleTap.ts).
 */
function FieldLine(props: { id?: string; of: ComposerLayer; text: string; alert: boolean; aside: string | null; children?: ReactNode }) {
  return (
    <div {...{ [SHOWS_ATTR]: layerKey(props.of) }} style={{ display: "flex", alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end", gap: theme.space(2) }}>
      <div id={props.id} style={{ flex: "1 1 180px", minWidth: 0, display: "grid", gap: theme.space(0.5), fontSize: theme.font.small, lineHeight: theme.leading.body, overflowWrap: "anywhere" }}>
        <span role={props.alert ? "alert" : undefined} style={{ color: props.alert ? theme.color.dangerText : theme.color.text }}>
          {props.text}
        </span>
        {props.aside ? <span style={{ color: theme.color.textMuted }}>{props.aside}</span> : null}
      </div>
      {props.children ? <Line>{props.children}</Line> : null}
    </div>
  );
}

/**
 * What is being written, at the panel's foot: the message with its "To", an
 * answer to one member's whisper over it, new words for a message sent
 * before, or words that did not arrive (features/log/composer.ts). Only
 * drawn here. The page keeps it, so the
 * panel's close loses nothing, and a swipe closes it whatever is typed
 * (features/panels.ts `keeps`).
 */
function Composer(props: { names: LogNames; me: string; shown: boolean; saved: boolean; /** The way to a whisper out of view, over all else here. */ waiting: ReactNode; inputRef: RefObject<HTMLInputElement | null>; /** Whether it scrolls with the lines, in a pane too short to stick to. */ scrolls: boolean; onSend(): void }) {
  const { me, shown, scrolls, inputRef } = props;
  const { members } = props.names;
  const slot = useScoped(chatComposerSlot);
  const room = useRoomStore();
  const actions = useRoomActions();
  const ui = useRoomUi();
  const written = useStore(slot, (s) => s.composer);
  const focusNext = useStore(slot, (s) => s.focusNext);
  const composer = useMemo(() => writtenBy(written, me), [written, me]);
  const layer = topLayer(composer);
  const key = layerKey(layer);
  const reply = layer.kind === "reply" ? layer : null;
  const returned = layer.kind === "returned" ? layer : null;
  const edit = layer.kind === "edit" ? layer : null;
  const addressee = layer.kind === "reply" || layer.kind === "edit" ? null : layer;
  const targets = useMemo(() => choices(layer, members, me), [layer, members, me]);
  const chosen = receiver(addressee ?? composer.message, members, me);
  const back = waiting(composer);
  const line = reply ? replyLine(reply, members) : null;
  const gone = line ? line.gone : chosen.gone;
  const aside = setAside(composer, members, me);
  const name = reply ? `Reply to ${replyName(reply, members)}` : edit ? `Edit your ${editWhat(edit)}` : null;
  const lineId = useId();
  const whyId = useId();
  const whisper = addressee !== null && (chosen.gone || chosen.target.kind !== "all");
  const online = useRoomView((s) => s.connection === "open");
  // The log as the server has it, which an edit must still find its message in.
  const confirmedLog = useRoomView((s) => (edit ? (s.confirmed ?? s.view)?.log : undefined) ?? EMPTY_LOG);
  const off = edit ? saveOff(edit, confirmedLog, online) : null;
  const why = edit === null ? null : off === "gone" ? EDIT_NO_LONGER : edit.said;
  const waitsForLine = edit !== null && off !== "gone" && !online;
  const ready = edit ? off === null : composerOp(composer, members, me) !== null && !gone;

  useLayoutEffect(() => {
    slot.setState({ shown });
    return () => slot.setState({ shown: false });
  }, [slot, shown]);

  // The field of one layer goes as another's comes up. Focus goes along only to one that reaches nobody else, so nothing typed next, and no Enter, does either.
  const drawn = useRef(layer);
  const passed = useRef(false);
  const along = useRef(false);
  if (layerKey(drawn.current) !== key) {
    passed.current = inputRef.current !== null && inputRef.current === document.activeElement;
    // An edit has a row to go to instead (LogPanel).
    along.current = goesOn(drawn.current, layer, members, me);
  }
  drawn.current = layer;
  useLayoutEffect(() => {
    const field = passed.current && !focusNext ? inputRef.current : null;
    passed.current = false;
    if (!field) return;
    if (!along.current) {
      leaveField(field);
      return;
    }
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }, [key, focusNext, inputRef]);

  // Asked for from outside, as Reply on a whisper's toast does, and taken once the field is on screen (features/outliner does the same for its search).
  useEffect(() => {
    if (!shown || !focusNext) return;
    slot.setState({ focusNext: false });
    const field = inputRef.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
    // Among the lines it may be out of view, where one that sticks to the foot never is.
    const pane = scrolls ? scrollParent(field) : null;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [shown, focusNext, key, slot, inputRef, scrolls]);

  // A second click of a double click on End reply would end the reply that came up in its place, and one on Send would send what had been set aside.
  const guard = usePressGuard([key]);
  const end = (focus: boolean) => compose(slot, me, (s) => ended(s, key), focus);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    const now = () => {
      const s = room.getState();
      const at = s.confirmed ?? s.view;
      return { me: s.you?.memberId ?? null, members: s.view?.members ?? {}, log: at?.log ?? EMPTY_LOG, seq: s.seq ?? 0, online: s.connection === "open" };
    };
    const host = {
      slot,
      now,
      dispatch: (op: ClientOp, opts: DispatchOptions) => actions.dispatch(op, opts),
      notify: (text: string, action?: ToastAction) => ui.notify(text, "error", undefined, action),
      openChat: (id: string) => ui.openPanel(id),
    };
    if (edit) return saveEdit(host, me);
    props.onSend();
    sendChat(host, me);
  };
  const cancel = () => edit && cancelEdit(slot, me, edit, actions.takeBack);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isComposing(e.nativeEvent) || e.defaultPrevented) return;
    // Held from the press that brought this field up, Enter would send what had only just come back into it.
    if (e.key === "Enter" && e.repeat) return e.preventDefault();
    if (e.key !== "Escape" || !(reply || edit)) return;
    e.preventDefault();
    e.stopPropagation();
    if (edit) return cancel();
    // To the panel's name and never into the field, which holds another message now, so nothing typed next lands in it.
    leaveField(e.currentTarget);
    end(false);
  };

  return (
    <form
      onSubmit={submit}
      style={{
        // Flush on the pane's foot, so no entry shows under it.
        ...stickyPaneFoot(theme.space(2), theme.color.surface),
        ...(scrolls ? { position: "static" } : null),
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr)",
        gap: theme.space(2),
        paddingTop: theme.space(2),
        borderTop: `${theme.line.border}px solid ${theme.color.border}`,
      }}
    >
      {props.waiting}
      <div {...guard} style={{ display: "contents" }}>
        {back[0] ? (
          <FieldLine of={back[0]} text={back[0].said} alert aside={back.length > 1 ? `${back.length - 1} more ${back.length === 2 ? "was" : "were"} not sent either.` : null}>
            <Act quiet icon="undo" aria-label={`Put back ${back[0].what}`} onClick={() => compose(slot, me, (s) => putBack(s, layerKey(back[0]!), members), true)}>
              Put back
            </Act>
          </FieldLine>
        ) : null}
        {reply && line ? (
          <FieldLine id={lineId} of={reply} text={line.text} alert={line.gone} aside={aside}>
            <Leave aria-label={`End reply to ${replyName(reply, members)}`} onClick={() => end(true)}>
              End reply
            </Leave>
          </FieldLine>
        ) : null}
        {returned ? (
          <FieldLine id={lineId} of={returned} text={returnedLine(returned, members, me)} alert aside={aside}>
            <Remove quiet about={layerKey(returned)} aria-label={`Discard ${returned.what}`} onRemove={() => end(true)}>
              Discard
            </Remove>
          </FieldLine>
        ) : null}
        {edit ? <FieldLine id={lineId} of={edit} text={`Editing your ${editWhat(edit)} from ${time(edit.message.at)}. It goes to the same people.`} alert={false} aside={aside} /> : null}
        {addressee === null ? null : (
          <ChooseLong aria-label="Send to" search="log.send-to" error={chosen.gone} value={chosen.gone ? "" : addressee.to} onChange={(e) => compose(slot, me, (s) => addressed(s, key, e.target.value, members))}>
            {chosen.gone ? (
              // A value of its own, so that picking the DM anew, once that is other people, is a change.
              <option value="" disabled>
                To: {chosen.label}
              </option>
            ) : null}
            {targets.map((t) => (
              <option key={targetKey(t.target)} value={targetKey(t.target)}>
                To: {t.label}
              </option>
            ))}
          </ChooseLong>
        )}
        {layer.kind === "message" && chosen.gone ? (
          <span role="alert" style={{ color: theme.color.dangerText, fontSize: theme.font.small }}>
            {chosen.why} Pick who to send it to.
          </span>
        ) : null}
        <div style={{ display: "flex", gap: theme.space(2) }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <TypeAlone
              // Each layer has a field of its own, so the browser's undo never brings the words of one into another.
              key={key}
              ref={inputRef}
              search="log.message"
              aria-label={name ?? (whisper ? "Whisper" : "Message")}
              aria-describedby={edit && (why || waitsForLine) ? `${lineId} ${whyId}` : addressee?.kind === "message" ? undefined : lineId}
              value={layer.text}
              readOnly={edit?.state === "saving"}
              maxLength={MAX_CHAT}
              enterKeyHint={edit ? "done" : "send"}
              placeholder={name ?? (whisper ? "Whisper" : "Message everyone")}
              onChange={(e) => compose(slot, me, (s) => typed(s, key, e.target.value))}
              onKeyDown={onKeyDown}
            />
          </div>
          {edit ? null : (
            <Main submit disabled={!ready}>
              Send
            </Main>
          )}
        </div>
        {edit && (why || waitsForLine) ? (
          <div id={whyId} style={{ display: "grid", gap: theme.space(0.5), fontSize: theme.font.small, lineHeight: theme.leading.body }}>
            {why ? (
              <span role="alert" style={{ color: theme.color.dangerText }}>
                {why}
              </span>
            ) : null}
            {waitsForLine ? <span style={{ color: theme.color.textMuted }}>{edit.state === "saving" ? "Your edit is saved once the connection is back." : "Editing needs a connection."}</span> : null}
          </div>
        ) : null}
        {edit ? <EditActions saving={edit.state === "saving"} ready={ready} onCancel={cancel} /> : null}
        {/* An edit's own words, since its end moves focus to a row that reads as any other. */}
        <span role="status" aria-live="polite" style={VISUALLY_HIDDEN}>
          {props.saved ? "Message edited." : ""}
        </span>
      </div>
    </form>
  );
}
