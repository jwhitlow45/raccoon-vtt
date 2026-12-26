import { cameraAt, cameraForView, clampScale, heldCamera, sameCamera, screenToView, type Camera, type Insets } from "../lib/camera.ts";
import type { Grip } from "../lib/gestures.ts";
import { toView, type Live, type View } from "../lib/view.ts";
import { focusFromStage } from "../features/dm/camera.ts";
import { clearMiddle } from "./clearMap.ts";

/** This screen's map on a floor. `clear` is what the bars and everything over it leave of it, a token's window counted or not. */
export type Place = { floor: string; live: Live; clear(window: boolean): Insets };

/** The DM's own view of a floor, and whether no hand has moved it since the scene opened. */
export type Standing = { floor: string; live: Live; clear(): Insets; unmoved: boolean };

/**
 * A camera this app works out, for a fit, a saved view or a token to show:
 * `cam` on the ground as this screen draws it, and `out` on the ground every
 * player knows, for what goes out of a DM's map. In Isometric the ground's
 * height moves a camera, and the DM's holds what lies under the fog.
 */
export type Worked = { cam: Camera; out: Camera };

/**
 * Who sets the map's camera. Everything that does names it, so that a new
 * one has to say whether the screens that follow a DM come along.
 *
 * - "opens": another scene, on a view this app works out for it.
 * - "hand": the viewer's own pan, zoom or press, or another scene on a view
 *   saved or picked for it.
 * - "fits": nobody. The fit the map stands on is worked out again, for a new
 *   size, other bars or another view.
 * - "app": this app, to show the viewer something, to keep it clear of what
 *   opens over it, or to turn the view around what stands there: whoever
 *   acts, what a pane edits, a selected token, raised ground.
 * - "layout": nobody. The map keeps its middle in a new size.
 */
export type MovedBy = "opens" | "hand" | "fits" | "app" | "layout";

/** A switch of floor as the store tells of it (state/types.ts floorShift). */
export type FloorSwitch = { tokenId: string | null; byItself: boolean };

/** What a camera shows, by its middle on flat ground, in another view. */
export function inView(live: Live, clear: Insets, view: View): Live {
  const at = focusFromStage(live, clear);
  return { view, viewport: live.viewport, camera: cameraForView(live.viewport, toView(view, at), at.zoom, clear) };
}

/** A camera on a floor, in the view shown. */
type Spot = { floor: string; camera: Camera };

/**
 * Where the DM last put their map, kept while it stands somewhere this app
 * took it by itself. Such a move is for the DM's screen alone, and the
 * players' maps and the table display stay with what the DM last did. Their
 * next own pan, zoom or press goes out from where the map stands then.
 */
export class OwnView {
  #left: Spot | null = null;
  /** What goes out in place of this screen's camera, where a worked-out one stands otherwise on the ground every player knows. */
  #out: Camera | null = null;
  /** Whether a hand has moved the map since the scene opened. Only a hand's move says so, so a way to move it that forgets this class shows the others the party, never what the DM's screen came to. */
  #byHand = false;

  /** The camera is about to be set, to `to` where it was worked out. `from` is the map before, or null while it has no camera. */
  moves(by: Exclude<MovedBy, "layout">, floor: string, from: Camera | null, to: Worked | null): void {
    if (by === "app") {
      if (from) this.#leaves({ floor, camera: from });
      return;
    }
    // The fit a map has on the floor the app took it to is not the DM's own view.
    if (by === "fits" && (!this.#byHand || (this.#left && this.#left.floor !== floor))) return;
    this.#left = null;
    this.#out = to && by !== "opens" && !sameCamera(to.cam, to.out) ? to.out : null;
    if (by !== "fits") this.#byHand = by === "hand";
  }

  /** What the others have while this map stands at `camera`. `first` is a first view by what every player knows, since this screen's can stand by more until a hand moves it: a creature the DM hid, its window, raised ground. */
  theirs(camera: Camera, first: () => Camera): Camera {
    return this.#byHand ? this.goes(camera) : first();
  }

  /**
   * A hand is about to take the map to `cam`. The others' map gets the same
   * middle, as the camera stands. No height is read for it: that of a hill
   * under the fog would show as a skip once the middle comes to its edge. It
   * zooms by the same factor from the zoom it had, as far out as the ground
   * every player knows lets a hand go (`least`). So no zoom of theirs tells
   * of what this screen alone was fitted to, and it goes on where the DM's
   * own is at its end. `keep` holds that middle on the scene (lib/camera.ts
   * keepInView), since this map can stand past the edge, as after a turn of
   * the view over such a hill. Says whether either map moves.
   */
  grips({ floor, live, clear }: Place, cam: Camera, { others, factor }: Grip, least: number, keep: (c: Camera, was: Camera, clear: Insets) => Camera): boolean {
    const was = this.theirs(live.camera, () => others);
    const scale = clampScale(others.scale * factor, Math.min(least, others.scale));
    if (heldCamera(cam, live.camera) && scale === was.scale) return false;
    const within = clear(true);
    const middle = clearMiddle(live.viewport, within);
    this.moves("hand", floor, live.camera, { cam, out: keep(scale === cam.scale ? cam : cameraAt(middle, screenToView(cam, middle), scale), was, within) });
    return true;
  }

  /**
   * The view shown turns to `view`, on a map that `was` so before, and the
   * DM's own view turns with it around its middle on flat ground. Once, here:
   * worked out at each read, it would go somewhere else with every panel
   * that opens over the map. A turn that works the map's fit out again
   * (`refit`) takes only a view kept from before along.
   */
  turns(was: Place, view: View, refit: boolean): void {
    if (!refit) this.#leaves({ floor: was.floor, camera: was.live.camera });
    if (this.#left) this.#left = { ...this.#left, camera: inView({ ...was.live, camera: this.#left.camera }, was.clear(false), view).camera };
  }

  /** The layout is about to shift the map, and the DM's own view keeps its middle in the new size too. */
  shifts(dx: number, dy: number): void {
    const shifted = (c: Camera) => ({ ...c, x: c.x + dx, y: c.y + dy });
    if (this.#left) this.#left = { ...this.#left, camera: shifted(this.#left.camera) };
    if (this.#out) this.#out = shifted(this.#out);
  }

  /**
   * The page shows another floor of its scene, which keeps the map's
   * squares, so the DM's own view can come along as it is. It does on a
   * switch of theirs, with a creature every player knows as the party's
   * (`openly`), whom the other screens would lose, and where the floor it
   * was on is gone, which the store tells of as no switch at all.
   */
  toFloor(floor: string, from: Spot, by: FloorSwitch | null, openly: (tokenId: string) => boolean): void {
    const left = this.#left;
    const along = by ? !by.byItself || (by.tokenId !== null && openly(by.tokenId)) : left?.floor === from.floor;
    if (!along && by) this.#leaves(from);
    if (along && left) this.#left = { ...left, floor };
  }

  /** The camera that goes out while this screen has `screen`. */
  goes(screen: Camera): Camera {
    return this.#left?.camera ?? this.#out ?? screen;
  }

  /** What stands for the DM's own view while the map shows `now`: `now` itself where nothing but the DM has moved it. */
  read(now: Place): Standing {
    return {
      floor: this.#left?.floor ?? now.floor,
      live: { ...now.live, camera: this.goes(now.live.camera) },
      // A token's window can be what the app moved the map for, and is no part of the DM's own view then.
      clear: () => now.clear(!this.#left),
      unmoved: !this.#byHand,
    };
  }

  #leaves(from: Spot): void {
    this.#left ??= { ...from, camera: this.goes(from.camera) };
  }
}
