import { useId, useImperativeHandle, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ESCAPE_FIRST } from "../../lib/escapeFirst.ts";
import { byOwnPress, quietPlace } from "../../lib/doubleTap.ts";
import { focusLost, useReturnOnClose } from "../../lib/opener.ts";
import { scrollBox } from "../../lib/reveal.ts";
import { theme } from "../../lib/theme.ts";
import { useAnswersOnceRead } from "../useAnswers.ts";
import { useEscapeStep } from "../useEscapeStep.ts";
import { ActionRow } from "./ActionRow.tsx";
import { Leave } from "./Actions.tsx";
import { aboutOf, asked, asQuestion, opensStep } from "./asking.ts";
import { Press, Sign, type Busy, type Face, type OwnProps, type Why } from "./Press.tsx";
import { lossSign, SIGNS, type LossSign, type RemoveSign } from "./signs.ts";
import { useAsking } from "./useAsking.ts";

/** How a Remove asks. One that asks in its own place says what it is about, and the others leave that to the question they open. */
type Way = { asks?: "again"; about: string } | { asks: "step" | "undo"; about?: undefined };

/**
 * Takes something away. It asks first or offers Undo, always:
 *
 * - `again`, for a small deed or one a tap makes good again. The first tap
 *   turns the button's own words into a question, in red, and the second
 *   removes, on the same spot and at the same size. `about` is what it takes
 *   away (aboutOf), and once that changes the button stands at rest again.
 * - `step`, for what loses words, can't come back or hurts others. The words
 *   end in dots, and `onRemove` opens a RemoveStep or a RemoveDialog, which
 *   say what is lost.
 * - `undo`, where the app offers Undo the moment it is done.
 *
 * `alone` is a sign with no box, for a list, a row or a header, with
 * `children` as its name. In a list it stands 16 px from a control that is
 * tapped often. In a menu it is an item of kind "remove" (components/Menu.tsx).
 *
 * `quiet` has its words and its sign and no box, for the end of the line of
 * the value it is about, such as Mark dead beside Hit Points.
 *
 * `line` is a line of a popover that lists what a tool can do, as an Act's.
 */
export function Remove(props: Omit<OwnProps, "onClick"> & Busy & { children: string; sign?: RemoveSign; onRemove(): void } & Way & ({ alone?: boolean; quiet?: undefined; line?: undefined } | { alone?: undefined; quiet: true; line?: undefined } | { alone?: undefined; quiet?: undefined; line: true })) {
  const { children, sign = "bin", asks = "again", about, alone, quiet, line, busy, busyWords, onRemove, onBlur, onKeyDown, ref, ...rest } = props;
  const again = asks === "again";
  const button = useRef<HTMLButtonElement>(null);
  useImperativeHandle(ref, () => button.current!);
  // Off or busy, a second tap could not act, so nothing is asked.
  const asking = useAsking<"it">(
    () => (busy === true || rest.disabled === true ? null : aboutOf(about, children, rest["aria-label"])),
    (_, target) => button.current?.contains(target) === true,
  );
  const armed = asking.asks !== null;

  const words = asks === "step" ? opensStep(children) : children;
  const name = rest["aria-label"] ?? children;
  const before = <Sign name={SIGNS[sign]} />;
  const own: Face = { before, words };
  const question: Face = { before, words: asQuestion(children) };
  return (
    <Press
      {...rest}
      ref={button}
      kind={line ? "removeLine" : alone ? "removeIcon" : quiet ? "removeQuiet" : "remove"}
      line={line}
      edges={quiet ? { start: SIGNS[sign] } : undefined}
      state={armed ? "armed" : "rest"}
      face={armed ? question : own}
      // The question's room is kept from the start, so the armed button is the same size.
      others={again ? [own, question] : undefined}
      alone={alone ? { icon: armed ? SIGNS.check : SIGNS[sign], name: armed ? asQuestion(name) : asks === "step" ? opensStep(name) : name } : undefined}
      aria-label={rest["aria-label"] === undefined ? undefined : armed ? asQuestion(name) : name}
      busy={busy}
      busyWords={busyWords}
      {...{ [ESCAPE_FIRST]: armed ? "" : undefined }}
      onBlur={(e) => {
        if (armed) asking.letGo();
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (armed && e.key === "Escape") {
          // Escape takes the question back and nothing else: what is around it stays, a popover too, which would hear the key first (lib/escapeFirst.ts).
          e.preventDefault();
          e.stopPropagation();
          asking.letGo();
          return;
        }
        onKeyDown?.(e);
      }}
      onClick={(e) => {
        if (!again) {
          onRemove();
          return;
        }
        // iOS Safari gives a tapped button no focus, and the question goes as the focus leaves.
        e.currentTarget.focus({ preventScroll: true });
        if (asking.tap("it", e.timeStamp, e.detail === 0 ? "key" : "pointer") === "remove") onRemove();
      }}
      says={again ? (armed ? asked(name) : "") : undefined}
    />
  );
}

