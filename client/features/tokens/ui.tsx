import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Button } from "../../components/Button.tsx";
import type { IconName } from "../../components/Icon.tsx";
import { buttonLook } from "../../components/looks.ts";
import { FieldRow as PanelFieldRow, fieldStyle, NUMBER_FIELD_WIDTH, Select as FieldSelect, useRowHint } from "../../components/Field.tsx";
import { useHeld } from "../../components/Held.tsx";
import { aboutOf, wordsOf } from "../../components/kinds/index.ts";
import { marks } from "../../components/kinds/Type.tsx";
import { Help, Section as PanelSection } from "../../components/Panel.tsx";
import { useArmed } from "../../components/useArmed.ts";
import { AskingLine, useAskingPlace } from "../../components/useAskingPlace.tsx";
import { isComposing } from "../../lib/composing.ts";
import { hasKeyboard, isCoarsePointer } from "../../lib/device.ts";
import { useEscapeDiscard } from "../../lib/escape.ts";
import { handFocusNow } from "../../lib/handFocus.ts";
import { KEY_REPEATS } from "../../lib/heldKey.ts";
import { passWords } from "../../lib/pointerWords.ts";
import { useSelectAgain } from "../../lib/selectAgain.ts";
import { SAVED_VALUE_ATTR } from "../../lib/sheetSwipe.ts";
import { theme } from "../../lib/theme.ts";

/**
 * Small controls the token, character and monster panels share. Every
 * target is at least 44 px and every input uses a 16 px font, so iOS does
 * not zoom the page on focus (design section 14.4).
 *
 * Text and number fields keep a local draft and send their op once, on
 * blur or Enter, never per keystroke: one edit is one op, one undo step,
 * and one line in everyone's event stream.
 *
 * Most of these are now thin wrappers over the shared components
 * (docs/design/design-v1-visual.md 2.3), kept with their old props so the many
 * panels that import them look the same as every other panel without each
 * changing at once.
 */

export const inputStyle: CSSProperties = fieldStyle();

/** A token panel section. `title` is left out where its group's heading already names it, as Notes and Position. */
export function Section(props: { title?: string; children: ReactNode; aside?: ReactNode; fold?: ComponentProps<typeof PanelSection>["fold"]; search?: string; describedBy?: string }) {
  return (
    <PanelSection label={props.title} action={props.aside} fold={props.fold} search={props.search} describedBy={props.describedBy}>
      {props.children}
    </PanelSection>
  );
}

/** A label on the left and its control on the right, wrapping on narrow sheets. `fill` for a control that stretches, `fixed` for one such as a Stepper (components/Field.tsx). */
export function FieldRow(props: { label: string; children: ReactNode; htmlFor?: string; hint?: ReactNode; fill?: boolean; fixed?: boolean; stack?: boolean; search?: string }) {
  return (
    <PanelFieldRow label={props.label} htmlFor={props.htmlFor} hint={props.hint} fill={props.fill} fixed={props.fixed} stack={props.stack} search={props.search}>
      {props.children}
    </PanelFieldRow>
  );
}

/** What happens to a field, as far as its draft goes. `gone` is a field taken off the page. */
export type DraftMoment = "type" | "focus" | "blur" | "discard" | "reset" | "gone";

/**
 * Whose a field's draft is. Until someone types in the field it follows the
 * stored value, focused or not, and leaving the field sends nothing: a
 * field that was only focused, or whose number was already sent, would
 * otherwise send an old value over a newer one. From the first keystroke
 * the draft is theirs and only leaving, Escape or a reset ends that. Focus
 * does not: a window that comes back gives focus with no blur before it,
 * and what was typed would be lost. Answers whether the draft is still
 * theirs after `moment`, and whether the field commits it then.
 */
export function draftMark(typed: boolean, moment: DraftMoment): { typed: boolean; commits: boolean } {
  switch (moment) {
    case "type":
      return { typed: true, commits: false };
    case "focus":
      return { typed, commits: false };
    case "blur":
    case "gone":
      return { typed: false, commits: typed };
    case "discard":
    case "reset":
      return { typed: false, commits: false };
  }
}

