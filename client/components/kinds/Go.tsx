import { useId, type CSSProperties, type MouseEventHandler, type ReactElement, type ReactNode } from "react";
import { VISUALLY_HIDDEN } from "../../lib/a11y.ts";
import { KIND_SIZES } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { useHeld } from "../Held.tsx";
import { Icon } from "../Icon.tsx";
import { Spinner } from "../Loading.tsx";
import { atWork, BIN_CLEAR, LOOKS, wear } from "./look.ts";
import { Press, Sign, Words, type Busy, type Keys, type OwnProps } from "./Press.tsx";
import { Said } from "./Said.tsx";
import { atTheEnd, SIGNS, type OwnIcon } from "./signs.ts";

/** What `out` adds to a name: its arrow says it only to who sees it. */
const NEW_TAB = " (opens in a new tab)";

function SaysNewTab() {
  return <span style={VISUALLY_HIDDEN}>{NEW_TAB}</span>;
}

const named = (label: string | undefined, out: boolean | undefined) => (label !== undefined && out ? label + NEW_TAB : label);

/**
 * Takes you to something else, and changes nothing: a panel, a page, a stat
 * block. The arrow points right, and `out` turns it into the arrow out of a
 * box, for what opens in a new tab, and says so to a screen reader.
 *
 * `here` marks the place you are at, in an index that shows it.
 */
export function Go(props: OwnProps & { children: string; icon?: OwnIcon; href?: string; out?: boolean; here?: boolean }) {
  const { children, icon, out, here, ...rest } = props;
  const arrow = out ? SIGNS.out : SIGNS.goes;
  return (
    <Press
      {...rest}
      aria-label={named(rest["aria-label"], out)}
      out={out}
      kind="go"
      state={here ? "chosen" : "rest"}
      aria-current={here ? "page" : undefined}
      face={{ before: icon ? <Sign name={icon} /> : undefined, words: children, after: out ? [<Sign key="arrow" name={arrow} />, <SaysNewTab key="says" />] : <Sign name={arrow} /> }}
      edges={{ start: icon, end: arrow }}
    />
  );
}

/**
 * A Go in a sentence, told by its underline. The one control with less than
 * 44 px to tap, as it is as high as its line. It leads somewhere, and never
 * acts. On a line of its own it is a Go.
 */
export function GoLink(props: { children: ReactNode; href?: string; out?: boolean; onClick?: MouseEventHandler<HTMLElement> }) {
  const { style, ...marks } = wear("goLink");
  const look: CSSProperties = { ...style, display: "inline", font: "inherit", lineHeight: "inherit", textAlign: "inherit", maxWidth: "100%", overflowWrap: "break-word" };
  const words = (
    <Words>
      {props.children}
      {props.out ? <SaysNewTab /> : null}
    </Words>
  );
  if (props.href === undefined) {
    return (
      <button type="button" {...marks} onClick={props.onClick} style={look}>
        {words}
      </button>
    );
  }
  return (
    <a {...marks} href={props.href} {...(props.out ? { target: "_blank", rel: "noreferrer" } : null)} onClick={props.onClick} style={look}>
      {words}
    </a>
  );
}

/**
 * One thing in a list. The fill is one tap, which goes to that thing, and
 * nothing inside it is a target of its own. At most two more controls stand
 * `beside` it, each with its own 44 px, and a bin 16 px clear of both. The
 * rest go into three dots.
 *
 * They go onto a line of their own where they would leave the name too little
 * room. With `level` they stay beside it at any width, and the picture goes
 * instead: for icons without words, of which nobody could tell whether they
 * belong to the row over them or to the one under them.
 *
 * The arrow at the end says that the row opens a page. `index` leaves it
 * out, for a row that does something else: it changes the scene, picks a
 * monster or opens a window. The spinner of one with a picture turns on the picture then, so
 * its words keep the whole width and stay as they are while it turns. `line` is the form without a box, for a list that is a menu of
 * the page. `shown` marks the part of the app that is open, in an index of
 * them all, by a tab's line under it. `out` is for what opens in a new tab,
 * as on a Go. `why` says why a row is off, in place of its detail. It is the
 * row's description, not part of its name, so a `label` never hides it.
 * `keys` is the shortcut that does the same (state/shortcuts.ts useKeyHint).
 */
