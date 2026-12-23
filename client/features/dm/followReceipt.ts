import type { RoomState } from "#shared/model.ts";
import { ownEntry } from "#shared/records.ts";
import { onPlayersScene, openFloor } from "#shared/rules/floors.ts";
import { notReached } from "../../pages/chipWords.ts";
import type { RoomActions, RoomView, Toast } from "../../state/types.ts";
import { placeName } from "../floors/words.ts";

/*
 * What a press of Follow me says back, from the DM menu, the search and
 * the DM panel alike. The words wait for the server's answer and read the
 * room it confirmed, never the view with this device's pending ops in it,
 * so a blackout the server then refuses is never named. They reach this
 * DM's own device alone.
 */

/** The confirmed room as the receipt reads it, against the scene this device looks at. */
export type FollowAt = {
  follow: boolean;
  blackout: boolean;
  /** Where the players are, in words ("Tower · Ground floor"), or null while they are on no scene. */
  playersScene: string | null;
  /** This device looks at a scene the players are not on. */
  away: boolean;
  /** The floor of the players' scene this device looks at, where they have not reached it. */
  unreached: string | null;
};

/** Null without a confirmed room: before the first snapshot, and in a player preview. */
export function followAtOf(state: Pick<RoomView, "confirmed" | "sceneId">): FollowAt | null {
  if (!state.confirmed) return null;
  // A DM's copy holds everything the floor rules read.
  const room = state.confirmed as unknown as RoomState;
  const { sceneId } = state;
  const { playerSceneId, view } = room.meta;
  const here = sceneId !== null && onPlayersScene(room, sceneId);
  const scene = here ? ownEntry(room.scenes, sceneId) : undefined;
  return {
    follow: view.follow,
    blackout: view.blackout,
    playersScene: (playerSceneId !== null && placeName(room, playerSceneId)) || null,
    away: !here,
    unreached: scene && !openFloor(room, scene.id) ? (scene.floor?.name ?? scene.name) : null,
  };
}

/** The first reason players' maps do not move yet, else that they follow. */
export function followReceipt(follow: boolean, at: FollowAt): string {
  if (!follow) return "Players' maps no longer follow yours.";
  if (at.blackout) return "Follow me is on. Players see black until you end the blackout.";
  if (at.playersScene === null) return "Follow me is on. Move players to a scene before their maps can follow.";
  if (at.away) return `Follow me is on. Players' maps follow yours once you look at ${at.playersScene}.`;
  if (at.unreached !== null) return `Follow me is on. ${notReached(at.unreached)}`;
  return "Players' maps now follow yours.";
}

/** The number of the last Follow me each room sent, so On then Off speaks once, for the Off. */
const latest = new WeakMap<object, number>();

/**
 * Turns Follow me on or off, and says what it does once the server took
 * it. A refusal keeps the store's own toast, and an answer lost with the
 * connection says nothing: the control shows what the snapshot holds.
 */
export function sendFollow(actions: Pick<RoomActions, "dispatch">, notify: (text: string, tone: Toast["tone"]) => void, follow: boolean, read: () => FollowAt | null): void {
  const sent = actions.dispatch(
    { t: "view.follow", follow },
    {
      onAnswer: (answer) => {
        if (answer !== "taken" || latest.get(actions) !== sent) return;
        const at = read();
        // Another DM may have turned it back in the same frame, and then these words would be wrong.
        if (at?.follow === follow) notify(followReceipt(follow, at), "info");
      },
    },
  );
  if (sent !== null) latest.set(actions, sent);
}
