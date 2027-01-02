import { acceptsRollMode, isTest, type RollModeOverride } from "./rollMode.ts";
import { askedCritical } from "#shared/dice/crit.ts";
import { advantageFields, applyMode, diceCount, FORMULA_ERRORS, formatFormula, formulaRange, parseFormula, scan, splitRollText, unclearModes, type AdvantageSource, type Formula } from "#shared/dice/formula.ts";
import { hitOf, naturalOf } from "#shared/dice/roll.ts";
import { creatureName, critSumText, labelText, oneDamage, type LogNames } from "#shared/logText.ts";
import { ABILITY_KEYS, type DiceResult, type DiceRoll, type LogEntry, type LogEvent } from "#shared/model.ts";
import { LIMITS } from "#shared/limits.ts";
import type { DiceRollInput } from "#shared/protocol.ts";
import { DAMAGE_TYPES, damageTypeName, type DamageType } from "#shared/rules/damage.ts";
import { ABILITY_NAMES, SKILLS } from "#shared/rules/skills.ts";
import { parseParts } from "#shared/rules/typedDamage.ts";
import { cutText } from "#shared/storable.ts";
import { writeKey } from "../../lib/deviceStorage.ts";
import { distance } from "../search/match.ts";
import { BRACKETS, corrected, termsOf } from "./amounts.ts";
import { keepWords, NUMBER_WORD } from "./keepWords.ts";
import { DAMAGE_WORD } from "./options.ts";
import { modesAhead, modesApart, modesSaid, signsRead, splitTyped } from "./modePlaces.ts";
import { AGAINST, DICE_AMONG, holdsThreat, spacedDice, TABLE_AHEAD } from "./spacedDice.ts";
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
  /** Lines of one roller and one batch, as one row for every viewer. Only the roller's own carry the roll's `tag`. */
  | { kind: "dice"; key: string; tag?: string; by: string; to: "all" | "dm"; rolls: DiceRoll[]; dc?: number; ac?: number; at: string; ids: string[] }
  /** Someone else's secret rolls in a row, by one member, read as "rolled 3 times in secret". */
  | { kind: "bare"; key: string; by: string; count: number; at: string; ids: string[] }
  /** A request's answer the server rolled. */
  | { kind: "answer"; key: string; line: AnswerLine; at: string; ids: string[] };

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
    if (data.tag !== undefined) row.tag = data.tag;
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
 * field keeps whole when a long formula or label has to be cut. `asks` is
 * the question the line starts with, which stands before Roll is pressed.
 * `pressed` are the lit Adv and Dis, which a roll that takes a mode adds to
 * its typed one as the roll itself does (useDicePanel.ts), so a typed "dis"
 * under a lit Adv reads as neither.
 */
