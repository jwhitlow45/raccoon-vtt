import { formatFormula, parseFormula, withoutModes, type Formula } from "#shared/dice/formula.ts";
import { ABILITY_KEYS } from "#shared/model.ts";
import { DAMAGE_TYPES } from "#shared/rules/damage.ts";
import { ABILITY_NAMES, SKILLS } from "#shared/rules/skills.ts";
import { holdsThreat } from "./spacedDice.ts";

/**
 * The amounts of a typed roll that the reader (logic.ts) loses in the name
 * or counts twice: those in brackets, a number beside a mode, and a minus
 * beside a word. A wrong total looks right, so each of them has one fate.
 * It counts, it is a remark that adds nothing, or nobody can tell and the
 * text is refused. All others are as the reader has them, and so is every
 * text without brackets, a mode or a minus, which leaves here unread
 * (corrected).
 */
type Fate = "counts" | "remark" | "unclear" | "as read";

const ABILITY = [...ABILITY_KEYS, ...Object.values(ABILITY_NAMES)].join("|");
const SKILL = Object.values(SKILLS).map(({ name }) => name).join("|");
const word = (names: string) => `(?<!\\p{L})(?:${names})(?!\\p{L})`;
const row = (names: string) => word(`(?:${names})(?:(?:\\s*[/&+,]\\s*|\\s+(?:and\\s+)?)(?:${names}))*(?:\\s+(?:bonus|rolls?))?`);
/** What a number comes from. */
const SOURCE = `${ABILITY}|${SKILL}|PB|prof|proficiency|expertise`;
const A_TEST = "to[\\s-]+hit|sav(?:e|ing\\s+throw)|check|init(?:iative)?|concentration";
/** An own name says what the roll's own number is made of, "STR/DEX", "Dex save", "proficiency bonus". A "bonus" alone may be any other. No name stands in a row twice, or a long text would be read in too many ways. */
const OWN = row(`${SOURCE}|${A_TEST}|mod|modifier|melee|ranged|(?:spell\\s+)?(?<!sneak\\s+)attack`);
const TYPE = word(DAMAGE_TYPES.join("|"));
/** Words that say nothing of their own about a number beside them. */
const SMALL = word("the|an?|your|my|its|of|from|for|to|and|with|incl(?:uding|udes)?");
const SIGN = "(?:\\+|[-\\u2212]|(?<![\\p{L}\\p{N}])(?:plus|minus)(?=\\s|\\d))";
/** The same in brackets, where a pasted dash is a minus too. */
const ANY_SIGN = `(?:${SIGN}|[\\u2013\\u2014])`;
const A = "(?:(?:an?|the|my)\\s+)?";
const DIE = "\\d*d(?:\\d+|%)(?:[kd][hl]\\d*)?";
/** The end of a number, or a name of the roll's own glued to it, "+5DEX". "5th" and "120'" are words. */
const ENDS = `(?![\\d'\\u2019]|\\.\\d|(?!(?:${SOURCE}|${A_TEST})(?!\\p{L}))\\p{L})`;

const all = (pattern: string) => new RegExp(pattern, "giu");
const has = (pattern: string) => new RegExp(pattern, "iu");
/**
 * A closed pair of brackets and what stands in it. "<" and ">" are signs for
 * Disadvantage and Advantage too, so there a space stands before the pair and
 * no number after it, as one does in "<+5 if HP> 10".
 */
