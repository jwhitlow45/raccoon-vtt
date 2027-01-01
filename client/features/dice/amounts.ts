import { formatFormula, MODES, NEGATING, withoutModes, type Formula } from "#shared/dice/formula.ts";
import { ABILITY_KEYS } from "#shared/model.ts";
import { DAMAGE_TYPES } from "#shared/rules/damage.ts";
import { ABILITY_NAMES, SKILLS } from "#shared/rules/skills.ts";

/**
 * The reader (logic.ts) stands for every typed text, but for two things that
 * are put right here. Of the parts of a roll named in brackets, "1d20+9 [+5
 * DEX, +4 PB]", it counts some twice and loses others, and a penalty such as
 * "-2 exhaustion" it loses in the roll's name.
 *
 * Only what a short list names is put right, and where that may mean
 * something else the reader stands too. With a list of what does not count
 * instead, every word that nobody thought of makes a wrong total, and a
 * wrong total looks right.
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
/** What may stand between parts. Any other word, as in "no +1d4 guidance" or "+4 DEX on top", says more of them than is understood here. */
const BETWEEN = all(`(?:(?:with|at)\\s+)?${word(MODES)}|${word("and")}|[\\s,;&]`);
/**
 * A closed pair of brackets and what stands in it. "<" and ">" are signs for
 * Disadvantage and Advantage too, so there a space stands before the pair and
 * no number after it, as one does in "<+5 if HP> 10".
 */
export const BRACKETS = /\[[^[\]]*\]|\{[^{}]*\}|\([^()]*\)|(?<=\s)<(?!\s)[^<>]+>(?!\s*\d)/g;

