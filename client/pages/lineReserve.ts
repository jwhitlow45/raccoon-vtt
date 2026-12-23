/**
 * The height the map keeps clear for the tool's line (features/measure/controls.tsx
 * OptionsLine), as useOptionsBox (Room.tsx) sees the line draw. A hint
 * wraps to as many lines as its words need and a drag's reading takes one,
 * so a reserve that followed the line would refit the map under the pointer
 * as a drag starts. It keeps the tallest the line has stood instead, for as
 * long as the same tool stays picked on a map as wide. A pane at the map's
 * foot stands on the line as it is (`now`), since a phone on its side has no
 * height to spare for a hint that has gone.
 */

/** The line as drawn, in screen px. `least` is its height were its words on one line. */
export type LineBox = { height: number; least: number };

export type LineSeen = {
  /** What the tallest height holds for: the tool, the map's width and the options' arrangement. */
  key: string;
  /** Null with no line at all: the tool has none now, or its options are tucked. */
  line: LineBox | null;
  /** Off while a popover hides the line or a tap has opened it, both passing overlays the map does not answer. */
  shown: boolean;
  /** A pointer is down, so a taller line waits: a warning a drag brings up must not move the map under it either. */
  pressed: boolean;
};

export const NO_LINE: LineBox = { height: 0, least: 0 };

/** `box` is what the map keeps clear, and `now` the line's height when it last showed with no pointer down. */
type Held = { key: string | null; box: LineBox; now: number };

export const NOTHING_HELD: Held = { key: null, box: NO_LINE, now: 0 };

export function nextReserve(held: Held, seen: LineSeen): Held {
  if (seen.line === null) return NOTHING_HELD;
  if (!seen.shown) return held;
  const now = seen.line.height;
  if (held.key !== seen.key) return { key: seen.key, box: seen.line, now };
  if (seen.pressed) return held;
  return { key: seen.key, box: { height: Math.max(held.box.height, now), least: seen.line.least }, now };
}

/** How many lines a hint may wrap to, so it covers no more than `room`, in layout px. One at least, however little room there is. */
export function linesIn(room: number, line: { height: number; around: number }): number {
  return Math.max(1, Math.floor((room - line.around) / line.height));
}
