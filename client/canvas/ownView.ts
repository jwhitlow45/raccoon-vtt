import { cameraAt, cameraForView, heldCamera, sameCamera, screenToView, viewToScreen, type Camera, type Insets, type Point } from "../lib/camera.ts";
import type { Grip } from "../lib/gestures.ts";
import { groundAtMiddle, toView, toWorld, type Live, type View, type ViewPoint } from "../lib/view.ts";
import { focusFromStage } from "../features/dm/camera.ts";
import type { CanvasPlace, KeptFit, Spot as Ground } from "../lib/place.ts";
import type { FloorAim, RoomView } from "../state/types.ts";
import { clearMiddle } from "./clearMap.ts";

/**
 * This screen's map on a floor. `clear` is what the bars and everything over
 * it leave of it, a token's window counted or not. `zooms` is what a hand's
 * factor takes the others to from a zoom of theirs on this floor: as far out
 * as the ground every player knows lets it go.
 */
export type Place = { floor: string; live: Live; clear(window: boolean): Insets; zooms(zoom: number, factor: number): number };

/**
 * The DM's own view of a floor, or of none of this scene's (null), the point
 * on flat ground in the middle of it, whether no hand has moved it since the
 * scene opened, and whether it is all of the floor. `zoom` is what goes out
 * in place of a first view's zoom, where a hand has asked for another that no
 * place has gone out at yet. `live` has it. `stood`, by which a sender tells
 * a move, has it only where the others have a place to zoom at (grips).
 * `again` counts the hands and presses that shared the map after Look here had
 * sent the others elsewhere, since one can leave all of the rest as it was, as
 * a second Fit the map does.
 */
export type Standing = { floor: string | null; live: Live; stood: Camera; middle(): Point; unmoved: boolean; whole: boolean; zoom(first: number): number; again: number };

/**
 * A camera this app works out, for a fit, a saved view or a token to show:
 * `cam` on the ground as this screen draws it, and `out` on the ground every
 * player knows, for what goes out of a DM's map. In Isometric the ground's
 * height moves a camera, and the DM's holds what lies under the fog.
 * `whole` says that it shows all of the floor, and `first` is a scene's first
 * view, with the tokens it centers where it does (canvas/firstView.ts).
 */
export type Worked = { cam: Camera; out: Camera; whole?: boolean; first?: { bodies?: readonly unknown[] } };

/**
 * What moves the map for the screens that follow a DM as well. Every other
 * move stays on this screen: this app shows the viewer something, or, with
 * nothing said of it, keeps the map clear of what opens over it or turns the
 * view around what stands there. Any of those can tell of what only the DM
 * knows.
 *
 * - "opens": another scene, on a view this app works out for it.
 * - "hand": the viewer's own pan or zoom, a press on what every player sees,
 *   or another scene on a view saved or picked for it.
 * - "fits": nobody. The fit the map stands on is worked out again, for a new
 *   size, other bars or another view.
 * - "layout": nobody. The map keeps its middle in a new size.
 * - "shows": nobody. This app shows the viewer something elsewhere, where a
 *   move that says nothing keeps what they had in view.
 */
export type MovedBy = "opens" | "hand" | "fits" | "layout" | "shows";

/** A switch of floor as the store tells of it. */
export type FloorSwitch = Omit<NonNullable<RoomView["floorShift"]>, "n">;

/** Whether the screens that follow a DM come along to what a press shows (state/types.ts FloorAim): to a scene or a floor itself, and to creatures every player sees (`seen`), all of them. */
export function forAll(to: FloorAim | undefined, seen: (tokenId: string) => boolean): boolean {
  return to === "floor" || (to !== undefined && to.length > 0 && to.every(seen));
}

/** What a camera shows, by its middle on flat ground, in another view. */
export function inView(live: Live, clear: Insets, view: View): Live {
  const at = focusFromStage(live, clear);
  return { view, viewport: live.viewport, camera: cameraForView(live.viewport, toView(view, at), at.zoom, clear) };
}

