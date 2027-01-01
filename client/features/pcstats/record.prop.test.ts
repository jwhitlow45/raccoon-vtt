import assert from "node:assert/strict";
import { describe, test } from "node:test";
import fc from "fast-check";
import { CHARACTER_CHANGED } from "#shared/limits.ts";
import { ABILITY_KEYS, type Character, type DdbBase, type PcRoll, type PcStats } from "#shared/model.ts";
import { canApply } from "#shared/permissions.ts";
import { stableStringify } from "#shared/project.ts";
import { holds } from "#shared/propertyTestutil.ts";
import { opSchema, type CharacterPatch, type DdbSyncPatch, type Op } from "#shared/protocol.ts";
import type { FillResource, PcFill } from "#shared/rules/pcFill.ts";
import { BESIDE, defaultTicks, hash12, planSync, recordFits, rollHash, syncPatch, syncResult, type SyncPlan } from "#shared/rules/pcSync.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { resourceHash } from "#shared/rules/resourceSync.ts";
import { DM, P1, character, room } from "#shared/testutil.ts";
import { UndoTable } from "#server/rooms/undoTesting.ts";
import { editedRoll, mergeRolls, newRoll, openDraft, type PcDraft, type SheetRecord } from "./draft.ts";
import { changedMeanwhile, editorSyncPlan, editorSyncUse, openFlow, sheetSave, stepFlow, type FlowEvent, type FlowState } from "./flow.ts";

/*
 * The D&D Beyond record a sheet's Save leaves (docs/design/design-v1-one-roll-once.md
 * 4), over random lives of one character. Bree's player opens her sheet,
 * types, reads D&D Beyond once or more, and saves. Meanwhile D&D Beyond
 * changes, and the DM re-syncs, types on her, links another D&D Beyond
 * character and undoes, before the player's read, after it, and while the
 * Save is on its way. Every read leaves parts out now and then, and every
 * review ticks at random. The ops go through the room's own permissions,
 * reducer and undo.
 *
 * The record each Save leaves is worked out a second time on flat entries
 * (`expected`), from the sheet as it opened and the draft alone, and:
 *
 * - where nobody changed the record since the sheet opened, the Save's own
 *   is stored as it is,
 * - a Save with no read of its own never changes it,
 * - a roll both sides read in from D&D Beyond is on the sheet once, as this
 *   Save has it, though it changed there between the two reads, and the
 *   record links each of D&D Beyond's rolls and class resources to one,
 * - what the DM picked for a pass, or typed on a roll that this sheet holds
 *   just as its read gave it, stays where the player picked nothing,
 * - a re-sync after it, with the lines it ticks by itself, takes away or
 *   changes only what nobody touched: of the same D&D Beyond character, of
 *   another one, or on a sheet with no record, each with the weapons still
 *   there and with none left (`untouchedAlone`),
 * - a Save over a block that is gone leaves the draft as it was typed, with
 *   the record that tells its values apart,
 * - every Save lands, after the class resources were looked over again
 *   where they changed.
 */

const LINKS = ["12345678", "87654321"] as const;
type Sheet = {
  dex: number;
  str: number;
  save: boolean;
  stealth: "prof" | "expert" | null;
  init: number;
  conSave: number;
  fire: "resistant" | "immune" | null;
  spell: "wis" | "cha" | null;
  jack: boolean;
  crit: 19 | 18 | null;
  level: number;
  ac: number;
  hpMax: number;
  walk: number;
  sword: number;
  bow: number;
  rage: number;
  luck: number;
};
type Key = keyof Sheet;
/** Few enough values that two people often set the same one, and that a change is often taken back. */
const VALUES: { [K in Key]: readonly Sheet[K][] } = {
  dex: [12, 14, 16],
  str: [12, 14, 16],
  save: [false, true],
  stealth: [null, "prof", "expert"],
  init: [0, 1, 2],
  conSave: [0, 1, 2],
  fire: [null, "resistant", "immune"],
  spell: [null, "wis", "cha"],
  jack: [false, true],
  crit: [null, 19, 18],
  level: [5, 6, 7],
  ac: [14, 15, 16],
  hpMax: [30, 38, 45],
  walk: [25, 30, 35],
  // 0 is none of it.
  sword: [0, 1, 2],
  bow: [0, 1, 2],
  rage: [0, 2, 3],
  luck: [0, 2, 3],
};
const KEYS = Object.keys(VALUES) as Key[];
const ROLLS = { sword: "Longsword", bow: "Longbow" } as const;
const RESOURCES = { rage: "Rage", luck: "Luck Points" } as const;
const BLOCK_KEYS: Key[] = ["dex", "str", "save", "stealth", "init", "conSave", "fire", "spell", "jack", "crit", "level", "sword", "bow"];
const LIVE_KEYS: Key[] = ["ac", "hpMax", "walk", "rage", "luck"];

