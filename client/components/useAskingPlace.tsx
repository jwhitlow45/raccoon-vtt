import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { belowScrollBox, shiftScrollBox } from "../lib/reveal.ts";
import { theme } from "../lib/theme.ts";

/** What a button says while its question has a line of its own, so that it never only turns red. */
export const AGAIN = "Again?";

export type Box = { left: number; right: number; top: number; bottom: number };

/** How a button asks: grown into the space its row has free, in the box it had, or with a line under or over its row that asks for it. */
export type AskingWay = "grown" | "inBox" | "line";

/** The side of its row on which a question's own line stands. */
export type AskingSide = "under" | "over";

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

/**
 * Whether the question's line goes over the row. Under it, a line moves
 * nothing in a panel, but makes a sheet that fits its content rise, and the
 * button with it. There a line over the row moves nothing. `lifted` is how
 * far the button rose with the line under the row, and `grew` how much
 * taller the row is with it.
 */
export function lineGoesOver(lifted: number, grew: number): boolean {
  return lifted > grew / 2 + CLOSE;
}

/** Marks the line that asks for a button. */
export const ASKING_LINE = "data-asking-line";

const CONTROLS = "button, a, input, select, textarea";

/** The width a button would take to say what it says now on one line. */
function wordsWidth(button: HTMLElement): number {
  const own = button.style.cssText;
  button.style.flex = "none";
  button.style.width = "max-content";
  const { width } = button.getBoundingClientRect();
  button.style.cssText = own;
  return width;
}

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
 * Elsewhere the button keeps its box and says "Again?", or what it said
 * before where its box has no room for that, and `line` says to ask in an
 * `AskingLine` after it, and on which side of the row. Where the pane ends
 * at the row, a line under it would be out of sight, so it goes over the
 * row and the pane scrolls by as much, which leaves the button in place. One
 * that asks in fewer words than it had keeps its box too, else a tap on its
 * end would find nothing there.
 *
 * `note` belongs in the press, before it asks. A question that another
 * control asked is drawn as it comes, since no finger lies on this one.
 * `says` picks the button's words, and `worded` is false while those are
 * the ones it rests on, so a trash can knows to stay one. `name` is its name
 * while it asks: the words it shows and then the question, so that voice
 * control finds it by what is seen. `rest` is null for an icon.
 */
export function useAskingPlace(asks: boolean): {
  button: RefObject<HTMLButtonElement | null>;
  note(): void;
  says<T>(question: string, rest: T): T | string;
  worded: boolean;
  name(question: string, rest: string | null): string | undefined;
  line: AskingSide | null;
  box: CSSProperties | undefined;
} {
  const button = useRef<HTMLButtonElement>(null);
  const rest = useRef<{ was: Box; width: string; height: string; row: number; beside: { el: Element; was: Box }[] } | null>(null);
  // "Again?" is a hair wider than "Drop it", so where it has no room it gets most of the padding: "snug".
  const [kept, setKept] = useState<{ top: number; wide: number; width: string; height: string; row: number; line: AskingSide | null; again: "roomy" | "snug" | null } | null>(null);
  const scrollBack = useRef<(() => void) | null>(null);
  // Before the screen draws the question, so no one sees it try.
  useLayoutEffect(() => {
    scrollBack.current?.();
    scrollBack.current = null;
    const el = button.current;
    const before = rest.current;
    rest.current = null;
    const place = asks && el && before ? rowOf(el) : null;
    if (!el || !before || !place) return setKept(null);
    const grown = el.getBoundingClientRect();
    const beside = before.beside.map((c) => ({ was: c.was, now: c.el.getBoundingClientRect() }));
    const way = askingWay({ was: before.was, needs: wordsWidth(el), grown, row: place.row.getBoundingClientRect(), beside });
    setKept(way === "grown" ? null : { top: before.was.top, wide: before.was.right - before.was.left, width: before.width, height: before.height, row: before.row, line: way === "line" ? "under" : null, again: way === "line" ? "roomy" : null });
  }, [asks]);
  useLayoutEffect(() => {
    const el = button.current;
    const place = kept?.line && el ? rowOf(el) : null;
    if (!kept || !el || !place) return;
    const lifted = kept.top - el.getBoundingClientRect().top;
    if (kept.line === "over" && lifted < -CLOSE) scrollBack.current ??= shiftScrollBox(el, -lifted);
    const asking = place.row.querySelector<HTMLElement>(`[${ASKING_LINE}]`);
    const over = kept.line === "under" && (lineGoesOver(lifted, place.row.getBoundingClientRect().height - kept.row) || (asking !== null && belowScrollBox(asking) > CLOSE));
    const tight = kept.again !== null && wordsWidth(el) > kept.wide + CLOSE;
    if (over || tight) setKept({ ...kept, line: over ? "over" : kept.line, again: !tight ? kept.again : kept.again === "roomy" ? "snug" : null });
  }, [kept]);
  const line = asks && kept ? kept.line : null;
  const worded = asks && (line === null || (kept?.again ?? null) !== null);
  return {
    button,
    says: (question, rest) => (!worded ? rest : line === null ? question : AGAIN),
    worded,
    name: (question, rest) => (!asks ? undefined : line === null ? question : worded ? `${AGAIN} ${question}` : rest === null ? question : `${rest}. ${question}`),
    note() {
      const el = button.current;
      const place = el && !asks ? rowOf(el) : null;
      if (!el || !place) return;
      const { width, height } = getComputedStyle(el);
      rest.current = { was: el.getBoundingClientRect(), width, height, row: place.row.getBoundingClientRect().height, beside: place.beside.map((c) => ({ el: c, was: c.getBoundingClientRect() })) };
    },
    line,
    box: asks && kept ? { flex: "none", width: kept.width, minHeight: kept.height, ...(kept.again === "snug" ? { padding: `0 ${theme.space(1)}px` } : null) } : undefined,
  };
}

/**
 * The question of a button that has no room for it, on a line of its own
 * in the row, which wraps. The button's own name asks the same, so a screen
 * reader hears it once.
 */
export function AskingLine(props: { side: AskingSide; children: ReactNode }) {
  return (
    <span aria-hidden {...{ [ASKING_LINE]: "" }} style={{ order: props.side === "over" ? -1 : 1, flex: "1 0 100%", minWidth: 0, fontSize: theme.font.body14, lineHeight: theme.leading.body, color: theme.color.text }}>
      {props.children}
    </span>
  );
}
