import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { DiceRoll } from "#shared/model.ts";
import { typingNow } from "../../lib/keyboardField.ts";
import { theme } from "../../lib/theme.ts";
import { effectiveZoom } from "../device/layout.ts";
import { linePinned, ROW } from "./chipsRoom.ts";
import { answerVerdict, rollVerdict, type RecentRow } from "./logic.ts";
import { testLabel } from "./options.ts";

/**
 * The Dice panel's room for its newest roll, which holds still: a result
 * that comes, grows or goes never moves the field, Roll and the quick dice
 * under it, nor an option further down, except where the roll or the field
 * would go out of sight. How much of the panel the roll may take is
 * chipsRoom.ts.
 *
 * The room is the first row of the panel's grid, given in px, and the
 * pinned box stands in it. The two are apart, so a box that shrank never
 * covers the panel with an empty box. What it leaves of the room goes to
 * the rolls before it, under it (shareRoom). Everything here is in the
 * panel's own px.
 */

/** The field, its line and the quick dice, which stand first under the newest roll: what the panel keeps in sight before it keeps room for a roll. */
const FIRST_ROWS = 3 * ROW;

/** The panel's custom property for the room's height (DicePanel.tsx). */
export const ROLL_ROOM = "--rvtt-roll-room";
/** The height of the earlier rolls' list in the room, and the room over the newest roll that stays empty (Roller.tsx LastResult). */
export const ROLL_LIST = "--rvtt-roll-list";
export const ROLL_ABOVE = "--rvtt-roll-above";

/** An earlier roll's line in the room: no less than this, and no more where a few of them have much room. */
const LEAST_EARLIER = theme.space(8);
const MOST_EARLIER = theme.touch;

/**
 * How the room the newest roll leaves, `left`, is shared. The `earlier`
 * rolls stand right under it, as many as fit whole, and share the height
 * between them. Where there are too few to fill it the rest stands over
 * the newest roll, so the results always end right at the field.
 */
export function shareRoom(left: number, earlier: number): { lines: number; list: number; above: number } {
  const lines = Math.min(earlier, Math.floor(left / LEAST_EARLIER));
  const list = Math.min(left, lines * MOST_EARLIER);
  return { lines, list, above: left - list };
}

/** A roll before the newest one, as its line in the room shows it. An answer's dice carry no label of their own. */
export type EarlierRoll = { key: string; rolls: DiceRoll[]; label?: string; verdict: string | null };

/**
 * The viewer's own rolls before the newest one, newest first, of the rows
 * Recent rolls lists. `newest` holds the lines of the roll that stands over
 * them, none while it waits or its dice fly. `sent` says whether this page
 * sent an answer's tag, since an answer's line does not name its roller.
 */
export function earlierRolls(rows: readonly RecentRow[], newest: readonly string[], me: string | null, sent: (tag: string) => boolean): EarlierRoll[] {
  const at = rows.findIndex((row) => row.ids.some((id) => newest.includes(id)));
  return rows.slice(at + 1).flatMap((row): EarlierRoll[] => {
    if (row.kind === "dice" && row.by === me) return [{ key: row.key, rolls: row.rolls, verdict: rollVerdict(row.rolls[0]!, row) }];
    if (row.kind !== "answer" || !row.line.dice || row.line.tag === undefined || !sent(row.line.tag)) return [];
    const { test, choice = 0, dice, result } = row.line;
    const asked = test.choices[choice];
    return [{ key: row.key, rolls: [dice], ...(asked ? { label: testLabel({ kind: test.kind, ...asked }) } : {}), verdict: answerVerdict(dice, result) }];
  });
}

/** The newest roll as it last stood: its room, its box's height, whether that was pinned over the panel's top, and the width both were measured at. */
export type Stood = { room: number; drawn: number; pinned: boolean; width: number };

/** What the next room is decided from. */
export type Standing = Omit<Stood, "room"> & {
  was: Stood | null;
  /** The height the panel shows of its content. */
  scroller: number;
  scrollTop: number;
  /** The field row's top in the panel's view, before the room changes. */
  field: number;
};

/**
 * The roll's room now, and where the panel's scroller goes with it.
 *
 * With the field in view the room never shrinks, as long as the field, its
 * line and the quick dice stay whole under it. Once the person has scrolled
 * past the field nothing would hold still but a room out of sight,
 * so the room follows the box, and the scroller follows the room, as scroll
 * anchoring would where the browser has it.
 *
 * Another width wraps the chips anew, so the old height says nothing.
 */
export function rollRoom(now: Standing): { room: number; scrollTop: number } {
  const { was, drawn, scrollTop } = now;
  if (was === null) return { room: drawn, scrollTop };
  const kept = was.width === now.width ? was.room : 0;
  const most = now.scroller - FIRST_ROWS;
  const past = now.field < (was.pinned ? was.drawn : 0) - 0.5;
  if (past) {
    const room = Math.max(drawn, Math.min(kept - scrollTop, most));
    return { room, scrollTop: Math.max(0, scrollTop + room - was.room) };
  }
  const room = Math.max(drawn, Math.min(kept, most));
  if (!now.pinned) return { room, scrollTop };
  // Scrolled a little into the room, a box that grows in it would cover the field: back by what it needs.
  const gap = now.field + scrollTop - was.room;
  return { room, scrollTop: Math.min(scrollTop, Math.max(0, room + gap - drawn)) };
}

