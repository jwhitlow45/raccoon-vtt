import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { corrected } from "./amounts.ts";
import { readingOf, typedRolls, type TypedRolls } from "./logic.ts";

/** What rolls, "1d20+5 adv", or "refused". */
const said = (read: TypedRolls) => (read.ok ? read.rolls.map(({ formula, type, sources }) => [formula, ...(read.rolls.length > 1 ? [type] : []), ...new Set(sources?.map(({ kind }) => kind))].join(" ")).join(" | ") : "refused");
/** Each text with what its writer means. */
const corrects = (cases: readonly (readonly [text: string, meant: string])[]) => {
  for (const [text, meant] of cases) assert.equal(said(typedRolls(text)), meant, text);
};
/** Each text with what it reads as, and what its writer means where that is another total. */
const keeps = (cases: readonly (readonly [text: string, reads: string, meant?: string])[]) => {
  for (const [text, reads, meant] of cases) {
    assert.equal(said(typedRolls(text)), reads, text);
    assert.notEqual(reads, meant, `${text} is right by now`);
  }
};

describe("the parts of a roll named in brackets", () => {
  test("that come to the roll's number or repeat it add nothing, in a row, behind a mode or a name, in any shape", () => {
    corrects([
      ["1d20+9 [+5 DEX] [+4 PB]", "1d20+9"],
      ["1d20+9 Longsword +1 [+5 STR, +4 PB]", "1d20+9"],
      ["1d20+7 Dex save adv [+4 DEX, +3 PB]", "1d20+7 adv"],
      ["1d20+11 Persuasion [+5 CHA, +3 PB, +3 expertise]", "1d20+11"],
      ["1d20+5 Arcana [+5 INT]", "1d20+5"],
      ["1d20+9 Arcana [+5 from INT, +4 proficiency bonus]", "1d20+9"],
      ["1d20+5 vs DC 5 [+5 STR]", "1d20+5"],
      ["1d20+5 vs DC 15 [DEX +5]", "1d20+5"],
      ["1d20+9 Stealth (DC 15) [+5 DEX, +4 PB]", "1d20+9"],
      ["1d20+5 [3 DEX + 2 PB]", "1d20+5"],
      ["1d20+5 [plus 5 DEX]", "1d20+5"],
      ["1d20+5 [+5 DEX] [+5 DEX]", "1d20+5"],
      ["1d20+5+2 to hit [+5 DEX]", "1d20+5+2"],
      ["1d8+4 longsword [+4 STR]", "1d8+4"],
      ["1d8+4 slashing + 1d6 slashing [+4 STR]", "1d8+4+1d6"],
      // The reader counts one of the two, so it is wrong whatever "Fire Bolt" is.
      ["1d20+7 Fire Bolt [+4 INT, +3 PB]", "1d20+7"],
    ]);
  });

  test("are added to a roll that has no number", () => {
    corrects([
      ["1d20 [+3 DEX, +2 PB]", "1d20+3+2"],
      ["1d20 [3 DEX + 2 PB]", "1d20+3+2"],
      ["1d20 [3 DEX] [+2 PB]", "1d20+3+2"],
      ["1d20 [3 DEX]", "1d20+3"],
      ["1d20 (5 DEX)", "1d20+5"],
      ["1d20 [-1 STR]", "1d20-1"],
      ["1d20 Stealth (dis, -1 DEX, +2 PB)", "1d20-1+2 dis"],
      ["1d20 longbow (adv, +3 DEX)", "1d20+3 adv"],
      ["1d20 to hit, (+3 STR, +2 PB)", "1d20+3+2"],
      ["1d20 Stealth (+3 DEX, +2 PB), with adv.", "1d20+3+2 adv"],
      ["1d20 (+3 DEX) (+2 PB)", "1d20+3+2"],
      ["1d8 slashing (+3 STR)", "1d8+3"],
    ]);
  });

  test("may be dice, which no number explains, and a d20 never takes those of a hit", () => {
    corrects([
      ["1d20 [+3 DEX +2 PB +1d4 bless]", "1d20+3+2+1d4"],
      ["1d20 (+5 DEX, +1d4 bless)", "1d20+5+1d4"],
      ["1d20+5 (adv, +1d4 bless)", "1d20+5+1d4 adv"],
      ["1d20+5 (adv, Bless+1d4)", "1d20+5+1d4 adv"],
      ["1d20+7 longbow (adv, +1d4 Bardic Inspiration)", "1d20+7+1d4 adv"],
      ["1d20+5 (adv, +5 DEX, +1d4 bless)", "1d20+5+1d4 adv"],
      ["1d20+5+1d4 [+3 DEX, +2 PB, +1d4 bless]", "1d20+5+1d4"],
      ["1d20+9 to hit + 1d4 bless [+5 DEX, +4 PB, +1d4 bless]", "1d20+9+1d4"],
      ["1d20+5 to hit [+2d6 sneak attack]", "1d20+5"],
      ["1d20 to hit [+5 DEX, +1d6 hex]", "1d20+5"],
    ]);
    keeps([["1d20+5 [+1d4 bless]", "1d20+5+1d4"], ["1d20+5 [+3 DEX, +2 PB, +1d4 guidance]", "1d20+5+1d4"], ["1d20+8 [+3 DEX, +2 PB, +1d4 bless]", "1d20+8+1d4"], ["1d8+3 piercing [+3 DEX, +2d6 sneak attack]", "1d8+3+2d6"], ["1d20+5 (+1d4 bless)", "1d20+5"], ["1d20+5 (+3 DEX, +2 PB, +1d4 bless)", "1d20+5"], ["1d8+3 piercing (+2d6 sneak attack)", "1d8+3"], ["1d20+5+1d4 [adv, +1d4 bless]", "1d20+5+1d4+1d4 adv"], ["1d20+5+1d4 (adv, +1d4 bless)", "1d20+5+1d4 adv"], ["1d20+5+1d4 guidance [+3 DEX, +2 PB, +1d4 bless]", "1d20+5+1d4+1d4"], ["1d20+1d4 [+5 PB, +1d4 bless]", "1d20+1d4+5+1d4"], ["1d20 [+5 DEX] (+1d4 bless)", "1d20+5+1d4"]]);
  });

  test("are refused where they come to another number, and the line says where", () => {
    for (const text of ["1d20+7 [+4 DEX]", "1d20+5 [+4 DEX, +2 PB]", "1d20+5 [+3 DEX, +3 PB]", "2d6+3 [+5 STR, 2 PB]"]) {
      const from = text.slice(text.indexOf("["));
      assert.deepEqual(typedRolls(text), { ok: false, error: `Not understood: ${from}` }, text);
      assert.deepEqual(readingOf(text), typedRolls(text), text);
    }
  });

  test("are refused only where they are the only brackets, with no score among them", () => {
    keeps([["1d20+5 to hit [DEX 14, PB 2] (+2d6 sneak attack)", "1d20+5"], ["1d20+5 to hit [+3 STR, DEX 14]", "1d20+5"], ["1d20+5 to hit [+4 DEX, 8 PB]", "1d20+5+4", "1d20+5"], ["1d20+5 [+3 DEX, +3 PB] (half cover)", "1d20+5"], ["1d20+5 (adv) [+3 DEX, +3 PB]", "1d20+5 adv"], ["1d20+9 [+5 DEX] [+3 PB]", "1d20+9+5", "1d20+9"]]);
  });

  test("leave the roll as it was typed where they are a part of its number that nothing adds, or a bonus of another name", () => {
    keeps([["1d20+5 [+2 PB]", "1d20+5"], ["1d20+1 Athletics [+2 PB]", "1d20+1"], ["1d20+8 [+3 DEX, +2 PB]", "1d20+8"], ["1d20+5 (+3 DEX, +3 PB)", "1d20+5"], ["1d20+5 [3 DEX, 3 PB]", "1d20+5"], ["1d20+5 (adv, +3 DEX)", "1d20+5 adv"]]);
    keeps([["1d20+5 [+5 DEX] [+4 PB]", "1d20+5+4"], ["1d20+5 [+5 DEX] [+5 PB]", "1d20+5+5"], ["1d20+4 DEX [+4 PB]", "1d20+4+4"], ["1d20+6 DEX [+4 PB]", "1d20+6+4"], ["1d20+2 [+6 CHA]", "1d20+2+6"], ["1d20+1 [+4 DEX, +4 PB]", "1d20+1+4+4"], ["1d20+3 [+5 bless] [+5 DEX]", "1d20+3+5+5"], ["1d20+10 pass without trace [+6 DEX, +4 PB]", "1d20+10+6+4"], ["1d20+10 pass without trace + 1d4 [+6 DEX, +4 PB]", "1d20+10+1d4+6+4"], ["1d20+3 (+4 DEX) + 1d4", "1d20+3+4+1d4"], ["1d8+4 rage [+4 STR]", "1d8+4+4"]]);
  });

  test("stand as they were where they may speak of something else", () => {
    keeps([
      ["1d20 vs Deception [+5 CHA]", "1d20+5"],
      ["1d20 Persuasion (+3 CHA) against Insight (+1 WIS)", "1d20", "1d20+3"],
      ["1d20 Stealth, AC (+2 DEX)", "1d20"],
      ["1d20 attack, target: (+2 DEX)", "1d20"],
      ["1d20 attack, save: (+2 DEX)", "1d20"],
      ["1d20 Fire Bolt, (+4 INT, +3 PB)", "1d20", "1d20+4+3"],
      ["1d20 to hit target with AC (+2 DEX)", "1d20"],
      ["1d20 Stealth goblin (+2 DEX)", "1d20"],
      ["1d20 Goblin 3 (+2 DEX)", "1d20", "1d20+2"],
      ["8d6 fireball (+5 DEX)", "8d6"],
      ["1d20 Goblin (STR -1, DEX +2)", "1d20"],
      ["1d20 (DEX 14)", "1d20"],
      ["1d20 [14 DEX]", "1d20"],
      ["1d20 (7 STR)", "1d20"],
      ["1d20 STR check (6 STR)", "1d20"],
      ["2d6 necrotic (-2 STR)", "2d6"],
      ["1d6 (-1 CON) poison", "1d6"],
      ["1d20 damage (+3 STR)", "1d20"],
      ["1d20 [+5 DEX] (+3 DEX, +2 PB)", "1d20+5"],
      ["1d20 [+3 DEX] or [+4 STR]", "1d20+4"],
      ["1d20 [+3 DEX] or [+2 PB]", "1d20"],
      ["1d20 [+3 DEX, +2 PB] + 5", "1d20+5"],
      ["1d20 [+3 DEX, +2 PB] [+1 magic]", "1d20", "1d20+3+2+1"],
      ["1d20 [+5 INT] + 5", "1d20+5+5"],
      ["1d20 without (+3 DEX)", "1d20"],
      ["1d20+5 Stealth (adv, +1d4 guidance) expired", "1d20+5 adv", "1d20+5"],
      ["1d20+5 without (adv, +1d4 bless)", "1d20+5"],
      ["1d20 - (3 DEX + 2 PB)", "refused", "1d20-3-2"],
      ["1d20 minus [+3 DEX]", "1d20", "1d20-3"],
      ["1d20 Stealth / [+3 DEX]", "1d20"],
      ["1d20+5 Stealth <+5 DEX>", "1d20+5+5", "1d20+5"],
    ]);
  });
});

