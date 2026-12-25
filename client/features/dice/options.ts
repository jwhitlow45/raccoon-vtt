import { pointerWords } from "../../lib/pointerWords.ts";
import { testOf, type D20Test, type DamagePart, type NamedRoll } from "#shared/dice/bonus.ts";
import { d20Formula, formatFormula, parseFormula } from "#shared/dice/formula.ts";
import { DAMAGE_TYPES, damageTypeName, type DamageType } from "#shared/rules/damage.ts";
import { nonnegativeDamageParts, type PartAmount } from "#shared/rules/typedDamage.ts";
import type { DayUse, LimitedUse, RechargeUse } from "#shared/dice/uses.ts";
import { keptD20 } from "#shared/dice/roll.ts";
import { LIMITS } from "#shared/limits.ts";
import { actingToken, actsAs } from "#shared/players.ts";
import type { ActorTarget, ClientOp } from "#shared/protocol.ts";
import { ABILITY_KEYS, SKILL_KEYS, type SkillKey, type CharacterId, type CritRule, type DiceRoll, type InitEntry, type LogEntry, type LogEvent, type RollRequest, type RollTarget, type RoomState, type TokenId, type UseMark, type Viewer } from "#shared/model.ts";
import { initiativeRowOf } from "#shared/rules/initiative.ts";
import type { RollPreset } from "#shared/rules/rollReminders.ts";
import { isWeatherRuleKey, WEATHER_RULE_NAMES } from "#shared/rules/weather.ts";
import { ABILITY_ABBR, ABILITY_NAMES, SKILLS } from "#shared/rules/skills.ts";
import type { Proficiency } from "#shared/rules/proficiency.ts";
import { critSums, effectName } from "#shared/logText.ts";
import { damageSummary, type DamageSummaryLines } from "./damageSummaryLines.ts";
import type { PanelRoll } from "./useDicePanel.ts";
import type { CastBlock } from "./optionState.ts";
import type { CastPhase } from "./cast/cast.ts";
import { CREATURE_GROUPS, foldKey, type CreatureGroup, type DiceFoldsStore, type FoldKind } from "./diceFolds.ts";
import { d20Text, parseBonus, TYPE_BONUS } from "../rolls/card.ts";
import { rowScore } from "../encounter/logic.ts";
import { ownsCharacter, ownsToken } from "../tokens/access.ts";
import { cutText } from "#shared/storable.ts";

/**
 * The rules of the Dice panel's roll options (docs/design/design-v1-roll-options.md
 * 4), free of React so node --test covers them: each option's label and
 * roll, where a save or check tap goes, initiative written only to an
 * unchanged row, a damage tap's one line, and how a result reads on its
 * row.
 */

