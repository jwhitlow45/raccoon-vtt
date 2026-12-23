import { measureLabel } from "../../canvas/measureText.ts";
import { theme } from "../../lib/theme.ts";
import { HP_MODES, type HpMode } from "./hpInput.ts";

/*
 * Which of an HP entry's words fit (HpSection.tsx HpEntry): its modes'
 * whole ones, "Set HP" and "Temp HP", and its field's whole hint. Every
 * width is in the entry's own px, before the interface size's zoom, as the
 * words are measured, so the answer holds at any size.
 */

/** Under this many px every group of even options goes two by two (globals.css `.rvtt-even-choices`). */
const TWO_BY_TWO = 210;

/** An option's borders, its padding, and the gap between two (components/Segmented.tsx `even`). */
const BORDERS = 2 * theme.line.border;
const PADDING = 2 * theme.space(1);
/** What a short word keeps clear of the borders, half the padding: closer, it reads as touching them. */
const LEAST = PADDING / 2;
const GAP = theme.space(1);

/** What the empty field asks for in each mode. */
export const FIELD_HINT: Record<HpMode, string> = { damage: "7 or 10 fire", heal: "5 or +5", set: "New HP, such as 20", temp: "Temp HP, such as 5" };

type Measure = (words: string, px: number) => number;

/**
 * How the modes stand in an entry `width` px wide: whether they show their
 * whole words, since "Set" and "Temp" alone leave the reader to guess of
 * what, and whether they go two by two. The options are equally wide
 * whatever their words, so the widest word decides for all four. The short
 * words may take half an option's padding before they cost the entry a
 * second row.
 */
export function modesFit(width: number, measure: Measure = measureLabel): { whole: boolean; pairs: boolean } {
  const widest = (words: readonly string[]) => Math.max(...words.map((word) => measure(word, theme.font.body14))) + BORDERS;
  const option = (inRow: number) => (width - (inRow - 1) * GAP) / inRow;
  const pairs = width < TWO_BY_TWO || widest(HP_MODES.map((m) => m.short)) + LEAST > option(HP_MODES.length);
  return { whole: widest(HP_MODES.map((m) => m.label)) + PADDING <= option(pairs ? 2 : HP_MODES.length), pairs };
}

/** Whether the field's longest hint shows whole in `room` px. Where it does not, Set and Temp show their sample alone, never a cut sentence. */
export function wholeHintFits(room: number, measure: Measure = measureLabel): boolean {
  return Object.values(FIELD_HINT).every((words) => measure(words, theme.font.input) <= room);
}