/** `ticks`: a bit for each line of the review, taken round. `skip`: a bit for each part the read leaves out. */
type Read = { link: number; ticks: number; skip: number };
type Step =
  | { t: "sheet"; link: number; key: Key; value: number }
  | { t: "typed" | "edit"; key: Key; value: number }
  | ({ t: "resync" | "read" } & Read)
  /** The player clears the level, or the DM sets or clears it beside the block. */
  | { t: "clear" }
  /** The DM edits a roll by hand, or the player picks what a pass takes in the sheet. */
  | { t: "hand" | "pick"; key: "sword" | "bow"; value: number }
  | { t: "level"; value: number }
  | { t: "open" | "save" | "arrive" | "undo" };

const key = fc.constantFrom(...KEYS);
const value = fc.nat(2);
const read = { link: fc.constantFrom(0, 0, 0, 0, 0, 0, 1), ticks: fc.nat(0xffff), skip: fc.constantFrom(0, 0, 0, 1, 2, 4, 8) };
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 8, arbitrary: fc.record({ t: fc.constant("sheet" as const), link: fc.constantFrom(0, 0, 0, 1), key, value }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("typed" as const), key: fc.constantFrom(...LIVE_KEYS), value }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant("edit" as const), key: fc.constantFrom(...BLOCK_KEYS), value }) },
  { weight: 5, arbitrary: fc.record({ t: fc.constant("read" as const), ...read }) },
  { weight: 4, arbitrary: fc.record({ t: fc.constant("resync" as const), ...read }) },
  { weight: 2, arbitrary: fc.record({ t: fc.constant("open" as const) }) },
  { weight: 5, arbitrary: fc.record({ t: fc.constantFrom("save" as const, "arrive" as const) }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constantFrom("undo" as const, "clear" as const) }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("level" as const), value }) },
  { weight: 3, arbitrary: fc.record({ t: fc.constantFrom("hand" as const, "hand" as const, "pick" as const), key: fc.constantFrom("sword" as const, "bow" as const), value: fc.nat(4) }) },
);

/* The oracle: a record as one flat list of entries. */

type Flat = Map<string, string>;
const KEYED = ["abilities", "saves", "skills", "adjust", "defenses"] as const;
/** One part of a base by name, each name it can hold included, since one left out reads as none of it. */
function named(part: (typeof KEYED)[number], held: unknown): Record<string, unknown> {
  if (part === "abilities") return held as PcStats["abilities"];
  if (part === "saves") return Object.fromEntries(ABILITY_KEYS.map((a) => [a, (held as string[]).includes(a)]));
  const out = Object.entries(held as object).flatMap(([name, v]) => (typeof v === "object" ? Object.entries(v as object).map(([of, n]) => [`${name}.${of}`, n]) : [[name, v]]));
  return Object.fromEntries(out) as Record<string, unknown>;
}
const text = (v: unknown) => stableStringify(v ?? null);

/** Each entry of `record`, the keyed parts that `whole` names as one. */
function flatten(record: Pick<DdbSyncPatch, "base"> & Partial<DdbSyncPatch>, whole: ReadonlySet<string>, names: ReadonlyMap<string, ReadonlySet<string>>): Flat {
  const out: Flat = new Map();
  for (const [part, held] of Object.entries(record.base)) {
    if (held === undefined) continue;
    if (!(KEYED as readonly string[]).includes(part) || whole.has(part)) out.set(part, text(held));
    else {
      const values = named(part as "skills", held);
      for (const name of names.get(part)!) out.set(`${part}.${name}`, text(values[name]));
    }
  }
  for (const kind of ["rolls", "res"] as const) for (const [id, entry] of Object.entries(record[kind] ?? {})) out.set(`${kind}.${id}`, text(entry));
  for (const k of record.gone ?? []) out.set(`gone.${k}`, "there");
  return out;
}