export function readingOf(text: string, pressed: readonly AdvantageSource[] = []): { ok: true; text: string; range: string; asks?: string } | { ok: false; error: string; asks?: string } | null {
  if (text.trim() === "") return null;
  const read = typedRolls(text);
  if (!read.ok) return read;
  const shown: string[] = [];
  let [min, max] = [0, 0];
  for (const roll of read.rolls) {
    const parsed = parseFormula(roll.formula);
    const { mode } = advantageFields([...(roll.sources ?? []), ...(acceptsRollMode(roll.formula) ? pressed : [])]);
    const applied = parsed.ok && mode ? applyMode(parsed.formula, mode) : parsed;
    if (!applied.ok) return { ok: false, error: applied.error };
    const lies = formulaRange(applied.formula);
    min += lies.min;
    max += lies.max;
    shown.push(`${formatFormula(applied.formula, mode)}${read.rolls.length > 1 && roll.type ? ` ${damageTypeName(roll.type)}` : ""}`);
  }
  const label = read.rolls.length === 1 && read.rolls[0]!.label !== undefined ? `, ${read.rolls[0]!.label}` : "";
  const range = `: ${min.toLocaleString("en-US")} to ${max.toLocaleString("en-US")}`;
  return { ok: true, text: `${shown.join(" + ")}${label}${range}`, range, ...(read.asks ? { asks: read.asks } : {}) };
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

/**
 * What the Dice field's text rolls: one roll, or one for each damage type it
 * names, as a block's Damage sends them (damageRolls). `asks` is "Did you
 * mean fire?" for a name that looks like a slip of a type, or "Did you mean
 * lowest?" for a word that would change the dice, which rolls as typed all
 * the same. In a refusal it says that the error is that question.
 */
export type TypedRolls = { ok: true; rolls: PanelRoll[]; asks?: string } | { ok: false; error: string; asks?: string };

const TYPES = DAMAGE_TYPES.join("|");
/** Dice, with a number before them or not: "2d6", "d8", "3 + 1d6". */
const DICE_NEXT = "(?:\\d+\\s*[+\\-\\u2212]\\s*)*\\d*d(?:\\d|%)";
/** The start of a number, which "2nd" is not. */
const NUMBER_NEXT = "(?!\\d+(?:st|nd|rd|th)\\b)\\d";
/** What parts the rolls of a text. The "&" of "D&D" and "D&D5e" is a letter of its word. */
const COMMA = "(?:[,;]|(?!(?<=\\ba?d)&d)&)";
/** Everything a next part may follow with no operator. */
const APART = `(?:\\s|${COMMA}|and\\b|with\\b)`;
/** A type with its "damage", at the start of the words left to read. */
const TYPE_AHEAD = new RegExp(`^(${TYPES})\\b(?:\\s+(?:damage|dmg)\\b)?`, "i");
/** After a type, a number that is added or has a type of its own: "fire + 3", "fire, +3", "fire and 5 cold". "fire 3 targets" and "slashing, +1 longsword" are neither. */
const AMOUNT_AHEAD = new RegExp(
  [
    `^\\s*[+\\-\\u2212]\\s*${NUMBER_NEXT}`,
    `^${APART}+(?!\\+[1-3]\\s+(?!(?:and|plus|with|damage|dmg|${TYPES})\\b)\\p{L})[+\\-\\u2212]\\s*${NUMBER_NEXT}`,
    `^(?:${APART}|plus\\b)*\\d+\\s+(?:${TYPES})\\b`,
  ].join("|"),
  "iu",
);
/** The next part, right where the last one ends: an operator before dice or a number, or a comma, "and", "with" or a space before dice or a typed number. */
const JOIN_AHEAD = new RegExp(`^(${APART}*)(?:([+\\-\\u2212])\\s*(?:(?:an?|the|my)\\s+)?(?=${NUMBER_NEXT}|d\\d|d%)|(?:(?:an?|the|my)\\s+)?(?=${DICE_NEXT})|(?=\\d+\\s+(?:${TYPES})\\b))`, "i");
/** The next part after words, where a space joins nothing and a tight "+1" to "+3" is the name's. */
const JOIN_LATER = new RegExp(
  [
    `(?:\\s*(?:\\+|${COMMA})|\\s+(?:and|with)\\b|\\s+[-\\u2212])(?:\\s|\\+|${COMMA}|and\\b)*(?:(?:an?|the|my)\\s+)?(?=\\d*d(?:\\d|%))`,
    `(?:\\s*${COMMA}|\\s+(?:and|with)\\b)\\s*(?:(?:an?|the|my)\\s+)?(?=(?:[+\\-\\u2212]\\s*)?(?:${DICE_NEXT}|\\d+\\s+(?:${TYPES})\\b))`,
    `(?:\\s+(?:and|with)\\b)?\\s*\\+(?!\\s*\\d+(?:st|nd|rd|th)\\b)(?=\\s+\\d|[4-9]|\\d\\d)|(?<=\\))\\s*\\+(?=\\d)`,
    // "Stealth - 2 goblins" is two names.
    `(?:(?:\\s+(?:and|with)\\b)?\\s+|\\s*${COMMA}\\s*)[-\\u2212]\\s*(?=\\d+\\s*(?:$|[+,;&]|(?:and|with)\\b)|${DICE_NEXT})`,
  ].join("|"),
  "gi",
);
/** Right after a type, a tight "+1" to "+3" before a name: "slashing +1 longsword" may count it already. */
const MAGIC_AHEAD = new RegExp(`^${APART}*\\+[1-3]\\s+(?!(?:and|plus|with|${TYPES})\\b)\\p{L}`, "iu");
/** A number with a type of its own, joined on after words: "fire burn, 3 cold", "fire burn +3 cold". The one type after "Longsword +2 slashing" is the dice's. */
const AMOUNT_LATER = new RegExp(`(?:[,;&]|\\s[-\\u2212]|\\b(?:and|plus|with)\\b|\\b(?:${TYPES})\\b.*(?=\\+))\\s*(?:[+\\-\\u2212]\\s*)?\\d+\\s+(?:${TYPES})\\b`, "i");
const HEAL_WORDS = /\b(?:heal\w*|temp\w*|hp|hit points?)\b/i;
/** Right before dice that are added to the roll. */
const ADDED = /(?:[+\-\u2212,;&]|\b(?:and|plus|with))\s*(?:(?:a|an|the|my)\s+)?$/i;
/** Right before dice that are another choice than the ones rolled. */
const INSTEAD = /\b(?:or|instead of)\s+(?:(?:a|an|the)\s+)?$/i;
/** Right after dice that are a time: "poisoned for 1d4 rounds". */
const TIME_AHEAD = /^\s*(?:rounds?|turns?|minutes?|hours?|days?|weeks?)\b/i;
/** Before a type, a die that lacks its sides is still a die: "dQ cold", "d#+1 cold". */
const TYPE_NEXT = `(?:\\s*[+\\-\\u2212]\\s*\\d+)*\\s+(?:${TYPES})\\b`;
/** Dice but for a slip, as a whole word that no name is: "2dd8", "1dx", "3d", "ld8", and before a type "dQ cold", "sd8 cold". "DC15 cold" is a save. */
const SLIP = [
  `\\d[\\dlox?]*d+(?!ays?\\b)[\\p{L}\\d?]*`,
  `(?:an?\\s*|[liox?])?d+\\d`,
  `(?:(?:an?|the|my)\\s+)?(?:[\\dliox?]*d+(?:[lio]?[\\dx?#]|\\p{L})?|\\d*\\p{L}?d(?!c)\\p{L}?(?:\\d+|%))(?=${TYPE_NEXT})`,
].join("|");
/** After an operator, any word of letters and digits left once the dice are read could be a die with a slip: "sd8", "dq8", "DC15". "2nd" is a name. */
const MIXED = `(?:(?:an?|the|my)\\s+)?(?!\\d+(?:st|nd|rd|th)\\b)(?=[\\p{L}\\d?]*[\\d%])(?=[\\d?]*\\p{L})`;
/** After an operator, sides that are none are a slip too: "+ dQ", "- d". "DC", "do" and "Dr" are words, and the "D" of "D&D" or "D. Smith" is no die. */
const NO_SIDES = `[x?]*d+(?:[x?#]+|(?![aceijmoru])\\p{L})?(?![\\p{L}\\p{N}'\\u2019.]|\\s?&|[-/]\\p{L})`;
/** Joined to the roll and dice but for a slip. After a comma or "and" a name may follow, "History, D&D lore", so only what is no word counts there. */
const NEAR_DICE = new RegExp(`(?:\\+|(?<=^|[\\s,;&])[-\\u2212]|\\b(?:plus|minus)\\b)\\s*(?:${SLIP}|${MIXED}|${NO_SIDES})|(?:${COMMA}|\\b(?:and|with)\\b)\\s*(?:${SLIP})`, "iu");

/** Every dash that may be meant as a minus, a pasted one included: no formula reads "1d8 \u2013 2" as 1d8-2, and its 2 must not stay in the name unseen. */
const DASH = "[-\\u2212\\u2013\\u2014]";
/** Words that add or take away: "and add 3", "less 2". */
const SUM_WORD = "(?:plus|minus|add(?:s|ing)?|subtract(?:s|ing)?|less)";
/** An operator that still stands before a number, dice or another operator. "plus-size" holds none. */
const SIGN_LEFT = new RegExp(
  `(?:\\+|${DASH}|\\b${SUM_WORD}\\b(?!-\\p{L}))(?=\\s*(?:(?:(?:an?|the|my|another)\\s+)?(?:${NUMBER_NEXT}|d\\d|d%)|\\+|${DASH}|(?:plus|minus)\\b))|(?:\\+|(?<![\\p{L}\\p{N}])${DASH}|\\b${SUM_WORD}\\s)\\s*(?:(?:an?|the|my|another)\\s+)?${NUMBER_WORD}\\b`,
  "giu",
);
/** A magic item's tight "+1" to "+3", beside a word: "Longsword +1", "+1 longsword". After a number it is none, "DC 15+2", nor after a bare "and". */
const MAGIC = /(?<!\d\s*)\+[1-3]\b(?:(?<=(?<!\p{L})(?!(?:and|with)\b)\p{L}.*)|(?=\s+\p{L}))/giu;
/** Two numbers with a dash between them. The 1 of "Longsword +1 - 2 cover" starts none. */
const SPAN = new RegExp(`(?<!\\d|[+]|${DASH})(\\d+)(\\s*)${DASH}\\s*(\\d+)`, "g");
/** After a dash that joins words, "Stealth - 2 goblins", what the number counts. */
const COUNTED = new RegExp(`^(?:${DASH}|minus)\\s*(?:(?:an?|the|my)\\s+)?(?:\\d+[^\\s\\d+,;&]*|${NUMBER_WORD})\\s+(?!(?:and|or|but|then|with|plus|minus|dice|die|kept|dropped)\\b)\\p{L}`, "iu");

const SIGN_WORD = /\b(plus|minus)\s*(?=((?:(?:an?|the|my)\s+)?\d*d(?:\d|%))|\d)/gi;
const signOf = (word: string) => (word.toLowerCase() === "plus" ? "+ " : "- ");
const TERM = "(?:\\d*d(?:\\d+|%)(?:[kd][hl]\\d*)?|\\d+)";
/** "plus" or "minus" at the start of a formula or between its terms: "minus 2 + 1d8", "1d8+3 minus 2". */
const SIGN_WORD_IN_FORMULA = new RegExp(`^(\\s*(?:[+\\-\\u2212]\\s*)?(?:${TERM}(?:\\s*[+\\-\\u2212]\\s*${TERM})*\\s+)?)(plus|minus)\\s*(?=${TERM}(?![\\p{L}\\p{N}]))`, "iu");

/**
 * A typed text with "plus" and "minus" in its first formula as the signs
 * they are, so the formula takes in what they join: "1d8+3 minus 2
 * slashing" is 1d8+3-2.
 */
function signedText(text: string): string {
  let signed = text;
  for (;;) {
    const next = signed.replace(SIGN_WORD_IN_FORMULA, (_, before: string, word: string) => before + signOf(word));
    if (next === signed) return signed;
    signed = next;
  }
}

/** The longest text the Dice field takes, and so the longest one read for the room search. */
export const TYPED_CHARS = 200;

/** Words in quotes. A single one opens after a space and closes before one, since "d'oh" and "O'Brien" hold apostrophes. */
const QUOTED = /"[^"]+"|\u201c[^\u201d]+\u201d|(?<![\p{L}\p{N}])\u2018(?:[^\u2019]|(?<=\p{L})\u2019(?=\p{L}))+\u2019(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])'(?:[^']|(?<=\p{L})'(?=\p{L}))+'(?![\p{L}\p{N}])/gu;
/** The first of a run of letters nobody types here, each standing for one name in quotes, or for one remark in brackets (typedText). */
const NAME_LETTER = 0xa000;
const NAME_LETTERS = /([\ua000-\ua0ff])\1*/g;
const REMARK_LETTER = 0xa100;
const REMARK_LETTERS = /([\ua100-\ua1ff])\1*/g;
/** The same for an amount that is settled already (amounts.ts). No word is made of these. */
const AMOUNT_LETTER = 0xe000;
const AMOUNT_LETTERS = /([\ue000-\ue0ff])\1*/g;

