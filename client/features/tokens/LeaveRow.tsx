import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { DiscardQuestion } from "../../components/Dialog.tsx";
import { ActionRow, AskRow, Leave } from "../../components/kinds/index.ts";
import { useQuestionUnder } from "../../components/questionUnder.ts";
import { useSwapGuard } from "../../components/swapGuard.ts";
import { theme } from "../../lib/theme.ts";
import type { useLeaveForm } from "./characterPage.ts";

/**
 * The last row of a form in a panel: its main button and Cancel, and `act`,
 * the other way to finish, such as Create beside Create and place. With
 * something typed Cancel asks first, and the row turns into the question's
 * two buttons, as the stat block editor's does. "Discard" never stands in
 * Cancel's own place, where its longer words would wrap the row away from
 * under the finger on a phone at 130%.
 *
 * Back in the panel's header may have asked instead. The row shows the
 * question then too, and leaves the focus and the scrolling alone, since the
 * press was somewhere else.
 */
export function LeaveRow(props: { leave: ReturnType<typeof useLeaveForm>; main: ReactElement; act?: ReactElement }) {
  const { asking, about, press, stay } = props.leave;
  const [here, setHere] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const under = useQuestionUnder(asking && here ? "asks" : null);
  const guard = useSwapGuard(asking ? "question" : "row");
  // The button that was pressed goes with its row, and the focus would fall to the page.
  const goesTo = useRef(false);
  useLayoutEffect(() => {
    if (!goesTo.current) return;
    goesTo.current = false;
    row.current?.querySelector<HTMLElement>('[data-kind="leave"]')?.focus({ preventScroll: true });
  }, [asking]);
  useEffect(() => {
    if (!asking) setHere(false);
  }, [asking]);
  return (
    <div
      ref={row}
      onClickCapture={(e) => {
        guard.onClickCapture(e);
        if (!e.isPropagationStopped()) under.around.onClickCapture(e);
      }}
    >
      {asking ? (
        <div ref={under.step} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(4) }}>
          <DiscardQuestion />
          <AskRow
            about={about}
            leave="Keep editing"
            onLeave={() => {
              goesTo.current = true;
              stay();
            }}
            onRemove={press}
          >
            Discard
          </AskRow>
        </div>
      ) : (
        <ActionRow
          main={props.main}
          act={props.act}
          leave={
            <Leave
              onClick={() => {
                goesTo.current = true;
                setHere(true);
                press();
              }}
            >
              Cancel
            </Leave>
          }
        />
      )}
    </div>
  );
}
