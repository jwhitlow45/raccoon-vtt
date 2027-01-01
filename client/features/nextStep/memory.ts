import type { StoreApi } from "zustand/vanilla";
import { createStore } from "zustand/vanilla";
import { scopeSlot } from "../../state/scope.ts";
import { SILENT, type NextStep, type Voice } from "./nextStep.ts";

/**
 * What the page remembers of its next step: the subjects dismissed, for as
 * long as the page lives, and which step it said. Kept outside the notice,
 * which a blackout takes down, so a pause neither brings a dismissed one
 * back nor says it again. A creature kept from the fight is joinAway.ts's.
 */
export const nextStepSlot = scopeSlot(() => ({
  store: createStore<{ dismissed: ReadonlySet<string> }>(() => ({ dismissed: new Set() })),
  voice: SILENT as Voice,
  /** The step whose box is on the page now, or null while anything hides it. */
  drawn: null as NextStep | null,
  /** Rings that box, for a press that would only say its words again (take.ts sayFindNone). */
  point: null as (() => void) | null,
  /** Takes away Find my token's toast, which says the same as the box. */
  endToast: (): void => undefined,
  /** How many presses the box has answered, so the room's voice says each. */
  pointed: 0,
  /** Stops listening for the last step offered to the room's voice (speech.ts). */
  stop: (): void => undefined,
}));

export function dismissStep(store: StoreApi<{ dismissed: ReadonlySet<string> }>, subject: string): void {
  store.setState((s) => ({ dismissed: new Set([...s.dismissed, subject]) }));
}
