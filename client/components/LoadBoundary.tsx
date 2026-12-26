import { Component, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { classifyLoadFailure, isChunkLoadError, reloadGate, type LoadFailure, type LoadProbe } from "../lib/chunkLoad.ts";
import type { ConnectionState } from "../lib/connection.ts";
import { retryFailedLoads } from "../lib/retryableLazy.ts";
import { theme } from "../lib/theme.ts";
import { Act, Line, Main, Remove } from "./kinds/index.ts";
import { aboutOf } from "./kinds/asking.ts";

/** `checking` while the page asks the server why a load failed, `error` for anything that is not a load. */
export type Failure = LoadFailure | "checking" | "error";

export type FallbackProps = { failure: Failure; retry(): void };

type State = { error: unknown; failure: Failure | null };

/** The page's own answers for classifyLoadFailure, also for a data module loaded outside a boundary, such as the starter catalog. */
export function browserProbe(): LoadProbe {
  return {
    online: () => navigator.onLine !== false,
    origin: location.origin,
    scripts: () =>
      Array.from(document.querySelectorAll<HTMLScriptElement>('script[type="module"][src]'), (s) => new URL(s.src, location.href).pathname),
    async fetch(url) {
      // The page itself is read. A chunk only needs its status and type.
      const page = url.endsWith("/");
      const res = await fetch(url, { method: page ? "GET" : "HEAD", cache: "no-store", credentials: "same-origin" });
      const contentType = res.headers.get("content-type") ?? "";
      return { status: res.status, contentType, text: page && res.ok ? await res.text() : "" };
    },
  };
}

/**
 * Catches a lazy panel, tool option bar or page whose code failed to load,
 * or that threw while rendering, so only that part shows a notice and the
 * rest of the room keeps running: the socket, the queue of offline edits
 * and the map (client/lib/chunkLoad.ts says why this matters). Every
 * React.lazy in the client sits inside one of these.
 *
 * Retry lets every failed lazy load try again (client/lib/retryableLazy.ts)
 * and renders the children afresh.
 */
export class LoadBoundary extends Component<{ children: ReactNode; fallback(props: FallbackProps): ReactNode }, State> {
  override state: State = { error: null, failure: null };
  /** Ignores a classification that finishes after a retry. */
  #attempt = 0;

  static getDerivedStateFromError(error: unknown): State {
    return { error, failure: isChunkLoadError(error) ? "checking" : "error" };
  }

  override componentDidCatch(error: unknown): void {
    if (!isChunkLoadError(error)) {
      console.error("raccoon: part of the room failed to render", error);
      return;
    }
    const attempt = ++this.#attempt;
    classifyLoadFailure(error, browserProbe()).then(
      (failure) => {
        if (attempt === this.#attempt && this.state.error === error) this.setState({ failure });
      },
      () => {
        if (attempt === this.#attempt && this.state.error === error) this.setState({ failure: "failed" });
      },
    );
  }

  readonly retry = (): void => {
    this.#attempt += 1;
    retryFailedLoads();
    this.setState({ error: null, failure: null });
  };

  override render(): ReactNode {
    if (this.state.failure) return this.props.fallback({ failure: this.state.failure, retry: this.retry });
    return this.props.children;
  }
}

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** The browser's online flag, for a notice outside a room, which has no connection state of its own. */
function useBrowserConnection(): ConnectionState {
  // Rendered outside a browser (a test's static markup), the page counts as online.
  return useSyncExternalStore(subscribeOnline, () => (navigator.onLine === false ? "offline" : "open"), () => "open");
}

/** What a reload pressed inside View as a player does to the page, said before the press (D-261223-136). */
export const LEAVES_VIEW = "The page comes back in your DM view.";

/**
 * A reload that never drops queued edits: once asked for, it waits until
 * the queue is empty and the connection is up (client/lib/chunkLoad.ts
 * reloadGate), then reloads. Outside a room there is no queue or room
 * connection, and the browser's online flag stands in for the connection.
 * It also waits while the DM has View as a player open over it (`viewingAs`).
 * Inside the view (`leavesView`) it asks the DM's own room
 * (state/roomReload.ts), and the words beside it say LEAVES_VIEW before the
 * press, since the screen may be shared with the players.
 * `beforeReload` notes what to open again on the other side. `waits` is for
 * a notice that can wait, whose Reload never takes the solid look from
 * what the page is for.
 *
 * It is the one answer to code that did not load, here and wherever the
 * SRD's monsters did not load (features/monsters/SrdLoadFailed.tsx):
 * Chrome keeps a module that failed for the life of the page and never
 * fetches it again, so a Retry that imports it again cannot work there.
 */
export function ReloadButton(props: { pending: number; connection: ConnectionState; viewingAs: boolean; leavesView: boolean; label?: string; waits?: boolean; beforeReload?(): void }) {
  const [asked, setAsked] = useState(false);
  const gate = reloadGate(props);
  const reload = () => {
    props.beforeReload?.();
    location.reload();
  };
  useEffect(() => {
    if (asked && gate.ready) reload();
  });
  return (
    <>
      {/* A Line may shrink under its buttons' longest word. This box may not, so in a notice of one line the words beside it are cut instead. */}
      <div>
        <Line>
          <Main solid={!props.waits} busy={asked} busyWords="Reloading" onClick={() => setAsked(true)}>
            {props.label ?? "Reload"}
          </Main>
          {asked && !gate.ready ? (
            <Remove about={aboutOf(props.pending, props.connection)} onRemove={reload}>
              Reload now and lose them
            </Remove>
          ) : null}
        </Line>
      </div>
      {asked && gate.status ? <p style={{ margin: 0, color: theme.color.textMuted, fontSize: theme.font.body14 }}>{gate.status}</p> : null}
    </>
  );
}

/**
 * The notice a failed part shows in its place. `subject` names it in the
 * sentence: "This panel", "These options", "The room".
 *
 * Code that did not load, offline, after an update or for any other
 * reason, is answered by the reload, which waits for the connection and
 * the queued edits first. Chrome remembers a module that failed to load
 * for the life of the page and never fetches it again, so a Retry could
 * not work there. A part that threw while rendering is no load, and Retry
 * renders it afresh.
 */
export function LoadFailureNotice(
  props: FallbackProps & {
    subject: string;
    verb?: "open" | "load";
    pending?: number;
    connection?: ConnectionState;
    viewingAs?: boolean;
    leavesView?: boolean;
    compact?: boolean;
    /**
     * One row that never wraps, for a notice that keeps to one line on a
     * short screen (components/Notice.tsx `compact`): the words follow the
     * line's own wrapping, cut short with an ellipsis until More opens them,
     * and the button keeps its place at the row's end.
     */
    line?: boolean;
    beforeReload?(): void;
  },
) {
  const { failure, retry, subject } = props;
  const browserConnection = useBrowserConnection();
  const verb = props.verb ?? "open";
  const reloads = failure === "updated" || failure === "failed" || failure === "offline";
  const words =
    failure === "checking"
      ? "Loading…"
      : failure === "offline"
        ? `${subject} can't ${verb} while offline. Reload once you're back online.`
        : failure === "updated"
          ? "RaccoonVTT was updated. Reload to continue."
          : failure === "failed"
            ? `${subject} didn't ${verb}. Reload to try again.`
            : `Something went wrong in ${subject[0]!.toLowerCase()}${subject.slice(1)}.`;
  const text = reloads && props.leavesView ? `${words} ${LEAVES_VIEW}` : words;
  return (
    <div
      role={failure === "checking" ? undefined : "alert"}
      style={{
        display: "flex",
        flexDirection: props.compact ? "row" : "column",
        flexWrap: props.line ? "nowrap" : "wrap",
        alignItems: props.compact ? "center" : "flex-start",
        gap: theme.space(props.compact ? 2 : 3),
        padding: props.compact ? 0 : `${theme.space(2)}px 0`,
        fontSize: theme.font.body14,
      }}
    >
      <p
        style={{
          margin: 0,
          color: failure === "checking" ? theme.color.textMuted : theme.color.text,
          flex: props.line ? "1 1 auto" : props.compact ? "1 1 180px" : undefined,
          ...(props.line ? { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "inherit" } : null),
        }}
      >
        {text}
      </p>
      {reloads ? (
        <ReloadButton pending={props.pending ?? 0} connection={props.connection ?? browserConnection} viewingAs={props.viewingAs ?? false} leavesView={props.leavesView ?? false} beforeReload={props.beforeReload} />
      ) : failure === "error" ? (
        <Act icon="retry" onClick={retry}>
          Retry
        </Act>
      ) : null}
    </div>
  );
}
