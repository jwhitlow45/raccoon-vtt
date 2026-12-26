import { createStore } from "zustand/vanilla";
import { scopeSlot } from "../state/scope.ts";
import type { ChipOpen } from "./chipMenus.ts";

/** A dialog a chip's menu, the DM panel or the search opened in the room, and where focus goes back when it closes. */
export type ChipDialog = { what: Extract<ChipOpen, { t: "handout" | "time" | "xcard" | "nowPlaying" | "volume" | "view" | "floor" }>; returnFocus: HTMLElement | null };

/**
 * The one such dialog open in this Room, drawn by ChipDialogs
 * (ChipMenus.tsx). It stands apart from what draws it, since the DM panel
 * opens Show a handout too, and that dialog holds the panel's own form.
 */
export const chipDialogSlot = scopeSlot(() => createStore<{ open: ChipDialog | null }>(() => ({ open: null })));
