import { useId, type CSSProperties, type ReactNode } from "react";
import { termMeaning, termWords, type TermId } from "../features/help/terms.ts";
import { uiScale } from "../features/device/settings.ts";
import { theme } from "../lib/theme.ts";
import { Popover, usePopover, type PopoverHandle, type Rect } from "./Popover.tsx";

/** What the press needs above and below one line of the words' own text for the 44 px touch size, in `lh` as SheetLink.tsx's is. */
const REACH = `calc((${theme.touch}px - 1lh) / 2)`;

/**
 * The popover stands off the words, not off the press around them: the
 * shared gap less the reach past a line of body text.
 */
const GAP = theme.layout.popover.gap - Math.round((theme.touch - theme.font.body14 * theme.leading.body) / 2);

/** Where it opens: on either side of its word, and never over the number it explains. */
export const TERM_PLACE = { side: "below", flip: true, keepClear: true, gap: GAP } as const;

/** The widest a meaning's lines run, so it stands as a small card beside its word. */
const MEANING_WIDTH = 240;

function screenBound(): Rect {
  const scale = uiScale();
  return { left: 0, top: 0, right: window.innerWidth / scale, bottom: window.innerHeight / scale };
}

export type TermProps = {
  term: TermId;
  /** The word on the line: "PP", or the term's own name. */
  word: string;
  /** The number after the word, which its name and its popover hold too. */
  value?: string;
  /** The word's own look where it differs from the line's. */
  wordStyle?: CSSProperties;
  style?: CSSProperties;
};

/**
 * A word on a line that explains itself: it looks like the text it is, with
 * a dotted line under it, and a press opens its full name, its number and
 * its meaning.
 *
 * Its press reaches the touch size above and below without making the line
 * taller. The words are positioned and the reach is not, so where two such
 * lines stand close, each keeps its own words and gives way to the other's.
 */
export function Term(props: TermProps) {
  const { button, popover } = useTerm(props);
  return (
    <>
      {button}
      {popover}
    </>
  );
}

/** The same in two parts, for a word inside a heading, whose name would take in the popover's words. Draw the popover right after the heading. */
export function useTerm(props: TermProps): { button: ReactNode; popover: ReactNode } {
  const handle = usePopover({ kind: "dialog" });
  const { full, spoken } = termWords(props.term, props.word, props.value ?? null);
  const button = (
    <button
      type="button"
      {...handle.anchorProps}
      aria-label={spoken}
      // The token's window and its panel explain the same number.
      data-rvtt-action={`explain:${full}`}
      title={full === spoken ? undefined : full}
      style={{
        display: "inline-flex",
        boxSizing: "border-box",
        padding: `${REACH} 0`,
        marginBlock: `calc(-1 * ${REACH})`,
        background: "transparent",
        border: "none",
        color: "inherit",
        font: "inherit",
        letterSpacing: "inherit",
        textTransform: "inherit",
        textAlign: "start",
        whiteSpace: "nowrap",
        cursor: "pointer",
        ...props.style,
      }}
    >
      <span style={{ display: "inline-flex", alignItems: "center", gap: theme.space(1), position: "relative" }}>
        <span style={{ textDecoration: `underline dotted ${theme.color.textMuted}`, textUnderlineOffset: 3, ...props.wordStyle }}>{props.word}</span>
        {props.value === undefined ? null : (
          <>
            {/* The row draws no space, but without one the shown words read "PP11", which the button's name does not hold (WCAG 2.5.3). */}
            {" "}
            <strong>{props.value}</strong>
          </>
        )}
      </span>
    </button>
  );
  return { button, popover: <TermPopover handle={handle} term={props.term} full={full} /> };
}

/** What the word opens: its full name with its number, and its meaning. */
export function TermPopover(props: { handle: PopoverHandle; term: TermId; full: string }) {
  const meaningId = useId();
  return (
    <Popover handle={props.handle} {...TERM_PLACE} bound={screenBound} label={props.full} describedBy={meaningId}>
      <div style={{ ...POPOVER_TEXT, display: "grid", gap: theme.space(1), maxWidth: MEANING_WIDTH }}>
        <strong style={{ fontSize: theme.font.input, lineHeight: theme.leading.tight }}>{props.full}</strong>
        <span id={meaningId}>{termMeaning(props.term, null)}</span>
      </div>
    </Popover>
  );
}

/** A popover stands in its word's own place in the page, so its text starts from the body's look rather than a heading's capitals or a number's unbroken line. */
export const POPOVER_TEXT: CSSProperties = {
  fontSize: theme.font.body14,
  fontWeight: "normal",
  lineHeight: theme.leading.body,
  letterSpacing: "normal",
  textTransform: "none",
  textAlign: "start",
  whiteSpace: "normal",
};
