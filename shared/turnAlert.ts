import type { RoomState } from "./model.ts";
import { activeRowShownTo, ownsEntry } from "./project.ts";
import type { Env } from "./reducer/tx.ts";

/**
 * The server's side of turn alerts (docs/design/design-v1-turn-alerts.md
 * 4.5): which turn is acting, and for each player who answers for it
 * whether their own strip shows "Your turn". The room's turn watch
 * (server/rooms/turnWatch.ts) reads both after every live commit.
 */

/** A turn as a page names it in `turnSeen`: its round and acting row. */
export type TurnMark = { round: number; entry: string };

/** The acting turn, or null while no fight has started. */
export function turnMark(state: Pick<RoomState, "encounter">): TurnMark | null {
  const encounter = state.encounter;
  if (!encounter || encounter.activeEntryId === null) return null;
  return { round: encounter.round, entry: encounter.activeEntryId };
}

export function sameMark(a: TurnMark | null, b: TurnMark | null): boolean {
  return a === null || b === null ? a === b : a.round === b.round && a.entry === b.entry;
}

/**
 * Each player member who answers for the acting row (ownsEntry), and whether
 * the row reaches them as it does their tracker (activeRowShownTo): `true`
 * exactly where that member's own strip shows "Your turn". The members kept
 * out are DMs, who get no alerts (D-261128-233), and players who own none of
 * the row. A room outside a fight, or on a row no player owns, answers an
 * empty map after reading only the row's owners.
 */
export function answersFor(state: RoomState, env: Pick<Env, "opVersion"> = {}): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const encounter = state.encounter;
  const entry = encounter?.entries.find((e) => e.id === encounter.activeEntryId);
  if (!entry) return out;
  for (const member of Object.values(state.members)) {
    if (member.kind !== "player") continue;
    const viewer = { memberId: member.id, role: "player" as const };
    if (ownsEntry(state, viewer, entry)) out.set(member.id, activeRowShownTo(state, viewer, env));
  }
  return out;
}
