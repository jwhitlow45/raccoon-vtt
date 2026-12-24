import { acceptsRollMode, type RollModeOverride } from "./rollMode.ts";
import { askedCritical } from "#shared/dice/crit.ts";
import { applyMode, diceCount, FORMULA_ERRORS, formatFormula, formulaRange, parseFormula, parseRollText, scan, splitRollText, type AdvantageMode, type Formula } from "#shared/dice/formula.ts";
import { hitOf, naturalOf } from "#shared/dice/roll.ts";
import { creatureName, critSumText, labelText, oneDamage, type LogNames } from "#shared/logText.ts";
import type { DiceResult, DiceRoll, LogEntry, LogEvent } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import type { DiceRollInput } from "#shared/protocol.ts";
import { DAMAGE_TYPES, damageTypeName, type DamageType } from "#shared/rules/damage.ts";
import { parseParts } from "#shared/rules/typedDamage.ts";
import { cutText } from "#shared/storable.ts";
import { DAMAGE_WORD } from "./options.ts";
import type { PanelRoll } from "./useDicePanel.ts";

/**
 * What the Dice panel reads from the log (docs/design/design-v1-dice.md 8.3 and
 * 8.6), kept free of React so it is tested under plain Node: the rows of
 * Recent rolls, a tag's lines, the field's reading and this device's
 * history of formulas.
 */

export type DiceLine = Extract<LogEvent, { type: "dice" }>;

/** "Natural 20", "Critical Hit", "Hit", "Miss", "Pass" or "Fail": what a roll's d20 or its DC or AC says. */
export function rollVerdict(roll: DiceRoll, row: { dc?: number; ac?: number }): string | null {
  if (row.ac !== undefined) {
    const hit = hitOf(roll, row.ac);
    return hit === "critical" ? "Critical Hit" : hit === "hit" ? "Hit" : "Miss";
  }
  const natural = naturalOf(roll);
  const verdict = row.dc !== undefined ? (roll.fails || roll.total < row.dc ? "Fail" : "Pass") : null;
  const nat = natural === 20 ? "Natural 20" : natural === 1 ? "Natural 1" : null;
  return [nat, verdict].filter(Boolean).join(", ") || null;
}
export type AnswerLine = Extract<LogEvent, { type: "roll" }>;

export type RecentRow =
  /** Lines of one roller and one batch, as one row for every viewer. */
  | { kind: "dice"; key: string; by: string; to: "all" | "dm"; rolls: DiceRoll[]; dc?: number; ac?: number; at: string; ids: string[] }
  /** Someone else's secret rolls in a row, by one member, read as "rolled 3 times in secret". */
  | { kind: "bare"; key: string; by: string; count: number; at: string; ids: string[] }
  /** A request's answer the server rolled. */
  | { kind: "answer"; key: string; line: AnswerLine; at: string; ids: string[] };

function diceOf(entry: LogEntry): DiceLine | null {
  return entry.kind === "event" && entry.data?.type === "dice" ? entry.data : null;
}

/**
 * Every dice line and every rolled answer in the viewer's log, newest
 * first. Lines with one roller and one batch become one row whatever lies
 * between them, so a group rolled in batches reads as one roll. One
 * member's bare lines next to each other become one row.
 *
 * `held` names the tag whose dice are in the air: its lines stay out until
 * they land, so the new row never shows before the dice do
 * (docs/design/design-v1-roll-animation.md 3.4).
 */
