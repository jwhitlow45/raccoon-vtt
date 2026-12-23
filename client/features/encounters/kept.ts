import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { useUnsavedInput } from "../../lib/sheetSwipe.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import type { Editing } from "./editing.ts";

/**
 * The encounter open in the editor, kept for the Room page rather than in
 * the panel. Another tab, a phone's sheet closed or a turn across 900 px
 * unmounts the panel, and an encounter half built would go with it. The
 * panel shows it again as it was left, until Back leaves it.
 *
 * In a module of its own, so the room and the Menu can ask whether it holds
 * unsaved changes without the editor's code, which loads with the panel
 * (keep.ts changes it).
 */
export type OpenEncounter = {
  /** Null for one never saved. */
  readonly id: string | null;
  /** New for each opening and for a new encounter's save, so the editor's search and focus start over. */
  readonly key: number;
  readonly editing: Editing;
  /**
   * Placement's checkboxes. Kept too, or monsters ticked Hidden from players
   * would go down in the open after a look at another tab.
   */
  readonly choices: PlaceChoices;
};

export type PlaceChoices = { readonly hidden: boolean; readonly addToFight: boolean };

export type KeptEncounter = {
  readonly store: StoreApi<{ open: OpenEncounter | null; unsaved: boolean }>;
  /** Ends its following of the room (keep.ts). */
  stop(): void;
};

export const keptEncounterSlot = scopeSlot<KeptEncounter>(
  () => ({ store: createStore(() => ({ open: null, unsaved: false })), stop: () => {} }),
  (kept) => kept.stop(),
);

/** Whether the encounter left open holds changes that a reload or Leave room would lose. */
export function useUnsavedEncounter(): boolean {
  return useStore(useScoped(keptEncounterSlot).store, (s) => s.unsaved);
}

/** Reports those changes for the whole page, since the editor's own report ends as its panel closes. */
export function EncounterHold(): null {
  useUnsavedInput(useUnsavedEncounter(), "save or discard your encounter");
  return null;
}
