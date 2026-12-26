import { fitSlot } from "../../canvas/fitSlot.ts";
import { fitScale } from "../../canvas/clearMap.ts";
import type { RoomState } from "#shared/model.ts";
import type { RoomScope } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { RoomActions } from "../../state/types.ts";
import { pickTemplate } from "../areas/AreaTool.tsx";
import { lightSlot } from "../builder/lightTap.ts";
import { builderSlot, labelPaneSlot } from "../builder/store.ts";
import { sameDoor } from "../doors/doors.ts";
import { doorPillSlot } from "../doors/store.ts";
import { stampSlot } from "../builder/stamps/store.ts";
import { toolShown } from "../modules/gate.ts";
import { findOnBoard, findTokenCamera, targetOn } from "../find/findToken.ts";
import { groundIn, type BoardPick } from "../../canvas/boardPick.ts";
import { lightModeSlot } from "../lights/store.ts";
import { pinSlot } from "../pins/store.ts";
import { trapSlot } from "../traps/store.ts";
import { flash } from "./flash.ts";
import { frameRect, openlyListed, rowRect, type OutlineRow } from "./rows.ts";

/**
 * A tap on an outliner row (docs/design/design-v1-dm-tools.md 3.2): the map frames
 * the item with the Find my token framing, and the item is picked where it
 * can be. A token opens its action bar, a label, a pin or a trap its pane, an area
 * becomes the area tool's pick, and a stamp or a light opens the builder in
 * its mode with it selected. A door opens its pill over its flash, with
 * focus on it where no pointer made the pick (`keyless`): after a click the
 * next Space is meant for the map, and would open the door instead. The rest have no selection, so their outline flashes. A row whose tool is a part hidden on this device only frames the
 * thing, with no tool (docs/design/design-v1-features.md 8): only the DM's
 * rows name a tool, so the DM's choices decide.
 *
 * The caller closes a phone's sheet first, so the item is not under it. The
 * players' maps come along to what every player has (rows.ts openlyListed).
 * Where the item is comes from the same room as that answer, not from the
 * row: one drawn before another DM moved it still holds the old place, which
 * the players may never have been shown.
 */
export function focusOutlineRow(row: OutlineRow, env: { scope: RoomScope; ui: RoomUi; actions: RoomActions; sceneId: string; tokens: RoomState["tokens"]; selected: string | null; keyless?: boolean }): void {
  pick(row, env);
  const token = row.kind === "token" ? env.tokens[row.id] : undefined;
  // The map moves once the pick is drawn, so the item lands clear of the window it opens, and nothing keeps clear of a sheet or a window it closed.
  env.scope.get(fitSlot).show?.(env.sceneId, (now, room) => {
    if (row.kind === "token") {
      // A token's ring where it draws, as Find my token frames it (the DM's every token stands).
      const there = now.token(row.id);
      return there ? findTokenCamera(now, now.pick, there) : null;
    }
    // Anything else is fitted between the bars with the room round it, at the highest drawn ground under its box, and farther out where the thing itself would still run under a cover: a big room fitted whole with its surroundings into the strip over a sheet would be too small to read.
    const rect = rowRect(room, env.sceneId, row);
    if (!rect) return null;
    const ground = (board: BoardPick) => groundIn(board, rect);
    return findOnBoard(now, frameRect(rect), now.pick, { fit: ground, at: ground }, (found, board) =>
      Math.min(fitScale(now.viewport, now.bars, found, FIT_PADDING_PX), fitScale(now.viewport, now.clear, targetOn(board, rect, ground(board)), FIT_PADDING_PX)),
    );
  }, (room) => openlyListed(room, env.sceneId, row));
}

/** The room a fit keeps round what it frames, in px (lib/camera.ts fitRect). */
const FIT_PADDING_PX = 24;

/** The tool a row's pick takes, where it takes one: the rows of a hidden part only frame the thing. */
const ROW_TOOL: Partial<Record<OutlineRow["kind"], string>> = { area: "area", stamp: "build", light: "build", pin: "pin", trap: "trap" };

function pick(row: OutlineRow, env: { scope: RoomScope; ui: RoomUi; actions: RoomActions; sceneId: string; selected: string | null; keyless?: boolean }): void {
  const { scope, ui } = env;
  const tool = ROW_TOOL[row.kind];
  if (tool !== undefined && !toolShown(tool, "dm")) return;
  switch (row.kind) {
    case "token":
      ui.setTool("select");
      ui.select(row.id);
      ui.showActions(true);
      return;
    case "label":
      // The pane opens with the Select tool, and one thing floats over the map at a time (builder/labelTap.ts).
      ui.setTool("select");
      ui.select(null);
      scope.get(labelPaneSlot).setState({ labelId: row.id });
      return;
    case "area":
      ui.select(null);
      pickTemplate(scope, row.id, env.actions);
      ui.setTool("area");
      return;
    case "stamp":
      ui.select(null);
      scope.get(builderSlot).store.setState({ mode: "stamp" });
      scope.get(stampSlot).store.setState({ selectedId: row.id, preview: null });
      ui.setTool("build");
      return;
    case "light":
      ui.select(null);
      scope.get(builderSlot).store.setState({ mode: "light" });
      scope.get(lightSlot).setState({ lightId: row.id, dragTo: null });
      scope.get(lightModeSlot).store.setState({ paneOpen: true });
      ui.setTool("build");
      return;
    case "pin":
      // The pane opens with the Pin tool, as a tap with it does (pins/PinTool.tsx).
      ui.select(null);
      ui.setTool("pin");
      scope.get(pinSlot).store.setState({ paneId: row.id, placing: null });
      return;
    case "trap":
      // The pane opens with the Trap tool, as a tap with it does (traps/TrapTool.tsx). A selection stays, for Set it off.
      ui.setTool("trap");
      scope.get(trapSlot).store.setState({ paneId: row.id, picking: null });
      return;
    case "door": {
      const slot = scope.get(doorPillSlot);
      const { pill } = slot.getState();
      const open = pill && row.door && pill.sceneId === env.sceneId && sameDoor(pill.ref, row.door) ? pill : null;
      // As a tap on the door with the Select tool (doors/tap.ts): the selected token lets go, and is who opens it. A pill already open let it go at the pick before.
      const selected = env.selected ?? open?.selected;
      ui.setTool("select");
      ui.select(null);
      if (row.door) slot.setState({ pill: { sceneId: env.sceneId, ref: row.door, ...(env.keyless ? { focus: true } : {}), ...(selected !== undefined ? { selected } : {}) } });
      flash(scope, { sceneId: env.sceneId, rect: row.rect, ...(row.segment ? { segment: row.segment } : {}) });
      return;
    }
    case "drawing":
    case "window":
      flash(scope, { sceneId: env.sceneId, rect: row.rect, ...(row.segment ? { segment: row.segment } : {}) });
      return;
  }
}
