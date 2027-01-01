import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { corrected } from "./amounts.ts";
import { typedRolls as frozenRolls } from "./frozenReader.testing.ts";
import { readingOf, typedRolls, type TypedRolls } from "./logic.ts";

/** What rolls, "1d20+5 adv", or "refused". */
const said = (read: TypedRolls) => (read.ok ? read.rolls.map(({ formula, type, sources }) => [formula, ...(read.rolls.length > 1 ? [type] : []), ...new Set(sources?.map(({ kind }) => kind))].join(" ")).join(" | ") : "refused");
/** Each text with what its writer means, and what it read as before amounts.ts came. */
const corrects = (cases: readonly (readonly [text: string, meant: string, before: string])[]) => {
  for (const [text, meant, before] of cases) {
    assert.equal(said(typedRolls(text)), meant, text);
    assert.equal(said(frozenRolls(text)), before, `${text}, before`);
  }
};
const keeps = (texts: readonly string[]) => {
  for (const text of texts) assert.deepEqual(typedRolls(text), frozenRolls(text), text);
};

describe("what the reader once counted twice or lost reads as its writer means it", () => {
  test("brackets that say where the roll's number comes from add nothing, in a row, behind a mode or a name, in any shape", () => {
    corrects([
      ["1d20+9 [+5 DEX] [+4 PB]", "1d20+9", "1d20+9+5+4"],
      ["1d20+9 {+5 DEX} Stealth {+4 PB}", "1d20+9", "1d20+9+5+4"],
      ["1d20+9 [+5 DEX] [+4 PB] [+4 bless]", "1d20+9+4", "1d20+9+5+4+4"],
      ["1d20+5 adv [+5 Arcana]", "1d20+5 adv", "1d20+5+5 adv"],
      ["1d20+5 Arcana [+5 INT]", "1d20+5", "1d20+5+5"],
      ["1d20+5 vs DC 5 [+5 STR]", "1d20+5", "1d20+5+5"],
      ["1d20+5 [3 DEX + 2 PB]", "1d20+5", "1d20+5+2"],
      ["1d20+5 [plus 5 DEX]", "1d20+5", "1d20+5+5"],
      ["1d20+5 [+4 DEX, +1 bless]", "1d20+5", "1d20+5+4"],
      ["1d20+5 [+5 INT, DC 15]", "1d20+5", "1d20+5+5"],
      ["1d20+4 [+4 DEX vs AC 15]", "1d20+4", "1d20+4+4"],
      ["1d20+5 [+5 DEX] [+5 DEX]", "1d20+5", "1d20+5+5"],
      ["1d8+4 slashing + 1d6 slashing [+4 STR]", "1d8+4+1d6", "1d8+4+1d6+4"],
      ["1d20+7 (+4 DEX) + 1d4", "1d20+7+1d4", "1d20+7+4+1d4"],
      ["1d20+5 to hit (+2d6 sneak attack) + 1d4 bless", "1d20+5+1d4", "1d20+5+2d6+1d4"],
      ["1d8+3 slashing (+5 to hit) + 1d6", "1d8+3+1d6", "1d8+3+5+1d6"],
    ]);
  });

  test("a roll with no number takes all that its brackets name", () => {
    corrects([
      ["1d20 [+3 DEX, +2 PB]", "1d20+3+2", "1d20"],
      ["1d20 [3 DEX + 2 PB]", "1d20+3+2", "1d20+2"],
      ["1d20 [3 DEX] [+2 PB]", "1d20+3+2", "1d20"],
      ["1d20 [3 DEX]", "1d20+3", "1d20"],
      ["1d20 [-1 STR]", "1d20-1", "refused"],
      ["1d20 [+5]", "1d20+5", "refused"],
      ["1d20 to hit [+3 DEX, +2 PB, +1 magic]", "1d20+3+2+1", "1d20"],
      ["1d20 [+5 DEX, +3 magic]", "1d20+5+3", "1d20+5"],
      ["1d20 [+3 DEX +2 PB +1d4 bless]", "1d20+3+2+1d4", "1d20+1d4"],
      ["1d20 [+5 DEX, -2 exhaustion]", "1d20+5-2", "refused"],
      ["1d20 [-2 bless, +3 DEX, +2 PB]", "1d20-2+3+2", "refused"],
      ["1d20 [+3 DEX, +2 PB, -2 bless]", "1d20+3+2-2", "1d20"],
      ["2d6 [+4 STR, +2 rage] slashing", "2d6+4+2", "refused"],
      ["1d20 (+3)", "1d20+3", "1d20"],
      ["1d20 Stealth (-1)", "1d20-1", "1d20"],
      ["1d20 (+5 to hit) vs AC 15", "1d20+5", "1d20"],
      ["1d20 (+3 DEX) (+2 PB)", "1d20+3+2", "1d20"],
      ["1d8+4 slashing + 1d6 fire [+3 CHA]", "1d8+4 slashing | 1d6+3 fire", "1d8+4 slashing | 1d6 fire"],
      // Dice alone are a bonus beside a check or a save, and damage beside an attack.
      ["1d20+5 Stealth (+1d4)", "1d20+5+1d4", "1d20+5"],
    ]);
  });

  test("an amount beside a mode is for the roll itself", () => {
    corrects([
      ["1d20 (adv +3) Stealth", "1d20+3 adv", "1d20 adv"],
      ["1d20 (adv, plus 6 Bless)", "1d20+6 adv", "1d20 adv"],
      ["1d20 (adv, +2 from Aura)", "1d20+2 adv", "1d20 adv"],
      ["1d20 longbow (adv, +3 DEX)", "1d20+3 adv", "1d20 adv"],
      ["1d20+5 (adv, +1d4 bless)", "1d20+5+1d4 adv", "1d20+5 adv"],
      ["1d20+5 (adv, Bless+1d4)", "1d20+5+1d4 adv", "1d20+5 adv"],
      ["1d20+5 (adv, +5 DEX, +1d4 bless)", "1d20+5+1d4 adv", "1d20+5 adv"],
      ["1d20 no adv +3 Stealth", "1d20+3", "1d20"],
      ["1d20 Stealth adv +3", "1d20+3 adv", "1d20 adv"],
      ["1d20 Dex save (dis) +2 vs poison", "1d20+2 dis", "1d20 dis"],
      ["1d20 no adv +3, Lost Mine", "1d20+3", "1d20"],
    ]);
  });

  test("a minus right at its number takes it off, whatever word stands behind", () => {
    corrects([
      ["1d20+5 Stealth -2 exhaustion", "1d20+5-2", "1d20+5"],
      ["1d20-2 Stealth -2 exhaustion", "1d20-2-2", "1d20-2"],
      ["1d20+9 to hit -5 gwm", "1d20+9-5", "1d20+9"],
      ["1d20+5 Stealth -2 vs poison", "1d20+5-2", "1d20+5"],
      ["1d20+5 to hit -2 cover", "1d20+5-2", "1d20+5"],
      ["1d20+5 longsword, -2 cover", "1d20+5-2", "1d20+5"],
      ["1d20+5 dis -2 exhaustion", "1d20+5-2 dis", "refused"],
      ["1d20+5 [-2 cover]", "1d20+5-2", "refused"],
      ["1d20+7 attack, -2 cover + 1d4 bless", "1d20+7-2+1d4", "refused"],
      ["1d20+1d4 [+4 bless, -4 bane]", "1d20+1d4+4-4", "refused"],
    ]);
  });

  test("a text that may mean either is refused, and says where", () => {
    for (const [text, from, before] of [
      ["1d20+7 [+4 DEX]", "[+4 DEX]", "1d20+7+4"],
      ["1d20+5 [+4 DEX, +2 PB]", "[+4 DEX, +2 PB]", "1d20+5+4"],
      ["1d20+5 [+3 DEX, +3 PB]", "[+3 DEX, +3 PB]", "1d20+5"],
      ["1d20+4 DEX [+2 PB]", "[+2 PB]", "1d20+4"],
      ["1d20+4 [+4 to hit with a longbow]", "[+4 to hit with\u2026", "1d20+4+4"],
      ["1d20+4 [+4 DEX and another +4 from bless]", "[+4 DEX and ano\u2026", "1d20+4+4+4"],
      ["1d8+3 longsword [+5 to hit]", "[+5 to hit]", "1d8+3+5"],
      ["1d20 (+3 DEX, +2 PB, +4 magic)", "(+3 DEX, +2 PB,\u2026", "1d20"],
      ["1d20 (+5 DEX, +1d4 bless)", "(+5 DEX, +1d4 b\u2026", "1d20"],
      ["1d20+5 (+3)", "(+3)", "1d20+5"],
      ["1d20+2 [+3 PB]", "[+3 PB]", "1d20+2"],
      ["1d20+2 (adv, +6 Bless)", "(adv, +6 Bless)", "1d20+2 adv"],
      ["1d20+7 longbow (adv, +1d4 bless)", "(adv, +1d4 bles\u2026", "1d20+7 adv"],
      ["1d20+5 (adv, +3 DEX, +4 bless)", "(adv, +3 DEX, +\u2026", "1d20+5 adv"],
      ["1d20+6 (+3 DEX, +2)", "(+3 DEX, +2)", "1d20+6"],
      ["1d20 longbow (adv, +1d4 bless)", "(adv, +1d4 bles\u2026", "1d20 adv"],
      ["1d20+5 no dis adv", "no dis adv", "1d20+5"],
    ] as const) {
      assert.deepEqual(typedRolls(text), { ok: false, error: `Not understood: ${from}` }, text);
      assert.deepEqual(readingOf(text), typedRolls(text), text);
      assert.equal(said(frozenRolls(text)), before, `${text}, before`);
    }
  });
});

