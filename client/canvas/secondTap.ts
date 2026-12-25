import { sameCamera, type Camera } from "../lib/camera.ts";
import { markEcho, NEAR_MOUSE_PX } from "../lib/doubleTap.ts";
import { distance } from "../lib/gestures.ts";
import { PRESS_AGAIN_MS, secondTapReach } from "../lib/pressAgain.ts";

/**
 * The second half of a double tap on a creature. The first tap picks it, and
 * the map may slide at once to keep it clear of its card (Stage.tsx
 * clearWindow). The second lands where the finger still is, by then on open
 * ground or on another creature, and would let go of the first or pick the
 * other. So it counts for the creature just picked, wherever that stands now.
 *
 * Only a tap does. A drag or a pinch that starts with the second press does
 * what it always does. The slide does not wait for a second tap, since every
 * single pick would feel slow then.
 */

/** A press on the map: where the pointer came down on the page, and when. */
export type MapPress = { pointerId: number; pointerType: string; x: number; y: number; at: number };

type Picked = { tokenId: string; press: MapPress; camera: Camera | null };

export class SecondTap {
  #press: MapPress | null = null;
  #pick: Picked | null = null;
  #again: { pointerId: number; tokenId: string } | null = null;

  /**
   * A pointer came down on the map. Whether it is the second press on the
   * creature picked last, as long as nothing else has let go of it
   * (`selected`).
   *
   * While several are being picked (`several`), a quick tap beside the last
   * one is likely the next creature, so there it counts for the last one only
   * where the map has slid since.
   */
  down(press: MapPress, now: { camera: Camera | null; several: boolean; selected(tokenId: string): boolean }): boolean {
    this.#press = press;
    this.#again = null;
    const pick = this.#pick;
    if (pick && this.#isSecond(pick, press) && now.selected(pick.tokenId) && !(now.several && still(pick.camera, now.camera))) {
      this.#again = { pointerId: press.pointerId, tokenId: pick.tokenId };
      return true;
    }
    this.#pick = null;
    return false;
  }

  #isSecond({ press: first }: Picked, press: MapPress): boolean {
    const after = press.at - first.at;
    return after < PRESS_AGAIN_MS && distance(first, press) <= (press.pointerType === "mouse" ? NEAR_MOUSE_PX : secondTapReach(after));
  }

  /** A pointer lifted. The wait counts from here, as everywhere (lib/doubleTap.ts). */
  up(pointerId: number, at: number): void {
    if (this.#press?.pointerId === pointerId) this.#press = { ...this.#press, at };
  }

  /** The press that has just lifted picked a creature, with the map still where it was. */
  picked(tokenId: string, camera: Camera | null): void {
    if (this.#press) this.#pick = { tokenId, press: this.#press, camera };
  }

  /** The creature a lifted pointer's tap counts for, or null where it was no second press or no `tap`. */
  lifted(pointerId: number, tap: boolean): string | null {
    const again = this.#again;
    if (again?.pointerId !== pointerId) return null;
    if (!tap) this.forget();
    this.#again = null;
    return tap ? again.tokenId : null;
  }

  /** Something other than a tap on the map came in between. */
  forget(): void {
    this.#pick = null;
    this.#again = null;
  }
}

const CAPTURE = { capture: true };

const still = (a: Camera | null, b: Camera | null) => a !== null && b !== null && sameCamera(a, b);

export type SecondTapParts = {
  /** Whether a press picks creatures: it lands on the map, with the Select tool and no popover open, and moves no map. */
  picks(e: PointerEvent): boolean;
  camera(): Camera | null;
  /** Whether a press adds to the creatures already picked. */
  several(e: PointerEvent): boolean;
  selected(tokenId: string): boolean;
};

/**
 * Follows every press of the page for `second`, and marks the second of a
 * creature's two as one whose own tap means nothing where it lands
 * (lib/doubleTap.ts isEcho). It listens at the window as the press comes in,
 * before anything on the map hears of it, a pin included. Returns what stops it.
 */
export function followSecondTaps(second: SecondTap, parts: SecondTapParts, host: Pick<Window, "addEventListener" | "removeEventListener"> = window): () => void {
  const down = (e: PointerEvent) => {
    if (!parts.picks(e)) return second.forget();
    const press = { pointerId: e.pointerId, pointerType: e.pointerType, x: e.clientX, y: e.clientY, at: e.timeStamp };
    if (second.down(press, { camera: parts.camera(), several: parts.several(e), selected: parts.selected })) markEcho(e);
  };
  const up = (e: PointerEvent) => second.up(e.pointerId, e.timeStamp);
  host.addEventListener("pointerdown", down, CAPTURE);
  host.addEventListener("pointerup", up, CAPTURE);
  return () => {
    host.removeEventListener("pointerdown", down, CAPTURE);
    host.removeEventListener("pointerup", up, CAPTURE);
  };
}
