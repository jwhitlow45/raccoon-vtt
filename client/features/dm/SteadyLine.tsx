import type { CSSProperties, ReactNode } from "react";
import { theme } from "../../lib/theme.ts";

/**
 * A quiet line under what it is about, whose words change with a tap. It
 * keeps the room of its `other` words, so a line more or less at a narrow
 * width never moves what stands under it. A screen reader hears the new
 * words as they come.
 */
export function SteadyLine(props: { children: ReactNode; other: ReactNode; strong?: boolean }) {
  return (
    <span style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", minWidth: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, overflowWrap: "break-word" }}>
      <span role="status" style={{ ...CELL, color: props.strong ? theme.color.text : theme.color.textMuted }}>
        {props.children}
      </span>
      <span aria-hidden style={{ ...CELL, visibility: "hidden" }}>
        {props.other}
      </span>
    </span>
  );
}

const CELL: CSSProperties = { gridArea: "1 / 1", minWidth: 0 };