type ReadText = { text: string; write?: string; apart?: ReturnType<typeof modesSaid> };

/** A number with a sign. "+5th level" holds none. */
const SIGNED_NUMBER = new RegExp(`(\\+|${DASH})\\s*(\\d+)(?![\\p{L}\\d])`, "gu");
const OWN_PART = `(?:${[
  ...ABILITY_KEYS,
  ...Object.values(ABILITY_NAMES),
  ...Object.values(SKILLS).map(({ name }) => name),
  "prof",
  "proficiency",
  "PB",
  "mod",
  "modifier",
  "(?:spell\\s+)?attack",
  "to[\\s-]+hit",
  "sav(?:e|ing\\s+throw)",
  "check",
].join("|")})`;
/** What a roll's own number is made of, as "Arcana", "STR/DEX", "DEX and prof" and "proficiency bonus" say it. A "bonus" alone may be any other. */
const OWN_NAMES = new RegExp(`(?<!\\p{L})${OWN_PART}(?:(?:\\s*[/&+,]\\s*|\\s+(?:and\\s+)?)${OWN_PART})*(?:\\s+bonus)?(?!\\p{L})`, "giu");
/** Words that say nothing of their own about a number beside them. */
const SMALL_WORDS = /(?<!\p{L})(?:the|an?|your|my|its|of|from|for|to|incl(?:uding|udes)?)(?!\p{L})/giu;
/** Numbers, each a "#" here, with no word left but an "and" from one to the next. */
const ONLY_NUMBERS = /^[^\p{L}\d+#]*#(?:[^\p{L}\d+#]*(?:and[^\p{L}\d+#]*)?#)*[^\p{L}\d+#]*$/iu;
/**
 * Dice and numbers added up with no word between, right at the end of a text
 * but for their damage type. A number before the first of the dice is one of
 * them at the start of the text or behind a comma. The 5 of "vs DC 5
 * +1d4+2" is not, nor the 3 of "2d6 fire + 3 + 1d6 cold", which goes with
 * the fire.
 */
const SUM_LAST = new RegExp(`(?:(?<=(?:^|,)\\s*)(?:\\d+\\s*[+\\-\\u2212]\\s*)+|(?<![\\p{L}\\p{N}.]))\\d*d(?:\\d+|%)(?:[kd][hl]\\d*)?(?:\\s*[+\\-\\u2212]\\s*${TERM})*(?=(?:\\s+(?:${TYPES}))?\\s*$)`, "iu");

/**
 * Whether what stands in brackets only says where the number right before
 * them comes from: "1d20+5 [+5 Arcana]", "2d6+3 slashing (+3 STR) + 1d6".
 * That holds right behind a sum the roll takes as it stands, dice and
 * numbers with no word between, but for their damage type at the end. The
 * number with a sign in the brackets is the one that ends that sum, or all
 * of them together are what the whole sum adds to its dice, "1d20+5 [+3 DEX,
 * +2 prof]" and "1d20+4+1d4+2 [+6 attack]". Any other is read as a part,
 * "1d20+5 [+ 2 Archery]", and so is every number in brackets behind a sign,
 * behind a word, "1d20+4 DEX [+4 bless]", or behind a number that is no part
 * of the sum, "vs DC 5 [+5 STR]". The words beside the numbers name what a
 * roll's own number is made of and nothing else. Any other word leaves it
 * open whether the number is one more, "[+4 from bless on top]" and "[also
 * +4 DEX]", and so does no word at all. What is open adds, since a bonus
 * that is lost leaves a total that looks right.
 */
function explains(before: string, noted: string): boolean {
  const said = noted.replace(SIGNED_NUMBER, "#");
  const rest = said.replace(OWN_NAMES, " ");
  if (rest === said || !ONLY_NUMBERS.test(rest.replace(SMALL_WORDS, " "))) return false;
  const signed = [...noted.matchAll(SIGNED_NUMBER)].map(([, sign, digits]) => (sign === "+" ? 1 : -1) * Number(digits));
  const last = parseFormula(SUM_LAST.exec(before)?.[0] ?? "");
  if (!last.ok) return false;
  const own = last.formula.flatMap((term) => (term.kind === "number" ? [term.sign * term.value] : []));
  if (own.length === 0) return false;
  // "1d8+3 Longsword or 1d10+3" does not roll its last sum.
  const read = rollsFrom(readText(before), (words) => words);
  const sum = formatFormula(last.formula);
  if (!read.ok || !read.rolls.some(({ formula }) => formula === sum || formula.endsWith(`+${sum}`) || formula.endsWith(`-${sum}`))) return false;
  const total = (numbers: readonly number[]) => numbers.reduce((all, n) => all + n, 0);
  const ends = last.formula.at(-1)!.kind === "number" ? own.at(-1) : undefined;
  return (signed.length === 1 && signed[0] === ends) || total(signed) === total(own);
}

/**
 * A typed text as the reader takes it: "plus" and "minus" as signs, and the
 * words for dice that are dropped or kept as short forms (keepWords.ts), so
 * "4d6 drop lowest" is 4d6dl1. `write` is the refusal where such words do
 * not say for certain which dice they mean. What stands in quotes is a
 * name, whatever words it holds, so letters stand in for it until `shown`
 * puts it back. A damage type alone in quotes stays one. A number in
 * brackets that says where the roll's own one comes from is part of a name
 * too, "1d20+5 [+5 Arcana]" (`explains`). Whoever splits a typed text reads
 * this. `apart` holds the modes in front of the dice and
 * the sign at the end, which are no part of `text`: beside a mode behind the
 * dice one would take the other's words, as in "no adv 1d20+5 dis". One
 * alone is said of 1d20.
 * `either` is the other reading of dice with a space in them
 * (spacedDice.ts), and `ask` the words that ask which is meant.
 */
export function typedText(typed: string): ReadText & { either?: ReadText & { ask: string }; shown(words: string): string } {
  const { text, noted, shown } = maskedText(typed);
  return { ...readText(noted(text)), shown };
}

/**
 * A typed text with letters for its names, and what puts words back. `noted`
 * gives it letters for its remarks too, and `hide` for an amount that is
 * settled (amounts.ts).
 */
function maskedText(typed: string): { text: string; noted(text: string): string; hide(words: string): string; shown(words: string): string } {
  const names: string[] = [];
  const remarks: string[] = [];
  const amounts: string[] = [];
  const taken = typed.search(/[\ua000-\ua1ff\ue000-\ue0ff]/) >= 0;
  const mask = (of: string[], letter: number, words: string) => (taken || of.length > 0xff ? words : String.fromCharCode(letter + of.push(words) - 1).repeat(words.length));
  const unmask = (of: string[], first: number, letters: RegExp, words: string) => (of.length === 0 ? words : words.replace(letters, (run, letter: string) => of[letter.charCodeAt(0) - first]?.slice(0, run.length) ?? run));
  return {
    text: typed.replace(QUOTED, (quote) => (typeWord(quote.slice(1, -1).trim()) !== undefined ? quote : mask(names, NAME_LETTER, quote))),
    noted: (text) => withRemarks(text, (words) => mask(remarks, REMARK_LETTER, words)),
    hide: (words) => mask(amounts, AMOUNT_LETTER, words),
    shown: (words) => unmask(names, NAME_LETTER, NAME_LETTERS, unmask(remarks, REMARK_LETTER, REMARK_LETTERS, unmask(amounts, AMOUNT_LETTER, AMOUNT_LETTERS, words))),
  };
}

/** A text with what `mask` gives for the inside of each pair of brackets that only explains the number in front. */
function withRemarks(text: string, mask: (words: string) => string): string {
  return text.replace(BRACKETS, (words, at: number) => (explains(text.slice(0, at), words.slice(1, -1)) ? words[0] + mask(words.slice(1, -1)) + words.at(-1) : words));
}

/** The same without its names and remarks, which are masked by now. */
function readText(masked: string): ReadText & { either?: ReadText & { ask: string } } {
  const front = modesAhead(masked);
  const ahead = front ? modesSaid(front.said) : { sources: [], words: "" };
  const { text, either } = spacedDice(signedText(front?.rest ?? masked));
  const read = (spaced: string): ReadText => {
    const { text, last } = signsRead(modesApart(spaced));
    const kept = keepWords(text);
    return { ...kept, text: signedText(kept.text), ...(front || last ? { apart: { ...ahead, sources: [...ahead.sources, ...(last ? [last] : [])] } } : {}) };
  };
  return { ...read(text), ...(either ? { either: { ...read(either.text), ask: either.write } } : {}) };
}

/** The same for the words after a formula. A number after the dice a save is rolled against is part of what they say: "save vs 4d6 poison minus 3". */
function signedWords(words: string): string {
  return words.replace(SIGN_WORD, (typed, word: string, dice: string | undefined, at: number) => (dice === undefined && holdsThreat(words.slice(0, at)) ? typed : signOf(word)));
}

/** Parentheses that hold a part and no remark, right after an operator: "plus (1d4 cold)", "+ (3 bonus)". */
const PART_IN_REMARK = new RegExp(`^\\(+\\s*(?:(?:[+\\-\\u2212]|${SUM_WORD}\\b)\\s*)?(?:(?:an?|the|my|another)\\s+)?(?:\\d*d(?:\\d|%)|\\d+(?![\\p{L}\\d]))`, "iu");
const OPERATOR_BEFORE = new RegExp(`(?:\\+|${DASH}|\\b${SUM_WORD})\\s*$`, "i");
/** One remark that typedText masked, with its brackets. */
const MASKED_REMARK = /[[{<](?:[\ua100-\ua1ff]+|[\ue000-\ue0ff]+)[\]}>]/g;
/** Words with what stands in parentheses, and the remarks in other brackets, blanked, so every place in them stays. */
function noRemarks(words: string): string {
  const said = words.replace(MASKED_REMARK, (remark) => " ".repeat(remark.length));
  return said.replace(/\([^)]*\)/g, (remark, at: number) => (OPERATOR_BEFORE.test(said.slice(0, at)) && PART_IN_REMARK.test(remark) ? remark.replace(/[()]/g, " ") : " ".repeat(remark.length)));
}

