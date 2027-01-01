import { useEffect, useRef, useState, type ReactNode } from "react";
import { Act, Acts, Remove, RemoveStep, Together, type RemoveSign } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { useQuestionUnder } from "../../components/questionUnder.ts";
import { copyText, SELECTED_NOTE, type CopyResult } from "../../lib/clipboard.ts";
import { theme } from "../../lib/theme.ts";
import { EndRow } from "./EndRow.tsx";
import { capitalized } from "#shared/text.ts";

/**
 * Small form pieces the DM tools, settings and members panels share. Every
 * control is at least 44 px tall and works by tap alone (design 14.4).
 * Sections, help lines, notices and the radio cards come from the shared
 * kit (components/Panel.tsx, Notice.tsx, RadioCards.tsx).
 */

/**
 * A Remove that asks in a step: at the right end of its line, with what it is
 * about at the left (`children`), and the question under that, whose red
 * button never comes up where the finger was (components/questionUnder.ts).
 */
export function ConfirmAction(props: {
  /** What the answer acts on, and what its words name (components/kinds/asking.ts aboutOf). */
  about: string;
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
  /** Why it can't be done for now, which stands under its line, or over the two buttons of a question that is open. */
  why?: string;
  /** The room search's anchor id (features/search/entry.ts), on the first button, whose press opens the confirm. */
  search?: string;
  /** The anchor id of the field that turns it on, where the room search lands focus while it is off (entry.ts SEARCH_OFF_ATTR). */
  searchOff?: string;
  children?: ReactNode;
  onConfirm(): void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const question = useQuestionUnder(open ? "asks" : null);
  return (
    <div {...question.around}>
      <Together>
        <EndRow
          end={
            <Remove asks="step" sign={props.sign} aria-label={props.name} aria-expanded={open} search={props.search} data-search-off={props.searchOff} disabled={props.disabled || (props.busy === true && !open)} why={props.why} onRemove={() => (open ? question.again() : setOpen(true))}>
              {props.label}
            </Remove>
          }
        >
          {props.children}
        </EndRow>
        {open ? (
          <div ref={question.step}>
            <RemoveStep
              about={props.about}
              sign={props.sign}
              lost={props.warning}
              busy={props.busy ?? false}
              busyWords={props.busyWords ?? "Working"}
              why={props.why}
              onLeave={() => setOpen(false)}
              onRemove={async () => {
                await props.onConfirm();
                setOpen(false);
              }}
            >
              {props.confirmLabel ?? props.label}
            </RemoveStep>
          </div>
        ) : props.why ? (
          <Help>{props.why}</Help>
        ) : null}
      </Together>
    </div>
  );
}

export type LinkNoun = "DM" | "player" | "invite" | "display";

/** The copy button's words after a copy: "DM link copied", "Player link copied". */
export function linkCopied(noun: LinkNoun): string {
  return `${capitalized(noun)} link copied`;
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
