import { parseFormula } from "#shared/dice/formula.ts";

/**
 * Dice typed with a space in them, "4 d6" and "4d 6". At the start of a
 * text they can only be dice, and who writes them so writes the others so.
 * After a sign a number may also be an amount with the next plus left out:
 * "2d6 + 1 d4" is 2d6+1d4, and "1d20+5 d4 guidance" is 1d20+5+1d4. Either
 * way the total looks right, so nobody would see that the wrong dice were
 * rolled. Where the text does not tell the two apart, whoever rolls it asks.
 */

/** Dice, their number, and the sign before it. */
const SPACED = /(?:([+\-\u2212]|(?<![\p{L}\p{N}])(?:plus|minus)(?=\s))(\s*))?(?<![\p{L}\p{N}.])(\d+)(\s*)d(\s*)(\d+|%)((?:[kd][hl]?\d*)?)(?![\p{L}\p{N}])/giu;
const STARTS = /^\d+(?:\s+d|d\s)/i;
const STARTS_D20 = /^\d*\s*d\s*20(?!\d)/i;
const ANY_D20 = /d\s*20(?!\d)/i;
/** An amount: a number at the start or after a sign that counts no dice. */
const AMOUNT = /(?:^|[+\-\u2212]\s*|(?<![\p{L}\p{N}])(?:plus|minus)\s+)\d+(?![\p{L}\p{N}]|\s*d\s*(?:\d|%))/giu;
/** A number that belongs to a name, "AC 15", at the end. */
const NAMED_NUMBER = /(?<!\p{L})\p{L}{2,}\s+\d+\s*$/iu;
/** Right after a die that names a table: "d100 wild magic table". */
export const TABLE_AHEAD = /^\s*(?:\S+\s+){0,3}(?:table|chart|list)\b/i;
/** Dice among the words, with a number added to them: how many, and their sides. */
export const DICE_AMONG = /(?<![\p{L}\p{N}])(?<!\ba?d&)(\d*)d(\d+|%)(?:[kd][hl]\d*)?(?:\s*[+\-\u2212]\s*\d+(?!\d*d))?/giu;
/** Before dice that a d20 is rolled against: "vs 8d6 fire", "save or take 8d6 fire". */
export const AGAINST = /\b(?:vs?\.?|versus|against)\s+(?:(?:a|an|the)\s+)?$|\bsav(?:e|es|ing)\b.*\b(?:vs?|versus|against|or|for|from|to)\b[^+,;&]*$/i;

/** Whether words hold dice that a save is rolled against, with or without spaces in them. What follows them is part of what they say. */
export function holdsThreat(words: string): boolean {
  const said = words.replace(/(?<=\d)\s+(?=d\s*[\d%])|(?<=(?<!\p{L})d)\s+(?=[\d%])/giu, "");
  return [...said.matchAll(DICE_AMONG)].some((die) => AGAINST.test(said.slice(0, die.index)));
}

/** Whether the last dice of these words are not rolled, but say what a d20 in front of them is rolled against, or follow such dice. */
export const onlySaid = (words: string): boolean => ANY_D20.test(words) && holdsThreat(words);

/**
 * Whether dice behind these words are the ones a save is rolled against.
 * Whoever reads the text finds them only without their spaces. A d20 behind
 * "vs" is no threat but somebody's own roll, "grapple vs 1 d20", and what
 * other dice are against is a name, "8d6 fire vs 3 d6 goblins".
 */
const threatNext = (before: string, sides: string) => sides !== "20" && ANY_D20.test(before) && AGAINST.test(before) && !holdsThreat(before);
/** One threat die without its number, "save against d 6 fire". */
const ONE_THREAT = /(?<![\p{L}\p{N}.]|\d\s+)d\s+(\d+|%)(?![\p{L}\p{N}])/giu;

/** What the number of spaced dice behind a sign is. */
type Counts = "dice" | "amount" | "either";

/**
 * In a text that starts with spaced dice it counts dice, but for the first
 * number of two or more beside a d20, whose bonus is the likelier one.
 * Elsewhere it does where the sign stands apart and the amount was given
 * before and written another way, "1d8+3 + 2 d6 fire", or has words or dice
 * after it, "1d20 + 5 attack + 1 d4 bless". Behind a name's own number it
 * may go with that one, "AC 15 - 17". Nothing is added to a save behind the
 * dice it is rolled against, and no second d20 in "1d20+5 d20 test".
 */
function counts(typed: string, before: string, n: number, sides: number, spaces: string, apart: boolean): Counts {
  const d20 = STARTS_D20.test(typed);
  const amount = [...before.matchAll(AMOUNT)].at(-1);
  const threat = holdsThreat(before);
  if (STARTS.test(typed)) return spaces === "" || !d20 || amount || n === 1 || threat ? "dice" : "either";
  if (threat) return "amount";
  if (spaces === "") return "dice";
  if (d20 && sides === 20) return "amount";
  if (!apart || !amount || NAMED_NUMBER.test(before)) return "either";
  return !/\s/.test(amount[0]) || /\p{L}/u.test(before.slice(amount.index + amount[0].length)) ? "dice" : "either";
}

/** The text with every "4 d6" as 4d6 that is one for certain. `either` is the text with all of them so, and `write` the words that ask which is meant. */
export function spacedDice(text: string): { text: string; either?: { text: string; write: string } } {
  const typed = text.trimStart().replace(ONE_THREAT, (die: string, sides: string, at: number, all: string) => (threatNext(all.slice(0, at), sides) ? `d${sides}` : die));
  let write: string | undefined;
  const joined = (all: boolean) =>
    typed.replace(SPACED, (dice: string, sign: string | undefined, space: string | undefined, n: string, spaces: string, _: string, sides: string, keep: string, at: number) => {
      const tight = `${sign ?? ""}${space ?? ""}${n}d${sides}${keep}`;
      const before = typed.slice(0, at);
      if (sign === undefined) return STARTS.test(typed) || threatNext(before, sides) ? tight : dice;
      const meant = counts(typed, before, Number(n), Number(sides), spaces, space !== "" && /\s$/.test(before));
      if (meant === "dice" || (all && meant === "either")) return tight;
      if (meant === "amount" || (!STARTS.test(typed) && TABLE_AHEAD.test(typed.slice(at + dice.length)))) return dice;
      // No such dice exist, so the number is an amount and the die is one of its own.
      if (!parseFormula(`${n}d${sides}${keep}`).ok) return dice.replace(/d\s+/i, "d");
      const mark = /^(?:\+|plus)$/i.test(sign) ? "+" : "-";
      const ways = [`${n}d${sides}${keep}`, `${n}+d${sides}${keep}`].filter((way) => parseFormula(way).ok);
      write ??= `Write ${ways.map((way) => mark + way).join(" or ")}.`;
      return dice;
    });
  const read = joined(false);
  return write === undefined ? { text: read } : { text: read, either: { text: joined(true), write } };
}
