import assert from "node:assert/strict";
import { test } from "node:test";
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
/** What is added behind, with the terms it is. */
const added = fc.constantFrom<readonly [text: string, ...terms: string[]]>([""], [""], [" + 1d4 bless", "+1d4"], [" - 1d4 bane", "-1d4"], [" plus 2d6", "+2d6"]);
const takes = (dice: string, text: string) => dice === "1d20" || !/adv|dis|to hit/.test(text);

test("named parts that come to the roll's number add nothing, and what stands behind them counts once", () => {
  const sums = fc.record({ dice: fc.constantFrom("1d20", "1d20", "2d6", "1d8+1d4"), numbers: fc.array(fc.integer({ min: 1, max: 9 }), { minLength: 1, maxLength: 3 }), gap: fc.constantFrom("", " ") });
  const behind = fc.oneof(added, fc.constantFrom<readonly [string, ...string[]]>([" + 7", "+7"], [" + 12 cover + 1d6 hex", "+12", "+1d6"], [" [+ 90 bless]", "+90"]));
  let seen = 0;
  fc.assert(
    fc.property(sums.chain((sum) => fc.tuple(fc.constant(sum), fc.constantFrom(...called, " vs DC 15", " save vs poison"), fc.tuple(split(total(sum.numbers)), kinds).chain(([numbers, kinds]) => listed(numbers, kinds)), behind)), ([sum, name, parts, [more, ...terms]]) => {
      // A minus beside a damage type may say what the hit does.
      fc.pre(takes(sum.dice, name) && !(sum.dice !== "1d20" && /poison/.test(name) && parts.includes("-")));
      const text = `${sum.dice}${sum.numbers.map((n) => `${sum.gap}+${sum.gap}${n}`).join("")}${name} ${parts}${more}`;
      fc.pre(fits(text));
      assert.deepEqual(termsOf(text), [...sum.dice.split("+").map((die) => `+${die}`), ...sum.numbers.map((n) => `+${n}`), ...terms].sort(), text);
      seen++;
    }),
    { numRuns: 4_000 },
  );
  assert.ok(seen > 1_500, `${seen} rolls`);
});

