import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import fc from "fast-check";
import { AREA_SPELLS } from "#shared/srd/area-spells.ts";
import { SAVE_SPELLS } from "#shared/srd/save-spells.ts";
import { readingOf as frozenReading, typedRolls as frozenRolls } from "./frozenReader.testing.ts";
import { readingOf, typedRolls, type TypedRolls } from "./logic.ts";

/*
 * The rule of amounts.ts, said from both sides. Texts that are not on its
 * short list read exactly as they did before it came (frozenReader.testing.ts).
 * Texts that are on it are put together out of known parts, and the parts
 * alone say what each roll adds up to. A wrong total still looks right, so
 * nothing here asks the reader what it thinks.
 */
const same = (text: string) => {
  assert.deepEqual(typedRolls(text), frozenRolls(text), text);
  assert.deepEqual(readingOf(text), frozenReading(text), text);
};
const total = (numbers: readonly number[]) => numbers.reduce((sum, n) => sum + n, 0);
const signed = (n: number) => `${n < 0 ? "-" : "+"}${Math.abs(n)}`;
const termsIn = (formulas: readonly string[]) => [...`+${formulas.join("+")}`.matchAll(/[+-][^+-]+/g)].map(([term]) => term).sort();
const termsOf = (text: string) => {
  const typed = typedRolls(text);
  assert.ok(typed.ok, `${text}: ${typed.ok ? "" : typed.error}`);
  return termsIn(typed.rolls.map(({ formula }) => formula));
};
/** A roll's name has room for 60 letters. */
const fits = (text: string) => text.length <= 60;

const ABILITY = ["DEX", "wis", "STR", "Charisma", "CON modifier"] as const;
const PROFICIENT = ["PB", "prof", "proficiency bonus"] as const;
const PAIRS = ["[]", "[]", "()", "{}"] as const;
const dice = fc.constantFrom("1d20", "1d20+5", "1d20+9", "1d20-1", "1d20 + 4 + 3", "1d20+1d4", "2d6", "1d8+4", "4d6kh3");
const names = ["Stealth", "to hit", "Dex save", "attack,", "longsword", "Goblin", "Goblin 3", "Fire Bolt", "slashing", "vs AC 15", "vs the goblin", "DC 15,", "save vs 8d6 fire", "pass without trace", "at range", "STR 14", "+1 longsword", "+ 1d4 bless", "+ 7 cover", "adv", "no adv", "(dis)", ", dis", "(half cover)", "[cover]"] as const;
const named = fc.array(fc.constantFrom(...names), { maxLength: 2 });
const amount = fc.tuple(fc.constantFrom("+", "+", "-", "", "+ ", "plus "), fc.integer({ min: 0, max: 12 })).map(([sign, n]) => sign + n);

test("a pair of brackets in which one amount has no name from the list, or a word takes one back, reads as it did", () => {
  const part = fc.oneof(
    fc.tuple(amount, fc.constantFrom(...ABILITY, ...PROFICIENT, "expertise"), fc.boolean()).map(([n, name, ahead]) => (ahead ? `${name} ${n}` : `${n} ${name}`)),
    fc.constantFrom("+1d4 bless", "+1d4 guidance", "+2d6 sneak attack", "Hex +1d6", "adv", "dis"),
  );
  const unnamed = fc.oneof(
    fc.tuple(amount, fc.constantFrom("", "bless", "magic", "archery", "aura", "rage", "GWM", "Arcana", "to hit", "cover", "exhaustion", "penalty", "fire", "AC", "HP", "DC", "ft", "ft reach", "speed", "spell slot", "charge", "arrows", "to AC", "on top", "DEX on top", "DEX instead", "DEX or", "PB x2", "DEX vs AC 15", "STR save")).map((words) => words.join(" ")),
    fc.constantFrom("DC 15", "AC 15-17", "vs Stealth +6", "-5/+10", "+1d4", "1d4 bless", "+1d6 fire", "1d8+3 slashing", "8 + 3 DEX", "+2 from Aura", "= 5"),
    fc.tuple(fc.constantFrom("no", "not", "without", "never", "minus", "doesn't", "ignore", "lost", "if"), part).map((words) => words.join(" ")),
    fc.tuple(part, fc.constantFrom("lost", "ended", "used", "gone", "expired", "not now", "isn't on")).map((words) => words.join(" ")),
  );
  const pair = fc.tuple(fc.constantFrom(...PAIRS), fc.array(part, { maxLength: 2 }), unnamed, fc.array(part, { maxLength: 1 }), fc.constantFrom(", ", " ", " and ")).map(([ends, before, odd, after, join]) => ends[0]! + [...before, odd, ...after].join(join) + ends[1]!);
  let rolled = 0;
  fc.assert(
    fc.property(dice, named, fc.array(pair, { minLength: 1, maxLength: 2 }), named, (dice, before, pairs, after) => {
      const text = [dice, ...before, ...pairs, ...after].join(" ");
      // What two modes say together is no matter of brackets.
      fc.pre((text.match(/adv|dis/gi) ?? []).length < 2);
      same(text);
      if (typedRolls(text).ok) rolled++;
    }),
    { numRuns: 20_000 },
  );
  assert.ok(rolled > 5_000, `${rolled} rolled`);
});

