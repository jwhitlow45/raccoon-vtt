import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { PcStats } from "#shared/model.ts";
import type { PcStatsPatch } from "#shared/protocol.ts";
import type { PcFill } from "#shared/rules/pcFill.ts";
import { afterSync, defaultTicks, planSync, sameRecord, syncPatch, syncResult, type SyncCharacter, type SyncPlan } from "#shared/rules/pcSync.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { actor, character } from "#shared/testutil.ts";
import { newRoll, openDraft, savePatch } from "./draft.ts";
import { alsoPatch } from "./fill.ts";
import { changedMeanwhile, editorHelpCharacter, editorSyncPlan, editorSyncUse, onlyGoneDropped, openFlow, resourcesSave, resourcesUnsaved, saveExpect, sheetRecord, sheetSave, stepFlow, type FlowEvent, type FlowState, type Review } from "./flow.ts";
import { levelUps, resourcesAfter } from "#shared/rules/classResources.ts";
import { expectHash, expectOf } from "#shared/permissions.ts";
import { hash12 } from "#shared/rules/pcSync.ts";
import { resourceHash } from "#shared/rules/resourceSync.ts";
import { goneDroppedLine } from "./resync.ts";
import { alsoLine } from "./resync.ts";
import { uuidv7 } from "../../../shared/ids.ts";

/** The editor's steps and Save (docs/design/design-v1-pc-stats.md 7.2). */

const BLOCK: PcStats = structuredClone(EMPTY_PC_STATS as PcStats);
const REVIEW = { fill: { source: "ddb", stats: { rolls: [] }, actor: {}, warnings: [] }, lines: [], from: "ddb" } as const satisfies Review;
const FILL: PcFill = { source: "paste", stats: { saves: ["dex"], rolls: [] }, actor: { ac: 16 }, warnings: [] };

function run(state: FlowState, ...events: FlowEvent[]) {
  const effects: string[] = [];
  for (const e of events) {
    const r = stepFlow(state, e);
    state = r.state;
    effects.push(...r.effects.map((x) => x.kind));
  }
  return { state, effects };
}

