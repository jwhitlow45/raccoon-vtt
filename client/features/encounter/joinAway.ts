import { useEffect } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand";
import { createStore } from "zustand/vanilla";
import type { RoomState, Token } from "#shared/model.ts";
import { creatureKey } from "#shared/rules/initiative.ts";
import { scopeSlot, useRoomScope, useScoped, type RoomScope } from "../../state/scope.ts";
import type { RoomActions, RoomView } from "../../state/types.ts";
import { useRoomStore, type RoomViewStore } from "../../state/view.ts";
import { addsOut } from "./hooks.ts";
import { ownsEntry } from "./logic.ts";

/*
 * Which of a player's creatures the page no longer offers for the fight
 * (D-261222-425, 755). A player's copy names no fight and leaves out every
 * row they cannot see, so the page remembers what it saw in the copy it
 * holds: the ids of rows, each taken once in the room, tell one fight from
 * the next, and a copy with no fight at all says that one is over.
 *
 * Every creature here is a creatureKey (shared/rules/initiative.ts), so a
 * character's two tokens are one.
 */

/**
 * Why the page keeps one creature away, each reason with its own end.
 * `rows`: the player dismissed the offer, or the creature had a row, while
 * these rows were in the order (null for neither). `refused`: the server
 * refused its join.
 */
export type JoinAway = { readonly rows: ReadonlySet<string> | null; readonly refused: boolean };

/** Every creature the page keeps away. One it does not hold may be offered. */
export type JoinsAway = ReadonlyMap<string, JoinAway>;

/**
 * The fight as a player's copy shows it for one creature: none at all,
 * nothing known behind a blackout, or the order's row ids and whether one
 * of them is the creature's own.
 */
export type JoinFight = "none" | "blackout" | { readonly rows: ReadonlySet<string>; readonly own: boolean };

/** What the server is known to hold of the table for this player (RoomView.confirmed). */
type Copy = Pick<RoomState, "meta" | "tokens" | "characters" | "encounter">;

const HERE: JoinAway = { rows: null, refused: false };
const NO_ROWS: ReadonlySet<string> = new Set();

/**
 * A blackout takes the fight out of the copy just as its end does, and only
 * `meta` tells them apart. A running fight with none of its rows in sight,
 * as after a scene move, is in the copy with an empty order.
 */
export function fightOf(copy: Copy, creature: string): JoinFight {
  if (copy.meta.view?.blackout === true) return "blackout";
  if (!copy.encounter) return "none";
  const { entries } = copy.encounter;
  return { rows: new Set(entries.map((e) => e.id)), own: entries.some((e) => creatureKey(copy, e) === creature) };
}

/**
 * One creature's memory after the copy changed.
 *
 * A refusal ends with the fight or with the creature's own row, never as
 * other rows come and go: each monster's first turn changes the order, and
 * the join the server refused would be offered again every time.
 *
 * The rows end once the order shows others and none of them. While it still
 * shows one, its other rows belong to the same fight, so they are taken in.
 * An empty order says nothing: a scene move in mid-fight looks the same as
 * a new fight with no row in sight yet.
 */
export function follow(away: JoinAway, fight: JoinFight): JoinAway {
  if (fight === "blackout") return away;
  if (fight === "none") return away.refused ? { ...away, refused: false } : away;
  const held = away.rows !== null && [...fight.rows].some((id) => away.rows!.has(id)) ? away.rows : null;
  const rows = fight.own || held ? withRows(held ?? NO_ROWS, fight.rows) : fight.rows.size === 0 ? away.rows : null;
  const refused = away.refused && !fight.own;
  return rows === away.rows && refused === away.refused ? away : { rows, refused };
}

function withRows(kept: ReadonlySet<string>, rows: ReadonlySet<string>): ReadonlySet<string> {
  return [...rows].every((id) => kept.has(id)) ? kept : new Set([...kept, ...rows]);
}

/** The map with one creature's memory changed, the same one where nothing did, so it draws nothing again. */
function put(all: JoinsAway, creature: string, away: JoinAway): JoinsAway {
  if (away === (all.get(creature) ?? HERE)) return all;
  const out = new Map(all);
  if (away.rows === null && !away.refused) out.delete(creature);
  else out.set(creature, away);
  return out;
}

