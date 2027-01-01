import { UI_SCALES, type UiScale } from "../device/fit.ts";

/**
 * The table display's own scale: a TV read from across the room, typed on
 * with a remote. Larger than the app's (lib/theme.ts), which is made for a
 * phone in the hand, and kept apart from it so a change to the app's type
 * never shrinks what the table reads (docs/design/design-v1-visual.md 3.6).
 */
export const TV_TEXT = {
  /** The menu's notes and its errors. */
  small: 16,
  /** The menu's controls and the names of its rows, the connection banner and the closing page's message. */
  body: 18,
  /** "Waiting for the DM to choose a scene" and a handout that did not load. */
  message: 20,
  /** The round, whose turn it is and the date, over the map, at a Text size of 100%. */
  turn: 22,
  /** A handout's title and the closing page's heading. */
  title: 28,
  /** The pairing code as it is typed. */
  code: 36,
} as const;

/** The height of a button a remote's arrow keys land on, and of the code field, read from the couch. */
export const TV_BUTTON_HEIGHT = 56;
export const TV_CODE_FIELD_HEIGHT = 72;

/** An icon alone in a TV button, a little larger than its 18 px words, so it reads across a room, and a sign beside those words. */
export const TV_ICON = 28;
export const TV_SIGN = 20;

/** Behind a handout on the TV: darker than a dialog's scrim, since the picture is the only thing to read. */
export const TV_HANDOUT_SCRIM = "rgba(0, 0, 0, 0.88)";

/**
 * How much of a screen's height goes to each 100% of the Text size a new TV
 * starts with. A TV of 1080 lines starts at 150%, where a name is 24 px and
 * reads from the couch, and keeps it under a browser's bars of up to 120 px.
 * At 720, the height of the smallest TV, those bars would leave it 130%.
 */
export const SCREEN_PER_SIZE = 640;

/**
 * How much of its page's height a handout gives to each 100% of its words'
 * and buttons' size, whatever size is picked. At the 200% a TV of 1080
 * lines may pick, its two lines of title, its bar and what is around them
 * take a third of the page. On a phone they would take most of it.
 */
export const HANDOUT_PER_SIZE = 540;

/** The largest Text size a screen or a frame this tall has `per` px of height for, and 100% at the least. */
export function sizeFor(height: number, per: number): UiScale {
  return UI_SCALES.findLast((scale) => scale > 1 && scale <= height / per) ?? 1;
}
