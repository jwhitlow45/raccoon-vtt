import { useState } from "react";
import type { ClientOp } from "#shared/protocol.ts";
import type { OnAnswer, OpAnswer } from "../../state/types.ts";
import { useRoomActions } from "../../state/view.ts";
import { useAnyPending } from "../encounter/hooks.ts";
import { reasonText } from "../resources/logic.ts";
import { NOT_SENT, useRowStatus, type RowStatus } from "../resources/rowStatus.tsx";

/**
 * One op at a time from a row's buttons (docs/design/design-v1-combat-controls.md
 * 4.1): the one pressed busy until the server answers, all of them deaf to
 * another tap meanwhile, and a refusal told to `say` in the server's words.
 * `send` says whether the op went out, and `after` hears its answer once
 * `say` has.
 */
export function useSendOne<A extends string>(say: (status: RowStatus) => void): { busy: A | null; send(action: A, op: ClientOp, after?: (answer: OpAnswer) => void): boolean } {
  const actions = useRoomActions();
  const [sent, setSent] = useState<{ action: A; n: number } | null>(null);
  const pending = useAnyPending(sent === null ? [] : [sent.n]);
  return {
    busy: pending ? (sent?.action ?? null) : null,
    send(action, op, after) {
      if (pending) return false;
      const onAnswer: OnAnswer = (answer, refusal) => {
        say(answer === "refused" ? { text: reasonText(refusal), refused: true } : null);
        after?.(answer);
      };
      const n = actions.dispatch(op, { quiet: true, onAnswer });
      if (n === null) {
        say(NOT_SENT);
        return false;
      }
      setSent({ action, n });
      return true;
    },
  };
}

/**
 * A card's or a list's op other than a roll (docs/design/design-v1-combat-controls.md
 * 4.1), sent as `useSendOne` does: a refusal is kept for the card's status
 * line, since the toast would show far from the tap, until the next op goes
 * out.
 */
export function useAnsweredSend<A extends string>(): { busy: A | null; refusal: string | null; send(action: A, op: ClientOp): boolean } {
  // A turn's card is often gone by the time its answer comes.
  const [refusal, say] = useRowStatus();
  const one = useSendOne<A>(say);
  return {
    busy: one.busy,
    refusal: refusal?.text ?? null,
    send(action, op) {
      const went = one.send(action, op);
      if (went) say(null);
      return went;
    },
  };
}
