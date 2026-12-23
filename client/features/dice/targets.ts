import { keptD20 } from "#shared/dice/roll.ts";
import type { LogEntry, RoomState, Token } from "#shared/model.ts";
import { distanceFt } from "#shared/rules/distance.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { hpLess } from "#shared/rules/hp.ts";
import { displayName } from "../../lib/scene.ts";
import { joinNames } from "../clock/words.ts";
import { tokenAccess } from "../tokens/access.ts";
import { damageSummary } from "./damageSummaryLines.ts";
import { hpChips, type HpChip } from "./options.ts";
import type { Labels } from "../../lib/labels.ts";

/*
 * Who a damage roll's "Apply to" chips name, and what they carry (QOL audit
 * Q2, D-261106-102 and 116). A logged roll knows at most its creature,
 * never the attack or its reach, so the chips rank and never cut by range:
 * the roller's enemies first, then everyone else, each nearest the roller
 * first, four at a time. A roll for no creature here offers the selection,
 * unranked. Pure, for the tests and for every surface that draws chips:
 * the turn card, the Dice panel's newest roll and a toast.
 */

export type ApplyView = Pick<RoomState, "tokens" | "characters" | "scenes" | "meta">;
export type ApplyYou = { role: "dm" | "player"; memberId: string };

/** The creature a roll was made for, as its log line names it (DiceRoll `tokenId`, `characterId`). */
export type RollOrigin = { tokenId?: string; characterId?: string };

/** One chip's creature: the token it names, and whose HP that is, as an HP entry's target says it (groupHp.ts HpTarget). */
export type ApplyTarget = { tokenId: string; holder: string; name: string };

/** At most this many chips at a time, so the row stays one line on a computer and two on a phone. More creatures shows the next ones. */
export const MAX_APPLY_CHIPS = 4;

/** Whose HP a token's is: its character's, shared by every token of it, or its own. The same words as groupHp.ts hpTargets. */
export function holderOf(token: Pick<Token, "id" | "actor">): string {
  return "ref" in token.actor ? characterHolder(token.actor.ref) : `token:${token.id}`;
}

/** A character's HP holder. A token showing the character names this one too (holderOf), so an applied entry finds its chip whichever way it was sent. */
export function characterHolder(characterId: string): string {
  return `character:${characterId}`;
}

/** Whether a token is a creature, alive, whose HP this viewer may change, as its own bar decides it (tokens/access.ts). `evenDead` asks of a dead one what it would be alive. */
function changesHp(view: ApplyView, you: ApplyYou, token: Token, evenDead = false): boolean {
  if (token.kind === "object") return false;
  const actor = "inline" in token.actor ? token.actor.inline : view.characters[token.actor.ref]?.actor;
  if (hpLess(actor, token) || (actor?.life === "dead" && !evenDead)) return false;
  return tokenAccess({ role: you.role, memberId: you.memberId, view, token }).hp !== "none";
}

/** The disposition the roller's enemies have: a hostile roller's are the allies, an ally's the hostiles, and a neutral roller has none. */
function enemiesOf(disposition: Token["disposition"]): Token["disposition"] | null {
  return disposition === "hostile" ? "ally" : disposition === "ally" ? "hostile" : null;
}

/** By code point, so every device sorts the same names alike whatever its language. */
function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** What the chips of a roll are read from: the room as this viewer holds it, the scene this device shows, the roll's creature and the selection. */
export type ApplyInput = { labels: Labels; view: ApplyView; you: ApplyYou; sceneId: string | null; origin: RollOrigin; selected: readonly string[] };

/** The scene's tokens, whose HP the roller's is, and the roller's own tokens here, none for a list that follows the selection. */
function rollOnScene(input: ApplyInput) {
  const { view } = input;
  const scene = input.sceneId !== null ? view.scenes[input.sceneId] : undefined;
  if (!scene) return null;
  const here = Object.values(view.tokens).filter((t) => t.sceneId === scene.id);
  const rollToken = input.origin.tokenId !== undefined ? view.tokens[input.origin.tokenId] : undefined;
  const characterId = input.origin.characterId ?? (rollToken && "ref" in rollToken.actor ? rollToken.actor.ref : undefined);
  const roller = rollToken ? holderOf(rollToken) : characterId !== undefined ? characterHolder(characterId) : null;
  const origins = (rollToken?.sceneId === scene.id ? [rollToken] : characterId !== undefined ? here.filter((t) => "ref" in t.actor && t.actor.ref === characterId) : []).sort((a, b) => byText(a.id, b.id));
  return { scene, here, roller, origins };
}

