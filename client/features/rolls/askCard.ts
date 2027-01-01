import { useCallback, useLayoutEffect, useSyncExternalStore, type RefObject } from "react";
import { createStore } from "zustand/vanilla";
import { scopeSlot, useScoped, useScopedIfAny } from "../../state/scope.ts";

/**
 * Whether the card that asks this player for a roll stands open on the page,
 * and still waits for it. Its Roll is then the one solid button in view, so
 * End turn is outlined meanwhile (encounter/parts.tsx EndTurnPill). Put off
 * with Later, answered, or folded under a sheet, it is not open. `alerts`
 * counts the cards of the alerts column that want something of this player
 * in the turn, such as a death save, each with a solid button of its own.
 */
export const askCardSlot = scopeSlot(() => createStore<Asks>(() => ({ open: false, alerts: 0 })));

/** Says it, for as long as the caller is on the page. */
export function useAskCardStands(open: boolean): void {
  const store = useScoped(askCardSlot);
  useLayoutEffect(() => {
    if (!open) return;
    store.setState({ open: true });
    return () => store.setState({ open: false });
  }, [store, open]);
}

/**
 * Counts an alert card while it `asks` and shows. The column hides its cards
 * behind a row or a sheet and tells none of them, so the card looks at its
 * own box.
 */
export function useAlertAsks(card: RefObject<HTMLElement | null>, asks: boolean): void {
  const store = useScoped(askCardSlot);
  useLayoutEffect(() => {
    const el = card.current;
    if (!asks || !el) return;
    let counted = false;
    const count = (shows: boolean) => {
      if (shows === counted) return;
      counted = shows;
      store.setState((s) => ({ alerts: s.alerts + (shows ? 1 : -1) }));
    };
    const look = () => count(el.getClientRects().length > 0);
    look();
    const observer = new ResizeObserver(look);
    observer.observe(el);
    return () => {
      observer.disconnect();
      count(false);
    };
  }, [store, card, asks]);
}

const none = () => () => undefined;

/** False outside a Room too, as in a render test. */
export function useAskCardOpen(): boolean {
  return useAsked(CARD_OPEN);
}

/** Whether any card in view wants something of this player first, so End turn is not the solid button. */
export function useAskedFirst(): boolean {
  return useAsked(ANY_ASKS);
}

type Asks = { open: boolean; alerts: number };
const CARD_OPEN = (s: Asks) => s.open;
const ANY_ASKS = (s: Asks) => s.open || s.alerts > 0;

function useAsked(of: (s: Asks) => boolean): boolean {
  const store = useScopedIfAny(askCardSlot);
  const read = useCallback(() => (store ? of(store.getState()) : false), [store, of]);
  return useSyncExternalStore(store?.subscribe ?? none, read, read);
}
