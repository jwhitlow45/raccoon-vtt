import { createContext, useContext, useId, useLayoutEffect } from "react";

/** Hears what stands inside a fold and must not be out of sight while it is shut (KeptFold.tsx). */
export type FoldMarks = { say(key: string, words: string | null): void };

export const FoldMarksContext = createContext<FoldMarks | null>(null);

/**
 * Says something on the line of the fold around it while that is shut, in
 * place of the fold's value: typed text that nothing has saved, a file on its
 * way, an error. An error in a field or an ErrorText says itself. Outside a
 * KeptFold it does nothing.
 */
export function useFoldMark(words: string | null): void {
  const marks = useContext(FoldMarksContext);
  const key = useId();
  useLayoutEffect(() => {
    if (!marks) return;
    marks.say(key, words);
    return () => marks.say(key, null);
  }, [marks, key, words]);
}
