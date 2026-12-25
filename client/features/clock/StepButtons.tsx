import { useState } from "react";
import type { RoomClock } from "#shared/model.ts";
import { Act, ActionRow, ChooseLong, Main, Open, Together, Type } from "../../components/kinds/index.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomActions } from "../../state/view.ts";
import { withClaim } from "./claim.ts";
import { AMOUNT_UNITS, amountBy, stepName, STEPS, toDawn, type AmountUnit } from "./words.ts";

/** The least a step may be wide: its longest words on one line. */
const STEP_WIDTH = 132;

/**
 * Move the clock on (docs/design/design-v1-calendar.md 4.2): 10 minutes, 1 hour,
 * 8 hours and To dawn, each one `clock.advance`, then Other amount, which
 * opens its row in place. Every step applies at once, and the top bar's Undo
 * is the way back from a stray tap: there is no negative step, and no guard
 * against a second quick tap (D-261102-120).
 *
 * The five are one size (docs/design/design-v1-sound-layout.md 7,
 * D-261106-095): equal 44 px buttons in one grid, two by two wherever two
 * fit, as in a side panel at its usual width, and one column below (never
 * more than two, however wide), with Other amount across its own row.
 */
export function StepButtons(props: { now: number; clock: Pick<RoomClock, "daylight"> }) {
  const actions = useRoomActions();
  const [other, setOther] = useState(false);
  const [count, setCount] = useState("");
  const [unit, setUnit] = useState<AmountUnit>("hours");
  const [error, setError] = useState<string | null>(null);
  const step = (by: number) => actions.dispatch(withClaim({ t: "clock.advance", by }));

  const moveOn = () => {
    const amount = amountBy(count, unit);
    if (!amount.ok) {
      setError(amount.reason);
      return;
    }
    step(amount.by);
    setCount("");
    setError(null);
  };

  return (
    <Together>
      <div data-clock-steps="" style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(max(${STEP_WIDTH}px, calc(50% - ${theme.space(1)}px)), 1fr))`, gap: theme.space(2) }}>
        <ClockSteps now={props.now} clock={props.clock} />
        <div style={{ gridColumn: "1 / -1", display: "grid" }}>
          <Open open={other} onClick={() => setOther(!other)}>
            Other amount
          </Open>
        </div>
      </div>
      {other ? (
        <form
          style={{ display: "grid", gap: theme.space(2) }}
          onSubmit={(e) => {
            e.preventDefault();
            moveOn();
          }}
        >
          {/* The amount and its unit share a line that never wraps, and Move on takes the line under, so a narrow sheet never strands one part. */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: theme.space(2) }}>
            <Type
              label="Amount"
              type="text"
              inputMode="numeric"
              value={count}
              typedOver=""
              error={error}
              autoFocus
              onChange={(e) => {
                setCount(e.target.value);
                setError(null);
              }}
            />
            <ChooseLong label="Unit" value={unit} onChange={(e) => setUnit(e.target.value as AmountUnit)}>
              {AMOUNT_UNITS.map((u) => (
                <option key={u.value} value={u.value}>
                  {u.label}
                </option>
              ))}
            </ChooseLong>
          </div>
          <ActionRow main={<Main submit>Move on</Main>} />
        </form>
      ) : null}
    </Together>
  );
}

/**
 * The four steps, each one `clock.advance`: 10 minutes, 1 hour, 8 hours
 * and To dawn, for the grid that holds them. Time's panel lays them out
 * with Other amount after them, and the DM's clock chip two by two in its
 * popover (docs/design/design-v1-qol.md 4, C5), so both send the same steps.
 */
export function ClockSteps(props: { now: number; clock: Pick<RoomClock, "daylight"> }) {
  const actions = useRoomActions();
  const dawn = toDawn(props.now, props.clock);
  const step = (by: number) => actions.dispatch(withClaim({ t: "clock.advance", by }));
  return (
    <>
      {STEPS.map((s) => (
        <Act key={s.id} aria-label={stepName(s.label)} onClick={() => step(s.by)}>
          {s.label}
        </Act>
      ))}
      <Act aria-label={dawn.name} onClick={() => step(dawn.by)}>
        To dawn
      </Act>
    </>
  );
}
