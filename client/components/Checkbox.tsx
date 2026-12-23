import { useId, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import { ACCENT_FILL } from "./looks.ts";
import { theme } from "../lib/theme.ts";
import { useHeld } from "./Held.tsx";

/**
 * A native checkbox at 22 px in a full-width row, so the whole line is the
 * 44 px target (docs/design/design-v1-visual.md 2.3 and 3.7). For picking several
 * items in a list, a filter, and options of a form that a button then
 * submits: placing monsters, a journal page's secret block, a pin's DM
 * only, a roll request's "Players see" options. A setting that takes
 * effect at once is a Switch instead.
 *
 * The box takes the accent through `accentColor`, and `color-scheme: dark`
 * (globals.css) draws an unchecked one dark, where it used to be a white
 * square. `indeterminate` shows a mixed state, such as a setting that
 * differs across the selected tokens.
 *
 * `aria-disabled` keeps a tick that cannot be taken away now, such as the
 * last of a pick that cannot be left empty (docs/design/design-v1-look-pass-2.md
 * 2.7): the disabled look, and a click, Space or a tap that changes
 * nothing and leaves focus where it is. Native `disabled` would drop it
 * from the focus order, so a keyboard could neither reach it nor read the
 * `help` that says why.
 */
export function Checkbox(props: {
  ref?: Ref<HTMLInputElement>;
  label: ReactNode;
  help?: ReactNode;
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  "aria-disabled"?: boolean;
  onChange(checked: boolean): void;
  name?: string;
  value?: string;
  /** The room search's anchor id (features/search/entry.ts), set as `data-search` on the whole row, whose box the search focuses. */
  search?: string;
}) {
  const id = useId();
  const labelId = useId();
  const helpId = useId();
  const box = useRef<HTMLInputElement | null>(null);
  const indeterminate = props.indeterminate === true;
  const disabled = useHeld(props.disabled);
  const kept = props["aria-disabled"] === true && !disabled;
  const off = disabled || kept;
  const latest = useRef(indeterminate);
  latest.current = indeterminate;
  /*
   * The mixed state has no attribute, only a property of the element, and a
   * click clears it. So it is set again after every render, whatever
   * changed, and once more after a change, for a caller that keeps the
   * state mixed and so does not render again (a refused op).
   */
  useLayoutEffect(() => {
    if (box.current) box.current.indeterminate = latest.current;
  });
  const setRef = (el: HTMLInputElement | null) => {
    box.current = el;
    const outer = props.ref;
    if (typeof outer === "function") outer(el);
    else if (outer) outer.current = el;
  };
  const input = (
    <input
      ref={setRef}
      id={id}
      type="checkbox"
      name={props.name}
      value={props.value}
      checked={props.checked}
      disabled={disabled}
      aria-disabled={kept ? true : undefined}
      // A click on the box or its row would toggle it before React could hold it, so the click itself is cancelled.
      onClick={kept ? (e) => e.preventDefault() : undefined}
      // Named by the label alone, with the help as its description, though the whole row is the label that takes the tap.
      aria-labelledby={props.help ? labelId : undefined}
      aria-describedby={props.help ? helpId : undefined}
      onChange={(e) => {
        const el = e.currentTarget;
        if (kept) return;
        props.onChange(el.checked);
        queueMicrotask(() => {
          el.indeterminate = latest.current;
        });
      }}
      // A ticked or mixed box is filled with the accent, so it rings in the text color (looks.ts).
      style={{ width: BOX, height: BOX, margin: 0, flex: "none", accentColor: theme.color.accent, ...((props.checked || indeterminate) && !off ? ACCENT_FILL : null) }}
    />
  );
  return (
    <label
      htmlFor={id}
      data-search={props.search}
      style={{
        display: "flex",
        alignItems: props.help ? "flex-start" : "center",
        gap: theme.space(3),
        minHeight: theme.touch,
        padding: `${theme.space(1)}px 0`,
        color: off ? theme.color.textDisabled : theme.color.text,
        cursor: off ? "default" : "pointer",
      }}
    >
      {/*
       * With help under it, the box marks the label's first line, not the
       * middle of the label and help together. The box is taller than that
       * line, so centered on the line alone it rose above the row's padding
       * while the help met the padding below, and the row's content stood
       * 0.6 px high, which 200% doubled past a pixel. So the first line takes
       * a band as tall as the box: the box's slot is the band, and the label
       * stands centered in it by its top padding. Both read the label's own
       * line through `lh`, so no length is kept in step with it at any zoom.
       * With no help the slot takes the box's own height and the row centers
       * it. The slot stays either way, so help that comes or goes, as when
       * another device leaves this the last tick, keeps the same input and
       * its focus.
       */}
      <span style={{ flex: "none", display: "flex", alignItems: "center", ...(props.help ? { height: BAND, ...LABEL_TYPE } : null) }}>{input}</span>
      <span style={{ flex: 1, minWidth: 0, display: "grid", gap: theme.space(0.5) }}>
        <span id={labelId} style={{ ...LABEL_TYPE, paddingTop: props.help ? BAND_INSET : undefined }}>
          {props.label}
        </span>
        {props.help ? (
          <span id={helpId} style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: off ? theme.color.textDisabled : theme.color.textMuted }}>
            {props.help}
          </span>
        ) : null}
      </span>
    </label>
  );
}

/** The box's side. */
const BOX = 22;

/** The label's type, which the band's slot takes too, so `1lh` there is the label's line. */
const LABEL_TYPE = { fontSize: theme.font.body14, lineHeight: theme.leading.body } as const;

/** The first line's band with help under it: the box or the label's line, whichever is taller. */
const BAND = `max(${BOX}px, 1lh)`;

/** What the label's first line stands down from the band's top, to share the band's middle with the box. */
const BAND_INSET = `calc((${BAND} - 1lh) / 2)`;
