import { useEffect, useState } from "react";
import { useAskedClose } from "../../components/useAskedClose.ts";
import { useUnsavedInput } from "../../lib/sheetSwipe.ts";

/** What the button says that throws the changes away, under the question's own line. */
export const DISCARD_WORD = "Discard";

/**
 * Leaving a dialog with changes asks first, as the new character form does:
 * the first Cancel, Escape or backdrop tap puts the question in the
 * dialog's status line (DiscardQuestion), with its two answers in place of
 * the buttons (DiscardFoot). Its Discard alone then leaves. Escape, the
 * cross, a backdrop tap and Back are the dialog's `onClose` and mean no to
 * the question (useAskedClose). Any edit in between disarms it. The swipe
 * that closes a phone sheet springs back while changes are unsaved.
 * `edits` are the draft's parts, each compared by identity.
 *
 * A press of the main button answers the question too: `stay`, called first
 * thing, takes it back, so what the press then says, such as "Give it a
 * name.", shows in its place in the status line.
 */
export function useDiscard(dirty: boolean, close: () => void, ...edits: readonly unknown[]): { armed: boolean; leave(): void; onClose(): void; stay(): void } {
  const [armed, setArmed] = useState(false);
  useUnsavedInput(dirty);
  // Each edit is a dependency of its own: a list built per render would disarm it on the render that armed it.
  useEffect(() => setArmed(false), edits);
  const stay = () => setArmed(false);
  const onClose = useAskedClose({ dirty, asking: armed, ask: () => setArmed(true), stay, close });
  return {
    armed,
    onClose,
    leave() {
      // As every other way out, which answers another open question first, and asks so that the focus comes back to Cancel.
      if (armed) close();
      else onClose();
    },
    stay,
  };
}
