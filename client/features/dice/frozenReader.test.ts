import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { readingOf as frozenReading, typedRolls as frozenRolls } from "./frozenReader.testing.ts";
import { readingOf, typedRolls } from "./logic.ts";

/*
 * A text without brackets, a mode or a minus beside a word reads as it did
 * before amounts.ts came: the same terms, the same name, the same refusal.
 * So does every plain roll that people type with a name the app knows.
 */
const same = (text: string) => {
  assert.deepEqual(typedRolls(text), frozenRolls(text), text);
  assert.deepEqual(readingOf(text), frozenReading(text), text);
};

const SRD = fileURLToPath(new URL("../../../shared/srd/", import.meta.url));
const OWN = ["Stealth", "Dex save", "Perception check", "Initiative", "to hit", "Arcana", "attack", "Longsword", "Longsword +1", "+2 longsword", "STR save vs poison", "sneak attack", "healing", "fire", "slashing damage", "death save", "concentration", "vs AC 15", "save DC 15", "(fire)", "Fire Bolt (120 ft)", "Longsword (1d8+3 slashing)", "Bite (reach 5 ft)", "Goblin 3", "Guard (2)", "2nd attack", "5th level", "left hand", "w/ shield", "on the goblin", "for 1d4 rounds", "with Bless", "@ goblin", "#2", "no help", "without shield", "Lost Mine", "Cancel", "Eldritch Blast x", "Opportunity Attack!", "Second Wind +1", "+1 to hit", "Wisdom", "Strength 16", "(nonlethal)", "[cover]", "(half cover)", "(+2 cover)", "(DC 13)", "[DC 13]", "(3rd)", "- goblin", "- Stealth"];

test("a plain roll with any name the app knows, a mode or one more part reads as it did", () => {
  const names = new Set(OWN);
  for (const file of globSync("**/*.{ts,json}", { cwd: SRD })) if (!file.includes(".test.")) for (const [, name] of readFileSync(`${SRD}${file}`, "utf8").matchAll(/"?name"?:\s*"([^"]{3,45})"/g)) names.add(name!);
  assert.ok(names.size > 400, `${names.size} names`);
  for (const name of names) for (const dice of ["1d20", "1d20+5", "1d20-1", "1d20 + 7", "2d6", "1d8+3", "8d6", "d20+3", "1d20+5+1d4", "2d20kh1+5", "4d6 drop lowest"]) for (const end of ["", " adv", " dis", " + 1d4 bless", " (adv)", " with advantage", " +2", " - 1d4 bane", " no adv"]) {
    const text = `${dice} ${name}${end}`;
    assert.deepEqual(typedRolls(text), frozenRolls(text), text);
  }
});

const SOURCES = ["DEX", "str", "PB", "prof", "expertise", "Wisdom", "magic", "bless", "pearl", "aura of protection", "Stealth"];
/** The ways to write a number that is added with its name. */
const WRITTEN: readonly ((n: number, name: string) => string)[] = [(n, name) => ` + ${n} ${name}`, (n, name) => ` + ${name} ${n}`, (n, name) => ` +${n} ${name}`, (n, name) => `+${n} ${name}`, (n, name) => ` +${name} ${n}`, (n, name) => `, +${n} ${name}`, (n, name) => ` plus ${n} ${name}`, (n, name) => ` and +${n} ${name}`, (n, name) => ` ${name} +${n}`];

test("a sum spelled out with the name of each number adds up, and reads as it did however it is spaced", () => {
  let sums = 0;
  for (const dice of ["1d20", "2d6"]) for (const numbers of [[3, 2], [5, 4, 2], [3, 2, 1], [4, 3, 3], [5, 5], [10, 10, 1]]) for (const shift of SOURCES.keys()) {
    const names = numbers.map((_, i) => SOURCES[(shift + i * (1 + (shift % 3))) % SOURCES.length]!);
    for (const write of WRITTEN) same(dice + numbers.map((n, i) => write(n, names[i]!)).join(""));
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
    same(text);
    const typed = typedRolls(text);
    assert.equal(typed.ok && typed.rolls[0]!.formula, sum, text);
  }
});

const WORDS = ["Stealth", "DEX", "PB", "to hit", "Dex save", "attack", "check", "longsword", "bless", "cover", "Goblin", "goblins", "sneak attack", "fire", "cold", "slashing damage", "on top", "from", "the", "or", "and", "with", ",", ":", "=", "including", "x", "|", "/", "DC 15", "vs AC 15", "AC 16", "save vs", "vs the goblin", "against Deception", "Goblin 3", "STR 14", "for 1d4 rounds", "vs 8d6", "on the d100 table", "2nd", "ft", "\u{1F3B2}", "Longsword +1", "drop lowest", "keep highest", "heal", "turn"] as const;
const AMOUNT = fc.tuple(fc.constantFrom("+", "+", "+ ", "plus ", "", ", ", ", +", "and ", "- ", "minus "), fc.constantFrom("1", "2", "3", "5", "10", "1d4", "2d6", "d8", "1d20", "1 d 4", "3 + 1d6")).map((parts) => parts.join(""));
const plain = fc.tuple(fc.constantFrom("1d20", "1d20+5", "1d20 + 3", "d20-1", "2d6", "1d8+3", "4d6", "1d20+1d4", "2d20kh1", "1 d20 + 2", ""), fc.array(fc.tuple(fc.constantFrom(" ", " ", " ", "  ", ""), fc.oneof(fc.constantFrom(...WORDS), AMOUNT)), { minLength: 1, maxLength: 7 })).map(([dice, more]) => dice + more.flat().join(""));

test("whatever else is typed without brackets, a mode or a minus reads as it did", () => {
  let rolled = 0;
  fc.assert(
    fc.property(plain, (text) => {
      same(text);
      if (typedRolls(text).ok) rolled++;
    }),
    { numRuns: 20_000 },
  );
  assert.ok(rolled > 4_000, `${rolled} rolled`);
});
