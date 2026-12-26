import { addDie, formatFormula, MODES, MODES_JOINED, parseFormula, scan, splitRollText, type AdvantageSource } from "#shared/dice/formula.ts";
import { keepWords } from "./keepWords.ts";
import { acceptsRollMode } from "./rollMode.ts";
import { spacedDice } from "./spacedDice.ts";

/**
 * Where people put "adv" and "dis": in front of the dice, stuck to them,
 * behind a mark or alone. splitRollText reads them among the words behind a
 * formula and refuses each of those texts, since there the formula has to
 * start the text and end at a space. So they are written its way first, and
 * no text it reads changes.
 *
 * ">" is Advantage and "<" Disadvantage in three places only, where each
 * counts as its word: as the first mark of the text, as its last, and
 * between the formula and a signed number, since nobody compares with "+5".
 * Anywhere else they say what a roll has to beat, "> goblin AC", or are part
 * of a name in some other way.
 */

const DASH = "[\\-\\u2212\\u2013\\u2014]";
const held = (words: string) => `(?:[([{]\\s*${words}\\s*[)\\]}]|${words})`;
/** Modes in brackets of their own or not, in front also with a word that refuses them: "no adv". */
const SAID = held(`(?:(?:no|not|without|w/o)\\s+(?:any\\s+)?)?${MODES_JOINED.source}`);
const DIE = "\\d*\\s*d\\s*[\\d%]";
const D20 = "1?\\s*(?<!\\p{L})d\\s*20(?!\\d)";
/** A number to add, with no d20 to add it to. */
const BONUS = `[+\\-\\u2212]\\s*\\d+(?!\\d|\\s*d\\s*[\\d%])(?!.*${D20})`;
/** In front of dice or a bonus, or alone. The dash of "adv - 1d20" takes no d20 away, and before other dice it may be either. */
const AHEAD = new RegExp(`^\\s*(${SAID}(?:\\s*[,;]\\s*${SAID})*)\\s*(?:[.,;:/|]|${DASH}(?=\\s*${D20}))?\\s*(?=$|\\+?\\s*${DIE}|${BONUS})`, "iu");
const MEANT = new RegExp(`^(?:$|${BONUS})`, "iu");
/** Stuck to the dice behind it: "adv1d20". */
const STUCK = new RegExp(`^\\s*${MODES}(?=\\d*d[\\d%])`, "iu");
/** A name in angle brackets. In "<1d20 > goblin AC" the space tells it from one. */
const NAMED = "<[^\\s<>][^<>]*[^\\s<>]>";
const SIGNS = { ">": "adv", "<": "dis" } as const;
const ADDED = "[+\\-\\u2212]\\s*\\d+(?![\\p{L}\\p{N}]|\\s*d\\s*\\d)";
const SIGN_AHEAD = new RegExp(`^\\s*(?!${NAMED})([<>])(?!${DASH})(?=\\s*(?:$|[\\p{L}\\p{N}+]|${DASH}\\s*\\d))`, "iu");
/** In "<- 15" it is half an arrow. */
const SIGN_ADDED = `([<>])(?!${DASH}\\s)(?=\\s*${ADDED})`;
/** Apart from the dice, "<+1 longsword>" is a name in angle brackets. "<+5 if HP> 10" is not one. */
const SIGN_NEXT = new RegExp(`^(?!\\s+<\\S[^<>]*\\p{L}[^<>]*(?<![\\s\\-])>(?![\\p{L}\\p{N}\\-]|\\s*\\d))\\s*${SIGN_ADDED}`, "iu");
/** None in a longer mark, "->", ":>" or "> <", nor in a face, ">.<" or ">w<", nor as the end of a name in angle brackets. */
const SIGN_LAST = /(?<=^|[\s\p{L}\p{N}%)\]},.!?'"\u2019\u201d])(?<![<>](?:\s*|[^\s\d<>]{1,2}))(<|(?<!<[^<>]*)>)\s*$/u;
/** Right behind the formula: "1d20adv", "1d20+5(dis)", "1d20>", or a word with a mark between, "1d20+5, dis" or "1d20+5, no dis". */
const NEXT = new RegExp(`^(?:(?:[,;:/|&]\\s*)?(?=${held(MODES_JOINED.source)})|[,;:/|&]\\s*(?=${SAID}(?!\\S))|([<>])(?=\\s*$)|${SIGN_ADDED})`, "iu");
const listed = (mode: string) => `${mode}(?:\\s*[,;]\\s*${mode})*`;
/** A number right behind such a mode or a list of them, "1d20 adv +3 Stealth" or "1d20 adv minus 1 Stealth". */
const BONUS_NEXT = new RegExp(`^\\s*(?:[,;:/|&]\\s*)?${listed(`(?:[([{]\\s*${listed(MODES_JOINED.source)}\\s*[)\\]}]|${MODES_JOINED.source})`)}(?<space>\\s*)(?:${ADDED}|minus\\s+\\d+(?=\\s+\\p{L}))`, "iu");
/** What is added at the start of the words, up to a mark glued to it: "+2+1d4: Stealth". */
const GLUED = /^((?:[+\-\u2212]\s*\d+(?:d\d+)?\s*)*[+\-\u2212]\s*\d+(?:d\d+)?)([,;:])/i;
/** With no space behind it, so that a number glued to the sign is glued to the word. */
const wordOf = (_: string, sign: string) => ` ${SIGNS[sign as keyof typeof SIGNS]}`;

