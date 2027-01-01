import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { LIMITS } from "../limits.ts";
import type { DdbBase, PcRoll, PcStats } from "../model.ts";
import { MAX_PC_ROLLS, type DdbSyncPatch } from "../protocol.ts";
import { hash12, recordFits, recordOver, rollHash, sameRecord, withField, type FieldKey, type FieldValue, type RecordsBefore, type SheetSaved } from "./pcSync.ts";
import { EMPTY_PC_STATS } from "./pcStats.ts";

/**
 * The record a sheet's Save leaves over the one the room has by then
 * (docs/design/design-v1-one-roll-once.md 4), one rule a test. The random
 * lives that reach it through real reads and re-syncs are the client's
 * (client/features/pcstats/record.prop.test.ts).
 */

const BLOCK = EMPTY_PC_STATS as PcStats;
const [X, Y, Z] = ["12345678", "87654321", "55555555"];
const entry = (name: string, h = "1") => ({ k: `w:${hash12(name)}`, h: hash12(h) });
const mark = (name: string, kind = "w") => `${kind}:${hash12(name)}`;
const record = (base: DdbBase, rest: Partial<DdbSyncPatch> = {}): DdbSyncPatch => ({ from: X, base, rolls: {}, ...rest });
/** Three records the same for every part, as they are where nobody re-synced between the sheet's opening and its read. */
const all = (was: DdbSyncPatch): RecordsBefore => ({ block: was, beside: was, resources: was });

type Draft = Partial<SheetSaved> & { opened?: PcStats; openedLevel?: number };
/** The record left by a Save whose sheet opened with `was`, over the room's `theirs`. */
function over(was: DdbSyncPatch | RecordsBefore | undefined, mine: DdbSyncPatch, theirs: DdbSyncPatch | undefined, { opened = BLOCK, openedLevel = 5, ...draft }: Draft = {}): DdbSyncPatch {
  const records = was === undefined ? {} : "base" in was ? all(was) : was;
  return recordOver({ stats: opened, level: openedLevel, records }, { stats: opened, level: openedLevel, beside: {}, resources: new Map(), ...draft }, mine, theirs);
}

const scores = (values: Partial<PcStats["abilities"]>) => ({ ...BLOCK.abilities, ...values });

/** An entry of each kind: how a base holds a value of it, and what a Save that sets it does. */
type Kind = { name: string; base(value: number): DdbBase; sets(value: number): Draft };
const field = (key: FieldKey, base: Kind["base"], value: (n: number) => FieldValue): Kind => ({ name: key, base, sets: (n) => ({ stats: withField(BLOCK, key, value(n)) }) });
const KINDS: Kind[] = [
  field("abilities.dex", (n) => ({ abilities: scores({ dex: 11 + n }) }), (n) => 11 + n),
  field("saves.wis", (n) => ({ saves: n % 2 ? ["wis"] : [] }), (n) => n % 2 === 1),
  field("skills.stealth", (n) => ({ skills: n === 0 ? {} : { stealth: n === 1 ? "prof" : "expert" } }), (n) => [null, "prof", "expert"][n]!),
  field("adjust.init", (n) => ({ adjust: n ? { init: n } : {} }), (n) => n),
  field("adjust.saves.con", (n) => ({ adjust: n ? { saves: { con: n } } : {} }), (n) => n),
  field("adjust.skills.arcana", (n) => ({ adjust: n ? { skills: { arcana: n } } : {} }), (n) => n),
  field("defenses.fire", (n) => ({ defenses: n === 0 ? {} : { fire: n === 1 ? "resistant" : "immune" } }), (n) => [null, "resistant", "immune"][n]!),
  field("spellAbility", (n) => ({ spellAbility: [null, "wis", "cha"][n] as "wis" | "cha" | null }), (n) => [null, "wis", "cha"][n]!),
  field("critOn", (n) => ({ critOn: [null, 19, 18][n] as 19 | 18 | null }), (n) => [20, 19, 18][n]!),
  field("jack", (n) => ({ jack: n % 2 === 1 }), (n) => n % 2 === 1),
  field("alert", (n) => ({ alert: n % 2 === 1 }), (n) => n % 2 === 1),
  field("evasion", (n) => ({ evasion: n % 2 === 1 }), (n) => n % 2 === 1),
  { name: "level", base: (n) => ({ level: 5 + n }), sets: (n) => ({ level: 5 + n }) },
  { name: "ac", base: (n) => ({ ac: 15 + n }), sets: (n) => ({ beside: { ac: 15 + n } }) },
  { name: "hpMax", base: (n) => ({ hpMax: 30 + n }), sets: (n) => ({ beside: { hpMax: 30 + n } }) },
  { name: "speeds", base: (n) => ({ speeds: { walk: 30 + 5 * n } }), sets: (n) => ({ beside: { speeds: { walk: 30 + 5 * n, hover: true } } }) },
  { name: "senses", base: (n) => ({ senses: `Darkvision ${60 + 30 * n} ft.` }), sets: (n) => ({ beside: { senses: `Darkvision ${60 + 30 * n} ft` } }) },
  { name: "classes", base: (n) => ({ classes: [{ id: "fighter", level: 5 + n }] }), sets: (n) => ({ beside: { classes: [{ id: "fighter", level: 5 + n }] } }) },
];
/** The kinds that are on or off: with two values, both sides never change one to different ones. */
const SWITCHES = new Set(["saves.wis", "jack", "alert", "evasion"]);

