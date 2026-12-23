import { useId, type CSSProperties, type ReactNode } from "react";
import { accessibleName, nameShowing } from "../lib/a11y.ts";
import { theme } from "../lib/theme.ts";
import { choiceLook } from "./looks.ts";
import { useMeasuring } from "./measuring.ts";
import { Help } from "./Panel.tsx";
import { useHeld } from "./Held.tsx";

export type SegmentedOption<T extends string | number> = {
  value: T;
  label: ReactNode;
  /** The tooltip, and the name when the label has no words of its own (a glyph or a number, lib/a11y.ts). */
  title?: string;
  /** What it is called where the label is short for it, such as "Temp" for Temporary HP. Read after the label where it does not begin with it (lib/a11y.ts nameShowing). */
  name?: string;
  disabled?: boolean;
  /**
   * Drawn over the pressed look while this option is chosen and enabled,
   * for a choice whose color carries meaning, such as the HP entry's red
   * Damage and green Heal (docs/design/design-v1-visual.md 2.3). A disabled
   * option keeps the disabled look, so "cannot change now" reads the same
   * in every group.
   */
  chosenStyle?: CSSProperties;
  /** The room search's anchor id (features/search/entry.ts) for this option alone, set on its radio, where one option is a result of its own: a creature's Long Rest. */
  search?: string;
};

/**
 * One choice of two to six (docs/design/design-v1-visual.md 2.3): the new scene
 * kind, light, who can read a page, the interface size, the tool modes.
 *
 * Each option is a native `<input type="radio">` lying unseen over its
 * whole option, inside the option's `<label>`, and every input in the
 * group shares one name. Why native radios rather than buttons with a
 * roving tabindex: the browser gives the group one Tab stop, arrow keys
 * that move and choose, and the right announcements, with no key handling
 * to write or test. The input covers its option, so a tap anywhere on it
 * hits the radio and the 44 px target holds, and the focus ring goes on
 * the option through the `.rvtt-choice` rule in globals.css.
 *
 * The group is a `radiogroup` named by `label` (or by the element
 * `labelledBy` names, such as a SettingRow's name), so
 * `getByRole("radiogroup", { name })` and `getByRole("radio", { name })`
 * keep finding it. A tap on the chosen option does nothing, as with any
 * radio.
 */