/** Dice with what is added to them. */
const SUM = all("(?:(?<![\\p{L}\\p{N}.])(?:\\d+\\s*[+\\-\\u2212]\\s*)+|(?<![\\p{L}\\p{N}.]))\\d*\\s*d\\s*(?:\\d+|%)(?:[kd][hl]\\d*)?(?![\\p{L}\\d])(?:\\s*(?:[+\\-\\u2212]|plus|minus)\\s*(?:\\d*d(?:\\d+|%)(?:[kd][hl]\\d*)?|\\d+)(?![\\p{L}\\d'\\u2019]))*");
/** Stands for each letter of dice and what is added to them. No text holds one, as with GAP in formula.ts. */
const DICE = "\0";
/** A penalty that every D20 Test takes. Words behind it may say that it is for something else, "-2 penalty to AC". */
const PENALTY = all(`(?<=[\\s,;:])[-\\u2212](\\d+)\\s+(?:(?:exhaustion|exhausted|bane)(?:\\s+penalty)?|penalty)(?=\\s*(?:$|[,;.!?]|(?:[+\\-\\u2212]|plus|minus)\\s*[\\d${DICE}]|${word("vs|versus|against")}))`);
/** The same with their sign and their name, "+ 1d4 bless". */
const DICE_SAID = all(`(?:[+\\-\\u2212]|plus|minus)?\\s*${DICE}+(?:\\s*${DIE_SOURCE})?`);
/** Any number with a sign. */
const LOOSE = /(?<![^\s,;:([{])([+\-\u2212]|plus|minus)\s*(\d+)/gi;

const WEAPONS = "(?:great|long|short)sword|(?:long|short)bow|(?:(?:light|heavy|hand)\\s+)?crossbow|(?:great|battle|hand)axe|(?:great)?club|(?:light\\s+|war)hammer|war\\s+pick|dagger|javelin|mace|quarterstaff|sickle|spear|dart|sling|flail|glaive|halberd|lance|maul|morningstar|pike|rapier|scimitar|trident|whip|blowgun|musket|pistol|unarmed\\s+strike";
/** What a roll is called that is no bonus of its own, as "aura" and "rage" may be. A d20's "Fire Bolt" is no fire. */
const NAMES = [...SOURCES, ...Object.values(SKILLS).map(({ name }) => name), WEAPONS, "to[\\s-]+hit|save|saving\\s+throw|check|init(?:iative)?|concentration|(?:melee|ranged|spell|weapon|ability|skill)(?=\\s)|attack|roll"].join("|");
const namesOf = ({ test }: { test: boolean }) => word(test ? NAMES : [NAMES, "damage|dmg|healing", ...DAMAGE_TYPES].join("|"));
const SMALL = word("an?|the|my|for|of|on|with|and");
/** Whether words hold nothing but a roll's names and marks, or letters that stand for a name in quotes (logic.ts). */
const isKnown = (words: string, roll: { test: boolean }) => !/[^\s,;:.!?]/.test(words.replace(all(`${namesOf(roll)}|${SMALL}|[\\ua000-\\ua0ff]+`), ""));
/** Of two names the second may have what stands right behind it, "attack, save: -2 penalty". */
const isOneName = (words: string) => !/[^\s,;:.]\s*[,;:.]\s*[^\s,;:.]/.test(words) || /[,;.]\s*$/.test(words);
const TYPED = has(word(DAMAGE_TYPES.join("|")));
/** Says that something is in the roll's number by now. */
const COUNTED = has(word("incl(?:u\\p{L}*)?|already|(?:ac)?counted|factored|applied|(?:in|with)\\s+it"));
/** What the roll is against. */
const TARGET = all(`${word("DC|AC")}\\s*\\d+|${word("vs|versus|against")}[^,;+\\-\\u2212()[\\]{}]*`);
/** Words that say what a number behind them belongs to, or when it counts. */
const ELSEWHERE = has(`${word("vs|versus|against|if|when|while|unless")}|${word("AC|DC|HP|speed|at|with|or")}\\s*$`);

const blank = (words: string) => " ".repeat(words.length);
const total = (numbers: readonly number[]) => numbers.reduce((sum, n) => sum + n, 0);
/** A formula's terms, each as "+5" or "-1d4". */
export const termsOf = (formula: Formula) => formula.map((term) => `${term.sign === 1 ? "+" : "-"}${formatFormula([{ ...term, sign: 1 }])}`);
/** `some` without each of `taken`, once. */
const without = (some: readonly string[], taken: readonly string[]) => taken.reduce<readonly string[]>((left, term) => (left.includes(term) ? left.toSpliced(left.indexOf(term), 1) : left), some);
const isSame = (a: readonly string[], b: readonly string[] | undefined) => a.length === b?.length && without(a, b).length === 0;
const isDie = (term: string) => term.includes("d");
const numbersOf = (terms: readonly string[]) => terms.filter((term) => !isDie(term)).map(Number);
const sourcesIn = (words: string, all = SOURCES) => all.filter((source) => has(word(source)).test(words));

/** What the reader has of a text, in the order of its damage types: the terms of each roll, and whether it is a d20's `test`. */
export type Read = readonly { terms: readonly string[]; test: boolean }[];
/** The roll that a place in a text speaks of. Its dice end at `slot`, its `name` goes from there to the place, and `front` is all of the text up to there. `later` tells that it has a number, but behind the place, and `typed` that the text has a damage type. */
type Roll = Read[number] & { slot: number; name: string; front: string; later: boolean; typed: boolean };
type Place = { at: number; end: number };
/**
 * A part of a roll in brackets, as the term it is. Without a sign "DEX 14"
 * and "15 DEX" may be a `score` or a DC. In a `note`, parentheses with no
 * `mode`, nothing says that it is added.
 */
type Part = Place & { term: string; sources: readonly string[]; signed: boolean; score: boolean; dealt: boolean; note: boolean; mode: boolean };
type Pair = Place & { parts: readonly Part[] };

/** The pairs of brackets that hold parts of a roll, each with its name, and nothing else. Behind a sign a pair is a part of its own, and one that is refused with its mode is none. */
function pairsIn(text: string): Pair[] {
  const unmoded = withoutModes(text);
  return [...text.matchAll(BRACKETS)].flatMap(({ 0: pair, index: at }) => {
    const words = pair.slice(1, -1);
    const mode = has(word(MODES)).test(words);
    const parts = [...words.matchAll(PART)].map(({ 0: said, index }): Part => {
      const [, sign, amount] = AMOUNT.exec(said.toLowerCase())!;
      const term = (!sign || /[+p]/.test(sign) ? "+" : "-") + (isDie(amount!) ? amount!.replace(/^d/, "1d") : Number(amount));
      return { at: at + 1 + index, end: at + 1 + index + said.length, term, sources: sourcesIn(said, isDie(amount!) ? DIE_SOURCES : SOURCES), signed: !!sign, score: !sign && !/^\s*[0-5]\D/.test(said), dealt: sourcesIn(said, DEALT).length > 0, note: pair.startsWith("(") && !mode, mode };
    });
    const named = parts.length > 0 && words.replace(PART, "").replace(BETWEEN, "") === "";
    return named && !pair.startsWith("<") && unmoded[at] === pair[0] && !/(?:[+\-\u2212*/]|\b(?:plus|minus))\s*$/i.test(text.slice(0, at)) ? [{ at, end: at + pair.length, parts }] : [];
  });
}

/** Words without their modes and all that is settled in them. Brackets with a number in them stay. */
const wordsOf = (said: string) => withoutModes(said.replace(/[\ue000-\uefff]+/g, blank)).replace(BRACKETS, (pair) => (/\d/.test(pair) ? pair : blank(pair)));

/**
 * Whether parts right behind a roll's name are the roll's. The name is known
 * words, or others alone. "Stealth, goblin" and "to hit target with AC" go
 * on to speak of something else.
 */
function isOfRoll(roll: Roll): boolean {
  const [said, names] = [wordsOf(roll.name), namesOf(roll)];
  if (/[\d()[\]{}<>+=*\u2212]|-(?!\p{L})/u.test(said) || ELSEWHERE.test(said) || (roll.test && /\b(?:damage|dmg)\b/i.test(said))) return false;
  return (/(?:^|[,;:.])\s*$/.test(said) && isKnown(said, roll) && isOneName(said)) || (!/[,;:.]/.test(said) && (has(`${names}\\s*$`).test(said) || (roll.test && !has(names).test(said))));
}

/**
 * Whether a penalty between two parts of a text is taken off its d20. Every
 * word of both has to be known, with marks between them, since any other may
 * say whose it is or that it is counted, as "goblin takes", "fail:" and "in
 * the 5" do.
 */
function isPenalized(front: string, behind: string): boolean {
  const [name, rest] = [front, behind.replace(TARGET, " ")].map((said) => said.replace(PENALTY, ",").replace(DICE_SAID, " ")) as [string, string];
  return [name, rest].every((said) => isKnown(said, { test: true })) && !ELSEWHERE.test(name) && isOneName(name);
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
  const words = wordsOf(roll.front).replace(TARGET, blank);
  const diced = [...words.matchAll(NAMED_DICE)].flatMap(([dice]) => sourcesIn(dice, DIE_SOURCES));
  const said = words.replace(NAMED_DICE, blank).replace(SUM, blank);
  const [numbers, own] = [parts.filter(({ term }) => !isDie(term)), numbersOf(roll.terms)];
  const sources = numbers.flatMap((part) => part.sources);
  // The roll's number may be another than the one they explain: it has the name of another source, or one that no list here knows.
  const other = sourcesIn(said).some((source) => !sources.includes(source));
  const unknown = /\p{L}/u.test(said.replace(all(`${namesOf(roll)}|${SMALL}`), ""));
  const due = parts.filter(({ term, dealt }) => isDie(term) && !(dealt && roll.test));
  const dice = due.filter(({ term, sources }) => !roll.terms.includes(term) || (diced.length > 0 && !sources.some((source) => diced.includes(source))));
  const add = (some: readonly Part[]) => some.map(({ term }) => term);

  if (numbers.length === 0) return (roll.test && parts.every(({ dealt }) => dealt)) || (dice.length > 0 && parts.every(({ mode }) => mode)) ? add(dice) : "as read";
  // "2d6 necrotic (-2 STR)" may say what the hit does.
  if (other || (!roll.test && roll.typed && numbers.some(({ term }) => term.startsWith("-")))) return "as read";
  if (own.length === 0) {
    // A roll has one ability, and "STR -1, DEX +2" are a creature's.
    const kinds = new Set(sources.map((source) => (ABILITIES.includes(source) ? "ability" : source)));
    const clear = !roll.later && kinds.size === sources.length && dice.length === due.length && !parts.some(({ score }) => score);
    return clear && (parts.some(({ mode }) => mode) || isOfRoll(roll)) ? add([...numbers, ...dice]) : "as read";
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

/** What is settled in a text, and the terms it adds behind the dice that end at `slot`. */
type Settled = { places: readonly Place[]; slot: number; terms: readonly string[] };

/**
 * A typed text with its parts in brackets and its penalties settled, or
 * undefined where the reader stands. What counts of them is behind the
 * roll's dice, and the letters that `hide` gives stand in their own place.
 */
export function corrected(text: string, hide: (words: string) => string, read: (text: string) => Read | undefined): { text: string } | { unclear: string } | undefined {
  const pairs = pairsIn(text);
  // A pair with parts ends a name as a mark does, one around a mode is nothing, and any other is a word that nobody knows.
  const masked = withoutModes(text.replace(SUM, (sum) => DICE.repeat(sum.length))).replace(BRACKETS, (pair, at: number) => (pairs.some((one) => one.at === at) ? "," : /^.\s*.$/.test(pair) ? " " : "x").repeat(pair.length));
  const penalties = [...masked.matchAll(PENALTY)];
  // "Without the [+3 DEX]" takes back what stands beside it, and so may any such word anywhere.
  if (pairs.length + penalties.length === 0 || NEGATING.test(withoutModes(text)) || COUNTED.test(text)) return undefined;

  const letters = new Map<number, string>();
  const hidden = (places: readonly Place[]) => places.reduce((said, { at, end }) => {
    if (!letters.has(at)) letters.set(at, hide(text.slice(at, end)));
    return said.slice(0, at) + letters.get(at)! + said.slice(end);
  }, text);
  // A mode stays where the reader finds it.
  const placesOf = (some: readonly Pair[]) => some.flatMap(({ at, end, parts }): readonly Place[] => (parts[0]!.mode ? parts : [{ at: at + 1, end: end - 1 }]));
  const termsIn = (said: string) => read(said)?.flatMap(({ terms }) => terms);
  const settled: Settled[] = [];
  const settledPlaces = () => settled.flatMap(({ places }) => places);

  const rollAt = (at: number): Roll | undefined => {
    const whole = hidden([...placesOf(pairs), ...settledPlaces()]);
    const front = whole.slice(0, at);
    const sum = [...front.replace(BRACKETS, blank).matchAll(SUM)].at(-1);
    if (!sum) return undefined;
    const slot = sum.index + sum[0].length;
    const [rolls, grown] = [read(front), read(`${front.slice(0, slot)} + 1 ${front.slice(slot)}`)];
    // Dice that are a name take no number.
    const i = rolls?.findIndex(({ terms }, i) => grown?.[i]?.terms.length === terms.length + 1) ?? -1;
    return i < 0 ? undefined : { ...rolls![i]!, slot, name: front.slice(slot), front, later: numbersOf(read(whole)?.[i]?.terms ?? []).length > 0, typed: TYPED.test(text) };
  };

  for (const { 0: said, 1: n, index: at } of penalties) {
    const roll = isPenalized(masked.slice(0, at), masked.slice(at + said.length)) ? rollAt(at) : undefined;
    if (roll?.test) settled.push({ places: [{ at, end: at + said.length }], slot: roll.slot, terms: [`-${Number(n)}`] });
  }

  const penalized = settledPlaces();
  const asRead = termsIn(hidden(penalized)) ?? [];
  const rolls = pairs.map(({ at }) => rollAt(at));
  for (const slot of new Set(rolls.flatMap((roll) => roll?.slot ?? []))) {
    const group = pairs.filter((_, i) => rolls[i]?.slot === slot);
    const roll = rolls.filter((roll) => roll?.slot === slot).at(-1)!;
    const parts = group.flatMap((pair) => pair.parts);
    // "[+5 DEX] [+5 DEX]" says it twice.
    const twice = new Set(group.map((pair) => pair.parts.flatMap(({ sources }) => sources).join())).size === 1;
    const explained = explain(parts, roll) || (twice && group.every((pair) => explain(pair.parts, roll)));
    const rest = termsIn(hidden([...penalized, ...placesOf(group)]));
    // "[+5 DEX] [+4 PB]" on +5 names its number in one pair, and the other is one more.
    if (!rest || (!explained && group.some((pair) => explain(pair.parts, roll)))) continue;
    const terms = addedBy(parts, roll, without(asRead, rest), explained);
    // Beside other brackets, or with a score among them, the list may speak of something else.
    if (terms === "unclear" && text.match(BRACKETS)!.length === 1 && !parts.some(({ score }) => score)) return { unclear: text.slice(group[0]!.at, group.at(-1)!.end) };
    if (terms !== "as read" && terms !== "unclear") settled.push({ places: placesOf(group), slot, terms });
  }

  // From the last to the first, so that no place moves before its turn.
  const whole = [...settled].sort((a, b) => b.places[0]!.at - a.places[0]!.at).reduce((said, { slot, terms }) => `${said.slice(0, slot)}${terms.map((term) => ` ${term[0]} ${term.slice(1)}`).join("")}${said.slice(slot)}`, hidden(settledPlaces()));
  const [live, rest, now] = [text, hidden(settledPlaces()), whole].map(termsIn);
  // What counts here may change how the reader takes the rest.
  if (!rest || !now || isSame(now, live) || !isSame(now, [...rest, ...settled.flatMap(({ terms }) => terms)])) return undefined;
  // Beside a number that counts here, and where the reader refuses the text, no other may stay in the name without a word.
  const numbered = settled.some(({ terms }) => numbersOf(terms).length > 0);
  const loose = [...hidden([...placesOf(pairs), ...penalized]).replace(SUM, blank).matchAll(LOOSE)].map(([, sign, n]) => `${/[+p]/i.test(sign!) ? "+" : "-"}${Number(n)}`);
  return (!live || numbered) && without(loose, rest).length > 0 ? undefined : { text: whole };
}
