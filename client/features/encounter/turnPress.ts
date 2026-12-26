import { PRESS_AGAIN_MS, RISEN_MS } from "../../lib/pressAgain.ts";
import { scopeSlot, type RoomScope } from "../../state/scope.ts";
import type { RoomActions, RoomView } from "../../state/types.ts";
import { turnOp, type TurnPress } from "./logic.ts";

/**
 * The last press on this page that moved the turn, with the turn it moved
 * from. One for the Room, since a double tap may start on the strip and end
 * on a key. `spent` is set once the page has shown a turn after the one it
 * was pressed on, or the server refused it. `turn` is the turn the page shows (undefined before the
 * first look), and `began` when it came up, for one that somebody else began.
 */
const lastTurnPress = scopeSlot<{ press: { t: TurnPress["t"]; at: number; turn: string | null; spent: boolean } | null; turn: string | null | undefined; began: number | null }>(() => ({ press: null, turn: undefined, began: null }));

/** The turn a room shows, by its round and row, or null out of a fight. */
export function turnShown(room: Pick<RoomView, "view">): string | null {
  const encounter = room.view?.encounter;
  return encounter ? `${encounter.round}|${encounter.activeEntryId ?? ""}` : null;
}

/**
 * Notes at `at` that the page shows another turn. One that a press here
 * began is no news to who pressed, and neither is a fight that has only come
 * up. A press begins one turn: where the turn it was pressed on comes back
 * and somebody else ends it, the turn after that is news.
 */
export function turnCameUp(scope: RoomScope, turn: string | null, at: number): void {
  const last = scope.get(lastTurnPress);
  if (last.turn === turn) return;
  const own = last.press !== null && !last.press.spent && last.press.turn === last.turn;
  if (own) last.press!.spent = true;
  last.began = last.turn === undefined || last.turn === null || own ? null : at;
  last.turn = turn;
}

/**
 * Sends the turn change that a press made at `at` asks for, the press's own
 * time stamp, and returns the op's number, or null where none went out. The
 * tracker, the strip, a token's bar and the N key all press through here.
 *
 * The server often answers within a double tap, and its second half would
 * then name the turn that has just begun and end that one too. So a press
 * this soon after the one that moved the turn does nothing, and unlike a
 * press in a list (lib/pressAgain.ts) not one by keys either: Start and Next
 * keep the focus, so a second Enter is as blind as a second tap. A press of
 * the other kind is a change of mind and counts.
 *
 * A turn that somebody else began takes no press for its first half second
 * either, of any kind: End turn and Next stay where they were as the turn
 * goes on, so a finger on its way to end the turn before would end one that
 * nobody has seen, such as that of a player's second creature.
 */
export function pressTurn(room: { actions: Pick<RoomActions, "dispatch">; getState(): RoomView; scope: RoomScope }, t: TurnPress["t"], at: number): number | null {
  const last = room.scope.get(lastTurnPress);
  if (last.press?.t === t && at - last.press.at < PRESS_AGAIN_MS) return null;
  if (last.began !== null && at - last.began < RISEN_MS) return null;
  const state = room.getState();
  const op = turnOp(t, state);
  // One that hands on a waiting press's turn moves nothing of its own, so the half second still runs from that press.
  const repeats = state.pending.some((p) => p.op.t === t && p.op.from === op.from);
  const press = { t, at, turn: turnShown(state), spent: false };
  // One that the server refuses moves nothing, so the next change of the turn is somebody else's.
  const sent = room.actions.dispatch(op, { onAnswer: (answer) => void (press.spent ||= answer === "refused") });
  if (sent !== null && !repeats) last.press = press;
  return sent;
}
