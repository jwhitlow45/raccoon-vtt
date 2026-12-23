/**
 * A move of the map someone asked for, worked out as it runs. `Now` is what
 * the canvas knows then, so a move reads the map as the press left it, and
 * checks that what it was for is still there.
 */
export type Move<Now> = { sceneId: string; run(now: Now): void };

/**
 * The one move a canvas still owes its viewer. A move runs after the commit
 * that asked for it, and waits while a sheet or the alerts fill the screen,
 * so it can stand owed for a while. Another move takes its place, and the
 * viewer's own pan or zoom, or another scene or floor, ends it: a map that
 * jumped later, back to a creature the viewer had left, would be a bug.
 */
export class OwedMove<Now> {
  #move: Move<Now> | null = null;

  get owed(): boolean {
    return this.#move !== null;
  }

  ask(move: Move<Now>): void {
    this.#move = move;
  }

  /** The viewer moved the map themselves. */
  drop(): void {
    this.#move = null;
  }

  /** The canvas shows this scene or floor now. A move asked for with the switch to it stays. */
  shows(sceneId: string): void {
    if (this.#move?.sceneId !== sceneId) this.#move = null;
  }

  /** Runs the move on the scene shown, once. `now` gives null while the map cannot be framed, and the move stays owed. */
  run(sceneId: string, now: () => Now | null): void {
    this.shows(sceneId);
    const move = this.#move;
    if (!move) return;
    const at = now();
    if (at === null) return;
    this.#move = null;
    move.run(at);
  }
}
