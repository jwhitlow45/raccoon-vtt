import { useLayoutEffect, useState } from "react";
import type { StoreApi } from "zustand/vanilla";
import { createStore } from "zustand/vanilla";
import { scopeSlot, useScoped } from "../state/scope.ts";

/*
 * How many of the room's lasting notices stand under the top bar now, so
 * the quietest of them, a player's next step (features/nextStep), gives way
 * to any other (D-261222-437). Each notice says so itself, with the same
 * test it draws by, rather than one list here of what every notice reads.
 * The DM's own (FrameViewBar, ArrivalNotice) say nothing: a DM has no next
 * step to give way.
 */

type Lasting = StoreApi<{ count: number }>;

export const lastingSlot = scopeSlot<Lasting>(() => createStore(() => ({ count: 0 })));

/** One notice stands, until the stop it returns. */
export function stand(lasting: Lasting): () => void {
  lasting.setState((s) => ({ count: s.count + 1 }));
  let stands = true;
  return () => {
    if (!stands) return;
    stands = false;
    lasting.setState((s) => ({ count: s.count - 1 }));
  };
}

/**
 * Says that this lasting notice draws. `on` is the notice's own test, given
 * before its early return. In a layout effect, so what gives way to it is
 * gone before the page paints.
 */
export function useLasting(on: boolean): void {
  const lasting = useScoped(lastingSlot);
  useLayoutEffect(() => (on ? stand(lasting) : undefined), [lasting, on]);
}

/**
 * How many stand now. It reads in a layout effect of its own, which runs
 * after those of the notices drawn before it in the same commit, where a
 * store's own hook would hear of them only once the page had painted both.
 */
export function useLastingCount(): number {
  const lasting = useScoped(lastingSlot);
  const [count, setCount] = useState(() => lasting.getState().count);
  useLayoutEffect(() => {
    const read = () => setCount(lasting.getState().count);
    read();
    return lasting.subscribe(read);
  }, [lasting]);
  return count;
}