type DraftFocus = {
  onFocus(): void;
  /** The user typed: from then on the draft is theirs and no outside value replaces it. */
  onType(): void;
  /** Ends the edit. False when nobody typed, or Escape asked to throw the draft away, so the field must not commit it. */
  onBlur(): boolean;
  /**
   * Escape: puts the outside value back and blurs the field without saving. The room's Escape then moves focus to the
   * field's home (lib/escape.ts). An Escape already used, such as by an open toast, leaves the field and its draft as they are.
   * Answers whether this key did it.
   */
  onKeyDown(e: KeyboardEvent<HTMLElement>): boolean;
  /** Puts the outside value back and commits nothing, whether or not the field has focus. */
  reset(): void;
};

/**
 * A draft that follows the outside value until someone types in the field
 * (draftMark). `leave` is the field's commit, which it sets on every
 * render: a field taken away while it is still being edited, by a fold, a
 * card that closes or a panel that remounts, commits what was typed then,
 * since no blur comes from an element that is gone.
 */
export function useDraft(value: string, number = false): [string, (v: string) => void, DraftFocus, { current: () => void }, RefObject<(HTMLInputElement & HTMLTextAreaElement) | null>] {
  const [draft, setDraft] = useState(value);
  const typed = useRef(false);
  const at = useCallback((moment: DraftMoment) => {
    const next = draftMark(typed.current, moment);
    typed.current = next.typed;
    return next.commits;
  }, []);
  // blur() runs the blur handler at once, from the render that still holds
  // the edited draft, before the draft below can render. So Escape leaves
  // the mark for that handler instead of relying on the draft.
  const escape = useEscapeDiscard(() => {
    at("discard");
    setDraft(value);
  });
  const leave = useRef<() => void>(() => {});
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const selectAgain = useSelectAgain([box], number);
  const outside = useRef(value);
  outside.current = value;
  // Drawn with the change that brings it, never a moment later: focus landing between the two would select the old number, and drawing the new one would drop that, so a 3 typed over 24 would make 243.
  useLayoutEffect(() => {
    if (typed.current) return;
    selectAgain();
    setDraft(value);
  }, [value, selectAgain]);
  useEffect(
    () => () => {
      if (at("gone")) leave.current();
    },
    [],
  );
  const reset = useCallback(() => {
    at("reset");
    selectAgain();
    setDraft(outside.current);
  }, [at, selectAgain]);
  return [
    draft,
    setDraft,
    {
      onFocus: () => void at("focus"),
      onType: () => void at("type"),
      onBlur: () => at("blur"),
      onKeyDown: (e) => {
        const drops = escape.onKeyDown(e);
        if (drops) e.currentTarget.blur();
        return drops;
      },
      reset,
    },
    leave,
    box,
  ];
}

export function TextField(props: {
  value: string;
  onCommit(value: string): void;
  label: string;
  id?: string;
  placeholder?: string;
  maxLength?: number;
  multiline?: boolean;
  /** A multiline field's starting height in rows. It still resizes. */
  rows?: number;
  /** A number kept as text, such as a width in half squares: the decimal keypad, and entering it selects it (lib/numberEntry.ts). */
  number?: boolean;
  disabled?: boolean;
  style?: CSSProperties;
  /** The room search's anchor id (features/search/entry.ts), set as `data-search` on the field. */
  search?: string;
}) {
  const [draft, setDraft, focus, leave, box] = useDraft(props.value, props.number);
  const commit = () => {
    if (draft !== props.value) props.onCommit(draft);
  };
  leave.current = commit;
  const describedBy = useRowHint();
  const disabled = useHeld(props.disabled);
  const look = marks(disabled, false);
  const common = {
    ...look,
    ref: box,
    id: props.id,
    "data-search": props.search,
    "aria-label": props.label,
    "aria-describedby": describedBy,
    value: draft,
    [SAVED_VALUE_ATTR]: props.value,
    placeholder: props.placeholder,
    maxLength: props.maxLength,
    disabled,
    onFocus: focus.onFocus,
    onBlur: () => {
      if (focus.onBlur()) commit();
    },
  };
  if (props.multiline) {
    return (
      <textarea
        {...common}
        rows={props.rows ?? 3}
        onChange={(e) => {
          focus.onType();
          setDraft(e.target.value);
        }}
        // Enter adds a line here, so only Escape is ours. It drops the edit as a one-line field's does, since the blur would save it.
        onKeyDown={focus.onKeyDown}
        style={{ ...look.style, ...fieldStyle({ disabled }), width: "100%", padding: theme.space(3), resize: "vertical", lineHeight: theme.leading.body, ...props.style }}
      />
    );
  }
  return (
    <input
      {...common}
      {...(props.number ? { "data-number": "", inputMode: "decimal" as const } : null)}
      type="text"
      enterKeyHint="done"
      onChange={(e) => {
        focus.onType();
        setDraft(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !isComposing(e.nativeEvent)) e.currentTarget.blur();
        focus.onKeyDown(e);
      }}
      style={{ ...look.style, ...fieldStyle({ disabled }), flex: 1, width: "100%", ...props.style }}
    />
  );
}

