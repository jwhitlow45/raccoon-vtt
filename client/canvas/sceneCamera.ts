import type { Scene } from "#shared/model.ts";
import { cameraAt, cameraForView, holdStill, keepInView, rectClear, sameCamera, screenToView, type Camera, type Insets, type Rect, type Size } from "../lib/camera.ts";
import { toView, toWorld, viewBox, type View, type ViewBox } from "../lib/view.ts";
import { grownBy, tokenRect } from "../features/find/findToken.ts";
import { groundMapOf, heldPoint, ringShows, tokenBase, type BoardPick } from "./boardPick.ts";
import { clearMap, clearMiddle, type Cover } from "./clearMap.ts";
import type { Counted } from "./covers.ts";
import type { Worked } from "./ownView.ts";
import { around, firstCamera, fitCamera, focusBox, middleOf, type Body, type First, type FirstFocus } from "./firstView.ts";

type Ref<T> = { current: T };
type Selected = Parameters<typeof heldPoint>[2];

/**
 * The floors' scene a scene record belongs to (docs/design/design-v1-floors.md
 * 7.3): its main floor on a DM's copy, and on a player's, which carries no
 * main floor, the delivered floors of the scene by its name, since every
 * floor's record carries the scene's. Null on a scene of one floor.
 */
function floorGroup(scene: Partial<Pick<Scene, "name" | "floor">>): string | null {
  if (!scene.floor) return null;
  return scene.floor.of ?? `\u0000${scene.name ?? ""}`;
}

/** The floors' scene of the scene each canvas's camera stands on, by the canvas's camera-scene ref. Read only once that scene is gone. */
const cameraGroups = new WeakMap<object, string | null>();

/**
 * The camera a newly shown scene opens on: its saved view, else a fit. It is
 * already in the view being shown, so `viewSeen` moves up with it and a turn
 * in the same commit must not convert it again from the previous scene's view.
 * Written as a plain function so the commit order can be driven without React.
 *
 * A switch to another floor of the same scene keeps the camera: floors line
 * up square for square, so the view stays on the same squares
 * (docs/design/design-v1-floors.md 7.3). A moment that still settles ends
 * with it (`settle`), or the next measure would place the view anew on the
 * floor it has come to.
 */
export function openSceneCamera<Fit extends Worked>(a: {
  size: Size | null;
  scene: Pick<Scene, "id" | "defaultView"> & Partial<Pick<Scene, "name" | "floor">>;
  shown: Ref<View>;
  viewSeen: Ref<View>;
  cameraScene: Ref<string | null>;
  /** A scene as the room has it now, or nothing once it is gone. The scene the camera stands on may have gained its first other floor since it opened. */
  sceneNow(id: string): Partial<Pick<Scene, "name" | "floor">> | undefined;
  pendingCam: Ref<Camera | null>;
  fitted: Ref<Fit | null>;
  cam: Readonly<Ref<Camera | null>>;
  settle?: Ref<Settle | null>;
  /** The map keeps its camera on another floor of the scene, and so the fit it stands on (keepFitOnFloor). */
  onFloor?(): void;
  /** The ground every player knows under a point. The first pan would move a map that follows this one by any other. */
  groundKnown(at: { x: number; y: number }, zoom: number): number;
  fit(): Fit;
  /** Where a hand had this map on the page before this one, as a fit or a camera, which comes before the scene's saved view. */
  kept?: (() => { fit: Fit } | { cam: Camera }) | null;
  /** `chosen` is a view saved for the scene, or the one a hand had. */
  setCam(c: Worked, chosen: boolean): void;
}): void {
  const { size, scene } = a;
  if (!size || a.cameraScene.current === scene.id) return;
  const left = a.cameraScene.current;
  const stands = left === null ? undefined : a.sceneNow(left);
  const group = floorGroup(scene);
  const was = stands ? floorGroup(stands) : cameraGroups.get(a.cameraScene);
  cameraGroups.set(a.cameraScene, group);
  // A scene back to one floor has no group, and is the main floor that the group of the one removed goes by.
  const floorSwitch = left !== null && was === (group ?? scene.id) && a.cam.current !== null;
  a.cameraScene.current = scene.id;
  if (floorSwitch) {
    if (a.settle) a.settle.current = null;
    a.onFloor?.();
    return;
  }
  a.viewSeen.current = a.shown.current;
  a.pendingCam.current = null;
  if (a.kept) {
    const kept = a.kept();
    a.fitted.current = "fit" in kept ? kept.fit : null;
    a.setCam("fit" in kept ? kept.fit : { cam: kept.cam, out: kept.cam }, true);
    return;
  }
  const saved = scene.defaultView;
  if (!saved) {
    a.fitted.current = a.fit();
    a.setCam(a.fitted.current, false);
    return;
  }
  a.fitted.current = null;
  const cam = cameraForView(size, toView(a.shown.current, saved, a.groundKnown(saved, saved.zoom)), saved.zoom);
  a.setCam({ cam, out: cam }, true);
}