/** Whether a camera is a scene's first view that centers no token, so that its middle tells of none. */
const centersNobody = (to: Worked | Camera): to is Worked => "cam" in to && to.first !== undefined && !to.first.bodies;

/** Holds a camera on the scene, which stood at `was`, in the part of the map that `clear` leaves (lib/camera.ts keepInView). */
export type Keep = (c: Camera, was: Camera, clear: Insets) => Camera;

/** A camera on a floor, in the view shown. */
type Spot = { floor: string; camera: Camera };

/**
 * The hand that last zoomed the map, known by the camera of the others' that
 * it took hold of (lib/gestures.ts Grip `others`). Its factor counts from
 * there, also once a turn has taken the DM to another floor under it, and the
 * others may have zoomed by a part of it before. `counted` is how far they
 * had come from that camera as what waits for them was last `by`.
 */
type Hand = { others: Camera; by: number; counted: number };

/** How far what waits for the others is followed, either way: well past the 100 times between the ends of a zoom. Two fingers on one point ask for 0 times, from which no later factor leads back. */
const MOST_ZOOM = 1e6;

/** The DM's own view, and what this screen's camera was as the app took the map from it, null once the view has turned since and for a map that has stood where it opened. The view is on no floor while the DM's own is still in the scene they came from. `shown` says that the app has since shown the DM something elsewhere. */
type Left = Omit<Spot, "floor"> & { floor: string | null; screen: Camera | null; shown: boolean };

/**
 * How far switches of the view have taken the middle of this map, `by` in
 * squares of flat ground, which the others' has not gone along with. `first`
 * is what the first drag since took hold of (lib/gestures.ts Grip `others`),
 * or null before one.
 */
type Apart = { by: Point; first: Camera | null };

/**
 * Where the DM last put their map, kept while it stands somewhere this app
 * took it by itself. Such a move is for the DM's screen alone, and the
 * players' maps and the table display stay with what the DM last did. Their
 * next own pan or press goes out from where the map stands then, or takes
 * the others there by and by after a switch of the view (turns), and a zoom
 * before that is no word on where to look (grips).
 */
export class OwnView {
  #left: Left | null = null;
  /** What goes out in place of this screen's camera, where a worked-out one stands otherwise on the ground every player knows. */
  #out: Camera | null = null;
  /** Whether a hand has moved the map since the scene opened. Only a hand's move says so, so a way to move it that forgets this class shows the others the party, never what the DM's screen came to. */
  #byHand = false;
  /** The middle that last went out, where the others are, or null for one the DM has moved since and where they have none of this page's: all of the floor, or nothing. The first view of a map nobody has moved stops short of it near the map's edge and goes on from it as the party walks. The bars and windows over a map the DM has moved change what is its middle, though neither map moves. */
  #spot: Point | null = null;
  /** The zoom that `#spot` went out at. */
  #spotZoom = 0;
  /** Whether what the DM last did was to fit the whole map. Each of the others then does its own Fit the map, since a phone at the zoom of a DM's screen shows a part of it. */
  #whole = false;
  /** The zoom that a hand has come to for the others while they had no place to zoom at. The next one goes out at it. */
  #zoom: number | null = null;
  /** How many times closer hands have zoomed since on a floor or in a scene the DM was taken to alone, 1 for not at all. What it comes to is worked out where the next place goes out, since how far a hand can zoom up there, and from what, tells of a floor's size and ground that can be the DM's alone. */
  #by = 1;
  /** How much of `#by` a camera handed out since has already, so that one handed back in, as a hand's `others` or a first view, does not get it twice. */
  #had = new WeakMap<Camera, number>();
  #hand: Hand | null = null;
  /** The spot and the zoom Look here sent the others to, until anything of this map goes out. */
  #told: { floor: string; at: Point; zoom: number } | null = null;
  /** How far the others are from the DM's own middle since the view was switched (turns), or null where nothing keeps them from it. */
  #apart: Apart | null = null;
  /** A map that still stands as its scene opened, centered on no token, with no more than zooms of the DM's own since and nothing gone out of it, or null. Its middle tells of nothing where ground every player knows alone put it there (`known`). */
  #opened: { known: boolean } | null = null;
  /** Where a map nobody has moved last went out at on a floor, to whichever screens: the ground in its middle and its zoom, as the page of after a reload has it (keeps). */
  #went: (Ground & { floor: string }) | null = null;
  #again = 0;

