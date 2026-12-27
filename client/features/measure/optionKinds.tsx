import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from "react";
import { useHeld } from "../../components/Held.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { Act, ChooseOne, Leave, Main, Remove, TurnOn, TurnOnInBar } from "../../components/kinds/index.ts";
import type { Lead } from "../../components/kinds/Actions.tsx";
import type { Choice } from "../../components/kinds/Choices.tsx";
import { BIN_CLEAR, framed, PARTS, wear } from "../../components/kinds/look.ts";
import type { OwnProps } from "../../components/kinds/Press.tsx";
import { SIGNS, type ActSign, type IconPair, type OwnIcon, type RemoveSign } from "../../components/kinds/signs.ts";
import { accessibleName } from "../../lib/a11y.ts";
import { isCoarsePointer } from "../../lib/device.ts";
import { KEY_REPEATS } from "../../lib/heldKey.ts";
import { HoldRepeat, type RepeatValue } from "../../lib/holdRepeat.ts";
import { theme } from "../../lib/theme.ts";
import { SLOT_GAP } from "../../pages/optionsLayout.ts";
import { useKeyHints, withKey } from "../../state/shortcuts.ts";
import { chipLook, inPopover, Labelled, PickCloses, StableWords, usePopoverClose, useSlotPlace, ValueChip } from "./controls.tsx";

/**
 * The kinds of control (components/kinds) as a tool's options draw them, by
 * where each stands (controls.tsx SlotPlace):
 *
 * - In the row, the kind's own box or words, in its full or its compact form.
 * - In ⋯, a line as wide as ⋯, and for what is on or off a line with a switch.
 * - In the measuring layer, a copy with its look and its words and nothing
 *   else, whose width the strip reads.
 *
 * What finds room in the row must find room in every form it can take,
 * since what does not waits behind ⋯, a tap further.
 */

/** The two forms of the eye for what hides a thing from players while it is on. */
export const HIDES: IconPair = { on: "hidden", off: "shown" };
/** The same for what shows a thing to players while it is on. */
export const SHOWS: IconPair = { on: "shown", off: "hidden" };
/** The two forms of the speaker for what makes a sound on this device while it is on. */
export const SOUNDS: IconPair = { on: "volume", off: "muted" };
/** The two forms of a shape for what fills it while it is on. */
export const FILLS: IconPair = { on: "shapeFilled", off: "shapeBox" };

/** What a button takes. React's own `about`, a word of RDFa, would stand in the way of a Remove's. */
type Own = Omit<OwnProps, "onClick" | "title" | "about">;

/** What every control here takes beside its kind's own. */
type Opt = Own & {
  /** The hover title in more words, and the name too where it holds the control's words (lib/a11y.ts accessibleName). */
  title?: string;
  onClick?(event: { detail: number }): unknown;
  /** As a pointer, Enter or Space goes down on it, before the click it ends in. */
  onPress?(): void;
  /** It ends the tool's task: the popover it stands in closes after it acts (7.2). */
  ends?: boolean;
  /** The shortcut it does (state/shortcuts.ts keyHint), whose key its tooltip adds and `aria-keyshortcuts` holds, never its name: Undo's Ctrl+Z. */
  shortcut?: string;
};

/** Where it stands, and its props as a kind takes them. A measuring copy keeps only what changes how it looks. */
function useOpt(words: string, props: Opt) {
  const place = useSlotPlace();
  const { task } = usePopoverClose();
  const hints = useKeyHints();
  const { title, onClick, onPress, ends, shortcut, ...rest } = props;
  const keys = shortcut === undefined ? null : hints(shortcut);
  const measured = place?.at === "measure";
  const done = () => {
    if (ends) task?.();
  };
  const own: Own & { title?: string } = measured
    ? { disabled: rest.disabled, tabIndex: -1 }
    : {
        ...rest,
        "aria-label": rest["aria-label"] ?? accessibleName(words, title),
        "aria-keyshortcuts": keys?.aria,
        title: title === undefined ? undefined : withKey(title, keys),
        ...(onPress
          ? {
              onPointerDown: onPress,
              onKeyDown: (e: { repeat: boolean; key: string }) => {
                if (!e.repeat && (e.key === "Enter" || e.key === " ")) onPress();
              },
            }
          : null),
      };
  return {
    own,
    line: inPopover(place),
    compact: place?.form === "compact",
    done,
    act: (event: { detail: number }) => {
      onClick?.(event);
      done();
    },
  };
}

