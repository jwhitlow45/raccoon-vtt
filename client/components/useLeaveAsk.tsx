import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactElement, type RefObject } from "react";
import { questionSlot, type Asker, type HeldForm } from "../lib/drafts.ts";
import { leaveTypedField } from "../lib/fieldFirst.ts";
import { canFocus } from "../lib/opener.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { useUnsavedInput } from "../lib/sheetSwipe.ts";
import { useScopedIfAny } from "../state/scope.ts";
import { useRoomStoreIfAny } from "../state/view.ts";
import { useFoldsAround } from "./foldMark.ts";
import { useHeldForm, useStops } from "./heldForms.ts";
import { RemoveStep } from "./kinds/index.ts";
import { showQuestion, useQuestionUnder } from "./questionUnder.ts";

/** The question of a form on its way out, for LeaveStep or a LeaveRow to draw. */
export type LeaveAsk = {
  asking: boolean;
  /** Another number each time the question is put, which brings one that stood out of sight back into it. */
  put: number;
  /** What Discard throws away (kinds/asking.ts aboutOf). */
  about: string;
  /** The form's own Back or Cancel: leaves at once with nothing to lose, else asks, or takes back the question that stands. */
  press(): void;
  /** Keep editing. */
  stay(): void;
  /** Leaves the form, and goes on with the press that asked. */
  discard(): void;
  /** Its button has sent it, for a press that also closes its panel or takes away what the form stood on: nothing asks or tells of it from here on. */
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
 * One that stands out of sight by then, such as in a section folded over it,
 * is put again, in sight. Only Discard leaves, and then goes on to where the
 * press was going. One question stands in the room at a time, so this one
 * takes back that of any other form (lib/drafts.ts StandingQuestion).
 *
 * `about` is what the form holds: a change of it takes the question back.
 * The folds around the form open for the question, and `opens` opens one that
 * the form's own component draws, or brings back a page that hides the form. A
 * question out of sight would leave the panel's close with nothing to show for
 * it. A form that keeps what it holds while it is away asks nothing, and uses
 * useUnsavedInput alone.
 *
 * `stops` is what takes the right to the form away, such as its creature
 * given to another player. From then on it holds nothing and asks nothing,
 * since its question may have nowhere left to stand, and it is left at once.
 * LostForms tells what was lost, by the words in `of`.
 */
export function useLeaveAsk(form: HeldForm & { unsaved: boolean; about: string; leave(): void; opens?(): void }): LeaveAsk {
  const { about } = form;
  const stopped = useStops(form.stops) !== null;
  const unsaved = form.unsaved && !stopped;
  const letGo = useHeldForm(unsaved ? form : null);
  useLayoutEffect(() => {
    if (form.unsaved && stopped) form.leave();
  });
  const room = useRoomStoreIfAny();
  /** What goes on once Discard is pressed: null for the form's own Back. */
  const [asked, setAsked] = useState<{ go: (() => void) | null; put: number } | null>(null);
  const standing = unsaved ? asked : null;
  // Ended, not only hidden, or the next letter typed would bring it up again with nobody asking.
  useEffect(() => {
    if (asked !== null && standing === null) setAsked(null);
  }, [asked, standing]);
  const since = useRef(0);
  const latest = useRef({ form, unsaved, standing });
  latest.current = { form, unsaved, standing };
  const { around, step, outside } = useQuestionUnder(standing ? `asks ${standing.put}` : null);
  const fromOutside = standing !== null && standing.go !== null ? standing.put : null;
  useLayoutEffect(() => {
    if (fromOutside === null) return;
    // Its press may bring the whole page into sight, such as the lower of two panels, and a page that comes back takes its old place once the question has scrolled to its own.
    const frame = requestAnimationFrame(() => step.current && showQuestion(step.current, null));
    return () => cancelAnimationFrame(frame);
  }, [fromOutside, step]);
  const question = useScopedIfAny(questionSlot);
  const stay = useCallback(() => setAsked(null), []);
  const inSight = useCallback(() => latest.current.standing !== null && canFocus(step.current), [step]);

  const ask = useCallback((go: (() => void) | null): boolean => {
    // The press itself may have taken the right to it, as a Delete that also closes the panel does.
    if (!latest.current.unsaved || (room && latest.current.form.stops(room.getState()) !== null)) return false;
    // A number still in its field would be saved as the question takes the focus, which would take the question back.
    leaveTypedField();
    if (!latest.current.unsaved) return false;
    const now = performance.now();
    if (!inSight()) {
      since.current = now;
      question?.put(stay);
      setAsked({ go, put: now });
    } else if (now - since.current >= PRESS_AGAIN_MS) stay();
    return true;
  }, [inSight, question, room, stay]);
  const openFolds = useFoldsAround(unsaved);
  const asker = useMemo<Asker>(
    () => ({
      stands: inSight,
      ask: (go) => {
        outside();
        if (!ask(go)) return false;
        openFolds();
        latest.current.form.opens?.();
        return true;
      },
    }),
    [ask, inSight, outside, openFolds],
  );
  const reported = useUnsavedInput(unsaved, undefined, "typed", asker);
  const sent = () => {
    reported();
    letGo();
  };

  return {
    asking: standing !== null,
    put: standing?.put ?? 0,
    about,
    press: () => {
      if (!ask(null)) form.leave();
    },
    stay,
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
  const { asking, put, about, stay, discard, step } = props.leave;
  if (!asking) return null;
  return (
    <div ref={step}>
      <RemoveStep key={put} about={about} lost="Throw away your changes?" leave="Keep editing" onLeave={stay} onRemove={discard}>
        Discard
      </RemoveStep>
    </div>
  );
}
