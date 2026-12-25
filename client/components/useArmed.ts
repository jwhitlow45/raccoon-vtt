import { useEffect, useState } from "react";

/**
 * Which question stands, by its key, for a place that draws its question
 * itself: a list of which one row asks at a time. It is asked `about` what
 * that key gave then (kinds/asking.ts aboutOf) and about nothing else. Once
 * the key gives something else, no question stands from that draw on, and
 * the next press asks. `about` gives null for a key that has nothing to ask,
 * as a row that has gone.
 */
export function useAsked<K extends string>(about: (key: K) => string | null): [asks: K | null, ask: (key: K | null) => void] {
  const [asked, setAsked] = useState<{ key: K; about: string } | null>(null);
  const stands = asked !== null && asked.about === about(asked.key);
  // Else what it was about could come back, such as a token selected anew, and find its question answered by the next press.
  useEffect(() => {
    if (!stands) setAsked(null);
  }, [stands]);
  return [
    stands ? asked.key : null,
    (key) => {
      const now = key === null ? null : about(key);
      setAsked(key === null || now === null ? null : { key, about: now });
    },
  ];
}

/** The same for one button, which is armed for its second tap or stands at rest. */
export function useArmed(about: string): [armed: boolean, setArmed: (on: boolean) => void] {
  const [asks, ask] = useAsked<"it">(() => about);
  return [asks !== null, (on) => ask(on ? "it" : null)];
}