describe("parts and penalties are left uncorrected, right or wrong", () => {
  test("where any word, number or other brackets stand behind them", () => {
    keeps([
      ["1d20+5 Longsword attack -2 penalty, on DEX save", "1d20+5"],
      ["1d20+5 (adv, +1d4 bless) for the next roll", "1d20+5 adv"],
      ["1d20+5 Stealth -2 exhaustion, already included", "1d20+5"],
      ["1d20+5 (adv, +1d4 bless), with Bless already included", "1d20+5 adv"],
      ["1d20+5 (adv, +1d4 bless) expired", "1d20+5 adv", "1d20+5"],
      ["1d20 Stealth [+3 DEX, +2 PB] (not yet)", "1d20"],
      ["1d20 Stealth [+3 DEX, +2 PB] no adv", "1d20", "1d20+3+2"],
      ["1d20 Persuasion (+3 CHA) against Insight (+1 WIS)", "1d20", "1d20+3"],
      ["1d20 to hit, (+3 STR, +2 PB) vs AC 15", "1d20", "1d20+3+2"],
      ["1d20 [+3 DEX, +2 PB] (DC 15)", "1d20", "1d20+3+2"],
      ["1d20 [+3 DEX, +2 PB] + 5", "1d20+5"],
      ["1d20 [+5 INT] + 5", "1d20+5+5"],
      ["1d20+9 {+5 DEX} Stealth {+4 PB}", "1d20+9+5+4", "1d20+9"],
      ["1d20+9 [+5 DEX] [+4 PB] [+4 bless]", "1d20+9+5+4+4", "1d20+9+4"],
      ["1d20+7 (+4 DEX) + 1d4", "1d20+7+4+1d4", "1d20+7+1d4"],
      ["1d20+5 to hit (+2d6 sneak attack) + 1d4 bless", "1d20+5+2d6+1d4", "1d20+5+1d4"],
      ["1d20+7 attack, -2 exhaustion + 1d4 bless", "refused", "1d20+7-2+1d4"],
      ["1d20+5 Con save -2 exhaustion vs DC 15", "1d20+5", "1d20+5-2"],
      ["1d20+5 Stealth -2 exhaustion <", "1d20+5 dis", "1d20+5-2 dis"],
    ]);
  });

  test("where anything but names of rolls stands between the dice and what would count", () => {
    keeps([
      ["1d20+5 check for -2 penalty", "1d20+5"],
      ["1d20+5 next roll (adv, +1d4 bless)", "1d20+5 adv"],
      ["1d20 next roll (+3 DEX)", "1d20"],
      ["1d20 vs Goblin (adv, +3 DEX)", "1d20 adv", "1d20+3 adv"],
      ["1d20 Goblin (+2 DEX)", "1d20", "1d20+2"],
      ["1d20 Fire Bolt (-1 INT)", "1d20", "1d20-1"],
      ["1d20+5 attack, rapier, -2 exhaustion", "1d20+5", "1d20+5-2"],
      ["1d20+5 attack with my longsword: -3 Bane", "1d20+5", "1d20+5-3"],
      ["1d20+5 longsword + 1d4 bless -2 exhaustion", "refused", "1d20+5+1d4-2"],
      ["1d20+7 Longbow +1 (adv, +1d4 bless)", "1d20+7 adv", "1d20+7+1d4 adv"],
      ["1d20+1d4 guidance [+3 DEX, +2 PB, +1d4 bless]", "1d20+1d4+1d4", "1d20+1d4+3+2+1d4"],
      ["1d8+4 slashing + 1d6 fire [+3 CHA]", "1d8+4 slashing | 1d6 fire", "1d8+4 slashing | 1d6+3 fire"],
      ["1d20+5 Stealth with [+5 DEX]", "1d20+5+5"],
      ["1d20+9 attack with the longsword [+5 STR, +4 PB]", "1d20+9+5+4", "1d20+9"],
    ]);
  });
});

