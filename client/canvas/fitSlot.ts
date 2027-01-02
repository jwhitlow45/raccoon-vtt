import type { RoomState } from "#shared/model.ts";
import type { Camera, Insets, Point, Rect, Size } from "../lib/camera.ts";
import type { CanvasPlace, KeptFit, Spot } from "../lib/place.ts";
import type { ViewToken } from "../lib/scene.ts";
import type { Live } from "../lib/view.ts";
import type { BoardPick } from "./boardPick.ts";
import type { Outgoing } from "./firstSight.ts";
import type { Standing, Worked } from "./ownView.ts";
import { openSceneCamera } from "./sceneCamera.ts";
import { scopeSlot } from "../state/scope.ts";

/** What of a DM's map goes to the other screens, by what the players know of its floor (canvas/firstSight.ts goesOut). */
export type GoesOut = (live: Live, players: { seen: boolean; elsewhere: boolean; spot: Point | null; all: boolean }) => Outgoing | null;

/** A one-shot request that the next scene a canvas opens be framed on a part of it. */
export type FrameRequest = { sceneId: string; rect: Rect };

/**
 * What a move of the map reads as it runs: the canvas, the bars over it and
 * the clear map they and every cover leave (canvas/clearMap.ts), all as
 * insets from its edges, the interface size, the board at the camera it has,
 * and this viewer's tokens on the floor shown. `clearFor` is the clear map
 * of a move that shows one thing of a size in canvas px, which may be
 * smaller than `clear` allows for.
 */
export type MapNow = { viewport: Size; bars: Insets; clear: Insets; clearFor(shows: Size): Insets; ui: number; pick: BoardPick; token(id: string): ViewToken | undefined };

/**
 * The Room page's "Fit map" and "Find my token" buttons and its map canvas
 * meet here (UP-20). The canvas leaves functions that move its camera, and
 * the buttons call them. Per Room (client/state/scope.ts), because "view as
 * a player" puts a second canvas on the page.
 *
 * - `fit` fits the map, or a player's revealed part of it.
 * - `show` moves to a camera the caller works out once the press that asked
 *   is drawn, as "Find my token" does (features/find/findToken.ts), or to
 *   none where what it was for has gone. The screens that follow a DM come
 *   along only where `openly` says that every player sees what the press is
 *   for. Both get the same room, as it is then on the floor shown: a thing
 *   moved since the press is where `openly` found it, not where it was.
 * - `clear` is what the bars and everything over the map leave clear now
 *   (canvas/clearMap.ts), the bars alone while a sheet fills the screen.
 * - `goesOut` is what of the map shown the players' screens and the table
 *   display are sent, or null for nothing (canvas/firstSight.ts goesOut).
 *   `seen` says whether players see that floor now, and `elsewhere` whether
 *   one of the party stands on another floor of its scene. `spot` is the one
 *   last sent for an unmoved map there. `all` says that it goes to every
 *   screen that follows this page, which then have that (ownView.ts sends).
 * - `own` is the DM's own view while the map shows a camera: that camera, or
 *   the one they left when this app moved the map by itself (ownView.ts).
 * - `zoom` is the one the other screens have of the DM's map, which its own
 *   can differ from by what only the DM knows of (ownView.ts theirs).
 * - `looks` tells that Look here has sent the other screens to a spot, for
 *   the DM's next zoom to go on from there (ownView.ts looks).
 * - `brings` makes the map shown what the other screens are to have, for
 *   Bring everyone here, and returns it as it goes out (ownView.ts),
 *   `whole` where that is all of the floor.
 * - `frameOnOpen` is left by a dialog about to open a scene it made, such
 *   as a generated dungeon framed on its entrance (D-261102-387). The
 *   canvas takes it when it next opens a scene, whichever scene that is
 *   (`openingFrame`). It lives only here, never in the scene, so other
 *   devices and players learn nothing from it.
 * - `placeOnOpen` is where the page that reloaded had its map
 *   (lib/place.ts), for the first scene the canvas opens, as `frameOnOpen`
 *   is taken, and `place` says where the map is now, for the next page.
 *   Null until the canvas has a camera.
 */
export const fitSlot = scopeSlot(() => ({
  fit: null as (() => void) | null,
  show: null as ((sceneId: string, camera: (now: MapNow, room: RoomState) => Camera | null, openly?: (room: RoomState) => boolean) => void) | null,
  clear: null as (() => Insets) | null,
  goesOut: null as GoesOut | null,
  own: null as ((live: Live) => Standing) | null,
  zoom: null as (() => number) | null,
  looks: null as ((to: { x: number; y: number; zoom: number }) => void) | null,
  brings: null as (() => { live: Live; whole: boolean } | null) | null,
  frameOnOpen: null as FrameRequest | null,
  placeOnOpen: null as CanvasPlace | null,
  place: null as (() => CanvasPlace | null) | null,
}));

