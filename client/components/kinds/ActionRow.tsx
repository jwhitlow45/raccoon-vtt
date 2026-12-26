import { Fragment, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { SCROLL_FOR_MORE_PX, ScrollForMore } from "../ScrollForMore.tsx";
import { GAPS, KIND_SIZES } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { briefNoticesPx } from "../briefNotices.ts";
import { paneFootRoom, stickyPaneFoot } from "../Sheet.tsx";
import { refitOn } from "../WholeParts.tsx";
import { fitGroup, fitRow, inColumn } from "./fitRows.ts";
import { BIN_CLEAR } from "./look.ts";
import { BeforeFootContext, StandContext, TurnContext } from "./stand.ts";

/** Between two controls on a line, and how much closer the tap area of words without a box comes, so that its letters stand 16 px from the box beside it. */
function lineStyle(gap: number): CSSProperties {
  return { display: "flex", flexWrap: "wrap", alignItems: "center", gap, minWidth: 0, ["--rvtt-tuck" as string]: `${KIND_SIZES.between - gap}px`, ["--rvtt-bin-clear" as string]: `${BIN_CLEAR - gap}px` };
}

/**
 * A line of small controls: boxes, an Add, a Go. Words without a box start
 * with their letters on the line's edge, not with their tap area
 * (globals.css [data-line]). An Add alone goes in a line too. `dense` is for
 * the few places with sets of small equal boxes.
 *
 * A bin after another control, as at the end of a line with a Step, stands
 * 16 px clear of it, and its sign ends on the line's edge. With a name before
 * them the two go in a Line of their own inside this one, so where the three
 * don't fit both go under the name, and not the bin by itself.
 *
 * `follows` is for a line with another control or the edge of its card 8 px
 * before it, as in a short notice. The tap area of words without a box that
 * start it ends there, where it would else reach over that control or out of
 * the card (globals.css [data-follows]).
 */
export function Line(props: { children: ReactNode; dense?: boolean; follows?: boolean; label?: string }) {
  return (
    <div data-line="" data-follows={props.follows ? "" : undefined} role={props.label ? "group" : undefined} aria-label={props.label} style={lineStyle(props.dense ? GAPS.dense : GAPS.group)}>
      {props.children}
    </div>
  );
}

/**
 * The boxes of one group, such as "Show a handout..." and "Bring everyone
 * here". They stand in a row where all of them fit, else one under the
 * other, and then share the widest one's width, so their ends make one edge
 * (globals.css [data-stacked]). A Remove never does: it is as wide as its
 * words. ActionRow does the same for what it is given.
 *
 * Whether all fit only a measurement can tell, since it hangs on their words
 * (fitRows.ts).
 */
export function Acts(props: { children: ReactNode; label?: string }) {
  const group = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = group.current;
    if (!el?.parentElement) return;
    const fit = () => fitGroup(el);
    fit();
    return refitOn(el.parentElement, fit);
  }, [props.children]);
  return (
    <div ref={group} data-acts="" role={props.label ? "group" : undefined} aria-label={props.label} style={lineStyle(GAPS.group)}>
      {props.children}
    </div>
  );
}

/**
 * The row of actions that ends a form, a card, a dialog or a panel's page. A
 * caller says what each control is, and the row knows the order and the side
 * from where it stands (stand.ts).
 *
 * - `main` and `leave` always stand side by side, and the row ends Cancel,
 *   Main: over the page, and in every column up to 480 px, as on a phone.
 *   Only in a page's wider column it starts Main, Cancel.
 * - Two mains are two steps, such as Save and then Place on the map. `turn`
 *   says whose turn it is, and only that one is solid. They keep their places.
 * - `deed` is the Remove of a question that asks. It stands where a main
 *   would, and is never wider than its words.
 * - `act` stands beside the way out, on the side away from the main. It may
 *   be several, which are one group (Acts).
 * - `away` stands alone at the far end: a Reset, a Preview. In a row with no
 *   main and no way out that is the right end, over the page and in it, and
 *   there a Remove that starts something may stand. Never beside a main: it
 *   then goes into the three dots of the header, so it has one place. A card
 *   over the map has no dots, and one place for both: its Done, solid where
 *   it saves, stands at the left as `act`, and its Delete at the right end.
 *
 * In a row up to 480 px wide, as on a phone and in the side panel, the main
 * takes what the others leave. In a wider one it is as wide as its words.
 * Where not even two fit, as on a phone at 200%, all stand one under the
 * other, and every box but a Remove is as wide as the main (globals.css
 * [data-actions]).
 *
 * In a box that sizes to its content, such as a popover, it counts for the
 * width of all of it on one line (fitRows.ts).
 */