describe("brackets with any other word or number in them are left uncorrected, right or wrong", () => {
  test("a distance, a speed, an AC, a thing that is spent and a bonus with its own name", () => {
    keeps([
      ["1d8 cold [-10 speed]", "1d8"],
      ["1d8+4 Ray of Frost [-10 ft]", "1d8+4"],
      ["2d8 thunder [-10 ft]", "2d8"],
      ["1d20+5 attack [-2 AC until next turn]", "1d20+5"],
      ["1d8+3 healing [-1 spell slot]", "1d8+3"],
      ["1d20+5 [-2 HP]", "refused", "1d20+5"],
      ["1d20 attack (adv, -2 AC)", "1d20 adv"],
      ["1d20 (adv, +5 ft reach)", "1d20 adv"],
      ["1d8+3 slashing (-5 to hit)", "1d8+3"],
      ["1d8+3 slashing [-5 to hit]", "1d8+3"],
      ["1d20+9 [4 DEX, 3 PB, 2 archery]", "1d20+9"],
      ["2d6+6 [4 STR, 2 rage]", "2d6+6"],
      ["1d8+6 [4 STR, 2 dueling]", "1d8+6"],
      ["1d20+10 save [3 WIS, 2 PB, 5 aura]", "1d20+10"],
      ["1d20+8 [4 STR, 3 PB, 1 magic]", "1d20+8"],
      ["1d8+5 [3 DEX, 2 dueling]", "1d8+5"],
      ["1d20+9 (4 DEX, 3 PB, 2 archery)", "1d20+9"],
      ["1d20+14 [+4 STR +10 GWM]", "1d20+14+4+10", "1d20+14"],
      ["1d8+6 [4 STR + 2 dueling]", "1d8+6+2", "1d8+6"],
      ["1d20 to hit [+3 DEX, +2 PB, +1 magic]", "1d20", "1d20+3+2+1"],
      ["1d20 [+5 DEX, +3 magic]", "1d20+5", "1d20+5+3"],
      ["1d20 [+3 DEX, +2 PB, -2 bless]", "1d20", "1d20+3+2-2"],
      ["2d6 [+4 STR, +2 rage] slashing", "refused", "2d6+4+2"],
      ["1d20+5 [+4 DEX, +1 bless]", "1d20+5+4", "1d20+5"],
      ["1d20+5 [+5 bless]", "1d20+5+5"],
      ["1d20+5 [+2 flanking]", "1d20+5", "1d20+5+2"],
      ["1d20+5 [+ 2 flanking]", "1d20+5+2"],
      ["2d6+4 [+2 rage]", "2d6+4", "2d6+4+2"],
      ["2d6+4 [+4 rage]", "2d6+4+4"],
      ["1d8+3 slashing [+1d6 fire]", "1d8+3 slashing | 1d6 fire"],
      ["1d20+5 (adv, +1d6 fire)", "1d20+5 adv"],
      ["1d20 (adv, +2 from Aura)", "1d20 adv", "1d20+2 adv"],
      ["1d20 (adv, plus 6 Bless)", "1d20 adv", "1d20+6 adv"],
      ["1d20+5 [-2 cover]", "refused", "1d20+5-2"],
      ["1d20 [+5 DEX, -2 exhaustion]", "refused", "1d20+5-2"],
    ]);
  });

  test("a skill, a DC, a number of no name, and words that say more of a part", () => {
    keeps([
      ["1d20+5 adv [+5 Arcana]", "1d20+5+5 adv", "1d20+5 adv"],
      ["1d8+3 slashing (+5 to hit) + 1d6", "1d8+3+5+1d6", "1d8+3+1d6"],
      ["1d8+3 longsword [+5 to hit]", "1d8+3+5", "1d8+3"],
      ["1d20 (+5 to hit) vs AC 15", "1d20", "1d20+5"],
      ["1d20+5 [+5 INT, DC 15]", "1d20+5+5", "1d20+5"],
      ["1d20+4 [+4 DEX vs AC 15]", "1d20+4+4", "1d20+4"],
      ["1d20 [+5]", "refused", "1d20+5"],
      ["1d20 (+3)", "1d20", "1d20+3"],
      ["1d20 Stealth (-1)", "1d20", "1d20-1"],
      ["1d20 (adv +3) Stealth", "1d20 adv", "1d20+3 adv"],
      ["1d20+5 Stealth (+1d4)", "1d20+5", "1d20+5+1d4"],
      ["1d20+4 [+4 DEX on top]", "1d20+4+4"],
      ["1d20 [+3 DEX or +2 STR]", "1d20"],
      ["8d6 fireball (DC 15 DEX)", "8d6"],
      ["1d20+5 (DC 8+3+2)", "1d20+5"],
      ["1d20+5 vs AC 17 (15+2)", "1d20+5"],
      ["1d20+5 (AC 15-17)", "1d20+5"],
      ["1d20 [+1.5 DEX]", "refused"],
      ["1d20 [DEX +2.5]", "1d20"],
      ["1d20+5 (-5/+10)", "1d20+5"],
      ["1d20+5 Insight (vs his Deception +3)", "1d20+5"],
      ["1d20+5 Perception (vs Stealth +6)", "1d20+5"],
      ["1d20+5 to hit (adv, +2d6 sneak attack)", "1d20+5 adv"],
      ["1d20+7 longbow (+1d8 hex)", "1d20+7"],
      ["1d20 [+1 longsword]", "1d20"],
      ["1d20 Longsword (+1)", "1d20"],
    ]);
  });

  test("a word that takes a part back", () => {
    keeps([["1d20+5 Stealth (adv, no +1d4 guidance)", "1d20+5 adv"], ["1d20 (no adv, +3 DEX)", "1d20", "1d20+3"], ["1d20 [not +3 DEX]", "1d20"], ["1d20 (adv, +3 DEX lost)", "1d20 adv"], ["1d20+5 (adv, +1d4 bless ended)", "1d20+5 adv"], ["1d20+5 (adv, +1d4 bless used)", "1d20+5 adv"], ["1d20 (adv, minus 2 PB)", "1d20 adv", "1d20-2 adv"], ["1d20 [+3 DEX, doesn't +2 PB]", "1d20"]]);
  });
});

