import { measureLabel } from "../../canvas/measureText.ts";
import { theme } from "../../lib/theme.ts";

/** What the empty field asks for while Damage is picked: a number, or damage with its type. */
export const FIELD_HINT = "7 or 10 fire";
/** The same where the whole one would be cut, and for every other way, which takes a number alone. */
export const SHORT_HINT = "7";

type Measure = (words: string, px: number) => number;

/**
 * Whether the field's hint shows whole in `room` px, the entry's own before
 * the interface size's zoom (components/Field.tsx fieldRoom). Under 100% a
 * field's words keep a drawn 16 px (globals.css), so they take more of its
 * own. Where the hint does not fit, the short one stands there, never a cut
 * one.
 */
export function wholeHintFits(room: number, scale: number, measure: Measure = measureLabel): boolean {
  return measure(FIELD_HINT, theme.font.input / Math.min(1, scale)) <= room;
}
