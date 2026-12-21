import { useLayoutEffect, useSyncExternalStore } from "react";
import { subscribeWideCrossing } from "../features/device/settings.ts";
import type { MenuPage } from "../features/search/route.ts";
import { panelIsOpen } from "../lib/folds.ts";
import { scopeSlot, useScoped } from "../state/scope.ts";
import { useRoomView } from "../state/view.ts";

/**
 * The Menu's page (panels/MenuPanel.tsx), kept for the Room page rather than
 * in the panel, which lives in the side panel from 900 layout px and in a
 * sheet under it: two trees, so a change of Interface size that moves the
 * layout across 900 px remounts it. Kept here, This device stays open in
 * the other tree (docs/design/design-v1-interface-sizes.md, D-261220-038).
 *
 * A slot lives as long as the room, so Room brings the page back to the
 * Menu's root when the Menu closes (useMenuPageResetOnClose), as the panel's
 * own state did. In a module of its own, so Room reads it without pulling
 * in the panel, which loads when it first opens.
 */
export type MenuPageStore = {
  page(): MenuPage | null;
  setPage(next: MenuPage | null | ((shown: MenuPage | null) => MenuPage | null)): void;
  subscribe(listener: () => void): () => void;
  /** Room's part: whether the Menu is open now. Going from open to closed brings the next opening back to the root. */
  follow(open: boolean): void;
  /**
   * Records, at each crossing of 900 px, whether focus was in the
   * Interface size group, while the old tree still holds it, so the group
   * the crossing remounts can take it back. `hasFocus` is the mounted
   * group's own test. Hands back what stops it.
   */
  watchSizeFocus(hasFocus: () => boolean): () => void;
  /** How many crossings have recorded focus so far: a group reads it as it mounts, for `settleSizeFocus`. */
  sizeFocusMarks(): number;
  /**
   * A mounted group's word after each of its renders: it mounted after
   * `mountedAfter` crossings recorded focus, and stands on the `wide` side
   * of 900 px. A flag recorded since it mounted, for the side it still
   * stands on, has no remount coming to take it, so it goes.
   */
  settleSizeFocus(mountedAfter: number, wide: boolean): void;
  /** Whether a crossing left focus for the size group to take back. */
  sizeFocusWanted(): boolean;
  /** Takes that focus once: true at most once for each crossing that recorded it. */
  takeSizeFocus(): boolean;
};

export function createMenuPage(): MenuPageStore {
  let page: MenuPage | null = null;
  let open = false;
  /*
   * Set only where a crossing of 900 px is computed (settings.ts
   * fitUiScaleTo), with the side the layout moves to and the crossing's
   * count, while focus is in the group. A choice that crosses nothing, as
   * any on a phone, sets none (F4-R18). The group that the crossing mounts
   * on that side takes it. Two crossings out and back before React lays
   * the room out again remount nothing, and then the group still standing
   * drops it at its next render, which sees the flag is newer than itself
   * and for its own side (settleSizeFocus, A11YF4-OPUS-04). That reads
   * React's own commit, not a timer: a resize may be laid out after the
   * next frame. A close of the Menu drops it with the page all the same,
   * as a crossing that leaves another panel in the sheet remounts no group.
   */
  let sizeFocus: { wide: boolean; mark: number } | null = null;
  let marks = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  return {
    page: () => page,
    setPage(next) {
      const value = typeof next === "function" ? next(page) : next;
      if (value === page) return;
      page = value;
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    follow(now) {
      const closed = open && !now;
      open = now;
      if (!closed) return;
      sizeFocus = null;
      if (page === null) return;
      page = null;
      notify();
    },
    watchSizeFocus(hasFocus) {
      return subscribeWideCrossing((wide) => {
        if (hasFocus()) sizeFocus = { wide, mark: ++marks };
      });
    },
    sizeFocusMarks: () => marks,
    settleSizeFocus(mountedAfter, wide) {
      if (sizeFocus !== null && sizeFocus.mark > mountedAfter && sizeFocus.wide === wide) sizeFocus = null;
    },
    sizeFocusWanted: () => sizeFocus !== null,
    takeSizeFocus() {
      const wanted = sizeFocus !== null;
      sizeFocus = null;
      return wanted;
    },
  };
}

export const menuPageSlot = scopeSlot(createMenuPage);

/** The page the Menu shows, following each change. */
export function useMenuPageShown(store: MenuPageStore): MenuPage | null {
  return useSyncExternalStore(store.subscribe, store.page, store.page);
}

/**
 * Room's part: the Menu that goes from open to closed, or leaves its tab
 * for another, opens at its root next time. `panelIsOpen` does not change
 * as the layout crosses 900 px, so a crossing keeps the page. `wide` is
 * Room's own.
 */
export function useMenuPageResetOnClose(wide: boolean): void {
  const store = useScoped(menuPageSlot);
  const open = useRoomView((s) => panelIsOpen(s.local, "menu", wide));
  useLayoutEffect(() => store.follow(open), [store, open]);
}