export const BRACKETS = /\[[^[\]]*\]|\{[^{}]*\}|\([^()]*\)|(?<=\s)<(?!\s)[^<>]+>(?!\s*\d)/g;
/** What the roll is against, and an ability's score, "DEX 14": neither holds a bonus. */
const TARGET = /(?<!\p{L})(?:(?:DC|AC)\s*\d+|(?:vs\.?|versus|against)\s(?:(?!(?:plus|minus)\s)[^,;+\-\u2212()[\]{}])*)/giu;
const SCORE = all(`(?<=${word(ABILITY)}\\s*)(?:[89]|[12]\\d|30)(?!d?\\d)`);
/** Dice without a sign, with their words: another roll's. */
const ANOTHER = all(`(?<![\\p{L}\\p{N}]|[+\\-\\u2212\\u2013\\u2014]\\s*|(?<!\\p{L})(?:plus|minus)\\s*${A})${DIE}(?![\\p{L}\\d])[^,;]*`);
/** Amounts in a list: a signed one, whose number may stand behind its name, and a number in front of what it comes from or behind it. */
const LISTED = all(`(${ANY_SIGN})\\s*${A}(?:(${DIE})(?![\\p{L}\\d])|(?:${word(SOURCE)}\\s+)?(\\d+)${ENDS})|(?<![\\p{L}\\d.])(\\d+)(?=\\s*(?:${SOURCE})(?!\\p{L}))|(?<=${word(SOURCE)}[\\s:]*)(\\d+)${ENDS}`);
const [SMALLS, OWNS, TYPED, TO_HIT, ATTACK] = [all(SMALL), all(OWN), has(TYPE), has(word("to[\\s-]+hit")), has(word("attack|to[\\s-]+hit|AC"))];
/** What a hit deals, which no d20 takes. */
const DEALT = has(`${TYPE}|${word("damage|dmg|sneak\\s+attack|smite|hex|hunter['\\u2019]s\\s+mark|rage|crit(?:ical)?")}`);
/** Says that an amount is one more, whatever it is called: "+4 DEX on top". */
const MORE = has(word("on\\s+top|more|extra|additional|again|also|another|bonus"));

const blank = (words: string) => " ".repeat(words.length);
const wordless = (words: string) => !/[\p{L}\p{N}]/u.test(words);
const total = (numbers: readonly number[]) => numbers.reduce((sum, n) => sum + n, 0);
const signOf = (sign = "+") => (/^(?:\+|plus)$/i.test(sign) ? "+" : "-");
/** A formula's terms, each as "+5" or "-1d4". */
export const termsOf = (formula: Formula) => formula.map((term) => `${term.sign === 1 ? "+" : "-"}${formatFormula([{ ...term, sign: 1 }])}`);

/** `some` without each of `taken`, once. */
export const without = (some: readonly string[], taken: readonly string[]) => taken.reduce<readonly string[]>((left, term) => (left.includes(term) ? left.toSpliced(left.indexOf(term), 1) : left), some);

/** The words beside an amount: none, only own names, own names and others, or others alone. */
type Kind = "bare" | "own" | "mixed" | "foreign";
/** An amount at its place, as the term it would be. An `item` is a magic one's "+1" to "+3" right beside its name. */
type Amount = { at: number; end: number; term: string; item: boolean; words: string; kind: Kind };
/** The roll up to a list: its numbers, the dice added to its first ones, and the words before and behind the list. */
type Roll = { numbers: readonly number[]; dice: readonly string[]; before: string; behind: string; test: boolean };
/** `aside` are amounts in parentheses, and `mode` tells that a mode stands with them. */
type List = { amounts: readonly Amount[]; aside: boolean; mode: boolean };

const isDice = ({ term }: Amount) => term.includes("d");
const sumOf = (amounts: readonly Amount[]) => total(amounts.flatMap((amount) => (isDice(amount) ? [] : [Number(amount.term)])));

function kindOf(words: string): Kind {
  if (wordless(words)) return "bare";
  const said = words.replace(SMALLS, " ");
  const rest = words.replace(OWNS, " ").replace(SMALLS, " ");
  return rest === said ? "foreign" : wordless(rest) ? "own" : "mixed";
}

/** Whether words end with one that may be an item's, "Longsword", past marks and small words. */
function endsForeign(words: string): boolean {
  const said = words.replace(has(`(?:${SMALL}|[^\\p{L}\\p{N}])+$`), "");
  return /\p{L}$/u.test(said) && !has(`${OWN}$`).test(said);
}

/**
 * The amounts of a pair of brackets, whose inside starts at `from`, or none
 * where a number in it belongs to something else: "AC 15-17", "DC 8+3",
 * "-5/+10", "vs his Deception +3". What stands between two goes with the
 * one before it up to a comma or an "and", and with the one after it where
 * the names come first, "DEX +3 PB +2".
 */
