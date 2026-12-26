import { nameShowing } from "../../lib/a11y.ts";

/**
 * What the short words on a creature's numbers and its token's window mean,
 * each written once. A word opens its own meaning (components/Term.tsx).
 */
export type TermId = "passivePerception" | "initiative" | "elevation" | "rangeRings";

const TERMS: Readonly<Record<TermId, { name: string; meaning: string }>> = {
  passivePerception: { name: "Passive Perception", meaning: "What the DM checks a hidden creature or trap against when this creature is not searching. Usually 10 plus its Wisdom (Perception) bonus." },
  initiative: { name: "Initiative", meaning: "When a creature rolls for its place in the turn order, this is added to the d20." },
  elevation: { name: "Elevation", meaning: "Height in feet. Raised and lowered ground count, so a creature standing on a 10 ft ledge is at 10. Distances count it." },
  rangeRings: { name: "Range rings", meaning: "Outlines around the token that show how far a distance reaches, such as a spell's range." },
};

export const TERM_IDS = Object.keys(TERMS) as readonly TermId[];

export function termName(term: TermId): string {
  return TERMS[term].name;
}

export function termMeaning(term: TermId): string {
  return TERMS[term].meaning;
}

/** A term's own words on a line, such as "PP" beside 11: its full name with its number, and a control's name, which starts with the words it shows. */
export function termWords(term: TermId, word: string, value: string | null): { full: string; spoken: string } {
  const name = termName(term);
  return { full: value === null ? name : `${name} ${value}`, spoken: nameShowing(value === null ? word : `${word} ${value}`, name) };
}