test("a minus before any other word, or where the penalty may be another's, reads as it did", () => {
  const other = fc.constantFrom("cover", "elevation", "AC", "to hit", "to AC", "to all saves", "ft", "speed", "HP", "spell slot", "charge", "arrow", "ki point", "gp", "DEX", "PB", "goblin", "goblins", "sharpshooter", "GWM", "magic", "prone", "vs poison", "levels of exhaustion", "exhaustion level", "penalty to AC", "penalty on saves", "penalties", "banes", "DEX exhaustion");
  const owned = fc.tuple(fc.constantFrom("at", "with", "target with AC", "if hidden", "AC", "DC", "HP", "attack, speed", "vs Goblin", "against it", "no", "without the", "AC 15"), fc.integer({ min: 1, max: 10 }), fc.constantFrom("exhaustion", "exhausted", "penalty", "Bane", "cover")).map(([ahead, n, word]) => `${ahead} -${n} ${word}`);
  const unknown = fc.constantFrom("goblin", "goblin takes", "Fire Bolt", "incl", "including", "fail", "on a fail", "target", "next roll", "already", "hurried", "speed", "saves", "Stealth of Pete");
  const mark = fc.constantFrom("", ".", ",", ":", ";", "!", "?");
  const beside = fc.tuple(unknown, mark, fc.integer({ min: 1, max: 10 }), fc.constantFrom("exhaustion", "exhausted", "penalty", "Bane"), mark, fc.boolean()).map(([words, mark, n, word, later, ahead]) => (ahead ? `${words}${mark} -${n} ${word}` : `-${n} ${word}${later} ${words}`));
  const less = fc.oneof(fc.tuple(fc.integer({ min: 1, max: 10 }), other).map(([n, word]) => `-${n} ${word}`), owned, beside, beside);
  let rolled = 0;
  fc.assert(
    fc.property(dice, named, fc.array(less, { minLength: 1, maxLength: 2 }), named, (dice, before, less, after) => {
      const text = [dice, ...before, ...less, ...after].join(" ");
      fc.pre((text.match(/adv|dis/gi) ?? []).length < 2);
      same(text);
      if (typedRolls(text).ok) rolled++;
    }),
    { numRuns: 20_000 },
  );
  assert.ok(rolled > 5_000, `${rolled} rolled`);
});

const shape = fc.constantFrom(...PAIRS);
/** `numbers` with a name each, in one pair of brackets or one for each, the names in front or behind. */
const listed = (numbers: readonly number[], names: readonly string[]): fc.Arbitrary<string> =>
  fc.tuple(shape, fc.boolean(), fc.boolean(), fc.constantFrom(", ", " ", " and "), fc.constantFrom("", "", "plus ")).map(([pair, each, ahead, join, word]) => {
    const notes = numbers.map((n, i) => (ahead ? `${names[i]} ${signed(n)}` : `${n > 0 && word ? word + n : signed(n)} ${names[i]}`));
    return each ? notes.map((note) => pair[0] + note + pair[1]).join(" ") : pair[0] + notes.join(join) + pair[1];
  });