/**
 * How a number field was left: `key` for Enter or Tab, `blur` for any other
 * way out, such as a tap elsewhere, and `gone` for a field taken off the
 * page with a number typed in it, where nothing can be asked any more.
 */
export type CommitBy = "key" | "blur" | "gone";

/** What a caller may do to a number field. `reset` puts the stored number back in it and commits nothing. `box` is the field on the page. */
export type NumberFieldHandle = { reset(): void; box(): HTMLElement | null };

type NumberFieldProps = {
  ref?: Ref<NumberFieldHandle>;
  value: number | undefined;
  onCommit(value: number | null, by: CommitBy): void;
  label: string;
  id?: string;
  min: number;
  max: number;
  nullable?: boolean;
  placeholder?: string;
  disabled?: boolean;
  /**
   * Off for now but still in the tab order, as Chip's `unavailable` is:
   * read only, `aria-disabled` and the disabled look, with `describedBy`
   * naming the line that says why.
   */
  unavailable?: boolean;
  describedBy?: string;
  /** Pixels, or a length such as "100%" for a field that fills a box its caller sizes. */
  width?: number | string;
  /**
   * What a commit would send as the field now stands, told whenever that
   * changes: a number, null to unset, or undefined for nothing. For a form
   * that sends only from its own button, whose Back must know of a number
   * typed and not yet committed, since the field commits on blur and a
   * press can leave focus where it is (characterPage.ts usePendingNumbers).
   */
  onPending?(value: number | null | undefined): void;
  /** True from the first keystroke until the field is left, for a caller that must not take the field away meanwhile. */
  onTyping?(typing: boolean): void;
  /**
   * Enter saves the number and leaves focus in the field, where it falls to
   * the page otherwise. Where touch is all there is, Enter lets go as ever,
   * since that is what closes the on-screen keyboard.
   */
  enterStays?: boolean;
  /** Escape dropped what the field held, told within the key itself: a sheet over the whole screen closes on that key, before anything is drawn again. */
  onDiscard?(): void;
  /** The room search's anchor id (features/search/entry.ts), set as `data-search` on the field. */
  search?: string;
};

/**
 * What committing a number field's `draft` does: the text it then `shows`,
 * and what it `sends`, absent when it sends nothing. Empty unsets a
 * `nullable` field that has a value, and otherwise snaps back, as text that
 * is no number does. A number is rounded and clamped to the bounds.
 */
export function numberCommit(draft: string, field: Pick<NumberFieldProps, "value" | "min" | "max" | "nullable">): { shows: string; sends?: number | null } {
  const text = field.value === undefined ? "" : String(field.value);
  const trimmed = draft.trim().replace(/[\u2212\u2013]/g, "-");
  if (trimmed === "") return field.nullable && field.value !== undefined ? { shows: "", sends: null } : { shows: text };
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return { shows: text };
  const clamped = Math.min(field.max, Math.max(field.min, Math.round(n)));
  return clamped === field.value ? { shows: String(clamped) } : { shows: String(clamped), sends: clamped };
}