/** How much of the scene has to show between the bars, in screen px, to count: less is a sliver nobody finds. */
const SHOWS_PX = 32;

/**
 * Whether a camera shows some of the scene's ground between the bars. In
 * Isometric the scene is a diamond, and the corners of the box around it
 * hold none, so the clear map and the scene have to meet on the screen and
 * on the ground both.
 */
export function groundShows(cam: Camera, size: Size, clear: Insets, view: View, bounds: { w: number; h: number }): boolean {
  const side = (from: number, to: number) => {
    const by = Math.min(SHOWS_PX, Math.max(0, to - from) / 2);
    return [from + by, to - by] as const;
  };
  const [left, right] = side(clear.left, size.width - clear.right);
  const [top, bottom] = side(clear.top, size.height - clear.bottom);
  const corners = [[left, top], [right, top], [left, bottom], [right, bottom]].map(([x, y]) => screenToView(cam, { x: x!, y: y! }));
  const meets = (points: readonly { x: number; y: number }[], box: Rect) => {
    const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)];
    return Math.min(...xs) <= box.x + box.width && Math.max(...xs) >= box.x && Math.min(...ys) <= box.y + box.height && Math.max(...ys) >= box.y;
  };
  const scene = { x: 0, y: 0, width: bounds.w, height: bounds.h };
  return meets(corners, viewBox(view, scene)) && meets(corners.map((v) => toWorld(view, v)), scene);
}

/**
 * The camera of a spot that the page before this one kept (lib/place.ts),
 * moved onto the scene at the same zoom where none of it would show, as on a
 * scene made smaller meanwhile. It is left alone otherwise: beside a token's
 * window, or brought to a creature at the map's edge, a map can stand with
 * its own middle well off the scene.
 */
export function keptCamera(size: Size, clear: Insets, view: View, spot: { x: number; y: number; zoom: number }, bounds: { w: number; h: number }): Camera {
  const cam = cameraForView(size, toView(view, spot), spot.zoom);
  return groundShows(cam, size, clear, view, bounds) ? cam : keepInView(cam, size, bounds, clear, 64, undefined, groundMapOf(view));
}

/**
 * A turn or a view switch keeps one world point still on screen, and the zoom:
 * the selected token's ring while it shows in the clear part of the canvas,
 * else the ground a press at that part's middle meets. Each stands at its
 * drawn height in each view.
 */
export function holdViewStill<T extends NonNullable<Selected>, F extends Worked>(a: {
  shown: View;
  viewSeen: Ref<View>;
  pendingCam: Ref<Camera | null>;
  cam: Readonly<Ref<Camera | null>>;
  size: Ref<Size | null>;
  fitted: Ref<unknown>;
  insets: Insets;
  pick(view: View, camera: Camera, size: Size): BoardPick;
  selected(): T | undefined;
  stands(pick: BoardPick, selected: T): boolean;
  /**
   * A map the viewer never moved from its fit stays a fit across the switch when the held camera would cut the
   * map's corners: Isometric's diamond is wider than the same map seen from above, so a 14 x 9 map held at its
   * Top-down zoom runs past a phone's edges. Leaving Isometric for Top-down (`leaving`) refits a map still at its
   * fit whatever the held camera shows, since the Isometric zoom sits well under Top-down's fit. Null keeps the
   * held camera. A scene's first view frames itself anew (`acrossFirst`), and reads whether this is a turn inside
   * Isometric, whether the selected token showed and the view before.
   */
  refit?(before: Camera, held: Camera, leaving: boolean, now: { turn: boolean; selected: boolean; from: View }): F | null;
  /** The map as it was before the switch, and the fit that takes it, or else `held`, the camera that turns it around what stands there, a token or the ground. A fit can keep that camera too (`acrossFirst`). */
  turns(was: { camera: Camera; view: View }, to: F | Camera, held: Camera): void;
}): void {
  const before = a.viewSeen.current;
  a.viewSeen.current = a.shown;
  if (before === a.shown) return;
  const c = a.pendingCam.current ?? a.cam.current;
  const s = a.size.current;
  if (!c || !s) return;
  const was = a.pick(before, c, s);
  const now = a.pick(a.shown, c, s);
  const selected = a.selected();
  const held = heldPoint(was, now, selected, s, a.insets, (pick) => !selected || a.stands(pick, selected));
  const still = holdStill(c, toView(before, held.at, held.before), toView(a.shown, held.at, held.after));
  const refit = a.refit?.(c, still, before.kind === "isometric" && a.shown.kind === "topDown", { turn: before.kind === a.shown.kind, selected: !!selected && ringShows(was, selected, s, a.insets, a.stands(was, selected)), from: before }) ?? null;
  a.pendingCam.current = null;
  a.fitted.current = refit;
  a.turns({ camera: c, view: before }, refit ?? still, still);
}