describe("dice in brackets beside the roll's own", () => {
  test("are the bonus of a hit, also where the weapon rolls the same die", () => {
    keeps([
      ["1d6+3 [+3 DEX, +1d6 sneak attack]", "1d6+3+1d6"],
      ["1d8+3 mace [+3 STR, +1d8 divine smite]", "1d8+3+1d8"],
      ["1d6+3 longbow [+3 DEX, +1d6 hunter's mark]", "1d6+3+1d6"],
    ]);
    corrects([["1d6+3+1d6 [+3 DEX, +1d6 sneak attack]", "1d6+3+1d6"]]);
  });

  test("are those of the sum wherever the d20 stands, and one more only where each of its size there has the name of another", () => {
    keeps([
      ["1d4+1d20+5 (adv, +1d4 guidance)", "1d4+1d20+5 adv"],
      ["1d4+1d20 (adv, +1d4 guidance)", "1d4+1d20 adv"],
      ["1d20+5+1d4+1d4 guidance (adv, +5 DEX, +1d4 bless)", "1d20+5+1d4+1d4 adv"],
      ["1d20+5+1d4-1d4 bane (adv, +5 DEX, +1d4 bless)", "1d20+5+1d4-1d4 adv"],
    ]);
    corrects([["1d4+1d20+5 (adv, +5 DEX, +1d6 bless)", "1d4+1d20+5+1d6 adv"]]);
  });

  test("are more dice where those behind the roll's own are taken off", () => {
    corrects([["1d20+5-1d4 (adv, +1d4 bless)", "1d20+5-1d4+1d4 adv"]]);
  });

  test("are those behind the roll's own where they come to as many, and are left uncorrected where they don't", () => {
    keeps([
      ["1d20+5+2d4 (adv, +1d4 bless, +1d4 guidance)", "1d20+5+2d4 adv"],
      ["1d20+5+1d4 (adv, +1d4 bless, +1d4 guidance)", "1d20+5+1d4 adv"],
      ["1d6+3+2d6 [+3 DEX, +1d6 sneak attack]", "1d6+3+2d6+1d6"],
      ["1d8+3+1d6 hex [+3 STR, +2d6 smite]", "1d8+3+1d6+2d6"],
    ]);
  });
});