describe("the editor's flow", () => {
  test("a new block's fill, its roll deleted, then a fill before Save offers Add it back, since the pending record makes the draft a block (RSBUILD-ASTRA-05)", () => {
    const bare: SyncCharacter = { name: "Bree", level: 5, actor: actor({ ac: 15 }) };
    const sling = { id: "read-1", name: "Sling", kind: "weapon" as const, attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d4" }], ddb: true as const };
    const read = (id: string): PcFill => ({ source: "ddb", stats: { rolls: [{ ...sling, id }] }, level: 5, name: "Bree", actor: { ac: 15 }, warnings: [], read: { weapon: true, spell: true, other: true } });
    const opened = openDraft(bare);
    let state = run(openFlow(opened.draft), { t: "open", step: "ddb" }).state;
    const first = editorSyncPlan(read("read-1"), state, opened, bare, () => uuidv7());
    assert.equal(first.source, "first");
    state = run(state, { t: "read", fill: read("read-1"), lines: [], ticks: defaultTicks(first) }, { t: "use", sync: editorSyncUse(syncResult(first, defaultTicks(first)), opened, bare, { fill: read("read-1"), ticks: defaultTicks(first) }) }).state;
    assert.deepEqual(state.draft.stats.rolls.map((r) => r.name), ["Sling"]);
    assert.ok(state.record);
    // Deleting the roll leaves the draft as it opened, with the record still pending.
    state = run(state, { t: "edit", update: (d) => ({ ...d, stats: { ...d.stats, rolls: [] } }) }, { t: "open", step: "ddb" }).state;
    assert.deepEqual(state.draft, opened.draft);
    const again = editorSyncPlan(read("read-2"), state, opened, bare, () => uuidv7());
    assert.equal(again.source, "same");
    const back = again.items.find((i) => i.type === "roll");
    assert.deepEqual([back?.section, back?.type === "roll" && back.case], ["kept", "deleted"], "listed with Add it back");
    assert.deepEqual(syncResult(again, defaultTicks(again)).stats.rolls, [], "and left out unless ticked");
  });

  test("after an earlier fill set a lower maximum, a later one's HP help reads the saved HP, as Save works it out (RSBUILD-ASTRA-06)", () => {
    const AT = "2026-10-20T19:00:00.000Z";
    const read = (hpMax: number): PcFill => ({ source: "ddb", stats: { rolls: [] }, level: 5, name: "Bree", actor: { ac: 15, hpMax }, warnings: [], read: { weapon: true, spell: true, other: true } });
    const bare: SyncCharacter = { name: "Bree", level: 5, actor: actor({ ac: 15, hp: { cur: 35, max: 38, temp: 0 } }) };
    const p0 = planSync({ mode: "resync", stats: undefined, level: 5, character: bare, fill: read(38), newId: () => uuidv7() });
    const saved = afterSync(bare, syncPatch(bare, syncResult(p0, defaultTicks(p0)))!.patch, AT);
    assert.deepEqual(saved.actor.hp, { cur: 35, max: 38, temp: 0 });
    const opened = openDraft(saved);
    let state = openFlow(opened.draft);
    const fill = (f: PcFill) => {
      state = run(state, { t: "open", step: "ddb" }).state;
      const plan = editorSyncPlan(f, state, opened, saved, () => uuidv7());
      const ticks = defaultTicks(plan);
      state = run(state, { t: "read", fill: f, lines: [], ticks }).state;
      return plan;
    };
    const use = (plan: ReturnType<typeof fill>) => (state = run(state, { t: "use", sync: editorSyncUse(syncResult(plan, defaultTicks(plan)), opened, saved, { fill: plan.input.fill, ticks: defaultTicks(plan) }) }).state);
    use(fill(read(35)));
    assert.equal(state.also.hpMax, 35);
    const plan = fill(read(45));
    const line = plan.also.find((a) => a.key === "hpMax")!;
    assert.equal(alsoLine(line, plan.input.character, "ddb").help, "Bree is unhurt and stays at full HP: 45 of 45.", "the pending character reads as full");
    assert.equal(alsoLine(line, editorHelpCharacter(plan, saved), "ddb").help, "Bree keeps 35 HP, now out of 45.");
    use(plan);
    // Save works the HP from the saved character and the maximum the fills left: 35 of 45, as the help says.
    const hp = alsoPatch(state.also, saved).actor?.hp;
    assert.deepEqual(hp, { max: 45 });
    assert.deepEqual(afterSync(saved, { actor: { hp: hp! } }, AT).actor.hp, { cur: 35, max: 45, temp: 0 });
  });

  test("someone else's re-sync since the editor opened: what it brought is new to this draft, and the character's AC is no one's own", () => {
    const AT = "2026-10-20T19:00:00.000Z";
    const read = (dex: number, ac: number, ...names: string[]): PcFill => ({ source: "ddb", stats: { abilities: { ...EMPTY_PC_STATS.abilities, dex }, rolls: names.map((name) => ({ ...newRoll("weapon", uuidv7()), name })) }, level: 5, name: "Bree", actor: { ac }, warnings: [], read: { weapon: true, spell: true, other: true } });
    const synced = (who: SyncCharacter, f: PcFill) => {
      const plan = planSync({ mode: "resync", stats: who.stats, level: 5, character: who, fill: f, newId: () => uuidv7() });
      return afterSync(who, syncPatch(who, syncResult(plan, defaultTicks(plan)))!.patch, AT);
    };
    const saved = synced({ name: "Bree", level: 5, actor: actor({ ac: 15 }) }, read(14, 15, "Dagger"));
    const live = synced(saved, read(16, 16, "Dagger", "Sling"));
    const opened = openDraft(saved);
    const planned = (now: SyncCharacter) => editorSyncPlan(read(16, 17, "Dagger", "Sling"), openFlow(opened.draft), opened, now, () => uuidv7());
    const plan = planned(live);
    assert.deepEqual(plan.items.map((i) => [i.section, i.type === "roll" ? i.theirs!.roll.name : i.id]), [["changes", "field:abilities.dex"], ["changes", "Sling"]]);
    assert.deepEqual(plan.also.map((a) => [a.key, a.on]), [["ac", true]]);
    // One typed over what D&D Beyond last gave is kept, and with nothing it last gave there is nothing to keep.
    const typed = { ...live, actor: { ...live.actor, ac: 18 } };
    assert.deepEqual([planned(typed).also, planned(typed).items.find((i) => i.id === "field:ac")?.section], [[], "kept"]);
    const { ac: _ac, ...base } = live.ddbSync!.base;
    assert.deepEqual(planned({ ...typed, ddbSync: { ...live.ddbSync!, base } }).also.map((a) => a.key), ["ac"]);
  });

  describe("whose each value is, with someone else's import or re-sync since the editor opened", () => {
    const SHEET = "https://www.dndbeyond.com/characters/12345678";
    const sword = (die: string) => ({ ...newRoll("weapon", uuidv7()), name: "Longsword", dice: [{ formula: die, mod: true as const }] });
    const read = (dex: number, actor: PcFill["actor"], die = "1d6", rest: Partial<PcFill> = {}): PcFill => ({ source: "ddb", stats: { abilities: { ...EMPTY_PC_STATS.abilities, dex }, rolls: [sword(die)] }, level: 5, name: "Bree", actor: { sheetUrl: SHEET, ...actor }, warnings: [], read: { weapon: true, spell: true, other: true }, ...rest });
    const withoutAc = (plan: SyncPlan) => new Set([...defaultTicks(plan)].filter((id) => id !== "also:ac"));
    const theirs = (plan: SyncPlan) => new Set([...plan.items, ...plan.also].map((i) => i.id));
    /** The re-sync dialog's Apply. */
    const resync = (who: SyncCharacter, f: PcFill, tick = defaultTicks) => {
      const plan = planSync({ mode: "resync", stats: who.stats, level: 5, character: who, fill: f, newId: () => uuidv7() });
      return afterSync(who, syncPatch(who, syncResult(plan, tick(plan)))!.patch, "2026-10-20T19:00:00.000Z");
    };
    /** An editor opened on `who`: its review of a read against the character as it is now, and the same with Use it. */
    const editor = (who: SyncCharacter) => {
      const opened = openDraft(who);
      let state = openFlow(opened.draft);
      const plan = (now: SyncCharacter, f: PcFill) => editorSyncPlan(f, state, opened, now, () => uuidv7());
      const use = (now: SyncCharacter, f: PcFill, tick = defaultTicks) => {
        const made = plan(now, f);
        const ticks = tick(made);
        state = run(state, { t: "open", step: "ddb" }, { t: "read", fill: f, lines: [], ticks }, { t: "use", sync: editorSyncUse(syncResult(made, ticks), opened, now, { fill: f, ticks }) }).state;
        return state;
      };
      return { plan, use };
    };
    const lines = (plan: SyncPlan) => [...plan.items.map((i) => [i.section, i.type === "roll" ? "Longsword" : i.id]), ...plan.also.map((a) => [a.on ? "ticked" : "unticked", a.id])];
    const typed = (who: SyncCharacter, ac: number): SyncCharacter => ({ ...who, actor: { ...who.actor, ac } });
    const unlinked: SyncCharacter = { name: "Bree", level: 5, stats: structuredClone(EMPTY_PC_STATS) as PcStats, actor: actor({ ac: 10, sheetUrl: SHEET }) };
    const linked = resync({ ...unlinked, stats: undefined }, read(14, { ac: 15 }));

    test("what someone typed beside the block after the import stays, for each field, whether the editor opened before the import or after it", () => {
      const given = read(EMPTY_PC_STATS.abilities.dex, { ac: 16, hpMax: 38, speeds: { walk: 30 }, senses: "Darkvision 60 ft." }, "1d6", { classes: [{ id: "fighter", level: 5 }] });
      const imported = resync(unlinked, given);
      const now: SyncCharacter = { ...imported, actor: { ...imported.actor, ac: 18, hp: { cur: 20, max: 45, temp: 0 }, speeds: { walk: 40 }, senses: "Blindsight 10 ft." }, classes: [{ id: "wizard", level: 5 }] };
      for (const opened of [unlinked, imported, now]) {
        const { plan, use } = editor(opened);
        const review = plan(now, given);
        assert.deepEqual(review.also, []);
        assert.deepEqual(review.items.flatMap((i) => (i.type === "field" && i.section === "kept" ? [i.key] : [])), ["ac", "hpMax", "speeds", "senses", "classes"]);
        assert.deepEqual(use(now, given).also, {});
        assert.deepEqual(lines(plan(now, given)).filter(([section]) => section === "ticked"), [], "and in the next review");
      }
    });

    test("what the import brought and no one typed over comes in as D&D Beyond changes it, unless the import was of another character", () => {
      const imported = resync(unlinked, read(14, { ac: 16 }));
      const { plan } = editor(unlinked);
      assert.deepEqual(lines(plan(imported, read(14, { ac: 17 }))).at(-1), ["ticked", "also:ac"]);
      const other = "https://www.dndbeyond.com/characters/87654321";
      const review = plan(typed(imported, 18), read(14, { ac: 17, sheetUrl: other }));
      assert.deepEqual(review.also.map((a) => a.id), ["also:ac", "also:sheetUrl"], "that one's AC says nothing about this one's");
    });

    test("a read that has no AC keeps what the character's record says of it", () => {
      const imported = resync(unlinked, read(14, { ac: 16 }));
      assert.equal(editor(unlinked).use(imported, read(14, {})).record?.base.ac, 16);
    });

    test("a second read brings in what D&D Beyond changed since the first, though that one found the character's record as it is", () => {
      const { plan, use } = editor(linked);
      const now = resync(linked, read(16, { ac: 15 }, "1d8"));
      const used = use(now, read(16, { ac: 15 }, "1d8"));
      assert.deepEqual([used.draft.stats.abilities.dex, used.draft.stats.rolls[0]!.dice[0]!.formula], [16, "1d8"]);
      assert.deepEqual(lines(plan(now, read(18, { ac: 15 }, "1d10"))), [["changes", "field:abilities.dex"], ["changes", "Longsword"]]);
      assert.equal(editor(now).use(now, read(16, { ac: 15 }, "1d8")).record, null, "opened on that record, it has none of its own to send");
    });

    test("an AC left unticked stays the player's past a re-sync that read no AC, such as one that changed the class resources alone", () => {
      const { plan, use } = editor(linked);
      use(linked, read(14, { ac: 17 }), withoutAc);
      const mark = { [`${"a".repeat(12)}`]: { k: `r:${"b".repeat(12)}`, h: "c".repeat(12) } };
      const resources: SyncCharacter = { ...linked, ddbSync: { ...linked.ddbSync!, res: mark } };
      assert.deepEqual(lines(plan(resources, read(14, { ac: 17 }))), [["kept", "field:ac"]]);
      // One that read another field anew says what it gave for that one, and nothing of the AC.
      const senses = resync(linked, read(14, { senses: "Darkvision 60 ft." }));
      assert.deepEqual(lines(plan(senses, read(14, { ac: 17, senses: "Darkvision 60 ft." }))), [["kept", "field:ac"]]);
      assert.deepEqual(lines(plan(senses, read(14, { ac: 17, senses: "Darkvision 90 ft." }))), [["kept", "field:ac"], ["ticked", "also:senses"]]);
      // Synced with another D&D Beyond character by now, its record alone says whose the AC is.
      const other = "https://www.dndbeyond.com/characters/87654321";
      const theirs = read(14, { ac: 16, sheetUrl: other });
      assert.ok(lines(plan(typed(resync(linked, theirs), 18), theirs)).some(([section, id]) => section === "kept" && id === "field:ac"));
    });

    test("an AC left unticked stays the player's in the next review, until someone's re-sync brings it in", () => {
      const { plan, use } = editor(linked);
      use(linked, read(14, { ac: 17 }), withoutAc);
      assert.deepEqual(lines(plan(linked, read(14, { ac: 17 }))), [["kept", "field:ac"]]);
      const now = resync(linked, read(14, { ac: 19 }));
      assert.deepEqual(lines(plan(now, read(14, { ac: 21 }))), [["ticked", "also:ac"]]);
      // Left unticked in the re-sync, it stays the player's for an editor opened before that too.
      assert.deepEqual(lines(editor(linked).plan(resync(linked, read(14, { ac: 17 }), withoutAc), read(14, { ac: 17 }))), [["kept", "field:ac"]]);
    });

    test("an AC pasted in the editor stays over an import that landed since", () => {
      const opened = openDraft(unlinked);
      const pasted = run(openFlow(opened.draft), { t: "open", step: "paste" }, { t: "read", fill: { ...FILL, actor: { ac: 17 } }, lines: [{ key: "ac", text: "AC 17, now 10", on: true }] }, { t: "use" }).state;
      const f = read(14, { ac: 16 });
      const plan = editorSyncPlan(f, pasted, opened, resync(unlinked, f), () => uuidv7());
      assert.deepEqual([plan.also, plan.items.find((i) => i.id === "field:ac")?.section], [[], "kept"]);
    });

    test("an AC this editor took from D&D Beyond is not the player's own once someone's re-sync moves on", () => {
      const now = typed(linked, 13);
      const { plan, use } = editor(now);
      const used = use(now, read(14, { ac: 15 }), theirs);
      assert.deepEqual([used.also.ac, used.record], [15, null]);
      const later = resync(now, read(14, { ac: 17 }), theirs);
      assert.equal(later.actor.ac, 17);
      assert.deepEqual(lines(plan(later, read(14, { ac: 17 }))), [["ticked", "also:ac"]]);
    });
  });

  test("several D&D Beyond fills before Save: each is reviewed against what the last one took, and its record replaces the last one (RSBUILD-ASTRA-02)", () => {
    const AT = "2026-10-20T19:00:00.000Z";
    const read = (dex: number, ac: number): PcFill => ({ source: "ddb", stats: { abilities: { ...EMPTY_PC_STATS.abilities, dex }, rolls: [] }, level: 5, name: "Bree", actor: { ac }, warnings: [], read: { weapon: true, spell: true, other: true } });
    // Bree as saved: synced once from dex 14 and AC 15.
    const bare: SyncCharacter = { name: "Bree", level: 5, actor: actor({ ac: 15 }) };
    const first = planSync({ mode: "resync", stats: undefined, level: 5, character: bare, fill: read(14, 15), newId: () => uuidv7() });
    const saved = afterSync(bare, syncPatch(bare, syncResult(first, defaultTicks(first)))!.patch, AT);
    const opened = openDraft(saved);
    let state = openFlow(opened.draft);
    const fill = (f: PcFill) => {
      state = run(state, { t: "open", step: "ddb" }).state;
      const plan = editorSyncPlan(f, state, opened, saved, () => uuidv7());
      const ticks = defaultTicks(plan);
      state = run(state, { t: "read", fill: f, lines: [], ticks }, { t: "use", sync: editorSyncUse(syncResult(plan, ticks), opened, saved, { fill: f, ticks }) }).state;
      return plan;
    };

    const one = fill(read(16, 16));
    assert.deepEqual(one.items.map((i) => [i.id, i.section]), [["field:abilities.dex", "changes"]]);
    assert.deepEqual([state.draft.stats.abilities.dex, state.also.ac, state.record?.base.abilities?.dex, state.record?.base.ac], [16, 16, 16, 16]);
    const pending = state.record;

    // The same read again finds nothing new: not dex 16 as an edit of the player's against the saved dex 14, nor AC 16 still to set.
    const two = fill(read(16, 16));
    assert.deepEqual([two.source, two.items, two.also], ["same", [], []]);
    assert.ok(pending && state.record && sameRecord(state.record, pending), "the pending record is kept");

    // D&D Beyond back where the saved record has it: the pending record is replaced by none, so Save sends the saved one unchanged.
    const three = fill(read(14, 15));
    assert.deepEqual(three.items.map((i) => [i.id, i.section]), [["field:abilities.dex", "changes"]]);
    assert.deepEqual(three.also.map((a) => [a.key, a.now, a.theirs]), [["ac", 16, 15]]);
    assert.deepEqual([state.draft.stats.abilities.dex, state.also.ac, state.record], [14, 15, null]);
  });

  test("paste, read, review, Use it fills the draft and the fields beside it, and Save sends one op", () => {
    const start = openFlow({ stats: BLOCK, level: 5 });
    const { state, effects } = run(start, { t: "open", step: "paste" }, { t: "read", fill: FILL, lines: [{ key: "ac", text: "AC 16, now 15", on: true }] }, { t: "use" }, { t: "save" }, { t: "save" });
    assert.deepEqual(state.draft.stats.saves, ["dex"]);
    assert.deepEqual(state.also, { ac: 16 });
    assert.equal(state.step, "block");
    assert.deepEqual(effects, ["send"], "a second tap while the first waits sends nothing");
  });

  test("a level typed after a fill set one is the one Save sends, and any other edit leaves the fill's", () => {
    const filled = run(openFlow({ stats: BLOCK, level: 5 }), { t: "open", step: "paste" }, { t: "read", fill: { ...FILL, level: 6 }, lines: [{ key: "level", text: "Level 5, becomes 6", on: true }, { key: "ac", text: "AC 16", on: true }] }, { t: "use" }).state;
    assert.deepEqual([filled.draft.level, filled.also], [6, { level: 6, ac: 16 }]);
    assert.deepEqual(run(filled, { t: "edit", update: (d) => ({ ...d, stats: { ...d.stats, jack: true } }) }).state.also, filled.also);
    const { draft, also } = run(filled, { t: "edit", update: (d) => ({ ...d, level: 7 }) }).state;
    assert.deepEqual({ ...savePatch({ stats: BLOCK, level: 5 }, true, draft), ...alsoPatch(also, { actor: actor() }) }, { stats: { saves: ["dex"] }, level: 7, actor: { ac: 16 } });
  });

  test("a refusal leaves the draft as it was, taken closes, and nothing more happens once closed", () => {
    const start = openFlow({ stats: BLOCK, level: 5 });
    const refused = run(start, { t: "save" }, { t: "saved", answer: "refused" });
    assert.equal(refused.state.saving, false);
    assert.equal(refused.state.draft, start.draft);
    const taken = run(start, { t: "save" }, { t: "saved", answer: "taken" }, { t: "save" }, { t: "edit", update: (d) => ({ ...d, level: 9 }) });
    assert.deepEqual(taken.effects, ["send", "close"]);
    assert.equal(taken.state.draft.level, 5);
  });

  test("a D&D Beyond read is reviewed by its ticks, and Use it takes the block, the fields beside it and the record it carries (docs/design/design-v1-resync.md 1.1)", () => {
    const ddb: PcFill = { ...FILL, source: "ddb" };
    const start = openFlow({ stats: BLOCK, level: 5 });
    let { state } = run(start, { t: "open", step: "ddb" }, { t: "get" });
    state = run(state, { t: "got", id: 1, result: { fill: ddb, lines: [], ticks: new Set(["also:level"]) } }, { t: "tick", id: "field:spellAbility" }, { t: "tick", id: "also:level" }).state;
    assert.deepEqual([...state.review!.ticks!], ["field:spellAbility"]);
    assert.equal(state.review!.merge, undefined, "a review by its ticks merges nothing of its own");
    state = run(state, { t: "ticks", ticks: new Set(["also:ac"]) }).state;
    assert.deepEqual([...state.review!.ticks!], ["also:ac"]);
    assert.equal(run(state, { t: "use" }).state.step, "review", "Use it needs what the editor worked out");
    const record = { base: { level: 6 }, rolls: {} };
    const used = run(state, { t: "use", sync: { stats: { ...BLOCK, saves: ["wis"] }, level: 6, also: { level: 6, ac: 16 }, record, made: {}, resources: null } }).state;
    assert.deepEqual([used.step, used.draft.stats.saves, used.draft.level, used.also, used.record], ["block", ["wis"], 6, { level: 6, ac: 16 }, record]);
    // A later Use it replaces the record, and null, one equal to the saved record, drops it.
    const again = run(used, { t: "open", step: "ddb" }, { t: "read", fill: ddb, lines: [], ticks: new Set() }, { t: "use", sync: { stats: used.draft.stats, level: 6, also: {}, record: null, made: {}, resources: null } }).state;
    assert.equal(again.record, null);
    const pasted = run(start, { t: "open", step: "paste" }, { t: "read", fill: FILL, lines: [] }, { t: "tick", id: "x" }).state.review!;
    assert.equal(pasted.ticks, undefined, "pasted text keeps today's review");
    assert.ok(pasted.merge, "with its summary's merge");
  });

  test("Back from the review returns to its step and drops what it read", () => {
    const { state } = run(openFlow({ stats: BLOCK, level: 5 }), { t: "open", step: "paste" }, { t: "read", fill: FILL, lines: [] }, { t: "back" });
    assert.equal(state.step, "paste");
    assert.equal(state.review, null);
    assert.deepEqual(state.draft.stats.saves, []);
  });
});

/** A seeded generator, so a failing sequence can be run again. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("the fill flow under random taps and answers (docs/design/design-v1-pc-stats.md 12)", () => {
  /*
   * Many random sequences of Get it, Read it, Back, Use it, edits, Save,
   * close, and late, refused, unknown and aborted answers, against the
   * invariants that must always hold: at most one fetch in flight; a stale
   * or aborted answer never changes the draft; the draft changes only by an
   * edit or Use it; a Save sends at most one op, never while one waits and
   * never after close; a refusal leaves the draft as it was; after close
   * nothing more is sent, but a Save still on its way, which goes again
   * over rolls that changed.
   */
  test("its invariants hold over 300 sequences of 80 steps", () => {
    const reached = { stale: 0, used: 0, refused: 0, taken: 0, gotFill: 0, gotError: 0, abortedByGet: 0, closedMidFetch: 0, afterClose: 0, resourcesAgain: 0, sentAgain: 0, againClosed: 0 };
    for (let seed = 1; seed <= 300; seed++) {
      const r = rng(seed);
      const pick = <T>(items: readonly T[]): T => items[Math.floor(r() * items.length)]!;
      let state = openFlow({ stats: BLOCK, level: 5 });
      const inFlight = new Set<number>();
      const issued: number[] = [];
      let sends = 0;
      for (let step = 0; step < 80; step++) {
        const fill: PcFill = { source: pick(["paste", "ddb"] as const), stats: { saves: [pick(["str", "dex", "con"] as const)], rolls: [] }, actor: {}, warnings: [] };
        const events: (() => FlowEvent)[] = [
          () => ({ t: "edit", update: (d) => ({ ...d, level: 1 + Math.floor(r() * 20) }) }),
          () => ({ t: "open", step: pick(["paste", "ddb"] as const) }),
          () => ({ t: "back" }),
          () => ({ t: "read", fill, lines: [{ key: "ac", text: "AC", on: r() < 0.5 }], ...(fill.source === "ddb" ? { ticks: new Set(["also:ac"]) } : {}) }),
          () => ({ t: "toggle", key: "ac" }),
          () => ({ t: "tick", id: pick(["also:ac", "field:spellAbility"]) }),
          () => ({ t: "use" }),
          () => ({ t: "use", sync: { stats: { ...BLOCK, saves: [pick(["wis", "cha"] as const)] }, level: 1 + Math.floor(r() * 20), also: {}, record: r() < 0.5 ? { base: {}, rolls: {} } : null, resources: r() < 0.5 ? { fill, ticks: new Set(), expect: "000000000000" } : null } }),
          () => ({ t: "save" }),
          () => ({ t: "saved", answer: pick(["taken", "refused", "unknown", "refused"] as const), ...(r() < 0.3 ? { stale: true } : {}) }),
          () => ({ t: "again" }),
          () => ({ t: "get" }),
          () => ({ t: "got", id: issued.length > 0 ? pick(issued) : 99, result: r() < 0.6 ? { fill, lines: [] } : { error: "D&D Beyond did not answer." } }),
          () => ({ t: r() < 0.1 ? "close" : "back" }),
        ];
        const event = pick(events)();
        const before = state;
        const { state: next, effects } = stepFlow(state, event);
        state = next;
        if (event.t === "again") {
          assert.equal(state, before, "the same Save, with nothing of it changed");
          assert.deepEqual(effects, before.saving ? [{ kind: "send", again: true }] : [], "only one whose answer was the refusal");
          if (before.saving) reached[before.closed ? "againClosed" : "sentAgain"]++;
          continue;
        }
        for (const e of effects) {
          if (e.kind === "fetch") {
            assert.equal(before.closed, false, "nothing is fetched after close");
            inFlight.add(e.id);
            issued.push(e.id);
          }
          if (e.kind === "abort") {
            inFlight.delete(e.id);
            if (event.t === "get") reached.abortedByGet++;
            if (event.t === "close") reached.closedMidFetch++;
          }
          if (e.kind === "send") {
            assert.equal(before.closed, false, "nothing is sent after close");
            assert.equal(before.saving, false, "never while a Save waits");
            sends++;
            assert.equal(sends, 1, "one op waits at a time");
          }
        }
        if (event.t === "saved" && before.saving) sends = 0;
        assert.ok(inFlight.size <= 1, "at most one fetch in flight");
        if (event.t === "got") {
          if (before.get !== event.id) {
            reached.stale++;
            assert.equal(state, before, "a stale or aborted answer changes nothing");
          } else {
            inFlight.delete(event.id);
            if ("error" in event.result) reached.gotError++;
            else reached.gotFill++;
          }
        }
        if (event.t !== "edit" && event.t !== "use") assert.equal(state.draft, before.draft, `the draft changes only by an edit or Use it, not by ${event.t}`);
        if (event.t === "use" && state.draft !== before.draft) reached.used++;
        if (event.t === "saved" && before.saving) {
          if (event.answer === "taken") {
            reached.taken++;
            assert.equal(state.closed, true);
          } else {
            reached.refused++;
            assert.equal(state.draft, before.draft, "a refusal leaves the draft as it was");
            assert.equal(state.also, before.also, "and the fields beside it");
            // Refused for the class resources: they alone are reviewed again, from the read Use it held, with no fetch (6.2 c).
            if (event.stale && before.resources) {
              reached.resourcesAgain++;
              assert.deepEqual([state.step, state.review?.only, state.review?.fill], ["review", "resources", before.resources.fill]);
              assert.deepEqual(effects, []);
            }
          }
        }
        if (before.closed) {
          reached.afterClose++;
          assert.deepEqual(effects, [], "after close nothing happens");
        }
      }
    }
    for (const [path, count] of Object.entries(reached)) assert.ok(count > 0, `the run reached ${path}`);
  });
});

