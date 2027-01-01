import { createStore } from "zustand/vanilla";
import type { MemberId, RoomState, Scene } from "#shared/model.ts";
import { blackHolders, sightHolders } from "#shared/project.ts";
import { ownEntry } from "#shared/records.ts";
import { sameScene } from "#shared/rules/floors.ts";
import { partyMember } from "#shared/rules/vision.ts";
import { scopeSlot, type RoomScope } from "../../state/scope.ts";
import { mapIsBlack, needsLight } from "../vision/blackMap.ts";
import { lightOf } from "../vision/settings.ts";
import { visionOn } from "../vision/sightMode.ts";
import type { SourceRow } from "../vision/sources.ts";

/* Whether every player's map of the scene a DM looks at is black, and why, from the DM's own copy, and which of it they have put away (BlackMapNotice.tsx). */

type DmRoom = { view: RoomState | null; confirmed?: unknown; sceneId: string | null; online: readonly MemberId[] };

/**
 * The scene, or the floor of it, that a DM looks at while it is black for
 * every player who is connected, or null, so one of them who sees a spot of
 * it, or explored one, keeps it null. With floors it is
 * a floor that players are shown: one the party stands on, or the floor they
 * start on while nobody of the party is on any. Each is judged by itself,
 * since a lit floor shows nothing to those who stand on a black one
 * (D-261231-947).
 */
export function blackForPlayers(s: DmRoom): string | null {
  const { view, sceneId } = s;
  const taken = s.confirmed as Pick<RoomState, "meta"> | null | undefined;
  const start = taken?.meta.playerSceneId ?? null;
  if (!view || !taken || sceneId === null || start === null || !sameScene(view, start, sceneId) || view.meta.view?.blackout === true) return null;
  const here = s.online.filter((id) => ownEntry(view.members, id)?.kind === "player");
  if (here.length === 0) return null;
  const scene = ownEntry(view.scenes, sceneId);
  if (!scene || !mapIsBlack(view, scene, true)) return null;
  // With sight for each player, whoever here has a map of their own looks at that. What somebody who left explored is on nobody's screen.
  const holders = sightHolders(view, sceneId);
  const black = blackHolders(view, sceneId);
  if (here.some((id) => holders.includes(id) && !black.includes(id))) return null;
  const party = partyFloors(view, sceneId);
  return (party.size === 0 ? sceneId === start : party.has(sceneId)) ? sceneId : null;
}

/** The floors of the scene that a token of the party stands on. */
function partyFloors(view: Pick<RoomState, "tokens" | "characters" | "scenes">, sceneId: string): ReadonlySet<string> {
  return new Set(Object.values(view.tokens).flatMap((t) => (t !== undefined && sameScene(view, t.sceneId, sceneId) && partyMember(view, t) ? [t.sceneId] : [])));
}

/** How often a map has turned black on this page, and which one is black now. */
export type BlackTimes = { id: string | null; times: number };

/** The count as the black map is `id` now: the same map that turns black again counts anew, and one that stays black does not. */
export const nextBlack = (was: BlackTimes, id: string | null): BlackTimes => (was.id === id ? was : { id, times: was.times + (id === null ? 0 : 1) });

export type BlackReason = "reveal" | "nobody" | "dark" | "unseeing";

/** Why no player sees a spot of the scene, from the list its Fog and vision settings show (sources.ts partyReport). */
export function blackReason(scene: Pick<Scene, "vision">, rows: readonly Pick<SourceRow, "lends" | "senses" | "light" | "blinded">[]): BlackReason {
  if (!visionOn(scene)) return "reveal";
  if (rows.length === 0) return "nobody";
  const looking = rows.filter((r) => r.lends && !r.blinded);
  return lightOf(scene) === "dark" && looking.length > 0 && looking.every(needsLight) ? "dark" : "unseeing";
}

/**
 * What this page's DM pressed Not now for, as `blackSubject` names it: one
 * reason on one scene, so a scene that is black for another reason later
 * says so. Per Room page, for as long as it lives.
 */
export const blackMapSlot = scopeSlot(() => createStore<{ dismissed: ReadonlySet<string> }>(() => ({ dismissed: new Set() })));

export const blackSubject = (sceneId: string, reason: BlackReason): string => `${reason}:${sceneId}`;

export function dismissBlack(scope: RoomScope, sceneId: string, reason: BlackReason): void {
  scope.get(blackMapSlot).setState((s) => ({ dismissed: new Set([...s.dismissed, blackSubject(sceneId, reason)]) }));
}

/**
 * After Not now on the arrival notice's "Thistle and Bramble have no token
 * here": where that is all of the party, "nobody of the party is there" says
 * the same thing once more, so it stays away as well.
 */
export function nobodyThereHeard(scope: RoomScope, s: { view: RoomState | null; confirmed?: unknown }): void {
  const on = (s.confirmed as Pick<RoomState, "meta"> | null | undefined)?.meta.playerSceneId ?? null;
  if (s.view && on !== null && partyFloors(s.view, on).size === 0) dismissBlack(scope, on, "nobody");
}
