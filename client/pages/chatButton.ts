import type { RoomUi } from "../state/store.ts";
import { sideStand, type LocalUi, type SideStand } from "../state/panels.ts";

/** What this page remembers for Chat's button. */
export interface ChatMemory {
  /** The side panel as it last stood without Chat on screen, by whichever way Chat came to it. */
  before: SideStand | null;
  /** What a press took Chat off, and what it left there, while nothing has changed since. */
  left: Readonly<{ from: SideStand; to: SideStand }> | null;
}

/** What a press reads and changes: the room's own side panel, Chat's panel, whether the room still has a panel, and the side panel's default tab. */
export type ChatSide = Readonly<{ ui: Pick<RoomUi, "openPanel" | "placeSide">; local(): LocalUi; chat: string; offered(id: string): boolean; first: string }>;

const sameSide = (a: SideStand, b: SideStand): boolean => a.tab === b.tab && a.below === b.below && a.sidePanelHidden === b.sidePanelHidden;

/**
 * Keeps the memory true to the side panel as it was last drawn, with
 * `shown` for Chat on screen. A hidden side panel first shows without the
 * panel it was asked for, which waits on its measure (state/panels.ts
 * `pendingOpen`), all before paint: nothing the viewer had.
 */
export function keepSide(memory: ChatMemory, local: LocalUi, shown: boolean): void {
  if (local.pendingOpen !== null) return;
  if (!shown) memory.before = sideStand(local);
  if (memory.left && !sameSide(memory.left.to, local)) memory.left = null;
}

/**
 * The side panel once Chat has left it (docs/design/design-v1-qol.md 4,
 * Chat). One that was hidden before Chat came is hidden again with the
 * panels it held, Chat too where it held Chat, since this device stores
 * the two (pages/splitPanes.ts). One that was shown gets back what Chat
 * stands on, and keeps what was opened beside Chat meanwhile. With no
 * memory, as on a page that opened on Chat, or with a panel that has gone,
 * the default tab takes Chat's place.
 */
export function sideWithoutChat(local: LocalUi, before: SideStand | null, { chat, offered, first }: Pick<ChatSide, "chat" | "offered" | "first">): SideStand {
  if (before?.sidePanelHidden && offered(before.tab)) return before;
  const usable = (id: string | null | undefined): id is string => id !== null && id !== undefined && id !== chat && offered(id);
  let { tab, below } = local;
  if (tab === chat) {
    tab = usable(before?.tab) ? before.tab : first;
    if (below === tab) below = chat;
  }
  // Kept under a side panel too short for two, Chat is not on screen, and stays.
  if (below === chat && local.splitFits === true) below = usable(before?.below) && before.below !== tab ? before.below : null;
  const same = before !== null && before.tab === tab && before.below === below;
  return { tab, below, panel: same ? before.panel : tab, sidePanelHidden: before?.sidePanelHidden === true };
}

/** Takes Chat off the side panel. */
export function leaveChat(side: ChatSide, memory: ChatMemory): void {
  const from = sideStand(side.local());
  const to = sideWithoutChat(side.local(), memory.before, side);
  side.ui.placeSide(to);
  memory.left = { from, to };
}

/** Opens Chat on top in the side panel, or, right after the press that took it away, where it was with what stood beside it. */
export function openChat(side: ChatSide, memory: ChatMemory): void {
  const { ui, local, chat, offered } = side;
  const from = memory.left && sameSide(memory.left.to, local()) ? memory.left.from : null;
  memory.left = null;
  if (from === null || !offered(from.tab) || (from.below !== null && !offered(from.below))) return ui.openPanel(chat, { pane: "top" });
  ui.placeSide(from);
  // Whether two panels still fit is unknown until a hidden side panel shows. Where they do not, one asked for below is the one that shows.
  if (from.tab !== chat && local().splitFits !== true) ui.openPanel(chat, { pane: "below" });
}

/** The button's name, which says its count to a screen reader. */
export function chatName(title: string, unread: number): string {
  return unread > 0 ? `${title}, ${unread} unread` : title;
}
