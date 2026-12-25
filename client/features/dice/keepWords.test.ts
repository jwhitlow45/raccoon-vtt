import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readingOf, typedRolls } from "./logic.ts";

/**
 * Words for dice that are dropped or kept, tried in every combination of
 * their pieces. Each text is read a second time here, from its pieces, by
 * rules plain enough to check by eye: the roll keeps those dice, or nothing
 * rolls and any short form the refusal names is the right one.
 */
const KEEP = ["keep", "take", "use", "pick", "choose", "select"];
const DROP = ["drop", "remove", "lose", "ignore", "discard", "exclude", "without"];
const INFLECTED = { k: ["keeps", "keeping", "takes", "taking", "uses", "using", "picks", "choosing"], d: ["drops", "dropping", "removes", "removing", "loses", "losing", "ignores", "ignoring", "discards", "discarding", "excluding", "w/o"] };
const HIGH = ["highest", "best", "high", "higher", "top", "largest", "biggest"];
const LOW = ["lowest", "worst", "low", "lower", "bottom", "smallest"];
const COUNTS: Record<string, number> = { "": 1, "1": 1, "2": 2, "3": 3, one: 1, two: 2, three: 3 };

/** Which of `count` dice are kept: "highest 3". */
type Kept = string;
const kept = (count: number, verb: "k" | "d", side: "h" | "l", n: number): Kept => (verb === "k" ? `${side === "h" ? "highest" : "lowest"} ${n}` : `${side === "h" ? "lowest" : "highest"} ${count - n}`);
const keptBy = (formula: string): Kept | null => {
  const [, count, verb, side, n] = /^(\d+)d\d+([kd])([hl])(\d+)/.exec(formula) ?? [];
  return verb ? kept(Number(count), verb as "k" | "d", side as "h" | "l", Number(n)) : null;
};
const inRange = (count: number, want: Kept) => Number(want.split(" ")[1]) >= 1 && Number(want.split(" ")[1]) <= count;

/** Checks one text against what its pieces say, or null where they do not say it. Returns whether it rolled. */
function check(text: string, count: number, want: Kept | null, rest = ""): boolean {
  const typed = typedRolls(text);
  if (typed.ok) {
    assert.equal(typed.rolls.length, 1, text);
    const { formula } = typed.rolls[0]!;
    assert.ok(want !== null && keptBy(formula) === want, `${text} rolls ${formula}, not the ${want}`);
    assert.equal(formula.replace(/^\d+d\d+k[hl]\d+/, ""), rest, `${text} keeps what is added`);
    return true;
  }
  const named = [...typed.error.matchAll(/\d+d\d+[kd][hl]\d+/g)].map(([form]) => form);
  if (named.length === 1) assert.equal(keptBy(named[0]!), want, `${text}: ${typed.error}`);
  if (named.length === 2) {
    assert.match(typed.error, /^Keep: \d+d\d+k[hl]\d+\. Drop: \d+d\d+d[hl]\d+\.$/, text);
    assert.ok(named.every((form) => form.startsWith(`${count}d`) && inRange(count, keptBy(form)!)), `${text}: ${typed.error}`);
  }
  return false;
}

/** Every way to say it with its verb, article, number and word for dice. */
function* said(verbs: readonly (readonly [string, "k" | "d" | null])[]) {
  for (const [verb, kind] of verbs) {
    for (const the of ["", "the "]) {
      for (const [before, after] of [...Object.keys(COUNTS).map((n) => [n, ""]), ...Object.keys(COUNTS).slice(1).map((n) => ["", n])] as [string, string][]) {
        for (const side of [...HIGH, ...LOW]) {
          for (const dice of ["", " dice", " die", " one"]) {
            // "highest 3 one" has two numbers.
            if (dice === " one" && after !== "") continue;
            yield { kind, side, n: COUNTS[before || after]!, counted: before + after !== "", words: `${verb}${verb && " "}${the}${before}${before && " "}${side}${after && " "}${after}${dice}` };
          }
        }
      }
    }
  }
}
const STEMS = [["", null], ...KEEP.map((verb) => [verb, "k"] as const), ...DROP.map((verb) => [verb, "d"] as const)] as const;
/** What the words mean: a side with no verb is kept where it is the high one, and may be either where it is the low one. */
const meant = (count: number, w: { kind: "k" | "d" | null; side: string; n: number }): Kept | null => (w.kind === null && LOW.includes(w.side) ? null : kept(count, w.kind ?? "k", HIGH.includes(w.side) ? "h" : "l", w.n));

