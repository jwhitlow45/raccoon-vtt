import { useEffect, useRef, useState, type RefObject } from "react";
import { clockNow } from "#shared/calendar.ts";
import { LIMITS } from "#shared/limits.ts";
import type { Calendar, RoomClock } from "#shared/model.ts";
import { Dialog, DiscardQuestion } from "../../components/Dialog.tsx";
import { ErrorText } from "../../components/Field.tsx";
import { Held } from "../../components/Held.tsx";
import { aboutOf, Act, ActionRow, Add, ChooseCards, Leave, Line, Main, Part, Parts, Together, Type, TypeAlone } from "../../components/kinds/index.ts";
import { Notice } from "../../components/Notice.tsx";
import { Help } from "../../components/Panel.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomUi, useRoomView } from "../../state/view.ts";
import { useEditorSave } from "../edits/useEditorSave.ts";
import { VersionsPage } from "../edits/Versions.tsx";
import { pendingCloseText } from "../edits/news.ts";
import { calendarNews, calendarOf, calendarParts, draftOf, draftYearDays, followMonth, sameCalendar, type CalendarDraft, type MonthRow } from "./calendarDraft.ts";
import { DateFieldsEditor } from "./DateFieldsEditor.tsx";
import { DiscardFoot } from "./DiscardFoot.tsx";
import { useDiscard } from "./useDiscard.ts";
import { composeDraft, draftDate, firstDay, keptSeconds, reconcileDate, type DateDraft } from "./words.ts";
import { randomTag } from "../../state/ids.ts";

const MONTHS_FULL = `A calendar holds at most ${LIMITS.calendarMonths} months. Remove one to add another.`;

export const KIND_OPTIONS = [
  { value: "days", label: "Day count", help: "Day 1, Day 2 and on." },
  { value: "months", label: "Months", help: "Months, weekdays and years with names you choose." },
] as const;

/** Over fields that hold no whole calendar yet, which is all that can be kept. */
const STOPPED = "This clock was stopped, so its calendar cannot be saved.";

/**
 * Calendar (docs/design/design-v1-calendar.md 4.3), the DM's. With a clock
 * running, Save sends one `clock.update`: the calendar, and the date as
 * Today reads it only when the DM edited Today or changed the kind
 * (calendarParts). It is saved as every editor's text is
 * (docs/design/design-v1-one-roll-once.md 3): the dialog stays until the
 * answer, and where another DM changed the calendar meanwhile it shows both
 * versions. Once the clock is stopped nothing of it can be saved, and what
 * was typed is there to be copied. Before the clock starts there is no clock
 * to update, so Save hands the calendar back to the start form (`onSave`) and
 * nothing is sent until Start the clock.
 */
