import { useRef } from "react";
import { flushSync } from "react-dom";
import { takesTyping, type FieldNode } from "./sheetSwipe.ts";

/**
 * `then`, run once the field being typed in has saved what it holds, for a
 * form's own buttons. A number field saves as it loses the focus. Safari on
 * an iPhone gives a tapped button none, so the button would read the form
 * without the number that stands in it.
 */
export function useFieldFirst(then: () => void): () => void {
  const latest = useRef(then);
  latest.current = then;
  return () => {
    const field = document.activeElement;
    // Drawn at once, so that `then` is the one that knows the number.
    if (field && takesTyping(field as unknown as FieldNode)) flushSync(() => (field as HTMLElement).blur());
    latest.current();
  };
}
