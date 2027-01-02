import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { DiceRoll, LogEntry, LogEvent } from "#shared/model.ts";
import { DAMAGE_TYPES } from "#shared/rules/damage.ts";
import { AREA_SPELLS } from "#shared/srd/area-spells.ts";
import { loadMonsters } from "#shared/srd/monsters.ts";
import { SAVE_SPELLS } from "#shared/srd/save-spells.ts";
import { answerVerdict, askedFormula, askedRoll, collapseBare, findRolls, headerRoll, readingOf, recentRolls, stepHistory, typedRolls, withHistory, type RecentRow } from "./logic.ts";
import { parseHpInput } from "../tokens/hpInput.ts";
import type { ReceiptLookup } from "../../lib/api.ts";
import { ReceiptTracker, refusalWords } from "./useReceipt.ts";

/** What the Dice panel reads from the log (docs/design/design-v1-dice.md 8.3 and 8.6). */
let seq = 0;
function entry(data: LogEvent): LogEntry {
  return { id: `${++seq}:0`, at: "2026-10-17T20:00:00.000Z", kind: "event", data };
}

const ROLL: DiceRoll = { formula: "2d6+3", faces: [4, 6], total: 13, label: "Longsword" };
const dice = (extra: Partial<Extract<LogEvent, { type: "dice" }>> = {}): LogEvent => ({ type: "dice", by: "p1", to: "all", rolls: [ROLL], ...extra });

describe("Recent rolls", () => {
  test("newest first, every dice line and every rolled answer, and nothing else", () => {
    const log = [
      entry(dice()),
      { id: "x:0", at: "", kind: "chat", from: "p1", text: "hi" } as LogEntry,
      entry({ type: "roll", test: { kind: "save", choices: [{ ability: "dex" }] }, characterId: "c1", total: 12 }),
      entry({ type: "roll", test: { kind: "save", choices: [{ ability: "dex" }] }, characterId: "c1", total: 14, dice: { formula: "1d20+2", faces: [12], total: 14 }, tag: "t9" }),
      entry(dice({ by: "p2" })),
    ];
    const rows = recentRolls(log);
    assert.deepEqual(
      rows.map((r) => r.kind),
      ["dice", "answer", "dice"],
    );
    assert.equal((rows[0] as Extract<RecentRow, { kind: "dice" }>).by, "p2");
  });

  test("a roll whose dice are in the air stays out until they land, all its lines and only its own (docs/design/design-v1-roll-animation.md 3.4)", () => {
    const older = entry(dice({ tag: "older" }));
    const answer = entry({ type: "roll", test: { kind: "save", choices: [{ ability: "dex" }] }, characterId: "c1", total: 14, dice: { formula: "1d20+2", faces: [12], total: 14 }, tag: "held" });
    const part0 = entry(dice({ tag: "held", batch: "B", rolls: [{ ...ROLL, total: 1 }] }));
    const part1 = entry(dice({ tag: "held", batch: "B", part: 1, rolls: [{ ...ROLL, total: 2 }] }));
    const others = entry(dice({ by: "p2", tag: "theirs" }));
    const log = [older, answer, part0, part1, others];
    assert.deepEqual(
      recentRolls(log, "held").map((r) => r.key),
      [others.id, older.id],
    );
    assert.equal(recentRolls(log, null).length, 4, "nothing held: every row");
    assert.deepEqual(recentRolls(log, "older").map((r) => r.ids).flat().sort(), [answer.id, part0.id, part1.id, others.id].sort(), "another tag held: only its row goes");
  });

  test("lines of one roller and one batch are one row in roll order, whatever lies between them", () => {
    const a = entry(dice({ batch: "B1", rolls: [{ ...ROLL, total: 1 }] }));
    const other = entry(dice({ by: "p2", batch: "B1" }));
    const b = entry(dice({ batch: "B1", rolls: [{ ...ROLL, total: 2 }] }));
    const rows = recentRolls([a, other, b]);
    assert.equal(rows.length, 2, "another roller's same batch id is another roll");
    const mine = rows.find((r) => r.kind === "dice" && r.by === "p1") as Extract<RecentRow, { kind: "dice" }>;
    assert.deepEqual(
      mine.rolls.map((r) => r.total),
      [1, 2],
    );
    assert.deepEqual(mine.ids.sort(), [a.id, b.id].sort());
  });

  test("one member's consecutive bare lines are one row, and a roll between them splits it", () => {
    const bare = () => entry({ type: "dice", by: "dm1", to: "dm", rolls: [] });
    const rows = recentRolls([bare(), bare(), entry(dice()), bare(), entry({ type: "dice", by: "dm2", to: "dm", rolls: [] })]);
    assert.deepEqual(
      rows.map((r) => (r.kind === "bare" ? `${r.by}x${r.count}` : r.kind)),
      ["dm2x1", "dm1x1", "dice", "dm1x2"],
    );
    const again = collapseBare([rows[1]!, { ...(rows[1] as Extract<RecentRow, { kind: "bare" }>), key: "k", ids: ["z"] }]);
    assert.equal(again.length, 1);
    assert.equal((again[0] as Extract<RecentRow, { kind: "bare" }>).count, 2);
  });

  test("a tag's lines, oldest first, a group's batches and a request's answer alike", () => {
    const one = entry(dice({ tag: "T", batch: "B" }));
    const two = entry(dice({ tag: "T", batch: "B" }));
    const answer = entry({ type: "roll", test: { kind: "save", choices: [{ ability: "dex" }] }, characterId: "c1", total: 14, tag: "T2" });
    const log = [one, entry(dice({ tag: "U" })), two, answer];
    assert.deepEqual(
      findRolls(log, "T").map((e) => e.id),
      [one.id, two.id],
    );
    assert.deepEqual(
      findRolls(log, "T2").map((e) => e.id),
      [answer.id],
    );
  });

  test("a part's lines are its own: a line with no part is part 0, as a request's answer is", () => {
    const zero = entry(dice({ tag: "P" }));
    const two = entry(dice({ tag: "P", part: 2 }));
    const answer = entry({ type: "roll", test: { kind: "save", choices: [{ ability: "dex" }] }, characterId: "c1", total: 14, tag: "Q" });
    const log = [zero, two, answer];
    assert.deepEqual(
      findRolls(log, "P", 0).map((e) => e.id),
      [zero.id],
    );
    assert.deepEqual(
      findRolls(log, "P", 2).map((e) => e.id),
      [two.id],
    );
    assert.deepEqual(findRolls(log, "P", 1), []);
    assert.deepEqual(
      findRolls(log, "Q", 0).map((e) => e.id),
      [answer.id],
    );
  });
});

