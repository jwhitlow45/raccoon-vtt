import type { CSSProperties, ReactNode } from "react";
import { theme } from "../lib/theme.ts";

const LINE: CSSProperties = { paddingBlock: theme.space(1), minWidth: 0 };
const RULED: CSSProperties = { ...LINE, borderTop: `${theme.line.border}px solid ${theme.color.border}` };

/**
 * A setting that does not fold in a list of settings that do: under the rule
 * a Fold draws, with as much room over and under it as a folded line has, so
 * a switch and a fold read as two lines of one list. `first` leaves the rule
 * out at the top of a page.
 */
export function ListLine(props: { first?: boolean; children: ReactNode }) {
  return <div style={props.first ? LINE : RULED}>{props.children}</div>;
}
