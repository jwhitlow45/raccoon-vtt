import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useBackClose } from "../lib/backClose.ts";
import { panelDraftsSlot, type PanelDrafts } from "../lib/drafts.ts";
import { panelIsOpen } from "../lib/folds.ts";
import { useScoped } from "../state/scope.ts";
import { useRoomUi } from "../state/view.ts";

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
 * form. `answers` gives it to a question that stands.
 */
export function usePanelAsks(input: { wide: boolean; sheetOpen: boolean; notes: readonly { current: unknown }[]; answers(): boolean }): PanelDrafts {
  const { wide } = input;
  const ui = useRoomUi();
  const drafts = useScoped(panelDraftsSlot);
  const latest = useRef(input);
  latest.current = input;
  useLayoutEffect(() => {
    drafts.room = (go) => {
      const { notes } = latest.current;
      const noted = notes.map((note) => note.current);
      return {
        go: () => {
          notes.forEach((note, i) => (note.current = noted[i]));
          go();
        },
        asked: () => {
          for (const note of notes) note.current = null;
          // The question stands in the page, which may be out of sight.
          if (wide) ui.hideSidePanel(false);
          else ui.hideSheet(false);
        },
      };
    };
    ui.holdPanels((next, go) => drafts.asks((id) => !panelIsOpen(next, id, wide), go));
    return () => {
      drafts.room = null;
      ui.holdPanels(null);
    };
  }, [drafts, ui, wide]);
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
