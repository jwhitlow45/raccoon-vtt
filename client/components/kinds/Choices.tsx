import { Fragment, useId, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { spokenWords, tabKeyIndex } from "../../lib/a11y.ts";
import { CHECK, CHECK_ROOM, GAPS, type EffectName } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { useHeld } from "../Held.tsx";
import { Icon } from "../Icon.tsx";
import { useMeasuring } from "../measuring.ts";
import { addsWords, useTooltip } from "../Tooltip.tsx";
import { CHOICE_SIDES, widthOf } from "./choiceLine.ts";
import { EFFECT_LOOKS, framed, lookless, LOOKS, PARTS, viewLook, wear } from "./look.ts";
import { Words, type OwnProps, type Why } from "./Press.tsx";
import { signHang, SIGNS, type OwnIcon } from "./signs.ts";

const CENTERED: CSSProperties = { display: "inline-flex", alignItems: "center", justifyContent: "center", gap: theme.space(2), textAlign: "center", lineHeight: theme.leading.tight, overflowWrap: "break-word", minWidth: 0 };

/** One of a SwitchView's views, as wide as its words, so the line under it is too. A name too short for a finger, such as Log, stands in the middle of 44 px, and the first view's still starts on the edge. The ring goes around the letters. */
const VIEW: CSSProperties & Record<`--${string}`, string> = {
  minWidth: theme.touch,
  maxWidth: "100%",
  paddingInline: 0,
  borderInlineWidth: 0,
  "--rvtt-ring-offset": "2px",
};

/** A choice of one letter or digit is as wide as a finger too. */
const OPTION: CSSProperties = { ...CENTERED, minWidth: theme.touch, position: "relative", maxWidth: "100%", backgroundClip: "padding-box" };

/**
 * Shows one of several parts in the same place, and sets nothing. A line
 * lies under the one shown. What changes a setting, or what a tap on the map
 * does, is a ChooseOne.
 *
 * One Tab stop, whose arrows move along it and show the part at once. Each
 * part's own box takes `partId(view)` as its id and `role="tabpanel"`. Views
 * that do not fit go onto a second line, so none hides past an edge. More
 * than four wrap by halves, so none ends up alone there.
 *
 * On a narrow line (client/globals.css rvtt-views) more than four stand
 * closer, and `short` stands for a long name. A screen reader hears the whole
 * name at any width.
 *
 * A gray line runs under them all, and the words of the first start where it
 * starts, on the edge of the field or the list under them.
 */
export function SwitchView<V extends string>(props: { label: string; views: readonly { value: V; label: string; short?: string; icon?: OwnIcon; search?: string }[]; value: V; onChange(value: NoInfer<V>): void; partId?(value: V): string }) {
  const { views, value, onChange, partId } = props;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const index = tabKeyIndex(e.key, views.findIndex((v) => v.value === value), views.length);
    const next = index === null ? undefined : views[index];
    if (!next || index === null) return;
    e.preventDefault();
    onChange(next.value);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[index]?.focus();
  };
  const many = views.length > 4;
  const line: CSSProperties = { display: "flex", flexWrap: "wrap", gap: `${GAPS.label}px ${many ? `var(--rvtt-view-gap, ${theme.space(6)}px)` : `${theme.space(6)}px`}`, minWidth: 0 };
  const tabs = views.map((v, i) => {
    const shown = v.value === value;
    const place = i === 0 ? { justifyContent: "flex-start" } : many ? { justifyContent: "var(--rvtt-view-place, center)" } : null;
    return (
      <button key={v.value} type="button" role="tab" {...viewLook(shown, { ...CENTERED, ...VIEW, ...place })} aria-label={v.short === undefined ? undefined : v.label} aria-selected={shown} aria-controls={shown ? partId?.(v.value) : undefined} tabIndex={shown ? 0 : -1} data-search={v.search} onClick={() => onChange(v.value)}>
        {v.icon ? <Icon name={v.icon} size="sm" /> : null}
        <Words>
          {v.short === undefined ? (
            v.label
          ) : (
            <>
              <span className="rvtt-label-long">{v.label}</span>
              <span className="rvtt-label-short">{v.short}</span>
            </>
          )}
        </Words>
      </button>
    );
  });
  const half = Math.ceil(views.length / 2);
  const list = (
    <div role="tablist" aria-label={props.label} onKeyDown={onKeyDown} style={{ ...line, boxShadow: theme.shadow.footLine(theme.color.border) }}>
      {many
        ? [tabs.slice(0, half), tabs.slice(half)].map((some, i) => (
            <div key={i} role="presentation" style={line}>
              {some}
            </div>
          ))
        : tabs}
    </div>
  );
  return many || views.some((v) => v.short !== undefined) ? <div style={{ containerType: "inline-size", containerName: "rvtt-views", minWidth: 0 }}>{list}</div> : list;
}