/** An icon with no words in the row: always, or for a mouse alone, which has a tooltip, where a finger gets the words too. */
type Alone = "always" | "mouse";

function isAlone(alone: Alone | undefined): boolean {
  return alone === "always" || (alone === "mouse" && !isCoarsePointer());
}

/**
 * An act's sign. In ⋯ it has no box, and stands among settings and texts, so
 * it always wears one there. `lineIcon` is for an act that has its words
 * alone in the row, where its box says as much and room is short.
 */
type OptSign = (ActSign & { lineIcon?: undefined }) | { lineIcon: OwnIcon; icon?: undefined; players?: undefined };

/**
 * Does something now. `alone` draws its icon without its words, and with
 * `compactAlone` only its compact form does. In ⋯ it always has its words.
 * `faces` are all the words it may say, for a width that holds them.
 */
export function OptAct(props: Opt & OptSign & { children: string; faces?: readonly string[]; why?: string; alone?: Alone; compactAlone?: boolean }) {
  const { children, icon, players, lineIcon, faces, why, alone, compactAlone, ...rest } = props;
  const at = useOpt(children, rest);
  if (at.line) {
    const sign = (players ? { players } : { icon: icon ?? lineIcon }) as ActSign;
    return <Act {...at.own} {...sign} faces={faces?.map((words) => ({ ...sign, words }))} why={why} line onClick={at.act}>{children}</Act>;
  }
  const lead = (players ? { players } : { icon }) as Lead;
  const all = faces?.map((words) => ({ ...lead, words }));
  return <Act {...at.own} {...lead} faces={all} why={why} alone={isAlone(alone) || (compactAlone && at.compact) ? "boxed" : undefined} onClick={at.act}>{children}</Act>;
}

/**
 * What the tool's options are for now: Place, Finish, Reveal. `short` are its
 * compact form's words, and `faces` all it may say, for a width that holds
 * them.
 */
export function OptMain(props: Opt & { children: string; short?: string; solid?: boolean; faces?: readonly string[] }) {
  const { children, short, solid, faces, ...rest } = props;
  const at = useOpt(children, short !== undefined ? { ...rest, title: rest.title ?? children } : rest);
  const shortened = short !== undefined && at.compact;
  return (
    <Main {...at.own} aria-label={shortened ? undefined : at.own["aria-label"]} solid={solid} faces={faces?.map((words) => ({ words }))} onClick={at.act}>
      {shortened ? short : children}
    </Main>
  );
}

/**
 * Backs out of what the tool is doing, or ends it where all is saved: Cancel,
 * Done. Its compact form, which only a Cancel has, is the cross with the word as
 * its name, so the way out stays in the narrowest row.
 */
export function OptLeave(props: Opt & { children: string }) {
  const { children, ...rest } = props;
  const at = useOpt(children, rest);
  if (at.line) return <Leave {...at.own} line onClick={at.act}>{children}</Leave>;
  return at.compact ? <Leave {...at.own} sign="close" onClick={at.act}>{children}</Leave> : <Leave {...at.own} onClick={at.act}>{children}</Leave>;
}

/**
 * Takes something away. `asks="undo"` acts at the first tap, for what Undo
 * brings back or what one drag makes again, and any other asks in its own
 * words.
 *
 * In its full form it stands clear of what is beside it, or with
 * `clear="before"` of what is before it alone, where the row holds no more.
 * On a slot that gives CLEAR_GIVES, that room shrinks to 8 px before another
 * control leaves the row. Its compact form gives it up. `compactAlone` also
 * takes its words from the compact form, and `alone` from both.
 */
