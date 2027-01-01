import { useRef, useState } from "react";
import type { Character } from "#shared/model.ts";
import { Open } from "../../components/kinds/index.ts";
import { Menu, type MenuAct } from "../../components/Menu.tsx";
import { Popover, usePopover } from "../../components/Popover.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomActions, useRoomUi } from "../../state/view.ts";
import { rollModeBound } from "../dice/RollModeMenu.tsx";
import { partMark } from "../modules/gate.ts";
import { reasonText } from "../resources/logic.ts";
import { useRowStatus } from "../resources/ResourceRows.tsx";
import { slotChoices } from "./logic.ts";

/**
 * A character's spell slots as one button in the quick band
 * (features/tokens/QuickBand.tsx): what is left by level, and a menu with a
 * row per level that spends one slot, by the op Uses' own rows send. A
 * spent slot comes back in Uses. The menu stays open and deaf to a second
 * tap until the answer, then closes, or says why nothing was spent.
 * Nothing for a character without slots, or for a viewer whose copy holds
 * no classes. Spell slots hidden on this device are gated where the button
 * mounts, and it carries the part's mark (docs/design/design-v1-features.md 8).
 */
export function SlotsMenu(props: { character: Character }) {
  const actions = useRoomActions();
  const [waits, setWaits] = useState<string | null>(null);
  const [status, setStatus] = useRowStatus();
  const ui = useRoomUi();
  const menu = usePopover({ kind: "menu", onClose: () => setStatus(null) });
  const latest = useRef(menu);
  latest.current = menu;
  const choices = slotChoices(props.character);
  if (!choices) return null;
  const items = choices.rows.map(
    (row): MenuAct => ({
      id: row.id,
      title: row.text,
      kind: "action",
      disabled: row.off !== null,
      busy: waits !== null,
      ...(row.off !== null ? { description: row.off } : {}),
      ...(waits === row.id ? { note: "…" } : {}),
    }),
  );
  const pick = (id: string) => {
    const row = choices.rows.find((r) => r.id === id);
    if (!row) return "stay";
    setStatus(null);
    const settle = (words: string | null) => {
      setWaits(null);
      if (words === null) {
        setStatus(null);
        latest.current.close("pick");
      } else if (latest.current.open) setStatus({ text: words, refused: true });
      // Closed meanwhile, the menu shows no line.
      else ui.notify(words, "error");
    };
    // Every row is busy from here, so none takes a second tap (components/Menu.tsx).
    setWaits(id);
    const n = actions.dispatch(row.op, { quiet: true, onAnswer: (answer, refusal) => settle(answer === "refused" ? reasonText(refusal) : null) });
    if (n === null) settle("That could not be sent.");
    return "stay";
  };
  return (
    <span {...partMark("spellSlots")} style={{ display: "inline-flex", minWidth: 0, maxWidth: "100%" }}>
      <Open {...menu.anchorProps} open={menu.open} menu="menu" aria-label={choices.name}>
        {choices.text}
      </Open>
      <Popover handle={menu} side="below" flip bound={rollModeBound}>
        <Menu label="Use a spell slot" sections={[{ key: "slots", items }]} skipDisabledOnOpen={items.some((item) => !item.disabled)} onPick={pick} />
        {status ? (
          <p role="status" style={{ margin: `${theme.space(1)}px ${theme.space(3)}px`, maxWidth: 240, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.dangerText }}>
            {status.text}
          </p>
        ) : null}
      </Popover>
    </span>
  );
}
