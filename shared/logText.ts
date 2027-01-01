import { spanText } from "./calendar.ts";
import { critParts, type CritParts } from "./dice/crit.ts";
import { formatFormula, parseFormula } from "./dice/formula.ts";
import { hitOf, rolledTerms } from "./dice/roll.ts";
import { compareLogIds } from "./keys.ts";
import { creatureSeen } from "./landings.ts";
import { CONDITION_KEYS, type ConditionKey, type DiceResult, type DiceRoll, type HpSource, type LogEntry, type LogEvent, type Member, type RoomState, type SourceRef, type Token } from "./model.ts";
import { DAMAGE_TYPES } from "./rules/damage.ts";
import { creatureKey } from "./rules/initiative.ts";
import { ABILITY_NAMES, testText } from "./rules/skills.ts";
import { CONDITIONS } from "./srd/conditions.ts";
import { STATUSES } from "./srd/statuses.ts";
import { ownEntry } from "./records.ts";
import { labelText as tokenLabelText, ownLabel, type TokenLabel } from "./numbering.ts";
import { compareText } from "./order.ts";

/**
 * How log entries read, on a device and in the session log export
 * (docs/design/design-v1-dm-tools.md 3.10), so the Log panel and the exported file
 * use one wording. It moved here from client/features/log/format.ts, which
 * re-exports it.
 *
 * Events arrive as structured data that names entities by id (design 7.3),
 * already projected for the viewer. They are rendered here with the names
 * the viewer's own view holds, so a player reads "Huge figure" where the DM
 * reads "Stone giant", and an entity the view does not hold reads as "a
 * creature" rather than leaking anything.
 */

/**
 * The parts of a view that log text reads. A player's projected view and a
 * DM's full view both fit. `known` is the names a device last read off the
 * viewer's own creatures, by token id, for a line naming one the view no
 * longer holds (client/features/log/ownNames.ts). `tokenLabels` is the device's
 * label map for the viewer's role (client/state/labels.ts), so a line names
 * a creature as the board and the tracker do, a DM's bracketed preview
 * included. The server has none, since it never makes a preview.
 *
 * `viewer` is who reads: on a device (client/features/log/names.ts), with
 * the previewed player in "view as a player", and in the server's export
 * (server/rooms/logHistory.ts). A player's device may hold a page of lines
 * loaded before a creature left their sight, which no one re-sends, so an
 * HP line names its source only while the view still holds that creature
 * (docs/design/design-v1-damage-source.md S3), and by the name it shows
 * them.
 */
export type LogNames = Pick<RoomState, "members" | "tokens" | "characters" | "handouts" | "encounter"> &
  Partial<Pick<RoomState, "traps">> & {
    known?: ReadonlyMap<string, string>;
    tokenLabels?: ReadonlyMap<string, TokenLabel>;
    viewer?: { memberId: string; role: "dm" | "player" };
  };

const SOMEONE = "Someone";
const A_CREATURE = "A creature";

/** Ends a sentence that may end in a label: a label cut short with "…", or ending in its own mark, takes no second one. */
export function endSentence(text: string): string {
  return /[.?!…]$/.test(text) ? text : `${text}.`;
}

/** Display order within an operation, without changing its storage or paging ids. */
export function displayLog(lines: readonly LogEntry[]): LogEntry[] {
  const out: LogEntry[] = [];
  const seq = (line: LogEntry) => line.id.slice(0, line.id.indexOf(":"));
  const endsTurn = (line: LogEntry) => line.data?.type === "saveEnds" || (line.data?.type === "area" && line.data.trigger === "turnEnd");
  for (let from = 0; from < lines.length;) {
    let to = from + 1;
    while (to < lines.length && seq(lines[to]!) === seq(lines[from]!)) to++;
    const group = lines.slice(from, to);
    const turn = group.findIndex((e) => e.data?.type === "turn" && !e.data.back);
    if (turn === -1) out.push(...group);
    else {
      // Audience numbering puts private events after shared ones. A turn's
      // ending still happened before its successor, regardless of audience.
      const after = group.slice(turn);
      out.push(...group.slice(0, turn), ...after.filter(endsTurn), ...after.filter((e) => !endsTurn(e)));
    }
    from = to;
  }
  return out;
}

/**
 * "Goblin 3" for numbered duplicates: the device's label for the token when
 * it has one, else one read from a view whose numbers are the table's
 * already (shared/numbering.ts). A player's copy carries the name they
 * read, and the DM's and an owner's the name with the shown name after a
 * disguise's, "Orc (as Goblin 2)".
 */
function displayName(names: LogNames, token: Token): string {
  const label = names.tokenLabels?.get(token.id);
  return label ? tokenLabelText(label) : ownLabel(null, token);
}

export type AreaEvent = Extract<LogEvent, { type: "area" }>;

const UNNAMED_AREA = /^(\d+(?:\.\d+)? ft )(cone|sphere|cylinder|cube|line|emanation)$/;

/**
 * An area's name as its reminder stores it, with the shape of one that has
 * no name in the SRD's capitals: "20 ft Sphere". The reducer still writes
 * the lowercase it always has, so a replayed op makes the very log it made
 * then, and old lines and new read alike.
 */
function areaShown(area: string): string {
  return area.replace(UNNAMED_AREA, (_, size: string, shape: string) => `${size}${shape.charAt(0).toUpperCase()}${shape.slice(1)}`);
}

/** "Goblin 2 ended its turn in Spirit Guardians." */
export function areaReminderText(data: AreaEvent, who: string): string {
  const area = areaShown(data.area);
  switch (data.trigger) {
    case "enter":
      return data.moved ? `${area} moved onto ${who}.` : `${who} entered ${area}.`;
    case "turnStart":
      return `${who} started its turn in ${area}.`;
    case "turnEnd":
      return `${who} ended its turn in ${area}.`;
  }
}

type RollEvent = Extract<LogEvent, { type: "roll" }>;

/**
 * An answer to a roll request (docs/design/design-v1-dm-tools.md 3.3): "Thorn
 * rolled 17 on a Dexterity saving throw against DC 15: pass." With two
 * choices it names the one rolled. Without a total it is a save failed
 * without rolling, "Thorn failed a Dexterity saving throw without
 * rolling.", or the DM's mark: "Thorn failed a Dexterity saving throw." The
 * DC and the result are there only when the viewer's line kept them.
 */
