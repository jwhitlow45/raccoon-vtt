import type { CSSProperties } from "react";
import { theme } from "../../lib/theme.ts";

/*
 * How wide a ChooseOne's choices are (Choices.tsx), worked out from their
 * words with no look at the page. So they never stand one way first and
 * another way then, and what holds them can know before it draws whether
 * they stand on one line.
 */

/** What a choice has beside its words: its two paddings and its two edges. */
export const CHOICE_SIDES = 2 * theme.space(3) + 2;

/**
 * The widths of Inter's letters in `ch`, the width of its zero, in the size
 * and the weight of a control's words, each group by its widest. An "i" is a
 * third of an "m", so one width for all letters put short choices on two
 * lines that had room on one.
 */
const LETTERS: readonly (readonly [letters: string, width: number])[] = [
  [" ijl", 0.4],
  ["ft.,:;!'|()[]/I", 0.58],
  ["r", 0.62],
  ["aksxzJL?", 0.88],
  ["cevyF", 0.9],
  ["bdghnopquE2", 0.95],
  ["013456789BPRSTZ&+-", 1.02],
  ["DKXY", 1.1],
  ["ACGHUV", 1.14],
  ["NOQ", 1.18],
  ["w", 1.28],
  ["m", 1.37],
];
/** Of any other letter: a wide one's. */
const WIDEST = 1.6;

/** A label's width in `ch`, 1 to 5% more than its letters take. An accent adds nothing to its letter. */
export function widthOf(label: string): number {
  return [...label.normalize("NFD").replace(/\p{M}/gu, "")].reduce((sum, letter) => sum + (LETTERS.find(([letters]) => letters.includes(letter))?.[1] ?? WIDEST), 0);
}

/** The room in px that a filled ChooseOne of these words needs to stand on one line. `ch` is the width of a zero in the words' own letters. */
export function oneLineWidth(labels: readonly string[], ch: number): number {
  return labels.reduce((sum, label) => sum + Math.max(theme.touch, widthOf(label) * ch + CHOICE_SIDES), 0);
}

/** What a choice asks its room for: its words, and an icon before them or in their place. */
type Shared = { label: string; icon?: unknown; alone?: boolean };

/** How many share a line when not all can, from the most to the fewest. */
const PER_LINE: Readonly<Record<number, readonly number[]>> = { 4: [2, 1], 6: [3, 2, 1] };

/** The same for five, by how many share the line of each. */
const FIVE: readonly (readonly number[])[] = [
  [3, 3, 3, 2, 2],
  [2, 2, 2, 2, 1],
  [1, 1, 1, 1, 1],
];

/**
 * An equal share of the row, or of a shorter one when the row can't hold
 * every choice in one line. Below the width all need together, the basis
 * turns from nothing into more than the row, so the choices wrap all at
 * once, and `maxWidth` says how many share a line. It lets go of each count
 * in the same way below the width that count needs.
 *
 * Before that each takes the width of its own words, so one long name among
 * short ones ("Hex columns", or "Temp HP" beside "Set") costs no lines. Five
 * share more than one line unevenly (`FIVE`), so the last never stands alone
 * under four.
 *
 * `beside` is what a choice has beside its words, where that is less than a
 * ChooseOne's own.
 */
export function shareOf(choices: readonly Shared[], own: Shared, beside = CHOICE_SIDES): CSSProperties {
  const count = choices.length;
  const sides = beside + (choices.some((c) => c.icon) ? theme.icon.sm + theme.space(2) : 0);
  const room = (letters: number) => `max(${theme.touch}px, ${letters}ch + ${sides}px)`;
  const wide = (c: Shared) => (c.alone ? 0 : widthOf(c.label));
  const each = room(Math.max(...choices.map(wide)));
  // Each count but the last holds until its own line is too narrow for it.
  const shares = (PER_LINE[count] ?? [1]).map((n, i, all) => (i === 0 ? `${100 / n}%` : `min(${100 / n}%, (${all[i - 1]} * ${each} - 100%) * 999)`));
  const ownWords = choices.map((c) => room(wide(c))).join(" + ");
  const basis = `min(${room(wide(own))}, (${count} * ${each} - 100%) * 999), (${ownWords} - 100%) * 999`;
  if (count === 5) {
    const five = FIVE.map((lines, i) => {
      const share = `${100 / lines[choices.indexOf(own)]!}%`;
      // The first holds from where all five leave their one line.
      return i === 0 ? share : `min(${share}, (${FIVE[i - 1]![0]} * ${each} - 100%) * 999)`;
    });
    return { flex: `1 1 max(0px, ${basis})`, minWidth: 0, maxWidth: `max((100% - (${ownWords})) * 999, ${five.join(", ")})` };
  }
  return { flex: `1 1 max(0px, ${basis})`, minWidth: 0, maxWidth: `max(${shares.join(", ")})` };
}
