import { useEffect } from "react";
import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { Scene } from "#shared/model.ts";
import { followReloadHold } from "../../state/reloadHold.ts";
import { scopeSlot, useScoped } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import { useRoomStore, useRoomUi, type RoomViewStore } from "../../state/view.ts";
import { imageSquares } from "../grid/calibrate.ts";

type Counts = { across: number; down: number };
/** One scene's counts as the DM typed them and Apply has not sent, and the grid they were typed over (gridOf). */
type Typed = Counts & { over: string };
type TypedCounts = Readonly<Record<string, Typed>>;

/**
 * Square count's typed counts, kept for the Room page rather than in the
 * panel, as New scene's page is (newSceneDraft.ts): another panel, a phone's
 * sheet closed or a turn across 900 px unmounts the row, and the counts
 * would go with it without a word (LP117-5). They go once they are applied
 * or the image gets another grid, which is what they were typed for.
 */
export const squareCountSlot = scopeSlot(
  (): { store: StoreApi<TypedCounts>; stop: (() => void) | null } => ({ store: createStore<TypedCounts>(() => ({})), stop: null }),
  (slot) => {
    slot.stop?.();
    // React's development double mount keeps using the Room after disposing it, and the next row watches again.
    slot.stop = null;
  },
);

const gridOf = ({ map, gridShape }: Pick<Scene, "map" | "gridShape">): string => JSON.stringify([map?.assetId, map?.cellPx, map?.originPx.x, map?.originPx.y, gridShape]);

/** What the page's own reload waits for while counts are kept. */
export const SQUARE_COUNT_UNTIL = "apply or put back the square count you typed";

/** Lets go of counts whose grid changed, with the panel open or shut, and of all of them once a DM is made a player. Holds the page's own reload for the rest. Hands back its end. */
function watchCounts(store: StoreApi<TypedCounts>, room: Pick<RoomViewStore, "subscribe">, ui: Pick<RoomUi, "holdReload">): () => void {
  const unwatch = room.subscribe(({ view, you }) => {
    const now = store.getState();
    const stands = ([sceneId, typed]: [string, Typed]) => {
      const scene = view?.scenes[sceneId];
      return you?.role === "dm" && !!scene && gridOf(scene) === typed.over;
    };
    const kept = Object.entries(now).filter(stands);
    if (view && kept.length < Object.keys(now).length) store.setState(Object.fromEntries(kept), true);
  });
  const release = followReloadHold(ui, store, (s) => Object.keys(s).length > 0, { until: SQUARE_COUNT_UNTIL });
  return () => {
    unwatch();
    release();
  };
}

/** A scene's Square count as it reads now, the DM's typed counts over the grid's own, and whether any is still to apply. */
export function useSquareCount(scene: Pick<Scene, "id" | "gridShape">, map: NonNullable<Scene["map"]>): Counts & { typed: boolean; type(patch: Partial<Counts>): void; clear(): void } {
  const slot = useScoped(squareCountSlot);
  const room = useRoomStore();
  const ui = useRoomUi();
  useEffect(() => {
    slot.stop ??= watchCounts(slot.store, room, ui);
  }, [slot, room, ui]);
  const typed = useStore(slot.store, (s) => s[scene.id]);
  const own = imageSquares(map);
  const clear = () => {
    const { [scene.id]: _gone, ...rest } = slot.store.getState();
    slot.store.setState(rest, true);
  };
  const shown = typed ?? own;
  return {
    across: shown.across,
    down: shown.down,
    typed: typed !== undefined,
    type: (patch) => {
      const next: Typed = { ...shown, ...patch, over: gridOf({ ...scene, map }) };
      // Typed back to the grid's own, there is nothing to apply.
      if (next.across === own.across && next.down === own.down) clear();
      else slot.store.setState({ ...slot.store.getState(), [scene.id]: next }, true);
    },
    clear,
  };
}
