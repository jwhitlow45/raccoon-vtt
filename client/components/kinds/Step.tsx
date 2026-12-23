import { useId, type CSSProperties } from "react";
import { DraftNumber } from "../../features/tokens/ui.tsx";
import { KEY_REPEATS } from "../../lib/heldKey.ts";
import { theme } from "../../lib/theme.ts";
import { useHeld } from "../Held.tsx";
import { Icon } from "../Icon.tsx";
import { framed, PARTS, wear } from "./look.ts";

/**
 * Moves one number up or down: a minus, the value and a plus in one frame.
 * The value is a field too, so a far number is typed. A value with no order
 * is a ChooseOne.
 *
 * `by` is the step where it is not one, and the buttons then say it, as in
 * -5 and +5. `unit` stands after the frame. At its limit a button is off and
 * keeps the focus, or a held key would lose its place on the last step.
 */
export function Step(props: { label: string; value: number; onChange(value: number): void; min: number; max: number; by?: number; unit?: string; disabled?: boolean; describedBy?: string; search?: string }) {
  const { label, value, min, max, by = 1 } = props;
  const unitId = useId();
  const off = useHeld(props.disabled);
  const button = (sign: 1 | -1) => {
    const next = Math.min(max, Math.max(min, value + sign * by));
    const atLimit = !off && next === value;
    const { style, ...marks } = wear("step", off || atLimit ? "off" : "rest");
    return (
      <button
        type="button"
        {...marks}
        aria-label={`${label} ${sign < 0 ? "minus" : "plus"} ${by}`}
        disabled={off}
        aria-disabled={atLimit ? true : undefined}
        onClick={() => {
          if (!atLimit) props.onChange(next);
        }}
        style={{ ...style, ...PART }}
      >
        {by === 1 ? <Icon name={sign < 0 ? "minus" : "plus"} size="sm" /> : `${sign < 0 ? "\u2212" : "+"}${by}`}
      </button>
    );
  };
  const line = <span aria-hidden style={{ flex: "none", width: theme.line.border, backgroundColor: (off ? PARTS.frameOff : PARTS.frame).borderColor }} />;
  return (
    <div role="group" aria-label={label} style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2), maxWidth: "100%" }}>
      <div {...KEY_REPEATS} data-kind-frame="" style={{ ...framed(off === true), display: "inline-flex", alignItems: "stretch" }}>
        {button(-1)}
        {line}
        <DraftNumber
          label={label}
          value={value}
          min={min}
          max={max}
          disabled={props.disabled}
          describedBy={[props.unit ? unitId : null, props.describedBy].filter(Boolean).join(" ") || undefined}
          onCommit={(n) => {
            if (n !== null) props.onChange(n);
          }}
          search={props.search}
          align="center"
          joined={VALUE}
        />
        {line}
        {button(1)}
      </div>
      {props.unit ? (
        <span id={unitId} style={{ color: off ? theme.color.textDisabled : theme.color.textMuted, fontSize: theme.font.small }}>
          {props.unit}
        </span>
      ) : null}
    </div>
  );
}

/**
 * The fill under a mouse stops at the edge, where the frame's line lies. In
 * the narrowest column, a phone at 200%, the two buttons give way before the
 * value does, and are still 60 px wide on the screen.
 */
const PART: CSSProperties = { backgroundClip: "padding-box", flex: "0 1 auto", width: theme.touch, minWidth: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", fontVariantNumeric: "tabular-nums" };
/** The value draws no box of its own, since the frame is around all three, and its ring lies inside the frame. It keeps room for three digits. */
const VALUE: CSSProperties = { flex: "0 1 auto", width: 56, minWidth: 36, padding: 0, border: "none", borderRadius: 0, background: "transparent", fontWeight: theme.weight.bold, ["--rvtt-ring-offset" as string]: "-4px" };
