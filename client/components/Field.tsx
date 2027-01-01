import { createContext, useContext, useId, type CSSProperties, type InputHTMLAttributes, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { chromeZoom, smallUi } from "../features/device/layout.ts";
import { useUiScale } from "../features/device/settings.ts";
import { theme } from "../lib/theme.ts";
import { useTypedText } from "../state/reloadHold.ts";
import { useFoldMark } from "./foldMark.ts";
import { useHeld } from "./Held.tsx";
import { StandContext } from "./kinds/stand.ts";

/**
 * The look of every text, number and select field (docs/design/design-v1-visual.md
 * 2.3): 16 px text, because iOS zooms the whole page when an input with
 * smaller text gets focus (design section 14.4), 44 px tall, a `bg` fill
 * and a `controlBorder` outline, which shows the field's edge at 3:1 on
 * any surface where the old `border` showed it at 1.5:1. An error draws a
 * `danger` outline. A disabled field keeps its place with a quiet outline
 * and a dim value, never a fade.
 */
export function fieldStyle(state: { error?: boolean; disabled?: boolean } = {}): CSSProperties {
  return {
    minHeight: theme.touch,
    minWidth: 0,
    padding: `0 ${theme.space(3)}px`,
    borderRadius: theme.radius.md,
    border: `${theme.line.border}px solid ${state.error ? theme.color.danger : state.disabled ? theme.color.border : theme.color.controlBorder}`,
    background: theme.color.bg,
    color: state.disabled ? theme.color.textDisabled : theme.color.text,
    fontSize: theme.font.input,
    fontFamily: theme.font.body,
    // iOS Safari can refuse focus and typing in a field whose ancestor selects no text, as the group bar's frame does.
    userSelect: "text",
    WebkitUserSelect: "text",
  };
}

/**
 * How wide the words of a field can be, in its own px, before the interface
 * size's zoom. It counts from the field's outer width, since Chrome leaves
 * the padding out of an input's clientWidth and Safari has it in.
 */
export function fieldRoom(field: HTMLInputElement): number {
  const { paddingLeft, paddingRight, borderLeftWidth, borderRightWidth } = getComputedStyle(field);
  return [paddingLeft, paddingRight, borderLeftWidth, borderRightWidth].reduce((room, side) => room - parseFloat(side), field.offsetWidth);
}

/** A number field's width in a FieldRow, right aligned so digits line up down a panel. */
export const NUMBER_FIELD_WIDTH = 88;

/**
 * The id of the hint under the FieldRow a control sits in. A row's control
 * far more often names itself (`aria-label`, as a Step does) than takes
 * the row's label through `htmlFor`, so the hint cannot ride on the label:
 * each field control reads this and lists it in its `aria-describedby`.
 */
const RowHint = createContext<string | undefined>(undefined);

/** A field control's `aria-describedby`: its own descriptions, then the hint of the FieldRow it sits in. */
export function useRowHint(own?: string): string | undefined {
  const hint = useContext(RowHint);
  return [own, hint].filter(Boolean).join(" ") || undefined;
}

/**
 * Ends a FieldRow's hint at a dialog's edge. Context passes through a
 * portal, so without it a picker a row opens, such as the image picker
 * under an Image row, would have its fields described by that row's hint.
 */
export function RowHintScope(props: { children: ReactNode }) {
  return <RowHint.Provider value={undefined}>{props.children}</RowHint.Provider>;
}

/** The room search's anchor id (features/search/entry.ts), set as `data-search` on the control, or on a labeled field's or a row's whole box. */
type Searchable = { search?: string };

/**
 * A field whose text only a button sends gives what it held before anyone
 * typed: what is typed over it holds the page's own reload for an update
 * until it is sent, cleared or off the page, with or without the focus
 * (state/reloadHold.ts useTypedText). One that saves as it is left needs
 * none, and neither does one in a form that reports for itself.
 */
type TypedOver = { typedOver?: string };

/**
 * A plain input in the field look, for a place that labels it another way (`aria-label`, a FieldRow). `number` is for a
 * whole number of zero or more: the number look, the digit keypad and the mark lib/numberEntry.ts reads. A box with a
 * width of its own, or one that takes a sign, sets `data-number` instead.
 */
export function Input(props: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement>; error?: boolean; number?: boolean } & Searchable & TypedOver) {
  const { error, style, search, number, typedOver, ...rest } = props;
  useTypedText(typedOver === undefined ? null : String(props.value ?? ""), typedOver ?? "");
  const describedBy = useRowHint(props["aria-describedby"]);
  const disabled = useHeld(props.disabled);
  return (
    <input
      aria-invalid={error ? true : undefined}
      data-search={search}
      {...(number ? { "data-number": "", inputMode: "numeric" as const } : null)}
      {...rest}
      disabled={disabled}
      aria-describedby={describedBy}
      style={{ ...fieldStyle({ error, disabled }), ...(number ? { width: NUMBER_FIELD_WIDTH, textAlign: "right", fontVariantNumeric: "tabular-nums" } : null), ...style }}
    />
  );
}