/** A label cut to fit a roll's 60 characters (doc 1 3.3), whole words kept where they fit. */
export function cutLabel(text: string): string {
  if (text.length <= LIMITS.diceLabelChars) return text;
  const cut = cutText(text, LIMITS.diceLabelChars - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 40 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** A d20 test as a roll's label names it: "Dexterity save", "Stealth check", "Initiative", "Death Save" (4.2). */
export function testLabel(test: D20Test): string {
  switch (test.kind) {
    case "save":
      return test.cause === "concentration" ? "Concentration save" : `${ABILITY_NAMES[test.ability]} save`;
    case "check":
      return test.skill ? `${SKILLS[test.skill].name} check` : `${ABILITY_NAMES[test.ability]} check`;
    case "initiative":
      return "Initiative";
    case "deathSave":
      return "Death Save";
    case "attack":
      return "Attack";
  }
}

/** "+2", "−1" with the SRD's true minus, "+0". */
export function signedText(n: number): string {
  return n < 0 ? `−${-n}` : `+${n}`;
}

const SOURCE_NAMES: Record<string, string> = { "magic-resistance": "Magic Resistance", tracker: "the tracker" };

/** A preset source's key as a button names it: "Restrained", "Magic Resistance", "Heavy rain". */
export function sourceName(from: string): string {
  return SOURCE_NAMES[from] ?? (isWeatherRuleKey(from) ? WEATHER_RULE_NAMES[from] : effectName(from));
}

/**
 * A preset in a few words, the button's second line (4.2, Appendix D):
 * "Fails: Stunned", "Dis: Restrained", "+1d4: Blessed", "Adv: Hasted. Dis:
 * Restrained", empty for none. Each extra names the effect it comes from.
 */
export function presetLine(preset: RollPreset): string {
  const extraNames = (preset.extraFrom ?? []).map(sourceName);
  if (preset.fails) return `Fails: ${effectName(preset.fails)}`;
  const parts: string[] = [];
  const adv = preset.sources.filter((s) => s.kind === "adv").map((s) => sourceName(s.from));
  const dis = preset.sources.filter((s) => s.kind === "dis").map((s) => sourceName(s.from));
  if (adv.length > 0) parts.push(`Adv: ${adv.join(", ")}`);
  if (dis.length > 0) parts.push(`Dis: ${dis.join(", ")}`);
  preset.extra.forEach((term, i) => parts.push(extraNames[i] ? `${term}: ${extraNames[i]}` : term));
  return parts.join(". ");
}

/**
 * The reminders a roll's presets give beside their sources, each said
 * once, in their order: a condition's that needs the table's call ("Blinded:
 * automatically fail any ability check that requires sight.") and the
 * weather's ("Strong wind: Disadvantage on ranged attack rolls with
 * weapons."). Each is a sentence of its own.
 */
export function presetNotes(presets: readonly RollPreset[]): string[] {
  return [...new Set(presets.flatMap((p) => p.notes.map((n) => n.text)))];
}

/** Words joined as sentences: a full stop between two only where the first has none of its own. */
export function joinSentences(parts: readonly string[]): string {
  return parts.filter(Boolean).reduce((out, part) => (out === "" ? part : `${out}${out.endsWith(".") ? " " : ". "}${part}`), "");
}

/**
 * An attacks group's line: what bears on every attack, `bare`'s, said once
 * ("Attacks Dis: Restrained"), then what only some attacks bring, by their
 * names ("Longbow, Shortbow Dis: Strong wind"), then their reminders, each
 * once. Empty when nothing bears on them.
 */
export function attacksLine(bare: RollPreset, attacks: readonly { name: string; preset: RollPreset }[]): string {
  const all = presetLine(bare);
  const own = new Map<string, string[]>();
  for (const a of attacks) {
    const extra = a.preset.sources.filter((s) => !bare.sources.some((b) => b.kind === s.kind && b.from === s.from));
    const words = presetLine({ sources: extra, extra: [], notes: [] });
    if (words && !own.get(words)?.includes(a.name)) own.set(words, [...(own.get(words) ?? []), a.name]);
  }
  return joinSentences([all ? `Attacks ${all}` : "", ...[...own].map(([words, names]) => `${names.join(", ")} ${words}`), ...presetNotes(attacks.map((a) => a.preset))]);
}

/** A preset as a roll option's name says it: its sources, extras and fail, then its notes ("Dis: Restrained. Grappled: Disadvantage on ..."). */
export function presetWords(preset: RollPreset): string {
  return joinSentences([presetLine(preset), ...presetNotes([preset])]);
}

/** A formula with the preset's extra terms after it, "1d20+2" with "-2" and "+1d4" as "1d20+2-2+1d4", canonical. */
export function withExtra(formula: string, extra: readonly string[]): string {
  if (extra.length === 0) return formula;
  const joined = [formula, ...extra.map((t) => (/^[+-]/.test(t) ? t : `+${t}`))].join("");
  const parsed = parseFormula(joined);
  return parsed.ok ? formatFormula(parsed.formula) : formula;
}

/** A d20 roll for one creature: its bonus, the preset's extra and sources, and its label. */
export function d20Roll(creature: ActorTarget, bonus: number, preset: RollPreset, label: string, critOn?: 18 | 19): PanelRoll {
  const roll: PanelRoll = { formula: withExtra(d20Formula(bonus), preset.extra), label: cutLabel(label), creature, sources: [...preset.sources] };
  if (critOn !== undefined) roll.critOn = critOn;
  return roll;
}

/** A roll as a save of its test's ability, so the server records the condition that fails it (W7B-P-21). Any other test leaves it as it is. */
export function asSave(roll: PanelRoll, test: D20Test): PanelRoll {
  return test.kind === "save" ? { ...roll, save: test.ability } : roll;
}

/**
 * A roll marked as its creature's initiative, so the server keeps it from
 * players while they may not know the creature's place in the order
 * (docs/design/design-v1-combat-flow.md 11.3). Any other test leaves it as it is.
 */
export function asInitiative(roll: PanelRoll, test: D20Test): PanelRoll {
  return test.kind === "initiative" ? { ...roll, initiative: true } : roll;
}

// ------------------------------------------------------------ routing

/** Where a save or check tap goes (4.2, 4.3). */
export type Route =
  /** An open request asks this creature this test and it has not answered: the tap answers it. */
  | { kind: "answer"; request: RollRequest; target: RollTarget; choice: number }
  /** A creature a player plays, for the DM with Ask on: the request sheet opens with this test. */
  | { kind: "ask" }
  | { kind: "roll" };

/** The creature a request target or a tap names, as one id: a token of a character is its character. */
/** A creature a player may roll for, as the options' chips list it. */
export type Pickable = { key: string; creature: ActorTarget; name: string; tokenId?: string };

/**
 * A player's creatures (4.1): each character they own and each companion
 * of those characters on the scene, then every other token on the scene
 * they own, such as a summon, a beast token not made a companion, or the
 * DM's NPC lent to them, since the server lets a player roll for any
 * creature they own (doc 1 4.3). Objects are never offered.
 *
 * Of several tokens of one character the last selected acts, else for their
 * own character one that says whose it is. The character rolls as that
 * token acts (shared/players.ts actsAs).
 */
export function playerCreatures(view: Pick<RoomState, "members" | "characters" | "tokens">, me: string, sceneId: string | null, nameOf: (token: RoomState["tokens"][string]) => string, selected: readonly string[] = []): Pickable[] {
  const out: Pickable[] = [];
  const last = selected[selected.length - 1];
  const listed = new Set<string>();
  const mine = Object.values(view.characters).filter((c) => (c.ownerIds ?? []).includes(me));
  for (const character of mine.sort((a, b) => a.name.localeCompare(b.name))) {
    const here = Object.values(view.tokens).filter((t) => t.sceneId === sceneId && "ref" in t.actor && t.actor.ref === character.id);
    const token = actingToken(view, here, last);
    out.push({ key: `c:${character.id}`, creature: token ? actsAs(view, token) : { characterId: character.id }, name: character.name, ...(token ? { tokenId: token.id } : {}) });
    for (const companion of Object.values(view.tokens)) {
      if (companion.companion?.of !== character.id || companion.sceneId !== sceneId || companion.kind === "object") continue;
      listed.add(companion.id);
      out.push({ key: `t:${companion.id}`, creature: { tokenId: companion.id }, name: nameOf(companion), tokenId: companion.id });
    }
  }
  // A player's view of a token they do not own carries no owners (design 7.3), so a missing list is nobody's.
  // A token of a character they do not own, the DM's NPC lent to them, is theirs by the token alone (shared/project.ts ownsToken).
  const theirsByToken = (t: RoomState["tokens"][string]) => !("ref" in t.actor) || !(view.characters[t.actor.ref]?.ownerIds ?? []).includes(me);
  const owned = Object.values(view.tokens).filter((t) => t.sceneId === sceneId && t.kind !== "object" && (t.ownerIds ?? []).includes(me) && theirsByToken(t) && !listed.has(t.id));
  for (const token of owned.sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { numeric: true }))) {
    // Keyed as creatureKey keys its selection, so the token's bar Roll picks it: a token of a character by that character.
    const key = "ref" in token.actor ? `c:${token.actor.ref}` : `t:${token.id}`;
    const pick: Pickable = { key, creature: { tokenId: token.id }, name: nameOf(token), tokenId: token.id };
    const listedAt = out.findIndex((o) => o.key === key);
    if (listedAt < 0) out.push(pick);
    else if (token.id === last) out[listedAt] = pick;
  }
  return out;
}

export function creatureKey(state: Pick<RoomState, "tokens">, creature: { tokenId?: TokenId; characterId?: CharacterId }): string {
  if (creature.characterId !== undefined) return `c:${creature.characterId}`;
  const token = creature.tokenId !== undefined ? state.tokens[creature.tokenId] : undefined;
  if (token && "ref" in token.actor) return `c:${token.actor.ref}`;
  return `t:${creature.tokenId ?? ""}`;
}

function sameTest(choice: RollRequest["test"]["choices"][number], kind: RollRequest["test"]["kind"], test: D20Test): boolean {
  if (test.kind === "save") return kind === "save" && choice.ability === test.ability;
  if (test.kind === "check") return kind === "check" && choice.ability === test.ability && (choice.skill ?? null) === (test.skill ?? null);
  return false;
}

/**
 * A save or check tap's route. An open request that asks this creature
 * this test, while it has not answered, takes the roll as its answer, for
 * the player and for the DM, whatever the Ask switch says, so no second
 * request goes. Otherwise the DM's tap on a creature a player plays asks
 * that player while Ask is on, and anything else rolls.
 */
