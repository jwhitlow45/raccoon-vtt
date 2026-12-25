import { useId, useRef } from "react";
import { aboutOf, Remove, RemoveStep, Together, type RemoveSign } from "../../components/kinds/index.ts";
import { useQuestionUnder } from "../../components/questionUnder.ts";
import { useSwapGuard } from "../../components/swapGuard.ts";
import { useArmed } from "../../components/useArmed.ts";
import { theme } from "../../lib/theme.ts";
import { useKeyed } from "./keyed.ts";

/**
 * The last line of a creature's card, panel or page: what goes at the left,
 * and its red button at the right end, where the arrows and the switches of
 * the lines over it end. Where the words need the width the button stands
 * under them, still at the right.
 *
 * It always asks first, since the right is where a thumb rests. The question
 * opens under the button, which stays where it is. A card or a page may have
 * to scroll for it, and its red button would then come up to where the finger
 * is. So it stands clear over that spot (components/questionUnder.ts), and the
 * second tap of a double tap does nothing there either.
 *
 * The question closes as soon as another thing would go than the one it was
 * asked about: "Delete 3 tokens?" reads the same after one of the three was
 * swapped for a fourth. Where the same thing would go and only the words are
 * new, as after a rename, it stays and can be answered once they can be read.
 */
export function AwayRow(props: {
  /** What the answer takes away, by its ids alone (components/kinds/asking.ts aboutOf): the question closes once they change. */
  about: string;
  /** The button's word, "Delete". */
  children: string;
  sign?: RemoveSign;
  /** What goes, in words that stand there before anyone asks. */
  lost: string;
  /** The question, "Delete Goblin 2?", and what else to know. */
  question: string;
  /** The shortcut that does the same (state/shortcuts.ts keyHint). */
  shortcut?: string;
  busy?: boolean;
  busyWords?: string;
  /** Runs while the question still stands, with the row, for a caller that hands the focus on. */
  onRemove(row: HTMLElement | null): void;
}) {
  const [asks, setAsks] = useArmed(props.about);
  const row = useRef<HTMLDivElement>(null);
  const lostId = useId();
  const keyed = useKeyed();
  const under = useQuestionUnder(asks ? "asks" : null);
  // The page refuses a second tap on what came up (lib/doubleTap.ts), but one on the button that asked would put the question away.
  const guard = useSwapGuard(asks ? "question" : "line");
  const busy = props.busyWords === undefined ? {} : { busy: props.busy === true, busyWords: props.busyWords };
  return (
    <div
      ref={row}
      data-away-row=""
      onClickCapture={(e) => {
        guard.onClickCapture(e);
        if (!e.isPropagationStopped()) under.around.onClickCapture(e);
      }}
    >
      <Together>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
          <span id={lostId} style={{ flex: "1 1 140px", minWidth: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted, overflowWrap: "break-word" }}>
            {props.lost}
          </span>
          <span style={{ display: "flex", minWidth: 0, marginInlineStart: "auto" }}>
            <Remove
              sign={props.sign}
              asks="step"
              {...(props.shortcut === undefined ? null : keyed.on(props.shortcut, props.children))}
              aria-expanded={asks}
              aria-describedby={lostId}
              onRemove={() => setAsks(!asks)}
            >
              {props.children}
            </Remove>
          </span>
        </div>
        {asks ? (
          <div ref={under.step}>
            <RemoveStep {...busy} about={aboutOf(props.about, props.lost)} lost={props.question} onLeave={() => setAsks(false)} onRemove={() => props.onRemove(row.current)}>
              {props.children}
            </RemoveStep>
          </div>
        ) : null}
      </Together>
    </div>
  );
}
