import { parseKey, readEntity, type EntityKey } from "./keys.ts";
import type { RoomState, Viewer } from "./model.ts";
import { hashValue, projectEntity } from "./project.ts";
import type { Op } from "./protocol.ts";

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
 * disclose hidden trap writes or private log lines. An HP change writes its
 * line in the Log also where it left the creature as it was, such as
 * healing at full HP, so that line alone is no change.
 */
export function changedFor(viewer: Viewer, op: Op, before: RoomState, after: RoomState, touched: readonly EntityKey[]): boolean {
  return touched.some((key) => {
    if (op.t === "actor.hp" && parseKey(key)?.kind === "log") return false;
    const value = (state: RoomState) => (viewer.role === "dm" ? readEntity(state, key) : projectEntity(key, state, viewer, { sceneId: null }));
    return acknowledgmentValueHash(key, value(before)) !== acknowledgmentValueHash(key, value(after));
  });
}
