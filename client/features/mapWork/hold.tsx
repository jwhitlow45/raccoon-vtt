import { useEffect } from "react";
import { useStore } from "zustand";
import { ownEntry } from "#shared/records.ts";
import { isHex, sceneGrid } from "#shared/rules/grid.ts";
import { sceneGate } from "../../lib/scene.ts";
import { useReloadHold } from "../../state/reloadHold.ts";
import { useRoomScope, useScoped } from "../../state/scope.ts";
import { tuckEvent } from "../../state/toolbar.ts";
import type { ReloadHold } from "../../state/types.ts";
import { useRoomView } from "../../state/view.ts";
import { areaSlot } from "../areas/store.ts";
import { builderSlot } from "../builder/store.ts";
import { drawSlot } from "../drawings/store.ts";
import { fogSlot } from "../fog/store.ts";
import { pinSlot } from "../pins/store.ts";
import { PIN_TOOL_ID, PLACE_TOOL_ID, placementSlot } from "../tokens/placement.ts";

/** What ends each, by the buttons of its tool's own row. Leave room asks about none of them (`place`), since each is soon made again. */
const work = (until: string): ReloadHold => ({ until, place: true });
export const MAP_WORK = {
  area: work("place or cancel your area"),
  trapArea: work("save or cancel the trap's area"),
  room: work("close or cancel your room"),
  wallLine: work("finish or cancel your wall line"),
  wing: work("add your wing or close its pane"),
  fogShape: work("close your fog shape or undo its corners"),
  drawnShape: work("finish or cancel your shape"),
  token: work("place or cancel your token"),
  pin: work("place or cancel your pin"),
} as const;

/**
 * Holds the page's own reload while something on the map is begun and not
 * done, such as an area aimed and not placed
 * (docs/design/design-v1-reload-keeps.md 5): it can stand for minutes, and a
 * reload would take it in the middle of a question about it.
 *
 * It stands beside the page and reads the tools' stores. Each hold counts
 * only on a map, with its tool in hand and while that tool's row has the
 * buttons that end it, so none is left that nobody can end: with no scene
 * open a character picked to be placed has nowhere to go. A row tucked away
 * comes back as an update starts to wait, since its notice names the row's
 * buttons.
 */
export function MapWorkHold(): null {
  const tool = useRoomView((s) => s.local.tool);
  const onMap = useRoomView((s) => sceneGate({ view: s.view, sceneId: s.sceneId, role: s.you?.role ?? "player" }).kind === "ready");
  const scene = useRoomView((s) => (s.sceneId ? s.floorView?.scenes[s.sceneId] : undefined));
  const area = useStore(useScoped(areaSlot).store, (s) => (s.draft === null ? null : s.forTrap === null ? MAP_WORK.area : MAP_WORK.trapArea));
  const onHexes = scene !== undefined && isHex(sceneGrid(scene));
  const build = useStore(useScoped(builderSlot).store, (s) => {
    if (s.mode === "wing" && s.wingOpen) return MAP_WORK.wing;
    if (s.mode === "poly" && s.poly.length > 0) return MAP_WORK.room;
    return s.mode === "edge" && onHexes && s.line.length > 0 && s.lineScene === scene.id ? MAP_WORK.wallLine : null;
  });
  const fog = useStore(useScoped(fogSlot).store, (s) => (s.shape === "poly" && s.poly.length > 0 && scene?.fogEnabled ? MAP_WORK.fogShape : null));
  const draw = useStore(useScoped(drawSlot).store, (s) => (s.draft?.kind === "polygon" && s.draft.points.length > 0 ? MAP_WORK.drawnShape : null));
  const token = useStore(useScoped(placementSlot).store, (s) => (s.pending.kind === "blank" ? null : MAP_WORK.token));
  const pin = useStore(useScoped(pinSlot).store, (s) => (s.placing === null ? null : MAP_WORK.pin));
  const held = onMap ? (ownEntry({ area, build, fog, draw, [PLACE_TOOL_ID]: token, [PIN_TOOL_ID]: pin }, tool) ?? null) : null;
  useReloadHold(held !== null, held ?? undefined);

  const scope = useRoomScope();
  const waits = useRoomView((s) => s.updateWaiting === true) && held !== null;
  useEffect(() => {
    if (waits) tuckEvent(scope, tool, { kind: "show", tool });
  }, [waits, scope, tool]);
  return null;
}