export function routeOf(input: { state: Pick<RoomState, "tokens" | "rolls">; creature: ActorTarget; test: D20Test; dm: boolean; played: boolean; ask: boolean }): Route {
  const { state, test } = input;
  if (test.kind === "save" || test.kind === "check") {
    const me = creatureKey(state, input.creature);
    const requests = Object.values(state.rolls).sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    for (const request of requests) {
      const target = request.targets.find((t) => creatureKey(state, t) === me);
      if (!target || target.total !== undefined || target.result !== undefined) continue;
      const choice = request.test.choices.findIndex((c) => sameTest(c, request.test.kind, test));
      if (choice >= 0) return { kind: "answer", request, target, choice };
    }
    if (input.dm && input.played && input.ask) return { kind: "ask" };
  }
  return { kind: "roll" };
}

/**
 * The test a tap rolls by its route (docs/design/design-v1-roll-request.md 7.1):
 * an answer rolls the request's own test, which carries its `spell` and
 * `cause`, so a creature with Magic Resistance answers a spell request
 * with advantage from the Dice panel as from its card. Any other route
 * rolls the option's test.
 */
export function routedTest(route: Route, test: D20Test): D20Test {
  return route.kind === "answer" ? testOf(route.request, route.choice) : test;
}

// ------------------------------------------------------------ no numbers

/** What was typed as the bonus of one roll of a creature with no numbers, by parseBonus: null while empty. */
export type TypedBonus = ReturnType<typeof parseBonus>;

/**
 * A d20 tap for a creature whose numbers this viewer does not hold: one
 * with no stat block, or a character whose numbers go only to the DM and
 * its own players (docs/design/design-v1-pc-stats.md 4.2). Its saves, checks and
 * skills are listed all the same. An ask needs no bonus, since its player
 * answers it. A roll here, an answer included, takes the bonus typed for
 * it, and asks for one first, so no "+0" goes that no one gave.
 */
export function typedTap(route: Route["kind"], typed: TypedBonus): { bonus: number | null; waits: string | null } {
  if (route === "ask") return { bonus: null, waits: null };
  if (typed?.ok) return { bonus: typed.bonus, waits: null };
  return { bonus: null, waits: typed?.ok === false ? typed.error : TYPE_BONUS };
}

/** Such a creature's option as its button reads: "STR d20", then "STR d20+3" once a bonus is typed. */
export function typedText(name: string, typed: TypedBonus): string {
  return typed?.ok ? `${name} ${d20Text(typed.bonus)}` : `${name} d20`;
}

/** The note over such a creature's options: why no bonus shows, and what a tap does. */
export function noNumbersNote(input: { name: string; hidden: boolean; rollsHere: boolean }): string {
  const why = input.hidden ? `${input.name}'s numbers are for the DM and its own players.` : "No stat block, so no bonus is known.";
  return `${why} ${pointerWords(input.rollsHere ? "Tap a roll to type its bonus." : "A save or check tap asks its player.")}`;
}

/** The request target a `roll.dice` names: the target as the request holds it. */
export function targetRef(target: RollTarget): ActorTarget {
  return target.tokenId !== undefined ? { tokenId: target.tokenId } : { characterId: target.characterId! };
}

// ------------------------------------------------------------ initiative

/**
 * The creature's own row in the fight, which its initiative roll fills
 * (shared/rules/initiative.ts initiativeRowOf). A companion acting on its
 * character's turn has none of its own.
 */
export function initiativeRow(state: RoomState, you: Viewer, creature: ActorTarget): InitEntry | undefined {
  return initiativeRowOf(state, you, creature, state.encounter?.entries ?? []);
}

/** A row's initiative score where the room uses scores and its creature waits for no typed roll, as the tracker fills it (rowScore), else null. */
export function scoreOf(state: RoomState, entry: InitEntry, me: string): number | null {
  return state.meta.settings.monsterInitScore ? rowScore(state, entry, me) : null;
}

const clampInit = (n: number) => Math.max(-50, Math.min(100, n));

/**
 * Initiative's value written once its roll lands (4.3), as a typed value
 * goes: `encounter.setValue` for a player's own row and `encounter.setValues`
 * for the DM. Only while the row still holds the value it had at the tap,
 * so a value typed meanwhile is never overwritten. Null when it changed.
 * A player's names the roll's tag, so the server takes it while the room
 * has typed totals off (shared/permissions.ts rolledInitiative).
 */
export function initiativeOp(state: RoomState, entryId: string, before: number | null, value: number, dm: boolean, roll?: string): ClientOp | null {
  const row = state.encounter?.entries.find((e) => e.id === entryId);
  if (!row || row.value !== before) return null;
  const v = clampInit(value);
  return dm ? { t: "encounter.setValues", values: [{ entryId, value: v }] } : { t: "encounter.setValue", entryId, value: v, ...(roll !== undefined ? { roll } : {}) };
}

// ------------------------------------------------------------ named rolls

/** A rider or an optional part as its toggle reads: "+3d6 Sneak Attack", "+1d4 if the attack roll had Advantage". */
export function partToggleText(part: DamagePart): string {
  return `+${part.formula}${part.name ? ` ${part.name}` : ""}`;
}

/** Whether a part's name is a rider's own ("Sneak Attack"), not a block's condition ("if the attack roll had Advantage"). */
function riderName(part: DamagePart): string | null {
  return part.name && !/^(if|when|while)\b/i.test(part.name) ? part.name : null;
}

/**
 * One Damage tap (4.2, 4.3): the parts and every toggled rider in one line,
 * one roll per damage type, so a damage is never split across lines.
 * A critical hit sends every part as asked, riders included, marked
 * `critical`: the server rolls it by the room's rule (the critical hit
 * rules addendum of docs/design/design-v1-dice.md), so this device never needs
 * to know it. Labels name the roll, never the creature: "Rend damage,
 * fire", with a rider "Rapier damage and Sneak Attack, piercing", and
 * "Rend critical damage, fire".
 */
