import { Children, isValidElement, useId, type CSSProperties, type ReactNode, type Ref } from "react";
import { MARK_RING } from "../lib/memberColor.ts";
import { theme } from "../lib/theme.ts";
import { Icon } from "./Icon.tsx";
import { ACCENT_EDGE } from "./looks.ts";

/**
 * One line of a list (docs/design/design-v1-visual.md 2.3): members, scenes,
 * rooms, characters, the outliner. At least 44 px, or 56 px with a detail
 * line. A leading slot (a 32 px disk or a 20 px dot), the title at 16 px
 * weight 600 cut with an ellipsis, a detail line at 13 px muted, and a
 * trailing slot for a value, a tag, a small button or the more button.
 *
 * `onClick` makes the whole row one button, which then looks like a card:
 * raised, rounded, outlined (Menu items, the Claim page's "This is me",
 * character cards). Its trailing slot must then hold no control of its
 * own, since a button inside a button is not allowed. `chosen` (the scene
 * you are on) takes the accent tint and outline. `turn` marks the
 * creature whose turn it is, in the fixed cream highlight, never the
 * accent. `pressed` makes the row a toggle button, such as a known form
 * chosen (docs/design/design-v1-known-forms.md 5.2): `chosen`'s look without its
 * `aria-current`, and a check in the leading slot, which an unpressed one
 * keeps empty so the titles line up.
 *
 * A row that unfolds a short body under itself keeps its own look, never
 * the chosen tint, and ends in `RowChevron` (docs/design/design-v1-look-pass-2.md
 * 2.5).
 */
