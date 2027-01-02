import { createStore, type StoreApi } from "zustand/vanilla";
import type { FogOp, FogTile, Scene } from "#shared/model.ts";
import { rasterizeFogOps } from "#shared/rules/fog.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { saidMs } from "../../lib/said.ts";
import type { OnAnswer, RoomView } from "../../state/types.ts";
import { scopeSlot, useScoped, type RoomScope } from "../../state/scope.ts";
import { keepsOf, oneOf, wordOf, type Keeps } from "../keeps.ts";
import { visionOn } from "../vision/sightMode.ts";
import type { FogMode, Point } from "./shapes.ts";

/**
 * The fog tool's choices and its gesture in progress, local to this device.
 * Fog changes only through ops: to the scene's draft by default, or straight
 * to the players in live mode (design 13.2).
 */
export type FogShapeKind = "rect" | "poly" | "brush" | "room";

/** What changes the players' fog at once, whatever the tool is set to: Remove all fog, Fog all, and the draft sent to the players. */
export type FogPress = "reveal" | "hide" | "publish";

/** What a receipt's words depend on, read off the room as this page holds it. */
export type FogGround = {
  scene: Scene;
  tiles: Readonly<Record<string, FogTile>>;
  /** Every part of the room that players' sight on the scene is worked out from. Empty without party vision, when only an edit shows them more. */
  sight: readonly unknown[];
};

/** A press the server took, whether any of its edits hid ground, and the ground as it left it. */
export type FogSaid = { op: FogPress; hid: boolean; ground: FogGround };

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

/**
 * The ground of the floor shown. `sight` holds what sight is worked out
 * from (shared/rules/vision.ts, and openingSight.ts between floors), not
 * the sight itself: on a per-player scene the DM's page holds only every
 * player's joined, which stays the same when one of them comes to see what
 * another saw already. It is read off every floor of the scene, since an
 * opening shows players part of the next one. A door, a wall or a change
 * of height counts among the scenes, whose walls version it moves on
 * (shared/reducer/tx.ts bumpWalls). The store keeps a part's identity
 * while nothing in it was written, so comparing them is cheap, and a move
 * out and back still counts.
 */
export function fogGround(v: Pick<RoomView, "sceneId" | "view" | "floorView">): FogGround | null {
  const { view, floorView } = v;
  const scene = v.sceneId ? floorView?.scenes[v.sceneId] : undefined;
  if (!view || !floorView || !scene) return null;
  const sight = visionOn(scene) ? [view.scenes, view.tokens, view.characters, view.lights, view.floorLinks, view.openFloors, view.holders, view.meta] : [];
  return { scene, tiles: floorView.fogTiles, sight };
}

const sameSight = (a: FogGround, b: FogGround) => a.sight.length === b.sight.length && a.sight.every((part, i) => part === b.sight[i]);

/**
 * Whether a receipt still speaks of this ground. An undo, a co-DM's edit
 * and new ground past the old edge each take its words away. Where the
 * press hid ground, so does anything that can show players some of it
 * again: a move, a light, a door, a setting of their sight, or a blackout
 * or another map for the players, which the room holds with its settings.
 */
export function saidOn(said: FogSaid | null, now: FogGround | null): FogSaid | null {
  if (!said || !now) return null;
  const was = said.ground;
  const same = was.scene.id === now.scene.id && was.scene.bounds.w === now.scene.bounds.w && was.scene.bounds.h === now.scene.bounds.h && was.tiles === now.tiles;
  return same && (!said.hid || sameSight(was, now)) ? said : null;
}

/** The edits a press makes. Remove all fog and Fog all are one edit over the whole scene. */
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
 * and the first of two quick presses would speak over the second. A press
 * that hid ground leaves none once something moved before its answer, which
 * may have shown players that ground on the way. `room` reads the ground
 * as it is when called.
 */
export function fogReceipt(
  store: StoreApi<FogToolState>,
  press: { op: FogPress; sceneId: string; ops: readonly FogOp[] },
  room: () => FogGround | null,
): OnAnswer {
  const hid = press.ops.some((o) => o.mode === "hide");
  const before = room();
  const gesture = store.getState().gesture + 1;
  store.setState({ gesture });
  return (answer) => {
    if (answer !== "taken" || store.getState().gesture !== gesture) return;
    const ground = room();
    if (!before || !ground || ground.scene.id !== press.sceneId || !fogHolds(press.ops, ground.scene, ground.tiles)) return;
    if (hid && !sameSight(before, ground)) return;
    const said: FogSaid = { op: press.op, hid, ground };
    store.setState({ said });
    setTimeout(() => {
      if (store.getState().said === said) store.setState({ said: null });
    }, saidMs());
  };
}

/** Add or remove fog, in the row's order, which the tool's key steps through too. Named for the fog itself, so they never read like the publish button. */
export const FOG_MODES: readonly { value: FogMode; label: string; short?: string }[] = [
  // The short word is for the narrow row's chip, where the whole of it would push the draft's button into ⋯.
  { value: "reveal", label: "Remove fog", short: "Remove" },
  { value: "hide", label: "Add fog" },
];

/** What the tool keeps over a reload. Live starts over as Draft, or the first tap of a phone out of a pocket would show players the map. */
export const fogKeeps: Keeps = keepsOf((scope) => scope.get(fogSlot).store, {
  mode: oneOf(FOG_MODES),
  shape: wordOf<FogShapeKind>({ rect: true, poly: true, brush: true, room: true }),
  width: oneOf(BRUSH_WIDTHS.map((value) => ({ value }))),
});

/** Whether the next shape removes fog or adds it. A polygon keeps its corners and a draft keeps waiting. */
export function pickFogMode(scope: RoomScope, mode: FogMode): void {
  scope.get(fogSlot).store.setState({ mode });
}