/** The modes a text starts with, and the text without them, or null. `meant` says that nobody typed its 1d20: "adv", "dis -1". */
export function modesAhead(text: string): { said: string; rest: string; meant: boolean } | null {
  // AHEAD can share a run of spaces out in many ways, so each run is one space for it.
  const apart = text.replace(/\s+/g, " ").replace(SIGN_AHEAD, (_, sign) => `${wordOf(_, sign)} `).replace(STUCK, "$& ");
  const ahead = AHEAD.exec(apart);
  if (!ahead) return null;
  const rest = apart.slice(ahead[0].length);
  const meant = MEANT.test(rest);
  return { said: ahead[1]!, rest: meant ? `1d20${rest}` : rest, meant };
}

/** A text with a space between its formula and a mode stuck to it. Of "1d20+5 - dis" the scan has read the dash as a minus. */
export function modesApart(text: string): string {
  const { rest } = scan(text);
  const next = NEXT.exec(rest);
  const formula = text.slice(0, text.length - rest.length).replace(/[+\-\u2212]\s*$/, "");
  // The scan has read the dash of "->" too.
  const sign = next?.[1] ?? next?.[2];
  if (!next || (sign && formula.length + rest.length < text.length)) return text;
  return `${formula} ${sign ? wordOf("", sign) : ""}${rest.slice(next[0].length)}`;
}

/**
 * A text with a sign right behind its dice as the word, and without one at
 * the end, which is `last`: as a word there, "no dis >" would be "no dis
 * adv", and "no" refuse both. Behind dice that take no mode, "2d6 >", signs
 * are part of the name.
 */
export function signsRead(text: string): { text: string; last?: AdvantageSource } {
  const { terms, rest } = scan(text);
  if (!acceptsRollMode(formatFormula(terms))) return { text };
  const said = text.slice(0, text.length - rest.length) + rest.replace(SIGN_NEXT, wordOf);
  const last = SIGN_LAST.exec(said);
  return last ? { text: said.slice(0, last.index).replace(/[\s,;:]+$/, ""), last: { kind: SIGNS[last[1] as keyof typeof SIGNS], from: "typed" } } : { text: said };
}

/**
 * splitRollText, where a number right behind such a mode is added to dice
 * that have none yet, "1d20 adv +3 Stealth", with whatever is added to it.
 * Behind "1d20+7 adv" a "+1 longsword" is an item, and only a number glued
 * to the mode is one more bonus, "1d20+5adv+2 to hit". The modes are read
 * first, with the number still between them and the other words.
 */
export function splitTyped(text: string): ReturnType<typeof splitRollText> {
  const read = splitRollText(text);
  const typed = scan(text);
  const next = BONUS_NEXT.exec(typed.rest);
  if (!read.ok || !next || (next.groups?.space && typed.terms.some((term) => term.kind === "number"))) return read;
  const dice = formatFormula(read.formula);
  // The mark of "1d20 , adv +3" is not part of the name, nor is the colon of "adv +5: Stealth", and the scan takes a mark glued to a number for a typo.
  const words = read.words.replace(/^[,;:/|&]\s*/, "").replace(/^minus\s+/i, "-").replace(GLUED, (_, sum: string, mark: string) => (mark === ":" ? `${sum} ` : `${sum} ${mark}`));
  const { terms, rest, error } = scan(`${dice} ${words}`);
  if (error) return read;
  const whole = parseFormula(formatFormula(terms));
  return whole.ok ? { ...read, formula: whole.formula, words: rest.trim() } : whole;
}

/** What the modes ahead of the dice say, read with nothing beside them. A refused one, "no adv", is words of the label. */
export function modesSaid(said: string): { sources: AdvantageSource[]; words: string } {
  const read = splitRollText(`1d20 ${said}`);
  return read.ok ? read : { sources: [], words: said };
}

/**
 * addDie for a text with modes in any of these places, or with spaces in
 * its dice. The d20 that "adv" alone means is there already, so its button
 * writes it. Words that drop or keep dice cannot say which they mean once
 * another die stands beside theirs, so "4d6 drop lowest" is 4d6kh3 before a
 * d4 joins it.
 */
export function addTypedDie(text: string, sides: number): string {
  const ahead = modesAhead(text);
  const dice = modesApart(spacedDice(ahead?.rest ?? text).text);
  const kept = keepWords(dice);
  const beside = addDie(dice, sides);
  const added = kept.write === undefined && keepWords(beside).write !== undefined ? addDie(kept.text, sides) : beside;
  if (!ahead) return added;
  return `${ahead.said} ${ahead.meant && sides === 20 ? ahead.rest : added}`;
}