describe("a minus right at its number", () => {
  test("is a penalty of a d20 before exhaustion, exhausted, penalty and Bane", () => {
    corrects([
      ["1d20+5 Stealth -2 exhaustion", "1d20+5-2"],
      ["1d20-1 Stealth -2 exhaustion", "1d20-1-2"],
      ["1d20+5 to hit -2 exhausted", "1d20+5-2"],
      ["1d20+5 Dex save, -5 penalty", "1d20+5-5"],
      ["1d20+5 Stealth (adv), -2 exhaustion", "1d20+5-2 adv"],
      ["1d20+5 dis -2 exhaustion", "1d20+5-2 dis"],
      ["adv 1d20+5 Con save: \u22122 exhaustion", "1d20+5-2 adv"],
      ["1d20+5 Stealth -2 exhaustion, (dis)", "1d20+5-2 dis"],
      ["1d20 Stealth [+3 DEX, +2 PB] -2 exhaustion", "1d20+3+2-2"],
      ["1d20+7 Stealth -2 exhaustion [+4 DEX, +3 PB]", "1d20+7-2"],
    ]);
  });

  test("is part of the name behind a word that is not known from rolls, or before one", () => {
    keeps([
      ["1d20+5 -2 exhaustion, -2 exhaustion penalty", "1d20+5-2"],
      ["1d20+5 stealth incl. -2 exhaustion", "1d20+5"],
      ["1d20+5 including -2 exhaustion", "1d20+5"],
      ["1d20+5 includes -2 exhaustion", "1d20+5"],
      ["1d20+5 stealth, included: -2 exhaustion", "1d20+5"],
      ["1d20+5 already -2 exhaustion", "1d20+5"],
      ["1d20+3 CON save, fail: -2 exhaustion", "1d20+3"],
      ["1d20+3 CON save, on a fail: -1 exhaustion", "1d20+3"],
      ["1d20+5 attack, target: -2 penalty", "1d20+5"],
      ["1d20+5 goblin takes -2 exhaustion", "1d20+5"],
      ["1d20+5 stealth, next roll: -2 penalty", "1d20+5"],
      ["1d20+5 attack, save: -2 penalty", "1d20+5"],
      ["1d20+5 attack, save -2 penalty", "1d20+5"],
      ["1d20+5 Stealth -2 exhaustion, in the 5", "1d20+5"],
      ["1d20+5 Stealth -2 exhaustion, goblin", "1d20+5", "1d20+5-2"],
      ["1d20+5 goblin -2 exhaustion", "1d20+5", "1d20+5-2"],
      ["1d20+5 Fire Bolt, -5 penalty", "1d20+5", "1d20+5-5"],
      ["1d20+5 Stealth (half cover) -2 exhaustion", "1d20+5", "1d20+5-2"],
    ]);
  });

  test("is part of the name where the sum takes the same number off, since it may be the word for that", () => {
    keeps([
      ["1d20+5-2 Stealth -2 exhaustion", "1d20+5-2"],
      ["1d20+5-4 Dex save, -4 exhaustion", "1d20+5-4"],
      ["1d20+7-5 to hit -5 penalty", "1d20+7-5"],
      ["1d20 - 2 + 5 Stealth (adv), -2 exhaustion", "1d20-2+5 adv"],
      ["1d20-2 Stealth -2 exhaustion", "1d20-2", "1d20-2-2"],
    ]);
  });

  test("counts once of two in a row right behind the dice, the second part of its name, and two behind a name are refused", () => {
    keeps([
      ["1d20+5 -2 exhaustion -3 Bane", "1d20+5-2", "1d20+5-2-3"],
      ["1d20+5 -2 exhaustion, -3 Bane", "1d20+5-2", "1d20+5-2-3"],
      ["1d20 -5 penalty -2 exhausted", "1d20-5", "1d20-5-2"],
      ["1d20+5-2 -2 exhaustion -3 Bane", "1d20+5-2-2", "1d20+5-2-3"],
      ["1d20 adv -2 exhaustion -3 Bane", "1d20-2 adv", "1d20-2-3 adv"],
      ["2d20kh1+5 -2 exhaustion -3 Bane", "2d20kh1+5-2", "2d20kh1+5-2-3"],
      ["1d20+5 adv -2 exhaustion -3 Bane", "refused", "1d20+5-2-3 adv"],
      ["1d20 Stealth -2 exhaustion -3 Bane", "refused", "1d20-2-3"],
      ["1d20+5 Stealth -2 exhaustion -3 Bane", "refused", "1d20+5-2-3"],
      ["1d20+5 to hit -2 exhaustion, -3 Bane", "refused", "1d20+5-2-3"],
      ["1d20+5 Con save, -5 penalty, -2 exhausted", "refused", "1d20+5-5-2"],
      ["1d20+5 Stealth (adv) -2 exhaustion -3 Bane", "refused", "1d20+5-2-3 adv"],
      ["1d20+5 -2 exhaustion -3 Bane + 1d4 bless", "refused", "1d20+5-2-3+1d4"],
    ]);
  });

  test("is part of the name behind quotes, which may say anything of it", () => {
    keeps([
      ['1d20+3 "Stealth, exhaustion included" -2 exhaustion', "1d20+3"],
      ['1d20+5 "Goblin takes" -2 penalty', "1d20+5"],
      ['1d20+5 "Cloak of the Cat" -2 exhaustion', "1d20+5", "1d20+5-2"],
    ]);
  });

  test("is part of the name where a list in brackets comes to more than the number, which may be what is left of it", () => {
    keeps([
      ["1d20+3 Stealth [+3 DEX, +2 PB] -2 exhaustion", "1d20+3"],
      ["1d20+1 Stealth -2 exhaustion [+1 DEX, +2 PB]", "1d20+1"],
    ]);
  });

  test("is part of the name beside a die of brackets that is taken off too, which it may be the result of", () => {
    keeps([["1d20+5 -2 Bane (adv, -1d4 Bane)", "1d20+5-2 adv"]]);
  });

  test("is part of the name where the sum takes a die off, which it may be the result of, unless it is exhaustion", () => {
    keeps([
      ["1d20+5-d4 Stealth (+5 DEX, -d4 Bane) -2 Bane", "1d20+5-1d4"],
      ["1d20+5-1d4 Stealth -2 Bane", "1d20+5-1d4"],
      ["1d20+5-1d4 Stealth -3 penalty", "1d20+5-1d4"],
    ]);
    corrects([["1d20+5-1d4 Stealth -2 exhaustion", "1d20+5-1d4-2"]]);
  });

  test("is part of the name before any other word, right or wrong", () => {
    keeps([
      ["2d6+14 greatsword -5 to hit", "2d6+14"],
      ["1d8+13 longbow -5 to hit", "1d8+13"],
      ["1d8+3 sharpshooter, -5 to hit", "1d8+3"],
      ["1d20+5 attack, -2 to AC", "1d20+5"],
      ["1d20+5 attack, -2 AC until next turn", "1d20+5"],
      ["1d20+5 haste, -2 to all saves", "1d20+5"],
      ["1d8+3 healing word -1 spell slot", "1d8+3"],
      ["1d8+3 healing -1 charge", "1d8+3"],
      ["1d20+7 longbow -1 arrow", "1d20+7"],
      ["1d6+4 unarmed -1 ki point", "1d6+4"],
      ["2d4+2 potion -50 gp", "2d4+2"],
      ["1d6 Ray of Frost, -10 ft speed", "1d6"],
      ["1d8+3 warhammer, push -10 ft", "1d8+3"],
      ["1d20+5 Stealth at -2 elevation", "1d20+5"],
      ["1d20+5 to hit target with AC -2 cover", "1d20+5"],
      ["1d20+5 Stealth - 2 goblins", "1d20+5"],
      ["1d20+5 Stealth-2", "1d20+5", "1d20+5-2"],
      ["1d20+5 longsword, -2 cover", "1d20+5", "1d20+5-2"],
      ["1d20+9 to hit -5 gwm", "1d20+9", "1d20+9-5"],
      ["1d20+5 Stealth -2 vs poison", "1d20+5", "1d20+5-2"],
      ["1d20+7 attack, -2 cover + 1d4 bless", "refused", "1d20+7-2+1d4"],
    ]);
  });

  test("is part of the name too where the penalty may be another's, where it is said of a damage, and beside a number that would be lost", () => {
    keeps([
      ["1d20+5 to hit target with AC -2 penalty", "1d20+5"],
      ["1d20+5 Goblin at -2 penalty", "1d20+5", "1d20+5-2"],
      ["1d20+5 Goblin if hidden -2 penalty", "1d20+5"],
      ["1d20+5 attack, speed -10 exhaustion", "1d20+5"],
      ["1d20+5 attack, -2 penalty to AC", "1d20+5"],
      ["1d20+5 attack, -2 penalty (to AC)", "1d20+5"],
      ["1d20+5 Insight, Goblin Stealth -2 penalty", "1d20+5"],
      ["1d20+5 attack, no -2 penalty", "1d20+5"],
      ["1d20+5 vs the goblin -2 exhaustion", "1d20+5"],
      ["1d20+5 DC 15 -2 penalty", "1d20+5"],
      ["1d20+5 save vs 8d6 fire -2 exhaustion", "1d20+5", "1d20+5-2"],
      ["1d20+5 Con save vs DC 15, -2 exhaustion", "1d20+5", "1d20+5-2"],
      ["2d6+4 greatsword -2 exhaustion", "2d6+4"],
      ["1d20+5 damage -2 penalty", "1d20+5"],
      ["1d20+5 Stealth -2 exhaustion, -2 to AC", "refused", "1d20+5-2"],
      ["1d20+5 Stealth -2 exhaustion -5 sharpshooter", "refused", "1d20+5-2-5"],
      ["1d20 Stealth [-1 DEX] -5 sharpshooter", "refused", "1d20-1-5"],
      ["1d20+5 [+5 DEX] -2 exhaustion (-1 DEX)", "refused", "1d20+5-2"],
      ["1d20+5 Stealth [-1 DEX, +6 PB] on a roof, -5 sharpshooter", "refused", "1d20+5-5"],
      ["1d20+5 longsword -2 exhaustion +3 magic", "1d20+5", "1d20+5-2+3"],
      ["1d20+5 Stealth -2 exhaustion, hurried (AC -2)", "1d20+5", "1d20+5-2"],
      ["1d20+5 Stealth - 2 exhaustion", "1d20+5", "1d20+5-2"],
    ]);
  });
});

