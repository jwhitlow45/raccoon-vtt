import { anchorScroll, type AnchorScroller } from "../dice/headerAnchor.ts";

/**
 * Keeps a pressed control under the finger while its own press puts
 * something in above it: the first press on an Add one row draws the
 * monster's card and "Name it to save it." over the results, which moved
 * the row 94 px down a phone, so a second tap added its neighbor. The
 * press records where the control stood, and once React has drawn the
 * change the pane scrolls by however far it went, in HeaderAnchor's order
 * (features/dice/headerAnchor.ts). Free of React and the DOM's types, so
 * that order is tested with fakes.
 */

/** What holding a control still reads and moves. */
export type HoldStillEnv<Box> = {
  /** The control's top on screen now, in screen px. */
  top(box: Box): number;
  /** The pane's scroller around it, its `[data-pane-body]`. */
  scroller(box: Box): AnchorScroller | null;
  /** The scroller's interface zoom. */
  zoom(scroller: AnchorScroller): number;
  /** Sets the height of the spacer at the content's foot, in the scroller's px. */
  spacer(px: number): void;
};

export class HoldStill<Box> {
  readonly #env: HoldStillEnv<Box>;
  /** The press whose change React has yet to draw. `prior` is the scroller's inline `overflow-anchor` before it. */
  #pressed: { box: Box; top: number; scroller: AnchorScroller; prior: string } | null = null;
  #spacer = 0;

  constructor(env: HoldStillEnv<Box>) {
    this.#env = env;
  }

  /**
   * Runs `edit` for a press on `box`. The browser's own scroll anchoring
   * goes off first, so this is the only mover in every browser. `edit`
   * answers whether it changed anything: where it did not, React draws
   * nothing and no `settle` follows, so the anchoring goes back at once.
   */
  press(box: Box, edit: () => boolean): boolean {
    this.#release();
    const scroller = this.#env.scroller(box);
    if (scroller) {
      this.#pressed = { box, top: this.#env.top(box), scroller, prior: scroller.style.overflowAnchor };
      scroller.style.overflowAnchor = "none";
    }
    const changed = edit();
    if (!changed) this.#release();
    return changed;
  }

  /** In the layout effect after the commit that drew a press's change. */
  settle(): void {
    if (!this.#pressed) return;
    const { box, top, scroller } = this.#pressed;
    const next = anchorScroll({ moved: this.#env.top(box) - top, zoom: this.#env.zoom(scroller), scrollTop: scroller.scrollTop, scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight, spacer: this.#spacer });
    this.#setSpacer(next.spacer);
    if (next.scrollTop !== scroller.scrollTop) scroller.scrollTop = next.scrollTop;
    // On content shorter than the pane `scrollHeight` reads as the pane's height, so the shortfall comes out short and the browser stops the scroll early. A whole pane more at the foot makes it read true, and the spacer then takes exactly what the scroll needs.
    if (next.scrollTop - scroller.scrollTop > 0.5) {
      this.#setSpacer(this.#spacer + scroller.clientHeight);
      const content = scroller.scrollHeight - this.#spacer;
      this.#setSpacer(Math.max(0, Math.ceil(next.scrollTop + scroller.clientHeight - content)));
      scroller.scrollTop = next.scrollTop;
    }
    this.#release();
  }

  /** Takes the spacer back, once the list the control stood in is another list. */
  letGo(): void {
    this.#setSpacer(0);
  }

  /** The panel goes: an anchoring a press turned off before its commit came goes back. */
  unmount(): void {
    this.#release();
  }

  #release(): void {
    const p = this.#pressed;
    this.#pressed = null;
    if (p) p.scroller.style.overflowAnchor = p.prior;
  }

  #setSpacer(px: number): void {
    if (px === this.#spacer) return;
    this.#spacer = px;
    this.#env.spacer(px);
  }
}
