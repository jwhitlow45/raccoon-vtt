import type { EphEvent } from "#shared/protocol.ts";
import { fitSlot } from "../../canvas/fitSlot.ts";
import type { RoomActions } from "../../state/types.ts";
import { focusEvent } from "../dm/camera.ts";
import type { ToolContext } from "../tools.ts";

/**
 * The least zoom a "look here" asks for, so a DM zoomed far out still shows
 * players a spot they can read on a phone. `focusEvent` caps the other end
 * at the protocol's limit.
 */
const FOCUS_MIN = 24;

/** The focus event a DM's "look here" tap sends: the tapped point at the zoom the others have of the DM's map (canvas/fitSlot.ts `zoom`), within those bounds. */
export function lookHereEvent(world: { x: number; y: number }, { scope, camera }: Pick<ToolContext, "scope" | "camera">): Extract<EphEvent, { k: "focus" }> {
  const zoom = scope.get(fitSlot).zoom?.() ?? camera().scale;
  return focusEvent({ x: world.x, y: world.y, zoom: Math.max(FOCUS_MIN, zoom) });
}

/** Sends every player's view to a spot the DM tapped, and tells this page's map that they are there. */
export function sendLookHere(world: { x: number; y: number }, ctx: Pick<ToolContext, "scope" | "camera"> & { actions: Pick<RoomActions, "sendEph"> }): void {
  const event = lookHereEvent(world, ctx);
  ctx.actions.sendEph(event);
  ctx.scope.get(fitSlot).looks?.({ x: event.x, y: event.y, zoom: event.zoom! });
}
