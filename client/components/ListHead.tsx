import type { ReactNode } from "react";
import { theme } from "../lib/theme.ts";

/**
 * A list's heading: its name, a muted count or total after it, and a
 * button at its end, which wraps under them where the row is short, as at
 * 320 px at 130%, never over the count. It reads as a Part's title does,
 * which has no button beside it.
 *
 * `search` is the room search's anchor id (features/search/entry.ts), and
 * lets the heading take focus from script, where the search lands.
 */
export function ListHead(props: { children: ReactNode; detail?: ReactNode; action?: ReactNode; id?: string; search?: string }) {
  return (
    <div data-list-head="" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: theme.space(2), rowGap: theme.space(1), minHeight: theme.touch, minWidth: 0 }}>
      <h3
        id={props.id}
        data-search={props.search}
        tabIndex={props.search ? -1 : undefined}
        style={{ margin: 0, flex: "1 1 auto", minWidth: 0, fontSize: theme.font.input, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight, overflowWrap: "anywhere" }}
      >
        {props.children}
        {props.detail !== undefined ? <span style={{ marginLeft: theme.space(2), fontWeight: theme.weight.regular, fontSize: theme.font.body14, color: theme.color.textMuted, fontVariantNumeric: "tabular-nums" }}>{props.detail}</span> : null}
      </h3>
      {props.action}
    </div>
  );
}
