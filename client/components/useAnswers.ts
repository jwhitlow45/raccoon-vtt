import { useLayoutEffect, useRef } from "react";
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
  const answers = useAnswersAbout();
  return (pressedAt) => answers("", asks, pressedAt);
}

/**
 * The same for a deed done from one of several places, such as a list whose
 * rows each move the players to their own scene. The question comes up in a
 * line of its own beside the button, which stays and answers it too, and
 * another row's question may have stood there before. So the deed itself asks
 * this about every press, with what it is `about` and whether that is what the
 * question on screen asks.
 */
export function useAnswersAbout(): (about: string, asks: boolean, pressedAt: number) => boolean {
  const last = useRef<{ about: string; at: number } | null>(null);
  return (about, asks, pressedAt) => {
    // The press's own time against when this ran, as a busy device may hear a double tap's second half long after it was made.
    if (asks) return last.current?.about !== about || !(pressedAt - last.current.at < PRESS_AGAIN_MS);
    last.current = { about, at: performance.now() };
    return true;
  };
}

/**
 * For the button that answers a question which stands open, such as the red
 * one under "Delete Goblin 2?". It takes no press for half a second after the
 * question came up, in case that was under a finger that taps twice. Nor does
 * it for half a second after what the question is `about` has changed
 * (kinds/asking.ts aboutOf): the words are others now, and nobody has read
 * them yet.
 */
export function useAnswersOnceRead(about: string): (pressedAt: number) => boolean {
  const since = useRef(0);
  useLayoutEffect(() => {
    since.current = performance.now();
  }, [about]);
  return (pressedAt) => pressedAt - since.current >= PRESS_AGAIN_MS;
}
