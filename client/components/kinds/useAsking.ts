import { useEffect, useRef, useState } from "react";
import { ASK_MS, removeTap, type RemoveTap } from "./asking.ts";

/**
 * The question a Remove puts with its first tap, for one button or for the
 * lines of a menu, of which one asks at a time. It goes with a tap
 * elsewhere, after a while, and as soon as that one could not act on a
 * second tap. The caller lets it go on Escape and as the focus leaves.
 */
export function useAsking<K extends string>(can: (key: K) => boolean, holds: (key: K, target: Node) => boolean): { asks: K | null; tap(key: K, pressedAt: number): RemoveTap; letGo(): void } {
  const askedAt = useRef<number | null>(null);
  const [asking, setAsking] = useState<K | null>(null);
  const asks = asking !== null && can(asking) ? asking : null;
  const latest = useRef(holds);
  latest.current = holds;
  const letGo = () => {
    askedAt.current = null;
    setAsking(null);
  };
  useEffect(() => {
    if (asks === null) return letGo();
    const timer = setTimeout(letGo, ASK_MS);
    // iOS Safari may leave the focus here as a finger taps elsewhere, so the tap itself takes the question back.
    const elsewhere = (e: Event) => {
      if (!(e.target instanceof Node) || !latest.current(asks, e.target)) letGo();
    };
    document.addEventListener("pointerdown", elsewhere, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", elsewhere, true);
    };
  }, [asks]);
  return {
    asks,
    letGo,
    tap(key, pressedAt) {
      const does = removeTap(asks === key ? askedAt.current : null, pressedAt);
      if (does === "remove") letGo();
      if (does === "ask") {
        askedAt.current = performance.now();
        setAsking(key);
      }
      return does;
    },
  };
}