export function damageRolls(named: NamedRoll, opts: { on: ReadonlySet<number>; critical: boolean; creature?: ActorTarget }): PanelRoll[] {
  const parts = named.damage.filter((p, i) => !p.optional || opts.on.has(i));
  const riders = parts.flatMap((p) => (p.optional ? [riderName(p)] : [])).filter((n): n is string => n !== null);
  // "critical" in the label tells an HP entry the line was a critical hit, for a creature at 0 HP.
  const head = `${named.name} ${opts.critical ? "critical damage" : "damage"}${riders.length > 0 ? ` and ${riders.join(" and ")}` : ""}`;
  const byType = new Map<DamageType | "", string[]>();
  for (const part of parts) {
    const parsed = parseFormula(part.formula);
    if (!parsed.ok) continue;
    const text = formatFormula(parsed.formula);
    const key = part.type ?? "";
    byType.set(key, [...(byType.get(key) ?? []), text]);
  }
  const out: PanelRoll[] = [];
  for (const [type, formulas] of byType) {
    const parsed = parseFormula(formulas.join("+"));
    if (!parsed.ok) continue;
    const roll: PanelRoll = { formula: formatFormula(parsed.formula), label: cutLabel(type ? `${head}, ${damageTypeName(type)}` : head) };
    if (opts.creature) roll.creature = opts.creature;
    if (opts.critical) roll.critical = true;
    // The line keeps the type itself, since a label is cut to fit or typed by hand (docs/design/design-v1-combat-controls.md 3.4).
    if (type) roll.type = type;
    out.push(roll);
  }
  return out;
}

/** A plain roll by a named roll's name: healing, a plain die, a recharge. */
export function namedRoll(formula: string, label: string, creature?: ActorTarget): PanelRoll {
  const roll: PanelRoll = { formula, label: cutLabel(label) };
  if (creature) roll.creature = creature;
  return roll;
}

// ------------------------------------------------------------ results

/**
 * A turn card row's newest roll from this turn's log lines, for a page that
 * reloaded mid-turn, which keeps no tag it sent (LP32-B-CARD-2): the newest
 * line since the turn began (`after`, a room seq) that this viewer rolled
 * for the row's creature under the row's name, as the row's Attack or
 * Damage labels it (D20Cell, damageRolls). Its tag reads the result again
 * as the row read it. Null for none, and where the newest could be of one
 * of the creature's `others`, the names of its other rows of that kind.
 */
export function loggedRowTag(log: readonly LogEntry[], row: { by: string; creature: ActorTarget; name: string; others: readonly string[]; kind: "attack" | "damage"; after: number }): string | null {
  const isOfName = (label: string | undefined, name: string): boolean => {
    if (label === undefined) return false;
    if (row.kind === "attack") return label === cutLabel(name);
    // A label cut to fit ends in "…", so its words are the start of what the row sent.
    const cut = label.endsWith("…") ? label.slice(0, -1) : null;
    return [`${name} damage`, `${name} critical damage`].some((head) => label === head || label.startsWith(`${head} `) || label.startsWith(`${head},`) || (cut !== null && head.startsWith(cut)));
  };
  // A damage label ends in its type or a rider, so a whole label tells damage from an attack by its words, and a die like 1d20 in the formula proves nothing. Only a cut label is ambiguous, since an attack named like the row also starts it: the line's own damage type, or no kept d20, says it is damage.
  const isDamage = (roll: DiceRoll): boolean => {
    const label = roll.label ?? "";
    if (!label.endsWith("…")) return true;
    return roll.type !== undefined || keptD20(roll) === null;
  };
  const own = (roll: DiceRoll): boolean => ("tokenId" in row.creature ? roll.tokenId === row.creature.tokenId : roll.characterId === row.creature.characterId);
  for (let i = log.length - 1; i >= 0; i--) {
    const line = log[i]!;
    const seq = Number(line.id.split(":")[0]);
    if (seq < row.after) break;
    const data = line.data;
    if (line.kind !== "event" || data?.type !== "dice" || data.tag === undefined || data.by !== row.by || (data.part ?? 0) !== 0) continue;
    const first = data.rolls[0];
    if (!first || !own(first) || !isOfName(first.label, row.name) || !(row.kind === "attack" ? keptD20(first) !== null : isDamage(first))) continue;
    return row.others.some((name) => isOfName(first.label, name)) ? null : data.tag;
  }
  return null;
}

/**
 * Whether a turn card's damage result offers Apply to. A DM's chip applies at
 * one tap, so a result read back from the log after a reload offers none,
 * since the damage may already have been applied before it and one tap would
 * apply it twice (D-261107-287). A player's chip only fills the HP entry,
 * which is safe to offer again.
 */
export function cardOffersApplyTo(readBack: boolean, dm: boolean): boolean {
  return !(readBack && dm);
}

/**
 * What a row says under it once its line lands (4.2, 4.3). `mode` is the
 * roll's own words, such as "Secret", which stand with what the die shows,
 * so what a critical hit calls for next is a sentence of its own at the end.
 * `critical` false says that damage is not coming any more, so it goes unsaid.
 */
export function resultWords(rolls: readonly DiceRoll[], kind: "d20" | "attack" | "damage" | "recharge" | "plain", opts: { recharge?: number; mode?: readonly string[]; critical?: boolean } = {}): string {
  const first = rolls[0];
  if (!first) return "";
  if (kind === "damage") {
    const total = rolls.reduce((n, r) => n + r.total, 0);
    return rolls.length > 1 ? `${total}: ${rolls.map((r) => `${r.total} ${(r.label ?? "").split(", ").at(-1)}${critSums([r])}`).join(", ")}` : `${total}${critSums(rolls)}`;
  }
  if (kind === "recharge") {
    const need = opts.recharge ?? 6;
    return first.total >= need ? `Recharged (${first.total})` : `Not yet (${first.total})`;
  }
  if (kind === "plain") return `${first.total}`;
  const face = keptD20(first)?.face;
  const parts = [`${first.total}`];
  if (first.fails) parts.push(`fails (${effectName(first.fails)})`);
  const crits = kind === "attack" && critical(first);
  if (crits) parts.push(`Natural ${face}`);
  else if (kind === "attack" && face === 1) parts.push("Natural 1: a miss");
  else if (face === 20) parts.push("Natural 20");
  else if (face === 1) parts.push("Natural 1");
  if (first.cancelled) parts.push("normal: Advantage and Disadvantage cancelled");
  return `${[...parts, ...(opts.mode ?? [])].join(", ")}${crits && opts.critical !== false ? ". Critical damage next." : ""}`;
}

/** The Damage cell's second line while Critical is pressed: the room's rule, which the server rolls it by. */
export const CRIT_WORDS: Record<CritRule, string> = {
  rollTwice: "Critical: dice rolled twice",
  maxPlusRoll: "Critical: max plus a roll",
  doubleDice: "Critical: dice doubled",
  doubleTotal: "Critical: total doubled",
};

/** Whether an attack's result makes its next Damage tap a critical hit. */
export function critical(roll: DiceRoll | undefined): boolean {
  const face = roll ? keptD20(roll)?.face : undefined;
  return face !== undefined && face >= (roll?.critOn ?? 20);
}

// ------------------------------------------------------------ recharge and X/Day (docs/design/design-v1-combat-controls.md 6)

