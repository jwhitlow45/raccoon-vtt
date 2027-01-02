import { createStore, type StoreApi } from "zustand/vanilla";
import { STAMP_MAX_CELLS, STAMP_MIN_CELLS, type Stamp, type StampArt } from "#shared/model.ts";
import { scopeSlot, useScoped } from "../../../state/scope.ts";
import { browserClickWait, type ClickWait } from "../../../lib/afterClick.ts";
import { isId, type Keeps } from "../../keeps.ts";
import { ROOM_IMAGE, shippedStamp, type ChosenArt, type Point, type StampPose } from "./rules.ts";

/**
 * The Stamp mode's choices and its gesture in progress, local to this
 * device. Stamps themselves only change through ops: the board draws a
 * stamp being moved, turned or resized from `preview` until the op goes out.
 */
export type StampState = {
  /** What a tap on empty map places. */
  chosen: ChosenArt | null;
  /** The stamp whose handles and options show. */
  selectedId: string | null;
  /** The selected stamp where the gesture in progress has it. */
  preview: { id: string; pose: StampPose } | null;
  /** Turns snap to 15 degrees and moves to half cells. Off, both follow the pointer. */
  snap: boolean;
  pickerOpen: boolean;
};

/** A gesture's bookkeeping that nothing draws. */
export type StampGesture =
  /** A press on a stamp, as it stood then, or on one of its handles. `grab` is where on the stamp the press landed. */
  | { kind: "move" | "rotate" | "resize"; stamp: Stamp; grab: Point; downAt: Point }
  /** A press on empty map: a tap places a stamp. */
  | { kind: "place"; sceneId: string; downAt: Point };

/**
 * One Room page's Stamp mode (client/state/scope.ts). `openingPicker` calls
 * off a picker that a tap will open once its click has gone by (lib/afterClick.ts).
 */
export const stampSlot = scopeSlot(
  () => ({
    store: createStore<StampState>(() => ({ chosen: null, selectedId: null, preview: null, snap: true, pickerOpen: false })),
    gesture: null as StampGesture | null,
    openingPicker: null as (() => void) | null,
    clickWait: browserClickWait as ClickWait,
  }),
  (slot) => slot.openingPicker?.(),
);

export function useStampStore(): StoreApi<StampState> {
  return useScoped(stampSlot).store;
}

/** The chosen art as a record holds it: a shipped stamp by its key, whose name and size the catalog has, and one of the room's images with its size. */
type KeptArt = { key: string } | { assetId: string; w: number; h: number };

const keptArt = ({ art, w, h }: ChosenArt): KeptArt => ("key" in art ? { key: art.key } : { assetId: art.assetId, w, h });

const isSide = (x: unknown): x is number => typeof x === "number" && x >= STAMP_MIN_CELLS && x <= STAMP_MAX_CELLS;

/** The art a record names, with its name looked up again, or null for art this build does not ship or cannot read. */
function artOf(raw: unknown): ChosenArt | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { key, assetId, w, h } = raw as Record<string, unknown>;
  if (typeof key === "string") {
    const shipped = shippedStamp(key);
    return shipped && { art: { key: shipped.key }, w: shipped.w, h: shipped.h, name: shipped.name };
  }
  return isId(assetId) && isSide(w) && isSide(h) ? { art: { assetId } satisfies StampArt, w, h, name: ROOM_IMAGE } : null;
}

/** What Stamp mode keeps over a reload: the art a tap places, without its name, and Snap. */
export const stampKeeps: Keeps = {
  now(scope) {
    const { chosen, snap } = scope.get(stampSlot).store.getState();
    return { chosen: chosen && keptArt(chosen), snap };
  },
  read(raw) {
    if (typeof raw !== "object" || raw === null) return null;
    const { chosen: kept, snap } = raw as Record<string, unknown>;
    const chosen = kept === null ? null : artOf(kept);
    if (typeof snap !== "boolean" || (kept !== null && chosen === null)) return null;
    return { choices: { chosen: chosen && keptArt(chosen), snap }, put: (scope) => scope.get(stampSlot).store.setState({ chosen, snap }) };
  },
  startOver(scope) {
    const { store } = scope.get(stampSlot);
    const { chosen, snap } = store.getInitialState();
    store.setState({ chosen, snap });
  },
};
