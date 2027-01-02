import { formatFormula, MODES, withoutModes, type Formula } from "#shared/dice/formula.ts";
import { ABILITY_KEYS } from "#shared/model.ts";
import { DAMAGE_TYPES } from "#shared/rules/damage.ts";
import { ABILITY_NAMES, SKILLS } from "#shared/rules/skills.ts";

/**
 * The reader (logic.ts) stands for every typed text, but for two things that
 * are put right here. Of the parts of a roll named in brackets, "1d20+9 [+5
 * DEX, +4 PB]", it counts some twice and loses others, and a penalty such as
 * "-2 exhaustion" it loses in the roll's name.
 *
 * Only what a short list names is put right, at the end of a text, where no
 * word behind it can say that it is for something else. With a list of what
 * does not count instead, every word that nobody thought of makes a wrong
 * total, and a wrong total looks right.
 */
const word = (names: string) => `(?<!\\p{L})(?:${names})(?!\\p{L})`;
const all = (pattern: string) => new RegExp(pattern, "giu");
const has = (pattern: string) => new RegExp(pattern, "iu");

const ABILITIES = ABILITY_KEYS.map((key) => `${key}|${ABILITY_NAMES[key]}`);
/** What the numbers of a roll come from. */
const SOURCES = [...ABILITIES, "PB|prof|proficiency", "expertise"];
const SOURCE = `(?:(?:of|from)\\s+)?${word(SOURCES.join("|"))}(?:\\s+(?:bonus|mod|modifier)(?!\\p{L}))?`;
/** Dice that a hit deals, which no d20 takes. */
const DEALT = ["sneak\\s+attack", "(?:divine\\s+)?smite", "hex", "hunter['\\u2019]?s\\s+mark"];
const DIE_SOURCES = ["bless", "guidance", "bardic(?:\\s+inspiration)?|inspiration", "bane", ...DEALT];
const DIE_SOURCE = `(?:from\\s+)?${word(DIE_SOURCES.join("|"))}`;
/** "minus" is none here, since it may say that a part does not count. */
const SIGN = `(?:[+\\-\\u2212\\u2013\\u2014]|${word("plus")})`;
/** A part of a roll with its name behind it or in front. */
const PART = all(`${SIGN}?\\s*\\d+\\s*${SOURCE}|${SOURCE}[\\s:]*${SIGN}?\\s*\\d+|${SIGN}\\s*\\d*d\\d+\\s*${DIE_SOURCE}|${DIE_SOURCE}[\\s:]*${SIGN}\\s*\\d*d\\d+`);
const NAMED_DICE = all(`\\d*d\\d+\\s*${DIE_SOURCE}`);
const AMOUNT = has(`(${SIGN})?\\s*(\\d*d\\d+|\\d+)`);
const A_MODE = `(?:(?:with|at)\\s+)?${word(MODES)}`;
/** What may stand between parts. Any other word, as in "no +1d4 guidance" or "+4 DEX on top", says more of them than is understood here. */
const BETWEEN = all(`${A_MODE}|${word("and")}|[\\s,;&]`);
/**
 * A closed pair of brackets and what stands in it. "<" and ">" are signs for
 * Disadvantage and Advantage too, so there a space stands before the pair and
 * no number after it, as one does in "<+5 if HP> 10".
 */
export const BRACKETS = /\[[^[\]]*\]|\{[^{}]*\}|\([^()]*\)|(?<=\s)<(?!\s)[^<>]+>(?!\s*\d)/g;

/** Dice with what is added to them. */
export const SUM = all("(?:(?<![\\p{L}\\p{N}.])(?:\\d+\\s*[+\\-\\u2212]\\s*)+|(?<![\\p{L}\\p{N}.]))\\d*\\s*d\\s*(?:\\d+|%)(?:[kd][hl]\\d*)?(?![\\p{L}\\d])(?:\\s*(?:[+\\-\\u2212]|plus|minus)\\s*(?:\\d*d(?:\\d+|%)(?:[kd][hl]\\d*)?|\\d+)(?![\\p{L}\\d'\\u2019]))*");
/** A penalty that every D20 Test takes. */
const PENALTY = all("(?<=[\\s,;:])[-\\u2212](\\d+)\\s+(?:(?:exhaustion|exhausted|bane)(?:\\s+penalty)?|penalty)(?!\\p{L})");
/** Stands for each letter of a correction, or for a name. No text holds one, as with GAP in formula.ts. */
const MARK = "\0";
/** The end of a text that holds corrections, modes and marks alone. */
const ENDING = has(`(?:[\\s,;.${MARK}]|[([{]\\s*${A_MODE}\\s*[)\\]}]|${A_MODE})*$`);