type FrameHolder = { frameOnOpen: FrameRequest | null };

/**
 * The rectangle asked for `sceneId`, or null. The request is cleared either
 * way: one for another scene means the DM went elsewhere before that scene
 * opened, and it must not frame a later visit.
 */
export function takeFrame(slot: FrameHolder, sceneId: string): Rect | null {
  const frame = slot.frameOnOpen;
  slot.frameOnOpen = null;
  return frame && frame.sceneId === sceneId ? frame.rect : null;
}

/**
 * The frame for a canvas about to show a scene, taken only when it opens
 * that scene anew: sized, and not already on it, as sceneCamera.ts
 * `openSceneCamera` decides. Taken before that chooses between the scene's
 * saved view and a fit, so a scene with a saved view still uses up a
 * request meant for another (DG-OPUS-27). A canvas with no size yet leaves
 * the request for the opening its size brings.
 */
export function openingFrame(slot: FrameHolder, a: { size: Size | null; cameraScene: string | null; sceneId: string }): Rect | null {
  if (!a.size || a.cameraScene === a.sceneId) return null;
  return takeFrame(slot, a.sceneId);
}

type PlaceHolder = { placeOnOpen: CanvasPlace | null };

/** Where the page before had the map, for the first scene a canvas opens, once it has a size. Cleared either way, as a frame is: a canvas that starts anew, as after a blackout, opens as today. */
export function openingPlace(slot: PlaceHolder, a: { size: Size | null; cameraScene: string | null; sceneId: string }): CanvasPlace | null {
  if (!a.size || a.cameraScene !== null) return null;
  const place = slot.placeOnOpen;
  slot.placeOnOpen = null;
  return place?.floor === a.sceneId ? place : null;
}

type OpenCamera<Fit extends Worked> = Parameters<typeof openSceneCamera<Fit>>[0];

/** A map that came back and stood on no fit, or said nothing of it. */
const PLAIN: KeptFit = { window: false, sheet: false, rect: null, lent: null };

type OpenFramed<Fit extends Worked> = Omit<OpenCamera<Fit>, "fit" | "kept"> & {
  /** `back` is how the page that came back to this floor had its fit, null for one that did not come back. */
  fit(frame: Rect | null, back: KeptFit | null): Fit;
  /** Fit the map, where that is how the page before had it. */
  fitMap(back: KeptFit): Fit;
  /** Lends the fit just opened to where it was beside its token's window. */
  lends(c: Camera): void;
  /** The camera of a kept spot. */
  at(spot: Spot): Camera;
  /** Shows a camera on this screen alone. */
  shows(c: Camera): void;
};

/**
 * Stage.tsx's opening camera: the frame taken first (`openingFrame`), then
 * the scene's saved view or a fit that frames what was taken.
 *
 * A page that came back after a reload opens where a hand had its map, as
 * that hand's move. What the app had shown this screen alone since is then
 * the app's move again, from there or from the scene's first view, so the
 * other screens stay with the DM's own view.
 */
export function openFramed<Fit extends Worked>(slot: FrameHolder & PlaceHolder, a: OpenFramed<Fit>): void {
  const opening = { size: a.size, cameraScene: a.cameraScene.current, sceneId: a.scene.id };
  const frame = openingFrame(slot, opening);
  const back = openingPlace(slot, opening);
  const own = back?.own ?? null;
  const stood = back?.fit ?? PLAIN;
  openSceneCamera({
    ...a,
    kept: own === null ? null : own === "fit" ? () => ({ fit: a.fitMap(stood) }) : () => ({ cam: a.at(own) }),
    fit: () => a.fit(frame, back && stood),
    setCam: (c, saved) => a.setCam(c, saved || frame !== null),
  });
  if (back?.screen) {
    a.fitted.current = null;
    a.shows(a.at(back.screen));
  } else if (back && stood.lent && a.fitted.current) a.lends(a.at(stood.lent));
}

/** A rectangle grown by `by` cells on every side, kept inside the scene's bounds. */
export function grownWithin(rect: Rect, by: number, bounds: { w: number; h: number }): Rect {
  const x = Math.max(0, rect.x - by);
  const y = Math.max(0, rect.y - by);
  return { x, y, width: Math.min(bounds.w, rect.x + rect.width + by) - x, height: Math.min(bounds.h, rect.y + rect.height + by) - y };
}
