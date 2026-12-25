import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { AREA_SPELLS } from "#shared/srd/area-spells.ts";
import { loadMonsters } from "#shared/srd/monsters.ts";
import { SAVE_SPELLS } from "#shared/srd/save-spells.ts";
import { readingOf, typedRolls as readTyped } from "./logic.ts";

/**
 * Every text of these tests is read through here: a short form in a refusal
 * names as many dice as the text holds. Only one d20 is told of two, as
 * keeping one is Advantage.
 */
function typedRolls(text: string): ReturnType<typeof readTyped> {
  const read = readTyped(text);
  if (read.ok) return read;
  for (const [, count, sides] of read.error.matchAll(/(\d+)d(\d+|%)[kd][hl]\d/g)) {
    const typed = [...text.matchAll(/(?<![\p{L}\p{N}])(\d*)\s*d\s*(\d+|%)/giu)].filter((dice) => dice[2] === sides).map((dice) => Number(dice[1] || 1));
    const all = typed.reduce((sum, n) => sum + n, 0);
    assert.ok(typed.includes(Number(count)) || all === Number(count) || (sides === "20" && all === 1 && read.error.startsWith("Write 2d20")), `${text}: ${read.error}`);
  }
  return read;
}

/**
 * Words for dice that are dropped or kept, tried in every combination of
 * their pieces. Each text is read a second time here, from its pieces, by
 * rules plain enough to check by eye: the roll keeps those dice, or nothing
 * rolls and any short form the refusal names is the right one.
 */
const KEEP = ["keep", "take", "use", "pick", "choose", "select"];
const DROP = ["drop", "remove", "lose", "ignore", "discard", "exclude", "without"];
const INFLECTED = { k: ["keeps", "keeping", "takes", "taking", "uses", "using", "picks", "choosing"], d: ["drops", "dropping", "removes", "removing", "loses", "losing", "ignores", "ignoring", "discards", "discarding", "excluding", "w/o"] };
const HIGH = ["highest", "best", "high", "higher", "better", "top", "largest", "biggest", "greater", "larger", "bigger", "max", "maximum", "greatest"];
const LOW = ["lowest", "worst", "low", "lower", "worse", "bottom", "smallest", "smaller", "min", "minimum"];
/** These mean dice only behind a verb or before "one" or "dice": "potion of healing (greater)". */
const SIZES = ["greater", "larger", "bigger", "smaller", "max", "maximum", "min", "minimum"];
const COUNTS: Record<string, number> = { "": 1, "1": 1, "2": 2, "3": 3, one: 1, two: 2, three: 3 };

/** Which of `count` dice are kept: "highest 3". */
type Kept = string;
const kept = (count: number, verb: "k" | "d", side: "h" | "l", n: number): Kept => (verb === "k" ? `${side === "h" ? "highest" : "lowest"} ${n}` : `${side === "h" ? "lowest" : "highest"} ${count - n}`);
const keptBy = (formula: string): Kept | null => {
  const [, count, verb, side, n] = /^(\d+)d\d+([kd])([hl])(\d+)/.exec(formula) ?? [];
  return verb ? kept(Number(count), verb as "k" | "d", side as "h" | "l", Number(n)) : null;
};
const inRange = (count: number, want: Kept) => Number(want.split(" ")[1]) >= 1 && Number(want.split(" ")[1]) <= count;

/** Checks one text against what its pieces say, or null where they do not say it. Returns whether it rolled. A refusal that names forms names ones that keep as many as \`stated\`, one of them each where "lowest" has no verb. */
function check(text: string, count: number, want: Kept | null, rest = "", stated: readonly Kept[] = want === null ? [] : [want, want]): boolean {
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
    if (stated.length === 2 && stated.every((kept) => inRange(count, kept) && !kept.endsWith(` ${count}`))) assert.deepEqual(named.map(keptBy), stated, `${text}: ${typed.error}`);
  }
  return false;
}

/** Whether a text rolls the dice it starts with, none left out. */
function rolledAll(text: string): boolean {
  const typed = typedRolls(text);
  return typed.ok && typed.rolls.every((roll) => !/[kd][hl]/.test(roll.formula));
}

