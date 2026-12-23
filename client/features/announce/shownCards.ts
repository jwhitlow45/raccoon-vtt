import { createStore } from "zustand/vanilla";
import { scopeSlot } from "../../state/scope.ts";
import type { ShownCard } from "./readers.ts";

/**
 * The Death save cards the alerts column drew open at its last render
 * (InitiativeStrip FightAlerts): not folded under a sheet or the column's
 * summary. `root` is the column, which the announcer also checks is not
 * inert and not behind a modal before it lets a card's own words stand for
 * the room's line (A7).
 */
export const shownCardsSlot = scopeSlot(() => createStore<{ cards: readonly ShownCard[]; root: HTMLElement | null }>(() => ({ cards: [], root: null })));
