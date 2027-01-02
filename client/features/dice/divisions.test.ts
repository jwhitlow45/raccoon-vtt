import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { typedRolls } from "./logic.ts";

/*
 * Every divided roll, by what its division stands on. "half" is refused
 * with the line for a half, another refusal is given in its own words, and
 * the formulas of a roll say that it rolls. The reason stands beside each.
 */
type Case = readonly [text: string, does: string, why: string];

const HALF = "Roll it whole, then enter half.";

/** What a text does, in the words of the table. */
function does(text: string): string {
  const typed = typedRolls(text);
  if (!typed.ok) return typed.error === HALF ? "half" : typed.error;
  return typed.rolls.map(({ formula, type }) => `${formula}${type ? ` ${type}` : ""}`).join(" | ");
}

const check = (name: string, cases: readonly Case[]) =>
  test(name, () => {
    for (const [text, expected, why] of cases) assert.equal(does(text), expected, `${text}: ${why}`);
  });

describe("a division on dice that roll refuses the text", () => {
  check("right behind the dice, their number or their type", [
    ["8d6 / 2", "half", "the plain case"],
    ["8d6/2", "half", "without spaces"],
    ["8d6 \u00f7 2", "half", "the other sign"],
    ["8d6 / 2fire", "half", "the type glued to the number"],
    ["8d6 \u2215 2", "half", "a pasted division sign"],
    ["8d6 / two", "half", "the number as a word"],
    ["2d6+3 / 2", "half", "a sum is divided whole"],
    ["(2d6+3)/2", "half", "the sum in parentheses"],
    ["(2d6+3) / 2 fire", "half", "with its type behind"],
    ["2d6 plus 3 / 2", "half", "the sum in words"],
    ["8d6 fire / 2", "half", "a type is no name"],
    ["8d6 fire damage / 2", "half", "nor is \"damage\""],
    ["8d6 / 2 fire damage", "half", "the type behind the division"],
    ["8d6 / 2 damage", "half", "\"damage\" alone behind it"],
    ["4d6kh3 / 2", "half", "dice of which some are kept"],
    ["8 d6 fire / 2", "half", "dice with a space in them"],
    ["1d20+4 / 2", "half", "a d20 is no exception"],
    ["8d6 / 4", "Not understood: / 4", "only a half can be entered by hand, so the division is named"],
    ["8d6 fire / 2.5", "Not understood: / 2.5", "a point is part of the number"],
    ["8d6 / -2", "Not understood: / -2", "and so is a sign"],
  ]);

  check("in any part of a roll", [
    ["10d6 fire / 2 + 1d4 cold", "half", "the first part is divided"],
    ["10d6 fire / 2 and 1d4 cold", "half", "joined by a word"],
    ["10d6 fire / 2, 1d4 cold", "half", "joined by a comma"],
    ["10d6 fire / 2 - 1d4", "half", "with dice taken off"],
    ["10d6 fire / 2 + 3", "half", "with a number behind"],
    ["10d6 fire / 2+3", "half", "a tight number may be an item's, and the division stands all the same"],
    ["10d6 fire / 2 - 3", "half", "with a number taken off"],
    ["2d6 cold + 3 / 2", "half", "on the number that is added"],
    ["2d6 cold + 1d4 / 2", "half", "on the dice that are added"],
    ["1d4 cold + 10d6 fire / 2", "half", "the last part is divided"],
    ["1d4 cold + 10d6 fire / 2 + 2d6 acid", "half", "the one in the middle"],
    ["10d6 fire / 4 + 1d4 cold", "Not understood: / 4", "another divisor in a part is named too"],
    ["10d6 fire / 2,5 + 1d4 cold", "Not understood: / 2,5", "a comma in the divisor"],
    ["1d20+4 save vs poison plus 1d4 / 2", "half", "the d4 is added to the save"],
    ["1d20+4 save vs poison - 1d4 / 2", "half", "or taken off it"],
    ["1d20+5 attack + 1d4 bless / 2", "half", "a part with a name"],
    ["1d20+5 AC 15 / -2", "Not understood: / -2", "its 2 would be taken off the roll, whatever the number in front is"],
    ["1d20+4 / 2 save vs 8d6", "half", "the d20 is divided before the save is named"],
  ]);

  check("behind the name of the roll, which it takes whole", [
    ["8d6 fireball / 2", "half", "the name says what is divided"],
    ["8d6 \"Fireball\" / 2", "half", "also in quotes"],
    ["8d6 fire Fireball / 2", "half", "with the type in front"],
    ["1d20+5 Stealth / 2", "half", "a check's total is divided the same way"],
    ["1d20+5 Dex save / 2", "half", "and so is a save's"],
    ["1d8+3 longsword / 2 + 2d6 sneak attack", "half", "the name of one part"],
    ["1d8+3 longsword + 2d6 sneak attack / 2", "half", "the name of the last part"],
    ["1d8+3 Longsword +1 / 2", "half", "an item's bonus is no number that a name divides"],
    ["2d6 (instead of 4d6) / 2", "half", "a closed remark takes no division behind it"],
    ["8d6 fire level 3 (upcast) / 2", "half", "nor does a number in front of it"],
    ["2d6 fire (8d6 / 2) / 2", "half", "one in the remark and one behind it"],
    ["1d20+5 [+5 Arcana] / 2", "half", "a remark on the number"],
    ["1d20 adv / 2", "half", "Advantage leaves the division where it is"],
    ["1d20+5 Stealth adv / 2", "half", "behind the name as well"],
    ["1d20 / 2 adv", "half", "or in front of the word"],
  ]);

  check("whatever its words say behind it, but for things that the number counts", [
    ["8d6 / 2 Fireball", "half", "the name of the roll"],
    ["8d6 / 2 rounded down", "half", "how it is rounded"],
    ["8d6 / 2 (resistance)", "half", "why it is divided"],
    ["8d6 / 2 bless", "half", "a name that ends in an s and counts nothing"],
    ["8d6 / 2 points", "half", "what the total is counted in"],
    ["8d6 / 2 for the rogue", "half", "who takes it"],
    ["8d6 fire / 2 vs the ogre", "half", "whom it hits"],
    ["8d6 fire halved by resistance", "half", "a half that the HP entry takes by itself"],
    ["8d6 / 2 / 2", "half", "one more division"],
    ["8d6 fire / 2 [+3 STR]", "half", "where a number comes from"],
  ]);

  check("in words", [
    ["8d6 divided by 2", "half", "the same as the sign"],
    ["8d6 fire damage divided by 2", "half", "behind type and \"damage\""],
    ["8d6 fire divided by two", "half", "the number as a word"],
    ["8d6 divided by 2 goblins", "half", "said in words it divides, whatever the number counts"],
    ["8d6 fire level 3 divided by 2", "half", "no name holds a fraction in words"],
    ["8d6 fire divided by 4", "Not understood: divided by 4", "another divisor"],
    ["10d6 fire divided by 2 + 1d4 cold", "half", "in a part"],
    ["8d6 halved", "half", "the word alone"],
    ["8d6 fire halved", "half", "behind the type"],
    ["8d6 fire, halved", "half", "behind a comma"],
    ["8d6 halved fire", "half", "in front of the type"],
    ["8d6 fire halved + 1d4 cold", "half", "in a part"],
    ["8d6 Fireball halved", "half", "behind the name"],
    ["8d6 fire, half of it", "half", "\"it\" is the roll"],
  ]);

  check("in front of the dice", [
    ["half of 8d6", "half", "the words lead to the dice"],
    ["half of the 8d6 fire", "half", "with an article"],
    ["half of (2d6+3)", "half", "with parentheses"],
    ["half 8d6 fire", "half", "without \"of\""],
    ["halve 8d6", "half", "as an order"],
    ["halved 8d6 fire", "half", "as a state"],
    ["1/2 of 8d6", "half", "the half as a fraction"],
    ["\u00bd 8d6", "half", "or as one letter"],
    ["1d4 cold + half of 8d6 fire", "half", "in a part"],
    ["Fireball 8d6 / 2", "half", "a name in front rolls nothing either way, and the line says what to do"],
    ["Fireball 8d6 fire damage / 2", "half", "also with a type between"],
    ["Fireball 8d6 divided by 2", "half", "the same in words"],
  ]);
});

