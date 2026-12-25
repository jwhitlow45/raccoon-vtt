import { useEffect, useRef, useState } from "react";
import { asksSince, removeTap, type PressBy, type Question, type RemoveTap } from "./asking.ts";

/**
 * The question a Remove puts with its first tap, for one button or for the
 * lines of a menu, of which one asks at a time. It goes with a tap
 * elsewhere, after a while where a tap has put it (asking.ts), and as soon
 * as that one is about something else than when it was asked (aboutOf) or
 * could not act on a second tap, for which `about` gives null. The caller
 * lets it go on Escape and as the focus leaves.
 */
export function useAsking<K extends string>(about: (key: K) => string | null, holds: (key: K, target: Node) => boolean): { asks: K | null; tap(key: K, pressedAt: number, by: PressBy): RemoveTap; letGo(): void } {
  const [asked, setAsked] = useState<(Question & { key: K; about: string }) | null>(null);
  const question = asked !== null && asked.about === about(asked.key) ? asked : null;
  const latest = useRef(holds);
  latest.current = holds;
  const letGo = () => setAsked(null);
  useEffect(() => {
    if (question === null) return letGo();
    // Never a timer for a question without a clock: a browser runs one set to Infinity at once.
    const timer = question.lasts === Infinity ? undefined : setTimeout(letGo, question.lasts);
    // iOS Safari may leave the focus here as a finger taps elsewhere, so the tap itself takes the question back.
    const elsewhere = (e: Event) => {
      if (!(e.target instanceof Node) || !latest.current(question.key, e.target)) letGo();
    };
    document.addEventListener("pointerdown", elsewhere, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", elsewhere, true);
    };
  }, [question]);
  return {
    asks: question?.key ?? null,
    letGo,
    tap(key, pressedAt, by) {
      const does = removeTap(question?.key === key ? question : null, pressedAt);
      if (does === "remove") letGo();
      const now = about(key);
      if (does === "ask" && now !== null) setAsked({ key, about: now, ...asksSince(performance.now(), by) });
      return does;
    },
  };
}
