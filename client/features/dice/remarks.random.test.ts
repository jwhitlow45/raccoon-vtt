import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { typedRolls, typedText } from "./logic.ts";

/*
 * A number in brackets adds nothing where it only says where the roll's own
 * one comes from, and everywhere else it reads as if no rule about brackets
 * stood. Taken for such a remark by mistake, a bonus is lost and the total
 * still looks right. So texts are put together at random out of dice,
 * numbers, words, DCs and brackets. The test knows each of its pieces, and
 * says from those alone which brackets may be a remark: the ones right
 * behind dice and what is added to them, with at most the damage type
 * between, that repeat the last number of that sum or all of it.
 */

type Note = { sign: "" | "+" | "-"; gap: "" | " "; n: number; word: string };
type Piece =
  | { is: "dice" | "type" | "word" | "number"; text: string }
  | { is: "amount"; text: string; n: number }
  | { is: "brackets"; text: string; inside: string; notes: Note[]; lead: string };

const TYPES = ["fire", "cold", "slashing"] as const;
const ADDS = ["plus", "minus", "add"] as const;
/** Few numbers, so that those in brackets often repeat one, of the roll or of a name. */
const amountOf = fc.integer({ min: 1, max: 5 });
const signOf = fc.constantFrom("+", "+", "-");
const gapOf = fc.constantFrom("", " ");

const dice = fc.constantFrom("1d20", "1d20", "2d6", "1d8", "d10", "4d6kh3").map((text): Piece => ({ is: "dice", text }));
const amount = fc.record({ sign: signOf, gap: gapOf, n: amountOf }).map(({ sign, gap, n }): Piece => ({ is: "amount", text: `${sign}${gap}${n}`, n: sign === "+" ? n : -n }));
const type = fc.constantFrom(...TYPES).map((text): Piece => ({ is: "type", text }));
const word = fc.constantFrom("longsword", "DEX", "Stealth", "vs DC", "AC", "save vs", "or", "damage", "to hit", "bless", "and", ",", "adv", ...ADDS).map((text): Piece => ({ is: "word", text }));
const number = amountOf.map((n): Piece => ({ is: "number", text: `${n}` }));
const note = fc.record({ sign: fc.constantFrom("+", "+", "+", "-", ""), gap: gapOf, n: amountOf, word: fc.constantFrom("DEX", "Arcana", "bonus", "of the 2nd", "1d4", "fire", "") }) as fc.Arbitrary<Note>;
const frame = fc.record({ pair: fc.constantFrom("[]", "()", "{}", "<>"), lead: fc.constantFrom("", "", "", "", "bonus", ...ADDS) });
const inBrackets = ({ pair, lead }: { pair: string; lead: string }, notes: Note[]): Piece => {
  const inside = [lead, ...notes.map(({ sign, gap, n, word }) => `${sign}${sign && gap}${n}${word && ` ${word}`}`)].filter(Boolean).join(" ");
  return { is: "brackets", text: `${pair[0]}${inside}${pair[1]}`, inside, notes, lead };
};
const brackets = fc.tuple(frame, fc.array(note, { minLength: 1, maxLength: 3 })).map(([one, notes]) => inBrackets(one, notes));
const total = (numbers: readonly number[]) => numbers.reduce((sum, n) => sum + n, 0);
/** Brackets that say the last number of a sum, or all of it, once more. */
const repeating = (own: readonly number[]) =>
  fc.tuple(frame, note, fc.boolean()).map(([one, note, all]) => {
    const n = all && total(own) !== 0 ? total(own) : own.at(-1)!;
    return inBrackets(one, [{ ...note, sign: n < 0 ? "-" : "+", n: Math.abs(n) }]);
  });