export function Row(props: {
  ref?: Ref<HTMLButtonElement>;
  leading?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  trailing?: ReactNode;
  chosen?: boolean;
  turn?: boolean;
  /** A toggle row's state, as `aria-pressed`. Only with `onClick`. */
  pressed?: boolean;
  /** Shows the card look without being a button, for a card whose actions sit in its trailing slot. */
  card?: boolean;
  disabled?: boolean;
  onClick?(): void;
  /** The button's name, when the row's visible text would read poorly as one. */
  label?: string;
  /** For a row that shows or hides what is under it, as a disclosure: its button's `aria-expanded`. */
  expanded?: boolean;
  /**
   * A detail that wraps onto as many lines as it needs, never cut, and that
   * describes the button rather than naming it, so a disclosure is named by
   * its title alone, as a re-sync's group of changes is with its summary
   * (docs/design/design-v1-resync.md 3.3).
   */
  fullDetail?: boolean;
  /**
   * A title that wraps onto as many lines as it needs, never cut, for a row
   * that names an action which must read whole, such as "Get on Treasure
   * chest" on a 320 px phone.
   */
  wrapTitle?: boolean;
  /**
   * A detail that wraps onto as many lines as it needs, never cut, and still
   * names the button with the title, unlike `fullDetail`'s, such as a
   * character's HP and who plays it.
   */
  wrapDetail?: boolean;
  /**
   * For a row whose words matter more than what ends it, such as a member's
   * name beside Color: the title and the detail wrap between words and are
   * never cut, and the trailing slot goes under them where it leaves no room
   * for the longest word.
   */
  wordsFirst?: boolean;
  /** The work this row started is under way: `aria-busy` on its button. Only with `onClick`. */
  busy?: boolean;
  /** `data-*` attributes on its button, by which a list's own keys find its rows, such as the Attach list's `data-attach-row`. Only with `onClick`. */
  data?: Record<`data-${string}`, string>;
  /**
   * A stable id for a row that opens a panel's subpage, as `data-opener`,
   * so Back finds this row again even after the list mounts anew,
   * reorders, or holds another row of the same name
   * (features/panels.ts useSubpageFocus).
   */
  opener?: string;
  /** The shortcut it does, from state/shortcuts.ts useKeyHint: `title` its hover title with the key, "View (I)", and `aria` its `aria-keyshortcuts`. Only with `onClick`. */
  keys?: { title: string; aria: string };
  /** The room search's anchor id (features/search/entry.ts), as `data-search` on its button. Only with `onClick`. */
  search?: string;
  style?: CSSProperties;
}) {
  const card = props.card === true || props.onClick !== undefined;
  const titleId = useId();
  const detailId = useId();
  const full = props.fullDetail === true && props.detail !== undefined && props.detail !== null;
  const first = props.wordsFirst === true;
  const look: CSSProperties = props.chosen || props.pressed
    ? { background: theme.color.accentTint, border: `${theme.line.border}px solid ${theme.color.accent}`, ...ACCENT_EDGE }
    : props.turn
      ? { background: theme.color.turnTint, border: `${theme.line.border}px solid ${theme.color.accentSoft}` }
      : card
        ? { background: theme.color.surfaceRaised, border: `${theme.line.border}px solid ${theme.color.border}` }
        : { background: "transparent", border: `${theme.line.border}px solid transparent` };
  const style: CSSProperties = {
    display: "flex",
    alignItems: "center",
    gap: theme.space(3),
    // The longest word it asks for counts inside the row alone (`contain`): a name of one long word would else widen the panel instead of breaking.
    ...(first ? { flexWrap: "wrap", rowGap: theme.space(1), contain: "inline-size" } : null),
    width: "100%",
    minHeight: props.detail ? 56 : theme.touch,
    padding: `${theme.space(2)}px ${theme.space(3)}px`,
    borderRadius: card || props.chosen || props.pressed || props.turn ? theme.radius.md : 0,
    color: props.disabled ? theme.color.textDisabled : theme.color.text,
    fontFamily: theme.font.body,
    textAlign: "left",
    ...look,
    ...props.style,
  };
  const leading =
    props.pressed === undefined ? props.leading : (
      <span aria-hidden style={{ display: "grid", placeItems: "center", width: 20, height: 20, color: theme.color.accent }}>
        {props.pressed ? <Icon name="check" size="md" /> : null}
      </span>
    );
  const wraps: CSSProperties = { overflowWrap: first ? "break-word" : "anywhere" };
  const cut: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
  const words = (
    // With `wordsFirst` the row asks for the longest word's width, which `anywhere` or a grid's column would make a letter's.
    <span style={first ? { flex: "1 1 auto", minWidth: 0, display: "flex", flexDirection: "column", gap: theme.space(0.5) } : { flex: 1, minWidth: 0, display: "grid", gap: theme.space(0.5) }}>
      <span
        id={full ? titleId : undefined}
        style={{
          fontSize: theme.font.input,
          fontWeight: theme.weight.strong,
          lineHeight: theme.leading.tight,
          ...(first || props.wrapTitle ? wraps : cut),
        }}
      >
        {props.title}
      </span>
      {props.detail ? (
        <span
          id={full ? detailId : undefined}
          style={{
            fontSize: theme.font.small,
            lineHeight: full ? theme.leading.body : theme.leading.tight,
            color: props.disabled ? theme.color.textDisabled : theme.color.textMuted,
            ...(first || full || props.wrapDetail ? wraps : cut),
          }}
        >
          {props.detail}
        </span>
      ) : null}
    </span>
  );
  const named = (
    <>
      {leading ? <span style={{ flex: "none", display: "grid", placeItems: "center" }}>{leading}</span> : null}
      {words}
    </>
  );
  const body = (
    <>
      {first ? <span style={{ flex: "1 1 auto", width: "min-content", minWidth: 0, display: "flex", alignItems: "center", gap: theme.space(3) }}>{named}</span> : named}
      {props.trailing ? <span style={{ flex: "none", display: "flex", alignItems: "center", gap: theme.space(2), ...(first ? { marginInlineStart: "auto" } : null) }}>{props.trailing}</span> : null}
    </>
  );
  if (!props.onClick) {
    return (
      <div data-opener={props.opener} style={style}>
        {body}
      </div>
    );
  }
  return (
    <button
      ref={props.ref}
      type="button"
      {...props.data}
      data-opener={props.opener}
      data-search={props.search}
      aria-label={props.label}
      aria-labelledby={full && props.label === undefined ? titleId : undefined}
      aria-describedby={full ? detailId : undefined}
      aria-current={props.chosen ? true : undefined}
      aria-pressed={props.pressed}
      aria-expanded={props.expanded}
      aria-busy={props.busy ? true : undefined}
      aria-keyshortcuts={props.keys?.aria}
      title={props.keys?.title}
      disabled={props.disabled}
      onClick={(e) => {
        // A disclosure takes focus before it folds, so a field being typed in under it blurs and commits first, and focus stays on the row.
        if (props.expanded !== undefined) e.currentTarget.focus();
        props.onClick?.();
      }}
      style={{ ...style, cursor: props.disabled ? "default" : "pointer" }}
    >
      {body}
    </button>
  );
}

