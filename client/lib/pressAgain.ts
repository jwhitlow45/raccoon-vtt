/**
 * A list whose rows move under a finger: a press takes its row away or
 * swaps its control, the next row's button comes up to the same place, and
 * the second tap of a double tap shows, hides or deletes that one too. So
 * for a moment after a list's rows have changed, a press in it does
 * nothing (D-261223-137).
 *
 * The moment starts when the rows change, whether at the tap or once the
 * server has answered it, and also when another device changed them. A
 * press is judged by its own time stamp and never by a timer, since a slow
 * page can run a tap long after the finger made it.
 */

/** Two presses closer than this are one: a double tap never counts as a second press. */
export const PRESS_AGAIN_MS = 400;

/** One list's guard, or one for each of several places by its key. Times are on the page's clock, as `performance.now()` and an event's `timeStamp` are. */
export class PressGuard<Key = string> {
  readonly #moved = new Map<Key, number>();

  /** What stands at `key` changed at `at`. */
  moved(key: Key, at: number): void {
    this.#moved.set(key, at);
  }

  /** Whether a press made at `at` came too soon after the change to be meant for what stands there now. One made before the change was meant for what stood there then. */
  refuses(key: Key, at: number): boolean {
    const moved = this.#moved.get(key);
    return moved !== undefined && at - moved < PRESS_AGAIN_MS;
  }

  /** Forgets every place but these. */
  keepOnly(keys: ReadonlySet<Key>): void {
    for (const key of this.#moved.keys()) if (!keys.has(key)) this.#moved.delete(key);
  }
}

/** Whether a list drawn as `was` and now as `now` may show another control where one stood. Rows added at the end move none of those before them. */
export function rowsMoved(was: readonly string[], now: readonly string[]): boolean {
  return was.some((row, i) => now[i] !== row);
}

/** A box's place on screen. */
export type Place = { top: number; left: number };

/**
 * Which boxes may stand where another did a moment ago: those that stand
 * elsewhere now, and one drawn for the first time as another left, such as
 * the toast that waited for the one row. One that comes with none leaving
 * has not moved.
 */
export function movedPlaces<Key>(was: ReadonlyMap<Key, Place>, now: ReadonlyMap<Key, Place>): Key[] {
  const left = [...was.keys()].some((key) => !now.has(key));
  return [...now].flatMap(([key, place]) => {
    const before = was.get(key);
    const moved = before ? Math.abs(before.top - place.top) > 0.5 || Math.abs(before.left - place.left) > 0.5 : left;
    return moved ? [key] : [];
  });
}

/**
 * The rows of a list in the places they hold on screen, for a list where a
 * row pressed here stays (D-261223-138): those drawn before in that order,
 * then the new ones at the end, where they push no other row away.
 */
export function inPlace(was: readonly string[], now: readonly string[]): string[] {
  const live = new Set(now);
  const stayed = was.filter((key) => live.has(key));
  const had = new Set(stayed);
  return [...stayed, ...[...live].filter((key) => !had.has(key))];
}