const sum = fc.tuple(dice, fc.array(amount, { minLength: 1, maxLength: 2 }), fc.option(type)).map(([a, b, c]) => [a, ...b, ...(c ? [c] : [])]);
const behind = (all: readonly Piece[]) => fc.oneof(repeating(all.flatMap((piece) => (piece.is === "amount" ? [piece.n] : []))), brackets);
/** A sum with brackets behind it, at times with one more piece between. */
const sumWithBrackets = sum.chain((all) => fc.tuple(fc.option(fc.oneof(word, number, brackets), { freq: 1 }), behind(all)).map(([one, last]) => [...all, ...(one ? [one] : []), last]));
const others = fc.oneof(dice, amount, type, word, number, brackets).map((piece) => [piece]);
const pieces = fc.tuple(sumWithBrackets, fc.array(fc.oneof(others, others, others, sumWithBrackets), { maxLength: 6 })).map(([first, more]) => [first, ...more].flat());

/** Whether the brackets at `at` may be a remark, by the pieces alone. */
function mayExplain(all: readonly Piece[], at: number): boolean {
  const it = all[at]!;
  if (it.is !== "brackets") return false;
  let before = at - 1;
  if (all[before]?.is === "type") before -= 1;
  const own: number[] = [];
  for (let piece = all[before]; piece?.is === "amount"; piece = all[(before -= 1)]) own.unshift(piece.n);
  if (own.length === 0 || all[before]?.is !== "dice") return false;
  const signed = it.notes.filter((note) => note.sign !== "").map((note) => (note.sign === "+" ? note.n : -note.n));
  // "[3 DEX + 2 PB]" starts with a number that has no sign and still is one.
  if (it.lead === "" && it.notes[0]!.sign === "") return false;
  if ((ADDS as readonly string[]).includes(it.lead) || it.notes.some((note) => note.word === "fire" || note.word === "1d4")) return false;
  return signed.length > 0 && ((signed.length === 1 && signed[0] === own.at(-1)) || total(signed) === total(own));
}

/** The pieces as one text. Only an amount and brackets may stand with no space before them. */
const texts = fc.tuple(pieces, fc.array(fc.boolean(), { minLength: 40, maxLength: 40 })).map(([all, tight]) => ({
  all,
  text: all.map((piece, i) => `${i === 0 || (tight[i % 40] && (piece.is === "amount" || piece.is === "brackets")) ? "" : " "}${piece.text}`).join(""),
}));

test("brackets are taken for a remark only right behind a sum that they repeat", () => {
  let taken = 0;
  fc.assert(
    fc.property(texts, ({ all, text }) => {
      const read = typedText(text);
      const may = all.flatMap((piece, at) => (piece.is === "brackets" && mayExplain(all, at) ? [piece.inside] : []));
      for (const [run] of read.text.matchAll(/([\ua100-\ua1ff])\1*/g)) {
        const at = may.indexOf(read.shown(run));
        assert.notEqual(at, -1, `${text}: "${read.shown(run)}" is no remark`);
        may.splice(at, 1);
        taken++;
      }
    }),
    { numRuns: 5_000 },
  );
  assert.ok(taken > 100, `${taken} remarks among the texts`);
});

test("such a remark right behind the roll's own sum adds nothing, whatever the brackets", () => {
  fc.assert(
    fc.property(sum.chain((all) => behind(all).map((last) => [...all, last])), (all) => {
      const last = all.at(-1)!;
      fc.pre(last.is === "brackets" && last.notes.some((one) => one.word !== "") && mayExplain(all, all.length - 1));
      const roll = all.slice(0, -1).map((piece) => piece.text).join(" ");
      const [plain, noted] = [typedRolls(roll), typedRolls(`${roll} ${last.text}`)];
      assert.ok(plain.ok && noted.ok, `${roll} ${last.text}`);
      // Behind parentheses at the end a type is part of a name, whatever they hold.
      const said = (rolls: typeof plain.rolls) => rolls.map((one) => [one.formula, last.text.startsWith("(") ? undefined : one.type]);
      assert.deepEqual(said(noted.rolls), said(plain.rolls), `${roll} ${last.text}`);
    }),
    { numRuns: 1_000 },
  );
});
