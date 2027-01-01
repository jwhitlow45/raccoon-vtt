import { useEffect, type RefObject } from "react";
import { createStore } from "zustand/vanilla";
import { scopeSlot, useScoped } from "../../state/scope.ts";

/** How many X-cards stand open on this page for the player to send, whether in a sheet of their own, in the Menu or on the pause screen. A handout that comes meanwhile waits (handouts/HandoutPopup.tsx), or it would cover the X. */
export const xcardAskingSlot = scopeSlot(() => createStore<{ open: number }>(() => ({ open: 0 })));

/**
 * Counts an open X-card while it is in sight. One left open in a panel that
 * was hidden since, or scrolled away, covers nothing anybody is about to
 * press, and would keep every handout from the player.
 */
export function useAsksWithX(card: RefObject<HTMLElement | null>): void {
  const slot = useScoped(xcardAskingSlot);
  useEffect(() => {
    let counted = false;
    const count = (seen: boolean) => {
      if (seen === counted) return;
      counted = seen;
      slot.setState((s) => ({ open: s.open + (seen ? 1 : -1) }));
    };
    count(true);
    const watch = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((entries) => count(entries.at(-1)!.isIntersecting));
    if (card.current) watch?.observe(card.current);
    return () => {
      watch?.disconnect();
      count(false);
    };
  }, [slot, card]);
}
