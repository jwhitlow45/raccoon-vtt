import { useMemo } from "react";
import type { ActorTarget, ClientOp, OpOf } from "#shared/protocol.ts";
import type { OnAnswer, RoomActions } from "../../state/types.ts";
import { useRoomActions, useRoomStore } from "../../state/view.ts";
import { creatureKey } from "./options.ts";
import { SAME_PRESS_MS } from "./rollPress.ts";
import { useReceipts, type ReceiptTracker } from "./useReceipt.ts";

/**
 * Sending an op that rolls or applies (docs/design/design-v1-dice.md 4.5 and 8.7):
 * only while the socket is open, since a roll needs the server, and with
 * its tag tracked from the tap, so the surface that sent it shows its
 * answer in place. The store shows no toast for it: the surface does, and
 * a result whose surface closed first goes to a toast of its own
 * (useRollToasts).
 */
export type RollSender = {
  dispatch: RoomActions["dispatch"];
  /** The socket is open. A roll sent before it dropped stays pending and is resent, and its receipt settles it. */
  connected(): boolean;
  receipts: ReceiptTracker;
  /** One key for a creature, whether it is named by its token or its character. Without it each name is a creature of its own. */
  creature?(target: ActorTarget): string;
};

/** An op that carries a tag: the dice ops, and every other op that rolls or applies. */
export type TaggedOp = Extract<ClientOp, { tag?: string }> & { tag: string };

export function useRollSender(): RollSender {
  const actions = useRoomActions();
  const store = useRoomStore();
  const receipts = useReceipts();
  return useMemo(
    () => ({
      dispatch: actions.dispatch,
      connected: () => store.getState().connection === "open",
      receipts,
      creature: (target) => creatureKey(store.getState().view ?? { tokens: {} }, target),
    }),
    [actions, store, receipts],
  );
}

/** The words of a roll that cannot go out, shown on every control that rolls while it cannot. */
export const NEEDS_CONNECTION = "Rolling needs a connection.";

/** What names a roll that changes a creature on the server, whatever else its op says. */
type Changes =
  | Pick<OpOf<"actor.deathRoll">, "t" | "target">
  | Pick<OpOf<"actor.rechargeRoll">, "t" | "target" | "key">
  | Pick<OpOf<"actor.hitDieRoll">, "t" | "target" | "die">
  | Pick<OpOf<"roll.dice">, "t" | "target" | "rollId" | "change">;

/** Who such a roll is for and what it changes, or null for a roll that changes nobody, such as an attack's. An answer belongs to its row of the request, and two tokens of one creature have a row each. */
function changed(sender: RollSender, op: TaggedOp | Changes): string | null {
  const who = (target: ActorTarget) => sender.creature?.(target) ?? JSON.stringify(target);
  if (op.t === "actor.deathRoll") return `death ${who(op.target)}`;
  if (op.t === "actor.rechargeRoll") return `recharge ${who(op.target)} ${op.key}`;
  if (op.t === "actor.hitDieRoll") return `hit die ${who(op.target)}`;
  if (op.t === "roll.dice") return `answer ${JSON.stringify(op.target)} ${op.rollId} ${op.change ?? ""}`;
  return null;
}

/** The newest of these rolls that went, by whom it is for and what it changes, for as long as the room's receipts live. */
const newest = new WeakMap<ReceiptTracker, Map<string, { tag: string; at: number; button: string | undefined }>>();

/** Which button such a roll came from, where one key has several: a character's hit dice wait for each other, and a second tap follows the first on the same die. */
const buttonOf = (op: TaggedOp | Changes): string | undefined => (op.t === "actor.hitDieRoll" ? `d${op.die}` : undefined);

/**
 * Whether a roll that changes a creature is on its way already, from any
 * button of this page, or went a moment ago and was answered at once. Two
 * Death Saves out of one double tap are two on the creature's count. The
 * surface asks before it sends and does nothing then: the roll under way
 * is the one the person made.
 */
export function underWay(sender: RollSender, op: TaggedOp | Changes): boolean {
  const key = changed(sender, op);
  const last = key === null ? undefined : newest.get(sender.receipts)?.get(key);
  if (last === undefined) return false;
  const state = sender.receipts.state(last.tag)?.state;
  return state === "sending" || state === "checking" || (last.button === buttonOf(op) && performance.now() - last.at < SAME_PRESS_MS);
}

/**
 * Sends one tagged op. Returns its `n`, or null when nothing was sent: the
 * socket is not open, or the op could not be queued (a preview as a player
 * refuses every op).
 */
export function sendRoll(sender: RollSender, op: TaggedOp, opts: { onAnswer?: OnAnswer } = {}): number | null {
  if (!sender.connected()) return null;
  const part = "part" in op && typeof op.part === "number" ? op.part : 0;
  sender.receipts.sending(op.tag, part);
  const n = sender.dispatch(op, {
    quiet: true,
    onAnswer: (answer, refusal, cause) => {
      sender.receipts.answer(op.tag, part, answer, refusal, cause);
      opts.onAnswer?.(answer, refusal, cause);
    },
  });
  if (n === null) {
    sender.receipts.forget(op.tag, part);
    return null;
  }
  const key = changed(sender, op);
  if (key !== null) {
    const sent = newest.get(sender.receipts) ?? new Map<string, { tag: string; at: number; button: string | undefined }>();
    newest.set(sender.receipts, sent.set(key, { tag: op.tag, at: performance.now(), button: buttonOf(op) }));
  }
  return n;
}
