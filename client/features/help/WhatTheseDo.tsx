import { Button } from "../../components/Button.tsx";
import { Popover, usePopover } from "../../components/Popover.tsx";
import { POPOVER_TEXT } from "../../components/Term.tsx";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { usePopoverFrame, ValueChip } from "../measure/controls.tsx";
import { termMeaning, termName, WHAT_THESE_DO, type TermId } from "./terms.ts";

/**
 * What the buttons on a surface do, for someone who has not met them: each
 * one's name and its meaning, for those that show now and no others. A
 * button cannot be a term (components/Term.tsx), since its press acts, and
 * a tooltip needs a mouse.
 */

/** The meanings alone, in the surface's order. */
export function Meanings(props: { terms: readonly TermId[] }) {
  const role = useRoomView((s) => s.you?.role ?? null);
  return (
    <dl style={{ ...POPOVER_TEXT, margin: 0, display: "grid", gap: theme.space(2), maxWidth: theme.layout.listCap }}>
      {props.terms.map((term) => (
        <div key={term} data-meaning={term}>
          <dt style={{ fontWeight: theme.weight.bold }}>{termName(term)}</dt>
          <dd style={{ margin: 0 }}>{termMeaning(term, role)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** At the foot of a token's window. Nothing where none of its buttons need explaining. */
export function WhatTheseDo(props: { terms: readonly TermId[] }) {
  const handle = usePopover({ kind: "dialog" });
  const frame = usePopoverFrame();
  if (props.terms.length === 0) return null;
  return (
    <div style={{ display: "flex" }}>
      {/* Its name says whose buttons, since the Ruler's row has one too. */}
      <Button variant="quiet" size="sm" {...handle.anchorProps} expanded={handle.open} aria-label={`${WHAT_THESE_DO}, token buttons`}>
        {WHAT_THESE_DO}
      </Button>
      <Popover handle={handle} side="above" flip bound={frame.bound} title={WHAT_THESE_DO}>
        <Meanings terms={props.terms} />
      </Popover>
    </div>
  );
}

const CHIP = [{ key: "words", words: WHAT_THESE_DO }] as const;

/** In a tool's options, as the row's other popovers open: a chip, or in ⋯ the meanings under their heading. */
export function WhatTheseDoChip(props: { terms: readonly TermId[] }) {
  return (
    <ValueChip label={WHAT_THESE_DO} kind="setting" plain value="words" options={CHIP}>
      <Meanings terms={props.terms} />
    </ValueChip>
  );
}