export function recentRolls(log: readonly LogEntry[], held: string | null = null): RecentRow[] {
  const rows: RecentRow[] = [];
  const byBatch = new Map<string, Extract<RecentRow, { kind: "dice" }>>();
  for (let i = log.length - 1; i >= 0; i--) {
    const entry = log[i]!;
    const data = entry.data;
    if (entry.kind !== "event" || !data) continue;
    if (held !== null && (data.type === "dice" || data.type === "roll") && data.tag === held) continue;
    if (data.type === "roll") {
      if (data.dice) rows.push({ kind: "answer", key: entry.id, line: data, at: entry.at, ids: [entry.id] });
      continue;
    }
    if (data.type !== "dice") continue;
    if (data.rolls.length === 0) {
      const last = rows.at(-1);
      if (last?.kind === "bare" && last.by === data.by) {
        last.count++;
        last.ids.push(entry.id);
      } else rows.push({ kind: "bare", key: entry.id, by: data.by, count: 1, at: entry.at, ids: [entry.id] });
      continue;
    }
    const group = data.batch === undefined ? undefined : byBatch.get(`${data.by}|${data.batch}`);
    if (group) {
      // Read newest first, so an older batch's rolls go in front.
      group.rolls.unshift(...data.rolls);
      group.ids.push(entry.id);
      continue;
    }
    const row: Extract<RecentRow, { kind: "dice" }> = { kind: "dice", key: entry.id, by: data.by, to: data.to, rolls: [...data.rolls], at: entry.at, ids: [entry.id] };
    if (data.dc !== undefined) row.dc = data.dc;
    if (data.ac !== undefined) row.ac = data.ac;
    if (data.batch !== undefined) byBatch.set(`${data.by}|${data.batch}`, row);
    rows.push(row);
  }
  return rows;
}

/** One member's consecutive bare lines as one row, the rule recentRolls applies, for a list built another way. */
export function collapseBare(rows: readonly RecentRow[]): RecentRow[] {
  const out: RecentRow[] = [];
  for (const row of rows) {
    const last = out.at(-1);
    if (row.kind === "bare" && last?.kind === "bare" && last.by === row.by) {
      out[out.length - 1] = { ...last, count: last.count + row.count, ids: [...last.ids, ...row.ids] };
    } else out.push(row);
  }
  return out;
}

/**
 * Every line of one tag in the viewer's log, oldest first: a group's
 * batches, or a request's answer. Only the roller's own dice lines carry
 * the tag, so this finds only what this member rolled (doc 3 reads a
 * group's results with it). With `part`, only that batch's own line: a
 * line of the tag says nothing of another part's outcome.
 */
export function findRolls(log: readonly LogEntry[], tag: string, part?: number): LogEntry[] {
  return log.filter((e) => {
    const data = e.data;
    if (e.kind !== "event" || (data?.type !== "dice" && data?.type !== "roll") || data.tag !== tag) return false;
    return part === undefined || (data.type === "dice" ? (data.part ?? 0) : 0) === part;
  });
}

/** Every roll the lines of a tag hold, in order. */
export function rollsOf(lines: readonly LogEntry[]): DiceRoll[] {
  return lines.flatMap((e) => (e.data?.type === "dice" ? e.data.rolls : e.data?.type === "roll" && e.data.dice ? [e.data.dice] : []));
}

export type HeaderRoll = { total: number; label: string | undefined; sums: string | null; dice: DiceRoll[]; more: number };

/**
 * What the header line leads with (docs/design/design-v1-dice-ui.md 4.1). One
 * damage tap of several types reads as its sum under their shared label,
 * with every part's dice and crit sums, as its toast and the HP entry's
 * chip read it: the line is the panel's one result, so one type's total
 * must never stand for the whole hit. Any other line leads with its first
 * roll and counts the rest as "and 2 more".
 */
export function headerRoll(rolls: readonly DiceRoll[]): HeaderRoll | null {
  const first = rolls[0];
  if (!first) return null;
  const damage = oneDamage(rolls);
  const parts = damage ? rolls : [first];
  const sums = parts.flatMap((r) => critSumText(r) ?? []);
  return {
    total: damage ? damage.total : first.total,
    label: damage ? damage.head : first.label,
    sums: sums.length > 0 ? sums.join(", ") : null,
    dice: [...parts],
    more: rolls.length - parts.length,
  };
}

/**
 * An answer's verdict on the header line: its natural 20 or 1, then the
 * pass or fail its viewer reads, which the projection leaves out when the
 * DM hides it. A dice line's comes from its DC or AC instead (rollVerdict).
 */
export function answerVerdict(roll: Pick<DiceResult, "formula" | "faces">, result: "pass" | "fail" | undefined): string | null {
  const natural = naturalOf(roll);
  const nat = natural === 20 ? "Natural 20" : natural === 1 ? "Natural 1" : null;
  const verdict = result === "pass" ? "Pass" : result === "fail" ? "Fail" : null;
  return [nat, verdict].filter(Boolean).join(", ") || null;
}

