import { sameCamera, type Camera } from "../lib/camera.ts";
import { markEcho, NEAR_MOUSE_PX } from "../lib/doubleTap.ts";
import { distance } from "../lib/gestures.ts";
import { PRESS_AGAIN_MS, secondTapReach } from "../lib/pressAgain.ts";

/**
 * The second half of a double tap on a creature. The first tap picks it, and
 * the map may slide at once to keep it clear of its card (Stage.tsx
 * clearWindow). The second lands where the finger still is, by then on open
 * ground or on another creature, and would let go of the first or pick the
 * other. Where the map stands still, it would take the creature out again
 * while several are being picked, and in Isometric pick the one behind. So
 * it does nothing, and the first tap's pick stands.
 *
 * Only a tap does nothing. A drag or a pinch that starts with the second
 * press moves what it always moves, and the tap after a drag is one of its
 * own, even where the first tap was. The slide does not wait for a second
 * tap, since every single pick would feel slow then.
 */

/** A press on the map: where the pointer came down on the page, and when. */
export type MapPress = { pointerId: number; pointerType: string; x: number; y: number; at: number };

/** The map and the selection as a press finds them. */
export type MapNow = {
  camera: Camera | null;
  /** Whether the press adds to the creatures already picked. */
  several: boolean;
  /** The creature under the press. */
  under(): string | null;
  selected(tokenId: string): boolean;
};

type Tapped = { tokenId: string; press: MapPress; camera: Camera | null; selected: boolean };

export class SecondTap {
  #press: MapPress | null = null;
  #last: Tapped | null = null;

  /**
   * A pointer came down on the map. Whether it is the second press on the
   * creature tapped last, as long as nothing else has picked or let go of
   * that one since.
   *
   * While several are being picked, a quick tap beside the last creature is
   * likely meant for the one it lands on, as long as that one stood there
   * before too.
   */
  down(press: MapPress, now: MapNow): boolean {
    this.#press = press;
    const last = this.#last;
    if (last && isSecond(last.press, press) && now.selected(last.tokenId) === last.selected && !(now.several && still(last.camera, now.camera) && isOther(now.under(), last.tokenId))) return true;
    this.#last = null;
    return false;
  }

  /** A pointer lifted. The wait counts from here, as everywhere (lib/doubleTap.ts). */
  up(pointerId: number, at: number): void {
    if (this.#press?.pointerId === pointerId) this.#press = { ...this.#press, at };
  }

  /** The press that has just lifted picked a creature or took it out. `camera` is where the map stood under it. */
  tapped(tokenId: string, camera: Camera | null, selected: boolean): void {
    if (this.#press) this.#last = { tokenId, press: this.#press, camera, selected };
  }

  /** Something other than a tap on the map came in between, such as a drag. */
  forget(): void {
    this.#last = null;
  }
}

function isSecond(first: MapPress, press: MapPress): boolean {
  const after = press.at - first.at;
  return after < PRESS_AGAIN_MS && distance(first, press) <= (press.pointerType === "mouse" ? NEAR_MOUSE_PX : secondTapReach(after));
}

const isOther = (under: string | null, tokenId: string) => under !== null && under !== tokenId;

const still = (a: Camera | null, b: Camera | null) => a !== null && b !== null && sameCamera(a, b);

export type SecondTapParts = {
  /** Whether a press picks creatures: it lands on the map, with the Select tool and no popover open, and moves no map. */
  picks(e: PointerEvent): boolean;
  now(e: PointerEvent): MapNow;
};

const CAPTURE = { capture: true };

/**
 * Follows every press of the page for `second`, and marks the second of a
 * creature's two as one whose own tap means nothing (lib/doubleTap.ts
 * isEcho). It listens at the window as the press comes in, before anything
 * on the map hears of it, a pin included. Returns what stops it.
 */
export function followSecondTaps(second: SecondTap, parts: SecondTapParts, host: Pick<Window, "addEventListener" | "removeEventListener"> = window): () => void {
  const down = (e: PointerEvent) => {
    if (!parts.picks(e)) return second.forget();
    if (second.down({ pointerId: e.pointerId, pointerType: e.pointerType, x: e.clientX, y: e.clientY, at: e.timeStamp }, parts.now(e))) markEcho(e);
  };
  const up = (e: PointerEvent) => second.up(e.pointerId, e.timeStamp);
  host.addEventListener("pointerdown", down, CAPTURE);
  host.addEventListener("pointerup", up, CAPTURE);
  return () => {
    host.removeEventListener("pointerdown", down, CAPTURE);
    host.removeEventListener("pointerup", up, CAPTURE);
  };
}
