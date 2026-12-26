import type { ReactNode } from "react";
import { theme } from "../../lib/theme.ts";

/**
 * Small words that stand on a picture, such as a library tile's "In use" or
 * a document's "3 pages". They have the solid fill that a Tag
 * (components/Tag.tsx) does without, or they would not read on every
 * picture. They wrap rather than run past a narrow tile. `end` sets them at
 * the tile's right.
 */
export function PictureMark(props: { end?: boolean; children: ReactNode }) {
  return (
    <span
      style={{
        marginLeft: props.end ? "auto" : 0,
        maxWidth: "100%",
        padding: `2px ${theme.space(1)}px`,
        borderRadius: theme.radius.sm,
        background: theme.color.bg,
        color: theme.color.textMuted,
        fontSize: theme.font.tiny,
        fontWeight: theme.weight.strong,
        lineHeight: theme.leading.tight,
        textAlign: props.end ? "right" : "left",
        overflowWrap: "anywhere",
      }}
    >
      {props.children}
    </span>
  );
}