/** One ability, a proficiency and an expertise, in any order. */
const kinds = fc.tuple(fc.constantFrom(...ABILITY), fc.constantFrom(...PROFICIENT)).chain((two) => fc.shuffledSubarray([...two, "expertise"], { minLength: 3 }));
/** Up to three numbers that come to `whole`, the first of them never smaller than one. */
const split = (whole: number) => fc.array(fc.integer({ min: -3, max: 6 }).filter((n) => n !== 0), { maxLength: 2 }).map((more) => (whole - total(more) > 0 ? [whole - total(more), ...more] : [whole]));
/** What a roll is called, whose number is then its own. */
const called = ["", "", " adv", " no adv", " (dis)", ", dis", " Stealth", " Longsword", " Arcana check, adv", " spell attack,"] as const;
/** What may stand behind: the end, or a mode. */
const ENDS = ["", "", ".", " adv", ", dis", " (with advantage)"] as const;
const oneMode = (...words: string[]) => (words.join().match(/adv|dis/gi) ?? []).length < 2;
const takes = (dice: string, text: string) => dice === "1d20" || !/adv|dis|to hit/.test(text);

test("named parts that come to the roll's number add nothing", () => {
  const sums = fc.record({ dice: fc.constantFrom("1d20", "1d20", "2d6", "1d8+1d4"), numbers: fc.array(fc.integer({ min: 1, max: 9 }), { minLength: 1, maxLength: 3 }), gap: fc.constantFrom("", " ") });
  let seen = 0;
  fc.assert(
    fc.property(sums.chain((sum) => fc.tuple(fc.constant(sum), fc.constantFrom(...called, " vs DC 15", " save vs poison"), fc.tuple(split(total(sum.numbers)), kinds).chain(([numbers, kinds]) => listed(numbers, kinds)), fc.constantFrom(...ENDS))), ([sum, name, parts, end]) => {
      // A minus beside a damage type may say what the hit does.
      fc.pre(oneMode(name, end) && takes(sum.dice, name + end) && !(sum.dice !== "1d20" && /poison/.test(name) && parts.includes("-")));
      const text = `${sum.dice}${sum.numbers.map((n) => `${sum.gap}+${sum.gap}${n}`).join("")}${name} ${parts}${end}`;
      fc.pre(fits(text));
      assert.deepEqual(termsOf(text), [...sum.dice.split("+").map((die) => `+${die}`), ...sum.numbers.map((n) => `+${n}`)].sort(), text);
      seen++;
    }),
    { numRuns: 4_000 },
  );
  assert.ok(seen > 1_500, `${seen} rolls`);
});

test("a roll with no number adds up to its named parts", () => {
  const behind = fc.oneof(fc.constantFrom(...ENDS).map((end) => [end] as const), fc.constant([" [+1d4 bless]", "+1d4"] as const));
  let seen = 0;
  fc.assert(
    fc.property(fc.constantFrom("1d20", "1d20", "2d6"), fc.constantFrom(...called), fc.tuple(fc.array(fc.integer({ min: -2, max: 9 }).filter((n) => n !== 0), { minLength: 1, maxLength: 3 }), kinds).chain(([numbers, kinds]) => fc.tuple(fc.constant(numbers), listed(numbers, kinds))), behind, (dice, name, [numbers, parts], [more, ...terms]) => {
      // "no adv" has a word that names no roll.
      fc.pre(oneMode(name, more) && takes(dice, name + more) && !name.includes("no adv"));
      const text = `${dice}${name} ${parts}${more}`;
      fc.pre(fits(text));
      assert.deepEqual(termsOf(text), [`+${dice}`, ...numbers.map(signed), ...terms].sort(), text);
      seen++;
    }),
    { numRuns: 4_000 },
  );
  assert.ok(seen > 1_500, `${seen} rolls`);
});

test("named parts on a roll with another number give no total that is neither the typed one nor the one before", () => {
  const numbers = fc.array(fc.integer({ min: -2, max: 9 }).filter((n) => n !== 0), { minLength: 1, maxLength: 3 });
  let refused = 0;
  fc.assert(
    fc.property(fc.constantFrom("1d20", "2d6"), fc.integer({ min: -2, max: 12 }).filter((n) => n !== 0), fc.constantFrom(...names, ""), fc.tuple(numbers, kinds).chain(([numbers, kinds]) => listed(numbers, kinds)), (dice, number, name, parts) => {
      const roll = `${dice}${signed(number)} ${name}`;
      const [bare, before, now] = [typedRolls(roll), frozenRolls(`${roll} ${parts}`), typedRolls(`${roll} ${parts}`)];
      if (!now.ok) return void refused++;
      const [terms, ...others] = [now, bare, before as TypedRolls].map((read) => read.ok && termsIn(read.rolls.map(({ formula }) => formula)).join());
      assert.ok(others.includes(terms!), `${roll} ${parts}: ${terms}`);
    }),
    { numRuns: 8_000 },
  );
  assert.ok(refused > 500, `${refused} refused`);
});

