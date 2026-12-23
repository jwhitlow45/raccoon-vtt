import { useId, type CSSProperties, type ReactNode } from "react";
import { GAPS } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";

/*
 * The room between things, which says what belongs together: 24 between the
 * sections of a page (Parts), 16 between the groups of a section (Part), 8
 * inside a group (Together), and 4 from a label or a title to the line that
 * belongs to it. A screen picks a layout part by what its children are to
 * each other, and never writes a gap.
 */

function column(gap: number): CSSProperties {
  // One column no wider than the page: an auto column grows to its widest unbreakable child, and the whole page then scrolls sideways.
  return { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap, minWidth: 0 };
}

/** The sections of a page, a panel or a dialog. */
export function Parts(props: { children: ReactNode }) {
  return <div style={column(GAPS.sections)}>{props.children}</div>;
}

/**
 * One section: a title, a line that says what the section is about, and its
 * groups. Without a title it is the page's first section, whose name is the
 * page's.
 */
export function Part(props: { title?: string; about?: ReactNode; level?: 2 | 3 | 4; children: ReactNode }) {
  const id = useId();
  const Heading = `h${props.level ?? 3}` as const;
  const groups = <div style={column(GAPS.groups)}>{props.children}</div>;
  if (props.title === undefined) return groups;
  return (
    <section aria-labelledby={id} style={column(GAPS.group)}>
      <div style={column(GAPS.label)}>
        <Heading id={id} style={{ margin: 0, fontSize: theme.font.input, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight, overflowWrap: "break-word" }}>
          {props.title}
        </Heading>
        {props.about ? <div style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted, overflowWrap: "break-word" }}>{props.about}</div> : null}
      </div>
      {groups}
    </section>
  );
}

/**
 * Things that belong together: a list and the Add under it, a field and what
 * fills it in. `dense` is for sets of small equal boxes, rows of creatures
 * in a fight and the card over the map.
 */
export function Together(props: { children: ReactNode; dense?: boolean; label?: string }) {
  return (
    <div data-together="" role={props.label ? "group" : undefined} aria-label={props.label} style={column(props.dense ? GAPS.dense : GAPS.group)}>
      {props.children}
    </div>
  );
}
