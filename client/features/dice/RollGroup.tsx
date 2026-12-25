import { Go, Line } from "../../components/kinds/index.ts";
import { useRoomScope } from "../../state/scope.ts";
import { useRoomUi, useRoomView } from "../../state/view.ts";
import { usePanelHere } from "../panels.ts";
import type { BlockRoller } from "./blockRolls.ts";
import { openDiceAt, type SheetGroup } from "./openDiceAt.ts";

const WORDS: Record<SheetGroup, string> = { actions: "Roll attacks", spells: "Roll spells" };

/**
 * The way from a sheet's weapons or spells to their rolls
 * (docs/design/design-v1-roll-options.md, As built): the lines under it stay text, and
 * the Dice panel has the attacks, the damage and the spell levels.
 */
export function RollGroup(props: { roller: BlockRoller; group: SheetGroup }) {
  const scope = useRoomScope();
  const ui = useRoomUi();
  const view = useRoomView((s) => s.view);
  const dm = useRoomView((s) => s.you?.role === "dm");
  const from = usePanelHere();
  if (!view) return null;
  return (
    <Line>
      <Go onClick={() => openDiceAt(scope, ui, view, props.roller, props.group, { dm, from })}>{WORDS[props.group]}</Go>
    </Line>
  );
}
