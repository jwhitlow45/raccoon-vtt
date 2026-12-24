import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import { scopeSlot, type RoomScope } from "../../state/scope.ts";
import type { RoomActions, RoomView } from "../../state/types.ts";
import { turnOp, type TurnPress } from "./logic.ts";

/** The last press on this page that moved the turn. One for the Room, since a double tap may start on the strip and end on a key. */
const lastTurnPress = scopeSlot<{ press: { t: TurnPress["t"]; at: number } | null }>(() => ({ press: null }));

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
 */
export function pressTurn(room: { actions: Pick<RoomActions, "dispatch">; getState(): RoomView; scope: RoomScope }, t: TurnPress["t"], at: number): number | null {
  const last = room.scope.get(lastTurnPress);
  if (last.press?.t === t && at - last.press.at < PRESS_AGAIN_MS) return null;
  const state = room.getState();
  const op = turnOp(t, state);
  // One that hands on a waiting press's turn moves nothing of its own, so the half second still runs from that press.
  const repeats = state.pending.some((p) => p.op.t === t && p.op.from === op.from);
  const sent = room.actions.dispatch(op);
  if (sent !== null && !repeats) last.press = { t, at };
  return sent;
}