/** The sheet's own values under the names `flatten` gives them, for what a Save changes. */
function sheetOf({ stats, level }: PcDraft, names: ReadonlyMap<string, ReadonlySet<string>>): Flat {
  const out: Flat = new Map([["level", text(level)], ["spellAbility", text(stats.spellAbility)], ["critOn", text(stats.critOn)]]);
  for (const flag of ["jack", "alert", "evasion"] as const) out.set(flag, text(stats[flag] === true));
  for (const part of KEYED) for (const name of names.get(part)!) out.set(`${part}.${name}`, text(named(part, stats[part])[name]));
  for (const roll of stats.rolls) out.set(`rolls.${hash12(roll.id)}`, rollHash(roll));
  return out;
}

type Brought = SheetRecord;
/** The entries the Save's record should leave, or null where the room's stays or its own goes whole, which `whole` then names. */
function expected(opened: PcDraft, draft: PcDraft, brought: Brought & { mine: DdbSyncPatch }, theirs: DdbSyncPatch, reached: Record<string, number>): { whole: DdbSyncPatch } | { entries: Flat; of: (r: DdbSyncPatch) => Flat } {
  const { mine, made } = brought;
  const was = made.block?.from;
  if (mine.from !== theirs.from) {
    reached[mine.from === was ? "linkedThere" : theirs.from === was ? "linkedHere" : "linkedBoth"]!++;
    return { whole: mine.from === was ? theirs : mine };
  }
  if (mine.from !== was) reached.linkedSame!++;
  const none: Pick<DdbSyncPatch, "base"> & Partial<DdbSyncPatch> = { base: {} };
  const before = (r: DdbSyncPatch | undefined) => (r && r.from === mine.from ? r : none);
  const [block, beside, resources] = [before(made.block), before(made.beside), before(made.resources)];
  const whole = new Set<string>(KEYED.filter((part) => mine.base[part] === undefined || theirs.base[part] === undefined));
  const names = new Map(KEYED.map((part) => [part as string, new Set([mine.base, theirs.base, block.base, opened.stats, draft.stats].flatMap((r) => (r[part] === undefined ? [] : Object.keys(named(part, r[part])))))]));
  const of = (r: Pick<DdbSyncPatch, "base"> & Partial<DdbSyncPatch>) => flatten(r, whole, names);
  const [o, oBeside, oResources, m, t] = [of(block), of(beside), of(resources), of(mine), of(theirs)];
  const [sheetWas, sheet] = [sheetOf(opened, names), sheetOf(draft, names)];
  const entries: Flat = new Map();
  for (const name of new Set([...m.keys(), ...t.keys()])) {
    const resource = name.startsWith("res.") || name.startsWith("gone.r:");
    const old = (resource ? oResources : (BESIDE as readonly string[]).includes(name) ? oBeside : o).get(name);
    const [here, there] = [m.get(name), t.get(name)];
    let [sets, took] = [sheet.get(name) !== sheetWas.get(name), false];
    if (name.startsWith("rolls.")) took = sets && here !== undefined && sheet.get(name) === (JSON.parse(here) as { h: string }).h;
    else if (resource) {
      const held = [...brought.resources].find(([id]) => `res.${hash12(id)}` === name);
      [sets, took] = [held !== undefined, held !== undefined && here !== undefined && held[1] === (JSON.parse(here) as { h: string }).h];
    } else {
      const set = brought.beside[name as "ac"];
      if (set !== undefined) sheet.set(name, text(set));
      sets ||= set !== undefined;
      took = sets && sheet.get(name) === here;
      if (whole.has(name)) {
        const held = mine.base[name as "skills"];
        const changed = [...names.get(name)!].filter((n) => sheet.get(`${name}.${n}`) !== sheetWas.get(`${name}.${n}`));
        [sets, took] = [changed.length > 0, held !== undefined && changed.some((n) => text(named(name as "skills", held)[n]) === sheet.get(`${name}.${n}`))];
      }
    }
    const left = took ? here : here === old ? there : there === old || sets ? here : there;
    if (here !== old && there !== old && here !== there) reached[sets ? "bothSet" : "bothLeft"]!++;
    if (took && here === old && there !== old) reached.tookTheSame!++;
    if (left !== undefined) entries.set(name, left);
  }
  // One key of D&D Beyond's is one roll's or one class resource's: the one this Save puts there under it, else the room's.
  const isLink = (name: string) => name.startsWith("rolls.") || name.startsWith("res.");
  const keyOf = (name: string) => (JSON.parse(entries.get(name)!) as { k: string }).k;
  const puts = (name: string) => (name.startsWith("rolls.") ? sheet.has(name) && sheet.get(name) !== sheetWas.get(name) : [...brought.resources].some(([id, held]) => held !== null && `res.${hash12(id)}` === name));
  for (const name of [...entries.keys()].filter(isLink)) {
    if (!entries.has(name)) continue;
    const twins = [...entries.keys()].filter((n) => isLink(n) && keyOf(n) === keyOf(name));
    if (twins.length < 2) continue;
    reached[name.startsWith("res.") ? "twoResources" : "twoLinks"]!++;
    const stays = twins.find((n) => m.has(n) && puts(n)) ?? twins.find((n) => t.has(n));
    for (const n of twins) if (n !== stays) entries.delete(n);
  }
  for (const entry of [...entries].filter(([name]) => isLink(name))) if (entries.delete(`gone.${(JSON.parse(entry[1]) as { k: string }).k}`)) reached.cameBack!++;
  reached.merged!++;
  return { entries, of };
}

