import { parseFormula } from "#shared/dice/formula.ts";
import { BLOCK_SAVES_TOO_FAST, LIMITS, serializedBytes } from "#shared/limits.ts";
import { ABILITY_KEYS, type AbilityKey, type Character, type DdbSync, type PcDice, type PcRoll, type PcStats, type SkillKey } from "#shared/model.ts";
import { stableStringify } from "#shared/project.ts";
import { MAX_PC_ROLLS, type CharacterPatch, type DdbSyncPatch, type PcStatsPatch } from "#shared/protocol.ts";
import { hash12, recordOver, rekeySync, rollHash, sameRecord, type RecordsBefore, type SheetSaved } from "#shared/rules/pcSync.ts";
import { applyPcStatsPatch, EMPTY_PC_STATS, pcDerived, pcRollFits, type PcNumber } from "#shared/rules/pcStats.ts";
import { capitalized } from "#shared/text.ts";
import { fullWords } from "../../lib/fullWords.ts";
import type { OpAnswer, OpRefusal } from "../../state/types.ts";

/**
 * The stat block editor's draft (docs/design/design-v1-pc-stats.md 7.2), as plain
 * functions for node --test: the totals a player types, the one patch a
 * Save sends, and the problems that keep Save off. A typed total keeps its
 * difference from what the rules give as that number's adjustment
 * (section 3.3), so the editor never asks where a bonus came from.
 */

export type PcDraft = { stats: PcStats; level: number | undefined };

/** What the editor opens with: the character's block, or the empty one for "Add a stat block", whether it had one, and the D&D Beyond record that describes it. */
export function openDraft(character: Pick<Character, "stats" | "level" | "ddbSync">): { draft: PcDraft; had: boolean; ddbSync?: DdbSync } {
  const stats = character.stats ?? (structuredClone(EMPTY_PC_STATS) as PcStats);
  return { draft: { stats, level: character.level }, had: character.stats !== undefined, ...(character.ddbSync ? { ddbSync: character.ddbSync } : {}) };
}

/** A number the editor shows as one field holding its total. */
export type TotalKey =
  | { kind: "save"; ability: AbilityKey }
  | { kind: "skill"; skill: SkillKey }
  | { kind: "init" }
  | { kind: "passive" }
  | { kind: "spellDc" }
  | { kind: "spellAttack" };

/** The number behind a field, or undefined for a spell number without a spellcasting ability. */
export function numberOf(stats: PcStats, level: number | undefined, key: TotalKey): PcNumber | undefined {
  const d = pcDerived(stats, level);
  switch (key.kind) {
    case "save":
      return d.saves[key.ability];
    case "skill":
      return d.skills[key.skill];
    case "init":
      return d.initiative;
    case "passive":
      return d.passive;
    case "spellDc":
      return d.spell?.dc;
    case "spellAttack":
      return d.spell?.attack;
  }
}

const ADJUST_MIN = -20;
const ADJUST_MAX = 20;

function clampAdjust(n: number): number {
  return Math.min(ADJUST_MAX, Math.max(ADJUST_MIN, Math.round(n)));
}

/**
 * A typed total stored as its difference from the rules, clamped to the
 * adjustments' bounds, so the field then shows the total that holds.
 * Clearing the field, null, sets the difference to 0. An adjustment of 0
 * is left out, as absent reads as 0.
 */
export function withTotal(stats: PcStats, level: number | undefined, key: TotalKey, total: number | null): PcStats {
  const number = numberOf(stats, level, key);
  if (!number) return stats;
  const value = total === null ? 0 : clampAdjust(total - number.base);
  const adjust = { ...stats.adjust };
  if (key.kind === "save" || key.kind === "skill") {
    const field = key.kind === "save" ? "saves" : "skills";
    const name = key.kind === "save" ? key.ability : key.skill;
    const map: Record<string, number> = { ...(adjust[field] ?? {}) };
    if (value === 0) delete map[name];
    else map[name] = value;
    if (Object.keys(map).length === 0) delete adjust[field];
    else (adjust as Record<string, unknown>)[field] = map;
  } else {
    const field = key.kind;
    if (value === 0) delete adjust[field];
    else adjust[field] = value;
  }
  return { ...stats, adjust };
}

