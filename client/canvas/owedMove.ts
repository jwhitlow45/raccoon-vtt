/**
 * A move of the map someone asked for, worked out as it runs. `Now` is what
 * the canvas knows then, so a move reads the map as the press left it, and
 * checks that what it was for is still there.
 */
export type Move<Now> = {
  sceneId: string;
  /** A press on the map ends it at once, and so does a token's drag: a token window clearing its token, whose viewer already does something else. */
  endsAtPress?: boolean;
  run(now: Now): void;
};

/** How long after a step of the wheel or a zoom key the zoom has rested: longer than the time between two clicks of a wheel turned slowly. */
export const ZOOM_REST_MS = 250;

/**
 * The one move a canvas still owes its viewer. A move runs after the commit
 * that asked for it, and waits while a sheet or the alerts fill the screen,
 * so it can stand owed for a while. Another move takes its place, and the
 * viewer's own pan or zoom, or another scene or floor, ends it: a map that
 * jumped later, back to a creature the viewer had left, would be a bug.
 *
 * A hand on the map always wins (`press`, `lift`). A move asked for while a
 * pointer is down waits for its lift, since a map that moved under it would
 * throw off the pan, the drag or the tap it is about to become. Once that
 * press has panned or zoomed, what was asked for during it is over too. The
 * wheel, a trackpad's zoom and the zoom keys hold nothing down, so there it
 * waits until they have rested (`gesture`, `rests`), and their next step
 * ends it as any zoom of the viewer's own does. Only what changes the map
 * ends a move: a wheel turned on at the zoom's limit makes it wait, no more.
 */
export class OwedMove<Now> {
  #move: Move<Now> | null = null;
  #pressed = false;
  #moved = false;
  #stepping = false;

  get owed(): boolean {
    return this.#move !== null;
  }

  /** Whether a pointer is down on the map. */
  get pressed(): boolean {
    return this.#pressed;
  }

  ask(move: Move<Now>): void {
    if (!(this.#pressed && this.#moved)) this.#move = move;
  }

  /** A pointer went down on the map, where none was. */
  press(): void {
    if (this.#pressed) return;
    this.#pressed = true;
    this.#moved = false;
    this.#endAtPress();
  }

  /**
   * The press became a token's drag. A token held still before it opened
   * its window under that press, and the move that waits to clear it would
   * run as the token is put down.
   */
  dragged(): void {
    this.#endAtPress();
  }

  #endAtPress(): void {
    if (this.#move?.endsAtPress) this.#move = null;
  }

  /** The last pointer on the map lifted. What waited for it is due, for the caller to run. */
  lift(): void {
    this.#pressed = false;
  }

  /** A frame of the viewer's own pan or zoom, and whether it `moved` the map, or for a DM the map of those who follow. With nothing held down it is a step of a zoom, which another may follow at once. */
  gesture(moved: boolean): void {
    if (moved) {
      this.#move = null;
      this.#moved = this.#pressed;
    }
    if (!this.#pressed) this.#stepping = true;
  }

  /** No step has followed for ZOOM_REST_MS. What was asked for since the last one is due, for the caller to run. */
  rests(): void {
    this.#stepping = false;
  }

  /** The canvas shows this scene or floor now. A move asked for with the switch to it stays. */
  shows(sceneId: string): void {
    if (this.#move?.sceneId !== sceneId) this.#move = null;
  }

  /** Runs the move on the scene shown, once. `now` gives null while the map cannot be framed, and the move stays owed, as it does under a press and until a zoom rests. */
  run(sceneId: string, now: () => Now | null): void {
    this.shows(sceneId);
    const move = this.#move;
    if (!move || this.#pressed || this.#stepping) return;
    const at = now();
    if (at === null) return;
    this.#move = null;
    move.run(at);
  }
}
