import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactElement, type RefObject } from "react";
import type { Asker } from "../lib/drafts.ts";
import { leaveTypedField } from "../lib/fieldFirst.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { useUnsavedInput } from "../lib/sheetSwipe.ts";
import { useFoldsAround } from "./foldMark.ts";
import { RemoveStep } from "./kinds/index.ts";
import { useQuestionUnder } from "./questionUnder.ts";

/** The question of a form on its way out, for LeaveStep or a LeaveRow to draw. */
export type LeaveAsk = {
  asking: boolean;
  /** What Discard throws away (kinds/asking.ts aboutOf). */
  about: string;
  /** The form's own Back or Cancel: leaves at once with nothing to lose, else asks, or takes back the question that stands. */
  press(): void;
  /** Keep editing. */
  stay(): void;
  /** Leaves the form, and goes on with the press that asked. */
  discard(): void;
  /** Its button has sent it, for a press that also closes its panel: nothing asks from here on. */
  sent(): void;
  /** On what holds the form, so the question stands clear of a press inside it (questionUnder.ts). */
  around: { onClickCapture(e: MouseEvent): void };
  step: RefObject<HTMLDivElement | null>;
};

/**
 * A page or a form in a sheet or the side panel that sends what it holds only
 * by its own button. With something in it, every way out asks "Throw away
 * your changes?" in the form's own place: its Back or Cancel, the header's
 * Back, the sheet's close, Escape, the browser's Back, and what puts another
 * panel in its panel's place. Its surface hears of it through the same report
 * that holds a swipe (lib/sheetSwipe.ts useUnsavedInput).
 *
 * While the question stands, any of them means no and closes nothing, as in
 * an editor's window (useAskedClose.ts), and for its first half second none
 * means anything: that is a double press, which would take it away unread.
 * Only Discard leaves, and then goes on to where the press was going.
 *
 * `about` is what the form holds: a change of it takes the question back.
 * The folds around the form open for the question, and `opens` opens one that
 * the form's own component draws. A form that keeps what it holds while it is
 * away asks nothing, and uses useUnsavedInput alone.
 */
export function useLeaveAsk(form: { unsaved: boolean; about: string; leave(): void; opens?(): void }): LeaveAsk {
  const { unsaved, about } = form;
  /** What goes on once Discard is pressed: null for the form's own Back. */
  const [asked, setAsked] = useState<{ go: (() => void) | null } | null>(null);
  const standing = unsaved ? asked : null;
  // Ended, not only hidden, or the next letter typed would bring it up again with nobody asking.
  useEffect(() => {
    if (asked !== null && standing === null) setAsked(null);
  }, [asked, standing]);
  const since = useRef(0);
  const latest = useRef({ form, standing });
  latest.current = { form, standing };
  const { around, step, outside } = useQuestionUnder(standing ? "asks" : null);

  const ask = useCallback((go: (() => void) | null): boolean => {
    if (!latest.current.form.unsaved) return false;
    // A number still in its field would be saved as the question takes the focus, which would take the question back.
    leaveTypedField();
    if (!latest.current.form.unsaved) return false;
    if (latest.current.standing === null) {
      since.current = performance.now();
      setAsked({ go });
    } else if (performance.now() - since.current >= PRESS_AGAIN_MS) setAsked(null);
    return true;
  }, []);
  const openFolds = useFoldsAround(unsaved);
  const asker = useMemo<Asker>(
    () => ({
      stands: () => latest.current.standing !== null,
      ask: (go) => {
        outside();
        if (!ask(go)) return false;
        openFolds();
        latest.current.form.opens?.();
        return true;
      },
    }),
    [ask, outside, openFolds],
  );
  const sent = useUnsavedInput(unsaved, undefined, "typed", asker);

  return {
    asking: standing !== null,
    about,
    press: () => {
      if (!ask(null)) form.leave();
    },
    stay: () => setAsked(null),
    discard: () => {
      setAsked(null);
      // Before the press goes on, which would else find the form still holding something and ask again.
      sent();
      form.leave();
      standing?.go?.();
    },
    sent,
    around,
    step,
  };
}

/** The question where the form has no row for it: under the form's own Back, or where it stands best. It brings itself into view. */
export function LeaveStep(props: { leave: LeaveAsk }): ReactElement | null {
  const { asking, about, stay, discard, step } = props.leave;
  if (!asking) return null;
  return (
    <div ref={step}>
      <RemoveStep about={about} lost="Throw away your changes?" leave="Keep editing" onLeave={stay} onRemove={discard}>
        Discard
      </RemoveStep>
    </div>
  );
}
