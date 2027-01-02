import { useStore } from "zustand";
import { useReloadHold } from "../../state/reloadHold.ts";
import type { ReloadHold } from "../../state/types.ts";
import { useRoomView } from "../../state/view.ts";
import { boxToApply, useGridStore } from "./store.ts";

const until = "finish lining up the grid";
const OPEN: ReloadHold = { until, place: true };
const TO_APPLY: ReloadHold = { until };

/**
 * Holds the page's own reload while Line up grid is open, beside the page.
 * The box is on this device alone until Apply, and the step that follows a
 * new map image opens only once, while a reload puts the tool down
 * (toolKeeps.ts), so it would leave the DM with a grid nobody lined up.
 * With nothing to apply only the open tool would go, which Leave room
 * doesn't ask about.
 */
export function GridHold(): null {
  const open = useRoomView((s) => s.you?.role === "dm" && s.local.tool === "grid");
  const scene = useRoomView((s) => (open && s.sceneId ? s.floorView?.scenes[s.sceneId] : undefined));
  const waiting = useStore(useGridStore(), (s) => scene !== undefined && boxToApply(s, scene)?.waiting === true);
  useReloadHold(open, waiting ? TO_APPLY : OPEN);
  return null;
}
