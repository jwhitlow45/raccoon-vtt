import { creatureSeen, landings, linesOfRoll, rollBatch, type LandingsView } from "#shared/landings.ts";
import type { RoomView } from "../../state/types.ts";

/*
 * Whom a roll has hit, read from the room's own log
 * (docs/design/design-v1-one-roll-once.md 1.5). Every surface that applies
 * a roll asks here: the chips, a toast's buttons, the HP entries with their
 * Use, and a group save. So one device's hit is known on every other, a
 * reloaded page knows it too, and a DM's Undo frees the creature again. What
 * the log cannot tell is kept in apply.ts.
 */

/**
 * The room a page reads landings from: what the server is known to hold,
 * without this device's own changes on their way, which nobody has judged
 * yet. A DM's view as somebody else holds no room but the one it shows.
 */
export function landingsRoom(s: Pick<RoomView, "confirmed" | "view">): LandingsView | null {
  return s.confirmed ?? s.view;
}

/** A creature a roll is on: its HP's holder, which a landing's `creature` names alike (targets.ts holderOf), and the landings there. */
export type RollHit = { holder: string; ids: readonly string[] };

/** The creatures a roll is on, in the order it first landed on them. */
export function rollHits(room: LandingsView | null, batch: string | undefined): RollHit[] {
  if (!room || batch === undefined) return [];
  const on = new Map<string, string[]>();
  for (const { id, creature } of landings(room, batch)) on.set(creature, [...(on.get(creature) ?? []), id]);
  return [...on].map(([holder, ids]) => ({ holder, ids }));
}

/** Every line this roll wrote on a creature, one that was taken back too, so a press can tell whether it left one. */
export function linesOn(room: LandingsView | null, batch: string | undefined, holder: string): string[] {
  if (!room || batch === undefined) return [];
  return linesOfRoll(room.log, batch).hits.flatMap(({ id, data }) => (data?.type === "hp" && creatureSeen(room.tokens, data) === holder ? [id] : []));
}

/**
 * The line a press of a roll names: its first in this viewer's log now, since
 * a line leaves a player's while its creature is hidden. Undefined where the
 * room could no longer check the press, by the room's own rule.
 */
export function rollLine(room: LandingsView | null, batch: string | undefined): string | undefined {
  const first = room && batch !== undefined ? linesOfRoll(room.log, batch).dice[0]?.id : undefined;
  return first !== undefined && rollBatch(room!.log, first) !== null ? first : undefined;
}
