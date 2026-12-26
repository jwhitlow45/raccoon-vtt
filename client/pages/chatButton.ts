import type { RoomUi } from "../state/store.ts";
import { twoShow, type LocalUi } from "../state/types.ts";

/** The side panel as it last stood without Chat on screen: its top panel, the one under it, and whether it was hidden. */
export type BeforeChat = Readonly<{ tab: string; below: string | null; hidden: boolean }>;

/** What a second press asks of the side panel, one after another. */
export type ChatBack = { t: "open"; id: string; pane: "top" | "below" } | { t: "closeBelow" } | { t: "hide" };

/**
 * The next thing that takes Chat off the side panel and puts back what
 * stood there (docs/design/design-v1-qol.md 4, Chat), or null once it is
 * back. Asked again after each step, since a panel that is opened where
 * another stands may move that one to the other pane (state/types.ts
 * `placed`). `offered` says whether the room still has a panel: one that
 * has gone, or no memory at all, as on a page that opened on Chat, gives
 * `first`, the side panel's default tab.
 */
export function chatBack(local: Pick<LocalUi, "tab" | "below" | "splitFits" | "sidePanelHidden">, chat: string, before: BeforeChat | null, offered: (id: string) => boolean, first: string): ChatBack | null {
  const usable = (id: string | null | undefined): id is string => id !== null && id !== undefined && id !== chat && offered(id);
  if (local.tab === chat) return { t: "open", id: usable(before?.tab) ? before.tab : first, pane: "top" };
  if (twoShow(local) && local.below === chat) {
    return usable(before?.below) && before.below !== local.tab ? { t: "open", id: before.below, pane: "below" } : { t: "closeBelow" };
  }
  return before?.hidden === true && !local.sidePanelHidden ? { t: "hide" } : null;
}

/** Every step of chatBack, one after another. */
export function leaveChat(ui: Pick<RoomUi, "openPanel" | "splitPanels" | "hideSidePanel">, local: () => LocalUi, chat: string, before: BeforeChat | null, offered: (id: string) => boolean, first: string): void {
  // Two panels and a hidden side panel take three steps at most. A request that waits on the room's measure changes nothing yet, so the count ends it too.
  for (let left = 3; left > 0; left--) {
    const step = chatBack(local(), chat, before, offered, first);
    if (!step) return;
    if (step.t === "open") ui.openPanel(step.id, { pane: step.pane });
    else if (step.t === "closeBelow") ui.splitPanels(false);
    else ui.hideSidePanel(true);
  }
}

/** The button's name, which says its count to a screen reader. */
export function chatName(title: string, unread: number): string {
  return unread > 0 ? `${title}, ${unread} unread` : title;
}
