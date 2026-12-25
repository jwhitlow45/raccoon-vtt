import { pointerWords } from "../../lib/pointerWords.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

/**
 * When a Remove asks and when it acts, apart from React so a test can run
 * it on a clock of its own.
 */

/** An unanswered question that a finger or a mouse has put goes away. */
export const TAP_ASKS_MS = 10_000;

/** What made a press. A screen reader's counts as a key's, as the `detail` of its click is 0 too. */
export type PressBy = "pointer" | "key";

/** A question that stands: since when, and for how long unless something else takes it back. */
export type Question = { at: number; lasts: number };

/**
 * The question a press puts. One put by a key or a screen reader has no
 * clock and stands while the button keeps the focus: to hear "Revoke? Tap
 * again to revoke" takes seconds, and a clock could take the question back
 * as its last word is said. After a finger the focus says nothing about
 * where the person is, and a question left behind would take a tap minutes
 * later for its answer.
 */
export function asksSince(at: number, by: PressBy): Question {
  return { at, lasts: by === "key" ? Infinity : TAP_ASKS_MS };
}

/**
 * What a question is about, as one string: everything the answer acts on and
 * everything its words name. A room changes while a question stands, by
 * another person's hand too, and an answer to "Delete 2 tokens?" is none to
 * the 3 that are selected by then. So the parts are ids, and the values the
 * words name, such as a count or who is there, as the same id may come to
 * hold another value. A place in a list is no part, since another thing may
 * take it. What asks adds its own words by itself where they are plain text.
 * A list whose order says nothing is sorted first, or a mere reorder would
 * count as a change.
 */
export function aboutOf(...parts: readonly unknown[]): string {
  return JSON.stringify(parts);
}

export type RemoveTap = "ask" | "wait" | "remove";

/**
 * What a tap does, by the question it finds, null while the button stands at
 * rest. `pressedAt` is the press's own time (`event.timeStamp`), not when
 * the code runs: on a busy device the second half of a double tap may be
 * heard half a second late, and would pass for an answer. A second tap
 * within PRESS_AGAIN_MS is the end of a double tap: nobody has read the
 * question yet.
 */
export function removeTap(question: Question | null, pressedAt: number): RemoveTap {
  if (question === null || pressedAt - question.at >= question.lasts) return "ask";
  return pressedAt - question.at < PRESS_AGAIN_MS ? "wait" : "remove";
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