describe("what a Save expects, and what its refusal as changed means", () => {
  const roll = { id: "s", name: "Longsword", kind: "weapon" as const, dice: [] };
  const bree = { stats: { ...BLOCK, rolls: [roll] }, resources: [], name: "Bree", actor: actor() };
  const [rolls, resources] = [expectHash(bree, "stats.rolls"), expectHash(bree, "resources")];

  test("each live part its own went in over whenever it writes them, with the class resources it was planned from", () => {
    assert.deepEqual(saveExpect({ stats: { rolls: [] } }, bree, undefined), { "stats.rolls": rolls });
    assert.deepEqual(saveExpect({ stats: { rolls: [] } }, bree, { resources }), { "stats.rolls": rolls, resources });
    const parts = ["stats.abilities", "stats.saves", "stats.skills", "stats.adjust", "stats.defenses"] as const;
    const { rolls: _rolls, ...others } = BLOCK;
    assert.deepEqual(saveExpect({ stats: others as PcStatsPatch }, bree, { resources }), { ...expectOf(bree, parts), resources });
    assert.deepEqual(saveExpect({ stats: { alert: true, spellAbility: null }, level: 2 }, bree, undefined), expectOf(bree, ["stats.alert", "stats.spellAbility"]), "a single value too, so it never lands on a block that is gone");
    assert.equal(saveExpect({ level: 2 }, bree, undefined), undefined, "a level alone stands beside the block");
    assert.equal(saveExpect({ stats: { rolls: [] } }, undefined, undefined), undefined, "a character out of view has none to go by");
  });

  test("the sync record its own was merged with, also where that one stays as it is, and a block that is gone as gone", () => {
    const record = { base: {}, rolls: {} };
    assert.deepEqual(saveExpect({ level: 2 }, bree, undefined, true), expectOf(bree, ["ddbSync"]));
    assert.deepEqual(saveExpect({ ddbSync: record }, bree, { resources }), { ...expectOf(bree, ["ddbSync"]), resources });
    const bare = { ...bree, stats: undefined };
    assert.deepEqual(saveExpect({ stats: { alert: true }, ddbSync: record }, bare, undefined), expectOf(bare, ["stats.alert", "ddbSync"]));
    assert.notEqual(expectHash(bare, "ddbSync"), expectHash(bree, "ddbSync"));
  });

  test("a block that changed sends it again, and class resources that changed are looked over first", () => {
    const other = { ...bree, stats: { ...bree.stats, rolls: [] } };
    const spent = { ...other, resources: [{ id: "r", name: "Rage", max: 3, used: 1, reset: "long" as const }] };
    const both = { "stats.rolls": rolls, resources };
    assert.equal(changedMeanwhile({ "stats.rolls": rolls }, other), "again");
    assert.equal(changedMeanwhile(both, other), "again");
    assert.equal(changedMeanwhile(expectOf(bree, ["stats.skills"]), { ...bree, stats: { ...bree.stats, skills: { arcana: "expert" } } }), "again");
    const resynced = { ...bree, ddbSync: { at: "2026-12-31T20:00:00.000Z", base: {}, rolls: {} } };
    assert.equal(changedMeanwhile(expectOf(bree, ["ddbSync"]), resynced), "again", "the sync record alone");
    assert.equal(changedMeanwhile(expectOf(bree, ["stats.alert"]), { ...bree, stats: undefined }), "again", "the block taken away");
    assert.equal(changedMeanwhile({ ...expectOf(bree, ["ddbSync"]), resources }, { ...resynced, resources: spent.resources }), "resources");
    assert.equal(changedMeanwhile(both, spent), "resources");
    assert.equal(changedMeanwhile(both, bree), "resources", "the review shows whatever it was");
    for (const [expect, live] of [[{ "stats.rolls": rolls }, bree], [{ "stats.rolls": rolls }, undefined], [undefined, other]] as const) assert.equal(changedMeanwhile(expect, live), null, "told, never sent round and round");
  });
});