describe("a Save's sync record over the one there now, entry by entry", () => {
  for (const { name, base, sets } of KINDS) {
    const part = Object.keys(base(1))[0] as keyof DdbBase;
    // Another value the re-sync changed, so the room's record is never the one this Save's was made from.
    const other: DdbBase = part === "ac" ? { level: 9 } : { ac: 20 };
    const left = (was: number, mine: number, theirs: number, draft: Draft = {}) => over(record(base(was)), record(base(mine)), record({ ...base(theirs), ...other }), draft).base;
    test(`${name}: whoever changed it has it`, () => {
      assert.deepEqual(left(0, 0, 1), { ...base(1), ...other }, "the re-sync alone");
      assert.deepEqual(left(0, 1, 0, sets(1)), { ...base(1), ...other }, "this Save alone");
      assert.deepEqual(left(0, 1, 0), { ...base(1), ...other }, "the record alone, as with a value left unticked");
      assert.deepEqual(left(0, 1, 1), { ...base(1), ...other }, "both, to the same");
    });
    test(`${name}: set from the Save's own read it keeps that read, also where that gave what the one before did`, () => {
      assert.deepEqual(left(1, 1, 0, sets(1))[part], base(1)[part]);
      if (!SWITCHES.has(name)) assert.deepEqual(left(0, 0, 1, sets(2))[part], base(1)[part], "one typed is the player's own beside either, so the newer read stands");
    });
    if (SWITCHES.has(name)) continue;
    test(`${name}: changed on both sides, the Save has it only if it sets the value on the sheet`, () => {
      assert.deepEqual(left(0, 1, 2)[part], base(2)[part], "left as it is, the sheet has the room's");
      assert.deepEqual(left(0, 1, 2, sets(1))[part], base(1)[part], "set from its read");
      assert.deepEqual(left(1, 2, 0, sets(1))[part], base(2)[part], "set to one of the player's own");
    });
  }

  test("the player's read for Strength and the DM's for Dexterity", () => {
    const was = record({ abilities: scores({ str: 10, dex: 10 }) });
    const [mine, theirs] = [record({ abilities: scores({ str: 16, dex: 10 }) }), record({ abilities: scores({ str: 10, dex: 18 }) })];
    assert.deepEqual(over(was, mine, theirs, { stats: { ...BLOCK, abilities: scores({ str: 16 }) } }).base, { abilities: scores({ str: 16, dex: 18 }) });
  });

  test("a level a fill sets is set, also where the sheet opened with that one", () => {
    const [was, mine, theirs] = [record({ level: 5 }), record({ level: 6 }), record({ level: 7 })];
    assert.equal(over(was, mine, theirs, { openedLevel: 6, level: 6, beside: { level: 6 } }).base.level, 6);
    assert.equal(over(was, mine, theirs, { openedLevel: 6, level: 6 }).base.level, 7);
  });

  test("a level cleared here is the Save's to say, and one blank from the start is not", () => {
    const [was, mine, theirs] = [record({ level: 5 }), record({ level: 6 }), record({ level: 7 })];
    const left = (opened: number | undefined) => recordOver({ stats: BLOCK, level: opened, records: all(was) }, { stats: BLOCK, level: undefined, beside: {}, resources: new Map() }, mine, theirs).base.level;
    assert.deepEqual([left(5), left(undefined)], [6, 7]);
  });

  test("read as none is not the same as not read", () => {
    const [none, unread] = [record({ spellAbility: null, critOn: null }), record({})];
    assert.deepEqual(over(unread, none, record({ ac: 20 })).base, { spellAbility: null, critOn: null, ac: 20 });
    assert.deepEqual(over(none, record({ ...none.base, ac: 20 }), unread).base, { ac: 20 });
  });

  test("a part only one of the two has comes whole, and one neither has any more goes", () => {
    const skills: DdbBase = { skills: { arcana: "prof", stealth: "expert" } };
    assert.deepEqual(over(record({}), record(skills), record({ ac: 20 })).base, { ...skills, ac: 20 }, "read by this Save alone");
    assert.deepEqual(over(record({}), record({ ac: 20 }), record(skills)).base, { ...skills, ac: 20 }, "by the re-sync alone");
    assert.deepEqual(over(record(skills), record({ ...skills, ac: 20 }), record({})).base, { ac: 20 });
    const [was, read] = [record({ skills: {} }), record(skills)];
    assert.deepEqual(over(was, read, record({})).base, {}, "changed here and gone there, with nothing of it set");
    assert.deepEqual(over(was, read, record({}), { stats: withField(BLOCK, "skills.history", "prof") }).base, skills, "with any of it set");
    assert.deepEqual(over(read, read, record({}), { stats: withField(BLOCK, "skills.arcana", "prof") }).base, skills, "set from its own read");
    assert.deepEqual(over(record({}), record({}), read, { opened: withField(BLOCK, "skills.arcana", "expert"), stats: BLOCK }).base, skills, "a value taken off a sheet whose read had none of the part");
    assert.deepEqual(over(record({}), record({}), record({ classes: [{ id: "fighter", level: 5 }] }), { beside: { classes: [] } }).base.classes?.length, 1, "as with the classes");
    assert.deepEqual(over(record({ skills: {} }), record({}), record(skills)).base, skills);
  });
});

