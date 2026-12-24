import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";
import { flushSync } from "react-dom";
import { useStore } from "zustand";
import type { LogEntry } from "#shared/model.ts";
import { describeEvent, displayLog, secretRunText } from "#shared/logText.ts";
import { MAX_CHAT } from "#shared/protocol.ts";
import { Button } from "../components/Button.tsx";
import { Checkbox } from "../components/Checkbox.tsx";
import { Empty } from "../components/Empty.tsx";
import { Input, Select } from "../components/Field.tsx";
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
import { addressed, chatComposerSlot, choices, compose, composerOp, ended, goesOn, layerKey, putBack, receiver, replying, replyLine, replyName, returnedLine, setAside, topLayer, typed, waiting, writtenBy } from "../features/log/composer.ts";
import { sendChat } from "../features/log/send.ts";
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
import { memberInk } from "../lib/accent.ts";
import { effectiveZoom } from "../features/device/layout.ts";
import { startInScrollBox } from "../lib/reveal.ts";
import { useScheme } from "../lib/scheme.ts";
import { isComposing } from "../lib/composing.ts";
import { leaveField } from "../lib/escape.ts";
import { theme } from "../lib/theme.ts";
import { useScoped } from "../state/scope.ts";
import { useRoomActions, useRoomStore, useRoomUi, useRoomView } from "../state/view.ts";

const EMPTY_LOG: LogEntry[] = [];
/** How far a quiet button's words stand in from its own edge, taken back so that they end where the lines do. */
const QUIET_INSET = theme.space(3) + theme.line.border;

/** The least height the composer leaves the lines while it sticks to the pane's foot: a chat line under its name, and the gap to the composer. */
const LINE_ROOM = 52;
/** How far under the pane's top the newest line stands at the log's end, in a pane too short for that. */
const LINE_TOP = theme.space(1);