describe("the field", () => {
  test("its reading names the formula, the label and the range, or the refusal", () => {
    assert.deepEqual(readingOf("2d6+3 fire"), { ok: true, text: "2d6+3, fire: 5 to 15", range: ": 5 to 15" });
    assert.deepEqual(readingOf("1d20+5 Stealth adv"), { ok: true, text: "1d20+5 with Advantage, Stealth: 6 to 25", range: ": 6 to 25" });
    assert.deepEqual(readingOf("2d6 adv"), { ok: false, error: "Adv or Dis needs one d20." });
    assert.equal(readingOf("   "), null);
    // Under a lit Adv or Dis it reads what the roll will do with both.
    const [adv, dis] = [[{ kind: "adv", from: "pressed" }], [{ kind: "dis", from: "pressed" }]] as const;
    const said = (text: string, pressed: Parameters<typeof readingOf>[1]) => readingOf(text, pressed)?.ok ? (readingOf(text, pressed) as { text: string }).text : "";
    assert.equal(said("1d20+1 dis", adv), "1d20+1: 2 to 21", "they cancel");
    assert.equal(said("1d20+1", adv), "1d20+1 with Advantage: 2 to 21");
    assert.equal(said("1d20+1 dis", dis), "1d20+1 with Disadvantage: 2 to 21");
    assert.equal(said("2d6+3", adv), "2d6+3: 5 to 15", "a roll with no d20 takes neither");
    assert.equal(readingOf("fire")?.ok, false);
  });

  // The one line under the field cut a long reading at its end, so "…: 32 to 344" never showed (LP9-DICE-2).
  test("its range is the reading's end, apart, so a long formula and label cut before it", () => {
    const long = readingOf("10d4+1d8+2d6+3d10+4d12+5d20+1d100+6 fire, cold and the dragon's breath");
    assert.ok(long?.ok);
    assert.equal(long.range, ": 32 to 344");
    assert.ok(long.text.endsWith(long.range));
    assert.equal(long.text.slice(0, -long.range.length), "10d4+1d8+2d6+3d10+4d12+5d20+1d100+6, fire, cold and the dragon's breath");
    // A colon in the label stays in the part that cuts.
    const colon = readingOf("1d6 note: hot");
    assert.ok(colon?.ok);
    assert.equal(colon.range, ": 1 to 6");
    assert.equal(colon.text, "1d6, note: hot: 1 to 6");
  });

  const sentFor = (text: string) => {
    const typed = typedRolls(text);
    assert.ok(typed.ok, text);
    assert.equal(typed.rolls.length, 1, text);
    return typed.rolls[0]!;
  };

  test("a typed roll goes with the damage type its words name, as the HP entry reads it after an amount", () => {
    for (const type of DAMAGE_TYPES) {
      const entry = parseHpInput(`16 ${type}`, "damage");
      assert.ok(entry.ok && entry.change.kind === "damage");
      for (const words of [type, `${type} damage`, `${type.toUpperCase()} Damage`, `${type} damage to the ogre`, `Longsword damage, ${type}`, `damage from ${type}`]) {
        assert.deepEqual(sentFor(`4d6 ${words}`), { formula: "4d6", label: words, type: entry.change.parts![0]!.type, sources: [] });
      }
    }
  });

  test("words with two types, an unknown one, or a type only in a name send none, and neither does a roll without words", () => {
    for (const words of ["fire and cold damage", "Fire Bolt cold damage", "slashng damage", "Cold Iron Dagger damage", "damage", "Fire Bolt damage", "campfire damage", "non-fire damage"]) {
      const { type, label } = sentFor(`4d6 ${words}`);
      assert.deepEqual([label, type], [words, undefined]);
    }
    assert.deepEqual(sentFor("4d6"), { formula: "4d6", sources: [] });
  });

  test("a check or save whose words end in a type is no damage, so repeating it still takes Advantage", () => {
    assert.equal(sentFor("1d20+5 save vs fire").type, undefined);
    assert.equal(sentFor("1d20+5 save vs fire adv").type, undefined);
    assert.equal(sentFor("1d20 fire damage").type, "fire");
  });

  test("dmg says damage as the word does", () => {
    assert.equal(sentFor("2d6+3 Fire dmg").type, "fire");
    assert.equal(sentFor("2d6 Longsword slashing dmg").type, "slashing");
    assert.equal(sentFor("1d20 fire dmg").type, "fire");
    assert.equal(sentFor("2d6 fire dmgs").type, undefined);
  });

  /** The rolls of a text as "formula type", its labels, and the reading under the field. */
  const severalFor = (text: string) => {
    const typed = typedRolls(text);
    assert.ok(typed.ok, `${text}: ${typed.ok ? "" : typed.error}`);
    const read = readingOf(text);
    return { rolls: typed.rolls.map((r) => `${r.formula} ${r.type}`), labels: typed.rolls.map((r) => r.label), reading: read?.ok && read.text };
  };

  test("each damage type typed rolls its own dice, as a block's damage does, and the field reads them all before the roll", () => {
    assert.deepEqual(severalFor("2d6 fire + 1d8 cold"), {
      rolls: ["2d6 fire", "1d8 cold"],
      labels: ["Fire and Cold damage, Fire", "Fire and Cold damage, Cold"],
      reading: "2d6 Fire + 1d8 Cold: 3 to 20",
    });
    for (const text of ["2d6 fire and 1d8 cold", "2d6 fire, 1d8 cold", "2d6 fire 1d8 cold", "2d6 fire plus 1d8 cold", "2d6 fire damage + 1d8 cold damage", "2d6 FIRE dmg+1d8 Cold dmg", "2d6 fire, and 1d8 cold"]) {
      assert.deepEqual(severalFor(text).rolls, ["2d6 fire", "1d8 cold"], text);
    }
    assert.deepEqual(severalFor("1d8+3 slashing + 2d8+1 radiant + 1d6 necrotic").rolls, ["1d8+3 slashing", "2d8+1 radiant", "1d6 necrotic"]);
    assert.equal(severalFor("1d8+3 slashing + 2d8 radiant + 1d6 necrotic").labels[1], "Slashing, Radiant and Necrotic damage, Radiant");
  });

  test("the rolls of one typed damage read as one damage everywhere, so their chips add up", () => {
    const { labels } = severalFor("1d8 bludgeoning + 1d6 lightning + 1d4 slashing + 1d10 thunder");
    assert.deepEqual(labels, ["Damage, Bludgeoning", "Damage, Lightning", "Damage, Slashing", "Damage, Thunder"], "four long names do not fit a label");
    for (const text of ["2d6 fire + 1d8 cold", "1d8 bludgeoning + 1d6 lightning + 1d4 slashing + 1d10 thunder"]) {
      const rolls = severalFor(text).labels.map((label): DiceRoll => ({ formula: "1d8", faces: [4], total: 4, label: label! }));
      assert.equal(headerRoll(rolls)?.total, 4 * rolls.length, text);
    }
  });

  test("a part with no type goes with the one before it, and one type typed twice is one roll", () => {
    assert.deepEqual(severalFor("2d6 fire + 3"), { rolls: ["2d6+3 fire"], labels: ["fire"], reading: "2d6+3, fire: 5 to 15" });
    assert.deepEqual(severalFor("2d6 fire damage +1").rolls, ["2d6+1 fire"]);
    assert.deepEqual(severalFor("2d6 fire - 1 + 1d4").rolls, ["2d6-1+1d4 fire"]);
    assert.deepEqual(severalFor("2d6 fire - 1, 1d8 cold").rolls, ["2d6-1 fire", "1d8 cold"]);
    assert.deepEqual(severalFor("2d6 fire + 1d8 cold + 1d4 fire").rolls, ["2d6+1d4 fire", "1d8 cold"]);
    assert.deepEqual(severalFor("2d6 and 1d8 cold").rolls, ["2d6+1d8 cold"]);
  });

  test("dice or a number that cannot be read refuse the whole roll and say what was not understood", () => {
    for (const [text, words] of [
      ["2d6 fire + 1d8cold", "+ 1d8cold"],
      ["2d6 fire - 1d8 cold", "cold"],
      ["2d6 fire + 1d8 fire and cold", "and cold"],
      ["2d6 fire + 1d4 rounds", "rounds"],
      ["2d6 fire, 3 fire giants", "giants"],
      ["2d6 fire - 1d4 snap cold", "snap cold"],
      ["2d6 necrotic + 1d8 healing", "healing"],
      ["2d4+2 healing + 1d8 fire", "healing"],
      ["2d6 fire Fireball 8d6 fire", "Fireball 8d6 fi…"],
      ["1d8+4 slashing +1 longsword", "+1 longsword"],
      ["2d6 fire blade - 2 (cover)", "blade - 2 (cove…"],
      ["2d6 fire + 1d", "+ 1d"],
    ] as const) {
      const typed = typedRolls(text);
      assert.deepEqual(typed, { ok: false, error: `Not understood: ${words}` }, text);
      assert.deepEqual(readingOf(text), typed, text);
    }
    for (const text of ["2d6 fire + 3 cold", "2d6 fire and 3 cold", "2d6 fire 3 cold", "2d6 fire + 3 cold goblins", "2d6 fire burn, 3 cold"]) assert.deepEqual(typedRolls(text), { ok: false, error: "Needs dice: 3 Cold" }, text);
    assert.deepEqual(typedRolls("2d6 fire + 1d8 cold adv"), { ok: false, error: "Adv or Dis needs one d20." });
    assert.deepEqual(typedRolls("1d8+3 longsword + 1d6 fire"), { ok: false, error: "Needs a type: longsword" }, "the longsword's own is not the fire after it");
    assert.deepEqual(typedRolls("60d6 fire + 60d6 fire"), { ok: false, error: "Roll 1 to 100 dice, as 1d20+5." });
  });

  test("words after a part's dice name it: its type is the one they hold, else the one before", () => {
    assert.deepEqual(severalFor("2d6+4 piercing + 2d6 sneak attack"), { rolls: ["2d6+4+2d6 piercing"], labels: ["piercing (sneak attack)"], reading: "2d6+4+2d6, piercing (sneak attack): 8 to 28" });
    assert.deepEqual(severalFor("1d10 force + 1d6 necrotic hex"), {
      rolls: ["1d10 force", "1d6 necrotic"],
      labels: ["Force and Necrotic damage (hex), Force", "Force and Necrotic damage (hex), Necrotic"],
      reading: "1d10 Force + 1d6 Necrotic: 2 to 16",
    });
    for (const [text, ...rolls] of [
      ["1d8+3 slashing longsword + 1d6 fire", "1d8+3 slashing", "1d6 fire"],
      ["1d8+3 longsword slashing + 1d6 fire", "1d8+3 slashing", "1d6 fire"],
      ["1d8+4 slashing Longsword +2 + 1d6 fire", "1d8+4 slashing", "1d6 fire"],
      ["2d6 piercing with 2d6 sneak attack and 1d6 hex necrotic", "2d6+2d6 piercing", "1d6 necrotic"],
      ["2d6 piercing with a d8 from Hex", "2d6+1d8 piercing"],
      ["1d8 slashing + 1d6 Hold Person", "1d8+1d6 slashing"],
      ["1d8 slashing + 1d6 fine blade", "1d8+1d6 slashing"],
      ["1d8 slashing d8 fire", "1d8 slashing", "1d8 fire"],
      ["2d6 fire (hot)+3 + 1d8 cold", "2d6+3 fire", "1d8 cold"],
      ["2d6 fire - 1d4 bane", "2d6-1d4 fire"],
      ["2d6 fire + 3 + 1d8 cold", "2d6+3 fire", "1d8 cold"],
      ["2d6 fire (hot) and 3 + 1d8 cold", "2d6 fire", "3+1d8 cold"],
      ["2d6 fire burn, 3 + 1d8 cold", "2d6 fire", "3+1d8 cold"],
      ["2d6 fire plus 3", "2d6+3 fire"],
      ["2d6 fire - 1 + 1d8 cold", "2d6-1 fire", "1d8 cold"],
      ["2d6 fire burn + 2", "2d6+2 fire"],
      ["2d6 fire burn +5", "2d6+5 fire"],
      ["2d6 fire burn - 2", "2d6-2 fire"],
      ["2d6 fire burn - 2 + 1d8 cold", "2d6-2 fire", "1d8 cold"],
      ["2d6 fire 3 targets + 1d8 cold", "2d6 fire", "1d8 cold"],
      ["2d6 slashing + 1d6 smite for 1d4 rounds", "2d6+1d6 slashing"],
    ] as const) assert.deepEqual(severalFor(text).rolls, rolls, text);
    assert.equal(severalFor("2d6 fire (blade) + 1d8 cold hex").labels[0], "Fire and Cold damage (blade, hex), Fire");
    assert.equal(severalFor("2d6 fire, burning (hot) + 1d4 bless").labels[0], "fire (burning (hot), bless)");
    for (const text of ["2d6 fire burn, + 3", "2d6 fire burn and + 3", "2d6 fire burn with - 3", "2d6 fire burn, and + 3"]) assert.equal(severalFor(text).labels[0], "fire (burn)", text);
    assert.equal(severalFor("1d8 slashing blade that hums + 1d8 thunder when it moves away").labels[0], "Slashing and Thunder damage, Slashing", "names too long for a label go");
  });

  test("an operator before parentheses that hold dice or a number refuses the roll, and other remarks stay in the name", () => {
    for (const [text, from] of [
      ["2d6 fire damage plus (1d4 cold)", "plus (1d4 cold)"],
      ["2d6 fire damage plus (a d4 cold)", "plus (a d4 cold)"],
      ["2d6 fire + (3 bonus)", "+ (3 bonus)"],
      ["2d6 longsword + (3 magic)", "longsword + (3 …"],
      ["1d8 Longsword + (2 handed)", "Longsword + (2 …"],
      ["2d6 fire - (3 penalty)", "- (3 penalty)"],
      ["1d20+5 Stealth - (2 cover)", "- (2 cover)"],
      ["1d20+5 Stealth minus (2 cover)", "minus (2 cover)"],
      ["2d6 fire + (the 1d4)", "+ (the 1d4)"],
      ["2d6 fire damage add (another 2d4 cold)", "add (another 2d…"],
      ["4d6 stats, add 3", "add 3"],
      ["4d6 and add 1d4", "and add 1d4"],
      ["4d6 stats and subtract 2", "subtract 2"],
      ["4d6 stats, less two", "less two"],
      ["4d6 stats plus three", "plus three"],
      ["4d6 stats - three", "- three"],
      ["4d6 stats minus 2 dice", "minus 2 dice"],
      ["2d6 fire + (1d4 cold)", "+ (1d4 cold)"],
      ["2d6 fire + ((1d4 cold))", "+ ((1d4 cold))"],
      ["2d6 fire + (+1d4 cold)", "+ (+1d4 cold)"],
      ["2d6 fire - (1d4)", "- (1d4)"],
      ["2d6 fire \u2013 (1d4)", "\u2013 (1d4)"],
      ["2d6 fire + (3)", "+ (3)"],
      ["2d6 fire + (3 cold)", "+ (3 cold)"],
      ["2d6 plus (1d4)", "plus (1d4)"],
      ["1d20+5 attack + (1d4 bless)", "attack + (1d4 b\u2026"],
      ["1d20+3 save vs 8d6 + (1d4)", "save vs 8d6 + (\u2026"],
    ] as const) assert.deepEqual(typedRolls(text), { ok: false, error: `Not understood: ${from}` }, text);
    for (const text of ["1d8 Longsword + (magic)", "1d8 Longsword - (2nd try)", "1d20+5 Longsword (1d8+3 slashing)", "1d8 Longsword, (1d4 each)", "1d8 Longsword (+1)"]) {
      const [formula] = text.split(" ");
      assert.deepEqual(sentFor(text), { formula, label: text.slice(formula!.length + 1), sources: [] }, text);
    }
  });

  test("a remark in square, curly or angle brackets that repeats the number the roll has adds nothing", () => {
    const remarks: [string, string][] = [
      ["1d20+5", "[+5 Arcana]"],
      ["1d20+5", "{+5 Arcana}"],
      ["1d20+5", "<+5 Arcana>"],
      ["1d20 + 5", "[Arcana +5]"],
      ["1d20+5", "[ + 5 INT ]"],
      ["1d20-1", "[-1 STR]"],
      ["1d20+5", "[+3 DEX, +2 prof]"],
      ["1d20+1", "[+2 prof, -1 DEX]"],
      ["1d20+3+2", "[+2 prof]"],
      ["1d20+3+2", "[+5 Arcana]"],
      // The whole sum, whatever dice stand between its numbers.
      ["1d20+4+1d4+2", "[+6 attack modifier]"],
      ["1d20+4+1d4+2", "[+4 DEX, +2 prof]"],
      ["1d20+4+1d4+2", "[+2 prof]"],
      ["1d20+5+1d4", "[+5 Arcana]"],
      ["3+1d20+2", "[+5 Arcana]"],
      ["1d20+3-1d4+2", "[+5 Arcana]"],
      // Around a number stand only words that name what a roll's own number is made of.
      ["1d20+5", "[DEX: +3, proficiency bonus +2]"],
      ["1d20+5", "[Dexterity +3 and prof +2]"],
      ["1d20+5", "[Sleight of Hand +5]"],
      ["1d20+5", "[including +5 Arcana]"],
      ["1d20+7", "[to hit: +7]"],
      ["1d20+5", "[+5 to hit]"],
      ["1d20+5", "[+5 DEX + PB]"],
      ["1d20+5", "[+5 STR and prof]"],
      ["1d20+5", "[+5 DEX saving throw]"],
      ["1d20+7", "[+7 spell attack modifier]"],
      // Small words say nothing of their own, on either side.
      ["1d20+4", "[including the +4 DEX]"],
      ["1d20+4", "[+4 from my Dexterity]"],
      ["1d20+5", "[a +3 for DEX and the +2 of your proficiency bonus]"],
    ];
    for (const [dice, remark] of remarks) {
      const [plain, noted] = [sentFor(dice)!, sentFor(`${dice} ${remark}`)];
      assert.deepEqual([noted?.formula, noted?.label, noted?.sources], [plain.formula, [plain.label, remark].filter(Boolean).join(" "), []], `${dice} ${remark}`);
      assert.equal(sentFor(`${dice} ${remark} + 1d4`)?.formula, `${plain.formula}+1d4`, "dice after it count");
      assert.equal(sentFor(`${dice} ${remark} +4 bless`)?.formula, `${plain.formula}+4`, "a number after it counts");
      for (const cover of ["- 2 cover", "minus 2 cover", "+2"]) assert.deepEqual(typedRolls(`${dice} ${remark} ${cover}`), { ok: false, error: `Not understood: ${cover}` }, "what cannot be read after it is said, as after parentheses");
      assert.deepEqual(sentFor(`${dice} ${remark} adv`)?.sources, sentFor("1d20 adv")!.sources);
    }
    assert.equal(typedRolls("2d6+4 slashing [+4 STR] - 2 cover").ok, false);
    for (const text of ["2d6+4 slashing [+4 STR]", "2d6+4 [+4 STR] slashing", "2d6+4 slashing {+4 STR}"]) assert.deepEqual(typedRolls(text), { ok: true, rolls: [{ formula: "2d6+4", label: text.slice(6), type: "slashing", sources: [] }] });
    const parts = typedRolls("1d8+4 slashing [+4 STR] + 1d6 fire");
    assert.deepEqual(parts.ok && parts.rolls.map((roll) => [roll.formula, roll.type]), [["1d8+4", "slashing"], ["1d6", "fire"]]);
  });

  test("any other number in such brackets is read as if they were not there", () => {
    const added: [string, string][] = [
      ["1d20+5 [+ 2 Archery]", "1d20+5+2"],
      ["1d20+3 [+4 Bardic Inspiration]", "1d20+3+4"],
      ["1d20+5 {+4 bless}", "1d20+5+4"],
      ["1d20+5 plus [+4 bless]", "1d20+5+4"],
      ["1d20+5 plus [+5 bless]", "1d20+5+5"],
      ["1d20+5 [+4 bless] [+4 bane]", "1d20+5+4+4"],
      ["1d20+5 [+5 bless, +5 bane]", "1d20+5+5+5"],
      ["1d20+5+2 [+5 bless]", "1d20+5+2+5"],
      // The number has a name already, so an equal one with another is one more.
      ["1d20+4 DEX [+4 Bardic Inspiration]", "1d20+4+4"],
      ["1d20+4 Stealth {+4 bless}", "1d20+4+4"],
      ["1d20+5 [+5 Arcana] [+5 bless]", "1d20+5+5"],
      ["1d20 plus 5 [+5 Arcana]", "1d20+5+5"],
      ["1d20+4 [plus 4 from Bardic Inspiration]", "1d20+4+4"],
      ["1d20+4 [+4 extra from Bardic Inspiration]", "1d20+4+4"],
      ["1d20+4 [an additional +4 from bless]", "1d20+4+4"],
      ["1d20+4 [+4 more from bless]", "1d20+4+4"],
      ["1d20+4 [+4 again]", "1d20+4+4"],
      // Any other word before the number leaves it open whether it is one more, and then it adds.
      ...["also", "and", "and also", "another", "bonus", "a bonus of", "then", "with", "Bardic Inspiration", "bless:", "longsword", "+4 DEX and another"].map((lead): [string, string] => [`1d20+4+1d4 [${lead} +4 from Bardic Inspiration]`, `1d20+4+1d4${/^\+(\d)/.exec(lead)?.[0] ?? ""}+4`]),
      // So does any behind it.
      ...["from Bardic Inspiration on top", "from Bardic Inspiration", "on top", "in addition", "bonus", "bless", "DEX on top", "to hit with a longbow", "DEX vs AC 15", "the"].map((words): [string, string] => [`1d20+4+1d4 [+4 ${words}]`, "1d20+4+1d4+4"]),
      ["1d20+5 [+5 bless]", "1d20+5+5"],
      ["1d20+5 [+5 bonus]", "1d20+5+5"],
      ["1d20+5 [+5 INT, DC 15]", "1d20+5+5"],
      ["1d20+5 [+4 DEX, +1 bless]", "1d20+5+4"],
      ["1d20+4+1d4+2 [+4 bless]", "1d20+4+1d4+2+4"],
      ["1d20+4+1d4 [+7 bless]", "1d20+4+1d4+7"],
      ["1d20+5 vs DC 5 +1d4+2 [+7 bless]", "1d20+5+1d4+2+7"],
      ["1d20+4 DEX +1d4+2 [+6 bless]", "1d20+4+1d4+2+6"],
      // A number that is no part of the sum is not the one repeated.
      ["1d20 [+5 Bardic Inspiration] vs DC 5 [+5 Flash of Genius]", "1d20+5+5"],
      // A magic item's bonus is part of its name, in brackets or not.
      ["1d20+5 [+2 longsword]", "1d20+5"],
    ];
    for (const [text, formula] of added) assert.equal(sentFor(text)?.formula, formula, text);
    for (const [text, error] of [["1d8+3 slashing [+5 fire]", "Needs dice: 5 Fire"], ["1d20+5 [+5]", "Not understood: +5]"], ["1d20+5 [-5 cover]", "Not understood: -5 cover]"], ["1d20-5 [-5 cover]", "Not understood: -5 cover]"], ["1d20+4 [Bardic Inspiration, add 4]", "Not understood: add 4]"], ["1d20+1d4 [+4 bless, -4 bane]", "Not understood: -4 bane]"]] as const) assert.deepEqual(typedRolls(text), { ok: false, error }, text);
    // The brackets are about the part they follow.
    const parts: [string, string[]][] = [
      ["1d8+3 slashing + 1d6 [+2 fire]", ["1d8+3 slashing", "1d6 fire"]],
      ["1d8+4 slashing + 1d6 fire [+4 CHA]", ["1d8+4 slashing", "1d6+4 fire"]],
      ["1d8+4 slashing + 1d6+2 fire [+6 CHA]", ["1d8+4 slashing", "1d6+2+6 fire"]],
      ["1d8+4 slashing + 1d6+4+1d4+2 fire [+6 CHA]", ["1d8+4 slashing", "1d6+4+1d4+2 fire"]],
      ["2d6 fire, 3 + 1d6+2 cold [+5 CHA]", ["2d6 fire", "3+1d6+2 cold"]],
      ["2d6 fire + 3 + 1d6+4 cold [+7 CHA]", ["2d6+3 fire", "1d6+4+7 cold"]],
      ["2d6 fire + 3 + 1d6+4 cold [+4 CHA]", ["2d6+3 fire", "1d6+4 cold"]],
      ["1d8+4 slashing + 1d6+2 fire [ +2 CHA ]", ["1d8+4 slashing", "1d6+2 fire"]],
      ["1d8+2 slashing + 1d6 fire longsword +2 [+ 2 bonus]", ["1d8+2 slashing", "1d6+2 fire"]],
    ];
    for (const [text, rolls] of parts) {
      const typed = typedRolls(text);
      assert.deepEqual(typed.ok && typed.rolls.map((roll) => `${roll.formula} ${roll.type}`), rolls, text);
    }
  });

  test("a remark in parentheses that repeats the number the roll has adds nothing either, with more behind it", () => {
    const bless = { formula: "1d20+5+1d4", label: "+5 Arcana, bless", sources: [] };
    assert.deepEqual(sentFor("1d20+5 (+5 Arcana) + 1d4 bless"), bless);
    const formulas: [string, string][] = [
      ["1d20+5 (+5 Arcana) + 2", "1d20+5+2"],
      ["1d20+5 (+5 Arcana) +4 bless", "1d20+5+4"],
      ["1d20+5 (+3 DEX, +2 prof) + 1d4", "1d20+5+1d4"],
      ["1d20+4 DEX (+4 Bardic Inspiration) + 1d4 bless", "1d20+4+4+1d4"],
      // Any other number counts with more behind it, and is part of the name at the end.
      ["1d20+5 (+4 bless) + 1d4", "1d20+5+4+1d4"],
      ["1d20+5 (+ 2 Archery) + 1d4", "1d20+5+2+1d4"],
      ["1d20+5 (+5 Arcana)", "1d20+5"],
      ["1d20+5 (+4 bless)", "1d20+5"],
    ];
    for (const [text, formula] of formulas) assert.equal(sentFor(text)?.formula, formula, text);
    const parts = typedRolls("1d8+4 slashing (+4 STR) + 1d6+4 fire (+4 CHA)");
    assert.deepEqual(parts.ok && parts.rolls.map((roll) => [roll.formula, roll.type]), [["1d8+4", "slashing"], ["1d6+4", "fire"]]);
    // A part behind a sign is no remark.
    for (const text of ["1d20+5 plus (+5 bless) + 1d4", "1d20+5 + (3 bonus)", "2d6 fire plus (1d4 cold)", "2d6 fire + (5 cold)", "1d20+5 (+5 Arcana) - 2 cover"]) assert.equal(typedRolls(text).ok, false, text);
  });

  test("in such brackets a number counts where the roll has none yet, and so do dice, a mode and signs that are no brackets", () => {
    for (const [text, formula] of [["1d20 <+4 bow>", "1d20+4"], ["1d20 [+4 bow]", "1d20+4"], ["1d20+5 <+1d4 bless>", "1d20+5+1d4"], ["1d20+5 [+1d4 bless]", "1d20+5+1d4"], ["1d20+5 [+5 Arcana", "1d20+5+5"]] as const) {
      assert.equal(sentFor(text)?.formula, formula, text);
    }
    for (const [text, formula, label] of [["1d20<+5", "1d20+5", undefined], ["1d20 < +5", "1d20+5", undefined], ["1d20<+5 Arcana", "1d20+5", "Arcana"], ["1d20 <+5 if HP> 10", "1d20+5", "if HP> 10"], ["1d20+5 <+5 if HP> 10", "1d20+5+5", "if HP> 10"]] as const) {
      const sent = sentFor(text);
      assert.deepEqual([sent?.formula, sent?.label, sent?.sources?.map((source) => source.kind)], [formula, label, ["dis"]], text);
    }
    for (const text of ["1d20 > goblin AC", "1d20 >.<"]) assert.deepEqual(sentFor(text), { formula: "1d20", label: text.slice(5), sources: [] });
  });

  test("divided dice roll nothing, and a half says how it is taken", () => {
    for (const text of ["10d6 / 2", "10d6/2", "10d6 \u00f7 2", "10d6 fire / 2", "10d6 / 2 fire damage", "8d6 fire damage /2", "(2d6+3)/2", "Fireball 8d6 / 2", "2d6 slashing + 3d6 fire / 2", "4d6kh3 / 2", "2d6 plus 3 / 2", "2d6 minus 1 / 2", "2d6 plus2 fire / 2", "8d6 plus a d4 / 2", "10d6 fire / 2,1d4 cold", "10d6 / 2,10d6 cold", "10d6 / 2;1d4"]) {
      assert.deepEqual(typedRolls(text), { ok: false, error: "Roll it whole, then enter half." }, text);
      assert.deepEqual(readingOf(text), typedRolls(text), text);
    }
    for (const divisor of ["4", "-2", "\u22122", "- 2", "+2", "2.5", "2,5", "2,51", ".5", "0.5", "minus 2"]) for (const sign of ["/", "\u00f7"]) for (const text of [`2d6 ${sign} ${divisor}`, `2d6 fire ${sign} ${divisor}`, `2d6 ${sign}${divisor} fire`]) {
      assert.deepEqual(typedRolls(text), { ok: false, error: `Not understood: ${text.includes(`${sign} `) ? `${sign} ${divisor}` : `${sign}${divisor}`}` }, text);
    }
    // A save rolls its d20 alone, and what it is against is its name.
    for (const name of ["save vs 8d6 / 2", "save vs 2d6 plus 3 / 2 fire damage", "save vs 8d6 fire / 2,1d4 cold", "save vs 8d6 fire, half / 2", "Dex save for 10d6 / 4"]) assert.deepEqual(sentFor(`1d20+4 ${name}`), { formula: "1d20+4", label: name, sources: [] }, name);
    for (const text of ["1d20+4 / 2", "1d20+4 to hit, 2d6 / 2 fire", "8d6 / 2, save vs 1d20", "2d6 vs 8d6 / 2", "2d20 vs 2d6 cold + 1d4 / 2", "1d20+4 save vs poison plus 1d4 / 2", "1d20+4 save vs poison - 1d4 / 2", "1d20+4 save vs 1d4 + 1d4 / 2", "1d20+4 / 2, save vs 8d6 / 2 adv", "2d20 fire2d20kh1 / 2 and 1d4 / 2"]) assert.deepEqual(typedRolls(text), { ok: false, error: "Roll it whole, then enter half." }, text);
    // A point joins the divisor and what stands behind it, and only a comma stands before the next dice.
    assert.deepEqual(typedRolls("10d6 / 2.1d4 cold"), { ok: false, error: "Not understood: / 2.1d4 cold" });
    assert.deepEqual(typedRolls("2d6 plus 3 / -2"), { ok: false, error: "Not understood: / -2" });
    assert.deepEqual(typedRolls("10d6 fire / 4,1d4 cold"), { ok: false, error: "Not understood: / 4" });
    for (const [text, label] of [["1d8 / 2 goblins", "/ 2 goblins"], ["2d6 1/2 cover", "1/2 cover"], ["2d6 surplus 3 / 2", "surplus 3 / 2"], ['2d6 "cut / 2"', '"cut / 2"']] as const) assert.deepEqual(sentFor(text), { formula: text.slice(0, 3), label, sources: [] }, text);
  });

  test("a d20 and damage in one text are told to be two rolls, and rolls in a list to go one at a time", () => {
    for (const text of [
      "1d20+5 to hit, 2d6+3 slashing",
      "1d20+5, 2d6+3 slashing",
      "1d20+5; 2d6+3",
      "1d20+5 to hit 2d6+3 slashing",
      "1d20+5 to hit / 2d6+3 slashing",
      "1d20+5 to hit and 2d6+3 slashing damage",
      "1d20+5 attack + 2d6 slashing",
      "1d20+5 attack + 2d6 damage",
      "1d20+5 Medicine + 1d8 healing",
      "1d20+5 adv, 2d6 fire",
      "1d20+5 to hit, 2d6+3 slashing + 1d6 fire",
      "2d6+3 slashing, 1d6 fire, 1d20+5 Stealth",
      "1d8+3 longsword + 1d20 attack",
      "1d20+5 and 1d8",
    ]) assert.deepEqual(typedRolls(text), { ok: false, error: "Two rolls. Roll the d20 first." }, text);
    for (const text of ["2d20 keep highest, 2d6 fire", "2d20 best, 2d6 fire", "2d20 drop lowest, 2d6 fire", "2d20 kh1, 2d6 fire", "2d20kh1 2d6 fire", "2d20kl1+5 to hit, 2d6+3 slashing", "3d20kh1 2d6 fire"]) assert.deepEqual(typedRolls(text), { ok: false, error: "Two rolls. Roll the d20 first." }, text);
    assert.deepEqual(typedRolls("2d20 best + 1d4 bless"), { ok: true, rolls: [{ formula: "2d20kh1+1d4", sources: [], label: "bless" }] });
    // Whatever stands beside it, two d20 of which one is kept are read as one d20 is. A long refusal is cut at another letter.
    const said = (text: string) => { const typed = typedRolls(text); return typed.ok ? JSON.stringify(typed.rolls) : typed.error.replace(/^(Not understood: \S+).*$/, "$1"); };
    const names = ["", " to hit", " longsword damage", " fire", " healing", " Stealth", " save vs 4d6 fire", " for 2 minutes"];
    for (const name of names) for (const join of [" + ", ", ", " ", " and ", " - "]) for (const other of ["1d4 bless", "2d6+3 slashing", "2d6 damage", "1d8 healing", "1d20 Stealth", "3 fire", "1d4", "1d10 minutes"]) {
      for (const text of [`1d20${name}${join}${other}`, `1d20+5${name}${join}${other}`, ...(other.startsWith("3") ? [] : [`${other}${join}1d20${name}`])]) {
        assert.equal(said(text.replaceAll("1d20", "2d20kh1")).replaceAll("2d20kh1", "1d20"), said(text), text);
      }
    }
    for (const text of ["1d6 goblins, 1d4 wolves", "1d20+5, 1d20+7", "1d20+5 Longsword and 1d20+5 Shortsword", "1d20+5 Longsword 1d20+5 Shortsword", "2d6 1d8", "1d20 fire + 1d20 cold", "1d20+5, 1d20+5, 2d6 fire"])
      assert.deepEqual(typedRolls(text), { ok: false, error: "Roll these one at a time." }, text);
    // Not two rolls: a number of a type, dice that may belong to the save, and how long the first part lasts.
    assert.deepEqual(typedRolls("1d6 goblins + 1d4 rounds"), { ok: false, error: "Not understood: goblins + 1d4 r…" });
    assert.deepEqual(typedRolls("1d20+5 attack + 3 fire"), { ok: false, error: "Not understood: attack + 3 fire" });
    assert.deepEqual(typedRolls("1d20+3 save vs 8d6 + 1d4 bless"), { ok: false, error: "Not understood: save vs 8d6 + 1…" });
    // A comma after the first dice stays the typo it is where the rest is one roll with them.
    for (const text of ["1d8, +2", "2d6, 1d4 cold"]) assert.deepEqual(typedRolls(text), { ok: false, error: "Try 1d20+5 or 2d6+3 fire." }, text);
  });

  test("a slip of a damage type is asked about: it rolls as a name on its own, and refuses the roll beside another part", () => {
    for (const [word, type] of [
      ["frie", "fire"],
      ["Frie", "fire"],
      ["fier damage", "fire"],
      ["fyre", "fire"],
      ["cld", "cold"],
      ["acdi", "acid"],
      ["forse", "force"],
      ["poisen", "poison"],
      ["Longsword slahsing", "slashing"],
      ["radient", "radiant"],
      ["raidient", "radiant"],
      ["lighting", "lightning"],
      ["Lightening bolt lighting dmg", "lightning"],
      ["pyschic", "psychic"],
      ["bludgening", "bludgeoning"],
      ["necrotc", "necrotic"],
      ["thudner", "thunder"],
      ["peircing", "piercing"],
    ] as const) {
      const text = `2d6 ${word}`;
      const asks = `Did you mean ${type}?`;
      assert.deepEqual(typedRolls(text), { ok: true, rolls: [{ formula: "2d6", sources: [], label: word }], asks }, text);
      assert.deepEqual(readingOf(text), { ok: true, text: `2d6, ${word}: 2 to 12`, range: ": 2 to 12", asks }, text);
      const beside = `1d8 ${type === "cold" ? "fire" : "cold"} + 2d6 ${word}`;
      assert.deepEqual(typedRolls(beside), { ok: false, error: asks, asks }, beside);
    }
    for (const name of [
      "Frida", "Fred", "Cole", "Colt", "Colm", "Cody", "Aid", "gold", "hold", "bold", "wire", "potion", "person", "prison", "slaying", "psyche", "thinner", "forge", "five", "fir tree", "frie goblins", "cld one",
      // With the type beside it, the slip is a name.
      "frie fire", "fire frie", "fire",
    ]) {
      const typed = typedRolls(`2d6 ${name}`);
      assert.ok(typed.ok && typed.asks === undefined, name);
    }
    assert.deepEqual(typedRolls("1d20+5 frie"), { ok: true, rolls: [{ formula: "1d20+5", sources: [], label: "frie" }] }, "a test has no damage type");
    assert.deepEqual(typedRolls("2d6 fire + 1d4 aid"), { ok: true, rolls: [{ formula: "2d6+1d4", label: "fire (aid)", type: "fire", sources: [] }] });
  });

  test("a slip of lowest, highest, advantage or disadvantage is asked about where it changes the dice, and rolls as typed", () => {
    for (const [text, meant] of [
      ["4d6 drop lowst", "lowest"],
      ["4d6 drop the lowset, Strength", "lowest"],
      ["4d6 Lowes", "lowest"],
      ["4d6+1d4 drop lowst", "lowest"],
      ["4d6 keep higest 3", "highest"],
      ["4d6 keep hihgset 3", "highest"],
      ["1d20 advnatge", "advantage"],
      ["1d20 disavdantge", "disadvantage"],
      ["2d20 hihgest", "highest"],
      ["2d20+5 Stealth, hightest", "highest"],
      ["1d20 advantge", "advantage"],
      ["1d20+5 Stealth (with advanatge)", "advantage"],
      ["1d20+5 attack + 1d4 bless, advantge", "advantage"],
      ["2d6 advantge", "advantage"],
      ["1d20+5 disadvatnage Stealth", "disadvantage"],
      ["2d6 frie, drop lowst", "lowest"],
    ] as const) {
      const typed = typedRolls(text);
      assert.ok(typed.ok, text);
      assert.equal(typed.asks, `Did you mean ${meant}?`, text);
      assert.doesNotMatch(typed.rolls[0]!.formula, /k/, text);
      assert.match(typed.rolls[0]!.label!, new RegExp(text.match(/\b[a-z]*(?:low|hi|adv|dis)[a-z]*/i)![0]), text);
    }
    // Nothing rolls while the text cannot be read, so the question stands alone.
    assert.deepEqual(typedRolls("4d6, drop lowst"), { ok: false, error: "Did you mean lowest?", asks: "Did you mean lowest?" });
    assert.deepEqual(typedRolls("1d20+5 d4 bless advantge"), { ok: false, error: "Write +5d4 or +5+d4." });
  });

  test("words that are none, or change no dice put right, are not asked about", async () => {
    for (const text of [
      "1d20+5 Advance", "1d20+5 Advancing", "1d20+5 Vantage", "1d20+5 Advantages of height", "1d20 Adventure", "4d6 Lowell", "4d6 Lower deck", "4d6 loudest", "4d6 longest", "4d6 lost", "4d6 Highness", "4d6 Highs and Lows", "4d6 Highers", "4d6 highish", "4d6 highmost", "4d6 hickest", "4d6 hippest", "4d6 Hughes", "4d6 hugest", "4d6 Higher ground", "4d6 highway",
      // Put right, the text rolls the same.
      "1d20+5 no advantge", "1d8 lowst", '4d6 "drop lowst"', '1d20 "advantge"', "1d20 \u2018advantge\u2019",
    ]) assert.equal(typedRolls(text).asks, undefined, text);
    const known = [...(await loadMonsters()).map((monster) => monster.name), ...[...SAVE_SPELLS, ...AREA_SPELLS].map((spell) => spell.name)];
    for (const name of known) for (const dice of ["4d6", "2d20", "1d20+5"]) assert.doesNotMatch(typedRolls(`${dice} ${name}`).asks ?? "", /est|vantage/, `${dice} ${name}`);
  });

  test("every single slip of those words is asked about, but for words of their own", () => {
    let asked = 0;
    for (const [word, lead] of [["lowest", "4d6 drop the "], ["highest", "4d6 "], ["advantage", "1d20 "], ["disadvantage", "1d20+5 Stealth, "]] as const) {
      const slips = new Set<string>();
      for (let at = 1; at <= word.length; at++) {
        slips.add(word.slice(0, at) + word.slice(at + 1));
        if (at + 1 < word.length) slips.add(word.slice(0, at) + word[at + 1] + word[at] + word.slice(at + 2));
        for (const letter of "abcdefghijklmnopqrstuvwxyz") for (const cut of [0, 1]) slips.add(word.slice(0, at) + letter + word.slice(at + cut));
      }
      for (const slip of slips) {
        if (slip === word || slip.length < 5) continue;
        const typed = typedRolls(lead + slip);
        const own = /^(?:dis)?advantage[ds]$/.test(slip);
        assert.ok(typed.ok, slip);
        assert.equal(typed.asks, own ? undefined : `Did you mean ${word}?`, slip);
        asked++;
      }
    }
    assert.ok(asked > 1500, String(asked));
  });

  test("an operator left in a name before a number, dice or another operator refuses the whole text, and says from where", () => {
    for (const [text, from] of [
      // Two operators in a row.
      ["1d8 minus -2", "minus -2"],
      ["1d8 longsword plus -2", "plus -2"],
      ["1d8 longsword plus plus 2", "plus + 2"],
      ["1d8 longsword + +2", "+ +2"],
      ["1d20+5 Stealth - - 2 goblins", "- - 2 goblins"],
      ["1d20+5 Stealth -- goblins", "-- goblins"],
      ["1d20+5 attack plus +1 dagger", "plus +1 dagger"],
      ["1d20+5 attack - minus goblins", "- minus goblins"],
      // A number taken off before a name, beside a part that is added.
      ["1d20+7 attack - 5 sharpshooter + 1d4 bless", "- 5 sharpshoote\u2026"],
      ["1d20+7 attack minus 5 sharpshooter + 1d4 bless", "- 5 sharpshoote\u2026"],
      ["1d20+7 attack - the 5 goblins + 1d4 bless", "- the 5 goblins\u2026"],
      ["1d20+7 attack + 1d4 bless - 2 cover", "- 2 cover"],
      ["1d20+7 attack, -2 cover + 1d4 bless", "-2 cover + 1d4 \u2026"],
      ["1d20+7 Longsword +1 - 2 cover + 1d4 bless", "- 2 cover + 1d4\u2026"],
      ["1d20+7 ra-1 + 1d4 bless", "-1 + 1d4 bless"],
      ["2d6 fire burn - 2 weak + 1d8 cold", "- 2 weak + 1d8 \u2026"],
      ["2d6 fire + 1d8 cold burn - 2 weak", "- 2 weak"],
      // With nothing added, one dash joins two names. A second one, or one before a number that counts nothing, does not.
      ["1d20+5 attack - 2 cover - 1 prone", "- 2 cover - 1 p\u2026"],
      ["1d20+5 Stealth - 2, goblins", "- 2, goblins"],
      ["1d20+5 Stealth - 2 and goblins", "- 2 and goblins"],
      ["1d20+5 Stealth- 2, goblins", "- 2, goblins"],
      ["1d8 (magic) - 2 cover", "- 2 cover"],
      // "+2" is a magic item's after a word, and no number's.
      ["1d20 DC 15+2", "+2"],
      ["1d20 DC 15 +2 cover", "+2 cover"],
      ["1d20 DC 15-2", "-2"],
      ["1d8 , +2", "+2"],
      ["1d8 and +2", "+2"],
      ["1d8 (magic) +2", "+2"],
      // The dashes a pasted text may bring.
      ["1d8 \u2013 2 slashing", "\u2013 2 slashing"],
      ["1d8+3 longsword \u2014 5", "\u2014 5"],
      ["1d6 hex \u2013 d6 bane", "\u2013 d6 bane"],
      ["1d20+7 attack \u2013 5 sharpshooter + 1d4 bless", "\u2013 5 sharpshoote\u2026"],
    ] as const) assert.deepEqual(typedRolls(text), { ok: false, error: `Not understood: ${from}` }, text);
    for (const [text, formula, label] of [
      ["1d20+5 Stealth - 2 goblins", "1d20+5", "Stealth - 2 goblins"],
      ["1d20+5 Stealth \u2014 the 2 goblins", "1d20+5", "Stealth \u2014 the 2 goblins"],
      ["1d20+5 longsword minus 2 cover", "1d20+5", "longsword minus 2 cover"],
      ["1d20+5 longbow - 120' range", "1d20+5", "longbow - 120' range"],
      ["1d20 ra-1", "1d20", "ra-1"],
      ["1d20+5 plus-size armor", "1d20+5", "plus-size armor"],
      ["1d8 , +1 longsword", "1d8", "+1 longsword"],
      ["1d20 AC 15\u201317", "1d20", "AC 15\u201317"],
      ["1d20+5 attack + 1d4 bless AC 15-17", "1d20+5+1d4", "attack, bless AC 15-17"],
      ["1d8+3 Longsword +1 + 1d6 hex", "1d8+3+1d6", "Longsword +1, hex"],
      ["1d8+3 longsword (-2 cover) + 1d6 hex", "1d8+3+1d6", "longsword (-2 cover), hex"],
      ["1d20+5 save vs 4d6 poison minus 3", "1d20+5", "save vs 4d6 poison minus 3"],
      ["1d20+3 save vs. the 8d6+4 fire breath", "1d20+3", "save vs. the 8d6+4 fire breath"],
      ["1d8 poisoned for 1d4+1 rounds", "1d8", "poisoned for 1d4+1 rounds"],
      ["1d20+5 attack +", "1d20+5", "attack +"],
    ] as const) assert.deepEqual(sentFor(text), { formula, label, sources: [] }, text);
  });

  test("added dice with no damage type in any part are one sum, with the words as its label", () => {
    for (const [text, formula, label] of [
      ["1d8+3 longsword + 2d6 sneak attack", "1d8+3+2d6", "longsword, sneak attack"],
      ["1d8+3 longsword plus 2d6 sneak attack + 1d6 hex", "1d8+3+2d6+1d6", "longsword, sneak attack, hex"],
      ["1d8+3 longsword + 2d6 sneak attack damage", "1d8+3+2d6", "longsword, sneak attack damage"],
      ["1d8+3 longsword damage + 2d6 sneak attack damage", "1d8+3+2d6", "longsword damage, sneak attack damage"],
      ["1d8+3 longsword + 2 + 1d6 hex", "1d8+3+2+1d6", "longsword, hex"],
      ["1d8+3 longsword +5", "1d8+3+5", "longsword"],
      ["1d6 hex + 1d6 hex", "1d6+1d6", "hex"],
      ["1d6 goblins + 1d4 wolves", "1d6+1d4", "goblins, wolves"],
      ["2d4+2 healing + 1d8", "2d4+2+1d8", "healing"],
      ["2d4+2 healing + 1d8 healing word", "2d4+2+1d8", "healing, healing word"],
      ["1d4 rounds + 1", "1d4+1", "rounds"],
      ["1d20+5 attack + 1d4 bless", "1d20+5+1d4", "attack, bless"],
      ["1d20+5 attack - 1d4 bane", "1d20+5-1d4", "attack, bane"],
      ["1d20+7 Fire Bolt + 1d4 bless", "1d20+7+1d4", "Fire Bolt, bless"],
      ["1d20+5 Longsword +1 + 2", "1d20+5+2", "Longsword +1"],
      ["1d20 attack vs AC 15 + 1d4 bless", "1d20+1d4", "attack vs AC 15, bless"],
      ["1d20 Stealth - 2", "1d20-2", "Stealth"],
      ["1d20 save -2", "1d20-2", "save"],
      ["1d20+5 Stealth +5", "1d20+5+5", "Stealth"],
      ["1d20+5 Longsword to hit + 1d4", "1d20+5+1d4", "Longsword to hit"],
    ] as const) assert.deepEqual(sentFor(text), { formula, label, sources: [] }, text);
    const adv = sentFor("1d20+5 attack + 1d4 bless adv");
    assert.deepEqual([adv.formula, adv.label, adv.sources?.map((s) => s.kind)], ["1d20+5+1d4", "attack, bless", ["adv"]]);
    const read = readingOf("1d20+5 attack + 1d4 bless");
    assert.equal(read?.ok && read.text, "1d20+5+1d4, attack, bless: 7 to 29");
    for (const [text, error] of [
      ["1d8 sword + 1d6 hex adv", "Adv or Dis needs one d20."],
      ["1d8 sword + 100d6 meteor", "Roll 1 to 100 dice, as 1d20+5."],
      [`1d8 ${"sword ".repeat(6)}+ 1d6 ${"smite ".repeat(6)}`, "Label: 60 characters at most."],
    ] as const) assert.deepEqual(typedRolls(text), { ok: false, error }, text);
  });

  test("texts that were once read wrong keep their reading", () => {
    const read = (text: string) => {
      const typed = typedRolls(text);
      return typed.ok ? typed.rolls.map((r) => [r.formula, r.type ?? (r.label === undefined ? undefined : `"${r.label}"`)].filter(Boolean).join(" ")).join(" | ") : typed.error;
    };
    const table: Readonly<Record<string, string>> = {
      // Dice that only name the roll, and dice that are added.
      "1d100 on the d100 table": '1d100 "on the d100 table"',
      "1d20+3 save vs 8d6 fire": '1d20+3 "save vs 8d6 fire"',
      "1d20+5 d20 table lookup": '1d20+5 "d20 table lookup"',
      "1d6 Bless + 1d4": '1d6+1d4 "Bless"',
      "1d8+3 longsword + 2d6 sneak attack": '1d8+3+2d6 "longsword, sneak attack"',
      "1d8+3 longsword + 1d6 fire": "Needs a type: longsword",
      // Names after the dice of a part.
      "2d6+4 piercing + 2d6 sneak attack": "2d6+4+2d6 piercing",
      "1d10 force + 1d6 necrotic hex": "1d10 force | 1d6 necrotic",
      "1d8 slashing + 7 poison": "Needs dice: 7 Poison",
      // A number before dice is the part's own, unless an operator adds it to the part before.
      "2d6 fire, 3+1d8 cold": "2d6 fire | 3+1d8 cold",
      "2d6 fire, 3 + 1d8 cold": "2d6 fire | 3+1d8 cold",
      "2d6 fire; 3+1d8 cold": "2d6 fire | 3+1d8 cold",
      "2d6 fire and 3+1d8 cold": "2d6 fire | 3+1d8 cold",
      "2d6 fire 3+1d8 cold": "2d6 fire | 3+1d8 cold",
      "2d6 fire, 3-1d8 cold": "2d6 fire | 3-1d8 cold",
      "2d6 fire, 3+1d8": "2d6+3+1d8 fire",
      // Whatever sign the part after a comma or "and" starts with is its own.
      "2d6 fire, +3+1d8 cold": "2d6 fire | 3+1d8 cold",
      "2d6 fire, -3+1d8 cold": "2d6 fire | -3+1d8 cold",
      "2d6 fire and + 3 + 1d8 cold": "2d6 fire | 3+1d8 cold",
      "2d6 fire burn, +3+1d8 cold": "2d6 fire | 3+1d8 cold",
      "2d6 fire burn,-3+1d8 cold": "2d6 fire | -3+1d8 cold",
      "2d6 fire, +3": "2d6+3 fire",
      "2d6 fire and +3": "2d6+3 fire",
      "2d6 fire burn,-3": "2d6-3 fire",
      "2d6 fire, +3 cold": "Needs dice: 3 Cold",
      "2d6 fire burn, +3 cold": "Needs dice: 3 Cold",
      "2d6 fire burn +3 cold": "Not understood: burn +3 cold",
      "2d6 fire - 3-1d8 cold": "Not understood: cold",
      "1d8+4 Longsword +2 slashing": "1d8+4 slashing",
      "1d8+4 slashing, +1 longsword": '1d8+4 "slashing, +1 longsword"',
      "2d6 slashing, +1 longsword + 1d6 fire": "Not understood: , +1 longsword \u2026",
      // A number taken off after a name, and a range.
      "2d6 fire burn - 2, 1d8 cold": "2d6-2 fire | 1d8 cold",
      "2d6 fire DC 15 - 2, 1d8 cold": "2d6-2 fire | 1d8 cold",
      "2d6 fire + 1d8 cold AC 15 - 17": "2d6 fire | 1d8 cold",
      "2d6 fire minus 2": "2d6-2 fire",
      // "plus" and "minus" are signs before the type or the name is read.
      "1d8+3 minus 2 slashing": "1d8+3-2 slashing",
      "1d8+3 plus 1d4 minus 2 slashing": "1d8+3+1d4-2 slashing",
      "minus 2 + 1d8 fire": "-2+1d8 fire",
      "1d8 minus 2": "1d8-2",
      "1d20+5 minus 2": "1d20+5-2",
      "1d20+5 minus 2 cover": '1d20+5-2 "cover"',
      "1d8 minus2": "1d8-2",
      "1d8+3 minus2 slashing": "1d8+3-2 slashing",
      "1d8 fire plus1d4": "1d8+1d4 fire",
      "1d8 fire minus a d4": "1d8-1d4 fire",
      "1d8 minus 2nd try": '1d8 "minus 2nd try"',
      "1d8 minus dq8": "Not understood: minus dq8",
      "1d20 adv minus 2": "1d20-2",
      "1d20 adv - 2": "1d20-2",
      // As "- 2 cover" after a name: a dash and more of the name, so nothing is taken off.
      "1d20+5 longsword - 2 cover": '1d20+5 "longsword - 2 cover"',
      "1d20+5 longsword minus 2 cover": '1d20+5 "longsword minus 2 cover"',
      // After the dice a save is rolled against, a word and a number describe them. An operator or more dice are the save's.
      "1d20+5 save vs 4d6 poison minus 3": '1d20+5 "save vs 4d6 poison minus 3"',
      "1d20+5 save vs 4d6 poison plus 3": '1d20+5 "save vs 4d6 poison plus 3"',
      "1d20+5 save vs 4d6 poison - 3": "Not understood: save vs 4d6 poi\u2026",
      "1d20+5 save vs 4d6 poison plus 1d4 bless": "Not understood: save vs 4d6 poi\u2026",
      "1d20+5 save vs 4d6 poison minus 1d4 bane": "Not understood: save vs 4d6 poi\u2026",
      "1d20+5 save vs poison minus 2": '1d20+5-2 "save vs poison"',
      "1d8+3 slashing - 2 targets": "1d8+3-2 slashing",
      "1d20+5 longsword, -2 cover": '1d20+5 "longsword, -2 cover"',
      "2d6 fire + 3 + 1d8 cold": "2d6+3 fire | 1d8 cold",
      "2d6 fire+3+1d8 cold": "2d6+3 fire | 1d8 cold",
      "2d6 fire plus 3 + 1d8 cold": "2d6+3 fire | 1d8 cold",
      "2d6 fire - 3 + 1d8 cold": "2d6-3 fire | 1d8 cold",
      "2d6 fire + 1d8+3 cold": "2d6 fire | 1d8+3 cold",
      "2d6 fire + 3-1d8 cold": "Not understood: cold",
      // A die with sides that are none.
      "2d6 fire + dX cold": "Not understood: + dX cold",
      "2d6 fire + dQ cold": "Not understood: + dQ cold",
      "2d6 fire + dQ": "Not understood: + dQ",
      "2d6 fire - dQ cold": "Not understood: - dQ cold",
      "2d6 fire, dQ cold": "Not understood: , dQ cold",
      "2d6 fire and d# cold": "Not understood: and d# cold",
      "2d6 fire and 2dQQ cold": "Not understood: and 2dQQ cold",
      "2d6 fire + dl0 cold": "Not understood: + dl0 cold",
      "2d6 fire + dr cold": "Not understood: + dr cold",
      "2d6 fire + d0 cold": "Not understood: + d0 cold",
      "2d6 fire + d1 cold": "Not understood: + d1 cold",
      "2d6 fire + d5000 cold": "Not understood: + d5000 cold",
      "2d6 fire + 1d8 cold + dQ acid": "Not understood: + dQ acid",
      "2d6 fire, dQ + 1 cold": "Not understood: , dQ + 1 cold",
      "2d6 fire with a dQ cold": "Not understood: with a dQ cold",
      "2d6 fire, ld8": "Not understood: , ld8",
      // A letter that slipped into a die, or a word of letters and digits an operator adds.
      "2d6 fire + sd8 cold": "Not understood: + sd8 cold",
      "2d6 fire + dq8 cold": "Not understood: + dq8 cold",
      "2d6 fire \u2212 sd8": "Not understood: \u2212 sd8",
      "2d6 fire minus 2dq8 cold": "Not understood: - 2dq8 cold",
      "2d6 fire + a sd8": "Not understood: + a sd8",
      "2d6 fire, sd8 cold": "Not understood: , sd8 cold",
      "2d6 fire and dq8+1 cold": "Not understood: and dq8+1 cold",
      "1d20+5 Stealth + DC15": "Not understood: Stealth + DC15",
      "1d20+5 save, DC15 cold": '1d20+5 "save, DC15 cold"',
      "2d6 fire, sd8": '2d6 "fire, sd8"',
      // Words that begin with a d are words.
      "2d6 fire + DC 15 save": '2d6 "fire + DC 15 save"',
      "1d20+5 History, D&D lore": '1d20+5 "History, D&D lore"',
      "1d20+5 History + D&D5e lore": '1d20+5 "History + D&D5e lore"',
      "1d20+5 Stealth, DC15": '1d20+5 "Stealth, DC15"',
      "1d20+5 Persuasion and D": '1d20+5 "Persuasion and D"',
      "1d20+5 Perception - odd noise": '1d20+5 "Perception - odd noise"',
      "1d20+5 attack + 2nd try": '1d20+5 "attack + 2nd try"',
      "2d6 fire + 1d8 cold burn + 2nd hit": "2d6 fire | 1d8 cold",
      "2d6 fire AD&D & d10 cold": "2d6 fire | 1d10 cold",
      "2d6 fire and drow poison": '2d6 "fire and drow poison"',
      "2d6 fire, dead goblins": '2d6 "fire, dead goblins"',
      "2d6 fire, d\u2019Artagnan": '2d6 "fire, d\u2019Artagnan"',
      "2d6 fire + 1d8 cold with DM fiat": "2d6 fire | 1d8 cold",
      "2d6 fire damage, 3days later": "2d6 fire",
    };
    for (const [text, reading] of Object.entries(table)) assert.equal(read(text), reading, text);
  });

  test("whatever parts are typed, every die and number is rolled once or none is", () => {
    let seed = 7;
    const pick = <T,>(from: readonly T[]): T => {
      seed = (seed * 48271) % 2147483647;
      return from[seed % from.length]!;
    };
    const dice = (formula: string) => (formula.match(/[+-]?(?:\d*d\d+|\d+)/g) ?? []).map((term) => term.replace(/^\+/, "").replace(/^d/, "1d")).sort();
    let read = 0;
    for (let i = 0; i < 4000; i++) {
      const terms = [pick(["2d6", "1d8+3", "1d10-1"])];
      let text = `${terms[0]} ${pick(["fire", "slashing damage", "cold dmg"])}${pick(["", " blade", " Longsword +1", " (hot)"])}`;
      for (let n = 1 + (i % 3); n > 0; n--) {
        const join = pick([" + ", "+", ", ", " and ", " plus ", " with ", " with a "]);
        // After a name, a tight "+3" is the name's.
        const part = pick(["1d6", "d4", "2d8+2", "3d4", ...(join === "+" ? [] : ["3 + 1d6"])]);
        terms.push(...part.split(" + "));
        text += `${join}${part}${pick([" acid", " thunder damage", "", " necrotic hex", " hex necrotic", " sneak attack", " cld", " dX", " for 1d4 rounds", " + dX", " or 1d6"])}`;
      }
      const typed = typedRolls(text);
      if (!typed.ok) continue;
      read++;
      assert.deepEqual(typed.rolls.flatMap((r) => dice(r.formula)).sort(), terms.flatMap(dice).sort(), text);
    }
    assert.ok(read > 1000, `${read} of 4000 were read`);
  });

  /** Names that are no dice, though they hold a D, a number or both. */
  const NAMES = ["D&D lore", "AD&D", "D&D 5e", "D&D5e rules", "DC 15", "2nd try", "d'oh", "D. Smith", "D-Day", "DM's call", "old blade"];
  /** Names whose first word mixes letters and digits, as a die with a slip does. */
  const MIXED_NAMES = ["DC15 save", "Red12", "5ft reach"];
  /** What a formula adds up, whatever way it is written: "+3+1D%" and "1d100 + 3" are the same sum. Each die keeps its count, its sides and what it keeps, and 3d6 that drops its lowest keeps the two highest. */
  const sum = (formula: string) => (formula.toLowerCase().replace(/\s/g, "").replaceAll("\u2212", "-").replaceAll("d%", "d100").match(/-?(?:\d*d\d+(?:[kd][hl]\d?)?|\d+)/g) ?? [])
    .map((term) => term.replace(/^(-?)d/, "$11d").replace(/[kd][hl]$/, "$&1").replace(/(\d+)(d\d+)d([hl])(\d)$/, (_, count, sides, dropped, n) => `${count}${sides}k${dropped === "l" ? "h" : "l"}${count - n}`))
    .sort()
    .join(" ");

  test("texts built from parts roll what the parts add up to, or refuse where a part says so", () => {
    let seed = 11;
    const pick = <T,>(from: readonly T[]): T => {
      seed = (seed * 48271) % 2147483647;
      return from[seed % from.length]!;
    };
    const oneIn = (n: number) => pick(Array.from({ length: n }, (_, k) => k)) === 0;
    const tally = { sums: 0, worded: 0, refusals: 0 };
    for (let i = 0; i < 20000; i++) {
      let text = "";
      let refused = false;
      let type = "";
      let named = false;
      let bare = false;
      let firstNamed = false;
      let before = "";
      // Dice before the end with no word after them, which words such as "drop lowest" may mean as well.
      let open = false;
      let said = false;
      let anyInWords = false;
      // Where no part names a type, only an operator or a sign adds, and the sum has no type.
      const plain = i % 4 === 0;
      let plainRefused = false;
      const sums = new Map<string, string[]>();
      const add = (terms: readonly string[]) => sums.set(type, [...(sums.get(type) ?? []), ...terms]);
      for (let n = 0; n < 2 + (i % 3); n++) {
        // Dice and an operator after dice with no word between them are one formula, which a part's own terms cover.
        let join: string = n === 0 ? "" : pick([", ", ",", "; ", " & ", " and ", ", and ", " and a ", " with ", ...(bare ? [] : [" + ", "+", " - ", " \u2212 ", " plus ", " minus "])]);
        // An operator is the sign of what follows it. After a comma or a word, a part has a sign of its own.
        const operator = /[-+\u2212]|plus|minus/.exec(join)?.[0];
        // Two operators in a row are none that anybody means.
        const twice = operator !== undefined && oneIn(24);
        if (twice) {
          join += pick(["+", "-", "+ ", "- ", "plus ", "minus "]);
          refused = true;
        }
        const sign = operator === undefined && !join.endsWith("a ") ? pick(["", "+", "-"]) : operator === "+" || operator === "plus" || operator === undefined ? "+" : "-";
        const flat = `${pick([1, 2, 3, 5, 12])}`;
        const sides = pick([4, 6, 8, 10, 12, 20, "%"]);
        // The words after a first lone d20 are the name of a test, so none of them is a type.
        const count = n === 0 && sides === 20 && !plain ? "2" : pick(["", "1", "2", "3"]);
        const letter = pick(["b", "q", "s", "w", "z"]);
        const slips = ["dQ", "d", "2dd8", "1dx", "3d", "ld8", "dl0", `${count}${letter}d${sides}`, `${count}d${letter}${sides}`];
        // With no type anywhere, only a slip that holds a digit and stands after an operator is told from a name.
        const slip = n > 0 && !text.endsWith("D") && (!plain || operator !== undefined) && oneIn(16) ? pick(plain ? slips.filter((word) => /[\d%]/.test(word)) : slips) : undefined;
        // A d20 of which one is kept is a test as well.
        const keep = (count === "2" || count === "3") && !(n === 0 && sides === 20 && !plain) ? pick(["", "", "", "kh1", "kl1", "kh", "dh1", "dl1", "dl"]) : "";
        const die = slip ?? `${count}d${sides}${keep}`;
        const [head, ...tail] = pick([[die], [flat, `+${die}`], [die, `+${flat}`], [die, `-${flat}`], [die, `+${flat}`, "-1d4"], [flat, `+${die}`, "+2d6"], ...(n > 0 ? [[flat]] : [])]);
        const number = tail.length === 0 && head === flat;
        // After an operator a slip refuses alone where it holds a digit. Else it stands right before a type: after a comma, "dQ" alone could be a name.
        const hasType: boolean = !plain && ((n === 0 && !oneIn(4)) || (slip !== undefined && !(operator !== undefined && /[\d%]/.test(slip))) || oneIn(2));
        const ownType = hasType ? pick(["fire", "cold", "acid", "necrotic"]) : undefined;
        // A number before a name may count it: "- 2 goblins", "+1 longsword".
        const name = !number && oneIn(3) ? pick([...NAMES, ...MIXED_NAMES]) : "";

        // What is dropped or kept can be said in words: right after its die, after the numbers and dice joined to it, or after the names.
        const inWords = slip === undefined && !number && keep !== "" && oneIn(2) ? pick(["die", "sum", "names"] as const) : undefined;
        const keepWords = () => {
          // "best" and "worst" start names, so before one they leave the dice open.
          const plainly = name !== "" && inWords !== "names";
          const [verb, which] = [keep[0] === "k" ? pick(["keep", "keeping"]) : pick(["drop", "drops", "dropping"]), keep[1] === "h" ? pick(["highest", plainly ? "highest" : "best"]) : pick(["lowest", plainly ? "lowest" : "worst"])];
          const words = `${verb} ${pick(["", "the ", "1 ", "the one "])}${which}${pick(["", " die", " roll"])}`;
          return pick([` ${words}`, `, ${words}`, ` (${words})`]);
        };
        anyInWords ||= inWords !== undefined;
        const typedDie = inWords ? die.slice(0, -keep.length) : die;
        const asTyped = (term: string) => (inWords && term.endsWith(die) ? `${typedDie}${inWords === "die" ? keepWords() : ""}` : term);

        // "drop lowest-1" may count the dice.
        const gap = inWords === "die" ? " " : pick(["", " "]);
        // A tight "+3" after a name is a magic item's, and "3 targets" after a comma counts them.
        if (join === "+" && named) join = " + ";
        if (number) join = join.replace(/a $/, "");
        // Every sign can be a word.
        const word = oneIn(4);
        const written = operator !== undefined || join.endsWith("a ") ? "" : word && sign !== "" ? (sign === "-" ? "minus " : "plus ") : number && sign !== "-" ? "+ " : sign;
        text += join + written;
        // A comma glued to the first formula is a typo.
        if (n === 1 && bare && !said && /^[,;]/.test(join)) refused = true;
        if (n > 0) {
          // After a comma, dice with no sign may be another roll.
          if (operator === undefined && written === "") plainRefused = true;
          // "DC 15 - 2" may take the 2 off the DC.
          if (head === flat && before === "DC 15") plainRefused = true;
        }
        text += [asTyped(head!), ...tail.map((term) => `${word ? (term[0] === "-" ? " minus " : " plus ") : `${gap}${term[0]}${gap}`}${asTyped(term.slice(1))}`)].join("");
        // Words after several dice do not say which of them they mean.
        const joined: boolean = open && !/[,;]/.test(join);
        const others = tail.some((term) => /d/.test(term) && !term.endsWith(die));
        if (inWords && (joined || (inWords !== "die" && others))) refused = true;
        if (inWords === "sum") text += keepWords();
        const words = [ownType && `${ownType}${pick(["", "", " damage", " dmg"])}`, name && oneIn(5) ? `(${name})` : name];
        if (slip === undefined && oneIn(4)) words.reverse();
        text += words.filter(Boolean).map((word) => ` ${word}`).join("");
        if (inWords === "names") text += keepWords();
        if (oneIn(8)) text = text.toUpperCase();
        // A number taken off before a word counts for nothing beside parts that are added.
        if (name !== "" && slip === undefined && oneIn(16)) {
          text += pick([" - 2 cover", " \u2212 5 weak", ", -1 prone", " minus 2 cover"]);
          refused = true;
        }
        named = name !== "";
        if (n === 0) firstNamed = named;
        bare = !named && ownType === undefined;
        before = name;
        said = inWords === "sum" || inWords === "names" || (inWords === "die" && [head, ...tail].at(-1)!.endsWith(die));
        open = bare && !said && (others || (joined && inWords !== "die") || (!number && slip === undefined && keep === ""));

        const first = `${sign === "-" ? "-" : ""}${head}`;
        // An operator adds a number that leads to the part before it.
        const leads = operator !== undefined && head === flat && tail.length > 0;
        if (leads) add([first]);
        const own = leads ? tail : [first, ...tail];
        if (slip !== undefined && !number) refused = true;
        // Another lone d20 is a test of its own.
        if ((n > 0 || !plain) && [first, ...tail].some((term) => /^\+?(?:1?d20|2d20[kd][hl]1?|3d20k[hl]1?)$/.test(term))) refused = true;
        // What is taken away has no type of its own.
        if (ownType !== undefined && own[0]!.startsWith("-") && (head !== flat || number)) refused = true;
        type = ownType ?? type;
        add(own);
      }
      const [firstType] = [...sums.keys()].filter(Boolean);
      const early = sums.get("");
      if (firstType === undefined) refused ||= plainRefused;
      else if (early) {
        // The first dice go with the first type after them, unless they have a name of their own.
        refused ||= firstNamed;
        sums.delete("");
        const types = [...sums].map(([of, terms]) => [of, of === firstType ? [...early, ...terms] : terms] as const);
        sums.clear();
        for (const [of, terms] of types) sums.set(of, [...terms]);
      }
      // A number of a type with no dice is no roll.
      if ([...sums.values()].some((terms) => !terms.join("").includes("d"))) refused = true;
      const typed = typedRolls(text);
      if (refused) {
        assert.equal(typed.ok, false, `${text} is refused`);
        tally.refusals++;
        continue;
      }
      assert.deepEqual(typed.ok ? typed.rolls.map((roll) => [roll.type ?? "", sum(roll.formula)]) : typed.error, [...sums].map(([of, terms]) => [of, sum(terms.join(" ").replace(/ (?=[^-+])/g, "+"))]), text);
      tally.sums++;
      if (anyInWords) tally.worded++;
    }
    assert.ok(tally.sums > 6000 && tally.worded > 500 && tally.refusals > 7000, JSON.stringify(tally));
  });

  test("a name takes nothing from its roll, and refuses it only where an operator adds a word that could be a die", () => {
    for (const roll of ["1d20+5 History", "1d20 Stealth", "2d6 fire", "2d6+3 slashing damage", "1d8 Longsword"]) {
      for (const join of [", ", " and ", " + ", " - ", " \u2212 ", " plus ", " minus ", "; ", " & ", " with ", " ", " ("]) {
        for (const name of [...NAMES, ...MIXED_NAMES]) {
          const text = `${roll}${join}${name}${join === " (" ? ")" : ""}`;
          const typed = typedRolls(text);
          if (MIXED_NAMES.includes(name) && /[-+\u2212]|plus|minus/.test(join)) assert.equal(typed.ok, false, `${text} is refused`);
          else assert.deepEqual(typed.ok ? typed.rolls.map((r) => sum(r.formula)) : typed.error, [sum(roll.split(" ")[0]!)], text);
        }
      }
    }
  });

  test("dice that only say what the roll is for stay its name, and the roll is whole", () => {
    for (const text of [
      "1d100 on the d100 table",
      "1d100 d% wild magic table",
      "1d20+5 d20 table lookup",
      "1d4 on the d20 chaos table",
      "1d10+2 hit die d10",
      "1d6 Bardic Inspiration d6",
      "1d20+3 save vs 8d6 fire",
      "1d20+3 save vs. the 8d6+4 fire breath",
      "1d20+3 save vs Fireball 8d6",
      "1d20+3 save vs 4d6 fire and 4d6 cold",
      "1d20+3 DEX save or take 8d6 fire",
      "1d20+3 DEX save for half of 8d6 fire",
      "1d20+2 concentration against 2d6 fire damage",
      "1d8+3 Longsword or 1d10+3 two-handed",
      "1d10 instead of 1d8",
      "1d6 goblins in 1d4 hours",
      "1d20 AC 15 - 17",
    ]) {
      const [formula] = text.split(" ");
      assert.deepEqual(sentFor(text), { formula, label: text.slice(formula!.length + 1), sources: [] }, text);
    }
    assert.equal(sentFor("2d6 poison damage for 1d4 rounds").type, "poison");
  });

  test("dice that are no part of the roll, or may be of another, refuse it", () => {
    for (const text of [
      "1d20+5 attack + d20 bless",
      "1d20+5 attack, d20 bless",
      "1d20+5 attack, 1d4 bless",
      "1d20+5 attack with 1d4 bless",
      "1d20+5 attack and d20",
      "1d20+5 with a d20 from Luck",
      "1d20+5 Bless d4",
      "1d20+5 Longsword 1d8+3 slashing",
      "1d20+5 attack vs goblin 1d8+3",
      "1d20+5 grapple vs 1d20+3",
      "1d20+5 grapple vs d20+3",
      "1d6 vs 1d6",
      "1d6+3 Shortsword 1d6 Sneak Attack",
      "1d6 goblins, 1d4 wolves",
      "1d6 goblins and 1d4 wolves",
      "1d20+5 longsword + 1d8+3 slashing",
      "1d20+5 longsword + 1d8+3 damage",
      "1d20+3 save for half damage + 1d8 damage",
      "1d20+7 Fire Bolt + 1d10 fire",
      "1d8+3 longsword + 1d4 healing",
      "1d8+3 longsword damage + 1d4 temp hp",
      "2d4+2 healing + 1d8 damage",
      "1d6 goblins + 1d4 rounds",
      "1d8+3 longsword or 1d10+3 two-handed + 2d6 sneak attack",
      "1d20+3 save for Bob with 1d4 bless",
      "1d20+3 save vs 8d6 fire + 1d4 bless",
      "1d20+3 save vs 8d6 + 1d4 bless",
      "1d20+3 save vs 8d6 fire + 2",
      "1d20 save DC 15 - 2",
      "1d20 save DC 15 -2",
    ]) {
      const typed = typedRolls(text);
      assert.ok(!typed.ok && /^(?:Not understood: |Two rolls\. |Roll these )/.test(typed.error), text);
    }
    assert.deepEqual(severalFor("2d6 fire d6 cold").rolls, ["2d6 fire", "1d6 cold"], "a die of the size rolled still reads as a part");
  });

  test("dice with a slip in them, joined to the roll, refuse it", () => {
    for (const [text, words] of [
      ["2d6 fire + dX cold", "+ dX cold"],
      ["2d6 fire + 1dx cold", "+ 1dx cold"],
      ["2d6 fire + d cold", "+ d cold"],
      ["2d6 fire + ld8 cold", "+ ld8 cold"],
      ["2d6 fire and 2dd8 cold", "and 2dd8 cold"],
      ["2d6 fire, 3d cold", ", 3d cold"],
      ["2d6 fire - xd6", "- xd6"],
      ["2d6 fire + xd", "+ xd"],
      ["2d6 fire + ?sd8", "+ ?sd8"],
      ["1d20+5 attack + dX", "attack + dX"],
    ] as const) assert.deepEqual(typedRolls(text), { ok: false, error: `Not understood: ${words}` }, text);
    for (const text of ["2d6 fire + burn", "2d6 fire and damage", "1d20+5 STR + DEX", "1d20+5 1st and 2nd attack", "1d20 fu44a-d"]) assert.ok(typedRolls(text).ok, text);
  });

  test("words that only look like more stay the roll's name", () => {
    for (const text of ["1d20+6 Longsword +1", "1d8+4 slashing Longsword +2", "1d20+5 Longsword (1d8+3 slashing)", "1d20+5 Stealth - 2 goblins", "1d20+5 ward, 3 cold goblins", "2d6 Fire Bolt 2nd level", "2d6 fire 3 targets", "1d20+5 save DC 15", "1d20 AC 15-17", "1d6 x2 damage", "1d20 fu44a closed", "1d6 ra-1", "4d6 Fire and cold"]) {
      const typed = typedRolls(text);
      assert.ok(typed.ok && typed.rolls.length === 1, text);
      assert.equal(typed.rolls[0]!.label, text.slice(text.indexOf(" ") + 1), text);
    }
    assert.deepEqual(typedRolls(`1d20 ${"x".repeat(61)}`), { ok: false, error: "Label: 60 characters at most." });
    const long = "1d6 bludgeoning damage + 1d6 lightning damage + 1d6 necrotic damage + 1d6 force damage";
    assert.equal(severalFor(long).rolls.length, 4, "several types may be longer than a label");
  });

  test("Again sends the formula as asked, the mode beside it", () => {
    assert.equal(askedFormula({ formula: "2d20kh1+5", mode: "adv" }), "1d20+5");
    assert.equal(askedFormula({ formula: "2d20kl1+5+1d4", mode: "dis" }), "1d20+5+1d4");
    assert.equal(askedFormula({ formula: "4d6kh3" }), "4d6kh3");
    assert.equal(askedFormula({ formula: "2d6 words" }), null);
    // A critical hit's damage goes again as asked, marked critical, whatever rule it was rolled under (the critical hit rules addendum).
    assert.deepEqual(askedRoll({ formula: "4d6+3", crit: "rollTwice" }), { formula: "2d6+3", critical: true });
    assert.deepEqual(askedRoll({ formula: "1d8+4+3d6", crit: "maxPlusRoll" }), { formula: "1d8+4+3d6", critical: true });
    assert.deepEqual(askedRoll({ formula: "4d6+3" }), { formula: "4d6+3" }, "a line from before the setting rolls its doubled dice again");
    assert.deepEqual(askedRoll({ formula: "2d20kh1+5", mode: "adv" }), { formula: "1d20+5" });
  });

  test("the history keeps 20 different texts, newest first, and Up and Down walk it back to the draft", () => {
    let history: string[] = [];
    for (let i = 0; i < 25; i++) history = withHistory(history, `${i}d6`);
    assert.equal(history.length, 20);
    assert.equal(history[0], "24d6");
    history = withHistory(history, " 10d6 ");
    assert.equal(history[0], "10d6");
    assert.equal(history.filter((t) => t === "10d6").length, 1);
    assert.equal(stepHistory(history, -1, "up"), 0);
    assert.equal(stepHistory(history, 0, "up"), 1);
    assert.equal(stepHistory(history, 19, "up"), 19);
    assert.equal(stepHistory(history, 0, "down"), -1, "past the newest, back to what was being typed");
    assert.equal(stepHistory(history, -1, "down"), -1);
  });
});