export type Choice<V extends string | number> = {
  value: V;
  label: string;
  /** The label as it is drawn, where a mark stands on some of its letters. The label itself is still its name, and what its room is counted from. */
  drawn?: ReactNode;
  icon?: OwnIcon;
  /** The icon with no words, for a meaning everyone knows. `label` is then its name and its tooltip. */
  alone?: boolean;
  /** What it does in more words, as a tooltip and in the name. */
  title?: string;
  /** The pick hurts somebody or heals them, so its ring and its tint take that color (lib/kindLooks.ts effectLooks). */
  effect?: EffectName;
  disabled?: boolean;
  search?: string;
};

/** A choice's own width on a line of `fill="line"`, a CSS length, and how much of what the line lacks it gives beside the others, 1 at the least. */
export type LineWidth = { is: string; gives: number };

const DIVIDER: CSSProperties = { flex: "none", width: theme.line.border, backgroundColor: PARTS.divider.backgroundColor };

/** A part of one joined shape: round only at the shape's own ends, and filled up to the line beside it. */
function joinedAt(index: number, count: number): CSSProperties {
  const [start, end] = [index === 0, index === count - 1].map((round) => (round ? LOOKS.chooseApart.box.borderRadius : 0));
  return { flex: "0 1 auto", backgroundClip: "border-box", borderRadius: `${start}px ${end}px ${end}px ${start}px` };
}

/**
 * Moves the pick: exactly one of two to six holds, and it applies at once.
 * One frame lies around all, with a ring on the picked one and no check.
 * Each needs a word more: ChooseCards. More than six, or long names:
 * ChooseLong.
 *
 * `onClear` is for a choice that may be empty, such as Adv and Dis: it starts
 * with nothing picked (`value` null), and a second tap on the pick clears it.
 * Its choices are one shape with a line between them and no frame, since a
 * frame says that one always holds. Two always stay on one line. Three
 * with larger text on a small phone go on in a second line, and the shape is
 * still round only at its start and its end, as marked words are that go
 * over a line's end. Leave it out where one must.
 *
 * `onAgain` is for a pick that still does something when it is pressed
 * again, such as taking back what single rows chose for themselves. Without
 * it a press on the picked one does nothing, as on any radio.
 *
 * `fill` spreads the choices over the column in equal parts. Too narrow for
 * their words, each takes the width of its own words. Where that line is too
 * narrow as well, four go two by two, six three by three, and five three
 * over two, then two, two and one. Two or three stand one under the other
 * then, never two over one. Narrower still, so do all.
 *
 * `fill="line"` keeps up to five words of four letters or so on one line at
 * every width, as a slider's marks stand: each has the same room at its two
 * sides, from 4 px on a small phone at a large interface size. `widths`
 * gives each its own instead, one a choice and together the whole line, so
 * that each can stand under its mark. None gets narrower than a fingertip
 * while the wider ones can give way, nor ever than its word.
 *
 * Native radios lie unseen over their choices, so the browser gives the
 * group its one Tab stop, its arrow keys and its words for a screen reader.
 */