const WEAPONS = "(?:great|long|short)sword|(?:long|short)bow|(?:(?:light|heavy|hand)\\s+)?crossbow|(?:great|battle|hand)axe|(?:great)?club|(?:light\\s+|war)hammer|war\\s+pick|dagger|javelin|mace|quarterstaff|sickle|spear|dart|sling|flail|glaive|halberd|lance|maul|morningstar|pike|rapier|scimitar|trident|whip|blowgun|musket|pistol|unarmed\\s+strike";
/** What a roll is called that is no bonus of its own, as "aura" and "rage" may be. A d20's "Fire Bolt" is no fire. */
const NAMES = [...SOURCES, ...Object.values(SKILLS).map(({ name }) => name), WEAPONS, "to[\\s-]+hit|save|saving\\s+throw|check|init(?:iative)?|concentration|(?:melee|ranged|spell|weapon|ability|skill)(?=\\s)|attack|roll"].join("|");
const namesOf = ({ test }: { test: boolean }) => word(test ? NAMES : [NAMES, "damage|dmg|healing", ...DAMAGE_TYPES].join("|"));
/** What the roll is against. */
const TARGET = all(`${word("DC|AC")}\\s*\\d+|${word("vs|versus|against")}[^,;+\\-\\u2212()[\\]{}]*`);
const TYPED = has(word(DAMAGE_TYPES.join("|")));

/** A name in quotes, whose letters these stand for (logic.ts). */
const QUOTED = /[\ua000-\ua0ff]/;

const blank = (words: string) => " ".repeat(words.length);
const total = (numbers: readonly number[]) => numbers.reduce((sum, n) => sum + n, 0);
/** A formula's terms, each as "+5" or "-1d4". */
export const termsOf = (formula: Formula) => formula.map((term) => `${term.sign === 1 ? "+" : "-"}${formatFormula([{ ...term, sign: 1 }])}`);
/** `some` without each of `taken`, once. */
const without = (some: readonly string[], taken: readonly string[]) => taken.reduce<readonly string[]>((left, term) => (left.includes(term) ? left.toSpliced(left.indexOf(term), 1) : left), some);
const isSame = (a: readonly string[], b: readonly string[] | undefined) => a.length === b?.length && without(a, b).length === 0;
const isDie = (term: string) => term.includes("d");
/** How many dice of the sign and size of `die` there are, as in "+2d4" for "+1d4". */
const countOf = (terms: readonly string[], die: string) => total(terms.filter((term) => term[0] === die[0] && term.split("d")[1] === die.split("d")[1]).map((term) => Number(term.slice(1).split("d")[0])));
const numbersOf = (terms: readonly string[]) => terms.filter((term) => !isDie(term)).map(Number);
const sourcesIn = (words: string, all = SOURCES) => all.filter((source) => has(word(source)).test(words));

/** What the reader has of a text, in the order of its damage types: the terms of each roll, and whether it is a d20's `test`. */
export type Read = readonly { terms: readonly string[]; test: boolean }[];
/** The roll that corrections are for, with all of the text in `front` of them, and whether that holds its dice and `named` rolls alone. */
type Roll = Read[number] & { front: string; named: boolean };
type Place = { at: number; end: number };
/**
 * A part of a roll in brackets, as the term it is. Without a sign "DEX 14"
 * and "15 DEX" may be a `score` or a DC. In a `note`, parentheses with no
 * `mode`, nothing says that it is added.
 */
type Part = Place & { term: string; sources: readonly string[]; signed: boolean; score: boolean; dealt: boolean; note: boolean; mode: boolean };
type Pair = Place & { parts: readonly Part[] };

/** The pairs of brackets that hold parts of a roll, each with its name, and nothing else. */
function pairsIn(text: string): Pair[] {
  return [...text.matchAll(BRACKETS)].flatMap(({ 0: pair, index: at }) => {
    const words = pair.slice(1, -1);
    const mode = has(word(MODES)).test(words);
    const parts = [...words.matchAll(PART)].map(({ 0: said, index }): Part => {
      const [, sign, amount] = AMOUNT.exec(said.toLowerCase())!;
      const term = (!sign || /[+p]/.test(sign) ? "+" : "-") + (isDie(amount!) ? amount!.replace(/^d/, "1d") : Number(amount));
      return { at: at + 1 + index, end: at + 1 + index + said.length, term, sources: sourcesIn(said, isDie(amount!) ? DIE_SOURCES : SOURCES), signed: !!sign, score: !sign && !/^\s*[0-5]\D/.test(said), dealt: sourcesIn(said, DEALT).length > 0, note: pair.startsWith("(") && !mode, mode };
    });
    const named = parts.length > 0 && words.replace(PART, "").replace(BETWEEN, "") === "";
    return named && !pair.startsWith("<") ? [{ at, end: at + pair.length, parts }] : [];
  });
}

