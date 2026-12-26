import type { CSSProperties } from "react";
import { measureWords } from "../../canvas/measureText.ts";
import { theme } from "../../lib/theme.ts";

/** A word too long to ask for a line of its own on the smallest phone, so it may break anywhere. */
const LONG_WORD = /\S{13,}/;

/**
 * For a name in a row that wraps: it breaks between its words alone, and its
 * box, with a least width of `min-content`, is never narrower than the
 * longest of them, so what stands beside it goes under it first. Hyphens
 * would make a word's half that least width.
 */
export function wholeWords(name: string): CSSProperties {
  return { overflowWrap: LONG_WORD.test(name) ? "anywhere" : "break-word", hyphens: "manual" };
}

/*
 * How a creature's row in Initiative is built. Beside the name stand its
 * picture, a tie's drag handle, the value and the options' dots, which on a
 * narrow phone with large text leave the name no room at all. There the name
 * and the picture take the row's whole first line, and the rest stands under
 * them ("over"). The widths decide, not the window: the same row stands in a
 * side panel and in a sheet.
 */
export type RowBuild = "beside" | "over";

/** The gap between two things in a row's line. */
export const ROW_GAP = theme.space(2);
/** The value box's width. */
export const VALUE_BOX_PX = 52;
/** What a value box that is being typed in takes more: the sign's button and the gap after it. */
const TYPING_PX = theme.touch + theme.space(1);

/** How far a tie's drag handle stands out into the page's side padding, and what it takes of the line. Its sign is narrow, so its tap area lies out there and up to the row's box, and the name gets the room. */
export const HANDLE_OUT = theme.space(3);
export const HANDLE_PX = theme.touch - HANDLE_OUT;

/** A row's own box around its picture and its name: its edges and its padding. */
export const ROW_BOX = { edge: theme.line.strong, pad: theme.space(2) } as const;

/** What stands in a row's line beside the name. `end` is what follows the row's button, with the gaps in it and none before it. */
export type RowParts = { linePx: number; picturePx: number; handle: boolean; end: number };

/** The controls after a row's button: the value and the dots. */
export function endPx(dotsPx: number, typing: boolean): number {
  return VALUE_BOX_PX + ROW_GAP + dotsPx + (typing ? TYPING_PX : 0);
}

/** The room a row's line leaves a name beside all of it. */
export function nameRoom(parts: RowParts): number {
  const handle = parts.handle ? HANDLE_PX : 0;
  return parts.linePx - handle - 2 * (ROW_BOX.edge + ROW_BOX.pad) - parts.picturePx - ROW_GAP - ROW_GAP - parts.end;
}

/** A name as a row draws it: a number at its end stays with the word before it, since "1" alone on a line looks like a value of its own. */
export function rowName(name: string): string {
  return name.replace(/\s+(\d+)$/, "\u00a0$1");
}

/** How many lines a name takes in a room this wide with every word whole, or Infinity where one is wider than the room. */
export function nameLines(name: string, room: number, widthOf: (text: string) => number): number {
  const space = widthOf(" ");
  let lines = 1;
  let at = 0;
  for (const word of rowName(name.trim()).split(/[^\S\u00a0]+/)) {
    const px = widthOf(word);
    if (px > room) return Infinity;
    if (at > 0 && at + space + px > room) {
      lines += 1;
      at = px;
    } else at += (at > 0 ? space : 0) + px;
  }
  return lines;
}

/** The most lines a name takes beside the rest. A third is as tall as the name over it, and harder to read. */
const MOST_LINES = 2;
/** What a browser's own rounding may take of a line. */
const ROUNDING = 1;

/** Bold, as on its turn, so a row keeps its build as the turn comes to it. */
const inBold = (fontPx: number) => (text: string) => measureWords(text, fontPx, theme.weight.bold);

/** Whether a name stands whole in this room, no word broken. */
export function nameFits(name: string, room: number, fontPx: number, widthOf: (text: string) => number = inBold(fontPx)): boolean {
  return nameLines(name, room - ROUNDING, widthOf) <= MOST_LINES;
}

/**
 * What a name of two lines leaves free of its room beside the rest. The
 * words of the row's state wrap under it in that same room, and in one its
 * longest word all but fills the row is higher than with the name over the
 * rest.
 */
const SPARE = theme.space(2);

/** The build of a row. One whose line is not measured yet (0) has its name beside. */
export function rowBuild(name: string, parts: RowParts, fontPx: number, widthOf: (text: string) => number = inBold(fontPx)): RowBuild {
  if (parts.linePx <= 0) return "beside";
  const room = nameRoom(parts);
  return nameLines(name, room - ROUNDING, widthOf) === 1 || nameFits(name, room - SPARE, fontPx, widthOf) ? "beside" : "over";
}

/** A name cut to a room, with as many letters as fit before its dots and no space there, so what follows it stands right after them. */
export function cutName(name: string, room: number, widthOf: (text: string) => number): string {
  if (widthOf(name) <= room) return name;
  const letters = [...name];
  for (let n = letters.length - 1; n > 0; n--) {
    const cut = `${letters.slice(0, n).join("").trimEnd()}…`;
    if (widthOf(cut) <= room) return cut;
  }
  return "…";
}