/** "All saves" and "All checks", which are bonuses of their own with nothing derived under them. */
export function withAllBonus(stats: PcStats, field: "allSaves" | "allChecks", value: number | null): PcStats {
  const adjust = { ...stats.adjust };
  const n = value === null ? 0 : clampAdjust(value);
  if (n === 0) delete adjust[field];
  else adjust[field] = n;
  return { ...stats, adjust };
}

const PARTS = ["abilities", "saves", "skills", "adjust", "defenses", "rolls", "jack", "alert", "spellAbility", "critOn", "evasion"] as const satisfies readonly (keyof PcStats)[];

/** The parts of `draft` that differ from `base`, each whole, and null for an optional one the draft took away. */
export function statsPatch(base: Partial<PcStats>, draft: PcStats): PcStatsPatch {
  const patch: Record<string, unknown> = {};
  for (const part of PARTS) {
    if (stableStringify(base[part]) === stableStringify(draft[part])) continue;
    patch[part] = draft[part] ?? null;
  }
  return patch as PcStatsPatch;
}

/** The parts that hold a value under each of several names, such as a score for each ability. */
const KEYED = ["abilities", "skills", "adjust", "defenses"] as const satisfies readonly (keyof PcStats)[];

type Keyed = Readonly<Record<string, unknown>>;
const isKeyed = (value: unknown): value is Keyed => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A part a Save leaves, name by name: the character's as it is now
 * (`live`), with only the values the draft changed, added or took away of
 * the ones it opened with. Every other value stays as someone else left
 * it, and one changed on both sides reads as this Save has it. The
 * adjustments hold two such parts of their own, the saves' and the
 * skills', which go in the same way and are left out once empty.
 */
export function mergeKeys(opened: Keyed, draft: Keyed, live: Keyed): Record<string, unknown> {
  const out: Record<string, unknown> = { ...live };
  for (const key of new Set([...Object.keys(opened), ...Object.keys(draft)])) {
    const [was, mine] = [opened[key], draft[key]];
    if (stableStringify(was) === stableStringify(mine)) continue;
    const inner = isKeyed(was) || isKeyed(mine);
    const value = inner ? mergeKeys((was ?? {}) as Keyed, (mine ?? {}) as Keyed, (out[key] ?? {}) as Keyed) : mine;
    if (value === undefined || (inner && Object.keys(value as Keyed).length === 0)) delete out[key];
    else out[key] = value;
  }
  return out;
}

/** The proficient saves a Save leaves, as mergeKeys leaves a part: each ability is on the list or off it. */
export function mergeSaves(opened: readonly AbilityKey[], draft: readonly AbilityKey[], live: readonly AbilityKey[]): AbilityKey[] {
  return ABILITY_KEYS.filter((key) => (opened.includes(key) === draft.includes(key) ? live : draft).includes(key));
}

const sameRoll = (a: PcRoll | undefined, b: PcRoll): boolean => a !== undefined && stableStringify(a) === stableStringify(b);

/** What a roll holds, without its id. */
const contentOf = ({ id: _id, ...roll }: PcRoll): string => stableStringify(roll);

/**
 * The rolls a Save leaves, told apart by id: the character's as they are
 * now (`live`), with only what the draft added, changed or took away of
 * the ones it opened with. Every other roll stays as someone else left it.
 * A roll changed on both sides reads as this Save has it, and one changed
 * here and taken away elsewhere comes back, so nothing typed is lost. What a
 * pass takes is a choice of its own (rollOver).
 *
 * Two people who each read one D&D Beyond character in hold the same rolls
 * under different ids. So a roll added elsewhere and one added here that
 * hold the same are one roll, matched one for one, since two equal Daggers
 * may both be meant. The one stored stays (storedAs): an editor opened since
 * knows it by its id, and could not change or remove it under another. Two
 * that changed in D&D Beyond between the reads hold different things, and
 * only the sync records tell that they are one (asLinked).
 */