const SOURCES = ["DEX", "str", "PB", "prof", "expertise", "Wisdom", "magic", "bless", "pearl", "aura of protection", "Stealth"];

test("a sum spelled out with the name of each number adds up", () => {
  let sums = 0;
  for (const dice of ["1d20", "2d6"]) for (const numbers of [[3, 2], [5, 4, 2], [3, 2, 1], [4, 3, 3], [5, 5], [10, 10, 1]]) for (const shift of SOURCES.keys()) {
    const names = numbers.map((_, i) => SOURCES[(shift + i * (1 + (shift % 3))) % SOURCES.length]!);
    for (const join of [" + ", "+ ", " plus "]) {
      const text = dice + numbers.map((n, i) => `${join}${n} ${names[i]}`).join("");
      const typed = typedRolls(text);
      assert.ok(typed.ok, text);
      assert.equal(typed.rolls.map(({ formula }) => formula).join(" "), `${dice}+${numbers.join("+")}`, text);
      sums++;
    }
  }
  assert.ok(sums > 300);
});

test("a bonus counts with its name, also one as large as the roll's number", () => {
  for (const [text, sum] of Object.entries({
    "1d20 + 3 DEX + 2 PB + 1 magic": "1d20+3+2+1",
    "1d20+3 DEX + 2 PB + 1 magic": "1d20+3+2+1",
    "1d20 + 4 CHA + 3 prof + 3 expertise": "1d20+4+3+3",
    "1d20+10 Stealth +10 pass without trace": "1d20+10+10",
    "1d20+5 dex save +5 three-quarters cover": "1d20+5+5",
    "1d20 +4 DEX +4 PB": "1d20+4+4",
    "1d20+5 Stealth \u{1F3B2} +4": "1d20+5+4",
  })) {
    const typed = typedRolls(text);
    assert.equal(typed.ok && typed.rolls[0]!.formula, sum, text);
  }
});

