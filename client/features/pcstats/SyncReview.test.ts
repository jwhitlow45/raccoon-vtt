import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Character, PcRoll, PcStats } from "#shared/model.ts";
import type { PcFill } from "#shared/rules/pcFill.ts";
import { afterSync, defaultTicks, planSync, syncPatch, syncResult, type SyncPlan, type SyncResult } from "#shared/rules/pcSync.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { actor, character } from "#shared/testutil.ts";
import { uuidv7 } from "../../../shared/ids.ts";

/**
 * The review's markup (docs/design/design-v1-resync.md 3.3 and 3.6): its sections
 * are the only headings, each one able to take focus, a kept row is a group
 * named by its first line, a long list folds into its groups, and a bulk
 * toggle is named by its group.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { SyncReview } = await import("./SyncReview.tsx");

const SHEET = "https://www.dndbeyond.com/characters/12345678";
const empty = (): PcStats => structuredClone(EMPTY_PC_STATS) as PcStats;

function fillOf(stats: Partial<PcStats>): PcFill {
  const s = { ...empty(), ...stats };
  return { source: "ddb", stats: { ...s, spellAbility: s.spellAbility ?? null, jack: false, alert: false, evasion: false, critOn: null }, level: 5, name: "Bree", actor: { ac: 15, hpMax: 38, speeds: { walk: 30 }, sheetUrl: SHEET }, warnings: [] };
}

const bree = (stats?: PcStats): Character => character("bree", { name: "Bree", level: 5, ...(stats ? { stats } : {}), actor: actor({ ac: 15, hp: { cur: 38, max: 38, temp: 0 }, speeds: { walk: 30 }, senses: "", sheetUrl: SHEET }) });

function render(c: Character, fill: PcFill, ticks?: Set<string>, mode: "resync" | "editor" = "resync", only?: "resources", dropped?: SyncResult["goneDropped"]): { html: string; plan: SyncPlan } {
  const plan = planSync({ mode, stats: c.stats, level: c.level, character: c, fill, newId: () => uuidv7() });
  const t = ticks ?? defaultTicks(plan);
  const result = syncResult(plan, t);
  const html = renderToStaticMarkup(createElement(SyncReview, { plan, result, ticks: t, onTick() {}, onBulk() {}, name: "Bree", character: c, nothingNew: syncPatch(c, result) === null, labelId: (s: string) => `label-${s}`, ...(only ? { only } : {}), ...(dropped ? { dropped } : {}) }));
  return { html, plan };
}

const roll = (i: number): PcRoll => ({ id: `r${i}`, name: i === 0 ? "Longsword" : `Blade ${i}`, kind: "weapon", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d6" }] });

/** Whether the tick box with these words is ticked, or null without one. */
function ticked(html: string, words: string): boolean | null {
  const label = html.split("<label").find((part) => part.slice(0, part.indexOf("</label>")).replace(/^[^>]*>|<[^>]*>/g, "") === words);
  return label === undefined ? null : /<input[^>]*checked=""/.test(label);
}