describe("a Save's one op", () => {
  const bree = character("bree", { stats: BLOCK, level: 5, actor: actor({ ac: 12, hp: { cur: 20, max: 30, temp: 0 } }) });
  const opened = openDraft(bree);
  const fresh = openFlow(opened.draft);

  test("none with nothing to send, and the block with what a fill set beside it otherwise, with what both expect", () => {
    assert.equal(sheetSave(fresh, opened, bree, bree), null);
    const state = { ...fresh, draft: { ...opened.draft, stats: { ...BLOCK, alert: true as const } }, also: { ac: 16 } };
    const save = sheetSave(state, opened, bree, bree)!;
    assert.deepEqual([save.patch, save.expect], [{ stats: { alert: true }, actor: { ac: 16 } }, expectOf(bree, ["stats.alert"])]);
  });

  test("a new maximum HP is worked out from the HP the page shows, also over the room's copy, and is left out once the character left the view", () => {
    const state = { ...fresh, also: { hpMax: 38 } };
    const full = { ...bree, actor: actor({ hp: { cur: 30, max: 30, temp: 0 } }) };
    assert.deepEqual(sheetSave(state, opened, bree, full)?.patch, { actor: { hp: { max: 38, cur: 38 } } });
    assert.deepEqual(sheetSave(state, opened, full, bree)?.patch, { actor: { hp: { max: 38 } } });
    assert.equal(sheetSave(state, opened, bree, undefined), null);
  });
});

