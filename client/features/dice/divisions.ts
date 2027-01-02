import { ABILITY_KEYS } from "#shared/model.ts";
import { DAMAGE_TYPES } from "#shared/rules/damage.ts";
import { ABILITY_NAMES } from "#shared/rules/skills.ts";
import { SUM } from "./amounts.ts";
import { NUMBER_WORD } from "./keepWords.ts";
import { AGAINST, ANY_D20 } from "./spacedDice.ts";

/**
 * Typed dice that are divided roll nothing: the rules round for each target,
 * and resistances come after, so the field says how a half is taken. Only a
 * division that clearly stands on the roll refuses it. In doubt the dice
 * roll whole, and the roll's name shows the words, since a note such as
 * "speed halved" or "halved for the rogue" must not stop anyone in a fight.
 *
 * So the rule asks what makes a division clear: between the dice and the
 * division stands nothing but words for the roll itself, "8d6 fire damage,
 * halved", or its name, "8d6 fireball / 2", and behind it nothing that gives
 * it to somebody else. Any word may be a name, but for the few that no name
 * goes on with (NO_NAME). Everywhere else a word that nobody thought of
 * leaves the dice rolling.
 */
export type Division = { said: string; half: boolean };

const TYPE = `(?:(?:${DAMAGE_TYPES.join("|")}|damage|dmg)(?!\\p{L}))`;
const word = (words: string) => `(?<!\\p{L})(?:${words})(?!\\p{L})`;

/** A number that divides, whole: what is left of "/ 2.5" or "/ -2" would read as a part of its own. The comma of "/ 2,1d4 cold" stands before the next dice, and "/ 2d6" and "/ 2nd" hold no such number. Only a type may be glued to it, "/2fire". */
const DIVISOR = `((?:[+\\-\\u2212]|plus|minus)?\\s*(?:\\d+(?:\\s?[.,]\\d+)?|\\.\\d+)(?!(?!${TYPE})\\p{L}|\\d|\\.\\d|\\s?,\\d+(?!\\d*d[\\d%]))|${NUMBER_WORD}(?!\\p{L}))`;
/** The slash of "w/ 2 allies" is none. */
const SLASH = "(?<!(?<!\\p{L})w)[/\\u00f7\\u2215]";
/** "half of it cold" says what the half is made of. */
const DIVISION = new RegExp(`(?<sign>${SLASH}\\s*)${DIVISOR}|(?<!\\p{L})(?:divided?\\s+by\\s+${DIVISOR}|halved(?!\\p{L})|(?:half\\s+of|halve)\\s+(?:it|that|this)(?!\\p{L}|\\s+\\p{L}))`, "giu");

