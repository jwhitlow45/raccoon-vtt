import { createStore } from "zustand/vanilla";
import type { Light } from "#shared/model.ts";
import type { Point } from "../../lib/camera.ts";
import { scopeSlot } from "../../state/scope.ts";
import { keepsOf, type Keeps } from "../keeps.ts";
import { PLACED_LIGHTS } from "../vision/presets.ts";

/**
 * The builder's Light mode on this Room page (client/state/scope.ts): the
 * preset a tap places, whether the selected light's pane is open, and the
 * gesture in progress. Which light is selected, and where it is being
 * dragged to, live in the builder's own light slot (builder/lightTap.ts),
 * which draws its rings.
 */
export type LightModeState = {
  /** The name of the preset a tap places (vision/presets.ts PLACED_LIGHTS). */
  preset: string;
  /** The selected light's pane is open. A tap on a light opens it, placing one does not. */
  paneOpen: boolean;
};

export type LightGesture =
  /** A press on a light, as it stood then: a tap opens its pane, a drag moves it. `grab` is where on the light the finger is. */
  | { kind: "light"; light: Light; grab: Point; downAt: Point }
  /** A press on empty map: a tap places a light. */
  | { kind: "place"; sceneId: string; downAt: Point };

export const lightModeSlot = scopeSlot(() => ({
  store: createStore<LightModeState>(() => ({ preset: "Torch", paneOpen: false })),
  gesture: null as LightGesture | null,
}));

/** What Light mode keeps over a reload: the light a tap places. */
export const lightKeeps: Keeps = keepsOf((scope) => scope.get(lightModeSlot).store, {
  preset: (x): x is string => PLACED_LIGHTS.some((light) => light.name === x),
});