function amountsIn(inside: string, from: number): Amount[] {
  const typed = withoutModes(inside).replace(SCORE, blank);
  const said = typed.replace(ANOTHER, blank).replace(TARGET, blank);
  const found = [...said.matchAll(LISTED)];
  if (found.some(({ 1: sign, index }, i) => {
    const before = typed.slice(i === 0 ? 0 : found[i - 1]!.index + found[i - 1]![0].length, index);
    return sign !== undefined && (/[\d/]\s*$/.test(before) || /(?<!\p{L})(?:vs\.?|versus|against|DC|AC)\s[^,;]*$/iu.test(before));
  })) return [];
  const namesFirst = found.length > 0 && !wordless(said.slice(0, found[0]!.index));
  let start = 0;
  const amounts = found.map(({ 0: text, 1: sign, 2: dice, 3: signed, 4: first, 5: last, index }, i) => {
    const end = index + text.length;
    const gap = said.slice(end, found[i + 1]?.index);
    const own = gap.slice(0, /[,;]|(?<!\p{L})(?:and|&)(?=.*\d)(?!\p{L})/iu.exec(gap)?.index ?? (found[i + 1] && namesFirst ? 0 : gap.length));
    // The name of "+ PB 2" stands inside it.
    const words = [said.slice(start, index), ...(dice ? [] : [text.replace(/^(?:plus|minus)/i, "").replace(/\P{L}+/gu, " ")]), own].join(" ");
    const item = /^\+[1-3]$/.test(text) && (/\p{L}\s*$/u.test(said.slice(start, index)) || (/^\s+\p{L}/u.test(own) && !has(`^\\s+${SMALL}`).test(own)));
    start = end + own.length;
    const term = signOf(sign) + (dice ? dice.toLowerCase().replace(/^d/, "1d") : Number(signed ?? first ?? last));
    return { at: from + index, end: from + end, term, item, words, kind: dice && !wordless(words) ? ("foreign" as const) : kindOf(words), loose: last !== undefined };
  });
  // "Stealth 15" alone may be no bonus.
  return amounts.every(({ loose }) => loose) ? [] : amounts;
}

const SOURCES = [...ABILITY_KEYS.map((key) => `${key}|${ABILITY_NAMES[key]}`), "PB|prof|proficiency"].map((names) => has(word(names)));
/** Whether the roll's number has the name of one source and the list that of others, "1d20+4 DEX [+4 PB]". A name such as "Dex save" is that of the whole. */
function ofAnother(words: string, name: string): boolean {
  const [named, said] = [name, words].map((text) => SOURCES.filter((source) => source.test(text))) as [RegExp[], RegExp[]];
  return named.length > 0 && said.length > 0 && !has(word(`${SKILL}|${A_TEST}`)).test(name) && !said.some((source) => named.includes(source));
}

/** The first fate whose row holds. */
const firstOf = (rows: readonly (readonly [holds: boolean, fate: Fate])[], other: Fate): Fate => rows.find(([holds]) => holds)?.[1] ?? other;

/** The fate that the amounts of a list share. */
function fateOf({ amounts, aside, mode }: List, { numbers, dice, before, behind, test }: Roll): Fate {
  const words = amounts.map(({ words }) => words).join(" ");
  const [own, foreign, bare] = [/own|mixed/, /foreign|mixed/, /bare/].map((kind) => amounts.some((amount) => kind.test(amount.kind))) as [boolean, boolean, boolean];
  const lone = amounts.length === 1 ? amounts[0] : undefined;
  const sum = sumOf(amounts);
  const most = total(numbers.filter((n) => n > 0));
  const diced = amounts.filter(isDice);
  const allDice = diced.length === amounts.length;
  const again = diced.every(({ term }) => dice.includes(term));
  const none = numbers.length === 0;
  const other = !aside && ofAnother(words, before);
  const small = /^\+[1-3]$/.test(lone?.term ?? "");
  // Dice beside an attack or a weapon may be its damage.
  const name = `${before} ${/^[^\d+\-\u2212,;:]*/.exec(behind.replace(TARGET, blank))![0]}`.replace(TARGET, blank);
  const attack = test && (ATTACK.test(before + behind) || /foreign|mixed/.test(kindOf(name)));
  const shared: [boolean, Fate][] = [
    [!allDice && again && !none && !other && (sum === total(numbers) || numbers.includes(sum)) && (aside ? own || !foreign : own && lone?.kind !== "mixed"), "remark"],
    [!test && TYPED.test(words), "as read"],
    [test && DEALT.test(words), aside ? "remark" : "as read"],
    [!test && TO_HIT.test(words), aside ? "remark" : "unclear"],
  ];
  if (aside && mode) return firstOf([
    ...shared,
    [none && !(attack && allDice), "counts"],
    [lone?.item === true && foreign, "as read"],
    [allDice && (again || (attack && bare)), "as read"],
    [allDice && !attack, "counts"],
    [own && !foreign && !bare && sum <= most, "remark"],
  ], "unclear");
  if (aside) return firstOf([
    ...shared,
    [(lone?.item === true && !own) || (small && bare && endsForeign(before)), "as read"],
    [foreign, none && own ? "unclear" : "as read"],
    [own && !bare, none ? "counts" : sum <= most ? "remark" : "as read"],
    [allDice, attack || again ? "as read" : "counts"],
    [none, "counts"],
  ], "unclear");
  return firstOf([
    ...shared,
    [(lone?.item === true && !own) || (small && bare && endsForeign(before)), "as read"],
    [none || !own, lone && !none && !lone.term.startsWith("-") ? "as read" : "counts"],
    [lone !== undefined && MORE.test(words), "as read"],
    [lone !== undefined && (other || sum > most), small ? "unclear" : "as read"],
    [small, "as read"],
  ], "unclear");
}