const hashed = (ids: ReadonlyMap<string, string>) => new Map([...ids].map(([from, to]) => [hash12(from), hash12(to)]));
/** A record whose rolls go by other ids, each a hash as the record has it. */
const move = (record: DdbSyncPatch, to: ReadonlyMap<string, string>): DdbSyncPatch => ({ ...record, rolls: Object.fromEntries(Object.entries(record.rolls).map(([id, e]) => [to.get(id) ?? id, e])) });

const weapon = (id: string, name: string, n: number): PcRoll => ({ ...newRoll("weapon", id), name, save: { ability: "dex" }, dice: [{ formula: `1d6+${n}`, mod: true, type: "slashing" }] });
/** What a person types of a weapon or a class resource is never what D&D Beyond gives. */
const TYPED = 10;
const passOf = (roll: PcRoll | undefined) => roll?.save?.onPass;
const PASSES = [undefined, "half", "none"] as const;
/** The `n`th thing a person does to a roll by hand, as the editor does it: what a pass takes, a name of its own, a rider. */
function byHand(roll: PcRoll, n: number): PcRoll {
  const { onPass: _onPass, ...save } = roll.save!;
  const picked = PASSES[n];
  const next = n < 3 ? { ...roll, save: picked ? { ...save, onPass: picked } : save } : n === 3 ? { ...roll, name: `${roll.name} of old` } : { ...roll, dice: [...roll.dice, { formula: "1d4", type: "fire" as const, optional: true as const }].slice(0, 2) };
  return editedRoll(roll, next);
}

