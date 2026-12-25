import type { RoomState } from "#shared/model.ts";
import type { RoomScope } from "../../state/scope.ts";
import type { RoomUi } from "../../state/store.ts";
import type { Size } from "../../lib/camera.ts";
import { layoutSize } from "../device/layout.ts";
import { uiScale } from "../device/settings.ts";
import type { BlockRoller } from "./blockRolls.ts";
import { diceFoldsSlot, foldKey, foldKind } from "./diceFolds.ts";
import { groupSaveSlot } from "./groupSave/store.ts";
import { creatureKey } from "./options.ts";
import { optionSlot } from "./optionState.ts";

/** The groups a sheet's headings open: its weapons are the Dice panel's Actions. */
export type SheetGroup = "actions" | "spells";

/**
 * A sheet's Roll attacks and Roll spells: the Dice panel on that sheet's
 * creature, at the group its rolls stand in, with the focus on the group's
 * fold. The DM's press selects the creature's token, without its window, as
 * the panel shows the token selected. A player's picks the creature there.
 * The group opens whatever the folds say and nothing is stored
 * (diceFolds.ts reveal), and a group save shown in Dice steps back to the
 * panel's first page, as a token window's Roll has it do.
 *
 * `from` is the panel the press was in (features/panels.ts usePanelHere),
 * so with two panels Dice opens in the other pane and the sheet stays.
 */
export function openDiceAt(scope: RoomScope, ui: Pick<RoomUi, "select" | "openPanel">, view: Pick<RoomState, "tokens">, roller: BlockRoller, group: SheetGroup, options: { dm: boolean; from?: string | null; layout?: Size }): void {
  const key = creatureKey(view, roller.creature);
  const store = scope.get(optionSlot);
  // The creature as the panel will name it, since a token and its character may fold as two kinds.
  const shown = options.dm && roller.tokenId !== undefined ? { tokenId: roller.tokenId } : roller.creature;
  if (options.dm) {
    if (roller.tokenId !== undefined) ui.select(roller.tokenId);
  } else store.setState({ picked: key });
  const folds = scope.get(diceFoldsSlot);
  // Read at this layout first: a panel that has not shown yet would else keep a phone's starts on a computer.
  folds.get(options.layout ?? layoutSize(window, uiScale()));
  folds.reveal(foldKey(foldKind(view, shown), group));
  const groupSave = scope.get(groupSaveSlot);
  if (groupSave.getState().shownIn === "dice") groupSave.setState({ shownIn: null });
  store.setState({ land: { key, group } });
  ui.openPanel("dice", options.from ? { from: options.from } : undefined);
}