export function OptRemove(props: Omit<Opt, "onClick"> & { children: string; sign?: RemoveSign; onRemove(): void; alone?: boolean; compactAlone?: boolean; clear?: "before" } & ({ about: string; asks?: undefined } | { asks: "undo"; about?: undefined })) {
  const { children, sign, onRemove, alone, compactAlone, clear, asks, about, ...rest } = props;
  const place = useSlotPlace();
  const at = useOpt(children, rest);
  const own = {
    ...at.own,
    sign,
    ...(at.line ? { line: true as const } : { alone: alone || (compactAlone && at.compact) }),
    onRemove: () => {
      onRemove();
      at.done();
    },
  };
  const button = asks === "undo" ? <Remove {...own} asks="undo">{children}</Remove> : <Remove {...own} about={about}>{children}</Remove>;
  if (place === null || at.line || at.compact) return button;
  return <span style={!clear ? CLEAR : place.width === undefined ? CLEAR_BEFORE : AT_THE_END}>{button}</span>;
}

/** The rest of a bin's 16 px, past the row's own gap. */
const CLEAR: CSSProperties = { display: "flex", paddingInline: BIN_CLEAR - SLOT_GAP };
const CLEAR_BEFORE: CSSProperties = { display: "flex", paddingInlineStart: BIN_CLEAR - SLOT_GAP };
/** In a slot whose width the fit says: the room is what the button leaves. */
const AT_THE_END: CSSProperties = { display: "flex", marginInlineStart: "auto" };
/** What a slot with a bin `clear="before"` may give (Slot `gives`), which leaves 8 px. */
export const CLEAR_GIVES = BIN_CLEAR - 8;

/**
 * Turns one thing on or off. In the row it is a box with the two forms of an
 * icon where one has them (`icons`), else its words with a small switch. In ⋯
 * it is a line with a switch. `short` are its compact form's words, and
 * `compactAlone` draws that form as the icon alone.
 */
export function OptTurnOn(props: Omit<Opt, "onClick" | "ends"> & { children: string; on: boolean; onChange(on: boolean): void; why?: string } & ({ icons: IconPair; compactAlone?: boolean; short?: string } | { icons?: undefined; compactAlone?: undefined; short?: string })) {
  const { children, icons, on, onChange, why, compactAlone, short, title, ...rest } = props;
  const at = useOpt(children, { ...rest, title: why ?? title });
  if (at.line) return <TurnOn ref={rest.ref} on={on} onChange={onChange} disabled={rest.disabled} why={why} search={rest.search} hint={title}>{children}</TurnOn>;
  const words = short !== undefined && at.compact ? short : children;
  const common = { ...at.own, why, on, onChange };
  if (!icons) return <TurnOnInBar {...common}>{words}</TurnOnInBar>;
  if (compactAlone && at.compact) return <TurnOnInBar {...common} icons={icons} alone>{children}</TurnOnInBar>;
  return <TurnOnInBar {...common} icons={icons}>{words}</TurnOnInBar>;
}

/**
 * Opens a picker that stands outside the row, with a value chip's look and
 * tight sides. `picture` is what is picked, and `icon` stands for it until
 * something is. The compact form is that alone, with the arrow in its corner.
 * A long name ends in an ellipsis, so it never crowds the row.
 */
export function OptOpen(props: { ref?: Ref<HTMLButtonElement>; children: string; title: string; open: boolean; picture: ReactNode; icon: IconName; onClick(): void }) {
  const place = useSlotPlace();
  const { style, ...marks } = chipLook(props.open, false);
  const arrow = props.open ? SIGNS.opened : SIGNS.opens;
  const square = place?.form === "compact" && !inPopover(place);
  const face = square ? (
    <>
      {props.picture ?? <Icon name={props.icon} />}
      <span aria-hidden style={{ position: "absolute", top: theme.space(0.5), right: theme.space(0.5), display: "grid" }}>
        <Icon name={arrow} size={theme.icon.sm - 4} />
      </span>
    </>
  ) : (
    <>
      {props.picture}
      <span style={{ display: "block", maxWidth: NAME_MAX, overflow: "hidden", textOverflow: "ellipsis" }}>{props.children}</span>
      <Icon name={arrow} size="sm" style={inPopover(place) ? { marginInlineStart: "auto" } : undefined} />
    </>
  );
  const look = { ...marks, style: { ...style, ...(square ? SQUARE : inPopover(place) ? { width: "100%" } : null) } };
  if (place?.at === "measure") return <span {...look}>{face}</span>;
  return (
    <button ref={props.ref} type="button" {...look} aria-haspopup="dialog" aria-expanded={props.open} aria-label={accessibleName(props.children, props.title) ?? (square ? props.children : undefined)} title={props.title} onClick={props.onClick}>
      {face}
    </button>
  );
}