test("the name stays as it was typed, and a damage keeps its type", () => {
  const label = (text: string) => {
    const typed = typedRolls(text);
    return typed.ok ? typed.rolls.map(({ label, type }) => [label, ...(type ? [type] : [])].join(", ")).join(" | ") : typed.error;
  };
  for (const [text, name] of [
    ["1d20+9 Stealth [+5 DEX] [+4 PB]", "Stealth [+5 DEX] [+4 PB]"],
    ["1d20 no adv +3 Stealth", "no adv +3 Stealth"],
    ["1d20+5 longsword, -2 cover", "longsword, -2 cover"],
    ["2d6 [+4 STR, +2 rage] slashing", "[+4 STR, +2 rage] slashing, slashing"],
    ["2d6+4 slashing [plus 4 STR]", "slashing [plus 4 STR], slashing"],
    ['1d20 "Keep the Best" [+3 DEX]', '"Keep the Best" [+3 DEX]'],
  ] as const) assert.equal(label(text), name, text);
});

describe("what the reader had right stays as it was", () => {
  test("a text with no amount in brackets, beside a mode or behind a minus is not read a second time", () => {
    for (const text of ["1d20+5 Stealth", "1d20 + 3 DEX + 2 PB", "2d6 + 3 slashing + 1d4 cold", "1d20+5 vs AC 15", "1d20+5 Stealth - 2 goblins", "1d20+5 save vs 8d6 fire", "4d6 drop lowest", "1d20+5 Dex save (half cover)", "1d20+5 adv"]) assert.equal(corrected(text, String, () => assert.fail(`read: ${text}`)), undefined, text);
  });

  test("numbers that belong to something else", () => {
    keeps(["1d20+5 Insight vs Deception +3", "1d20+4 Athletics vs Goblin +1", "1d6 Ray of Frost, -10 ft speed", "1d8+3 warhammer, push -10 ft", "1d20+5 attack, -2 AC until next turn", "1d20+5 Stealth - 2 goblins", "1d20+5 Insight (vs his Deception +3)", "1d20+5 Perception (vs Stealth +6)", "1d20+5 (DC 8+3+2)", "1d20+5 vs AC 17 (15+2)", "1d20+5 (AC 15-17)", "1d20 (Stealth 15)", "1d20 [Arcana 12]", "1d20+5 (-5/+10)", "1d20+5 | DEX +3 | PB +2", "1d20-1 Athletics -1 STR", "1d20+5 save vs 8d6 fire -2 cover", "1d20+5 save or take 8d6 fire -2 cover", "1d20+5 vs the goblin -2 cover", "1d20+5 DC 15 -2 cover"]);
  });

  test("more that is added, a part of the roll's number, and lists that add to it", () => {
    keeps(["1d20+5 [+5 bless]", "1d20+5 [+1d4 bless]", "1d20+4 DEX [+4 PB]", "1d20+6 DEX [+4 PB]", "1d20+2 [+6 CHA]", "1d20+4 [+4 DEX on top]", "1d20+5 [+2 PB]", "1d20+5 [+3 DEX, +2 PB, +1d4 guidance]", "1d8+3 piercing [+3 DEX, +2d6 sneak attack]", "1d20+2 [+5 DEX, +1d4 bless]", "1d20 [+5 INT] + 5", "1d20 [+3 INT] + 3", "1d20 [+5 DEX] (+1d4 bless)", "1d20+5 (+4 bless) + 1d4", "1d8+3 slashing [+1d6 fire]", "1d8+3 slashing [+5 fire]", "2d6 [+2 fire, +3 cold]", "1d8 [+1d6 fire, +1d4 cold]"]);
  });

  test("notes, a magic item's bonus and dice that are a damage", () => {
    keeps(["1d20+5 (+4 bless)", "1d20 (+5 bless)", "1d20+5 (+3 DEX, +2 PB)", "1d20+5 (+5)", "1d20+5 to hit (+2d6 sneak attack)", "1d20+5 to hit (adv, +2d6 sneak attack)", "1d20+7 longbow (+1d8)", "1d20+7 longbow (+1d8 hex)", "1d20+5 (adv, +1d6 fire)", "1d20+5 (adv, +5 DEX)", "1d20+5 (adv, +3 DEX)", "1d20+5 Longsword (1d8+3 slashing)", "1d20 [+1 longsword]", "1d20 Longsword (+1)", "1d20 Longsword [+2]", "1d20+5 (adv, +1 longsword)", "1d20+7 longbow (adv, +1d4)", "1d20 longbow (adv, +1d4)", "1d20+5+1d4 (adv, +1d4 bless)", "1d20+5+1d4 (+1d4)", "1d20+7 adv +1 longsword", "1d20 longsword adv +1", "1d20+5 adv +2 to hit", "1d20+5 Stealth (adv) +2", "1d8+3 longsword (+5 to hit)"]);
  });

  test("a mode with its number, and the dice behind it", () => {
    keeps(["1d20 adv +3 Stealth", "1d20 adv +2+1d4: Stealth", "adv +5+1d4", "adv - 1d20+5", "dis - 1 d 20", "1d20<-1 Dex save", "1d20+5+1d4 (adv), +2, +2", "1d20 adv +1 d 20", "no adv +3", "1d20 Stealth adv +3 dice", "1d20 Stealth adv +3 fire"]);
  });
});