/**
 * The per-tab Used marks of builds before recharge became room state
 * (3.6), deleted as a room loads and never read, since they were one
 * tab's guesses.
 */
export function dropOldRechargeMarks(roomId: string): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(`rvtt.rechargeUsed.${roomId}`);
  } catch {
    // Storage blocked: it could have kept nothing to drop.
  }
}

/** A creature's spent abilities as this viewer's copy holds them, absent for a viewer who reads none (2.2). */
export type Marks = Readonly<Record<string, UseMark>> | undefined;

/** The mark under an ability's key, when it is of that ability's kind. */
export function markOf(marks: Marks, key: string, kind: UseMark["kind"]): UseMark | undefined {
  const mark = marks && Object.hasOwn(marks, key) ? marks[key] : undefined;
  return mark?.kind === kind ? mark : undefined;
}

type RowFacts = Pick<NamedRoll, "key" | "name" | "section" | "recharge" | "uses">;

/**
 * The recharge ability a named roll belongs to, under its roll's key, which
 * is the ability's (shared/dice/named.ts entryKeys): the block's own entry
 * where this device reads the block, else the roll's own facts, whose name
 * already drops the recharge bracket. Null for a roll with no recharge, and
 * for a character's spell, which no ability key names.
 */
export function rechargeUseOf(named: RowFacts, uses: readonly LimitedUse[] | null): RechargeUse | null {
  if (named.recharge === undefined || named.section === "spells") return null;
  const listed = uses?.find((u): u is RechargeUse => u.kind === "recharge" && u.key === named.key);
  return listed ?? { kind: "recharge", key: named.key, name: named.name, min: named.recharge, section: named.section };
}

const PER_DAY = /^(\d+)\/day\b/i;

/**
 * The X/Day ability a named roll belongs to: the block's own entry, which
 * knows whether a Short Rest brings it back, and nothing where the block
 * leaves it out, as a Spellcasting entry's spells and a legendary action
 * are. Only a roll whose block this device does not read falls back on
 * the roll's own "2/Day".
 */
export function dayUseOf(named: RowFacts, uses: readonly LimitedUse[] | null): DayUse | null {
  if (named.uses === undefined || named.section === "spells") return null;
  if (uses !== null) return uses.find((u): u is DayUse => u.kind === "day" && u.key === named.key) ?? null;
  const n = Number(PER_DAY.exec(named.uses)?.[1] ?? 0);
  return n >= 1 && n <= LIMITS.usesPerDay ? { kind: "day", key: named.key, name: named.name, max: n, short: false, section: named.section } : null;
}

/**
 * The recharge a roll marks used (6): a Damage tap, a group save's start
 * or Apply, a player's ask for saves. Only one this device shows ready,
 * and its op goes with `ifReady`, so a mark another device made meanwhile
 * changes nothing and draws no refusal. Null when there is nothing to mark.
 */
export function markOnRoll(use: RechargeUse | null, marks: Marks): RechargeUse | null {
  return use !== null && markOf(marks, use.key, "recharge") === undefined ? use : null;
}

/** An X/Day ability's uses left, and its row's meta: the printed "2/Day" with the count after it, "2/Day, 1 left". */
export function dayCount(printed: string, use: DayUse, mark: UseMark | undefined): { left: number; text: string } {
  const left = Math.max(0, use.max - (mark?.used ?? 0));
  return { left, text: `${printed}, ${left} left` };
}

/** The reason an X/Day ability's Use gives while none is left. */
export const NO_USES_LEFT = "No uses left";

/**
 * A holder as the Dice panel keys it (creatureKey), back to the creature an
 * op names: `t:` a token, `c:` a character, which acts through the token
 * `by` where the view holds it as one of its own (shared/players.ts actsAs).
 */
export function holderTarget(holder: string, view?: Pick<RoomState, "members" | "characters" | "tokens">, by?: string): ActorTarget | null {
  const token = by !== undefined ? view?.tokens[by] : undefined;
  if (view && token && holder.startsWith("c:") && creatureKey(view, { tokenId: token.id }) === holder) return actsAs(view, token);
  if (holder.startsWith("t:") && holder.length > 2) return { tokenId: holder.slice(2) };
  if (holder.startsWith("c:") && holder.length > 2) return { characterId: holder.slice(2) };
  return null;
}

/**
 * Whether this viewer may spend a creature's uses, as `actor.use` allows
 * (shared/permissions.ts): the DM, or one who owns it, directly or through
 * its character. Anyone else's copy holds no marks to show.
 */
export function spendsFor(view: Pick<RoomState, "tokens" | "characters">, you: { role: "dm" | "player"; memberId: string }, creature: ActorTarget): boolean {
  if (you.role === "dm") return true;
  if ("characterId" in creature) {
    const character = view.characters[creature.characterId];
    return character !== undefined && ownsCharacter(you.memberId, character);
  }
  const token = view.tokens[creature.tokenId];
  return token !== undefined && ownsToken(view, you.memberId, token);
}

/**
 * Starts what spends a recharge action and marks it Used only once that
 * went (6.4, ASTRA-15): a group save the DM kept open in its place, or an
 * outcome that sent nothing, spends nothing. True when it started.
 */
export function spendOnStart(start: () => boolean, spend: (() => void) | null): boolean {
  const started = start();
  if (started) spend?.();
  return started;
}

// ------------------------------------------------------------ HP chips

/**
 * A damage or healing roll's total offered in an HP entry (4.3): "Use 9
 * (Bree's Longsword damage)". A roll the splitter sent as several lines is
 * one chip: `lineIds` are all of them, `lineId` the newest.
 */
export type HpChip = {
  lineId: string;
  lineIds: string[];
  /** The roll it came from, by its key (targets.ts rollKey), so one roll stays one roll whichever of its lines are in view. */
  roll?: string;
  amount: number;
  text: string;
  critical: boolean;
  /** Each rolled part stays separate so defenses round each one as in a save. Missing types are never inferred from labels. */
  parts?: PartAmount[];
  breakdown?: DamageSummaryLines;
};

/** The word that says a roll is damage, as people write and shorten it. */
export const DAMAGE_WORD = /\b(?:damage|dmg)\b/i;
const HEAL_LABEL = /\bhealing\b/i;

/** Whether a roll is damage or healing. Its damage type says so where the label does not, as in a typed "2d6+3 fire", but a d20's roll is a test whatever stands after it. */
function isOf(kind: "damage" | "heal", roll: DiceRoll): boolean {
  const label = roll.label ?? "";
  if (kind === "heal") return HEAL_LABEL.test(label);
  return DAMAGE_WORD.test(label) || (roll.type !== undefined && !HEAL_LABEL.test(label) && keptD20(roll) === null);
}

