import { useId, type ButtonHTMLAttributes, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import { KIND_SIZES, type KindName, type KindState } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { useHeld } from "../Held.tsx";
import { Icon, type IconName } from "../Icon.tsx";
import { Spinner } from "../Loading.tsx";
import { addsWords, useTooltip } from "../Tooltip.tsx";
import { atWork, LOOKS, lookless, wear } from "./look.ts";
import { Said } from "./Said.tsx";
import { signHang } from "./signs.ts";

/** What every kind takes from a caller: names, ids and handlers. Never a style, so a screen can't draw a kind its own way. */
export type OwnProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "style" | "className" | "color" | "children" | "type" | "onChange"> & {
  ref?: Ref<HTMLButtonElement>;
  /** The room search's anchor id (features/search/entry.ts), set as `data-search`. */
  search?: string;
};

/**
 * Work this control started that is still under way. It keeps its words and
 * its width, and a spinner takes its sign's place, or stands before the words
 * where it has none, in room held from the start. So `busy` is false, not
 * left out, on one that may be busy.
 *
 * `busyWords` ("Saving") are said once to a screen reader and not shown:
 * most of them don't tell what `aria-busy` on a button means. Work that takes
 * less than a moment says nothing (Said.tsx).
 *
 * `busyIn: "words"` is for a line with no room to spare for the spinner: it
 * stands in the words' place, and they hold the width unseen.
 */
export type Busy = { busy?: undefined; busyWords?: undefined; busyIn?: undefined } | { busy: boolean; busyWords: string; busyIn?: "words" };

/** The key that does the same: `title` is the hover title with the key in it ("Locked (L)"), and `aria` the control's `aria-keyshortcuts`. */
export type Keys = { title: string; aria: string };

/**
 * Why a control is off for now. Unlike `disabled` it keeps the focus and its
 * place in the Tab order, as Save does that turns to Saved under a finger,
 * and a keyboard reaches the reason. The control does not draw the reason:
 * the same words stand near it, as in a Foot's line.
 */
export type Why = { why?: string };

/** Told of a press on a control that is off with a reason, by finger, mouse or key. Nobody but a screen reader gets the reason from the control itself, so a list with many of them says it in its own line then. */
export type OnWhy = { onWhy?(): void };

/** What a control shows at one time: a sign, words, a line under them and the sign after them. */
export type Face = { before?: ReactNode; words?: ReactNode; detail?: { words: string; color: string; id?: string }; after?: ReactNode };

/** `maxWidth` too, or a word longer than the line would widen the line in place of breaking. */
const LINE: CSSProperties = { display: "inline-flex", alignItems: "center", gap: theme.space(2), gridArea: "1 / 1", minWidth: 0, maxWidth: "100%" };
/** What the box's own sides and edge leave of the least width a tap needs. The words carry it, so the box itself may still ask for its longest word. */
const LEAST_WORDS = KIND_SIZES.height - 2 * KIND_SIZES.side - 2;

/**
 * The words of a control, or one of its two texts. globals.css stands them
 * by the middle of their capitals ([data-words]), which it can only do for a
 * box: a child of a flex or grid box, never of a line of text. A gray bar
 * can stand for them (dev/Kinds.tsx), which is how a look is tested without
 * its words.
 */
export function Words(props: { children: ReactNode; id?: string; "aria-hidden"?: true; style?: CSSProperties }) {
  return (
    <span id={props.id} aria-hidden={props["aria-hidden"]} data-words="" style={{ minWidth: 0, ...props.style }}>
      {props.children}
    </span>
  );
}

/** Leaves as much room over and under the detail's letters as the words have around their larger ones, so the two lines stand in the middle by their boxes and by what is painted. */
const DETAIL_LEADING = 1.25;

function Shown(props: { face: Face; hidden?: boolean }) {
  const { before, words, detail, after } = props.face;
  const said = words === undefined ? null : <Words>{words}</Words>;
  return (
    <span aria-hidden={props.hidden ? true : undefined} data-kept={props.hidden ? "" : undefined} style={props.hidden ? { ...LINE, visibility: "hidden" } : LINE}>
      {before}
      {detail === undefined ? (
        said
      ) : (
        <span data-lines="" style={{ display: "flex", flexDirection: "column", gap: theme.space(0.5), minWidth: 0, textAlign: "start" }}>
          {said}
          <Words id={detail.id} style={{ fontSize: theme.font.small, fontWeight: theme.weight.regular, lineHeight: DETAIL_LEADING, color: detail.color }}>{detail.words}</Words>
        </span>
      )}
      {after}
    </span>
  );
}

/**
 * What a control shows now over unseen copies of all else it can show, so it
 * is always as wide and as high as the largest of them: a tap never moves
 * the control beside it. `others` may name the present face too.
 *
 * While it is busy a spinner takes the sign's place, or stands before the
 * words where there is none. One that may be busy keeps that room, unless
 * the spinner takes the words' own (`busyIn`).
 *
 * `start` puts shorter words at the start of that room, not in its middle:
 * without a box around it, nobody sees why they stand in from the edge.
 */
export function Faces(props: { face: Face; others?: readonly Face[]; busy?: boolean; busyIn?: "words"; start?: boolean }) {
  const { face, others = [], busy, busyIn, start } = props;
  const all = [face, ...others];
  const kept = [...all.slice(busy ? 0 : 1), ...(busy === undefined || busyIn ? [] : all.filter((f) => !f.before).map(working))];
  return (
    <span style={{ display: "inline-grid", justifyItems: start ? "start" : "center", alignItems: "center", minWidth: LEAST_WORDS }}>
      <Shown face={!busy ? face : busyIn ? working({}) : working(face)} />
      {kept.map((f, i) => (
        <Shown key={i} face={f} hidden />
      ))}
    </span>
  );
}

function working(face: Face): Face {
  return { ...face, before: <Spinner size={theme.icon.sm} /> };
}

const ICON_ALONE: CSSProperties = { width: KIND_SIZES.height, flex: "none" };
/** Words may wrap where a line can't hold them, and never run past the edge: a phone at 200% has room for about 13 letters. */
export const WITH_WORDS: CSSProperties = { minWidth: undefined, textAlign: "center", overflowWrap: "break-word", textWrap: "balance", lineHeight: theme.leading.tight };

/** For one that a long press opens a menu on, as a roll's options. The finger would select its words too, and an iPhone would open a menu of its own. */
const HOLDS: CSSProperties = { WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" };

/** A line of a popover, whose words start where those of its headings and its other lines do. So its box, seen under a mouse, stands out over both edges by its sides. */
const ACROSS: CSSProperties = { justifyContent: "flex-start", textAlign: "start", textWrap: undefined, width: `calc(100% + ${2 * KIND_SIZES.side}px)`, marginInline: -KIND_SIZES.side, paddingInline: KIND_SIZES.side - theme.line.border };

/**
 * The control under every kind that is one button: what is the same for all
 * of them. It is off while its group is held, ignores taps while busy and
 * keeps the focus then, and says its name in a tooltip when an icon stands
 * alone. A kind gives it a look, a state and what to show.
 */
export function Press(
  props: OwnProps & Why & OnWhy & {
    kind: KindName;
    state?: KindState;
    face: Face;
    others?: readonly Face[];
    /** An icon alone, with this name. */
    alone?: { icon: IconName; name: string };
    busy?: boolean;
    busyIn?: "words";
    /** A link in place of a button, for what has an address. `out` opens it in a new tab. */
    href?: string;
    /** With `href`: the browser saves what is there under this name. */
    download?: string;
    out?: boolean;
    submit?: boolean;
    /** As wide as the popover it is a line of, whose words then stand on one edge with those around it. */
    line?: boolean;
    /** The sign its words begin or end with, where it stands on an edge as the first or the last in a line. */
    edges?: { start?: IconName; end?: IconName };
    busyWords?: string;
    /** What a screen reader hears once, as it comes: a question a tap has put. "" while there is nothing to say, so its place is there before it is needed. */
    says?: string;
  },
) {
  const { kind, state = "rest", face, others, alone, busy, busyWords, busyIn, says, why, onWhy, href, out, submit, line, edges, search, title, disabled: ownDisabled, onClick, onPointerEnter, onPointerLeave, onPointerDown, onPointerUp, onPointerCancel, onClickCapture, onFocus, onBlur, ref, ...rest } = lookless(props);
  const disabled = useHeld(ownDisabled);
  const inert = !disabled && why !== undefined;
  const isOff = disabled || inert;
  const whyId = useId();
  const shownState = isOff ? (state === "chosen" ? "offChosen" : "off") : busy ? atWork(state === "chosen", state === "armed") : state;
  const { style, ...marks } = wear(kind, shownState);
  // With its words out of sight for a spinner, a control is still named by them.
  const name = rest["aria-label"] ?? alone?.name ?? (busyIn && typeof face.words === "string" ? face.words : undefined);
  const tooltip = useTooltip(title ?? name ?? "", { describes: addsWords(title, name) });
  const describedBy = [rest["aria-describedby"], inert ? whyId : null].filter(Boolean).join(" ") || undefined;
  const handlers = { onPointerEnter, onPointerLeave, onPointerDown, onPointerUp, onPointerCancel, onClickCapture, onFocus, onBlur };
  const named = tooltip.anchor({ ...handlers, "aria-describedby": describedBy });
  const look: CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    // A link's line under its words is a kind's to give.
    textDecorationLine: "none",
    ...style,
    ...(alone ? ICON_ALONE : line ? { ...WITH_WORDS, ...ACROSS } : WITH_WORDS),
    // What hangs is wider than its line by what hangs (globals.css [data-hang]), and so is a line that stands out.
    ...(LOOKS[kind].hang > 0 || line ? null : { maxWidth: "100%" }),
    // Words beside a sign start next to it when they wrap.
    ...(face.before ? { textAlign: "start" } : null),
    ...(rest.onContextMenu ? HOLDS : null),
    ...hangs(kind, alone ? { start: alone.icon, end: alone.icon, size: theme.icon.md } : { ...edges, size: theme.icon.sm }),
  };
  const common = {
    "data-search": search,
    "aria-busy": busy ? true : undefined,
    "aria-disabled": inert ? true : undefined,
    ...rest,
    // Last, since globals.css draws by them.
    "data-taps": undefined,
    "data-chosen": undefined,
    "data-off": undefined,
    "data-flat": undefined,
    ...marks,
    "data-hang": LOOKS[kind].hang > 0 ? "" : undefined,
    "aria-label": name,
    "aria-describedby": describedBy,
    title: alone ? undefined : title,
    ...(alone ? named : handlers),
    // A finger's hold opens its menu, so it does not show its name as well. A mouse and the keyboard still do, and a mouse's press closes the name, which would stand over the menu.
    ...(alone && rest.onContextMenu ? { onPointerDown: (e: PointerEvent<HTMLButtonElement>) => (e.pointerType === "touch" ? onPointerDown?.(e) : named.onPointerDown(e)), onPointerUp, onPointerCancel, onClickCapture } : null),
    style: look,
  };
  const inside = (
    <>
      {alone ? busy ? <Spinner size={theme.icon.md} /> : <Icon name={alone.icon} size="md" /> : <Faces face={face} others={others} busy={busy} busyIn={busyIn} start={line || LOOKS[kind].hang > 0} />}
      {/* Hidden, so it is no part of the name, and still its description. */}
      {inert ? (
        <span id={whyId} hidden>
          {why}
        </span>
      ) : null}
    </>
  );
  // Not `disabled`: busy, or off with a reason, it keeps the focus.
  const deaf = busy === true || inert;
  const pressedDeaf = (e: MouseEvent) => {
    // A link's own default would lead there, and a submit button's would send the form again.
    e.preventDefault();
    if (inert) onWhy?.();
  };
  const control =
    href !== undefined && !disabled ? (
      // It keeps its address while busy: a tap that starts the work draws it busy before the browser has followed the link, which would then lead nowhere.
      <a
        {...(common as object)}
        {...(deaf ? { "aria-disabled": true, onAuxClick: (e: MouseEvent) => e.preventDefault() } : null)}
        href={href}
        onClick={(e) => {
          if (deaf) pressedDeaf(e);
          else (onClick as unknown as ((e: MouseEvent<HTMLAnchorElement>) => void) | undefined)?.(e);
        }}
        {...(out ? { target: "_blank", rel: "noreferrer" } : null)}
      >
        {inside}
      </a>
    ) : (
      <button
        {...common}
        ref={ref}
        type={submit ? "submit" : "button"}
        disabled={disabled}
        onClick={(e) => {
          if (deaf) pressedDeaf(e);
          else onClick?.(e);
        }}
      >
        {inside}
      </button>
    );
  return (
    <>
      {control}
      {alone ? tooltip.tip : null}
      <Said asks={says} busy={busy} busyWords={busyWords} />
    </>
  );
}

/** How far a control without a box stands past the edge as the first or the last in a line (globals.css, data-hang), so its letters or its sign's paint stand on it. */
function hangs(kind: KindName, edges: { start?: IconName; end?: IconName; size: number }): Record<string, string> | null {
  const { hang } = LOOKS[kind];
  if (hang === 0) return null;
  const by = (side: "start" | "end") => `${hang + (edges[side] ? signHang(edges[side], side, edges.size) : 0)}px`;
  return { "--rvtt-hang-start": by("start"), "--rvtt-hang-end": by("end") };
}

/** A sign beside words, at their size. */
export function Sign(props: { name: IconName }) {
  return <Icon name={props.name} size="sm" />;
}
