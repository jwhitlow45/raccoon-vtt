import type { Size } from "../../lib/camera.ts";
import { cutName, wrapWhole, type Measure } from "../../lib/boardText.ts";
import { theme } from "../../lib/theme.ts";
import { UI_SCALES, type UiScale } from "../device/fit.ts";
import type { BarButton } from "./logic.ts";
import { BAR } from "./tvLooks.ts";
import { HANDOUT_PER_SIZE, sizeFor, TV_BUTTON_HEIGHT, TV_SIGN, TV_TEXT } from "./tvType.ts";

/*
 * How a handout's words, its picture and its bar share the page they stand
 * on, the display's own box clear of a phone's notch and home bar. What
 * does not fit gives way in this order: the size of the letters, then the
 * title's lines, then the picture. Close never does.
 */

/** Beside and between the three rows, and the same where there is no room for a title. */
const LOOSE = { side: theme.space(4), gap: theme.space(3) };
const TIGHT = { side: theme.space(2), gap: theme.space(2) };
/** From the title to the line under it. */
export const TITLE_GAP = theme.space(1);

/** The least of the page's height the picture keeps before the title gives up a line, and then its last one. */
const PICTURE_SHARE = 0.4;

const lineOf = (px: number) => px * theme.leading.tight;

/** The most lines a title takes, which an upright phone needs for a long one. */
const TITLE_LINES = 4;

/** How many lines of title fit over `rest` px of the line under it and the bar, at a text size of `size`. */
export function handoutTitleLines(height: number, rest: number, size: number): number {
  const spare = (1 - PICTURE_SHARE) * height - 2 * (LOOSE.side + LOOSE.gap) - TITLE_GAP - rest;
  // A hair over, as 0.6 of a height is seldom a whole number in floating point.
  return Math.max(0, Math.min(TITLE_LINES, Math.floor(spare / lineOf(TV_TEXT.title * size) + 1e-9)));
}

/** Between the two parts of the line under the title, which stand on a line each, without it, where one has no room for both. */
export const UNDER_JOIN = " · ";

/** From a button's sign to its words, and between two buttons. */
export const barGap = (size: number): number => theme.space(2) * size;

type MeasureWords = (text: string, px: number, weight: number) => number;

/** How wide a button of the bar draws with its words. A box has its edges around its sides, and Close has none (lib/kindLooks.ts). */
export function barButtonWidth(is: BarButton, size: number, measure: MeasureWords): number {
  const sides = 2 * theme.space(4) * size + (is === "close" ? 0 : 2 * theme.line.border);
  return sides + TV_SIGN * size + barGap(size) + Math.ceil(measure(BAR[is].words, TV_TEXT.body * size, theme.weight.strong));
}

/** The width of the bar's buttons in a row: Close with its words, and the two that step the pages with theirs or as icons alone. */
function barWidth(pages: number, size: number, iconsAlone: boolean, measure: MeasureWords): number {
  const close = barButtonWidth("close", size, measure);
  if (pages < 2) return close;
  const steps = iconsAlone ? 2 * TV_BUTTON_HEIGHT * size : barButtonWidth("previous", size, measure) + barButtonWidth("next", size, measure);
  return steps + close + 2 * barGap(size);
}

/**
 * A title on at most `most` lines, its last one cut with dots where it is
 * longer. Each line is measured and drawn on its own, so a cut one stands
 * in the middle as a whole one does. A browser's own dots
 * (-webkit-line-clamp) leave it up to a letter to one side.
 */
export function titleLines(title: string, most: number, width: number, px: number, measure: Measure): string[] {
  const whole = wrapWhole(title, undefined, width, most, px, measure);
  if (whole || most === 0) return whole ?? [];
  const lines: string[] = [];
  let rest = title.trim();
  while (lines.length < most - 1) {
    const line = firstLine(rest, (text) => measure(text, px) <= width);
    lines.push(line);
    rest = rest.slice(line.length).trimStart();
  }
  lines.push(cutName(rest, undefined, width, px, measure, 1) ?? "…");
  return lines;
}

/** As many of the text's words as fit a line, or of its letters where its first word is longer than one. */
function firstLine(text: string, fits: (text: string) => boolean): string {
  let end = 0;
  for (const space of text.matchAll(/\s+|$/g)) {
    if (!fits(text.slice(0, space.index))) break;
    end = space.index;
  }
  if (end > 0) return text.slice(0, end);
  const letters = [...text];
  let n = letters.length;
  while (n > 1 && !fits(letters.slice(0, n).join(""))) n--;
  return letters.slice(0, n).join("");
}

export type HandoutFit = {
  /** The Text size its words and its bar draw at. */
  size: UiScale;
  /** The title's lines as they draw, none where the picture needs their room. */
  title: string[];
  /** Whether the two parts of the line under it stand on a line each. */
  twoUnder: boolean;
  side: number;
  gap: number;
  /** Whether the two that step the pages show their icons alone. */
  iconsAlone: boolean;
};

/** What a page this large has room for, at the Text size somebody picked, or all of it where nothing is laid out yet. */
export function handoutFit(input: { page: Size | null; picked: UiScale; title: string; under: readonly string[]; pages: number; measure: MeasureWords }): HandoutFit {
  const { page, picked, pages, measure } = input;
  if (!page || !(page.width > 0)) return { size: picked, title: [input.title], twoUnder: false, ...LOOSE, iconsAlone: false };
  const room = page.width - 2 * LOOSE.side;
  const most = Math.min(picked, sizeFor(page.height, HANDOUT_PER_SIZE));
  const least = Math.min(picked, 1);
  const size = UI_SCALES.findLast((s) => s <= most && s >= least && barWidth(pages, s, true, measure) <= room) ?? (least as UiScale);
  const twoUnder = input.under.length > 1 && measure(input.under.join(UNDER_JOIN), TV_TEXT.body * size, theme.weight.regular) > room;
  const lines = handoutTitleLines(page.height, (twoUnder ? 2 : 1) * lineOf(TV_TEXT.body * size) + TV_BUTTON_HEIGHT * size, size);
  const title = titleLines(input.title, lines, room, TV_TEXT.title * size, (text, px) => measure(text, px, theme.weight.bold));
  return { size, title, twoUnder, ...(title.length > 0 ? LOOSE : TIGHT), iconsAlone: barWidth(pages, size, false, measure) > room };
}
