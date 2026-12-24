import type { MemberId, RoomState, Scene } from "#shared/model.ts";
import { ownEntry } from "#shared/records.ts";
import { sameScene } from "#shared/rules/floors.ts";
import { partyMember } from "#shared/rules/vision.ts";
import { mapIsBlack, needsLight } from "../vision/blackMap.ts";
import { lightOf } from "../vision/settings.ts";
import { visionOn } from "../vision/sightMode.ts";
import type { SourceRow } from "../vision/sources.ts";

/* Whether every player's map of the scene a DM looks at is black, and why, from the DM's own copy (BlackMapNotice.tsx). */

type DmRoom = { view: RoomState | null; confirmed?: unknown; sceneId: string | null; online: readonly MemberId[] };

/**
 * The scene a DM looks at while every player's map of it is black, or null.
 * The DM's copy joins what any player explored and sees, so one player who
 * sees a spot keeps it null. A party member on another floor of the scene
 * sees that floor, which this copy does not hold, so then it says nothing.
 */
export function blackForPlayers(s: DmRoom): string | null {
  const { view, sceneId } = s;
  const taken = s.confirmed as Pick<RoomState, "meta"> | null | undefined;
  if (!view || !taken || sceneId === null || taken.meta.playerSceneId !== sceneId || view.meta.view?.blackout === true) return null;
  const scene = ownEntry(view.scenes, sceneId);
  if (!scene || !mapIsBlack(view, scene)) return null;
  if (!s.online.some((id) => ownEntry(view.members, id)?.kind === "player")) return null;
  const elsewhere = Object.values(view.tokens).some((t) => t !== undefined && t.sceneId !== sceneId && sameScene(view, t.sceneId, sceneId) && partyMember(view, t));
  return elsewhere ? null : sceneId;
}

export type BlackReason = "reveal" | "nobody" | "dark" | "unseeing";

/** Why no player sees a spot of the scene, from the list its Fog and vision settings show (sources.ts partyReport). */
export function blackReason(scene: Pick<Scene, "vision">, rows: readonly Pick<SourceRow, "lends" | "senses" | "light" | "blinded">[]): BlackReason {
  if (!visionOn(scene)) return "reveal";
  if (rows.length === 0) return "nobody";
  const looking = rows.filter((r) => r.lends && !r.blinded);
  return lightOf(scene) === "dark" && looking.length > 0 && looking.every(needsLight) ? "dark" : "unseeing";
}