/**
 * The step a Remove asks in: what is lost, then the way out beside the deed.
 * It has a Cancel and no cross, and the deed is as wide as its words. Draw it
 * under the Remove that opened it, which stays, or the deed would lie where
 * that one was tapped. Over the page it is a RemoveDialog.
 *
 * It takes the focus as it opens, so a screen reader starts at what is lost,
 * and gives it back to what opened it. Escape is the way out.
 *
 * The words may change while it stands, as when a player comes to the scene
 * it would delete. A screen reader hears the new ones. Where another thing
 * would go and the words stay as they are, it ends (useEndsUnseen).
 */
export function RemoveStep(props: Asks & { lost: ReactNode }) {
  const { about, lost, onLeave, busy } = props;
  const lostId = useId();
  const step = useRef<HTMLDivElement>(null);
  const said = useRef<HTMLDivElement>(null);
  useReturnOnClose(step);
  useEndsUnseen(props, () => said.current?.textContent ?? "");
  useLayoutEffect(() => {
    // A microtask later: React's development double mount reads the opener twice, and would find this step to be its own.
    queueMicrotask(() => step.current?.focus({ preventScroll: true }));
  }, []);
  return (
    <div
      ref={step}
      {...{ [QUESTION]: "" }}
      role="group"
      aria-labelledby={lostId}
      tabIndex={-1}
      {...{ [ESCAPE_FIRST]: busy ? undefined : "" }}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        if (e.key !== "Escape" || busy) return;
        e.preventDefault();
        e.stopPropagation();
        onLeave();
      }}
      style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(4), minWidth: 0 }}
    >
      <div ref={said} id={lostId} aria-live="polite" style={{ fontSize: theme.font.body14, lineHeight: theme.leading.body, overflowWrap: "break-word" }}>
        {lost}
      </div>
      <Answers {...props} about={aboutOf(about, wordsOf(lost))} />
    </div>
  );
}

/** Words that change make another question. What is drawn is new at every draw, so what it names is the caller's to say, in `about`. */
export function wordsOf(said: ReactNode): string | null {
  return typeof said === "string" ? said : null;
}

/**
 * What asks before a loss: what the question is about (aboutOf), its words
 * that stand `beside` it, as what is lost does on the line over it, the deed
 * in its own words ("Delete scene"), and the way out. `why` is why the deed
 * can't be done for now, as while the connection is down. The question then
 * stands with its red button off and shows the reason over the two buttons.
 */
export type Asks = Busy & Why & { about: string; beside?: string; children: string; sign?: LossSign; leave?: string; onLeave(): void; onRemove(): void };

/**
 * Ends a question whose answer would take something else by now, where its
 * words don't say so: "Delete 3 tokens?" reads the same once one of the three
 * has given way to another, and "Throw away your changes?" after one more
 * letter. Where they name the change it stays, and takes no answer until they
 * could be read (useAnswersOnceRead). `words` are read from the page, as a
 * caller may draw them in parts. While the deed is under way it stays too,
 * and what changed meanwhile counts once that is over.
 */
export function useEndsUnseen(props: Asks, words: () => string): void {
  const { about, beside = "", children, busy, onLeave } = props;
  const last = useRef<{ about: string; words: string } | null>(null);
  useLayoutEffect(() => {
    if (busy) return;
    const now = { about, words: [words(), beside, children].join("\n") };
    const was = last.current;
    last.current = now;
    if (was !== null && was.about !== now.about && was.words === now.words) onLeave();
  });
}

/** The two buttons of a question that stands in other words than its own, as an editor's "Throw away your changes?" does. It ends as every question does (useEndsUnseen). It has no line for a `why`: it shares the editor's own foot. */
export function AskRow(props: Asks & { why?: undefined }) {
  useEndsUnseen(props, () => "");
  return <Answers {...props} />;
}

