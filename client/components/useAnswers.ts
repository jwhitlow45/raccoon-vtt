import { useRef } from "react";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";

/**
 * For a button that turns into a question with one press and acts on the
 * next, such as Delete and "Tap again to delete". The second half of a
 * double tap is no answer, since nobody has read the question yet, so the
 * button takes none for half a second after the press that asked. A Remove
 * keeps the same half second (kinds/asking.ts).
 *
 * Ask it about every press, with `asks` as the button stood when it was
 * made: it notes the ones that may put the question, and says whether an
 * answer counts. A question that something else put, such as a name typed
 * in full, takes its answer at once.
 */
export function useAnswers(asks: boolean): (pressedAt: number) => boolean {
  const last = useRef(Number.NEGATIVE_INFINITY);
  return (pressedAt) => {
    // The press's own time against when this ran, as a busy device may hear a double tap's second half long after it was made.
    if (asks) return !(pressedAt - last.current < PRESS_AGAIN_MS);
    last.current = performance.now();
    return true;
  };
}