const targetAt = (t: Token, labels: Labels): ApplyTarget => ({ tokenId: t.id, holder: holderOf(t), name: displayName(t, labels) });

/**
 * The creatures a roll is offered to, on the scene this device shows.
 * The origin is the roll's token on that scene, else its character's
 * tokens there, the nearest counting for each creature. With none, the
 * selected tokens there in selection order. `leave` holds creatures the
 * roll was already applied to, for a toast, whose chips are fixed as it
 * comes. `cap` is how many at most: a row keeps every one, and shows four
 * at a time (stableTargets). Never the roller, a dead creature, one
 * this viewer may not hurt, or a token off this device's map: a player's
 * map is their projection, which holds no withheld or fogged token.
 */
export function applyTargets(input: ApplyInput & { leave?: ReadonlySet<string>; cap?: number }): ApplyTarget[] {
  const { view, you } = input;
  const on = rollOnScene(input);
  if (!on) return [];
  const { scene, here, roller, origins } = on;
  const cap = input.cap ?? MAX_APPLY_CHIPS;
  const leave = input.leave ?? new Set<string>();
  const offered = (t: Token) => holderOf(t) !== roller && !leave.has(holderOf(t)) && changesHp(view, you, t);
  if (origins.length === 0) {
    const seen = new Set<string>();
    const out: ApplyTarget[] = [];
    for (const id of input.selected) {
      const t = view.tokens[id];
      if (!t || t.sceneId !== scene.id || !offered(t) || seen.has(holderOf(t))) continue;
      seen.add(holderOf(t));
      out.push(targetAt(t, input.labels));
      if (out.length === cap) break;
    }
    return out;
  }
  const grid = sceneGrid(scene);
  const settings = view.meta.settings;
  const enemy = enemiesOf(origins[0]!.disposition);
  // One chip a creature, at its token nearest the roller.
  const nearest = new Map<string, { token: Token; ft: number }>();
  for (const t of here) {
    if (!offered(t)) continue;
    const ft = Math.min(...origins.map((o) => distanceFt(grid, o, t, settings)));
    const holder = holderOf(t);
    const was = nearest.get(holder);
    if (!was || ft < was.ft || (ft === was.ft && byText(t.id, was.token.id) < 0)) nearest.set(holder, { token: t, ft });
  }
  const group = (t: Token) => (enemy !== null && t.disposition === enemy ? 0 : 1);
  return [...nearest.values()]
    .sort((a, b) => group(a.token) - group(b.token) || a.ft - b.ft || byText(displayName(a.token, input.labels), displayName(b.token, input.labels)) || byText(a.token.id, b.token.id))
    .slice(0, cap)
    .map((c) => targetAt(c.token, input.labels));
}

/** What a roll's chips keep from their first draw: every creature offered, in that draw's order, and the one the four on view start at, none for the start. */
export type ChipOrder = { order?: readonly string[]; from?: string };

/** Creatures whose chip stays though the roll may no longer offer them, since it landed on them or is on its way, each with the token it was pressed at where one is known. */
export type KeptChips = ReadonlyMap<string, string | undefined>;

/** The token a kept creature's chip stands for: its own on this scene, and in a list that follows the selection only one still selected. */
function keptToken(input: ApplyInput, holder: string, tokenId: string | undefined): Token | null {
  const on = rollOnScene(input);
  if (!on) return null;
  const mine = on.here.filter((t) => holderOf(t) === holder && (on.origins.length > 0 || input.selected.includes(t.id))).sort((a, b) => byText(a.id, b.id));
  return mine.find((t) => t.id === tokenId) ?? mine[0] ?? null;
}

