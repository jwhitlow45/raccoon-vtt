import { MAX_DAMAGE_PARTS, type HpChange } from "#shared/protocol.ts";
import { FORMULA_ERRORS } from "#shared/dice/formula.ts";
import { parseParts, partAmounts, partsText, type PartAmount } from "#shared/rules/typedDamage.ts";

/**
 * The HP quick entry (features section 5): `-7` deals 7 damage, `+5` heals
 * 5, `=20` sets current HP to 20, and `t5` gives 5 temporary HP. A number
 * with no sign goes the way picked over the field, because a phone's number
 * pad has no minus key.
 *
 * Several terms add up, so `-7-3` is 10 damage and `+5+3` heals 8. A signed
 * expression is a change to current HP: `-3+10` comes out as healing 7.
 * Typographic minus signs (as in the SRD's text) count as minus.
 */
export type HpMode = "damage" | "heal" | "set" | "temp";

/**
 * The ways a number can go, in the order the entry shows them (HpSection.tsx
 * HpEntry). `name` is what a tooltip and a screen reader say where the word
 * alone does not say of what. `sign` stands for the word where a small phone
 * has no room for it.
 */
export const HP_WAYS: readonly { mode: HpMode; label: string; name?: string; sign: string }[] = [
  { mode: "damage", label: "Damage", sign: "\u2212" },
  { mode: "heal", label: "Heal", sign: "+" },
  { mode: "temp", label: "Temp HP", sign: "T" },
  { mode: "set", label: "Set", name: "Set HP", sign: "=" },
];

/** Those this viewer has: where players may only deal damage and heal, the first two. */
export function waysOf(access: "all" | "relative"): typeof HP_WAYS {
  return access === "all" ? HP_WAYS : HP_WAYS.filter((w) => w.mode === "damage" || w.mode === "heal");
}

/** The protocol's cap on any HP amount. */
export const MAX_HP_AMOUNT = 100_000;

export type HpParse = { ok: true; change: HpChange; summary: string } | { ok: false; error: string };

const EMPTY = "Type a number.";
const UNREADABLE = "Use a number, such as -7, +5, =20 or t5.";
const FORMULA_PROBLEMS: ReadonlySet<string> = new Set(Object.values(FORMULA_ERRORS));
const DAMAGE_TOTALS = "Enter a total for each damage type, such as 8 Fire + 4 Cold.";

/** Integer terms joined by + and -, with an optional leading sign. Null when unreadable. */
function sum(text: string): { value: number; signed: boolean } | null {
  const compact = text.replace(/\s+/g, "");
  if (!/^[+-]?\d+([+-]\d+)*$/.test(compact)) return null;
  const terms = compact.match(/[+-]?\d+/g) ?? [];
  let value = 0;
  for (const term of terms) value += Number(term);
  return { value, signed: compact.startsWith("+") || compact.startsWith("-") };
}

/** What was typed with every minus the plain one, in small letters. */
function plain(raw: string): string {
  return raw.trim().replace(/[\u2212\u2013\u2014]/g, "-").toLowerCase();
}

/** A number and a word after it, such as "10 fire". */
const NAMES_A_TYPE = /\d\s*[a-z]{3,}/;

/**
 * What the typed text does by its own words: `+5` heals, `=20` sets HP, `t5`
 * gives Temporary HP, and `-7` and `10 fire` deal damage. Null for a bare
 * number, which goes the way that is picked.
 */
export function typedMode(raw: string): HpMode | null {
  const text = plain(raw);
  if (text.startsWith("t")) return "temp";
  if (text.startsWith("=")) return "set";
  if (NAMES_A_TYPE.test(text)) return "damage";
  const s = sum(text);
  if (s) return s.signed ? (s.value > 0 ? "heal" : "damage") : null;
  return text.startsWith("+") ? "heal" : text.startsWith("-") ? "damage" : null;
}

/**
 * What was typed without what says its way: `+5` is 5, `=20` is 20, `t5` is
 * 5, `-7-3` is 10 and `10 fire + 4 cold` is 14. So a tap on another way
 * keeps the number and takes only the sign out of the field. What doesn't
 * read as a number yet loses its sign alone, or its words where they name a
 * type.
 */
export function bareNumber(raw: string): string {
  const text = plain(raw);
  if (typedMode(text) === null) return raw;
  const rest = text.replace(/^(?:t(?:emp)?\s*[:=+]?|=)\s*/, "");
  const s = sum(rest);
  if (s) return String(Math.abs(s.value));
  const unsigned = rest.replace(/^[+-]\s*/, "");
  if (!NAMES_A_TYPE.test(unsigned)) return unsigned;
  const parts = parseParts(unsigned);
  const amounts = parts.ok ? partAmounts(parts.parts, []) : null;
  return amounts ? String(amounts.reduce((total, part) => total + part.amount, 0)) : unsigned.replace(/[a-z]{3,}/g, "").replace(/\s+/g, " ").trim();
}