test("a roll with no number adds up to its named parts", () => {
  const behind = fc.oneof(added, fc.constant([" [+1d4 bless]", "+1d4"] as const));
  let seen = 0;
  fc.assert(
    fc.property(fc.constantFrom("1d20", "1d20", "2d6"), fc.constantFrom(...called, " Fire Bolt", " Goblin"), fc.tuple(fc.array(fc.integer({ min: -2, max: 9 }).filter((n) => n !== 0), { minLength: 1, maxLength: 3 }), kinds).chain(([numbers, kinds]) => fc.tuple(fc.constant(numbers), listed(numbers, kinds))), behind, (dice, name, [numbers, parts], [more, ...terms]) => {
      // No list knows the names of all spells, and what a spell deals may stand beside its save.
      fc.pre(takes(dice, name) && !(dice === "2d6" && /Fire|Goblin/.test(name)));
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

test("a text that says that something in it is counted reads as it did", () => {
  const penalty = fc.integer({ min: 1, max: 9 }).map((n) => `-${n} exhaustion`);
  const parts = fc.tuple(fc.array(fc.integer({ min: 1, max: 6 }), { minLength: 1, maxLength: 3 }), kinds).chain(([numbers, kinds]) => listed(numbers, kinds));
  fc.assert(
    fc.property(dice, fc.constantFrom("", " Stealth", " to hit,"), fc.oneof(penalty, parts, fc.constant("(adv, +1d4 bless)")), fc.constantFrom("included", "includes it", "including", "incl.", "incl", "already", "already in the number", "counted", "in it", "with it", "(included)", "[already counted]"), fc.constantFrom(" ", ", ", ": ", "; "), fc.boolean(), (dice, name, amount, counted, join, ahead) => {
      same(`${dice}${name} ${ahead ? counted + join + amount : amount + join + counted}`);
    }),
    { numRuns: 4_000 },
  );
});

test("a d20 takes off its penalties where every word is known from rolls", () => {
  const penalty = fc.tuple(fc.integer({ min: 1, max: 12 }), fc.constantFrom("exhaustion", "exhausted", "penalty", "Bane", "exhaustion penalty"));
  const ends = fc.oneof(added, fc.constantFrom<readonly [string, ...string[]]>([" vs AC 15"], [", to hit"], [" adv"]));
  let seen = 0;
  fc.assert(
    fc.property(fc.constantFrom(["1d20", "+1d20"], ["1d20+5", "+1d20", "+5"], ["1d20 - 1", "+1d20", "-1"], ["2d20kh1+5", "+2d20kh1", "+5"]), fc.constantFrom(" Stealth", " to hit", " Con save,", " longsword", " my attack with the longsword:", " attack, rapier;", " adv", " Stealth (adv)", " Perception, dis", ' "Goblin takes"'), fc.array(penalty, { minLength: 1, maxLength: 2 }), fc.constantFrom(" ", ", "), ends, ([dice, ...own], name, penalties, join, [more, ...terms]) => {
      fc.pre(dice === "2d20kh1+5" ? !/adv|dis/.test(name + more) : !/adv|dis/.test(name) || !/adv/.test(more));
      const text = `${dice}${name} ${penalties.map(([n, word]) => `-${n} ${word}`).join(join)}${more}`;
      fc.pre(fits(text));
      assert.deepEqual(termsOf(text), [...own, ...penalties.map(([n]) => `-${n}`), ...terms].sort(), text);
      seen++;
    }),
    { numRuns: 4_000 },
  );
  assert.ok(seen > 1_500, `${seen} rolls`);
});

test("a note in parentheses behind an attack, a save or a check never adds to it", () => {
  const spells = [...SAVE_SPELLS, ...AREA_SPELLS].map((spell) => spell.name);
  const items = ["longsword", "Flame Tongue", "Cloak of Protection", "Weapon of Warning", "shield", "Holy Avenger"];
  const damages = ["slashing", "fire damage", "sneak attack", "hex", "Hunter's Mark", "smite", "dmg", "on a crit", "if flanking", "extra", "bless"];
  const roll = fc.constantFrom("1d20", "1d20+5", "1d20-1", "d20 + 11", "1d20+4+2", "2d20kh1+5", "1d20+5+1d4");
  const name = fc.oneof(fc.constantFrom("to hit", "longbow", "attack with Longsword", "melee attack", "Dex save", "save vs poison", "Stealth check", "Athletics", ""), fc.constantFrom(...spells, ...items));
  const amount = fc.tuple(fc.constantFrom("+", "+ ", "- ", "plus ", "", "-"), fc.constantFrom("1d4", "d6", "1d8", "2d6", "8d6", "3d8+4", "1", "3", "5", "12")).map((said) => said.join(""));
  const note = fc.tuple(amount, fc.oneof(fc.constantFrom(...damages), fc.constantFrom(...spells, ...items)), fc.boolean()).map(([said, words, ahead]) => (ahead ? `${words} ${said}` : `${said} ${words}`));
  const notes = fc.array(note, { minLength: 1, maxLength: 2 }).map((all) => `(${all.join(", ")})`);
  fc.assert(
    fc.property(roll, name, notes, fc.boolean(), (roll, name, notes, ahead) => {
      const bare = typedRolls(`${roll} ${name}`);
      const text = ahead ? `${roll} ${notes} ${name}` : `${roll} ${name} ${notes}`;
      fc.pre(fits(text));
      const typed = typedRolls(text);
      // "8d6, d6" asks which dice count, in a note too.
      if (!typed.ok) return assert.match(typed.error, /^Keep: /, text);
      assert.ok(bare.ok, text);
      assert.deepEqual(typed.rolls.map((one) => one.formula), bare.rolls.map((one) => one.formula), text);
    }),
    { numRuns: 4_000 },
  );
});

test("the line under the field reads the dice and numbers that Roll sends, or refuses in the same words", () => {
  const piece = fc.oneof(fc.constantFrom(...called, ...names, ...ABILITY), added.map(([text]) => text), fc.tuple(fc.integer({ min: -4, max: 9 }).filter((n) => n !== 0), kinds).chain(([n, kinds]) => listed([n], kinds)), fc.constantFrom("-2 exhaustion", "-5 penalty", "(adv +3)", "(adv, +1d4 bless)", "(+1d4)", "(vs Stealth +6)", "+2", "-1", "Goblin 3", "1d6 fire", "[+1d6 cold]", "<+2 bow>", "|", "\u{1F3B2}", "no dis adv"));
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