/** A fit the layout moved the map away from for a while, to `cam`. */
export type Lent<F> = { fit: F; cam: Camera };

/**
 * The fit the map stands on, or null once the viewer or a move has taken it
 * elsewhere. A map lent from that very fit still stands on it: it only
 * keeps clear of what is open.
 */
export function fitUnder<F extends { cam: Camera }>(camera: Camera, fitted: F | null, lent: Lent<F> | null): F | null {
  if (!fitted) return null;
  return sameCamera(camera, fitted.cam) || (lent?.fit === fitted && sameCamera(camera, lent.cam)) ? fitted : null;
}

/**
 * Stage's `refit` for holdViewStill: the fit to use in the new view, or null
 * to keep the held camera. It takes over only when the camera before the
 * switch was still the fit (the viewer never moved it) and the held camera
 * would cut the fitted box's corners in the clear part of the canvas, or the
 * switch leaves Isometric for Top-down, where the held zoom is the smaller
 * Isometric fit and would leave the map small. `box` gives the fitted box in
 * the new view at a zoom, with its height lift. On a DM's map both stand on
 * the ground every player knows, or the ground under the fog would decide
 * what goes out.
 */
export function refitAcrossView<F extends Worked>(a: {
  before: Camera;
  held: Camera;
  /** The switch goes from Isometric to Top-down. */
  leaving?: boolean;
  fitted: F | null;
  size: Size | null;
  clear: Insets;
  box(scale: number): ViewBox;
  fit(): F;
}): F | null {
  if (!a.fitted || !a.size || !sameCamera(a.before, a.fitted.cam)) return null;
  if (!a.leaving && rectClear(a.held, a.box(a.held.scale), a.size, a.clear)) return null;
  return a.fit();
}

/** How a phone or a tablet is held, as the screen itself says it, or null in a browser that does not. The window's own shape would count an on-screen keyboard as a turn. */
export type Held = "portrait" | "landscape" | null;

export function screenHeld(): Held {
  const type = (globalThis as { screen?: { orientation?: { type?: string } } }).screen?.orientation?.type;
  return type?.startsWith("portrait") ? "portrait" : type?.startsWith("landscape") ? "landscape" : null;
}

/** What a fit reads as it is worked out: the canvas, the scene, the bars over it, the view shown and the board under it. */
export type Board = {
  size: Size;
  bounds: { w: number; h: number };
  bars: Insets;
  view: View;
  /** The interface size. */
  ui: number;
  held: Held;
  /** The highest drawn ground in a rectangle at a zoom, in cells, which raises the top of the box a fit frames in Isometric (docs/design/design-v1-isometric-view.md 4.2). */
  lift(rect: Rect, scale: number): number;
  /** The same of the ground every player knows, for what goes out of a DM's map (ownView.ts Worked). */
  known(rect: Rect, scale: number): number;
  /** How far the drawn ground in a rectangle reaches over the box it has at 0, in cells (boardPick.ts riseIn), or as `lift` where it is left out. */
  rise?(rect: Rect, scale: number): number;
  /** The box tokens stand in at a zoom, for a first view's focus. Their ground's where it is left out. */
  seat?(bodies: readonly Body[], scale: number): ViewBox;
};

/** A scene's first view, as its fit keeps it for the refits to come. */
export type FirstView = FirstFocus & {
  zoomed: boolean;
  /** The side of the line that the view is on as the ground every player knows has it. */
  outZoomed: boolean;
  /** The box it centered. */
  at: Rect;
  /** How the device was held when its line was last tested. */
  held: Held;
  /**
   * What the scene opened with, which each view switch starts from again.
   * `waits` says a player's found nothing to open on (canvas/firstSight.ts
   * opensOn). It shows whole until something comes, since the map's middle
   * at a readable zoom can be wholly black, and then opens on that, once.
   */
  opened: { target: Framed | null; focus: FirstFocus; waits: boolean };
};