describe("a tag's receipt (docs/design/design-v1-dice.md 8.7)", () => {
  function tracker(log: LogEntry[] = [], lookup: () => Promise<ReceiptLookup> = () => Promise.resolve({ parts: [] })) {
    const t = new ReceiptTracker();
    t.env = { lookup, log: () => log };
    return t;
  }

  test("sending until answered, committed with the tag's lines, refused with its words", () => {
    const line = entry(dice({ tag: "T" }));
    const t = tracker([line]);
    t.sending("T", 0);
    assert.deepEqual(t.state("T"), { state: "sending" });
    t.answer("T", 0, "taken");
    assert.deepEqual(t.state("T"), { state: "committed", lines: [line] });
    t.sending("R", 0);
    t.answer("R", 0, "refused", { code: "forbidden", message: "You roll only for your own creatures.", text: "You roll only for your own creatures." });
    assert.equal(t.state("R")?.state, "refused");
  });

  test("receipt lookups preserve the maximum committed sequence, including parts discovered after reload", async () => {
    const line = { ...entry(dice({ tag: "sequence" })), id: "999:0" };
    const t = tracker([line], async () => ({ parts: [
      { part: 0, state: "committed", seq: 9, lines: [line] },
      { part: 1, state: "committed", seq: 14, lines: [] },
      { part: 2, state: "refused", code: "invalid", message: "No roll." },
    ] }));
    await t.lookup("sequence");
    const state = t.state("sequence");
    assert.equal(state?.state, "committed");
    assert.ok(state?.state === "committed");
    assert.equal(state.seq, 14, "lookup sequence wins over unrelated or pruned log ids");
  });

  test("live and swallowed answers capture the confirmed sequence without inferring it from log ids", () => {
    const line = { ...entry(dice({ tag: "live", part: 1 })), id: "1000:0" };
    const t = tracker([line]);
    let confirmed = 7;
    t.env!.seq = () => confirmed;
    t.sending("live", 0);
    t.sending("live", 1);
    t.answer("live", 0, "taken");
    confirmed = 12;
    t.answer("live", 1, "unknown", undefined, "snapshot");
    assert.deepEqual(t.state("live"), { state: "committed", lines: [line], seq: 12 });
    confirmed = 30;
    assert.deepEqual(t.state("live"), { state: "committed", lines: [line], seq: 12 }, "later room traffic does not rewrite the receipt's coverage");
    const without = tracker([line]);
    without.answer("live", 1, "unknown", undefined, "snapshot");
    assert.deepEqual(without.state("live"), { state: "committed", lines: [line] }, "a log id is never a substitute for confirmed sequence");
    without.env!.seq = () => 40;
    without.answer("live", 0, "taken");
    assert.deepEqual(without.state("live"), { state: "committed", lines: [line] }, "partial sequence knowledge does not claim coverage for every committed part");
  });

  test("live refusals retain their confirmed sequence while lookup refusals claim none", async () => {
    const refusal = { code: "invalid" as const, message: "The request changed.", text: "Not saved. The request changed." };
    const t = tracker();
    let confirmed = 11;
    t.env!.seq = () => confirmed;
    t.answer("refused", 0, "refused", refusal);
    confirmed = 15;
    t.answer("refused", 1, "refused", refusal);
    assert.deepEqual(t.state("refused"), { state: "refused", code: "invalid", message: refusal.message, text: refusal.message, seq: 15 });
    const reloaded = tracker([], async () => ({ parts: [{ part: 0, state: "refused", code: "invalid", message: refusal.message }] }));
    reloaded.env!.seq = () => 20;
    await reloaded.lookup("refused");
    assert.deepEqual(reloaded.state("refused"), { state: "refused", code: "invalid", message: refusal.message, text: refusal.message });
  });

  test("a group reads as its least settled part, and committed with the refusals of others", () => {
    const t = tracker([entry(dice({ tag: "G" }))]);
    t.sending("G", 0);
    t.sending("G", 1);
    t.answer("G", 0, "taken");
    assert.equal(t.state("G")?.state, "sending");
    t.answer("G", 1, "refused", { code: "quota", message: "You are going too fast. Wait a few seconds.", text: "Not saved. You are going too fast. Wait a few seconds." });
    const state = t.state("G");
    assert.ok(state?.state === "committed" && state.refused?.message.startsWith("You are going"));
  });

  test("a refusal reads in the server's words, never the store's \"Not saved.\" (LP7-DICE-3)", () => {
    const t = tracker();
    t.sending("Q", 0);
    t.answer("Q", 0, "refused", { code: "quota", message: "You are going too fast. Wait a few seconds.", text: "Not saved. You are going too fast. Wait a few seconds." });
    const state = t.state("Q");
    assert.ok(state?.state === "refused");
    assert.equal(state.text, "You are going too fast. Wait a few seconds.");
    assert.equal(refusalWords({ text: "Not saved. It was settled meanwhile.", message: "It was settled meanwhile." }), "It was settled meanwhile.");
    assert.equal(refusalWords({ text: "Not saved.", message: "" }), "Not saved.", "words with nothing after them stay");
  });

  test("an answer a snapshot swallowed is found in the log, or looked up once, and missing reads unknown", async () => {
    const line = entry(dice({ tag: "S" }));
    const found = tracker([line]);
    found.sending("S", 0);
    found.answer("S", 0, "unknown", undefined, "snapshot");
    assert.equal(found.state("S")?.state, "committed");
    let asked = 0;
    const lost = tracker([], () => {
      asked++;
      return Promise.resolve({ parts: [] });
    });
    lost.sending("L", 0);
    lost.answer("L", 0, "unknown", undefined, "expired");
    assert.equal(lost.state("L")?.state, "checking");
    await lost.lookup("L");
    assert.equal(lost.state("L")?.state, "unknown");
    await lost.lookup("L");
    assert.equal(asked, 1, "looked up once");
  });

  test("after a reconnect, each part settles from its own line, so another part's line never commits a refused one", async () => {
    const first = entry(dice({ tag: "G", part: 0 }));
    let asked = 0;
    const t = tracker([first], () => {
      asked++;
      return Promise.resolve({ parts: [{ part: 0, state: "committed", seq: 1, lines: [first] }, { part: 1, state: "refused", code: "forbidden", message: "You roll only for your own creatures." }] });
    });
    t.sending("G", 0);
    t.sending("G", 1);
    t.answer("G", 0, "unknown", undefined, "snapshot");
    t.answer("G", 1, "unknown", undefined, "snapshot");
    assert.equal(t.state("G")?.state, "checking", "part 1 has no line of its own, so it is looked up");
    await t.lookup("G");
    const state = t.state("G");
    assert.ok(state?.state === "committed" && state.refused?.code === "forbidden", "committed beside the refusal of part 1");
    assert.equal(state.seq, 1, "lookup adds the confirmed sequence to a part already found in the snapshot log");
    assert.deepEqual(state.lines, [first]);
    assert.equal(asked, 1);
  });

  test("after a reconnect, a part the server never got stays unknown beside a committed one", async () => {
    const first = entry(dice({ tag: "H", part: 0 }));
    const t = tracker([first], () => Promise.resolve({ parts: [{ part: 0, state: "committed", seq: 1, lines: [first] }] }));
    t.sending("H", 0);
    t.sending("H", 1);
    t.answer("H", 0, "unknown", undefined, "snapshot");
    t.answer("H", 1, "unknown", undefined, "snapshot");
    await t.lookup("H");
    assert.equal(t.state("H")?.state, "unknown", "never committed on part 0's line");
  });

  test("a group's lines are every committed part's, kept and live merged by entry, the live one winning, in log order", async () => {
    const lines = [0, 1, 2].map((part) => entry(dice({ tag: "E", part })));
    const log = [...lines];
    const t = tracker(log);
    for (const part of [0, 1, 2]) t.sending("E", part);
    for (const part of [0, 1, 2]) t.answer("E", part, "taken");
    log.splice(0, 1);
    const trimmed = t.state("E");
    assert.ok(trimmed?.state === "committed");
    assert.deepEqual(
      trimmed.lines.map((l) => l.id),
      lines.map((l) => l.id),
      "trimming part 0's line from the live log loses nothing",
    );
    // A reload: the lookup holds every line, the live log only the newest, which may have changed since.
    const newer = { ...lines[2]!, at: "2026-10-17T21:00:00.000Z" };
    const reloaded = tracker([newer], () => Promise.resolve({ parts: lines.map((line, part) => ({ part, state: "committed" as const, seq: Number(line.id.split(":")[0]), lines: [line] })).reverse() }));
    await reloaded.lookup("E");
    const merged = reloaded.state("E");
    assert.ok(merged?.state === "committed");
    assert.deepEqual(merged.lines, [lines[0], lines[1], newer], "each line once, in log order, the live one in place of the kept");
  });

  test("a settled tag no surface shows is announced once, and one a surface showed never", () => {
    const t = tracker([entry(dice({ tag: "A" })), entry(dice({ tag: "B" }))]);
    t.sending("A", 0);
    t.answer("A", 0, "taken");
    const stop = t.watch("B");
    t.sending("B", 0);
    t.answer("B", 0, "taken");
    assert.deepEqual(
      t.unannounced().map((u) => u.tag),
      ["A"],
    );
    assert.deepEqual(t.unannounced(), []);
    stop();
    t.announced("B");
    assert.deepEqual(t.unannounced(), []);
  });
});