export function GoRow(props: Busy & {
  children: string;
  detail?: ReactNode;
  /** Its picture, its dot or its icon. */
  leading?: ReactNode;
  /** A value or a tag at its end, before the arrow. Never a control. */
  value?: ReactNode;
  beside?: ReactElement | readonly [ReactElement, ReactElement];
  level?: boolean;
  here?: boolean;
  shown?: boolean;
  index?: boolean;
  line?: boolean;
  out?: boolean;
  why?: string;
  label?: string;
  keys?: Keys;
  opener?: string;
  search?: string;
  /** Marks on its button by which other parts of the app find it. */
  data?: Record<`data-${string}`, string>;
  onClick(): void;
}) {
  const held = useHeld();
  const whyId = useId();
  const onPicture = props.index === true && !props.out && props.leading !== undefined;
  // Off by its own `why`, it keeps the focus, so a keyboard reaches the words that say why.
  const inert = !held && props.why !== undefined;
  const off = held || inert;
  const { busy, here, level, line, out, shown } = props;
  const arrow = out ? SIGNS.out : SIGNS.goes;
  const { style, ...marks } = shown && !off ? wear("goRow", busy ? "chosenBusy" : "chosen", SHOWN) : wear(line ? "goLine" : "goRow", off ? "off" : busy ? atWork(here === true) : here ? "chosen" : "rest");
  const detail = props.why ?? props.detail;
  const quiet = off ? theme.color.textDisabled : theme.color.textMuted;
  const fill = (
    <button
      type="button"
      {...marks}
      disabled={held}
      aria-disabled={inert ? true : undefined}
      aria-label={named(props.label, out)}
      aria-describedby={props.why !== undefined ? whyId : undefined}
      aria-current={here || shown ? "true" : undefined}
      aria-busy={busy ? true : undefined}
      aria-keyshortcuts={props.keys?.aria}
      title={props.keys?.title}
      data-opener={props.opener}
      data-search={props.search}
      {...props.data}
      onClick={() => {
        if (!busy && !inert) props.onClick();
      }}
      style={{ ...style, ...FILL, ...(detail && !line ? { minHeight: WITH_DETAIL } : null) }}
    >
      {props.leading ? (
        <span data-row-picture="" style={{ position: "relative", flex: "none", display: "grid", placeItems: "center" }}>
          {props.leading}
          {busy && onPicture ? (
            <span style={ON_PICTURE}>
              <Spinner size={theme.icon.sm} />
            </span>
          ) : null}
        </span>
      ) : null}
      <span data-lines="" style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: theme.space(0.5), lineHeight: theme.leading.tight }}>
        <Words style={{ overflowWrap: "break-word" }}>{props.children}</Words>
        {out ? <SaysNewTab /> : null}
        {detail ? (
          <Words id={props.why !== undefined ? whyId : undefined} aria-hidden={props.why !== undefined ? true : undefined} style={{ fontSize: theme.font.small, fontWeight: theme.weight.regular, lineHeight: theme.leading.body, color: quiet, overflowWrap: "break-word" }}>
            {detail}
          </Words>
        ) : null}
        {/* Draws nothing. The row counts as this wide when it is decided whether the controls fit beside it, and may still be narrower on a line of its own. */}
        {props.beside && !level ? <span aria-hidden style={{ width: NAME_ROOM, maxWidth: "100%", marginTop: -theme.space(0.5) }} /> : null}
      </span>
      {props.value !== undefined ? <span style={{ flex: "none", display: "flex", alignItems: "center", fontSize: theme.font.body14, fontWeight: theme.weight.regular, color: quiet }}>{props.value}</span> : null}
      {/* The spinner takes the arrow's place, and an index with no picture keeps that place only where it can be busy. A row too narrow for its picture has the spinner here (globals.css). */}
      {busy && onPicture ? (
        <span data-row-spinner="">
          <Spinner size={theme.icon.sm} />
        </span>
      ) : busy ? <Spinner size={theme.icon.sm} /> : props.index && !out ? busy === undefined || onPicture ? null : <span aria-hidden style={{ flex: "none", width: theme.icon.sm }} /> : <Icon name={arrow} size="sm" style={{ color: quiet, ...(line ? atTheEnd(arrow) : { flex: "none" }) }} />}
    </button>
  );
  const said = <Said busy={busy} busyWords={props.busyWords} />;
  if (!props.beside) {
    return (
      <>
        {fill}
        {said}
      </>
    );
  }
  return (
    <div style={{ display: "flex", flexWrap: level ? "nowrap" : "wrap", justifyContent: "flex-end", alignItems: "center", gap: KIND_SIZES.between, minWidth: 0 }}>
      <div style={{ display: "flex", minWidth: 0, ...(level ? LEVEL_FILL : { flex: "1 1 min-content" }) }}>
        {fill}
        {said}
      </div>
      <div data-beside="" style={{ display: "flex", flex: "none", alignItems: "center", gap: KIND_SIZES.between, ["--rvtt-bin-clear" as string]: `${BIN_CLEAR - KIND_SIZES.between}px` }}>
        {props.beside}
      </div>
    </div>
  );
}

/** A row at rest with the line of the view that is shown (lib/kindLooks.ts `view`). */
const SHOWN = { ...LOOKS.goRow, chosen: { ...LOOKS.goRow.rest, boxShadow: LOOKS.view.chosen.boxShadow } };
/** What a row keeps for the name itself, past its picture, its sides and its arrow. The controls beside it go onto a line of their own before they take it, as on a phone at 200%. */
const NAME_ROOM = 120;
/** With `level`, globals.css takes the picture out of a row too narrow for both it and a name. */
const LEVEL_FILL: CSSProperties = { flex: "1 1 0", containerType: "inline-size", containerName: "rvtt-row" };
/** The spinner on a picture has a ground of its own, since a picture may have any color. */
const ON_PICTURE: CSSProperties = { position: "absolute", inset: 0, margin: "auto", width: 28, height: 28, borderRadius: theme.radius.pill, display: "grid", placeItems: "center", background: theme.color.surface, color: theme.color.text };
/** A row that says more under its name. */
const WITH_DETAIL = 56;
const FILL: CSSProperties = { display: "flex", alignItems: "center", gap: theme.space(3), flex: 1, width: "100%", minWidth: 0, textAlign: "start" };
