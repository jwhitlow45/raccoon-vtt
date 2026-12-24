import { pointerWords } from "../../lib/pointerWords.ts";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "../../components/Button.tsx";
import { useExpansionFocus } from "../../components/expansionFocus.ts";
import { api } from "../../lib/api.ts";
import { ALWAYS_PRESSED } from "../../lib/doubleTap.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomUi, useRoomView } from "../../state/view.ts";
import { usePreview } from "../dm/previewContext.ts";
import { sendXcard, type SendState } from "./send.ts";

/**
 * "X-card" at the top of the Menu panel (docs/design/design-v1-dm-tools.md 3.11).
 * One tap opens a small card that says what the X does, and a tap on its
 * large X sends it, so a stray tap never asks the table for anything.
 *
 * While the request is out, the X reads "Sending…", so the tap never looks
 * lost, and a failure says so there. On success the small card folds away
 * and the Menu's sheet closes (send.ts sendXcard): the card the whole table
 * sees arrives from the server, on this device too, over the same map.
 *
 * The small card opens with focus on its words, never on the X, so a
 * second press of Enter or Space reads what the X does instead of sending
 * it. Cancel gives focus back to the X-card button.
 */
export function XCardButton() {
  const ui = useRoomUi();
  const [open, setOpen] = useState(false);
  // "View as a player" is the DM's own device: a card sent from it would come from the DM's grant, not the player shown.
  const preview = usePreview();
  const opener = useRef<HTMLButtonElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  useExpansionFocus(open, { inside: words, opener });

  if (!open) {
    return (
      <button
        ref={opener}
        type="button"
        {...ALWAYS_PRESSED}
        data-search="menu.xcard"
        disabled={preview !== null}
        onClick={() => setOpen(true)}
        style={{
          display: "flex",
          alignItems: "center",
          gap: theme.space(3),
          width: "100%",
          minHeight: theme.touch + 12,
          padding: `${theme.space(2)}px ${theme.space(3)}px`,
          borderRadius: theme.radius.md,
          border: `${theme.line.border}px solid ${theme.color.border}`,
          background: theme.color.surfaceRaised,
          // Unavailable keeps the card's shape and dims its words, never its opacity (docs/design/design-v1-visual.md 2.3).
          color: preview ? theme.color.textDisabled : theme.color.text,
          textAlign: "left",
          font: "inherit",
          cursor: preview ? "default" : "pointer",
        }}
      >
        <XMark size={32} />
        <span style={{ display: "grid", gap: theme.space(0.5) }}>
          <span style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong }}>X-card</span>
          <span style={{ fontSize: theme.font.small, color: preview ? theme.color.textDisabled : theme.color.textMuted }}>
            {preview ? "Not available while viewing as a player." : "Ask the table to edit out what just happened. Nobody will know who."}
          </span>
        </span>
      </button>
    );
  }

  return <XCardCard words={words} onCancel={() => setOpen(false)} onSent={() => setOpen(false)} closeSheet={() => ui.closePanel()} framed />;
}

/**
 * The small card: what the X does, the large X that sends it, and
 * Cancel. The Menu panel opens it in place of its button, and a player's
 * You menu in a sheet of its own (docs/design/design-v1-qol.md 4, C7). `words` takes
 * focus as it opens, never the X. `framed` draws its own outline and its
 * Cancel, which a sheet gives it already with its frame and its Close. A
 * send that went out calls `onSent`, then `closeSheet`, so the sender sees
 * the map under the shared card.
 */
export function XCardCard(props: { words: RefObject<HTMLParagraphElement | null>; onCancel(): void; onSent(): void; closeSheet(): void; framed?: boolean }) {
  const roomId = useRoomView((s) => s.roomId);
  const [state, setState] = useState<SendState>({ kind: "idle" });
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  const send = async () => {
    if (state.kind === "sending") return;
    setState({ kind: "sending" });
    await sendXcard({
      post: () => api.xcard(roomId),
      closeSheet: props.closeSheet,
      settle: (next) => {
        if (!live.current) return;
        setState(next);
        if (next.kind === "idle") props.onSent();
      },
    });
  };

  const sending = state.kind === "sending";
  return (
    <section
      aria-label="X-card"
      style={{
        display: "grid",
        justifyItems: "center",
        gap: theme.space(3),
        textAlign: "center",
        ...(props.framed
          ? { padding: theme.space(4), borderRadius: theme.radius.md, border: `${theme.line.border}px solid ${theme.color.border}`, background: theme.color.surfaceRaised }
          : null),
      }}
    >
      <p ref={props.words} tabIndex={-1} style={{ margin: 0, fontSize: theme.font.input, lineHeight: 1.4 }}>
        {pointerWords("Tap the X to ask the table to edit out what just happened. Nobody will know who tapped it.")}
      </p>
      <button
        type="button"
        {...ALWAYS_PRESSED}
        onClick={() => void send()}
        disabled={sending}
        // Sending is a busy state, so the card keeps its color (D-261101-302). The mark tells the disabled-look sweep.
        data-disabled-look={sending ? "busy" : undefined}
        aria-busy={sending || undefined}
        aria-label={sending ? "Sending the X-card" : "Send the X-card"}
        style={{
          display: "grid",
          placeItems: "center",
          gap: theme.space(1),
          width: 132,
          height: 132,
          borderRadius: theme.radius.lg,
          border: `${theme.line.strong}px solid ${theme.color.text}`,
          background: theme.color.bg,
          color: theme.color.text,
          font: "inherit",
          cursor: sending ? "default" : "pointer",
        }}
      >
        <XMark size={sending ? 56 : 72} />
        {sending ? <span style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>Sending…</span> : null}
      </button>
      {state.kind === "failed" ? (
        <p role="alert" style={{ margin: 0, fontSize: theme.font.body14, color: theme.color.dangerText }}>
          {state.message}
        </p>
      ) : null}
      {props.framed ? (
        <Button onClick={props.onCancel} disabled={sending}>
          Cancel
        </Button>
      ) : null}
    </section>
  );
}

/** The card's X, drawn rather than typed, so it looks the same on every device. */
export function XMark(props: { size: number }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width={props.size} height={props.size} style={{ display: "block", flex: "none" }}>
      <path d="M5.6 4.2 12 10.6l6.4-6.4 1.4 1.4-6.4 6.4 6.4 6.4-1.4 1.4-6.4-6.4-6.4 6.4-1.4-1.4 6.4-6.4-6.4-6.4z" fill="currentColor" />
    </svg>
  );
}
