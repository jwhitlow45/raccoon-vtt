import { parseKey, readEntity, type EntityKey } from "./keys.ts";
import type { RoomState } from "./model.ts";
import { hashValue } from "./project.ts";
import type { Op } from "./protocol.ts";

/** An entity's value as an answer compares it. Revision and geometry cache bumps alone do not make a save effective. Thumbnail changes still count. */
export function acknowledgmentValueHash(key: EntityKey, value: unknown): string {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return hashValue(value);
  const { rev: _rev, ...fields } = value as Record<string, unknown>;
  if (parseKey(key)?.kind === "scene") delete fields.wallsVersion;
  return hashValue(fields);
}

/**
 * Whether a DM's op changed anything, as its answer says
 * (shared/undoContract.ts OpAcknowledgment), from the room just before it
 * and just after. An HP change writes its line in the Log also where it left
 * the creature as it was, such as healing at full HP, so its lines don't
 * count.
 */
export function changedFor(op: Op, before: RoomState, after: RoomState, touched: readonly EntityKey[]): boolean {
  const keys = op.t === "actor.hp" ? touched.filter((key) => parseKey(key)?.kind !== "log") : touched;
  return keys.some((key) => acknowledgmentValueHash(key, readEntity(before, key)) !== acknowledgmentValueHash(key, readEntity(after, key)));
}
