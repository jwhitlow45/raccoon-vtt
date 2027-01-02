import { distance, TAP_SLOP_PX } from "../../lib/gestures.ts";
import { LIGHT_REACH_PX, lightAt, lightSlot } from "../builder/lightTap.ts";
import { modeHandlers } from "../builder/modeHandlers.ts";
import { builderSlot } from "../builder/store.ts";
import type { ToolContext, ToolPointer, ToolPointerHandlers } from "../tools.ts";
import { PLACED_LIGHTS } from "../vision/presets.ts";
import { lightChange, lightSpot, lightsOn, placedLight, placeRefusal } from "./rules.ts";
import { lightModeSlot } from "./store.ts";

function note(ctx: ToolContext, text: string | null): void {
  ctx.scope.get(builderSlot).store.setState({ note: text });
}

/**
 * The builder's Light mode (docs/design/design-v1-maps-vision.md section 4.3.1).
 * A press on a light selects it and shows its reach. Lifted without moving,
 * it opens the light's pane. Dragged, it moves the light, which follows the
 * finger and is sent once when let go. A tap on empty map places the
 * chosen preset there, or, while a pane is open, closes it, so a tap meant
 * to dismiss the pane never drops a light under it. Each gesture is one op,
 * so undo takes back one gesture.
 */
export const lightPointer = {
  down(p: ToolPointer, ctx: ToolContext): void {
    const slot = ctx.scope.get(lightModeSlot);
    note(ctx, null);
    const sceneId = ctx.scene.id;
    const hit = lightAt(ctx.getState().floorView?.lights, sceneId, p.world, LIGHT_REACH_PX / ctx.camera().scale);
    if (hit) {
      ctx.scope.get(lightSlot).setState({ lightId: hit.id, dragTo: null });
      slot.gesture = { kind: "light", light: hit, grab: { x: p.world.x - hit.x, y: p.world.y - hit.y }, downAt: p.screen };
      return;
    }
    slot.gesture = { kind: "place", sceneId, downAt: p.screen };
  },

  move(p: ToolPointer, ctx: ToolContext): void {
    const g = ctx.scope.get(lightModeSlot).gesture;
    if (!g || g.kind !== "light") return;
    const selection = ctx.scope.get(lightSlot);
    // A press that has not moved past a tap's slop is still a tap that opens the pane.
    if (!selection.getState().dragTo && distance(g.downAt, p.screen) <= TAP_SLOP_PX) return;
    selection.setState({ dragTo: lightSpot({ x: p.world.x - g.grab.x, y: p.world.y - g.grab.y }, ctx.scene.bounds) });
  },

  up(p: ToolPointer, ctx: ToolContext): void {
    const slot = ctx.scope.get(lightModeSlot);
    const g = slot.gesture;
    slot.gesture = null;
    if (!g) return;
    const selection = ctx.scope.get(lightSlot);
    const lights = ctx.getState().floorView?.lights;
    if (g.kind === "place") {
      // A drag across empty map does nothing here: two fingers move the map.
      if (distance(g.downAt, p.screen) > TAP_SLOP_PX || ctx.scene.id !== g.sceneId) return;
      if (slot.store.getState().paneOpen) {
        slot.store.setState({ paneOpen: false });
        selection.setState({ lightId: null, dragTo: null });
        return;
      }
      const refusal = placeRefusal(lightsOn(lights, g.sceneId));
      if (refusal) {
        note(ctx, refusal);
        return;
      }
      const preset = PLACED_LIGHTS.find((l) => l.name === slot.store.getState().preset) ?? PLACED_LIGHTS[1]!;
      const id = ctx.actions.newId();
      ctx.actions.dispatch({ t: "build.lights", sceneId: g.sceneId, put: [placedLight(id, lightSpot(p.world, ctx.scene.bounds), preset)] });
      selection.setState({ lightId: id, dragTo: null });
      return;
    }
    const dragTo = selection.getState().dragTo;
    selection.setState({ dragTo: null });
    const there = lights?.[g.light.id];
    if ((there ?? g.light).sceneId !== ctx.scene.id) return;
    if (!dragTo) {
      // Undone or erased by another DM while it was pressed: nothing left to open.
      if (there) slot.store.setState({ paneOpen: true });
      return;
    }
    if (dragTo.x === there?.x && dragTo.y === there.y) return;
    // A light deleted under the finger is moved all the same: the room refuses that, which tells this DM why it is gone.
    ctx.actions.dispatch(lightChange(there ?? g.light, { x: dragTo.x, y: dragTo.y }));
  },

  /** A second finger landed or the tool changed: the gesture ends without sending anything. */
  cancel(ctx: ToolContext): void {
    ctx.scope.get(lightModeSlot).gesture = null;
    ctx.scope.get(lightSlot).setState({ dragTo: null });
  },
};

/**
 * Light mode in front of the builder's pointer handlers. It takes the rest
 * of a gesture that began elsewhere too, once the mode is Light.
 */
export function withLightMode(handlers: ToolPointerHandlers): ToolPointerHandlers {
  const lightMode = (ctx: ToolContext) => ctx.scope.get(builderSlot).store.getState().mode === "light";
  return modeHandlers(lightPointer, lightMode, (ctx) => ctx.scope.get(lightModeSlot).gesture !== null || lightMode(ctx), handlers);
}
