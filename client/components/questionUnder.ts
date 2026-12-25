import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from "react";
import { effectiveZoom } from "../features/device/layout.ts";
import { nearInScrollBox, scrollBox } from "../lib/reveal.ts";
import { theme } from "../lib/theme.ts";
import { usePressGuard } from "./rowsInPlace.ts";

/** How far the red button stands from the place that was pressed, in screen px. */
const CLEAR = theme.space(2);

/** A box on the screen. */
export type Edges = Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom">;

/** How much farther up a red button must go, in screen px, to stand clear over the place that was pressed: 0 where the two do not meet. */
export function overSpot(pressed: Edges, red: Edges): number {
  const apart = red.bottom + CLEAR <= pressed.top || red.top >= pressed.bottom + CLEAR || red.right <= pressed.left || red.left >= pressed.right;
  return apart ? 0 : red.bottom + CLEAR - pressed.top;
}

/**
 * Brings a question that has just opened under its button into view, with
 * its red button, the last one in it, clear of the place that was pressed.
 *
 * What takes a whole thing away stands last on its page, so there is often
 * nothing under it to open into: the page scrolls, and the red button would
 * come up right where the finger still is. The question then gets room under
 * it, and the red button stands over that place instead. In a sheet too
 * short for the question and that room, the question's first line goes out
 * of sight before the red button lies there.
 *
 * `question` is a box of the question's own, whose foot padding is set here
 * and by nothing else. `pressed` is where its button stood as it was
 * pressed, and null for a press by keys, which has no finger to stay clear
 * of. It belongs in a layout effect, before the question is drawn.
 */
export function showQuestion(question: HTMLElement, pressed: Edges | null): void {
  question.style.paddingBottom = "";
  nearInScrollBox(question);
  const red = Array.from(question.querySelectorAll("button")).at(-1);
  if (!red || !pressed) return;
  const room = overSpot(pressed, red.getBoundingClientRect());
  if (room === 0) return;
  const zoom = effectiveZoom(question);
  question.style.paddingBottom = `${room / zoom}px`;
  nearInScrollBox(question);
  const left = overSpot(pressed, red.getBoundingClientRect());
  const pane = left > 0 ? scrollBox(question) : null;
  if (pane) pane.scrollTop += left / zoom;
}

/**
 * A question that opens under the button that asks it (components/kinds
 * RemoveStep), shown by `showQuestion`. `asks` names the open question, or
 * is null.
 *
 * `around` goes on what holds the buttons and the question, and lets no
 * second tap through as either comes or goes. `step` is the question's box.
 * `again` leads back to a question that is open already.
 */
export function useQuestionUnder(asks: string | null): { around: { onClickCapture(e: MouseEvent): void }; step: RefObject<HTMLDivElement | null>; again(): void } {
  const step = useRef<HTMLDivElement>(null);
  const pressed = useRef<Edges | null>(null);
  const guard = usePressGuard([asks ?? "nothing"]);
  useLayoutEffect(() => {
    if (asks !== null && step.current) showQuestion(step.current, pressed.current);
  }, [asks]);
  return {
    around: {
      onClickCapture(e) {
        guard.onClickCapture(e);
        if (e.isPropagationStopped()) return;
        // Keys have no finger to stay clear of.
        pressed.current = e.detail === 0 ? null : ((e.target as Element).closest("button")?.getBoundingClientRect() ?? null);
      },
    },
    step,
    again() {
      step.current?.querySelector<HTMLElement>('[role="group"]')?.focus({ preventScroll: true });
      if (step.current) showQuestion(step.current, pressed.current);
    },
  };
}