export function CalendarDialog(props: {
  initial: Calendar;
  /** The clock it was opened on, which another DM may stop while it is open. */
  clock: RoomClock | null;
  /** Before the clock starts: the calendar saved, and how a date the start form holds follows its months as they moved or went. */
  onSave?(calendar: Calendar, follow: (date: DateDraft) => DateDraft): void;
  opener?: RefObject<HTMLElement | null>;
  onClose(): void;
}) {
  const { clock } = props;
  const ui = useRoomUi();
  const encounter = useRoomView((s) => s.view?.encounter ?? null);
  const running = useRoomView((s) => (clock && s.view?.clock?.id === clock.id ? s.view.clock : null));
  const online = useRoomView((s) => s.connection === "open");
  const keys = useRef(0);
  const nextKey = () => ++keys.current;
  const from = (calendar: Calendar) => ({ calendar, draft: draftOf(calendar, nextKey) });
  /** The room's calendar that the fields were filled from. */
  const [opened, setOpened] = useState(() => from(props.initial));
  const [draft, setDraft] = useState<CalendarDraft>(opened.draft);
  // Null until the DM edits a Today field, so it keeps reading the clock's moment through the calendar as it is edited.
  const [dateEdit, setDateEdit] = useState<DateDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [triedDate, setTriedDate] = useState(false);
  /** What the last Save was pressed on. */
  const [pressedOn, setPressedOn] = useState<{ draft: CalendarDraft; dateEdit: DateDraft | null } | null>(null);
  const edit = useEditorSave({ name: "Calendar", onSaved: props.onClose, onDiscard: props.onClose });
  const { asks, clash, saving } = edit;
  const now = clock ? clockNow(running ?? clock, encounter) : 0;

  const result = calendarOf(draft);
  const kindChanged = clock !== null && draft.kind !== opened.calendar.kind;
  // The Today fields: the moment as the new calendar reads it, or, after the kind changed, the first day with the time of day kept.
  const timeOfDay = clock ? ((now % 86_400) + 86_400) % 86_400 : 0;
  const derived: DateDraft | null =
    clock === null || !result.ok ? null : kindChanged ? firstDay(timeOfDay) : draftDate(now, result.calendar);
  const dateValue = dateEdit && result.ok ? reconcileDate(dateEdit, result.calendar) : (dateEdit ?? derived);
  const composed = result.ok && dateValue ? composeDraft(dateValue, result.calendar, keptSeconds(dateValue, now)) : null;

  const dirty = !sameDraft(draft, opened.draft) || dateEdit !== null;
  // Nothing typed yet, so it shows the calendar as another DM has changed it.
  if (running && !dirty && !saving && !sameCalendar(running.calendar, opened.calendar)) {
    const next = from(running.calendar);
    setOpened(next);
    setDraft(next.draft);
  }
  /** The clock was stopped. What was typed stays with its writer, and can only be copied. */
  const gone = clock !== null && running === null && !saving;
  // An earlier save speaks for its writer only until they type on, as they can after Back to editing.
  const left = gone && pressedOn?.draft === draft && pressedOn.dateEdit === dateEdit ? asks : null;
  const { armed, leave, onClose, stay } = useDiscard(
    dirty && left === null,
    () => {
      if (left === null) edit.discard();
      props.onClose();
    },
    draft,
    dateEdit,
  );
  const close = (ask: () => void) => () => {
    if (!saving) return ask();
    // It was sent as it is and still lands, so closing discards nothing.
    ui.notify(pendingCloseText("calendar", online));
    props.onClose();
  };
  // Today follows the calendar as it is edited (ASTRA-04): a new kind starts it again from the first day, and a date the DM typed keeps its month by its row.
  const change = (next: CalendarDraft) => {
    setDraft(next);
    setError(null);
    if (next.kind !== draft.kind) setDateEdit(null);
    else if (dateEdit && next.rows !== draft.rows) setDateEdit(followMonth(dateEdit, draft.rows, next.rows));
  };

  const save = () => {
    stay();
    setTriedDate(true);
    if (!result.ok) {
      setError(result.reason);
      return;
    }
    if (!clock) {
      const rows = draft.rows;
      props.onSave?.(result.calendar, (date) => followMonth(date, opened.draft.rows, rows));
      props.onClose();
      return;
    }
    // Today is checked only when Save sends it: an untouched Today reads the clock as it is, which may be a Day count day under 1.
    if ((dateEdit !== null || kindChanged) && composed && !composed.ok) {
      setError(composed.reason);
      return;
    }
    setError(null);
    setPressedOn({ draft, dateEdit });
    edit.save({ t: "clock.update", clock: clock.id }, calendarParts({ before: opened.calendar, calendar: result.calendar, today: composed, todayTouched: dateEdit !== null, now, claim: randomTag() }));
  };
  // The clock went with the dialog open. Untouched it goes too, and what was typed is kept as a save the room refused is, in the place of an earlier one.
  useEffect(() => {
    if (!gone || left) return;
    if (dirty) return save();
    edit.discard();
    props.onClose();
  }, [gone]);

  const setRow = (key: number, patch: Partial<MonthRow>) => change({ ...draft, rows: draft.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) });
  const move = (i: number, by: -1 | 1) => {
    const rows = draft.rows.slice();
    const [row] = rows.splice(i, 1);
    rows.splice(i + by, 0, row!);
    change({ ...draft, rows });
  };
  const shown = left ?? clash;
  const problem = gone ? null : (error ?? edit.problem);
  const days = draftYearDays(draft.rows);
  const full = draft.rows.length >= LIMITS.calendarMonths;

  return (
    <Dialog
      title="Calendar"
      onClose={close(onClose)}
      opener={props.opener}
      width="md"
      phone="fill"
      backClose
      news={running && !saving && !clash ? calendarNews({ before: opened.calendar, now: running.calendar, mine: result.ok ? result.calendar : null, dateTyped: dateEdit !== null }) : null}
      statusAbove={armed}
      status={armed ? <DiscardQuestion /> : problem ? <ErrorText>{problem}</ErrorText> : undefined}
      footer={
        <DiscardFoot asking={armed} about={aboutOf(draft, dateEdit)} onStay={stay} onDiscard={leave}>
          {left ? (
            <ActionRow leave={<Leave onClick={props.onClose}>Close</Leave>} />
          ) : clash ? (
            <ActionRow leave={<Leave onClick={edit.back}>Back to editing</Leave>} />
          ) : (
            <ActionRow
              leave={<Leave onClick={close(leave)}>Cancel</Leave>}
              main={
                <Main busy={saving} busyWords="Saving" disabled={gone} onClick={save}>
                  Save
                </Main>
              }
            />
          )}
        </DiscardFoot>
      }
    >
      {shown ? (
        <VersionsPage edit={shown} onSettle={edit.settle} />
      ) : (
        // While a save waits, the draft it sent is the draft: the fields hold still until its answer, so nothing typed meanwhile is lost to a close.
        <Held held={saving}>
          <Parts>
            {gone ? <Notice tone="warning">{STOPPED}</Notice> : null}
            <ChooseCards legend="Calendar" value={draft.kind} options={KIND_OPTIONS} onChange={(kind) => change({ ...draft, kind })} />
            {draft.kind === "months" ? (
              <>
                <Part title="Months" about="A 1-day month, such as a festival day, shows by its name alone.">
                  <Together>
                    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: theme.space(2) }}>
                      {draft.rows.map((row, i) => {
                        const name = row.name.trim() || `month ${i + 1}`;
                        return (
                          <li key={row.key} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: theme.space(2) }}>
                            {/* Name and days stay together and the three buttons wrap under them as one, so a narrow dialog never strands a part. */}
                            <span style={{ flex: "1 1 220px", minWidth: 0, display: "flex", gap: theme.space(2) }}>
                              <span style={{ flex: "1 1 0", minWidth: 0 }}>
                                <TypeAlone aria-label={`Month ${i + 1} name`} value={row.name} maxLength={LIMITS.calendarNameChars} onChange={(e) => setRow(row.key, { name: e.target.value })} />
                              </span>
                              <span style={{ flex: "none", width: 80 }}>
                                <TypeAlone aria-label={`Days in ${name}`} inputMode="numeric" value={row.days} onChange={(e) => setRow(row.key, { days: e.target.value })} />
                              </span>
                            </span>
                            <Line dense>
                              <Act alone="bare" icon="arrowUp" why={i === 0 ? "It is the first already." : undefined} onClick={() => move(i, -1)}>
                                {`Move up ${name}`}
                              </Act>
                              <Act alone="bare" icon="arrowDown" why={i === draft.rows.length - 1 ? "It is the last already." : undefined} onClick={() => move(i, 1)}>
                                {`Move down ${name}`}
                              </Act>
                              <Leave sign="close" disabled={draft.rows.length <= 1} onClick={() => change({ ...draft, rows: draft.rows.filter((r) => r.key !== row.key) })}>
                                {`Remove ${name}`}
                              </Leave>
                            </Line>
                          </li>
                        );
                      })}
                    </ul>
                    <Line>
                      <Add why={full ? MONTHS_FULL : undefined} onClick={() => change({ ...draft, rows: [...draft.rows, { key: nextKey(), name: `Month ${draft.rows.length + 1}`, days: "30" }] })}>
                        Add a month
                      </Add>
                    </Line>
                    {full ? <Help>{MONTHS_FULL}</Help> : null}
                  </Together>
                </Part>
                <Part>
                  <Type label="Day names" value={draft.week} hint="In order, split by commas. Leave it empty for no week." onChange={(e) => change({ ...draft, week: e.target.value })} />
                  <Type label="After the year" value={draft.era} maxLength={LIMITS.calendarEraChars} hint="Words after the year, such as an era's initials. Leave it empty for none." onChange={(e) => change({ ...draft, era: e.target.value })} />
                  <p aria-live="polite" style={{ margin: 0, fontSize: theme.font.body14, color: theme.color.textMuted }}>
                    A year is {days.toLocaleString("en-US")} {days === 1 ? "day" : "days"}.
                  </p>
                </Part>
              </>
            ) : null}
            {clock && result.ok && dateValue && composed ? (
              <Part title="Today in this calendar">
                <DateFieldsEditor calendar={result.calendar} value={dateValue} onChange={setDateEdit} composed={composed} showErrors={triedDate} />
              </Part>
            ) : null}
          </Parts>
        </Held>
      )}
    </Dialog>
  );
}

function sameDraft(a: CalendarDraft, b: CalendarDraft): boolean {
  return a.kind === b.kind && a.week === b.week && a.era === b.era && a.rows.length === b.rows.length && a.rows.every((r, i) => r.name === b.rows[i]!.name && r.days === b.rows[i]!.days && r.key === b.rows[i]!.key);
}

/** A new Months calendar's starting point: 12 months of 30 days, no week, no words after the year. */
export const STARTING_MONTHS: Calendar = { kind: "months", months: Array.from({ length: 12 }, (_, i) => ({ name: `Month ${i + 1}`, days: 30 })) };
