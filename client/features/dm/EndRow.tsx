import type { ReactNode } from "react";
import { theme } from "../../lib/theme.ts";

/**
 * Words at the left and one control at the right end, on the line where the
 * page's arrows and switches end. Where the words need the width, as at 200%
 * on a phone, the control stands under them, still at the right end. What
 * takes a whole thing away always stands so, and nobody looks for it in two
 * places.
 *
 * `value` is for words that are a short value the control changes, such as
 * two times. They wrap in the room beside it, in lines of one length, so no
 * lone "PM" stands under a time. The control never goes under them, where it
 * would read as another row's.
 */
export function EndRow(props: { children?: ReactNode; end: ReactNode; value?: boolean }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: `${theme.space(2)}px ${theme.space(3)}px`, minWidth: 0 }}>
      {props.children === undefined ? null : <div style={props.value ? { flex: "1 1 0", minWidth: "min-content", textWrap: "balance" } : { flex: "1 1 180px", minWidth: 0 }}>{props.children}</div>}
      {props.end}
    </div>
  );
}