const TYPE_TAIL = new RegExp(`, (?:${DAMAGE_TYPES.join("|")})$`, "i");

/** The words of a line's first label without its damage type: "Rapier damage and Sneak Attack". The chip puts them in parentheses, so the names of a typed damage, "Fire and Cold damage (hex)", follow a comma there. */
function chipWhat(roll: DiceRoll): string {
  return (roll.label ?? "").replace(TYPE_TAIL, "").replace(/ \(((?:[^()]|\([^()]*\))*)\)$/, ", $1");
}

/**
 * The newest damage roll or healing roll in the viewer's log, this
 * viewer's own and the newest of anyone else's, as chips for an HP entry
 * in that mode. A chip sums every roll of its lines: a roll the splitter
 * sent as several lines (one `batch`), such as 21 hits' damage, is one
 * chip. A plain roll is never one, since only a damage or healing label or
 * a damage type counts. A roll this device has applied goes, and no older
 * one of its side takes its place.
 */
export function hpChips(log: readonly LogEntry[], me: string, kind: "damage" | "heal", opts: { applied: ReadonlySet<string>; nameOf(memberId: string): string }): HpChip[] {
  type Line = { entry: LogEntry; data: Extract<LogEvent, { type: "dice" }> };
  const counts = (entry: LogEntry): Line | null => {
    const data = entry.data;
    if (entry.kind !== "event" || data?.type !== "dice" || data.rolls.length === 0) return null;
    return data.rolls.every((r) => isOf(kind, r)) ? { entry, data } : null;
  };
  // Null once the newest roll of its side is applied: that side then shows nothing, never an older roll.
  let mine: HpChip | null | undefined;
  let theirs: HpChip | null | undefined;
  for (let i = log.length - 1; i >= 0 && (mine === undefined || theirs === undefined); i--) {
    const line = counts(log[i]!);
    if (!line) continue;
    const { entry, data } = line;
    const own = data.by === me;
    if ((own ? mine : theirs) !== undefined) continue;
    const batch = data.batch;
    const lines = batch === undefined ? [line] : log.flatMap((e) => {
      const l = counts(e);
      return l && l.data.batch === batch && l.data.by === data.by ? [l] : [];
    });
    const ids = lines.map((l) => l.entry.id);
    const rolls = lines.flatMap((l) => l.data.rolls);
    let chip: HpChip | null = null;
    if (!ids.some((id) => opts.applied.has(id))) {
      const damageParts = kind === "damage" ? nonnegativeDamageParts(rolls.map((r): PartAmount => ({ amount: r.total, ...(r.type ? { type: r.type } : {}) }))) : undefined;
      const parts = damageParts?.some((part) => part.type !== undefined) ? damageParts : undefined;
      const breakdown = damageParts && (damageParts.length > 1 || parts) ? damageSummary(damageParts) : undefined;
      const amount = damageParts ? damageParts.reduce((n, part) => n + part.amount, 0) : rolls.reduce((n, r) => n + r.total, 0);
      const what = chipWhat(data.rolls[0]!);
      const text = own ? `Use ${amount} (${what})` : `Use ${amount} (${opts.nameOf(data.by)}'s ${what})`;
      // A line rolled before the server marked a crit says so only in its label.
      chip = { lineId: entry.id, lineIds: ids, amount, text, critical: rolls.some((r) => r.crit !== undefined || /\bcritical\b/i.test(r.label ?? "")), ...(parts ? { parts } : {}), ...(breakdown ? { breakdown } : {}) };
    }
    if (own) mine = chip;
    else theirs = chip;
  }
  return [mine, theirs].filter((c): c is HpChip => c !== undefined && c !== null);
}

// ------------------------------------------------------------ the compact rows (docs/design/design-v1-dice-ui.md 4)

/**
 * A preset in a button's few characters, beside its bonus on one line:
 * "Dis", "Adv", "+1d4", "Fails". The effects' names go once in the
 * group's label (presetLine), so twelve cells never repeat "Blessed".
 */
export function presetTag(preset: RollPreset): string {
  if (preset.fails) return "Fails";
  const adv = preset.sources.some((s) => s.kind === "adv");
  const dis = preset.sources.some((s) => s.kind === "dis");
  const parts: string[] = [];
  if (adv) parts.push("Adv");
  if (dis) parts.push("Dis");
  parts.push(...preset.extra.map((t) => (/^[+-]/.test(t) ? t : `+${t}`)));
  return parts.join(" ");
}

/**
 * The tag parts every preset of a group carries ("+1d4" for a Blessed
 * creature's six saves), said once in the group's label and left off its
 * buttons (docs/design/design-v1-dice-ui.md 4.3). One preset without a part keeps
 * it on every button that has it.
 */
export function commonTags(presets: readonly RollPreset[]): string[] {
  const parts = presets.map((p) => presetTag(p).split(" ").filter(Boolean));
  return (parts[0] ?? []).filter((part) => parts.every((p) => p.includes(part)));
}

/** A group's label note: every effect that bears on its rolls, each said once ("Blessed: +1d4. Restrained: Dis"). */
export function groupNote(presets: readonly RollPreset[]): string {
  return [...new Set(presets.flatMap((p) => presetLine(p).split(". ")).filter(Boolean))].join(". ");
}

const SAVE_SHORT: Record<string, string> = ABILITY_ABBR;

/**
 * A named roll's line in its header, as a stat block reads: "+6 to hit,
 * 1d8+3 Slashing, +2d8 Divine Smite", "DC 14 DEX, 2d8 Radiant", "2d8+3
 * healing". A save stands where an attack's bonus stands (the project
 * owner, 2026-10-17). A rider's dice are said here, so its toggle needs
 * only its name and the controls share one line more often.
 */
export function rowSummary(named: Pick<NamedRoll, "attack" | "save" | "damage" | "heal" | "dice">): string {
  const parts: string[] = [];
  if (named.attack !== undefined) parts.push(`${signedText(named.attack)} to hit`);
  const fixed = named.damage.filter((p) => !p.optional);
  // "Half on a pass" only where there is damage to halve: Hold Person has none.
  if (named.save) parts.push(`DC ${named.save.dc} ${SAVE_SHORT[named.save.ability] ?? named.save.ability}${named.save.onPass === "half" && fixed.length > 0 ? ", half on a pass" : ""}`);
  if (fixed.length > 0) parts.push(fixed.map((p) => (p.type ? `${p.formula} ${damageTypeName(p.type)}` : p.formula)).join(" + "));
  for (const rider of named.damage.filter((p) => p.optional)) parts.push(`+${rider.formula} ${shortRider(rider.name ?? "")}`.trim());
  if (named.heal) parts.push(`${named.heal.formula} healing`);
  if (named.dice) parts.push(named.dice);
  return parts.join(", ");
}