/** Lets go of a number field as Enter does, and has it take focus back unless what the number brought up took it. */
function leaveAndReturn(box: HTMLInputElement, label: string): void {
  const section = box.closest("section");
  // Drawn at once, so a question the number asks has its focus by now, and the number is selected as it was saved, clamped.
  flushSync(() => box.blur());
  if (!box.isConnected) handFocusNow(section, box, [`input[aria-label="${label}"]`]);
  else if (document.activeElement === document.body) box.focus();
}

/**
 * A whole number within bounds. Empty means "unset" when `nullable`, and
 * otherwise snaps back to the current value. Right aligned, so digits line
 * up down a panel (components/Field.tsx).
 */
export function NumberField(props: NumberFieldProps) {
  return <DraftNumber {...props} align="right" />;
}

/**
 * The number field itself. A Stepper centers its value between the buttons
 * that change it, and `joined` leaves out its own box, for a Step's value,
 * whose one frame is around all three (components/kinds/Step.tsx).
 */
export function DraftNumber(props: NumberFieldProps & { align: "right" | "center"; joined?: CSSProperties }) {
  const text = props.value === undefined ? "" : String(props.value);
  const [draft, setDraft, focus, leave, box] = useDraft(text, true);
  const result = numberCommit(draft, props);
  const commit = (by: CommitBy) => {
    setDraft(result.shows);
    if ("sends" in result) props.onCommit(result.sends ?? null, by);
  };
  leave.current = () => commit("gone");
  useImperativeHandle(props.ref, () => ({ reset: focus.reset, box: () => box.current }), [focus.reset, box]);
  /** Enter or Tab is down in the field, so a blur now is its doing. Tab may find nowhere to go, so the key's release ends it. */
  const byKey = useRef(false);
  const pending = "sends" in result ? result.sends : undefined;
  const onPending = useRef(props.onPending);
  onPending.current = props.onPending;
  const onTyping = useRef(props.onTyping);
  onTyping.current = props.onTyping;
  useEffect(() => {
    onPending.current?.(pending);
  }, [pending]);
  useEffect(
    () => () => {
      onPending.current?.(undefined);
      onTyping.current?.(false);
    },
    [],
  );
  const describedBy = useRowHint(props.describedBy);
  const disabled = useHeld(props.disabled);
  // In a Step the one frame around all three has the edge.
  const look = props.joined ? null : marks(disabled || props.unavailable === true, false);
  return (
    <input
      {...look}
      ref={box}
      id={props.id}
      data-search={props.search}
      aria-label={props.label}
      type="text"
      data-number=""
      inputMode={props.min < 0 ? "text" : "numeric"}
      enterKeyHint="done"
      value={draft}
      {...{ [SAVED_VALUE_ATTR]: text }}
      placeholder={props.placeholder}
      disabled={disabled}
      readOnly={props.unavailable}
      aria-disabled={props.unavailable && !disabled ? true : undefined}
      aria-describedby={describedBy}
      onFocus={focus.onFocus}
      onChange={(e) => {
        focus.onType();
        props.onTyping?.(true);
        setDraft(e.target.value);
        // Told in the keystroke's own update as well as by the effect above, which reached the form a moment later: a press right after typing saw the form without the number.
        const next = numberCommit(e.target.value, props);
        props.onPending?.("sends" in next ? next.sends : undefined);
      }}
      onBlur={() => {
        const by = byKey.current ? "key" : "blur";
        byKey.current = false;
        props.onTyping?.(false);
        if (focus.onBlur()) commit(by);
      }}
      onKeyDown={(e) => {
        const composing = isComposing(e.nativeEvent);
        byKey.current = !composing && (e.key === "Enter" || e.key === "Tab");
        if (e.key === "Enter" && !composing) {
          if (props.enterStays && (!isCoarsePointer() || hasKeyboard())) {
            // The key would go on to send the form the field stands in, which it never reached with the field left.
            e.preventDefault();
            leaveAndReturn(e.currentTarget, props.label);
          } else e.currentTarget.blur();
        }
        if (focus.onKeyDown(e)) props.onDiscard?.();
      }}
      onKeyUp={() => {
        byKey.current = false;
      }}
      style={{ ...look?.style, ...fieldStyle({ disabled: disabled || props.unavailable }), width: props.width ?? NUMBER_FIELD_WIDTH, textAlign: props.align, fontVariantNumeric: "tabular-nums", ...props.joined }}
    />
  );
}

