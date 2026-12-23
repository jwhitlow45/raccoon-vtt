import { createStore, type StoreApi } from "zustand/vanilla";
import { saidMs } from "../../lib/said.ts";
import type { OnAnswer } from "../../state/types.ts";
import { scopeSlot, useScoped, type RoomScope } from "../../state/scope.ts";
import type { FogMode, Point } from "./shapes.ts";

/**
 * The fog tool's choices and its gesture in progress, local to this device.
 * Fog changes only through ops: to the scene's draft by default, or straight
 * to the players in live mode (design 13.2).
 */
export type FogShapeKind = "rect" | "poly" | "brush" | "room";

/** What changes the players' fog at once, whatever the tool is set to: Reveal all, Fog all, and the draft sent to the players. */
export type FogPress = "reveal" | "hide" | "publish";

/** A press the server took, and the fog tiles it left. */
export type FogSaid = { op: FogPress; sceneId: string; tiles: unknown };

export type FogToolState = {
  mode: FogMode;
  shape: FogShapeKind;
  /** Brush width in cells. */
  width: number;
  /** Each edit goes to the players at once instead of into the draft. */
  live: boolean;
  rect: { a: Point; b: Point } | null;
  poly: readonly Point[];
  stroke: readonly Point[];
  note: string | null;
  /** The receipt the options line shows, until the next gesture or `saidMs`. */
  said: FogSaid | null;
  /** Counts the presses on the map and the tool's resets, so an answer that comes after one shows no receipt. */
  gesture: number;
};

export const BRUSH_WIDTHS = [1, 2, 4] as const;

/** One Room page's fog tool (client/state/scope.ts): its choices, its gesture, and where a tap started. */
export const fogSlot = scopeSlot(() => ({
  store: createStore<FogToolState>(() => ({
    mode: "reveal",
    shape: "rect",
    width: 2,
    live: false,
    rect: null,
    poly: [],
    stroke: [],
    note: null,
    said: null,
    gesture: 0,
  })),
  downAt: null as Point | null,
}));

/** This Room's fog tool store, for the option bar and the canvas preview. */
export function useFogStore(): StoreApi<FogToolState> {
  return useScoped(fogSlot).store;
}

/** The tool, or the scene under it, came or went. */
export function resetFogGesture(store: StoreApi<FogToolState>): void {
  store.setState((s) => ({ rect: null, poly: [], stroke: [], note: null, said: null, gesture: s.gesture + 1 }));
}

/** A press on the map: what the line said of the last one goes. */
export function startFogGesture(store: StoreApi<FogToolState>): void {
  store.setState((s) => ({ note: null, said: null, gesture: s.gesture + 1 }));
}

/**
 * What the answer to one press calls, made as the press goes out. Only a
 * press the server took leaves a receipt, and only on the scene it was for
 * with nothing done on the map since: late words under a new gesture would
 * read as that gesture's own. `room` reads the scene shown and its fog
 * tiles as the answer finds them.
 */
export function fogReceipt(store: StoreApi<FogToolState>, op: FogPress, sceneId: string, room: () => { sceneId: string | null; tiles: unknown }): OnAnswer {
  const { gesture } = store.getState();
  return (answer) => {
    if (answer !== "taken" || store.getState().gesture !== gesture) return;
    const now = room();
    if (now.sceneId !== sceneId) return;
    const said: FogSaid = { op, sceneId, tiles: now.tiles };
    store.setState({ said });
    setTimeout(() => {
      if (store.getState().said === said) store.setState({ said: null });
    }, saidMs());
  };
}

/** Clear or add fog, in the row's order, which the tool's key steps through too. Named for the fog itself, so they never read like the publish button. */
export const FOG_MODES: readonly { value: FogMode; label: string }[] = [
  { value: "reveal", label: "Clear fog" },
  { value: "hide", label: "Add fog" },
];

/** Whether the next shape clears fog or adds it. A polygon keeps its corners and a draft keeps waiting. */
export function pickFogMode(scope: RoomScope, mode: FogMode): void {
  scope.get(fogSlot).store.setState({ mode });
}
