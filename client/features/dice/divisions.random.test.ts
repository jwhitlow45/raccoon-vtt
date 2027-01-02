import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { typedRolls } from "./logic.ts";

/*
 * Rolls are put together at random out of parts, and a division is put in at
 * a place where the test knows what it stands on. On a part of the roll it
 * refuses the text, and says so wherever the text rolls without it. Where it
 * stands on something else, or may, it changes no dice.
 */

const HALF = "Roll it whole, then enter half.";
const SIGNS = [["/ 2", HALF], ["/2", HALF], ["\u00f7 2", HALF], ["/ two", HALF], ["/ 4", "Not understood: / 4"], ["/ 2.5", "Not understood: / 2.5"]] as const;
const WORDS = [["divided by 2", HALF], ["divided by two", HALF], ["divided by 3", "Not understood: divided by 3"]] as const;
/** Behind a type and a name it may be somebody who takes half, "fire goblin halved". */
const HALVED = "halved";

const dice = fc.constantFrom("8d6", "2d6+3", "1d8", "4d6kh3", "2d10-1", "3d4+1d8");
const type = fc.constantFrom("", "", " fire", " cold", " slashing damage", " fire dmg");
/** Names, with no number, dice or save of their own outside brackets. */
const name = fc.constantFrom("", "", "", " Fireball", " longsword", " sneak attack", " Longsword +1", " \"Ice Knife\"", " (level 3)", " (instead of 4d6)", " [speed halved]", " STR/DEX");
const join = fc.constantFrom(" + ", ", ", " and ", " plus ", "; ");
/** A part, and whether "halved" behind it may be said of somebody else: behind a type a name may be a creature's, "fire goblin halved", and a check has no half. */
type Part = { text: string; doubt: boolean };
const part = fc.tuple(dice, type, name).map(([dice, type, name]): Part => ({ text: `${dice}${type}${name}`, doubt: type !== "" && /^ [^([]/.test(name) }));
const damage = fc.tuple(fc.array(fc.tuple(part, join), { maxLength: 2 }), part);
const check = fc.tuple(fc.constantFrom("1d20", "1d20+5", "1d20-1", "2d20kh1+5"), fc.constantFrom("", " Stealth", " to hit", " adv", " Longsword +1", " (half cover)", " [+5 Arcana]")).map(([dice, name]): [[Part, string][], Part] => [[], { text: `${dice}${name}`, doubt: true }]);
const roll = fc.oneof({ weight: 4, arbitrary: damage }, { weight: 1, arbitrary: check });
const formulas = (text: string) => {
  const typed = typedRolls(text);
  return typed.ok ? typed.rolls.map(({ formula }) => formula) : null;
};

test("a division behind any part of a roll refuses it, and says what it is where nothing else is wrong", () => {
  let told = 0;
  fc.assert(
    fc.property(roll, fc.constantFrom(...SIGNS, ...WORDS, [HALVED, HALF] as const), fc.nat(2), ([more, last], [division, error], at) => {
      const parts = [...more, [last, ""] as const];
      const on = at % parts.length;
      fc.pre(division !== HALVED || !parts[on]![0].doubt);
      const textWith = (put: string) => parts.map(([part, join], i) => `${part.text}${i === on ? put : ""}${join}`).join("");
      const text = textWith(` ${division}`);
      const typed = typedRolls(text);
      assert.ok(!typed.ok, `${text} rolls`);
      if (!typedRolls(textWith("")).ok) return;
      assert.equal(typed.error, error, text);
      told++;
    }),
    { numRuns: 5_000 },
  );
  assert.ok(told > 1_000, `${told} of them roll without the division`);
});

/** What a division stands on in the words of a name, or what leaves it in doubt, and whether it may be said in words. */
const OWN = [
  ["1d20+4", " save vs 8d6", "", true], ["1d20+4", " save vs 8d6 fire", "", true], ["1d20+4", " Dex save for 2d6 plus 3", " fire", true], ["1d20-1", " save vs dragon breath", "", true],
  ["8d6", " fire (2d6", ")", true], ["2d6+3", " (instead of 4d6", ")", true], ["8d6", " Fireball (", ")", true], ["1d8+3", " \"cut", "\"", true],
  ["1d8+3", " Longsword or 1d10+3", "", true], ["8d6", " fire, DC 15 Dex save", "", true], ["8d6", " fire", " on a save", true], ["8d6", " fire", " if they pass", true],
  ["8d6", " fire (DC 15 Dex save)", "", true], ["8d6", " fire", ", DC 15 Dex save", true], ["8d6", " fire", " on a DC 15 Dex save", true], ["12d6", " lightning, on a success", "", true],
  ["8d6", " fire, goblin 2", "", true], ["8d6", " fireball", " for the rogue", true], ["8d6", "", " for the rogue", true], ["8d6", " fire", " (to the rogue)", true], ["8d6", " fire (Dex 15)", "", true], ["8d6", " fire, rogue", "", true], ["2d8", " cold, speed", "", true], ["2d8", " cold, target's speed", " until end of turn", true],
  ["1d20+5", " persuasion, price", "", true], ["1d20+4", " concentration DC 10 or damage", "", true], ["1d20+4", " con save, took 24 damage", "", true], ["1d20+5", " Stealth [speed", "]", true],
  ["6d6", " lightning", " dire wolves", false], ["1d20+5", " vs AC 15", "", false], ["2d6", " CR 1", "", false], ["1d6", "", " goblins", false], ["1d20+5", " w", " allies", false],
] as const;

test("a division of what only a name or a remark speaks of changes no dice, whatever stands beside the part", () => {
  fc.assert(
    fc.property(fc.constantFrom(...OWN), fc.constantFrom(...SIGNS), fc.constantFrom(...WORDS, [HALVED] as const), fc.boolean(), fc.constantFrom("", " + 1d4 cold", " adv"), ([dice, front, behind, words], [sign], [said], inWords, after) => {
      const division = words && inWords ? said : sign;
      const plain = formulas(`${dice}${front}${behind}${after}`);
      fc.pre(plain !== null);
      const tight = front.endsWith("w") || front.endsWith("(") ? "" : " ";
      fc.pre(!front.endsWith(" w") || division.startsWith("/"));
      const text = `${dice}${front}${tight}${division}${behind}${after}`;
      assert.deepEqual(formulas(text), plain, text);
    }),
    { numRuns: 5_000 },
  );
});
