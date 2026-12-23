import { measureLabel } from "../../canvas/measureText.ts";
import { theme } from "../../lib/theme.ts";
import { HP_MODES, type HpMode } from "./hpInput.ts";

/*
 * Which of an HP entry's words fit (HpSection.tsx HpEntry): its modes'
 * whole ones, "Set HP" and "Temp HP", and its field's whole hint. Every
 * width is in the entry's own px, before the interface size's zoom, as the
 * words are measured, so the answer holds at any size.
 */

/** Under this many px the modes go two by two (globals.css `.rvtt-even-choices`). */
const TWO_BY_TWO = 210;

/** An option's own padding and border, and the gap between two (components/Segmented.tsx `even`). */
const OPTION = 2 * theme.space(1) + 2 * theme.line.border;
const GAP = theme.space(1);

/** What the empty field asks for in each mode. */
export const FIELD_HINT: Record<HpMode, string> = { damage: "7 or 10 fire", heal: "5 or +5", set: "New HP, such as 20", temp: "Temp HP, such as 5" };

type Measure = (words: string, px: number) => number;

/**
 * Whether the modes keep their whole words in an entry `width` px wide.
 * "Set" and "Temp" alone leave the reader to guess of what. Four in a row
 * share what room their words leave, so only the sum counts, and in two rows
 * each has half.
 */
export function wholeModesFit(width: number, measure: Measure = measureLabel): boolean {
  const options = HP_MODES.map((m) => Math.max(theme.touch, measure(m.label, theme.font.body14) + OPTION));
  if (width < TWO_BY_TWO) return Math.max(...options) <= width / 2 - GAP;
  return options.reduce((sum, option) => sum + option, (options.length - 1) * GAP) <= width;
}

/** Whether the field's longest hint shows whole in `room` px. Where it does not, Set and Temp show their sample alone, never a cut sentence. */
export function wholeHintFits(room: number, measure: Measure = measureLabel): boolean {
  return Object.values(FIELD_HINT).every((words) => measure(words, theme.font.input) <= room);
}
