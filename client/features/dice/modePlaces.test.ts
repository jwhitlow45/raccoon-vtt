import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readingOf, TYPED_CHARS, typedRolls } from "./logic.ts";
import { addTypedDie, modesAhead, modesApart } from "./modePlaces.ts";

/** What the line under the field says of a text, without its range. */
function read(text: string): string {
  const reading = readingOf(text)!;
  return reading.ok ? reading.text.slice(0, -reading.range.length) : reading.error;
}
const same = (cases: readonly (readonly [text: string, reading: string])[]) => {
  for (const [text, reading] of cases) assert.equal(read(text), reading, text);
};
const OTHER = "Try 1d20+5 or 2d6+3 fire.";

describe("a mode counts wherever it stands", () => {
  test("in front of the dice, as if it stood behind them", () => {
    same([
      ["adv 1d20+5", "1d20+5 with Advantage"],
      ["adv d20+7 to hit", "1d20+7 with Advantage, to hit"],
      ["dis: 1d20+3", "1d20+3 with Disadvantage"],
      ["with adv 1d20+5 Stealth", "1d20+5 with Advantage, Stealth"],
      ["advantage 1d20", "1d20 with Advantage"],
      ["(DIS) 1d20+5 Lost Mine check", "1d20+5 with Disadvantage, Lost Mine check"],
      ["adv - 1d20+5", "1d20+5 with Advantage"],
      ["dis - 1 d 20", "1d20 with Disadvantage"],
      ["adv. 1d20", "1d20 with Advantage"],
      [" adv1d20+5", "1d20+5 with Advantage"],
      ["disd20", "1d20 with Disadvantage"],
      ["adv 1 d20+5", "1d20+5 with Advantage"],
      ["adv 1d20+5 attack + 1d4 bless", "1d20+5+1d4 with Advantage, attack, bless"],
      ["no adv 1d20+5 Stealth", "1d20+5, no adv Stealth"],
    ]);
  });

  test("a mode in front of the dice and one behind them each keep their own words", () => {
    same([
      ["no adv 1d20+5 dis from fog", "1d20+5 with Disadvantage, no adv from fog"],
      ["adv 1d20 dis canceled", "1d20 with Advantage, dis canceled"],
      ["no dis 1d20+5 adv", "1d20+5 with Advantage, no dis"],
      ["no adv 1d20+5, dis", "1d20+5 with Disadvantage, no adv"],
      ["adv 1d20 dis", "1d20"],
      ["no dis 1d20+5 attack + 1d4 bless, adv", "1d20+5+1d4 with Advantage, no dis attack, bless"],
      [`no adv 1d20 ${"x".repeat(54)}`, "Label: 60 characters at most."],
      ["no adv 2d6+3 fire", "2d6+3, no adv fire"],
      ["no adv 2d6 fire + 1d8 cold", "2d6 Fire + 1d8 Cold"],
      ["adv 2d6 fire + 1d8 cold", "Adv or Dis needs one d20."],
    ]);
    const modes = (text: string) => {
      const rolls = typedRolls(text);
      assert.ok(rolls.ok, text);
      return rolls.rolls.flatMap((roll) => roll.sources ?? []);
    };
    for (const front of ["adv", "dis", "(adv)", "no adv", "(no dis)", "without any adv", "adv, no dis", "adv/dis"]) for (const mark of [" ", ": ", ", "]) for (const behind of ["", " dis from fog", " dis canceled", " adv", " no adv", ", dis", " and dis canceled", " Restrained's dis cancel", " canceled", " doesn't apply", " (can't see but adv)", " Stealth, no dis"]) {
      assert.deepEqual(modes(`${front}${mark}1d20+5${behind}`), [...modes(`1d20+5 ${front}`), ...modes(`1d20+5${behind}`)], `${front}${mark}1d20+5${behind}`);
    }
  });

  test("stuck to the dice or behind one mark", () => {
    same([
      ["1d20adv+5", "1d20+5 with Advantage"],
      ["1d20adv+1", "1d20+1 with Advantage"],
      ["1d20 adv +1 (cover)", "1d20+1 with Advantage, (cover)"],
      ["1d20+5adv", "1d20+5 with Advantage"],
      ["d20dis", "1d20 with Disadvantage"],
      ["1d20+5(dis) Stealth", "1d20+5 with Disadvantage, Stealth"],
      ["1d20+5, dis", "1d20+5 with Disadvantage"],
      ["1d20+5/adv", "1d20+5 with Advantage"],
      ["1d20+5 - dis", "1d20+5 with Disadvantage"],
      ["1d20 + adv + 5", "1d20+5 with Advantage"],
      ["1d20+5: adv Stealth", "1d20+5 with Advantage, Stealth"],
    ]);
  });

  test("a number right behind it is the bonus of dice that have none yet, and else an item's", () => {
    same([
      ["1d20adv+3 Stealth", "1d20+3 with Advantage, Stealth"],
      ["1d20 adv +3 Stealth", "1d20+3 with Advantage, Stealth"],
      ["1d20(adv)+3 Stealth", "1d20+3 with Advantage, Stealth"],
      ["1d20, adv +3 Stealth", "1d20+3 with Advantage, Stealth"],
      ["1d20 , adv +3 Stealth", "1d20+3 with Advantage, Stealth"],
      ["1d20 | adv +3", "1d20+3 with Advantage"],
      ["1d20 / adv +3", "1d20+3 with Advantage"],
      ["1d20 adv, dis +1 Dex save", "1d20+1, Dex save"],
      ["1d20 (adv, dis) +3 Stealth", "1d20+3, Stealth"],
      ["1d20 adv; dis, adv +3 Stealth", "1d20+3, Stealth"],
      ["1d20dis+1 Dex save", "1d20+1 with Disadvantage, Dex save"],
      ["1d20adv+1 longsword", "1d20+1 with Advantage, longsword"],
      ["1d20adv-1 Stealth", "1d20-1 with Advantage, Stealth"],
      ["1d20 dis plus 2 to hit", "1d20+2 with Disadvantage, to hit"],
      ["1d20+1d4 adv +1 dagger", "1d20+1d4+1 with Advantage, dagger"],
      ["1d20 adv +3 canceled", "1d20+3 with Advantage, canceled"],
      ["1d20 adv +3 dis", "1d20+3"],
      ["1d20 adv +3 Restrained's dis cancel", "1d20+3, Restrained's cancel"],
      ["1d20 adv +4 Restrained's dis cancel", "1d20+4, Restrained's cancel"],
      ["1d20 adv +3+100d6", "Roll 1 to 100 dice, as 1d20+5."],
      ["1d20 adv +5 Stealth", "1d20+5 with Advantage, Stealth"],
      ["1d20 adv +5 longsword +1", "1d20+5 with Advantage, longsword +1"],
      ["1d20 adv +5 +1 longsword", "1d20+5+1 with Advantage, longsword"],
      ["1d20+7 adv +1 longsword", "1d20+7 with Advantage, +1 longsword"],
      ["1d20+7 adv +1", "1d20+7+1 with Advantage"],
      ["5+1d20 adv +1 longsword", "5+1d20 with Advantage, +1 longsword"],
      ["1d20+7 adv -1 longsword", "1d20+7-1 with Advantage, -1 longsword"],
      ["1d20 adv, +1 longsword", "1d20 with Advantage, +1 longsword"],
      ["1d20 adv from help +1 longsword", "1d20 with Advantage, from help +1 longsword"],
      ["1d20 longsword adv +1", "1d20 with Advantage, longsword +1"],
      ["1d20 no adv +1 longsword", "1d20, no adv +1 longsword"],
      ["1d20 adv +3rd level", "1d20 with Advantage, +3rd level"],
      ["1d20 adv +1d4 bless", "1d20+1d4 with Advantage, bless"],
      ["1 d20 adv +3 Stealth", "1d20+3 with Advantage, Stealth"],
      ["1d20 adv +3, Lost Mine", "1d20+3 with Advantage, Lost Mine"],
      ["1d20 adv +3, +2", "Not understood: +2"],
      ["1d20 no adv +3, Lost Mine", "1d20+3, no adv +3, Lost Mine"],
      ["1d20 adv +99999", "Not understood: +99999"],
      ["1d20adv+3+100d6 +2", "Roll 1 to 100 dice, as 1d20+5."],
      ["1d20 adv +1 d 20", "1d20 with Advantage, +1 d 20"],
      ["1d20 adv + 3 d6 fire", "Two rolls. Roll the d20 first."],
      ["1d20 adv -1d4 bane", "1d20-1d4 with Advantage, bane"],
      ["2d6 adv + 3 fire", "Adv or Dis needs one d20."],
    ]);
    // Glued to the mode or its sign it is one more bonus, and with a space an item's.
    same([
      ["1d20+7 adv+1 longsword", "1d20+7+1 with Advantage, longsword"],
      ["1d20+7 adv +1 longsword", "1d20+7 with Advantage, +1 longsword"],
      ["1d20+7 dis+1 longsword", "1d20+7+1 with Disadvantage, longsword"],
      ["1d20+7 dis +1 longsword", "1d20+7 with Disadvantage, +1 longsword"],
      ["1d20+7 >+1 longsword", "1d20+7+1 with Advantage, longsword"],
      ["1d20+7 > +1 longsword", "1d20+7 with Advantage, +1 longsword"],
      ["1d20+7 <+1 longsword", "1d20+7+1 with Disadvantage, longsword"],
      ["1d20+7 < +1 longsword", "1d20+7 with Disadvantage, +1 longsword"],
      ["1d20+5adv+2 to hit", "1d20+5+2 with Advantage, to hit"],
      ["1d20+5dis+2 to hit", "1d20+5+2 with Disadvantage, to hit"],
      ["1d20+5 adv+2 to hit", "1d20+5+2 with Advantage, to hit"],
      ["1d20+5 dis+2 to hit", "1d20+5+2 with Disadvantage, to hit"],
      ["1d20+5>+2 to hit", "1d20+5+2 with Advantage, to hit"],
      ["1d20+5<+2 to hit", "1d20+5+2 with Disadvantage, to hit"],
      ["1d20+5 >+2 to hit", "1d20+5+2 with Advantage, to hit"],
      ["1d20+5 > +2 to hit", "1d20+5 with Advantage, +2 to hit"],
      ["1d20+5> +2 to hit", "1d20+5 with Advantage, +2 to hit"],
      ["1d20+5adv +2 to hit", "1d20+5 with Advantage, +2 to hit"],
      ["1d20+5(adv)+2 to hit", "1d20+5+2 with Advantage, to hit"],
      ["1d20+5 (adv) +2 to hit", "1d20+5 with Advantage, +2 to hit"],
      ["1d20+5, adv+2 to hit", "1d20+5+2 with Advantage, to hit"],
      ["1d20+5 adv, dis+2 to hit", "1d20+5+2, to hit"],
      ["1d20+5 adv, dis +2 to hit", "1d20+5, +2 to hit"],
      ["1d20+5adv-2 to hit", "1d20+5-2 with Advantage, to hit"],
      ["1d20+7adv+1 longsword", "1d20+7+1 with Advantage, longsword"],
      ["1d20+7adv+2 longsword +1", "1d20+7+2 with Advantage, longsword +1"],
      ["1d20+5adv+4 +1 longsword", "1d20+5+4+1 with Advantage, longsword"],
      ["1d20+5adv+2 to hit, Lost", "1d20+5+2 with Advantage, to hit, Lost"],
      ["1d20 adv +3 Stealth, Lost", "1d20+3 with Advantage, Stealth, Lost"],
      ["1d20 adv +5 Stealth, Lost", "1d20+5 with Advantage, Stealth, Lost"],
      ["1d20+5 no adv+2 to hit", "1d20+5, no adv+2 to hit"],
      ["1d20+5adv+3rd level", "1d20+5 with Advantage, +3rd level"],
      [">1d20+5 dis+2 to hit", "1d20+5+2, to hit"],
      ["2d6+3 adv+2 fire", "Adv or Dis needs one d20."],
    ]);
    // Too many dice are refused before the room search can show a row.
    assert.equal(typedRolls("1d20adv+3+100d6 +2").ok, false);
    // It rolls what the same number right behind the dice rolls.
    for (const dice of ["1d20", "d20", "1d20+1d4"]) for (const mode of ["adv", " adv ", "(adv)", " with adv", ", adv "]) for (const bonus of ["+0", "+1", "+2", "+3", " + 3", "+4", "+12", "-1", "-2", " - 4", "\u22122", "-12"]) for (const name of ["", " Stealth", " Dex save", " to hit + 1d4 bless", " save vs 8d6 fire", " longsword +1", " vs AC 15", " (cover)", " \"x\"", " + 5", " x2"]) {
      const bare = typedRolls(`${dice}${bonus}${name}`);
      const text = `${dice}${mode}${bonus}${name}`;
      assert.deepEqual(typedRolls(text), bare.ok ? { ...bare, rolls: bare.rolls.map((roll) => ({ ...roll, sources: [{ kind: "adv", from: "typed" }] })) } : bare, text);
    }
  });

  test("a comma, semicolon or colon stuck to that bonus ends it, and minus in words is one too", () => {
    same([
      ["1d20 / dis +1, Stealth", "1d20+1 with Disadvantage, Stealth"],
      ["1d20 adv +2+1d4: Stealth", "1d20+2+1d4 with Advantage, Stealth"],
      ["1d20 adv +2 + 1d4, Stealth", "1d20+2+1d4 with Advantage, Stealth"],
      ["1d20 adv +5: Stealth", "1d20+5 with Advantage, Stealth"],
      ["1d20 adv +5; Stealth", "1d20+5 with Advantage, Stealth"],
      ["1d20+5adv+2: Stealth", "1d20+5+2 with Advantage, Stealth"],
      ["1d20 adv+1:&", "1d20+1 with Advantage, &"],
      ["1d20 adv minus 1 Stealth", "1d20-1 with Advantage, Stealth"],
      ["1d20 dis minus 2 to hit", "1d20-2 with Disadvantage, to hit"],
      ["1d20 adv minus 1 (cover)", "1d20-1 with Advantage, cover"],
      ["1d20 adv minus 1", "1d20-1 with Advantage"],
      ["1d20+7 adv minus 1 longsword", "Not understood: minus 1 longswo\u2026"],
    ]);
  });

  test("a refused mode behind a mark is part of the name, as it is behind a space", () => {
    same([
      ["adv 1d20+5, no dis", "1d20+5 with Advantage, no dis"],
      ["1d20+5, no adv", "1d20+5, no adv"],
      ["1d20+5; without dis Stealth", "1d20+5, without dis Stealth"],
      ["1d20+5 no dis", "1d20+5, no dis"],
    ]);
  });

  test("alone, or with a number to add, it is said of 1d20", () => {
    same([
      ["adv", "1d20 with Advantage"],
      [" Dis ", "1d20 with Disadvantage"],
      ["advantage", "1d20 with Advantage"],
      ["disadvantage", "1d20 with Disadvantage"],
      ["adv +5", "1d20+5 with Advantage"],
      ["adv+5", "1d20+5 with Advantage"],
      ["dis \u22121", "1d20-1 with Disadvantage"],
      ["dis -1 Stealth", "1d20-1 with Disadvantage, Stealth"],
      ["adv +5+1d4", "1d20+5+1d4 with Advantage"],
      ["dis -1 Dex save", "1d20-1 with Disadvantage, Dex save"],
      ["adv +5 dis round 20", "1d20+5, round 20"],
    ]);
  });

  test("both kinds cancel, wherever each of them stands", () => {
    for (const text of ["adv dis 1d20+5", "adv/dis: 1d20+5", "adv, dis 1d20+5", "adv 1d20+5 dis", "dis 1d20+5adv", "adv 1d20+5, dis", "adv dis +5"]) {
      assert.deepEqual(typedRolls(text), { ok: true, rolls: [{ formula: "1d20+5", sources: text.indexOf("adv") < text.indexOf("dis") ? ["adv", "dis"].map((kind) => ({ kind, from: "typed" })) : ["dis", "adv"].map((kind) => ({ kind, from: "typed" })) }] }, text);
    }
  });

  test("a slip of one is asked about there too", () => {
    same([["advantge 1d20+5", "Did you mean advantage?"], ["1d20+5, disadvantge", "Did you mean disadvantage?"]]);
  });

  test("what the other words of the text ask or refuse still stands", () => {
    same([
      ["1d20adv x3", "One roll at a time, not x3."],
      ["adv 1d20 x3", "One roll at a time, not x3."],
      ["adv 1d20+5 d4 guidance", "Write +5d4 or +5+d4."],
      ["1d20+5, adv 2d6 fire", "Two rolls. Roll the d20 first."],
      ["adv 2d6 fire", "Adv or Dis needs one d20."],
      ["adv +1d4", "Adv or Dis needs one d20."],
      ["adv +15d6", "Adv or Dis needs one d20."],
      ["adv d%", "Adv or Dis needs one d20."],
      ["no adv - 2d20+3", "Adv or Dis needs one d20."],
    ]);
    // The room search shows no row for it, where "2d6 adv" is refused only once it is picked.
    assert.deepEqual(typedRolls("adv 2d6"), { ok: false, error: "Adv or Dis needs one d20." });
  });

  test("names that begin like one, and what could be read in two ways, are refused as before", () => {
    for (const text of ["Disengage", "Adventuring gear", "dis-ease 1d20", "adv's 1d20", "\"adv\" 1d20", "adv Stealth", "adv 5", "adv Stealth 1d20", "adv - 2d6", "no adv - 2d6+3", "no adv - d200", "adv +5 + 1d20", "adv 1d20+5, Stealth", "1d20+5,/ adv", "adv - 1d4 + 1d20", "1d20+5, Stealth", "1d20+5, no adv+1"]) assert.equal(read(text), OTHER, text);
  });

  test("a text that rolled before is not touched", () => {
    for (const text of ["1d20+5 adv", "1d20 adv +5", "1d20+5 , dis", "1d20+5 Stealth, dis", "2d6+3 fire", "4d6, drop lowest", "+5+1d20 adv"]) {
      assert.equal(modesAhead(text), null, text);
      assert.equal(modesApart(text), text, text);
    }
  });

  test("a long run of modes and marks is read at once", () => {
    for (const run of ["adv ", "adv, ", "(adv) ", "no adv ", "adv - ", "adv 1", "with ", "> ", "<a ", "> , ", " ", "\t "]) for (const start of ["", "adv", "no", ">", "1d20 adv"]) for (const end of ["", "1d20", "x", "+3 x"]) {
      const text = start + run.repeat(TYPED_CHARS).slice(0, TYPED_CHARS - start.length - end.length) + end;
      // The best of three, as a busy machine may stop in one of them.
      const took = Math.min(...[1, 2, 3].map(() => {
        const from = performance.now();
        typedRolls(text);
        return performance.now() - from;
      }));
      assert.ok(took < 60, `${Math.round(took)} ms: ${text}`);
    }
  });
});

