import { useLayoutEffect, useRef, type RefObject } from "react";
import { showOpened } from "../lib/reveal.ts";

/**
 * What a press opens under its control, brought into view (lib/reveal.ts
 * showOpened): a fold's line at the foot of a phone's sheet otherwise only
 * turns its arrow, as all it opened lies under the edge.
 *
 * `whole` goes on the box that holds the control and what it opens, and the
 * control calls `pressing` before it opens. What opens by itself, such as a
 * fold on a page that comes back or one the room search leads to, scrolls
 * nothing.
 */
export function useOpenedInView<E extends HTMLElement>(open: boolean): { whole: RefObject<E | null>; pressing(): void } {
  const whole = useRef<E>(null);
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (open && pressed.current && whole.current) showOpened(whole.current);
    pressed.current = false;
  }, [open]);
  return { whole, pressing: () => void (pressed.current = !open) };
}
