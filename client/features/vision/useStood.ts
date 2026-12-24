import { useEffect, useState } from "react";

/**
 * Whether what `id` names has held for `ms`. Null is nothing, and another
 * name starts anew, so what is black on one scene never speaks at once for
 * the next one.
 */
export function useStood(id: string | null, ms: number): boolean {
  const [stood, setStood] = useState<string | null>(null);
  useEffect(() => {
    setStood(null);
    if (id === null) return;
    const timer = setTimeout(() => setStood(id), ms);
    return () => clearTimeout(timer);
  }, [id, ms]);
  return id !== null && stood === id;
}
