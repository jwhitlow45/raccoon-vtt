import { useLayoutEffect, useRef } from "react";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";

/**
 * Closing an editor any other way than by its own buttons: Escape, the
 * cross, a tap beside it or the browser's Back. With changes it asks "Throw
 * away your changes?" first, and while that stands it means no, as it does
 * on every question: the question goes and the editor stays. Only the red
 * button throws anything away, so no key or tap made twice loses what
 * somebody wrote.
 *
 * Within half a second of the question it means nothing yet. That is the
 * second half of a double press, which would take the question away unread.
 */
export function useAskedClose(input: { dirty: boolean; asking: boolean; ask(): void; stay(): void; close(): void }): () => void {
  const { asking } = input;
  const since = useRef(0);
  useLayoutEffect(() => {
    if (asking) since.current = performance.now();
  }, [asking]);
  return () => {
    if (!input.dirty) input.close();
    else if (!asking) input.ask();
    else if (performance.now() - since.current >= PRESS_AGAIN_MS) input.stay();
  };
}