/**
 * The reading under the field (8.2): "2d6+3, fire: 5 to 15", with the typed
 * mode, or the refusal's words. Several damage types read as the HP entry
 * writes them, "2d6 Fire + 1d8 Cold: 3 to 20". Null for an empty field.
 * `range` is the text's end, ": 5 to 15", which the one line under the
 * field keeps whole when a long formula or label has to be cut.
 */
export function readingOf(text: string): { ok: true; text: string; range: string } | { ok: false; error: string } | null {
  if (text.trim() === "") return null;
  const read = typedRolls(text);
  if (!read.ok) return read;
  const sources = read.rolls.flatMap((r) => r.sources ?? []);
  const adv = sources.some((s) => s.kind === "adv");
  const dis = sources.some((s) => s.kind === "dis");
  const mode: AdvantageMode | undefined = adv && !dis ? "adv" : dis && !adv ? "dis" : undefined;
  const shown: string[] = [];
  let [min, max] = [0, 0];
  for (const roll of read.rolls) {
    const parsed = parseFormula(roll.formula);
    const applied = parsed.ok && mode ? applyMode(parsed.formula, mode) : parsed;
    if (!applied.ok) return { ok: false, error: applied.error };
    const lies = formulaRange(applied.formula);
    min += lies.min;
    max += lies.max;
    shown.push(`${formatFormula(applied.formula, mode)}${read.rolls.length > 1 && roll.type ? ` ${damageTypeName(roll.type)}` : ""}`);
  }
  const label = read.rolls.length === 1 && read.rolls[0]!.label !== undefined ? `, ${read.rolls[0]!.label}` : "";
  const range = `: ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}`;
  return { ok: true, text: `${shown.join(" + ")}${label}${range}`, range };
}

/** The damage type a word names after an amount in the HP entry, by the entry's own reading (parseParts), or undefined. */
function typeWord(word: string): DamageType | undefined {
  const read = parseParts(`1 ${word}`);
  return read.ok ? read.parts[0]?.type : undefined;
}

/**
 * The damage type the words after a typed formula name: "slashing damage",
 * or "fire" alone. It has to stand last or right before "damage", since a
 * name can hold one too ("Cold Iron Dagger damage"). Words that name two
 * types give none.
 */
function wordsType(label: string): DamageType | undefined {
  const words = label.match(/[\p{L}-]+/gu) ?? [];
  const named = words.map(typeWord);
  const at = named.findIndex((type, i) => type !== undefined && (i === words.length - 1 || DAMAGE_WORD.test(words[i + 1]!)));
  const type = named[at];
  return named.every((other) => other === undefined || other === type) ? type : undefined;
}

/** What the Dice field's text rolls: one roll, or one for each damage type it names, as a block's Damage sends them (damageRolls). */
export type TypedRolls = { ok: true; rolls: PanelRoll[] } | { ok: false; error: string };

/** A type with its "damage", at the start of the words left to read. */
const TYPE_AHEAD = new RegExp(`^(${DAMAGE_TYPES.join("|")})\\b(?:\\s+(?:damage|dmg)\\b)?`, "i");
/** After a type, a number that is added or has a type of its own: "fire + 3", "fire and 5 cold". "fire 3 targets" is neither. */
const AMOUNT_AHEAD = new RegExp(`^\\s*[+\\-\\u2212]\\s*\\d|^(?:[\\s,;&]|and\\b|plus\\b)*\\d+\\s+(?:${DAMAGE_TYPES.join("|")})\\b`, "i");
/** What may stand between two parts: "+", a comma, "and", or a space before dice. */
const JOIN_AHEAD = /^(?:[\s,;&]|and\b|plus\b)*([+\-\u2212]?)\s*(?=\d|d\d|d%)/i;
const DICE_AMONG = /(?:^|[^\p{L}\p{N}])\d*d(?:\d+|%)/iu;

/**
 * Whether words hold something that was meant to be rolled: dice, or a
 * number added. What stands in parentheses is a remark, a dash may join
 * words ("Stealth - 2 goblins"), and a tight "+1" to "+3" after a name is a
 * magic item's ("Longsword +1").
 */
