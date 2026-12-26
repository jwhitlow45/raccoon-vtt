import { keys } from "#shared/keys.ts";
import type { RoomState, Scene, Token, Viewer } from "#shared/model.ts";
import { coveredToken, partysToken } from "#shared/players.ts";
import { projectEntity } from "#shared/project.ts";
import { floorsOf, playersSee } from "#shared/rules/floors.ts";
import { playersChunks, publicToken } from "#shared/rules/walkWorld.ts";
import { turnToken } from "../features/encounter/followTurn.ts";
import { tokenRect } from "../features/find/findToken.ts";
import { cameraForView, type Camera, type Insets, type Point, type Rect } from "../lib/camera.ts";
import { onMap } from "../lib/fitTarget.ts";
import type { ViewToken } from "../lib/scene.ts";
import { toView, type Live, type View } from "../lib/view.ts";
import { boardPickFor, liftIn, standsFor, type BoardPick, type DrawnHeightsMemo } from "./boardPick.ts";
import { firstFocus, type FirstFocus } from "./firstView.ts";
import { fitClear, seatBox, type Board, type Fit } from "./sceneCamera.ts";

/*
 * What a scene's first view may read of the board. The app picks that view,
 * not a hand, from all this device holds, and any number in it that came
 * from a hidden creature would show the players where it stands. So with
 * Follow me on, or this device's view on the table display, the view nobody
 * has moved never goes out (`goesOut`). What goes is the middle and the zoom
 * of a first view worked out then, for the floor on screen, from what every
 * player knows: whom it centers, how high they stand and on what ground.
 * The DM's own screen takes that view as it opens and as either comes on,
 * so that both show the party.
 */

/**
 * Whether every player sees a token and reads whose it is: one of the
 * party's, which no fog hides from them, that shows its name. Centered on
 * any other, the players' screens would show where a hidden creature
 * stands, or that a stranger is one of the party.
 */
export function openlyPartys(state: Pick<RoomState, "members" | "characters">, token: Pick<Token, "visibility" | "ownerIds" | "actor" | "nameHidden">): boolean {
  return token.visibility === "all" && token.nameHidden !== true && partysToken(state, token) && !coveredToken(state, token);
}

/**
 * Whether a DM's press on a creature may take the screens that follow them to
 * it: every player sees it where it stands, whosever it is. One the room no
 * longer holds is seen by nobody.
 */
export function openlySeen(state: RoomState | null, tokenId: string): boolean {
  const token = state?.tokens[tokenId];
  return !!state && !!token && playersSee(state, token.sceneId) && publicToken(state, token, { role: "dm" });
}

/** A player who owns nothing: what anyone at the table may see. */
const ANYONE: Viewer = { memberId: "anyone", role: "player" };

/** Whether every player has an end of stairs, a ladder or an opening, so that a press may take the screens that follow the DM through it. An end the DM hid or one under the fog is on no player's map. */
export function openlyLinked(state: RoomState | null, linkId: string): boolean {
  const link = state?.floorLinks?.[linkId];
  return !!state && !!link && playersSee(state, link.sceneId) && projectEntity(keys.floorLink(linkId), state, ANYONE, { sceneId: null }) !== null;
}

/** Whether one of the party, as every player knows them, stands on another floor of the scene than this one. One parked off that floor's map stands on none, as for a first view (firstView.ts firstFocus). */
export function partyElsewhere(state: Pick<RoomState, "scenes" | "tokens" | "members" | "characters">, sceneId: string): boolean {
  const others = new Map(floorsOf(state, sceneId).map((f) => [f.id, f.bounds]));
  others.delete(sceneId);
  const stands = (t: Token) => {
    const bounds = others.get(t.sceneId);
    return bounds !== undefined && onMap(tokenRect(t), bounds) && openlyPartys(state, t);
  };
  return others.size > 0 && Object.values(state.tokens).some(stands);
}

export type FirstSight = {
  /** Whether it is held to what every player knows, for a view other screens show. */
  shared: boolean;
  tokens: ReadonlyMap<string, ViewToken>;
  pick(view: View, camera: Camera, canvasHeight: number): BoardPick;
};

const NO_CHUNKS: RoomState["buildChunks"] = {};

export function firstSight(a: {
  shared: boolean;
  room: Pick<RoomState, "scenes" | "members" | "characters" | "tokens" | "buildChunks" | "fogTiles" | "meta"> | null;
  scene: Scene;
  role: "dm" | "player";
  /** Whether the scene draws fog for this viewer. */
  fog: boolean;
  lowPower: boolean;
  /** This device's tokens on the floor shown. */
  tokens: ReadonlyMap<string, ViewToken>;
  /** This device's drawn heights and the players', each kept apart, since a memo holds one ground. */
  heights: { own: DrawnHeightsMemo; shared: DrawnHeightsMemo };
}): FirstSight {
  const { shared, room, scene, role, fog, lowPower } = a;
  const read = (seen: typeof room, memo: DrawnHeightsMemo) => (view: View, camera: Camera, canvasHeight: number) => boardPickFor({ room: seen, scene, role, fog, view, camera, lowPower, canvasHeight }, memo);
  if (!shared || !room) return { shared, tokens: a.tokens, pick: read(room, a.heights.own) };
  const tokens = new Map([...a.tokens].filter(([, t]) => openlyPartys(room, t)));
  // Under fog the ground counts as flat, since this device does not hold what each player remembers of it. The party still stands at its elevation, which every player reads.
  const buildChunks = scene.fogEnabled ? NO_CHUNKS : playersChunks(room, scene.id);
  return { shared, tokens, pick: read({ ...room, tokens: Object.fromEntries(tokens), buildChunks }, a.heights.shared) };
}

