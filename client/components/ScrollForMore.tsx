import { theme } from "../lib/theme.ts";

/**
 * How tall the fade of "Scroll for more" stands over its box's foot: 24 px
 * of fade above the line, a 16 px line and 8 px under it. A control that
 * scrolls into view above the fade keeps this much clear of the foot
 * (features/attach/AttachButton.tsx).
 */
export const SCROLL_FOR_MORE_PX = theme.space(12);
/** The least it can stand: the line and the room under it, with no fade above. */
export const SCROLL_LINE_PX = theme.space(6);

/** Marks ScrollForMore's row, so a scroller can find its fade among its children. */
export const SCROLL_FADE_ATTR = "data-scroll-fade";

/**
 * "Scroll for more", laid over the foot of a box that scrolls while
 * anything is hidden below. It has no height of its own, so it never adds
 * to what scrolls, and screen readers skip it: they reach every control by
 * moving through them. The alerts column shows it too wherever it cuts
 * its cards short (features/encounter/FightAlerts.tsx), and so do a
 * popover (Popover.tsx) and a card over the map, over its last row
 * (kinds/ActionRow.tsx Foot). Its fade ends in `surface`, the color of the
 * boxes it covers. As wide as its box, so in a row that wraps it takes a
 * line of its own. At `edge` "top", first in its box, it lies over the
 * box's top instead, for a stack of toasts that keeps its newest, at its
 * foot, in view and hides the older above (pages/RoomToasts.tsx Toasts). `gap`
 * is the gap its box puts between its children, which it takes back: left
 * in, the gap counted as more to scroll to, and kept the words over cards
 * that all showed. `height` is a lower fade, down to SCROLL_LINE_PX, for a
 * box with a row it must keep off (canvas/barDock.ts fadeHeight).
 */
export function ScrollForMore(props: { inset?: number; edge?: "top" | "foot"; gap?: number; height?: number }) {
  // A sticky box keeps inside its scroller's padding: `inset` is that box's bottom padding, so the fade still lies on its foot.
  const inset = props.inset ?? 0;
  const top = props.edge === "top";
  const fade = (props.height ?? SCROLL_FOR_MORE_PX) - SCROLL_LINE_PX;
  return (
    <div aria-hidden {...{ [SCROLL_FADE_ATTR]: "" }} style={{ position: "sticky", ...(top ? { top: -inset } : { bottom: -inset }), width: "100%", height: 0, ...(props.gap === undefined ? null : { marginTop: -props.gap }), pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          ...(top ? { top: 0 } : { bottom: 0 }),
          padding: top ? `${theme.space(2)}px ${theme.space(3)}px ${fade}px` : `${fade}px ${theme.space(3)}px ${theme.space(2)}px`,
          // Solid a little under the line's top, however low the fade.
          background: `linear-gradient(${top ? "to top, " : ""}transparent, ${theme.color.surface} ${1.2 * fade}px)`,
          color: theme.color.textMuted,
          fontSize: theme.font.small,
          lineHeight: `${SCROLL_LINE_PX - theme.space(2)}px`,
          textAlign: "center",
        }}
      >
        Scroll for more
      </div>
    </div>
  );
}