export function mergeRolls(opened: readonly PcRoll[], draft: readonly PcRoll[], live: readonly PcRoll[]): PcRoll[] {
  // Nothing changed elsewhere, so the draft's order holds too.
  if (stableStringify(opened) === stableStringify(live)) return [...draft];
  const was = new Map(opened.map((r) => [r.id, r]));
  const mine = new Map(draft.map((r) => [r.id, r]));
  const stored = storedAs(opened, draft, live);
  const kept = live.flatMap((r) => {
    const own = mine.get(r.id);
    if (!own) return was.has(r.id) ? [] : [r];
    return [rollOver(was.get(r.id), own, r)];
  });
  const placed = new Set(kept.map((r) => r.id));
  return [...kept, ...draft.filter((r) => !placed.has(r.id) && !stored.has(r.id) && !sameRoll(was.get(r.id), r))];
}

/**
 * A roll this Save and the character both have, in its two parts: what a pass
 * takes, which a person picks and no read of D&D Beyond gives, and all the
 * rest. Each is this draft's where it changed it, and the one there where it
 * did not, as a re-sync keeps the choice (pcSync.ts takenRoll). Once either
 * side's edit made it the player's own (editedRoll) it stays that, whoever
 * the parts are from: a re-sync that has no record to go by takes away or
 * replaces every roll that still bears the import's mark.
 */
function rollOver(was: PcRoll | undefined, own: PcRoll, there: PcRoll): PcRoll {
  // A range is no part of the hash, and one that this draft's read brought is a change of it.
  const rest = was && rollHash(was) === rollHash(own) && (!own.ddb || own.range === was.range) ? there : own;
  const pass = there.save && own.save?.onPass === was?.save?.onPass ? there : own;
  const merged = withPass(rest, pass.save?.onPass);
  const edited = (r: PcRoll) => !r.ddb && (!was || was.ddb === true);
  return edited(own) || edited(there) ? asOwn(merged) : merged;
}

function withPass(roll: PcRoll, onPass: NonNullable<PcRoll["save"]>["onPass"]): PcRoll {
  if (!roll.save) return roll;
  const { onPass: _onPass, ...save } = roll.save;
  return { ...roll, save: onPass === undefined ? save : { ...save, onPass } };
}

/** The draft's added rolls that are there already, each one's id to the id of the stored roll it is the same as (mergeRolls). */
function storedAs(opened: readonly PcRoll[], draft: readonly PcRoll[], live: readonly PcRoll[]): Map<string, string> {
  const known = new Set([...opened, ...draft].map((r) => r.id));
  const taken = new Set([...opened, ...live].map((r) => r.id));
  const added = draft.filter((r) => !taken.has(r.id));
  const stored = new Map<string, string>();
  for (const r of live) {
    if (known.has(r.id)) continue;
    const i = added.findIndex((a) => contentOf(a) === contentOf(r));
    if (i >= 0) stored.set(added.splice(i, 1)[0]!.id, r.id);
  }
  return stored;
}

/**
 * The rolls this Save puts on the sheet that someone else's read put there
 * meanwhile under another id, each one's id to that one's: both records link
 * them to one weapon or spell of one D&D Beyond character. Each was added
 * here, or changed here and taken away there. One that is there under its own
 * id stays the one it is, and the record keeps its link (pcSync.ts).
 */
function asLinked(opened: readonly PcRoll[], draft: readonly PcRoll[], live: readonly PcRoll[], mine: DdbSyncPatch, theirs: DdbSyncPatch | undefined): Map<string, string> {
  const linked = new Map<string, string>();
  if (!theirs || mine.from !== theirs.from) return linked;
  const was = new Map(opened.map((r) => [r.id, r]));
  const there = new Set(live.map((r) => r.id));
  const puts = new Map(draft.flatMap((r) => (there.has(r.id) || sameRoll(was.get(r.id), r) ? [] : [[mine.rolls[hash12(r.id)]?.k, r.id]])));
  const known = new Set([...opened, ...draft].map((r) => r.id));
  for (const r of live) {
    const k = theirs.rolls[hash12(r.id)]?.k;
    const own = k !== undefined && !known.has(r.id) ? puts.get(k) : undefined;
    if (own !== undefined && !linked.has(own)) linked.set(own, r.id);
  }
  return linked;
}

/**
 * The rolls a sheet opened with (`was`) and the draft's, those that are one
 * with a roll there (asLinked) under that one's id, so a Save merges each as
 * a roll both sides have. One the draft holds just as its own read gave it
 * changes nothing that a person typed there since, as a re-sync keeps an
 * edited roll: that read is then what the two started from.
 */
