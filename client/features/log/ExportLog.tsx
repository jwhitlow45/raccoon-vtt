import { useEffect, useId, useRef, useState } from "react";
import { Dialog } from "../../components/Dialog.tsx";
import { ErrorText } from "../../components/Field.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Act, ActionRow, Leave, Main } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { api, FileTooLargeError, logExportUrl, type LogRange } from "../../lib/api.ts";
import { startDownload } from "../../lib/download.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { prefersShare, shareFile } from "../mapexport/save.ts";
import {
  deviceTimeZone,
  everythingLabel,
  EXPORT_LIMIT_NOTE,
  exportErrorText,
  LARGE_FILE_NOTE,
  sessionKey,
  sessionLabel,
  sessionRange,
  whileOpen,
  withOlderAnswer,
  type SessionList,
} from "./exportLog.ts";
type Made = { file: File; url: string; share: boolean };
type Export =
  | { kind: "idle" }
  | { kind: "busy"; key: string }
  | { kind: "made"; key: string; made: Made }
  | { kind: "large"; key: string; href: string }
  | { kind: "error"; key: string; message: string };

/**
 * The Log panel's Export sheet (docs/design/design-v1-dm-tools.md 3.10): the
 * evenings this viewer's log holds, newest first, and Everything. The
 * server renders the file from what this viewer may read, so it names
 * creatures on every scene and needs no hundred page loads here.
 *
 * Listing and each export count against one hourly limit, so the list is
 * asked for once per opening and kept, 25 sessions at a time with Older
 * sessions for the next 25 (docs/design/design-v1-log-history.md 5.3). A file is
 * saved as the map export saves its picture (mapexport/save.ts): a download
 * on a computer, and the share sheet on a phone that has one, which needs a
 * second tap of its own. A file past 8 MiB is not read into the page: its
 * row offers the browser's own download, which asks the server again.
 *
 * Every row's Export acts on the side, so each is secondary, and the one
 * primary is the share button a phone's finished file then needs.
 */
