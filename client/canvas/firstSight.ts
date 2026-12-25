import type { RoomState, Scene, Token } from "#shared/model.ts";
import { coveredToken, partysToken } from "#shared/players.ts";
import { playersChunks } from "#shared/rules/walkWorld.ts";
import { turnToken } from "../features/encounter/followTurn.ts";
import type { Camera, Rect } from "../lib/camera.ts";
import type { ViewToken } from "../lib/scene.ts";
import type { View } from "../lib/view.ts";
import { boardPickFor, liftIn, standsFor, type BoardPick, type DrawnHeightsMemo } from "./boardPick.ts";
import { firstFocus, type FirstFocus } from "./firstView.ts";
import { seatBox, type Board, type Waits } from "./sceneCamera.ts";

/*
 * What a scene's first view may read of the board. The app picks that view,
 * not a hand, and with Follow me on, or this device's view on the table
 * display, its camera goes out to the players. Any number in it that came
 * from a hidden creature would show them where it stands. So everything a
 * first view reads comes through here, and on such a map that is only what
 * every player knows: whom it centers, how high they stand and on what
 * ground, and the token a switch of view holds still.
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

export type FirstSight = {
  /** Whether it is held to what every player knows. */
  shared: boolean;
  tokens: ReadonlyMap<string, ViewToken>;
  pick(view: View, camera: Camera, canvasHeight: number): BoardPick;
};

const NO_CHUNKS: RoomState["buildChunks"] = {};

export function firstSight(a: {
  /** Whether this map's view goes to other screens. */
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

/** What the scene opens on (canvas/firstView.ts firstFocus), by the tokens and the turn this sight holds, and what it waits for where it finds neither a token nor ground. */
export function opensOn(sight: FirstSight, a: Opens): { focus: FirstFocus; waits: Waits | null } {
  const focus = sightFocus(sight, a);
  if (focus.bodies || a.ground) return { focus, waits: null };
  return { focus, waits: a.role === "dm" ? { role: a.role, sceneId: a.scene.id } : { role: a.role } };
}

/** Whether what a first view waits for has come. A turn is nothing it waits for, so a fight that starts moves no map. */
export function hasCome(sight: FirstSight, a: Omit<Opens, "encounter">): boolean {
  return opensOn(sight, { ...a, encounter: null }).waits === null;
}

function sightFocus(sight: FirstSight, a: Opens): FirstFocus {
  const { role, scene, target, encounter } = a;
  const acts = encounter?.entries.find((e) => e.id === encounter.activeEntryId);
  // Players hear of no turn of a row the DM hid.
  const known = acts !== undefined && !(sight.shared && acts.hidden);
  const actingId = role === "dm" && known ? turnToken(encounter, Object.fromEntries(sight.tokens), scene.id) : null;
  return firstFocus({ role, bounds: scene.bounds, target, actingId, tokens: sight.tokens.values(), party: (t) => partysToken(a, t), owns: a.owns });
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