describe("a division that belongs to the words of a name or a remark rolls", () => {
  check("what a save is rolled against is its name", [
    ["1d20+4 save vs 8d6 / 2", "1d20+4", "the 8d6 do not roll"],
    ["1d20+4 save vs 8d6 fire / 2", "1d20+4", "with a type"],
    ["1d20+4 save vs 8d6 fire, half / 2", "1d20+4", "with words between"],
    ["1d20+4 save vs 2d6 plus 3 / 2 fire damage", "1d20+4", "a sum that does not roll"],
    ["1d20+4 save vs 8d6 divided by 2", "1d20+4", "in words"],
    ["1d20+4 save vs 8d6 fire halved", "1d20+4", "in one word"],
    ["1d20+4 save for half of 8d6 fire", "1d20+4", "in front of those dice"],
    ["1d20+4 save vs dragon breath / 2", "1d20+4", "the breath is divided, and no dice are named"],
    ["1d20+5 vs the ogre / 2", "1d20+5", "whom a check is against"],
    ["1d20+5 Stealth + 1d4 bless vs the ogre / 2", "1d20+5+1d4", "behind the name of a later part"],
    ["1d20+4 Dex save for 10d6 / 4", "1d20+4", "any divisor"],
  ]);

  check("dice that only a name or a remark speaks of", [
    ["2d6 fire (8d6 / 2)", "2d6", "the remark holds dice and division"],
    ["2d6 (8d6 divided by 2)", "2d6", "in words"],
    ["2d6 fire ((8d6) / 2)", "2d6", "parentheses in parentheses"],
    ["8d6 fire (/ 2)", "8d6 fire", "parentheses are a note, as in \"1d20+5 (+4 bless)\""],
    ["8d6 fire (halved)", "8d6", "the same in a word"],
    ["1d8+3 Longsword or 1d10+3 / 2", "1d8+3", "the other choice is divided"],
    ["2d6 \"cut / 2\"", "2d6", "a name in quotes is never read"],
  ]);

  check("what happens on a save, which no roll of damage knows yet", [
    ["8d6 fire halved on a save", "8d6", "the whole is rolled first"],
    ["8d6 fire / 2 on a save", "8d6", "with the sign"],
    ["8d6 fire / 2 on a failed save", "8d6", "with a word between"],
    ["8d6 fire divided by 2 on a pass", "8d6", "in words"],
    ["8d6 fire, halved if they save", "8d6", "a condition"],
    ["8d6 fire, DC 15 Dex save, halved", "8d6", "the save in front"],
    ["8d6 fire, DC 15 Dex, halved", "8d6", "its DC alone"],
    ["8d6 fire, Dex save, halved", "8d6", "the save without its DC"],
    ["8d6 fire, save for half", "8d6", "no division at all"],
    ["8d6 fire (half on a save)", "8d6", "in a remark"],
    ["8d6 fire, half of it cold", "8d6", "what a half is made of"],
    ["d4 halved8d6", "1d4", "letters and digits in one word are a name"],
    ["8d6 fire, not halved", "8d6", "a division that is denied"],
  ]);

  check("a slash in a name", [
    ["2d6 1/2 cover", "2d6", "a fraction of the name's own"],
    ["1d20+5 CR 1/4", "1d20+5", "a Challenge Rating"],
    ["1d20+5 vs AC 15 / 2", "1d20+5", "the number in front is the name's"],
    ["2d6 surplus 3 / 2", "2d6", "no \"plus\" stands in \"surplus\""],
    ["1d8 / 2 goblins", "1d8", "the number counts goblins"],
    ["1d6+2 / 10 minutes", "1d6+2", "or minutes"],
    ["1d6 fire / 1 minute", "1d6", "one of them too"],
    ["1d8 / 2-handed", "1d8", "or hands"],
    ["1d8 / 2 handed", "1d8", "also without the dash"],
    ["8d6 fire Fireball + 1d4 cold CR 1/2", "8d6 fire | 1d4 cold", "in a later part"],
    ["1d20+5 w/ 2 allies", "1d20+5", "\"w/\" is \"with\""],
    ["1d20+5 w/ 2", "1d20+5", "with nothing behind it too"],
    ["1d6 goblins / 2nd wave", "1d6", "\"2nd\" is no number"],
    ["1d20+5 STR/DEX", "1d20+5", "no number at all"],
    ["1d6 fire 2/Day", "1d6", "how often it may be used"],
  ]);
});

