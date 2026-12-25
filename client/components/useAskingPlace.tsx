import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { theme } from "../lib/theme.ts";

export type Box = { left: number; right: number; top: number; bottom: number };

/** How a button asks: grown into the space its row has free, in the box it had, or with a line under its row that asks for it. */
export type AskingWay = "grown" | "inBox" | "line";

const CLOSE = 1;
const near = (a: number, b: number) => Math.abs(a - b) <= CLOSE;

/**
 * Which way keeps the button under the finger that pressed it, and every
 * control beside it uncovered and where it was. `needs` is the question's
 * width in the button, `grown` where the button stands with it, and
 * `beside` the row's other controls before and after.
 */
export function askingWay(at: { was: Box; needs: number; grown: Box; row: Box; beside: readonly { was: Box; now: Box }[] }): AskingWay {
  const { was, grown, row } = at;
  if (at.needs <= was.right - was.left + CLOSE) return "inBox";
  const covers = grown.left <= was.left + CLOSE && grown.right >= was.right - CLOSE && near(grown.top, was.top);
  const fits = grown.left >= row.left - CLOSE && grown.right <= row.right + CLOSE;
  const still = at.beside.every((c) => near(c.was.left, c.now.left) && near(c.was.right, c.now.right) && near(c.was.top, c.now.top));
  return covers && fits && still ? "grown" : "line";
}

const CONTROLS = "button, a, input, select, textarea";

/** The box that holds the button and what stands beside it: past those that hold the button alone. */
function rowOf(button: Element): { row: Element; beside: Element[] } | null {
  let own = button;
  while (own.parentElement && own.parentElement.children.length === 1) own = own.parentElement;
  const row = own.parentElement;
  return row && { row, beside: [...row.children].filter((c) => c !== own && (c.matches(CONTROLS) || c.querySelector(CONTROLS) !== null)) };
}

/**
 * For a button that turns into its question, such as a trash can and
 * "Delete it?". The question is longer than the button was. In a row that
 * wraps it went to the next line, and the second tap landed on what slid
 * under the finger. Drawn over the row, it covered the button beside it.
 * So it asks in the button only where that moves and covers nothing.
 * Elsewhere the button keeps its box and its short word, and `line` says to
 * ask in an `AskingLine` after it.
 *
 * `note` belongs in the press, before it asks. A question that another
 * control asked is drawn as it comes, since no finger lies on this one.
 */
export function useAskingPlace(asks: boolean): { button: RefObject<HTMLButtonElement | null>; note(): void; line: boolean; box: CSSProperties | undefined } {
  const button = useRef<HTMLButtonElement>(null);
  const rest = useRef<{ was: Box; width: string; beside: { el: Element; was: Box }[] } | null>(null);
  const [kept, setKept] = useState<{ width: string; line: boolean } | null>(null);
  // Before the screen draws the question, so no one sees it try.
  useLayoutEffect(() => {
    const el = button.current;
    const before = rest.current;
    rest.current = null;
    const place = asks && el && before ? rowOf(el) : null;
    if (!el || !before || !place) return setKept(null);
    const grown = el.getBoundingClientRect();
    const beside = before.beside.map((c) => ({ was: c.was, now: c.el.getBoundingClientRect() }));
    const own = el.style.cssText;
    el.style.flex = "none";
    el.style.width = "max-content";
    const needs = el.getBoundingClientRect().width;
    el.style.cssText = own;
    const way = askingWay({ was: before.was, needs, grown, row: place.row.getBoundingClientRect(), beside });
    setKept(way === "grown" ? null : { width: before.width, line: way === "line" });
  }, [asks]);
  return {
    button,
    note() {
      const el = button.current;
      if (el && !asks) rest.current = { was: el.getBoundingClientRect(), width: getComputedStyle(el).width, beside: (rowOf(el)?.beside ?? []).map((c) => ({ el: c, was: c.getBoundingClientRect() })) };
    },
    line: asks && kept?.line === true,
    box: asks && kept ? { flex: "none", width: kept.width } : undefined,
  };
}

/**
 * The question of a button that keeps its short word, on a line of its own
 * under the row, which wraps. Not over it, where it would push the button
 * out from under the finger. The button's own name asks the same, so a
 * screen reader hears it once.
 */
export function AskingLine(props: { children: ReactNode }) {
  return (
    <span aria-hidden style={{ order: 1, flex: "1 0 100%", minWidth: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, color: theme.color.text }}>
      {props.children}
    </span>
  );
}
