import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { theme } from "../lib/theme.ts";
import { Icon } from "./Icon.tsx";
import { wear } from "./kinds/look.ts";
import { SIGNS } from "./kinds/signs.ts";
import { rises } from "./rowsInPlace.ts";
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
 * It comes up by itself, so it takes no press at first (rowsInPlace.ts
 * `rises`). An inline notice has no shadow. `role` is the caller's: "status" for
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
 * (pages/modalSlot.tsx), an opened notice comes into view whole, and that
 * box makes room for it (`data-rvtt-notice-opened`).
 *
 * `wraps` sets the action of a notice that is not compact under its words
 * where the two do not share a line. The action then has one parent in
 * both forms, so a button in it keeps its focus as the form changes.
 *
 * Compact, a notice that `wraps` with no `lead` has long words and buttons
 * of its own to fit, so it has a shape of its own. More stands beside the
 * words, which take the two lines that fit in its height, and the action
 * goes under both where the line has no room for it, its buttons on one
 * line, a long label on two where it must. On two lines of buttons, Not now
 * ran under the foot of an upright sheet's notices at 320 px and 130%
 * (sheetCap.ts sheetNoticesCap). With More among them, three buttons beside a
 * small phone's sideways sheet took three rows under the words and stood
 * over the toolbar. Cut or opened, all of it is one box that scrolls in
 * NOTICE_ROOM, since a cap on the words alone cannot know how many rows
 * the buttons take. More stays where it was as it turns to Less.
 *
 * `moreIfCut` leaves More out there while the words are whole without it. A
 * phone held sideways with a card open has two lines for "Players can't see
 * any of Crypt yet: nothing is revealed." only in More's own room.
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
  moreIfCut?: boolean;
  children: ReactNode;
  style?: CSSProperties;
}) {
  const tone = NOTICE_TONES[props.tone ?? "info"];
  const [more, setMore] = useState(false);
  const cut = props.compact === true && !more;
  const opened = props.compact === true && more;
  const root = useRef<HTMLDivElement>(null);
  const float = props.float === true;
  useLayoutEffect(() => (float ? rises(root.current) : undefined), [float]);
  useLayoutEffect(() => {
    if (opened) showInSheet(root.current);
  }, [opened]);
  const whole = props.compact === true && props.wraps === true && props.lead === undefined;
  const toggle = props.compact ? (
    <MoreOrLess more={more} onClick={() => setMore((m) => !m)} />
  ) : null;
  return (
    <div
      ref={root}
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
        ...(whole ? WHOLE : null),
        ...props.style,
      }}
      data-rvtt-notice-opened={opened ? "" : undefined}
      // An upright sheet's notices take the room its row of buttons needs (globals.css).
      data-notice-rows={whole ? "" : undefined}
    >
      {props.leading}
      {whole ? (
        <div style={{ ...WHOLE_LINE, alignItems: cut ? "center" : "flex-start" }}>
          <div style={cut ? WHOLE_CUT : WHOLE_WORDS}>{props.children}</div>
          {props.moreIfCut ? <IfCut opened={opened}>{toggle}</IfCut> : toggle}
        </div>
      ) : cut && props.lead !== undefined ? (
        // Two lines at most: the rest wraps to a third, out of sight, where the lead fills both.
        <div style={{ ...COMPACT_WORDS, display: "flex", flexWrap: "wrap", columnGap: "0.3em", maxHeight: `${2 * theme.leading.body}em`, overflow: "hidden" }}>
          <strong style={{ ...LEAD, maxWidth: "100%" }}>{props.lead}</strong>
          <span style={{ flex: "1 1 6em", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{props.children}</span>
        </div>
      ) : (
        <div style={{ ...(cut ? COMPACT_WORDS : props.compact ? OPENED : { flex: props.wraps ? "1 1 14em" : 1, minWidth: 0 }), ...(cut ? { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } : null) }}>
          {props.lead !== undefined ? (
            <>
              <strong>{props.lead}</strong>{" "}
            </>
          ) : null}
          {props.children}
        </div>
      )}
      {props.compact || props.action ? (
        // One group in both forms, so the action keeps its element, and More goes under the words with it but where it stands beside them.
        <div style={{ display: "flex", gap: theme.space(2), ...(props.compact && !whole ? { flex: "0 1 auto", maxWidth: "100%", marginLeft: "auto", flexWrap: "wrap", justifyContent: "flex-end" } : whole ? SHARES : props.wraps ? WRAPS : { flex: "none" }) }}>
          {whole ? null : toggle}
          {props.action}
        </div>
      ) : null}
    </div>
  );
}

/** Holds More, and shows it while the words before it are cut without it. It stays while the words are opened and while it has the focus. */
function IfCut(props: { opened: boolean; children: ReactNode }) {
  const { opened } = props;
  const box = useRef<HTMLSpanElement>(null);
  // After every draw, since the words may be others, and as their room changes. Measured with More away, or the room it takes would keep it here.
  useLayoutEffect(() => {
    const el = box.current!;
    const words = el.previousElementSibling!;
    const measure = () => {
      if (opened || el.contains(document.activeElement)) return;
      el.style.display = "none";
      if (words.scrollHeight > words.clientHeight + 1) el.style.display = "flex";
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el.parentElement!);
    return () => watch.disconnect();
  });
  return (
    <span ref={box} style={{ flex: "none", display: "flex" }}>
      {props.children}
    </span>
  );
}

