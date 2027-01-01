import { clockNow } from "#shared/calendar.ts";
import { CHIP_CLASS, CHIP_TARGET, chipBox } from "../../components/barChip.ts";
import { Icon } from "../../components/Icon.tsx";
import { SIGNS } from "../../components/kinds/signs.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { chipName, chipText } from "./words.ts";

/** The text a chip shows, or null while the viewer's clock is off or hidden. Read by the top bar, which needs it to know the chip's width has changed. */
export function useClockChipText(): string | null {
  return useRoomView((s) => {
    const clock = s.view?.clock;
    return clock ? chipText(clockNow(clock, s.view?.encounter), clock.calendar) : null;
  });
}

/**
 * The clock in the top bar from 900 px up (docs/design/design-v1-calendar.md
 * 4.8): "Day 4, 6:00 AM", a Go to Time, with the arrow of one, where the
 * DM's opens its steps (pages/ChipMenus.tsx DmClockChip). The top bar steps
 * it aside first when the row overflows (pages/RoomTopBar.tsx TopBar).
 */
export function ClockChip(props: { onOpen(): void }) {
  const clock = useRoomView((s) => s.view?.clock);
  const encounter = useRoomView((s) => s.view?.encounter);
  if (!clock) return null;
  const now = clockNow(clock, encounter);
  const name = chipName(now, clock);
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      onClick={props.onOpen}
      className={CHIP_CLASS}
      style={CHIP_TARGET}
    >
      <span {...chipBox("go", { paddingInline: `${theme.space(2)}px ${theme.space(1)}px`, gap: theme.space(0.5) })}>
        {chipText(now, clock.calendar)}
        <Icon name={SIGNS.goes} size="sm" style={{ color: theme.color.textMuted }} />
      </span>
    </button>
  );
}
