import type { BarButtonId } from "../../canvas/barButtons.ts";
import { nameShowing } from "../../lib/a11y.ts";
import { pointerWords } from "../../lib/pointerWords.ts";

/**
 * What the short words on a creature's numbers, its token's window and the
 * Ruler mean, each written once. A word that stands alone opens its own
 * meaning (components/Term.tsx), and a surface of buttons lists the
 * meanings of the ones it shows (WhatTheseDo.tsx).
 */
export type TermId = "passivePerception" | "initiative" | "elevation" | "rangeRings" | "multiSelect" | "attach" | "placeFreely" | "straight" | "walking" | "keep";

const TERMS: Readonly<Record<TermId, { name: string; meaning: string }>> = {
  passivePerception: { name: "Passive Perception", meaning: "What the DM checks a hidden creature or trap against when you are not searching. 10 plus your Wisdom (Perception) bonus." },
  initiative: { name: "Initiative", meaning: "Added to the d20 that sets the turn order when a fight starts." },
  elevation: { name: "Elevation", meaning: "Its height in feet. Raised and lowered ground count, so on a 10 ft ledge it is 10. Distances count it." },
  rangeRings: { name: "Range rings", meaning: "Circles around the token at the distances you pick, such as a spell's range." },
  multiSelect: { name: "Multi-select", meaning: "Tap more tokens, then change them all at once." },
  attach: { name: "Attach", meaning: "Ride, carry or drag something within 5 ft. The two then move together." },
  placeFreely: { name: "Place freely", meaning: "The next drag drops the token between squares." },
  straight: { name: "Straight", meaning: "Measures in a straight line." },
  walking: { name: "Walking", meaning: "Measures the way a creature would walk, with difficult terrain counted. It goes around walls while they block players' moves." },
  keep: { name: "Keep", meaning: "Leaves this ruler on the map. Kept rulers lists it." },
};

/** A DM's ruler reads the whole map until it is shared, so walls players cannot pass do not stop it. */
const WALKING_DM = "Your own ruler goes through walls until you share it.";

export const TERM_IDS = Object.keys(TERMS) as readonly TermId[];

export function termName(term: TermId): string {
  return TERMS[term].name;
}

/** What it means to this viewer, worded for a mouse or a finger. */
export function termMeaning(term: TermId, role: "dm" | "player" | null): string {
  const { meaning } = TERMS[term];
  return pointerWords(term === "walking" && role === "dm" ? `${meaning} ${WALKING_DM}` : meaning);
}

/** A term's own words on a line, such as "PP" beside 11: its full name with its number, and a control's name, which starts with the words it shows. */
export function termWords(term: TermId, word: string, value: string | null): { full: string; spoken: string } {
  const name = termName(term);
  return { full: value === null ? name : `${name} ${value}`, spoken: nameShowing(value === null ? word : `${word} ${value}`, name) };
}

/** The controls a token's window shows that need explaining, in its order: Elevation's stepper, where it stands, then its play buttons. */
export function barTerms(play: readonly BarButtonId[], elevation: boolean): TermId[] {
  const buttons = play.filter((id): id is Extract<BarButtonId, TermId> => Object.hasOwn(TERMS, id));
  return elevation ? ["elevation", ...buttons] : buttons;
}

export const WHAT_THESE_DO = "What these do";