export function ChooseOne<V extends string | number>(props: { label?: string; labelledBy?: string; describedBy?: string; value: V | null; choices: readonly Choice<V>[]; onChange(value: NoInfer<V>): void; disabled?: boolean; search?: string } & ({ onClear?: undefined; onAgain?(value: NoInfer<V>): void; fill?: boolean | "line"; widths?: undefined } | { onClear?: undefined; onAgain?(value: NoInfer<V>): void; fill: "line"; widths: readonly LineWidth[] } | { onClear(): void; onAgain?: undefined; fill?: undefined; widths?: undefined })) {
  const { choices, value, fill, widths, onClear, onAgain } = props;
  const name = useId();
  const held = useHeld(props.disabled);
  // A copy drawn only to be measured has no radio, which would join this group and take its pick.
  const measuring = useMeasuring();
  return (
    <div
      role="radiogroup"
      aria-label={props.labelledBy ? undefined : props.label}
      aria-labelledby={props.labelledBy}
      aria-describedby={props.describedBy}
      aria-disabled={held ? true : undefined}
      data-search={props.search}
      data-kind-frame={onClear ? undefined : ""}
      style={{
        ...(onClear ? { minWidth: 0, maxWidth: "100%" } : framed(held)),
        display: fill ? "flex" : "inline-flex",
        ...(onClear && choices.length > 2 ? { flexWrap: "wrap", rowGap: GAPS.dense } : { flexWrap: onClear || fill === "line" ? "nowrap" : "wrap" }),
      }}
    >
      {choices.map((c, i) => (
        <Fragment key={String(c.value)}>
          {onClear && i > 0 ? <span aria-hidden data-divider="" style={DIVIDER} /> : null}
          <Option choice={c} group={name} picked={c.value === value} held={held} measuring={measuring} style={widths ? { ...ON_A_LINE, flex: `0 ${widths[i]!.gives} max(${theme.touch}px, ${widths[i]!.is})`, minWidth: "min-content" } : fill === "line" ? ON_A_LINE : fill ? shareOf(choices, c) : onClear ? joinedAt(i, choices.length) : { flex: "1 1 auto" }} onPick={() => props.onChange(c.value)} apart={onClear !== undefined} onAgain={onClear ?? (onAgain && (() => onAgain(c.value)))} />
        </Fragment>
      ))}
    </div>
  );
}

/** An option's name where its label alone does not say it. The title follows the label ("Draft, Edit privately, then reveal"), and stands alone where it holds the label word for word ("Mark stairs", and not "Advantage" for "Adv", which speech input would not find) or the label has no words of its own (an arrow). */
function optionName(choice: { label: string; title?: string }): string | undefined {
  const { label, title } = choice;
  if (title === undefined || title === label) return undefined;
  const words = spokenWords(label).join(" ");
  return words === "" || ` ${spokenWords(title).join(" ")} `.includes(` ${words} `) ? title : `${label}, ${title}`;
}

