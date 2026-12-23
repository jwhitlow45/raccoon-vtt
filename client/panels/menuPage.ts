import { useLayoutEffect, useSyncExternalStore } from "react";
import { subscribeWideCrossing } from "../features/device/settings.ts";
import type { MenuPage } from "../features/search/route.ts";
import { panelIsOpen } from "../lib/folds.ts";
import { scopeSlot, useScoped } from "../state/scope.ts";
import { useRoomView } from "../state/view.ts";

/**
 * A control of This device that a crossing of 900 px remounts with focus
 * on it: the chosen Interface size, or Tab row's tick for a panel, by the
 * panel's id.
 */
export type KeptFocus = { on: "size" } | { on: "tabRow"; panel: string };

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
   * Records, at each crossing of 900 px, which control of This device had
   * focus, while the old tree still holds it, so the page the crossing
   * remounts can take it back. `focused` is the mounted page's own answer,
   * null for any other control. Hands back what stops it.
   */
  watchFocus(focused: () => KeptFocus | null): () => void;
  /** How many crossings have recorded focus so far: the page reads it as it mounts, for `settleFocus`. */
  focusMarks(): number;
  /**
   * A mounted page's word after each of its renders: it mounted after
   * `mountedAfter` crossings recorded focus, and stands on the `wide` side
   * of 900 px. A record made since it mounted, for the side it still
   * stands on, has no remount coming to take it, so it goes.
   */
  settleFocus(mountedAfter: number, wide: boolean): void;
  /** Whether a crossing left focus for the page to take back. */
  focusWanted(): boolean;
  /** Takes that focus once: a control at most once for each crossing that recorded it. */
  takeFocus(): KeptFocus | null;
};

export function createMenuPage(): MenuPageStore {
  let page: MenuPage | null = null;
  let open = false;
  /*
   * Set only where a crossing of 900 px is computed (settings.ts
   * fitUiScaleTo), with the side the layout moves to and the crossing's
   * count, while focus is on a control the page names. A choice that
   * crosses nothing, as any on a phone, sets none (F4-R18). The page that
   * the crossing mounts on that side takes it. Two crossings out and back
   * before React lays the room out again remount nothing, and then the page
   * still standing drops it at its next render, which sees the record is
   * newer than itself and for its own side (settleFocus, A11YF4-OPUS-04).
   * That reads React's own commit, not a timer: a resize may be laid out
   * after the next frame. A close of the Menu drops it with the page all
   * the same, as a crossing that leaves another panel in the sheet remounts
   * no page.
   */
  let kept: { focus: KeptFocus; wide: boolean; mark: number } | null = null;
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
      kept = null;
      if (page === null) return;
      page = null;
      notify();
    },
    watchFocus(focused) {
      return subscribeWideCrossing((wide) => {
        const focus = focused();
        if (focus) kept = { focus, wide, mark: ++marks };
      });
    },
    focusMarks: () => marks,
    settleFocus(mountedAfter, wide) {
      if (kept !== null && kept.mark > mountedAfter && kept.wide === wide) kept = null;
    },
    focusWanted: () => kept !== null,
    takeFocus() {
      const focus = kept?.focus ?? null;
      kept = null;
      return focus;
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