describe("> is Advantage and < Disadvantage in three places", () => {
  test("first in the text or alone, last in it, and between the formula and a signed number", () => {
    same([
      [">1d20+5", "1d20+5 with Advantage"],
      ["> d20", "1d20 with Advantage"],
      ["> 1d20+5 Stealth", "1d20+5 with Advantage, Stealth"],
      [">", "1d20 with Advantage"],
      [" < ", "1d20 with Disadvantage"],
      ["> +5", "1d20+5 with Advantage"],
      ["< - 1d20", "1d20 with Disadvantage"],
      ["< -1", "1d20-1 with Disadvantage"],
      ["1d20+5>", "1d20+5 with Advantage"],
      ["1d20+5 >", "1d20+5 with Advantage"],
      ["1d20+5, >", "1d20+5 with Advantage"],
      ["1d20+5,>", "1d20+5 with Advantage"],
      ["1d20+5 Stealth!<", "1d20+5 with Disadvantage, Stealth!"],
      ["1d20+5 \"Stealth\">", "1d20+5 with Advantage, \"Stealth\""],
      ["1d20 > ", "1d20 with Advantage"],
      ["1d20+5 < goblin <", "1d20+5 with Disadvantage, < goblin"],
      ["1d20+5 Stealth >", "1d20+5 with Advantage, Stealth"],
      ["1d20+5 Stealth<", "1d20+5 with Disadvantage, Stealth"],
      ["1d20+5 trap 2>", "1d20+5 with Advantage, trap 2"],
      ["1d20+5 \"Lost\" >", "1d20+5 with Advantage, \"Lost\""],
      ["1d20+5 save DC 15 >", "1d20+5 with Advantage, save DC 15"],
      ["1d20+5 attack + 1d4 bless >", "1d20+5+1d4 with Advantage, attack, bless"],
      ["1d20>+5", "1d20+5 with Advantage"],
      ["1d20> +5", "1d20+5 with Advantage"],
      ["1d20>+3 Persuasion", "1d20+3 with Advantage, Persuasion"],
      ["1d20 < +1 Dex save", "1d20+1 with Disadvantage, Dex save"],
      ["1 d20 > - 1", "1d20-1 with Advantage"],
      ["1d20<-1 Dex save", "1d20-1 with Disadvantage, Dex save"],
      ["1d20 > +5 + 1d4 bless", "1d20+5+1d4 with Advantage, bless"],
      ["1d20+7 > +1 longsword", "1d20+7 with Advantage, +1 longsword"],
    ]);
  });

  test("with a word or a sign of the same kind it is one, with the other kind they cancel", () => {
    same([
      ["1d20+5 adv >", "1d20+5 with Advantage"],
      ["> 1d20+5 Stealth >", "1d20+5 with Advantage, Stealth"],
      ["> adv 1d20", "1d20 with Advantage"],
      [">adv 1d20", "1d20 with Advantage"],
      ["< 1d20+5 Stealth >", "1d20+5, Stealth"],
      ["dis 1d20+5 Stealth >", "1d20+5, Stealth"],
      ["1d20 < +5 >", "1d20+5"],
      ["< 1d20+5>", "1d20+5"],
      ["1d20+5 no dis >", "1d20+5 with Advantage, no dis"],
      ["1d20+5 dis canceled >", "1d20+5 with Advantage, dis canceled"],
      ["1d20+5 Stealth, no adv, <", "1d20+5 with Disadvantage, Stealth, no adv"],
    ]);
  });

  test("anywhere else it says what the roll has to beat or is part of the name", () => {
    const names = ["15", "AC 15", "= 15", "the DC", "goblin AC", "Goblin's AC", "his AC", "my DC", "spell save DC", "armor class", "passive 14", "passive Perception 14", "their passive", "(15)", "(goblin AC)", "fifteen", "or = 15", "Goblin", "Stealth", "d20", "+3rd", "+ goblin AC"];
    for (const sign of [">", "<", ">>", "<>", ">=", "=>", "<-", "> <"]) for (const name of names) for (const words of [`${sign} ${name}`, `${sign}${name}`, `Stealth ${sign} ${name}`]) {
      // "<-15" is a signed number.
      if (words.startsWith("<-") && /^<-\d/.test(words)) continue;
      const rolls = typedRolls(`1d20+5 ${words}`);
      assert.ok(!rolls.ok || rolls.rolls.every((roll) => roll.sources?.length === 0), words);
    }
    for (const words of ["> 15", "> goblin AC", "> (15)", "> Goblin", "HP < half", "poison > fire", "Stealth ->", "Stealth =>", "Stealth >>", "> <", "< Stealth >", "<fire> damage", "(>)", ">:(", "\"Stealth >\"", "> +3rd", "Stealth :>", "Stealth > +2 AC"]) assert.equal(read(`1d20+5 ${words}`), `1d20+5, ${words}`, words);
    same([
      ["1d20 > +1d4 bless", "1d20+1d4, >, bless"],
      ["1d20 > +12th level", "1d20, > +12th level"],
      ["1d20+5 > adv", "1d20+5 with Advantage, >"],
      ["> 1d20+5 > goblin AC", "1d20+5 with Advantage, > goblin AC"],
      ["<1d20+5 > goblin AC", "1d20+5 with Disadvantage, > goblin AC"],
      ["1d20+5 > goblin AC <", "1d20+5 with Disadvantage, > goblin AC"],
      // Behind a comma of its own it is no sign of the roll, whatever "HP < 10" compares.
      ["1d20+5 if HP < 10, >", "1d20+5, if HP < 10, >"],
      ["1d20+5 HP > 10 <", "1d20+5 with Disadvantage, HP > 10"],
      ["1d20 vs AC <15 <", "1d20 with Disadvantage, vs AC <15"],
    ]);
    for (const text of ["> 15", ">15", ">= 1d20", ">> 1d20", "<> 1d20", ">= dis 1d20", "> < adv 1d20", "> - > dis", "<-1", "<1d20>", "1d20+5>15", "1d20+5> Stealth", "1d20>+1d4", "> Stealth"]) assert.equal(read(text), OTHER, text);
    for (const text of ["-> 1d20", "1d20+5 -> Stealth", "1d20+5 ->", "1d20 -> +3"]) assert.equal(read(text), "End with dice or a number.", text);
  });

  test("in a face it is part of the name", () => {
    for (const face of [">.<", ">w<", ">,<", ">_<", "> <", ">//<"]) for (const words of [face, `Stealth ${face}`]) assert.equal(read(`1d20+5 ${words}`), `1d20+5, ${words}`, words);
    same([["adv 1d20+5 >.<", "1d20+5 with Advantage, >.<"]]);
  });

  test("a name in angle brackets keeps its number and its brackets", () => {
    same([
      ["1d20+5 <+1 longsword>", "1d20+5, <+1 longsword>"],
      ["1d20 <+1 longsword>", "1d20, <+1 longsword>"],
      ["1d20+5 <+1 longsword> dis", "1d20+5 with Disadvantage, <+1 longsword>"],
      ["1d20 <+5 if HP > 10", "1d20+5 with Disadvantage, if HP > 10"],
      ["1d20 <+5 if HP>10", "1d20+5 with Disadvantage, if HP>10"],
      ["1d20 <+5 if HP> 10", "1d20+5 with Disadvantage, if HP> 10"],
    ]);
  });

  test("behind dice that take no mode it is part of the name, and stuck to them it says so", () => {
    same([["2d6 fire >", "2d6, fire >"], ["2d6 >", "2d6, >"], ["2d6>", "Adv or Dis needs one d20."], ["> 2d6", "Adv or Dis needs one d20."]]);
  });
});

