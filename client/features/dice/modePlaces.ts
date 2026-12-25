import { addDie, formatFormula, MODES, MODES_JOINED, parseFormula, scan, splitRollText, type AdvantageSource } from "#shared/dice/formula.ts";
import { acceptsRollMode } from "./rollMode.ts";

/**
 * Where people put "adv" and "dis": in front of the dice, stuck to them,
 * behind a mark or alone. splitRollText reads them among the words behind a
 * formula and refuses each of those texts, since there the formula has to
 * start the text and end at a space. So they are written its way first, and
 * no text it reads changes.
 *
 * ">" is Advantage and "<" Disadvantage in three places only, where each is
 * written as its word: in front, right behind the formula and as the last
 * mark of the text. Anywhere else they are part of a name.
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
/** A name in angle brackets. */
const NAMED = "<[^\\s<>][^<>]*>";
const SIGNS = { ">": "adv", "<": "dis" } as const;
const ADDED = "[+\\-\\u2212]\\s*\\d+(?![\\p{L}\\p{N}]|\\s*d\\s*\\d)";
/** A sign alone, "1d20>+5", and none in "->", ">=" or "<fire>", nor before what a roll has to beat: "> 15", "< AC", "> d20". */
const SIGN = `(?!${NAMED})([<>])(?=$|[\\s\\p{L}+]|[,;:](?:\\s|$))(?![\\s<>,;:]*(?:=|\\d|d\\s*[\\d%]|(?:the\\s+)?[AD]C(?!\\p{L})))`;
const SIGN_AHEAD = new RegExp(`^\\s*(?!${NAMED})([<>])(?!${DASH})(?=\\s*(?:$|[\\p{L}\\p{N}+]|${DASH}\\s*\\d))`, "iu");
const SIGN_NEXT = new RegExp(`^\\s*${SIGN}`, "iu");
const SIGN_LAST = /(?<=^|[\s\p{L}\p{N}%)\]}])(?<!<[^\s<>][^<>]*)([<>])\s*$/u;
/** Right behind the formula: "1d20adv", "1d20+5(dis)", "1d20>", or a word with a mark between, "1d20+5, dis". */
const NEXT = new RegExp(`^(?:(?:[,;:/|&]\\s*)?(?=${held(MODES_JOINED.source)})|${SIGN})`, "iu");
const listed = (mode: string) => `${mode}(?:\\s*[,;]\\s*${mode})*`;
/** A number right behind such a mode or a list of them, "1d20 adv +3 Stealth". */
const BONUS_NEXT = new RegExp(`^\\s*(?:[,;:/|&]\\s*)?${listed(`(?:[([{]\\s*${listed(MODES_JOINED.source)}\\s*[)\\]}]|${MODES_JOINED.source})`)}\\s*${ADDED}`, "iu");
const wordOf = (_: string, sign: string) => ` ${SIGNS[sign as keyof typeof SIGNS]} `;

/** The modes a text starts with, and the text without them, or null. `meant` says that nobody typed its 1d20: "adv", "dis -1". */
export function modesAhead(text: string): { said: string; rest: string; meant: boolean } | null {
  const apart = text.replace(SIGN_AHEAD, wordOf).replace(STUCK, "$& ");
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
  if (!next || (next[1] && formula.length + rest.length < text.length)) return text;
  return `${formula} ${next[1] ? wordOf("", next[1]) : ""}${rest.slice(next[0].length)}`;
}

/** A text with its signs as words. Behind dice that take no mode, "2d6 >", they are part of the name. */
export function signsRead(text: string): string {
  const { terms, rest } = scan(text);
  if (!acceptsRollMode(formatFormula(terms))) return text;
  return text.slice(0, text.length - rest.length) + rest.replace(SIGN_NEXT, wordOf).replace(SIGN_LAST, wordOf);
}

/**
 * splitRollText, where a number right behind such a mode is added to dice
 * that have none yet, "1d20 adv +3 Stealth", with whatever is added to it.
 * Behind "1d20+7 adv" a "+1 longsword" is an item. The modes are read
 * first, with the number still between them and the other words.
 */
export function splitTyped(text: string): ReturnType<typeof splitRollText> {
  const read = splitRollText(text);
  if (!read.ok || read.formula.some((term) => term.kind === "number") || !BONUS_NEXT.test(scan(text).rest)) return read;
  const dice = formatFormula(read.formula);
  // The mark of "1d20 , adv +3" is not part of the name, and the scan takes a comma glued to the number for a typo.
  const words = read.words.replace(/^[,;:/|&]/, "").replace(/^([^,;:]*)(?=[,;:])/, "$1 ");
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

/** addDie for a text with modes in any of these places. The d20 that "adv" alone means is there already, so its button writes it. */
export function addTypedDie(text: string, sides: number): string {
  const ahead = modesAhead(text);
  if (!ahead) return addDie(modesApart(text), sides);
  return `${ahead.said} ${ahead.meant && sides === 20 ? ahead.rest : addDie(modesApart(ahead.rest), sides)}`;
}