function holdsMore(words: string): boolean {
  const said = words.replace(/\([^)]*\)/g, " ");
  const type = TYPE_AHEAD.exec(said);
  if (DICE_AMONG.test(said) || /\s[-\u2212]\s*\d+$/.test(said) || (type && AMOUNT_AHEAD.test(said.slice(type[0].length)))) return true;
  return [...said.matchAll(/\+(\s*)(\d+)/g)].some(([, space, n]) => space !== "" || Number(n) > 3);
}

/**
 * Dice and types that go on past the first formula: "2d6 fire + 1d8 cold".
 * A part with no type of its own goes with the one before it, so "2d6 fire
 * + 3" is 2d6+3 fire. All of it is read or none is rolled: the rest once
 * stood in the label, and the roll was short by it without a word. A d20 is
 * a test and no part of a damage.
 */
function severalRolls(first: Formula, words: string): TypedRolls {
  // Cut to the one line under the field, which is 34 letters long on the narrowest phone.
  const unread = (from: string): TypedRolls => ({ ok: false, error: `Not understood: ${from.trim().length > 18 ? `${cutText(from.trim(), 17)}…` : from.trim()}` });
  const parts: { terms: Formula; type?: DamageType; said?: string }[] = [{ terms: first }];
  // The scan takes a comma glued to a number for a typo.
  let rest = words.replace(/(?<=\d)[,;&]/g, " $&");
  for (;;) {
    const part = parts.at(-1)!;
    const type = TYPE_AHEAD.exec(rest);
    if (type) {
      if (part.terms[0]!.sign === -1) return unread(rest);
      part.type = type[1]!.toLowerCase() as DamageType;
      part.said = type[0];
      rest = rest.slice(type[0].length);
    }
    if (rest.trim() === "") break;
    const join = JOIN_AHEAD.exec(rest);
    const read = join ? scan(rest.slice(join[0].length)) : null;
    if (!join || !read || read.error || read.terms.length === 0) return unread(rest);
    const [head, ...more] = read.terms;
    parts.push({ terms: join[1] === "" || join[1] === "+" ? read.terms : [{ ...head!, sign: head!.sign === 1 ? -1 : 1 }, ...more] });
    rest = read.rest.trimStart();
  }
  if (parts.some((part) => acceptsRollMode(formatFormula(part.terms)))) return unread(words);
  const byType = new Map<DamageType, Formula>();
  let type = parts.find((part) => part.type)?.type;
  if (!type) return unread(words);
  for (const part of parts) {
    type = part.type ?? type;
    byType.set(type, [...(byType.get(type) ?? []), ...part.terms]);
  }
  const names = [...byType.keys()].map(damageTypeName);
  const all = `${names.slice(0, -1).join(", ")} and ${names.at(-1)!} damage`;
  const head = names.some((name) => `${all}, ${name}`.length > LIMITS.diceLabelChars) ? "Damage" : all;
  const rolls: PanelRoll[] = [];
  for (const [of, terms] of byType) {
    const formula = parseFormula(formatFormula(terms));
    if (!formula.ok) return { ok: false, error: diceCount(terms) === 0 ? `Needs dice: ${formatFormula(terms)} ${damageTypeName(of)}` : formula.error };
    const label = byType.size === 1 ? parts.find((part) => part.said)!.said! : `${head}, ${damageTypeName(of)}`;
    rolls.push({ formula: formatFormula(formula.formula), label, type: of, sources: [] });
  }
  return { ok: true, rolls };
}

/**
 * The rolls a typed text sends. Its words are the only ones a damage type
 * is ever read from, here and once, and the roll carries it from then on, so
 * a creature's defenses count as for "10 slashing" in the HP entry. An
 * attack's or a sheet's roll is named by whoever wrote it, and "Sphere of
 * Force damage" says nothing of its type.
 */
