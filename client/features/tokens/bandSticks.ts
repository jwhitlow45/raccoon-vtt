import type { Size } from "../../lib/camera.ts";
import { steadySize, type SteadySize } from "../device/layout.ts";

/*
 * When a creature's quick band (QuickBand.tsx) sticks to the top of its
 * panel, and how much of the panel it then covers, as plain functions for
 * node --test. Every length is in the scroll area's own px, so the
 * interface size needs no sums of its own.
 */

/**
 * Room kept for the roll header (features/dice/BlockHeader.tsx) over the
 * band. It is fixed rather than read, since the header stands only from
 * the first roll on: a band that stuck without it would come loose under
 * the finger that rolled.
 */
const ROLL_HEADER_ROOM = 60;

/** The least of the scroll area a stuck band leaves under it. */
const LEFT_UNDER = 88;

/**
 * Whether a band sticks: its resting height and the roll header's room take
 * at most two fifths of the scroll area. `band` is the height with nothing
 * typed and no fight line, so a rolled amount or a preview never changes
 * the answer. In whole numbers, since 0.4 is not one a computer holds.
 */
export function bandSticks(band: number, room: number): boolean {
  return room > 0 && (band + ROLL_HEADER_ROOM) * 5 <= room * 2;
}

/** The most a stuck band may take of the scroll area as it is now. Past it the band scrolls inside itself. */
export function bandMost(room: number): number {
  return Math.max(0, room - LEFT_UNDER);
}

/**
 * What of the scroll area's top a stuck band covers past the scroll
 * padding, for what stands below it (globals.css, lib/reveal.ts
 * coveredTop). The band stands under the roll header, or before the first
 * roll under the panel's padding, which its strip covers and the scroll
 * padding does not yet count.
 */
export function bandCovers(m: { band: number; header: number; padTop: number; scrollPadding: number }): number {
  return Math.max(0, Math.max(m.header, m.padTop) + m.band - m.scrollPadding);
}

/**
 * How far the panel scrolls along as the band's height changes by `by`, so
 * that what the person sees below the band stays where it is: a rolled
 * amount that comes or goes never moves a button from under a finger
 * (D-261223-012). `held` is true while the band stands still however far
 * the panel scrolls: it sticks at the top already, or lies wholly above
 * what shows.
 *
 * A band that is not held moves up as the panel scrolls along, so while an
 * amount is half typed in it (`typing`) it keeps its own place instead, and
 * its Apply button stays under the finger. `pushed` adds up what it pushed
 * down that way. As the band shrinks again, that much comes back first,
 * with no scroll.
 */
export function scrollAlong(m: { by: number; held: boolean; typing: boolean; pushed: number }): { along: number; pushed: number } {
  if (m.by > 0) return m.typing && !m.held ? { along: 0, pushed: m.pushed + m.by } : { along: m.by, pushed: m.pushed };
  const back = Math.min(-m.by, m.pushed);
  return { along: m.held ? m.by : m.by + back, pushed: m.pushed - back };
}

/** What is left of `along` once the panel has already scrolled by `done` in the same frame. A scroll the other way, or past it, is someone else's and stays. */
export function leftToScroll(along: number, done: number): number {
  return along > 0 ? Math.max(0, along - Math.max(0, done)) : Math.min(0, along - Math.min(0, done));
}

/** What the band reads of its panel as it decides. */
export type BandRead = {
  /** The scroll area as it is now. */
  size: Size;
  /** The band's resting height. */
  band: number;
  /** A field in the panel that opens an on-screen keyboard has focus, or a press on the band that took it from one has not ended (QuickBand.tsx). */
  typing: boolean;
  /** The device's main pointer is a finger. A computer opens no on-screen keyboard, so there a shorter area is one to read. */
  touch: boolean;
  /** The sheet's state and the split between two panels (panelShape). A change of either is no keyboard. */
  shape: string;
};

export type BandHold = {
  sticks: boolean;
  /** The scroll area the choice counts with, held while a keyboard makes it shorter. */
  area: SteadySize;
  shape: string;
  /** The sheet or the split changed while someone typed, so the area is read afresh once they stop. */
  afresh: boolean;
};

/**
 * The band's choice as the panel measures `read`. The area is held as the
 * room's own size is (features/device/layout.ts steadySize): on a touch
 * device one that only grew shorter while a field in the panel has focus
 * counts at its old height, and goes on counting so after a tap on Apply,
 * until it grows back or changes width. A sheet expanded or brought back
 * and a moved split change the area for good, so they are read as they
 * are, once no field has focus. Either way a band that sticks never comes
 * loose under a field being typed in.
 */
export function holdBand(kept: BandHold | null, read: BandRead): BandHold {
  const { size, shape } = read;
  if (kept === null) return { sticks: bandSticks(read.band, size.height), area: { size, held: false }, shape, afresh: false };
  const typing = read.touch && read.typing;
  const sameWidth = size.width === kept.area.size.width;
  const changed = kept.afresh || shape !== kept.shape;
  const waits = changed && typing && sameWidth;
  const area: SteadySize = waits ? (kept.area.held ? kept.area : { size: kept.area.size, held: true }) : changed ? { size, held: false } : steadySize(kept.area, size, typing);
  const sticks = bandSticks(read.band, area.size.height) || (kept.sticks && typing && sameWidth);
  if (sticks === kept.sticks && area === kept.area && shape === kept.shape && waits === kept.afresh) return kept;
  return { sticks, area, shape, afresh: waits };
}

/** The marks the panel's surroundings wear: the sheet's state (components/Sheet.tsx) and the split's place (pages/Room.tsx). */
const SHAPE_MARKS = ["data-rvtt-sheet", "data-split-room"] as const;

/** The sheet's state and the split around `scroller`, as one word that changes with either. */
export function panelShape(scroller: Pick<Element, "closest">): string {
  return SHAPE_MARKS.map((mark) => scroller.closest(`[${mark}]`)?.getAttribute(mark) ?? "").join("|");
}