test("a quick die leaves a mode in front and loses none stuck to the dice", () => {
  for (const [text, sides, next] of [
    ["1d20+5 Stealth", 4, "1d20+5+1d4 Stealth"],
    ["adv 1d20+5 Stealth", 4, "adv 1d20+5+1d4 Stealth"],
    ["adv 1d20", 20, "adv 2d20"],
    ["dis 1d20adv", 4, "dis 1d20+1d4 adv"],
    ["adv", 20, "adv 1d20"],
    ["adv", 4, "adv 1d20+1d4"],
    ["dis -1", 20, "dis 1d20-1"],
    ["dis -1", 6, "dis 1d20-1+1d6"],
    ["1d20+5 - dis", 4, "1d20+5+1d4 dis"],
    ["1d20adv", 4, "1d20+1d4 adv"],
    ["1d20+5 > Stealth", 4, "1d20+5+1d4 > Stealth"],
    ["1d20>+5 Stealth", 4, "1d20+1d4 adv+5 Stealth"],
    ["1d20+5>+2 to hit", 4, "1d20+5+1d4 adv+2 to hit"],
    ["1d20+5> ", 4, "1d20+5+1d4 adv"],
    [">", 20, "adv 1d20"],
    ["adv 1 d20+5", 4, "adv 1d20+5+1d4"],
    ["1 d20+5 Stealth", 4, "1d20+5+1d4 Stealth"],
    ["4 d 6", 6, "5d6"],
    ["1d20+5 d4 guidance", 4, "1d20+5+1d4 d4 guidance"],
    ["", 20, "1d20"],
  ] as const) assert.equal(addTypedDie(text, sides), next, text);
});

test("a quick die beside dice that are dropped or kept in words leaves the words with their own dice", () => {
  for (const [text, sides, next] of [
    ["4 d 6 drop lowest", 4, "4d6kh3+1d4"],
    ["4d6 drop lowest", 4, "4d6kh3+1d4"],
    ["2d20 keep highest", 4, "2d20kh1+1d4"],
    ["4d6 drop lowest Strength", 4, "4d6kh3+1d4 Strength"],
    ["4d6 drop lowest + 2", 4, "4d6kh3+2+1d4"],
    // One more of the same dice leaves the words as clear as they were.
    ["4d6 drop lowest", 6, "5d6 drop lowest"],
    ["2d6 fire", 4, "2d6+1d4 fire"],
  ] as const) {
    const added = addTypedDie(text, sides);
    assert.equal(added, next, text);
    assert.ok(typedRolls(added).ok, added);
  }
});