test("a text that rolled before is refused only for one list of bonuses, the only brackets in it, that comes to another number", () => {
  const unsigned = fc.tuple(fc.integer({ min: 0, max: 20 }), kinds, fc.boolean()).map(([n, [name], ahead]) => ({ text: ahead ? `${name} ${n}` : `${n} ${name}`, score: ahead || n > 5 }));
  const signedPart = fc.tuple(fc.integer({ min: -3, max: 9 }), kinds).map(([n, [name]]) => ({ text: `${signed(n)} ${name}`, score: false }));
  const die = fc.constantFrom("+2d6 sneak attack", "+1d4 bless", "Hex +1d6").map((text) => ({ text, score: false }));
  const pair = fc.tuple(shape, fc.array(fc.oneof(unsigned, signedPart, signedPart, die), { minLength: 1, maxLength: 3 })).map(([ends, parts]) => ({ text: ends[0]! + parts.map(({ text }) => text).join(", ") + ends[1]!, list: true, score: parts.some(({ score }) => score) }));
  const piece = fc.oneof(pair, pair, fc.constantFrom(...names, "-2 exhaustion", "[+5 bless]", "(+2 AC)", "included", "goblin takes").map((text) => ({ text, list: false, score: false })));
  let refused = 0;
  fc.assert(
    fc.property(dice, fc.array(piece, { minLength: 1, maxLength: 4 }), (dice, pieces) => {
      const text = [dice, ...pieces.map(({ text }) => text)].join(" ");
      // Two modes may be refused on their own.
      fc.pre((text.match(/adv|dis/gi) ?? []).length < 2);
      if (!frozenRolls(text).ok || typedRolls(text).ok) return;
      refused++;
      const pairs = pieces.filter(({ text }) => /[([{]/.test(text));
      assert.ok(pairs.length === 1 && pairs[0]!.list && !pairs[0]!.score, text);
    }),
    { numRuns: 20_000 },
  );
  assert.ok(refused > 50, `${refused} refused`);
});

test("a word behind a corrected text, or a small one before its penalty, gives the reading it had before", () => {
  const penalty = fc.tuple(fc.integer({ min: 1, max: 9 }), fc.constantFrom("exhaustion", "exhausted", "penalty", "Bane")).map(([n, word]) => `-${n} ${word}`);
  const parts = fc.tuple(fc.array(fc.integer({ min: 1, max: 6 }), { minLength: 1, maxLength: 3 }), kinds).chain(([numbers, kinds]) => listed(numbers, kinds));
  const letters = fc.array(fc.constantFrom(..."abcdefghiklmnoprstuvw"), { minLength: 2, maxLength: 8 }).map((all) => all.join("")).filter((word) => !/^(?:adv|dis|d\d)/.test(word));
  const word = fc.oneof(letters, fc.constantFrom("on DEX save", "for the next roll", "Stealth", "attack", "included", "in it", "if hidden", "vs AC 15", "and", "no", "+ 1d4 bless", "+3", "- 2 goblins", "(half cover)", "[+5 bless]", "(DC 15)", "4", "?", "!", "<"));
  let changed = 0;
  fc.assert(
    fc.property(dice, fc.constantFrom("", " Stealth", " to hit,", " Dex save:", " longsword attack"), fc.oneof(penalty, parts, fc.constant("(+2 PB, +1d4 bless)")), fc.constantFrom(" ", ", ", ". ", "; "), word, fc.constantFrom("for", "on", "at", "with", "if", "vs", "of", "the", "my", "and", "a"), (dice, name, last, join, word, small) => {
      const text = `${dice}${name} ${last}`;
      if (!isDeepStrictEqual(typedRolls(text), frozenRolls(text))) changed++;
      same(`${text}${join}${word}`);
      if (last.startsWith("-")) same(`${dice}${name} ${small} ${last}`);
    }),
    { numRuns: 8_000 },
  );
  assert.ok(changed > 2_000, `${changed} corrected`);
});

test("a hit with its parts in square brackets deals its own dice, its number once and every bonus die, whatever dice they are", () => {
  const bonus = fc.tuple(fc.integer({ min: 1, max: 3 }), fc.constantFrom(4, 6, 8), fc.constantFrom("sneak attack", "divine smite", "hex", "hunter's mark", "smite"));
  fc.assert(
    fc.property(fc.integer({ min: 1, max: 3 }), fc.constantFrom(4, 6, 8, 10, 12), fc.integer({ min: 1, max: 5 }), fc.constantFrom("STR", "DEX", "CHA"), fc.constantFrom("", " mace", " longbow", " damage", " slashing"), fc.uniqueArray(bonus, { minLength: 1, maxLength: 2, selector: ([, , name]) => name }), (count, sides, n, ability, name, bonuses) => {
      const text = `${count}d${sides}+${n}${name} [+${n} ${ability}, ${bonuses.map(([count, sides, from]) => `+${count}d${sides} ${from}`).join(", ")}]`;
      fc.pre(fits(text));
      assert.deepEqual(termsOf(text), [`+${count}d${sides}`, `+${n}`, ...bonuses.map(([count, sides]) => `+${count}d${sides}`)].sort(), text);
    }),
    { numRuns: 4_000 },
  );
});

test("a d20 takes off the one penalty at the end, behind names of rolls alone, and two read as before, as does one that the sum has", () => {
  const penalty = fc.tuple(fc.integer({ min: 1, max: 12 }), fc.constantFrom("exhaustion", "exhausted", "penalty", "Bane", "exhaustion penalty"));
  let seen = 0;
  fc.assert(
    fc.property(fc.constantFrom(["1d20", "+1d20"], ["1d20+5", "+1d20", "+5"], ["1d20 - 1", "+1d20", "-1"], ["1d20+5-2", "+1d20", "+5", "-2"], ["2d20kh1+5", "+2d20kh1", "+5"]), fc.constantFrom("", " Stealth", " to hit", " Con save,", " longsword attack:", " adv", " Stealth (adv)", " Perception, dis"), fc.array(penalty, { minLength: 1, maxLength: 2 }), fc.constantFrom(" ", ", "), fc.constantFrom(...ENDS), ([dice, ...own], name, penalties, join, end) => {
      fc.pre(oneMode(name, end) && (dice !== "2d20kh1+5" || !/adv|dis/.test(name + end)));
      const text = `${dice}${name} ${penalties.map(([n, word]) => `-${n} ${word}`).join(join)}${end}`;
      fc.pre(fits(text));
      // The last may say again what was taken off.
      if (penalties.length > 1 || own.some((term: string) => term === `-${penalties[0]![0]}`)) return same(text);
      assert.deepEqual(termsOf(text), [...own, `-${penalties[0]![0]}`].sort(), text);
      seen++;
    }),
    { numRuns: 4_000 },
  );
  assert.ok(seen > 1_500, `${seen} rolls`);
});

test("the line under the field reads the dice and numbers that Roll sends, or refuses in the same words", () => {
  const piece = fc.oneof(fc.constantFrom(...called, ...names, ...ABILITY), fc.constantFrom("", "+ 1d4 bless", "- 1d4 bane", "plus 2d6"), fc.tuple(fc.integer({ min: -4, max: 9 }).filter((n) => n !== 0), kinds).chain(([n, kinds]) => listed([n], kinds)), fc.constantFrom("-2 exhaustion", "-5 penalty", "(adv +3)", "(adv, +1d4 bless)", "(+1d4)", "(vs Stealth +6)", "+2", "-1", "Goblin 3", "1d6 fire", "[+1d6 cold]", "<+2 bow>", "|", "\u{1F3B2}", "no dis adv"));
  fc.assert(
    fc.property(fc.constantFrom("1d20", "1d20+5", "2d6+4", "1d8+3 slashing", "4d6 drop lowest"), fc.array(piece, { minLength: 1, maxLength: 5 }), (dice, pieces) => {
      const text = [dice, ...pieces].join(" ");
      const [typed, reading] = [typedRolls(text), readingOf(text)!];
      if (!typed.ok) return assert.deepEqual(reading, typed, text);
      // Dice that take no mode are refused under the field before the server does.
      if (!reading.ok) return assert.ok(typed.rolls.some((roll) => (roll.sources?.length ?? 0) > 0), text);
      for (const roll of typed.rolls) assert.ok(reading.text.includes(roll.formula), `${text}: ${reading.text}`);
    }),
    { numRuns: 4_000 },
  );
});
