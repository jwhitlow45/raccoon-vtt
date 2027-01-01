import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { clockNow, dateText, fightStarted } from "#shared/calendar.ts";
import type { RoomClock } from "#shared/model.ts";
import { LossRow } from "../../components/DeletePart.tsx";
import { Empty } from "../../components/Empty.tsx";
import { Help } from "../../components/Panel.tsx";
import { Act, Line, Part, Parts, Remove, Together, TurnOn } from "../../components/kinds/index.ts";
import { startInScrollBox } from "../../lib/reveal.ts";
import { theme } from "../../lib/theme.ts";
import { usePressExpect } from "../../state/press.ts";
import { useRoomActions, useRoomView } from "../../state/view.ts";
import { EndRow } from "../dm/EndRow.tsx";
import { takeOverPanelScroll, type PanelProps } from "../panels.ts";
import { CalendarDialog } from "./CalendarDialog.tsx";
import { DaylightRow } from "./DaylightRow.tsx";
import { SetTimeDialog } from "./SetTimeDialog.tsx";
import { SHARE_HELP, StartClock } from "./StartClock.tsx";
import { StepButtons } from "./StepButtons.tsx";
import { calendarSummary, timeLine } from "./words.ts";

export const NOT_SHARING = "The DM isn't sharing the date and time now.";
export const FIGHT_NOTE = "When the fight ends, the clock moves on 6 seconds for each round.";
export const HIDDEN_NOTE = "Players don't see the date and time.";
export const STOP_HELP = "Removes the date and time for everyone. Undo setup in Setup history brings them back.";

/**
 * The Time panel (docs/design/design-v1-calendar.md 4, its own panel again
 * in docs/design/design-v1-sound-layout.md 3): the room's in-game date and
 * time. Everyone with a clock reads the date and the time with its part of
 * the day, in a polite live region so the DM hears a step land. The DM also
 * starts the clock, moves it on, sets it, picks its calendar, chooses
 * whether players see it, and stops it. A player's Time left open when the
 * DM stops sharing says so until they close it (pages/timeSound.ts keeps it
 * listed).
 */
