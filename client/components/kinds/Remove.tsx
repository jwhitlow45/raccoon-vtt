import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ESCAPE_FIRST } from "../../lib/escapeFirst.ts";
import { useReturnOnClose } from "../../lib/opener.ts";
import { theme } from "../../lib/theme.ts";
import { ActionRow } from "./ActionRow.tsx";
import { Leave } from "./Actions.tsx";
import { ASK_MS, asked, asQuestion, opensStep, READ_MS, removeTap } from "./asking.ts";
import { Press, Sign, type Busy, type Face, type OwnProps } from "./Press.tsx";
import { SIGNS } from "./signs.ts";

/**
 * What stands before red words, since red alone is no sign for who can't
 * tell it from white: `bin` for what is deleted, `door` where a person or a
 * device leaves, `flag` for ending what is under way.
 */
export type RemoveSign = "bin" | "door" | "flag";

/**
 * Takes something away. It asks first or offers Undo, always:
 *
 * - `again`, for a small deed or one a tap makes good again. The first tap
 *   turns the button's own words into a question, in red, and the second
 *   removes, on the same spot and at the same size.
 * - `step`, for what loses words, can't come back or hurts others. The words
 *   end in dots, and `onRemove` opens a RemoveStep, or a dialog around one,
 *   which says what is lost.
 * - `undo`, where the app offers Undo the moment it is done.
 *
 * `menu` is the form of a menu's line, and `alone` a sign with no box, for a
 * list, a row or a header, with `children` as its name. In a list it stands
 * 16 px from a control that is tapped often.
 */
export function Remove(props: Omit<OwnProps, "onClick" | "ref"> & Busy & { children: string; sign?: RemoveSign; asks?: "again" | "step" | "undo"; menu?: boolean; alone?: boolean; onRemove(): void }) {
  const { children, sign = "bin", asks = "again", menu, alone, busy, busyWords, onRemove, onBlur, onKeyDown, ...rest } = props;
  const again = asks === "again";
  const button = useRef<HTMLButtonElement>(null);
  const askedAt = useRef<number | null>(null);
  const [asking, setAsking] = useState(false);
  // Off or busy, a second tap could not act, so nothing is asked.
  const armed = asking && busy !== true && rest.disabled !== true;
  const calm = () => {
    askedAt.current = null;
    setAsking(false);
  };
  useEffect(() => {
    if (!armed) {
      askedAt.current = null;
      setAsking(false);
      return;
    }
    const timer = setTimeout(calm, ASK_MS);
    // iOS Safari may leave the focus here as a finger taps elsewhere, so the tap itself takes the question back.
    const elsewhere = (e: Event) => {
      if (!(e.target instanceof Node) || !button.current?.contains(e.target)) calm();
    };
    document.addEventListener("pointerdown", elsewhere, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", elsewhere, true);
    };
  }, [armed]);

  const words = asks === "step" ? opensStep(children) : children;
  const name = rest["aria-label"] ?? children;
  const face: Face = { before: <Sign name={SIGNS[sign]} />, words };
  const question: Face = { before: <Sign name={SIGNS[sign]} />, words: asQuestion(children) };
  return (
    <Press
      {...rest}
      ref={button}
      kind={menu ? "removeLine" : alone ? "removeIcon" : "remove"}
      state={armed ? "armed" : "rest"}
      face={armed ? question : face}
      // The question's room is kept from the start, so the armed button is the same size.
      others={again ? [armed ? face : question] : undefined}
      alone={alone ? { icon: armed ? SIGNS.check : SIGNS[sign], name: armed ? asQuestion(name) : asks === "step" ? opensStep(name) : name } : undefined}
      aria-label={rest["aria-label"] === undefined ? undefined : armed ? asQuestion(name) : name}
      busy={busy}
      busyWords={busyWords}
      {...{ [ESCAPE_FIRST]: armed ? "" : undefined }}
      start={menu}
      onBlur={(e) => {
        if (asking) calm();
        onBlur?.(e);
      }}
      onKeyDown={(e) => {
        if (armed && e.key === "Escape") {
          // Escape takes the question back and nothing else: what is around it stays, a popover too, which would hear the key first (lib/escapeFirst.ts).
          e.preventDefault();
          e.stopPropagation();
          calm();
          return;
        }
        onKeyDown?.(e);
      }}
      onClick={(e) => {
        if (!again) {
          onRemove();
          return;
        }
        const tap = removeTap(armed ? askedAt.current : null, e.timeStamp);
        if (tap === "wait") return;
        if (tap === "remove") {
          calm();
          onRemove();
          return;
        }
        // iOS Safari gives a tapped button no focus, and the question goes as the focus leaves.
        e.currentTarget.focus({ preventScroll: true });
        askedAt.current = performance.now();
        setAsking(true);
      }}
      says={again ? (armed ? asked(name) : "") : undefined}
    />
  );
}

/**
 * The step a Remove asks in: what is lost, then the way out beside the deed.
 * It has a Cancel and no cross, and the deed is as wide as its words. Draw it
 * where the Remove that opened it stands, or as the body of a dialog whose
 * title is the question.
 *
 * It takes the focus as it opens, so a screen reader starts at what is lost,
 * and gives it back to what opened it. Escape is the way out. The deed takes
 * no tap for the first half second, in case it opened under a finger that
 * taps twice.
 */
export function RemoveStep(props: Busy & { children: string; lost: ReactNode; sign?: RemoveSign; leave?: string; onLeave(): void; onRemove(): void }) {
  const { children, lost, sign = "bin", leave = "Cancel", onLeave, onRemove, busy, busyWords } = props;
  const lostId = useId();
  const step = useRef<HTMLDivElement>(null);
  const openedAt = useRef(0);
  useReturnOnClose(step);
  useLayoutEffect(() => {
    openedAt.current = performance.now();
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
              if (e.timeStamp - openedAt.current >= READ_MS) onRemove();
            }}
          />
        }
      />
    </div>
  );
}