/** How much of its ink, in percent, a notice's fill takes under More. */
export const INK_UNDER_MORE = 12;
/**
 * What a mouse and a press change on More. The kind's own fill for them is
 * the page's raised one, which on cream is dark under dark words, and on an
 * info notice is the fill it stands on already.
 */
const OWN_INK = Object.fromEntries(
  (["hover", "press"] as const).flatMap((on) => [
    [`--kind-${on}-words`, "inherit"],
    [`--kind-${on}-fill`, `color-mix(in srgb, currentColor ${INK_UNDER_MORE}%, transparent)`],
    [`--kind-${on}-edge`, on === "press" ? "currentColor" : "transparent"],
  ]),
);

/** An Open without its box, as narrow as it can be, since each px here is taken from the words: its arrow is as small and as close as a round chip's (pages/ChipMenus.tsx), or a 320 px phone at 130% would put OK on a line of its own. In the notice's own ink, which on cream is dark, and a part of that ink is its fill under a mouse too. */
function MoreOrLess(props: { more: boolean; onClick(): void }) {
  const { style, ...marks } = wear("openIcon");
  return (
    <button
      type="button"
      {...marks}
      aria-expanded={props.more}
      onClick={props.onClick}
      style={{ ...style, flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 1, paddingInline: theme.space(1), color: "inherit", fontSize: theme.font.body14, ...OWN_INK }}
    >
      {props.more ? "Less" : "More"}
      <Icon name={props.more ? SIGNS.opened : SIGNS.opens} size={14} />
    </button>
  );
}

/** An action with its buttons under one another from the left where they must, their edges in line. */
const WRAPS: CSSProperties = { flex: "0 1 auto", minWidth: 0, flexWrap: "wrap" };

/** An action whose buttons share one line, which the caller lets shrink. */
const SHARES: CSSProperties = { flex: "0 1 auto", minWidth: 0 };

const LEAD: CSSProperties = { display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" };

/** The least width the words of a compact notice keep beside its buttons: "Thistle is" on one line. An upright 320 px sheet at 130% leaves them little more, and its capped box has no room for a second row. */
const WORDS_MIN = 72;
const COMPACT_WORDS: CSSProperties = { flex: `1 1 ${WORDS_MIN}px`, minWidth: 0 };

/**
 * How far the notices' box in a sheet scrolls to show a notice: to its top
 * where any of it is out of view, so its first words show even where the
 * box is too low for all of it. Edges in px of the screen.
 */
export function noticeScroll(notice: { top: number; bottom: number }, box: { top: number; bottom: number }): number {
  return notice.top >= box.top - 1 && notice.bottom <= box.bottom + 1 ? 0 : notice.top - box.top;
}

/** Shows a notice whose words just changed in its sheet's notices (pages/modalSlot.tsx), and scrolls nothing else. Over the map it stands in full, so there it does nothing. */
export function showInSheet(notice: HTMLElement | null): void {
  const box = notice?.closest<HTMLElement>("[data-rvtt-modal-notices]");
  if (!notice || !box) return;
  const by = noticeScroll(notice.getBoundingClientRect(), box.getBoundingClientRect());
  if (by !== 0) box.scrollTop += by / (box.currentCSSZoom ?? 1);
}

/** The height a lasting notice has where it stands, as a CSS variable of that place. */
export const NOTICE_ROOM = "--rvtt-notice-room";
/** What an opened compact notice needs beside its words: its padding and edges, and a row of buttons under them with its gap. */
const AROUND_WORDS = 2 * theme.space(1) + 2 * theme.line.border + theme.touch + theme.space(2);
/** The least width of opened words beside the buttons: "unconscious" whole. A longer name breaks. */
const OPENED_MIN = "8em";
/** Two lines at least, so a place with next to no room still shows words. No `overscrollBehavior`: where the words need no scroll of their own, it would keep a swipe on them from the box around the notice. */
const OPENED: CSSProperties = { flex: `1 1 ${OPENED_MIN}`, minWidth: 0, overflowWrap: "anywhere", maxHeight: `max(${2 * theme.leading.body}em, calc(var(${NOTICE_ROOM}, 100vh) - ${AROUND_WORDS}px))`, overflowY: "auto" };

/** The height of a compact notice on one line: the touch size with the padding and edges. */
export const NOTICE_LINE = theme.touch + 2 * theme.space(1) + 2 * theme.line.border;
/** A whole notice's room, and at least its first line's. At the top, so the buttons stay where they are as More makes the words taller. */
const WHOLE: CSSProperties = { alignItems: "flex-start", maxHeight: `max(${NOTICE_LINE}px, var(${NOTICE_ROOM}, 100vh))`, overflowY: "auto" };
/** The words with More. 13em is More, the gap and 8em of words: "Only you see Crypt", or a like start, before the action goes under them. As high as the buttons without More too, so the words stand level with them. */
const WHOLE_LINE: CSSProperties = { display: "flex", gap: theme.space(2), flex: "1 1 13em", minWidth: 0, minHeight: theme.touch };
/** Fewer than three lines stand level with the buttons, in both forms. */
const WHOLE_WORDS: CSSProperties = { flex: 1, minWidth: 0, minHeight: theme.touch, display: "flex", flexDirection: "column", justifyContent: "center", overflowWrap: "anywhere" };
const WHOLE_CUT: CSSProperties = { flex: 1, minWidth: 0, display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: 2, overflow: "hidden" };