describe("the rolls and the class resources of a Save's sync record", () => {
  const sword: PcRoll = { id: "s", name: "Longsword", kind: "weapon", dice: [{ formula: "1d8" }] };
  const sharp: PcRoll = { ...sword, dice: [{ formula: "1d10" }] };
  const block = (...rolls: PcRoll[]): PcStats => ({ ...BLOCK, rolls });
  const named = (...entries: [string, DdbSyncPatch["rolls"][string]][]): DdbSyncPatch["rolls"] => Object.fromEntries(entries.map(([id, e]) => [hash12(id), e]));
  const rolls = (...entries: [string, DdbSyncPatch["rolls"][string]][]) => record({}, { rolls: named(...entries) });

  test("each side's added, changed and removed entries all hold", () => {
    const was = rolls(["a", entry("Axe")], ["b", entry("Bow")], ["c", entry("Club")], ["d", entry("Dagger")]);
    const mine = rolls(["a", entry("Axe", "2")], ["c", entry("Club")], ["d", entry("Dagger")], ["m", entry("Mace")]);
    const theirs = rolls(["a", entry("Axe")], ["b", entry("Bow")], ["c", entry("Club", "3")], ["t", entry("Trident")]);
    assert.deepEqual(over(was, mine, theirs).rolls, named(["a", entry("Axe", "2")], ["c", entry("Club", "3")], ["m", entry("Mace")], ["t", entry("Trident")]));
  });

  test("changed on both sides, a roll's entry is the Save's if the Save changes, adds or removes the roll", () => {
    const [was, mine, theirs] = [rolls(["s", entry("Longsword")]), rolls(["s", entry("Longsword", "2")]), rolls(["s", entry("Longsword", "3")])];
    assert.deepEqual(over(was, mine, theirs, { opened: block(sword), stats: block(sword) }).rolls, theirs.rolls, "left as it is");
    assert.deepEqual(over(was, mine, theirs, { opened: block(sword), stats: block(sharp) }).rolls, mine.rolls);
    assert.deepEqual(over(was, rolls(), theirs, { opened: block(sword), stats: block() }).rolls, {}, "taken away here, whose marker tells it");
    assert.deepEqual(over(was, mine, rolls(["x", entry("Axe")]), { opened: block(sword), stats: block(sharp) }).rolls, named(["s", entry("Longsword", "2")], ["x", entry("Axe")]), "taken away there and changed here, so it comes back with the roll");
    assert.deepEqual(over(was, mine, rolls(["x", entry("Axe")]), { opened: block(sword), stats: block(sword) }).rolls, named(["x", entry("Axe")]), "taken away there and not touched here");
  });

  test("one key of D&D Beyond's stays linked to one roll: the Save's where it puts that roll on the sheet, and the room's if not", () => {
    const [here, there] = [rolls(["s", entry("Longsword", "2")]), rolls(["t", entry("Longsword", "3")], ["x", entry("Axe")])];
    const axe = named(["x", entry("Axe")]);
    assert.deepEqual(over(record({}), here, there, { stats: block(sharp) }).rolls, { ...here.rolls, ...axe }, "read in or changed here");
    assert.deepEqual(over(record({}), here, there, { opened: block(sword), stats: block(sword) }).rolls, there.rolls, "linked here and left as it is");
    assert.deepEqual(over(record({}), here, there, { opened: block(sword), stats: block() }).rolls, there.rolls, "taken away here");
  });

  test("and to one class resource", () => {
    const res = (...ids: string[]) => Object.fromEntries(ids.map((id) => [hash12(id), { k: mark("rage", "r"), h: hash12(id) }]));
    const [here, there] = [record({}, { res: res("a") }), record({}, { res: res("b") })];
    assert.deepEqual(over(record({}), here, there).res, res("b"));
    assert.deepEqual(over(record({}), here, there, { resources: new Map([["a", hash12("a")]]) }).res, res("a"));
    assert.deepEqual(over(record({}), here, there, { resources: new Map([["a", null]]) }).res, res("b"));
  });

  test("a roll added here that is there by now, from a Save whose answer was lost, goes by this Save's later read", () => {
    const [mine, theirs] = [rolls(["s", entry("Longsword", "2")]), rolls(["s", entry("Longsword")])];
    assert.deepEqual(over(record({}), mine, theirs, { stats: block(sharp) }).rolls, mine.rolls);
  });

  test("a roll taken from the Save's own read keeps that read's entry, though it is the one from before", () => {
    const was = rolls(["s", { k: entry("Longsword").k, h: rollHash(sword) }]);
    const theirs = rolls(["s", entry("Longsword", "3")]);
    assert.deepEqual(over(was, was, theirs, { opened: block(sharp), stats: block(sword) }).rolls, was.rolls);
    assert.deepEqual(over(was, was, theirs, { opened: block(sword), stats: block(sharp) }).rolls, theirs.rolls, "one edited here is the player's own beside either");
  });

  test("a class resource's entry is the Save's where both changed it only if the Save sends it changed", () => {
    const res = (h: string, k = entry("Rage", h).k): DdbSyncPatch => record({}, { res: { [hash12("rage")]: { k: k.replace("w:", "r:"), h: hash12(h) } } });
    const [was, mine, theirs] = [res("1"), res("2"), res("3")];
    assert.deepEqual(over(was, mine, theirs).res, theirs.res, "its part changed with no list of its own");
    assert.deepEqual(over(was, mine, theirs, { resources: new Map([["rage", hash12("other")]]) }).res, mine.res);
    assert.deepEqual(over(was, was, theirs, { resources: new Map([["rage", hash12("1")]]) }).res, was.res, "taken from its own read");
    assert.deepEqual(over(was, was, theirs, { resources: new Map([["rage", null]]) }).res, theirs.res);
    assert.deepEqual(over(was, mine, record({ ac: 20 }, { res: was.res })).res, mine.res, "changed here alone");
    assert.equal("res" in over(was, record({}), record({ ac: 20 }, { res: was.res })), false, "the last one gone");
  });
});