/** A part of a scene that a fit frames. `floor` marks the rectangle of another floor that was fitted whole (keepFitOnFloor), and not a part that happens to be as large as this floor. */
export type Framed = Rect & { floor?: true };

/**
 * A fitted camera, the canvas and scene sizes it was fitted to, and what it
 * fits: a part of the scene (a player's "Fit map" under fog), or the whole
 * scene when `target` is null, which follows the scene's size. `covers` are
 * what the fit kept clear of (canvas/covers.ts), kept with it, so a panel,
 * a card or the token window that opens or closes later never moves the
 * fitted map, while the bars over the map growing still refit it. A new
 * canvas size or interface size (`zoom`) measures them anew for the refit.
 * A new scene size does not: the scene fits again where it stood, not over
 * the sheet its grid was just lined up in, which is about to close.
 *
 * `first` marks the view a scene opened on (canvas/firstView.ts), which can
 * be closer than its target. Its boxes are those it opened with, so a token
 * that moves later never moves the map.
 */
export type Fit = Worked & { size: Size; bounds: Scene["bounds"]; target: Framed | null; covers: readonly Cover[]; zoom: number; first?: FirstView };

/** What a fit frames in: the clear map (canvas/clearMap.ts), or the bars alone under a sheet that fills the screen, where nobody sees the map until it closes. */
export function fitClear(size: Size, bars: Insets, covers: readonly Cover[], ui: number): Insets {
  const clear = clearMap(size, bars, covers, ui);
  return clear === "wait" ? bars : clear;
}

const wholeOf = ({ bounds }: Pick<Board, "bounds">): Rect => ({ x: 0, y: 0, width: bounds.w, height: bounds.h });

/**
 * The fit a map stands on, as a switch to another floor keeps it: of the same
 * squares, since the camera stays and floors line up square for square
 * (openSceneCamera). A fit of the whole floor becomes one of that floor's
 * rectangle on a floor of another size, or the next change of the bars would
 * fit all of the new floor and the map would jump. Back on a floor of its own
 * size it is the whole floor again, which a fit of a part never becomes. A map
 * lent from the fit (Lent) stands on the kept one.
 */
export function keepFitOnFloor(fitted: Ref<Fit | null>, lent: Ref<Lent<Fit> | null>, bounds: Scene["bounds"]): void {
  const fit = fitted.current;
  if (!fit || (fit.bounds.w === bounds.w && fit.bounds.h === bounds.h)) return;
  const same = (target: Framed | null): Framed | null => {
    const was = target ?? { ...wholeOf(fit), floor: true };
    return was.floor && was.width === bounds.w && was.height === bounds.h ? null : was;
  };
  const { first } = fit;
  const next: Fit = { ...fit, bounds, target: same(fit.target), ...(first ? { first: { ...first, opened: { ...first.opened, target: same(first.opened.target) } } } : {}) };
  if (lent.current?.fit === fit) lent.current = { ...lent.current, fit: next };
  fitted.current = next;
}

/** The board as every player knows its ground. */
const asKnown = (board: Board): Board => ({ ...board, lift: board.known, rise: board.known });

/** The board a fit frames for this screen: raised as every player's map is, and only as much further as ground they do not know needs to show whole. */
const asFitted = (board: Board): Board => ({
  ...board,
  lift: (rect, scale) => {
    const known = board.known(rect, scale);
    const lift = board.lift(rect, scale);
    return lift > known ? Math.max(known, board.rise?.(rect, scale) ?? lift) : known;
  },
});

const boxOn = (board: Board) => (rect: Rect, scale: number) => viewBox(board.view, rect, board.lift(rect, scale));

/**
 * A fit. On a DM's map its middle is that of the box over the ground every
 * player knows, and ground only the DM knows makes the map smaller around
 * it. A hand takes the others to the middle of the DM's own map
 * (canvas/ownView.ts), so one framed around such ground would move them by
 * its height with the first pan.
 */