export function rollText(data: RollEvent, who: string, dm = false): string {
  const chosen = data.choice === undefined ? undefined : data.test.choices[data.choice];
  const test = testText(chosen ? { kind: data.test.kind, choices: [chosen] } : data.test);
  const dc = data.dc !== undefined ? ` against DC ${data.dc}` : "";
  if (data.total === undefined) {
    // A DM who overruled it to a pass shows that pass. Otherwise the player's own choice reads as theirs, the result shown or not.
    if (data.noRoll && data.result !== "pass") return `${who} failed ${test}${dc} without rolling.`;
    if (data.result === undefined) return `${who} answered ${test}${dc}.`;
    return `${who} ${data.result === "pass" ? "passed" : "failed"} ${test}${dc}.`;
  }
  // A save its condition failed says which, with its result (docs/design/design-v1-dice.md 5.5).
  const failed = data.result === "fail" && data.dice?.fails ? `: fails (${effectName(data.dice.fails)})` : undefined;
  const result = failed ?? (data.result !== undefined ? `: ${data.result}` : "");
  if (!data.dice) return `${who} rolled ${data.total} on ${test}${dc}${result}.`;
  const dice = answerDice(data.dice, data.typedBonus === true, dm);
  switch (data.changed?.reason) {
    case "heroic-inspiration":
    case "halfling-luck":
      return `${who} rerolled ${count(data.total)} (${CHANGE_NAMES[data.changed.reason]}, ${dice}) on ${test}${dc}${result}.`;
    case "lucky":
      return `${who} used Lucky: ${count(data.total)} (${dice}) on ${test}${dc}${result}.`;
    case "bardic-inspiration": {
      const added = data.dice.faces.at(-1) ?? 0;
      return `${who} added Bardic Inspiration's 1d${data.changed.die ?? "?"}: ${count(added)}, now ${count(data.total)} on ${test}${dc}${result}.`;
    }
    default:
      return `${who} rolled ${count(data.total)} (${dice}) on ${test}${dc}${result}.`;
  }
}

const CHANGE_NAMES = { "heroic-inspiration": "Heroic Inspiration", "halfling-luck": "Halfling Luck" } as const;

/**
 * A rolled answer's dice inside its line: "1d20+5: 12", "1d20+3: 9, with
 * your bonus", "1d20+5 with Advantage: 14, 7 dropped". The note comes after
 * the die so the formula never reads as the bonus. Only a player types a
 * bonus, and a player reads only their own creatures' answers, so the bonus
 * is "your bonus" for them and "their bonus" for the DM.
 */
export function answerDice(result: DiceResult, typedBonus: boolean, dm = false): string {
  const terms = rolledTerms(result);
  const parsed = parseFormula(result.formula);
  const formula = parsed.ok ? formatFormula(parsed.formula, result.mode) : result.formula;
  const faces = terms ? terms.flatMap((t) => ("kept" in t ? t.faces.map((face, i) => (t.kept[i] ? count(face) : `${count(face)} dropped`)) : [])) : [];
  return `${formula}${faces.length > 0 ? `: ${faces.join(", ")}` : ""}${typedBonus ? (dm ? ", with their bonus" : ", with your bonus") : ""}`;
}

/** A count with thousands separators, as dice text writes every number. */
function count(n: number): string {
  return n.toLocaleString("en-US");
}

/** " + 3", " - 1", or nothing for 0 unless `always`: a sum after a part, spaced as a crit's arithmetic writes it. */
function plus(n: number, always = false): string {
  if (n === 0 && !always) return "";
  return n < 0 ? ` - ${count(-n)}` : ` + ${count(n)}`;
}

/**
 * A critical hit's damage as its rule rolled it (the critical hit rules
 * addendum of docs/design/design-v1-dice.md): "12 max + 2d6+3", "2d6 × 2 + 3",
 * "(2d6+3) × 2". Rolled twice it is its doubled formula, whose dice say it.
 */
function critFormula(parts: CritParts): string {
  const whole = formatFormula(parts.formula);
  switch (parts.rule) {
    case "rollTwice":
      return whole;
    case "maxPlusRoll":
      return `${count(parts.max)} max + ${whole}`;
    case "doubleDice": {
      const dice = parts.formula.filter((t) => t.kind === "dice");
      const text = formatFormula(dice);
      return `${dice.length > 1 ? `(${text})` : text} × 2${plus(parts.numbers)}`;
    }
    case "doubleTotal":
      return `${parts.formula.length > 1 ? `(${whole})` : whole} × 2`;
  }
}

/**
 * A critical hit's sum in a few words, for a toast or a row beside its
 * total: "12 max + 13", "10 × 2 + 3", "13 × 2". Null for any other roll,
 * and for one rolled twice, whose dice are the whole of it.
 */
export function critSumText(result: Pick<DiceResult, "formula" | "faces" | "crit">): string | null {
  const parts = critParts(result);
  if (!parts) return null;
  switch (parts.rule) {
    case "rollTwice":
      return null;
    case "maxPlusRoll":
      return `${count(parts.max)} max${plus(parts.base, true)}`;
    case "doubleDice":
      return `${count(parts.dice)} × 2${plus(parts.numbers)}`;
    case "doubleTotal":
      return `${count(parts.base)} × 2`;
  }
}

/** A roll's formula as a reader reads it: as asked with its mode, "1d20+5 with Advantage", or a crit's by its rule. */
export function rolledFormula(result: Pick<DiceResult, "formula" | "faces" | "mode" | "crit">): string {
  const crit = critParts(result);
  if (crit) return critFormula(crit);
  const parsed = parseFormula(result.formula);
  return parsed.ok ? formatFormula(parsed.formula, result.mode) : result.formula;
}

/**
 * One roll's dice (docs/design/design-v1-dice.md 5.5): "2d6+3 (4, 6) = 13", and
 * with a mode "1d20+5 with Advantage (14, 7 dropped) = 19". A critical hit
 * by a table's rule reads its arithmetic: "12 max + 2d6+3 (4, 6) = 25". A
 * formula a later grammar refuses reads as its text and total.
 */
export function diceText(result: Pick<DiceResult, "formula" | "faces" | "total" | "mode" | "crit">): string {
  const terms = rolledTerms(result);
  if (!terms) return `${result.formula} = ${count(result.total)}`;
  const faces = terms.flatMap((t) => ("kept" in t ? t.faces.map((face, i) => (t.kept[i] ? count(face) : `${count(face)} dropped`)) : []));
  return `${rolledFormula(result)} (${faces.join(", ")}) = ${count(result.total)}`;
}

