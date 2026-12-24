import { useEffect, useState, type CSSProperties } from "react";
import { theme } from "../lib/theme.ts";

/**
 * The one way the client says it is working (design section 14.1): a
 * spinner and a short sentence, shown only once a wait has lasted
 * SHOW_DELAY_MS, so a quick answer never flashes it. Nothing here animates
 * unless it is on screen, and it is on screen only while something loads.
 * A button that starts slow work says so in its own label instead, at
 * once, and ignores a second tap while it is busy. The controls by kind
 * (kinds/Press.tsx) keep their words and show the spinner alone.
 */

export const SHOW_DELAY_MS = 200;

/**
 * True once `active` has stayed true for `ms`. False again the moment it ends.
 * No delay means true from the first render: a caller passes 0 when it has
 * already waited the shared delay itself, so a timer would only add a frame
 * with nothing on screen.
 */
export function useDelayed(active: boolean, ms: number = SHOW_DELAY_MS): boolean {
  const [due, setDue] = useState(false);
  useEffect(() => {
    if (!active || ms <= 0) {
      setDue(false);
      return;
    }
    const timer = setTimeout(() => setDue(true), ms);
    return () => clearTimeout(timer);
  }, [active, ms]);
  return active && (ms <= 0 || due);
}

/** The still mark: eight dots, 9 units from the middle of the 24 unit box, clockwise from the top. Told by size and not by strength, so each keeps the full contrast. */
const STILL_DOTS = [
  [12, 3, 2.75],
  [18.36, 5.64, 1],
  [21, 12, 1.1],
  [18.36, 18.36, 1.3],
  [12, 21, 1.6],
  [5.64, 18.36, 1.9],
  [3, 12, 2.2],
  [5.64, 5.64, 2.5],
] as const;

/**
 * A ring with a turning arc. It turns by a CSS animation (globals.css), which
 * runs on the compositor and so keeps turning while the page is busy.
 * People who ask for reduced motion see a still circle of dots in the same
 * box, from large to small as if it turned. An arc that stands still reads as
 * a letter C before the words, and three dots in a row, where they take the
 * place of a bin or another icon alone, as the sign that opens a menu.
 */
export function Spinner(props: { size?: number; label?: string }) {
  const size = props.size ?? 16;
  return (
    <svg
      className="rvtt-spin"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : true}
      style={{ flex: "none", display: "block" }}
    >
      <g className="rvtt-spin-arc">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
        <path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </g>
      {/* The dots shrink on their way around, so what is painted stands high and to the left of their circle. Moved by that, it is in the middle of the box, on the line of the words beside it. */}
      <g className="rvtt-spin-dots" fill="currentColor" transform="translate(0.55 0.575)">
        {STILL_DOTS.map(([cx, cy, r]) => (
          <circle key={r} cx={cx} cy={cy} r={r} />
        ))}
      </g>
    </svg>
  );
}

/**
 * A spinner and a sentence ("Loading the monsters…"), after the delay. The
 * caller keeps it mounted only while something loads, or passes `active`.
 * It is a status, so its words are read out as they change. `live` false
 * draws the same line without that, for a line that changes too often to
 * hear, such as a count of pages, whose owner says its start and its end
 * in a status line of its own, or for a line that sits inside a live region
 * its owner already keeps mounted.
 *
 * `small` is the same wait at a help line's size, for a wait inside help or
 * an options line (docs/design/design-v1-design-pass.md 4.4). It is a `span`, so it
 * fits inside the `p` or `span` that holds it, where a `div` would not.
 */
export function Loading(props: { text: string; detail?: string | null; active?: boolean; delay?: number; live?: boolean; small?: boolean; style?: CSSProperties }) {
  const shown = useDelayed(props.active ?? true, props.delay);
  if (!shown) return null;
  if (props.small) {
    return (
      <span
        role={props.live === false ? undefined : "status"}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: theme.space(1),
          minWidth: 0,
          color: theme.color.textMuted,
          fontSize: theme.font.small,
          lineHeight: theme.leading.body,
          ...props.style,
        }}
      >
        <Spinner size={theme.icon.sm} />
        <span style={{ minWidth: 0 }}>
          {props.text}
          {props.detail ? <span style={{ display: "block" }}>{props.detail}</span> : null}
        </span>
      </span>
    );
  }
  return (
    <div
      role={props.live === false ? undefined : "status"}
      style={{
        display: "flex",
        alignItems: "center",
        gap: theme.space(2),
        color: theme.color.textMuted,
        fontSize: theme.font.body14,
        ...props.style,
      }}
    >
      <Spinner size={18} />
      <span style={{ minWidth: 0 }}>
        {props.text}
        {props.detail ? <span style={{ display: "block", fontSize: theme.font.small }}>{props.detail}</span> : null}
      </span>
    </div>
  );
}
