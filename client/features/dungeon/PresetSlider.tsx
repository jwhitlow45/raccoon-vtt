import { useId, type KeyboardEvent, type ReactNode } from "react";
import { useHeld } from "../../components/Held.tsx";
import { ChooseOne, type LineWidth } from "../../components/kinds/index.ts";
import { Help } from "../../components/Panel.tsx";
import { theme } from "../../lib/theme.ts";

/** A slider's named mark, which a tap or Page Up and Page Down jump to. Its label is one short word, since all stand on one line. */
export type Preset = { value: number; label: string };

/** About as wide as the browsers draw a slider's thumb. The middle of it stops half of this short of the slider's ends. */
const THUMB = 16;

/**
 * How wide each mark's name is, so that the ones between the ends stand in
 * the middle under their marks: a name reaches as far past its mark as
 * before it. The last takes what is left.
 */
export function markWidths(presets: readonly Preset[], min: number, max: number): LineWidth[] {
  const at = presets.map((p) => (p.value - min) / (max - min));
  const edges = [0];
  for (let i = 1; i < at.length; i++) {
    const [mark, next] = [at[i - 1]!, at[i]!];
    const even = i === 1 ? (mark + next) / 2 : 2 * mark - edges[i - 1]!;
    // It never reaches the next mark, however far apart the two before it are.
    edges.push(even < next ? even : (mark + next) / 2);
  }
  edges.push(1);
  return at.map((_, i) => {
    const share = edges[i + 1]! - edges[i]!;
    const ends = (i === 0 ? 1 : 0) + (i === at.length - 1 ? 1 : 0);
    // By the cube, so that nearly all of what a narrow line lacks comes from the wide ones.
    return { is: `calc(${share} * (100% - ${THUMB}px) + ${(ends * THUMB) / 2}px)`, gives: Math.ceil((10 * share) ** 3) };
  });
}

/**
 * A choice along a scale with named marks (D-261102-833): the app's range
 * input, which steps with the arrows and goes to its ends with Home and
 * End, with its value said in words beside its name and to a screen reader
 * (aria-valuetext), and the marks' names in one frame under it, a Choose one
 * that has none picked while the value lies between two. Each name stands
 * under its mark, or as near as a fingertip's width allows. A tap on a name
 * jumps there, and Page Up and Page Down jump to the next mark either way,
 * so the guiding values stay one move away however fine the steps.
 */
export function PresetSlider(props: {
  name: string;
  value: number;
  min: number;
  max: number;
  step: number;
  presets: readonly Preset[];
  /** The value in words, such as "About 3 rooms of 12 off flat ground". */
  words: string;
  help?: ReactNode;
  onChange(value: number): void;
}) {
  const id = useId();
  const helpId = useId();
  const ticksId = useId();
  const disabled = useHeld();
  const color = disabled ? theme.color.textDisabled : theme.color.text;
  const jump = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "PageUp" && e.key !== "PageDown") return;
    e.preventDefault();
    const up = e.key === "PageUp";
    const marks = props.presets.map((p) => p.value).sort((a, b) => a - b);
    const next = up ? marks.find((v) => v > props.value) : marks.reverse().find((v) => v < props.value);
    if (next !== undefined) props.onChange(next);
  };
  return (
    <div style={{ display: "grid", gap: theme.space(1), minWidth: 0 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: theme.space(3), minWidth: 0 }}>
        <label htmlFor={id} style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong, color }}>
          {props.name}
        </label>
        {/* The input says the same words as its value, so a screen reader hears them once. */}
        <span aria-hidden style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: disabled ? theme.color.textDisabled : theme.color.textMuted, fontVariantNumeric: "tabular-nums" }}>
          {props.words}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        list={ticksId}
        disabled={disabled}
        aria-valuetext={props.words}
        aria-describedby={props.help ? helpId : undefined}
        onChange={(e) => props.onChange(Number(e.target.value))}
        onKeyDown={jump}
        style={{ width: "100%", minWidth: 0, height: theme.touch, margin: 0, accentColor: disabled ? theme.color.textDisabled : theme.color.accent }}
      />
      <datalist id={ticksId}>
        {props.presets.map((p) => (
          <option key={p.value} value={p.value} />
        ))}
      </datalist>
      {/* Between two marks none is picked. */}
      <ChooseOne fill="line" widths={markWidths(props.presets, props.min, props.max)} label={`${props.name} marks`} value={props.presets.some((p) => p.value === props.value) ? props.value : null} choices={props.presets} onChange={props.onChange} />
      {props.help ? <Help id={helpId}>{props.help}</Help> : null}
    </div>
  );
}