export function fitScene(board: Board, target: Framed | null = null, covers: readonly Cover[] = []): Fit {
  const clear = fitClear(board.size, board.bars, covers, board.ui);
  const on = (box: (rect: Rect, scale: number) => ViewBox) => fitCamera(board.size, clear, (scale) => box(target ?? wholeOf(board), scale));
  const own = boxOn(asFitted(board));
  const out = on(boxOn(asKnown(board)));
  const at = clearMiddle(board.size, clear);
  const middle = screenToView(out, at);
  const { scale } = on((rect, zoom) => evenAround(own(rect, zoom), middle.y));
  const cam = scale === out.scale || sameCamera(on(own), out) ? out : cameraAt(at, middle, scale);
  return { cam, out, whole: target === null, size: board.size, bounds: board.bounds, target, covers, zoom: board.ui };
}

/**
 * A DM's Fit the map that the page before had carried to this floor: around
 * the squares it was pressed on, and all of the floor for the others, as the
 * press was. Null where none of this floor would show there.
 */
export function fitCarried(board: Board, target: Framed | null, covers: readonly Cover[]): Fit | null {
  const fit = fitScene(board, target, covers);
  return groundShows(fit.cam, board.size, board.bars, board.view, board.bounds) ? { ...fit, whole: true } : null;
}

/** A box grown up or down until `y` is halfway. */
function evenAround(box: ViewBox, y: number): ViewBox {
  const half = Math.max(y - box.y, box.y + box.height - y);
  return { ...box, y: y - half, height: 2 * half };
}

type Asked = { target: Framed | null; first: First & Partial<Pick<FirstView, "outZoomed">>; opened: FirstView["opened"]; held: Held };

function fitFirst(board: Board, { target, first: asked, opened, held }: Asked, covers: readonly Cover[]): Fit {
  const whole = wholeOf(board);
  const { outZoomed, ...first } = opened.waits ? { ...asked, zoomed: false, outZoomed: false } : asked;
  const on = (ground: Board, focus: First) =>
    firstCamera({
      viewport: board.size, clear: fitClear(board.size, board.bars, covers, board.ui),
      box: boxOn(ground), ...(board.seat ? { seat: board.seat } : {}),
      target: target ?? whole, whole, first: focus, ui: board.ui, iso: board.view.kind === "isometric",
    });
  const { cam, zoomed, at } = on(board, first);
  const { bodies, group, anchor } = first;
  // A map on its first view goes out by one worked out for the others (firstSight.ts goesOut). Where it centers no token, `out` tells whether ground that only the DM knows is what put it there (ownView.ts).
  const known = bodies ? { cam, zoomed } : on(asKnown(board), { group, anchor, ...(outZoomed === undefined ? {} : { zoomed: outZoomed }) });
  return { cam, out: known.cam, size: board.size, bounds: board.bounds, target, covers, zoom: board.ui, first: { ...first, zoomed, outZoomed: known.zoomed, at, held, opened } };
}

/** The view a scene opens on, `target` null for the whole scene. */
export function openFirst(board: Board, target: Framed | null, focus: FirstFocus, covers: readonly Cover[], waits = false): Fit {
  return fitFirst(board, { target, first: focus, opened: { target, focus, waits }, held: board.held }, covers);
}

/** How long after a new size the fitted map follows the measures of the new layout as they arrive. */
export const SETTLE_MS = 1_000;

/**
 * The moment after a change of the layout through which a fit measures
 * every cover anew, until `until`. `shows` says whether the token bar showed
 * as it began, and until `lineUntil` a first view tests which side of its
 * line it is on. A resize that comes later in the same moment does not make
 * that longer: a side panel dragged on from there must not tip the map from
 * one side to the other.
 *
 * `opening` marks the moment after a scene opened on its first view, which
 * that view alone follows. A viewer who presses Fit the map within it has a
 * fit like any other, which a tool's options do not move.
 *
 * `back` marks that moment on a page that came back after a reload, for a
 * fit of any kind, and says which of the token's window and the sheet count
 * in it: those the fit kept clear of before. One that had opened over a map
 * that stood already moves none here.
 */
export type Settle = { until: number; shows: boolean; lineUntil: number; opening?: true; back?: Counted };

/** What of a running moment a press leaves: nothing of an opening's or a return's, or the options of a tool picked within it would move the map under the hand that picked it. */
export const afterPress = (running: Settle | null): Settle | null => (running?.opening || running?.back ? null : running);

/** The settle that counts for a fit now: a new one where the canvas, the interface size or the way the device is held has changed since, else the one still running, or null. */
export function settleNow(fit: Fit, board: Board, running: Settle | null, now: number, shows: () => boolean): Settle | null {
  const still = running && now <= running.until && (fit.first || !running.opening) ? running : null;
  const turned = fit.first !== undefined && board.held !== fit.first.held;
  const line = turned || board.ui !== fit.zoom;
  if (!line && board.size.width === fit.size.width && board.size.height === fit.size.height) return still;
  return { until: now + SETTLE_MS, shows: still?.back?.window !== false && shows(), lineUntil: line ? now + SETTLE_MS : (still?.lineUntil ?? -Infinity), ...(still?.back ? { back: still.back } : {}) };
}

