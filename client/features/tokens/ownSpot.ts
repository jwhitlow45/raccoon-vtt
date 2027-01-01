import { sightOf } from "#shared/keys.ts";
import type { RoomState, Scene, Token } from "#shared/model.ts";
import { partysToken } from "#shared/players.ts";
import type { ProjectedToken } from "#shared/project.ts";
import { floorsOf } from "#shared/rules/floors.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { standsInScene } from "#shared/rules/sceneEdge.ts";
import { footprint } from "../../lib/scene.ts";
import { mapIsBlack } from "../vision/blackMap.ts";
import { visionOn } from "../vision/sightMode.ts";
import type { Bounds, Point } from "./factory.ts";
import { knownGround, wholeGround, type KnownGround } from "./knownGround.ts";
import { holdsSpot, knownSpot } from "./knownSpot.ts";
import { spotsRound } from "./spots.ts";

/**
 * Where a player's own token goes when its button places it at once.
 *
 * With party vision everyone keeps the ground a character has seen, so a
 * token put down on black ground would open a room nobody reached. The
 * player's own copy of the room is all this reads, so neither the spot nor
 * a refusal says anything of ground that copy does not show:
 *
 * 1. With no fog, the free space nearest the middle of the view, on that
 *    side of the walls where it holds the creature, else the nearest on any.
 * 2. With fog, the same on ground this player sees or has explored, or the
 *    DM has revealed. On a per-player scene that is this player's own map.
 * 3. Where the middle is black, or has no room for the creature, the nearest
 *    space on such ground anywhere on the floor (knownSpot.ts).
 * 4. Where none of the floor shows or holds the creature, with the nearest
 *    of the party there. Under party vision that is the very space the
 *    party member stands on, since a wall nobody has seen may lie along any
 *    side of it. With fog the DM reveals by hand a token shows no ground,
 *    so there it goes beside them.
 * 5. Where the floor shows nothing and has nobody of the party either, the
 *    other floors of the scene that the players have reached, one with the
 *    party first. A floor that shows and only lacks the room sends nobody
 *    to another.
 * 6. Where nothing shows and nobody of the party stands, nowhere under
 *    party vision, and the DM places the character. With fog the DM reveals
 *    by hand, the middle of the view.
 */
export type OwnSpot = { sceneId: string; at: Point } | "noRoom" | "noGround";

export type OwnSpotScene = Pick<Scene, "id" | "bounds" | "gridShape" | "autoWalls" | "fogEnabled" | "vision">;

export function ownSpot(view: RoomState, scene: OwnSpotScene, center: Point, size: Bounds): OwnSpot {
  return onFirstFloor(view, scene, size, (floor, ground) => {
    const at = ground ? spotOnGround(view, floor, ground, center, size) : withParty(view, floor, center, size);
    return at && { sceneId: floor.id, at };
  });
}

/**
 * Why no press can place a creature this size, or null where one can, for
 * whatever offers a button. It goes the press's own way over the floors and
 * asks only whether each has a spot, which `groundHolds` keeps, so a page
 * may ask at every change of the room. Where the player looks changes the
 * spot and never whether there is one.
 */
export function ownSpotRefusal(view: RoomState, scene: OwnSpotScene, size: Bounds): "noRoom" | "noGround" | null {
  const middle = { x: scene.bounds.w / 2, y: scene.bounds.h / 2 };
  // The ground was asked for its spot by then, so there is one.
  const spot = onFirstFloor(view, scene, size, (floor, ground) => ground !== null || withParty(view, floor, middle, size) !== null || null);
  return typeof spot === "string" ? spot : null;
}

/**
 * The first answer `place` gives, asked floor by floor: for a ground that
 * holds the creature, then, with null, for the party there.
 */