/**
 * A rider's toggle in a few words, its dice being in the row's header: its
 * own name ("Divine Smite"), a block's condition cut short ("With
 * Advantage"), or its dice where it has neither. The whole clause stays in
 * the toggle's name for a screen reader.
 */
export function riderText(part: DamagePart): string {
  const short = shortRider(part.name ?? "");
  if (short === "") return `+${part.formula}`;
  return short.charAt(0).toUpperCase() + short.slice(1);
}

/**
 * A rider toggle's name: the words it shows, so a voice user who says them
 * finds it (WCAG 2.5.3), then the dice it adds. A clause cut short on the
 * toggle is read whole: "When the target is in dim light or darkness: add
 * 1d6 to the next damage".
 */
export function riderToggleName(part: DamagePart): string {
  const shown = riderText(part);
  if (!part.name) return `${shown}: add it to the next damage`;
  const words = shown.endsWith("…") ? part.name.charAt(0).toUpperCase() + part.name.slice(1) : shown;
  return `${words}: add ${part.formula} to the next damage`;
}

/** A rider's name, or a block's clause cut short: "Divine Smite", "with Advantage". */
function shortRider(name: string): string {
  if (/^if the attack roll (had|has) advantage$/i.test(name)) return "with Advantage";
  return name.length > 22 ? `${cutText(name, 21).trimEnd()}…` : name;
}

// ------------------------------------------------------------ the folds (docs/design/design-v1-dice-pass.md 6)