test("a name with a division keeps it as typed", () => {
  for (const name of ["save vs 8d6 / 2", "Stealth (8d6 / 2)", "CR 1/2", "/ 2 goblins", "w/ 2 allies"]) assert.deepEqual(typedRolls(`1d20+5 ${name}`), { ok: true, rolls: [{ formula: "1d20+5", label: name, sources: [] }] }, name);
});

test("where something else keeps the text from rolling, the line is about that", () => {
  // The d4 cannot be told from the threat, and the 8d6 would not roll anyway.
  assert.equal(does("1d20+4 save vs 8d6 fire / 2 + 1d4 bless"), "Not understood: save vs 8d6 fir\u2026");
  assert.equal(does("1d20+4 save for half of 8d6 + 1d4 bless"), "Not understood: save for half o\u2026");
  // A remark's own division is not the one that stands on the roll.
  assert.equal(does("8d6 (2d6 / 2) / 4"), "Not understood: / 4");
  assert.equal(does("8d6 (2d6 / 4) / 2"), "half");
});

test("a division by dice is none: two rolls stay two rolls", () => {
  assert.equal(does("1d20+5 to hit / 2d6+3 slashing"), "Two rolls. Roll the d20 first.");
  assert.equal(does("1d20 adv / 2d6 fire"), "Two rolls. Roll the d20 first.");
});