function Option<V extends string | number>(props: { choice: Choice<V>; group: string; picked: boolean; held: boolean; measuring: boolean; style: CSSProperties; onPick(): void; apart: boolean; onAgain?: () => void }) {
  const { choice, picked, onAgain } = props;
  const off = props.held || choice.disabled === true;
  const alone = choice.alone === true && choice.icon !== undefined;
  const { style, ...marks } = wear(props.apart ? "chooseApart" : "choose", off ? (picked ? "offChosen" : "off") : picked ? "chosen" : "rest", choice.effect && EFFECT_LOOKS[choice.effect]);
  const name = alone ? (choice.title ?? choice.label) : optionName(choice);
  const tooltip = useTooltip(choice.title ?? choice.label, { describes: addsWords(choice.title, name) });
  return (
    <label className="rvtt-choice" {...marks} {...(alone ? tooltip.anchor() : { title: choice.title })} style={{ ...style, ...OPTION, ...(alone ? { paddingInline: 0 } : null), ...props.style }}>
      {props.measuring ? null : (
        <input
          type="radio"
          name={props.group}
          value={String(choice.value)}
          checked={picked}
          disabled={off}
          data-search={choice.search}
          aria-label={name}
          onChange={props.onPick}
          // A radio never leaves its pick by itself, and says nothing of a tap on it but this click.
          onClick={picked ? onAgain : undefined}
          // Space on a picked radio is no click in Chrome. As the key is let go, since Space on the empty radio picks it then.
          onKeyUp={
            picked && onAgain
              ? (e) => {
                  if (e.key !== " ") return;
                  e.preventDefault();
                  onAgain();
                }
              : undefined
          }
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", margin: 0, opacity: 0, cursor: "inherit" }}
        />
      )}
      {choice.icon ? <Icon name={choice.icon} size={alone ? "md" : "sm"} /> : null}
      {alone ? tooltip.tip : <Words>{choice.drawn ?? choice.label}</Words>}
    </label>
  );
}

/** An equal part of the room that is left beside its own words. */
const ON_A_LINE: CSSProperties = { flex: "1 1 auto", minWidth: 0, paddingInline: theme.space(1) };

/** How many share a line when not all can, from the most to the fewest. */
const PER_LINE: Readonly<Record<number, readonly number[]>> = { 4: [2, 1], 6: [3, 2, 1] };

/** The same for five, by how many share the line of each. */
const FIVE: readonly (readonly number[])[] = [
  [3, 3, 3, 2, 2],
  [2, 2, 2, 2, 1],
  [1, 1, 1, 1, 1],
];

/**
 * An equal share of the row, or of a shorter one when the row can't hold
 * every choice in one line. Below the width all need together, the basis
 * turns from nothing into more than the row, so the choices wrap all at
 * once, and `maxWidth` says how many share a line. It lets go of each count
 * in the same way below the width that count needs.
 *
 * Before that each takes the width of its own words, so one long name among
 * short ones ("Hex columns", or "Temp HP" beside "Set") costs no lines. Five
 * share more than one line unevenly (`FIVE`), so the last never stands alone
 * under four.
 */
function shareOf<V extends string | number>(choices: readonly Choice<V>[], own: Choice<V>): CSSProperties {
  const count = choices.length;
  const sides = CHOICE_SIDES + (choices.some((c) => c.icon) ? theme.icon.sm + theme.space(2) : 0);
  const room = (letters: number) => `max(${theme.touch}px, ${letters}ch + ${sides}px)`;
  const wide = (c: Choice<V>) => (c.alone ? 0 : widthOf(c.label));
  const each = room(Math.max(...choices.map(wide)));
  // Each count but the last holds until its own line is too narrow for it.
  const shares = (PER_LINE[count] ?? [1]).map((n, i, all) => (i === 0 ? `${100 / n}%` : `min(${100 / n}%, (${all[i - 1]} * ${each} - 100%) * 999)`));
  const ownWords = choices.map((c) => room(wide(c))).join(" + ");
  const basis = `min(${room(wide(own))}, (${count} * ${each} - 100%) * 999), (${ownWords} - 100%) * 999`;
  if (count === 5) {
    const five = FIVE.map((lines, i) => {
      const share = `${100 / lines[choices.indexOf(own)]!}%`;
      // The first holds from where all five leave their one line.
      return i === 0 ? share : `min(${share}, (${FIVE[i - 1]![0]} * ${each} - 100%) * 999)`;
    });
    return { flex: `1 1 max(0px, ${basis})`, minWidth: 0, maxWidth: `max((100% - (${ownWords})) * 999, ${five.join(", ")})` };
  }
  return { flex: `1 1 max(0px, ${basis})`, minWidth: 0, maxWidth: `max(${shares.join(", ")})` };
}

