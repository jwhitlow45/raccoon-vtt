import { useLayoutEffect, useRef, type MouseEvent, type RefObject } from "react";
import { usePressGuard } from "../../components/rowsInPlace.ts";
import { nearInScrollBox, scrollBox } from "../../lib/reveal.ts";
import { effectiveZoom } from "../device/layout.ts";

/** How far the red button stands from the place that was pressed, in screen px. */
const CLEAR = 8;

/** A box on the screen. */
export type Edges = { top: number; bottom: number; left: number; right: number };

/** How much room a question needs under it, in screen px, for its red button to stand over the place that was pressed: 0 where the two do not meet. */
export function roomUnder(red: Edges, pressed: Edges): number {
  const apart = red.bottom + CLEAR <= pressed.top || red.top >= pressed.bottom + CLEAR || red.right <= pressed.left || red.left >= pressed.right;
  return apart ? 0 : red.bottom + CLEAR - pressed.top;
}

/**
 * A question that opens under the button that asks it (components/kinds
 * RemoveStep), brought into view. `asks` names the open question, or is null.
 *
 * What takes a whole thing away stands last on its page, so there is often
 * nothing under it to open into: the page scrolls, and the question's red
 * button would come up right where the finger still is. The question then
 * gets room under it, and the red button stands over the finger instead. In
 * a sheet too short for the question and that room, the question's first
 * line goes out of sight before the red button lies where the finger is.
 *
 * `around` goes on what holds the buttons and the question, and lets no
 * second tap through as either comes or goes. `step` is the question's box.
 * `again` leads back to a question that is open already.
 */
export function useQuestionUnder(asks: string | null): { around: { onClickCapture(e: MouseEvent): void }; step: RefObject<HTMLDivElement | null>; again(): void } {
  const step = useRef<HTMLDivElement>(null);
  const pressed = useRef<Edges | null>(null);
  const guard = usePressGuard([asks ?? "nothing"]);
  const show = () => {
    const box = step.current;
    if (!box) return;
    box.style.paddingBottom = "";
    nearInScrollBox(box);
    const red = [...box.querySelectorAll("button")].at(-1);
    const missing = () => (red && pressed.current ? roomUnder(red.getBoundingClientRect(), pressed.current) : 0);
    const room = missing();
    if (room === 0) return;
    const zoom = effectiveZoom(box);
    box.style.paddingBottom = `${room / zoom}px`;
    nearInScrollBox(box);
    const pane = scrollBox(box);
    if (pane) pane.scrollTop += missing() / zoom;
  };
  useLayoutEffect(() => {
    if (asks !== null) show();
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
      show();
    },
  };
}
