import { useId, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import { theme } from "../../lib/theme.ts";
import { useHeld } from "../Held.tsx";
import { Icon } from "../Icon.tsx";
import { wear } from "./look.ts";
import { Press, Sign, Words, type OwnProps } from "./Press.tsx";
import { atTheEnd, SIGNS, type OwnIcon } from "./signs.ts";

/**
 * Shows or hides more right here: a menu, a picker, a drawer. The arrow
 * points down, and up while it is open. Open is not "on", so it never wears
 * the accent. What covers the page or leads elsewhere is a Go.
 *
 * `menu` says what opens, for a screen reader, and is left out for a part of
 * the page itself and where a popover's `anchorProps` are spread
 * (components/Popover.tsx), which say it. `sign` is the form with no words:
 * three dots at the end of a row, three lines for a page's menu, with
 * `children` as the name. What it opens over the page leaves a box on it. A
 * part it unfolds under its own row says itself that it is open, and the box
 * would reach past the row's end, on a phone up to the screen's edge.
 *
 * `alone` leaves its own icon, with `children` as the name, for a header too
 * narrow for the words. It has no arrow then, so the icon is one that names
 * a thing and never an act.
 *
 * `players` makes it the one that says who sees a thing: the eye while
 * players see it and the crossed eye while they don't. Its words say the
 * same, and a tap opens the choice. It never shows anything by itself.
 *
 * `leading` is the picture of the thing it opens, such as a condition's, up
 * to 34 px high, in the place of any other sign. What players don't see says
 * so by its picture and in `detail`, a quiet second line about it. The box is
 * 44 px high with one line and grows with two.
 */
export function Open(props: OwnProps & { children: string; open: boolean; menu?: "menu" | "listbox" | "dialog"; controls?: string; sign?: "dots" | "lines"; detail?: string } & ({ icon?: OwnIcon; players?: "see" | "none"; leading?: undefined; alone?: undefined } | { icon?: undefined; players?: undefined; leading: ReactNode; alone?: undefined } | { icon: OwnIcon; alone: "bare"; players?: undefined; leading?: undefined; sign?: undefined; detail?: undefined })) {
  const { children, open, icon, sign, players, leading, alone, detail, menu, controls, ...rest } = props;
  const off = useHeld(rest.disabled);
  const detailId = useId();
  // A name of its own hides the button's words from a screen reader, so the second line is then said as what describes it.
  const describes = detail !== undefined && !sign && (rest["aria-label"] ?? rest["aria-labelledby"]) !== undefined;
  const aria = { "aria-expanded": open, "aria-haspopup": menu ?? rest["aria-haspopup"], "aria-controls": open ? (controls ?? rest["aria-controls"]) : undefined, "aria-describedby": [rest["aria-describedby"], describes ? detailId : null].filter(Boolean).join(" ") || undefined };
  const state = open ? "chosen" : "rest";
  const lone = sign ? SIGNS[sign] : alone ? icon : undefined;
  const unfolds = aria["aria-haspopup"] === undefined;
  if (lone) return <Press {...rest} {...aria} kind="openIcon" state={unfolds ? "rest" : state} face={{}} alone={{ icon: lone, name: children }} />;
  const before = leading ?? (players ? <Sign name={players === "see" ? SIGNS.seen : SIGNS.unseen} /> : icon ? <Sign name={icon} /> : undefined);
  const quiet = detail === undefined ? undefined : { words: detail, id: describes ? detailId : undefined, color: off ? theme.color.textDisabled : theme.color.textMuted };
  return <Press {...rest} {...aria} kind="open" state={state} face={{ before, words: children, detail: quiet, after: <Sign name={open ? SIGNS.opened : SIGNS.opens} /> }} />;
}

/**
 * An Open that is a line of its column: the header of a part that folds. The
 * arrow is the last thing in it, on the edge every row's end shares.
 *
 * `value` says what is in the part while it is shut ("Pass or fail
 * shown"). Its room is kept while open, so the line never changes height.
 * What else the part offers goes inside it, as its first thing.
 *
 * `cut` holds the value to one line, which ends in "…" where it is full, for
 * one that only repeats what stands first in the part. Any other wraps, since
 * its last words are nowhere else.
 */
export function OpenLine(props: { children: string; open: boolean; onClick(): void; controls?: string; icon?: OwnIcon; value?: string; cut?: boolean; disabled?: boolean; level?: 2 | 3 | 4; search?: string }) {
  const { open, value, level = 3 } = props;
  const disabled = useHeld(props.disabled);
  // Open or shut, only its arrow differs, so a mouse finds it the same.
  const { style, ...marks } = wear("openLine", disabled ? "off" : "rest");
  const Heading = `h${level}` as const;
  const quiet = disabled ? theme.color.textDisabled : theme.color.textMuted;
  const name = <Words style={{ overflowWrap: "break-word", lineHeight: theme.leading.tight }}>{props.children}</Words>;
  const said = value ? <Words style={{ fontSize: theme.font.body14, fontWeight: theme.weight.regular, lineHeight: VALUE_LEADING, color: quiet, ...(props.cut ? ONE_LINE : { overflowWrap: "break-word" }) }}>{value}</Words> : null;
  const fold = (e: MouseEvent<HTMLButtonElement>) => {
    // A field in the part saves what is typed as it loses the focus. Safari on an iPhone gives a tapped button none, and a field that goes with the part tells nobody.
    e.currentTarget.focus({ preventScroll: true });
    props.onClick();
  };
  return (
    <Heading data-search={props.search} style={{ margin: 0, display: "flex", minWidth: 0 }}>
      <button type="button" {...marks} disabled={disabled} aria-expanded={open} aria-controls={open ? props.controls : undefined} onClick={fold} style={{ ...style, ...HEADER }}>
        {props.icon ? <Icon name={props.icon} size="sm" /> : null}
        <span style={{ flex: 1, minWidth: 0, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", alignItems: "center" }}>
          <span style={BOTH}>
            {name}
            {open ? null : said}
          </span>
          {open && said ? (
            <span aria-hidden style={{ ...BOTH, visibility: "hidden" }}>
              {name}
              {said}
            </span>
          ) : null}
        </span>
        <Icon name={open ? SIGNS.opened : SIGNS.opens} size="sm" style={{ color: quiet, ...atTheEnd(open ? SIGNS.opened : SIGNS.opens) }} />
      </button>
    </Heading>
  );
}

/** Leaves as much under the value's letters as the name has over its larger ones, so the two as one stand in the middle, beside each other and under. */
const VALUE_LEADING = 1.27;
const ONE_LINE: CSSProperties = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
/** The name with the value at the line's end, or under it where both don't fit. */
const BOTH: CSSProperties = { gridArea: "1 / 1", minWidth: 0, display: "flex", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", columnGap: theme.space(3) };
const HEADER: CSSProperties = { display: "flex", alignItems: "center", gap: theme.space(2), width: "100%", textAlign: "start" };