/** A native select in the field look. Native, since it is the best picker on a phone, and `color-scheme` draws its menu dark. It is pressed and not typed in, so it has the hand of every other choice. */
export function Select(props: SelectHTMLAttributes<HTMLSelectElement> & { ref?: Ref<HTMLSelectElement>; error?: boolean } & Searchable) {
  const { error, style, search, ...rest } = props;
  const describedBy = useRowHint(props["aria-describedby"]);
  const disabled = useHeld(props.disabled);
  return <select aria-invalid={error ? true : undefined} data-search={search} {...rest} disabled={disabled} aria-describedby={describedBy} style={{ ...fieldStyle({ error, disabled }), cursor: disabled ? "default" : "pointer", ...style }} />;
}

/** A text area in the field look, growing from three lines. */
export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement>; error?: boolean } & Searchable) {
  const { error, style, search, ...rest } = props;
  const describedBy = useRowHint(props["aria-describedby"]);
  const disabled = useHeld(props.disabled);
  return (
    <textarea
      aria-invalid={error ? true : undefined}
      rows={3}
      data-search={search}
      {...rest}
      disabled={disabled}
      aria-describedby={describedBy}
      style={{ ...fieldStyle({ error, disabled }), padding: `${theme.space(2)}px ${theme.space(3)}px`, lineHeight: theme.leading.body, resize: "vertical", ...style }}
    />
  );
}

/**
 * A labeled text input for pages and dialogs: the label above at 14 px
 * weight 600, the field under it, and a hint or an error under that. The
 * error is an alert in `dangerText`, which reads 5.9:1 on a surface where
 * `danger` read 4.2:1.
 *
 * `wrapTrailing` puts the trailing button under a field it would leave
 * narrower than 12em, for a value the person must read whole, such as a
 * password to pass on.
 */