/**
 * Whether words hold something their writer expects to be rolled: dice, or
 * a number that is added. Everything else is the roll's name, and a refusal
 * there would stop a roll that is whole. So dice that only say what the
 * roll is for are a name too: "save vs 8d6 fire", "on the d100 table". What
 * stands in parentheses is a remark, a dash may join words ("Stealth - 2
 * goblins") or give a range ("AC 15 - 17"), and a tight "+1" to "+3" after
 * a name is a magic item's ("Longsword +1").
 */
function holdsMore(words: string, rolled: Formula): boolean {
  const said = signedWords(noRemarks(words));
  const sizes = new Set(rolled.map((term) => (term.kind === "dice" ? term.sides : 0)));
  let left = "";
  let end = 0;
  let threat = false;
  for (const dice of said.matchAll(DICE_AMONG)) {
    const before = said.slice(0, dice.index);
    const after = said.slice(dice.index + dice[0].length);
    const sides = dice[2] === "%" ? 100 : Number(dice[2]);
    // "vs 4d6 fire and 4d6 cold" is one threat. Damage is never added to the d20 against it.
    if (!threat || !TYPE_AHEAD.test(after.trimStart())) {
      if (ADDED.test(before)) return true;
      if (AGAINST.test(before)) {
        // A d20 against a d20 is a contest, and both are rolled.
        if (!sizes.has(20) || sides === 20) return true;
        threat = true;
      } else {
        // A die with no count and the size rolled names the roll ("hit die d10"). One of another size is a bonus somebody means to add ("Bless d4").
        const named = dice[1] === "" && (TABLE_AHEAD.test(after) || (sizes.has(sides) && said.trim() !== dice[0] && !TYPE_AHEAD.test(after.trimStart())));
        if (!named && !INSTEAD.test(before) && !TIME_AHEAD.test(after)) return true;
      }
    }
    left += `${said.slice(end, dice.index)} `;
    end = dice.index + dice[0].length;
  }
  left += said.slice(end);
  const type = TYPE_AHEAD.exec(left);
  const less = /(?:^|(\d*)\s|[,;&])[-\u2212]\s*(\d+)\s*$/.exec(left);
  if (NEAR_DICE.test(left) || (type && AMOUNT_AHEAD.test(left.slice(type[0].length)))) return true;
  if (!isTest(rolled) && AMOUNT_LATER.test(left)) return true;
  if (less && (!less[1] || Number(less[2]) <= Number(less[1]))) return true;
  // With no name before or after it, "1d20+7 adv +1", it is no item's.
  if (/^\s*\+\d+\s*(?:$|[^\s\p{L}\d])/u.test(words)) return true;
  return [...left.matchAll(/\+(\s*)(?!\d+(?:st|nd|rd|th)\b)(\d+)/gi)].some(([, space, n]) => space !== "" || Number(n) > 3);
}