const visuallyHidden: CSSProperties = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" };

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
  // The row at the top of the reader's view, and the rows it was taken among: it is put back only once
  // those rows have changed, since a commit that only drew new live lines can come between.
  const anchor = useRef<{ id: string; top: number; rows: HistoryState["rows"] } | null>(null);
  const composerRef = useRef<HTMLInputElement>(null);
  const winRef = useRef<HistoryWindow | null>(null);
  const [win] = useState(
    () =>
      new HistoryWindow({
        key,
        fetch: (ask, signal) => logPage(asked.current.roomId, ask, asked.current.viewer, { signal }),
        // The row at the top of the reader's view stays where it is while rows go in or out around it.
        // New live lines leave a reader at the end, or one who just sent, to follow them to the bottom instead.
        beforeMove: (why) => {
          if (why === "live" && (atEnd.current || sentRef.current)) return;
          const row = firstVisibleRow(listRef.current);
          const rows = winRef.current?.state.rows;
          anchor.current = row && rows ? { ...row, rows } : null;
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

  // Cached revert records may outlive retention. Check the live undo ids,
  // and include loaded take-backs even when they are outside the live tail.
  const allEntries = useMemo(() => (apart ? held : held.length > 0 ? mergeLog(held, log) : log), [apart, held, log]);
  const undoable = (entry: LogEntry): boolean => canUndoLogLine(names, allEntries, entry, retainedIds, confirmedSeq);

  const seams = mine ? history.seams : undefined;
  const entries = useMemo(() => {
    return secretRuns(chatOnly ? allEntries.filter((e) => e.kind !== "event") : displayLog(allEntries), seams);
  }, [allEntries, chatOnly, seams]);

  /*
   * A pane can be so short that the composer, stuck to its foot, covers
   * every line: a phone held sideways at a large interface size, or a small
   * one with a notice over the log. There the composer scrolls with the
   * lines, and the log's end has the newest line at the pane's top with the
   * composer under it. A reader who went on to the composer, to write, stays
   * at it. With no line yet, the end is wherever the pane stands.
   */
  const [short, setShort] = useState(false);
  const shortRef = useRef(short);
  const atComposer = useRef(false);
  // Whether the focus in the composer means somebody writes there. A phone's Back hides the keyboard and leaves the focus, so a drag or a wheel in the pane ends it, as sending does, until the field is focused, tapped or typed in again (as lib/keyboardInset.ts useFieldInView).
  const atField = useRef(false);
  const toEnd = (el: HTMLElement) => {
    const newest = listRef.current?.lastElementChild as HTMLElement | null | undefined;
    if (shortRef.current && !atComposer.current) {
      if (newest) startInScrollBox(newest, LINE_TOP);
      return;
    }
    el.scrollTop = el.scrollHeight;
    // Between a keyboard and a notice there can be less room than the field and what stands under it: then the field shows from its top.
    const over = shortRef.current && composerRef.current ? pastTop(el, composerRef.current) : 0;
    if (over > 0) el.scrollTop -= over;
  };
  /** Where the reader is: at the log's end or not, and past its newest line, at a composer that scrolls. */
  const read = (el: HTMLElement) => {
    const newest = listRef.current?.lastElementChild;
    const past = !shortRef.current ? null : newest ? pastTop(el, newest) : 0;
    const left = el.scrollHeight - el.scrollTop - el.clientHeight;
    atEnd.current = past === null ? left < 48 : past > -48;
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
    };
    // A sent message showed itself, and whoever goes on typing sees the field again.
    const typed = () => {
      atField.current = true;
      if (!shortRef.current || !atEnd.current || atComposer.current) return;
      atComposer.current = true;
      toEnd(el);
    };
    const dragged = () => {
      atField.current = false;
    };
    atField.current = foot.contains(document.activeElement);
    let height = 0;
    // The body gets shorter under a notice, a header's second row or the keyboard, and the composer taller with a reply. Neither scrolls anything, so the newest line would slip under the composer.
    const resized = () => {
      // Hidden with its sheet, the pane has no height to go by.
      if (el.clientHeight === 0) return;
      const grew = el.clientHeight > height;
      const next = el.clientHeight - foot.offsetHeight < LINE_ROOM;
      // Under the keyboard, which comes up for the field, and in a panel opened for a reply, the field stays in view. Just made short, as by a phone's turn, the pane has its newest line in view.
      const writing = (atField.current && foot.contains(document.activeElement)) || (height !== 0 && next === shortRef.current && atComposer.current);
      height = el.clientHeight;
      shortRef.current = next;
      setShort(next);
      // A pane that grows can reach the log's end with a reader who was further up, by a scroll of the browser's own or by none, as one can whose lines get shorter by a turn. One that only shrinks brings nobody there, though the top of a long newest line may stand near its own.
      const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 2;
      if (!atEnd.current && (grew || bottom)) read(el);
      atComposer.current = writing;
      if (atEnd.current) toEnd(el);
    };
    const onScroll = () => {
      if (el.clientHeight === 0) return;
      // Told after the body changed its height, of a scroll from before: no reader left the end by it.
      if (height !== 0 && el.clientHeight !== height) return resized();
      read(el);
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
    if (kept) {
      // The rows have not moved yet: a commit of new live lines came first.
      if (kept.rows === history.rows) return;
      // Rows went in or out around the reader: hold their place instead of jumping.
      anchor.current = null;
      const row = listRef.current?.querySelector(`[data-log-id="${CSS.escape(kept.id)}"]`);
      if (el && row) {
        el.scrollTop += row.getBoundingClientRect().top - kept.top;
        // The rows may have made the body taller too, which would otherwise pull a reader who had been at the end down again.
        read(el);
        // A send the held place outranked never scrolls the reader down at a later line.
        sentRef.current = false;
        return;
      }
    }
    // Somebody who writes stays at the composer, whatever the last scroll told, and who has sent sees the message go in.
    const writing = atField.current && (composerRef.current?.closest("form")?.contains(document.activeElement) ?? false);
    if (writing || sentRef.current) atComposer.current = writing;
    if (el && (atEnd.current || sentRef.current)) toEnd(el);
    sentRef.current = false;
  }, [entries, history.rows]);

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
    <div style={{ display: "flex", flexDirection: "column", minHeight: "100%", gap: theme.space(2), fontSize: theme.font.body14 }}>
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
        <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), flexWrap: "wrap" }}>
          <Button
            size="sm"
            icon="download"
            iconOnly="fine"
            disabled={preview !== null}
            title={preview ? "Not available while viewing as a player." : "Save the log as a Markdown file."}
            onClick={() => setExporting(true)}
          >
            Export
          </Button>
          {/* A filter of what shows, so a checkbox rather than a switch (docs/design/design-v1-visual.md 3.7). */}
          <Checkbox label="Messages only" search="log.chat-only" checked={chatOnly} onChange={setChatOnly} />
        </div>
      </div>
      {entries.length === 0 ? <Empty>No messages yet. Messages, whispers and the log of what happens at the table show here.</Empty> : null}
      <ol ref={listRef} aria-label={apart ? "Log history" : "Log"} style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(2) }}>
        {entries.map(({ entry, times }) => (
          <EntryRow key={entry.id} entry={entry} times={times} names={names} me={me} dm={dm} canUndo={dm && undoable(entry)} canReply={preview === null} />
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
      <span role="status" aria-live="polite" style={visuallyHidden}>
        {history.said}
      </span>
      {exporting ? <ExportLog onClose={() => setExporting(false)} /> : null}
      <Composer
        names={names}
        me={me}
        shown={shown}
        inputRef={composerRef}
        scrolls={short}
        onSend={() => {
          sentRef.current = true;
          atField.current = false;
          // A message goes to the live log, so the reader goes there with it.
          if (apart) win.latest();
        }}
      />
    </div>
  );
}

/** The row of the list at the top of its scroll container's view, and where it sits. */
function firstVisibleRow(list: HTMLOListElement | null): { id: string; top: number } | null {
  const el = scrollParent(list);
  if (!list || !el) return null;
  const top = el.getBoundingClientRect().top;
  for (const row of list.children) {
    const box = row.getBoundingClientRect();
    const id = (row as HTMLElement).dataset.logId;
    if (id !== undefined && box.bottom > top) return { id, top: box.top };
  }
  return null;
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
      <Button size="sm" onClick={props.onLoad} busy={state.loading === "older"} disabled={state.loading === "newer"}>
        {state.loading === "older" ? "Loading…" : "Show older"}
      </Button>
      <Failed state={state} dir="older" />
    </>
  );
}

