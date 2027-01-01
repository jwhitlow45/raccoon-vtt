import { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";

/** Hears what stands inside a fold and must not be out of sight while it is shut (KeptFold.tsx). */
export type FoldMarks = { say(key: string, words: string | null): void };

export const FoldMarksContext = createContext<FoldMarks | null>(null);

/**
 * What a fold does for a form in it that asks before it goes
 * (useLeaveAsk.tsx): it keeps the form while it is shut, as long as the form
 * holds something, and opens for the form's question.
 */
export type FoldAround = { keep(key: symbol, holds: boolean): void; open(): void };

export const FoldAroundContext = createContext<FoldAround | null>(null);

const NO_FORMS: ReadonlySet<symbol> = new Set();

/** A fold's part, or that of anything else that opens and shuts, such as a row's options: whether a form in it `keeps` it mounted while it is shut, and what it gives FoldAroundContext. */
export function useKeepsForms(open: boolean, onOpen: () => void): { keeps: boolean; around: FoldAround } {
  const outer = useContext(FoldAroundContext);
  const [holds, setHolds] = useState(NO_FORMS);
  const latest = useRef({ open, onOpen });
  latest.current = { open, onOpen };
  const around = useMemo<FoldAround>(
    () => ({
      keep(key, on) {
        setHolds((was) => (was.has(key) === on ? was : new Set(on ? [...was, key] : [...was].filter((other) => other !== key))));
        outer?.keep(key, on);
      },
      open() {
        if (!latest.current.open) latest.current.onOpen();
        outer?.open();
      },
    }),
    [outer],
  );
  return { keeps: holds.size > 0, around };
}

/** Reports to the folds around what a form holds. Returns what opens them. */
export function useFoldsAround(holds: boolean): () => void {
  const around = useContext(FoldAroundContext);
  const [key] = useState(() => Symbol("form"));
  useEffect(() => {
    if (!around || !holds) return;
    around.keep(key, true);
    return () => around.keep(key, false);
  }, [around, key, holds]);
  return useCallback(() => around?.open(), [around]);
}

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