/**
 * Where an operator is left in the first `end` letters of the words, or -1:
 * the last check on a name, once all that rolls is read. A number behind one
 * was meant to count, so such a text is refused rather than rolled without
 * it. A name keeps what is no operator: a remark in parentheses, a range
 * ("AC 15 - 17"), a magic item's "+1", the numbers of dice that only say
 * what the roll is for, and all that follows the dice a save is against.
 * Where the name is `alone`, with no part added to the roll, it also keeps
 * one dash inside a word or between two ("ra-1", "Stealth - 2 goblins"),
 * but none before parentheses: "Stealth - (2 cover)" is an amount. So is
 * one right behind a remark on the roll's number, "[+5 Arcana] - 2 cover".
 */
function signLeft(words: string, end: number, alone: boolean): number {
  const said = noRemarks(words);
  const kept = new Set([...said.matchAll(SPAN)].flatMap((span) => (Number(span[3]) > Number(span[1]) ? [span.index + span[1]!.length + span[2]!.length] : [])));
  for (const item of said.matchAll(MAGIC)) kept.add(item.index);
  let against = said.length;
  for (const dice of said.matchAll(DICE_AMONG)) {
    if (AGAINST.test(said.slice(0, dice.index))) against = Math.min(against, dice.index);
    for (let at = dice.index; at < dice.index + dice[0].length; at++) kept.add(at);
  }
  const left = [...said.matchAll(SIGN_LEFT)].map((sign) => sign.index).filter((at) => at < Math.min(end, against) && !kept.has(at));
  const [at] = left;
  if (at === undefined) return -1;
  const joins = /\p{L}-\d$/u.test(said.slice(0, at + 2)) || (/\p{L}/u.test(said.slice(0, at)) && COUNTED.test(said.slice(at)) && !/^(?:[a-z]+|\S)\s*\(/i.test(words.slice(at)) && !/[\ua100-\ua1ff][\]}>]\s*$/.test(words.slice(0, at)));
  return alone && left.length === 1 && joins ? -1 : at;
}

/** Words of their own though a letter or two from a damage type. */
const NO_SLIPS = new Set(
  [
    "acrid aid amid arid avid",
    "clod cod coed cola cole colt cond cord could",
    "fare farce file fine fir fired firer fires firm five fore forced forces forge forme forte",
    "narcotic necrosis nepotic neurotic",
    "peering perking piecing prison psych psyche psychics psychotic",
    "radial radian radians radiance radiate radiantly rampant reliant",
    "scathing slacking slagging slamming slanting slapping slating slaying smashing splashing swashing swishing",
    "tender thinker thinner thumper thunderer tinder tuner",
  ].flatMap((line) => line.split(" ")),
);

/**
 * The damage type a word is a slip of: "frie", "cld", "radient". It keeps
 * the type's first letter, since "gold" and "hold" are words, and a type of
 * seven letters or more may have two slips. In a word with a capital a short
 * type needs a letter lost, added or swapped: "Colm" is somebody's name.
 */
function nearType(said: string): DamageType | undefined {
  const word = said.toLowerCase();
  if (NO_SLIPS.has(word)) return undefined;
  const letters = (of: string) => [...of].sort().join("");
  const named = /^\p{Lu}\p{Ll}/u.test(said);
  return DAMAGE_TYPES.find((type) => {
    const most = type.length >= 7 ? 2 : 1;
    const off = word[0] === type[0] ? distance(word, type, most) : 0;
    return off > 0 && off <= most && !(named && type.length < 6 && word.length === type.length && letters(word) !== letters(type));
  });
}

const meant = (word: string) => `Did you mean ${word}?`;

/** The type a roll's words ask about: a slip where a type would stand, last or right before "damage", with no type beside it. */
function askedType(label: string): DamageType | undefined {
  const words = label.match(/[\p{L}-]+/gu) ?? [];
  if (words.some((word) => typeWord(word) !== undefined)) return undefined;
  return words.flatMap((word, i) => (i === words.length - 1 || DAMAGE_WORD.test(words[i + 1]!) ? (nearType(word) ?? []) : []))[0];
}

/** Where the next part starts after words, or -1. A range is the name's own, "AC 15 - 17". */
function nextPart(words: string): number {
  for (const join of words.matchAll(JOIN_LATER)) {
    const from = /\d+$/.exec(words.slice(0, join.index));
    const to = /^\s+[-\u2212]\s*(\d+)(?!d)\b/i.exec(words.slice(join.index));
    if (!from || !to || Number(to[1]) <= Number(from[0])) return join.index;
  }
  return -1;
}

/** Whether an operator takes a part from the one before it, "- 1d8 cold", so it can have no type of its own. The dice of "-3+1d8 cold" still count. */
function takenAway(terms: Formula): boolean {
  return terms[0]!.sign === -1 && (terms.find((term) => term.kind === "dice") ?? terms[0]!).sign === -1;
}

/** The dice between two joins, with what stands after them. `added` is one joined by an operator, and `flat` one that opens with a number. */
type TypedPart = { terms: Formula; type?: DamageType; said?: string; name?: string; added?: boolean; flat?: boolean };

