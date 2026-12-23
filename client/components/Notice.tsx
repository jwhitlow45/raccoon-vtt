import { useState, type CSSProperties, type ReactNode } from "react";
import { theme } from "../lib/theme.ts";
import { Button } from "./Button.tsx";
import { NOTICE_TONES, type NoticeTone } from "./tones.ts";

export type { NoticeTone } from "./tones.ts";

/**
 * One look for toasts and banners (docs/design/design-v1-visual.md 2.3): info on a
 * raised fill, warning ("Reconnecting…") and danger ("You are offline") on
 * their dark fills with an outline in the tone, and the highlight, cream
 * with ink text, for "You are viewing as Pat". 14 px text, an optional
 * leading mark (the connection dot), and an optional action at the right.
 *
 * The highlight sets `--rvtt-focus` and `--rvtt-focus-edge` to ink, so a
 * control inside it, such as the preview's Exit, shows a focus ring that
 * reads on cream, where the accent ring would not (globals.css).
 *
 * `float` is for a notice over the map: it adds the floating shadow and
 * stacks in the notice layer under the top bar, which the caller places.
 * An inline notice has no shadow. `role` is the caller's: "status" for
 * news, "alert" for what needs attention now.
 *
 * `compact` is a notice that lasts over the map on a short screen
 * (docs/design/design-v1-layout-hierarchy.md, the bar dock review's follow-up):
 * one line, its words cut short with an ellipsis, its actions in the same
 * row, and More to read the rest. Taller, a Reconnecting or Starting view
 * notice stood over the tool's buttons and the toolbar of a 480 x 320
 * phone at 130%. The whole text stays in the page, so a screen reader
 * hears all of it either way.
 *
 * `lead` is the first sentence where that is the news, such as "Thistle is
 * dying.", in bold. Compact, it takes two lines where it needs them, which
 * fit in the height the row's buttons have already, and the rest shows
 * beside or under it, cut short, only where a line is left for it.
 *
 * Where a compact row leaves the words under WORDS_MIN, as beside a small
 * phone's sideways sheet, the buttons go under them. Opened with More, the
 * words scroll in what the room over the toolbar leaves them (NOTICE_ROOM,
 * set by whoever places the notice), so Less and the action stay on the
 * screen. In an upright sheet's notices, a box of its own that scrolls
 * (pages/modalSlot.tsx), a swipe on the words scrolls that box down to them.
 *
 * `wraps` sets the action of a notice that is not compact under its words
 * where the two do not share a line. The action then has one parent in
 * both forms, so a button in it keeps its focus as the form changes.
 * Compact, such a notice with no `lead` keeps WRAPS_WORDS of its line for
 * the words, more than WORDS_MIN, and an action with no room left beside
 * them goes under the line, its buttons under one another where they must.
 * Otherwise two buttons on a narrow phone left the words no room to read.
 */
export function Notice(props: {
  tone?: NoticeTone;
  float?: boolean;
  role?: "status" | "alert";
  leading?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  lead?: ReactNode;
  wraps?: boolean;
  children: ReactNode;
  style?: CSSProperties;
}) {
  const tone = NOTICE_TONES[props.tone ?? "info"];
  const [more, setMore] = useState(false);
  const cut = props.compact === true && !more;
  return (
    <div
      role={props.role}
      style={{
        display: "flex",
        flexWrap: props.wraps || props.compact ? "wrap" : undefined,
        alignItems: "center",
        gap: theme.space(2),
        padding: props.compact ? `${theme.space(1)}px ${theme.space(2)}px` : `${theme.space(2)}px ${theme.space(3)}px`,
        borderRadius: theme.radius.md,
        border: `${theme.line.border}px solid ${tone.outline}`,
        background: tone.fill,
        color: tone.text,
        fontSize: theme.font.body14,
        lineHeight: theme.leading.body,
        boxShadow: props.float ? theme.shadow.float : undefined,
        // The same ink for a control with an accent fill or edge inside (looks.ts FOCUS_ON_ACCENT), which would otherwise ring in the page's text color.
        ...(tone.focus ? { ["--rvtt-focus" as string]: tone.focus, ["--rvtt-focus-edge" as string]: tone.focus } : null),
        ...props.style,
      }}
    >
      {props.leading}
      {cut && props.lead !== undefined ? (
        // Two lines at most: the rest wraps to a third, out of sight, where the lead fills both.
        <div style={{ ...COMPACT_WORDS, display: "flex", flexWrap: "wrap", columnGap: "0.3em", maxHeight: `${2 * theme.leading.body}em`, overflow: "hidden" }}>
          <strong style={{ ...LEAD, maxWidth: "100%" }}>{props.lead}</strong>
          <span style={{ flex: "1 1 6em", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{props.children}</span>
        </div>
      ) : (
        <div style={{ ...(cut ? (props.wraps ? WRAPS_WORDS : COMPACT_WORDS) : props.compact ? OPENED : { flex: props.wraps ? "1 1 14em" : 1, minWidth: 0 }), ...(cut ? { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } : null) }}>
          {props.lead !== undefined ? (
            <>
              <strong>{props.lead}</strong>{" "}
            </>
          ) : null}
          {props.children}
        </div>
      )}
      {props.compact || props.action ? (
        // One group in both forms, so More and the action go under the words together.
        <div style={{ display: "flex", gap: theme.space(2), ...(props.compact ? { flex: "0 1 auto", maxWidth: "100%", marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end" } : props.wraps ? { flex: "0 1 auto", minWidth: 0, flexWrap: "wrap" } : { flex: "none" }) }}>
          {props.compact ? (
            <Button size="sm" variant="quiet" expanded={more} onClick={() => setMore((m) => !m)} style={{ flex: "none", color: "inherit" }}>
              {more ? "Less" : "More"}
            </Button>
          ) : null}
          {props.action}
        </div>
      ) : null}
    </div>
  );
}

const LEAD: CSSProperties = { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" };

/** The least width the words of a compact notice keep beside its buttons: "Thistle is" on one line. An upright 320 px sheet at 130% leaves them about 86 px, and its capped box has no room for a second row. */
const WORDS_MIN = 72;
const COMPACT_WORDS: CSSProperties = { flex: `1 1 ${WORDS_MIN}px`, minWidth: 0 };
/** What the words of a compact notice that `wraps`, with no `lead`, keep of their line before its action goes under them: "Only you see Crypt", or a like start. */
const WRAPS_WORDS: CSSProperties = { flex: "1 1 8em", minWidth: 0 };

/** The height a lasting notice has where it stands, as a CSS variable of that place. */
export const NOTICE_ROOM = "--rvtt-notice-room";
/** What an opened compact notice needs beside its words: its padding and edges, and a row of buttons under them with its gap. */
const AROUND_WORDS = 2 * theme.space(1) + 2 * theme.line.border + theme.touch + theme.space(2);
/** The least width of opened words beside the buttons: "unconscious" whole. A longer name breaks. */
const OPENED_MIN = "8em";
/** Two lines at least, so a place with next to no room still shows words. No `overscrollBehavior`: where the words need no scroll of their own, it would keep a swipe on them from the box around the notice. */
const OPENED: CSSProperties = { flex: `1 1 ${OPENED_MIN}`, minWidth: 0, overflowWrap: "anywhere", maxHeight: `max(${2 * theme.leading.body}em, calc(var(${NOTICE_ROOM}, 100vh) - ${AROUND_WORDS}px))`, overflowY: "auto" };
