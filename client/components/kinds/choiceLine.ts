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