/** The fates in a list. Where its numbers alone are clear, its dice are a list of their own, "[+3 DEX, +2 PB, +1d4 bless]". */
function fatesOf(list: List, roll: Roll): Fate[] {
  const fate = fateOf(list, roll);
  const numbers = list.amounts.filter((amount) => !isDice(amount));
  if (fate !== "unclear" || numbers.length % list.amounts.length === 0) return list.amounts.map(() => fate);
  const [ofNumbers, ofDice] = [numbers, list.amounts.filter(isDice)].map((amounts) => fateOf({ ...list, amounts }, roll)) as [Fate, Fate];
  // A list does not count by half.
  const half = ofNumbers === "counts" && ofDice !== "counts";
  return list.amounts.map((amount) => (half ? "unclear" : isDice(amount) ? ofDice : ofNumbers));
}

const NUMBER = `(?:[+\\-\\u2212]|(?<!\\p{L})(?:plus|minus)(?=\\s))\\s*\\d+${ENDS}`;
/** Stands for each letter of a mode. No text holds one, as with GAP in formula.ts. */
const MODE = "\0";
/** Right behind a mode, a number or several, "no adv +2 +1d4". */
const BESIDE_MODE = all(`(?<=${MODE}[\\s,;:/&]*)${NUMBER}(?:\\s*(?:${NUMBER}|[+\\-\\u2212]\\s*${DIE}(?![\\p{L}\\d])))*`);
/** A minus right at its number with a word behind, "-2 exhaustion". In "Stealth - 2 goblins" the dash joins two names. */
const MINUS = all(`(?<=[\\s,;:${MODE}])(?<![<>]\\s*)[-\\u2212]\\d+${ENDS}(?=\\s+\\p{L})`);
/** Behind a number these say nothing of it: the end, a mark, or what the roll is for. */
const ENDS_THERE = has(`^\\s*(?:$|[^\\p{L}\\p{N}\\s]|${word("vs|versus|against|for|on|at|from|of|in|to|because|while|if|when")})`);
/** What a minus takes from something else or only counts: "-10 ft", "-2 AC", "-2 goblins". The reader has its own rule for "-2 and" and "-2 dice". */
const TAKES_NOTHING = has(`^\\s*(?:${word("ft|feet|foot|miles?|speed|AC|DC|HP|and|or|but|then|with|plus|minus|dice|die|kept|dropped")}|\\p{L}{2,}(?<![su])s(?!\\p{L}))`);
/** Dice with what is added to them. */
const SUM = all(`(?:(?<![\\p{L}\\p{N}.])(?:\\d+\\s*[+\\-\\u2212]\\s*)+|(?<![\\p{L}\\p{N}.]))\\d*\\s*d\\s*(?:\\d+|%)(?:[kd][hl]\\d*)?(?![\\p{L}\\d])(?:\\s*(?:[+\\-\\u2212]|plus|minus)\\s*(?:${DIE}|\\d+)(?![\\p{L}\\d'\\u2019]))*`);

/** A text that the reader takes right: what counts stands behind the dice, and hidden words stand for it and for each remark in the name. `plain` is the same without what `counted`, and `remarks` are the amounts that add nothing. */
export type Corrected = { text: string; plain: string; counted: readonly string[]; remarks: readonly string[] } | { unclear: string };

/** What the reader has of a text, in the order of its damage types: the terms of each roll, and whether it is a d20's `test`. */
export type Read = readonly { terms: readonly string[]; test: boolean }[];

/**
 * A typed text with its amounts settled from left to right, each against the
 * roll as it stands by then, or undefined where the reader has them right.
 * `hide` gives letters that stand for words the reader is to pass over.
 */