/** Whether words hold names of rolls in a row, modes and names in quotes (the letters stand for those, logic.ts), with marks only behind them: in "attack, save: -2 penalty" the second has the penalty. Any other word may say whose a number is. */
function isNamed(words: string, roll: Read[number]): boolean {
  return new RegExp(`^[\\s${MARK}]*[\\s,;:.]*$`).test(words.replace(all(`[([{]\\s*${A_MODE}\\s*[)\\]}]|${A_MODE}`), " ").replace(all(`${namesOf(roll)}|[\\ua000-\\ua0ff]+`), MARK));
}

/** Whether the numbers of some parts come to the roll's number, or repeat one of it. */
function explain(parts: readonly Part[], { terms }: Roll): boolean {
  const [own, sum] = [numbersOf(terms), total(numbersOf(parts.map(({ term }) => term)))];
  return own.length > 0 && (own.includes(sum) || total(own) === sum);
}

/**
 * What `parts` add to their roll, whose number they may have `explained` and
 * of which the reader has `counted` some. "as read" where the reader stands,
 * and "unclear" where nobody can tell.
 */
function addedBy(parts: readonly Part[], roll: Roll, counted: readonly string[], explained: boolean): readonly string[] | "as read" | "unclear" {
  const words = withoutModes(roll.front).replace(BRACKETS, (pair) => (/\d/.test(pair) ? pair : blank(pair))).replace(TARGET, blank);
  const namedDice = [...words.matchAll(NAMED_DICE)].map(({ 0: dice, index }) => ({ sources: sourcesIn(dice, DIE_SOURCES), term: (/[-\u2212]\s*$/.test(words.slice(0, index)) ? "-" : "+") + /\d*d\d+/i.exec(dice)![0].toLowerCase().replace(/^d/, "1d") }));
  const said = words.replace(NAMED_DICE, blank).replace(SUM, blank);
  const [numbers, own] = [parts.filter(({ term }) => !isDie(term)), numbersOf(roll.terms)];
  const sources = numbers.flatMap((part) => part.sources);
  // The roll's number may be another than the one they explain: it has the name of another source, or one that no list here knows.
  const other = sourcesIn(said).some((source) => !sources.includes(source));
  const unknown = /\p{L}/u.test(said.replace(all(namesOf(roll)), ""));
  const due = parts.filter(({ term, dealt }) => isDie(term) && !(dealt && roll.test));
  const add = (some: readonly Part[]) => some.map(({ term }) => term);
  // A test's own die is the d20, wherever it stands, and a hit's are the first. The others may be the ones in brackets, unless each of their size has the name of another.
  const dies = roll.terms.filter(isDie);
  const behind = dies.toSpliced(roll.test ? Math.max(0, dies.findIndex((term) => /d20(?!\d)/.test(term))) : 0, 1);
  const named = namedDice.map(({ term }) => term);
  const isOther = ({ sources, term }: Part) => countOf(named, term) > 0 && countOf(behind, term) <= countOf(named, term) && !namedDice.some((dice) => sources.some((source) => dice.sources.includes(source)));
  const same = add(due.filter((part) => !isOther(part)));
  if (same.some((term) => countOf(behind, term) > 0 && countOf(behind, term) !== countOf(same, term))) return "as read";
  const dice = due.filter((part) => isOther(part) || countOf(behind, part.term) === 0);

  if (numbers.length === 0) return (roll.test && parts.every(({ dealt }) => dealt)) || (roll.named && dice.length > 0 && parts.every(({ mode }) => mode)) ? add(dice) : "as read";
  // "2d6 necrotic (-2 STR)" may say what the hit does.
  if (other || (!roll.test && TYPED.test(roll.front) && numbers.some(({ term }) => term.startsWith("-")))) return "as read";
  if (own.length === 0) {
    // A roll has one ability, and "STR -1, DEX +2" are a creature's.
    const kinds = new Set(sources.map((source) => (ABILITIES.includes(source) ? "ability" : source)));
    return roll.named && kinds.size === sources.length && dice.length === due.length && !parts.some(({ score }) => score) ? add([...numbers, ...dice]) : "as read";
  }
  const took = counted.filter((term) => !isDie(term)).length;
  // Where the reader counts some numbers and leaves others, it is wrong whatever they mean.
  const halved = took > 0 && took < numbers.length;
  if (unknown && !halved) return "as read";
  const notes = parts.every(({ note }) => note);
  const fits = total(numbersOf(add(numbers))) <= total(own.filter((n) => n > 0));
  if (explained || (notes && fits && took > 0)) return add(dice.filter(({ note, term }) => !note || counted.includes(term)));
  // Parts that the reader adds none of leave the roll as it was typed, also where they are not all of its number.
  if (took === 0) return numbers.length > 1 && !fits && !notes && parts.some(({ signed }) => signed) ? "unclear" : "as read";
  return fits || halved ? "unclear" : "as read";
}

