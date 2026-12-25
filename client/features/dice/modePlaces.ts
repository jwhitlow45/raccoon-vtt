import { addDie, MODES, MODES_JOINED, scan } from "#shared/dice/formula.ts";

/**
 * Where people put "adv" and "dis": in front of the dice, stuck to them,
 * behind a mark or alone. splitRollText reads them among the words behind a
 * formula and refuses each of those texts, since there the formula has to
 * start the text and end at a space. So they are written its way first, and
 * no text it reads changes.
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
/** Right behind the formula: "1d20adv", "1d20+5(dis)", or with a mark between, "1d20+5, dis". */
const NEXT = new RegExp(`^(?:[,;:/|&]\\s*)?(?=${held(MODES_JOINED.source)})`, "iu");

/** The modes a text starts with, and the text without them, or null. `meant` says that nobody typed its 1d20: "adv", "dis -1". */
export function modesAhead(text: string): { said: string; rest: string; meant: boolean } | null {
  const apart = text.replace(STUCK, "$& ");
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
  return next ? `${text.slice(0, text.length - rest.length).replace(/[+\-\u2212]\s*$/, "")} ${rest.slice(next[0].length)}` : text;
}

/** A text with the modes from its front behind the formula. One that is no roll stays as it is. */
export function modesBehind(text: string, said: string): string {
  const { rest, error } = scan(text);
  return error ? text : `${text.slice(0, text.length - rest.length)} ${said}${rest}`;
}

/** addDie for a text with modes in any of these places. The d20 that "adv" alone means is there already, so its button writes it. */
export function addTypedDie(text: string, sides: number): string {
  const ahead = modesAhead(text);
  if (!ahead) return addDie(modesApart(text), sides);
  return `${ahead.said} ${ahead.meant && sides === 20 ? ahead.rest : addDie(modesApart(ahead.rest), sides)}`;
}