/**
 * A roll's creatures in the order they were first drawn in, so nothing
 * moves under a second tap: `live` is what the roll offers now, uncapped
 * (applyTargets). One the roll landed on or is on its way to (`kept`) keeps
 * its place while its token is on this map, even dead of the hit, and the
 * rest keep theirs while they are offered. A creature that is new, or left
 * and came back, joins at the end. No place is kept for one that left, so
 * a player's row never tells that a creature they no longer see was there.
 * The four on view start at a creature, not at a number: when it leaves,
 * the next one left takes its part. Four or fewer all show.
 */
export function stableTargets(prev: ChipOrder, live: readonly ApplyTarget[], kept: KeptChips, input: ApplyInput): { targets: ApplyTarget[]; from: string | undefined } {
  const offered = new Map(live.map((t) => [t.holder, t]));
  const was = prev.order ?? [];
  const now = new Map<string, ApplyTarget>();
  for (const holder of was) {
    const token = offered.has(holder) || !kept.has(holder) ? null : keptToken(input, holder, kept.get(holder));
    const target = offered.get(holder) ?? (token ? targetAt(token, input.labels) : undefined);
    if (target) now.set(holder, target);
  }
  for (const t of live) if (!now.has(t.holder)) now.set(t.holder, t);
  // A creature the roll killed that comes back in sight. Never the roller, or one no chip would name alive.
  for (const [holder, tokenId] of kept) {
    if (now.has(holder) || holder === rollOnScene(input)?.roller) continue;
    const token = keptToken(input, holder, tokenId);
    if (token && changesHp(input.view, input.you, token, true)) now.set(holder, targetAt(token, input.labels));
  }
  const targets = [...now.values()];
  if (prev.from === undefined || targets.length <= MAX_APPLY_CHIPS) return { targets, from: undefined };
  const from = was.slice(was.indexOf(prev.from)).find((holder) => now.has(holder));
  return { targets, from: from === targets[0]!.holder ? undefined : from };
}

function startOf(targets: readonly ApplyTarget[], from: string | undefined): number {
  return from === undefined ? 0 : Math.max(0, targets.findIndex((t) => t.holder === from));
}

/** The chips on view: four at most, starting at `from`'s creature. */
export function onView(targets: readonly ApplyTarget[], from: string | undefined): ApplyTarget[] {
  const at = startOf(targets, from);
  return targets.slice(at, at + MAX_APPLY_CHIPS);
}

/** Where the four on view start after More creatures: the creature after them, or the start again after the last. */
export function nextFrom(targets: readonly ApplyTarget[], from: string | undefined): string | undefined {
  return targets[startOf(targets, from) + MAX_APPLY_CHIPS]?.holder;
}

/** What a press on More creatures says: "2 more creatures: Skeleton 2 and Skeleton 3.", and back at the start "The first 4 creatures: Morgan, Thistle, Bree and Wren." */
export function moreWords(names: readonly string[], start: boolean): string {
  if (start) return `The first ${names.length} creatures: ${joinNames(names)}.`;
  return `${names.length} more ${names.length === 1 ? "creature" : "creatures"}: ${joinNames(names)}.`;
}

/** The creature a roll's lines name: its first roll's token or character. None for a typed formula. */
export function rollOrigin(lines: readonly LogEntry[]): RollOrigin {
  for (const line of lines) {
    if (line.data?.type !== "dice") continue;
    for (const roll of line.data.rolls) {
      if (roll.tokenId === undefined && roll.characterId === undefined) continue;
      return { ...(roll.tokenId !== undefined ? { tokenId: roll.tokenId } : {}), ...(roll.characterId !== undefined ? { characterId: roll.characterId } : {}) };
    }
  }
  return {};
}

const NONE_APPLIED: ReadonlySet<string> = new Set();

/**
 * The key of the roll this member sent under this tag. A tag names one of
 * its roller's rolls for good, and the server takes the same one from
 * another member too, so the roller is part of the key. Only the roller and
 * the DM are sent it. The roller's device chose its words, so the prefix
 * keeps it apart from a batch.
 */
