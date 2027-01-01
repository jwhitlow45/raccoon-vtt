import { editHash } from "./edits.ts";
import type { FogDraft, RoomState } from "./model.ts";
import type { Op, OpOf } from "./protocol.ts";
import { ownEntry } from "./records.ts";
import { deleteSet, floorsOf } from "./rules/floors.ts";

/**
 * Presses that name what they were pressed on
 * (docs/design/design-v1-one-roll-once.md 2): each ends a thing it does not
 * name, or shows players something that can have changed since the DM looked
 * at it. The page sends the value its button or question was last drawn
 * with, and the room compares it with its own, both worked out here. Checked
 * where ops arrive, never on replay, and an op that names nothing is taken
 * as it always was.
 */
export type PressOp = OpOf<"room.setPlayerScene" | "encounter.end" | "scene.delete" | "fog.publish" | "clock.stop">;
/** Such a press, or as much of it as names what it is about. */
export type PressTarget = Pick<OpOf<"room.setPlayerScene">, "t" | "sceneId"> | Pick<OpOf<"encounter.end">, "t"> | Pick<OpOf<"scene.delete">, "t" | "sceneId"> | Pick<OpOf<"fog.publish">, "t" | "sceneId"> | Pick<OpOf<"clock.stop">, "t">;
export type PressRoom = Pick<RoomState, "meta" | "scenes" | "encounter" | "clock" | "fogDrafts">;

/** The refusal of each press pressed on something else. A page knows one by its words. */
export const PRESS_CHANGED: Record<PressOp["t"], string> = {
  "room.setPlayerScene": "The players or that map changed as you pressed. Nobody was moved.",
  "encounter.end": "That fight is over and another one has started. Nothing was ended.",
  "scene.delete": "A floor was added or removed as you pressed. Nothing was deleted.",
  "fog.publish": "The draft changed as you pressed. Players were shown nothing.",
  "clock.stop": "That clock was stopped and another one is running. Nothing was stopped.",
};

/** A draft's hash, kept by the draft, which is replaced and never changed, so a page asks again at no cost. */
const draftHashes = new WeakMap<FogDraft, string>();

function draftHash(draft: FogDraft): string {
  let hash = draftHashes.get(draft);
  // Without the edits' ids, which a device may have to make anew before they are sent.
  if (hash === undefined) draftHashes.set(draft, (hash = editHash(draft.ops.map(({ id: _id, ...edit }) => edit))));
  return hash;
}

/**
 * What a press is pressed on, as the room given holds it, or null where
 * there is nothing of the kind, which the reducer says in its own words.
 *
 * A move of the players compares where they are, the blackout, and on every
 * floor of the scene they go to its fog and its party vision. An end names
 * the fight by the number it started under, null for one from before fights
 * kept it. A delete names the floors that go, a reveal the draft's edits, and
 * Stop the clock the clock.
 */
export function pressValue(room: PressRoom, press: PressTarget): string | null {
  switch (press.t) {
    case "room.setPlayerScene": {
      const { playerSceneId, view } = room.meta;
      const floors = floorsOf(room, press.sceneId).map((floor) => [floor.fogEnabled === true, floor.vision?.on === true]);
      return floors.length === 0 ? null : editHash({ at: playerSceneId, blackout: view?.blackout === true, floors });
    }
    case "encounter.end":
      return room.encounter ? editHash({ startSeq: room.encounter.startSeq ?? null }) : null;
    case "scene.delete": {
      const scene = ownEntry(room.scenes, press.sceneId);
      return scene ? editHash(deleteSet(room, scene).map((floor) => floor.id).sort()) : null;
    }
    case "fog.publish": {
      const draft = ownEntry(room.fogDrafts, press.sceneId);
      return draft ? draftHash(draft) : null;
    }
    case "clock.stop":
      return room.clock ? editHash(room.clock.id) : null;
  }
}

export function isPress(op: Op): op is PressOp {
  return Object.hasOwn(PRESS_CHANGED, op.t);
}

/** Whether what a press was pressed on still stands there, or nothing of the kind does. */
export function pressFits(room: PressRoom, op: PressOp): boolean {
  const now = pressValue(room, op);
  return op.expect === undefined || now === null || now === op.expect;
}

/**
 * Whether what a press brings about stands already, so that it is taken
 * with nothing to do: no fight, no clock or no scene, or the players there
 * and, for a move that lifts the blackout, seeing it. So the same press from
 * two devices is no error. A reveal with no draft is the reducer's to
 * refuse, since the room cannot tell a shown draft from a discarded one.
 * False for every press that names nothing, whatever the room holds: an older
 * page's press is stored and answered as it always was.
 */
export function pressStands(room: PressRoom, op: Op): boolean {
  if (!isPress(op) || op.expect === undefined) return false;
  switch (op.t) {
    case "room.setPlayerScene":
      return room.meta.playerSceneId === op.sceneId && !(op.lift === true && room.meta.view?.blackout === true);
    case "encounter.end":
      return !room.encounter;
    case "scene.delete":
      return ownEntry(room.scenes, op.sceneId) === undefined;
    case "clock.stop":
      return !room.clock;
    case "fog.publish":
      return false;
  }
}