/** Whether a row's name is the spell's, as the group save finds a caster's own spell by name (groupSave/fills.ts ownSpell). */
export function sameSpell(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** "Str", "Dex": an ability as a folded line names it, quieter than a cell's "STR". */
const ABILITY_WORD: Record<string, string> = Object.fromEntries(ABILITY_KEYS.map((a) => [a, ABILITY_ABBR[a].charAt(0) + ABILITY_ABBR[a].slice(1).toLowerCase()]));

/** What one of a creature's groups holds, as its folded line reads it (6.5). */
export type FoldSummaryInput =
  /** Saves and checks: the shared notes, then the six saves, or none for a creature whose numbers this viewer lacks. */
  | { group: "saves"; note: string; saves: Readonly<Record<string, number>> | null }
  /** Skills: each with its bonus and its ability's plain check. A `level` is the creature's own record (a character's): the line lists the skills it trains, Jack of All Trades or not. */
  | { group: "skills"; skills: readonly { name: string; bonus: number; check: number; level?: Proficiency }[] }
  /** Traits and the action groups: their rows. */
  | { group: "rows"; rows: readonly { name: string; used?: boolean }[] }
  | { group: "spells"; dc?: number | undefined; attack?: number | undefined; count: number };

/** What waits in a group (6.4): the requests it answers, "DEX save", and the asks for saves, by spell. */
export type GroupWaiting = { asked: readonly string[]; casts: readonly string[] };

/** One part of a folded line: what joins it to the part before, and its words, with those that lead its kind ("Asked: "). */
type SummaryPart = { join: string; words: string };

/** The most a folded line says after its title, in letters: what one line of a phone holds, such as the six saves. */
const FOLD_LETTERS = 48;

/**
 * What a group holds, on its line while it is shut (6.5): "asks Thorn · Str
 * +4, Dex +1, 4 more", "Athletics +6, Insight +4", "Rend, Acid Breath
 * (used)", "DC 14 · +6 to hit · 13 spells". It says as many parts as one
 * line of a phone holds, whole, then how many more there are. What waits in
 * the group comes first and always shows, so a folded group still says it
 * was asked: "Asked: DEX save", "Ask for saves waiting: Fireball".
 */
export function foldSummary(input: FoldSummaryInput, waiting?: GroupWaiting): string {
  const parts = foldSummaryParts(input, waiting);
  // The spells' line is a DC, a bonus and a count, which "1 more" says nothing about, so one left out there just goes.
  // Nor after what waits alone, where it would count as one more that waits.
  const waits = (waiting?.asked.length ?? 0) + (waiting?.casts.length ?? 0);
  const more = (n: number) => (n < parts.length && n > waits && input.group !== "spells" ? `, ${parts.length - n} more` : "");
  const upTo = (n: number) => parts.slice(0, n).map((part) => part.join + part.words).join("") + more(n);
  let n = parts.length;
  while (n > Math.max(1, waits) && upTo(n).length > FOLD_LETTERS) n--;
  return upTo(n);
}

/** The line's parts: a list's items part by ", ", its kinds by " · ". */
function foldSummaryParts(input: FoldSummaryInput, waiting?: GroupWaiting): SummaryPart[] {
  const kinds: { lead: string; items: string[] }[] = [
    { lead: "Asked: ", items: [...(waiting?.asked ?? [])] },
    { lead: "Ask for saves waiting: ", items: [...(waiting?.casts ?? [])] },
  ];
  const add = (items: string[]) => kinds.push({ lead: "", items: items.filter(Boolean) });
  switch (input.group) {
    case "saves": {
      const saves = input.saves;
      add([input.note]);
      add(saves ? ABILITY_KEYS.map((a) => `${ABILITY_WORD[a]!} ${signedText(saves[a] ?? 0)}`) : []);
      break;
    }
    case "skills":
      // Without a record of levels, a skill above its ability's check is one the creature is trained in, or better: the rest read as the check does. With one, Jack of All Trades would lift every skill above its check.
      add(input.skills.filter((s) => (s.level !== undefined ? s.level === "prof" || s.level === "expert" : s.bonus > s.check)).map((s) => `${s.name} ${signedText(s.bonus)}`));
      break;
    case "rows":
      add(input.rows.map((r) => (r.used ? `${r.name} (used)` : r.name)));
      break;
    case "spells":
      add([input.dc !== undefined ? `DC ${input.dc}` : ""]);
      add([input.attack !== undefined ? `${signedText(input.attack)} to hit` : ""]);
      add([input.count > 0 ? `${input.count} ${input.count === 1 ? "spell" : "spells"}` : ""]);
      break;
  }
  return kinds.filter((kind) => kind.items.length > 0).flatMap((kind, k) => kind.items.map((item, i) => ({ join: i > 0 ? ", " : k > 0 ? " · " : "", words: i === 0 ? kind.lead + item : item })));
}

/** One level of a creature's spells: its label, or null where the spells take none. */
export type SpellLevel<T> = { label: string | null; rows: T[] };

/**
 * A creature's spells by level, as a sheet groups them (6.1): "Cantrips",
 * "Level 1" and up, then "Other" for a spell with no level, such as a
 * monster's "1/Day" spells. Spells of one level, or none with a level,
 * take no label, since it would only repeat itself.
 */
export function spellLevels<T extends Pick<NamedRoll, "level">>(spells: readonly T[]): SpellLevel<T>[] {
  const levels = new Map<number | null, T[]>();
  for (const spell of spells) {
    const level = spell.level ?? null;
    levels.set(level, [...(levels.get(level) ?? []), spell]);
  }
  if (levels.size < 2) return spells.length > 0 ? [{ label: null, rows: [...spells] }] : [];
  const order = [...levels.keys()].sort((a, b) => (a === null ? 1 : b === null ? -1 : a - b));
  return order.map((level) => ({ label: level === null ? "Other" : level === 0 ? "Cantrips" : `Level ${level}`, rows: levels.get(level)! }));
}

/** A number with the typographic minus the cells use: "12", "−3". */
function minusText(n: number): string {
  return n < 0 ? `−${-n}` : `${n}`;
}

/**
 * Initiative's tag (7.5): what its tap does to the tracker, then the
 * preset, parted so the two never read as one: "replaces 12 · −4". A
 * score's row says what it does in its own buttons, so it passes null.
 */
export function initiativeTag(row: { value: number | null } | null, preset: RollPreset): string {
  const does = row === null ? "" : row.value === null ? "sets row" : `replaces ${minusText(row.value)}`;
  return [does, presetTag(preset).replace(/-(?=\d)/g, "−")].filter(Boolean).join(" · ");
}

/** What waits in each of a creature's groups: the ids that open it once (6.4), those only marked seen, and the words its folded line leads with. */
export type GroupAsks = Partial<Record<CreatureGroup, { ids: string[]; quiet?: string[] } & GroupWaiting>>;

/**
 * The row a player's ask for saves goes under: its roll's row by key, else
 * the row of its spell by name. None puts an open block at the top of the
 * options (docs/design/design-v1-player-save-spell.md 3.1).
 */
export function castRowOf<R extends Pick<NamedRoll, "key" | "name">>(named: readonly R[], ask: { roll?: string | undefined; spell: string }): R | undefined {
  return (ask.roll !== undefined ? named.find((r) => r.key === ask.roll) : undefined) ?? named.find((r) => sameSpell(r.name, ask.spell));
}

/**
 * What waits in each of a creature's groups (6.4): an open request it can
 * answer opens Saves and checks for a save or a plain check, and Skills
 * for a skill, by the request's id. A player's open ask for saves opens
 * the group that holds its row, by the opening's stamp, as does an ask
 * waiting in the view, by its id. The block's own send is marked seen,
 * opening nothing, only when its creature's groups render with the block.
 * So an ask sent from it opens nothing again once it waits. Every retry
 * taken from the waiting list above the card is marked seen as it is taken
 * (markSendSeen), whether or not the block follows it, so its group never
 * opens for it: the player pressed it in the list and is looking there
 * (D-261024-44). Any other send those groups never rendered is first seen
 * in the view and opens its group once, as one does after a reload. The
 * block names its spell in the folded line only while it waits for the
 * player or for the server's answer (`castPhase` null or sending): once
 * refused or unknown, the list above the card says so, and once it waits
 * in the view, the view's ask names it, until the DM settles it.
 */
export function groupAsks(input: {
  state: Pick<RoomState, "tokens" | "rolls" | "casts">;
  creature: ActorTarget;
  named: readonly Pick<NamedRoll, "key" | "name" | "section">[];
  cast: CastBlock | null;
  /** Where the block's send stands, null before it sends. */
  castPhase?: CastPhase | null;
}): GroupAsks {
  const { state, creature } = input;
  const out: GroupAsks = {};
  const add = (group: CreatureGroup, id: string, words: { asked?: string; cast?: string }) => {
    const at = (out[group] ??= { ids: [], asked: [], casts: [] });
    if (!at.ids.includes(id)) at.ids.push(id);
    if (words.asked !== undefined && !at.asked.includes(words.asked)) (at.asked as string[]).push(words.asked);
    if (words.cast !== undefined && !at.casts.some((c) => sameSpell(c, words.cast!))) (at.casts as string[]).push(words.cast);
  };
  const key = creatureKey(state, creature);
  // Every open request this creature has not answered, as a tap answers one (routeOf), so a second ask for the same save opens its group too.
  for (const request of Object.values(state.rolls)) {
    const target = request.targets.find((t) => creatureKey(state, t) === key);
    if (!target || target.total !== undefined || target.result !== undefined) continue;
    for (const choice of request.test.choices) {
      if (request.test.kind === "check" && choice.skill) add("skills", request.id, { asked: `${SKILLS[choice.skill].name} check` });
      else add("saves", request.id, { asked: `${ABILITY_ABBR[choice.ability]} ${request.test.kind}` });
    }
  }
  const cast = input.cast?.key === key ? input.cast : null;
  const castRow = cast ? castRowOf(input.named, cast) : undefined;
  if (cast && castRow) {
    const waits = input.castPhase === undefined || input.castPhase === null || input.castPhase === "sending";
    add(castRow.section, `open:${cast.opened ?? 0}`, waits ? { cast: cast.spell } : {});
    if (cast.sent !== undefined) {
      const at = out[castRow.section]!;
      (at.quiet ??= []).push(cast.sent);
    }
  }
  for (const ask of Object.values(state.casts ?? {})) {
    if (creatureKey(state, { tokenId: ask.caster }) !== key) continue;
    const row = castRowOf(input.named, ask);
    if (row) add(row.section, ask.id, { cast: ask.spell });
  }
  return out;
}

/**
 * Marks a send seen in every group of a creature's kind, opening nothing. A
 * retry taken in the list above the card while the creature's options are
 * not drawn would otherwise be first seen in the view, and open its folded
 * group when they draw again. The block's row, hence its group, is not
 * known there, and an id marked in a group it never reaches changes nothing.
 */
export function markSendSeen(store: Pick<DiceFoldsStore, "openForNew">, kind: FoldKind, id: string): void {
  for (const group of CREATURE_GROUPS) store.openForNew(foldKey(kind, group), [], [id]);
}

/** Opens each of a creature's groups once for what newly waits in it (6.4), in the creature's own fold kind. */
export function openForAsks(store: Pick<DiceFoldsStore, "openForNew">, kind: FoldKind, asks: GroupAsks): void {
  for (const [group, at] of Object.entries(asks) as [CreatureGroup, { ids: string[]; quiet?: string[] }][]) store.openForNew(foldKey(kind, group), at.ids, at.quiet);
}