/** The editor's D&D Beyond step with class resources (docs/design/design-v1-ddb-resources.md 6.2), one row per letter. */
describe("the editor's class resources", () => {
  const AT = "2026-10-24T10:00:00.000Z";
  const SHEET = "https://www.dndbeyond.com/characters/12345678";
  const rageRead = (used = 0, max = 3) => ({ name: "Rage", max, reset: "shortOne" as const, preset: "barbarian-rage", level: 3, classId: "barbarian" as const, used });
  const read = (resources: NonNullable<PcFill["resources"]>): PcFill => ({ source: "ddb", stats: { rolls: [] }, level: 5, name: "Bree", actor: { sheetUrl: SHEET }, warnings: [], read: { weapon: true, spell: true, other: true, resource: true }, resources });
  /** Bree as saved: synced once with Rage, which she has spent 1 of since. */
  function savedBree(): SyncCharacter {
    const bare: SyncCharacter = { name: "Bree", level: 5, actor: actor({ sheetUrl: SHEET }) };
    const p = planSync({ mode: "resync", stats: undefined, level: 5, character: bare, fill: read([rageRead()]), newId: () => uuidv7() });
    const synced = afterSync(bare, syncPatch(bare, syncResult(p, defaultTicks(p)))!.patch, AT);
    return { ...synced, resources: synced.resources!.map((r) => ({ ...r, used: 1 })) };
  }
  const review = (saved: SyncCharacter, f: PcFill, state: FlowState, ticks?: ReadonlySet<string>) => {
    const opened = openDraft(saved);
    const plan = editorSyncPlan(f, state, opened, saved, () => uuidv7());
    const t = ticks ?? defaultTicks(plan);
    return { plan, ticks: t, use: editorSyncUse(syncResult(plan, t), opened, saved, { fill: f, ticks: t }) };
  };

  test("Rage that someone else synced and then removed since the editor opened reads as removed, since its list is live", () => {
    const live: SyncCharacter = { ...savedBree(), resources: [] };
    const opened = openDraft({ stats: live.stats!, level: 5 });
    const plan = editorSyncPlan(read([rageRead()]), openFlow(opened.draft), opened, live, () => uuidv7());
    assert.deepEqual(plan.items.map((i) => [i.section, i.type === "resource" && i.case]), [["kept", "deleted"]]);
  });

  test("(a) Use it holds the fill, its ticks, the list and the hash of the list it was planned from", () => {
    const saved = savedBree();
    const f = read([rageRead(0, 4), { name: "Luck Points", max: 3, reset: "long", used: 1 }]);
    const start = run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state;
    const { use, ticks } = review(saved, f, start);
    const state = run(start, { t: "read", fill: f, lines: [], ticks }, { t: "use", sync: use }).state;
    assert.equal(state.resources?.fill, f);
    assert.deepEqual(state.resources?.list?.map((r) => [r.name, r.max]), [["Rage", 4], ["Luck Points", 3]]);
    assert.equal(state.resources?.expect, expectHash(saved as never, "resources"));
    assert.ok(state.record?.res && Object.keys(state.record.res).length === 2);
  });

  test("(b) a later read plans against the live list and the saved record's part, never the pending record's new ids", () => {
    const saved = savedBree();
    const start = run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state;
    const f = read([rageRead(), { name: "Luck Points", max: 3, reset: "long" }]);
    const one = review(saved, f, start);
    const state = run(start, { t: "read", fill: f, lines: [], ticks: one.ticks }, { t: "use", sync: one.use }, { t: "open", step: "ddb" }).state;
    // The pending record names Luck Points by an id the live list lacks: read again, it is still an addition, never "you removed it".
    const two = review(saved, f, state);
    assert.deepEqual(two.plan.items.filter((i) => i.type === "resource").map((i) => i.type === "resource" && i.case), ["add"]);
  });

  test("(c) refused for the class resources: they alone are reviewed again against the live list, the draft and Also set kept, and Use it then Save sends again", () => {
    const saved = savedBree();
    const f = read([rageRead(0, 4)]);
    const start = run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }, { t: "edit", update: (d) => ({ ...d, level: 6 }) }, { t: "open", step: "ddb" }).state;
    const one = review(saved, f, start);
    let state = run(start, { t: "read", fill: f, lines: [], ticks: one.ticks }, { t: "use", sync: one.use }).state;
    const draft = state.draft;
    state = run(state, { t: "save" }, { t: "saved", answer: "refused", stale: true }).state;
    assert.deepEqual([state.step, state.review?.only], ["review", "resources"]);
    assert.equal(state.draft, draft);
    // Another device spent a second Rage meanwhile: the review reads the live list.
    const live: SyncCharacter = { ...saved, resources: saved.resources!.map((r) => ({ ...r, used: 2 })) };
    const again = review(live, f, state, state.review!.ticks);
    assert.deepEqual(again.plan.spent.map((x) => [x.theirs, x.now]), [[0, 2]]);
    const { effects, state: used } = run(state, { t: "use", sync: again.use }, { t: "save" });
    assert.equal(used.draft, draft, "the draft stays");
    assert.equal(used.resources?.expect, expectHash(live as never, "resources"));
    assert.deepEqual(effects, ["send"]);
  });

  test("(d) a held result that changes nothing: no resources and no expect, so a spend meanwhile never refuses the Save", () => {
    const saved = savedBree();
    const { use } = review(saved, read([rageRead(1)]), run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state);
    assert.equal(use.resources, null);
    assert.equal(use.record, null);
  });

  test("(e) only a spent line ticked: held, so it counts as unsaved and Save sends it, with the record as saved", () => {
    const saved = savedBree();
    const start = run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state;
    const plain = review(saved, read([rageRead(0)]), start);
    assert.equal(plain.use.resources, null, "unticked, nothing to hold");
    const ticked = review(saved, read([rageRead(0)]), start, new Set([...plain.ticks, plain.plan.spent[0]!.id]));
    assert.equal(ticked.use.record, null, "the record is as saved");
    assert.deepEqual(ticked.use.resources?.list?.map((r) => r.used), [0]);
    const state = run(start, { t: "read", fill: read([rageRead(0)]), lines: [], ticks: ticked.ticks }, { t: "use", sync: ticked.use }).state;
    assert.ok(state.resources, "unsaved, and Save sends it");
  });

  test("only the record's resource part changes, a removed resource's marker: held with no list, so Save expects the resources and sends the record", () => {
    const saved0 = savedBree();
    const saved: SyncCharacter = { ...saved0, resources: [] };
    const { use } = review(saved, read([rageRead()]), run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state);
    assert.ok(use.resources, "held");
    assert.equal(use.resources.list, undefined, "the list is as it is");
    assert.deepEqual(use.record?.gone, [`r:${hash12("barbarian:rage")}`]);
  });

  test("a second sheet read twice before Save: the resource part's source is the saved record's, so the first sheet's entries never remove its resources (DDBBUILD-ASTRA-02)", () => {
    const saved = savedBree();
    const b: PcFill = { ...read([{ name: "Luck Points", max: 3, reset: "long", used: 0 }]), actor: { sheetUrl: "https://www.dndbeyond.com/characters/87654321" } };
    const start = run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state;
    const one = review(saved, b, start);
    const state = run(start, { t: "read", fill: b, lines: [], ticks: one.ticks }, { t: "use", sync: one.use }, { t: "open", step: "ddb" }).state;
    assert.equal(state.record?.from, "87654321");
    const two = review(saved, b, state);
    const cases = two.plan.items.flatMap((i) => (i.type === "resource" ? [i.case] : []));
    assert.ok(!cases.includes("remove"), cases.join());
    assert.deepEqual(two.use.resources?.list?.map((r) => r.name), ["Rage", "Luck Points"]);
    // Sheet B's own Rage meets the saved one by name, with no record between them, so it is offered as the editor offers a fill's values.
    const withRage: PcFill = { ...b, resources: [rageRead(0, 4), ...b.resources!] };
    const first = review(saved, withRage, start);
    const pending = run(start, { t: "read", fill: withRage, lines: [], ticks: first.ticks }, { t: "use", sync: first.use }, { t: "open", step: "ddb" }).state;
    const rage = review(saved, withRage, pending).plan.items.find((i) => i.type === "resource" && (i.mine ?? i.theirs!.resource).name === "Rage");
    assert.deepEqual([rage?.type === "resource" && rage.case, rage?.section], ["sameName", "replaces"]);
  });

  describe("the sync record a Save brings", () => {
    const LUCK = { name: "Luck Points", max: 3, reset: "long" as const, used: 0 };
    /** An editor opened on `opened` whose read is used against the character as `now`, with the review's first ticks. */
    const used = (opened: SyncCharacter, now: SyncCharacter, f: PcFill) => {
      const start = run(openFlow(openDraft(opened).draft), { t: "open", step: "ddb" }).state;
      const plan = editorSyncPlan(f, start, openDraft(opened), now, () => uuidv7());
      const ticks = defaultTicks(plan);
      return run(start, { t: "read", fill: f, lines: [], ticks }, { t: "use", sync: editorSyncUse(syncResult(plan, ticks), openDraft(opened), now, { fill: f, ticks }) }).state;
    };
    const resync = (who: SyncCharacter, f: PcFill): SyncCharacter => {
      const plan = planSync({ mode: "resync", stats: who.stats, level: who.level, character: who, fill: f, newId: () => uuidv7() });
      return afterSync(who, syncPatch(who, syncResult(plan, defaultTicks(plan)))!.patch, AT);
    };

    test("with no read, none, and the one the sheet opened with beside it. A read that found nothing new brings that one", () => {
      const saved = savedBree();
      const opened = openDraft(saved);
      const fresh = openFlow(opened.draft);
      assert.deepEqual(sheetRecord(fresh, opened, saved), { mine: null, made: { block: saved.ddbSync }, beside: {}, resources: new Map() });
      const state = used(saved, saved, read([rageRead(1)]));
      assert.equal(state.record, null, "nothing unsaved");
      const { at: _at, ...record } = saved.ddbSync!;
      assert.deepEqual(sheetRecord(state, opened, saved).mine, record);
    });

    test("what it was made from: the block's part the sheet as it opened, the rest the character as it was at Use it", () => {
      const saved = savedBree();
      const now = resync(saved, read([rageRead(1), LUCK]));
      const state = used(saved, now, read([rageRead(1, 4), LUCK]));
      const brought = sheetRecord(state, openDraft(saved), now);
      assert.deepEqual(brought.made, { block: saved.ddbSync, beside: now.ddbSync, resources: now.ddbSync });
      const rage = now.resources!.find((r) => r.name === "Rage")!;
      assert.deepEqual([...brought.resources], [[rage.id, resourceHash({ ...rage, max: 4 })]], "Rage alone: Luck Points stay as they are");
      const sent = state.resources!.list!;
      assert.deepEqual([...sheetRecord(state, openDraft(saved), { resources: [] }).resources.keys()], sent.map((r) => r.id), "each one the character lacks");
      assert.equal(sheetRecord({ ...state, resources: { ...state.resources!, list: sent.slice(1) } }, openDraft(saved), now).resources.get(sent[0]!.id), null, "one taken away");
    });

    test("the class resources a read set go in the same op, which expects the list they were planned from", () => {
      const saved = savedBree();
      const state = used(saved, saved, read([rageRead(1, 4)]));
      const save = sheetSave(state, openDraft(saved), saved, saved)!;
      assert.deepEqual(save.patch.resources?.map((r) => [r.name, r.max]), [["Rage", 4]]);
      assert.equal(save.expect?.resources, expectHash(saved as never, "resources"));
    });

    test("another's re-sync since Use it that brought a class resource keeps its entry, though this Save's record knows only its own", () => {
      const saved = savedBree();
      // Rage removed by hand, so the read marks it with no list of its own.
      const opened: SyncCharacter = { ...saved, resources: [] };
      const state = used(opened, opened, read([rageRead()]));
      assert.deepEqual([state.resources?.list, state.resources?.part], [undefined, true]);
      const live = { ...opened, ddbSync: { ...opened.ddbSync!, base: { ...opened.ddbSync!.base, level: 6 }, res: { ...opened.ddbSync!.res, [hash12("luck")]: { k: `r:${hash12("luck points")}`, h: hash12("1") } } } };
      const patch = savePatch(openDraft(opened).draft, true, state.draft, live, sheetRecord(state, openDraft(opened), live))!;
      assert.deepEqual(Object.keys(patch.ddbSync!.res!), [hash12("luck")], "Rage's goes for its marker");
      assert.deepEqual([patch.ddbSync!.gone, patch.ddbSync!.base.level], [[`r:${hash12("barbarian:rage")}`], 6]);
      assert.equal(resourcesSave(state.resources, patch).expect?.resources, expectHash(opened as never, "resources"));
    });

    test("a review of the class resources alone moves what they are made from, and nothing else, unless none was pending", () => {
      const saved = savedBree();
      const state = { ...used(saved, saved, read([rageRead(1, 4)])), step: "review" as const };
      const now = resync(saved, read([rageRead(1), LUCK]));
      const again = (pending: FlowState) => {
        const plan = editorSyncPlan(read([rageRead(1, 4), LUCK]), pending, openDraft(saved), now, () => uuidv7());
        const ticks = defaultTicks(plan);
        return editorSyncUse(syncResult(plan, ticks), openDraft(saved), now, { fill: read([rageRead(1, 4), LUCK]), ticks }, { pending: pending.record, made: pending.made });
      };
      const made = { block: saved.ddbSync, beside: saved.ddbSync, resources: now.ddbSync };
      assert.deepEqual(again(state).made, made);
      assert.deepEqual(run({ ...state, review: { ...REVIEW, ticks: new Set(), only: "resources" } }, { t: "use", sync: again(state) }).state.made, made);
      assert.deepEqual(again({ ...state, record: null }).made, { block: now.ddbSync, beside: now.ddbSync, resources: now.ddbSync }, "the saved one is then what the part goes into");
    });
  });

  describe("after a Save refused for the class resources (DDBBUILD-ASTRA-03)", () => {
    const sling = { id: "sling1", name: "Sling", kind: "weapon" as const, attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d4", mod: true as const }], ddb: true as const };
    const withSling = (resources: NonNullable<PcFill["resources"]>): PcFill => ({ ...read(resources), stats: { rolls: [sling] } });
    /** Bree synced with a Sling and Rage, Rage then raised to 5 here, the Sling deleted in the editor, and a read where D&D Beyond raised Rage to 4. */
    function refused() {
      const bare: SyncCharacter = { name: "Bree", level: 5, actor: actor({ sheetUrl: SHEET }) };
      const p0 = planSync({ mode: "resync", stats: undefined, level: 5, character: bare, fill: withSling([rageRead()]), newId: () => uuidv7() });
      const synced = afterSync(bare, syncPatch(bare, syncResult(p0, defaultTicks(p0)))!.patch, AT);
      const saved: SyncCharacter = { ...synced, resources: synced.resources!.map((r) => ({ ...r, max: 5 })) };
      const f = withSling([rageRead(0, 4)]);
      const opened = openDraft(saved);
      const start = run(openFlow(opened.draft), { t: "edit", update: (d) => ({ ...d, stats: { ...d.stats, rolls: [] } }) }, { t: "open", step: "ddb" }).state;
      const one = review(saved, f, start);
      const slingMarker = one.use.record!.gone!.find((k) => k.startsWith("w:"));
      assert.ok(slingMarker, "the deleted Sling is marked");
      const state = run(start, { t: "read", fill: f, lines: [], ticks: one.ticks }, { t: "use", sync: one.use }, { t: "save" }, { t: "saved", answer: "refused", stale: true }).state;
      assert.equal(state.review?.only, "resources");
      return { saved, f, state, slingMarker };
    }

    test("Use it keeps the pending record's roll markers, though a hidden Add it back was ticked, and takes the r: markers from the review", () => {
      const { saved, f, state, slingMarker } = refused();
      const plan = editorSyncPlan(f, state, openDraft(saved), saved, () => uuidv7());
      const slingBack = plan.items.find((i) => i.type === "roll" && i.case === "deleted")!;
      const ticks = new Set([...state.review!.ticks!, slingBack.id]);
      const result = syncResult(plan, ticks);
      assert.ok(!result.record.gone?.includes(slingMarker), "the review's own record lets the Sling back");
      const use = editorSyncUse(result, openDraft(saved), saved, { fill: f, ticks }, { pending: state.record, made: state.made });
      const after = run(state, { t: "use", sync: use }).state;
      assert.ok(after.record!.gone!.includes(slingMarker), "the Sling stays deleted, as the draft without it says");
      assert.deepEqual(after.draft.stats.rolls, [], "the draft stays");
      assert.equal(resourcesSave(after.resources, { ddbSync: after.record! }).expect?.resources, expectHash(saved as never, "resources"));
    });

    test("a review whose record is the saved one replaces the pending record's resource part, never keeps it", () => {
      const saved = savedBree();
      const { res: _res, ...rest } = saved.ddbSync!;
      const pending = { ...rest, res: {} };
      const f = read([rageRead(1)]);
      const state: FlowState = { ...run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state, record: pending };
      const plan = editorSyncPlan(f, state, openDraft(saved), saved, () => uuidv7());
      const ticks = defaultTicks(plan);
      const use = editorSyncUse(syncResult(plan, ticks), openDraft(saved), saved, { fill: f, ticks }, { pending, made: {} });
      assert.equal(use.record, null, "as saved");
      assert.equal(use.resources, null);
      // The record saved since the editor opened: the draft a read made keeps its own, and one no read touched has none.
      const older = (pending: FlowState["record"]) => editorSyncUse(syncResult(plan, ticks), {}, saved, { fill: f, ticks }, { pending, made: {} }).record;
      assert.deepEqual([older(pending) !== null, older(null)], [true, null]);
    });

    describe("the joint 40 is cut once, after the splice (DDBBUILD-ASTRA-07)", () => {
      const luck = `r:${hash12("luck points")}`;
      const others = Array.from({ length: 39 }, (_, i) => `o:${(i + 1).toString(16).padStart(12, "0")}`);
      /** Bree with a Sling and Rage synced, Luck Points removed here the longest ago, then 39 other rolls; D&D Beyond still has Luck Points and sends no other rolls. */
      function boundary(rageMax: number) {
        const bare: SyncCharacter = { name: "Bree", level: 5, actor: actor({ sheetUrl: SHEET }) };
        const p0 = planSync({ mode: "resync", stats: undefined, level: 5, character: bare, fill: withSling([rageRead()]), newId: () => uuidv7() });
        const synced = afterSync(bare, syncPatch(bare, syncResult(p0, defaultTicks(p0)))!.patch, AT);
        const saved: SyncCharacter = { ...synced, resources: synced.resources!.map((r) => ({ ...r, used: 1 })), ddbSync: { ...synced.ddbSync!, gone: [luck, ...others] } };
        const f: PcFill = { ...withSling([rageRead(0, rageMax), { name: "Luck Points", max: 3, reset: "long", used: 0 }]), read: { weapon: true, spell: true, other: false, resource: true } };
        return { saved, f };
      }
      /** Use it with these ticks, the Sling then deleted, and a Save refused for the class resources, reviewed again against `live`. */
      function stale(saved: SyncCharacter, f: PcFill, extra: (plan: ReturnType<typeof editorSyncPlan>) => string[] = () => [], live: SyncCharacter = saved) {
        const opened = openDraft(saved);
        const start = run(openFlow(opened.draft), { t: "open", step: "ddb" }).state;
        const plan = editorSyncPlan(f, start, opened, saved, () => uuidv7());
        const ticks = new Set([...defaultTicks(plan), ...extra(plan)]);
        const use = editorSyncUse(syncResult(plan, ticks), opened, saved, { fill: f, ticks });
        const state = run(start, { t: "read", fill: f, lines: [], ticks }, { t: "use", sync: use }, { t: "edit", update: (d) => ({ ...d, stats: { ...d.stats, rolls: [] } }) }, { t: "save" }, { t: "saved", answer: "refused", stale: true }).state;
        assert.equal(state.review?.only, "resources");
        const again = editorSyncPlan(f, state, opened, live, () => uuidv7());
        const result = syncResult(again, state.review!.ticks!);
        assert.ok(!result.record.gone!.includes(luck), "the full review's cap took Luck Points for the deleted Sling");
        return run(state, { t: "use", sync: editorSyncUse(result, opened, live, { fill: f, ticks: state.review!.ticks! }, { pending: state.record, made: state.made }) }).state;
      }

      test("a pending record: Luck Points keeps its place among the 40, and the Sling's new marker stays out", () => {
        const { saved, f } = boundary(4);
        const after = stale(saved, f);
        assert.deepEqual(after.record!.gone, [luck, ...others]);
      });

      test("past 40 after the splice, the oldest goes: Rage removed on another device meanwhile takes Luck Points' place", () => {
        const { saved, f } = boundary(4);
        const after = stale(saved, f, undefined, { ...saved, resources: [] });
        assert.deepEqual(after.record!.gone, [...others, `r:${hash12("barbarian:rage")}`]);
      });

      test("nothing pending: the saved record's markers are the base, so the record stays as saved", () => {
        const { saved, f } = boundary(3);
        const after = stale(saved, f, (plan) => plan.spent.map((x) => x.id));
        assert.equal(after.record, null);
        assert.ok(after.resources?.list, "the spent line still holds the list");
      });
    });
  });

  test("a read with no class resources still marks a removed linked one: held with no list, so Save expects the resources (DDBBUILD-ASTRA-04)", () => {
    const saved: SyncCharacter = { ...savedBree(), resources: [] };
    const f: PcFill = { source: "ddb", stats: { rolls: [] }, level: 5, name: "Bree", actor: { sheetUrl: SHEET }, warnings: [], read: { weapon: true, spell: true, other: false, resource: false } };
    const { use } = review(saved, f, run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state);
    assert.deepEqual(use.record?.gone, [`r:${hash12("barbarian:rage")}`]);
    assert.ok(use.resources, "held");
    assert.equal(use.resources.list, undefined);
    assert.ok(resourcesUnsaved(use.resources));
    assert.deepEqual(resourcesSave(use.resources, { ddbSync: use.record! }), { expect: { resources: expectHash(saved as never, "resources") } });
  });

  test("a Barbarian 4 read at 5: Rage's level rides with the Save's other writes, never alone, and the Update question never comes (DDBBUILD-OPUS-1, D-261024-41)", () => {
    const rage4 = { ...rageRead(), level: 4 };
    const bare: SyncCharacter = { name: "Bree", level: 4, stats: structuredClone(EMPTY_PC_STATS) as PcStats, actor: actor({ sheetUrl: SHEET }) };
    const p0 = planSync({ mode: "resync", stats: bare.stats, level: 4, character: bare, fill: { ...read([rage4]), level: 4 }, newId: () => uuidv7() });
    const saved = afterSync(bare, syncPatch(bare, syncResult(p0, defaultTicks(p0)))!.patch, AT);
    assert.deepEqual([saved.resources![0]!.level, saved.resources![0]!.atLevel], [4, 4]);
    const f = read([{ ...rageRead(), level: 5 }]);
    const start = run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state;
    const { use, ticks } = review(saved, f, start);
    const held = use.resources!;
    assert.ok(held, "held");
    assert.equal(held.list, undefined, "the list itself is as it was");
    assert.equal(resourcesUnsaved(held), false, "levels alone are not unsaved");
    const state = run(start, { t: "read", fill: f, lines: [], ticks }, { t: "use", sync: use }).state;
    assert.equal(state.draft.level, 5);
    const sent = resourcesSave(state.resources, { level: 5 });
    assert.deepEqual(sent.resources?.map((r) => [r.level, r.atLevel]), [[5, 5]]);
    assert.equal(sent.expect?.resources, expectHash(saved as never, "resources"));
    assert.deepEqual(levelUps(resourcesAfter(saved.resources, sent.resources!), 5), []);
    assert.deepEqual(resourcesSave(state.resources, {}), {}, "alone, nothing is sent");
  });

  test("an editor splice past 40 markers drops the oldest, and the line names what dropped (OP-21)", () => {
    const saved0 = savedBree();
    const rollMarkers = Array.from({ length: 40 }, (_, i) => `o:${i.toString(16).padStart(12, "0")}`);
    const rageId = saved0.resources![0]!.id;
    const saved: SyncCharacter = { ...saved0, resources: [], ddbSync: { ...saved0.ddbSync!, gone: rollMarkers } };
    const f: PcFill = { ...read([rageRead()]), read: { weapon: true, spell: true, other: false, resource: true } };
    const { plan, ticks } = review(saved, f, run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state);
    const result = syncResult(plan, ticks);
    assert.equal(result.record.gone!.length, 40);
    assert.equal(result.record.gone!.at(-1), `r:${hash12("barbarian:rage")}`);
    assert.equal(goneDroppedLine(result.goneDropped), "A roll you deleted may come back on a later re-sync. Only 40 deleted rolls and class resources are remembered.");
    assert.ok(!Object.keys(result.record.res ?? {}).includes(hash12(rageId)));
  });

  test("a resources-only review names the markers its splice's joint cap drops, though its own record cuts none (DDBBUILD-OPUS-7)", () => {
    const saved0 = savedBree();
    const marker = (i: number) => `o:${i.toString(16).padStart(12, "0")}`;
    const saved: SyncCharacter = { ...saved0, resources: [], ddbSync: { ...saved0.ddbSync!, gone: [marker(100), marker(101)] } };
    // The draft deleted 40 rolls since the fill, so the pending record holds 40 markers the saved record lacks.
    const pending = { ...saved.ddbSync!, gone: Array.from({ length: 40 }, (_, i) => marker(i)) };
    const f: PcFill = { ...read([rageRead()]), read: { weapon: true, spell: true, other: false, resource: true } };
    const { plan, ticks } = review(saved, f, run(openFlow(openDraft(saved).draft), { t: "open", step: "ddb" }).state);
    const result = syncResult(plan, ticks);
    assert.deepEqual(result.goneDropped, [], "the review's own record, with the saved markers, drops none");
    const dropped = onlyGoneDropped(result, saved, pending);
    assert.deepEqual(dropped, [{ k: marker(0) }], "the splice drops the oldest pending marker");
    assert.equal(goneDroppedLine(dropped), "A roll you deleted may come back on a later re-sync. Only 40 deleted rolls and class resources are remembered.");
    assert.deepEqual(onlyGoneDropped(result, saved, { ...pending, gone: [marker(0)] }), [], "within 40, nothing drops");
  });
});

