import { useState, type ComponentProps } from "react";
import { FoldMarksContext, type FoldMarks } from "./foldMark.ts";
import { Fold } from "./kinds/index.ts";

const NONE: ReadonlyMap<string, string> = new Map();

/**
 * A fold whose settings stay mounted while it is shut, so what is typed in
 * them stays and a file goes on. What waits inside then says so on the
 * line, in place of the value: `waits`, where the screen knows it, and what
 * a part of the fold says itself (foldMark.ts).
 */
export function KeptFold({ waits: known, ...props }: Omit<ComponentProps<typeof Fold>, "keep"> & { waits?: string | null }) {
  const [said, setSaid] = useState(NONE);
  const [marks] = useState<FoldMarks>(() => ({
    say: (key, words) =>
      setSaid((was) => {
        if ((was.get(key) ?? null) === words) return was;
        const next = new Map(was);
        if (words === null) next.delete(key);
        else next.set(key, words);
        return next;
      }),
  }));
  // An open fold shows them itself, and its line keeps its height as one comes up.
  const waits = props.open ? "" : [...new Set([...(known ? [known] : []), ...said.values()])].join(" · ");
  return (
    <Fold {...props} {...(waits ? { value: waits, cut: false } : null)} keep>
      <FoldMarksContext.Provider value={marks}>{props.children}</FoldMarksContext.Provider>
    </Fold>
  );
}
