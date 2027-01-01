import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { AREA_SPELLS } from "#shared/srd/area-spells.ts";
import { SAVE_SPELLS } from "#shared/srd/save-spells.ts";
import { readingOf, typedRolls } from "./logic.ts";

/*
 * Texts with brackets, modes and minuses are put together at random out of
 * known parts, and the parts alone say what each roll adds up to. A wrong
 * total still looks right, so nothing here asks the reader what it thinks.
 */
const total = (numbers: readonly number[]) => numbers.reduce((sum, n) => sum + n, 0);
const signed = (n: number) => `${n < 0 ? "-" : "+"}${Math.abs(n)}`;
const termsOf = (text: string) => {
  const typed = typedRolls(text);
  assert.ok(typed.ok, `${text}: ${typed.ok ? "" : typed.error}`);
  return [...`+${typed.rolls.map(({ formula }) => formula).join("+")}`.matchAll(/[+-][^+-]+/g)].map(([term]) => term).sort();
};
/** A roll's name has room for 60 letters. */
const fits = (text: string) => text.length <= 60;

const ownName = fc.constantFrom("DEX", "PB", "Arcana", "to hit", "proficiency bonus", "of STR", "wis", "expertise");
const shape = fc.constantFrom("[]", "{}", "()", "[]");
/** `numbers` with own names, in one pair of brackets or one for each, the names in front or behind. */
const listed = (numbers: readonly number[], shapes = shape): fc.Arbitrary<string> =>
  fc.tuple(fc.array(ownName, { minLength: 3, maxLength: 3 }), shapes, fc.boolean(), fc.boolean(), fc.constantFrom(", ", " ", " and "), fc.constantFrom("", "", "plus ")).map(([names, pair, each, before, join, word]) => {
    const notes = numbers.map((n, i) => (before && join !== " " ? `${names[i]} ${signed(n)}` : `${n > 0 && word ? word + n : signed(n)} ${names[i]}`));
    return each ? notes.map((note) => pair[0] + note + pair[1]).join(" ") : pair[0] + notes.join(join) + pair[1];
  });
/** Up to three numbers that come to `whole`, the first of them never smaller than one. */
const split = (whole: number) => fc.array(fc.integer({ min: -3, max: 6 }).filter((n) => n !== 0), { maxLength: 2 }).map((more) => (whole - total(more) > 0 ? [whole - total(more), ...more] : [whole]));
/** What stands between a roll and its brackets: modes, names, and a number of a name. */
const between = fc.constantFrom("", "", " adv", " no adv", " (dis)", ", dis", " Stealth", " Longsword", " vs DC 15", " Arcana check, adv", " save vs poison");
/** What is added behind, with the terms it is. */
const added = fc.constantFrom<readonly [text: string, ...terms: string[]]>([""], [""], [" + 1d4 bless", "+1d4"], [" - 1d4 bane", "-1d4"], [" plus 2d6", "+2d6"], [" + 7", "+7"], [" + 12 cover + 1d6 hex", "+12", "+1d6"], [" [+ 90 bless]", "+90"], [" -2 exhaustion", "-2"], [" goblin -5 sharpshooter", "-5"]);
const takes = (dice: string, text: string) => dice === "1d20" || !/adv|dis|to hit/.test(text);

test("brackets that come to the roll's number add nothing, and what stands behind them counts once", () => {
  const sums = fc.record({ dice: fc.constantFrom("1d20", "1d20", "2d6", "1d8+1d4"), numbers: fc.array(fc.integer({ min: 1, max: 9 }), { minLength: 1, maxLength: 3 }), gap: fc.constantFrom("", " ") });
  let seen = 0;
  fc.assert(
    fc.property(sums.chain((sum) => fc.tuple(fc.constant(sum), between, split(total(sum.numbers)).chain((numbers) => listed(numbers)), added)), ([sum, name, remark, [more, ...terms]]) => {
      fc.pre(takes(sum.dice, name + remark));
      const text = `${sum.dice}${sum.numbers.map((n) => `${sum.gap}+${sum.gap}${n}`).join("")}${name} ${remark}${more}`;
      fc.pre(fits(text));
      assert.deepEqual(termsOf(text), [...sum.dice.split("+").map((die) => `+${die}`), ...sum.numbers.map((n) => `+${n}`), ...terms].sort(), text);
      seen++;
    }),
    { numRuns: 4_000 },
  );
  assert.ok(seen > 1_500, `${seen} rolls`);
});

test("a roll with no number adds up to all that its brackets name", () => {
  let seen = 0;
  fc.assert(
    fc.property(fc.constantFrom("1d20", "1d20", "2d6"), between, fc.array(fc.integer({ min: -2, max: 9 }).filter((n) => n !== 0), { minLength: 1, maxLength: 3 }).chain((numbers) => fc.tuple(fc.constant(numbers), listed(numbers))), fc.constantFrom<readonly [string, ...string[]]>([""], [" [+1d4 bless]", "+1d4"], [" -2 exhaustion", "-2"], [" + 1d4 bless", "+1d4"]), (dice, name, [numbers, list], [more, ...terms]) => {
      fc.pre(takes(dice, name + list) && total(numbers) !== 0);
      const text = `${dice}${name} ${list}${more}`;
      fc.pre(fits(text));
      assert.deepEqual(termsOf(text), [`+${dice}`, ...numbers.map(signed), ...terms].sort(), text);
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
  const piece = fc.oneof(between, ownName, added.map(([text]) => text), fc.integer({ min: -4, max: 9 }).filter((n) => n !== 0).chain((n) => listed([n])), fc.constantFrom("(adv +3)", "(adv, +1d4 bless)", "(+1d4)", "(vs Stealth +6)", "+2", "-1", "Goblin 3", "1d6 fire", "[+1d6 cold]", "<+2 bow>", "|", "\u{1F3B2}", "no dis adv"));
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