export type Opens = Pick<RoomState, "members" | "characters" | "encounter"> & {
  role: "dm" | "player";
  scene: Pick<Scene, "id" | "bounds">;
  target: Rect;
  owns(token: ViewToken): boolean;
  /** Whether a player under fog sees any ground. */
  ground: boolean;
};

/** What the scene opens on (canvas/firstView.ts firstFocus), by the tokens and the turn this sight holds, and whether a player's map waits for more: it holds no token of their own and no ground they see. */
export function opensOn(sight: FirstSight, a: Opens): { focus: FirstFocus; waits: boolean } {
  const { role, scene, target, encounter } = a;
  const acts = encounter?.entries.find((e) => e.id === encounter.activeEntryId);
  // Players hear of no turn of a row the DM hid.
  const known = acts !== undefined && !(sight.shared && acts.hidden);
  const actingId = role === "dm" && known ? turnToken(encounter, Object.fromEntries(sight.tokens), scene.id) : null;
  const focus = firstFocus({ role, bounds: scene.bounds, target, actingId, tokens: sight.tokens.values(), party: (t) => partysToken(a, t), owns: a.owns });
  return { focus, waits: role === "player" && !focus.bodies && !a.ground };
}

/** The board a first view is worked out on (canvas/sceneCamera.ts Board). */
export function firstBoard(sight: FirstSight, rest: Omit<Board, "lift" | "seat">, aboveFog: (t: ViewToken) => boolean): Board {
  const pickAt = (scale: number) => sight.pick(rest.view, { x: 0, y: 0, scale }, rest.size.height);
  return {
    ...rest,
    lift: (rect, scale) => liftIn(pickAt(scale).heights, rect),
    seat: (bodies, scale) => {
      const pick = pickAt(scale);
      const stands = standsFor(pick, aboveFog);
      // A focus holds the very tokens this sight gave (firstView.ts firstFocus).
      return seatBox(pick, bodies, (t) => stands(t as ViewToken));
    },
  };
}

/** A view as another screen is sent it, and the point on flat ground in its middle (`at`). `spot` is the middle a map nobody has moved is sent with again, and `whole` says that it is all of the floor. */
export type Outgoing = { live: Live; at: Point; spot: Point | null; whole: boolean };

/**
 * What goes out of a DM's map. A map a hand has moved, by a pan, a saved
 * view or a button, is the DM's own view and goes as it stands, or as all
 * of the floor (`whole`) where the DM fitted that. Where this app has moved
 * it by itself since, that view still goes (ownView.ts). One nobody has
 * moved (`unmoved`) goes by what `first` works out, however this screen
 * came to stand where it does: at its zoom, with the middle of whom it
 * centers in the middle of the clear map, though near the map's edge the
 * DM's own screen stops short of that. A phone shows so much less that the
 * party could lie past its edge otherwise. That middle is worked out once
 * and handed back in (`spot`), so it holds while the party walks and while
 * this screen turns the view or takes another size. A zoom of the DM's from
 * before anything went out (`zoom`, ownView.ts Standing) is this view's too.
 *
 * Nothing goes from a floor players do not see (`seen`), nor with nobody of
 * the party in the scene: a player's own map waits for their token then
 * (`opensOn`), and a bare middle would end that wait. While the party
 * stands on another floor (`elsewhere`) a floor without any of them goes
 * whole, since only what goes out takes the other screens to the DM's
 * floor.
 */
export function goesOut(a: { live: Live; middle(): Point; spot: Point | null; unmoved: boolean; whole: boolean; zoom(first: number): number; seen: boolean; elsewhere: boolean; first(): { fit: Fit; bars: Insets } }): Outgoing | null {
  if (!a.unmoved) return { live: a.live, at: a.middle(), spot: null, whole: a.whole };
  if (!a.seen) return null;
  const { fit, bars } = a.first();
  const { first } = fit;
  if (!first || (!first.bodies && !a.elsewhere)) return null;
  const clear = fitClear(fit.size, bars, fit.covers, fit.zoom);
  const spot = (first.bodies && a.spot) || { x: first.at.x + first.at.width / 2, y: first.at.y + first.at.height / 2 };
  const camera = cameraForView(a.live.viewport, toView(a.live.view, spot), first.bodies ? a.zoom(fit.cam.scale) : fit.cam.scale, clear);
  return { live: { ...a.live, camera }, at: spot, spot: first.bodies ? spot : null, whole: !first.bodies };
}