export function corrected(text: string, hide: (words: string) => string, read: (text: string) => Read | undefined): Corrected | undefined {
  const unmoded = withoutModes(text);
  const marked = text.replace(/[^]/g, (letter, i: number) => (unmoded[i] === letter ? letter : MODE)).replace(BRACKETS, (pair) => (wordless(pair) ? MODE : "]").repeat(pair.length));
  const words = marked.replace(SUM, blank);
  const [counted, remarks]: [string[], string[]] = [[], []];
  // `slot` is where the dice of the last roll end in `out`.
  let [out, plain, done, slot] = ["", "", 0, 0];
  let changed = false;
  let unclear: string | undefined;
  const copy = (to: number) => {
    out += text.slice(done, to);
    plain += text.slice(done, to);
    done = to;
  };
  const put = (end: number, fate: Fate, terms: readonly string[]) => {
    if (fate === "as read") return;
    const said = hide(text.slice(done, end));
    if (fate === "remark") remarks.push(...terms);
    else {
      const sum = terms.map((term) => ` ${term[0]} ${term.slice(1)}`).join("");
      out = `${out.slice(0, slot)}${sum}${out.slice(slot)}`;
      slot += sum.length;
      counted.push(...terms);
    }
    out += said;
    plain += said;
    done = end;
  };
  /** The roll of the last dice in front of a list, or undefined where the reader refuses what stands there. */
  const rollAt = (at: number, end: number): Roll | undefined => {
    const rolls = read(out);
    for (const { 0: sum, index } of [...out.replace(BRACKETS, blank).matchAll(SUM)].reverse()) {
      slot = index + sum.length;
      // Dice that are a name take no number.
      const grown = read(`${out.slice(0, slot)} + 1 ${out.slice(slot)}`);
      const roll = rolls?.find(({ terms }, i) => terms.length + 1 === grown?.[i]?.terms.length);
      if (roll) return { numbers: roll.terms.filter((term) => !term.includes("d")).map(Number), dice: roll.terms.filter((term) => term.includes("d")).slice(1), before: words.slice(0, at), behind: words.slice(end), test: roll.test };
    }
    return undefined;
  };

  function readRow(row: readonly (List & { at: number; end: number })[]): void {
    const [from, to] = [row[0]!.at, row.at(-1)!.end];
    copy(from);
    const roll = rollAt(from, to);
    const fates = new Map<Amount, Fate>();
    const judge = (lists: readonly List[], only?: Fate) => {
      if (!roll || lists.length === 0) return;
      const list = { aside: lists[0]!.aside, mode: lists.some(({ mode }) => mode), amounts: lists.flatMap(({ amounts }) => amounts) };
      // What counts in front of a list is in the roll by then: "1d20 [+5 DEX] (+5)".
      const more = [...fates].flatMap(([amount, fate]) => (fate === "counts" ? [amount] : []));
      const said = fatesOf(list, { ...roll, numbers: [...roll.numbers, ...more.filter((amount) => !isDice(amount)).map(({ term }) => Number(term))], dice: [...roll.dice, ...more.filter(isDice).map(({ term }) => term)] });
      // The roll's number may stand behind the list that says where it comes from, "1d20 [+3 INT] + 3".
      const later = roll.numbers.length === 0 && said.includes("counts") && list.amounts.some(({ kind }) => kind === "own") && outside.some((term) => Number(term) === sumOf(list.amounts));
      if (later) list.amounts.forEach((amount) => fates.set(amount, "as read"));
      else if (!only || said.every((fate) => fate === only)) list.amounts.forEach((amount, i) => fates.set(amount, said[i]!));
    };
    const left = () => row.filter(({ amounts }) => !fates.has(amounts[0]!));
    // The pairs with own names only, or one alone, may repeat the roll's number, and the others are a list of their own.
    judge(left().filter(({ amounts }) => amounts.every(({ kind }) => kind === "own")), "remark");
    for (const pair of left()) judge([pair], "remark");
    for (const aside of [false, true]) {
      const some = left().filter((pair) => pair.aside === aside);
      if (some.some(({ amounts }) => amounts.some(({ kind }) => kind === "own"))) judge(some);
      else for (const pair of some) judge([pair]);
    }
    for (const { at, end, mode, amounts } of row) {
      const said = amounts.map((amount) => fates.get(amount) ?? "as read");
      changed ||= said.some((fate, i) => fate !== "as read" && (!before || fate === "unclear" || asRead.includes(amounts[i]!.term) !== (fate === "counts")));
      if (said.includes("unclear")) unclear ??= text.slice(at, to);
      // Words beside a remark say nothing to the reader, but for a mode.
      const whole = !mode && said.every((fate) => fate === "counts" || fate === "remark");
      if (whole) {
        const [adds, nothing] = (["counts", "remark"] as const).map((fate) => amounts.flatMap(({ term }, i) => (said[i] === fate ? [term] : []))) as [string[], string[]];
        copy(at + 1);
        remarks.push(...nothing);
        put(end - 1, "counts", adds);
      } else amounts.forEach((amount, i) => {
        copy(amount.at);
        put(amount.end, said[i]!, [amount.term]);
      });
    }
  }

  /** Numbers behind a mode are the bonus of a roll that has none yet, as the reader has it right behind the dice, unless they may be an item's. */
  const besideMode = (at: number, end: number, roll: Roll): Fate => {
    if (roll.numbers.length > 0) return "as read";
    const after = marked.slice(end);
    const ownAfter = has(`^\\s*(?:(?:the|my)\\s+)?${OWN}`).test(after);
    if (has(`^\\s*(?:${TYPE}|${word("dice|die|kept|dropped")}|d\\s*[\\d%])`).test(after)) return "as read";
    return ownAfter || (ENDS_THERE.test(after) && !endsForeign(words.slice(0, at))) ? "counts" : "as read";
  };
  const minus = (at: number, end: number, roll: Roll): Fate => {
    const [before, after] = [words.slice(0, at), words.slice(end)];
    if (/\d\s*$/.test(before) || holdsThreat(marked.slice(0, at)) || /(?<!\p{L})(?:vs\.?|versus|against)\s[^,;\]]*$/iu.test(before)) return "as read";
    if (TAKES_NOTHING.test(after) || has(`^\\s*${TYPE}`).test(after)) return "as read";
    return has(`^\\s*${OWN}`).test(after) && roll.numbers.includes(Number(termsIn(text.slice(at, end))[0])) ? "as read" : "counts";
  };
  const termsIn = (said: string) => Array.from(said.matchAll(/([^\d\s]*)\s*(\d*d(?:\d+|%)(?:[kd][hl]\d*)?|\d+)/gi), ([, sign, term]) => signOf(sign) + (/d/i.test(term!) ? term!.toLowerCase().replace(/^d/, "1d") : Number(term)));
  const beside = (fateOf: (at: number, end: number, roll: Roll) => Fate) => ({ 0: said, index: at }: RegExpExecArray) => ({
    at,
    end: at + said.length,
    read: () => {
      copy(at);
      const roll = rollAt(at, at + said.length);
      const fate = roll ? fateOf(at, at + said.length, roll) : "as read";
      changed ||= fate !== "as read";
      put(at + said.length, fate, termsIn(said));
    },
  });

  const pairs = [...text.matchAll(BRACKETS)].flatMap(({ 0: pair, index: at }) => {
    const inside = pair.slice(1, -1);
    const amounts = amountsIn(inside, at + 1);
    return amounts.length > 0 ? [{ at, end: at + pair.length, aside: pair.startsWith("("), mode: withoutModes(inside) !== inside, amounts }] : [];
  });
  const pieces = [...[...marked.matchAll(BESIDE_MODE)].map(beside(besideMode)), ...[...words.matchAll(MINUS)].map(beside(minus))];
  // A text with none of them is the reader's alone, and is not read twice.
  if (pairs.length + pieces.length === 0) return undefined;

  // What the reader counts of the amounts in brackets, and what it has without them.
  const before = read(text);
  const termsOfAll = (rolls: Read = []) => rolls.flatMap(({ terms }) => terms);
  const outside = termsOfAll(read(text.replace(BRACKETS, (pair) => pair[0] + hide(pair.slice(1, -1)) + pair.at(-1))));
  const asRead = without(termsOfAll(before), outside);

  while (pairs.length > 0) {
    const next = pairs.findIndex(({ at }, i) => i > 0 && has(`\\d|${ANY_SIGN}`).test(marked.slice(pairs[i - 1]!.end, at)));
    const row = pairs.splice(0, next < 0 ? pairs.length : next);
    pieces.push({ at: row[0]!.at, end: row.at(-1)!.end, read: () => readRow(row) });
  }
  for (const piece of pieces.sort((a, b) => a.at - b.at)) if (piece.at >= done) piece.read();
  copy(text.length);
  return !changed ? undefined : unclear !== undefined ? { unclear } : { text: out, plain, counted, remarks };
}