const NAME_MAX = 160;
const SQUARE: CSSProperties = { position: "relative", display: "grid", placeItems: "center", width: theme.touch, height: theme.touch, padding: 0 };

/** One of a choice in the row. `short` are its words in the compact form's chip. */
export type OptChoice<V extends string | number> = Choice<V> & { short?: string };

/**
 * One of a few that always holds. Its compact form is a chip that shows the
 * picked one's words, or its `short` words where it has them, whose popover
 * holds the choice ("Clear fog" with an arrow, 6.2). The chip's name keeps
 * the pick's own words and holds the words it shows, so a voice user who
 * says them finds it (WCAG 2.5.3): "Measure: Walking" for "Walk", "Measure:
 * Line (Straight)" for "Line". In ⋯ it is a labelled group.
 */
export function OptChoose<V extends string | number>(props: { label: string; value: V | null; choices: readonly OptChoice<V>[]; onChange(value: NoInfer<V>): void; disabled?: boolean }) {
  const { label, value, choices, onChange, disabled } = props;
  const place = useSlotPlace();
  const choice = <ChooseOne label={label} value={value} choices={choices} onChange={onChange} disabled={disabled} />;
  if (inPopover(place)) return <Labelled label={label}>{choice}</Labelled>;
  if (place?.form !== "compact") return choice;
  return (
    <ValueChip
      label={label}
      kind="choice"
      disabled={disabled}
      value={String(value)}
      options={choices.map((c) => ({ key: String(c.value), words: c.alone && c.icon ? <Icon name={c.icon} size="sm" /> : (c.short ?? c.label) }))}
      valueName={shortName(choices.find((c) => c.value === value))}
    >
      <PickCloses>{choice}</PickCloses>
    </ValueChip>
  );
}

/** A compact chip's value as its name says it: the pick's own words, with the short words it shows first where they are not part of them. */
export function shortName(choice: Pick<OptChoice<string | number>, "label" | "title" | "short"> | undefined): string | undefined {
  if (!choice) return undefined;
  const { short } = choice;
  // An arrow says nothing by itself, and its title does.
  const name = /\p{L}|\d/u.test(choice.label) ? choice.label : (choice.title ?? choice.label);
  return short === undefined || name.toLowerCase().includes(short.toLowerCase()) ? name : `${short} (${name})`;
}

/**
 * A number in steps, in the frame and the look of a Step
 * (components/kinds/Step.tsx). It is drawn here for what a tool over the map
 * needs and a panel does not. Its value is no field, since a keyboard would
 * cover the map. `repeat` steps while a button is held, and `live` speaks
 * the value once a hold ends. In a slot the value draws at its widest
 * (`widest`, and the values at both ends), so a step never moves what stands
 * beside it (6.2).
 */
