import { useLayoutEffect, useRef } from "react";
import { escapeStepsSlot, openStep } from "../lib/escape.ts";
import { speechRootsSlot } from "../lib/modalDialog.ts";
import { focusLost, focusThere, openerNow, returnTarget, type Opener } from "../lib/opener.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { useScopedIfAny } from "../state/scope.ts";

/** The editor that asks, by the question that stands in it. */
function askingEditor(): HTMLElement | null {
  return [...document.querySelectorAll("[data-asks]")].at(-1)?.closest("dialog") ?? null;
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
 * An editor may hold another question, such as a playlist's Delete or the
 * lower level that saving classes would set. Closing it means no to that one
 * first and asks nothing itself, so two red buttons never stand in one
 * editor.
 *
 * The question's buttons often take the place of the editor's own, and the
 * focus that stood on one of them would fall to the page. Then the way out
 * of the question takes it as it comes, and as it goes what had the focus
 * before. After a tap beside the editor nothing had it, and the editor itself
 * takes it, as when it opened.
 */
export function useAskedClose(input: { dirty: boolean; asking: boolean; ask(): void; stay(): void; close(): void }): () => void {
  const { asking } = input;
  const steps = useScopedIfAny(escapeStepsSlot);
  const modals = useScopedIfAny(speechRootsSlot);
  const since = useRef(0);
  const before = useRef<Opener | null>(null);
  /** Null until it has asked once. */
  const editor = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (asking) {
      since.current = performance.now();
      editor.current = askingEditor();
    }
    if (!focusLost()) return;
    // The way out in the editor's foot. Some feet have none of their own for the question.
    const leave = asking ? editor.current?.querySelector("footer")?.querySelector<HTMLElement>('[data-kind="leave"]') : null;
    focusThere(leave ?? (before.current === null ? editor.current : returnTarget(before.current)));
  }, [asking]);
  return () => {
    // Its own question is one of the steps too, and has its half second to be read.
    if (!asking) {
      // What is being closed is the dialog on top.
      const top = modals?.top();
      const other = top && steps ? openStep([...steps].filter((step) => top.contains(step.el)), []) : null;
      if (other) return other.cancel();
    }
    if (!input.dirty) input.close();
    else if (!asking) {
      before.current = openerNow();
      input.ask();
    }
    else if (performance.now() - since.current >= PRESS_AGAIN_MS) input.stay();
  };
}
