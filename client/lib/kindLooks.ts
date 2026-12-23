/**
 * How every kind of control looks, in every state. The rule behind it: a
 * control's look says what a tap does, before the tap. So a caller picks a
 * kind by what the tap does, never by how important the control is, and
 * takes the whole look with it.
 *
 * Plain style objects with no class names and no CSS text, so an app spreads
 * them into its own components. The colors come in by role and the sizes by
 * name, so two apps with other palettes and other room share one table. No
 * icons are in here: each entry's comment names the sign its kind wears, and
 * each app draws its own.
 *
 * This file imports nothing, so it can move between apps word for word.
 */

/** The colors a look is made of, by the part they play. Any CSS color, custom properties included. */
export type KindColors = {
  /** The faint fill that lifts a box off its ground, and the fill a flat kind takes under a mouse. */
  fill: string;
  /** The outline that identifies a box. At least 3:1 on every ground. */
  edge: string;
  words: string;
  /** Words and signs one step back. At least 4.5:1. */
  wordsQuiet: string;
  /** What cannot act now: its words at 3:1 or more, dimmer than `wordsQuiet`, and its edge too faint to pass for `edge`. */
  off: { words: string; edge: string };
  /** The main action, and what is chosen or on. `words` stand on the solid `fill`, and `tint` lies behind the fill's own color as words. */
  accent: { fill: string; words: string; tint: string };
  /** What takes something away: its words, its edge once armed, and the tint behind them then. */
  danger: { words: string; edge: string; tint: string };
  /** For an app that colors who can see a thing: only you, the whole party, or players you chose. */
  audiences?: Readonly<Record<AudienceName, { edge: string; words: string }>>;
};

export type AudienceName = "private" | "party" | "chosen";

/** The sizes a look is drawn at, in px. */
export type KindSizes = {
  /** The least height and width of everything that taps. */
  height: number;
  /** Beside the words, inside a box. */
  side: number;
  letters: number;
  corner: number;
  /** How far the tap area of words without a box reaches past them. The first in a line hangs by it, so its letters stand on the edge of what is above. */
  hang: number;
  /** Between two tap areas where one has no box. */
  between: number;
};

/** One size of a compact panel. An app passes its own, or a part of one, for a roomier place. */
export const KIND_SIZES: Readonly<KindSizes> = { height: 44, side: 12, letters: 14, corner: 10, hang: 12, between: 4 };

/** From the letters of a control without a box to the box beside it. */
export function besideBox(sizes: Pick<KindSizes, "hang" | "between"> = KIND_SIZES): number {
  return sizes.hang + sizes.between;
}

/**
 * The room between things, which says what belongs together. The larger gap
 * is what tells that a new thing starts, so nothing stands between two of
 * these steps.
 */
export const GAPS = {
  /** A label and its field, a title and the line under it: they read as one thing. */
  label: 4,
  /** Inside a group: boxes in a row, rows of a list, a heading and what it heads. */
  group: 8,
  /** One group and the next: a field and the next field, words and the buttons under them. */
  groups: 16,
  /** One section and the next. */
  sections: 24,
  /** In place of `group` in the few dense places an app names. */
  dense: 4,
} as const;

/**
 * The states. `chosen` is the kind's own lasting state: open, on, picked,
 * or the place you are at. `off` cannot act now, and words nearby say why
 * (`reason`). `armed` asks for the second tap. A kind that never has a state
 * draws its `rest` there, so a component can look any state up, and
 * `KIND_STATES` says which are its own.
 */
export type KindState = "rest" | "hover" | "pressed" | "focus" | "chosen" | "off" | "busy" | "armed";
export const ALL_KIND_STATES: readonly KindState[] = ["rest", "hover", "pressed", "focus", "chosen", "off", "busy", "armed"];

/** What changes with the state: colors only, so a control never changes size. */
export type StateLook = {
  backgroundColor: string;
  borderColor: string;
  color: string;
  /** The ring's color, which is the words' where the accent would lie on itself. It shows only with `outlineStyle`. */
  outlineColor: string;
  /** A second pixel of edge inside the border, so a thicker edge moves nothing. */
  boxShadow?: string;
  outlineWidth?: number;
  outlineStyle?: "solid";
  outlineOffset?: number;
};

/** What stays the same in every state. */
export type BoxLook = {
  minHeight: number;
  minWidth: number;
  paddingBlock: number;
  paddingInline: number;
  borderRadius: number;
  borderWidth: number;
  borderStyle: "solid";
  fontSize: number;
  fontWeight: number;
};

