import type { ToolContext } from "./tools.ts";

/**
 * The thing a drag ends on, as the page has it now, or null once the DM has turned to another scene. One deleted under the
 * finger is the one that was pressed: its change goes all the same, and the room's refusal tells this DM why it is gone.
 */
export function draggedThing<T extends { id: string; sceneId: string }>(ctx: Pick<ToolContext, "scene">, things: Readonly<Record<string, T | undefined>> | undefined, pressed: T): T | null {
  const thing = things?.[pressed.id] ?? pressed;
  return thing.sceneId === ctx.scene.id ? thing : null;
}