function live(steps: readonly Step[], start: { block: boolean; synced: boolean }, reached: Record<string, number>): void {
  let ids = 0;
  const newId = () => `i${++ids}`;
  const sheets = LINKS.map(() => Object.fromEntries(KEYS.map((k) => [k, VALUES[k][1]])) as Sheet);
  /** The hash of every roll and class resource a read gave. */
  const given = new Set<string>();
  const fill = ({ link, skip }: Read): PcFill => {
    const s = sheets[link]!;
    const rolls = (["sword", "bow"] as const).flatMap((k) => (s[k] ? [weapon(newId(), ROLLS[k], s[k])] : []));
    const resources: FillResource[] = (["rage", "luck"] as const).flatMap((k) => (s[k] ? [{ name: RESOURCES[k], max: s[k], reset: "long" as const, used: 0 }] : []));
    for (const h of [...rolls.map(rollHash), ...resources.map(resourceHash)]) given.add(h);
    return {
      source: "ddb",
      stats: {
        ...(skip === 1 ? {} : { abilities: { ...EMPTY_PC_STATS.abilities, dex: s.dex, str: s.str }, adjust: { ...(s.init ? { init: s.init } : {}), ...(s.conSave ? { saves: { con: s.conSave } } : {}) }, critOn: s.crit }),
        ...(skip === 2 ? {} : { saves: s.save ? ["wis"] : [], skills: s.stealth ? { stealth: s.stealth } : {}, jack: s.jack }),
        ...(skip === 4 ? {} : { defenses: s.fire ? { fire: s.fire } : {}, spellAbility: s.spell }),
        rolls: skip === 8 ? [] : rolls,
      },
      level: s.level,
      actor: { sheetUrl: `https://www.dndbeyond.com/characters/${LINKS[link]!}`, ...(skip === 1 ? {} : { ac: s.ac }), ...(skip === 2 ? {} : { hpMax: s.hpMax }), speeds: { walk: s.walk } },
      warnings: [],
      read: { weapon: skip !== 8, spell: true, other: true, resource: skip !== 4 },
      ...(skip === 4 ? {} : { resources }),
    };
  };
  /**
   * What a re-sync may take away or change by itself. Whatever no read gave was typed, and a pick for a pass is always somebody's. With the
   * record of the same character a pick alone is no edit of its roll (docs/design/design-v1-resync.md 2.1, 2.4): it goes with a weapon that
   * D&D Beyond took away, and stays on one that is there.
   */
  const untouchedAlone = (who: Character) => {
    for (const link of [0, 1]) {
      for (const bare of [false, true]) {
        for (const none of [false, true]) {
          const f = { ...fill({ link, ticks: 0, skip: 0 }), ...(none ? { resources: [] } : {}) };
          const { ddbSync, ...without } = who;
          const character = bare ? without : who;
          const plan = planSync({ mode: "resync", stats: who.stats, level: who.level, character, fill: none ? { ...f, stats: { ...f.stats, rolls: [] } } : f, newId });
          const result = syncResult(plan, defaultTicks(plan));
          const same = !bare && ddbSync?.from === LINKS[link];
          const at = `${same ? "the same character" : bare ? "no record" : "another character"}, ${none ? "with nothing left" : "as it is"}`;
          for (const roll of who.stats!.rolls) {
            const now = result.stats.rolls.find((r) => r.id === roll.id);
            const typed = !given.has(rollHash(roll));
            if (typed || (passOf(roll) && !same)) {
              reached[typed ? "typedStays" : "pickStays"]!++;
              assert.ok(now && rollHash(now) === rollHash(roll), `${at}: ${roll.name} was touched, and is taken away or replaced`);
            }
            if (now) assert.equal(passOf(now), passOf(roll), `${at}: the pick for a pass`);
          }
          for (const r of who.resources ?? []) if (!given.has(resourceHash(r))) assert.ok((result.resources ?? who.resources!).some((x) => x.id === r.id && x.max === r.max), `${at}: ${r.name} was typed, and is taken away or replaced`);
        }
      }
    }
  };
  const ticksOf = (plan: SyncPlan, bits: number) => new Set([...plan.items, ...plan.also, ...plan.spent].filter((_, i) => (bits >> i % 16) & 1).map((i) => i.id));

  const table = new UndoTable(room({ characters: { bree: character("bree", { name: "Bree", ownerIds: [P1.memberId], level: 5, ...(start.block ? { stats: { ...(structuredClone(EMPTY_PC_STATS) as PcStats), rolls: [weapon("own", "Longsword", TYPED + 1)] } } : {}) }) } }));
  const bree = () => table.state.characters.bree!;
  const play = (who: typeof DM | typeof P1, op: Op) => {
    assert.ok(opSchema.safeParse(op).success, JSON.stringify(opSchema.safeParse(op).error?.issues));
    const allowed = canApply(op, who, table.state, { canUseAsset: () => true });
    if (allowed.ok) assert.equal(table.play(who, op), "ok");
    return allowed;
  };
  const update = (patch: CharacterPatch): Op => ({ t: "character.update", characterId: "bree", patch });
  const resync = (r: Read) => {
    const who = bree();
    const plan = planSync({ mode: "resync", stats: who.stats, level: who.level, character: who, fill: fill(r), newId });
    const sent = syncPatch(who, syncResult(plan, ticksOf(plan, r.ticks)));
    if (sent) assert.ok(play(DM, { ...update(sent.patch), ...(sent.expect ? { expect: sent.expect } : {}) } as Op).ok);
  };

  let sheet: { opened: ReturnType<typeof openDraft>; flow: FlowState; recordWas: string } | null = null;
  let sent: { op: Extract<Op, { t: "character.update" }>; brought: Brought } | null = null;
  const tell = (event: FlowEvent) => {
    const { state, effects } = stepFlow(sheet!.flow, event);
    sheet!.flow = state;
    for (const effect of effects) {
      if (effect.kind === "send") send();
      else if (effect.kind === "close") sheet = null;
    }
  };
  /** A Save on a page with nothing else on its way. */
  const send = () => {
    const { opened, flow } = sheet!;
    const save = sheetSave(flow, opened, bree(), bree());
    if (!save) return tell({ t: "saved", answer: "taken" });
    const { brought, patch, expect } = save;
    sent = { brought, op: { t: "character.update", characterId: "bree", patch, ...(expect ? { expect } : {}) } };
  };
  const review = (f: PcFill, bits: number | undefined, only: boolean) => {
    const { opened, flow } = sheet!;
    const plan = editorSyncPlan(f, flow, opened, bree(), newId);
    const ticks = bits === undefined ? flow.review!.ticks! : ticksOf(plan, bits);
    if (!only) {
      tell({ t: "open", step: "ddb" });
      tell({ t: "read", fill: f, lines: [], ticks });
    }
    const result = syncResult(plan, ticks);
    // The editor keeps Use it off for a record too large to save.
    assert.ok(recordFits(result.record));
    tell({ t: "use", sync: editorSyncUse(result, opened, bree(), { fill: f, ticks }, only ? { pending: flow.record, made: flow.made } : undefined) });
  };
  const arrive = () => {
    if (!sent) return;
    const { op, brought } = sent;
    sent = null;
    const before = bree();
    const allowed = play(P1, op);
    if (allowed.ok) {
      landed(before, op.patch, brought);
      if (bree().stats) untouchedAlone(bree());
      return tell({ t: "saved", answer: "taken" });
    }
    assert.equal(allowed.message, CHARACTER_CHANGED);
    const changed = changedMeanwhile(op.expect, before);
    assert.ok(changed, "a refusal the page can tell the reason of");
    reached[changed]!++;
    if (changed === "again") tell({ t: "again" });
    else {
      tell({ t: "saved", answer: "refused", stale: true });
      review(sheet!.flow.review!.fill, undefined, true);
      tell({ t: "save" });
    }
  };
  const landed = (before: Character, patch: CharacterPatch, brought: Brought) => {
    const { opened, flow, recordWas } = sheet!;
    const after = bree();
    const { at: _at, ...stored } = after.ddbSync ?? { at: "", base: {}, rolls: {} };
    if (opened.had && !before.stats) {
      if (!patch.stats) return;
      reached.restored!++;
      const blank = opened.draft.level === undefined && flow.draft.level === undefined;
      if (!blank && flow.draft.level === undefined && before.level !== undefined) reached.cleared!++;
      assert.deepEqual([after.stats, after.level], [flow.draft.stats, blank ? before.level : flow.draft.level], "the draft as it was typed, and someone else's level only where it was blank from the start");
      const { at: _was, ...own } = brought.mine ? { at: "", ...brought.mine } : (opened.ddbSync ?? { at: "", base: {}, rolls: {} });
      assert.deepEqual(stored, own);
      return;
    }
    if (!brought.mine) {
      assert.deepEqual(after.ddbSync, before.ddbSync, "no read, so the record is not this Save's to change");
      return;
    }
    // A roll both sides read in is the stored one from then on, whatever each read gave.
    const there = new Map((before.stats?.rolls ?? []).map((r) => [r.id, r]));
    const opens = new Map(opened.draft.stats.rolls.map((r) => [r.id, r]));
    const pairs = new Map<string, string>();
    if (before.ddbSync && before.ddbSync.from === brought.mine.from) {
      for (const r of flow.draft.stats.rolls) {
        if (there.has(r.id) || text(opens.get(r.id)) === text(r)) continue;
        const k = brought.mine.rolls[hash12(r.id)]?.k;
        const same = [...there.keys()].find((id) => k !== undefined && before.ddbSync!.rolls[hash12(id)]?.k === k && !opens.has(id) && !flow.draft.stats.rolls.some((d) => d.id === id));
        if (same) pairs.set(r.id, same);
      }
    }
    /** The rolls both sides read in that someone there typed on, which this sheet holds as its read gave them. */
    const typedThere = new Set<string>();
    for (const r of flow.draft.stats.rolls) {
      const at = pairs.get(r.id) ?? r.id;
      const [was, room] = [opens.get(r.id), there.get(at)];
      if (!room) continue;
      const rest = was !== undefined && rollHash(was) === rollHash(r);
      if (pairs.has(r.id)) {
        reached[rollHash(room) === rollHash(r) ? "readAlike" : "readApart"]!++;
        if (rollHash(r) === brought.mine.rolls[hash12(r.id)]!.h && rollHash(room) !== before.ddbSync!.rolls[hash12(at)]!.h) typedThere.add(at);
      }
      const now = after.stats!.rolls.filter((x) => x.id === r.id || x.id === at);
      assert.equal(now.length, 1, "one roll");
      assert.equal(rollHash(now[0]!), rollHash(rest || typedThere.has(at) ? room : r), "as the one who changed it has it, and as this Save has it where both did");
      const picks = passOf(r) !== passOf(was);
      if (!picks && passOf(room) !== passOf(r)) reached[pairs.has(r.id) ? "passKept" : "passKeptById"]!++;
      assert.equal(passOf(now[0]), passOf(picks ? r : room), "what a pass takes is the DM's pick where the player made none");
    }
    reached.typedThere! += typedThere.size;
    const asThere = (d: PcDraft): PcDraft => ({ ...d, stats: { ...d.stats, rolls: d.stats.rolls.map((r) => ({ ...r, id: pairs.get(r.id) ?? r.id })).filter((r) => !typedThere.has(r.id)) } });
    const draft = asThere(flow.draft);
    const keys = [...Object.values(stored.rolls), ...Object.values(stored.res ?? {})].map((e) => e.k);
    assert.equal(new Set(keys).size, keys.length, "each of D&D Beyond's rolls and class resources is one's here");
    // A roll added on both sides is stored under the first one's id, which the record then goes by.
    const kept = new Map(mergeRolls(opened.draft.stats.rolls, draft.stats.rolls, before.stats?.rolls ?? []).map((r) => [r.id, r]));
    const renames = hashed(pairs);
    for (const r of draft.stats.rolls) {
      if (kept.has(r.id) || opened.draft.stats.rolls.some((o) => o.id === r.id)) continue;
      const twin = [...kept.values()].find((k) => text({ ...k, id: "" }) === text({ ...r, id: "" }) && !draft.stats.rolls.some((d) => d.id === k.id) && ![...renames.values()].includes(hash12(k.id)));
      if (twin) renames.set(hash12(r.id), hash12(twin.id));
    }
    if (renames.size > 0) reached.joined!++;
    const mine = move(brought.mine, renames);
    if (!before.ddbSync || (text(before.ddbSync) === recordWas && [brought.made.beside, brought.made.resources].every((r) => text(r) === recordWas))) {
      reached.asItIs!++;
      assert.deepEqual(stored, mine, "nobody changed it, so the reviewed one is saved as it is");
      return;
    }
    const block = brought.made.block && move(brought.made.block, hashed(pairs));
    const want = expected(asThere(opened.draft), draft, { ...brought, mine, made: { ...brought.made, ...(block ? { block } : {}) } }, before.ddbSync, reached);
    if ("whole" in want) {
      const { at: _old, ...whole } = { at: "", ...want.whole };
      assert.deepEqual(stored, whole);
    } else assert.deepEqual(new Map([...want.of(stored)].sort()), new Map([...want.entries].sort()));
  };

  const act = (s: Step) => {
    if (s.t === "sheet") (sheets[s.link] as Record<Key, unknown>)[s.key] = VALUES[s.key][s.value % VALUES[s.key].length];
    else if (s.t === "resync") resync(s);
    else if (s.t === "undo") table.undo(DM, "setup");
    else if (s.t === "arrive") arrive();
    else if (s.t === "hand") {
      const { stats } = bree();
      const rolls = stats?.rolls.map((r) => (r.name.startsWith(ROLLS[s.key]) ? byHand(r, s.value) : r));
      if (rolls && text(rolls) !== text(stats!.rolls)) play(DM, update({ stats: { rolls } }));
    } else if (s.t === "level") play(DM, update({ level: [null, 5, 6][s.value]! }));
    else if (s.t === "typed") {
      const n = VALUES[s.key][s.value % VALUES[s.key].length] as number;
      const resources = bree().resources ?? [];
      if (s.key === "ac") play(DM, update({ actor: { ac: n } }));
      else if (s.key === "hpMax") play(DM, update({ actor: { hp: { max: n } } }));
      else if (s.key === "walk") play(DM, update({ actor: { speeds: { walk: n } } }));
      else play(DM, update({ resources: resources.flatMap((r) => (r.name !== RESOURCES[s.key as "rage"] ? [r] : n === 0 ? [] : [{ ...r, max: TYPED + n }])).map(({ used: _used, ...r }) => r) }));
    } else if (s.t === "open") {
      if (sheet) return;
      const opened = openDraft(bree());
      sheet = { opened, flow: openFlow(opened.draft), recordWas: text(opened.ddbSync) };
    } else if (!sheet || sheet.flow.saving) return;
    else if (s.t === "save") tell({ t: "save" });
    else if (s.t === "pick") tell({ t: "edit", update: (d) => ({ ...d, stats: { ...d.stats, rolls: d.stats.rolls.map((r) => (r.name.startsWith(ROLLS[s.key]) ? byHand(r, s.value % 3) : r)) } }) });
    else if (s.t === "clear") tell({ t: "edit", update: (d) => ({ ...d, level: undefined }) });
    else if (s.t === "read") review(fill(s), s.ticks, false);
    else if (s.t === "edit") tell({ t: "edit", update: (d) => typed(d, s.key, VALUES[s.key][s.value % VALUES[s.key].length], newId) });
  };
  if (start.synced) act({ t: "resync", link: 0, ticks: 0xffff, skip: 0 });
  act({ t: "open" });
  for (const s of steps) act(s);
  act({ t: "save" });
  for (let i = 0; sent; i++) {
    assert.ok(i < 20, "the Save lands");
    act({ t: "arrive" });
  }
  // What it left still parses for the next re-sync, which finds each roll and class resource of the record once.
  act({ t: "resync", link: 0, ticks: 0, skip: 0 });
}

