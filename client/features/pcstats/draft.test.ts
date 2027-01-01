import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { FORMULA_ERRORS } from "#shared/dice/formula.ts";
import { BLOCK_SAVES_TOO_FAST, LIMITS, serializedBytes } from "#shared/limits.ts";
import type { PcRoll, PcStats } from "#shared/model.ts";
import { pcStatsPatchSchema, type DdbSyncPatch } from "#shared/protocol.ts";
import { hash12, rollHash } from "#shared/rules/pcSync.ts";
import { applyPcStatsPatch, EMPTY_PC_STATS, pcDerived } from "#shared/rules/pcStats.ts";
import { draftDirty, draftProblems, editedRoll, lateSaveText, mergeKeys, mergeRolls, mergeSaves, newRoll, openDraft, rollsOver, saveOutcome, savePatch, statsPatch, tidyPart, withAllBonus, withTotal, type PcDraft, type SheetRecord } from "./draft.ts";
import { rollReading, rollTitle } from "./reading.ts";

/** The stat block editor's draft (docs/design/design-v1-pc-stats.md 7.2). */

function stats(overrides: Partial<PcStats> = {}): PcStats {
  return { ...structuredClone(EMPTY_PC_STATS as PcStats), ...overrides };
}

const DEX16 = stats({ abilities: { str: 10, dex: 16, con: 10, int: 10, wis: 14, cha: 10 }, saves: ["dex"], skills: { perception: "prof" } });

