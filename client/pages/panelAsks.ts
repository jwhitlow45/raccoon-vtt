import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { panelById } from "../features/panels.ts";
import { useBackClose } from "../lib/backClose.ts";
import { panelDraftsSlot, type PanelDrafts } from "../lib/drafts.ts";
import { panelIsOpen } from "../lib/folds.ts";
import { useScoped } from "../state/scope.ts";
import { withPanel } from "../state/panels.ts";
import { useRoomStore, useRoomUi } from "../state/view.ts";

/**
 * The Room page's part where a form asks before its panel goes
 * (components/useLeaveAsk.tsx, lib/drafts.ts PanelDrafts). Every change
 * that takes a panel off the page comes through here: the close of a sheet,
 * Escape, Panels, another tab, a link in another panel, the bar of two. A
 * tap on the map changes no panel, so it asks nothing.
 *
 * `notes` are what a press writes down for the render that follows it, such
 * as where focus goes next. While a question waits, that render does not
 * come, so they are put aside and come back with Discard.
 *
 * The browser's Back asks too where no sheet is open to take it: beside the
 * side panel, and with the sheet hidden, it would leave the room with the
 * form. `answers` gives it to a question that stands. `page` is the page a
 * panel shows, by its header's id, for a search result that turns it.
 */
export function usePanelAsks(input: { wide: boolean; sheetOpen: boolean; notes: readonly { current: unknown }[]; answers(): boolean; page(panelId: string): string | null }): PanelDrafts {
  const { wide } = input;
  const ui = useRoomUi();
  const store = useRoomStore();
  const drafts = useScoped(panelDraftsSlot);
  const latest = useRef(input);
  latest.current = input;
  useLayoutEffect(() => {
    drafts.room = {
      around(go) {
        const { notes } = latest.current;
        const noted = notes.map((note) => note.current);
        return {
          go: () => {
            notes.forEach((note, i) => (note.current = noted[i]));
            go();
          },
          asked: () => {
            for (const note of notes) note.current = null;
          },
        };
      },
      bring(panelId) {
        if (wide) ui.hideSidePanel(false);
        else ui.hideSheet(false);
        const { below, splitFits } = store.getState().local;
        if (!wide || below !== panelId || splitFits === true) return () => {};
        // A short window has room for the upper of two panels alone, and the lower one waits hidden.
        ui.swapPanels();
        return () => {
          if (store.getState().local.tab === panelId) ui.swapPanels();
        };
      },
      opens(panelId, how) {
        const next = withPanel(store.getState().local, panelId, how, panelById(panelId)?.narrowOnly === true);
        return (id) => !panelIsOpen(next, id, wide);
      },
      page: (panelId) => latest.current.page(panelId),
    };
    ui.holdPanels((next, go) => drafts.asks((id) => !panelIsOpen(next, id, wide), go));
    return () => {
      drafts.room = null;
      ui.holdPanels(null);
    };
  }, [drafts, ui, store, wide]);
  const waits = useSyncExternalStore(drafts.subscribe, drafts.waits, drafts.waits);
  useBackClose(
    waits && !input.sheetOpen,
    () => {
      if (!latest.current.answers()) drafts.asks(() => true, () => {});
    },
    "room",
  );
  return drafts;
}
