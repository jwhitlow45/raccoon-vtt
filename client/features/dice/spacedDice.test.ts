import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { typedRolls, type TypedRolls } from "./logic.ts";
import { spacedDice } from "./spacedDice.ts";

/** The dice a text rolls, "2d6+1d4 cold", or its refusal. */
const read = (rolls: TypedRolls) => (rolls.ok ? rolls.rolls.map((roll) => [roll.formula, roll.type].filter(Boolean).join(" ")).join(" | ") : rolls.error);

describe("a number before dice with a space between them", () => {
  test("counts them, joins the sum, or is asked about", () => {
    for (const [text, reading] of [
      // The amount is given, and this number is written another way.
      ["1d8+3 + 2 d6 fire", "1d8+3+2d6 fire"],
      ["1d8+3 plus 2 d6 fire", "1d8+3+2d6 fire"],
      ["1d8 +3 + 2 d6 fire", "1d8+3+2d6 fire"],
      ["3 + 2 d6 fire", "3+2d6 fire"],
      ["1d20+5 + 1 d4 guidance", "1d20+5+1d4"],
      ["1d20+5 - 1 d4 bane", "1d20+5-1d4"],
      ["1d8+3 + 2 d6 + 1 d4", "1d8+3+2d6+1d4"],
      // The amount is given, and words or dice stand after it.
      ["1d20 + 5 attack + 1 d4 bless", "1d20+5+1d4"],
      ["1d8 + 3 slashing + 2 d6 fire", "1d8+3 slashing | 2d6 fire"],
      ["1d8 + 3 + 1d6 + 2 d4", "1d8+3+1d6+2d4"],
      // Its writer puts a space in the first dice too.
      ["4 d6 + 2 d8", "4d6+2d8"],
      [" 4 D6 + 2 D8", "4d6+2d8"],
      ["4d 6 + 2 d8", "4d6+2d8"],
      ["1 d200 + 5 d4", "1d200+5d4"],
      ["1 d20 + 5 + 1 d4 guidance", "1d20+5+1d4"],
      ["1 d20+5+1 d4 guidance", "1d20+5+1d4"],
      ["4 d6+2 d8", "4d6+2d8"],
      ["4 d6 +2 d8", "4d6+2d8"],
      ["4 d6+ 2 d8", "4d6+2d8"],
      ["4 d6+2 d8 table", "4d6+2d8"],
      ["4 d6 room 3 - 5 d8", "4d6-5d8"],
      // One die beside a spaced d20 is no bonus of 1.
      ["1 d20 + 1 d4 bless", "1d20+1d4"],
      ["1 d20+1 d4 bless", "1d20+1d4"],
      ["1 d20 + 1 d20", "1d20+1d20"],
      [" 3 + 2 d6 fire", "3+2d6 fire"],
      [" 1d8+3 + 2 d6 fire", "1d8+3+2d6 fire"],
      // The number touches its d.
      ["2d6+3d 6", "2d6+3d6"],
      ["2d6 + 3d 6 fire", "2d6+3d6 fire"],
      // An amount with a plus left out after it, or dice.
      ["1d20+5 d4 guidance", "Write +5d4 or +5+d4."],
      ["1d20 + 5 d4 guidance", "Write +5d4 or +5+d4."],
      ["1 d20+5 d4 guidance", "Write +5d4 or +5+d4."],
      ["1 d20 + 5 d4 guidance", "Write +5d4 or +5+d4."],
      ["1 d 20 + 5 d4 guidance", "Write +5d4 or +5+d4."],
      ["1d8+3 + 2 + 1 d6", "Write +1d6 or +1+d6."],
      ["1d8 + 1 d6 + 2 d4", "Write +1d6 or +1+d6."],
      ["1 d20+5 d4 table", "Write +5d4 or +5+d4."],
      ["2d6 + 4 d6kh3", "Write +4d6kh3."],
      ["1d20 + 2 d4kh1 bless", "Write +2d4kh1 or +2+d4kh1."],
      ["1d8+5 d4b1", "Not understood: d4b1"],
      ["1d8+3 d1", "Not understood: d1"],
      ["1d8 surplus 2 d6", "Not understood: surplus 2 d6"],
      ["1d20-1 d4 guidance", "Write -1d4 or -1+d4."],
      ["1d20 minus 1 d4 bane", "Write -1d4 or -1+d4."],
      ["1d20 \u2212 1 d4 bane", "Write -1d4 or -1+d4."],
      ["2d6 + 1 d4 cold", "Write +1d4 or +1+d4."],
      ["2d6 plus 1 d4 cold", "Write +1d4 or +1+d4."],
      ["2d6 fire + 1 d 8 cold", "Write +1d8 or +1+d8."],
      ["1d8+3 d6 fire", "Write +3d6 or +3+d6."],
      ["1d8 + 3 + 1 d6 fire", "Write +1d6 or +1+d6."],
      ["1d8 rapier + 3 d6 sneak attack", "Write +3d6 or +3+d6."],
      ["2d6+4 d6 sneak attack", "Write +4d6 or +4+d6."],
      ["1d100+10 d% luck", "Write +10d% or +10+d%."],
      ["1d8+100 d100 fire", "Write +100d100 or +100+d100."],
      // A name's own number stands before the sign.
      ["1d20+5 AC 15 - 17 d6", "Write -17d6 or -17+d6."],
      ["4 d 6 + 2 d8", "4d6+2d8"],
      ["1d8 plus 3 + 1 d4", "Write +1d4 or +1+d4."],
      ["1 d20 plus 5 + 1 d4", "1d20+5+1d4"],
      // Both readings are the same name.
      ["1d20+3 save vs 8d6 + 1 d4 fire", "1d20+3"],
      ["1d20 save vs 8d6 + 1 d4 fire", "1d20"],
      ["1d20+5 d20 table lookup", "1d20+5"],
      ["1d20+5 d20 test", "1d20+5"],
      ["1d20+5 d 20", "1d20+5"],
      ["d20+5 d20 test", "1d20+5"],
      ["1d8+3 d20 test", "Write +3d20 or +3+d20."],
      ["1d20+3 d100 wild magic table", "1d20+3"],
      ["2d6 fire+5 d 4 table", "2d6+5 fire"],
      ["1d20 attack+5 d 4 table", "1d20+5"],
      ["1d20+2 d 4kh1 table", "1d20+2"],
      ["4d6 drop lowest+2 d 4kh1 table", "4d6kh3+2"],
      ["4 d6 + 2 d20 fire", "4d6+2d20 fire"],
      ["1d6+3 + 2d 8 + 1 d4", "1d6+3+2d8+1d4"],
      // What a save is rolled against is its name, as typed.
      ["1d20+3 save vs 3d6 - 1 d4", "1d20+3"],
      ["1d20+3 save vs 3d6 fire-1d 4 cold", "1d20+3"],
      ["1 d20 + 3 save vs 8d6 + 5 d4 cold", "1d20+3"],
      ["1 d20 save vs 8d6 + 5 d4 cold", "1d20"],
      ['1d8+3 "x + 2 d6"', "1d8+3"],
      ["2d6 room 4 d6", "2d6"],
      ["1d20+5 (room 3 + 2 d6)", "1d20+5"],
      // No such dice exist, so it is the amount.
      ["1d8+150 d6 fire", "1d8+150+1d6 fire"],
      ["1d8+0 d6 fire", "1d8+0+1d6 fire"],
      ["1d8+150 D 6 fire", "1d8+150+1d6 fire"],
      ["8d6+2 d 1", "Keep: 8d6kh7. Drop: 8d6dl1."],
      ["8d6 + 1 d 4", "Write +1d4 or +1+d4."],
      ["4d6 and 2 d 4", "Keep: 4d6kh3. Drop: 4d6dl1."],
      ["1d8+3 d2000 fire", "Not understood: d2000 fire"],
      // After a comma the form that drops dice is meant.
      ["5d6+2, d2", "Keep: 5d6kh3. Drop: 5d6dl2."],
      ["4d6 d2", "Keep: 4d6kh2. Drop: 4d6dl2."],
    ] as const) assert.equal(read(typedRolls(text)), reading, text);
  });

  test("leaves the name of a save as it was typed", () => {
    for (const [text, label] of [["1d20+3 save vs 3d6 - 1 d4", "save vs 3d6 - 1 d4"], ["1d20+5 d20 test", "d20 test"], ["1 d20 save vs 8d6 + 5 d4 cold", "save vs 8d6 + 5d4 cold"]] as const) {
      const rolls = typedRolls(text);
      assert.deepEqual(rolls.ok && rolls.rolls.map((roll) => roll.label), [label], text);
    }
    assert.deepEqual(spacedDice("1d20+5 d20 test"), { text: "1d20+5 d20 test" });
  });

  test("leaves what is behind vs as typed where no save is rolled against it", () => {
    for (const [text, dice, label] of [["1d20+5 grapple vs 1 d20", "1d20+5", "grapple vs 1 d20"], ["1d20+5 Athletics vs 1 d20+3", "1d20+5", "Athletics vs 1 d20+3"], ["1d20 vs 1 d20", "1d20", "vs 1 d20"], ["1d20+5 vs d 20", "1d20+5", "vs d 20"], ["8d6 fire vs 3 d6 goblins", "8d6", "fire vs 3 d6 goblins"], ["2d6 vs d 6 goblins", "2d6", "vs d 6 goblins"], ["1d20 save vs 1.5 d 6", "1d20", "save vs 1.5 d 6"], ["1d20 save vs word 6", "1d20", "save vs word 6"], ["1d20 vs the d 6ft", "1d20", "vs the d 6ft"]] as const) {
      const rolls = typedRolls(text);
      assert.deepEqual(rolls.ok && rolls.rolls.map((roll) => [roll.formula, roll.label]), [[dice, label]], text);
    }
  });

  test("says which part of a text with a threat is not understood", () => {
    for (const [text, words] of [["1d20 vs 8 d6 + 1d 4", "+ 1d 4"], ["1d20 vs 2 d% + 1d 4", "+ 1d 4"], ["1d20 vs 3 d 6 + 1d 4", "+ 1d 4"], ["1d20 save vs world 6 d 6 + 1d 4", "+ 1d 4"], ["1d20 attack d %-5", "-5"], ["1d200 save vs 8 d6", "save vs 8 d6"]] as const) assert.equal(read(typedRolls(text)), `Not understood: ${words}`, text);
  });

  test("never adds what a save is rolled against to the save, however it is spaced", () => {
    const seen = { alone: 0, refused: 0 };
    for (const lead of ["1d20", "1d20+3", "d20 - 1", "1 d20", "1 d 20+3", "2d20kh1+3"]) for (const save of ["Dex save against", "save vs", "save vs.", "vs", "vs the", "save or take"]) for (const threat of ["8 d6", "3d 6", "3 d 6", "8d6", "2 d%", "2 d %", "d6", "d 6", "d %"]) {
      for (const type of ["", " fire", " cold,"]) for (const join of [" + ", "+", " - ", " minus ", " and ", ", "]) for (const more of ["1d4", "1d 4", "1 d4", "1 d 4", "4"]) for (const end of ["", " fire", " Fireball"]) {
        const text = `${lead} ${save} ${threat}${type}${join}${more}${end}`;
        const rolls = typedRolls(text);
        const alone = typedRolls(lead);
        const tight = typedRolls(text.replace(/(?<=\d)\s+(?=d\s*[\d%])/g, "").replace(/\bd\s+(?=[\d%])/g, "d"));
        // Its tight spelling is the measure: "save vs 8d6 fire, 1d4 cold" is two rolls.
        if (rolls.ok) assert.ok(read(rolls) === read(alone) || read(rolls) === read(tight), `${text}: ${read(rolls)}`);
        seen[rolls.ok ? "alone" : "refused"]++;
      }
    }
    assert.ok(seen.alone > 5000 && seen.refused > 5000, JSON.stringify(seen));
    for (const [text, label] of [
      ["1d20+3 save vs 8 d6 + 1 d4 fire", "save vs 8d6 + 1 d4 fire"],
      ["1d20+3 save vs 8 d6 - 1 d 4", "save vs 8d6 - 1 d 4"],
      ["2d20kh1+3 save vs 8d6-1 d 20 guidance", "save vs 8d6-1 d 20 guidance"],
      ["1d20+3 save vs 8d6 + 1 d 4 fire", "save vs 8d6 + 1 d 4 fire"],
      ["1d20+3 save vs 8d6 minus 1 d 4 fire", "save vs 8d6 minus 1 d 4 fire"],
      ["1d20+3 save vs 8d6 \u2212 1 D 4 fire", "save vs 8d6 \u2212 1 D 4 fire"],
      ["1d20+3 save vs 8d6 plus 1 d 4 fire", "save vs 8d6 plus 1 d 4 fire"],
      ["1d20+3 save vs 8d6 fire - 1 d 4 cold", "save vs 8d6 fire - 1 d 4 cold"],
      ["1d20+3 save vs 3 d 6 poison minus 3", "save vs 3d6 poison minus 3"],
      ["1d20+3 save vs 8d6 fire and 1 d 4", "save vs 8d6 fire and 1 d 4"],
      ["1d20+3 vs the 3 d 6 fire-5 d4 cold", "vs the 3d6 fire-5 d4 cold"],
      ["1d20+3 vs the 3 d6 fire-5 d4 cold", "vs the 3d6 fire-5 d4 cold"],
      ["1d20+3 vs the 3d 6 fire-5 d4 cold", "vs the 3d6 fire-5 d4 cold"],
      ["1d20+3 vs the 3 D 6 fire-5 D4 cold", "vs the 3d6 fire-5 D4 cold"],
      ["1d20+3 vs the 2 d% fire-5 d4 cold", "vs the 2d% fire-5 d4 cold"],
      ["1d20+3 save vs 3 d 6 and 1 d4 Fireball", "save vs 3d6 and 1 d4 Fireball"],
      ["1d20+3 save vs 8 D6 - 1 D 4", "save vs 8d6 - 1 D 4"],
      ["1d20+3 save vs 2d % fire-5 d4", "save vs 2d% fire-5 d4"],
      ["1d20+3 save vs d 6 fire-5 d4", "save vs d6 fire-5 d4"],
      ["1d20+3 save vs D % and 1 d 4", "save vs d% and 1 d 4"],
      ["1d20+3 save vs 3D 6 fire-5 d4", "save vs 3d6 fire-5 d4"],
    ] as const) {
      const rolls = typedRolls(text);
      assert.deepEqual(rolls.ok && rolls.rolls.map((roll) => [roll.formula, roll.label]), [[text.split(" ")[0], label]], text);
    }
  });

  test("in every spelling is read as its writer meant it, or both ways to write it are shown and roll what they say", () => {
    const seen = { sure: 0, asked: 0 };
    for (const first of ["1d20", "d20", "2d6", "1d8", "1 d8", "1 d20", "4d 6", "2d20kh1"]) for (const amount of ["", "+5", " + 5", " +4", " plus 2", "-1"]) {
      for (const words of ["", " attack", " fire", " Longsword, silvered", " (left hand)"]) for (const sign of ["+", " +", "+ ", " + ", "-", " - ", " \u2212 ", " plus ", " minus "]) {
        for (const n of [1, 3, 12]) for (const [before, after] of [[" ", ""], [" ", " "], ["", " "]] as const) for (const size of ["4", "%"]) for (const end of ["", " cold"]) {
          const lead = `${first}${amount}${words}${sign}`;
          const text = `${lead}${n}${before}d${after}${size}${end}`;
          const dice = typedRolls(`${lead.replace(first, first.replace(/ /g, ""))}${n}d${size}${end}`);
          const spaced = /\dd? /.test(first);
          const given = amount !== "" && (words !== "" || !/[+-] |s /.test(amount));
          const sure = before === "" || (spaced ? first !== "1 d20" || amount !== "" || n === 1 : /^ .* $/.test(sign) && given);
          if (sure) {
            assert.deepEqual(typedRolls(text), dice, text);
            if (dice.ok) seen.sure++;
            continue;
          }
          const mark = /^ ?(?:\+|plus)/.test(sign) ? "+" : "-";
          const typed = typedRolls(text);
          assert.equal(typed.ok, false, text);
          if (!dice.ok) continue;
          assert.equal(read(typed), `Write ${mark}${n}d${size} or ${mark}${n}+d${size}.`, text);
          assert.ok(read(typed).length <= 32, text);
          // Either way written in place of the typed one rolls, and nothing is asked again.
          const [asDice, asAmount] = [`${mark}${n}d${size}`, `${mark}${n}+d${size}`].map((said) => typedRolls(`${lead.slice(0, -sign.length)}${sign.startsWith(" ") ? " " : ""}${said}${end}`));
          assert.equal(read(asDice!), read(dice), text);
          // A plus glued to a word starts no part of its own, and a d20 has no damage type.
          if (words === "" || (sign.startsWith(" ") && !(words === " fire" && first.includes("d20")))) assert.ok(asAmount!.ok, `${text}: ${read(asAmount!)}`);
          seen.asked++;
        }
      }
    }
    assert.ok(seen.sure > 5000 && seen.asked > 5000, JSON.stringify(seen));
  });
});