export function Field(
  props: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: ReactNode; error?: string | null; trailing?: ReactNode; wrapTrailing?: boolean; ref?: Ref<HTMLInputElement> } & Searchable & TypedOver,
) {
  const { label, hint, error, trailing, wrapTrailing, style, search, typedOver, ...rest } = props;
  useTypedText(typedOver === undefined ? null : String(props.value ?? ""), typedOver ?? "");
  useFoldMark(error || null);
  const id = useId();
  const hintId = `${id}-hint`;
  const disabled = useHeld(props.disabled);
  return (
    // The column may be narrower than the input's own width (about 20 characters), so a field in a narrow pane shrinks rather than running past its edge. Beside a taller field, as one with an error under it, the input keeps to its label and so to the other's line.
    <div data-search={search} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", alignContent: "start", gap: theme.space(1) }}>
      <label htmlFor={id} style={{ fontSize: theme.font.body14, fontWeight: theme.weight.strong }}>
        {label}
      </label>
      <div style={{ display: "flex", gap: theme.space(2), flexWrap: wrapTrailing ? "wrap" : undefined }}>
        <input
          id={id}
          aria-describedby={hint || error ? hintId : undefined}
          aria-invalid={error ? true : undefined}
          {...rest}
          disabled={disabled}
          style={{ flex: wrapTrailing ? "1 1 12em" : 1, ...fieldStyle({ error: !!error, disabled }), ...style }}
        />
        {trailing}
      </div>
      {error || hint ? (
        <div
          id={hintId}
          role={error ? "alert" : undefined}
          style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: error ? theme.color.dangerText : theme.color.textMuted }}
        >
          {error || hint}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A field in a panel: the label at the left in text color, the control at
 * the right, wrapping under the label on a narrow sheet. Numbers are 88 px
 * wide and right aligned (Input does it for `number`), text takes
 * the rest of the row. `htmlFor` names the control's id, so a tap on the
 * label focuses it.
 *
 * The hint runs under the whole row, not in the label's column, where a
 * long one beside a number field stood five lines tall. It describes the
 * row's controls through `RowHint`, so the label stays the control's name
 * alone. Only the field controls read it (Input, Select, TextArea and the
 * token panel's text and number fields, a Step's included). A row of
 * buttons keeps its hint as text under them, unread as a description.
 *
 * `fill` is for a control that stretches to fill the row (`flex: 1` or
 * `width: 100%`): a text field or a select. Its cell always asks for
 * 160 px, so every stretching control in a column starts at one left edge
 * whatever its own width. Without it the controls ask for their own width.
 *
 * `fixed` is for a control of one width that neither stretches nor wraps,
 * such as a Step, which is wider than the 160 px a row's controls ask
 * for. The label asks for no more than its words, and the control for its
 * whole width, so a short label stays beside it wherever both fit and the
 * row wraps wherever they do not (S2-POS-1).
 *
 * `stack` puts the label on a line of its own over a control that takes the
 * whole row, for a select whose option names are longer than the half a
 * label leaves it (a native select cannot wrap its name).
 */
export function FieldRow(props: { label: string; htmlFor?: string; hint?: ReactNode; fill?: boolean; fixed?: boolean; stack?: boolean; children: ReactNode } & Searchable) {
  const hintId = useId();
  return (
    <div data-search={props.search} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2), minHeight: theme.touch }}>
      {/*
       * A row wraps only where its label and its controls really do not fit
       * (docs/design/design-v1-polish.md R2). Fixed-width controls ask for their
       * own width, up to 160 px: the inner box caps what they ask, and its
       * least width of the whole cell, which wins over the cap, still lets
       * them fill the cell once the line is laid out. A stretching control's
       * own width is its widest option or its default size, which differs
       * from row to row, so a `fill` row asks for 160 px whatever it holds,
       * and its label and cell split the rest as before. The label asks for
       * 110 px, or 40% of a row narrower than 275. Next to 160 px of controls
       * 110 fits only from 278 up, where 40% is more than 110, so `fill`
       * rows lay out and wrap as they did, and a narrow control takes the
       * room: "DC" and its field share a 214 px line, as "On a pass" and its
       * 119 px choice do.
       */}
      <label
        htmlFor={props.htmlFor}
        style={{ flex: props.stack ? "1 1 100%" : `1 1 min(${LABEL_BASIS}px, 40%)`, ...(props.fixed ? { maxWidth: "max-content" } : null), minWidth: 0, fontSize: theme.font.body14, color: theme.color.text }}
      >
        {props.label}
      </label>
      {/*
       * A fixed control's cell asks for the whole control, past the cap, and
       * the label stops growing at its words: the auto margin then keeps the
       * control at the row's end, on the label's line or on its own.
       */}
      <div style={{ ...(props.fixed ? { flex: "none", marginInlineStart: "auto" } : { flex: props.stack ? "1 1 100%" : props.fill ? `1 1 ${CONTROLS_BASIS}px` : "1 1 auto" }), minWidth: 0, display: "flex", justifyContent: "flex-end" }}>
        <div style={{ ...(props.fixed ? null : { minWidth: "100%", maxWidth: props.stack ? undefined : CONTROLS_BASIS }), display: "flex", gap: theme.space(2), alignItems: "center", justifyContent: "flex-end" }}>
          <RowHint.Provider value={props.hint ? hintId : undefined}>{props.children}</RowHint.Provider>
        </div>
      </div>
      {props.hint ? (
        // 4 px under the controls, as Field's hint sits under its input, where the row's wrap gap is 8.
        <div id={hintId} style={{ flexBasis: "100%", marginTop: -theme.space(1), fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted }}>
          {props.hint}
        </div>
      ) : null}
    </div>
  );
}