describe("dice dropped or kept in words", () => {
  test("every way to say it keeps the right dice or rolls nothing, and with a verb it is read", () => {
    let read = 0;
    for (const w of said(STEMS)) {
      for (const [open, close] of [[" ", ""], [", ", ""], [" (", ")"], [" and ", ""], [" Strength, ", ""], [" - ", ""]] as const) {
        const text = `4d6${open}${w.words}${close}`;
        const rolled = check(text, 4, meant(4, w));
        if (rolled) read++;
        if (w.kind !== null) assert.ok(rolled, `${text} is read`);
        else if (HIGH.includes(w.side) && open !== " - " && !(open === " and " && /^(?:the )?\d/.test(w.words)) && (w.counted || w.side === "highest" || w.side === "best")) assert.ok(rolled, `${text} is read`);
      }
    }
    assert.ok(read > 40_000, `${read} were read`);
    for (const [kind, verbs] of Object.entries(INFLECTED)) for (const w of said(verbs.map((verb) => [verb, kind as "k" | "d"]))) assert.ok(check(`4D6 ${w.words}`, 4, meant(4, w)), w.words);
  });

  test("every spacing of the short forms reads as the form, or rolls nothing", () => {
    for (const [short, kind, side] of [["kh", "k", "h"], ["kl", "k", "l"], ["dh", "d", "h"], ["dl", "d", "l"], ["k", "k", "h"], ["d", "d", "l"]] as const) {
      for (const [open, close] of [["", ""], [" ", ""], ["  ", ""], [", ", ""], [" (", ")"], [" ( ", " )"], [" STR, ", ""]] as const) {
        for (const gap of ["", " ", "  "]) {
          for (const [n, many] of Object.entries(COUNTS)) {
            // "khone" is a word.
            if (gap === "" && /\p{L}/u.test(n)) continue;
            for (const typed of [`4d6${open}${short}${gap}${n}${close}`, `4D6${open}${short.toUpperCase()}${gap}${n}${close}`]) {
              const rolled = check(typed, 4, kept(4, kind, side, many));
              // "4d6 d2" may be another die, and a letter alone after a name is part of it.
              if (!(short === "d" && gap === "" && n !== "" && open !== "" && (many > 1 || /STR/.test(open))) && !(short.length === 1 && n === "" && /STR/.test(open))) assert.ok(rolled, `${typed} is read`);
            }
          }
        }
      }
    }
  });

  test("other dice, a name, a type or an amount beside the words change nothing about them", () => {
    const spoken = [...said([["", null], ["keep", "k"], ["drop", "d"], ["without", "d"]])];
    for (const w of spoken) {
      for (const [dice, count] of [["2d20", 2], ["10d10", 10], ["3d%", 3]] as const) {
        const want = meant(count, w);
        const rolled = check(`${dice} ${w.words}`, count, want);
        if (w.kind !== null && inRange(count, want!)) assert.ok(rolled, `${dice} ${w.words}`);
      }
      const want = meant(4, w);
      // The words after them stay the name, and amounts are added or refuse the roll, before them and after.
      for (const tail of [" Strength", ", Strength", " for Strength", " fire", " fire damage", " (the hard way)"]) {
        const text = `4d6 ${w.words}${tail}`;
        // "best Strength" is a name.
        if (w.kind === null && /^(?:the )?(?:best|high|higher|top|worst|low|lower|bottom)$/.test(w.words) && tail === " Strength") continue;
        if (check(text, 4, want)) {
          const typed = typedRolls(text);
          assert.equal(typed.ok && typed.rolls[0]!.label, tail.replace(/^[,\s]+/, ""), text);
          assert.equal(typed.ok && typed.rolls[0]!.type, tail.startsWith(" fire") ? "fire" : undefined, text);
        }
      }
      for (const [join, sum] of [[" + 3", "+3"], [" plus 3", "+3"], [" - 2", "-2"], [" minus 2", "-2"], [" + 1d4", "+1d4"], [", and add 3", null], [" and add three", null], [" add 1d4", null], ["; subtract 2", null], [" less 2", null], [", less two", null], [", plus three", null], [" and add a d4", null]] as const) {
        check(`4d6 ${w.words}${join}`, 4, sum === null ? null : want, sum ?? "");
        const before = typedRolls(`4d6${join} ${w.words}`);
        // Between the two, "add 3 highest" or "+ 1d4 drop lowest" does not say what the number or the words go with.
        if (before.ok) assert.ok(sum !== null && sum !== "+1d4" && keptBy(before.rolls[0]!.formula) === want && before.rolls[0]!.formula.endsWith(sum), `4d6${join} ${w.words} rolls ${before.rolls[0]!.formula}`);
      }
      // Two sets of dice, or a short form that says something else, leave it open.
      for (const dice of ["4d6+1d4", "2d6+4d6", "4d6 plus 2d6"]) assert.equal(typedRolls(`${dice} ${w.words}`).ok, false, `${dice} ${w.words}`);
      for (const form of ["kh3", "dl2", "kl1"]) if (check(`4d6${form} ${w.words}`, 4, want)) assert.equal(want, keptBy(`4d6${form}`), `4d6${form} ${w.words}`);
      // One die drops none: its words are a name, or ask for a second die.
      for (const dice of ["1d20", "d6"]) {
        const one = typedRolls(`${dice} ${w.words}`);
        if (one.ok) assert.ok(w.kind === null, `${dice} ${w.words}`);
        else if (/^Write/.test(one.error)) assert.equal(one.error, `Write 2d${dice.split("d")[1]}${w.kind}${HIGH.includes(w.side) ? "h" : "l"}1.`, `${dice} ${w.words}`);
      }
    }
  });

  test("any run of such words after dice rolls them as they say or not at all, never all of them", () => {
    let seed = 5;
    const pick = <T,>(from: readonly T[]): T => {
      seed = (seed * 48271) % 2147483647;
      return from[seed % from.length]!;
    };
    const words = [...KEEP, ...DROP, ...HIGH, ...LOW, ...HIGH, ...LOW, "the", "the", "only", "just", "my", "of", "and", "or", "then", "but", "with", "not", "minus", "except", "dice", "die", "one", "roll", "dropped", "kept", "counts", "2", "3", "two", "three", "half", "all", "kh", "dl", "kl2", "k3", ",", ";", "(", ")", "-", "+", "\u2013"];
    let [rolled, refused] = [0, 0];
    for (let i = 0; i < 40_000; i++) {
      const run = Array.from({ length: 1 + (i % 6) }, () => pick(words));
      const text = `4d6 ${run.join(" ")}`;
      const typed = typedRolls(text);
      if (!typed.ok) {
        refused++;
        continue;
      }
      rolled++;
      const { formula, label = "" } = typed.rolls[0]!;
      const about = (all: readonly string[]) => all.some((word) => HIGH.includes(word) || LOW.includes(word) || /^(?:k[hl]?|d[hl])\d?$/.test(word));
      if (about(run)) assert.notEqual(keptBy(formula), null, `${text} rolls ${formula}`);
      if (keptBy(formula) !== null) assert.ok(!about(label.split(" ")) && !/\b(?:\d|two|three|half)\b/.test(label), `${text} rolls ${formula} as "${label}"`);
    }
    assert.ok(rolled > 1000 && refused > 1000, `${rolled} rolled, ${refused} refused`);
  });

  test("what stands around the words decides whether they are read, one example for each rule", () => {
    const either = "Keep: 4d6kh3. Drop: 4d6dl1.";
    for (const [words, reads] of [
      ["drop-lowest", "4d6kh3"],
      ["keep highest only", "4d6kh1 only"],
      ["drop lowest for each stat", "4d6kh3 for each stat"],
      ["keep highest, 3 goblins", "4d6kh1 3 goblins"],
      ["(best) Strength", "4d6kh1 Strength"],
      ["drop lowest-5", "4d6kh3-5"],
      ["drop lowest-2", either],
      ["drop lowest + 3 dice", either],
      ["drop lowest 2d6", either],
      ["(drop lowest", either],
      ["(d1", either],
      ["h3", either],
      ["higher", either],
      ["stats best 3", either],
      ["highest 3 dropped", either],
      ["keep highest half Strength", either],
      ["keep highest 3dice", either],
      ["keep highest x2", either],
      ["keep 3 Strength", either],
      ["the rogue takes the lowest card", either],
      ["Fog (K)", either],
      ["fire + 1d8 cold drop lowest", either],
      ["fire; d + 2 cold", "Not understood: ; d + 2 cold"],
      ["stats - 2 dropped", "Not understood: - 2 dropped"],
    ] as const) {
      const typed = typedRolls(`4d6 ${words}`);
      assert.equal(typed.ok ? typed.rolls.map((roll) => [roll.formula, roll.label].filter(Boolean).join(" ")).join(" | ") : typed.error, reads, words);
    }
  });

  test("names stay names, quoted ones whatever words they hold", () => {
    for (const name of [
      "keep watch", "castle keep", "best friend", "worst case", "high ground", "drop prone", "low blow", "lower level", "top shelf", "bottom line", "take cover", "use rope", "lose 5 HP", "ignore armor", "remove curse", "aim high", "Rock Bottom", "Keep on the Borderlands", "drop 10 feet",
      "high-backed chair", "top-down", "K7QH", "H Street", "Room H2", "vitamin D", "one-on-one", "Stealth - two goblins", "to the highest bidder", "second best", "pick lock", "choose wisely", "D. Smith", "K. Smith", "d'oh", "D-Day", "without armor", "adding insult", "plus-size", "less armor",
      '"Keep the Best for Last"', "\u201cDrop the lowest\u201d", "'Lose 3 or add 4'", "\u2018Highest 3\u2019", '"4d6 best 3" stats', 'Bree\'s "Lowest + 2" trick',
    ]) assert.deepEqual(typedRolls(`2d6 ${name}`), { ok: true, rolls: [{ formula: "2d6", sources: [], label: name }] }, name);
    for (const name of ["highest bidder", "DH", "keep high ground", "take the best shot", "lowest"]) assert.deepEqual(typedRolls(`1d20+5 ${name}`), { ok: true, rolls: [{ formula: "1d20+5", sources: [], label: name }] }, name);
    const typeOf = (text: string) => { const typed = typedRolls(text); return typed.ok && typed.rolls[0]!.type; };
    assert.deepEqual([typeOf('2d6 "fire"'), typeOf('2d6 "fire" + 1d8 cold')], ["fire", "fire"], "a damage type alone in quotes stays one");
    // Letters of this script stand in for quoted names while a text is read, so it keeps its own.
    assert.deepEqual(typedRolls('2d6 \ua000 "Bree"'), { ok: true, rolls: [{ formula: "2d6", sources: [], label: '\ua000 "Bree"' }] });
    const two = typedRolls('4d6 fire "Keep 3" + 1d8 cold "less 2"');
    assert.deepEqual(two.ok && two.rolls.map((r) => [r.formula, r.label]), [["4d6", 'Fire and Cold damage ("Keep 3", "less 2"), Fire'], ["1d8", 'Fire and Cold damage ("Keep 3", "less 2"), Cold']]);
    assert.equal(typedRolls('4d6 "Stats" drop lowest').ok && readingOf('4d6 "Stats" drop lowest')?.ok && (readingOf('4d6 "Stats" drop lowest') as { text: string }).text, '4d6kh3, "Stats": 3 to 18');
  });

  test("a refusal names the forms for the dice typed, in the one line under the field", () => {
    for (const [text, error] of [
      ["4d6 keep 3", "Keep: 4d6kh3. Drop: 4d6dl1."],
      ["2d20 lower", "Keep: 2d20kl1. Drop: 2d20dl1."],
      ["4d6 worst two", "Keep: 4d6kl2. Drop: 4d6dl2."],
      ["1d8+4d6 drop lowest", "Keep: 4d6kh3. Drop: 4d6dl1."],
      ["100d100 drop the lowest and the highest 50", "Keep with kh99, drop with dl1."],
      ["4d6 toss the worst", "Keep: 4d6kl1. Drop: 4d6dl1."],
      ["4d6 sum of best", "Keep: 4d6kh3. Drop: 4d6dl1."],
      ["4d6 gimme 3 best", "Keep: 4d6kh3. Drop: 4d6dl1."],
      ["1d20 keep highest", "Write 2d20kh1."],
      ["d20 drop lowest", "Write 2d20dl1."],
      ["4d6 drop lowest 4", "Keep 1 to all of the dice."],
      ["4d6 drop the lowest, and add 3", "Not understood: add 3"],
    ] as const) assert.deepEqual(typedRolls(text), { ok: false, error }, text);
  });
});
