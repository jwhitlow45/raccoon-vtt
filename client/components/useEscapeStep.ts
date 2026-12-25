import { useLayoutEffect, useRef, type RefObject } from "react";
import { escapeStepsSlot } from "../lib/escape.ts";
import { useScopedIfAny } from "../state/scope.ts";

/**
 * Makes `leave` the answer to the next Escape while a question stands, also
 * where the focus is not in it: the second of two quick presses on Delete…
 * leaves it on that button, and Escape there would let go of the token with
 * the question still open. The room's own handler asks for the newest
 * question on show (lib/escape.ts openStep), and leaves a text field first.
 *
 * `el` is something of the question's own that shows while it does. `asks`
 * names the question, or is null while none stands. A page with no room has
 * no such handler, and there the question takes Escape by itself.
 */
export function useEscapeStep(el: RefObject<HTMLElement | null>, asks: string | null, leave: () => void): void {
  const steps = useScopedIfAny(escapeStepsSlot);
  const latest = useRef(leave);
  latest.current = leave;
  useLayoutEffect(() => {
    if (asks === null || !steps || !el.current) return;
    const step = { el: el.current, cancel: () => latest.current() };
    steps.add(step);
    return () => void steps.delete(step);
  }, [steps, asks, el]);
}
