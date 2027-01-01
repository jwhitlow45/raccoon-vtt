import type { ChipButton } from "./logic.ts";

/**
 * The desk's folded button with `n` cards of one more kind among what it
 * folds: "Rolls 1/3, 1 ask", or "2 traps" with nothing else folded. `word`
 * is what its text calls them, and `what` what its name says of them. They
 * stand before the rest or after it. Its name starts with its visible text
 * (WCAG 2.5.3).
 */
export function foldedWith(base: FoldedButton | null, n: number, tap: ChipButton, word: string, what: string, side: "before" | "after"): FoldedButton | null {
  if (n === 0) return base;
  const count = `${n} ${word}`;
  const said = `${n} ${tap === "sheet" ? "" : "more "}${what}`;
  if (!base) return { text: count, label: `${count}: ${said}.${tap === "sheet" ? ` Close the sheet to see ${n === 1 ? "it" : "them"}.` : ""}` };
  const cut = base.label.indexOf(": ");
  const head = cut >= 0 ? base.label.slice(0, cut) : base.label;
  const rest = cut >= 0 ? base.label.slice(cut + 2) : "";
  const both = (theirs: string) => (side === "before" ? `${count}, ${theirs}` : `${theirs}, ${count}`);
  return { text: both(base.text), label: `${both(head)}: ${said}, ${rest}` };
}

export type FoldedButton = { text: string; label: string };
