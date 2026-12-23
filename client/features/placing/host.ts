import type { Scene } from "#shared/model.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import { footprintGround } from "#shared/rules/heights.ts";
import { cellNameAt } from "../../lib/cellWords.ts";
import type { View } from "../../lib/view.ts";
import type { RoomScope } from "../../state/scope.ts";
import { stageKeysSlot } from "../../state/shortcuts.ts";
import { sayTool } from "../../state/toolbar.ts";
import { focusPlaced, placementSlot, placingNow, type PlaceHost } from "../tokens/placement.ts";
import type { ToolContext } from "../tools.ts";
import { markerShown, markerStart, markerStep, markerWithin, markerWords, type Marker } from "./marker.ts";
import { placersSlot } from "./placers.ts";

/** A held arrow is heard once, from where it left the marker, as a window moved by keys is (canvas/TokenActionBar.tsx). */
const KEYS_REST_MS = 500;

/** What the marker works in now: the scene, the tool in use and the view, read when a key is pressed. */
export type Here = { ctx: ToolContext; tool: string; scene: Scene; view: View };

/** The marker's side of what has focus. */
export type MarkerFocus = {
  /** The marker takes focus with its next render. */
  take(): void;
  /** Whether no control has it: it is nowhere, on the page or on the map (pages/mapFocus.ts). */
  loose(): boolean;
};

export type Voice = {
  now(text: string): void;
  /** Says `text` once the keys rest, unless it is no longer `true` by then. */
  atRest(text: string, stillTrue: () => boolean): void;
  stop(): void;
};

/** The tool's polite status, with held keys heard once, when they rest. */
export function restingVoice(scope: RoomScope): Voice {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    stop,
    now(text) {
      stop();
      sayTool(scope, text);
    },
    atRest(text, stillTrue) {
      stop();
      timer = setTimeout(() => {
        timer = null;
        if (stillTrue()) sayTool(scope, text);
      }, KEYS_REST_MS);
    },
  };
}

/**
 * What the keys and the options row's button do to the marker, apart from
 * its drawing (PlaceMarker.tsx).
 */
export function createPlaceHost(scope: RoomScope, read: () => Here, voice: Voice, focus: MarkerFocus): PlaceHost {
  const slot = scope.get(placementSlot);
  const keys = scope.get(stageKeysSlot);
  const start = (): Marker => {
    const { scene, tool } = read();
    const middle = keys.middle?.() ?? { x: scene.bounds.w / 2, y: scene.bounds.h / 2 };
    return markerStart(sceneGrid(scene), scene.bounds, middle, tool, scene.id);
  };
  const show = () => {
    focus.take();
    const { scene } = read();
    const marker = start();
    slot.store.setState({ marker });
    voice.now(markerShown(cellNameAt(sceneGrid(scene), scene.bounds, marker.at)));
  };
  return {
    show,
    step(arrow, by, held = false) {
      const { ctx, scene, tool, view } = read();
      const m = slot.store.getState().marker;
      if (m === null || m.tool !== tool || m.sceneId !== scene.id) {
        if (placingNow(scope, tool)) show();
        return;
      }
      const grid = sceneGrid(scene);
      const next = markerStep(grid, scene.bounds, view, markerWithin(grid, scene.bounds, m), arrow, by);
      // A drag of the map leaves the marker standing with focus on the page, where the arrows still move it and Enter would place nothing.
      if (focus.loose()) focus.take();
      slot.store.setState({ marker: next });
      const chunks = ctx.getState().view?.buildChunks ?? {};
      const words = markerWords(next, isHex(grid) ? "hex" : "square", footprintGround(chunks, { sceneId: scene.id, size: "medium", x: next.at.x - 0.5, y: next.at.y - 0.5 }), cellNameAt(grid, scene.bounds, next.at));
      // The words are about this marker, here. However it goes or moves meanwhile, by Escape, another tool, a placement or another device's change to the scene, they are not said.
      if (held) voice.atRest(words, () => slot.store.getState().marker === next);
      else voice.now(words);
    },
    commit() {
      const { ctx, scene, tool } = read();
      const placer = scope.get(placersSlot).get(tool);
      if (!placer || !placingNow(scope, tool)) return;
      const shown = slot.store.getState().marker;
      const at = shown ? markerWithin(sceneGrid(scene), scene.bounds, shown).at : start().at;
      const what = placer.what(ctx);
      const out = placer.commit(at, ctx);
      if (out.placed === null) {
        // Still waiting, with the marker where it was. A refused op has said why in a toast of its own.
        if (out.why !== null) ctx.ui.notify(out.why);
        return;
      }
      slot.keyed = shown ? out.placed : null;
      slot.store.setState({ marker: null, opener: null });
      voice.now(`Placed ${what}.`);
      // A pin's pane takes focus itself (features/pins/PinPane.tsx).
      if (ctx.getState().local.tool !== tool) focusPlaced(scope);
    },
  };
}