export function Select<T extends string>(props: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange(value: T): void;
  label: string;
  id?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** The room search's anchor id (features/search/entry.ts), set as `data-search` on the field. */
  search?: string;
}) {
  const look = marks(useHeld(props.disabled), false);
  return (
    <FieldSelect
      {...look}
      id={props.id}
      search={props.search}
      aria-label={props.label}
      value={props.value}
      disabled={props.disabled}
      autoFocus={props.autoFocus}
      onChange={(e) => props.onChange(e.target.value as T)}
      style={{ ...look.style, flex: 1, minWidth: 0, width: "100%", maxWidth: "100%" }}
    >
      {props.options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </FieldSelect>
  );
}

const BUTTON_VARIANT = { default: "secondary", primary: "primary", danger: "danger" } as const;

export function SmallButton(props: {
  ref?: Ref<HTMLButtonElement>;
  /** Optional for a submit button, whose form handles the press. */
  onClick?(): void;
  /** None for an icon alone, whose `label` is its name and its tooltip. */
  children?: ReactNode;
  icon?: IconName;
  label?: string;
  /** A name with no tooltip, for a button whose visible words are short: it begins with them (WCAG 2.5.3). */
  ariaLabel?: string;
  /** Marks one action that stands in several places (`data-rvtt-action`), so a check of control names counts them as one. */
  action?: string;
  tone?: "default" | "primary" | "danger";
  /** A `danger` button waiting for its second tap (components/Button.tsx). */
  armed?: boolean;
  pressed?: boolean;
  disabled?: boolean;
  /**
   * Disabled to the eye and to a screen reader (`aria-disabled`), where a
   * press does nothing, but still focusable: for a button that turns
   * unavailable as it is pressed, such as the known form just taken, whose
   * native `disabled` would drop the keyboard's focus to the page.
   */
  unavailable?: boolean;
  grow?: boolean;
  type?: "button" | "submit";
  /** A long label that wraps inside the button, which grows taller, where a line is narrower than it. */
  wrap?: boolean;
}) {
  const { onClick } = props;
  const variant = BUTTON_VARIANT[props.tone ?? "default"];
  return (
    <Button
      ref={props.ref}
      size="sm"
      variant={variant}
      type={props.type ?? "button"}
      onClick={onClick && !props.unavailable ? () => onClick() : undefined}
      aria-label={props.ariaLabel ?? props.label}
      data-rvtt-action={props.action}
      title={props.label}
      icon={props.icon}
      iconOnly={props.icon && props.children === undefined ? "always" : undefined}
      pressed={props.pressed}
      armed={props.armed}
      disabled={props.disabled}
      aria-disabled={props.unavailable || undefined}
      style={{
        // A label that wraps has no least width of its own, so it grows from its whole width: from none, it would never take a line of its own.
        flex: props.grow ? (props.wrap ? "1 1 auto" : 1) : "none",
        ...(props.wrap ? { minWidth: 0, maxWidth: "100%", whiteSpace: "normal", textAlign: "center" } : { whiteSpace: "nowrap" }),
        ...(props.unavailable ? { ...buttonLook(variant, { pressed: props.pressed, disabled: true }), cursor: "default" } : null),
      }}
    >
      {props.children}
    </Button>
  );
}

/** − value + with the value itself editable, for elevation and counters. */
export function Stepper(props: {
  value: number;
  onChange(value: number): void;
  step: number;
  min: number;
  max: number;
  label: string;
  unit?: string;
  disabled?: boolean;
  /** What is typed and not yet committed, as NumberField tells it. */
  onPending?(value: number | null | undefined): void;
  /** As NumberField's. */
  enterStays?: boolean;
}) {
  const set = (n: number) => {
    const next = Math.min(props.max, Math.max(props.min, n));
    if (next !== props.value) props.onChange(next);
  };
  return (
    <div {...KEY_REPEATS} style={{ display: "flex", alignItems: "center", gap: theme.space(1) }}>
      <SmallButton label={`${props.label} minus ${props.step}`} onClick={() => set(props.value - props.step)} disabled={props.disabled}>
        −{props.step}
      </SmallButton>
      <DraftNumber
        label={props.label}
        value={props.value}
        min={props.min}
        max={props.max}
        disabled={props.disabled}
        onCommit={(n) => n !== null && set(n)}
        onPending={props.onPending}
        enterStays={props.enterStays}
        width={76}
        align="center"
      />
      {props.unit ? <span style={{ color: theme.color.textMuted, fontSize: theme.font.small }}>{props.unit}</span> : null}
      <SmallButton label={`${props.label} plus ${props.step}`} onClick={() => set(props.value + props.step)} disabled={props.disabled}>
        +{props.step}
      </SmallButton>
    </div>
  );
}

/**
 * A button that asks once more before it acts, for deletes. `busy` is a
 * delete that waits for the server, which ignores further taps.
 * `describedBy` names what the delete takes with it, in both states, so a
 * screen reader hears it with "Tap again to delete" too. `wrap` lets a
 * long label, such as a character's name, wrap inside the button and
 * break inside a long word, where a line is narrower than it. A mouse
 * reads "Click" for the "Tap" in `confirm`, and `worded` says the caller
 * did that with pointerWords(template, names) because the words hold a name.
 */
export function ConfirmButton(props: {
  about: string;
  onConfirm(): void;
  children: ReactNode;
  confirm: string;
  worded?: true;
  label?: string;
  grow?: boolean;
  busy?: boolean;
  describedBy?: string;
  wrap?: boolean;
  icon?: IconName;
  /** The icon alone until armed, then the icon and the confirm words (docs/design/design-v1-icons.md 3.1 rule 6). */
  iconOnly?: boolean;
}) {
  const [armed, setArmed] = useArmed(aboutOf(props.about, wordsOf(props.children), props.label, props.confirm));
  const place = useAskingPlace(armed);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  const confirm = passWords(props.confirm, props.worded);
  const label = armed ? place.name(confirm, !props.iconOnly && typeof props.children === "string" ? props.children : null) : props.label;
  const button = (
    <Button
      ref={place.button}
      size="sm"
      variant="danger"
      armed={armed}
      busy={props.busy}
      icon={props.icon}
      iconOnly={props.iconOnly && !place.worded ? "always" : undefined}
      aria-label={label}
      aria-describedby={props.describedBy}
      title={armed ? confirm : props.label}
      onClick={() => {
        if (armed) {
          setArmed(false);
          props.onConfirm();
        } else {
          // A row it fills has its place already.
          if (!props.grow) place.note();
          setArmed(true);
        }
      }}
      style={{
        flex: props.grow ? 1 : "none",
        ...(props.wrap ? { minWidth: 0, maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere", textAlign: "center" } : { whiteSpace: "nowrap" }),
        ...place.box,
      }}
    >
      {place.says(confirm, props.children)}
    </Button>
  );
  return (
    <>
      {button}
      {place.line ? <AskingLine side={place.line}>{confirm}</AskingLine> : null}
    </>
  );
}

const NOTE_COLOR = { muted: undefined, info: theme.color.text, error: theme.color.dangerText } as const;

/**
 * A short line under a control, in the Help look: muted by default, in
 * text color for `info` (a result or a fact worth reading, which used to
 * wear the turn's cream highlight), or an error in `dangerText`, which
 * reads 5.9:1 on a surface where `danger` read 4.2:1. Not the warning
 * tone: these lines say what happened as often as what it costs, and a
 * caller that means a caution uses Panel.tsx's Note.
 */
export function Note(props: { children: ReactNode; tone?: "muted" | "error" | "info"; tapWords?: true }) {
  const color = NOTE_COLOR[props.tone ?? "muted"];
  return (
    <Help style={color ? { color } : undefined} tapWords={props.tapWords}>
      {props.children}
    </Help>
  );
}