describe("a Save's new roll the store makes again (OnRemint)", () => {
  test("the draft and its sync record take the new id, and a later sync finds every record", () => {
    const AT = "2026-11-23T19:00:00.000Z";
    const bare: SyncCharacter = { name: "Bree", level: 5, actor: actor({ ac: 15 }) };
    const sling = { name: "Sling", kind: "weapon" as const, attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d4" }], ddb: true as const };
    const read = (id: string): PcFill => ({ source: "ddb", stats: { rolls: [{ ...sling, id }] }, level: 5, name: "Bree", actor: { ac: 15 }, warnings: [], read: { weapon: true, spell: true, other: true } });
    const opened = openDraft(bare);
    const made = uuidv7(Date.parse(AT) - 3_600_000);
    let state = run(openFlow(opened.draft), { t: "open", step: "ddb" }).state;
    const first = editorSyncPlan(read(made), state, opened, bare, () => uuidv7());
    state = run(state, { t: "read", fill: read(made), lines: [], ticks: defaultTicks(first) }, { t: "use", sync: editorSyncUse(syncResult(first, defaultTicks(first)), opened, bare, { fill: read(made), ticks: defaultTicks(first) }) }).state;
    const before = state.draft.stats.rolls[0]!.id;
    assert.ok(state.record?.rolls?.[hash12(before)], "the record names the roll by its id's hash");
    const fresh = uuidv7(Date.parse(AT));
    state = run(state, { t: "remint", ids: new Map([[before, fresh]]) }).state;
    assert.deepEqual(state.draft.stats.rolls.map((r) => r.id), [fresh]);
    assert.deepEqual(Object.keys(state.record!.rolls ?? {}), [hash12(fresh)], "the record moved with it");
    // Saved as the store sent it, then synced again from a read whose ids are new: the roll is found by its record.
    const patch = { stats: state.draft.stats, ddbSync: state.record! };
    const saved = afterSync(bare, patch, AT);
    const again = planSync({ mode: "resync", stats: saved.stats, level: 5, character: saved, fill: read(uuidv7()), newId: () => uuidv7() });
    assert.equal(again.source, "same");
    const result = syncResult(again, defaultTicks(again));
    assert.deepEqual(result.stats.rolls.map((r) => r.id), [fresh], "the same roll, linked, nothing added");
    assert.deepEqual(result.goneDropped, [], "and no removed marker");
  });
});
