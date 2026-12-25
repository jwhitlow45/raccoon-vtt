import { EDGE } from "../canvas/barDock.ts";
import { NOTICE_LINE, NOTICE_ROOM } from "../components/Notice.tsx";
import { risesAnew, ROSE_ATTR } from "../components/rowsInPlace.ts";
import { focusThere, pageHome } from "../lib/opener.ts";

/*
 * Which of the notices that last show over the map, and how tall each may
 * grow. On a phone held sideways a notice took all of the map between the
 * bars, and a tool's options lay over its buttons, so nobody could put it
 * away. The person has the tool out to work on the map, so the map comes
 * first there, and the notice is back once the tool is put away. With no
 * tool's options out, two notices at once ran over the toolbar, so the
 * later one waits for the first.
 *
 * "You are offline" and "Thorn is dying" are no tips: whoever goes on
 * drawing has to know. So one of these stands in one line also where that
 * leaves less than half the map, alone, and wherever notices wait for room
 * they come before the others (D-261225-398).
 */

/**
 * `px` is the height the notices have together. `waits` says which stay
 * unseen where they do not fit: those after the first, any past that height,
 * or all of them but one urgent one, which may have `row` px.
 */
export type NoticesRoom = { px: number; row: number; waits: "later" | "past" | "all" };

/**
 * The notices' room, in the chrome's own px. `map` is the height between
 * the top bars and the toolbar, `above` what "Viewing as Pat" takes of it
 * over them, `row` the options' row where it stands at the map's foot, and
 * `controls` how far up the options reach with a reading or a warning in
 * their line. The notices end above both. Where even one of a single line
 * would leave less than half the map that the bars and the row leave, all
 * but an urgent one wait. That one ends above the reading too where it
 * fits there, and else above the row alone (`row`), over the reading, which
 * then hides from sight as a hint does (Room.tsx overNotice).
 */
export function noticesRoom(input: { map: number; above: number; row: number; controls: number }): NoticesRoom {
  const { map, above, row, controls } = input;
  const options = Math.max(row, controls);
  const left = map - above - options;
  const px = (room: number) => Math.max(0, room - 2 * EDGE);
  return { px: px(left), row: px(map - above - row), waits: options === 0 ? "later" : left - NOTICE_LINE < (map - row) / 2 ? "all" : "past" };
}

/** A notice as `fitNotices` asks for it: its height where it may grow to `room`, 0 for one that draws nothing, whether it was opened with More, and whether it is urgent. */
export type FittedNotice = { height(room: number): number; opened: boolean; urgent: boolean };

/**
 * The room of each notice, or null for one that waits. At every height the
 * urgent ones come first and then the others, both from the top, so more
 * room never puts a tip in the place of "Thorn is dying". Each grows into
 * what those before it leave, and one after a notice too tall for that still
 * shows. One opened with More never waits for another, or More would take
 * it from under the finger: where it does not fit beside them, it has the
 * room alone until Less. Where all wait, one urgent notice does so only with
 * no room for a line between the bars and the options' row, as on the
 * smallest phone held sideways in a fight.
 */
export function fitNotices(notices: readonly FittedNotice[], room: NoticesRoom): (number | null)[] {
  const urgent = notices.filter((n) => n.urgent);
  if (room.waits === "all") {
    const one = urgent.find((n) => n.opened) ?? urgent[0];
    const own = [room.px, room.row].find((px) => one && one.height(px) <= px + 0.5) ?? null;
    return notices.map((n) => (n === one ? own : null));
  }
  let taken = 0;
  const rooms = new Map<FittedNotice, number>();
  for (const notice of [...urgent, ...notices.filter((n) => !n.urgent)]) {
    const own = Math.max(0, room.px - taken);
    const height = notice.height(own);
    const first = room.waits === "later" && taken === 0;
    if (height > own + 0.5 && !first) {
      if (notice.opened) return notices.map((n) => (n === notice ? room.px : null));
      continue;
    }
    rooms.set(notice, own);
    if (height > 0) taken += height + EDGE;
  }
  return notices.map((n) => rooms.get(n) ?? null);
}

/** On a notice that waits. It keeps its words for a screen reader and its size to be measured, and takes no room, press or focus (globals.css). */
export const NOTICE_WAITS = "data-rvtt-notice-waits";

/** On a notice that says so itself: "You are offline" (Room.tsx Banner) and a character who is dying (LifeNotice.tsx). */
export const NOTICE_URGENT = "data-rvtt-notice-urgent";

/** The notices in the stack, each of a player's fallen characters for itself. */
export function noticesIn(stack: HTMLElement): HTMLElement[] {
  return ([...stack.children] as HTMLElement[]).flatMap((el) => (el.hasAttribute("data-rvtt-life-notices") ? ([...el.children] as HTMLElement[]) : [el]));
}

/**
 * Marks the notices that wait, gives the others their room, and returns
 * those that show. Their heights decide it, which only the page knows, so
 * it is set on the page and not in each notice's own render. Focus on one
 * that starts to wait goes to the map, where the person's tool is, never to
 * the page.
 */
export function settleNotices(stack: HTMLElement, room: NoticesRoom, zoom: number): HTMLElement[] {
  const notices = noticesIn(stack);
  const rooms = fitNotices(
    notices.map((el) => {
      const opened = part(el, "[data-rvtt-notice-opened]") !== null;
      const height = (px: number) => {
        if (opened) growTo(el, `${px}px`);
        return el.getBoundingClientRect().height / zoom + (opened ? 0 : rowsUnder(el));
      };
      return { height, opened, urgent: el.hasAttribute(NOTICE_URGENT) };
    }),
    room,
  );
  return notices.filter((el, i) => {
    const own = rooms[i] ?? null;
    if (own !== null) {
      growTo(el, `${own}px`);
      if (el.hasAttribute(NOTICE_WAITS)) {
        el.removeAttribute(NOTICE_WAITS);
        // Back by itself, it covers what a finger was on its way to, as at its first showing.
        const card = part(el, `[${ROSE_ATTR}]`);
        if (card) risesAnew(card);
      }
      return true;
    }
    // At its own height, so the next measure sees how much it needs.
    growTo(el, "100vh");
    if (!el.hasAttribute(NOTICE_WAITS)) {
      if (el.contains(document.activeElement)) focusThere(pageHome(el));
      el.setAttribute(NOTICE_WAITS, "");
    }
    return false;
  });
}

function growTo(el: HTMLElement, room: string): void {
  if (el.style.getPropertyValue(NOTICE_ROOM) !== room) el.style.setProperty(NOTICE_ROOM, room);
}

const part = (el: HTMLElement, selector: string) => (el.matches(selector) ? el : el.querySelector<HTMLElement>(selector));

/** How much of a notice with its buttons in rows is scrolled out of sight, its buttons first. Cut, it has to fit whole. */
function rowsUnder(el: HTMLElement): number {
  const rows = part(el, "[data-notice-rows]");
  return rows === null ? 0 : Math.max(0, rows.scrollHeight - rows.clientHeight);
}