/** Marks a question's own box, words and answers. */
const QUESTION = "data-question";

/** The box of what shows of `el` on the screen: its own, less what its scroll box cuts off. */
function shownBox(el: HTMLElement): { left: number; top: number; right: number; bottom: number } {
  const own = el.getBoundingClientRect();
  const pane = scrollBox(el)?.getBoundingClientRect();
  return { left: own.left, right: own.right, top: Math.max(own.top, pane?.top ?? own.top), bottom: Math.min(own.bottom, pane?.bottom ?? own.bottom) };
}

const WHOLE_SCREEN = { left: Number.NEGATIVE_INFINITY, top: Number.NEGATIVE_INFINITY, right: Number.POSITIVE_INFINITY, bottom: Number.POSITIVE_INFINITY };

/**
 * A question goes by itself when what it is about has changed, by another
 * person's hand: one of the three it would delete is gone, or the scene is.
 * What stood under it comes up at that moment, maybe under a finger that was
 * on its way to Cancel or to the deed. So its place takes no press for half
 * a second, and Enter does nothing where the focus went back to
 * (doubleTap.ts quietPlace). One that a person answered, or closed with
 * anything else they pressed or changed, leaves no such wait. A deed the server refused
 * (`busy` ends and the question still stands) is no answer any more.
 *
 * Over the page its place is the whole screen: a tap beside it was its
 * Cancel, and nothing behind it took any.
 *
 * `answered` says that a person has answered.
 */
function useQuietAfter(deed: RefObject<HTMLElement | null>, overPage: boolean, busy: boolean | undefined, answered: RefObject<boolean>): void {
  useLayoutEffect(() => {
    if (busy === false) answered.current = false;
  }, [busy, answered]);
  useLayoutEffect(() => {
    const place = deed.current!.closest<HTMLElement>(overPage ? "dialog" : `[${QUESTION}]`) ?? deed.current!.closest<HTMLElement>("[data-actions]")!;
    return () => {
      if (answered.current || byOwnPress()) return;
      const box = overPage ? WHOLE_SCREEN : shownBox(place);
      const since = performance.now();
      // A dialog has the focus as long as it stands, and has handed it back by now.
      const keys = overPage || place.contains(document.activeElement) || focusLost();
      // Still on the page: React's development double mount, not a close.
      queueMicrotask(() => (place.isConnected ? undefined : quietPlace(box, since, keys)));
    };
  }, [deed, overPage, answered]);
}

/** Cancel, then the deed, in red and as wide as its words. It wears the armed look, as the second tap of a Remove that asks in its own place does, so nobody takes it for the button that opened the question. The deed takes no tap for the first half second, in case the question opened under a finger that taps twice, nor for half a second after what it is about has changed, as nobody has read the new question yet, or after a `why` has gone, which moves it. It stays as it is through that, with the focus and what was typed around it. Over the page, `overPage` is set once the dialog's own way out has answered it. `leaveFirst` opens with the focus on the way out, for a dialog that shows no title to take it. */
export function Answers(props: Asks & { overPage?: RefObject<boolean>; leaveFirst?: boolean }) {
  const { about, beside, children, sign = "bin", leave = "Cancel", onLeave, onRemove, why, busy, busyWords } = props;
  const answers = useAnswersOnceRead(aboutOf(about, beside, children, why));
  const deed = useRef<HTMLButtonElement>(null);
  useEscapeStep(deed, busy ? null : "asks", onLeave);
  const here = useRef(false);
  const answered = props.overPage ?? here;
  useQuietAfter(deed, props.overPage !== undefined, busy, answered);
  return (
    <>
      {why === undefined ? null : <p style={{ flex: "1 0 100%", margin: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted, overflowWrap: "break-word" }}>{why}</p>}
      <ActionRow
        leave={
          <Leave
            autoFocus={props.leaveFirst}
            onClick={() => {
              answered.current = true;
              onLeave();
            }}
            disabled={busy}
          >
            {leave}
          </Leave>
        }
        deed={
          <Press
            ref={deed}
            kind="remove"
            state="armed"
            face={{ before: <Sign name={lossSign(sign)} />, words: children }}
            why={why}
            busy={busy}
            busyWords={busyWords}
            onClick={(e) => {
              if (!answers(e.timeStamp)) return;
              answered.current = true;
              onRemove();
            }}
          />
        }
      />
    </>
  );
}