describe("the review's markup", () => {
  test("its sections are h3s that take focus, a kept row is a group named by its first line, and Overwrite all is one tick for all", () => {
    const c0 = bree();
    const p0 = planSync({ mode: "resync", stats: undefined, level: 5, character: c0, fill: fillOf({ spellAbility: "wis" }), newId: () => uuidv7() });
    const synced = { ...c0, ...afterSync(c0, syncPatch(c0, syncResult(p0, defaultTicks(p0)))!.patch, "2026-10-20T19:00:00.000Z") } as Character;
    const mine = { ...synced, stats: { ...synced.stats!, spellAbility: "cha" as const } };
    const { html } = render(mine, fillOf({ spellAbility: "wis", abilities: { ...empty().abilities, wis: 18 } }));
    assert.deepEqual([...html.matchAll(/<(h[1-6])\b/g)].map((m) => m[1]), ["h3", "h3"]);
    assert.match(html, /<h3 id="label-changes" tabindex="-1"[^>]*>Changes from D&amp;D Beyond \(1\)<\/h3>/);
    assert.match(html, /<h3 id="label-kept" tabindex="-1"[^>]*>Kept changes \(1\)<\/h3>/);
    const group = /<div role="group" aria-labelledby="([^"]+)"/.exec(html);
    assert.ok(group);
    assert.match(html, new RegExp(`<p id="${group[1]}"[^>]*>Spellcasting ability: Charisma</p>`));
    assert.equal(ticked(html, "Overwrite all"), false);
    assert.match(html, /Overwrite with Wisdom/);
    assert.match(html, /<p tabindex="-1"[^>]*>Read from D&amp;D Beyond: Bree, level 5\. Last synced on/);
  });

  test("Nothing new shows only when nothing would change, and an empty Changes is left out when Other fields has a line (RS-O-31)", () => {
    const c0 = bree();
    const fill = fillOf({ spellAbility: "wis" });
    const p0 = planSync({ mode: "resync", stats: undefined, level: 5, character: c0, fill, newId: () => uuidv7() });
    const synced = { ...c0, ...afterSync(c0, syncPatch(c0, syncResult(p0, defaultTicks(p0)))!.patch, "2026-10-20T19:00:00.000Z") } as Character;
    const same = render(synced, fill).html;
    assert.match(same, />Nothing new from D&amp;D Beyond\.</);
    const levelUp = render(synced, { ...fill, level: 6, actor: { ...fill.actor, hpMax: 45 } });
    assert.deepEqual(levelUp.plan.items, []);
    assert.deepEqual(levelUp.plan.also.map((a) => a.id), ["also:level", "also:hpMax"]);
    assert.doesNotMatch(levelUp.html, /Nothing new/);
    assert.doesNotMatch(levelUp.html, /label-changes/, "no Changes section");
    assert.match(levelUp.html, /id="label-also"/);
    // With every Other fields line unticked, the record still takes the new level and maximum, so it is not nothing new.
    assert.doesNotMatch(render(synced, { ...fill, level: 6, actor: { ...fill.actor, hpMax: 45 } }, new Set()).html, /Nothing new/);
  });

  test("past 10 lines Changes folds into its groups, each a disclosure named by its group and described by its summary", () => {
    const { html } = render(bree(empty()), fillOf({ rolls: Array.from({ length: 40 }, (_, i) => roll(i)) }));
    assert.match(html, /aria-expanded="false"/);
    assert.match(html, />Rolls</);
    assert.match(html, />40: Adds Longsword, and 39 more</);
    assert.doesNotMatch(html, /Adds Blade 3:/, "folded, its lines are not drawn");
  });

  test("with no record, Different groups its rows, each group with Take these named by it, open at 10 rows or fewer", () => {
    const typed = bree({ ...empty(), spellAbility: "cha", abilities: { ...empty().abilities, wis: 12 } });
    const { html } = render(typed, fillOf({ spellAbility: "wis", abilities: { ...empty().abilities, wis: 16 } }));
    assert.match(html, /Bree has no record of a past sync/);
    assert.equal(ticked(html, "Take these: Ability scores"), false);
    assert.equal(ticked(html, "Take these: Spellcasting"), false);
    assert.match(html, /aria-expanded="true"/);
    assert.match(html, /Overwrite with Wisdom 16/);
  });
});

