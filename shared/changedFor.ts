import { keys, parseKey, readEntity, type EntityKey } from "./keys.ts";
import type { RoomState, Viewer } from "./model.ts";
import { hashValue, projectEntity, type ProjectedToken } from "./project.ts";
import type { ActorTarget, Op } from "./protocol.ts";

/** An entity's value as an answer compares it. Revision and geometry cache bumps alone do not make a save effective. Thumbnail changes still count. */
export function acknowledgmentValueHash(key: EntityKey, value: unknown): string {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return hashValue(value);
  const { rev: _rev, ...fields } = value as Record<string, unknown>;
  if (parseKey(key)?.kind === "scene") delete fields.wallsVersion;
  return hashValue(fields);
}

/**
 * Whether a taken op changed anything, as its sender's answer says
 * (shared/undoContract.ts OpAcknowledgment), from the room just before it
 * and just after. A player's answer goes by their own copies, so it cannot
 * disclose hidden trap writes or private log lines.
 *
 * An HP change is asked about the creature it names and nothing else. It
 * writes its line in the Log also where it left the creature as it was, such
 * as healing at full HP. And what it wrote may be a character its sender is
 * not told of, whose HP the token shows as its own: by what was written, a
 * player would hear that nothing changed while the token's HP rises.
 */
export function changedFor(viewer: Viewer, op: Op, before: RoomState, after: RoomState, touched: readonly EntityKey[]): boolean {
  const shown = (state: RoomState, key: EntityKey) => (viewer.role === "dm" ? readEntity(state, key) : projectEntity(key, state, viewer, { sceneId: null }));
  const differs = (key: EntityKey) => acknowledgmentValueHash(key, shown(before, key)) !== acknowledgmentValueHash(key, shown(after, key));
  return (op.t === "actor.hp" ? creatureKeys(op.target, (key) => shown(before, key)) : touched).some(differs);
}

/** What a target's creature is kept under, as its viewer's copies say: its token, and the character that copy names. */
function creatureKeys(target: ActorTarget, shown: (key: EntityKey) => unknown): EntityKey[] {
  if ("characterId" in target) return [keys.character(target.characterId)];
  const key = keys.token(target.tokenId);
  const actor = (shown(key) as Pick<ProjectedToken, "actor"> | null)?.actor;
  return actor && "ref" in actor ? [key, keys.character(actor.ref)] : [key];
}