test("the name stays as it was typed, and a damage keeps its type", () => {
  const label = (text: string) => {
    const typed = typedRolls(text);
    return typed.ok ? typed.rolls.map(({ label, type }) => [label, ...(type ? [type] : [])].join(", ")).join(" | ") : typed.error;
  };
  for (const [text, name] of [
    ["1d20+9 Stealth [+5 DEX] [+4 PB]", "Stealth [+5 DEX] [+4 PB]"],
    ["1d20+5 Stealth, -2 exhaustion", "Stealth, -2 exhaustion"],
    ["1d20 Stealth (adv, +3 DEX)", "Stealth (+3 DEX)"],
    ["2d6 slashing [+3 STR]", "slashing [+3 STR], slashing"],
    ["2d6+4 slashing [plus 4 STR]", "slashing [plus 4 STR], slashing"],
    ['1d20 "Keep the Best" [+3 DEX]', '"Keep the Best" [+3 DEX]'],
  ] as const) assert.equal(label(text), name, text);
});

describe("what the reader had right stays as it was", () => {
  test("a text with no named part in brackets and no such penalty is not read a second time", () => {
    for (const text of ["1d20+5 Stealth", "1d20 + 3 DEX + 2 PB", "1d20+5 vs AC 15", "1d20+5 Stealth - 2 goblins", "1d20+5 Dex save (half cover)", "1d20+5 adv", "1d20 no adv +3 Stealth", "1d20+5 [+5 bless]", "1d20+9 [4 DEX, 2 archery]", "1d20+5 Stealth -2 cover"]) assert.equal(corrected(text, String, () => assert.fail(`read: ${text}`)), undefined, text);
  });

  test("sums with no brackets, and a number beside a mode", () => {
    keeps([
      ["1d20 + 3 DEX + 2 PB + 1 magic", "1d20+3+2+1"],
      ["1d20 + 4 str + 3 prof + 1 magic", "1d20+4+3+1"],
      ["1d20 + 5 WIS + 4 PB + 2 pearl", "1d20+5+4+2"],
      ["1d20 + 4 CHA + 3 prof + 3 expertise", "1d20+4+3+3"],
      ["1d20+10 Stealth +10 pass without trace", "1d20+10+10"],
      ["1d20+5 CON save +5 aura", "1d20+5+5"],
      ["1d20+4 attack +4 bless", "1d20+4+4"],
      ["1d20 Stealth +4, +4", "1d20+4+4"],
      ["1d20+5 Stealth +5 from Bless", "1d20+5+5"],
      ["1d20+5 Insight vs Deception +3", "1d20+5"],
      ["1d20+4 Athletics vs Goblin +1", "1d20+4"],
      ["1d20+5 | DEX +3 | PB +2", "1d20+5"],
      ["1d20 Stealth = DEX 5 + PB 2", "1d20", "1d20+5+2"],
      ["1d20+7 longsword +1 to hit", "1d20+7", "1d20+7+1"],
      ["1d12+5 rage +2", "1d12+5", "1d12+5+2"],
      ["1d20+5 Stealth including +8 DEX", "1d20+5+8", "refused"],
      ["1d20+5 Stealth = +8 STR", "1d20+5+8", "refused"],
      ["1d20 no adv +3 Stealth", "1d20", "1d20+3"],
      ["1d20 Stealth adv +3", "1d20 adv", "1d20+3 adv"],
      ["1d20 Dex save (dis) +2 vs poison", "1d20 dis", "1d20+2 dis"],
      ["1d20+7 adv +1 longsword", "1d20+7 adv"],
      ["1d20 adv +3 Stealth", "1d20+3 adv"],
      ["no adv +3", "1d20+3"],
    ]);
  });
});

test("a mode counts where the words behind it say that it has not ended, and one of two that may both be refused is asked about", () => {
  keeps([["1d20 adv from Faerie Fire hasn't ended", "1d20 adv"], ["1d20 adv from Help not lost", "1d20 adv"], ["1d20 dis from poison isn't gone", "1d20 dis"]]);
  corrects([["1d20 adv from help expired", "1d20"], ["1d20 adv from help no longer counts", "1d20"], ["1d20+5 no dis adv", "refused"]]);
});