function asStored(opened: readonly PcRoll[], draft: readonly PcRoll[], live: readonly PcRoll[], mine: DdbSyncPatch | null | undefined, theirs: DdbSyncPatch | undefined): { linked: Map<string, string>; was: PcRoll[]; rolls: PcRoll[] } {
  const linked = mine ? asLinked(opened, draft, live, mine, theirs) : new Map<string, string>();
  if (!mine || linked.size === 0) return { linked, was: [...opened], rolls: [...draft] };
  const stored = (r: PcRoll): PcRoll => ({ ...r, id: linked.get(r.id) ?? r.id });
  const given = (record: DdbSyncPatch | undefined, r: PcRoll | undefined) => r !== undefined && record?.rolls[hash12(r.id)]?.h === rollHash(r);
  const was = new Map(opened.map((r) => [r.id, r]));
  for (const r of draft) {
    if (!linked.has(r.id) || !given(mine, r) || given(theirs, live.find((l) => l.id === linked.get(r.id)))) continue;
    was.set(r.id, withPass(r, was.get(r.id)?.save?.onPass));
  }
  return { linked, was: [...was.values()].map(stored), rolls: draft.map(stored) };
}

/**
 * The sync record a Save brings (flow.ts sheetRecord): the one of its own
 * D&D Beyond read, or null with none, the records it was made from, and
 * what the Save sets beside the block.
 */
export type SheetRecord = { mine: DdbSyncPatch | null; made: RecordsBefore } & Pick<SheetSaved, "beside" | "resources">;

/**
 * The one `character.update` a Save sends (7.2): the parts that differ from
 * the block the editor opened with, so a part another device changed
 * meanwhile is kept unless this draft changed it too, and the level when it
 * changed. The server replaces a part whole, so one that holds several
 * values goes in over what `live` holds of it now, with only this draft's
 * changes on it (mergeRolls, mergeKeys, mergeSaves). Such a part goes even
 * when that leaves it as it is, so a Save that counts on a roll or a value
 * being there or gone is refused when that changes on its way (flow.ts
 * saveExpect). A D&D Beyond fill's record goes along, over the one there now
 * (pcSync.ts recordOver) and naming each roll by the id it is stored under,
 * unless that leaves the record there as it is. A roll both sides read in
 * goes by the stored one's id from the start (asStored), so it is one roll
 * that both sides have. A character without a block
 * always gets one, the empty block if nothing was typed. Null when there is
 * nothing to send.
 */
export function savePatch(opened: PcDraft, had: boolean, draft: PcDraft, live?: Pick<Character, "stats" | "level" | "ddbSync">, record?: SheetRecord): CharacterPatch | null {
  const patch: CharacterPatch = {};
  const now = live?.stats ?? (EMPTY_PC_STATS as PcStats);
  const { linked, was, rolls } = asStored(opened.stats.rolls, draft.stats.rolls, now.rolls, record?.mine, live?.ddbSync);
  const stats = statsPatch(opened.stats, draft.stats);
  if (live) {
    for (const part of KEYED) if (stats[part]) (stats as Record<string, unknown>)[part] = mergeKeys(opened.stats[part], draft.stats[part], now[part]);
    if (stats.saves) stats.saves = mergeSaves(opened.stats.saves, draft.stats.saves, now.saves);
    if (stats.rolls) stats.rolls = mergeRolls(was, rolls, now.rolls);
  }
  if (record?.mine) {
    const mine = rekeySync(record.mine, new Map([...linked, ...storedAs(was, rolls, now.rolls)]));
    const { block } = record.made;
    const over = recordOver({ stats: { ...opened.stats, rolls: was }, level: opened.level, records: { ...record.made, ...(block ? { block: rekeySync(block, linked) } : {}) } }, { stats: { ...draft.stats, rolls }, level: draft.level, beside: record.beside, resources: record.resources }, mine, live?.ddbSync);
    if (!sameRecord(over, live?.ddbSync)) patch.ddbSync = over;
  }
  if (!had || Object.keys(stats).length > 0) patch.stats = stats;
  if (opened.level !== draft.level) patch.level = draft.level ?? null;
  if (Object.keys(patch).length === 0) return null;
  return had && live && !live.stats ? wholePatch(opened, draft, record) : patch;
}