/** Every creature's memory after the copy changed: those already away, and each of this player's own with a row now. */
export function followJoins(all: JoinsAway, copy: Copy, memberId: string): JoinsAway {
  const creatures = new Set(all.keys());
  for (const entry of copy.encounter?.entries ?? []) {
    const creature = ownsEntry(copy, memberId, entry) ? creatureKey(copy, entry) : undefined;
    if (creature !== undefined) creatures.add(creature);
  }
  let out = all;
  for (const creature of creatures) out = put(out, creature, follow(all.get(creature) ?? HERE, fightOf(copy, creature)));
  return out;
}

/** The player dismissed the offer: the creature stays away for the rows in the order now, or with none in sight until a first one shows. */
export function dismissJoin(all: JoinsAway, copy: Copy, creature: string): JoinsAway {
  const fight = fightOf(copy, creature);
  if (typeof fight === "string") return all;
  return put(all, creature, { ...(all.get(creature) ?? HERE), rows: fight.rows });
}

/** The server refused the creature's join. An answer that comes once the fight is over, or its row is in the order, says nothing of the next. */
export function refuseJoin(all: JoinsAway, copy: Copy, creature: string): JoinsAway {
  const away = all.get(creature) ?? HERE;
  const fight = fightOf(copy, creature);
  if (away.refused || fight === "none" || (fight !== "blackout" && fight.own)) return all;
  return put(all, creature, { ...away, refused: true });
}

/** Whether the page no longer offers the creature for this fight. */
export function staysAway(all: JoinsAway, creature: string): boolean {
  return all.has(creature);
}

// ---------------------------------------------------------------- the Room page

type JoinAwayState = { away: JoinsAway };

export const joinAwaySlot = scopeSlot<StoreApi<JoinAwayState>>(() => createStore<JoinAwayState>(() => ({ away: new Map() })));

/** What the page keeps away now, for whatever offers a join. */
export function useJoinsAway(): JoinsAway {
  return useStore(useScoped(joinAwaySlot), (s) => s.away);
}

/** The copy to judge by. A View as a player holds none, and joins nothing. */
function copyOf(s: Pick<RoomView, "confirmed">): Copy | null {
  return (s.confirmed as Copy | null | undefined) ?? null;
}

function change(scope: RoomScope, room: Pick<RoomViewStore, "getState">, next: (all: JoinsAway, copy: Copy) => JoinsAway): void {
  const copy = copyOf(room.getState());
  const slot = scope.get(joinAwaySlot);
  if (!copy) return;
  const away = next(slot.getState().away, copy);
  if (away !== slot.getState().away) slot.setState({ away });
}

/** The Dismiss of whatever offers the join. */
export function keepAway(scope: RoomScope, room: Pick<RoomViewStore, "getState">, creature: string): void {
  change(scope, room, (all, copy) => dismissJoin(all, copy, creature));
}

/** Follows every confirmed copy, at once and then as each arrives. Returns its stop. */
export function watchJoins(scope: RoomScope, room: Pick<RoomViewStore, "getState" | "subscribe">): () => void {
  let seen: RoomView["confirmed"];
  const see = () => {
    const { confirmed, you } = room.getState();
    if (confirmed === seen || you?.role !== "player") return;
    seen = confirmed;
    change(scope, room, (all, copy) => followJoins(all, copy, you.memberId));
  };
  see();
  return room.subscribe(see);
}

/**
 * For the Room page itself, above everything that leaves the screen for a
 * blackout or a panel. It reads the store and not a render, since a fight
 * that ends and another that starts in two quick events draw only once.
 */
export function useFollowJoins(): void {
  const scope = useRoomScope();
  const room = useRoomStore();
  useEffect(() => watchJoins(scope, room), [scope, room]);
}

/**
 * The one way a player's creature joins a running fight, so every button
 * for it waits on the same add (useAddsOut) and a refusal is remembered
 * whichever button sent it. Returns the op's number, or null where an add
 * of the creature is on its way already.
 */
export function sendJoin(scope: RoomScope, room: Pick<RoomViewStore, "getState">, actions: Pick<RoomActions, "dispatch" | "newId">, token: Token): number | null {
  const creature = creatureKey({ tokens: { [token.id]: token } }, { tokenId: token.id });
  if (creature === undefined || addsOut(room.getState()).has(creature)) return null;
  return actions.dispatch(
    { t: "encounter.add", entries: [{ id: actions.newId(), tokenId: token.id }] },
    {
      onAnswer: (answer) => {
        if (answer === "refused") change(scope, room, (all, copy) => refuseJoin(all, copy, creature));
      },
    },
  );
}
