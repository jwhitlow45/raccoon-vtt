import { createStore, type StoreApi } from "zustand/vanilla";
import type { FogOp, FogTile, Scene } from "#shared/model.ts";
import { rasterizeFogOps } from "#shared/rules/fog.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { saidMs } from "../../lib/said.ts";
import type { OnAnswer } from "../../state/types.ts";
import { scopeSlot, useScoped, type RoomScope } from "../../state/scope.ts";
import { visionOn } from "../vision/sightMode.ts";
import type { FogMode, Point } from "./shapes.ts";

/**
 * The fog tool's choices and its gesture in progress, local to this device.
 * Fog changes only through ops: to the scene's draft by default, or straight
 * to the players in live mode (design 13.2).
 */
export type FogShapeKind = "rect" | "poly" | "brush" | "room";

/** What changes the players' fog at once, whatever the tool is set to: Reveal all, Fog all, and the draft sent to the players. */
export type FogPress = "reveal" | "hide" | "publish";

/** What a receipt's words depend on: the scene, its size, its party vision and its fog tiles. */
export type FogGround = { sceneId: string; w: number; h: number; vision: boolean; tiles: Readonly<Record<string, FogTile>> };

/** A press the server took, and the ground as it left it. */
export type FogSaid = { op: FogPress; ground: FogGround };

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
  /** Counts the presses on the map, those a receipt answers and the tool's resets, so an answer that comes after a later one shows no receipt. */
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

export function fogGround(scene: Scene, tiles: FogGround["tiles"]): FogGround {
  return { sceneId: scene.id, w: scene.bounds.w, h: scene.bounds.h, vision: visionOn(scene), tiles };
}

/** Whether a receipt still speaks of this ground. An undo, a co-DM's edit, new ground past the old edge, and party vision turned off each take its words away. */
export function saidOn(said: FogSaid | null, now: FogGround): FogPress | null {
  const was = said?.ground;
  const same = was && was.sceneId === now.sceneId && was.w === now.w && was.h === now.h && was.vision === now.vision && was.tiles === now.tiles;
  return same ? said.op : null;
}

/** The edits a press makes. Reveal all and Fog all are one edit over the whole scene. */
export function pressOps(op: FogPress, draft: readonly FogOp[] = []): FogOp[] {
  return op === "publish" ? [...draft] : [{ id: "all", mode: op, shape: { kind: "all" } }];
}

/**
 * Whether the fog holds what `ops` made of it, wherever they reach: making
 * them again would change nothing. Asked of the fog itself, since the
 * server answers a press together with whatever else it took by then, such
 * as another DM's Fog all, and in either order.
 */
export function fogHolds(ops: readonly FogOp[], scene: Scene, tiles: FogGround["tiles"]): boolean {
  return Object.keys(rasterizeFogOps(tiles, scene.id, scene.bounds, [...ops], sceneGrid(scene))).length === 0;
}

/**
 * What the answer to one press calls, made as the press goes out with the
 * edits it makes. Only a press the server took leaves a receipt, and only
 * on the scene it was for, with the fog as it made it and nothing done
 * since: late words under a new gesture would read as that gesture's own,
 * and the first of two quick presses would speak over the second. `room`
 * reads the scene shown and its fog tiles as the answer finds them.
 */
export function fogReceipt(
  store: StoreApi<FogToolState>,
  press: { op: FogPress; sceneId: string; ops: readonly FogOp[] },
  room: () => { scene: Scene | undefined; tiles: FogGround["tiles"] | undefined },
): OnAnswer {
  const gesture = store.getState().gesture + 1;
  store.setState({ gesture });
  return (answer) => {
    if (answer !== "taken" || store.getState().gesture !== gesture) return;
    const { scene, tiles } = room();
    if (!scene || !tiles || scene.id !== press.sceneId || !fogHolds(press.ops, scene, tiles)) return;
    const said: FogSaid = { op: press.op, ground: fogGround(scene, tiles) };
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