export function ExportLog(props: { onClose(): void }) {
  const roomId = useRoomView((s) => s.roomId);
  const [list, setList] = useState<SessionList>({ kind: "loading" });
  const [job, setJob] = useState<Export>({ kind: "idle" });
  const [shareFailed, setShareFailed] = useState(false);
  const [sharing, setSharing] = useState(false);
  const urlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const openRef = useRef(true);
  const readyRef = useRef<HTMLDivElement>(null);
  const tz = deviceTimeZone();
  const ids = useId();

  useEffect(() => {
    let live = true;
    api.logSessions(roomId).then(
      (res) => live && setList({ kind: "ready", sessions: res.sessions, lines: res.lines, next: res.nextSessionsBefore ?? null, more: { kind: "idle" } }),
      (err: unknown) => live && setList({ kind: "error", message: exportErrorText(err) }),
    );
    return () => {
      live = false;
    };
  }, [roomId]);

  const older = async () => {
    if (list.kind !== "ready" || list.next === null || list.more.kind === "busy") return;
    const before = list.next;
    setList({ ...list, more: { kind: "busy" } });
    try {
      const res = await api.logSessions(roomId, { before });
      if (openRef.current) setList((now) => withOlderAnswer(now, before, res));
    } catch (err) {
      if (openRef.current) setList((now) => withOlderAnswer(now, before, { failed: exportErrorText(err) }));
    }
  };

  useEffect(
    () =>
      whileOpen(openRef, () => {
        abortRef.current?.abort();
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      }),
    [],
  );

  // What a row adds for its file can open below the sheet's fold on a phone, so it scrolls into view.
  useEffect(() => {
    if (job.kind === "large" || job.kind === "made") readyRef.current?.scrollIntoView({ block: "nearest" });
  }, [job]);

  const run = async (key: string, range: LogRange) => {
    if (job.kind === "busy") return;
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setShareFailed(false);
    setJob({ kind: "busy", key });
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      const res = await api.exportLog(roomId, range, tz, abort.signal);
      const file = new File([res.blob], res.fileName, { type: "text/markdown" });
      const url = URL.createObjectURL(file);
      urlRef.current = url;
      const share = prefersShare(file);
      setJob({ kind: "made", key, made: { file, url, share } });
      // A computer saves it at once. A phone's share sheet needs a tap of its own.
      if (!share) startDownload(url, file.name);
    } catch (err) {
      if (abort.signal.aborted) return;
      // Line counts say nothing of bytes, so only the file itself tells that it is too large to hold here.
      if (err instanceof FileTooLargeError) setJob({ kind: "large", key, href: logExportUrl(roomId, range, tz) });
      else setJob({ kind: "error", key, message: exportErrorText(err) });
    }
  };

  const share = async (file: File) => {
    if (sharing) return;
    setSharing(true);
    setShareFailed(false);
    try {
      if ((await shareFile(file)) === "failed") setShareFailed(true);
    } finally {
      setSharing(false);
    }
  };

  /** Back to the plain list, without the file. The focus goes to the Export that asked for it, since Cancel goes with its row. */
  const cancel = (exportId: string) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = null;
    setShareFailed(false);
    setJob({ kind: "idle" });
    document.getElementById(exportId)?.focus();
  };
  // What a file's row adds goes again with Cancel, and another evening's Export comes up under the finger.
  const guard = usePressGuard([job.kind === "made" || job.kind === "large" ? job.key : ""]);

  const busy = job.kind === "busy";
  const row = (key: string, index: number, label: string, range: LogRange) => {
    const mine = job.kind !== "idle" && job.key === key;
    const buttonId = `${ids}-export-${index}`;
    const labelId = `${ids}-label-${index}`;
    return (
      <li key={key} style={{ display: "grid", gap: theme.space(1), padding: `${theme.space(2)}px 0`, borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
        <div style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
          <span id={labelId} style={{ flex: 1, minWidth: 0, fontSize: theme.font.body14 }}>
            {label}
          </span>
          {/* Every row's button says Export, so its name adds its row's evening: "Export Thursday, October 15, …". */}
          <Act id={buttonId} aria-labelledby={`${buttonId} ${labelId}`} busy={mine && job.kind === "busy"} busyWords="Preparing the log" icon="download" disabled={busy && !mine} onClick={() => void run(key, range)}>
            Export
          </Act>
        </div>
        {mine && job.kind === "error" ? <ErrorText>{job.message}</ErrorText> : null}
        {mine && job.kind === "large" ? (
          <div ref={readyRef}>
            <LargeFile href={job.href} onCancel={() => cancel(buttonId)} />
          </div>
        ) : null}
        {mine && job.kind === "made" ? (
          <div ref={readyRef} style={{ display: "grid", gap: theme.space(1) }}>
            <ActionRow
              act={<Act onClick={() => startDownload(job.made.url, job.made.file.name)}>Download</Act>}
              {...(job.made.share
                ? {
                    leave: <Leave onClick={() => cancel(buttonId)}>Cancel</Leave>,
                    main: (
                      <Main busy={sharing} busyWords="Sharing" onClick={() => void share(job.made.file)}>
                        Save or share
                      </Main>
                    ),
                  }
                : null)}
            />
            <Help>{job.made.share ? `Ready: ${job.made.file.name}.` : `Saved ${job.made.file.name} to your downloads.`}</Help>
            {shareFailed ? <ErrorText>Sharing did not work here. Use Download instead.</ErrorText> : null}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    // A short list of sessions: a `sheet` card fits it on a computer, where a `fill` card kept its full height with nothing under the list.
    <Dialog title="Export the log" width="sm" phone="sheet" onClose={props.onClose}>
      <div style={{ display: "grid", gap: theme.space(3), fontSize: theme.font.body14 }}>
        <Help>A Markdown file of the log as you see it, one evening or all of it, with times as this device shows them.</Help>
        {list.kind === "loading" ? <Loading text="Finding the sessions…" /> : null}
        {list.kind === "error" ? <ErrorText>{list.message}</ErrorText> : null}
        {list.kind === "ready" && list.lines === 0 ? <Help>The log is empty, so there is nothing to export yet.</Help> : null}
        {list.kind === "ready" && list.lines > 0 ? (
          <ul {...guard} aria-label="Sessions" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {list.sessions.map((s, i) => row(sessionKey(s), i, sessionLabel(s), sessionRange(s)))}
            {list.next !== null ? (
              <li style={{ display: "grid", gap: theme.space(1), justifyItems: "start", padding: `${theme.space(2)}px 0`, borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
                <Act busy={list.more.kind === "busy"} busyWords="Loading" onClick={() => void older()}>
                  Older sessions
                </Act>
                {list.more.kind === "error" ? <ErrorText>{list.more.message}</ErrorText> : null}
              </li>
            ) : null}
            {row("all", list.sessions.length, everythingLabel(list.lines), {})}
          </ul>
        ) : null}
        <Help>{EXPORT_LIMIT_NOTE}</Help>
      </div>
    </Dialog>
  );
}

/** A log too large to hold in the page: the browser's own download streams it to disk, and the server names it. */
function LargeFile(props: { href: string; onCancel(): void }) {
  return (
    <div style={{ display: "grid", gap: theme.space(1) }}>
      <Help>{LARGE_FILE_NOTE}</Help>
      <ActionRow leave={<Leave onClick={props.onCancel}>Cancel</Leave>} main={<Main onClick={() => startDownload(props.href)}>Download</Main>} />
    </div>
  );
}
