import type { CSSProperties } from "react";
import { theme } from "../lib/theme.ts";
import { wear } from "./kinds/look.ts";

/** A chip's box in the top bar (docs/design/design-v1-visual.md 3.2), which is lower than what takes its tap. */
export const CHIP_PX = 28;

/** What takes a chip's tap: as tall as every target, and nothing of it is drawn. With the class its box shows a mouse and a press anywhere on it (globals.css). */
export const CHIP_CLASS = "rvtt-chip";
export const CHIP_TARGET: CSSProperties = {
  flex: "none",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  height: theme.touch,
  padding: 0,
  background: "transparent",
  border: 0,
  color: theme.color.text,
  cursor: "pointer",
  font: "inherit",
};

/**
 * A chip's box, in the look of what its tap does: an Act, an Open with a
 * caret, whose edge is bright while it is open, or a Go with an arrow. Its
 * corners are square: a round box is a tag, which only says something.
 * `alert` is what the table must not miss, in red.
 */
export function chipBox(kind: "act" | "open" | "go", layout: CSSProperties, { open = false, alert = false }: { open?: boolean; alert?: boolean } = {}) {
  const { style, ...marks } = wear(kind, open ? "chosen" : "rest");
  return {
    ...marks,
    style: {
      ...style,
      ...(alert ? RED : null),
      display: "flex",
      alignItems: "center",
      gap: theme.space(1),
      minWidth: 0,
      minHeight: 0,
      paddingBlock: 0,
      boxSizing: "border-box" as const,
      height: CHIP_PX,
      borderRadius: theme.radius.sm,
      fontSize: theme.font.small,
      fontWeight: theme.weight.bold,
      whiteSpace: "nowrap" as const,
      ...layout,
    },
  };
}

const RED = Object.fromEntries([
  ["borderColor", theme.color.danger],
  ["color", theme.color.dangerText],
  ...["hover", "press"].flatMap((at) => [[`--kind-${at}-edge`, theme.color.danger], [`--kind-${at}-words`, theme.color.dangerText]]),
]) as CSSProperties;