describe("the header line's roll (docs/design/design-v1-dice-ui.md 4.1)", () => {
  const bite = (type: string, extra: Partial<DiceRoll>): DiceRoll => ({ formula: "3d10+7", faces: [3, 6, 6], total: 22, label: `Bite critical damage, ${type}`, tokenId: "t1", ...extra });

  test("a damage of two types reads as its sum under their shared label, with both parts' dice and crit sums (LP8-COMBAT-1)", () => {
    const piercing = bite("piercing", { total: 52, crit: "maxPlusRoll" });
    const fire = bite("fire", { formula: "2d6", faces: [2, 6], total: 20, crit: "maxPlusRoll" });
    assert.deepEqual(headerRoll([piercing, fire]), { total: 72, label: "Bite critical damage", sums: "30 max + 22, 12 max + 8", dice: [piercing, fire], more: 0 });
  });

  test("a damage of two types rolled twice reads as its sum with no crit sums", () => {
    const piercing = bite("piercing", { formula: "6d10+7", faces: [7, 7, 6, 10, 7, 6], total: 50, crit: "rollTwice" });
    const fire = bite("fire", { formula: "4d6", faces: [3, 4, 3, 5], total: 15, crit: "rollTwice" });
    assert.deepEqual(headerRoll([piercing, fire]), { total: 65, label: "Bite critical damage", sums: null, dice: [piercing, fire], more: 0 });
  });

  test("any other line leads with its first roll and counts the rest", () => {
    const saves = [1, 2, 3].map((i): DiceRoll => ({ formula: "1d20+2", faces: [i], total: i + 2, label: "Dexterity save", tokenId: `g${i}` }));
    assert.deepEqual(headerRoll(saves), { total: 3, label: "Dexterity save", sums: null, dice: [saves[0]!], more: 2 });
    const crit: DiceRoll = { formula: "2d6+3", faces: [4, 6], total: 25, label: "Scimitar critical damage, slashing", crit: "maxPlusRoll" };
    assert.deepEqual(headerRoll([crit]), { total: 25, label: "Scimitar critical damage, slashing", sums: "12 max + 13", dice: [crit], more: 0 });
    assert.equal(headerRoll([]), null);
  });
});

describe("an answer's verdict on the header line (docs/design/design-v1-dice-ui.md 4.1)", () => {
  test("the pass or fail the viewer reads, after a natural 20 or 1 (LP8-COMBAT-3)", () => {
    assert.equal(answerVerdict({ formula: "1d20+1", faces: [12] }, "fail"), "Fail");
    assert.equal(answerVerdict({ formula: "1d20+7", faces: [10] }, "pass"), "Pass");
    assert.equal(answerVerdict({ formula: "1d20+2", faces: [20] }, "pass"), "Natural 20, Pass");
    assert.equal(answerVerdict({ formula: "2d20kh1+2", faces: [1, 1] }, "fail"), "Natural 1, Fail");
  });

  test("with pass or fail hidden from the player, only a natural 20 or 1", () => {
    assert.equal(answerVerdict({ formula: "1d20+1", faces: [12] }, undefined), null);
    assert.equal(answerVerdict({ formula: "1d20+1", faces: [20] }, undefined), "Natural 20");
  });
});
