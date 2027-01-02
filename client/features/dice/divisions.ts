import { DAMAGE_TYPES } from "#shared/rules/damage.ts";
import { SUM } from "./amounts.ts";
import { NUMBER_WORD } from "./keepWords.ts";
import { AGAINST, ANY_D20, DICE_AMONG } from "./spacedDice.ts";

/**
 * Typed dice that are divided roll nothing: the rules round for each target,
 * and resistances come after, so the field says how a half is taken. Which
 * dice are divided is told by what the reader (logic.ts) made of the text,
 * part by part. A division in the words behind a part stands on that part,
 * unless those words hold what it stands on themselves: the dice that a save
 * is rolled against, a remark, or a number of the name's own, "CR 1/2".
 */
export type Division = { said: string; half: boolean };

const TYPE = `(?:(?:${DAMAGE_TYPES.join("|")}|damage|dmg)(?!\\p{L}))`;
/** A number that divides, whole: what is left of "/ 2.5" or "/ -2" would read as a part of its own. The comma of "/ 2,1d4 cold" stands before the next dice, and "/ 2d6" and "/ 2nd" hold no such number. Only a type may be glued to it, "/2fire". */
const DIVISOR = `((?:[+\\-\\u2212]|(?:plus|minus)\\b)?\\s*(?:\\d+(?:\\s?[.,]\\d+)?|\\.\\d+)(?!(?!${TYPE})\\p{L}|\\d|\\.\\d|\\s?,\\d+(?!\\d*d[\\d%]))|${NUMBER_WORD}(?!\\p{L}))`;
/** What a save may do to the total, which is rolled whole: "halved on a save", "/ 2 if they pass". */
const ON_SAVE = "(?!\\s+(?:(?:if|when|unless)\\b|(?:on|upon|for|with|from|by|after)\\s+(?:(?:an?|the|their|each|every)\\s+)?(?:\\p{L}+\\s+)?(?:sav|success|pass)))";
/** The slash of "w/ 2 allies" is none. */
const SLASH = "(?<!(?<!\\p{L})w)[/\\u00f7\\u2215]";
/** Right before a number, whose "minus" then is part of the divisor. */
export const DIVIDES = new RegExp(`${SLASH}\\s*$`, "iu");
const SIGN = `(?<sign>${SLASH}\\s*)${DIVISOR}`;
const IN_WORDS = `(?<!(?<!\\p{L})(?:not|never|already|be|if|when)\\s+|n['\\u2019]?t\\s+)(?<!\\p{L})(?:divided?\\s+by\\s+${DIVISOR}|halved(?![\\p{L}\\d])|(?:half\\s+of|halve)\\s+(?:it|that|this)(?!\\p{L}|\\s+\\p{L}))`;
const DIVISION = new RegExp(`(?:${SIGN}|${IN_WORDS})${ON_SAVE}`, "giu");

/** Behind a sign's number, the things it counts: "/ 2 goblins", "/ 1 minute", "/ 2-handed". Any other word names the roll or says more of the division. */
const COUNTED = /^(?:\s+(?!(?:points|pts|hits)\b)(?:\p{Ll}{2,}(?<![isu])s|minute|hour|day|week|ft|feet|people|men|women|handed)(?![\p{L}'\u2019])|\s?-\p{L})/u;
/** A name's own number in front of a sign, "CR 1/2". An item's "+1" is none. */
const OWN_NUMBER = /(?<!\+\s*\d*)\d\s*$/;
/** Whom or what a d20 is rolled against, which is all that follows. */
const AGAINST_WHAT = /\b(?:vs?|versus|against)\b|\bsav(?:e|es|ing)\b.*\b(?:or|for|from|to)\b/i;
/** The save that a damage allows, and what it does is said behind it. */
const ITS_SAVE = /\b(?:sav(?:e|es|ed|ing)|DC\s*\d*)\b/i;

/** Words with what stands in parentheses blanked, also in pairs of them, so every place stays. The last ")" stays too: in "level 3 (upcast) / 2" it parts the 3 from the slash. */
function noParentheses(words: string): string {
  const said = words.replace(/\([^()]*\)/g, (remark) => "\0".repeat(remark.length));
  return said === words ? words.replace(/\0+/g, (remark) => ")".padStart(remark.length)) : noParentheses(said);
}

const divisionsIn = (words: string) =>
  [...words.matchAll(DIVISION)].flatMap(({ 0: said, 2: bySign, 3: byWords, groups, index }) => {
    const by = bySign ?? byWords;
    return groups?.sign && COUNTED.test(words.slice(index + said.length)) ? [] : [{ said: said.replace(/(?<=\d)\s(?=[.,])/, ""), half: by === undefined || /^(?:2|two)$/i.test(by), at: index, to: index + said.length, sign: !!groups?.sign, before: words.slice(0, index) }];
  });

/**
 * The division in the words behind a part of a roll that stands on that part,
 * and not on something the words hold. `test` says that the roll is a d20's.
 * It starts among the first `end` letters. One that ends behind them has its
 * number read as the next part, a slash and 2 less for "/ -2".
 */
export function divisionOn(behind: string, test: boolean, end = behind.length): Division | undefined {
  const holds = test ? AGAINST_WHAT : ITS_SAVE;
  return divisionsIn(noParentheses(behind)).find(({ at, to, sign, before }) => at < end && (to > end || (before.search(DICE_AMONG) < 0 && !holds.test(before) && !(sign && OWN_NUMBER.test(before)))));
}

/** Between dice and a division of them. */
const TYPED = new RegExp(`^(?:[\\s)]|${TYPE})*$`, "iu");
/** In front of the dice it halves. */
const HALF_AHEAD = /(?<![\p{L}\p{N}/])(?:halved?|half|1\/2|\u00bd)\s*(?:of\s+)?(?:(?:the|an?|my)\s+)?\(?\s*$/iu;

/**
 * The division right beside dice in a text that the reader refuses,
 * "Fireball 8d6 / 2" and "half of 8d6". There it has no parts to go by, and
 * nothing rolls either way. The dice that a d20 is rolled against are left
 * out here too: in "1d20 save vs 8d6 / 2 + 1d4 bless" the d4 is the trouble.
 */
export function divisionSaid(text: string): Division | undefined {
  const threat = (before: string) => ANY_D20.test(before) && AGAINST.test(before);
  const beside = divisionsIn(text).find(({ before }) => {
    const sum = [...before.matchAll(SUM)].at(-1);
    return sum && TYPED.test(before.slice(sum.index + sum[0].length)) && !threat(before.slice(0, sum.index));
  });
  if (beside) return beside;
  const ahead = [...text.matchAll(SUM)].map(({ index }) => text.slice(0, index)).some((before) => HALF_AHEAD.test(before) && !threat(before));
  return ahead ? { said: "", half: true } : undefined;
}