/**
 * Puts one of many in or out: a filter, a person. A pill, with a check when
 * it is in. Any number may be in, and together they say what shows or who is
 * meant. Exactly one? ChooseOne. One lone setting? TurnOn.
 *
 * `out` is a pill that stands only while it is in, and a tap takes it out
 * again: it has a cross at its end. Nothing is lost by it. What removes a
 * thing is a Remove.
 *
 * A name longer than its line ends in dots, and the check keeps its size.
 *
 * `why` says why no more can be picked, and the pill keeps the focus then.
 *
 * `fill` shares out the free room of its line, as in a PickAny that fills,
 * so it asks for less of its own.
 */
export function Pill(props: Omit<OwnProps, "ref"> & Why & { children: string; picked?: boolean; out?: boolean; leading?: ReactNode; fill?: boolean }) {
  const { children, picked, out, leading, fill, disabled: ownDisabled, search, why, onClick, ...rest } = lookless(props);
  const whyId = useId();
  const disabled = useHeld(ownDisabled);
  const inert = !disabled && why !== undefined;
  const on = out === true || picked === true;
  const { style, ...marks } = wear("pick", disabled || inert ? (on ? "offChosen" : "off") : on ? "chosen" : "rest");
  const padding = LOOKS.pick.box.paddingInline - (fill ? theme.space(1) : 0);
  return (
    <button type="button" aria-pressed={out ? undefined : on} aria-label={out ? `Take out ${children}` : undefined} aria-disabled={inert ? true : undefined} aria-describedby={inert ? whyId : undefined} data-search={search} {...rest} {...marks} onClick={inert ? undefined : onClick} disabled={disabled} style={{ ...style, ...CENTERED, gap: CHECK.gap, ...(on ? signSides(out === true, padding) : fill ? { paddingInline: padding } : null), ...(fill ? { flex: "1 1 auto" } : null), maxWidth: "100%" }}>
      {on && !out ? <Icon name={SIGNS.check} size={CHECK.size} /> : null}
      {leading}
      <Words style={ONE_LINE}>{children}</Words>
      {out ? <Icon name={SIGNS.close} size={CHECK.size} /> : null}
      {inert ? (
        <span id={whyId} hidden>
          {why}
        </span>
      ) : null}
    </button>
  );
}

/** The sides of a pill with a check or a cross in it. The sign has empty room of its own at the pill's end, so half of that goes to the other end, and both look the same with the pill as wide as it was. */
function signSides(cross: boolean, padding: number): CSSProperties {
  const side = padding - CHECK_ROOM;
  const air = (cross ? signHang(SIGNS.close, "end", CHECK.size) : signHang(SIGNS.check, "start", CHECK.size)) / 2;
  // The browser cuts each side to 1/64 px by itself, so any other amount would take that much off the pill's width as it is picked, and the next pill would move.
  const shift = Math.round(air * 64) / 64;
  return cross ? { paddingInline: `${side + shift}px ${side - shift}px` } : { paddingInline: `${side - shift}px ${side + shift}px` };
}

/** What cuts a long name at its end cuts over and under it too, where a tight line is a pixel short of an accent or a tail. */
const ONE_LINE: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", lineHeight: theme.leading.body };

/** A group of pills, named by what they pick from. `fill` is for pills that fill their lines, as wide as the buttons over them and as close. */
export function PickAny(props: { label?: string; labelledBy?: string; describedBy?: string; fill?: boolean; children: ReactNode }) {
  return (
    <div role="group" aria-label={props.labelledBy ? undefined : props.label} aria-labelledby={props.labelledBy} aria-describedby={props.describedBy} style={{ display: "flex", flexWrap: "wrap", gap: props.fill ? GAPS.dense : GAPS.group, minWidth: 0, ...(props.fill ? { flex: "1 1 auto" } : null) }}>
      {props.children}
    </div>
  );
}
