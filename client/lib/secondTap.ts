import { PRESS_AGAIN_MS } from "./pressAgain.ts";

/** How far apart the two taps of a double tap can land, in px. A thumb rolls a little between them. */
const SAME_SPOT_PX = 32;

type Tap = { x: number; y: number; at: number };

/**
 * A tap that swaps what stands under it: it opens a page, goes back, or puts
 * a question where a button stood. The second tap of a double tap then lands
 * on what came in its place, which nobody has seen yet. So for a moment
 * after a swap a tap on the spot of the last one does nothing, while a tap
 * anywhere else counts at once.
 *
 * Judged by the taps' own time stamps, as pressAgain.ts does. Presses by keys
 * and by a screen reader go to a control and not to a spot, so they never
 * come here.
 */
export class SwapGuard {
  #last: Tap | null = null;
  #swapped = Number.NEGATIVE_INFINITY;

  /** What the place holds was swapped at `at`. */
  swapped(at: number): void {
    this.#swapped = at;
  }

  /** Whether a tap is the second one of the tap that made the swap. */
  refuses(tap: Tap): boolean {
    const last = this.#last;
    const again = last !== null && last.at <= this.#swapped && tap.at - last.at < PRESS_AGAIN_MS && Math.hypot(tap.x - last.x, tap.y - last.y) <= SAME_SPOT_PX;
    // A refused tap is not the last one, or a third of the same run would count.
    if (!again) this.#last = tap;
    return again;
  }
}