function tooLarge(n: number): boolean {
  return !Number.isSafeInteger(n) || n > MAX_HP_AMOUNT;
}

export function parseHpInput(raw: string, mode: HpMode, rolled?: { amount: number; parts?: readonly PartAmount[] } | null): HpParse {
  const text = plain(raw);
  if (text === "") return { ok: false, error: EMPTY };

  // An unchanged chip keeps its exact parts, including adjacent untyped rolls that the text grammar cannot distinguish.
  if (mode === "damage" && rolled?.parts && text === String(rolled.amount)) return typedDamage(rolled.parts);

  const temp = /^t(?:emp)?\s*[:=+]?\s*(.*)$/.exec(text);
  if (temp) {
    const s = sum(temp[1] ?? "");
    if (!s || temp[1] === "") return { ok: false, error: UNREADABLE };
    if (s.value < 0) return { ok: false, error: "Temporary HP cannot be negative." };
    if (tooLarge(s.value)) return { ok: false, error: "That number is too large." };
    return { ok: true, change: { kind: "temp", amount: s.value }, summary: `Set Temporary HP to ${s.value}` };
  }

  if (text.startsWith("=")) {
    const s = sum(text.slice(1));
    if (!s) return { ok: false, error: UNREADABLE };
    return set(s.value);
  }

  if (NAMES_A_TYPE.test(text)) {
    const negative = text.startsWith("-");
    if ((!negative && mode !== "damage") || text.startsWith("+")) return { ok: false, error: "Damage types go with damage only." };
    const parsed = parseParts(negative ? text.slice(1).trim() : text);
    // HP takes amounts already known. The save parser's advice to roll dice cannot help here.
    if (!parsed.ok) {
      const error = FORMULA_PROBLEMS.has(parsed.error) ? DAMAGE_TOTALS : parsed.error.replace("Try 8d6 Fire or 28 Fire.", "Try 28 Fire.");
      return { ok: false, error };
    }
    const parts = partAmounts(parsed.parts, []);
    if (!parts) return { ok: false, error: "Type the rolled damage, such as 10 Fire." };
    return typedDamage(parts);
  }

  const s = sum(text);
  if (!s) return { ok: false, error: UNREADABLE };
  if (tooLarge(Math.abs(s.value))) return { ok: false, error: "That number is too large." };
  if (s.signed) {
    if (s.value === 0) return { ok: false, error: "That adds up to no change." };
    return s.value < 0 ? damage(-s.value) : heal(s.value);
  }
  if (s.value < 0) return { ok: false, error: "Use a positive number, or start with + or -." };
  switch (mode) {
    case "damage":
      return s.value === 0 ? { ok: false, error: "That adds up to no change." } : damage(s.value);
    case "heal":
      return s.value === 0 ? { ok: false, error: "That adds up to no change." } : heal(s.value);
    case "set":
      return set(s.value);
    case "temp":
      return { ok: true, change: { kind: "temp", amount: s.value }, summary: `Set Temporary HP to ${s.value}` };
  }
}

function typedDamage(parts: readonly PartAmount[]): HpParse {
  if (parts.length > MAX_DAMAGE_PARTS) return { ok: false, error: `Use at most ${MAX_DAMAGE_PARTS} damage parts.` };
  const amount = parts.reduce((total, part) => total + part.amount, 0);
  if (tooLarge(amount)) return { ok: false, error: "That number is too large." };
  if (amount === 0) return { ok: false, error: "That adds up to no change." };
  return { ok: true, change: { kind: "damage", amount, parts: [...parts] }, summary: `${partsText(parts)} damage` };
}

function damage(amount: number): HpParse {
  return { ok: true, change: { kind: "damage", amount }, summary: `${amount} damage` };
}

function heal(amount: number): HpParse {
  return { ok: true, change: { kind: "heal", amount }, summary: `Heal ${amount}` };
}

function set(cur: number): HpParse {
  if (cur < 0) return { ok: false, error: "HP cannot be negative." };
  if (tooLarge(cur)) return { ok: false, error: "That number is too large." };
  return { ok: true, change: { kind: "set", cur }, summary: `Set HP to ${cur}` };
}

/**
 * A critical hit on a creature at 0 HP counts as two failed death saves
 * (design section 9.6). Only damage carries the flag.
 */
export function withCrit(change: HpChange, crit: boolean): HpChange {
  return change.kind === "damage" && crit ? { ...change, crit: true } : change;
}
