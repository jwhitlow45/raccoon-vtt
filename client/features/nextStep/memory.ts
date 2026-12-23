import type { StoreApi } from "zustand/vanilla";
import { createStore } from "zustand/vanilla";
import { scopeSlot } from "../../state/scope.ts";
import { SILENT, type Voice } from "./nextStep.ts";

/**
 * What the page remembers of its next step: the subjects dismissed, for as
 * long as the page lives, and which step it said. Kept outside the notice,
 * which a blackout takes down, so a pause neither brings a dismissed one
 * back nor says it again. A creature kept from the fight is joinAway.ts's.
 */
export const nextStepSlot = scopeSlot(() => ({
  store: createStore<{ dismissed: ReadonlySet<string> }>(() => ({ dismissed: new Set() })),
  voice: SILENT as Voice,
}));

export function dismissStep(store: StoreApi<{ dismissed: ReadonlySet<string> }>, subject: string): void {
  store.setState((s) => ({ dismissed: new Set([...s.dismissed, subject]) }));
}