/** What a part's name says its dice are, where it says so. */
function madeOf(part: TypedPart): "time" | "healing" | "damage" | undefined {
  const name = part.name ?? "";
  return TIME_AHEAD.test(name) ? "time" : HEAL_WORDS.test(name) ? "healing" : DAMAGE_WORD.test(name) ? "damage" : undefined;
}

/** The type that the words after a part's dice name, undefined for none, the one that a slip is `near`, or null where they cannot be told: two types or more dice. A d20 is a test, so its words name none ("Fire Bolt"). */
function nameType(words: string, part: TypedPart): DamageType | { near: DamageType } | undefined | null {
  if (holdsMore(words, part.terms)) return null;
  if (isTest(part.terms)) return undefined;
  const said = (words.match(/[\p{L}-]+/gu) ?? []).filter((word) => !DAMAGE_WORD.test(word));
  const types = new Set([...(part.type ? [part.type] : []), ...said.flatMap((word) => typeWord(word) ?? [])]);
  if (types.size > 1) return null;
  const [type] = types;
  const near = type === undefined ? said.flatMap((word) => nearType(word) ?? [])[0] : undefined;
  return near ? { near } : type;
}

/** A refusal with the words it is about, cut to the one line under the field, which holds about 32 letters on the narrowest phone with its text at 130%. */
function refused(why: string, from: string): TypedRolls & { ok: false } {
  return { ok: false, error: `${why}: ${from.trim().length > 16 ? `${cutText(from.trim(), 15)}…` : from.trim()}` };
}
const unread = (from: string) => refused("Not understood", from);

/** An attack and its damage in one text, "1d20+5 to hit, 2d6+3 slashing": they are two rolls, and a damage takes no d20. */
const D20_FIRST = { ok: false, error: "Two rolls. Roll the d20 first." } as const;
/** Rolls in a list, "1d6 goblins, 1d4 wolves". */
const ONE_AT_A_TIME = { ok: false, error: "Roll these one at a time." } as const;

/** What to say of parts that are rolls of their own, or null where something else keeps them from being one roll. */
function rollsApart(parts: readonly TypedPart[]): TypedRolls | null {
  const dice = parts.filter((part) => diceCount(part.terms) > 0);
  const tests = dice.filter((part) => isTest(part.terms));
  if (tests.length > 1) return ONE_AT_A_TIME;
  // Dice added to a d20 are its bonus unless they are damage or healing.
  const apart = dice.some((part) => part !== tests[0] && (!part.added || part.type !== undefined || ["damage", "healing"].includes(madeOf(part) ?? "")));
  if (tests.length === 1) return apart ? D20_FIRST : null;
  return dice.some((part) => part !== parts[0] && !part.added) ? ONE_AT_A_TIME : null;
}

/**
 * Dice and types that go on past the first formula: "2d6 fire + 1d8 cold".
 * A part with no type of its own goes with the one before it, so "2d6 fire
 * + 3" is 2d6+3 fire, and words after a part's dice name it, "2d6 sneak
 * attack". Where no part has a type they are one sum (addedRolls). All dice
 * and numbers are read or none is rolled: the rest once stood in the label,
 * and the roll was short by it without a word. A d20 is a test and no part
 * of a damage.
 */
function severalRolls(first: Formula, words: string, text: string): TypedRolls {
  const parts: TypedPart[] = [{ terms: first }];
  const test = isTest(first);
  // The scan takes a comma glued to a term for a typo.
  let rest = signedWords(words.replace(/(?<=[\d%](?:[kd][hl])?)[,;&]/gi, " $&"));
  for (;;) {
    const part = parts.at(-1)!;
    const typed = test && part === parts[0] ? null : TYPE_AHEAD.exec(rest);
    if (typed) {
      if (takenAway(part.terms)) return unread(rest);
      part.type = typed[1]!.toLowerCase() as DamageType;
      part.said = typed[0];
      rest = rest.slice(typed[0].length);
      if (MAGIC_AHEAD.test(rest)) return unread(rest);
    }
    if (rest.trim() !== "" && !JOIN_AHEAD.test(rest)) {
      const next = nextPart(rest);
      const name = next < 0 ? rest : rest.slice(0, next);
      const type = nameType(name, part);
      // A slip is told by the type after it, ", dQ + 1 cold", where the name is cut before that.
      const slip = rest.replace(/\([^)]*\)/g, (remark) => " ".repeat(remark.length)).search(NEAR_DICE);
      // "2d6 fire, 3 fire giants" counts giants, so a number is only named after an operator.
      if ((slip >= 0 && slip < name.length) || (!part.added && diceCount(part.terms) === 0) || (type && takenAway(part.terms))) return unread(rest);
      if (type === null) {
        // "1d20+5 to hit 2d6+3 slashing", with nothing between the two. In parentheses, "+ (1d4 bless)", they are meant for the d20.
        const dice = test && part === parts[0] ? [...name.matchAll(DICE_AMONG)].find((other) => !AGAINST.test(name.slice(0, other.index)) && !/\(\s*[+\-\u2212]?\s*$/.test(name.slice(0, other.index))) : undefined;
        const other = parseFormula(dice?.[0] ?? "");
        return !dice ? unread(rest) : other.ok && isTest(other.formula) ? ONE_AT_A_TIME : D20_FIRST;
      }
      if (typeof type === "object") return { ok: false, error: meant(type.near), asks: meant(type.near) };
      const left = signLeft(rest, name.length, false);
      if (left >= 0) return unread(rest.slice(left));
      if (type) part.type = type;
      part.name = name.replace(/^[\s,;&+]+|[\s,;&]+$/g, "").trim().replace(/^\(([^()]*)\)$/, "$1");
      rest = rest.slice(name.length);
    }
    if (rest.trim() === "") break;
    const join = JOIN_AHEAD.exec(rest);
    const read = join ? scan(rest.slice(join[0].length)) : null;
    if (!join || !read || read.error || read.terms.length === 0) return unread(rest);
    const [head, ...more] = read.terms;
    const [, apart, operator] = join;
    const terms: Formula = operator === undefined || operator === "+" ? read.terms : [{ ...head!, sign: head!.sign === 1 ? -1 : 1 }, ...more];
    // "fire + 3 + 1d8 cold" reads as one formula, and its 3 is the fire's. After a comma or "and" it is the cold's own, "fire, 3+1d8 cold", and so is its sign, "fire, +3+1d8 cold".
    const dice = operator === undefined || apart!.trim() !== "" ? 0 : Math.max(0, terms.findIndex((term) => term.kind === "dice"));
    part.terms = [...part.terms, ...terms.slice(0, dice)];
    parts.push({ terms: terms.slice(dice), added: operator !== undefined, flat: terms[0]!.kind === "number" });
    rest = read.rest.trimStart();
  }
  if (dividesRolled(text, parts.flatMap((part) => part.name ?? []))) return HALVED;
  let type = parts.find((part) => part.type)?.type;
  if (!type) return addedRolls(parts) ?? rollsApart(parts) ?? unread(words);
  if (parts.some((part) => isTest(part.terms))) return rollsApart(parts) ?? unread(words);
  const other = parts.find((part) => madeOf(part) === "time" || madeOf(part) === "healing");
  if (other) return unread(other.name!);
  // The first dice have no type before them to go with.
  if (parts[0]!.name !== undefined && !parts[0]!.type) return refused("Needs a type", parts[0]!.name);
  const byType = new Map<DamageType, Formula>();
  for (const part of parts) {
    type = part.type ?? type;
    byType.set(type, [...(byType.get(type) ?? []), ...part.terms]);
  }
  const types = [...byType.keys()].map(damageTypeName);
  const named = [...new Set(parts.flatMap((part) => part.name ?? []))].join(", ");
  const all = byType.size === 1 ? (parts.find((part) => part.said)?.said ?? types[0]!) : `${types.slice(0, -1).join(", ")} and ${types.at(-1)!} damage`;
  const tails = byType.size === 1 ? [""] : types.map((name) => `, ${name}`);
  const head = [...(named ? [`${all} (${named})`] : []), all].find((text) => tails.every((tail) => `${text}${tail}`.length <= LIMITS.diceLabelChars)) ?? "Damage";
  const rolls: PanelRoll[] = [];
  for (const [of, terms] of byType) {
    const formula = parseFormula(formatFormula(terms));
    if (!formula.ok) return { ok: false, error: diceCount(terms) === 0 ? `Needs dice: ${formatFormula(terms)} ${damageTypeName(of)}` : formula.error };
    rolls.push({ formula: formatFormula(formula.formula), label: `${head}${tails[rolls.length]!}`, type: of, sources: [] });
  }
  return { ok: true, rolls };
}