/** Under a window apart from the live log: the next newer page, and the way back to the live log. */
function Newer(props: { state: HistoryState; latestRef: Ref<HTMLButtonElement>; onNewer(): void; onLatest(): void }) {
  const { state } = props;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: theme.space(2), flexWrap: "wrap" }}>
      {!state.end ? (
        <Button size="sm" onClick={props.onNewer} busy={state.loading === "newer"} disabled={state.loading === "older"}>
          {state.loading === "newer" ? "Loading…" : "Show newer"}
        </Button>
      ) : null}
      <Button ref={props.latestRef} size="sm" variant="primary" onClick={props.onLatest}>
        Back to latest
      </Button>
      <Failed state={state} dir="newer" />
    </div>
  );
}

function time(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function EntryRow(props: LogRow & { names: LogNames; me: string; dm: boolean; canUndo: boolean; canReply: boolean }) {
  const { entry, names, me } = props;
  const scheme = useScheme();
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
  return (
    <li
      data-log-id={entry.id}
      style={{
        display: "grid",
        gap: theme.space(0.5),
        lineHeight: theme.leading.body,
        ...(whisper ? { borderLeft: `${theme.line.stripe}px solid ${theme.color.accentSoft}`, paddingLeft: theme.space(2) } : {}),
      }}
    >
      {whisper ? (
        <span style={{ fontSize: theme.font.small, color: theme.color.accentSoft, fontStyle: "italic" }}>
          {whisperHeading(entry, names.members, me)}
        </span>
      ) : null}
      <span style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
        <span style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "baseline", gap: theme.space(2), overflowWrap: "anywhere" }}>
          <strong style={{ color: memberInk(from?.color, scheme) }}>{personName(names.members, entry.from)}</strong>
          <time dateTime={entry.at} style={{ flex: "none", color: theme.color.textMuted, fontSize: theme.font.small, fontVariantNumeric: "tabular-nums" }}>
            {time(entry.at)}
          </time>
        </span>
        {reply ? <ReplyTo memberId={from.id} name={personName(names.members, from.id)} me={me} /> : null}
      </span>
      <span style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{entry.text}</span>
    </li>
  );
}

/**
 * Reply on a whisper to this member, as on its toast (useLogUnread.ts),
 * which never comes while Chat shows. Its 44 px reach over the lines above
 * and below it, where there is nothing to press, so the line gets no taller.
 */
function ReplyTo(props: { memberId: string; name: string; me: string }) {
  const { memberId, name, me } = props;
  const slot = useScoped(chatComposerSlot);
  return (
    <Button size="sm" variant="quiet" icon="reply" aria-label={`Reply to ${name}`} data-rvtt-action={`reply:${memberId}`} onClick={() => compose(slot, me, (s) => replying(s, memberId, name), true)} style={{ flex: "none", marginBlock: -theme.space(3), marginInlineEnd: -QUIET_INSET }}>
      Reply
    </Button>
  );
}

/** What a line over the field says, and beside it the one button that acts on it. */
function FieldLine(props: { id?: string; text: string; alert: boolean; aside: string | null; children: ReactNode }) {
  return (
    <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end", gap: theme.space(2) }}>
      <div id={props.id} style={{ flex: "1 1 180px", minWidth: 0, display: "grid", gap: theme.space(0.5), fontSize: theme.font.small, lineHeight: theme.leading.body, overflowWrap: "anywhere" }}>
        <span role={props.alert ? "alert" : undefined} style={{ color: props.alert ? theme.color.dangerText : theme.color.text }}>
          {props.text}
        </span>
        {props.aside ? <span style={{ color: theme.color.textMuted }}>{props.aside}</span> : null}
      </div>
      {props.children}
    </div>
  );
}

