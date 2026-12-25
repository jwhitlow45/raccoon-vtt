import { useLayoutEffect, useRef } from "react";
import { focusLost, focusThere, openerNow, returnTarget, type Opener } from "../lib/opener.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";

/** The way out of the question that stands in a dialog's foot, or null where the foot has none of its own for it. */
function wayOut(): HTMLElement | null {
  const question = [...document.querySelectorAll("[data-asks]")].at(-1);
  return question?.closest("dialog")?.querySelector("footer")?.querySelector<HTMLElement>('[data-kind="leave"]') ?? null;
}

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
 *
 * The question's buttons often take the place of the editor's own, and the
 * focus that stood on one of them would fall to the page. Then the way out
 * of the question takes it as it comes, and as it goes what had the focus
 * before, or the editor itself.
 */
export function useAskedClose(input: { dirty: boolean; asking: boolean; ask(): void; stay(): void; close(): void }): () => void {
  const { asking } = input;
  const since = useRef(0);
  const before = useRef<Opener | null>(null);
  useLayoutEffect(() => {
    if (asking) since.current = performance.now();
    if (before.current !== null && focusLost()) focusThere((asking ? wayOut() : null) ?? returnTarget(before.current));
  }, [asking]);
  return () => {
    if (!input.dirty) input.close();
    else if (!asking) {
      before.current = openerNow();
      input.ask();
    }
    else if (performance.now() - since.current >= PRESS_AGAIN_MS) input.stay();
  };
}
