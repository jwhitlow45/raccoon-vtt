import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { typedRolls } from "./logic.ts";

/*
 * Every divided roll, by what its division stands on. "half" is refused
 * with the line for a half, another refusal is given in its own words, and
 * the formulas of a roll say that it rolls. The reason stands beside each.
 * Only a clear division refuses. In doubt the dice roll whole.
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
    ["1d20+5 fire damage / 2", "half", "also as a damage"],
    ["8d6 / 4", "Not understood: / 4", "only a half can be entered by hand, so the division is named"],
    ["8d6 fire / 2.5", "Not understood: / 2.5", "a point is part of the number"],
    ["8d6 / -2", "Not understood: / -2", "and so is a sign"],
    ["8d6 /minus2", "Not understood: /minus2", "or its word, also with no space"],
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
    ["1d20+5 Stealth / minus 2", "Not understood: / minus 2", "the line gives the text's own words"],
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
    ["8d6+4 fire (+4 INT) Fireball / 2", "half", "a note between the type and the name"],
    ["1d20+5 [+5 Arcana] / 2", "half", "a remark on the number"],
    ["1d20 adv / 2", "half", "Advantage leaves the division where it is"],
    ["1d20+5 Stealth adv / 2", "half", "behind the name as well"],
    ["1d20 / 2 adv", "half", "or in front of the word"],
    ["1d20 adv / minus 2", "Not understood: / minus 2", "and nothing is taken off for a divisor with a minus"],
    ["1d8+3 rapier + 3d6 sneak attack, halved", "half", "in a word behind the name"],
    ["2d8+3 healing halved", "half", "healing is rolled too"],
    ["2d8+3 cure wounds / 2", "half", "a name of two words"],
    ["8d6 Fireball / 2, rounded down", "half", "with the rounding behind"],
  ]);

  check("whatever its words say behind it, but for things that the number counts", [
    ["8d6 / 2 Fireball", "half", "the name of the roll"],
    ["8d6 / 2 rounded down", "half", "how it is rounded"],
    ["8d6 / 2 (resistance)", "half", "why it is divided"],
    ["8d6 / 2 bless", "half", "a name that ends in an s and counts nothing"],
    ["8d6 / 2 points", "half", "what the total is counted in"],
    ["8d6 fire / 2 for the fire resistance", "half", "why, in more words"],
    ["8d6 fire / 2 (for his resistance)", "half", "why, in a note"],
    ["8d6 / 2 for resistance", "half", "a resistance with no owner"],
    ["8d6 / 2 fire for my resistance", "half", "the roller's own"],
    ["8d6 / 2 fire for the rogue's resistance", "half", "somebody's"],
    ["8d6 / 2 for fire resistance", "half", "with its type"],
    ["8d6 / 2 for resistance to fire", "half", "the type behind it"],
    ["8d6 fire / 2, for resistance to fire damage", "half", "and its damage"],
    ["8d6 fireball / 2 for Thorn's fire resistance", "half", "behind a name"],
    ["8d6 fire halved for the rogue's resistance", "half", "in a word"],
    ["8d6 / 2 for resistance, rounded down", "half", "with the rounding behind"],
    ["8d6 fire / 2, to a whole number", "half", "how it is rounded, said with \"to\""],
    ["8d6 fire halved to the nearest whole number", "half", "in a word"],
    ["8d6 fire / 2 to the nearest 5", "half", "to another number"],
    ["8d6 / 2 fire, no save", "half", "with no save it is the roll that is halved"],
    ["8d6 fire halved, no Dex save", "half", "in a word"],
    ["8d6 fire / 2 without a save", "half", "in other words"],
    ["8d6 fire, no saving throw, halved", "half", "in front"],
    ["Fireball 8d6 / 2, no save", "half", "where a name in front rolls nothing anyway"],
    ["8d6/2 for the rogue", "half", "with no space it cannot be read, and the line says what to do"],
    ["8d6 fire halved by resistance", "half", "a half that the HP entry takes by itself"],
    ["8d6 / 1 fire", "Not understood: / 1", "a type is nothing that is counted"],
    ["8d6 / 2 / 2", "half", "one more division"],
    ["8d6 Fireball / 2 / 2", "half", "also behind a name"],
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
    ["10d6 fire, amount divided by 2", "half", "\"amount\" is the roll"],
    ["10d6 fire, total halved", "half", "and so is \"total\""],
    ["10d6 fire, then halved", "half", "a word that leads to it"],
    ["10d6 fire resistant halved", "half", "why it is halved, in front"],
    ["10d6 fire halved for resistance", "half", "why it is halved, behind"],
    ["10d6 halved by their fire resistance", "half", "in more words"],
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
    ["1/2 8d6", "half", "at the start, where no name can have it"],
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
    ["8d6 fire / 2 on a pass", "8d6", "a pass is one of a save"],
    ["8d6 fire / 2 on a success", "8d6", "and so is a success"],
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
    ["8d6 halvedcold", "8d6", "and so are more letters"],
    ["8d6 fire, not halved", "8d6", "a division that is denied"],
  ]);

  check("what a save does to a damage, in whatever order it is said", [
    ["8d6 fire, halved on a DC 15 Dex save", "8d6", "as a stat block has it"],
    ["8d6 fire / 2 on a DC 15 save", "8d6", "with the sign"],
    ["8d6 fire / 2 (on save)", "8d6", "the save in a note behind"],
    ["8d6 fire (DC 15 Dex save) halved", "8d6", "the save in a note in front"],
    ["8d6 fire, halved w/ save", "8d6", "in short"],
    ["8d6 fire, halved, DC 15 Dex save", "8d6", "the save last"],
    ["8d6 fire (Dex 15) halved", "8d6", "an ability with its DC"],
    ["8d6 fire halved (Dex 15)", "8d6", "behind it"],
    ["8d6 fire /2 dex 15", "8d6", "with the sign"],
    ["8d6 fire / 2 Dexterity 15", "8d6", "the ability in full"],
    ["8d6 fire / 2 on no save", "8d6", "what a failed save does, in doubt"],
    ["8d6 fire / 2, no save for the rogue, DC 15 for the rest", "8d6", "one of them has a save"],
    ["8d6 fire, success halved", "8d6", "the success in front"],
    ["8d6 fire, on a success halved", "8d6", "with its words"],
    ["8d6 fire, if they pass, halved", "8d6", "a condition in front"],
    ["8d6 fire, halved for anyone who saves", "8d6", "whoever saves"],
    ["12d6 lightning, 60 ft line, Dex 16, halved on a pass", "12d6", "a breath weapon"],
    ["16d10 cold breath, Con save DC 20, halved", "16d10", "with its DC"],
    ["8d8 cold cone, DC 15 Con, / 2 on save", "8d8", "with the sign at its end"],
    ["2d6 piercing + 2d6 poison halved, DC 11 Con", "2d6 piercing | 2d6 poison", "one save for one of two types"],
    ["2d6 poison, DC 11 Con + 2d6 piercing halved", "2d6 poison | 2d6 piercing", "the save behind another part"],
  ]);

  check("a half that somebody takes from a roll for everyone", [
    ["8d6 fire, halved for the rogue", "8d6", "one of the targets"],
    ["8d6 fire, goblin 2 halved", "8d6", "a target in front"],
    ["8d6 fire, goblins 2 and 3 halved", "8d6", "two of them"],
    ["8d6 fire goblin halved", "8d6", "without the comma"],
    ["8d6 fire goblin halved + 1d4 cold", "8d6 fire | 1d4 cold", "in one part of two"],
    ["8d6 fire, rogue / 2", "8d6", "with the sign"],
    ["8d6 fire, halved for Thorn, full for the rest", "8d6", "a half and a whole"],
    ["8d6 fire, halved vs the golem", "8d6", "whom it hits"],
    ["8d6 fire, Evasion halved", "8d6", "who it is may be in doubt"],
    ["8d6 fire halved (for the rogue)", "8d6", "in a note"],
    ["8d6 fire divided by 2 for the rogue", "8d6", "in words"],
    ["8d6 / 2 for the rogue", "8d6", "with the sign right behind the dice"],
    ["8d6 fire / 2 for the rogue", "8d6", "behind their type"],
    ["8d6 fire / 2 (for the rogue)", "8d6", "with the target in a note"],
    ["8d6 fire / 2 to the rogue + 1d4 acid", "8d6 fire | 1d4 acid", "in one part of two"],
    ["8d6 / 2 fire for the rogue", "8d6", "with the type between"],
    ["8d6 / 2 Fireball for the rogue", "8d6", "with the name between"],
    ["8d6 fireball / 2 for the rogue", "8d6", "behind the name"],
    ["8d6 fire / 2 rounded down for the rogue", "8d6", "with the rounding between"],
    ["8d6 fire / 2 vs the ogre", "8d6", "whom it hits"],
    ["8d6 / 2 for goblins", "8d6", "several who take it"],
    ["8d6 fire / 2 for the resistant rogue", "8d6", "a target that is resistant"],
    ["8d6 fire halved for the resistant rogue", "8d6", "in a word"],
    ["8d6 fire / 2 for the resistant", "8d6", "all who are resistant"],
    ["8d6 fire / 2 for the resistance fighter", "8d6", "a target named for it"],
    ["8d6 fire / 2 for the rogue with resistance", "8d6", "the rogue takes it, whatever the reason"],
    ["8d6 fire / 2 to the nearest goblin", "8d6", "no rounding"],
    ["8d6 fire / 2 to the whole party", "8d6", "nor this"],
    ["8d6 / 2 against the ogre", "8d6", "\"against\""],
    ["8d6 / 2 versus the ogre", "8d6", "and \"versus\""],
    ["8d6 fire / 4 for the rogue", "8d6", "any divisor"],
    ["10d6 fire, opponent halved", "10d6", "a word that ends like \"isn't\""],
    ["8d6 fire / 2 if resistant", "8d6", "a condition"],
  ]);

  check("a thing that is halved and not rolled", [
    ["2d8 cold, speed halved", "2d8", "a hit that slows"],
    ["2d8 cold, his speed is halved", "2d8", "as a sentence"],
    ["2d8 cold, halved speed", "2d8", "the other way round"],
    ["2d8 speed halved", "2d8", "right behind the dice"],
    ["2d8 cold, movement / 2", "2d8", "with the sign"],
    ["4d6 cold damage and speed halved until end of turn", "4d6 cold", "joined by a word"],
    ["2d6+3 slashing, target's speed halved", "2d6+3", "whose speed it is"],
    ["1d20+5 grapple, speed halved", "1d20+5", "beside a check"],
    ["1d20+5 persuasion, price halved", "1d20+5", "a price"],
    ["1d20+5 persuasion price / 2", "1d20+5", "without the comma"],
    ["1d20+7 Athletics, AC halved", "1d20+7", "an Armor Class"],
    ["1d20+4 concentration DC 10 or damage / 2", "1d20+4", "the DC of Concentration is half the damage"],
    ["1d20+4 concentration, DC damage / 2", "1d20+4", "in short"],
    ["1d20+4 conc dmg/2", "1d20+4", "shorter still"],
    ["1d20+4 con save, took 24 damage / 2", "1d20+4", "with the damage"],
    ["1d20+4 concentration, 22 / 2 = DC 11", "1d20+4", "worked out"],
    ["1d20+4 Con save, damage halved", "1d20+4", "what the save does"],
    ["1d20+4 Con save damage halved", "1d20+4", "without the comma"],
    ["1d20+5 attack, damage halved", "1d20+5", "the damage is rolled later"],
  ]);

  check("what the number behind a slash counts", [
    ["3d6 fire / 1 round", "3d6", "one is a singular"],
    ["5d8 radiant / 1 turn", "5d8", "a turn"],
    ["1d4+1 force / 1 dart", "1d4+1", "a dart"],
    ["3d4+3 force / 3 darts", "3d4+3", "three of them"],
    ["6d6 lightning / 1 target", "6d6", "a target"],
    ["2d8+3 heal / 1 charge", "2d8+3", "a charge"],
    ["1d20 death save 2 successes / 1 failure", "1d20", "a count of each"],
    ["4d6 / 4 people", "4d6", "a plural with no s"],
    ["4d6 / 10 minute ritual", "4d6", "a time in front of its word"],
    ["4d6 gold / 4 party members", "4d6", "two words"],
    ["2d6 fire / 2 dire wolves", "2d6", "with an adjective"],
    ["2d6 fire / 3 Goblins", "2d6", "with a capital"],
    ["1d6 / 10 min", "1d6", "minutes in short"],
    ["1d6 / 30 mins", "1d6", "more of them"],
    ["1d6 / 6 sec", "1d6", "seconds"],
    ["1d6 / 6 secs", "1d6", "more of them"],
    ["1d6 / 8 hr", "1d6", "hours"],
    ["1d6 / 8 hrs", "1d6", "more of them"],
    ["1d6 falling / 10'", "1d6", "the foot mark"],
    ["2d4 piercing / 5' moved", "2d4", "with a word behind it"],
    ["3d6 fire / 5 foot square", "3d6", "one foot"],
  ]);

  check("a note in any brackets", [
    ["1d20+5 Stealth [speed halved]", "1d20+5", "square ones"],
    ["1d20+5 to hit [damage / 2]", "1d20+5", "with the sign"],
    ["8d6 fire [half / 2]", "8d6", "beside a damage"],
    ["8d6 fire {halved}", "8d6", "curly ones"],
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
  // The name in front is the trouble, and "1/2" and the save's half are parts of it.
  for (const text of ["Scout CR 1/2 1d8+2 piercing", "attack 1/2 1d20+5", "Fireball DC 15 Dex save for half 8d6 fire", "Fireball 8d6, halved on a save"]) assert.equal(does(text), "Try 1d20+5 or 2d6+3 fire.", text);
  // A remark's own division is not the one that stands on the roll.
  assert.equal(does("8d6 (2d6 / 2) / 4"), "Not understood: / 4");
  assert.equal(does("8d6 (2d6 / 4) / 2"), "half");
});

test("a division by dice is none: two rolls stay two rolls", () => {
  assert.equal(does("1d20+5 to hit / 2d6+3 slashing"), "Two rolls. Roll the d20 first.");
  assert.equal(does("1d20 adv / 2d6 fire"), "Two rolls. Roll the d20 first.");
});
