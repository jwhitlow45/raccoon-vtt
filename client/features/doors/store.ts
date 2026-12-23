import { createStore } from "zustand/vanilla";
import type { DoorRef } from "#shared/protocol.ts";
import { scopeSlot } from "../../state/scope.ts";

/**
 * The door whose pill shows over the map, by how ops name it, with the token selected when it was tapped, or null.
 * `focus` asks the pill to take focus, open already or not, for a pick from a list that no pointer made (features/outliner/focus.ts). The pill clears it as it does.
 */
export type DoorPill = { sceneId: string; ref: DoorRef; selected?: string; focus?: boolean } | null;

export const doorPillSlot = scopeSlot(() => createStore<{ pill: DoorPill }>(() => ({ pill: null })));