/**
 * What is being written, at the panel's foot: the message with its "To", an
 * answer to one member's whisper over it, or words that did not arrive
 * (features/log/composer.ts). Only drawn here. The page keeps it, so the
 * panel's close loses nothing, and a swipe closes it whatever is typed
 * (features/panels.ts `keeps`).
 */
function Composer(props: { names: LogNames; me: string; shown: boolean; inputRef: RefObject<HTMLInputElement | null>; /** Whether it scrolls with the lines, in a pane too short to stick to. */ scrolls: boolean; onSend(): void }) {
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
  const to = layer.kind === "reply" ? null : layer.to;
  const targets = useMemo(() => choices(layer, members, me), [layer, members, me]);
  const chosen = receiver(layer.kind === "reply" ? composer.message : layer, members, me);
  const back = waiting(composer);
  const line = reply ? replyLine(reply, members) : null;
  const gone = line ? line.gone : chosen.gone;
  const aside = setAside(composer, members, me);
  const name = reply ? `Reply to ${replyName(reply, members)}` : null;
  const lineId = useId();
  const whisper = !reply && (chosen.gone || chosen.target.kind !== "all");
  const ready = composerOp(composer, members, me);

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
    props.onSend();
    const now = () => {
      const s = room.getState();
      const at = s.confirmed ?? s.view;
      return { me: s.you?.memberId ?? null, members: s.view?.members ?? {}, log: at?.log ?? EMPTY_LOG, seq: s.seq ?? 0 };
    };
    sendChat({ slot, now, dispatch: (op, opts) => actions.dispatch(op, opts), notify: (text, action) => ui.notify(text, "error", undefined, action), openChat: (id) => ui.openPanel(id) }, me);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isComposing(e.nativeEvent) || e.defaultPrevented) return;
    // Held from the press that brought this field up, Enter would send what had only just come back into it.
    if (e.key === "Enter" && e.repeat) return e.preventDefault();
    if (e.key !== "Escape" || !reply) return;
    e.preventDefault();
    e.stopPropagation();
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
      <div {...guard} style={{ display: "contents" }}>
        {back[0] ? (
          <FieldLine text={back[0].said} alert aside={back.length > 1 ? `${back.length - 1} more ${back.length === 2 ? "was" : "were"} not sent either.` : null}>
            <Button size="sm" variant="quiet" icon="undo" aria-label={`Put back ${back[0].what}`} onClick={() => compose(slot, me, (s) => putBack(s, layerKey(back[0]!), members), true)} style={{ flex: "none", marginInlineEnd: -QUIET_INSET }}>
              Put back
            </Button>
          </FieldLine>
        ) : null}
        {reply && line ? (
          <FieldLine id={lineId} text={line.text} alert={line.gone} aside={aside}>
            <Button size="sm" aria-label={`End reply to ${replyName(reply, members)}`} onClick={() => end(true)} style={{ flex: "none" }}>
              End reply
            </Button>
          </FieldLine>
        ) : null}
        {returned ? (
          <FieldLine id={lineId} text={returnedLine(returned, members, me)} alert aside={aside}>
            <Button size="sm" variant="quiet" icon="delete" aria-label={`Discard ${returned.what}`} onClick={() => end(true)} style={{ flex: "none", marginInlineEnd: -QUIET_INSET }}>
              Discard
            </Button>
          </FieldLine>
        ) : null}
        {to === null ? null : (
          <Select aria-label="Send to" search="log.send-to" error={chosen.gone} value={chosen.gone ? "" : to} onChange={(e) => compose(slot, me, (s) => addressed(s, key, e.target.value, members))}>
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
          </Select>
        )}
        {layer.kind === "message" && chosen.gone ? (
          <span role="alert" style={{ color: theme.color.dangerText, fontSize: theme.font.small }}>
            {chosen.why} Pick who to send it to.
          </span>
        ) : null}
        <div style={{ display: "flex", gap: theme.space(2) }}>
          <Input
            // Each layer has a field of its own, so the browser's undo never brings the words of one into another.
            key={key}
            ref={inputRef}
            search="log.message"
            aria-label={name ?? (whisper ? "Whisper" : "Message")}
            aria-describedby={reply || returned ? lineId : undefined}
            value={layer.text}
            maxLength={MAX_CHAT}
            enterKeyHint="send"
            placeholder={name ?? (whisper ? "Whisper" : "Message everyone")}
            onChange={(e) => compose(slot, me, (s) => typed(s, key, e.target.value))}
            onKeyDown={onKeyDown}
            style={{ flex: 1, minWidth: 0 }}
          />
          <Button type="submit" variant="primary" disabled={!ready || gone}>
            Send
          </Button>
        </div>
      </div>
    </form>
  );
}
