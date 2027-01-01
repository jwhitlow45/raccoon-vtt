import { useRef, useState } from "react";
import type { Calendar } from "#shared/model.ts";
import { aboutOf, Act, ActionRow, ChooseCards, Main, Part, Parts, Together, TurnOn } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { LeaveStep, useLeaveAsk } from "../../components/useLeaveAsk.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomActions } from "../../state/view.ts";
import { EndRow } from "../dm/EndRow.tsx";
import { CalendarDialog, KIND_OPTIONS, STARTING_MONTHS } from "./CalendarDialog.tsx";
import { DateFieldsEditor } from "./DateFieldsEditor.tsx";
import type { Stops } from "../../lib/drafts.ts";
import { seatStops } from "../tokens/formStops.ts";
import { withClaim } from "./claim.ts";
import { pickStartKind, savedToStart, START_FORM, type StartForm } from "./calendarDraft.ts";
import { composeDraft, calendarSummary } from "./words.ts";

export const START_INTRO = "Track the in-game date and time. You move the clock on as time passes. Party Long Rests and fights move it too.";
export const SHARE_HELP = "Off, players don't see the date or time, and their Chat stops showing its changes.";

const startStops: Stops = (s) => seatStops(s) ?? (s.view?.clock ? "A clock was started meanwhile." : null);

/**
 * The Time panel with no clock (docs/design/design-v1-calendar.md 4.1). The
 * form holds the calendar, the date and the sharing switch, and nothing is
 * sent until Start the clock: one `clock.start`, so a hidden Months clock
 * never reaches a player, its start line included. A Months calendar is
 * kept here as a draft by the Calendar dialog's Save. A clock started here
 * or on another device takes the form's place, so the next start, after a
 * stop, begins afresh. `onStart` hears the id this device's own start asks
 * for, before it is sent, so the panel can tell that clock from one started
 * elsewhere as it arrives.
 */
export function StartClock(props: { onStart(id: string): void }) {
  const actions = useRoomActions();
  const [form, setForm] = useState<StartForm>(START_FORM);
  const [shown, setShown] = useState(true);
  const { calendar, date, tried } = form;
  const [dialog, setDialog] = useState<Calendar | null>(null);
  const changeButton = useRef<HTMLButtonElement>(null);
  const composed = composeDraft(date, calendar);
  // A Months calendar made for this form lives only here until Start, so every way out of the panel asks.
  const leaving = useLeaveAsk({
    unsaved: !shown || JSON.stringify([calendar, date]) !== JSON.stringify([START_FORM.calendar, START_FORM.date]),
    about: aboutOf(calendar, date, shown),
    leave: () => {
      setForm(START_FORM);
      setShown(true);
    },
    of: "the clock you were setting up",
    stops: startStops,
  });

  const pickKind = (kind: "days" | "months") => {
    const next = pickStartKind(form, kind);
    if (next === "ask") setDialog(STARTING_MONTHS);
    else setForm(next);
  };

  const start = () => {
    setForm({ ...form, tried: true });
    if (!composed.ok) return;
    // This clock takes the form's place.
    leaving.sent();
    const id = actions.newId();
    props.onStart(id);
    actions.dispatch(withClaim({ t: "clock.start", id, at: composed.t, shown, calendar }));
  };

  return (
    <Parts>
      <Help>{START_INTRO}</Help>
      <LeaveStep leave={leaving} />
      <Together>
        <ChooseCards legend="Calendar" value={calendar.kind} options={KIND_OPTIONS} onChange={pickKind} />
        {calendar.kind === "months" ? (
          <EndRow
            value
            end={
              <Act ref={changeButton} onClick={() => setDialog(calendar)}>
                Change
              </Act>
            }
          >
            <div style={{ fontSize: theme.font.body14 }}>{calendarSummary(calendar)}</div>
          </EndRow>
        ) : null}
      </Together>
      <Part title="It is now">
        <DateFieldsEditor calendar={calendar} value={date} onChange={(next) => setForm({ ...form, date: next })} composed={composed} showErrors={tried} />
      </Part>
      <TurnOn help={SHARE_HELP} on={shown} onChange={setShown}>
        Players see the date and time
      </TurnOn>
      <ActionRow
        main={
          <Main search="time.start" onClick={start}>
            Start the clock
          </Main>
        }
      />
      {dialog ? (
        <CalendarDialog
          initial={dialog}
          clock={null}
          opener={calendar.kind === "months" ? changeButton : undefined}
          onSave={(saved, follow) => setForm(savedToStart(form, saved, follow))}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </Parts>
  );
}
