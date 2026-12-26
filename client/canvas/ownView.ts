import { cameraAt, cameraForView, clampScale, heldCamera, sameCamera, screenToView, type Camera, type Insets, type Point } from "../lib/camera.ts";
import type { Grip } from "../lib/gestures.ts";
import { toView, type Live, type View } from "../lib/view.ts";
import { focusFromStage } from "../features/dm/camera.ts";
import { clearMiddle } from "./clearMap.ts";

/** This screen's map on a floor. `clear` is what the bars and everything over it leave of it, a token's window counted or not. */
export type Place = { floor: string; live: Live; clear(window: boolean): Insets };

/** The DM's own view of a floor, whether no hand has moved it since the scene opened, and whether it is all of the floor. */
export type Standing = { floor: string; live: Live; clear(): Insets; unmoved: boolean; whole: boolean };

/**
 * A camera this app works out, for a fit, a saved view or a token to show:
 * `cam` on the ground as this screen draws it, and `out` on the ground every
 * player knows, for what goes out of a DM's map. In Isometric the ground's
 * height moves a camera, and the DM's holds what lies under the fog.
 * `whole` says that it shows all of the floor.
 */
export type Worked = { cam: Camera; out: Camera; whole?: boolean };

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
 *   opens over it, or to turn the view around what stands there: what a pane
 *   edits, a selected token, raised ground.
 * - "turn": this app too, to whoever acts.
 * - "layout": nobody. The map keeps its middle in a new size.
 */
export type MovedBy = "opens" | "hand" | "fits" | "app" | "turn" | "layout";

/** A switch of floor as the store tells of it (state/types.ts floorShift). */
export type FloorSwitch = { tokenId: string | null; byItself: boolean };

/** What a camera shows, by its middle on flat ground, in another view. */
export function inView(live: Live, clear: Insets, view: View): Live {
  const at = focusFromStage(live, clear);
  return { view, viewport: live.viewport, camera: cameraForView(live.viewport, toView(view, at), at.zoom, clear) };
}

/** A camera on a floor, in the view shown. */
type Spot = { floor: string; camera: Camera };

/** The DM's own view, and what this screen's camera was as the app took the map from it, null once the view has turned since. */
type Left = Spot & { screen: Camera | null };

/**
 * Where the DM last put their map, kept while it stands somewhere this app
 * took it by itself. Such a move is for the DM's screen alone, and the
 * players' maps and the table display stay with what the DM last did. Their
 * next own pan, zoom or press goes out from where the map stands then, but
 * for a zoom after a turn (grips).
 */
export class OwnView {
  #left: Left | null = null;
  /** Whether a turn is among what took the map from `#left`. The place it stands at can tell of a creature the players know nothing of. */
  #turned = false;
  /** What goes out in place of this screen's camera, where a worked-out one stands otherwise on the ground every player knows. */
  #out: Camera | null = null;
  /** Whether a hand has moved the map since the scene opened. Only a hand's move says so, so a way to move it that forgets this class shows the others the party, never what the DM's screen came to. */
  #byHand = false;
  /** The middle that went out of a map nobody has moved, which its first view stops short of near the map's edge and goes on from as the party walks. */
  #spot: Point | null = null;
  /** Whether what the DM last did was to fit the whole map. Each of the others then fits it to its own screen, since a phone at the zoom of a DM's screen shows a part of it. */
  #whole = false;