describe("the removed markers of a Save's sync record", () => {
  const gone = (...names: string[]) => record({}, { gone: names.map((n) => mark(n)) });
  const left = (was: DdbSyncPatch, mine: DdbSyncPatch, theirs: DdbSyncPatch) => over(was, mine, theirs).gone;

  test("those added on either side join, oldest first, and one either side took away goes", () => {
    assert.deepEqual(left(gone("a", "b", "c"), gone("a", "c", "m"), gone("a", "b", "t")), gone("a", "t", "m").gone);
    assert.deepEqual(left(gone("a"), gone(), gone("a", "b")), gone("b").gone);
    assert.equal("gone" in over(gone("a"), gone(), { ...gone("a"), base: { ac: 20 } }), false);
    assert.deepEqual(left(gone(), gone("x", "m"), gone("x")), gone("x", "m").gone, "added on both, once");
  });

  test("past 40 the oldest go, as in any sync", () => {
    const many = (tag: string, n: number) => Array.from({ length: n }, (_, i) => `${tag}${i}`);
    const merged = left(gone(), gone(...many("m", 30)), gone(...many("t", 30)))!;
    assert.equal(merged.length, MAX_PC_ROLLS);
    assert.deepEqual(merged, gone(...many("t", 30).slice(20), ...many("m", 30)).gone);
  });

  test("a roll that comes back with its entry leaves no marker that says it was removed", () => {
    const was = record({}, { rolls: { [hash12("s")]: entry("Longsword") } });
    const mine = record({}, { rolls: { [hash12("s")]: entry("Longsword", "2") } });
    const sword: PcRoll = { id: "s", name: "Longsword", kind: "weapon", dice: [] };
    const both = over(was, mine, gone("longbow", "Longsword"), { opened: { ...BLOCK, rolls: [sword] }, stats: { ...BLOCK, rolls: [{ ...sword, name: "Sharper" }] } });
    assert.deepEqual([both.rolls, both.gone], [mine.rolls, gone("longbow").gone]);
  });
});

