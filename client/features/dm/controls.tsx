import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "../../components/Button.tsx";
import { useHeld } from "../../components/Held.tsx";
import { buttonLook } from "../../components/looks.ts";
import { copyText, SELECTED_NOTE, type CopyResult } from "../../lib/clipboard.ts";
import { theme } from "../../lib/theme.ts";

/**
 * Small form pieces the DM tools, settings and members panels share. Every
 * control is at least 44 px tall and works by tap alone (design 14.4).
 * Sections, help lines, notices and the radio cards come from the shared
 * kit (components/Panel.tsx, Notice.tsx, RadioCards.tsx).
 */

/**
 * An action that needs a second, deliberate tap: the first shows what will
 * happen and a confirm button beside Cancel. Nothing depends on a timeout or
 * a long-press. A `danger` action reads red at rest, and its open box and
 * confirm button are outlined in red (components/Button.tsx). The buttons
 * are the small size of a panel unless `size` says otherwise.
 */
export function ConfirmAction(props: {
  label: string;
  /** The accessible name where the words alone would stand twice on a surface, such as one row's Sign out. It begins with the words. */
  name?: string;
  confirmLabel?: string;
  warning: ReactNode;
  busy?: boolean;
  disabled?: boolean;
  danger?: boolean;
  size?: "md" | "sm";
  /** The room search's anchor id (features/search/entry.ts), on the first button, whose press opens the confirm. */
  search?: string;
  /** The anchor id of the field that turns it on, where the room search lands focus while it is off (entry.ts SEARCH_OFF_ATTR). */
  searchOff?: string;
  onConfirm(): void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const size = props.size ?? "sm";
  if (!open) {
    return (
      <Button
        variant={props.danger ? "danger" : "secondary"}
        size={size}
        aria-label={props.name}
        search={props.search}
        data-search-off={props.searchOff}
        disabled={props.disabled || props.busy}
        onClick={() => setOpen(true)}
        style={{ justifySelf: "start" }}
      >
        {props.label}
      </Button>
    );
  }
  return (
    <div
      role="group"
      aria-label={props.name ?? props.label}
      style={{
        display: "grid",
        gap: theme.space(2),
        padding: theme.space(3),
        borderRadius: theme.radius.md,
        border: `${theme.line.border}px solid ${props.danger ? theme.color.danger : theme.color.border}`,
        background: theme.color.bg,
      }}
    >
      <div style={{ fontSize: theme.font.body14, lineHeight: theme.leading.body }}>{props.warning}</div>
      <div style={{ display: "flex", gap: theme.space(2), flexWrap: "wrap" }}>
        <Button size={size} onClick={() => setOpen(false)} disabled={props.busy}>
          Cancel
        </Button>
        <Button
          variant={props.danger ? "danger" : "primary"}
          size={size}
          armed={props.danger}
          busy={props.busy}
          aria-label={props.busy ? undefined : props.name}
          onClick={async () => {
            await props.onConfirm();
            setOpen(false);
          }}
        >
          {props.busy ? "Working…" : (props.confirmLabel ?? props.label)}
        </Button>
      </div>
    </div>
  );
}

/**
 * A file picker that looks and sizes like a secondary Button. The
 * browser's own file input is a small, unstyled target on phones, so it
 * lies see-through over its label, the whole of the tap target, and stays
 * in the page for keyboard and screen reader use. Inside the label, it
 * lets the focus ring show on the label (`.rvtt-choice` in globals.css),
 * where a keyboard user can see it. It covers the label rather than
 * shrinking to a pixel, so focus never lands on something that does not
 * show, which the accessibility sweep counts as a fault.
 *
 * It reads a `Held` group around it as Button does, so a held form's
 * picker looks locked and refuses picks. `busy` marks work its pick
 * started without disabling it, which would drop its focus: the caller
 * ignores a second pick meanwhile.
 */
export function FileButton(props: { label: string; accept: string; disabled?: boolean; busy?: boolean; size?: "md" | "sm"; style?: CSSProperties; onFile(file: File): void }) {
  const sm = props.size === "sm";
  const disabled = useHeld(props.disabled);
  return (
    <label
      className="rvtt-choice"
      aria-busy={props.busy ? true : undefined}
      style={{
        position: "relative",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        justifySelf: "start",
        minHeight: theme.touch,
        minWidth: theme.touch,
        padding: `0 ${theme.space(sm ? 3 : 4)}px`,
        borderRadius: theme.radius.md,
        fontSize: sm ? theme.font.body14 : theme.font.input,
        fontWeight: theme.weight.strong,
        fontFamily: theme.font.body,
        cursor: disabled || props.busy ? "default" : "pointer",
        ...buttonLook("secondary", { disabled }),
        ...props.style,
      }}
    >
      {props.label}
      <input
        type="file"
        accept={props.accept}
        // An empty title, or Chrome shows "No file chosen" on hover over the whole button.
        title=""
        disabled={disabled}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Cleared, so picking the same file again still fires a change.
          e.target.value = "";
          if (file) props.onFile(file);
        }}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", margin: 0, opacity: 0, cursor: "inherit" }}
      />
    </label>
  );
}

export type LinkNoun = "DM" | "player" | "invite" | "display";

/** The copy button's words after a copy: "DM link copied", "Player link copied". */
export function linkCopied(noun: LinkNoun): string {
  return `${noun.charAt(0).toUpperCase()}${noun.slice(1)} link copied`;
}

/**
 * A secret shown once, such as a new DM link: selectable, with copy and
 * share. Copying acts on the side of whatever the page is for, so both are
 * secondary, and each wears the icon that says what it does, a pair alike.
 * `noun` names the link in the buttons' words and the copied state, since a
 * page or panel can hold more than one link card. `size` is `sm` in a panel.
 */
export function SecretLink(props: { value: string; label: string; noun: LinkNoun; size?: "md" | "sm" }) {
  const [copied, setCopied] = useState<CopyResult | "failed" | null>(null);
  const shown = useRef<HTMLElement>(null);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  // The link may be replaced while shown, so a "Copied" would vouch for the old one.
  useEffect(() => setCopied(null), [props.value]);
  return (
    <div style={{ display: "grid", gap: theme.space(2) }}>
      <code
        ref={shown}
        aria-label={props.label}
        style={{
          display: "block",
          padding: theme.space(3),
          borderRadius: theme.radius.md,
          background: theme.color.bg,
          border: `${theme.line.border}px solid ${theme.color.border}`,
          fontFamily: theme.font.mono,
          fontSize: theme.font.body14,
          wordBreak: "break-all",
          userSelect: "all",
        }}
      >
        {props.value}
      </code>
      <div style={{ display: "flex", gap: theme.space(2), flexWrap: "wrap" }}>
        <Button
          size={props.size}
          icon="copy"
          // Members can show the player link's card twice, after a password change: one action in two places.
          data-rvtt-action={props.noun === "player" ? "copy-player-link" : undefined}
          onClick={() => {
            void copyText(props.value, shown.current).then(setCopied);
          }}
        >
          {copied === "copied" ? linkCopied(props.noun) : `Copy ${props.noun} link`}
        </Button>
        {canShare ? (
          <Button size={props.size} icon="share" data-rvtt-action={props.noun === "player" ? "share-player-link" : undefined} onClick={() => void navigator.share({ title: props.label, url: props.value }).catch(() => {})}>
            {`Share ${props.noun} link`}
          </Button>
        ) : null}
      </div>
      {copied === "selected" ? (
        <span role="status" style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>
          {SELECTED_NOTE}
        </span>
      ) : null}
    </div>
  );
}