export function typedRolls(text: string): TypedRolls {
  const read = splitRollText(text);
  if (!read.ok) return read;
  if (holdsMore(read.words)) {
    const several = severalRolls(read.formula, read.words);
    return several.ok && read.sources.length > 0 ? { ok: false, error: FORMULA_ERRORS.mode } : several;
  }
  const parsed = parseRollText(text);
  if (!parsed.ok) return parsed;
  const roll: PanelRoll = { formula: formatFormula(parsed.formula), sources: parsed.sources };
  if (parsed.label === undefined) return { ok: true, rolls: [roll] };
  roll.label = parsed.label;
  // "1d20+5 save vs fire" is no damage, and a roll with a type takes no Advantage when it is repeated (modeRepeat).
  const type = acceptsRollMode(roll.formula) && !DAMAGE_WORD.test(parsed.label) ? undefined : wordsType(parsed.label);
  if (type) roll.type = type;
  return { ok: true, rolls: [roll] };
}

/**
 * A result's formula as it was asked, its mode's d20 written back as one:
 * "1d20+5" for "2d20kh1+5" with advantage, so Again sends the same roll
 * with the mode beside it. Null when its text no longer parses.
 */
export function askedFormula(result: Pick<DiceResult, "formula" | "mode">): string | null {
  const parsed = parseFormula(result.formula);
  if (!parsed.ok) return null;
  if (!result.mode) return formatFormula(parsed.formula);
  const text = formatFormula(parsed.formula, result.mode);
  return text.replace(/ with (Advantage|Disadvantage)$/, "");
}

/**
 * A roll as Again asks for it: its formula as asked, and a critical hit's
 * damage marked critical again, so the server rolls it by the room's rule
 * then (the critical hit rules addendum of docs/design/design-v1-dice.md).
 */
export function askedRoll(result: Pick<DiceResult, "formula" | "mode" | "crit">): { formula: string; critical?: true } | null {
  const critical = askedCritical(result);
  if (critical) return { formula: formatFormula(critical), critical: true };
  const formula = askedFormula(result);
  return formula === null ? null : { formula };
}

/**
 * A roll as Again sends it: its formula as asked, with the mode beside it,
 * its label, creature and range. A critical hit's damage goes as asked and
 * marked critical again, so it rolls by the room's rule then. A creature's
 * initiative goes marked as initiative again, so the server keeps it from
 * players while the order setting keeps the creature's place from them then
 * (docs/design/design-v1-combat-flow.md 11.3). A line from before the mark was kept
 * says so by its `hidden`, which only an initiative roll carries. A
 * creature's save goes as that save again, so the server records the
 * condition that fails it then, as the first roll did.
 */
export function againInput(roll: DiceRoll): DiceRollInput | null {
  // A Hit Point Die is spent by its roll, so a free roll again would spend nothing (docs/design/design-v1-slots.md 7).
  if (roll.hitDie !== undefined) return null;
  const asked = askedRoll(roll);
  if (asked === null) return null;
  const input: DiceRollInput = { ...asked };
  if (roll.mode) input.mode = roll.mode;
  if (roll.cancelled) input.cancelled = true;
  if (roll.label !== undefined) input.label = roll.label;
  if (roll.tokenId !== undefined) input.creature = { tokenId: roll.tokenId };
  else if (roll.characterId !== undefined) input.creature = { characterId: roll.characterId };
  if (roll.type !== undefined) input.type = roll.type;
  if (roll.critOn !== undefined) input.critOn = roll.critOn;
  if ((roll.initiative || roll.hidden) && input.creature) input.initiative = true;
  if (roll.save !== undefined && input.creature) input.save = roll.save;
  return input;
}

/**
 * The Roll again buttons of one roller's rows, by row key. `action` is the
 * row's whole repeat, every roll as Again sends it and who sees it, so rows
 * that repeat the same thing share it and may share a name. Rows that repeat
 * different things never share a name: a name holds each roll's formula,
 * label and mode and says a secret row is secret, and only where that reads
 * alike does it gain the creature, then the damage type or the critical
 * mark, then a number.
 */