/**
 * A Save over a block that was removed since its editor opened: the changes
 * alone would leave an empty block with only them in it, so the draft goes
 * whole, with its level and the record that tells its values apart. That is
 * the one the editor opened with where no fill made another, with its time,
 * since nothing was read since.
 */
function wholePatch(opened: PcDraft, draft: PcDraft, record: SheetRecord | undefined): CharacterPatch {
  const own = record?.mine ?? record?.made.block;
  // A level cleared here is cleared, and one that was blank from the start says nothing of the one there now. It goes also where it is there
  // already, since a Save does not expect it and it may change on the way.
  const says = draft.level !== undefined || opened.level !== undefined;
  return { stats: statsPatch({}, draft.stats), ...(says ? { level: draft.level ?? null } : {}), ...(own ? { ddbSync: own } : {}) };
}

/** Whether the draft holds anything not yet saved, for the question on close. An untouched empty block is nothing to lose. */
export function draftDirty(opened: PcDraft, draft: PcDraft): boolean {
  return Object.keys(statsPatch(opened.stats, draft.stats)).length > 0 || opened.level !== draft.level;
}

function formulaProblem(roll: PcRoll, text: string, what: string): string | null {
  if (text.trim() === "") return `${rollName(roll)}: type the ${what}, as 1d8 or 2d6+1.`;
  const parsed = parseFormula(text);
  return parsed.ok ? null : `${rollName(roll)}, ${what}: ${parsed.error}`;
}

function rollName(roll: Pick<PcRoll, "name" | "kind">): string {
  const name = roll.name.trim();
  if (name) return name;
  return roll.kind === "weapon" ? "A weapon" : roll.kind === "spell" ? "A spell" : "A roll";
}

/** Up to three quarters of the bound a block holds without a word, then its size shows, and past the bound it is a problem. */
export function sizeOf(stats: PcStats): { bytes: number; near: boolean; over: boolean } {
  const bytes = serializedBytes(stats);
  return { bytes, near: bytes > LIMITS.pcStatsBytes * 0.75, over: bytes > LIMITS.pcStatsBytes };
}

export function sizeText(bytes: number): string {
  return `This stat block is ${fullWords(bytes, LIMITS.pcStatsBytes)}.`;
}

/**
 * The problems that keep Save off (7.2): a roll with no name, a formula in
 * FORMULA_ERRORS' words, a roll with nothing to roll, a roll whose dice at
 * level 20 and a 9th-level slot go past one roll, and a block past its size.
 */
export function draftProblems(draft: PcDraft): string[] {
  const out: string[] = [];
  for (const roll of draft.stats.rolls) {
    if (roll.name.trim() === "") out.push(`${rollName(roll)} needs a name.`);
    const before = out.length;
    roll.dice.forEach((part, i) => {
      const which = roll.dice.length > 1 ? `dice ${i + 1}` : "dice";
      const problem = formulaProblem(roll, part.formula, which);
      if (problem) out.push(problem);
      if (part.upcast !== undefined) {
        const upcast = formulaProblem(roll, part.upcast, `${which} at higher levels`);
        if (upcast) out.push(upcast);
      }
      if (part.optional && part.name !== undefined && part.name.trim() === "") out.push(`${rollName(roll)}: name the part that applies only sometimes, as Sneak Attack, or untick it.`);
    });
    if (roll.attack === undefined && roll.save === undefined && roll.dice.length === 0) out.push(`${rollName(roll)} has nothing to roll. Give it an attack, a save or dice.`);
    else if (out.length === before && !pcRollFits(draft.stats, roll)) out.push(`${rollName(roll)} would roll more dice at level 20 or a 9th-level slot than one roll holds. Use fewer dice.`);
  }
  if (draft.stats.rolls.length > MAX_PC_ROLLS) out.push(`At most ${MAX_PC_ROLLS} rolls.`);
  const size = sizeOf(draft.stats);
  if (size.over) out.push(`${sizeText(size.bytes)} Remove a few rolls.`);
  return out;
}

/** A new roll from "Add a weapon", "Add a spell" or "Add a roll". A new spell reads the spellcasting ability and, as a cantrip, grows with level. */
export function newRoll(kind: PcRoll["kind"], id: string): PcRoll {
  if (kind === "weapon") return { id, name: "", kind, ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "", mod: true, type: "slashing" }] };
  if (kind === "spell") return { id, name: "", kind, ability: "spell", level: 0, dice: [{ formula: "", grows: true }] };
  return { id, name: "", kind, dice: [{ formula: "" }] };
}

