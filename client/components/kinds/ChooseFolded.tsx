import { uiScale } from "../../features/device/settings.ts";
import type { EffectName } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { Icon } from "../Icon.tsx";
import { Menu } from "../Menu.tsx";
import { Popover, usePopover } from "../Popover.tsx";
import type { Choice } from "./Choices.tsx";
import { EFFECT_LOOKS, wear } from "./look.ts";
import { Words } from "./Press.tsx";
import { SIGNS } from "./signs.ts";

/**
 * A ChooseOne where its frame has no room, as in a phone's one row over the
 * map: one box shows the pick, and a tap opens the choices over the page.
 * The pick costs two taps this way, so it stands only where the frame can't.
 *
 * `sign` stands in the box for the word where even that is too long, and the
 * box is then no wider than a finger needs. The list has the words of the
 * frame, and the name says them. With nothing picked the box says that, never
 * one of the choices. The pick that stands already closes the list and is no
 * change, as in a ChooseOne.
 */
export function ChooseFolded<V extends string>(props: { label: string; value: V | null; choices: readonly (Choice<V> & { sign: string })[]; short?: boolean; onChange(value: NoInfer<V>): void }) {
  const { choices, value } = props;
  const list = usePopover({ kind: "menu" });
  const picked = choices.find((c) => c.value === value);
  const name = (c: Choice<V>) => c.title ?? c.label;
  const { style, ...marks } = wear("choose", picked ? "chosen" : "rest", picked?.effect && EFFECT_LOOKS[picked.effect]);
  return (
    <>
      <button type="button" {...list.anchorProps} {...marks} aria-label={picked ? `${props.label}: ${name(picked)}` : props.label} title={picked ? name(picked) : undefined} style={{ ...style, flex: "none", display: "inline-flex", alignItems: "center", justifyContent: "center", gap: theme.space(1), ...(props.short ? { fontSize: theme.font.input, paddingInline: 0 } : null) }}>
        <Words>{props.short ? (picked?.sign ?? "?") : (picked?.label ?? "Choose")}</Words>
        <Icon name={list.open ? SIGNS.opened : SIGNS.opens} size="sm" />
      </button>
      <Popover handle={list} side="above" flip bound={screen}>
        <Menu
          label={props.label}
          sections={[{ key: "choices", items: choices.map((c) => ({ id: c.value, title: c.label, label: name(c), kind: "radio" as const, checked: c === picked, ...(c === picked && c.effect ? { style: ringOf(c.effect) } : null) })) }]}
          onPick={(id) => {
            const choice = choices.find((c) => c.value === id);
            if (choice && choice !== picked) props.onChange(choice.value);
          }}
        />
      </Popover>
    </>
  );
}

/** The picked line of the list wears the ring and the tint of its box where the pick hurts or heals, and else the menu's own. */
function ringOf(effect: EffectName) {
  const { backgroundColor, borderColor, boxShadow, color } = EFFECT_LOOKS[effect].chosen;
  return { background: backgroundColor, border: `${theme.line.border}px solid ${borderColor}`, boxShadow, color };
}

/** The screen in the chrome's own px, as the popover measures. */
function screen() {
  const scale = uiScale();
  return { left: 0, top: 0, right: window.innerWidth / scale, bottom: window.innerHeight / scale };
}
