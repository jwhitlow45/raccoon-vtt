import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import { useUnsavedInput } from "../../lib/sheetSwipe.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import { useRoomView } from "../../state/view.ts";
import { useModule } from "../modules/Gate.tsx";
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
  /** Names what is built here for what became of its saves (edits/kept.ts), from the opening until Back. */
  readonly draft: string;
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

export function leaveKept(kept: KeptEncounter): void {
  kept.stop();
  kept.store.setState({ open: null, unsaved: false });
}

/** What the page's own reload waits for while it does. Leave room has words of its own for it (panels/leaveQuestion.ts). */
export const ENCOUNTER_UNTIL = "save or discard your encounter";

/** Whether the encounter left open holds changes that a reload or Leave room would lose. Not while Encounters is hidden in Features, where nobody could save or discard it. It is there again once the part shows. */
export function useUnsavedEncounter(): boolean {
  const unsaved = useStore(useScoped(keptEncounterSlot).store, (s) => s.unsaved);
  const dm = useRoomView((s) => s.you?.role === "dm");
  return useModule("encounters") && dm && unsaved;
}

/** Reports those changes for the whole page, since the editor's own report ends as its panel closes, and lets the encounter go once a DM is made a player. */
export function EncounterHold(): null {
  const kept = useScoped(keptEncounterSlot);
  const player = useRoomView((s) => s.you?.role === "player");
  useEffect(() => {
    if (player) leaveKept(kept);
  }, [player, kept]);
  useUnsavedInput(useUnsavedEncounter(), ENCOUNTER_UNTIL);
  return null;
}
