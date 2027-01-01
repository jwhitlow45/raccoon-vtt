import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import fc from "fast-check";
import { readingOf, typedRolls } from "./logic.ts";

/*
 * The texts on the short list of amounts.ts are put together out of known
 * parts, and the parts alone say what each roll adds up to. A wrong total
 * still looks right, so nothing here asks the reader what it thinks.
 */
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
const names = ["Stealth", "to hit", "Dex save", "attack,", "longsword", "Goblin", "Goblin 3", "Fire Bolt", "slashing", "vs AC 15", "vs the goblin", "DC 15,", "save vs 8d6 fire", "pass without trace", "at range", "STR 14", "+1 longsword", "+ 1d4 bless", "+ 7 cover", "adv", "no adv", "(dis)", ", dis", "(half cover)", "[cover]"] as const;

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

test("a d20 test takes each of its bonus dice once, whether its sum holds them first, last or twice, and one more only where those of its size there have other names", () => {
  const named = fc.record({ sides: fc.constantFrom(4, 4, 6, 8), name: fc.constantFrom("bless", "guidance", "Bardic Inspiration"), said: fc.boolean(), listed: fc.boolean() });
  let [more, first] = [0, 0];
  fc.assert(
    fc.property(
      fc.uniqueArray(named, { minLength: 1, maxLength: 2, selector: ({ name }) => name }).chain((dice) => fc.tuple(fc.constant(dice), fc.shuffledSubarray(["1d20", "+", ...dice.keys()], { minLength: dice.length + 2 }))),
      fc.integer({ min: 1, max: 9 }),
      fc.option(fc.tuple(fc.constantFrom(4, 6, 8), fc.constantFrom("bless", "guidance", "Bardic Inspiration")), { nil: undefined }),
      fc.constantFrom("adv", "dis"),
      ([dice, order], n, extra, mode) => {
        fc.pre(!extra || dice.every(({ name }) => name !== extra[1]));
        const sum = order.map((piece) => (piece === "1d20" ? piece : piece === "+" ? `${n}` : `1d${dice[Number(piece)]!.sides}${dice[Number(piece)]!.said ? ` ${dice[Number(piece)]!.name}` : ""}`));
        // What stands behind a die with its name is read as more of the name, so that one stands last.
        fc.pre(order[0] !== "+" && order.slice(0, -1).every((piece) => !dice[Number(piece)]?.said));
        const parts = [`+${n} DEX`, ...dice.filter(({ listed }) => listed).map(({ sides, name }) => `+1d${sides} ${name}`), ...(extra ? [`+1d${extra[0]} ${extra[1]}`] : [])];
        const text = `${sum.join("+")} (${mode}, ${parts.join(", ")})`;
        fc.pre(fits(text));
        const typed = ["+1d20", `+${n}`, ...dice.map(({ sides }) => `+1d${sides}`)];
        // A die of the sum that has no name may be the extra one, so then nothing is added.
        const isMore = extra !== undefined && dice.every(({ sides, said }) => sides !== extra[0] || said);
        const read = termsOf(text);
        // With a die in the sum that nothing names, the text may be left as it was typed.
        if (isMore && !dice.every(({ said, listed }) => said || listed) && isDeepStrictEqual(read, typed.sort())) return;
        assert.deepEqual(read, [...typed, ...(isMore ? [`+1d${extra[0]}`] : [])].sort(), text);
        if (isMore) more++;
        if (order[0] !== "1d20") first++;
      },
    ),
    { numRuns: 6_000 },
  );
  assert.ok(more > 300 && first > 300, `${more} with one more die, ${first} with a bonus die in front`);
});

test("a d20 takes off the one penalty at the end, behind names of rolls alone, and never a second, nor one that the sum has behind a name", () => {
  const penalty = fc.tuple(fc.integer({ min: 1, max: 12 }), fc.constantFrom("exhaustion", "exhausted", "penalty", "Bane", "exhaustion penalty"));
  let seen = 0;
  let left = 0;
  fc.assert(
    fc.property(fc.constantFrom(["1d20", "+1d20"], ["1d20+5", "+1d20", "+5"], ["1d20 - 1", "+1d20", "-1"], ["1d20+5-2", "+1d20", "+5", "-2"], ["2d20kh1+5", "+2d20kh1", "+5"]), fc.constantFrom("", " Stealth", " to hit", " Con save,", " longsword attack:", " adv", " Stealth (adv)", " Perception, dis"), fc.array(penalty, { minLength: 1, maxLength: 2 }), fc.constantFrom(" ", ", "), fc.constantFrom(...ENDS), ([dice, ...own], name, penalties, join, end) => {
      fc.pre(oneMode(name, end) && (dice !== "2d20kh1+5" || !/adv|dis/.test(name + end)));
      const text = `${dice}${name} ${penalties.map(([n, word]) => `-${n} ${word}`).join(join)}${end}`;
      fc.pre(fits(text));
      // The last may say again what was taken off, so nothing is read a second way: the text is refused, or reads as typed, with a first penalty that stands right behind the dice, a mode aside.
      if (penalties.length > 1 || own.some((term: string) => term === `-${penalties[0]![0]}`)) {
        if (!typedRolls(text).ok) return;
        assert.deepEqual(termsOf(text), (name === "" || name === " adv" ? [...own, `-${penalties[0]![0]}`] : [...own]).sort(), text);
        left++;
        return;
      }
      assert.deepEqual(termsOf(text), [...own, `-${penalties[0]![0]}`].sort(), text);
      seen++;
    }),
    { numRuns: 4_000 },
  );
  assert.ok(seen > 1_500, `${seen} rolls`);
  assert.ok(left > 200, `${left} left as typed`);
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
