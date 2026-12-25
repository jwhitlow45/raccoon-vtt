import { useCallback, useLayoutEffect, useSyncExternalStore } from "react";
import { createStore } from "zustand/vanilla";
import { scopeSlot, useScoped, useScopedIfAny } from "../../state/scope.ts";

/**
 * Whether the card that asks this player for a roll stands open on the page,
 * and still waits for it. Its Roll is then the one solid button in view, so
 * End turn is outlined meanwhile (encounter/parts.tsx EndTurnPill). Put off
 * with Later, answered, or folded under a sheet, it is not open.
 */
export const askCardSlot = scopeSlot(() => createStore<{ open: boolean }>(() => ({ open: false })));

/** Says it, for as long as the caller is on the page. */
export function useAskCardStands(open: boolean): void {
  const store = useScoped(askCardSlot);
  useLayoutEffect(() => {
    if (!open) return;
    store.setState({ open: true });
    return () => store.setState({ open: false });
  }, [store, open]);
}

const none = () => () => undefined;

/** False outside a Room too, as in a render test. */
export function useAskCardOpen(): boolean {
  const store = useScopedIfAny(askCardSlot);
  const read = useCallback(() => store?.getState().open ?? false, [store]);
  return useSyncExternalStore(store?.subscribe ?? none, read, read);
}
