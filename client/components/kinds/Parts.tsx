import { useContext, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { GAPS, KIND_SIZES } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { FoldAroundContext, type FoldAround } from "../foldMark.ts";
import { useOpenedInView } from "../openedInView.ts";
import { OpenLine } from "./Open.tsx";
import type { OwnIcon } from "./signs.ts";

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
  return <div data-column="" style={column(GAPS.sections)}>{props.children}</div>;
}

/**
 * One section: a title, a line that says what the section is about, and its
 * groups. Without a title it is the page's first section, whose name is the
 * page's.
 *
 * `search` is the room search's anchor id (features/search/entry.ts). It
 * stands on the title, which takes focus from script, so the search lands on
 * the section's name: on a box around the section it would land in the first
 * control, and a field there brings a phone's keyboard up.
 */
export function Part(props: { title?: string; about?: ReactNode; level?: 2 | 3 | 4; search?: string; children: ReactNode }) {
  const id = useId();
  const Heading = `h${props.level ?? 3}` as const;
  const groups = <div data-column="" style={column(GAPS.groups)}>{props.children}</div>;
  if (props.title === undefined) return groups;
  return (
    <section aria-labelledby={id} style={column(GAPS.group)}>
      <div style={column(GAPS.label)}>
        <Heading id={id} data-search={props.search} tabIndex={props.search ? -1 : undefined} style={{ margin: 0, fontSize: theme.font.input, fontWeight: theme.weight.strong, lineHeight: theme.leading.tight, overflowWrap: "break-word" }}>
          {props.title}
        </Heading>
        {props.about ? <div style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted, overflowWrap: "break-word" }}>{props.about}</div> : null}
      </div>
      {groups}
    </section>
  );
}

/**
 * A section that folds: a line over it, its title with the arrow at the end
 * (OpenLine), and its groups while it is open. `value` says what it holds
 * while it is shut, and `cut` holds that to one line (OpenLine). Several
 * stand in one plain box: they have no gap, since the line between two of
 * them parts them.
 *
 * `keep` leaves what is inside mounted while it is shut, only hidden, for
 * what must not start again: a countdown, a list that is fetched, words half
 * typed. A form that asks before it goes (useLeaveAsk.tsx) is kept without
 * it, while it holds something.
 *
 * A press that opens it at a page's foot scrolls what it opened into view.
 */
export function Fold(props: { title: string; open: boolean; onToggle(): void; value?: string; cut?: boolean; icon?: OwnIcon; level?: 2 | 3 | 4; keep?: boolean; disabled?: boolean; search?: string; children: ReactNode }) {
  const { open } = props;
  const body = useId();
  const outer = useContext(FoldAroundContext);
  const [holds, setHolds] = useState<ReadonlySet<symbol>>(NO_FORMS);
  const keep = props.keep || holds.size > 0;
  const latest = useRef(props);
  latest.current = props;
  const around = useMemo<FoldAround>(
    () => ({
      keep(key, on) {
        setHolds((was) => (was.has(key) === on ? was : new Set(on ? [...was, key] : [...was].filter((other) => other !== key))));
        outer?.keep(key, on);
      },
      open() {
        if (!latest.current.open) latest.current.onToggle();
        outer?.open();
      },
    }),
    [outer],
  );
  const { whole, pressing } = useOpenedInView<HTMLDivElement>(open);
  const toggle = () => {
    pressing();
    props.onToggle();
  };
  return (
    <div ref={whole} style={{ borderTop: `${theme.line.border}px solid ${theme.color.border}`, minWidth: 0 }}>
      <OpenLine open={open} onClick={toggle} controls={body} value={props.value} cut={props.cut} icon={props.icon} level={props.level} disabled={props.disabled} search={props.search}>
        {props.title}
      </OpenLine>
      {open || keep ? (
        // The header taps, so its first control stands clear of it as any two do. A display of ours would win over the browser's rule for `hidden`.
        <div id={body} data-column="" hidden={!open} style={open ? { ...column(GAPS.groups), paddingTop: KIND_SIZES.between, paddingBottom: GAPS.groups } : undefined}>
          <FoldAroundContext.Provider value={around}>{props.children}</FoldAroundContext.Provider>
        </div>
      ) : null}
    </div>
  );
}
const NO_FORMS: ReadonlySet<symbol> = new Set();

/**
 * Things that belong together: a list and the Add under it, a field and what
 * fills it in. `dense` is for sets of small equal boxes, rows of creatures
 * in a fight and the card over the map.
 */
export function Together(props: { children: ReactNode; dense?: boolean; label?: string }) {
  return (
    <div data-column="" data-together="" role={props.label ? "group" : undefined} aria-label={props.label} style={column(props.dense ? GAPS.dense : GAPS.group)}>
      {props.children}
    </div>
  );
}
