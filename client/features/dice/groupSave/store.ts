import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import { scopeSlot, useScoped } from "../../../state/scope.ts";
import type { Page } from "./chain.ts";
import type { SaveAsk } from "./landings.ts";
import type { SaveReopen } from "./reopen.ts";

/**
 * The one group save of this browser tab (docs/design/design-v1-roll-options.md
 * 5.1 and 5.10): the page, whether it shows, and which panel it shows in.
 * It lives on the DM's device, never in the room's state, and the page
 * keeps its draft in session storage as it changes.
 */
export type GroupSaveState = {
  page: Page | null;
  reopen: SaveReopen | null;
  /** The panel the page is open in, or null while it waits behind the first page's row. */
  shownIn: "dice" | "areas" | null;
  /** The placed area whose save and damage the DM asked for, which the Areas panel starts as the group save, or asks about the open one first (areas/AreaSaveStart.tsx). It stands over the open save, so whatever shows a page clears it. */
  asking: string | null;
  /** What the last Apply said of creatures its roll is on already. It is about the page it holds alone, so any change of the page ends it, the go-ahead with it (askOf). */
  ask?: SaveAsk | null;
  /** The draft was read back after a reload. */
  restored: boolean;
};

export function askOf(s: Pick<GroupSaveState, "ask" | "page">): SaveAsk | null {
  return s.ask && s.ask.page === s.page ? s.ask : null;
}

export const groupSaveSlot = scopeSlot(() => createStore<GroupSaveState>(() => ({ page: null, reopen: null, shownIn: null, asking: null, restored: false })));

export function useGroupSaveStore() {
  return useScoped(groupSaveSlot);
}

export function useGroupSave<T>(select: (s: GroupSaveState) => T): T {
  return useStore(useScoped(groupSaveSlot), select);
}