export function Stepper(props: {
  label: string;
  value: number;
  step: number;
  min: number;
  max: number;
  unit?: string;
  onChange(v: number): void;
  /** How the value reads, where it is not the number and its unit ("Ground (clears)"). */
  format?(v: number): string;
  /** Words at least as wide as any value, beside those at both ends. */
  widest?: readonly string[];
  /** The buttons' names, where "Less size" and "More size" would not say what they do ("5 ft lower"). */
  less?: string;
  more?: string;
  /** The buttons' icons, where − and + would not say which way they go (an aim's down and up). */
  icons?: readonly [IconName, IconName];
  /** Steps while held (lib/holdRepeat.ts), through `onStep`, which returns false at a limit. */
  repeat?: boolean;
  onStep?(direction: -1 | 1): unknown;
  /** The value it steps, which a press the browser cancels before its first repeat, a scroll that began on the button, puts back. */
  repeatValue?: RepeatValue;
  live?: boolean;
  /** The value's least width outside a slot. */
  valueWidth?: number;
}) {
  const place = useSlotPlace();
  const off = useHeld();
  const [holding, setHolding] = useState(false);
  const { value, step, min, max, repeat } = props;
  const format = props.format ?? ((v: number) => `${v.toLocaleString("en-US")}${props.unit ? ` ${props.unit}` : ""}`);
  const set = (v: number) => props.onChange(Math.min(max, Math.max(min, v)));
  const stepBy = (direction: -1 | 1) => (props.onStep ? props.onStep(direction) : set(value + direction * step));
  const measured = place?.at === "measure";
  const shown = format(value);
  const all = place !== null ? [format(min), format(max), ...(props.widest ?? []), shown] : undefined;
  const label = props.label.toLowerCase();
  const button = (direction: -1 | 1) => (
    <StepPart
      icon={props.icons?.[direction < 0 ? 0 : 1] ?? (direction < 0 ? "minus" : "plus")}
      name={direction < 0 ? (props.less ?? `Less ${label}`) : (props.more ?? `More ${label}`)}
      off={off}
      atLimit={direction < 0 ? value <= min : value >= max}
      measured={measured}
      onStep={() => stepBy(direction)}
      hold={repeat ? { onHold: setHolding, value: props.repeatValue } : undefined}
    />
  );
  const line = <span aria-hidden style={{ flex: "none", width: theme.line.border, backgroundColor: (off ? PARTS.frameOff : PARTS.frame).borderColor }} />;
  const group = (
    <div role={measured ? undefined : "group"} {...KEY_REPEATS} data-kind-frame="" aria-label={measured ? undefined : props.label} style={{ ...framed(off), display: "inline-flex", flex: "none", alignItems: "stretch" }}>
      {button(-1)}
      {line}
      <StepValue live={props.live && !measured} hushed={holding} minWidth={place !== null ? 0 : props.valueWidth} off={off}>
        {all ? <StableWords current={shown} all={all} align="center" /> : shown}
      </StepValue>
      {line}
      {button(1)}
    </div>
  );
  // At its own width there too: − and + far apart are two reaches.
  return inPopover(place) ? <Labelled label={props.label}><div style={{ display: "flex" }}>{group}</div></Labelled> : group;
}

/**
 * One of a stepper's two buttons. At its limit it is `aria-disabled` with
 * the look of one that is off, and does nothing when pressed. A truly
 * disabled button loses the keyboard's focus to the page, and moving the
 * focus to the other button instead sent the rest of a held Enter's key
 * repeat back the other way. So the focus stays, and a held Enter stops at
 * the limit.
 */
function StepPart(props: { icon: IconName; name: string; off: boolean; atLimit: boolean; measured: boolean; onStep(): unknown; hold?: { onHold(holding: boolean): void; value: RepeatValue | undefined } }) {
  const { off, atLimit, hold } = props;
  const repeat = useHoldRepeat(props.onStep, hold?.onHold, hold?.value, atLimit);
  const { style, ...marks } = wear("step", off || atLimit ? "off" : "rest");
  return (
    <button
      type="button"
      {...marks}
      aria-label={props.measured ? undefined : props.name}
      title={props.measured ? undefined : props.name}
      tabIndex={props.measured ? -1 : undefined}
      disabled={off}
      aria-disabled={!off && atLimit ? true : undefined}
      onClick={(e) => {
        if (atLimit) return;
        if (hold) repeat.click(e.detail === 0);
        else props.onStep();
      }}
      onPointerDown={hold ? repeat.pointerDown : undefined}
      onContextMenu={hold ? (e) => e.preventDefault() : undefined}
      style={{ ...style, ...PART, ...(hold ? NO_CALLOUT : null) }}
    >
      <Icon name={props.icon} size="sm" />
    </button>
  );
}

/** The fill under a mouse stops at the edge, where the frame's line lies, as in a Step. */
const PART: CSSProperties = { backgroundClip: "padding-box", flex: "none", width: theme.touch, display: "inline-flex", alignItems: "center", justifyContent: "center" };

