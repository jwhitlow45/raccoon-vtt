import { useId, type ComponentProps, type CSSProperties } from "react";
import { DraftNumber } from "../../features/tokens/ui.tsx";
import { KEY_REPEATS } from "../../lib/heldKey.ts";
import { theme } from "../../lib/theme.ts";
import { useHeld } from "../Held.tsx";
import { Icon } from "../Icon.tsx";
import { framed, PARTS, wear } from "./look.ts";
import { Faces, type Keys } from "./Press.tsx";

/**
 * Moves one number up or down: a minus, the value and a plus in one frame.
 * The value is a field too, so a far number is typed. A value with no order
 * is a ChooseOne.
 *
 * `words` names each value of a scale people know by its names, such as a
 * creature's size, and takes the field's place. It is as wide as the widest
 * of them from the start, so the plus never moves, and a screen reader hears
 * the new one as it changes. Such a scale moves by one name at a time.
 *
 * `by` is the step where it is not one, and the buttons then say it, as in
 * -5 and +5. `unit` stands after the number inside the frame. At its limit a
 * button is off and keeps the focus, or a held key would lose its place on
 * the last step. `fill` gives the value the room its place has over, so steps
 * under each other are equally wide.
 * `keys` are the shortcuts that do the same as the two buttons.
 *
 * `onPending` and `enterStays` are the field's own (features/tokens/ui.tsx
 * NumberField): what is typed and not yet committed, for a form that saves by
 * its own button, and a focus that stays after Enter.
 */
export function Step(props: { label: string; value: number; onChange(value: number): void; min: number; max: number; unit?: string; fill?: boolean; keys?: { down: Keys; up: Keys }; disabled?: boolean; describedBy?: string; search?: string } & (({ by?: number; words?: undefined } & Pick<ComponentProps<typeof DraftNumber>, "onPending" | "enterStays">) | { by?: undefined; words(value: number): string; onPending?: undefined; enterStays?: undefined })) {
  const { label, value, min, max, by = 1, words } = props;
  const unitId = useId();
  const off = useHeld(props.disabled);
  const button = (sign: 1 | -1) => {
    const next = Math.min(max, Math.max(min, value + sign * by));
    const atLimit = !off && next === value;
    const keys = sign < 0 ? props.keys?.down : props.keys?.up;
    const { style, ...marks } = wear("step", off || atLimit ? "off" : "rest");
    return (
      <button
        type="button"
        {...marks}
        aria-label={`${label} ${sign < 0 ? "minus" : "plus"}${words ? "" : ` ${by}`}`}
        disabled={off}
        aria-disabled={atLimit ? true : undefined}
        aria-keyshortcuts={keys?.aria}
        title={keys?.title}
        onClick={() => {
          if (!atLimit) props.onChange(next);
        }}
        style={{ ...style, ...PART }}
      >
        {by === 1 || words ? <Icon name={sign < 0 ? "minus" : "plus"} size="sm" /> : `${sign < 0 ? "\u2212" : "+"}${by}`}
      </button>
    );
  };
  const line = <span aria-hidden style={{ flex: "none", width: theme.line.border, backgroundColor: (off ? PARTS.frameOff : PARTS.frame).borderColor }} />;
  const describedBy = [props.unit ? unitId : null, props.describedBy].filter(Boolean).join(" ") || undefined;
  const field = (joined: CSSProperties, align: "center" | "right") => (
    <DraftNumber
      label={label}
      value={value}
      min={min}
      max={max}
      disabled={props.disabled}
      describedBy={describedBy}
      onCommit={(n) => {
        if (n !== null) props.onChange(n);
      }}
      onPending={props.onPending}
      enterStays={props.enterStays}
      search={props.search}
      align={align}
      joined={joined}
    />
  );
  return (
    <div role="group" aria-label={label} {...(words ? { "aria-describedby": describedBy, "data-search": props.search } : null)} style={{ display: props.fill ? "flex" : "inline-flex", maxWidth: "100%" }}>
      <div {...KEY_REPEATS} data-kind-frame="" style={{ ...framed(off === true), display: "inline-flex", alignItems: "stretch", ...(props.fill ? { flex: 1, minWidth: 0 } : null) }}>
        {button(-1)}
        {line}
        {words ? (
          <span role="status" style={{ ...NAMED, ...(props.fill ? GROWS : null), color: off ? theme.color.textDisabled : undefined }}>
            <Faces face={{ words: words(value) }} others={scale(min, max).map((v) => ({ words: words(v) }))} />
          </span>
        ) : props.unit ? (
          <label style={{ ...WITH_UNIT, ...(props.fill ? GROWS : null) }}>
            {field(BEFORE_UNIT, "right")}
            <span id={unitId} style={{ color: off ? theme.color.textDisabled : undefined, fontWeight: theme.weight.bold }}>
              {props.unit}
            </span>
          </label>
        ) : (
          field({ ...VALUE, ...(props.fill ? GROWS : null) }, "center")
        )}
        {line}
        {button(1)}
      </div>
    </div>
  );
}

/** Every value of a scale of names. */
function scale(min: number, max: number): number[] {
  return Array.from({ length: max - min + 1 }, (_, i) => min + i);
}

/** A value in words, on the field's ground and at its weight. */
const NAMED: CSSProperties = { flex: "0 1 auto", minWidth: 36, display: "grid", placeItems: "center", padding: `0 ${theme.space(2)}px`, textAlign: "center", fontWeight: theme.weight.bold, overflowWrap: "break-word", lineHeight: theme.leading.tight };
/**
 * The fill under a mouse stops at the edge, where the frame's line lies. In
 * the narrowest column, a phone at 200%, the two buttons give way before the
 * value does, and are still 60 px wide on the screen.
 */
const PART: CSSProperties = { backgroundClip: "padding-box", flex: "0 1 auto", width: theme.touch, minWidth: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", fontVariantNumeric: "tabular-nums" };
/** The value draws no box of its own, since the frame is around all three, and its ring lies inside the frame. It keeps room for three digits. */
const VALUE: CSSProperties = { flex: "0 1 auto", width: 56, minWidth: 36, padding: 0, border: "none", borderRadius: 0, background: "transparent", fontWeight: theme.weight.bold, ["--rvtt-ring-offset" as string]: "-4px" };
/** The number and its unit as one value. A press on the unit is a press on the field. The room at the end makes up for the digits a short number leaves free, so "0 ft" and "100 ft" both look centered. */
const WITH_UNIT: CSSProperties = { flex: "0 1 auto", minWidth: 0, display: "flex", alignItems: "center", justifyContent: "center", gap: theme.space(1), paddingInlineEnd: theme.space(5) };
/** Its digits end at the unit, which so stays where it is as they are typed. */
const BEFORE_UNIT: CSSProperties = { ...VALUE, width: 36 };
const GROWS: CSSProperties = { flexGrow: 1 };
