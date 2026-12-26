import type { CSSProperties } from "react";

/**
 * The accessible name of a button with a short visible label and a longer
 * title. The visible words are the name, so a screen reader announces what
 * is on screen and voice control finds the button by what it says ("Undo"
 * was announced as "Take back the last draft edit"). The title stays as
 * the tooltip. A title that repeats the label and adds to it ("Move
 * players to the Cave", for one of several "Move players") is still the
 * better name. A label with no letters (an arrow, a minus sign, a number)
 * says nothing by itself, and then the title is the name.
 */
export function accessibleName(label: unknown, title: string | undefined): string | undefined {
  if (title === undefined) return undefined;
  if (typeof label !== "string" || !/\p{L}/u.test(label)) return title;
  return title.toLowerCase().includes(label.trim().toLowerCase()) ? title : undefined;
}

/** Words as speech input and the label-in-name rule read them: letters and digits, lowercase, with punctuation, symbols and parentheses dropped. */
export function spokenWords(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/\([^()]*\)/g, " ")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/**
 * A control's accessible name that holds the words it shows, so a speech
 * input user can say what they see ("click Adv") and WCAG 2.5.3 (label in
 * name) holds. A name that starts with them is kept, whatever the case and
 * the marks between them. Words further in do not count: speech input
 * matches the start of a name, and a screen reader says the start first.
 * A name that starts with the first of them and goes on at a comma or a
 * stop, as "Initiative, sets its row" under "Initiative +2", takes the rest
 * in place. Any other gets them first, then a comma and the name, which says
 * what they stand for.
 */
export function nameShowing(shown: string, name: string): string {
  const want = spokenWords(shown);
  if (want.length === 0) return name;
  const have = spokenWords(name);
  if (want.length <= have.length && want.every((w, i) => have[i] === w)) return name;
  const tokens = [...name.matchAll(/[\p{L}\p{N}]+/gu)];
  const lead = Math.min(have.length, want.length, tokens.length);
  let shared = 0;
  while (shared < lead && have[shared] === want[shared]) shared++;
  const last = tokens[shared - 1];
  if (shared > 0 && last?.index !== undefined) {
    const rest = name.slice(last.index + last[0].length);
    if (rest === "" || /^[,.:;]/.test(rest)) return `${shown.trim()}${rest}`;
  }
  return `${shown.trim()}, ${name}`;
}

/**
 * Hides text from sight but not from screen readers: the start of a name
 * the screen shows only in part, a count a badge shows as a number, a
 * status line the page speaks.
 *
 * It lies where it is written, and has no `top` or `left`: at the head of
 * a long page, one that takes the focus would send the page there. Every box
 * that scrolls also places what it holds (globals.css), or such words far
 * down a page would reach under the sheet around it. Straight in a grid or a
 * flex box it lies at the head of that box, so one that takes the focus goes
 * in a plain box of its own.
 */
export const VISUALLY_HIDDEN: CSSProperties = { position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" };

/**
 * Where a key moves focus in a row of tabs, the ARIA tab pattern with
 * automatic activation: Left and Right to the tab beside, wrapping at the
 * ends, Home and End to the first and the last. Null for any other key,
 * which the tab leaves alone.
 */
export function tabKeyIndex(key: string, index: number, count: number): number | null {
  if (count === 0) return null;
  if (key === "ArrowLeft") return (index - 1 + count) % count;
  if (key === "ArrowRight") return (index + 1) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