export type KindLook = Readonly<Record<KindState, Readonly<StateLook>>> & { box: Readonly<BoxLook> };

/** One weight for the words of every control, in every state, or a chosen one would grow. */
const STRONG = 600;
const FOCUS = { outlineWidth: 2, outlineStyle: "solid", outlineOffset: 2 } as const;
const secondPixel = (color: string): string => `inset 0 0 0 1px ${color}`;

function box(sizes: KindSizes, own: Partial<BoxLook> = {}): BoxLook {
  return { minHeight: sizes.height, minWidth: sizes.height, paddingBlock: 0, paddingInline: sizes.side, borderRadius: sizes.corner, borderWidth: 1, borderStyle: "solid", fontSize: sizes.letters, fontWeight: STRONG, ...own };
}

/** Fills in the states a kind does not have, and its focus and busy, which every kind draws alike. */
function kind(boxLook: BoxLook, states: { rest: StateLook; hover: StateLook; pressed: StateLook; off: StateLook; chosen?: StateLook; armed?: StateLook }, focus: object = FOCUS): KindLook {
  const { rest } = states;
  return { box: boxLook, chosen: rest, armed: rest, ...states, focus: { ...rest, ...focus }, busy: rest };
}

/** The states a kind has of its own. Every kind also rests, takes a mouse, a press and the focus, and can be off. */
export const KIND_STATES = {
  main: ["busy"],
  act: ["busy"],
  remove: ["busy", "armed"],
  open: ["chosen"],
} as const satisfies Record<string, readonly KindState[]>;

export type KindName = keyof typeof KIND_STATES;

/** Every kind's look, for one palette at one size. */
export function kindLooks(c: KindColors, own: Partial<KindSizes> = {}): Readonly<Record<KindName, KindLook>> {
  const sizes: KindSizes = { ...KIND_SIZES, ...own };
  const { accent, danger } = c;
  const main: StateLook = { backgroundColor: accent.fill, borderColor: accent.fill, color: accent.words, outlineColor: c.words };
  return {
    /**
     * Does what this area is for. At most one in a card, dialog or sheet.
     * Sign: the solid accent, which nothing else that acts wears.
     */
    main: kind(box(sizes), {
      rest: main,
      hover: { ...main, borderColor: c.words },
      pressed: { ...main, borderColor: c.words, boxShadow: secondPixel(c.words) },
      off: boxed(c).off,
    }),
    /**
     * Does something now, and is named by a verb. Sign: a box with a clear
     * edge. Three dots end its words where it asks for more first.
     */
    act: kind(box(sizes), boxed(c)),
    /**
     * Takes something away. It asks first or offers Undo, always. Sign: red
     * words, and before them a sign of what goes, since red alone is no sign
     * for who can't see it. Armed, its own words are a question.
     */
    remove: kind(box(sizes), { ...boxed(c, danger.words), armed: { backgroundColor: danger.tint, borderColor: danger.edge, color: danger.words, outlineColor: accent.fill } }),
    /**
     * Shows or hides more right here: a menu, a picker, a drawer. Sign: an
     * arrow down after the words, turned up while open. Open is not on, so it
     * never wears the accent.
     */
    open: opens(c, sizes),
  };
}

/** A box at rest, off, under a mouse and under a press. Off keeps its shape. */
function boxed(c: KindColors, words: string = c.words, edge: string = c.edge) {
  const at = (borderColor: string, color: string = words): StateLook => ({ backgroundColor: c.fill, borderColor, color, outlineColor: c.accent.fill });
  return { rest: at(edge), hover: at(c.wordsQuiet), pressed: at(c.words), off: at(c.off.edge, c.off.words) };
}

function opens(c: KindColors, sizes: KindSizes, words?: string, edge?: string): KindLook {
  const look = boxed(c, words, edge);
  return kind(box(sizes), { ...look, chosen: look.pressed });
}

/**
 * Who can see a thing, where the sign that says so also opens the choice: an
 * Open in the audience's own color, with its sign and its name in words.
 */
export function audienceLooks(c: KindColors & Required<Pick<KindColors, "audiences">>, own: Partial<KindSizes> = {}): Readonly<Record<AudienceName, KindLook>> {
  const of = (name: AudienceName) => opens(c, { ...KIND_SIZES, ...own }, c.audiences[name].words, c.audiences[name].edge);
  return { private: of("private"), party: of("party"), chosen: of("chosen") };
}

/** The words that say why something is off or what is missing, near it. */
export function reasonLook(c: Pick<KindColors, "wordsQuiet">): { color: string; fontSize: number } {
  return { color: c.wordsQuiet, fontSize: 13 };
}
