import { useId, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { GAPS } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { Field, Input, Select, TextArea } from "../Field.tsx";
import { useHeld } from "../Held.tsx";
import { Leave } from "./Actions.tsx";
import { lookless, wear } from "./look.ts";

/**
 * What a field adds to the look it has from fieldStyle (components/Field.tsx),
 * which is the kind's own: a brighter edge under a mouse. A wrong one keeps
 * its red edge there. The fields of a token's panels take it too
 * (components/DraftField.tsx).
 */
export function marks(off: boolean, wrong: boolean) {
  const { style, "data-off": _off, ...rest } = wear("type", off || wrong ? "off" : "rest");
  const vars = Object.fromEntries(Object.entries(style).filter(([name]) => name.startsWith("--")));
  return { ...rest, style: vars as CSSProperties };
}

/**
 * Takes words or a number: a dark field with a clear edge, under its label.
 * `hint` says what fits, and `error` takes its place, in red, with the red
 * edge.
 */
export function Type(props: Omit<ComponentProps<typeof Field>, "style" | "className">) {
  return <Field {...lookless(props)} {...marks(useHeld(props.disabled), !!props.error)} />;
}

/**
 * A field named by something else on its line, or by `aria-label`: a number
 * in a row, a search. `tight` is for one that gets a few digits' room at
 * most: its sides then take half of what they do elsewhere. `valueAt` says
 * where in the box the value stands, where that is not its start: the middle
 * for a few letters or a number in a column of them, the end beside a unit.
 *
 * `clear` is a cross at its end while it holds something, by the name it
 * has for a screen reader. The caller empties the field and gives it the
 * focus back.
 */
export function TypeAlone({ tight, valueAt, clear, ...props }: Omit<ComponentProps<typeof Input>, "style" | "className"> & { tight?: boolean; valueAt?: "middle" | "end"; clear?: { name: string; onClear(): void } } & ({ "aria-label": string } | { "aria-labelledby": string } | { id: string })) {
  const look = marks(useHeld(props.disabled), props.error === true);
  const cross = clear !== undefined && props.value !== undefined && props.value !== "";
  const field = (
    <Input
      {...lookless(props)}
      {...look}
      // A number field keeps its own width and a word field takes the line's.
      style={{ ...look.style, ...(tight ? { padding: `0 ${theme.space(1.5)}px` } : null), ...(props.number ? null : { width: "100%" }), ...(valueAt ? { textAlign: valueAt === "middle" ? "center" : "right" } : null), ...(cross ? { paddingRight: theme.touch } : null) }}
    />
  );
  if (clear === undefined) return field;
  return (
    <div style={{ position: "relative", minWidth: 0 }}>
      {field}
      {cross ? (
        <div style={{ position: "absolute", top: 0, right: 0 }}>
          <Leave sign="close" disabled={props.disabled} onClick={clear.onClear}>
            {clear.name}
          </Leave>
        </div>
      ) : null}
    </div>
  );
}

/** A label over a control that has none of its own, 4 px apart, so they read as one thing. Beside a taller field, as one with an error under it, the control keeps to its label and so to the other field's line. */
function Labeled(props: { label: string; hint?: ReactNode; error?: string | null; search?: string; children(ids: { id: string; "aria-describedby"?: string }): ReactNode }) {
  const id = useId();
  const hintId = `${id}-hint`;
  const line = props.error || props.hint;
  return (
    <div data-search={props.search} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", alignContent: "start", gap: GAPS.label }}>
      <label htmlFor={id} style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>
        {props.label}
      </label>
      {props.children({ id, "aria-describedby": line ? hintId : undefined })}
      {line ? (
        <div id={hintId} role={props.error ? "alert" : undefined} style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: props.error ? theme.color.dangerText : theme.color.textMuted }}>
          {line}
        </div>
      ) : null}
    </div>
  );
}

type OverLabel = { label: string; hint?: ReactNode; error?: string | null; search?: string };
/** Its name where the line or the title over it already says it: by `aria-label`, or by a label that names its `id`. It then has nothing over it and nothing under it, so `error` only gives it the red edge, and the words stand beside it. */
type NoLabel = { label?: undefined; hint?: undefined; error?: boolean; search?: string } & ({ "aria-label": string } | { id: string });

/** A field of several lines. `copied` is for a text pasted whole from somewhere else, in letters of one width, so its columns and its brackets stay in line. */
export function TypeLong(props: Omit<ComponentProps<typeof TextArea>, "style" | "className" | "error"> & { copied?: boolean } & (OverLabel | NoLabel)) {
  const { label, hint, error, search, copied, ...rest } = lookless(props);
  const { style, ...look } = marks(useHeld(props.disabled), !!error);
  const shown: CSSProperties = { ...style, width: "100%", ...(copied ? { fontFamily: theme.font.mono } : null) };
  if (label === undefined) return <TextArea {...rest} {...look} error={!!error} data-search={search} style={shown} />;
  return (
    <Labeled label={label} hint={hint} error={error} search={search}>
      {(ids) => <TextArea {...rest} {...ids} {...look} error={!!error} style={shown} />}
    </Labeled>
  );
}

/**
 * A Choose one of more than six, or of long names: the browser's own list,
 * the best picker there is on a phone. Under its label it fills its column.
 * On a line with others it has an `aria-label` alone, and is as wide as its
 * longest name. `tight` is for one in the top bar, whose sides then take as
 * much as those of a chip beside it.
 */
export function ChooseLong(props: Omit<ComponentProps<typeof Select>, "style" | "className" | "error"> & { tight?: boolean } & (OverLabel | NoLabel)) {
  const { label, hint, error, search, tight, ...rest } = lookless(props);
  const { style, ...look } = marks(useHeld(props.disabled), !!error);
  const shown: CSSProperties = { ...style, ...(tight ? { padding: `0 ${theme.space(2)}px` } : null) };
  if (label === undefined) return <Select {...rest} {...look} error={!!error} search={search} style={{ ...shown, minWidth: 0, maxWidth: "100%" }} />;
  return (
    <Labeled label={label} hint={hint} error={error} search={search}>
      {(ids) => <Select {...rest} {...ids} {...look} error={!!error} style={{ ...shown, width: "100%" }} />}
    </Labeled>
  );
}
