import { FORGET_ASK } from "#shared/protocol.ts";
import { useEffect, useRef, useState } from "react";
import type { HistoryDirection, HistoryHead, HistoryScope } from "#shared/undoContract.ts";
import { Dialog } from "../components/Dialog.tsx";
import { aboutOf, Act, ActionRow, Leave, Line, Main, Open, Part, Parts, Remove, RemoveDialog, Together } from "../components/kinds/index.ts";
import { Loading } from "../components/Loading.tsx";
import { BUILD_ASKING } from "../features/builder/ask.ts";
import { EndRow } from "../features/dm/EndRow.tsx";
import { usePreview } from "../features/dm/previewContext.ts";
import { blockerText, EMPTY_HISTORY, HISTORY_LOADING } from "../state/history.ts";
import { setupHistoryShortcut, useSurfaceKeyHint, withKey } from "../state/shortcuts.ts";
import { useRoomActions, useRoomUi, useRoomView } from "../state/view.ts";

export function HistoryDialogs() {
  const selected = useRoomView((s) => s.historyReview);
  const ui = useRoomUi();
  return selected ? <SetupHistory scope={selected.scope} direction={selected.direction} onClose={() => ui.openHistory?.(null)} /> : null;
}

const CONNECT = "Connect to use history.";

/** The same retained-step controls apply to either scope, including a Play refusal. */
export function SetupHistory(props: { scope?: HistoryScope; direction?: HistoryDirection; onClose(): void }) {
  const scope = props.scope ?? "setup";
  const history = useRoomView((s) => s.history ?? EMPTY_HISTORY);
  const result = history.result[scope];
  const held = useRoomView((s) => s.buildHeldSince !== undefined);
  const connected = useRoomView((s) => s.connection === "open");
  const dm = useRoomView((s) => s.you?.role === "dm");
  const preview = usePreview() !== null;
  const actions = useRoomActions();
  const undoKey = useSurfaceKeyHint("setupUndo");
  const redoKey = useSurfaceKeyHint("setupRedo");
  const body = useRef<HTMLDivElement>(null);
  const [review, setReview] = useState<HistoryDirection | null>(props.direction ?? null);
  const [discard, setDiscard] = useState<{ direction: HistoryDirection; head: HistoryHead } | null>(null);
  const ui = useRoomUi();
  const forget = useRoomView((s) => s.toasts.find((toast) => toast.text === FORGET_ASK && toast.action));
  const blocked = !connected || !dm || preview || held;
  // A command on its way shows busy and refuses taps, but keeps its focus, so the sheet's keys stay with Setup history.
  const busy = history.pending > 0;
  const disabled = blocked || busy;
  // Why the discard question can't be answered with yes for now. It stands meanwhile, or it would go with nothing done and nothing said.
  const cannot = !connected ? CONNECT : held ? BUILD_ASKING : undefined;
  const title = scope === "setup" ? "Setup history" : "Play history";

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const direction = setupHistoryShortcut(event, { focused: body.current?.closest("dialog")?.contains(event.target as Node) === true, dm, preview, confirming: discard !== null, scope });
      if (!direction) return;
      event.preventDefault();
      event.stopPropagation();
      if (!connected || held || !dm || preview || discard) return;
      // Separate keydowns stay deliberate even while the preceding command waits.
      actions[direction]({ scope });
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [actions, connected, held, dm, preview, scope, discard]);

  // A focused action disabled as its history empties drops focus to the page, which would hand the sheet's keys to Play.
  // Keep it in the sheet: on the next action still enabled, else the sheet's body.
  const focusInside = useRef(false);
  useEffect(() => {
    const sheet = body.current?.closest("dialog");
    if (!focusInside.current || !sheet?.open || discard) return;
    const active = document.activeElement;
    // Only focus that fell to the page or stayed on a disabled control here is lost. Focus moved on, as to the opener on close, stays there.
    if (active && active !== document.body && !(sheet.contains(active) && active.matches(":disabled"))) return;
    (body.current?.querySelector<HTMLElement>("button:not(:disabled)") ?? body.current)?.focus();
  });

  if (!dm || preview) {
    // The question goes with the window, or both would come back unasked.
    if (discard) setDiscard(null);
    return null;
  }
  return (
    <Dialog title={title} phone="sheet" width="sm" onClose={props.onClose}>
      <div
        ref={body}
        tabIndex={-1}
        onFocus={() => { focusInside.current = true; }}
        onBlur={(event) => { if (event.relatedTarget && !body.current?.contains(event.relatedTarget as Node)) focusInside.current = false; }}
        data-setup-history={scope}
        style={{ outline: "none", overflowWrap: "anywhere" }}>
        <Parts>
          <p style={{ margin: 0 }}>{scope === "setup" ? "Your saved definitions and configuration have their own history. Play and board changes stay in Undo." : "Your play and board changes have their own history. Saved definitions and configuration stay in Setup history."}</p>
          {/* A command on its way shows in the buttons: a line here would push them away under the finger. */}
          {!connected ? <p role="status" style={{ margin: 0 }}>{CONNECT}</p> : history.ready ? null : <Loading text={HISTORY_LOADING} />}
          {(["undo", "redo"] as const).map((direction) => {
            const head = history.summary?.[scope]?.[direction].head;
            const verb = direction === "undo" ? "Undo" : "Redo";
            const label = `${verb}${scope === "setup" ? " setup" : ""}`;
            const key = scope === "setup" ? direction === "undo" ? undoKey : redoKey : null;
            return (
              <section key={direction} aria-label={`${label} step`}>
                <Part>
                  <EndRow
                    end={
                      <Act disabled={blocked || (history.ready && !head)} busy={busy} busyWords="Working" data-rvtt-action={scope === "play" ? direction : undefined} title={withKey(label, key)} aria-keyshortcuts={key?.aria} aria-describedby={`history-${scope}-${direction}`} onClick={(event) => actions[direction]({ scope, control: `history-${scope}-${direction}`, detail: event.detail })}>
                        {label}
                      </Act>
                    }
                  >
                    <p id={`history-${scope}-${direction}`} style={{ margin: 0, whiteSpace: "normal" }}>{head?.label ?? (history.ready ? `Nothing to ${direction}.` : "Waiting for history.")}</p>
                  </EndRow>
                  {head?.retained ? (
                    <div data-history-review>
                      <Together>
                        <p style={{ margin: 0 }}>{blockerText(head.retained)}</p>
                        <Line>
                          <Open open={review === direction} onClick={() => setReview(review === direction ? null : direction)}>
                            Review step
                          </Open>
                        </Line>
                        {review === direction ? (
                          <EndRow
                            end={
                              <Remove asks="step" disabled={disabled} onRemove={() => setDiscard({ direction, head })}>
                                Discard this step
                              </Remove>
                            }
                          >
                            <Act disabled={blocked} busy={busy} busyWords="Working" onClick={(event) => actions[direction]({ scope, expected: head.id, control: `retry-${scope}-${direction}`, detail: event.detail })}>
                              Retry
                            </Act>
                          </EndRow>
                        ) : null}
                      </Together>
                    </div>
                  ) : null}
                </Part>
              </section>
            );
          })}
          {/* ToastVoice announces each terminal answer once. Keep its words visible here without a second live region. */}
          {result ? (
            <Together>
              <p data-history-result style={{ margin: 0 }}>{result}</p>
              {result === FORGET_ASK && forget?.action ? (
                <div data-history-forget>
                  <ActionRow
                    leave={<Leave onClick={() => ui.dismissToast(forget.id)}>Cancel</Leave>}
                    main={<Main disabled={disabled || forget.action.ready?.() === false} onClick={() => { forget.action?.run(); ui.dismissToast(forget.id); }}>{forget.action.label}</Main>}
                  />
                </div>
              ) : null}
            </Together>
          ) : null}
        </Parts>
      </div>
      {discard ? (
        <RemoveDialog
          about={aboutOf(discard.head.id)}
          title="Discard this step?"
          lost={
            <div data-history-discard style={{ overflowWrap: "anywhere" }}>
              <p style={{ margin: 0 }}>{discard.head.label}</p>
              <p style={{ margin: 0 }}>The game stays as it is.</p>
            </div>
          }
          why={cannot}
          onLeave={() => setDiscard(null)}
          onRemove={() => {
            actions[discard.direction]({ scope, expected: discard.head.id, discard: true, control: `discard-${scope}-${discard.direction}` });
            setDiscard(null);
          }}
        >
          Discard step
        </RemoveDialog>
      ) : null}
    </Dialog>
  );
}
