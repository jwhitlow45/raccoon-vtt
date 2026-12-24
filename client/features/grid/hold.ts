import { useReloadHold } from "../../state/reloadHold.ts";
import { useRoomView } from "../../state/view.ts";

/**
 * Holds the page's own reload while Line up grid is open, beside the page.
 * The box is on this device alone until Apply, and the step that follows a
 * new map image opens only once, so a reload would leave the DM on the
 * players' scene with a grid nobody lined up.
 */
export function GridHold(): null {
  const open = useRoomView((s) => s.you?.role === "dm" && s.local.tool === "grid");
  useReloadHold(open, "typed", "finish lining up the grid");
  return null;
}