const MARKS = "[\\s,;:.()[\\]{}=*~|\\-\\u2212\\u2013\\u2014]";
/** Words for the roll itself and what may lead from it to the division. Beside a d20 a damage is another one's. */
const ITSELF = word("total|amount|sum|result|rolls?|rolled|all|everything|it|is|are|and|plus|then|now|but|also|resist(?:ed|ant|ances?|s)?");
const bare = (test: boolean) => `(?:${MARKS}|${ITSELF}${test ? "" : `|${TYPE}`})*`;
/** Words that no name of a roll goes on with, and things that are halved though nobody rolls them. */
const NO_NAME = [
  "if|when|while|until|unless|for|on|upon|at|in|into|with|without|from|by|against|vs?|versus|or|and|but|per|each|every|not|never|already|be|is|are|was|were|then|than|takes?|took|taken|only",
  "speed|movement|moves?|AC|DC|price|cost|time|duration|range|radius|reach|area|distance|space|height|weight|size|light|max|maximum|value",
].join("|");
/** A space, or the end of a note. */
const GAP = "[\\s)\\]}]";
const nameOf = (test: boolean) => {
  const one = `(?:(?!(?:${NO_NAME}${test ? `|${TYPE}` : ""})(?!\\p{L}))\\p{L}[\\p{L}'\\u2019/-]*|level\\s+\\d+|\\+\\d)`;
  return `${one}(?:${GAP}+${one}){0,4}`;
};
/** What stands between a part's dice and a division of them, also with a name in it. */
const BARE = [false, true].map((test) => new RegExp(`^${bare(test)}$`, "iu"));
const named = (front: string, test: boolean) => new RegExp(`^${front}*(?!${TYPE})${nameOf(test)}${bare(test)}$`, "iu");
const NAMED = [named(`(?:${GAP}|${TYPE})`, false), named(GAP, true)];
/** The dice's own name with no type in front. In "8d6 fire goblin halved" the type names the roll, and the goblin takes half. */
const NAMED_FIRST = named(GAP, false);
const ROUNDED = word("round(?:ed|ing)?|up|down|again");
/** A resistance, with its owner or without, as the noun: "for resistance", "for the rogue's fire resistance to cold". "The resistant rogue" and "the resistance fighter" are somebody. */
const RESISTANCE = `(?:(?!(?:${NO_NAME})(?!\\p{L}))\\p{L}[\\p{L}'\\u2019-]*\\s+){0,4}?resist(?:ances?)?(?!\\p{L})(?:\\s+(?:to|against)(?:\\s+${TYPE})+)?(?=\\s*(?:$|[^\\s\\p{L}]|${ROUNDED}|and\\b|then\\b))`;
/** Rounding, "to a whole number", "to the nearest 5". The nearest goblin and the whole party are somebody. */
const TO_WHOLE = "to\\s+(?:(?:an?|the)\\s+)?(?:(?:nearest\\s+)?(?:whole(?:\\s+(?:numbers?|points?))?|integers?)|nearest(?:\\s+\\d+)?)(?!\\s*[\\p{L}\\d])";
/** Why or how a roll is halved, where the same words in front of somebody say who takes the half. */
const REASON = `(?<!\\p{L})(?:(?:by|for|from|to|on|vs?|versus|against|due\\s+to|because\\s+of)\\s+${RESISTANCE}|${TO_WHOLE})`;
/** Nothing behind a division that gives it to somebody or something: the type, how it is rounded, a resistance, and more to reckon. */
const ENDS = [false, true].map((test) => new RegExp(`^(?:${MARKS}|${ITSELF}${test ? "" : `|${TYPE}`}|${ROUNDED}|${REASON}|[+/\\u00f7\\-\\u2212]\\s*\\d+)*$`, "iu"));
/** The one who takes the half, also in a note or behind the type or the name: "/ 2 for the rogue", "/ 2 fire (to the rogue)". */
const TARGET = [false, true].map((test) => new RegExp(`^${MARKS}*${test ? "" : `(?:${nameOf(false)}${GAP}+)?[(\\[{]?`}(?!${REASON})${word("for|to|on|vs?|versus|against")}`, "iu"));
/** "/ 2 if resistant" */
const ONLY_IF = /^[\s,]*(?:if|when|unless)\b/i;

/** Behind a sign's number, the things it counts: "/ 2 goblins", "/ 2 dire wolves", "/ 1 round", "/ 10 ft", "/ 10 min", "/ 2-handed". "/ 2 points" is the roll's own total. */
const PLURAL = "(?!(?:points|pts|hits)(?!\\p{L}))(?:\\p{L}{2,}(?<![isu])s|people|men|women|children)";
const COUNTED = new RegExp(`^(?:\\s+(?:(?!(?:${NO_NAME}|round(?:ed|ing)?)(?!\\p{L}))\\p{L}+\\s+)?${PLURAL}(?![\\p{L}'\\u2019])|\\s+(?:min|minute|sec|hr|hour|day|week|ft|foot|feet|handed)(?!\\p{L})|\\s?['\\u2019\\u2032](?!\\p{L})|\\s?-\\p{L})`, "iu");
/** Divided by 1 nothing changes, so a 1 before a word counts: "/ 1 dart". */
const ONE = new RegExp(`^\\s+(?!${TYPE})\\p{L}`, "iu");
/** A name's own number in front of a sign, "level 3 / 2". An item's "+1" is none. */
const OWN_NUMBER = /(?<!\+\s*\d*)\d\s*$/;
const ABILITY = ABILITY_KEYS.flatMap((key) => [key, ABILITY_NAMES[key]]).join("|");
/** What a save does to a damage is settled after the roll, in whatever order the words stand. "Dex 15" is a save with its DC. */
const SAVE = new RegExp(word(`sav(?:e|es|ed|ing)|DC\\s*\\d*|(?:${ABILITY})\\s*\\d+|pass(?:es|ed|ing)?|success(?:es|ful)?|succeeds?|fail(?:s|ed|ure)?`), "iu");
/** Where there is no save, the words for it say nothing of the damage. */
const NO_SAVE = new RegExp(word(`(?:no|without)\\s+(?:(?:an?|any)\\s+)?(?:(?:${ABILITY})\\s+)?(?:saves?|saving\\s+throws?)`), "giu");
const noSaves = (words: string) => words.replace(NO_SAVE, (said) => " ".repeat(said.length));

type Found = Division & { sign: boolean; spoken: boolean; at: number; to: number; before: string; after: string; typed: string };

const divisionsIn = (words: string) =>
  [...words.matchAll(DIVISION)].map(({ 0: said, 2: bySign, 3: byWords, groups, index: at }): Found => {
    const [by, to] = [bySign ?? byWords, at + said.length];
    return { said: said.replace(/(?<=\d)\s(?=[.,])/, ""), half: by === undefined || /^(?:2|two)$/i.test(by), sign: !!groups?.sign, spoken: byWords !== undefined, at, to, before: words.slice(0, at), after: words.slice(to), typed: words.slice(to) };
  });

/** Whether a division clearly stands on the dice that `before` starts behind. `typed` is what stands `after` it with its notes. */
function isClear({ said, sign, spoken, before, after, typed }: Found, test: boolean): boolean {
  const [alone, ends] = [BARE[+test]!.test(before), ENDS[+test]!.test(after)];
  if (TARGET[+test]!.test(typed)) return false;
  if (!sign && !spoken) return ends && (alone || (!test && NAMED_FIRST.test(before)));
  const counted = COUNTED.test(after) || (/\D1$/.test(said) && ONE.test(after));
  if (ONLY_IF.test(after) || (sign && (counted || OWN_NUMBER.test(before)))) return false;
  // Right behind the dice and their type the sign says it all, also in front of the roll's name.
  return (sign && BARE[0]!.test(before)) || ((ends || counted) && (alone || NAMED[+test]!.test(before)));
}

/** Words with every pair of brackets blanked, since what stands in them is a note, so every place stays. The last one stays too: in "level 3 (upcast) / 2" it parts the 3 from the slash. */
function noNotes(words: string): string {
  const said = words.replace(/\([^()]*\)|\[[^[\]]*\]|\{[^{}]*\}/g, (note) => "\0".repeat(note.length));
  return said === words ? words.replace(/\0+/g, (note) => ")".padStart(note.length)) : noNotes(said);
}

/**
 * The division of a part of a roll in the words `behind` it, of which the
 * first `end` letters are its own. `words` are all that stand behind the
 * roll's first dice, and `test` says that the roll is a d20's. A division
 * that ends behind `end` has its number read as the next part, a slash and 2
 * less for "/ -2", so it refuses whatever stands in front.
 */
export function divisionOn(behind: string, test: boolean, end = behind.length, words = behind): Division | undefined {
  const saves = !test && SAVE.test(noSaves(words));
  const said = noSaves(behind);
  return divisionsIn(noNotes(said)).find((one) => one.at < end && (one.to > end || (!saves && isClear({ ...one, after: one.after.slice(0, end - one.to), typed: said.slice(one.to) }, test))));
}

/** In front of the dice it halves. A "1/2" with no "of" may be a name's, "Scout CR 1/2 1d8+2". */
const HALF_AHEAD = /(?<![\p{L}\p{N}/])(?:(?:halved?|half|\u00bd)\s*(?:of\s+)?|(?:1\/2)\s*of\s+|^\s*1\/2\s*)(?:(?:the|an?|my)\s+)?\(?\s*$/iu;

/**
 * The division right beside dice in a text that the reader refuses,
 * "Fireball 8d6 / 2" and "half of 8d6". There it has no parts to go by, and
 * nothing rolls either way. What a d20 is rolled against and what a save
 * does are left out here too, since something else is the trouble then, as
 * the d4 in "1d20 save vs 8d6 / 2 + 1d4 bless". Who takes the half does not
 * count, since "8d6/2 for the rogue" with no space cannot be read.
 */
export function divisionSaid(text: string): Division | undefined {
  const d20 = ANY_D20.test(text);
  if (!d20 && SAVE.test(noSaves(text))) return undefined;
  const sums = [...text.matchAll(SUM)].filter(({ index }) => !(d20 && AGAINST.test(text.slice(0, index))));
  const beside = divisionsIn(text).find((one) => {
    const sum = sums.findLast(({ index }) => index < one.at);
    return sum && isClear({ ...one, before: one.before.slice(sum.index + sum[0].length), typed: "" }, false);
  });
  return beside ?? (sums.some(({ index }) => HALF_AHEAD.test(text.slice(0, index))) ? { said: "", half: true } : undefined);
}
