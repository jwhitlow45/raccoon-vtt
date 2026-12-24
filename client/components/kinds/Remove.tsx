import { useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ESCAPE_FIRST } from "../../lib/escapeFirst.ts";
import { useReturnOnClose } from "../../lib/opener.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { theme } from "../../lib/theme.ts";
import { ActionRow } from "./ActionRow.tsx";
import { Leave } from "./Actions.tsx";
import { asked, asQuestion, opensStep } from "./asking.ts";
import { Press, Sign, type Busy, type Face, type OwnProps } from "./Press.tsx";
import { SIGNS, type RemoveSign } from "./signs.ts";
import { useAsking } from "./useAsking.ts";

/**
 * Takes something away. It asks first or offers Undo, always:
 *
 * - `again`, for a small deed or one a tap makes good again. The first tap
 *   turns the button's own words into a question, in red, and the second
 *   removes, on the same spot and at the same size.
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
 */
export function Remove(props: Omit<OwnProps, "onClick" | "ref"> & Busy & { children: string; sign?: RemoveSign; asks?: "again" | "step" | "undo"; onRemove(): void } & ({ alone?: boolean; quiet?: undefined } | { alone?: undefined; quiet: true })) {
  const { children, sign = "bin", asks = "again", alone, quiet, busy, busyWords, onRemove, onBlur, onKeyDown, ...rest } = props;
  const again = asks === "again";
  const button = useRef<HTMLButtonElement>(null);
  // Off or busy, a second tap could not act, so nothing is asked.
  const asking = useAsking<"it">(
    () => busy !== true && rest.disabled !== true,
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
      kind={alone ? "removeIcon" : quiet ? "removeQuiet" : "remove"}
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
 */
export function RemoveStep(props: Asks & { lost: ReactNode }) {
  const { lost, onLeave, busy } = props;
  const lostId = useId();
  const step = useRef<HTMLDivElement>(null);
  useReturnOnClose(step);
  useLayoutEffect(() => {
    // A microtask later: React's development double mount reads the opener twice, and would find this step to be its own.
    queueMicrotask(() => step.current?.focus({ preventScroll: true }));
  }, []);
  return (
    <div
      ref={step}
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
      <div id={lostId} style={{ fontSize: theme.font.body14, lineHeight: theme.leading.body, overflowWrap: "break-word" }}>
        {lost}
      </div>
      <AskRow {...props} />
    </div>
  );
}

/** What asks before a loss: the deed in its own words ("Forget room"), and the way out. */
export type Asks = Busy & { children: string; sign?: RemoveSign; leave?: string; onLeave(): void; onRemove(): void };

/** Cancel, then the deed, in red and as wide as its words. The deed takes no tap for the first half second, in case the question opened under a finger that taps twice. */
export function AskRow(props: Asks) {
  const { children, sign = "bin", leave = "Cancel", onLeave, onRemove, busy, busyWords } = props;
  const openedAt = useRef(0);
  useLayoutEffect(() => {
    openedAt.current = performance.now();
  }, []);
  return (
    <ActionRow
      leave={
        <Leave onClick={onLeave} disabled={busy}>
          {leave}
        </Leave>
      }
      deed={
        <Press
          kind="remove"
          face={{ before: <Sign name={SIGNS[sign]} />, words: children }}
          busy={busy}
          busyWords={busyWords}
          onClick={(e) => {
            if (e.timeStamp - openedAt.current >= PRESS_AGAIN_MS) onRemove();
          }}
        />
      }
    />
  );
}