export function tagKey(by: string, tag: string): string {
  return `tag|${by}|${tag}`;
}

/**
 * One roll's own key: its roller and tag where this device was sent the
 * tag, which is how a group save knows its damage roll too, with or without
 * a line of it. Else its roller and batch, or its line's id for a line with
 * neither.
 * Hiding a creature takes its line from a player's copy, so no line's id
 * could name the roll for good, neither the newest in view nor the first.
 */
export function rollKey(line: LogEntry): string {
  const data = line.data;
  if (data?.type !== "dice") return line.id;
  if (data.tag !== undefined) return tagKey(data.by, data.tag);
  return data.batch !== undefined ? `${data.by}|${data.batch}` : line.id;
}

/** The key a chip's roll is kept under. */
export function chipKey(chip: Pick<HpChip, "roll" | "lineId">): string {
  return chip.roll ?? chip.lineId;
}

/**
 * What a damage roll's chips carry, as the HP entry's Use does
 * (options.ts hpChips): its amount, its parts with their types, whether it
 * was a critical hit, and its lines, so a chip and Use never disagree.
 * A bare formula typed with no words, such as 2d6+3, counts too: it is
 * damage rolled by hand, with no label to say so and no d20 to make it a
 * test. Null for anything else, and for an amount of nothing.
 */
export function rollChip(lines: readonly LogEntry[]): HpChip | null {
  const first = lines[0]?.data;
  if (first?.type !== "dice") return null;
  const [labeled] = hpChips(lines, first.by, "damage", { applied: NONE_APPLIED, nameOf: () => "" });
  if (labeled) return labeled.amount > 0 ? { ...labeled, roll: rollKey(lines[0]!) } : null;
  const rolls = lines.flatMap((line) => (line.data?.type === "dice" ? line.data.rolls : []));
  if (rolls.length === 0 || rolls.some((r) => r.label !== undefined || keptD20(r) !== null)) return null;
  const amount = rolls.reduce((n, r) => n + r.total, 0);
  if (amount <= 0) return null;
  const ids = lines.map((line) => line.id);
  return { lineId: ids.at(-1)!, lineIds: ids, roll: rollKey(lines[0]!), amount, text: `Use ${amount}`, critical: false };
}

/** A chip's amount as the HP entry's preview says it: "6 Slashing damage", "6 Slashing damage + 3 Fire damage", "9 damage". */
export function chipWords(chip: Pick<HpChip, "amount" | "parts">): string {
  return chip.parts ? damageSummary(chip.parts).parts.map((part) => `${part.amount} ${part.label}`).join(" + ") : `${chip.amount} damage`;
}

/** A chip's name for a screen reader: the DM's applies, a player's fills their HP entry (D-261106-174). */
export function chipName(chip: Pick<HpChip, "amount" | "parts">, name: string, applies: boolean): string {
  return applies ? `Apply ${chipWords(chip)} to ${name}` : `Fill ${chipWords(chip)} for ${name}`;
}

/** The name of a chip the roll landed on: "Applied 7 Piercing damage to Thistle". */
export function appliedName(chip: Pick<HpChip, "amount" | "parts">, name: string): string {
  return `Applied ${chipWords(chip)} to ${name}`;
}

/** What a press on such a chip says instead of landing the roll again, which stays true after an Undo. */
export function appliedAlready(name: string): string {
  return `Already applied to ${name}. Type the amount in its HP entry to apply it again.`;
}

/** The row's line once the roll landed on some: "Applied to Thorn.", "Applied to Thorn and Bree." */
export function appliedWords(names: readonly string[]): string {
  return `Applied to ${joinNames(names)}.`;
}

/**
 * Whether this viewer gets chips under a roll: the DM always, and a
 * player only under their own rolls while "Players can apply damage and
 * healing" is on (D-261106-119). A player has no Undo, so theirs fill the
 * HP entry rather than apply (D-261106-174).
 */
export function offersChips(you: ApplyYou, mine: boolean, playersApplyDamage: boolean): boolean {
  return you.role === "dm" || (mine && playersApplyDamage);
}