/** A roll without the import's mark. D&D Beyond's range goes with it: the player's own roll goes by its name. */
function asOwn(roll: PcRoll): PcRoll {
  const { ddb: _ddb, range: _range, ...own } = roll;
  return own;
}

/**
 * A roll as edited here, which is the player's own from now on even if an
 * import made it (section 6.1). Only a cantrip's dice grow with level, and
 * a new spell starts as one, so a roll that stops being a cantrip, as when
 * its level is picked, drops the mark: its checkbox no longer shows, and a
 * level 2 spell would otherwise roll its dice twice over from level 5.
 */
export function editedRoll(roll: PcRoll, next: PcRoll): PcRoll {
  const out = roll.ddb ? asOwn(next) : next;
  const cantrip = out.kind === "spell" && (out.level ?? 0) === 0;
  if (cantrip || !out.dice.some((p) => p.grows)) return out;
  return { ...out, dice: out.dice.map(({ grows: _grows, ...part }) => part) };
}

/** A part made to say one thing: `upcast` only on damage or healing, a rider only on damage, its name only on a rider. */
export function tidyPart(part: PcDice): PcDice {
  const out: PcDice = { ...part };
  if (out.type === undefined || out.type === "healing") {
    delete out.optional;
    delete out.name;
  }
  if (out.type === undefined) delete out.upcast;
  if (!out.optional) delete out.name;
  return out;
}

/**
 * Why a Save cannot go when what others changed and the draft's come to more
 * than a block holds, in rolls or in size. The draft alone past either is a
 * problem of its own (draftProblems). What to do about it is left off for
 * an editor already closed, which has nothing left to remove.
 */
export function rollsOver(patch: CharacterPatch, name: string, live: Pick<Character, "stats"> | undefined, open: boolean): string | null {
  if (!patch.stats) return null;
  const count = patch.stats.rolls?.length ?? 0;
  if (count > MAX_PC_ROLLS) {
    const why = `Rolls were added to ${name}'s stat block while you edited it. With yours it would hold ${count}, and it holds at most ${MAX_PC_ROLLS}.`;
    return open ? `${why} Remove ${count - MAX_PC_ROLLS} here, then save again.` : why;
  }
  const { bytes, over } = sizeOf(applyPcStatsPatch(live?.stats ?? (EMPTY_PC_STATS as PcStats), patch.stats));
  if (!over) return null;
  const why = `${name}'s stat block changed while you edited it. With yours it would be ${fullWords(bytes, LIMITS.pcStatsBytes)}.`;
  return open ? `${why} Remove a few rolls here, then save again.` : why;
}

export type SaveOutcome = { kind: "saved" } | { kind: "problem"; text: string; retryInMs?: number };

/** A Save's answer in the editor's words (7.2). The budget's refusal keeps Save off for a few seconds. */
export function saveOutcome(answer: OpAnswer, refusal: Pick<OpRefusal, "message"> | undefined, name: string): SaveOutcome {
  if (answer === "taken") return { kind: "saved" };
  if (answer === "unknown") return { kind: "problem", text: `The connection dropped before the server answered. Check ${name}'s stat block before saving again.` };
  const message = refusal?.message.trim() ?? "";
  if (message === BLOCK_SAVES_TOO_FAST) return { kind: "problem", text: message, retryInMs: LIMITS.companionBlockWriteRefillMs };
  return { kind: "problem", text: message ? sentence(message) : "The server refused it." };
}

/** The toast for a Save answered after the editor closed: nothing once saved, since the block shows where it was opened. */
export function lateSaveText(name: string, answer: OpAnswer, refusal?: Pick<OpRefusal, "message">): string | null {
  if (answer === "taken") return null;
  if (answer === "unknown") return `The connection dropped before the server answered, so ${name}'s stat block may not have been saved. Check it.`;
  const why = refusal?.message.trim().replace(/\.$/, "");
  return why ? `${name}'s stat block was not saved. ${capitalized(why)}.` : `${name}'s stat block was not saved.`;
}

function sentence(text: string): string {
  const capital = capitalized(text);
  return /[.!?]$/.test(capital) ? capital : `${capital}.`;
}