/**
 * The 1 px line over a row of a list, which splits it from the row before.
 * The first row draws it too, clear, so every row of a kind is as tall as
 * the next: a zoomed border is rounded down to a whole pixel, so a first
 * row without one stood a pixel shorter than the rest, and 2 px at 200%.
 */
export function lineAbove(first: boolean): CSSProperties {
  return { borderTop: `${theme.line.border}px solid ${first ? "transparent" : theme.color.border}` };
}

/**
 * Rows in a list, split by 1 px lines (lineAbove). A card row needs none: give card
 * rows a gap instead. Each item is keyed by its row's own key, so when the
 * list reorders or grows, a row moves with its item and keeps its focus
 * and state. Keyed by position, a moved row would mount afresh in another
 * item.
 */
export function RowList(props: { label?: string; children: ReactNode }) {
  const items = Children.toArray(props.children);
  return (
    <ul aria-label={props.label} style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {items.map((child, i) => (
        <li key={isValidElement(child) && child.key !== null ? child.key : i} style={lineAbove(i === 0)}>
          {child}
        </li>
      ))}
    </ul>
  );
}

/**
 * The end of a row that unfolds what is under it: one chevron, muted, at
 * `md`, pointing down while open and right while folded, so every such row
 * draws the same one (docs/design/design-v1-look-pass-2.md 2.5). Decoration only:
 * the row's `aria-expanded` says the state.
 */
export function RowChevron(props: { open: boolean }) {
  return <Icon name={props.open ? "chevronDown" : "chevronRight"} size="md" style={{ color: theme.color.textMuted }} />;
}

/** A row's leading dot, in a member's color, with the ring every such mark wears (lib/memberColor.ts). */
export function RowDot(props: { color: string; size?: number }) {
  const size = props.size ?? 20;
  return <span aria-hidden style={{ display: "block", width: size, height: size, borderRadius: theme.radius.round, background: props.color, boxShadow: MARK_RING }} />;
}

/**
 * A member's color dot before their name, as a checkbox's label (Owners,
 * Players, a handout's players, a group's Owners). A block, not an inline box: on a line, an inline flex box
 * sits by its first item's baseline, which for the dot is its bottom edge,
 * and that left the name 1.5 px high in its row at 130% (LP22-ALIGN-2).
 */
export function DotLabel(props: { color: string; children: ReactNode }) {
  return (
    <span style={{ display: "flex", alignItems: "center", gap: theme.space(2) }}>
      <RowDot color={props.color} size={12} />
      {props.children}
    </span>
  );
}

/** A row's 32 px leading disk: a picture, or initials on a color. */
export function RowDisk(props: { color?: string; image?: string; children?: ReactNode }) {
  return (
    <span
      aria-hidden
      style={{
        display: "grid",
        placeItems: "center",
        width: 32,
        height: 32,
        borderRadius: theme.radius.round,
        overflow: "hidden",
        background: props.color ?? theme.color.surfaceRaised,
        color: theme.color.white,
        fontSize: theme.font.small,
        fontWeight: theme.weight.bold,
      }}
    >
      {props.image ? <img src={props.image} alt="" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} /> : props.children}
    </span>
  );
}