  /** The camera is about to be set, to `to` where it was worked out. `from` is the map before, or null while it has no camera. */
  moves(by: Exclude<MovedBy, "layout">, floor: string, from: Camera | null, to: Worked | null): void {
    if (by === "app" || by === "turn") {
      if (from) this.#leaves({ floor, camera: from }, by === "turn");
      return;
    }
    // The fit a map has on the floor the app took it to is not the DM's own view.
    if (by === "fits" && (!this.#byHand || (this.#left && this.#left.floor !== floor))) return;
    this.#left = null;
    this.#turned = false;
    this.#out = to && by !== "opens" && !sameCamera(to.cam, to.out) ? to.out : null;
    if (by === "fits") return;
    this.#spot = null;
    this.#byHand = by === "hand";
    this.#whole = this.#byHand && to?.whole === true;
  }

  /** A map nobody has moved has gone out with `spot` in its middle, or as all of the floor. */
  sends(spot: Point | null): void {
    this.#spot = spot;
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
   *
   * After a turn has taken this map somewhere without the others, a zoom is
   * no word on where to look. They zoom by its factor where they are, so
   * that nothing tells them where the creature stands, until the DM drags
   * the map, fits it or brings everyone here.
   */
  grips({ floor, live, clear }: Place, cam: Camera, { others, factor, drags }: Grip, least: number, keep: (c: Camera, was: Camera, clear: Insets) => Camera): boolean {
    const was = this.theirs(live.camera, () => others);
    const scale = clampScale(others.scale * factor, Math.min(least, others.scale));
    const still = heldCamera(cam, live.camera);
    if (this.#left && this.#turned && !drags) {
      // On another floor nothing goes out before the map is back on theirs.
      if (this.#left.floor !== floor || scale === was.scale) return !still;
      const within = clear(false);
      const middle = clearMiddle(live.viewport, within);
      const stand = this.#byHand || !this.#spot ? screenToView(was, middle) : toView(live.view, this.#spot);
      this.#left = { ...this.#left, camera: keep(cameraAt(middle, stand, scale), was, within) };
      [this.#byHand, this.#whole] = [true, false];
      return true;
    }
    // The slip of a tap is no word to leave the whole map, nor a zoom out past the end of the others' own.
    if (this.#whole && scale === was.scale && !drags) {
      if (!still) this.#leaves({ floor, camera: live.camera });
      return !still;
    }
    // A drag that this map has no room for, at the scene's edge, still says where to look.
    if (still && scale === was.scale && !drags) return false;
    const within = clear(true);
    const middle = clearMiddle(live.viewport, within);
    const out = keep(scale === cam.scale ? cam : cameraAt(middle, screenToView(cam, middle), scale), was, within);
    if (still && heldCamera(out, was)) return false;
    this.moves("hand", floor, live.camera, { cam, out });
    return true;
  }

  /**
   * Everyone is brought to what this map shows, by a press of the DM's, and
   * gets the camera returned, or all of the floor where that is what the DM
   * fitted here. Its middle is the DM's own, and its zoom the one the others
   * have (`first` as for `theirs`), since the DM's own can go by ground or a
   * creature that only the DM knows of.
   */
  brings({ floor, live, clear }: Place, first: () => Camera): { camera: Camera; whole: boolean } {
    const cam = live.camera;
    const whole = this.#whole && !this.#left;
    const { scale } = this.theirs(cam, first);
    const middle = clearMiddle(live.viewport, clear(true));
    const out = scale === cam.scale ? cam : cameraAt(middle, screenToView(cam, middle), scale);
    this.moves("hand", floor, cam, { cam, out, whole });
    return { camera: out, whole };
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
    if (this.#left) this.#left = { ...this.#left, camera: inView({ ...was.live, camera: this.#left.camera }, was.clear(false), view).camera, screen: null };
  }

  /** The layout is about to shift the map, and the DM's own view keeps its middle in the new size too. */
  shifts(dx: number, dy: number): void {
    const shifted = (c: Camera) => ({ ...c, x: c.x + dx, y: c.y + dy });
    if (this.#left) this.#left = { ...this.#left, camera: shifted(this.#left.camera), screen: this.#left.screen && shifted(this.#left.screen) };
    if (this.#out) this.#out = shifted(this.#out);
  }

  /**
   * The page shows another floor of its scene, which keeps the map's
   * squares, so the DM's own view can come along as it is. It does on a
   * switch of theirs, with a creature every player knows as the party's
   * (`openly`), whom the other screens would lose, and where the floor it
   * was on is gone, which the store tells of as no switch at all. One this
   * app makes without them counts as a turn's: it goes after a creature they
   * may know nothing of.
   */
  toFloor(floor: string, from: Spot, by: FloorSwitch | null, openly: (tokenId: string) => boolean): void {
    const left = this.#left;
    const along = by ? !by.byItself || (by.tokenId !== null && openly(by.tokenId)) : left?.floor === from.floor;
    if (!along && by) this.#leaves(from, true);
    if (along && left) this.#left = { ...left, floor };
    // Back where the DM left it, as after a turn upstairs whose creature was in sight there, the map is theirs again.
    const now = this.#left;
    if (now?.floor === floor && now.screen && sameCamera(now.screen, from.camera) && sameCamera(now.camera, this.#out ?? now.screen)) [this.#left, this.#turned] = [null, false];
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
      whole: this.#whole,
    };
  }

  #leaves(from: Spot, turned = false): void {
    this.#left ??= { ...from, camera: this.goes(from.camera), screen: from.camera };
    this.#turned ||= turned;
  }
}