describe("the review's spacing and groups (docs/design/design-v1-look-pass-2.md 2.5 and 3)", () => {
  const typed = () => bree({ ...empty(), spellAbility: "cha", abilities: { ...empty().abilities, wis: 12 } });
  const fill = () => fillOf({ spellAbility: "wis", abilities: { ...empty().abilities, wis: 16 } });
  const rowStyles = (html: string) => [...html.matchAll(/data-sync-row="[^"]+" style="([^"]+)"/g)].map((m) => m[1]);

  test("a group is a part that folds, and its tick for all stands inside it, never on the line that opens it", () => {
    const { html } = render(typed(), fill());
    const lines = [...html.matchAll(/<button[^>]*data-kind="openLine"[^>]*>.*?<\/button>/g)].map((m) => m[0]);
    assert.ok(lines.length > 1);
    for (const line of lines) assert.doesNotMatch(line, /Take these|<input/);
    assert.equal(ticked(html, "Take these: Ability scores"), false, "drawn, since the group is open");
  });

  test("Overwritten changes rows are spaced as kept and different rows are, and every section stacks its rows by Section's gap", () => {
    const different = rowStyles(render(typed(), fill()).html);
    const editor = render(typed(), fill(), undefined, "editor");
    assert.match(editor.html, /id="label-replaces"/);
    const replaces = rowStyles(editor.html);
    assert.ok(different.length > 0 && replaces.length > 0);
    for (const style of [...different, ...replaces]) assert.equal(style, different[0]);
    const sections = [...editor.html.matchAll(/<section style="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(sections.length > 0);
    for (const style of sections) assert.match(style ?? "", /grid-template-columns:minmax\(0, 1fr\);gap:8px/);
  });
});

describe("the review's class resources (docs/design/design-v1-ddb-resources.md 6.1 and 6.3)", () => {
  const rage = { name: "Rage", max: 3, reset: "shortOne" as const, preset: "barbarian-rage", level: 3, classId: "barbarian" as const, used: 0 };
  const withResources = (fill: PcFill, resources: NonNullable<PcFill["resources"]>): PcFill => ({ ...fill, read: { weapon: true, spell: true, other: true, resource: true }, resources });
  function synced(): Character {
    const c0 = bree();
    const fill = withResources(fillOf({ spellAbility: "wis" }), [rage]);
    const p0 = planSync({ mode: "resync", stats: undefined, level: 5, character: c0, fill, newId: () => uuidv7() });
    return { ...c0, ...afterSync(c0, syncPatch(c0, syncResult(p0, defaultTicks(p0)))!.patch, "2026-10-20T19:00:00.000Z") } as Character;
  }

  test("a spent line is a checkbox in Other fields, before the name, named by its words and described by its help", () => {
    const base = synced();
    const spent = { ...base, resources: base.resources!.map((r) => ({ ...r, used: 2 })) };
    const { html } = render(spent, { ...withResources(fillOf({ spellAbility: "wis" }), [rage]), name: "Bree Tallow" });
    assert.match(html, /id="label-also"/);
    const words = html.indexOf("Rage 1 of 3 left, becomes 3 of 3");
    assert.ok(words > 0 && words < html.indexOf("Name Bree, becomes Bree Tallow"), "before the name's line");
    assert.match(html, /Unticked keeps what was spent here\./);
    assert.doesNotMatch(html.slice(html.lastIndexOf("<input", words), words), /checked=""/, "unticked");
  });

  test("Class resources is a group of Changes, after Rolls, with its own words", () => {
    const { html } = render(synced(), withResources(fillOf({ spellAbility: "wis" }), [rage, { name: "Luck Points", max: 3, reset: "long", used: 1 }]));
    assert.match(html, />Adds Luck Points: 3 uses, back on a Long Rest, 2 of 3 left</);
  });

  test("after a refused Save, Overwrite all and Keep all of yours cover only the class resources shown (DDBBUILD-ASTRA-03)", () => {
    const base = synced();
    // Spellcasting ability and Rage both changed here, and in D&D Beyond.
    const mine = { ...base, stats: { ...base.stats!, spellAbility: "cha" as const }, resources: base.resources!.map((r) => ({ ...r, max: 5 })) };
    const fill = withResources(fillOf({ spellAbility: "int" }), [{ ...rage, max: 4 }]);
    const { plan } = render(mine, fill);
    const rageRow = plan.items.find((i) => i.type === "resource" && i.section === "kept")!;
    const ticks = new Set([...defaultTicks(plan), rageRow.id]);
    assert.equal(ticked(render(mine, fill, ticks).html, "Overwrite all"), false, "the hidden field is not ticked");
    assert.equal(ticked(render(mine, fill, ticks, "resync", "resources").html, "Overwrite all"), true);
    const typed = { ...bree({ ...empty(), spellAbility: "cha" }), resources: [{ id: "t1", name: "Rage", max: 2, used: 0, reset: "long" as const }] };
    const editor = render(typed, fill, undefined, "editor").plan;
    const keep = editor.items.find((i) => i.type === "resource" && i.section === "replaces")!;
    const keepTicks = new Set([...defaultTicks(editor), keep.id]);
    assert.equal(ticked(render(typed, fill, keepTicks, "editor").html, "Keep all of yours"), false);
    assert.equal(ticked(render(typed, fill, keepTicks, "editor", "resources").html, "Keep all of yours"), true);
  });

  test("after a refused Save, the class resources alone: no other group, Warnings or name line", () => {
    const base = synced();
    const spent = { ...base, resources: base.resources!.map((r) => ({ ...r, used: 2 })) };
    const fill = { ...withResources(fillOf({ spellAbility: "cha" }), [{ ...rage, max: 4 }]), name: "Bree Tallow", warnings: ["A warning."] };
    const all = render(spent, fill).html;
    assert.match(all, /Spellcasting ability/);
    const only = render(spent, fill, undefined, "resync", "resources").html;
    assert.doesNotMatch(only, /Spellcasting ability/);
    assert.doesNotMatch(only, /A warning\./);
    assert.doesNotMatch(only, /Name Bree Tallow/);
    assert.match(only, /Updates Rage: 3 uses, becomes 4/);
    assert.match(only, /Rage 2 of 4 left, becomes 4 of 4/);
  });

  test("after a refused Save, Warnings holds only the line for the markers Use it's splice cuts, the dropped list it is handed (OP-21)", () => {
    const base = synced();
    const fill = { ...withResources(fillOf({ spellAbility: "cha" }), [{ ...rage, max: 4 }]), warnings: ["A warning."] };
    const tail = "may come back on a later re-sync. Only 40 deleted rolls and class resources are remembered.";
    const named = render(base, fill, undefined, "resync", "resources", [{ k: "r:x1", name: "Channel Divinity" }, { k: "w:x2", name: "Shortbow" }]).html;
    assert.match(named, /id="label-checks"/);
    assert.ok(named.includes(`Your deleted Channel Divinity and Shortbow ${tail}`), "the dropped markers named");
    assert.doesNotMatch(named, /A warning\./, "the reader's own lines stay out");
    const unnamed = render(base, fill, undefined, "resync", "resources", [{ k: "r:x1" }, { k: "r:x3" }, { k: "w:x2" }]).html;
    assert.ok(unnamed.includes(`A roll and 2 class resources you deleted ${tail}`), "unnamed markers counted by kind");
    const none = render(base, fill, undefined, "resync", "resources", []).html;
    assert.doesNotMatch(none, /id="label-checks"/, "nothing dropped, no Warnings");
  });
});