function roll(overrides: Partial<PcRoll> = {}): PcRoll {
  return { id: "r", name: "Longsword", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", type: "slashing", mod: true }], ...overrides };
}

describe("totals", () => {
  test("a typed total keeps its difference from the rules as the adjustment, which a level change keeps", () => {
    const typed = withTotal(DEX16, 5, { kind: "save", ability: "dex" }, 8);
    assert.deepEqual(typed.adjust, { saves: { dex: 2 } });
    assert.equal(pcDerived(typed, 5).saves.dex.total, 8);
    assert.equal(pcDerived(typed, 9).saves.dex.total, 9, "a level-up moves the total and keeps the +2");
    const passive = withTotal(DEX16, 5, { kind: "passive" }, 10);
    assert.equal(passive.adjust.passive, -5);
    assert.equal(withTotal(DEX16, 5, { kind: "skill", skill: "stealth" }, 5).adjust.skills?.stealth, 2);
    assert.equal(withTotal(DEX16, 5, { kind: "init" }, 3).adjust.init, undefined, "the total the rules give stores no adjustment");
  });

  test("clearing a field sets its adjustment to 0, which is left out", () => {
    const typed = withTotal(withTotal(DEX16, 5, { kind: "save", ability: "dex" }, 8), 5, { kind: "save", ability: "con" }, 1);
    const cleared = withTotal(typed, 5, { kind: "save", ability: "dex" }, null);
    assert.deepEqual(cleared.adjust, { saves: { con: 1 } });
    assert.deepEqual(withTotal(cleared, 5, { kind: "save", ability: "con" }, null).adjust, {}, "an empty map goes too");
  });

  test("a total past the adjustments' bounds is held at the nearest the bounds allow", () => {
    const high = withTotal(DEX16, 5, { kind: "save", ability: "dex" }, 60);
    assert.equal(high.adjust.saves?.dex, 20);
    assert.equal(pcDerived(high, 5).saves.dex.total, 6 + 20);
    assert.equal(withTotal(DEX16, 5, { kind: "init" }, -40).adjust.init, -20);
  });

  test("spell numbers need a spellcasting ability, and All saves and All checks are bonuses of their own", () => {
    assert.equal(withTotal(DEX16, 5, { kind: "spellDc" }, 15), DEX16, "no spellcasting ability, no field");
    const caster = { ...DEX16, spellAbility: "wis" as const };
    assert.equal(withTotal(caster, 5, { kind: "spellDc" }, 15).adjust.spellDc, 15 - (8 + 2 + 3));
    assert.equal(withTotal(caster, 5, { kind: "spellAttack" }, 4).adjust.spellAttack, -1);
    assert.equal(withAllBonus(DEX16, "allSaves", 1).adjust.allSaves, 1);
    assert.deepEqual(withAllBonus(withAllBonus(DEX16, "allChecks", 2), "allChecks", null).adjust, {});
    assert.equal(withAllBonus(DEX16, "allSaves", 30).adjust.allSaves, 20);
  });
});

describe("the patch a Save sends", () => {
  test("only the parts that differ from the block the editor opened with, each whole, and null for an optional part taken away", () => {
    const base = { ...DEX16, jack: true as const };
    const draft = { ...base, saves: ["dex", "wis"] as PcStats["saves"], jack: undefined, alert: true as const };
    delete draft.jack;
    assert.deepEqual(statsPatch(base, draft), { saves: ["dex", "wis"], jack: null, alert: true });
    assert.deepEqual(statsPatch(base, structuredClone(base)), {});
  });

  test("a character with a block gets the changed parts and the level, and nothing when nothing changed", () => {
    const { draft: opened, had } = openDraft({ stats: DEX16, level: 5 });
    assert.equal(had, true);
    assert.equal(savePatch(opened, had, opened), null);
    assert.equal(draftDirty(opened, opened), false);
    const draft: PcDraft = { stats: { ...DEX16, skills: { stealth: "expert" } }, level: 6 };
    assert.deepEqual(savePatch(opened, had, draft), { stats: { skills: { stealth: "expert" } }, level: 6 });
    assert.deepEqual(savePatch(opened, had, { stats: opened.stats, level: undefined }), { level: null });
    assert.equal(draftDirty(opened, draft), true);
  });

  test("a character without one always gets one, the empty block when nothing was typed, which is nothing to lose on close", () => {
    const { draft: opened, had } = openDraft({});
    assert.equal(had, false);
    assert.deepEqual(opened.stats, EMPTY_PC_STATS);
    assert.deepEqual(savePatch(opened, had, opened), { stats: {} });
    assert.equal(draftDirty(opened, opened), false);
    assert.deepEqual(savePatch(opened, had, { ...opened, stats: { ...opened.stats, saves: ["str"] } }), { stats: { saves: ["str"] } });
    const first = openDraft({ level: 3 });
    assert.deepEqual(savePatch(first.draft, first.had, first.draft, { level: 4 }), { stats: {} }, "someone else's level meanwhile stays");
  });
});

describe("a Save's scores, proficiencies, adjustments and defenses over the ones there now", () => {
  /** What the character holds once a Save of `draft`, opened on `opened`, lands over `live`. */
  const landed = (opened: PcStats, draft: PcStats, live: PcStats | undefined): PcStats => {
    const patch = savePatch({ stats: opened, level: 5 }, true, { stats: draft, level: 5 }, live ? { stats: live } : {});
    assert.ok(pcStatsPatchSchema.safeParse(patch!.stats).success, "the server takes it");
    return applyPcStatsPatch(live ?? stats(), patch!.stats!);
  };
  const scores = (over: Partial<PcStats["abilities"]>) => ({ ...EMPTY_PC_STATS.abilities, ...over });

  test("the DM's Wisdom 15 and Perception stay when the player, who opened before, saves Charisma and Arcana", () => {
    const opened = stats({ abilities: scores({ wis: 12, cha: 14 }), skills: { stealth: "expert" } });
    const dms = landed(opened, { ...opened, abilities: scores({ wis: 15, cha: 14 }), skills: { stealth: "expert", perception: "prof" } }, opened);
    const both = landed(opened, { ...opened, abilities: scores({ wis: 12, cha: 16 }), skills: { stealth: "expert", arcana: "prof" } }, dms);
    assert.deepEqual(both.abilities, scores({ wis: 15, cha: 16 }));
    assert.deepEqual(both.skills, { stealth: "expert", perception: "prof", arcana: "prof" });
  });

  test("one removal and one addition both hold, whichever is saved first", () => {
    const opened = stats({ saves: ["dex", "wis"], skills: { stealth: "prof" }, defenses: { fire: "resistant" }, adjust: { saves: { dex: 1 }, init: 2 } });
    const less = { ...opened, saves: ["wis" as const], skills: {}, defenses: {}, adjust: {} };
    const more: PcStats = { ...opened, saves: ["dex", "con", "wis"], skills: { stealth: "prof", arcana: "expert" }, defenses: { fire: "resistant", cold: "immune" }, adjust: { saves: { dex: 1, con: 3 }, init: 2, passive: 5 } };
    const want = { saves: ["con", "wis"], skills: { arcana: "expert" }, defenses: { cold: "immune" }, adjust: { saves: { con: 3 }, passive: 5 } };
    for (const [first, second] of [[less, more], [more, less]] as const) {
      const { saves, skills, defenses, adjust } = landed(opened, second, landed(opened, first, opened));
      assert.deepEqual({ saves, skills, defenses, adjust }, want);
    }
  });

  test("a value changed on both sides reads as the later Save has it, a removal too", () => {
    const opened = stats({ abilities: scores({ wis: 12 }), skills: { stealth: "prof" } });
    const live = stats({ abilities: scores({ wis: 15 }), skills: { stealth: "expert" } });
    const after = landed(opened, { ...opened, abilities: scores({ wis: 17 }), skills: {} }, live);
    assert.deepEqual([after.abilities.wis, after.skills], [17, {}]);
    assert.deepEqual(mergeKeys({ a: 1 }, { a: 2 }, {}), { a: 2 }, "one changed here and taken away there comes back");
    assert.deepEqual(mergeKeys({ a: 1 }, { a: 1, b: 2 }, {}), { b: 2 }, "one untouched here stays gone");
    assert.deepEqual(mergeSaves(["dex"], ["dex", "wis"], ["str"]), ["str", "wis"]);
  });

  test("the last adjustment of a kind takes its empty list with it, and only where nobody added another", () => {
    const opened = stats({ adjust: { skills: { arcana: 2 } } });
    const cleared = { ...opened, adjust: {} };
    assert.deepEqual(landed(opened, cleared, opened).adjust, {});
    assert.deepEqual(landed(opened, cleared, stats({ adjust: { skills: { arcana: 2, stealth: 1 } } })).adjust, { skills: { stealth: 1 } });
  });

  test("single values go alone, and two people adding a first block keep both", () => {
    const opened = stats();
    const after = landed(opened, { ...opened, alert: true, skills: { arcana: "prof" } }, stats({ spellAbility: "wis", critOn: 19, abilities: scores({ wis: 15 }) }));
    assert.deepEqual([after.alert, after.spellAbility, after.critOn, after.abilities.wis, after.skills], [true, "wis", 19, 15, { arcana: "prof" }]);
    const first = openDraft({});
    const patch = savePatch(first.draft, first.had, { ...first.draft, stats: stats({ abilities: scores({ cha: 16 }) }) }, { stats: stats({ abilities: scores({ wis: 15 }) }) });
    assert.deepEqual(patch, { stats: { abilities: scores({ wis: 15, cha: 16 }) } });
  });
});

describe("a Save's sync record over the one there now", () => {
  const scores = (over: Partial<PcStats["abilities"]>) => ({ ...EMPTY_PC_STATS.abilities, ...over });
  const at = "2026-12-31T20:00:00.000Z";
  const was = { at, base: { abilities: scores({}) }, rolls: {} };
  const { draft: opened, had } = openDraft({ stats: stats(), level: 5, ddbSync: was });
  const strong: PcDraft = { ...opened, stats: stats({ abilities: scores({ str: 16 }) }) };
  const sheet: SheetRecord = { mine: { base: { abilities: scores({ str: 16 }) }, rolls: {} }, made: { block: was, beside: was, resources: was }, beside: {}, resources: new Map() };
  const live = (dex: number) => ({ stats: stats({ abilities: scores({ dex }) }), level: 5, ddbSync: { at, base: { abilities: scores({ dex }) }, rolls: {} } });

  test("the block and the record both hold this Save's Strength and the re-sync's Dexterity", () => {
    const both = scores({ str: 16, dex: 18 });
    assert.deepEqual(savePatch(opened, had, strong, live(18), sheet), { stats: { abilities: both }, ddbSync: { base: { abilities: both }, rolls: {} } });
    assert.deepEqual(savePatch(opened, had, strong, { ...live(10), ddbSync: was }, sheet)?.ddbSync, sheet.mine, "nobody re-synced, so its own");
  });

  test("none goes where the one there already says it", () => {
    const there = { ...live(18), ddbSync: { at, base: { abilities: scores({ str: 16, dex: 18 }) }, rolls: {} } };
    assert.deepEqual(savePatch(opened, had, strong, there, sheet), { stats: { abilities: scores({ str: 16, dex: 18 }) } });
    assert.equal(savePatch(opened, had, opened, live(18), { ...sheet, mine: { base: was.base, rolls: {} } }), null, "nor a Save with nothing else");
  });
});

describe("a Save over a block removed since its editor opened", () => {
  const AT = "2026-12-31T20:00:00.000Z";
  const entries = (h: string) => ({ [hash12("s")]: { k: `w:${hash12("Longsword")}`, h: hash12(h) } });
  const synced = { at: AT, from: "12345678", base: { level: 3 }, rolls: entries("1") };
  const block = stats({ abilities: { ...EMPTY_PC_STATS.abilities, dex: 16 }, saves: ["dex"], jack: true, rolls: [roll({ id: "s" })] });
  const { draft: opened, had, ddbSync } = openDraft({ stats: block, level: 3, ddbSync: synced });
  const read = { from: "12345678", base: { level: 4 }, rolls: entries("2") };
  const sheet = (mine: DdbSyncPatch | null): SheetRecord => ({ mine, made: { block: ddbSync! }, beside: {}, resources: new Map() });
  const sharper: PcDraft = { ...opened, stats: { ...block, abilities: { ...block.abilities, dex: 18 } } };

  test("the whole draft goes, with its level and the record that tells its values apart, so the sheet comes back as it was typed", () => {
    const patch = savePatch(opened, had, sharper, {}, sheet(read))!;
    assert.deepEqual(applyPcStatsPatch(stats(), patch.stats!), sharper.stats);
    assert.deepEqual([patch.level, patch.ddbSync], [3, read], "its own read's record");
    assert.ok(pcStatsPatchSchema.safeParse(patch.stats).success);
    assert.deepEqual(savePatch(opened, had, sharper, {}, sheet(null))!.ddbSync, synced, "with no read, the one it opened with, from when that was synced");
    assert.equal("ddbSync" in savePatch(opened, had, sharper, {})!, false, "none where it had none");
  });

  test("the level goes also where it is there already, since that may change on the way, and one this draft never had takes no one's away", () => {
    assert.equal(savePatch(opened, had, sharper, { level: 3 })!.level, 3);
    assert.equal(savePatch(opened, had, sharper, { level: 2 })!.level, 3);
    assert.equal("level" in savePatch({ ...opened, level: undefined }, had, { ...sharper, level: undefined }, { level: 2 })!, false);
  });

  test("a level cleared here is cleared, the block's changes with it or alone, so no older Proficiency Bonus comes back", () => {
    for (const draft of [{ ...sharper, level: undefined }, { ...opened, level: undefined }]) assert.equal(savePatch(opened, had, draft, { level: 2 })!.level, null);
    assert.equal(savePatch(opened, had, { ...sharper, level: undefined }, {})!.level, null, "nor one set on the way");
  });

  test("a read or a level of its own brings the block back too, and a draft nobody touched leaves it gone", () => {
    for (const [draft, record] of [[opened, sheet(read)], [{ ...opened, level: 4 }, sheet(null)]] as const) assert.deepEqual(applyPcStatsPatch(stats(), savePatch(opened, had, draft, {}, record)!.stats!), block);
    assert.equal(savePatch(opened, had, opened, {}, sheet(null)), null);
  });

  test("a character out of view has none to go by, so only what was changed goes", () => {
    assert.deepEqual(savePatch(opened, had, sharper, undefined, sheet(null)), { stats: { abilities: sharper.stats.abilities } });
  });
});

describe("a Save's rolls over the ones there now", () => {
  const [sword, dagger, bow, bolt] = [roll({ id: "s" }), roll({ id: "d", name: "Dagger" }), roll({ id: "b", name: "Longbow" }), roll({ id: "f", name: "Fire Bolt", kind: "spell" })];
  const sharper = { ...sword, name: "Longsword +1" };
  const named = (rolls: readonly PcRoll[]) => rolls.map((r) => r.name);

  test("what this draft added, changed and took away goes in, and the rest stays as someone else left it", () => {
    assert.deepEqual(named(mergeRolls([sword], [sword, bow], [sword, dagger])), ["Longsword", "Dagger", "Longbow"], "a Dagger the DM just added stays");
    assert.deepEqual(named(mergeRolls([sword, bow], [sharper], [sword, bow, dagger])), ["Longsword +1", "Dagger"]);
    assert.deepEqual(mergeRolls([sword, bow], [sword, bow, bolt], [sharper]), [sharper, bolt], "one changed and one taken away elsewhere, neither touched here");
  });

  test("changed on both sides reads as this Save has it, and one changed here comes back", () => {
    assert.deepEqual(mergeRolls([sword], [sharper], [{ ...sword, name: "Old blade" }]), [sharper]);
    assert.deepEqual(mergeRolls([sword, bow], [sharper, bow], [bow]), [bow, sharper]);
  });

  test("what a pass takes goes by itself: each side's pick holds beside the other's change of the same roll", () => {
    const ball = roll({ id: "b", name: "Fireball", kind: "spell", save: { ability: "dex" } });
    const grown = { ...ball, dice: [{ formula: "10d6" }] };
    const none = (r: PcRoll): PcRoll => ({ ...r, save: { ...r.save!, onPass: "none" } });
    assert.deepEqual(mergeRolls([ball], [grown], [none(ball)]), [none(grown)], "picked there");
    assert.deepEqual(mergeRolls([ball], [none(ball)], [grown]), [none(grown)], "picked here");
    assert.deepEqual(mergeRolls([none(ball)], [none(grown)], [ball]), [grown], "taken back there");
    assert.deepEqual(mergeRolls([none(ball)], [none(grown)], [{ ...ball, save: undefined }]), [none(grown)], "a roll with no save there says nothing of it");
    const bow = roll({ id: "b", ddb: true });
    assert.deepEqual(mergeRolls([bow], [{ ...bow, range: "ranged" }], [{ ...bow, dice: [{ formula: "2d6" }] }])[0]!.range, "ranged", "a range this read brought is a change");
  });

  test("an edit on either side makes an import the player's own for good, whoever the rest of the roll is from", () => {
    const ball = roll({ id: "x", name: "Fireball", kind: "spell", save: { ability: "dex" }, ddb: true });
    const { ddb: _ddb, ...bare } = ball;
    const grown = { ...ball, dice: [{ formula: "10d6" }] };
    const picked = editedRoll(ball, { ...ball, save: { ability: "dex", onPass: "none" } });
    assert.deepEqual(mergeRolls([ball], [picked], [ball, bow]), [picked, bow], "a pick here, beside a roll added there");
    assert.deepEqual(mergeRolls([ball], [grown], [picked]), [{ ...picked, dice: grown.dice }], "a pick there, beside this sheet's read");
    assert.deepEqual(mergeRolls([ball], [grown], [bare]), [{ ...bare, dice: grown.dice }], "one taken back there");
    assert.deepEqual(mergeRolls([ball], [grown], [{ ...ball, dice: [{ formula: "9d6" }] }]), [grown], "two reads leave it an import");
    assert.deepEqual(mergeRolls([bare], [grown], [bare, bow]), [grown, bow], "and a read that overwrote the player's own makes it one again");
    const far: PcRoll = { ...ball, kind: "weapon", range: "ranged" };
    const near = editedRoll(far, { ...far, save: { ability: "dex", onPass: "half" } });
    assert.deepEqual(mergeRolls([far], [near], [far, bow])[0], near, "without D&D Beyond's range, as any edit leaves it");
  });

  test("an answer that never came, its rolls there already: they are not added twice", () => {
    assert.deepEqual(named(mergeRolls([sword], [sword, bolt], [sword, bolt, dagger])), ["Longsword", "Fire Bolt", "Dagger"]);
  });

  test("one roll added on both sides, by two reads of one sheet, is one, the stored one, and this Save's sync record names it", () => {
    const from = (id: string, over: Partial<PcRoll> = {}) => ({ ...dagger, id, ddb: true as const, ...over });
    const theirs = [from("t2", { name: "Longsword" }), from("t1"), bow];
    const mine = [from("m1"), from("m2", { name: "Longsword" }), from("m3", { name: "Whip" })];
    assert.deepEqual(mergeRolls([], mine, theirs), [...theirs, mine[2]]);
    const { draft: opened, had } = openDraft({});
    const entry = (n: number) => ({ k: `w:${String(n).padStart(12, "0")}`, h: String(n).padStart(12, "0") });
    const record = { base: {}, rolls: { [hash12("m1")]: entry(1), [hash12("m2")]: entry(2), [hash12("m3")]: entry(3) } } as unknown as DdbSyncPatch;
    const draft = { ...opened, stats: { ...opened.stats, rolls: mine } };
    const read = { mine: record, made: {}, beside: {}, resources: new Map<string, string | null>() };
    const patch = savePatch(opened, had, draft, { stats: stats({ rolls: theirs }) }, read);
    assert.deepEqual(patch?.ddbSync, { base: {}, rolls: { [hash12("t1")]: entry(1), [hash12("t2")]: entry(2), [hash12("m3")]: entry(3) } });
    assert.deepEqual([savePatch(opened, had, draft, {}, read)?.ddbSync, savePatch(opened, had, draft, undefined, read)?.ddbSync], [record, record], "with none there, its own ids");
    assert.equal(savePatch(opened, had, draft, {})?.ddbSync, undefined, "no fill, no record");
    for (const other of [{ range: "either" as const }, { ddb: undefined }, { save: { ability: "dex" as const, onPass: "none" as const } }]) assert.equal(mergeRolls([], [from("m1")], [from("t1", other)]).length, 2, `not the same with ${JSON.stringify(other)}`);
  });

  test("two equal Daggers added on purpose stay two, and one here with two there leaves two", () => {
    const daggers = (...ids: string[]) => ids.map((id) => ({ ...dagger, id }));
    const ids = (rolls: readonly PcRoll[]) => rolls.map((r) => r.id);
    assert.deepEqual(ids(mergeRolls([], daggers("m1", "m2"), daggers("t1"))), ["t1", "m2"]);
    assert.deepEqual(ids(mergeRolls([], daggers("m1"), daggers("t1", "t2"))), ["t1", "t2"]);
    assert.deepEqual(ids(mergeRolls(daggers("o"), daggers("o", "m1"), daggers("o", "t1"))), ["o", "t1"], "the one added here is the one added there");
    assert.deepEqual(ids(mergeRolls(daggers("o"), daggers("o"), daggers("o", "t1"))), ["o", "t1"], "with none added here, theirs stays");
    assert.deepEqual(ids(mergeRolls([], daggers("m2", "m1"), daggers("m2", "t1"))), ["m2", "t1"], "one there already takes no other's place");
    assert.deepEqual(ids(mergeRolls([], daggers("m2", "m1"), daggers("m2"))), ["m2", "m1"], "nor stands for one more");
    assert.deepEqual(ids(mergeRolls(daggers("o"), daggers("o", "m1"), daggers("o"))), ["o", "m1"], "one both opened with is no match for one added");
    assert.deepEqual(ids(mergeRolls([...daggers("o"), sword], [...daggers("o", "m1"), sword], daggers("o"))), ["o", "m1"], "nor once something else went");
    assert.deepEqual(ids(mergeRolls([sword], [{ ...dagger, id: sword.id }], daggers("t1"))), ["t1", "s"], "one changed here is no added one");
  });

  test("with nothing changed elsewhere the draft's order holds", () => {
    assert.deepEqual(mergeRolls([sword, bow], [bow, sword], [sword, bow]), [bow, sword]);
  });

  test("Save sends the merged list, also when it is there already, so it is refused if that changes on its way, and its own whole when the character is out of view", () => {
    const { draft: opened, had } = openDraft({ stats: stats({ rolls: [sword] }), level: 3 });
    const draft: PcDraft = { ...opened, stats: { ...opened.stats, rolls: [sword, bow] } };
    const live = (...rolls: PcRoll[]) => ({ stats: stats({ rolls }) });
    assert.deepEqual(savePatch(opened, had, draft, live(sword, dagger)), { stats: { rolls: [sword, dagger, bow] } });
    assert.deepEqual(savePatch(opened, had, draft, live(sword, bow)), { stats: { rolls: [sword, bow] } }, "there already");
    assert.deepEqual(savePatch(opened, had, { ...opened, stats: { ...opened.stats, rolls: [] } }, live(bow)), { stats: { rolls: [bow] } }, "gone already");
    assert.equal(savePatch(opened, had, opened, live(bow)), null, "no roll touched here");
    assert.deepEqual(savePatch(opened, had, { ...draft, level: 4 }, live(sword, bow)), { stats: { rolls: [sword, bow] }, level: 4 });
    assert.deepEqual(savePatch(opened, had, draft), { stats: { rolls: [sword, bow] } });
    const first = openDraft({});
    assert.deepEqual(savePatch(first.draft, first.had, first.draft, live(dagger)), { stats: {} }, "two people adding a stat block keep the first one's rolls");
  });

  test("more than a block holds is said here, with what to take away while there is an editor to do it in", () => {
    const list = (n: number, over: Partial<PcRoll> = {}, tag = "r") => Array.from({ length: n }, (_, i) => roll({ id: `${tag}${i}`, ...over }));
    assert.equal(rollsOver({ stats: { rolls: list(40) } }, "Bree", {}, true), null);
    assert.equal(rollsOver({ level: 3 }, "Bree", {}, true), null);
    const many = "Rolls were added to Bree's stat block while you edited it. With yours it would hold 42, and it holds at most 40.";
    assert.equal(rollsOver({ stats: { rolls: list(42) } }, "Bree", {}, true), `${many} Remove 2 here, then save again.`);
    assert.equal(rollsOver({ stats: { rolls: list(42) } }, "Bree", {}, false), many);
  });

  test("two drafts that fit apart and not together are measured joined, over the block that is there", () => {
    const long: Partial<PcRoll> = { name: "Longsword of the very long and winding name", dice: [1, 2, 3, 4].map((i) => ({ formula: "2d6+1", type: "slashing", optional: true, name: `Extra damage when flanking ${i}` })) };
    const list = (tag: string) => Array.from({ length: 14 }, (_, i) => roll({ id: `${tag}-0190f3a2-aaaa-7bbb-8ccc-${String(i).padStart(12, "0")}`, ...long }));
    const { draft: opened, had } = openDraft({ stats: stats(), level: 3 });
    // Of its own content, so no roll of the two lists is taken for the other's.
    const [mine, theirs] = [list("m"), list("t").map((r) => ({ ...r, name: `${r.name}, theirs` }))];
    const draft: PcDraft = { ...opened, stats: { ...opened.stats, rolls: mine } };
    const live = { stats: stats({ rolls: theirs }) };
    assert.deepEqual([draftProblems(draft), draftProblems({ stats: live.stats, level: 3 })], [[], []], "each fits");
    const patch = savePatch(opened, had, draft, live)!;
    assert.equal(patch.stats!.rolls!.length, 28);
    const big = /^Bree's stat block changed while you edited it\. With yours it would be \d+% too large\./;
    assert.match(rollsOver(patch, "Bree", live, true)!, new RegExp(`${big.source} Remove a few rolls here, then save again\\.$`));
    assert.match(rollsOver(patch, "Bree", live, false)!, new RegExp(`${big.source}$`));
    // What is there counts too: a patch without rolls over a block near its bound.
    const near = stats({ rolls: theirs });
    while (serializedBytes(near) <= LIMITS.pcStatsBytes - 60) near.rolls = [...near.rolls, roll({ id: `f${near.rolls.length}`, name: "F", dice: [] })];
    assert.match(rollsOver({ stats: { defenses: { acid: "resistant", cold: "resistant", fire: "resistant" } } }, "Bree", { stats: near }, true)!, /With yours it would be 1% too large\./);
  });
});

describe("a roll this Save and someone else's both read in from D&D Beyond, which changed there between", () => {
  const key = (name: string, kind = "w") => `${kind}:${hash12(name)}`;
  const link = (id: string, k: string, h = id) => ({ [hash12(id)]: { k, h: hash12(h) } });
  const named = (...links: DdbSyncPatch["rolls"][]): DdbSyncPatch => ({ from: "12345678", base: {}, rolls: Object.assign({}, ...links) as DdbSyncPatch["rolls"] });
  const saved = (o: { opened?: PcRoll[]; was?: DdbSyncPatch; draft: PcRoll[]; mine: DdbSyncPatch; live: PcRoll[]; theirs: DdbSyncPatch }) => {
    const opened = { stats: stats({ rolls: o.opened ?? [] }), level: 5 };
    const made = o.was ? { block: o.was, beside: o.was, resources: o.was } : {};
    const live = { stats: stats({ rolls: o.live }), level: 5, ddbSync: { at: "2027-01-01T20:00:00.000Z", ...o.theirs } };
    const patch = savePatch(opened, true, { ...opened, stats: stats({ rolls: o.draft }) }, live, { mine: o.mine, made, beside: {}, resources: new Map() });
    return { rolls: patch?.stats?.rolls ?? o.live, links: (patch?.ddbSync ?? o.theirs).rolls };
  };
  const [thin, thick] = [roll({ id: "p", dice: [{ formula: "1d8" }] }), roll({ id: "d", dice: [{ formula: "1d6" }] })];
  const sword = key("Longsword");
  const whip = roll({ id: "w", name: "Whip" });

  test("is one roll: the stored one's id and place, and this Save's version, its link with it", () => {
    const { rolls, links } = saved({ draft: [thin], mine: named(link("p", sword)), live: [thick, whip], theirs: named(link("d", sword)) });
    assert.deepEqual(rolls, [{ ...thin, id: "d" }, whip]);
    assert.deepEqual(links, link("d", sword, "p"));
  });

  /** Fireball as a read gives it, or changed. A part that is undefined is left out. */
  const fireball = (id: string, o: Partial<PcRoll> = {}): PcRoll => JSON.parse(JSON.stringify({ id, name: "Fireball", kind: "spell", ability: "spell", level: 3, save: { ability: "dex" }, dice: [{ formula: "8d6", type: "fire" }], ddb: true, ...o })) as PcRoll;
  const ball = key("fireball", "s");
  /** This sheet read Fireball in and the room's was read in too, then each changed by hand. */
  const twoReads = (here: Partial<PcRoll>, there: Partial<PcRoll>, grown: Partial<PcRoll> = {}) => {
    const [mine, theirs] = [named(link("p", ball)), named(link("d", ball))].map((r, i) => ({ ...r, rolls: { [hash12(i ? "d" : "p")]: { k: ball, h: rollHash(fireball("x", i ? {} : grown)) } } })) as [DdbSyncPatch, DdbSyncPatch];
    const { rolls, links } = saved({ draft: [fireball("p", { ...grown, ...here })], mine, live: [fireball("d", there)], theirs });
    assert.equal(rolls.length, 1);
    return { roll: rolls[0]!, h: links[hash12("d")]!.h, mine: mine.rolls[hash12("p")]!.h, theirs: theirs.rolls[hash12("d")]!.h };
  };
  const pass = (onPass: "half" | "none") => ({ save: { ability: "dex" as const, onPass }, ddb: undefined });

  test("keeps what was picked there for a pass, where this sheet picked nothing and the roll still has a save", () => {
    const grown = { dice: [{ formula: "10d6", type: "fire" as const }] };
    assert.deepEqual(twoReads({}, pass("none")).roll, fireball("d", pass("none")));
    assert.deepEqual(twoReads({}, pass("none"), grown).roll, fireball("d", { ...grown, ...pass("none") }), "beside this read's newer dice");
    assert.deepEqual(twoReads(pass("half"), pass("none")).roll.save, pass("half").save, "picked on both sides, this Save's");
    assert.deepEqual(twoReads(pass("half"), {}).roll.save, pass("half").save);
    assert.equal(twoReads({ save: undefined, attack: { prof: true, bonus: 0 }, ddb: undefined }, pass("none")).roll.save, undefined, "with no save left there is no pass");
  });

  test("keeps what was typed there, its name, bonus, dice, riders and higher levels, where this sheet holds it just as it was read", () => {
    const grown = { dice: [{ formula: "10d6", type: "fire" as const }] };
    const typed: Partial<PcRoll>[] = [{ name: "Fireball of old" }, { save: { ability: "dex", bonus: 2 } }, { dice: [{ formula: "9d6", type: "fire" }] }, { dice: [{ formula: "8d6", type: "fire" }, { formula: "1d4", type: "cold", optional: true, name: "Rime" }] }, { dice: [{ formula: "8d6", type: "fire", upcast: "1d6" }] }, { level: 4 }];
    for (const there of typed) {
      for (const g of [{}, grown]) {
        const both = twoReads({}, { ...there, ddb: undefined }, g);
        assert.deepEqual([both.roll, both.h], [fireball("d", { ...there, ddb: undefined }), both.theirs], "and the link stays the one it was typed over");
      }
      const picked = twoReads(pass("half"), { ...there, ddb: undefined });
      assert.deepEqual(picked.roll, fireball("d", { ...there, ddb: undefined, save: { ability: "dex", ...there.save, onPass: "half" } }), "with this sheet's pick for a pass");
      const mine = twoReads({ name: "Firebolt", ddb: undefined }, { ...there, ddb: undefined });
      assert.deepEqual([mine.roll.name, mine.h], ["Firebolt", mine.mine], "typed on both sides, this Save's");
    }
  });

  test("a pick the sheet opened with is none of this Save's, also where the roll was brought back there and typed on", () => {
    const [old, grown] = [fireball("o", pass("none")), fireball("o", { ...pass("none"), dice: [{ formula: "10d6", type: "fire" }] })];
    const [was, mine] = [old, grown].map((r) => ({ ...named(), rolls: { [hash12("o")]: { k: ball, h: rollHash(r) } } })) as [DdbSyncPatch, DdbSyncPatch];
    const typed = fireball("d", { name: "Fireball of old", ddb: undefined });
    assert.deepEqual(saved({ opened: [old], was, draft: [grown], mine, live: [typed], theirs: named(link("d", ball)) }).rolls, [typed]);
  });

  test("so is a spell, and one of two Daggers, each by its own key", () => {
    const [one, two] = [key("Dagger"), key("Dagger#2")];
    const spell = { kind: "spell" as const, name: "Fire Bolt" };
    const mine = [roll({ id: "p1", name: "Dagger" }), roll({ id: "p2", name: "Dagger" }), roll({ id: "ps", ...spell, dice: [{ formula: "2d10" }] })];
    const live = [roll({ id: "d2", name: "Dagger" }), roll({ id: "ds", ...spell })];
    const { rolls, links } = saved({ draft: mine, mine: named(link("p1", one), link("p2", two), link("ps", key("bolt", "s"))), live, theirs: named(link("d2", two), link("ds", key("bolt", "s"))) });
    assert.deepEqual(rolls, [live[0], { ...mine[2], id: "ds" }, mine[0]], "the first Dagger, which the other read lacks, is added");
    assert.deepEqual(links, { ...link("d2", two, "p2"), ...link("ds", key("bolt", "s"), "ps"), ...link("p1", one) });
  });

  test("so is one changed here that was deleted and brought back there", () => {
    const old = roll({ id: "o" });
    const was = named(link("o", sword));
    const { rolls, links } = saved({ opened: [old], was, draft: [{ ...old, name: "Oathkeeper" }], mine: was, live: [thick], theirs: named(link("d", sword)) });
    assert.deepEqual([rolls, links], [[{ ...old, name: "Oathkeeper", id: "d" }], link("d", sword)]);
    assert.deepEqual(saved({ opened: [old], was, draft: [old], mine: was, live: [thick], theirs: named(link("d", sword)) }), { rolls: [thick], links: link("d", sword) }, "untouched here, the other's stands");
  });

  test("one changed here that is there under its own id stays apart, and the link is its where this Save read it anew", () => {
    const old = roll({ id: "o" });
    const was = named(link("o", sword));
    const blade = { ...old, name: "Oathkeeper" };
    const { rolls, links } = saved({ opened: [old], was, draft: [blade], mine: was, live: [old, thick], theirs: named(link("d", sword)) });
    assert.deepEqual([rolls, links], [[blade, thick], link("d", sword)], "whose link only the other side changed");
    const read = named(link("o", sword, "newer"));
    assert.deepEqual(saved({ opened: [old], was, draft: [blade], mine: read, live: [old, thick], theirs: named(link("d", sword)) }).links, read.rolls);
  });

  test("the first of two that an older version left linked", () => {
    const second = { ...thick, id: "e" };
    const { rolls, links } = saved({ draft: [thin], mine: named(link("p", sword)), live: [thick, second], theirs: named(link("d", sword), link("e", sword)) });
    assert.deepEqual([rolls, links], [[{ ...thin, id: "d" }, second], link("d", sword, "p")]);
  });

  test("not one typed here of the same name, nor one of another D&D Beyond character", () => {
    const typed = saved({ draft: [thin], mine: named(), live: [thick], theirs: named(link("d", sword)) });
    assert.deepEqual([typed.rolls, typed.links], [[thick, thin], link("d", sword)]);
    const other = saved({ draft: [thin], mine: { ...named(link("p", sword)), from: "87654321" }, live: [thick], theirs: named(link("d", sword)) });
    assert.deepEqual(other.rolls, [thick, thin]);
  });
});

describe("the problems that keep Save off", () => {
  test("none for a sound block", () => {
    assert.deepEqual(draftProblems({ stats: { ...DEX16, rolls: [roll()] }, level: 5 }), []);
  });

  test("a roll with no name, a formula in the dice's own words, and a roll with nothing to roll", () => {
    const problems = draftProblems({
      stats: {
        ...DEX16,
        rolls: [
          roll({ id: "a", name: " " }),
          roll({ id: "b", name: "Club", dice: [{ formula: "2d6 fire", type: "fire" }] }),
          roll({ id: "c", name: "Shove", kind: "other", attack: undefined, dice: [] }),
          roll({ id: "d", name: "Bolt", dice: [{ formula: "", type: "fire" }] }),
          roll({ id: "e", name: "Ray", kind: "spell", level: 2, dice: [{ formula: "2d6", type: "fire", upcast: "1d1001" }] }),
        ],
      },
      level: 5,
    });
    assert.deepEqual(problems, [
      "A weapon needs a name.",
      `Club, dice: ${FORMULA_ERRORS.other}`,
      "Shove has nothing to roll. Give it an attack, a save or dice.",
      "Bolt: type the dice, as 1d8 or 2d6+1.",
      `Ray, dice at higher levels: ${FORMULA_ERRORS.sides}`,
    ]);
  });

  test("a roll whose dice at level 20 or a 9th-level slot go past one roll", () => {
    const cantrip = roll({ name: "Big Bolt", kind: "spell", level: 0, ability: "spell", dice: [{ formula: "30d10", type: "fire", grows: true }] });
    assert.deepEqual(draftProblems({ stats: { ...DEX16, rolls: [cantrip] }, level: 1 }), ["Big Bolt would roll more dice at level 20 or a 9th-level slot than one roll holds. Use fewer dice."]);
    const fireball = roll({ name: "Fireball", kind: "spell", level: 3, dice: [{ formula: "8d6", type: "fire", upcast: "1d6" }] });
    assert.deepEqual(draftProblems({ stats: { ...DEX16, rolls: [fireball] }, level: 5 }), [], "14d6 at slot 9");
    const flood = roll({ name: "Flood", kind: "spell", level: 1, dice: [{ formula: "20d6", type: "cold", upcast: "11d6" }] });
    assert.equal(draftProblems({ stats: { ...DEX16, rolls: [flood] }, level: 5 }).length, 1, "108 dice at slot 9");
  });

  test("a block past its limit, and by how much", () => {
    const rolls = Array.from({ length: 40 }, (_, i) => roll({ id: `r${i}`, name: "x".repeat(60), dice: Array.from({ length: 4 }, () => ({ formula: "1d6+1d6+1d6+1d6+1d6+1d6+1d6+1d6+1d6+1d6", type: "fire" as const })) }));
    const problems = draftProblems({ stats: { ...DEX16, rolls }, level: 5 });
    assert.equal(problems.length, 1);
    assert.match(problems[0]!, /^This stat block is \d+% too large\. Remove a few rolls\.$/);
  });
});

describe("rolls", () => {
  test("a new weapon, spell and roll, a new spell reading the spellcasting ability and growing as a cantrip", () => {
    assert.deepEqual(newRoll("weapon", "w"), { id: "w", name: "", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "", mod: true, type: "slashing" }] });
    assert.deepEqual(newRoll("spell", "s"), { id: "s", name: "", kind: "spell", ability: "spell", level: 0, dice: [{ formula: "", grows: true }] });
    assert.deepEqual(newRoll("other", "o"), { id: "o", name: "", kind: "other", dice: [{ formula: "" }] });
  });

  test("an imported roll edited here becomes the player's own", () => {
    const imported = roll({ ddb: true });
    assert.equal(editedRoll(imported, { ...imported, name: "Longsword +1" }).ddb, undefined);
    const bow = roll({ ddb: true, range: "ranged" });
    assert.equal(editedRoll(bow, { ...bow, name: "Longsword" }).range, undefined, "and goes by its name, not D&D Beyond's range");
    assert.equal(editedRoll(roll(), { ...roll(), name: "x" }).ddb, undefined);
  });

  test("only a cantrip's dice grow, so a new spell given a level or another kind drops the mark it started with (LP7-PC-1)", () => {
    const fresh: PcRoll = { ...newRoll("spell", "s"), name: "Moonbeam", dice: [{ formula: "2d10", type: "radiant", grows: true }] };
    assert.deepEqual(editedRoll(fresh, { ...fresh, level: 2 }).dice, [{ formula: "2d10", type: "radiant" }]);
    assert.deepEqual(editedRoll(fresh, { ...fresh, kind: "other" }).dice, [{ formula: "2d10", type: "radiant" }]);
    assert.deepEqual(editedRoll(fresh, { ...fresh, name: "Fire Bolt" }).dice, [{ formula: "2d10", type: "radiant", grows: true }], "a cantrip keeps it");
  });

  test("a part says one thing: upcast on damage or healing, a rider on damage, its name on a rider", () => {
    assert.deepEqual(tidyPart({ formula: "1d8", upcast: "1d8", optional: true, name: "x" }), { formula: "1d8" });
    assert.deepEqual(tidyPart({ formula: "1d8", type: "healing", upcast: "1d8", optional: true, name: "x" }), { formula: "1d8", type: "healing", upcast: "1d8" });
    assert.deepEqual(tidyPart({ formula: "3d6", type: "piercing", name: "Sneak Attack" }), { formula: "3d6", type: "piercing" });
    assert.deepEqual(tidyPart({ formula: "3d6", type: "piercing", optional: true, name: "Sneak Attack" }), { formula: "3d6", type: "piercing", optional: true, name: "Sneak Attack" });
  });

  test("a roll's reading and title, as the view and the editor's rows show them", () => {
    const fighter = { ...DEX16, abilities: { ...DEX16.abilities, str: 16 } };
    assert.equal(rollReading(fighter, 5, roll()), "+6 to hit, 1d8+3 Slashing");
    const caster = { ...DEX16, spellAbility: "wis" as const };
    const fireball = roll({ name: "Fireball", kind: "spell", ability: "spell", level: 3, attack: undefined, save: { ability: "dex", onPass: "half" }, dice: [{ formula: "8d6", type: "fire", upcast: "1d6" }] });
    assert.equal(rollReading(caster, 5, fireball), "DC 13 Dexterity save, 8d6 Fire, +1d6 for each slot level above 3");
    assert.equal(rollTitle(fireball), "Fireball (level 3)");
    assert.equal(rollTitle({ name: "Fire Bolt", kind: "spell", level: 0 }), "Fire Bolt (cantrip)");
    assert.equal(rollTitle(roll()), "Longsword");
    const rapier = roll({ name: "Rapier", ability: "dex", dice: [{ formula: "1d8", type: "piercing", mod: true }, { formula: "3d6", type: "piercing", optional: true, name: "Sneak Attack" }] });
    assert.equal(rollReading(DEX16, 5, rapier), "+6 to hit, 1d8+3 Piercing, +3d6 Piercing Sneak Attack");
    const cure = roll({ name: "Cure Wounds", kind: "spell", ability: "spell", level: 1, attack: undefined, dice: [{ formula: "2d8", type: "healing", mod: true, upcast: "2d8" }] });
    assert.equal(rollReading(caster, 5, cure), "2d8+2 healing, +2d8 healing for each slot level above 1");
    assert.equal(rollReading(DEX16, 5, roll({ name: "Odd", dice: [{ formula: "1d8+", type: "fire" }] })), "+3 to hit, 1d8+", "a formula that stopped reading shows as typed");
  });
});

describe("a Save's answer", () => {
  test("taken closes, the budget keeps Save off for a few seconds, and a lost answer says to check", () => {
    assert.deepEqual(saveOutcome("taken", undefined, "Bree"), { kind: "saved" });
    assert.deepEqual(saveOutcome("refused", { message: BLOCK_SAVES_TOO_FAST }, "Bree"), { kind: "problem", text: BLOCK_SAVES_TOO_FAST, retryInMs: LIMITS.companionBlockWriteRefillMs });
    assert.deepEqual(saveOutcome("refused", { message: "that is not yours" }, "Bree"), { kind: "problem", text: "That is not yours." });
    assert.deepEqual(saveOutcome("unknown", undefined, "Bree"), { kind: "problem", text: "The connection dropped before the server answered. Check Bree's stat block before saving again." });
  });

  test("after the editor closed, a toast for anything but taken", () => {
    assert.equal(lateSaveText("Bree", "taken"), null);
    assert.equal(lateSaveText("Bree", "refused", { message: "the room is full" }), "Bree's stat block was not saved. The room is full.");
    assert.match(lateSaveText("Bree", "unknown")!, /may not have been saved/);
  });
});