/** " (12 max + 13)", or nothing: the sums of the rolls rolled by a table's crit rule, for a line that shows only totals. */
export function critSums(rolls: readonly Pick<DiceResult, "formula" | "faces" | "crit">[]): string {
  const sums = rolls.flatMap((r) => critSumText(r) ?? []);
  return sums.length > 0 ? ` (${sums.join(", ")})` : "";
}

type DiceEvent = Extract<LogEvent, { type: "dice" }>;

/** The creature a roll names, mid-sentence: "Thorn", or "a creature" for one the viewer's view does not hold. */
export function rollCreature(roll: DiceRoll, names: LogNames): string | undefined {
  if (roll.tokenId === undefined && roll.characterId === undefined) return undefined;
  const name = creatureName(names, roll);
  return name === A_CREATURE ? "a creature" : name;
}

/**
 * A roll's label as a reader sees it. A death save rolled on the server is
 * labelled "Death save" in the log (shared/reducer/dice.ts), as it was before
 * the SRD's capitals, so a replayed op still makes the very log it made then.
 * It reads "Death Save", as the button that rolls it does.
 */
export function labelText(label: string): string {
  return label === "Death save" ? "Death Save" : label;
}

/** "Longsword: ", "for Thorn, Stealth: " or "for Thorn: ", which a roll's text starts with. The label never names the creature (5.5). */
function rollSubject(roll: DiceRoll, names: LogNames): string {
  const creature = rollCreature(roll, names);
  if (creature !== undefined) return roll.label !== undefined ? `for ${creature}, ${labelText(roll.label)}: ` : `for ${creature}: `;
  return roll.label !== undefined ? `${labelText(roll.label)}: ` : "";
}

/** " against DC 15: fail", " against AC 15: critical hit", or nothing. */
function rollVerdict(roll: DiceRoll, line: Pick<DiceEvent, "dc" | "ac">): string {
  if (line.dc !== undefined) return ` against DC ${line.dc}: ${roll.fails || roll.total < line.dc ? "fail" : "pass"}`;
  if (line.ac !== undefined) {
    const hit = hitOf(roll, line.ac);
    return ` against AC ${line.ac}: ${hit === "critical" ? "Critical Hit" : hit}`;
  }
  return "";
}

/**
 * Who a roll kept from players is kept from, as the DM reads it: "other
 * players" when the creature has players of its own, such as the DM's
 * monster lent to one, since the projection still gives them the roll
 * (`projectDiceCtx`), else "players".
 */
export function keptFrom(roll: Pick<DiceRoll, "tokenId" | "characterId">, names: LogNames): "players" | "other players" {
  const token = roll.tokenId !== undefined ? ownEntry(names.tokens, roll.tokenId) : undefined;
  const ref = token && "ref" in token.actor ? token.actor.ref : roll.characterId;
  const character = ref !== undefined ? ownEntry(names.characters, ref) : undefined;
  const owners = [...(token?.ownerIds ?? []), ...(character?.ownerIds ?? [])];
  return owners.some((id) => ownEntry(names.members, id)?.kind === "player") ? "other players" : "players";
}

/**
 * Whom a roll was kept from, as the DM's line says it: an initiative roll by its creature's players now (keptFrom), an
 * `unseen` roll always "players", since its words are fixed when it is written and nobody played its creature then.
 * Null for a roll nothing was kept from.
 */
export function keptWords(roll: Pick<DiceRoll, "tokenId" | "characterId" | "hidden" | "unseen">, names: LogNames): "players" | "other players" | null {
  if (roll.hidden) return keptFrom(roll, names);
  return roll.unseen ? "players" : null;
}

/** One member's secret rolls in a row, as another player reads them: never what they were for, or how many dice. */
export function secretRunText(who: string, times: number): string {
  return times === 1 ? `${who} rolled in secret.` : `${who} rolled ${times} times in secret.`;
}

/**
 * A `dice` line (5.5): "Bree rolled Longsword: 2d6+3 (4, 6) = 13.", for a
 * creature "Bree rolled for Thorn, Stealth: ...", several rolls one line
 * each under "Mara rolled 6 times:", and the bare line of someone else's
 * secret roll "Mara rolled in secret.". A secret line read in full says so.
 */
export function diceLineText(data: DiceEvent, names: LogNames): string {
  const who = personName(names.members, data.by);
  if (data.rolls.length === 0) return secretRunText(who, 1);
  const secret = data.to === "dm" ? " (secret)" : "";
  const one = (roll: DiceRoll) => `${rollSubject(roll, names)}${diceText(roll)}${rollVerdict(roll, data)}`;
  // Only the DM's copy keeps the mark of a roll kept from players: an initiative roll (docs/design/design-v1-combat-flow.md 11.3) or an open roll no player could read (11.4).
  const kept = (roll: DiceRoll) => (keptWords(roll, names) ? ` (hidden from ${keptWords(roll, names)})` : "");
  const only = data.rolls.length === 1 ? data.rolls[0]! : null;
  if (only) return `${who} rolled ${one(only)}${keptWords(only, names) ? ` (${data.to === "dm" ? "secret, " : ""}hidden from ${keptWords(only, names)})` : secret}.`;
  return [`${who} rolled ${data.rolls.length} times${secret}:`, ...data.rolls.map((roll) => `${one(roll)}${kept(roll)}.`)].join("\n");
}

/** "Dexterity saves" for "Dexterity save": the labels doc 3 writes for a roll of one kind. Others read "Longsword 6 times". */
function pluralLabel(label: string): string | null {
  return /(save|check|attack|roll|throw)$/i.test(label) ? `${label}s` : null;
}

const DAMAGE_WORDS = new Set<string>(DAMAGE_TYPES);

/**
 * One damage tap's rolls, one per type, as their sum and shared head
 * ("Flame Tongue damage" of "Flame Tongue damage, Slashing" and "…, Fire"),
 * or null when they are not one damage: a label without a type, two heads,
 * a type twice or two creatures.
 */