  /**
   * The camera is about to be set to `to`, by something that moves the
   * others too or, where `by` is left out, on this screen alone. `from` is
   * the map before, or null while it has no camera. `alone` is another scene
   * opened for the DM only, as for a trap that went off there: the others
   * stay in no part of it until the DM moves the map or picks a floor.
   */
  moves(by: Exclude<MovedBy, "layout"> | undefined, floor: string, from: Camera | null, to: Worked | Camera, alone = false): void {
    this.#opened = ((by === "opens" && !alone) || (by === "fits" && this.#opened)) && centersNobody(to) ? { known: sameCamera(to.cam, to.out) } : null;
    if (by === undefined || by === "shows") {
      if (from) this.#leaves({ floor, camera: from });
      if (by && this.#left) this.#left = { ...this.#left, shown: true };
      this.#returns(floor, "cam" in to ? to.cam : to);
      return;
    }
    this.#apart = null;
    // The fit a map has on the floor the app took it to is not the DM's own view.
    if (by === "fits" && (!this.#byHand || (this.#left && this.#left.floor !== floor))) return;
    this.#left = this.#zoom = null;
    this.#counted(("cam" in to ? to.out : to).scale);
    this.#out = "cam" in to && by !== "opens" && !sameCamera(to.cam, to.out) ? to.out : null;
    if (by === "fits") return;
    if (this.#told) this.#again++;
    this.#spot = this.#told = this.#went = null;
    this.#byHand = by === "hand";
    this.#whole = this.#byHand && "cam" in to && to.whole === true;
    if (alone) this.#left = { floor: null, camera: this.goes("cam" in to ? to.cam : to), screen: null, shown: false };
  }

  /** Every screen that follows this map has been sent a place, or all of the floor. */
  sends({ at, whole, live }: { at: Point; whole: boolean; live: Pick<Live, "camera"> }): void {
    [this.#spot, this.#spotZoom] = [whole ? null : at, live.camera.scale];
    this.#told = null;
    this.#opened = null;
    if (this.#by === 1 || whole) return;
    if (this.#byHand && this.#left) [this.#left, this.#zoom] = [{ ...this.#left, camera: live.camera }, null];
    else this.#zoom = live.camera.scale;
    this.#counted(live.camera.scale);
  }

  /** The others have nothing of this page's: some have just come to follow it, or none do any more. A table display that goes on following it has what it had (`display`). */
  forgets(display = false): void {
    this.#spot = this.#told = null;
    if (!display) this.#went = null;
  }

  /** Something of this map has gone out of a floor, to the table display alone or to every screen that follows. */
  went(floor: string, { live, whole }: { live: Live; whole: boolean }): void {
    this.#went = whole ? null : { floor, ...groundAtMiddle(live), zoom: live.camera.scale };
  }

  /** Look here has sent every screen that follows this map to a spot of the floor shown. This map stays as it is, and is theirs again as the DM next shares it. */
  looks(floor: string, at: Point, zoom: number): void {
    this.#told = { floor, at, zoom };
    this.#opened = null;
  }

  /** What the others have of this map as it stands, at the zoom they are to have, or the spot of Look here where a zoom is to leave them there (grips). `first` is a first view by what every player knows, since this screen's can stand by more until a hand moves it: a creature the DM hid, its window, raised ground. */
  theirs(now: Place, first: () => Camera): Camera {
    const { floor, live, clear } = now;
    const told = this.#told;
    if (told?.floor === floor && (this.#left || !this.#byHand)) return cameraAt(clearMiddle(live.viewport, clear(false)), toView(live.view, told.at), told.zoom);
    // On a floor the app went to alone, a map nobody has moved still shows the others what was sent of theirs.
    const stay = !this.#byHand && this.#left && this.#left.floor !== floor;
    return this.#zoomed(now, this.#byHand ? this.goes(live.camera) : (stay ? this.#sent(now) : null) ?? first());
  }

  /**
   * A hand is about to take the map to `cam`. The others' map gets the same
   * middle, as the camera stands. No height is read for it: that of a hill
   * under the fog would show as a skip once the middle comes to its edge. It
   * zooms by the same factor from the zoom it had, as far out as the ground
   * every player knows lets a hand go (Place `zooms`). So no zoom of theirs
   * tells of what this screen alone was fitted to, and it goes on where the
   * DM's own is at its end. `keep` holds that middle on the scene (lib/camera.ts
   * keepInView), since this map can stand past the edge, as after a turn of
   * the view over such a hill. Says whether either map moves.
   *
   * After this app has taken this map somewhere without the others, a zoom
   * is no word on where to look. They zoom by its factor where they are, so
   * that nothing tells them what the DM was shown, a creature or a trap,
   * until the DM drags the map, fits it or brings everyone here. The view a
   * scene opens on is such a place too: the others are sent one of their own.
   * Where they have all of the floor, or nothing of this page's, as after a
   * reload, there is no place to zoom at. The DM's own map then zooms alone,
   * and the next place they get goes out at the zoom that comes to. On a
   * floor or in a scene the DM was taken to alone only the factor counts, for
   * that next place too (`#by`). The spot of Look here is a place like any
   * other, on whichever floor it was.
   *
   * With nobody of the party in the scene (`nobody`) nothing goes out as it
   * opens, and a DM who zooms in on an empty map would leave the others on
   * the whole of it for good. So a zoom there is the DM's own move like a
   * drag, while the map stands where the scene opened centered on no token
   * (`#opened`), whose middle nobody can read anything from. One from before
   * the map goes to anybody waits, and is the DM's own at the next zoom or
   * as the map goes out (shares), if nobody of the party has come by then.
   *
   * After a switch of the view the others come to the DM's middle by and by
   * (turns).
   */
  grips(now: Place, cam: Camera, { others, factor, drags }: Grip, keep: Keep, nobody: () => boolean = () => false): boolean {
    const { floor, live, clear } = now;
    if (this.#hand?.others !== others) this.#hand = { others, by: this.#had.get(others) ?? 1, counted: 1 };
    const hand = this.#hand;
    const was = this.theirs(now, () => others);
    const scale = now.zooms(others.scale, factor);
    const still = heldCamera(cam, live.camera);
    const free = this.#opened?.known === true && scale !== was.scale && nobody();
    const left = free ? null : (this.#left ?? (this.#byHand ? null : { floor, camera: live.camera, screen: null, shown: false }));
    if (left && !drags) {
      const told = this.#told?.floor === floor ? this.#told : null;
      if (left.floor !== floor && !told) {
        const by = Math.min(MOST_ZOOM, Math.max(1 / MOST_ZOOM, (hand.by * factor) / hand.counted));
        if (Math.abs(by / this.#by - 1) < 1e-9) return !still;
        const sent = this.#byHand ? null : this.#sent(now);
        if (sent) [this.#left, this.#byHand] = [{ ...left, camera: sent }, true];
        this.#by = by;
        return true;
      }
      if (scale === was.scale) return !still;
      this.#counted(scale);
      if (told) this.#spot = told.at;
      if (!this.#spot) {
        [this.#left, this.#zoom] = [left, scale];
        return !still;
      }
      const within = clear(false);
      const { at, stand } = this.#stand({ ...live, camera: was }, within);
      this.#left = { ...left, floor, camera: keep(cameraAt(at, stand, scale), was, within) };
      [this.#byHand, this.#whole] = [true, false];
      this.#zoom = this.#told = null;
      return true;
    }
    // The slip of a tap is no word to leave the whole map, nor a zoom out past the end of the others' own.
    if (this.#whole && scale === was.scale && !drags) {
      if (!still) this.#out = this.goes(live.camera);
      return !still;
    }
    // A drag that this map has no room for, at the scene's edge, still says where to look.
    if (still && scale === was.scale && !drags) return false;
    const within = clear(true);
    const middle = clearMiddle(live.viewport, within);
    const apart = this.#closer(now, cam, others, drags);
    const at = screenToView(cam, middle);
    const own = toWorld(live.view, at);
    const stand = apart ? toView(live.view, { x: own.x - apart.by.x, y: own.y - apart.by.y }) : at;
    const out = keep(!apart && scale === cam.scale ? cam : cameraAt(middle, stand, scale), was, within);
    // Where the others stand there already, they still come along again from here on, and where Look here has had them since, they come back.
    if (still && heldCamera(out, was) && !(drags && this.#left) && !this.#told) return false;
    this.moves("hand", floor, live.camera, { cam, out });
    this.#apart = apart;
    return true;
  }

  /**
   * Everyone is brought to what this map shows, by a press of the DM's, and
   * gets the camera returned, or all of the floor where that is what the DM
   * fitted here. Its middle is the DM's own, and its zoom the one the others
   * have (`first` as for `theirs`), since the DM's own can go by ground or a
   * creature that only the DM knows of.
   */
  brings(now: Place, first: () => Camera): { camera: Camera; whole: boolean } {
    const whole = this.#whole && !this.#left;
    const camera = this.#owns(now, first, whole, (c) => c);
    this.sends({ at: groundAtMiddle({ ...now.live, camera }, now.clear(true)), whole, live: { camera } });
    return { camera, whole };
  }

  /** This map is about to go out. With nobody of the party in the scene what the DM zoomed to before anything could is their own move from here on, as a zoom now would be (`keep` and `nobody` as in grips, `first` as for `theirs`). */
  shares(now: Place, first: () => Camera, keep: Keep, nobody: () => boolean): void {
    if (this.#opened?.known && this.#left && nobody()) this.#owns(now, first, false, keep);
  }

  /** The map as it stands becomes the DM's own move, at the zoom the others have. */
  #owns(now: Place, first: () => Camera, whole: boolean, keep: Keep): Camera {
    const { floor, live, clear } = now;
    const cam = live.camera;
    const was = this.theirs(now, first);
    const within = clear(true);
    const middle = clearMiddle(live.viewport, within);
    const out = keep(was.scale === cam.scale ? cam : cameraAt(middle, screenToView(cam, middle), was.scale), was, within);
    this.moves("hand", floor, cam, { cam, out, whole });
    return out;
  }

  /**
   * The view shown turns to `view`, on a map that `was` so before, and the
   * DM's own view turns with it around its middle on flat ground. Once, here:
   * worked out at each read, it would go somewhere else with every panel
   * that opens over the map. A turn that works the map's fit out again
   * (`refit`) takes only a view kept from before along.
   *
   * `to` is the camera that keeps on this screen what the DM had there, or
   * left out for a fit worked out anew. That turns around ground or a token
   * as they are drawn, so its middle is on other squares of flat ground than
   * before by as much as those stand out of it. Taken to it at once, the
   * others would jump by a height that only the DM may know. So the first
   * drag moves them by the squares the hand itself went, and every later one
   * by at most as many again, until they are at the DM's middle. Any other
   * move that they come along to takes them there.
   */
  turns(was: Place, view: View, refit: boolean, to?: Camera): void {
    if (to) {
      const had = this.#left?.shown ? null : this.#apart;
      const clear = was.clear(true);
      const [from, now] = [groundAtMiddle(was.live, clear), groundAtMiddle({ ...was.live, view, camera: to }, clear)];
      const by = { x: now.x - from.x + (had?.by.x ?? 0), y: now.y - from.y + (had?.by.y ?? 0) };
      this.#apart = Math.hypot(by.x, by.y) < 1e-6 ? null : { by, first: null };
      if (this.#apart) this.#opened = null;
    }
    if (!refit) this.#leaves({ floor: was.floor, camera: was.live.camera });
    if (!this.#left) return;
    const live = { ...was.live, camera: this.#left.camera };
    const { at, stand } = this.#stand(live, was.clear(false));
    const camera = cameraAt(at, toView(view, toWorld(live.view, stand)), live.camera.scale);
    this.#left = { ...this.#left, camera, screen: null, shown: false };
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
   * switch of theirs that says it is for the floor (`to`), or for creatures
   * every player sees (`seen`). It does on one this app makes after a creature
   * every player knows as the party's (`openly`), whom the other screens
   * would lose, and where the floor it was on is gone and the map falls back
   * to the main floor, which the store tells of as no switch at all.
   */
  toFloor(floor: string, from: Spot, by: FloorSwitch | null, { openly, seen }: { openly(tokenId: string): boolean; seen(tokenId: string): boolean }): void {
    const left = this.#left;
    const along = !by ? left?.floor === from.floor : by.byItself ? by.tokenId !== null && openly(by.tokenId) : forAll(by.to, seen);
    if (!along && by) this.#leaves(from);
    if (along && left) this.#left = { ...left, floor };
    this.#returns(floor, from.camera);
  }

  /**
   * Where this map is, for the page that this tab opens after a reload
   * (lib/place.ts). `on` is the fit it stands on, if on any: the floor's
   * first view, or one that a press asked for, and whether the map is lent
   * from it. Where the next page works that fit out again, it goes along as
   * it was (`fit`). A player's is worked out for the floor it opens on, from
   * what they know there.
   *
   * The hand's place is the one the others have of it, so the page that
   * comes back sends them that again, and what the app has shown this
   * screen alone since comes back on this screen alone. On a floor the app
   * took the DM to there is only the latter, whatever fit it stands on, as
   * that floor's own first view need not show what they were taken there for.
   *
   * While a turn of the view keeps the others off the DM's middle (turns),
   * this screen's own place is left out. The next page would know nothing of
   * how far off they are, and its first drag would take them to that middle,
   * by the height of ground or a creature that only the DM knows of.
   *
   * A first view that went out at a zoom of the DM's from before it is the
   * hand's from here on, as the next zoom would make it (grips), or the
   * others would have the first view's own zoom again.
   */
  keeps(now: Place, on: { first: boolean; lent: boolean; fit: Omit<KeptFit, "lent"> } | null, dm: boolean): CanvasPlace {
    const { floor, live } = now;
    const was = this.read(now);
    const alone = dm && was.floor !== floor;
    const hand = !was.unmoved && was.floor === floor;
    const aside = dm && this.#apart !== null && !this.#left?.shown;
    // A player's Fit the map is of what they know, which is not all of the floor.
    const whole = dm ? hand && was.whole : on !== null && !on.first;
    const again = on !== null && !alone && (on.first || whole);
    const stands = again || (hand && !whole && heldCamera(live.camera, was.live.camera));
    const screen = aside || stands ? null : live.camera;
    const spot = (camera: Camera) => ({ ...groundAtMiddle({ ...live, camera }), zoom: camera.scale });
    const went = dm && !alone && this.#zoom !== null && this.#went?.floor === floor ? { x: this.#went.x, y: this.#went.y, zoom: this.#went.zoom } : null;
    return {
      floor, alone, own: whole ? "fit" : hand ? spot(was.live.camera) : went, screen: screen && spot(screen),
      ...(again ? { fit: { ...on.fit, rect: dm ? on.fit.rect : null, lent: on.lent && !aside ? spot(live.camera) : null } } : {}),
    };
  }

  /** The camera that goes out while this screen has `screen`. */
  goes(screen: Camera): Camera {
    return this.#left?.camera ?? this.#out ?? screen;
  }

  /** What stands for the DM's own view while the map shows `now`: `now` itself where nothing but the DM has moved it. */
  read(now: Place): Standing {
    const goes = this.goes(now.live.camera);
    const live = { ...now.live, camera: this.#zoomed(now, goes) };
    return {
      floor: this.#left ? this.#left.floor : now.floor,
      live,
      stood: this.#by !== 1 && this.#spot ? live.camera : goes,
      middle: () => (this.#left && this.#spot) || groundAtMiddle(live, now.clear(!this.#left)),
      unmoved: !this.#byHand,
      whole: this.#whole,
      zoom: (first) => now.zooms(this.#zoom ?? first, this.#by),
      again: this.#again,
    };
  }

  /** What was sent of a map nobody has moved, on this screen now, or null where nothing was. */
  #sent({ live, clear }: Place): Camera | null {
    return this.#spot && cameraAt(clearMiddle(live.viewport, clear(false)), toView(live.view, this.#spot), this.#spotZoom);
  }

  /** A camera of the others' at the zoom that waits for them, around its own middle. */
  #zoomed({ live, clear, zooms }: Place, camera: Camera): Camera {
    const by = this.#zoom === null ? this.#by / (this.#had.get(camera) ?? 1) : this.#by;
    if (by === 1 && (this.#zoom === null || this.#zoom === camera.scale)) return camera;
    const middle = clearMiddle(live.viewport, clear(false));
    const next = cameraAt(middle, screenToView(camera, middle), zooms(this.#zoom ?? camera.scale, by));
    this.#had.set(next, this.#by);
    return next;
  }

  /**
   * Where the others stand on the DM's own view while the app has the map
   * elsewhere: at the middle that last went out, wherever that is on this
   * screen now, else in the middle of what the bars leave. A token's window
   * can be what the app moved the map for, and is no part of the DM's own
   * view then.
   */
  #stand(live: Live, clear: Insets): { at: Point; stand: ViewPoint } {
    const middle = clearMiddle(live.viewport, clear);
    if (!this.#spot) return { at: middle, stand: screenToView(live.camera, middle) };
    const stand = toView(live.view, this.#spot);
    return { at: this.#byHand ? viewToScreen(live.camera, stand) : middle, stand };
  }

  /** What still keeps the others from the DM's middle once a hand has taken this map to `cam`: less by as many squares as a drag went, and nothing where the DM drags on from what the app showed them. */
  #closer({ live, clear }: Place, cam: Camera, others: Camera, drags: boolean): Apart | null {
    const apart = this.#left?.shown ? null : this.#apart;
    if (!apart || !drags) return apart;
    if (!apart.first || apart.first === others) return { ...apart, first: others };
    const [from, to] = [live.camera, cam].map((camera) => groundAtMiddle({ ...live, camera }, clear(true))) as [Point, Point];
    const left = 1 - Math.hypot(to.x - from.x, to.y - from.y) / Math.hypot(apart.by.x, apart.by.y);
    return left > 1e-6 ? { ...apart, by: { x: apart.by.x * left, y: apart.by.y * left } } : null;
  }

  /** What `#by` came to is in the others' zoom from here on, which is `scale`, or is nothing to them any more. */
  #counted(scale: number): void {
    this.#by = 1;
    if (this.#hand) this.#hand = { ...this.#hand, by: 1, counted: scale / this.#hand.others.scale };
    this.#had = new WeakMap();
  }

  #leaves(from: Spot): void {
    this.#opened = null;
    this.#left ??= { ...from, camera: this.goes(from.camera), screen: from.camera, shown: false };
  }

  /** Back where the DM left it, as after a window that shut or a turn upstairs whose creature was in sight there, the map is theirs again. Not after a zoom that this map had no room for there, since the size of that room is the DM's to know. */
  #returns(floor: string, screen: Camera): void {
    const left = this.#left;
    if (Math.abs(this.#by - 1) > 1e-9) return;
    if (left?.floor === floor && left.screen && sameCamera(left.screen, screen) && sameCamera(left.camera, this.#out ?? screen)) {
      this.#left = this.#zoom = null;
      this.#counted(screen.scale);
    }
  }
}
