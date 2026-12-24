import { useReloadHold } from "../../state/reloadHold.ts";
import type { ReloadHold } from "../../state/types.ts";
import { useRoomView } from "../../state/view.ts";

const LINING_UP: ReloadHold = { until: "finish lining up the grid", place: true };

/**
 * Holds the page's own reload while Line up grid is open, beside the page.
 * The box is on this device alone until Apply, and the step that follows a
 * new map image opens only once, so a reload would leave the DM on the
 * players' scene with a grid nobody lined up.
 */
export function GridHold(): null {
  const open = useRoomView((s) => s.you?.role === "dm" && s.local.tool === "grid");
  useReloadHold(open, LINING_UP);
  return null;
}