function onFirstFloor<T>(view: RoomState, scene: OwnSpotScene, size: Bounds, place: (floor: OwnSpotScene, ground: KnownGround | null) => T | null): T | "noRoom" | "noGround" {
  const black = mapIsBlack(view, scene);
  const floors = [scene, ...(black ? otherFloors(view, scene.id) : [])];
  for (const floor of floors) {
    const ground = knownGround(view, floor);
    const at = (groundHolds(view, floor, ground, size) ? place(floor, ground ?? wholeGround(floor.bounds)) : null) ?? (ground ? place(floor, null) : null);
    if (at !== null) return at;
  }
  // A token on a map the DM reveals by hand shows no ground, so a black one is as good as open.
  const blind = black && !visionOn(scene) && groundHolds(view, scene, null, size) ? place(scene, wholeGround(scene.bounds)) : null;
  return blind ?? (floors.every((floor) => mapIsBlack(view, floor)) ? "noGround" : "noRoom");
}

const heldBy = new WeakMap<object, WeakMap<object, WeakMap<object, WeakMap<object, Map<string, boolean>>>>>();
const NOTHING = {};

/**
 * Whether a floor's ground holds a creature this size anywhere, or with
 * `ground` null the whole floor does. It is kept by all that it reads: the
 * scene, its build, and the fog and sight that `ground` was read from. The
 * live room and the confirmed one share those but for a change still on its
 * way, and a token that moves changes none of them but what its eyes see.
 */
function groundHolds(view: RoomState, floor: OwnSpotScene, ground: KnownGround | null, size: Bounds): boolean {
  const byBuild = kept(heldBy, floor, () => new WeakMap());
  const byFog = kept(byBuild, view.buildChunks, () => new WeakMap());
  const bySight = kept(byFog, ground ? view.fogTiles : NOTHING, () => new WeakMap());
  const bySize = kept(bySight, (ground && visionOn(floor) && sightOf(view)) || NOTHING, () => new Map<string, boolean>());
  const key = `${size.w}x${size.h}`;
  const known = bySize.get(key);
  if (known !== undefined) return known;
  const holds = holdsSpot(view, floor, ground ?? wholeGround(floor.bounds), size);
  bySize.set(key, holds);
  return holds;
}

function kept<V>(map: WeakMap<object, V>, key: object, make: () => V): V {
  let value = map.get(key);
  if (value === undefined) map.set(key, (value = make()));
  return value;
}

/**
 * The spot on a floor's ground for the middle the player looks at: on its
 * side of the walls where that side holds the creature, else the nearest
 * there is. Whether there is one was asked of the whole floor before. The
 * side of a wall, or a spot off the grid right under that middle, would
 * answer one view and not another.
 */
function spotOnGround(view: RoomState, floor: OwnSpotScene, ground: KnownGround, center: Point, size: Bounds): Point | null {
  const [beside] = ground.at(center) ? spotsRound(view, floor, { center, footprint: size, ground: ground.at }) : [];
  return beside ?? knownSpot(view, floor, ground, center, size);
}

/** A floor held only through a creature the DM hid is left out, since a token everyone sees would open it to them. */
function otherFloors(view: RoomState, sceneId: string): Scene[] {
  const others = floorsOf(view, sceneId).filter((floor) => floor.id !== sceneId && floor.floor?.unseen !== true);
  return others.sort((a, b) => Number(partyOn(view, b.id).length > 0) - Number(partyOn(view, a.id).length > 0));
}

/** The party's creatures on a floor that every player sees there. An object of a player's, such as a Spiritual Weapon, may float where nobody stands. */
function partyOn(view: RoomState, sceneId: string): Token[] {
  return Object.values(view.tokens).filter((t) => t.sceneId === sceneId && t.kind !== "object" && t.visibility !== "dm" && ((t as ProjectedToken).party === true || partysToken(view, t)));
}

function withParty(view: RoomState, floor: OwnSpotScene, center: Point, size: Bounds): Point | null {
  const away = (p: Point) => Math.hypot(p.x - center.x, p.y - center.y);
  const middles = partyOn(view, floor.id).map((t) => ({ x: t.x + footprint(t).w / 2, y: t.y + footprint(t).h / 2 }));
  for (const middle of middles.sort((a, b) => away(a) - away(b))) {
    const at = visionOn(floor) ? { x: middle.x - size.w / 2, y: middle.y - size.h / 2 } : spotsRound(view, floor, { center: middle, footprint: size })[0];
    if (at && standsInScene(sceneGrid(floor), floor.bounds, { size: "custom", ...size, ...at })) return at;
  }
  return null;
}