/** What a FieldRow's label and its controls (at most, or always with `fill`) ask for on one line before the row wraps. */
const LABEL_BASIS = 110;
const CONTROLS_BASIS = 160;

/**
 * A page's card under its heading. `titleRef` makes the heading one that
 * takes focus from script (`tabIndex={-1}`), never a Tab stop, for a page
 * that moves focus to the card it just showed, such as the join's second
 * step.
 */
export function Card(props: { title?: string; titleRef?: Ref<HTMLHeadingElement>; about?: string; children: ReactNode }) {
  const title = props.title ? (
    <h2 ref={props.titleRef} tabIndex={props.titleRef ? -1 : undefined} style={{ margin: 0, fontSize: theme.font.heading, fontWeight: theme.weight.bold }}>
      {props.title}
    </h2>
  ) : null;
  return (
    <section
      style={{
        background: theme.color.surface,
        border: `${theme.line.border}px solid ${theme.color.border}`,
        borderRadius: theme.radius.lg,
        padding: theme.space(4),
        display: "grid",
        gridTemplateColumns: "minmax(0, 1fr)",
        gap: theme.space(3),
      }}
    >
      {props.about ? (
        <div>
          {title}
          <p style={{ margin: 0, color: theme.color.textMuted, fontSize: theme.font.body14 }}>{props.about}</p>
        </div>
      ) : (
        title
      )}
      {props.children}
    </section>
  );
}

export function ErrorText(props: { children: ReactNode; ref?: Ref<HTMLParagraphElement> }) {
  useFoldMark(typeof props.children === "string" && props.children !== "" ? props.children : null);
  if (!props.children) return null;
  return (
    <p ref={props.ref} role="alert" style={{ margin: 0, color: theme.color.dangerText, fontSize: theme.font.body14 }}>
      {props.children}
    </p>
  );
}

/** The zoom the page around it draws at, 1 outside a Page. */
const PageZoom = createContext(1);

/** For a part of a page that must draw at its own size, such as Cloudflare's widget (Turnstile.tsx), which cancels this. */
export function usePageZoom(): number {
  return useContext(PageZoom);
}

/**
 * A full-height page with a centered column, clear of the notch and home
 * bar. The column draws at the interface size a room would show in this
 * window, so a size chosen here or in a room holds on both. The padding
 * around it stays at 100%: at 150% it would take 8 px more from each side
 * of a phone's column, and `zoom` multiplies a viewport unit too. `zoom`
 * false is for a table display's pages, since a TV has a text size of its
 * own.
 */
export function Page(props: { children: ReactNode; zoom?: boolean }) {
  const shown = useUiScale();
  const scale = props.zoom === false ? 1 : shown;
  return (
    <main
      style={{
        minHeight: "100dvh",
        background: theme.color.bg,
        color: theme.color.text,
        fontFamily: theme.font.body,
        padding: `calc(${theme.safe.top} + ${theme.space(6)}px) calc(${theme.safe.right} + ${theme.space(4)}px) calc(${theme.safe.bottom} + ${theme.space(6)}px) calc(${theme.safe.left} + ${theme.space(4)}px)`,
      }}
    >
      <div {...smallUi(scale)} style={{ maxWidth: 480, margin: "0 auto", display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(4), ...chromeZoom(scale) }}>
        <PageZoom.Provider value={scale}>
          <StandContext.Provider value="in">{props.children}</StandContext.Provider>
        </PageZoom.Provider>
      </div>
    </main>
  );
}