export function againNames(rows: readonly RecentRow[], me: string, names: LogNames): Map<string, { action: string; name: string }> {
  const repeats = rows.flatMap((row) => {
    if (row.kind !== "dice" || row.by !== me) return [];
    const inputs = row.rolls.map(againInput);
    return inputs.every((i): i is DiceRollInput => i !== null) ? [{ row, inputs, action: JSON.stringify([row.to, inputs]) }] : [];
  });
  type Repeat = (typeof repeats)[number];
  const words = (repeat: Repeat, detail: number) => {
    const rolls = repeat.row.rolls.map((roll, i) => {
      const input = repeat.inputs[i]!;
      const creature = detail > 0 && (roll.tokenId !== undefined || roll.characterId !== undefined) ? creatureName(names, roll) : undefined;
      const mode = input.mode === "adv" ? "with Advantage" : input.mode === "dis" ? "with Disadvantage" : undefined;
      const extra = detail > 1 ? [input.type, input.critical ? "critical" : undefined] : [];
      return [input.formula, creature, input.label === undefined ? undefined : labelText(input.label), ...extra, mode].filter(Boolean).join(" ");
    });
    return `Roll again: ${rolls.join(" and ")}${repeat.row.to === "dm" ? " in secret" : ""}`;
  };
  const chosen = new Map(repeats.map((r) => [r.action, words(r, 0)]));
  const byAction = new Map(repeats.map((r) => [r.action, r]));
  const alike = () => {
    const actions = new Map<string, string[]>();
    for (const [action, name] of chosen) actions.set(name, [...(actions.get(name) ?? []), action]);
    return [...actions.values()].filter((group) => group.length > 1);
  };
  for (const detail of [1, 2]) {
    for (const action of alike().flat()) chosen.set(action, words(byAction.get(action)!, detail));
  }
  // Newest first, so the newest of rows still alike keeps the plain name.
  for (const group of alike()) group.slice(1).forEach((action, i) => chosen.set(action, `${chosen.get(action)}, ${i + 2}`));
  return new Map(repeats.map((r) => [r.row.key, { action: `roll-again:${r.action}`, name: chosen.get(r.action)! }]));
}

/** Every member must accept the chosen mode. Repeats rebuild no current creature sources. */
export function modeRepeat(rolls: readonly DiceRoll[], override: RollModeOverride, to: "all" | "dm"): DiceRollInput[] | null {
  if (override === "secret" || rolls.length === 0 || rolls.some((roll) => roll.type !== undefined || roll.crit !== undefined)) return null;
  const inputs = rolls.map(againInput);
  if (inputs.some((input) => input === null || !acceptsRollMode(input.formula))) return null;
  return (inputs as DiceRollInput[]).map(({ mode: _mode, cancelled: _cancelled, label, ...rest }) => ({
    ...rest,
    ...(label !== undefined || to === "all" ? { label: to === "all" ? "Repeated roll" : label } : {}),
    ...(override === "adv" || override === "dis" ? { mode: override } : {}),
  }));
}

// ------------------------------------------------------------ history

/** Texts this device rolled from the field, per room, newest first (8.6). */
export const HISTORY_SIZE = 20;

function historyKey(roomId: string): string {
  return `rvtt.diceHistory.${roomId}`;
}

export function readHistory(roomId: string): string[] {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(historyKey(roomId));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === "string").slice(0, HISTORY_SIZE) : [];
  } catch {
    return [];
  }
}

/** The history with a text rolled now: first, once, and at most 20 kept. */
export function withHistory(history: readonly string[], text: string): string[] {
  const trimmed = text.trim();
  if (trimmed === "") return [...history];
  return [trimmed, ...history.filter((t) => t !== trimmed)].slice(0, HISTORY_SIZE);
}

export function writeHistory(roomId: string, history: readonly string[]): void {
  try {
    localStorage.setItem(historyKey(roomId), JSON.stringify(history.slice(0, HISTORY_SIZE)));
  } catch {
    // Storage blocked or full: the history lasts until the page closes.
  }
}

/**
 * Up and Down in the field (8.6): Up goes back through the history, newest
 * first, Down forward again, and past the newest back to what was being
 * typed. `at` is -1 while the field holds the typed draft.
 */
export function stepHistory(history: readonly string[], at: number, key: "up" | "down"): number {
  if (key === "up") return Math.min(history.length - 1, at + 1);
  return Math.max(-1, at - 1);
}