export function oneDamage(rolls: readonly DiceRoll[]): { head: string; total: number; roll: DiceRoll } | null {
  const first = rolls[0];
  if (rolls.length < 2 || !first) return null;
  let head: string | null = null;
  const types = new Set<string>();
  for (const roll of rolls) {
    const cut = roll.label?.lastIndexOf(", ") ?? -1;
    if (roll.label === undefined || cut < 0) return null;
    // Labels in rooms from before the SRD's capitals hold "slashing", and new ones "Slashing".
    const type = roll.label.slice(cut + 2).toLowerCase();
    if (!DAMAGE_WORDS.has(type) || types.has(type) || (head !== null && roll.label.slice(0, cut) !== head)) return null;
    if (roll.tokenId !== first.tokenId || roll.characterId !== first.characterId) return null;
    head = roll.label.slice(0, cut);
    types.add(type);
  }
  return head === null ? null : { head, total: rolls.reduce((sum, r) => sum + r.total, 0), roll: first };
}

/**
 * Someone else's rolls of one batch, as one toast (8.5): "Bree rolled 19
 * for Stealth.", a damage of several types as its sum, "Bree rolled 14 for
 * Flame Tongue damage.", "Mara rolled 6 Dexterity saves." for several with
 * one label, else "Mara rolled 6 times.". A critical hit by a table's rule
 * says its sum: "Bree rolled 25 (12 max + 13) for Scimitar critical damage."
 */
export function rollToastText(lines: readonly DiceEvent[], names: LogNames): string {
  const rolls = lines.flatMap((l) => l.rolls);
  const who = personName(names.members, lines[0]?.by);
  const only = rolls[0];
  const damage = oneDamage(rolls);
  const single = rolls.length === 1 && only ? { label: only.label, total: only.total, roll: only } : damage ? { label: damage.head, total: damage.total, roll: damage.roll } : null;
  if (single) {
    const creature = rollCreature(single.roll, names);
    const what = [creature, single.label === undefined ? undefined : labelText(single.label)].filter((part) => part !== undefined).join(", ");
    return `${who} rolled ${count(single.total)}${critSums(rolls)}${what ? ` for ${what}` : ""}.`;
  }
  const labels = new Set(rolls.map((r) => r.label));
  const label = labels.size === 1 && only?.label !== undefined ? labelText(only.label) : undefined;
  if (label !== undefined) {
    const plural = pluralLabel(label);
    return plural ? `${who} rolled ${rolls.length} ${plural}.` : `${who} rolled ${label} ${rolls.length} times.`;
  }
  return `${who} rolled ${rolls.length} times.`;
}

/** The words that stand for more than one member, in any case: a member called one of them would read as all of them. */
const GROUP_WORDS = new Set(["everyone", "the dm"]);

/**
 * A member's name, as everything in Chat and Members that names one reads
 * it: a line's sender, who a whisper goes to, a roll, the exported file.
 * Where several share a name, each after the first by id takes a number,
 * "Alex 2", skipping one that is someone's own name. One place that left
 * the number out would point to another member, since the first has none.
 * A name that Chat uses for a group is taken by the group, so its first
 * member is numbered too. Only the one DM of a room is "The DM" as well,
 * but for a list that has the group next to them (`besideGroup`), where
 * they take the number after everyone else of that name.
 */
export function personName(members: Readonly<Record<string, Member | undefined>>, id: string | undefined, besideGroup = false): string {
  const member = id === undefined ? undefined : ownEntry(members, id);
  if (!member?.name) return SOMEONE;
  const { name } = member;
  const everyone = Object.values(members).filter((m): m is Member => m !== undefined);
  const dms = everyone.filter((m) => m.kind === "dm");
  const theGroup = name.toLowerCase() === "the dm" && dms.length === 1 && dms[0]!.name === name ? dms[0]! : null;
  if (theGroup === member && !besideGroup) return name;
  const same = everyone.filter((m) => m.name === name && m !== theGroup && (member === theGroup || m.id < member.id)).length;
  const before = same + (GROUP_WORDS.has(name.toLowerCase()) ? 1 : 0);
  if (before === 0) return name;
  const taken = new Set(everyone.map((m) => m.name));
  let n = 1;
  for (let left = before; left > 0; ) if (!taken.has(`${name} ${++n}`)) left--;
  return `${name} ${n}`;
}

/** The viewer's own name for the creature an event is about: its token on this view, else its character, else the name the device kept for one of the viewer's own. */
export function creatureName(names: LogNames, ref: { tokenId?: string; characterId?: string }): string {
  const token = ref.tokenId !== undefined ? ownEntry(names.tokens, ref.tokenId) : undefined;
  if (token) return displayName(names, token);
  const character = ref.characterId !== undefined ? ownEntry(names.characters, ref.characterId) : undefined;
  if (character) return character.name;
  return (ref.tokenId !== undefined ? names.known?.get(ref.tokenId) : undefined) ?? A_CREATURE;
}

const CONDITION_SET: ReadonlySet<string> = new Set(CONDITION_KEYS);

export function effectName(key: string): string {
  if (CONDITION_SET.has(key)) return CONDITIONS[key as ConditionKey].name;
  const status = (STATUSES as Record<string, { label: string } | undefined>)[key];
  if (status) return status.label;
  return "a custom effect";
}

function entryName(names: LogNames, entryId: string): string | null {
  const entry = names.encounter?.entries.find((e) => e.id === entryId);
  if (!entry) return null;
  if (entry.tokenId !== undefined || entry.characterId !== undefined) {
    const name = creatureName(names, entry);
    if (name !== A_CREATURE || entry.label === undefined) return name;
  }
  return entry.label ?? null;
}

/** "3/7", with temporary HP when there is any: "3/7 +5 temp". */
function hpNow(hp: { cur: number; max: number; temp: number }): string {
  return `${hp.cur}/${hp.max}${hp.temp > 0 ? ` +${hp.temp} temp` : ""}`;
}

/** What a line taken back had done, as the object of "The DM took back". */
function changeTakenBack(data: Extract<LogEvent, { type: "hp" }>, who: string): string {
  const amount = data.amount;
  switch (data.change) {
    case "damage":
      return amount !== undefined ? `${amount} damage to ${who}` : `damage to ${who}`;
    case "heal":
      return amount !== undefined ? `${amount} HP of healing on ${who}` : `healing on ${who}`;
    case "set":
      return `a change to ${who}'s HP`;
    case "temp":
      return `${who}'s Temporary HP`;
  }
}

type HpLine = Extract<LogEvent, { type: "hp" }>;

