import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useHeld } from "../../components/Held.tsx";
import { Act, Acts, Remove, RemoveStep, Together, type RemoveSign } from "../../components/kinds/index.ts";
import { buttonLook } from "../../components/looks.ts";
import { copyText, SELECTED_NOTE, type CopyResult } from "../../lib/clipboard.ts";
import { theme } from "../../lib/theme.ts";
import { EndRow } from "./EndRow.tsx";

/**
 * Small form pieces the DM tools, settings and members panels share. Every
 * control is at least 44 px tall and works by tap alone (design 14.4).
 * Sections, help lines, notices and the radio cards come from the shared
 * kit (components/Panel.tsx, Notice.tsx, RadioCards.tsx).
 */

/**
 * A Remove that asks in a step: at the right end of its line, with what it is
 * about at the left (`children`), and the question under that. The button
 * that asks stays where it is, and the answer stands lower, so the second tap
 * of a double tap answers nothing.
 */
export function ConfirmAction(props: {
  label: string;
  /** The accessible name where the words alone would stand twice on a surface, such as one row's Sign out. It begins with the words. */
  name?: string;
  confirmLabel?: string;
  sign?: RemoveSign;
  warning: ReactNode;
  busy?: boolean;
  /** Said once to a screen reader while it works ("Signing out"). */
  busyWords?: string;
  disabled?: boolean;
  /** The room search's anchor id (features/search/entry.ts), on the first button, whose press opens the confirm. */
  search?: string;
  /** The anchor id of the field that turns it on, where the room search lands focus while it is off (entry.ts SEARCH_OFF_ATTR). */
  searchOff?: string;
  children?: ReactNode;
  onConfirm(): void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const { ref, focus } = useStepFocusAgain();
  return (
    <Together>
      <EndRow
        end={
          <Remove asks="step" sign={props.sign} aria-label={props.name} aria-expanded={open} search={props.search} data-search-off={props.searchOff} disabled={props.disabled || (props.busy === true && !open)} onRemove={() => (open ? focus() : setOpen(true))}>
            {props.label}
          </Remove>
        }
      >
        {props.children}
      </EndRow>
      {open ? (
        <div ref={ref}>
          <RemoveStep
            sign={props.sign}
            lost={props.warning}
            busy={props.busy ?? false}
            busyWords={props.busyWords ?? "Working"}
            onLeave={() => setOpen(false)}
            onRemove={async () => {
              await props.onConfirm();
              setOpen(false);
            }}
          >
            {props.confirmLabel ?? props.label}
          </RemoveStep>
        </div>
      ) : null}
    </Together>
  );
}

/** Pressed again while its question stands, a Remove leads back to the question. */
export function useStepFocusAgain(): { ref: RefObject<HTMLDivElement | null>; focus(): void } {
  const ref = useRef<HTMLDivElement>(null);
  return { ref, focus: () => ref.current?.querySelector<HTMLElement>('[role="group"]')?.focus() };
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
 * share, and nothing here is a Main, since copying acts on the side of
 * whatever the page is for. `noun` names the link in the buttons' words and
 * the copied state, since a page or panel can hold more than one link card.
 */
export function SecretLink(props: { value: string; label: string; noun: LinkNoun }) {
  const { noun } = props;
  const [copied, setCopied] = useState<CopyResult | "failed" | null>(null);
  const shown = useRef<HTMLElement>(null);
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  // The link may be replaced while shown, so a "Copied" would vouch for the old one.
  useEffect(() => setCopied(null), [props.value]);
  return (
    <Together>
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
      <Acts>
        <Act
          icon="copy"
          faces={[{ icon: "copy", words: `Copy ${noun} link` }, { icon: "copy", words: linkCopied(noun) }]}
          // Members can show the player link's card twice, after a password change: one action in two places.
          data-rvtt-action={noun === "player" ? "copy-player-link" : undefined}
          onClick={() => {
            void copyText(props.value, shown.current).then(setCopied);
          }}
        >
          {copied === "copied" ? linkCopied(noun) : `Copy ${noun} link`}
        </Act>
        {canShare ? (
          <Act icon="share" data-rvtt-action={noun === "player" ? "share-player-link" : undefined} onClick={() => void navigator.share({ title: props.label, url: props.value }).catch(() => {})}>
            {`Share ${noun} link`}
          </Act>
        ) : null}
      </Acts>
      {copied === "selected" ? (
        <span role="status" style={{ fontSize: theme.font.small, color: theme.color.textMuted }}>
          {SELECTED_NOTE}
        </span>
      ) : null}
    </Together>
  );
}
