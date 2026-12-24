import type { ReactNode } from "react";
import { theme } from "../../lib/theme.ts";

/**
 * Words, or with `controls` some controls, at the left and one control at the right end, on the line where the
 * page's arrows and switches end. Where the words need the width, as at 200%
 * on a phone, the control stands under them, still at the right end. What
 * takes a whole thing away always stands so, and nobody looks for it in two
 * places.
 */
export function EndRow(props: { children?: ReactNode; controls?: boolean; end: ReactNode }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: `${theme.space(2)}px ${theme.space(3)}px`, minWidth: 0 }}>
      {props.children === undefined ? null : <div style={{ flex: props.controls ? "1 1 auto" : "1 1 180px", minWidth: 0 }}>{props.children}</div>}
      {props.end}
    </div>
  );
}