/**
 * Added dice whose words name no damage type, as one sum with the words as
 * its label: "1d8+3 longsword + 2d6 sneak attack", "1d20+5 attack + 1d4
 * bless". Null where they are not one roll. Only an operator adds: a comma
 * or "and" may list rolls ("1d6 goblins, 1d4 wolves"). Nor does an attack's
 * damage add to its d20, or healing to a damage. Right after dice or a
 * number in a name, it may be that one the writer adds to ("save vs 8d6 +
 * 1d4", "DC 15 - 2").
 */
function addedRolls(parts: readonly TypedPart[]): TypedRolls | null {
  const [first, ...more] = parts as readonly [TypedPart, ...TypedPart[]];
  const test = isTest(first.terms);
  const kind = test ? undefined : madeOf(first);
  let before = first;
  for (const part of more) {
    const made = madeOf(part);
    const name = before.name ?? "";
    if (!part.added || isTest(part.terms)) return null;
    if (name.search(DICE_AMONG) >= 0 || (part.flat && /(?<!\+)\b\d+$/.test(name))) return null;
    if (made !== undefined && made !== kind && (made !== "damage" || test || kind !== undefined)) return null;
    before = part;
  }
  const sum = parseFormula(formatFormula(parts.flatMap((part) => part.terms)));
  if (!sum.ok) return sum;
  const label = [...new Set(parts.flatMap((part) => part.name || []))].join(", ");
  if (label.length > LIMITS.diceLabelChars) return { ok: false, error: FORMULA_ERRORS.label };
  return { ok: true, rolls: [{ formula: formatFormula(sum.formula), sources: [], ...(label ? { label } : {}) }] };
}

/**
 * The rolls a typed text sends. Its words are the only ones a damage type
 * is ever read from, here and once, and the roll carries it from then on, so
 * a creature's defenses count as for "10 slashing" in the HP entry. An
 * attack's or a sheet's roll is named by whoever wrote it, and "Sphere of
 * Force damage" says nothing of its type.
 */
export function typedRolls(typed: string): TypedRolls {
  const read = rollsAsTyped(typed);
  const slip = rollSlip(typed, read);
  if (slip === undefined) return read;
  return read.ok ? { ...read, asks: meant(slip) } : { ok: false, error: meant(slip), asks: meant(slip) };
}

/** Whether two readings roll the same dice, whatever their labels. */
function sameDice(a: TypedRolls, b: TypedRolls): boolean {
  const dice = (read: TypedRolls) => JSON.stringify(read.ok ? read.rolls.map(({ formula, sources }) => [formula, sources]) : read.error);
  return dice(a) === dice(b);
}

/** Words that change which dice are rolled, with how many letters a slip of each may be off. */
const ROLL_WORDS: readonly [word: string, most: number][] = [["lowest", 1], ["highest", 2], ["advantage", 2], ["disadvantage", 2]];
/** Words of their own though a letter or two from one of those. */
const NO_ROLL_SLIPS = new Set("advantaged advantages disadvantaged disadvantages hickest higher highers highish highmost highness highs hippest hugest hughes".split(" "));

/**
 * The word that one of a typed text is a slip of, "4d6 drop lowst" or
 * "1d20 advantge", where the dice would be others with it put right, or a
 * refusal another. As a name it would roll them all without a word.
 * It keeps its first letter, as a damage type does (nearType), and in
 * quotes it is a name.
 */
function rollSlip(typed: string, read: TypedRolls): string | undefined {
  for (const { 0: said, index } of typed.matchAll(/(?<![\p{L}\p{N}])\p{L}{5,}(?![\p{L}\p{N}])/gu)) {
    const word = said.toLowerCase();
    if (NO_ROLL_SLIPS.has(word)) continue;
    const [right] = ROLL_WORDS.find(([right, most]) => word[0] === right[0] && distance(word, right, most) <= most) ?? [];
    if (right !== undefined && !sameDice(read, rollsAsTyped(typed.slice(0, index) + right + typed.slice(index + said.length)))) return right;
  }
  return undefined;
}