/**
 * A source creature's name as this reader may say it, or null to drop it
 * (docs/design/design-v1-damage-source.md A3, S3). The DM reads every name
 * the view resolves. A player reads a token only while their view holds it,
 * never through the names kept for their own creatures, so a page loaded
 * before the creature left their sight never names it. A character reads by
 * its own name, where the player's copy holds it (shared/project.ts
 * projectCharacter) and they own it or see a token that plays it in that
 * copy, which none does that hides its name.
 */
function sourceName(names: LogNames, ref: SourceRef, player: string | null): string | null {
  if (player === null) {
    const name = creatureName(names, ref);
    return name === A_CREATURE ? null : name;
  }
  if ("tokenId" in ref) {
    const token = ownEntry(names.tokens, ref.tokenId);
    return token ? displayName(names, token) : null;
  }
  const character = ownEntry(names.characters, ref.characterId);
  if (!character) return null;
  // A player's copy of another player's character names no owners.
  const owners: readonly string[] | undefined = character.ownerIds;
  const inView = Object.values(names.tokens).some((t) => "ref" in t.actor && t.actor.ref === ref.characterId);
  return owners?.includes(player) || inView ? character.name : null;
}

/** "Goblin 1", "Goblin 1 and Goblin 2", for the DM "Goblin 1, Goblin 2 and 3 more". */
function sourceList(shown: readonly string[], more: number): string {
  const parts = more > 0 ? [...shown, `${more} more`] : [...shown];
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

/**
 * An HP line that says where the change came from
 * (docs/design/design-v1-damage-source.md A3). The reader's view of the
 * source picks the form, first match wins: creatures from a roll, a group
 * save's acting creature, the member whose open roll it was, else who
 * applied it. Temporary HP and Set name only who applied them. The DM
 * reads the stored pair and a count of the rest. A player's copy holds at
 * most their own two and never a count.
 */
function sourcedHpText(data: HpLine, source: HpSource, line: { who: string; numbers: string | null; label: string }, names: LogNames, dm: boolean): string {
  const { who, numbers, label } = line;
  // The forms that open with who applied it name the creature inside the sentence.
  const whom = who === A_CREATURE ? "a creature" : who;
  const player = names.viewer?.role === "player" ? names.viewer.memberId : null;
  const dmReads = names.viewer ? names.viewer.role === "dm" : dm;
  const applier = source.dm ? "The DM" : personName(names.members, source.by);
  const left = numbers ? `, ${numbers} left` : "";
  const now = numbers ? `, ${numbers} now` : "";
  const crit = data.crit === true;
  switch (data.change) {
    case "temp":
      return `${applier} gave ${whom} ${data.amount !== undefined ? `${data.amount} ` : ""}Temporary HP${label}.`;
    case "set":
      if (numbers) return `${applier} set ${possessive(whom)} HP to ${numbers}${label}.`;
      return data.amount !== undefined ? `${applier} set ${possessive(whom)} HP to ${data.amount}${label}.` : `${applier} changed ${possessive(whom)} HP${label}.`;
    case "damage":
    case "heal":
      break;
  }
  const lineHolders = new Set([creatureKey(names, { tokenId: data.tokenId }), creatureKey(names, { characterId: data.characterId })].filter((k) => k !== undefined));
  // Each creature once, by the rule the count was made with (creatureKey). The DM's pair is the stored first two: a later ref is a reader's own, already in the count.
  const seen = new Set<string>();
  const shown: string[] = [];
  for (const ref of (source.creatures ?? []).slice(0, 2)) {
    const name = sourceName(names, ref, player);
    const key = creatureKey(names, ref)!;
    if (name === null || seen.has(key)) continue;
    seen.add(key);
    shown.push(name);
  }
  const more = dmReads && source.rolled ? Math.max(0, source.more ?? 0) : 0;
  const amount = data.change === "damage" ? (data.amount !== undefined ? `${data.amount} damage` : "damage") : data.amount !== undefined ? `${data.amount} HP` : "HP";
  const verb = data.change === "damage" ? "takes" : "regains";
  const tail = data.change === "damage" ? left : now;
  let from: string | null = null;
  if (shown.length > 0 && source.rolled) from = `from a ${crit ? "Critical Hit " : ""}roll for ${sourceList(shown, more)}`;
  else if (shown.length > 0 && data.change === "damage") {
    // A group save's acting creature: one creature, and never the line's own (a caster caught in their own area).
    const origin = (source.creatures ?? [])[0];
    const key = origin ? creatureKey(names, origin) : undefined;
    if (key !== undefined && !lineHolders.has(key)) from = crit ? `from ${possessive(shown[0]!)} Critical Hit` : `from ${shown[0]!}`;
  }
  if (from === null && source.roller !== undefined) {
    const roller = personName(names.members, source.roller);
    from = `from ${possessive(roller === SOMEONE ? "someone" : roller)} ${crit ? "Critical Hit " : ""}roll`;
  }
  if (from !== null) return `${who} ${verb} ${amount} ${from}${tail}${label}.`;
  if (data.change === "heal") return `${applier} healed ${whom}${data.amount !== undefined ? ` for ${data.amount} HP` : ""}${now}${label}.`;
  return `${applier} applied ${amount} to ${whom}${crit ? " from a Critical Hit" : ""}${left}${label}.`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * A clock line (docs/design/design-v1-calendar.md 4.7), from the date it
 * stored when written, so a calendar renamed later never rewrites it.
 */
export function clockText(data: Extract<LogEvent, { type: "clock" }>): string {
  if (data.from !== undefined) return `The DM ${data.from === "undo" ? "undid" : "redid"} a clock change. It is now ${data.date}.`;
  if (data.why === "start") return `The DM starts the clock: ${data.date}.`;
  if (data.why === "set") return `The DM sets the date and time: ${data.date}.`;
  const span = spanText(data.by ?? 0);
  // "1 hour passes." but "2 days and 3 hours pass.": one unit of one, or under a minute, takes the singular.
  const verb = /^(1 [a-z]+|less than a minute)$/.test(span) ? "passes" : "pass";
  return `${span.charAt(0).toUpperCase()}${span.slice(1)} ${verb}${data.why === "longRest" ? " in a Long Rest" : ""}. It is now ${data.date}.`;
}

/**
 * One event as a sentence. Numbers appear only when the projection kept
 * them, which it does only for viewers who may see that creature's exact
 * HP. Otherwise the HP label (Bloodied, Dying) is all there is to say.
 * `dm` is the reader's role, which a few words follow (answerDice).
 */
export function describeEvent(data: LogEvent, names: LogNames, dm = false): string {
  const text = eventText(data, names, dm);
  // Only the DM's log holds these lines (design 7.3), so the DM can tell what players never read.
  return "hidden" in data && data.hidden ? `${text.replace(/\.$/, "")} (hidden from players).` : text;
}

function eventText(data: LogEvent, names: LogNames, dm: boolean): string {
  switch (data.type) {
    case "correction": {
      const action = data.from === "undo" ? "undid" : "redid";
      if (dm && data.label !== undefined) return endSentence(`The DM ${action}${data.scope === "setup" ? " setup:" : ""} ${data.label}`);
      return `The DM ${action} a ${data.scope} change${data.name !== undefined ? ` to ${data.name}` : ""}.`;
    }
    case "hp": {
      const who = creatureName(names, data);
      // With the numbers, the HP after the change says it all, and the label adds only Dying or Dead.
      const numbers = data.left ? hpNow(data.left) : null;
      const label = data.label && (!numbers || data.label === "Dying" || data.label === "Dead") ? ` (${data.label})` : "";
      if (data.back) return `The DM took back ${changeTakenBack(data, who)}${numbers ? `, ${numbers} now` : ""}${label}.`;
      if (data.source) return sourcedHpText(data, data.source, { who, numbers, label }, names, dm);
      switch (data.change) {
        case "damage": {
          const amount = data.amount !== undefined ? `${data.amount} damage` : "damage";
          return `${who} takes ${amount}${data.crit ? " from a Critical Hit" : ""}${numbers ? `, ${numbers} left` : ""}${label}.`;
        }
        case "heal":
          return `${who} regains ${data.amount !== undefined ? `${data.amount} HP` : "HP"}${numbers ? `, ${numbers} now` : ""}${label}.`;
        case "set":
          if (numbers) return `${who}'s HP is set to ${numbers}${label}.`;
          return data.amount !== undefined ? `${who}'s HP is set to ${data.amount}${label}.` : `${who}'s HP was changed${label}.`;
        case "temp":
          return data.amount !== undefined
            ? `${who} gains ${data.amount} Temporary HP${label}.`
            : `${who} gains Temporary HP${label}.`;
      }
      return `${who}'s HP changed${label}.`;
    }
    case "life": {
      const who = creatureName(names, data);
      switch (data.life) {
        case "alive":
          return `${who} is back on their feet.`;
        case "dying":
          return `${who} is dying.`;
        case "stable":
          return `${who} is stable.`;
        case "dead":
          return `${who} is dead.`;
      }
      return `${who}'s state changed.`;
    }
    case "effect": {
      const who = creatureName(names, data);
      if (data.key === "concentrating") {
        const on = data.spell ? ` on ${data.spell}` : "";
        switch (data.action) {
          case "add":
            return `${who} is concentrating${on}.`;
          case "remove":
            return `${who} stops concentrating${on}.`;
          case "expire":
            return `${who}'s Concentration${on} ran out.`;
          case "pause":
            return `${who}'s Concentration${on} is paused outside combat.`;
          case "hide":
            return `${who}'s Concentration${on} is hidden from players.`;
          case "show":
            return `${who}'s Concentration${on} is shown to players.`;
        }
      }
      const effect = effectName(data.key);
      switch (data.action) {
        case "add":
          return `${who} gains ${effect}.`;
        case "remove":
          return `${who} loses ${effect}.`;
        case "expire":
          return `${effect} ends on ${who}.`;
        case "pause":
          return `${effect} on ${who} is paused outside combat.`;
        case "hide":
          return `${effect} on ${who} is hidden from players.`;
        case "show":
          return `${effect} on ${who} is shown to players.`;
      }
      return `${who}'s effects changed.`;
    }
    case "concentration": {
      const who = creatureName(names, data);
      const on = data.spell ? ` on ${data.spell}` : "";
      if (data.ended) return `${who} loses Concentration${on}.`;
      if (data.dc !== undefined) return `${who} makes a DC ${data.dc} Constitution save to keep concentrating${on}.`;
      return `${who} makes a Constitution save to keep concentrating${on}.`;
    }
    case "rest": {
      const who = creatureName(names, data);
      const numbers = data.left ? `, ${hpNow(data.left)} now` : data.label ? ` (${data.label})` : "";
      if (data.kind === "long") return `${who} finishes a Long Rest${numbers}.`;
      const regained = data.amount !== undefined && data.amount > 0 ? ` and regains ${data.amount} HP` : "";
      return `${who} finishes a Short Rest${regained}${numbers}.`;
    }
    case "deathSave": {
      const who = creatureName(names, data);
      if (data.ok === undefined || data.fail === undefined) return `${who}'s Death Saving Throws changed.`;
      return `${who}'s Death Saving Throws: ${plural(data.ok, "success", "successes")}, ${plural(data.fail, "failure", "failures")}.`;
    }
    case "turn": {
      const who = entryName(names, data.entryId);
      const turn = who ? `${who}'s turn` : "another creature's turn";
      return data.back ? `Round ${data.round}: the DM took back ${turn}.` : `Round ${data.round}: ${turn}.`;
    }
    case "area":
      return areaReminderText(data, creatureName(names, data));
    case "encounter":
      return data.action === "start" ? "Combat starts." : "Combat ends.";
    case "handout": {
      const handout = ownEntry(names.handouts, data.handoutId);
      return handout ? `The DM shows a handout: ${handout.title}.` : "The DM shows a handout.";
    }
    case "member": {
      const who = personName(names.members, data.memberId);
      switch (data.action) {
        case "join":
          return `${who} joins the room.`;
        case "kick":
          return `${who} was signed out by the DM.`;
        case "dm":
          return `${who} is now a DM.`;
        case "undm":
          return `${who} is no longer a DM.`;
        case "remove":
          return `${who} was removed from the room.`;
      }
      return `${who} changed.`;
    }
    case "saveEnds":
      // Only the DM's log holds it (docs/design/design-v1-roll-options.md 6.1).
      return `${creatureName(names, data)} ended its turn ${effectName(data.key)}: a DC ${data.dc} ${ABILITY_NAMES[data.ability]} save ends it.`;
    case "teleport":
      // Only the DM's log holds it (docs/design/design-v1-maps-vision.md 4.1). A stop the player could not see names no kind
      // (docs/design/design-v1-map-discovery.md 6).
      if (data.past === "unknown") return `${creatureName(names, data)} teleported past something they could not see.`;
      return `${creatureName(names, data)} teleported past a ${data.past}.`;
    case "roll":
      return rollText(data, creatureName(names, data), dm);
    case "companion": {
      // Only the DM's log holds it (docs/design/design-v1-combat-flow.md 3.6.3). The name is the companion's when it came.
      const character = ownEntry(names.characters, data.characterId)?.name ?? "their character";
      return `${personName(names.members, data.memberId)} added ${data.name} beside ${character}.`;
    }
    case "characterDeleted":
      // Only the DM's log holds it. The character is gone, so the line keeps its name.
      return `${personName(names.members, data.memberId)} deleted ${data.name}${deletedWith(data)}.`;
    case "dice":
      return diceLineText(data, names);
    case "cast":
      return castText(data, creatureName(names, data));
    case "use":
      return useText(data, creatureName(names, data));
    case "clock":
      return clockText(data);
    case "trap": {
      // The DM's trap log (docs/design/design-v1-traps.md 6.3): the name the trap had when it went off.
      const who = creatureList(names, data.by, data.more);
      const went = data.how === "hand" ? `The DM set off ${data.name}` : `${data.name} went off`;
      return who ? `${went}: ${who}.` : `${went}.`;
    }
    case "trapSeen": {
      const who = creatureList(names, data.by, data.more);
      return who ? `${who}: ${data.message}` : data.message;
    }
    case "trapNotice": {
      // "Thorn's Passive Perception (16) would notice the pressure plate of Poisoned Darts (DC 15)."
      const trap = ownEntry(names.traps, data.trapId);
      const what = trap?.rig?.find.find((c) => c.skill === "perception" && c.dc === data.dc)?.what;
      const it = trap ? (what ? `${what} of ${trap.name}` : trap.name) : "a trap";
      return `${possessive(creatureName(names, { tokenId: data.tokenId }))} Passive Perception (${data.passive}) would notice ${it} (DC ${data.dc}).`;
    }
  }
}

/**
 * A character's spell slot, Pact Magic slot or Hit Point Die line
 * (docs/design/design-v1-slots.md 7), which only the DM and the character's
 * owners read: "Bree used a level 3 spell slot (2 of 3 left).", "Bree: a
 * level 3 spell slot is back (3 of 3).", "Thorn spent a d10 Hit Point Die
 * (2 of 5 left)."
 */
function slotText(data: Extract<LogEvent, { type: "use" }>, who: string): string {
  const thing = data.what === "slot" ? `a level ${data.level ?? 1} spell slot` : data.what === "pact" ? "a Pact Magic slot" : `a d${data.die ?? 8} Hit Point Die`;
  const known = data.left !== undefined && data.max !== undefined;
  if (data.back) return `${who}: ${thing} is back${known ? ` (${data.left} of ${data.max})` : ""}.`;
  const after = known ? ` (${data.left} of ${data.max} left)` : "";
  return data.what === "hitDie" ? `${who} spent ${thing}${after}.` : `${who} used ${thing}${after}.`;
}

/**
 * A creature's use of a limited ability, or one it regains
 * (docs/design/design-v1-combat-controls.md 8), with the counts the reader's line
 * kept: "Adult Red Dragon used Fiery Rays (Legendary Action, 2 of 3 left)."
 * for the DM and its owners, "Adult Red Dragon used Fiery Rays, a Legendary
 * Action." for other players, and "Young Red Dragon: Fire Breath is ready
 * again." for a recharge, and "Adult Red Dragon regains a Legendary Resistance
 * (2 of 3 left)." for a use restored.
 */
export function useText(data: Extract<LogEvent, { type: "use" }>, who: string): string {
  const counts = data.left !== undefined && data.max !== undefined ? `${data.left} of ${data.max} left` : undefined;
  const after = counts ? ` (${counts})` : "";
  const several = data.cost !== undefined && data.cost > 1;
  if (data.what === "slot" || data.what === "pact" || data.what === "hitDie") return slotText(data, who);
  if (data.back) {
    switch (data.what) {
      case "legendary":
        return `${who} regains ${data.name ?? (several ? `${data.cost} Legendary Actions` : "a Legendary Action")}${after}.`;
      case "resist":
        return `${who} regains a Legendary Resistance${after}.`;
      case "ability":
        return counts ? `${who} regains a use of ${data.name ?? "an ability"}${after}.` : `${who}: ${data.name ?? "an ability"} is ready again.`;
      case "resource":
        return `${who} regains ${data.cost !== undefined ? `${data.cost} of ${data.name ?? "a class resource"}` : `a use of ${data.name ?? "a class resource"}`}${after}.`;
    }
  }
  switch (data.what) {
    case "legendary":
      // The game term in capitals (D-261026-6). A line is worded from its stored event each time it is read, so older lines read so too.
      if (!counts) return data.name ? `${who} used ${data.name}, a Legendary Action.` : `${who} used a Legendary Action.`;
      if (data.name) return `${who} used ${data.name} (${several ? `${data.cost} actions` : "Legendary Action"}, ${counts}).`;
      return `${who} used ${several ? `${data.cost} Legendary Actions` : "a Legendary Action"}${after}.`;
    case "resist":
      return `${who} used Legendary Resistance${after}.`;
    case "ability":
      return `${who} used ${data.name ?? "an ability"}${after}.`;
    case "resource":
      return `${who} used ${data.cost !== undefined ? `${data.cost} of ` : ""}${data.name ?? "a class resource"}${after}.`;
  }
}

/**
 * Creatures as a trap line names them: "Thorn", "Thorn and Bree", "Thorn,
 * Bree and 2 more". Empty for none. A character the copy holds by two
 * tokens is one creature, named once, as a trap card names it (LP53).
 */
function creatureList(names: LogNames, ids: readonly string[], more = 0): string {
  const seen = new Set<string>();
  const once = ids.filter((id) => {
    const holder = creatureSeen(names.tokens, { tokenId: id });
    if (seen.has(holder)) return false;
    seen.add(holder);
    return true;
  });
  const parts = once.map((id) => creatureName(names, { tokenId: id }));
  if (more > 0) parts.push(`${more} more`);
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

function possessive(name: string): string {
  return name.endsWith("s") ? `${name}'` : `${name}'s`;
}

/** A player's ask for saves and its end (docs/design/design-v1-player-save-spell.md 5.2): "Thorn asks for saves: Fireball, level 4." */
export function castText(data: { spell: string; slot?: number; end?: "done" | "dismissed" | "withdrawn" }, who: string): string {
  const inside = who === A_CREATURE ? "a creature" : who;
  switch (data.end) {
    case "done":
      return `The DM resolved ${inside}'s ${data.spell}.`;
    case "dismissed":
      return `The DM set ${inside}'s ${data.spell} aside.`;
    case "withdrawn":
      return `${who}'s ask for saves against ${data.spell} was withdrawn.`;
    default:
      return `${who} asks for saves: ${data.spell}${data.slot !== undefined ? `, level ${data.slot}` : ""}.`;
  }
}

/** ", with 2 tokens, 1 companion and its place in the fight", or nothing when the character had none of them. */
function deletedWith(data: { tokens: number; companions: number; rows: number }): string {
  const parts: string[] = [];
  if (data.tokens > 0) parts.push(data.tokens === 1 ? "1 token" : `${data.tokens} tokens`);
  if (data.companions > 0) parts.push(data.companions === 1 ? "1 companion" : `${data.companions} companions`);
  if (data.rows > 0) parts.push(data.rows === 1 ? "its place in the fight" : `its ${data.rows} places in the fight`);
  if (parts.length === 0) return "";
  const list = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;
  return `, with ${list}`;
}

/** Members the viewer may whisper to, as the composer's choices. */
export type ChatTarget = { kind: "all" } | { kind: "dm" } | { kind: "member"; memberId: string };

export function targetKey(target: ChatTarget): string {
  return target.kind === "member" ? `m:${target.memberId}` : target.kind;
}

/**
 * The composer's "To" choices (design 8.1, features 16): everyone, the DM,
 * or one player. "The DM" is every DM member at once, so a whisper reaches
 * a co-DM too. A DM whispering to the DM role is offered only when another
 * DM exists. Nobody whispers to themselves.
 */
export function chatTargets(members: Record<string, Member | undefined>, me: string): { target: ChatTarget; label: string }[] {
  const list = Object.values(members).filter((m): m is Member => m !== undefined);
  const out: { target: ChatTarget; label: string }[] = [{ target: { kind: "all" }, label: "Everyone" }];
  if (list.some((m) => m.kind === "dm" && m.id !== me)) out.push({ target: { kind: "dm" }, label: "The DM (whisper)" });
  // Two of one name stand in the order their numbers have (personName).
  const players = list.filter((m) => m.kind === "player" && m.id !== me).sort((a, b) => a.name.localeCompare(b.name) || compareText(a.id, b.id));
  for (const p of players) out.push({ target: { kind: "member", memberId: p.id }, label: `${personName(members, p.id)} (whisper)` });
  return out;
}

/**
 * The composer's recipient, from the key the person picked. A whisper's
 * recipient can leave the list while a draft waits (the only other DM is
 * demoted, or a player is removed). Falling back to Everyone would send
 * words meant for one person to the whole table, so the pick stays, marked
 * gone, and the composer waits for a new one.
 */
export function composerTarget(
  targets: readonly { target: ChatTarget; label: string }[],
  key: string,
  members: Record<string, Member | undefined>,
): { gone: false; target: ChatTarget; label: string } | { gone: true; label: string } {
  const found = targets.find((t) => targetKey(t.target) === key);
  if (found) return { gone: false, ...found };
  if (key.startsWith("m:")) {
    const id = key.slice(2);
    return { gone: true, label: ownEntry(members, id) ? `${personName(members, id)} (not available)` : "A player who left" };
  }
  return { gone: true, label: "The DM (nobody else is DM now)" };
}

/** The op a message becomes: a chat for everyone, or a whisper to its recipients. Null when nobody is left to receive it. */
export function messageOp(
  target: ChatTarget,
  text: string,
  members: Record<string, Member | undefined>,
  me: string,
): { t: "log.chat"; text: string } | { t: "log.whisper"; to: string[]; text: string } | null {
  if (target.kind === "all") return { t: "log.chat", text };
  if (target.kind === "dm") {
    const to = Object.values(members)
      .filter((m): m is Member => m !== undefined && m.kind === "dm" && m.id !== me)
      .map((m) => m.id);
    return to.length > 0 ? { t: "log.whisper", to, text } : null;
  }
  if (target.memberId === me || !ownEntry(members, target.memberId)) return null;
  return { t: "log.whisper", to: [target.memberId], text };
}

/**
 * The line above a whisper: where it went, from this viewer's side. The
 * sender's name is on the message itself. The server sends a whisper only
 * to its sender and recipients (design 7.3), so the viewer is one of them.
 * "The DM" is every DM there is now but the sender, as the composer's choice
 * is. A whisper to one of two, or to one who has since stopped being a DM,
 * names who got it, so nobody takes the other for a reader of it.
 */
export function whisperHeading(entry: Pick<LogEntry, "from" | "to">, members: Record<string, Member | undefined>, me: string): string {
  const to = entry.to ?? [];
  const dms = Object.values(members).filter((m) => m?.kind === "dm" && m.id !== entry.from);
  if (to.length > 0 && to.every((id) => ownEntry(members, id)?.kind === "dm") && dms.every((m) => to.includes(m!.id))) return "Whisper to the DM";
  const names = to.map((id) => (id === me ? "you" : personName(members, id)));
  // "you" first reads naturally: "to you and Thorn".
  names.sort((a, b) => (a === "you" ? -1 : b === "you" ? 1 : 0));
  if (names.length <= 2) return `Whisper to ${names.join(" and ")}`;
  return `Whisper to ${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Older pages from the archive joined to the live log, oldest first. The
 * live tail wins where both hold an entry, because it is the current
 * projection, and an entry never appears twice.
 */
export function mergeLog(older: readonly LogEntry[], live: readonly LogEntry[]): LogEntry[] {
  const liveIds = new Set(live.map((e) => e.id));
  const kept = older.filter((e) => !liveIds.has(e.id));
  return [...kept, ...live].sort((a, b) => compareLogIds(a.id, b.id));
}

/**
 * The lines an update took off the front of the room log, out of those a
 * panel showed (`shown`, the trap logs' lines among them): every one older
 * than the room log's oldest now, so they stay beside the older pages and no
 * gap opens between the archive and the live log.
 */
export function trimmedOff(shown: readonly LogEntry[], mainLog: readonly LogEntry[]): LogEntry[] {
  const oldest = mainLog[0]?.id;
  return shown.filter((e) => oldest === undefined || compareLogIds(e.id, oldest) < 0);
}