function typed(d: PcDraft, k: Key, v: unknown, newId: () => string): PcDraft {
  const s = d.stats;
  const put = (stats: Partial<PcStats>): PcDraft => ({ ...d, stats: { ...s, ...stats } });
  const { [k === "jack" ? "jack" : k === "crit" ? "critOn" : "spellAbility"]: _off, ...without } = s;
  switch (k) {
    case "dex":
    case "str":
      return put({ abilities: { ...s.abilities, [k]: v as number } });
    case "save":
      return put({ saves: v ? ["wis"] : [] });
    case "stealth":
      return put({ skills: v ? { stealth: v as "prof" } : {} });
    case "init": {
      const { init: _init, ...rest } = s.adjust;
      return put({ adjust: v ? { ...rest, init: v as number } : rest });
    }
    case "conSave": {
      const { saves: _saves, ...rest } = s.adjust;
      return put({ adjust: v ? { ...rest, saves: { con: v as number } } : rest });
    }
    case "fire":
      return put({ defenses: v ? { fire: v as "immune" } : {} });
    case "level":
      return { ...d, level: v as number };
    case "sword":
    case "bow": {
      const others = s.rolls.filter((r) => r.name !== ROLLS[k]);
      const own = s.rolls.find((r) => r.name === ROLLS[k]);
      return put({ rolls: v ? [...others, weapon(own?.id ?? newId(), ROLLS[k], TYPED + (v as number))] : others });
    }
    default:
      return { ...d, stats: (v ? { ...without, [k === "jack" ? "jack" : k === "crit" ? "critOn" : "spellAbility"]: v } : without) as PcStats };
  }
}

describe("the D&D Beyond record over opened, edited and re-synced sheets", () => {
  test("each entry is the one whose value the sheet holds, whoever changed it and whatever crossed on the way", () => {
    const reached = { merged: 0, asItIs: 0, restored: 0, linkedHere: 0, linkedThere: 0, linkedBoth: 0, linkedSame: 0, bothSet: 0, bothLeft: 0, tookTheSame: 0, cameBack: 0, joined: 0, again: 0, resources: 0, cleared: 0, readAlike: 0, readApart: 0, twoLinks: 0, twoResources: 0, typedThere: 0, passKept: 0, passKeptById: 0, typedStays: 0, pickStays: 0 };
    holds(
      fc.property(fc.array(step, { minLength: 4, maxLength: 30, size: "max" }), fc.record({ block: fc.boolean(), synced: fc.constantFrom(true, true, false) }), (steps, start) => live(steps, start, reached)),
      2500,
    );
    for (const [path, count] of Object.entries(reached)) assert.ok(count > 0, `the run reached ${path}: ${JSON.stringify(reached)}`);
  });
});