export default function TimePanel(_props: PanelProps) {
  const role = useRoomView((s) => s.you?.role);
  const clock = useRoomView((s) => s.view?.clock ?? null);
  const encounter = useRoomView((s) => s.view?.encounter ?? null);
  // The clock this device's own Start the clock asked for, until it shows.
  const startedHere = useRef<string | null>(null);
  const dateBlock = useRef<HTMLDivElement>(null);
  // The clock whose Calendar is open. Kept here, since what is typed in it outlasts that clock.
  const [editing, setEditing] = useState<RoomClock | null>(null);
  const calendarButton = useRef<HTMLButtonElement>(null);
  const clockId = clock?.id ?? null;
  useLayoutEffect(() => {
    if (clockId !== null) landOnOwnStart(startedHere, clockId, dateBlock.current);
  }, [clockId]);

  if (role === undefined) return null;
  const now = clock ? clockNow(clock, encounter) : 0;
  return (
    <>
      {!clock ? (
        role === "dm" ? (
          <StartClock onStart={(id) => void (startedHere.current = id)} />
        ) : (
          <Empty>{NOT_SHARING}</Empty>
        )
      ) : (
        <Parts>
          {/* A place for focus to land after this device's own start (landOnOwnStart), not a control, so it draws no ring (globals.css). */}
          <div ref={dateBlock} tabIndex={-1} role="status" aria-live="polite" aria-atomic="true" style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
            <span data-clock-date="" style={{ fontSize: theme.font.display, fontWeight: theme.weight.bold, lineHeight: theme.leading.tight, overflowWrap: "anywhere" }}>
              {dateText(now, clock.calendar, "full")}
            </span>
            <span data-clock-time="" style={{ fontSize: theme.font.heading, color: theme.color.textMuted }}>
              {timeLine(now, clock)}
            </span>
          </div>
          {/* Keyed by the clock, so an armed Stop, an open Set the date and time or Other amount's row goes with the clock it was for, however it went: a stop here or on another device, or an Undo (ASTRA-07). */}
          {role === "dm" ? <RunningClock key={clock.id} clock={clock} now={now} fight={fightStarted(encounter)} calendarButton={calendarButton} onCalendar={() => setEditing(clock)} /> : null}
        </Parts>
      )}
      {/* Beside both, so it stands as it is while the clock under it goes and another one comes. */}
      {editing && role === "dm" ? <CalendarDialog key={editing.id} initial={editing.calendar} clock={editing} opener={calendarButton} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

/** What landOnOwnStart moves. */
type LandTarget = { readonly isConnected: boolean; focus(options?: FocusOptions): void };

/** How landOnOwnStart reaches the page: the browser's by default, a test's fakes. */
export type LandEnv = { later(run: () => void): void; bring(el: LandTarget): void; takeOver(el: LandTarget): void };

const PAGE: LandEnv = {
  later: (run) => queueMicrotask(run),
  bring: (el) => startInScrollBox(el as unknown as HTMLElement, theme.space(4)),
  takeOver: (el) => takeOverPanelScroll(el as unknown as Element),
};

/**
 * After this device's own Start the clock (LP31-A-TIME-1): the form and its
 * pressed button go as the clock arrives, which left focus on the page, and
 * on a phone the browser's scroll anchoring kept the rows under the form in
 * place, so the new date sat above the sheet's top. Once the clock this
 * device asked for shows, its date block comes to the top of the panel's
 * scroller and takes focus. A clock started on another device moves
 * nothing, and the start is acted on once. It waits for the commit's own
 * layout effects, the panel's scroll restore among them, which runs after
 * this child's, then counts as the viewer taking the scroller, so a restore
 * still pending never pulls it back.
 */
export function landOnOwnStart(startedHere: { current: string | null }, clockId: string, el: LandTarget | null, env: LandEnv = PAGE): void {
  if (startedHere.current !== clockId) return;
  startedHere.current = null;
  if (!el) return;
  env.later(() => {
    if (!el.isConnected) return;
    env.bring(el);
    env.takeOver(el);
    el.focus({ preventScroll: true });
  });
}

/** The DM's controls of a running clock (4.2). */
function RunningClock(props: { clock: RoomClock; now: number; fight: boolean; calendarButton: RefObject<HTMLButtonElement | null>; onCalendar(): void }) {
  const { clock } = props;
  const actions = useRoomActions();
  const pressed = usePressExpect({ t: "clock.stop" });
  const [setting, setSetting] = useState(false);
  const setButton = useRef<HTMLButtonElement>(null);
  return (
    <>
      {props.fight || !clock.shown ? (
        <Together>
          {props.fight ? <Help>{FIGHT_NOTE}</Help> : null}
          {clock.shown ? null : <Help>{HIDDEN_NOTE}</Help>}
        </Together>
      ) : null}
      <Part title="Move the clock on" search="time.steps">
        <StepButtons now={props.now} clock={clock} />
        <Line>
          <Act ref={setButton} search="time.set" onClick={() => setSetting(true)}>
            Set the date and time…
          </Act>
        </Line>
      </Part>
      <Part title="Sharing">
        <TurnOn search="time.shown" help={SHARE_HELP} on={clock.shown} onChange={(shown) => actions.dispatch({ t: "clock.update", shown })}>
          Players see the date and time
        </TurnOn>
      </Part>
      <EndRow
        value
        end={
          <Act ref={props.calendarButton} search="time.calendar" onClick={props.onCalendar}>
            Calendar…
          </Act>
        }
      >
        <div data-clock-calendar="" style={{ fontSize: theme.font.body14, color: theme.color.textMuted }}>
          {calendarSummary(clock.calendar)}
        </div>
      </EndRow>
      <DaylightRow clock={clock} />
      <div style={{ paddingTop: theme.space(4), borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
        <LossRow lost={STOP_HELP}>
          <Remove about={clock.id} search="time.stop" onRemove={() => actions.dispatch({ t: "clock.stop", ...pressed })}>
            Stop the clock
          </Remove>
        </LossRow>
      </div>
      {setting ? <SetTimeDialog clock={clock} opener={setButton} onClose={() => setSetting(false)} /> : null}
    </>
  );
}