/** Whether a text rolls all its dice or none. */
const neverFewer = (text: string) => !typedRolls(text).ok || rolledAll(text);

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
/** Whether they are part of a name: "greater", "10 min". */
const named = (w: { kind: "k" | "d" | null; side: string; words: string }) => (w.kind === null && SIZES.includes(w.side) && !/ (?:die|dice|one)$/.test(w.words)) || /\b(?:\d|one|two|three) min\b/.test(w.words);
/** "max 3" may be targets, so it is asked about. */
const limited = (w: { side: string; words: string }) => /^m(?:ax|in)(?:imum)?$/.test(w.side) && /\b(?:\d|one|two|three)\b/.test(w.words);
const STEMS = [["", null], ...KEEP.map((verb) => [verb, "k"] as const), ...DROP.map((verb) => [verb, "d"] as const)] as const;
/** What the words mean: a side with no verb is kept where it is the high one, and may be either where it is the low one. */
const meant = (count: number, w: { kind: "k" | "d" | null; side: string; n: number }): Kept | null => (w.kind === null && LOW.includes(w.side) ? null : kept(count, w.kind ?? "k", HIGH.includes(w.side) ? "h" : "l", w.n));

describe("dice dropped or kept in words", () => {
  test("every way to say it keeps the right dice or rolls nothing, and with a verb it is read", () => {
    let read = 0;
    for (const w of said(STEMS)) {
      for (const [open, close] of [[" ", ""], [", ", ""], [" (", ")"], [" and ", ""], [" Strength, ", ""], [" - ", ""]] as const) {
        const text = `4d6${open}${w.words}${close}`;
        if (named(w)) {
          assert.ok(neverFewer(text), text);
          continue;
        }
        const rolled = check(text, 4, meant(4, w));
        if (rolled) read++;
        if (w.kind !== null) assert.ok(rolled || limited(w), `${text} is read`);
        else if (!["highest", "best"].includes(w.side) && (["better", "higher", ...SIZES].includes(w.side) || /\bone\b/.test(w.words))) assert.ok(!rolled, text);
        else if (HIGH.includes(w.side) && open !== " - " && !(open === " and " && /^(?:the )?\d/.test(w.words)) && (w.counted || w.side === "highest" || w.side === "best")) assert.ok(rolled, `${text} is read`);
      }
    }
    assert.ok(read > 40_000, `${read} were read`);
    for (const [kind, verbs] of Object.entries(INFLECTED)) for (const w of said(verbs.map((verb) => [verb, kind as "k" | "d"]))) {
      if (named(w)) assert.ok(neverFewer(`4D6 ${w.words}`), w.words);
      else assert.ok(check(`4D6 ${w.words}`, 4, meant(4, w)) || limited(w), w.words);
    }
  });

  test("every spacing of the short forms reads as the form, or rolls nothing", () => {
    for (const [short, kind, side] of [["kh", "k", "h"], ["kl", "k", "l"], ["dh", "d", "h"], ["dl", "d", "l"], ["k", "k", "h"], ["d", "d", "l"]] as const) {
      for (const [open, close] of [["", ""], [" ", ""], ["  ", ""], [", ", ""], [" (", ")"], [" ( ", " )"], [" STR, ", ""]] as const) {
        for (const gap of ["", " ", "  "]) {
          for (const [n, many] of Object.entries(COUNTS)) {
            // "khone" is a word.
            if (gap === "" && /\p{L}/u.test(n)) continue;
            for (const typed of [`4d6${open}${short}${gap}${n}${close}`, `4D6${open}${short.toUpperCase()}${gap}${n}${close}`]) {
              // A letter alone is a name, "goblin D", and "4d6 d2" may be another die.
              if (short.length === 1 && n === "" && open !== "") {
                // A name after a comma right behind dice is refused, whatever it is.
                assert.equal(rolledAll(typed), open !== ", ", typed);
                continue;
              }
              const rolled = check(typed, 4, kept(4, kind, side, many));
              if (!(short === "d" && gap === "" && open !== "" && (many > 1 || /STR/.test(open)))) assert.ok(rolled, `${typed} is read`);
            }
          }
        }
      }
    }
  });

  test("other dice, a name, a type or an amount beside the words change nothing about them", () => {
    const spoken = [...said([["", null], ["keep", "k"], ["drop", "d"], ["without", "d"]])];
    for (const w of spoken) {
      if (named(w)) {
        for (const dice of ["10d10", "3d%"]) for (const tail of ["", " Strength", ", Strength", " fire", " + 1d4", " and 1d6"]) assert.ok(neverFewer(`${dice} ${w.words}${tail}`), `${dice} ${w.words}${tail}`);
        continue;
      }
      for (const [dice, count] of [["2d20", 2], ["10d10", 10], ["3d%", 3]] as const) {
        const want = meant(count, w);
        const rolled = check(`${dice} ${w.words}`, count, want);
        if (w.kind !== null && inRange(count, want!) && !limited(w)) assert.ok(rolled, `${dice} ${w.words}`);
      }
      const want = meant(4, w);
      // The words after them stay the name, and amounts are added or refuse the roll, before them and after.
      for (const tail of [" Strength", ", Strength", " for Strength", " fire", " fire damage", " (the hard way)"]) {
        const text = `4d6 ${w.words}${tail}`;
        // "best Strength" is a name.
        if (w.kind === null && w.words.replace("the ", "") === w.side && tail === " Strength") {
          assert.ok(rolledAll(text), text);
          continue;
        }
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
      // The number belongs to the words and not to the dice after them.
      for (const more of [" and 1d6", " with 1d4 bless", " & 1d6"]) check(`4d6 ${w.words}${more}`, 4, null, "", want === null ? [] : [want, want]);
      // Two sets of dice, or a short form that says something else, leave it open.
      for (const dice of ["4d6+1d4", "2d6+4d6", "4d6 plus 2d6"]) assert.equal(typedRolls(`${dice} ${w.words}`).ok, false, `${dice} ${w.words}`);
      for (const form of ["kh3", "dl2", "kl1"]) if (check(`4d6${form} ${w.words}`, 4, want, "", [])) assert.equal(want, keptBy(`4d6${form}`), `4d6${form} ${w.words}`);
      // One die drops none: its words are a name, or ask for a second die.
      for (const dice of ["1d20", "d6"]) {
        const one = typedRolls(`${dice} ${w.words}`);
        if (one.ok) assert.ok(w.kind === null || limited(w), `${dice} ${w.words}`);
        else if (/^Write/.test(one.error)) assert.equal(one.error, `Write 2d20${w.kind}${HIGH.includes(w.side) ? "h" : "l"}1.`, `${dice} ${w.words}`);
      }
    }
  });

  test("a verb with a number and no side asks which dice, whatever is added", () => {
    for (const [verbs, kind] of [[KEEP, "k"], [DROP, "d"]] as const) for (const verb of verbs) {
      for (const [n, many] of Object.entries({ ...COUNTS, a: 1, any: 1, another: 1 })) {
        for (const dice of /^a/.test(n) ? [" die", " dice"] : n === "" ? [] : ["", " dice", " die"]) {
          for (const more of ["", " + 1d6", " + 2", " and 1d6", " with 1d4 bless", ", 1d6 fire", " plus 1d4"]) {
            for (const the of /^a/.test(n) ? [" "] : [" ", " the "]) {
              const text = `4d6 ${verb}${the}${n}${dice}${more}`;
              const want = kept(4, kind, kind === "k" ? "h" : "l", many);
              assert.equal(check(text, 4, null, "", [want, want]), false, text);
              assert.match((typedRolls(text) as { error: string }).error, /^Keep: /, text);
            }
          }
        }
      }
    }
    assert.equal(typedRolls("4d6 drop the die").ok, false);
  });

  test("two d20 that keep none never roll with a side anywhere in the text, and ask with a form of that side", () => {
    // Whatever the side stands in, before a name, behind it, inside it, tight to a sign or behind more dice.
    const around: ((side: string) => string)[] = [
      (side) => side, (side) => `, ${side}`, (side) => `(${side})`, (side) => `the ${side}`, (side) => `take ${side}`, (side) => `and ${side}`,
      (side) => `${side} Stealth`, (side) => `${side} save +5`, (side) => `${side} goblin D`, (side) => `${side} wins`, (side) => `the ${side} of the two rolls`, (side) => `${side} (Stealth)`,
      (side) => `Stealth ${side}`, (side) => `Stealth ${side} +5`, (side) => `Stealth the ${side}`, (side) => `to hit ${side}`, (side) => `perception, ${side}`, (side) => `Stealth (${side})`, (side) => `Stealth ${side} of two`, (side) => `Stealth: ${side}`, (side) => `Stealth - ${side}`, (side) => `Stealth-${side}`, (side) => `${side}-Stealth`, (side) => `Stealth, take the ${side}`, (side) => `Stealth ${side}!`,
      (side) => `gold, ${side} guess`, (side) => `rats, ${side} deck`, (side) => `the rogue on ${side} ground`, (side) => `Longsword on the ${side} goblin, hurried`, (side) => `Stealth DC 15 ${side}`, (side) => `Bree's ${side} trick`,
      (side) => `Stealth + 1d4 ${side}`, (side) => `to hit + 1d4 bless, ${side}`, (side) => `Stealth + 1d4 bless ${side} of all`, (side) => `"Stealth" ${side}`,
    ];
    for (const side of [...HIGH, ...LOW]) for (const at of around) {
      for (const [dice, count] of [["2d20", 2], ["2d20+5", 2], ["2D20 + 5", 2], ["3d20", 3], ["1d20+1d20", 2], ["1d4 bless + 2d20", 2]] as const) {
        for (const written of [side, side[0]!.toUpperCase() + side.slice(1)]) {
          const text = `${dice} ${at(written)}`;
          // A time.
          if (/DC 15 min/i.test(text)) continue;
          const typed = typedRolls(text);
          if (typed.ok) {
            assert.match(typed.rolls[0]!.formula, /\dd20k/, text);
            continue;
          }
          const [, form] = /(\d+d20k[hl]\d+)/.exec(typed.error) ?? [];
          if (form) assert.equal(keptBy(form), kept(count, "k", HIGH.includes(side) ? "h" : "l", 1), `${text}: ${typed.error}`);
          // Only a comma glued to the first dice, or a list, may stop it before.
          else assert.match(typed.error, /^(?:Try |Not understood|Roll these|Two rolls|End with|Label)/, `${text}: ${typed.error}`);
          if (dice === "2d20" && /Stealth|goblin|deck|guess|perception/.test(text) && form) assert.equal(typed.error, `2d20k${HIGH.includes(side) ? "h" : "l"}1. For a name, use quotes.`, text);
        }
      }
      // In quotes it is a name, and dice that keep one, one d20 and other dice are not asked for it.
      const quoted = `2d20 "${at(side).replaceAll('"', "")}"`;
      assert.deepEqual(typedRolls(quoted), { ok: true, rolls: [{ formula: "2d20", sources: [], label: quoted.slice(5) }] }, quoted);
      for (const dice of ["2d20kh1", "1d20", "2d6"]) assert.doesNotMatch((typedRolls(`${dice} ${at(side)}`) as { error?: string }).error ?? "", /d20k.*quotes/, `${dice} ${at(side)}`);
    }
    for (const mode of ["adv", "dis", "advantage", "Disadvantage", "disadv", "(adv)", "[dis]", "with adv", "at disadvantage", "w/adv", "(with advantage)", "*adv*"]) for (const at of around) {
      const typed = typedRolls(`2d20 ${at(mode)}`);
      assert.ok(!typed.ok, `2d20 ${at(mode)}`);
      if (!/^(?:Try|Not|Roll|Two|End|Label)/.test(typed.error)) assert.equal(typed.error, "Adv or Dis needs one d20.", `2d20 ${at(mode)}`);
      // One d20 rolls with it, and never without a word of it.
      const text = `1d20+5 ${at(mode)}`;
      const one = typedRolls(text);
      // "dis-ease"
      if (text === "1d20+5 dis-Stealth") continue;
      if (!one.ok) assert.match(one.error, /^(?:Try |Not understood|One roll at a time, not 2)/, `${text}: ${one.error}`);
      else {
        assert.deepEqual(one.rolls[0]!.sources, [{ kind: /dis/i.test(mode) ? "dis" : "adv", from: "typed" }], text);
        assert.doesNotMatch(one.rolls[0]!.label ?? "", /adv|\bdis|\(\s*\)|\[\s*\]|[,;:/&-]$|\b(?:with|at|w\/?)$/i, text);
      }
      assert.deepEqual(typedRolls(`1d20+5 "${at(mode).replaceAll('"', "")}"`), { ok: true, rolls: [{ formula: "1d20+5", sources: [], label: `"${at(mode).replaceAll('"', "")}"` }] });
    }
    for (const text of ["4d20 Stealth best 2", "4d20 Stealth 2 best"]) assert.deepEqual(typedRolls(text), { ok: false, error: "4d20kh2. For a name, use quotes." });
    // The line holds 33 letters of it on the narrowest phone.
    assert.deepEqual(typedRolls("10d20 Stealth best"), { ok: false, error: "10d20kh1. For a name, use quotes." });
    assert.deepEqual(typedRolls("100d20 Stealth best"), { ok: false, error: "Keep with kh1, drop with dl99." });
    for (const name of ["Stealth", "for 10 min", "initiative for the goblins"]) assert.deepEqual(typedRolls(`2d20 ${name}`), { ok: true, rolls: [{ formula: "2d20", sources: [], label: name }] });
  });

  test("a side after minus, less or except never rolls all of the dice, with a name behind it or not", () => {
    for (const side of [...HIGH, ...LOW]) for (const name of ["", " Stealth", " save", " attack +5", " goblin D", " wins"]) {
      for (const less of ["minus", "less", "except", "all but"]) for (const the of ["", " the"]) for (const lead of [" ", " Strength ", " fireball, "]) assert.equal(typedRolls(`4d6${lead}${less}${the} ${side}${name}`).ok, false, `4d6${lead}${less}${the} ${side}${name}`);
    }
  });

  test("two d20 of which one is kept take any name", () => {
    assert.deepEqual(typedRolls("2d20kh1+5 highest bidder"), { ok: true, rolls: [{ formula: "2d20kh1+5", sources: [], label: "highest bidder" }] });
  });

  test("a repeat count at the end refuses, whatever stands before it, in one short line", () => {
    for (const roll of ["4d6", "2d6+3", "1d20+5 Stealth", "2d6 fire", "2d6 fire + 1d8 cold", "4d6 drop lowest", "4d6 best 3 dice", "4d6kh3", "4d6 (drop lowest)", "4d6 stats, drop lowest", "2d20 keep the higher", '4d6 "Stats"']) {
      for (const [often, said = often] of [["6 times"], ["six times", "6 times"], ["2 times"], ["x6"], ["X6"], ["x 6"], ["6x"], ["6 x"], ["\u00d76"], ["Two sets", "2 sets"], ["12 sets"], ["twice"], ["repeat 6", "6"], ["repeat six", "6"], ["repeated 6", "6"], ["repeated 6 times", "6 times"], ["repeat x6", "x6"], ["x6 stats", "x6"], ["6 stats", "6"], ["for six ability scores", "6"], ["6 rolls", "6"], ["six rolls", "6"], ["for 6 rolls", "6"], ["repeat 6 rolls", "6"], ["Repeat six rolls", "6"], ["x6 rolls", "x6"]] as const) {
        for (const [open, close] of [[" ", ""], [", ", ""], [" (", ")"], [" ", "."], [" ", " for the party"], [" ", ", goblins"], [" ", " each"], [" ", " with advantage"], [" ", " (adv)"], [" ", " w/dis"]] as const) {
          assert.deepEqual(typedRolls(`${roll}${open}${often}${close}`), { ok: false, error: `One roll at a time, not ${said}.` }, `${roll}${open}${often}${close}`);
        }
      }
    }
    assert.deepEqual(typedRolls("goblins x6"), typedRolls("goblins"), "with no dice it is no roll at all");
    assert.deepEqual(typedRolls("6 sets of 4d6"), { ok: false, error: "One roll at a time, not 6 sets." });
    for (const name of ["stats", "rolls"]) for (const sum of ["2d6+3", "2d6 + 3"]) assert.deepEqual(typedRolls(`${sum} ${name}`), { ok: true, rolls: [{ formula: "2d6+3", sources: [], label: name }] });
    for (const often of ["x6", "6 times"]) assert.deepEqual(typedRolls(`4d6 ${often} drop lowest`), { ok: false, error: `One roll at a time, not ${often}.` });
    for (const name of ["3 times a day", "fireball x2 damage", "room 10 x 10", "10x10 room", "2x4 plank", "many times", '"x6"', "Mk 2", "Malcolm X", "x1", "the next 3 rolls", "bless for the next three rolls", "on the first 3 rolls", "the other 3 rolls", "last 3 rolls", "3 rolls behind", "repeating crossbow", "repeating crossbow 2", "repeat offender", "stats", "times", "sets"]) assert.deepEqual(typedRolls(`2d6 ${name}`), { ok: true, rolls: [{ formula: "2d6", sources: [], label: name }] }, name);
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
      // "3 min" is a time.
      if (/\b(?:\d|one|two|three) min\b/.test(text)) continue;
      const typed = typedRolls(text);
      if (!typed.ok) {
        refused++;
        continue;
      }
      rolled++;
      const { formula, label = "" } = typed.rolls[0]!;
      const about = (all: readonly string[]) => all.some((word, at) => {
        if (!SIZES.includes(word)) return HIGH.includes(word) || LOW.includes(word) || /^(?:k[hl]?|d[hl])\d?$/.test(word);
        const lead = all.slice(all.findLastIndex((other, i) => i < at && /^[,;()]$/.test(other)) + 1, at);
        return lead.some((other) => KEEP.includes(other) || DROP.includes(other)) || /\b(?:minus|except|all but)(?: the)?$/.test(lead.join(" ")) || all.slice(at + 1, at + 3).some((other) => /^(?:dice|die|one|roll)$/.test(other));
      });
      if (about(run)) assert.notEqual(keptBy(formula), null, `${text} rolls ${formula}`);
      if (keptBy(formula) !== null) assert.ok(!about(label.split(" ")) && !/\b(?:\d|two|three|half)\b/.test(label), `${text} rolls ${formula} as "${label}"`);
    }
    assert.ok(rolled > 1000 && refused > 1000, `${rolled} rolled, ${refused} refused`);
  });

  test("a name behind a roll never leaves out dice: letters, creatures, spells, and what players write beside a roll", async () => {
    const letters = [..."ABCDEFGHIJKabcdefghijk"];
    const known = [...(await loadMonsters()).map((monster) => monster.name), ...[...SAVE_SPELLS, ...AREA_SPELLS].map((spell) => spell.name)];
    const sayings = [
      "Greater Invisibility", "Lesser Restoration", "Keep on the Borderlands", "castle keep", "keep watch", "second best", "best friend", "worst case", "high ground", "low blow", "top shelf", "drop prone", "lower level", "Drop Dead Fred",
      "Highest Bidder", "highest slot", "lowest HP", "highest AC goblin", "goblin with lowest HP", "smite the largest ogre", "healing for the lowest", "damage at the highest level", "biggest fan", "smallest hope", "better luck", "worse than ever", "greater good", "bigger fish",
      "potion of healing (greater)", "healing potion, greater", "the bigger one", "larger one", "boulder, top one", "one higher", "fireball, 2 higher", "max damage", "use max damage", "lose max HP", "maximum damage", "use maximum damage", "lose maximum HP", "at least one goblin", "use at least 2", "takes 10 min", "takes 1 min", "choose max 3",
      "a map that keeps top-down", "goblin D", "goblin K", "Goblin D, bloodied", "room D", "DK", "Ed", "D the Third", "K for Kobold",
    ];
    const verbs = ["use", "using", "take", "takes", "pick", "choose", "select", "remove", "lose", "ignore", "toss", "at", "with", "my", "against", "the rogue takes", "do not use"];
    const nouns = ["slot", "HP", "AC goblin", "level", "enemy", "ground", "spell slot", "initiative"];
    for (const verb of verbs) for (const the of ["", "the "]) for (const side of [...HIGH, ...LOW]) for (const noun of nouns) sayings.push(`${verb} ${the}${side} ${noun}`);
    // Whatever stands around it, the name takes no dice away. On its own behind the dice, a letter or a name of these rolls.
    const around: ((name: string) => string)[] = [(name) => name, (name) => `(${name})`, (name) => `+3 ${name}`, (name) => `+3 (${name})`, (name) => `stats, ${name}`, (name) => `+3 slashing, ${name}`, (name) => `slashing (${name})`, (name) => `fire ${name}`, (name) => `${name}, 3 targets`];
    let rolled = 0;
    for (const dice of ["2d6", "8d6", "2d20"]) {
      for (const name of [...letters, ...known, ...sayings]) {
        for (const at of around) {
          const text = `${dice} ${at(name)}`;
          const typed = typedRolls(text);
          if (typed.ok) rolled++;
          if (typed.ok) for (const roll of typed.rolls) assert.ok(!/[kd][hl]/.test(roll.formula), `${text} rolls ${roll.formula}`);
          else if (letters.includes(name)) assert.fail(`${text}: ${typed.error}`);
          else if (/quotes|Keep/.test(typed.error)) assert.ok(!known.includes(name), `${text}: ${typed.error}`);
        }
      }
    }
    assert.ok(rolled > 20_000, `${rolled} rolled`);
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
      ["higher", "Keep: 4d6kh1. Drop: 4d6dl3."],
      ["stats best 3", either],
      ["highest 3 dropped", either],
      ["keep highest half Strength", either],
      ["keep highest 3dice", "4d6kh3"],
      ["keep highest x2", "One roll at a time, not x2."],
      ["drop lowest 3 times a day", either],
      ["best 3 and 1d6", either],
      ["best 3 x 6", either],
      ["best 1 with 1d4 bless", "Keep: 4d6kh1. Drop: 4d6dl3."],
      ["keep 2 + 1d6", "Keep: 4d6kh2. Drop: 4d6dl2."],
      ["drop a die", either],
      ["drop a level", "4d6 drop a level"],
      ["take max", "4d6kh1"],
      ["keep min, Strength", "4d6kl1 Strength"],
      ["take max 3", either],
      ["take maximum 3", either],
      ["choose maximum 3 targets", "4d6 choose maximum 3 targets"],
      ["3 highest rolls", "4d6kh3"],
      ["highest 3 rolls", "4d6kh3"],
      ["keep highest of the 4 rolls", either],
      ["keep 3 rolls", either],
      ["kh 3 rolls", either],
      ["3 rolls keep highest", either],
      ["5 rolls keep highest", "One roll at a time, not 5."],
      ["keep highest of 5 rolls", "One roll at a time, not 5."],
      ["choose max 3 targets", "4d6 choose max 3 targets"],
      ["keep max 3 Strength", either],
      ["take max 2 Strength", "Keep: 4d6kh2. Drop: 4d6dl2."],
      ["DC 15 highest dropped", "Keep: 4d6kh1. Drop: 4d6dl3."],
      ["take 2 max", "Keep: 4d6kh2. Drop: 4d6dl2."],
      ["take 10 min", "4d6 take 10 min"],
      ["healing (greater)", "4d6 healing (greater)"],
      ["maximum", "4d6 maximum"],
      ["healing (minimum)", "4d6 healing (minimum)"],
      ["take the greater", "4d6kh1"],
      ["smite, the bigger one", "Keep: 4d6kh1. Drop: 4d6dl3."],
      ["lower one", "Keep: 4d6kl1. Drop: 4d6dl1."],
      ["fireball, 2 higher", "Keep: 4d6kh2. Drop: 4d6dl2."],
      ["minus lowest Strength", either],
      ["Strength minus the lowest", either],
      ["all but the lowest Strength", either],
      ["\u2013 lowest Strength", "Keep: 4d6kl1. Drop: 4d6dl1."],
      ["\u2013 highest bidder", "4d6 \u2013 highest bidder"],
      ["fireball except lowest goblin", "For a name, use quotes."],
      ["do not drop lowest", either],
      ["Strength kh3", "4d6kh3 Strength"],
      ["Strength kh 3", either],
      ["Strength k3", either],
      ["K3", either],
      ["D1", either],
      ["k 3 Strength", either],
      ["h 3", "4d6 h 3"],
      ["kh-3", "Keep: 4d6kh1. Drop: 4d6dl3."],
      ["dl-1", either],
      ["kh3 / 2", either],
      ["dl1 kept", either],
      ["top lowest", either],
      ["fire highest", "For a name, use quotes."],
      ["fire highest die Fred", "Keep: 4d6kh1. Drop: 4d6dl3."],
      ["fire 3 lowest goblins", "4d6 fire 3 lowest goblins"],
      ["fireball, use highest slot", "For a name, use quotes."],
      ["fall to the bottom", "For a name, use quotes."],
      ["drop 2 floors", "For a name, use quotes."],
      ["keep 3 Strength", either],
      ["the rogue takes the lowest card", "For a name, use quotes."],
      ["the rogue drops the lowest card", "For a name, use quotes."],
      ["Fog (K)", "4d6 Fog (K)"],
      ["fire + 1d8 cold drop lowest", either],
      ["fire; d + 2 cold", "Not understood: ; d + 2 cold"],
      ["stats - 2 dropped", "Not understood: - 2 dropped"],
    ] as const) {
      const typed = typedRolls(`4d6 ${words}`);
      assert.equal(typed.ok ? typed.rolls.map((roll) => [roll.formula, roll.label].filter(Boolean).join(" ")).join(" | ") : typed.error, reads, words);
    }
    assert.deepEqual(typedRolls("4d6kh 3 times a day"), { ok: true, rolls: [{ formula: "4d6kh1", sources: [], label: "3 times a day" }] });
  });

  test("names stay names, quoted ones whatever words they hold", () => {
    for (const name of [
      "keep watch", "castle keep", "best friend", "worst case", "high ground", "drop prone", "low blow", "lower level", "top shelf", "bottom line", "take cover", "use rope", "lose 5 HP", "ignore armor", "remove curse", "aim high", "Rock Bottom", "Keep on the Borderlands", "drop 10 feet",
      "high-backed chair", "top-down", "K7QH", "H Street", "Room H2", "vitamin D", "one-on-one", "Stealth - two goblins", "to the highest bidder", "second best", "pick lock", "choose wisely", "D. Smith", "K. Smith", "d'oh", "D-Day", "without armor", "adding insult", "plus-size", "less armor",
      '"Keep the Best for Last"', "\u201cDrop the lowest\u201d", "'Lose 3 or add 4'", "\u2018Highest 3\u2019", "'Keep the Best for O'Brien'", "\u2018Keep the Best for O\u2019Brien\u2019", '"4d6 best 3" stats', 'Bree\'s "Lowest + 2" trick',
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
      ["4d6 except the worst", "Keep: 4d6kh3. Drop: 4d6dl1."],
      ["5d6 minus the lowest 2", "Keep: 5d6kh3. Drop: 5d6dl2."],
      ["5d6 keep 3", "Keep: 5d6kh3. Drop: 5d6dl2."],
      ["5d6 drop 2", "Keep: 5d6kh3. Drop: 5d6dl2."],
      ["10d6 fire best 3", "Keep: 10d6kh3. Drop: 10d6dl7."],
      ["6d6 keep highest 2 of 4", "Keep: 6d6kh2. Drop: 6d6dl4."],
      ["2d6+3 D1", "Keep: 2d6kh1. Drop: 2d6dl1."],
      ["4d6+2 k3", "Keep: 4d6kh3. Drop: 4d6dl1."],
      ["4d6 and 2 dl", "Keep: 4d6kh3. Drop: 4d6dl1."],
      ["4d6 sum of best", "Keep: 4d6kh1. Drop: 4d6dl3."],
      ["4d6 gimme 3 best", "Keep: 4d6kh3. Drop: 4d6dl1."],
      ["1d20 keep highest", "Write 2d20kh1."],
      ["d20 drop lowest", "Write 2d20dl1."],
      ["d6 drop lowest", "Keep 1 to all of the dice."],
      ["1d6 keep highest", "Keep 1 to all of the dice."],
      ["4 x d6 drop lowest", "Keep 1 to all of the dice."],
      ["4x d20 drop lowest", "Keep 1 to all of the dice."],
      ["4 x d20 drop lowest", "Keep 1 to all of the dice."],
      ["4 \u00d7 d20 drop lowest", "Keep 1 to all of the dice."],
      ["room 4 d20 keep highest", "Keep 1 to all of the dice."],
      ["1d20+1d20+1d20 best", "Keep: 3d20kh1. Drop: 3d20dl2."],
      ["1d20+3d20 best", "Keep: 3d20kh1. Drop: 3d20dl2."],
      ["4 d6 keep 3", "Keep: 4d6kh3. Drop: 4d6dl1."],
      ["2 d20 Stealth best", "2d20kh1. For a name, use quotes."],
      ["4 d6 6 times", "One roll at a time, not 6 times."],
      ["4d6 drop lowest 4", "Keep 1 to all of the dice."],
      ["4d6 drop the lowest, and add 3", "Not understood: add 3"],
    ] as const) assert.deepEqual(typedRolls(text), { ok: false, error }, text);
  });
});

