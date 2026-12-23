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

/** The same for every viewer, or one for the DM and one for a player, where a control does not do the same for both. */
type Meaning = string | { dm: string; player: string };

const WALKING = "Measures the way a creature would walk, with difficult terrain counted. It goes around walls while they block players' moves.";
const TOGETHER = "then move or change them together. Locked tokens stay where they are, and objects take no conditions.";

const TERMS: Readonly<Record<TermId, { name: string; meaning: Meaning }>> = {
  passivePerception: { name: "Passive Perception", meaning: "What the DM checks a hidden creature or trap against when this creature is not searching. Usually 10 plus its Wisdom (Perception) bonus." },
  initiative: { name: "Initiative", meaning: "When a creature rolls for its place in the turn order, this is added to the d20." },
  elevation: { name: "Elevation", meaning: "Height in feet. Raised and lowered ground count, so a creature standing on a 10 ft ledge is at 10. Distances count it." },
  rangeRings: { name: "Range rings", meaning: "Outlines around the token that show how far a distance reaches, such as a spell's range." },
  multiSelect: { name: "Multi-select", meaning: { dm: `Tap more tokens, ${TOGETHER}`, player: `Tap more of your own tokens, ${TOGETHER}` } },
  attach: { name: "Attach", meaning: "Ride, carry or drag something nearby, such as a horse, a torch or a grappled creature. The one that carries or drags then takes the other along." },
  placeFreely: { name: "Place freely", meaning: "The next drag drops the token between squares." },
  straight: { name: "Straight", meaning: "Measures in a straight line." },
  walking: { name: "Walking", meaning: { dm: `${WALKING} Where there is no way around, your own ruler goes through the wall until you share it.`, player: WALKING } },
  keep: { name: "Keep", meaning: "Leaves this ruler on the map. Kept rulers lists it." },
};

export const TERM_IDS = Object.keys(TERMS) as readonly TermId[];

export function termName(term: TermId): string {
  return TERMS[term].name;
}

/** What it means to this viewer, worded for a mouse or a finger. Before the role is known, what it means to a player. */
export function termMeaning(term: TermId, role: "dm" | "player" | null): string {
  const { meaning } = TERMS[term];
  return pointerWords(typeof meaning === "string" ? meaning : meaning[role ?? "player"]);
}

/** A term's own words on a line, such as "PP" beside 11: its full name with its number, and a control's name, which starts with the words it shows. */
export function termWords(term: TermId, word: string, value: string | null): { full: string; spoken: string } {
  const name = termName(term);
  return { full: value === null ? name : `${name} ${value}`, spoken: nameShowing(value === null ? word : `${word} ${value}`, name) };
}

/**
 * The controls a token's window shows that need explaining, in its order:
 * Elevation's stepper, where it stands, then its play buttons. Multi-select
 * shows on every token, but a group's buttons stand only where the viewer
 * may edit each one in it, so on a token that is not `edits` its words
 * would promise a change that never comes, and it is left out.
 */
export function barTerms(play: readonly BarButtonId[], viewer: { elevation: boolean; edits: boolean }): TermId[] {
  const buttons = play.filter((id): id is Extract<BarButtonId, TermId> => Object.hasOwn(TERMS, id) && (id !== "multiSelect" || viewer.edits));
  return viewer.elevation ? ["elevation", ...buttons] : buttons;
}

export const WHAT_THESE_DO = "What these do";
