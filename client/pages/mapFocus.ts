import { scopeSlot } from "../state/scope.ts";

/**
 * The map's focus target, which Room draws over the map: it takes focus
 * from script only, never by Tab or a tap, for when the control that had
 * focus goes away and nothing near it is left to take it, such as the
 * DM's last roll card closing (features/rolls/DmDesk.tsx). Focus that fell
 * to the page left a screen reader nowhere and sent the next Tab back to
 * the page's start. On the map, the next Tab goes on to the tool options
 * and the toolbar beside it.
 *
 * Per Room page (state/scope.ts), since "view as a player" draws a second
 * map of its own.
 */
export const mapFocusSlot = scopeSlot(() => ({ el: null as HTMLElement | null }));

/**
 * Room's way to hand focus to the panel it shows, as its own buttons do
 * (Details, a tile in the list of panels): the chosen tab from 900 px up,
 * else the sheet's heading. For a panel opened from outside Room's own
 * controls, where the pressed control has gone, such as a card's Save and
 * damage in the alerts over the screen (features/encounter/InitiativeStrip.tsx
 * FightAlerts). `ui.openPanel` asks for no focus of its own. Room sets
 * `focus` while it is mounted. Per Room page.
 */
export const panelFocusSlot = scopeSlot(() => ({ focus: null as ((panelId: string | null) => void) | null }));

/** The room's name and an alert card's frame. */
const TAKES_NO_KEY = "h1, [data-alert]";

/**
 * Whether Space may hold the map for a drag (canvas/Stage.tsx): while
 * nothing has focus, or the map itself does. The map's focus target takes
 * no key press of its own, and focus lands there once the last roll card
 * closes, where Space stopped panning the map that had focus. The room's
 * name, which takes focus as the room opens, and an alert card's frame,
 * which takes it as the card before it goes, do nothing with a key either.
 * A control inside a card keeps its Space, since only the frame itself
 * counts. The placement marker takes focus back under the same rule
 * (features/placing/host.ts).
 */
export function spaceMovesMap(active: Element | null, body: Element | null, map: Element | null): boolean {
  return active === null || active === body || (map !== null && active === map) || active.matches(TAKES_NO_KEY);
}

/** Focuses the map. Returns whether focus landed there. */
export function focusMap(slot: { el: HTMLElement | null }): boolean {
  const el = slot.el;
  if (!el?.isConnected) return false;
  el.focus({ preventScroll: true });
  return el.ownerDocument.activeElement === el;
}