test("a phone's curly apostrophe turns a verb around as the straight one does", () => {
  for (const not of ["don't", "can't"]) {
    const straight = typedRolls(`4d6 ${not} drop lowest`);
    assert.equal(straight.ok, false, not);
    assert.deepEqual(typedRolls(`4d6 ${not.replace("'", "\u2019")} drop lowest`), straight, not);
  }
});

test("dice with a space in them read as without it where the text begins so", () => {
  for (const words of ["", " drop lowest", " keep highest 3", ", best 3", " Strength, drop lowest", " fire", "+2", " + 2 d8 cold", " fire + 1 d 8 cold", " kh 3", "kh3", " keep 3", " drop 2", " x6"]) {
    const tight = typedRolls(`4d6${words.replace(/(\d) *d *(\d)/g, "$1d$2")}`);
    for (const dice of ["4 d6", "4d 6", "4 d 6", "4  d6", " 4 D6", "4\td6"]) assert.deepEqual(typedRolls(`${dice}${words}`), tight, `${dice}${words}`);
  }
  assert.deepEqual(typedRolls("1 d20+5 save vs 8 d6 fire"), typedRolls("1d20+5 save vs 8d6 fire"));
  assert.deepEqual(typedRolls("4 d6 room b4 d6"), typedRolls("4d6 room b4 d6"));
  assert.deepEqual(typedRolls("4 d% drop lowest"), typedRolls("4d% drop lowest"));
  assert.deepEqual(typedRolls("2d6 room 4 d6"), { ok: true, rolls: [{ formula: "2d6", sources: [], label: "room 4 d6" }] });
  for (const text of ["1d20+5 d4 bless", "2d6 + 4 d6"]) assert.equal(typedRolls(text).ok, false, text);
  assert.equal(typedRolls("4 dragons").ok, false);
  assert.equal(typedRolls('4 "d6"').ok, false);
});
