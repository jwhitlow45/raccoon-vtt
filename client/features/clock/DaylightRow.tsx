import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { RoomClock } from "#shared/model.ts";
import { aboutOf, Act, Main, Part, Type } from "../../components/kinds/index.ts";
import { useLeaveAsk } from "../../components/useLeaveAsk.tsx";
import { isComposing } from "../../lib/composing.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions } from "../../state/view.ts";
import { EndRow } from "../dm/EndRow.tsx";
import { seatStops } from "../tokens/formStops.ts";
import { LeaveRow } from "../tokens/LeaveRow.tsx";
import { composeDaylight, DAYLIGHT_HELP, daylightDraft, daylightText, sameDaylight } from "./words.ts";

/**
 * The Time panel's Dawn and dusk row (docs/design/design-v1-calendar-c2c3.md
 * 5.2): the two times, and Change, which opens two time fields in place.
 * Save sends one `clock.update` with `daylight` and no claim, since it
 * writes no clock line. A save that changes nothing sends nothing. Change
 * puts focus in Dawn, and Save and Cancel give it back to Change. With a
 * time changed, Cancel, Escape and what takes the panel away ask first.
 */
export function DaylightRow(props: { clock: RoomClock }) {
  const { clock } = props;
  const actions = useRoomActions();
  const [draft, setDraft] = useState<{ dawn: string; dusk: string } | null>(null);
  const [tried, setTried] = useState(false);
  const change = useRef<HTMLButtonElement>(null);
  // Focus returns once the row has closed and Change is drawn again.
  const returnFocus = useRef(false);
  useEffect(() => {
    if (draft === null && returnFocus.current) {
      returnFocus.current = false;
      change.current?.focus();
    }
  }, [draft]);

  const close = () => {
    returnFocus.current = true;
    setDraft(null);
    setTried(false);
  };
  const composed = draft ? composeDaylight(draft) : null;
  const now = daylightDraft(clock);
  const leaving = useLeaveAsk({ unsaved: draft !== null && (draft.dawn !== now.dawn || draft.dusk !== now.dusk), about: aboutOf(draft), leave: close, of: "the new dawn and dusk", stops: (s) => seatStops(s) ?? (s.view && s.view.clock?.id !== clock.id ? "The clock was stopped." : null) });
  const save = () => {
    if (!composed) return;
    setTried(true);
    if (!composed.ok) return;
    if (!sameDaylight(clock, composed.daylight)) actions.dispatch({ t: "clock.update", daylight: composed.daylight });
    close();
  };
  const bad = (field: "dawn" | "dusk") => (tried && composed && !composed.ok && composed.field === field ? composed.reason : null);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !isComposing(e.nativeEvent)) {
      e.preventDefault();
      e.stopPropagation();
      leaving.press();
    }
  };

  return (
    <Part title="Dawn and dusk" about={DAYLIGHT_HELP} search="time.daylight">
      {draft === null ? (
        <EndRow
          value
          end={
            <Act ref={change} onClick={() => setDraft(daylightDraft(clock))}>
              Change
            </Act>
          }
        >
          <div data-clock-daylight="" style={{ fontSize: theme.font.body14, color: theme.color.textMuted }}>
            {daylightText(clock)}
          </div>
        </EndRow>
      ) : (
        <form
          onKeyDown={onKeyDown}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          style={{ display: "grid", gap: theme.space(4), minWidth: 0 }}
        >
          {/* Side by side while the content is 360 px wide or more, stacked below. */}
          <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${176}px), 1fr))`, gap: `${theme.space(4)}px ${theme.space(2)}px` }}>
            <Type label="Dawn" type="time" autoFocus value={draft.dawn} typedOver={daylightDraft(clock).dawn} error={bad("dawn")} onChange={(e) => setDraft({ ...draft, dawn: e.target.value })} />
            <Type label="Dusk" type="time" value={draft.dusk} typedOver={daylightDraft(clock).dusk} error={bad("dusk")} onChange={(e) => setDraft({ ...draft, dusk: e.target.value })} />
          </div>
          <LeaveRow leave={leaving} main={<Main submit>Save</Main>} />
        </form>
      )}
    </Part>
  );
}
