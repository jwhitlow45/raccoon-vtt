import { createStore, type StoreApi } from "zustand/vanilla";
import { imageAssetId } from "#shared/imageRef.ts";
import type { RoomState, Stamp, StampArt } from "#shared/model.ts";
import { scopeSlot, useScoped } from "../../../state/scope.ts";
import { browserClickWait, type ClickWait } from "../../../lib/afterClick.ts";
import { isId, type Keeps } from "../../keeps.ts";
import { libraryFootprint, ROOM_IMAGE, shippedStamp, type ChosenArt, type Point, type StampPose } from "./rules.ts";

/**
 * The Stamp mode's choices and its gesture in progress, local to this
 * device. Stamps themselves only change through ops: the board draws a
 * stamp being moved, turned or resized from `preview` until the op goes out.
 */
export type StampState = {
  /** What a tap on empty map places. */
  chosen: ChosenArt | null;
  /** One of the room's images that was chosen before a reload, until the room's list has it still (keptImage.ts). Nothing is chosen meanwhile. */
  unseen: ChosenArt | null;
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
    store: createStore<StampState>(() => ({ chosen: null, unseen: null, selectedId: null, preview: null, snap: true, pickerOpen: false })),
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

/** Whether the picker gives one of the room's images this size (rules.ts libraryFootprint). */
function isFootprint(w: unknown, h: unknown): boolean {
  if (typeof w !== "number" || typeof h !== "number") return false;
  const own = libraryFootprint(w, h);
  return own.w === w && own.h === h;
}

/** The art a record names, with its name looked up again, or null for art this build does not ship or cannot read. */
function artOf(raw: unknown): ChosenArt | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { key, assetId, w, h } = raw as Record<string, unknown>;
  if (typeof key === "string") {
    const shipped = shippedStamp(key);
    return shipped && { art: { key: shipped.key }, w: shipped.w, h: shipped.h, name: shipped.name };
  }
  return isId(assetId) && isFootprint(w, h) ? { art: { assetId } satisfies StampArt, w: w as number, h: h as number, name: ROOM_IMAGE } : null;
}

/** Whether the room itself shows that it still has a token image: on a creature, a character or a stamp. The server deletes none of those. */
function inRoom(view: RoomState, assetId: string): boolean {
  return (
    Object.values(view.tokens).some((t) => imageAssetId(t?.image) === assetId) ||
    Object.values(view.characters).some((c) => imageAssetId(c?.defaultImage) === assetId) ||
    Object.values(view.stamps).some((s) => s !== undefined && "assetId" in s.art && s.art.assetId === assetId)
  );
}

/** What Stamp mode keeps over a reload: the art a tap places, without its name, and Snap. */
export const stampKeeps: Keeps = {
  now(scope) {
    const { chosen, unseen, snap } = scope.get(stampSlot).store.getState();
    const art = chosen ?? unseen;
    return { chosen: art && keptArt(art), snap };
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
    store.setState({ chosen, unseen: null, snap });
  },
  settle(scope, view) {
    const { store } = scope.get(stampSlot);
    const { chosen } = store.getState();
    if (chosen && "assetId" in chosen.art && !inRoom(view, chosen.art.assetId)) store.setState({ chosen: null, unseen: chosen });
  },
};
