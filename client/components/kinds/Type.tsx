import { useId, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { GAPS } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { Field, Input, Select, TextArea } from "../Field.tsx";
import { useHeld } from "../Held.tsx";
import { lookless, wear } from "./look.ts";

/**
 * What a field adds to the look it has from fieldStyle (components/Field.tsx),
 * which is the kind's own: a brighter edge under a mouse. A wrong one keeps
 * its red edge there. The fields of a token's panels take it too
 * (features/tokens/ui.tsx).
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
 * most: its sides then take half of what they do elsewhere.
 */
export function TypeAlone({ tight, ...props }: Omit<ComponentProps<typeof Input>, "style" | "className"> & { tight?: boolean } & ({ "aria-label": string } | { "aria-labelledby": string } | { id: string })) {
  const look = marks(useHeld(props.disabled), props.error === true);
  // A number field keeps its own width and a word field takes the line's.
  return <Input {...lookless(props)} {...look} style={{ ...look.style, ...(tight ? { padding: `0 ${theme.space(1.5)}px` } : null), ...(props.number ? null : { width: "100%" }) }} />;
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
/** Its name where the line or the title over it already says it. It then has nothing over it and nothing under it. */
type NoLabel = { label?: undefined; "aria-label": string; hint?: undefined; error?: undefined; search?: string };

/** A field of several lines. */
export function TypeLong(props: Omit<ComponentProps<typeof TextArea>, "style" | "className" | "error"> & (OverLabel | NoLabel)) {
  const { label, hint, error, search, ...rest } = lookless(props);
  const look = marks(useHeld(props.disabled), !!error);
  if (label === undefined) return <TextArea {...rest} {...look} data-search={search} style={{ ...look.style, width: "100%" }} />;
  return (
    <Labeled label={label} hint={hint} error={error} search={search}>
      {(ids) => <TextArea {...rest} {...ids} {...look} error={!!error} style={{ ...look.style, width: "100%" }} />}
    </Labeled>
  );
}

/**
 * A Choose one of more than six, or of long names: the browser's own list,
 * the best picker there is on a phone. Under its label it fills its column.
 * On a line with others it has an `aria-label` alone, and is as wide as its
 * longest name.
 */
export function ChooseLong(props: Omit<ComponentProps<typeof Select>, "style" | "className" | "error"> & (OverLabel | NoLabel)) {
  const { label, hint, error, search, ...rest } = lookless(props);
  const look = marks(useHeld(props.disabled), !!error);
  if (label === undefined) return <Select {...rest} {...look} search={search} style={{ ...look.style, minWidth: 0, maxWidth: "100%" }} />;
  return (
    <Labeled label={label} hint={hint} error={error} search={search}>
      {(ids) => <Select {...rest} {...ids} {...look} error={!!error} style={{ ...look.style, width: "100%" }} />}
    </Labeled>
  );
}
