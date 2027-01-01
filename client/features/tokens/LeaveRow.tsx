import { useLayoutEffect, useRef, type ReactElement } from "react";
import { DiscardQuestion } from "../../components/Dialog.tsx";
import { ActionRow, AskRow, Leave } from "../../components/kinds/index.ts";
import { useQuestionUnder } from "../../components/questionUnder.ts";
import { useSwapGuard } from "../../components/swapGuard.ts";
import type { LeaveAsk } from "../../components/useLeaveAsk.tsx";
import { focusLost } from "../../lib/opener.ts";
import { theme } from "../../lib/theme.ts";
import type { useLeaveForm } from "./characterPage.ts";

/** A form that asks in this row: one that keeps what it holds while it is away (useLeaveForm), or one that every way out asks (useLeaveAsk). */
type Leaves = Pick<ReturnType<typeof useLeaveForm>, "asking" | "about" | "press" | "stay"> | LeaveAsk;

/**
 * The last row of a form in a panel: its main button and Cancel. A form with
 * two ways to finish gives both, such as Create and Create and place. They
 * stand together, so Cancel is never between two buttons that save, and the
 * second is the solid one. With something typed Cancel asks first, and the row
 * turns into the question's two buttons, as the stat block editor's does.
 * "Discard" never stands in Cancel's own place, where its longer words would
 * wrap the row away from under the finger on a phone at 130%.
 *
 * Back in the panel's header asks in its own place for a form that is kept,
 * and the row stays as it is then. For every other form this row is where
 * the question stands, whatever was pressed, and comes into view with the
 * focus in it.
 */
export function LeaveRow(props: { leave: Leaves; main: ReactElement | readonly [ReactElement, ReactElement] }) {
  const { leave } = props;
  const { about, stay } = leave;
  const asking = leave.asking === "row" || leave.asking === true;
  const discard = "discard" in leave ? leave.discard : () => leave.press("row");
  const row = useRef<HTMLDivElement>(null);
  const own = useQuestionUnder(asking && !("step" in leave) ? "asks" : null);
  const under = "step" in leave ? leave : own;
  const guard = useSwapGuard(asking ? "question" : "row");
  // The button that was pressed goes with its row, and the focus would fall to the page. A press outside the row, such as the sheet's close, leads to the question too.
  const put = asking ? ("put" in leave ? leave.put : 1) : 0;
  const asked = useRef(put);
  useLayoutEffect(() => {
    if (asked.current === put) return;
    asked.current = put;
    if (!asking && !focusLost()) return;
    row.current?.querySelector<HTMLElement>('[data-kind="leave"]')?.focus({ preventScroll: true });
  }, [asking, put]);
  return (
    <div
      ref={row}
      onClickCapture={(e) => {
        guard.onClickCapture(e);
        if (!e.isPropagationStopped()) under.around.onClickCapture(e);
      }}
    >
      {asking ? (
        <div key={put} ref={under.step} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(4) }}>
          <DiscardQuestion />
          <AskRow about={about} leave="Keep editing" onLeave={stay} onRemove={discard}>
            Discard
          </AskRow>
        </div>
      ) : (
        <ActionRow
          {...("type" in props.main ? { main: props.main } : { main: props.main, turn: "second" as const })}
          leave={<Leave onClick={() => leave.press("row")}>Cancel</Leave>}
        />
      )}
    </div>
  );
}