/**
 * A typed text with the parts in brackets and the penalties at its end
 * settled, or undefined where the reader stands. What counts of them is
 * behind the roll's dice, and the letters that `hide` gives stand in their
 * own place.
 */
export function corrected(text: string, hide: (words: string) => string, read: (text: string) => Read | undefined): { text: string } | { unclear: string } | undefined {
  const penalties = [...text.matchAll(PENALTY)].map(({ 0: said, 1: n, index: at }) => ({ at, end: at + said.length, term: `-${Number(n)}`, tired: /exhaust/i.test(said) }));
  const found = [...pairsIn(text), ...penalties];
  const ending = ENDING.exec(found.reduce((said, { at, end }) => said.slice(0, at) + MARK.repeat(end - at) + said.slice(end), text))!.index;
  const last = found.filter(({ at }) => at >= ending);
  if (last.length === 0) return undefined;

  const [pairs, off] = [last.flatMap((one) => ("parts" in one ? [one] : [])), last.flatMap((one) => ("term" in one ? [one] : []))];
  const front = text.slice(0, Math.min(...last.map(({ at }) => at)));
  const sum = [...front.replace(BRACKETS, blank).matchAll(SUM)].at(-1);
  if (!sum || /[+\-\u2212*/]\s*$/.test(front)) return undefined;
  const [start, slot] = [sum.index, sum.index + sum[0].length];
  const [rolls, grown] = [read(front), read(`${front.slice(0, slot)} + 1 ${front.slice(slot)}`)];
  // Dice that are a name take no number.
  const one = rolls?.find(({ terms }, i) => grown?.[i]?.terms.length === terms.length + 1);
  if (!one) return undefined;
  const roll = { ...one, front, named: isNamed(front.slice(0, start), one) && isNamed(front.slice(slot), one) };
  // Two penalties may be one that is said twice, as in "-2 exhaustion, -2 exhaustion penalty", and so may one that the sum takes off too, as in "1d20+5-2 Stealth -2 exhaustion". A name in quotes may say anything of one. "-2 Bane" or "-2 penalty" may be what a die that the sum takes off came to, which exhaustion never is.
  if (off.length > 0 && (off.length > 1 || !roll.test || !roll.named || QUOTED.test(front) || roll.terms.includes(off[0]!.term) || (!off[0]!.tired && roll.terms.some((term) => isDie(term) && term.startsWith("-"))))) return undefined;

  const hidden = (places: readonly Place[]) => places.reduce((said, { at, end }) => said.slice(0, at) + hide(text.slice(at, end)) + said.slice(end), text);
  const termsIn = (said: string) => read(said)?.flatMap(({ terms }) => terms);
  // A mode stays where the reader finds it.
  const settled = hidden([...off, ...pairs.flatMap(({ at, end, parts }): readonly Place[] => (parts[0]!.mode ? parts : [{ at: at + 1, end: end - 1 }]))]);
  const [live, asRead, rest] = [text, hidden(off), settled].map(termsIn);
  if (!rest) return undefined;
  const parts = pairs.flatMap((pair) => pair.parts);
  const alone = pairs.map((pair) => explain(pair.parts, roll));
  // "[+5 DEX] [+5 DEX]" says it twice. In "[+5 DEX] [+4 PB]" on +5 the second is one more.
  const twice = new Set(pairs.map((pair) => pair.parts.flatMap(({ sources }) => sources).join())).size === 1 && alone.every(Boolean);
  const explained = explain(parts, roll) || twice;
  const added = pairs.length === 0 ? [] : !explained && alone.includes(true) ? "as read" : addedBy(parts, roll, without(asRead ?? [], rest), explained);
  // Beside other brackets, or with a score among them, a list may speak of something else, and beside a penalty the number may be what is left of the list.
  if (added === "unclear" && off.length === 0 && text.match(BRACKETS)!.length === 1 && !parts.some(({ score }) => score)) return { unclear: text.slice(pairs[0]!.at, pairs.at(-1)!.end) };
  // Where the reader refuses the text, a number that the name would swallow may be why.
  if (typeof added === "string" || (!live && /(?:[+\-\u2212]|plus|minus)\s*\d/i.test(front.replace(SUM, "")))) return undefined;
  // "-2 Bane" may be what the "-1d4 Bane" in brackets came to.
  if (off.length > 0 && added.some((term) => term.startsWith("-"))) return undefined;
  const terms = [...added, ...off.map(({ term }) => term)];
  const whole = `${settled.slice(0, slot)}${terms.map((term) => ` ${term[0]} ${term.slice(1)}`).join("")}${settled.slice(slot)}`;
  const now = termsIn(whole);
  return !now || isSame(now, live) || !isSame(now, [...rest, ...terms]) ? undefined : { text: whole };
}