/** Keeps the newest roll's room (rollRoom) while the panel is `shown` and the roll's box is `drawn`, and says how many of the `earlier` rolls fit in it. `box` is that box, in the panel's grid right over the roller, whose first row is the field's. */
export function useRollRoom(box: RefObject<HTMLElement | null>, shown: boolean, drawn: boolean, earlier: number): number {
  const [lines, setLines] = useState(0);
  const count = useRef(earlier);
  count.current = earlier;
  const stood = useRef<Stood | null>(null);
  const held = useRef<HTMLElement | null>(null);
  const settled = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (!drawn) {
      // With no box the roller is the grid's first row, which is no roll's.
      for (const name of [ROLL_ROOM, ROLL_LIST, ROLL_ABOVE]) held.current?.style.removeProperty(name);
      stood.current = null;
      return;
    }
    const el = box.current;
    const panel = el?.closest<HTMLElement>("[data-dice-panel]");
    const scroller = el?.closest<HTMLElement>("[data-pane-body]");
    const roller = el?.nextElementSibling;
    if (!shown || !el || !panel || !scroller || !roller || typeof ResizeObserver === "undefined") return;
    held.current = panel;
    const settle = () => {
      if (scroller.clientHeight === 0) return;
      const zoom = effectiveZoom(scroller);
      const was = stood.current;
      // In whole px, as a scroll is: a fraction would move what should hold still.
      const now = { drawn: Math.ceil(el.getBoundingClientRect().height / zoom - 0.05), pinned: linePinned(el), width: el.offsetWidth };
      const next = rollRoom({
        ...now,
        was,
        scroller: scroller.clientHeight,
        scrollTop: scroller.scrollTop,
        field: (roller.getBoundingClientRect().top - scroller.getBoundingClientRect().top) / zoom,
      });
      stood.current = { ...now, room: next.room };
      const share = shareRoom(next.room - now.drawn, count.current);
      setLines(share.lines);
      panel.style.setProperty(ROLL_LIST, `${share.list}px`);
      panel.style.setProperty(ROLL_ABOVE, `${share.above}px`);
      if (next.room === was?.room && next.scrollTop === scroller.scrollTop) return;
      // Where the browser has scroll anchoring it would scroll as well. Read with that off, the new layout leaves this the only mover.
      const anchoring = scroller.style.overflowAnchor;
      scroller.style.overflowAnchor = "none";
      panel.style.setProperty(ROLL_ROOM, `calc(${next.room}px - var(--pane-pad-top, 0px))`);
      void scroller.scrollHeight;
      if (scroller.scrollTop !== next.scrollTop) scroller.scrollTop = next.scrollTop;
      scroller.style.overflowAnchor = anchoring;
    };
    settled.current = settle;
    const observer = new ResizeObserver(settle);
    observer.observe(el);
    // A panel made shorter, as by the on-screen keyboard or the bar between two panels, has less room to keep.
    observer.observe(scroller);
    // A room that a scroll took out of sight goes as that scroll ends, so it is not there on the way back.
    scroller.addEventListener("scrollend", settle);
    return () => {
      settled.current = null;
      observer.disconnect();
      scroller.removeEventListener("scrollend", settle);
      // A panel shown again starts at the box it has then.
      if (stood.current) stood.current = { ...stood.current, width: -1 };
    };
  }, [box, shown, drawn]);
  // The observer comes only before the next paint, and what scrolls the panel to a row may read it sooner. In a microtask, since the chips find the height they may take right after this commit (chipsRoom.ts), and a taller box before that would leave too much room.
  useLayoutEffect(() => queueMicrotask(() => settled.current?.()));
  return lines;
}

/** Whether an empty line of `line` px leaves the field, its line and the quick dice whole under it. */
export function emptyLineFits(scroller: number, line: number): boolean {
  return scroller - line >= FIRST_ROWS;
}

/**
 * Whether the line stands in the panel before its first roll, so that roll
 * moves nothing. Asked anew as the panel changes its size, but not while
 * somebody types: the on-screen keyboard shortens the panel, and a line
 * that left just then would move the field under the finger.
 */
export function useEmptyLine(panel: RefObject<HTMLElement | null>, line: number): boolean {
  const [fits, setFits] = useState(true);
  useLayoutEffect(() => {
    const scroller = panel.current?.closest<HTMLElement>("[data-pane-body]");
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      if (scroller.clientHeight === 0 || typingNow()) return;
      setFits(emptyLineFits(scroller.clientHeight, line + theme.line.border + (parseFloat(getComputedStyle(scroller).paddingTop) || 0)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [panel, line]);
  return fits;
}
