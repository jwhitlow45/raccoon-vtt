import { pointerWords } from "../../lib/pointerWords.ts";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useExpansionFocus } from "../../components/expansionFocus.ts";
import { Icon } from "../../components/Icon.tsx";
import { Leave } from "../../components/kinds/index.ts";
import { api } from "../../lib/api.ts";
import { ALWAYS_PRESSED } from "../../lib/doubleTap.ts";
import { ESCAPE_FIRST } from "../../lib/escapeFirst.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomUi, useRoomView } from "../../state/view.ts";
import { usePreview } from "../dm/previewContext.ts";
import { sendXcard, type SendState } from "./send.ts";

/** How high the closed card is at least, whose place the open one keeps in the Menu. */
const CLOSED_MIN = 76;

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
 * it. Cancel gives focus back to the X-card button, and so does Escape.
 *
 * `over` is for the Menu, where lines stand under it: the closed card keeps
 * its place and the open one lies over the lines, so nothing moves, and the
 * X starts below where the finger was. The focus moving on folds it away, or
 * it would go to a line that nobody sees. The lines that a closing card bares
 * take no second tap of its Cancel (lib/doubleTap.ts). The pause screen
 * (pages/RoomChrome.tsx), with nothing under it, opens the card in the
 * button's place, since a phone held sideways has no room below.
 */
export function XCardButton(props: { over?: boolean }) {
  const ui = useRoomUi();
  const [open, setOpen] = useState(false);
  // "View as a player" is the DM's own device: a card sent from it would come from the DM's grant, not the player shown.
  const preview = usePreview();
  const opener = useRef<HTMLButtonElement>(null);
  const words = useRef<HTMLParagraphElement>(null);
  useExpansionFocus(open, { inside: words, opener });

  const card = open ? <XCardCard words={words} onCancel={() => setOpen(false)} onSent={() => setOpen(false)} closeSheet={() => ui.closePanel()} framed over={props.over} /> : null;
  if (open && !props.over) return card;

  const quiet = preview ? theme.color.textDisabled : theme.color.textMuted;
  const button = (
    <button
      ref={opener}
      type="button"
      {...ALWAYS_PRESSED}
      data-search="menu.xcard"
      disabled={preview !== null}
      aria-expanded={open}
      onClick={() => setOpen(true)}
      style={{
        display: "flex",
        alignItems: "center",
        gap: theme.space(3),
        width: "100%",
        minHeight: CLOSED_MIN,
        padding: `${theme.space(2)}px ${theme.space(3)}px`,
        borderRadius: theme.radius.md,
        border: `${theme.line.border}px solid ${preview ? theme.color.border : theme.color.controlBorder}`,
        background: theme.color.surfaceRaised,
        // Unavailable keeps the card's shape and dims its words, never its opacity (docs/design/design-v1-visual.md 2.3).
        color: preview ? theme.color.textDisabled : theme.color.text,
        textAlign: "start",
        font: "inherit",
        cursor: preview ? "default" : "pointer",
        ...(open ? { visibility: "hidden" } : null),
      }}
    >
      {/* The X stands on a card, or it would pass for a Close. */}
      <span aria-hidden style={{ flex: "none", display: "grid", placeItems: "center", width: 32, height: 42, borderRadius: theme.radius.sm, border: `${theme.line.strong}px solid currentColor` }}>
        <XMark size={24} />
      </span>
      <span style={{ flex: 1, minWidth: 0, display: "grid", gap: theme.space(0.5), lineHeight: theme.leading.tight, overflowWrap: "break-word" }}>
        <span style={{ fontSize: theme.font.input, fontWeight: theme.weight.strong }}>X-card</span>
        <span style={{ fontSize: theme.font.small, color: quiet }}>
          {preview ? (
            "Not available while viewing as a player."
          ) : (
            <>
              <span style={{ display: "block" }}>Edit out what just happened.</span>
              <span style={{ display: "block" }}>Nobody will know who.</span>
            </>
          )}
        </span>
      </span>
      <Icon name="chevronDown" size="sm" style={{ flex: "none", color: quiet }} />
    </button>
  );
  if (!props.over) return button;
  return (
    <div style={{ position: "relative" }}>
      {button}
      {card ? <div style={{ position: "absolute", insetInline: 0, top: 0, zIndex: 1, borderRadius: theme.radius.md, boxShadow: theme.shadow.float }}>{card}</div> : null}
    </div>
  );
}

/**
 * The small card: what the X does, the large X that sends it, and
 * Cancel. The Menu panel opens it in place of its button, and a player's
 * You menu in a sheet of its own (docs/design/design-v1-qol.md 4, C7). `words` takes
 * focus as it opens, never the X. `framed` draws its own outline and its
 * Cancel, and answers Escape, which a sheet gives it already with its frame
 * and its Close. `over` is XCardButton's. A send that went out calls
 * `onSent`, then `closeSheet`, so the sender sees the map under the shared
 * card.
 */
export function XCardCard(props: { words: RefObject<HTMLParagraphElement | null>; onCancel(): void; onSent(): void; closeSheet(): void; framed?: boolean; over?: boolean }) {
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
      {...{ [ESCAPE_FIRST]: props.framed && !sending ? "" : undefined }}
      onKeyDown={(e) => {
        if (!props.framed || sending || e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        props.onCancel();
      }}
      onBlur={(e) => {
        const next = e.relatedTarget;
        if (props.over && !sending && next && !e.currentTarget.contains(next)) props.onCancel();
      }}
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
      {/* As high as the closed card, less this card's padding, so the X starts under where the finger that opened it was, however few lines the words take. */}
      <p ref={props.words} tabIndex={-1} style={{ margin: 0, minHeight: props.framed ? CLOSED_MIN - theme.space(4) : undefined, fontSize: theme.font.input, lineHeight: 1.4 }}>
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
        <Leave onClick={props.onCancel} disabled={sending}>
          Cancel
        </Leave>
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