export function ActionRow(props: ({ main?: ReactElement; turn?: undefined } | { main: readonly [ReactElement, ReactElement]; turn: "first" | "second" }) & { deed?: ReactElement; leave?: ReactElement; act?: ReactNode; away?: ReactNode }) {
  const inPage = useContext(StandContext) === "in";
  const [column, setColumn] = useState(false);
  const over = !inPage || column;
  const { main, turn, deed, leave, act, away } = props;
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = container.current;
    if (!el) return;
    const fit = () => {
      fitRow(el);
      if (inPage) setColumn((was) => inColumn(el) ?? was);
    };
    fit();
    return refitOn(el, fit);
  });
  const mains = main === undefined ? [] : "type" in main ? [main] : main;
  const drawn = mains.map((m, i) => (
    <div key={i} data-main="" style={{ display: "flex", minWidth: 0 }}>
      <TurnContext.Provider value={turn === undefined ? null : (turn === "first") === (i === 0)}>{m}</TurnContext.Provider>
    </div>
  ));
  // The order is the Tab key's too, so no rule of CSS turns it. With keys, a row whose column grows as a phone turns moves its controls and starts none anew.
  const goal = (
    <Fragment key="goal">
      {drawn.length > 1 ? <Acts>{drawn}</Acts> : drawn}
      {deed}
    </Fragment>
  );
  const way = <Fragment key="leave">{leave}</Fragment>;
  const pair = mains.length > 0 || deed || leave ? (
    <div key="pair" data-line="" data-pair="" style={{ ...lineStyle(GAPS.group), justifyContent: over ? "flex-end" : "flex-start" }}>
      {over ? [way, goal] : [goal, way]}
    </div>
  ) : null;
  const beside = act ? <Acts key="act">{act}</Acts> : null;
  // An auto margin takes the free room, so what stands away reaches the far end and the rest its own.
  const awayFirst = over && pair !== null;
  const far = away ? <div key="away" data-away="" style={{ display: "flex", minWidth: 0, ...(awayFirst ? { marginInlineEnd: "auto" } : { marginInlineStart: "auto" }) }}>{away}</div> : null;
  return (
    <div ref={container} data-actions-room="" style={{ containerType: "inline-size", containerName: "rvtt-actions", width: "100%", minWidth: 0 }}>
      <div data-actions="" data-stand={over ? "over" : "in"} style={{ ...lineStyle(GAPS.group), justifyContent: over ? "flex-end" : "flex-start" }}>
        {awayFirst ? [far, beside, pair] : [pair, beside, far]}
      </div>
    </div>
  );
}

/**
 * What must be `left` above a foot for it to stay in view, since with less it
 * would cover the form it belongs to, and the air `over` and `under` its
 * buttons. A card over the map is as low as the room beside what it is about,
 * so there the foot is closer and stays with less: one row.
 */
const IN_PAGE = { left: 200, over: theme.space(3), under: theme.space(3) };
const IN_CARD = { left: theme.touch, over: theme.space(2), under: theme.space(2) };

/** What must be left above a card's foot for "Scroll for more" over it: the card's header and one row, clear of the cue's fade. */
const CUE_LEFT = 2 * theme.touch + theme.space(2) + SCROLL_FOR_MORE_PX;
/** With no more than half a row out of view, the last row shows and stands cut, and the cue would cover more of it than waits below. */
const CUE_FROM = theme.touch / 2;

/** What a Foot inside counts for nothing in, such as a part that folds while it is shut: the same as in globals.css. */
const COUNTS_FOR_NOTHING = "[hidden], [popover]";

/** The Foot each page keeps clear of. One that goes as another comes must not take the other's room away. */
const clearOf = new WeakMap<HTMLElement, HTMLElement>();

const underIt = (el: HTMLElement) => Number.parseFloat(getComputedStyle(el).paddingBottom) || 0;