/** A held button opens no callout or text selection on a phone, which would end the hold. */
const NO_CALLOUT: CSSProperties = { WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" };

/**
 * The hold repeat's wiring to the DOM (lib/holdRepeat.ts): a step on the
 * press, again 400 ms into the hold and every 80 ms after, until the step
 * returns false at a limit. The lift is heard on `window`, in case a browser
 * never gives a button at its limit its own `pointerup`, and also as the
 * button's `lostpointercapture`, the last word a touch's implicit capture
 * gives. A finger sliding off the button ends the hold, which that capture
 * would otherwise hide. A `pointercancel` is the browser taking the gesture
 * for a scroll, which `cancel` answers.
 */
function useHoldRepeat(onClick: () => unknown, onHold: ((holding: boolean) => void) | undefined, value: RepeatValue | undefined, atLimit: boolean) {
  const clickRef = useRef(onClick);
  clickRef.current = onClick;
  const limitRef = useRef(atLimit);
  limitRef.current = atLimit;
  const holdRef = useRef(onHold);
  holdRef.current = onHold;
  const valueRef = useRef(value);
  valueRef.current = value;
  const [repeat] = useState(
    () =>
      new HoldRepeat({
        step: () => clickRef.current() !== false,
        atLimit: () => limitRef.current,
        onHold: (h) => holdRef.current?.(h),
        value: { read: () => valueRef.current?.read() ?? 0, write: (v) => valueRef.current?.write(v) },
      }),
  );
  const endRef = useRef<(() => void) | null>(null);
  useEffect(() => () => endRef.current?.(), []);
  return {
    click: (fromKeyboard: boolean) => repeat.click(fromKeyboard),
    pointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
      if (!e.isPrimary || e.button !== 0 || limitRef.current) return;
      endRef.current?.();
      const button = e.currentTarget;
      const id = e.pointerId;
      const end = (cancelled = false) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        button.removeEventListener("lostpointercapture", onUp);
        endRef.current = null;
        if (cancelled) repeat.cancel();
        else repeat.release();
      };
      const onMove = (m: PointerEvent) => {
        if (m.pointerId !== id) return;
        const r = button.getBoundingClientRect();
        if (m.clientX >= r.left && m.clientX <= r.right && m.clientY >= r.top && m.clientY <= r.bottom) return;
        window.removeEventListener("pointermove", onMove);
        repeat.stop();
      };
      const onUp = (u: PointerEvent) => {
        if (u.pointerId === id) end(u.type === "pointercancel");
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
      button.addEventListener("lostpointercapture", onUp);
      endRef.current = () => end();
      repeat.press();
    },
  };
}

/**
 * The value between a stepper's buttons, in figures of one width, so it does
 * not jitter as it changes. `live` speaks each new value. `hushed` keeps it
 * quiet while a button is held, so a hold through eighteen steps is not
 * eighteen announcements, and the value is spoken once when it ends: the
 * text is put in again, which a screen reader hears as new.
 */
function StepValue(props: { children: ReactNode; minWidth?: number; live?: boolean; hushed?: boolean; off: boolean }) {
  const [spoken, setSpoken] = useState(0);
  const wasHushed = useRef(props.hushed === true);
  useEffect(() => {
    const was = wasHushed.current;
    wasHushed.current = props.hushed === true;
    if (!was || props.hushed) return;
    // A frame later, so the region is polite again before its text changes.
    const frame = requestAnimationFrame(() => setSpoken((n) => n + 1));
    return () => cancelAnimationFrame(frame);
  }, [props.hushed]);
  return (
    <span
      aria-live={props.live ? (props.hushed ? "off" : "polite") : undefined}
      aria-atomic={props.live ? true : undefined}
      style={{
        display: "grid",
        placeItems: "center",
        minWidth: props.minWidth ?? 56,
        // With the frame's two lines, what the row's gaps on both sides would take.
        padding: `0 ${theme.space(0.75)}px`,
        color: props.off ? theme.color.textDisabled : undefined,
        fontSize: theme.font.body14,
        fontWeight: theme.weight.bold,
        fontVariantNumeric: "tabular-nums",
        whiteSpace: "nowrap",
      }}
    >
      <span key={spoken}>{props.children}</span>
    </span>
  );
}
