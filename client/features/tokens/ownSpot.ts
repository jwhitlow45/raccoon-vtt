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
import { knownGround } from "./knownGround.ts";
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
 *    side of the walls.
 * 2. With fog, the same on ground this player sees or has explored, or the
 *    DM has revealed. On a per-player scene that is this player's own map.
 * 3. Where the middle is black, the same round the nearest such ground.
 * 4. Where none of the floor shows or holds the creature, with the nearest
 *    of the party there. Under party vision that is the very space the
 *    party member stands on, since a wall nobody has seen may lie along any
 *    side of it. With fog the DM reveals by hand a token shows no ground,
 *    so there it goes beside them.
 * 5. Where the floor has nobody of the party either, the other floors of
 *    the scene that the players have reached, one with the party first.
 * 6. Where nothing shows and nobody of the party stands, nowhere under
 *    party vision, and the DM places the character. With fog the DM reveals
 *    by hand, the middle of the view.
 */
export type OwnSpot = { sceneId: string; at: Point } | "noRoom" | "noGround";

export type OwnSpotScene = Pick<Scene, "id" | "bounds" | "gridShape" | "autoWalls" | "fogEnabled" | "vision">;

export function ownSpot(view: RoomState, scene: OwnSpotScene, center: Point, size: Bounds): OwnSpot {
  let shows = false;
  for (const floor of [scene, ...otherFloors(view, scene.id)]) {
    const ground = knownGround(view, floor);
    const from = !ground || ground.at(center) ? center : ground.nearest(center);
    shows ||= from !== null;
    const [near] = from ? spotsRound(view, floor, { center: from, footprint: size, ...(ground ? { ground: ground.at } : {}) }) : [];
    const at = near ?? (ground && withParty(view, floor, center, size));
    if (at) return { sceneId: floor.id, at };
  }
  const [blind] = shows || visionOn(scene) ? [] : spotsRound(view, scene, { center, footprint: size });
  return blind ? { sceneId: scene.id, at: blind } : shows ? "noRoom" : "noGround";
}

/** Whether `ownSpot` has anywhere to start from, so that no button offers a placing it can only refuse. */
export function hasOwnSpot(view: RoomState, scene: OwnSpotScene): boolean {
  return !visionOn(scene) || [scene, ...otherFloors(view, scene.id)].some((floor) => !mapIsBlack(view, floor) || partyOn(view, floor.id).length > 0);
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