/**
 * Keeps a row of actions in view at the end of a panel's scrolling page,
 * with an optional line over it that says what will happen ("Mara and Bo
 * roll Stealth"). It stays only while 200 px of the page are left above it.
 * On a phone held sideways it stands at the end of the form. On a page
 * shorter than its panel it stands at the panel's end. What a notice that goes
 * by itself takes from the panel counts as the page's own, so none of them
 * sends the row to the page's end.
 *
 * `card` is for a card over the map, such as a light's: its Done and its
 * Delete stand in view while the rest scrolls, where one row has room above
 * them. "Scroll for more" stands over them while rows wait below, since a
 * card may end between two rows and look whole.
 *
 * While it stays, what takes the focus under it is scrolled clear of it, by
 * the page's own scroll padding.
 *
 * Inside something hidden it counts for nothing, and the page stands as it
 * would without it.
 */
export function Foot(props: { line?: ReactNode; card?: boolean; children: ReactElement }) {
  const { left, over, under } = props.card ? IN_CARD : IN_PAGE;
  const foot = useRef<HTMLDivElement>(null);
  const before = useRef<HTMLDivElement>(null);
  const setBefore = useContext(BeforeFootContext);
  const [stays, setStays] = useState(true);
  const [cue, setCue] = useState(false);
  const card = props.card === true;
  useLayoutEffect(() => {
    const el = foot.current;
    const here = before.current;
    if (!el) return;
    const page = el.closest<HTMLElement>("[data-pane-body]");
    const leave = () => {
      setBefore?.((was) => (was === here ? null : was));
      if (!page || clearOf.get(page) !== el) return;
      clearOf.delete(page);
      page.style.scrollPaddingBottom = "";
    };
    // Always as high as while it stays, when it holds the room to the panel's edge under itself (Sheet.tsx stickyPaneFoot). By the height it has now, each answer would call for the other one near the limit.
    const measure = () => {
      if (el.closest(COUNTS_FOR_NOTHING)) return leave();
      setBefore?.(here);
      if (!page) return;
      const height = el.offsetHeight - underIt(el) + paneFootRoom(under, underIt(page));
      const above = page.clientHeight + briefNoticesPx(page) - height;
      const room = above >= left;
      const cued = card && above >= CUE_LEFT;
      setStays(room);
      setCue(cued && page.scrollTop + page.clientHeight < page.scrollHeight - CUE_FROM);
      clearOf.set(page, el);
      const clear = room ? height + (cued ? SCROLL_FOR_MORE_PX : 0) : 0;
      page.style.scrollPaddingBottom = clear > 0 ? `${clear}px` : "";
      el.style.setProperty("--rvtt-foot", `${clear}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (page) observer.observe(page);
    // Its own size changes too as what holds it hides and shows.
    observer.observe(el);
    // And as a card's rows unfold, the card itself may stay as high as it is.
    if (card && el.parentElement) observer.observe(el.parentElement);
    if (card) page?.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      page?.removeEventListener("scroll", measure);
      leave();
    };
  }, [setBefore, left, under, card]);
  const line = `${theme.line.border}px solid ${theme.color.border}`;
  return (
    <>
      <div ref={before} style={{ display: "contents", ["--rvtt-end-gap" as string]: "0px" }} />
      <div ref={foot} data-foot="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: GAPS.group, paddingTop: over, borderTop: line, ...(stays ? { ...stickyPaneFoot(under, theme.color.surface), zIndex: 1 } : card ? { paddingBottom: under } : null) }}>
        {stays && cue ? (
          <div style={{ position: "absolute", bottom: "100%", insetInline: "calc(-1 * var(--pane-pad-x, 0px))" }}>
            <ScrollForMore />
          </div>
        ) : null}
        {props.line ? <div style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted, overflowWrap: "break-word" }}>{props.line}</div> : null}
        {props.children}
      </div>
    </>
  );
}

/**
 * A page that ends in something of its own under whatever it holds, such as a
 * panel's link to the guide. A Foot in it is still the last thing: it would
 * cover what came after it. So `end` moves in front of the Foot, and not the
 * Foot behind `end`, which would take a form's button out of its form.
 */
export function EndsWith(props: { end: ReactNode; children: ReactNode }) {
  const [before, setBefore] = useState<HTMLElement | null>(null);
  return (
    <BeforeFootContext.Provider value={setBefore}>
      {props.children}
      {before ? createPortal(props.end, before) : props.end}
    </BeforeFootContext.Provider>
  );
}