/**
 * A fit worked out again for the board as it is now, or null where it still
 * stands. Within a settle it always is, against `covers` as they are drawn.
 * After one the bars can have changed: a fit moves once its target no
 * longer shows whole, and a first view that is zoomed in once what it
 * centered no longer shows, so a tool's options do not jog the map. So can
 * the scene's size, which it always follows, a first view with no token to
 * center to the new middle.
 */
export function refitted(fit: Fit, board: Board, settle: Settle | null, now: number, covers: (shows: boolean) => readonly Cover[]): Fit | null {
  const sameScene = board.bounds.w === fit.bounds.w && board.bounds.h === fit.bounds.h;
  const { first } = fit;
  // What goes out moves by the ground every player knows alone, whatever this screen needs.
  const outStands = !settle && sameScene && (first !== undefined || fitShows(fit, fit.out, asKnown(board)));
  if (outStands && fitShows(fit, fit.cam, board)) return null;
  const over = settle ? covers(settle.shows) : fit.covers;
  if (!first) return { ...fitScene(board, fit.target, over), ...(outStands ? { out: fit.out } : {}) };
  const line = settle !== null && now <= settle.lineUntil;
  const was = wholeOf(fit);
  const follow = (focus: FirstFocus) => (sameScene || focus.group.width !== was.width || focus.group.height !== was.height ? focus : middleOf(wholeOf(board)));
  const { group, anchor, bodies } = follow(first);
  const opened = { ...first.opened, focus: follow(first.opened.focus) };
  return fitFirst(board, { target: fit.target, first: { group, anchor, ...(bodies ? { bodies } : {}), ...(line ? {} : { zoomed: first.zoomed, outZoomed: first.outZoomed }) }, opened, held: line ? board.held : first.held }, over);
}

/** Whether a camera shows what the fit holds clear: all of its target, or what a zoomed first view centered. */
function fitShows(fit: Fit, cam: Camera, board: Board): boolean {
  const { first } = fit;
  const boxAt = boxOn(first ? board : asFitted(board));
  const box = first?.zoomed ? focusBox({ ...board, box: boxAt }, first, first.at, cam.scale) : boxAt(fit.target ?? wholeOf(board), cam.scale);
  return rectClear(cam, box, board.size, fitClear(board.size, board.bars, fit.covers, board.ui));
}

/**
 * An untouched first view in the view just switched to, on the side of the
 * line it is on. The selected token, where it showed (`selected`), becomes
 * what it centers, and the target grows to hold it with a cell round it, so
 * neither the middle nor the edges can lose it. Both start
 * from what the scene opened with, so switching back and forth never widens
 * the target step by step.
 *
 * `turned` is the held camera of a turn inside Isometric, which keeps its
 * point on screen as any turn does while what the view holds still shows.
 */
export function acrossFirst(fit: Fit & { first: FirstView }, board: Board, selected: FirstFocus | null, turned: Camera | null): Fit {
  const { opened, zoomed, outZoomed, held } = fit.first;
  const target = selected ? around([opened.target ?? wholeOf(board), grownBy(selected.group, 1)]) : opened.target;
  const focus = selected ?? opened.focus;
  const next = fitFirst(board, { target, first: { ...focus, zoomed, outZoomed }, opened, held }, fit.covers);
  if (!turned) return next;
  // It tells of ground that only the DM knows where the view it turns did.
  const here = { ...next, cam: turned, out: sameCamera(fit.cam, fit.out) ? turned : next.out };
  return fitShows(here, turned, board) ? here : next;
}

/**
 * The box tokens stand in, for `Board.seat`: the ground each covers, raised
 * in Isometric to where its ring draws, so a creature in the air is what
 * lands in the middle and not the ground far under it.
 */
export function seatBox(pick: BoardPick, bodies: readonly Body[], stands: (body: Body) => boolean): ViewBox {
  return around(
    bodies.map((t) => {
      const ground = viewBox(pick.view, tokenRect(t));
      return { ...ground, y: ground.y + toView(pick.view, { x: 0, y: 0 }, tokenBase(pick, t, stands(t))).y };
    }),
  );
}