/** What adds or takes off the number after it, as a sign or as its word. "plus2" counts, as it does where the sum is read. */
const PLUS_MINUS = "(?:[+\\-\\u2212]|\\b(?:plus|minus))";
/** Dice, what is added to them and their damage type, before a divisor, whatever follows it. */
const OVER = `\\d*d(?:\\d+|%)(?:[kd][hl]\\d*)?(?:\\s*${PLUS_MINUS}\\s*(?:(?:an?|the|my)\\s+)?(?:\\d*d)?\\d+)*\\s*\\)?(?:\\s+(?:${TYPES})\\b)?(?:\\s+(?:damage|dmg)\\b)?\\s*\\)?\\s*([/\\u00f7]\\s*(${PLUS_MINUS}?\\s*(?:\\d+(?:[.,]\\d+)?|\\.\\d+)))(?!\\.?\\d|,\\d+(?!\\d*d[\\d%]))`;
/** Dice and what is added to them, with their damage type, divided: "10d6 / 2", "(2d6+3)/2 fire". A divisor with a sign or a point is read whole, or what is left of it would be added, but the comma of "/ 2,1d4 cold" stands before the next dice. "1d8 / 2 goblins" and "2d6 1/2 cover" are names, and so is all that "1d20+4 save vs 8d6 / 2" says behind its d20. */
const DIVIDED = new RegExp(`${OVER}(?=\\s*(?:$|[),.;]|(?:${TYPES}|damage|dmg)\\b))`, "gi");
const HALVED = { ok: false, error: "Roll it whole, then enter half." } as const;
const DIVISION = new RegExp(OVER, "gi");
/** Whether a text divides dice, and holds more divisions than the names its reader gave the rolls, so a divided die rolls. */
const dividesRolled = (text: string, names: readonly string[]): boolean => {
  const count = (words: string) => [...words.matchAll(DIVISION)].length;
  return text.search(DIVIDED) >= 0 && count(text) > names.reduce((sum, name) => sum + count(name), 0);
};

/** What typedRolls reads, before it looks for slips. */
function rollsAsTyped(typed: string): TypedRolls {
  const masked = maskedText(typed);
  const read = rollsAsRead(masked.noted(masked.text), masked.shown);
  const [divided] = masked.text.matchAll(DIVIDED);
  const rolls = divided && !read.ok ? read : (rollsCorrected(masked, read) ?? read);
  return !divided || rolls.ok ? rolls : divided[2] === "2" ? HALVED : unread(divided[1]!);
}

/** What a text rolls in which the reader has parts of a roll or a penalty wrong (amounts.ts), or undefined where it stands, also with its refusal. */
function rollsCorrected({ text, noted, hide, shown }: ReturnType<typeof maskedText>, read: TypedRolls): TypedRolls | undefined {
  const asked = unclearModes(text);
  const meant = asked !== undefined ? { unclear: asked } : corrected(text, hide, (words) => {
    const rolls = words === text ? read : rollsAsRead(withRemarks(words, (said) => String.fromCharCode(REMARK_LETTER).repeat(said.length)), (said) => said);
    return rolls.ok ? rolls.rolls.map(({ formula }) => {
      const parsed = parseFormula(formula);
      return parsed.ok ? { terms: termsOf(parsed.formula), test: isTest(parsed.formula) } : { terms: [], test: false };
    }) : undefined;
  });
  if (meant && "unclear" in meant) return read.ok ? unread(shown(meant.unclear)) : undefined;
  const rolls = meant && rollsAsRead(noted(meant.text), shown);
  return rolls?.ok ? rolls : undefined;
}

/** What the reader takes from a text without its names and remarks. */
function rollsAsRead(masked: string, shown: (words: string) => string): TypedRolls {
  const { either, ...text } = readText(masked);
  const read = rollsFrom(text, shown);
  // Only its writer knows which is meant, and either way the total looks right.
  return either && !sameDice(read, rollsFrom(either, shown)) ? { ok: false, error: either.ask } : read;
}

/** A reading with the modes that were read apart from it: all of them count, and a refused one in front leads the label. */
function withApart(read: TypedRolls, { sources, words }: NonNullable<ReadText["apart"]>): TypedRolls {
  if (!read.ok) return read;
  if (sources.length > 0 && !read.rolls.every((roll) => acceptsRollMode(roll.formula))) return { ok: false, error: FORMULA_ERRORS.mode };
  const rolls = read.rolls.map((roll) => ({ ...roll, sources: [...sources, ...(roll.sources ?? [])], ...(words ? { label: roll.label === undefined ? words : `${words} ${roll.label}` } : {}) }));
  return rolls.some((roll) => (roll.label?.length ?? 0) > LIMITS.diceLabelChars) ? { ok: false, error: FORMULA_ERRORS.label } : { ...read, rolls };
}

function rollsFrom({ text, write, apart }: ReadText, shown: (words: string) => string): TypedRolls {
  if (write !== undefined) return { ok: false, error: write };
  const alone = rollsIn(text, shown);
  const read = apart ? withApart(alone, apart) : alone;
  if (!read.ok) return { ...read, error: shown(read.error) };
  return { ...read, rolls: read.rolls.map((roll) => (roll.label === undefined ? roll : { ...roll, label: shown(roll.label) })) };
}

/** What typedRolls reads in a typed text, its quoted names still masked. */
function rollsIn(text: string, shown: (words: string) => string): TypedRolls {
  const read = splitTyped(text);
  if (!read.ok) {
    // A comma glued to the first dice is a typo, but "1d20+5, 2d6 fire" says what it wants.
    const spaced = splitRollText(text.replace(/^([^,;]*)(?=[,;])/, "$1 "));
    const several = spaced.ok && holdsMore(spaced.words, spaced.formula) ? severalRolls(spaced.formula, spaced.words, text) : read;
    return several === D20_FIRST || several === ONE_AT_A_TIME ? several : read;
  }
  if (holdsMore(read.words, read.formula)) {
    const several = severalRolls(read.formula, read.words, text);
    if (!several.ok || read.sources.length === 0) return several;
    const [sum] = several.rolls;
    return sum && acceptsRollMode(sum.formula) ? { ok: true, rolls: [{ ...sum, sources: read.sources }] } : { ok: false, error: FORMULA_ERRORS.mode };
  }
  // The dice would count whole, with the division as their name.
  if (dividesRolled(text, [read.words])) return HALVED;
  const left = signLeft(read.words, read.words.length, true);
  if (left >= 0) return unread(read.words.slice(left));
  if (read.words.length > LIMITS.diceLabelChars) return { ok: false, error: FORMULA_ERRORS.label };
  const roll: PanelRoll = { formula: formatFormula(read.formula), sources: read.sources };
  // "4d6 drop lowest, Strength" has the comma before its name.
  const label = shown(read.words.replace(/^[,;]\s*/, ""));
  if (!label) return { ok: true, rolls: [roll] };
  roll.label = label;
  // "1d20+5 save vs fire" is no damage, nor is one "vs 8d6 fire damage", and a roll with a type takes no Advantage when it is repeated (modeRepeat).
  const test = isTest(read.formula);
  // "slashing [+4 STR]" is a slashing roll, with a remark on its number.
  const named = shown(read.words.replace(MASKED_REMARK, " "));
  const type = test && (label.search(DICE_AMONG) >= 0 || !DAMAGE_WORD.test(label)) ? undefined : wordsType(named);
  if (type) roll.type = type;
  const near = type || (test && !DAMAGE_WORD.test(label)) ? undefined : askedType(named);
  return { ok: true, rolls: [roll], ...(near ? { asks: meant(near) } : {}) };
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
  writeKey(historyKey(roomId), JSON.stringify(history.slice(0, HISTORY_SIZE)));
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
