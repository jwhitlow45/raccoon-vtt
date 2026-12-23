import { pointerWords } from "../../lib/pointerWords.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

/**
 * When a Remove asks and when it acts, apart from React so a test can run
 * it on a clock of its own.
 */

/** An unanswered question goes away. */
export const ASK_MS = 4000;

export type RemoveTap = "ask" | "wait" | "remove";

/**
 * What a tap does, by when the question was put, null while it stands at
 * rest. `pressedAt` is the press's own time (`event.timeStamp`), not when
 * the code runs: on a busy device the second half of a double tap may be
 * heard half a second late, and would pass for an answer. A second tap
 * within PRESS_AGAIN_MS is the end of a double tap: nobody has read the
 * question yet.
 */
export function removeTap(askedAt: number | null, pressedAt: number): RemoveTap {
  if (askedAt === null || pressedAt - askedAt >= ASK_MS) return "ask";
  return pressedAt - askedAt < PRESS_AGAIN_MS ? "wait" : "remove";
}

/** A Remove's own words as a question. */
export function asQuestion(words: string): string {
  return `${words}?`;
}

/** The words of one that asks in a step: the dots say that the tap asks for more before it does anything. */
export function opensStep(words: string): string {
  return `${words}\u2026`;
}

/**
 * What a screen reader hears once a tap has asked: "Revoke? Tap again to
 * revoke". Neither the tint nor the edge reaches somebody who listens. The
 * words may hold a name from the room, which is never reworded for a mouse.
 */
export function asked(words: string, touch?: boolean): string {
  return pointerWords("{question} Tap again to {deed}.", { question: asQuestion(words), deed: words.charAt(0).toLowerCase() + words.slice(1) }, touch);
}
