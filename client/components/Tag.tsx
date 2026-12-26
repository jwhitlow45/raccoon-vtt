import type { ReactNode } from "react";
import { theme } from "../lib/theme.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { TAG_TONES, type TagTone } from "./tones.ts";

export type { TagTone } from "./tones.ts";

/** Between two tags on one line, or a tag and other quiet words, so they read as two. */
export const TAGS_GAP = theme.space(3);

/**
 * A read-only status (docs/design/design-v1-visual.md 2.3): "Healthy", "Online",
 * "Under fog", "Players here", a legendary counter. Plain words in the color
 * of its tone, 13 px weight 600, or 11 px in dense rows. It is not a
 * control, so it has no outline and no fill, which only what takes a press
 * has, and it never wears the accent. With no edge of its own it stands 8 px
 * after a name, and `TAGS_GAP` from another tag.
 */
export function Tag(props: {
  tone?: TagTone;
  dense?: boolean;
  title?: string;
  /**
   * The widest it draws, for a tag that holds a name of any length, such as
   * a character's: past it the text is cut with an ellipsis. A tag never
   * wraps, so an unbroken 80 character name would otherwise run out of its
   * row. Pixels where the tag sits in a part sized by its content, such as
   * a row's trailing slot, or "100%" in a row that wraps. The whole text
   * stays in the page, for a screen reader, and in the tooltip, which is
   * the text itself unless `title` says otherwise.
   */
  cut?: number | "100%";
  /** Before the words, at the text's size, such as `hidden` on a row players do not see (docs/design/design-v1-icons.md 3.1 rule 3). */
  icon?: IconName;
  /** For a control that names the tag in its `aria-describedby`, such as a folded group whose row the tag stands on (Group's `describedBy`). */
  id?: string;
  children: ReactNode;
}) {
  const tone = TAG_TONES[props.tone ?? "muted"];
  const cut = props.cut;
  return (
    <span
      id={props.id}
      title={props.title ?? (cut !== undefined && typeof props.children === "string" ? props.children : undefined)}
      style={{
        display: "inline-flex",
        alignItems: "center",
        flex: cut !== undefined ? "0 1 auto" : "none",
        ...(cut !== undefined ? { minWidth: 0, maxWidth: cut } : {}),
        color: tone.text,
        fontSize: props.dense ? theme.font.tiny : theme.font.small,
        fontWeight: theme.weight.strong,
        lineHeight: theme.leading.tight,
        whiteSpace: "nowrap",
        ...(props.icon ? { gap: theme.space(1) } : null),
      }}
    >
      {props.icon ? <Icon name={props.icon} size={props.dense ? theme.font.tiny : theme.font.small} /> : null}
      {cut !== undefined ? <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{props.children}</span> : props.children}
    </span>
  );
}
