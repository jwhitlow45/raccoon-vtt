import { clientMessageSchema, outboundEph, type ClientOp, type EphEvent } from "#shared/protocol.ts";
import { moveOps } from "../lib/group.ts";
import { loneDrag, type RoomSocket } from "./socket.ts";
import type { RoomStore } from "./store.ts";
import type { OpAnswer, RoomActions } from "./types.ts";

/**
 * Whether the server would take this event. The server drops an invalid
 * `eph` without a word (server/rooms/ws.ts), so a client bug would only
 * show as a preview nobody else sees. The whole message is checked, with a
 * stand-in scene id, so the payload's size cap counts exactly as it does on
 * the server.
 */
export function validEph(e: EphEvent): boolean {
  return clientMessageSchema.safeParse({ t: "eph", sceneId: "local", e }).success;
}

/**
 * Sends the ops of one gesture as one undo step (design 7.7): a room too
 * big for one op goes out in bands, and one undo should take the whole room
 * back, not the last band. Returns the numbers of the ops it queued, so a
 * button can wait for the server's answer to all of them. `onAnswer` hears
 * the answer to each.
 */
export function dispatchGesture(actions: Pick<RoomActions, "dispatch" | "newId">, ops: readonly ClientOp[], opts: { alwaysGroup?: boolean; groupScope?: "setup"; onAnswer?(op: ClientOp, answer: OpAnswer): void } = {}): number[] {
  // A lone op is one step anyway. A gesture the server names as a whole, such as a folder rename, keeps its group
  // even then, so its step reads as the gesture and not as its one op.
  const group = ops.length > 1 || opts.alwaysGroup || opts.groupScope ? actions.newId() : undefined;
  const sent: number[] = [];
  for (const op of ops) {
    const { onAnswer } = opts;
    const heard = onAnswer ? { onAnswer: (answer: OpAnswer) => onAnswer(op, answer) } : undefined;
    const n = actions.dispatch(op, group === undefined ? heard : { group, ...(opts.groupScope ? { groupScope: opts.groupScope } : {}), ...heard });
    if (n !== null) sent.push(n);
  }
  return sent;
}

/**
 * Room actions over a store and whatever carries its messages: the live socket, or the dev fixture's local server.
 * A carrier without `startDrag` gets each drag as every token's own frames.
 */
export function createRoomActions(room: RoomStore, socket: Pick<RoomSocket, "sendEph" | "switchScene"> & Partial<Pick<RoomSocket, "startDrag">>): RoomActions {
  /** Kinds already reported, so a broken preview sending 30 frames a second logs once. */
  const reported = new Set<string>();
  const actions: RoomActions = {
    // While a builder gesture waits on its asks, the store refuses whatever could land before it (store.ts holdBuild).
    dispatch: (op, opts) => room.dispatch(op, opts),
    dispatchMany: (entries) => room.dispatchMany(entries),
    takeBack: (n) => room.takeBack(n),
    showOver: (n, op) => room.showOver(n, op),
    sendEph(e, opts) {
      if (!validEph(e)) {
        if (!reported.has(e.k)) {
          reported.add(e.k);
          console.error("raccoon: refusing to send a malformed ephemeral event", e);
        }
        return;
      }
      // Konva already draws this device's own drag under the finger.
      const drag = e.k === "dragStart" || e.k === "dragMove" || e.k === "dragEnd" || e.k === "dragCancel";
      // Recorded as receivers get it, so this device draws its own carried ruler as every other device does (docs/design/design-v1-floors.md phase 3, 4.2).
      if (!drag) room.recordLocalEph(outboundEph(e));
      if (!opts?.localOnly) socket.sendEph(e);
    },
    startDrag: (tokenId, from, members) => (socket.startDrag ? socket.startDrag(tokenId, from, members) : loneDrag(tokenId, from, members, (e) => actions.sendEph(e))),
    switchScene: (sceneId, to) => socket.switchScene(sceneId, to),
    showFloor: (sceneId, to) => room.showFloor(sceneId, to),
    // Undo while a gesture waits takes back that gesture, which the server never saw, and sends no undo.
    undo: (options) => {
      if (options?.scope !== "setup" && options?.of === undefined && room.cancelHeld()) return;
      if (!room.activateHistory("undo", options)) options?.onAnswer?.("unknown", undefined, "snapshot");
    },
    holdBuild: (cancel) => room.holdBuild(cancel),
    // Redo while a gesture waits does nothing: the store refuses it, since the step it brings back may be a builder one.
    redo: (options) => { if (!room.activateHistory("redo", options)) options?.onAnswer?.("unknown", undefined, "snapshot"); },
    // Sealed under the member's key and dated by the server's clock as the room reckons it, which the room's id gate reads
    // (docs/design/design-v1-player-limits.md 3.4).
    newId: () => room.newId(),
    moveToken: (tokenId, x, y) => void room.dispatch({ t: "token.move", tokenId, x, y }),
    moveTokens(moves) {
      dispatchGesture(actions, moveOps(moves));
    },
  };
  return actions;
}