describe("which record a Save leaves whole", () => {
  const was = record({ ac: 15, level: 5 });
  const mine = record({ ac: 17, level: 5 });

  test("where the room's is still the one the sheet opened with, the reviewed one, another character's included", () => {
    for (const own of [mine, { ...mine, from: Y }]) {
      const at = { ...was, at: "2026-12-31T20:00:00.000Z" };
      assert.equal(over(was, own, at), own);
    }
    assert.equal(over(undefined, mine, undefined), mine, "the first record there is");
  });

  test("where the room holds none any more, as after an Undo, its own", () => {
    assert.equal(over(was, mine, undefined), mine);
  });

  test("the record of whoever linked another character, and the Save's where both did", () => {
    const [here, there] = [{ ...mine, from: Y }, record({ ac: 20 }, { from: Z })];
    assert.equal(over(was, mine, there), there, "linked there");
    assert.equal(over(was, here, record({ ac: 20 })), here, "linked here");
    assert.equal(over(was, here, there), here);
    assert.equal(over(undefined, record({ ac: 17 }, { from: undefined }), there), there, "a pasted read that names none");
  });

  test("both linked the same one, so the two are merged, and what was read of the one before counts for nothing", () => {
    const stats = withField(BLOCK, "abilities.str", 16);
    const before = record({ abilities: scores({ str: 16, dex: 14 }) }, { from: Z, gone: [mark("x")] });
    const here = record({ abilities: scores({ str: 16, dex: 14 }) }, { gone: [mark("x")] });
    const there = record({ abilities: scores({ str: 17, dex: 18 }) }, { gone: [mark("y")] });
    for (const opened of [before, undefined]) {
      const merged = over(opened, here, there, { stats });
      assert.deepEqual(merged.base, { abilities: scores({ str: 16, dex: 18 }) });
      assert.deepEqual(merged.gone, [mark("y"), mark("x")]);
    }
  });

  test("the fields beside the block and the class resources start from the record they were reviewed over", () => {
    const res = (h: string) => ({ [hash12("rage")]: { k: mark("rage", "r"), h: hash12(h) } });
    const since = record({ ac: 16, level: 6 }, { res: res("2"), gone: [mark("a"), mark("luck", "r")] });
    const own = record({ ac: 17, level: 5 }, { res: res("3"), gone: [mark("luck", "r")] });
    const records = { block: was, beside: since, resources: since };
    const merged = over(records, own, since);
    assert.deepEqual(merged, { from: X, base: { ac: 17, level: 6 }, rolls: {}, res: res("3"), gone: [mark("a"), mark("luck", "r")] }, "left unticked in a review that saw AC 16, so the 17 it read is new");
    // That re-sync taken back since: what the review only found in it is not this Save's.
    const undone = over(records, { ...since, base: { ...since.base, level: 5 } }, was);
    assert.deepEqual(undone, { ...was, gone: [mark("a")] });
  });

  test("the room's where the merged one is too large to save", () => {
    const rolls = (tag: string, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [hash12(`${tag}${i}`), entry(`${tag}${i}`)]));
    const [here, there] = [{ ...mine, rolls: rolls("m", 21) }, record({ level: 6 }, { rolls: rolls("t", 20) })];
    assert.equal(over(was, here, there), there);
    assert.equal(Object.keys(over(was, { ...here, rolls: rolls("m", 20) }, there).rolls).length, MAX_PC_ROLLS, "40 fit");
    const long = record({ ac: 17, level: 5, senses: "x".repeat(LIMITS.ddbSyncBytes) });
    assert.equal(recordFits(long), false);
    assert.equal(over(was, long, there), there);
    assert.ok(sameRecord(over(was, was, there), there));
  });
});