export function Segmented<T extends string | number>(props: {
  label?: string;
  labelledBy?: string;
  value: T | null;
  options: readonly SegmentedOption<T>[];
  // NoInfer: T comes from the options, so a state setter passed here does not widen it.
  onChange(value: NoInfer<T>): void;
  disabled?: boolean;
  /** Options share the row's width, for a choice that spans a panel. */
  grow?: boolean;
  /**
   * Options split the row's width equally and stay on one line, for a short
   * choice in a narrow place such as the token action bar. `grow` lets each
   * option keep its own width and wrap, which there would break the row
   * into uneven pieces. The side padding shrinks so four labels still fit,
   * and under 210 px, too narrow even so, they go two by two. Six options,
   * such as the six abilities, go three by three where six cannot keep
   * 44 px each (docs/design/design-v1-roll-request.md 4.2). Three options with
   * `wrap`, such as Grid shape, never go two over one: under 220 px they
   * stand one per row (docs/design/design-v1-design-pass.md 4.2). Four with
   * `wrap`, such as Kind of scene, go two by two sooner, under 306 px.
   */
  even?: boolean;
  /** Even options go two by two at any width, for a caller that measured a label too wide for its share of one row, such as the HP entry's modes (features/tokens/entryWords.ts). */
  pairs?: boolean;
  /** Labels wrap inside their option, for a choice that names something of any length, such as a creature. */
  wrap?: boolean;
  /**
   * What the chosen option means, as a Help line under the group that is
   * also its description, so short option words such as "Controlled" keep
   * their meaning for a screen reader too (docs/design/design-v1-look-pass-2.md 2.7).
   */
  description?: ReactNode;
  /** Ids of lines placed elsewhere that also describe the group, such as a setting row's help and why a choice is off. */
  describedBy?: string;
  style?: CSSProperties;
  /** The room search's anchor id (features/search/entry.ts), set as `data-search` on the radio group, whose chosen option the search focuses. */
  search?: string;
}) {
  const name = useId();
  const descriptionId = useId();
  const groupOff = useHeld(props.disabled);
  const described = props.description !== undefined && props.description !== null;
  // A measuring copy draws the options alone: a radio there would join this group's name and uncheck the real choice.
  const measuring = useMeasuring();
  const group = (
    <div
      role="radiogroup"
      aria-label={props.labelledBy ? undefined : props.label}
      aria-labelledby={props.labelledBy}
      aria-describedby={[described ? descriptionId : null, props.describedBy || null].filter(Boolean).join(" ") || undefined}
      aria-disabled={groupOff ? true : undefined}
      data-search={props.search}
      className={props.even ? evenClass(props.options.length, props.wrap === true, props.pairs === true) : undefined}
      style={{ display: "flex", flexWrap: props.even ? "nowrap" : "wrap", gap: theme.space(1), minWidth: 0, ...(props.even || described ? null : props.style) }}
    >
      {props.options.map((o) => {
        const chosen = o.value === props.value;
        const disabled = groupOff || o.disabled === true;
        return (
          <label
            key={String(o.value)}
            className="rvtt-choice"
            title={o.title}
            style={{
              position: "relative",
              flex: props.even ? "1 1 0" : props.grow ? "1 0 auto" : "none",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              minHeight: theme.touch,
              minWidth: theme.touch,
              padding: `0 ${theme.space(props.even ? 1 : 3)}px`,
              borderRadius: theme.radius.md,
              fontSize: theme.font.body14,
              fontWeight: theme.weight.strong,
              ...(props.wrap ? { maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere", textAlign: "center", paddingTop: theme.space(1), paddingBottom: theme.space(1) } : { whiteSpace: "nowrap" }),
              cursor: disabled ? "default" : "pointer",
              ...choiceLook(chosen, disabled),
              ...(chosen && !disabled ? o.chosenStyle : undefined),
            }}
          >
            {measuring ? null : (
              <input
                type="radio"
                name={name}
                value={String(o.value)}
                checked={chosen}
                disabled={disabled}
                data-search={o.search}
                aria-label={optionName(o)}
                onChange={() => props.onChange(o.value)}
                style={{ position: "absolute", inset: 0, width: "100%", height: "100%", margin: 0, opacity: 0, cursor: "inherit" }}
              />
            )}
            {o.label}
          </label>
        );
      })}
    </div>
  );
  // Even options measure the room they share, so where four cannot fit side by side they go two by two (globals.css).
  const choice = props.even ? <div style={{ containerType: "inline-size", minWidth: 0, ...(described ? null : props.style) }}>{group}</div> : group;
  if (!described) return choice;
  // `style` places the whole choice, so with its Help line it goes on the outermost box, even or not.
  return (
    <div style={{ display: "grid", gap: theme.space(1), minWidth: 0, ...props.style }}>
      {choice}
      <Help id={descriptionId}>{props.description}</Help>
    </div>
  );
}

/** An option's name where its label alone does not say it. */
function optionName(o: { label: ReactNode; title?: string; name?: string }): string | undefined {
  if (o.name === undefined) return accessibleName(o.label, o.title);
  return o.name === o.label ? undefined : nameShowing(typeof o.label === "string" ? o.label : "", o.name);
}

/**
 * The class that sets how even options give way on a narrow row
 * (globals.css). Three that wrap their words have a rule of their own:
 * two over one would leave the third alone and twice as wide, so they keep
 * one row while a third of it holds their longest word and else stand one
 * per row. Three that keep each label on one line, such as Who in the trap
 * pane, keep the two by two of the rule for four. Four that wrap go two
 * by two while a quarter of the row would still break their longest word.
 */
export function evenClass(count: number, wrap: boolean, pairs = false): string {
  if (count === 6) return "rvtt-even-choices rvtt-even-six";
  if (count === 3 && wrap) return "rvtt-even-choices rvtt-even-three";
  if (pairs) return "rvtt-even-choices rvtt-even-pairs";
  if (count === 4 && wrap) return "rvtt-even-choices rvtt-even-four";
  return "rvtt-even-choices";
}
