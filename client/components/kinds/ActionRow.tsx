import { useContext, useLayoutEffect, useRef, useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { GAPS, KIND_SIZES } from "../../lib/kindLooks.ts";
import { theme } from "../../lib/theme.ts";
import { stickyPaneFoot } from "../Sheet.tsx";
import { StandContext } from "./stand.ts";

/** Between two controls on a line, and how much closer the tap area of words without a box comes, so that its letters stand 16 px from the box beside it. */
function lineStyle(gap: number): CSSProperties {
  return { display: "flex", flexWrap: "wrap", alignItems: "center", gap, minWidth: 0, ["--rvtt-tuck" as string]: `${KIND_SIZES.between - gap}px` };
}

/**
 * A line of small controls: boxes, an Add, a Go. Words without a box start
 * with their letters on the line's edge, not with their tap area
 * (globals.css [data-line]). An Add alone goes in a line too. `dense` is for
 * the few places with sets of small equal boxes.
 */
export function Line(props: { children: ReactNode; dense?: boolean; label?: string }) {
  return (
    <div data-line="" role={props.label ? "group" : undefined} aria-label={props.label} style={lineStyle(props.dense ? GAPS.dense : GAPS.group)}>
      {props.children}
    </div>
  );
}

/**
 * The row of actions that ends a form, a card, a dialog or a panel's page. A
 * caller says what each control is, and the row knows the order and the side
 * from where it stands (stand.ts).
 *
 * - `main` and `leave` always stand side by side. Over the page the row ends
 *   Cancel, Main. In the page it starts Main, Cancel.
 * - Two mains are two steps whose solid look moves with the state, such as
 *   Save and then Place on the map (Main's `solid`). They keep their places.
 * - `deed` is the Remove of a question that asks. It stands where a main
 *   would, and is never wider than its words.
 * - `act` stands beside the way out, on the side away from the main.
 * - `away` stands alone at the far end: a Remove that starts something, a
 *   Reset, a Preview.
 *
 * In a narrow row, as on a phone and in the side panel, the main takes what
 * the others leave. In a wide one it is as wide as its words. Alone it fills
 * a column up to 480 px. Where not even two fit, as on a phone at 200%, all
 * stand one under the other (globals.css [data-actions]).
 */
export function ActionRow(props: { main?: ReactElement | readonly [ReactElement, ReactElement]; deed?: ReactElement; leave?: ReactElement; act?: ReactNode; away?: ReactNode }) {
  const over = useContext(StandContext) === "over";
  const { main, deed, leave, act, away } = props;
  const mains = main === undefined ? [] : "type" in main ? [main] : main;
  const alone = mains.length === 1 && !leave && !act && !away;
  const goal = (
    <>
      {mains.map((m, i) => (
        <div key={i} data-main="" style={{ display: "flex", minWidth: 0 }}>
          {m}
        </div>
      ))}
      {deed}
    </>
  );
  const pair = mains.length > 0 || deed || leave ? (
    <div data-line="" data-pair="" style={{ ...lineStyle(GAPS.group), justifyContent: over ? "flex-end" : "flex-start" }}>
      {over ? leave : goal}
      {over ? goal : leave}
    </div>
  ) : null;
  const beside = act ? <div style={{ ...lineStyle(GAPS.group), flexWrap: "wrap" }}>{act}</div> : null;
  // An auto margin takes the free room, so what stands away reaches the far end and the rest its own.
  const far = away ? <div style={{ display: "flex", minWidth: 0, ...(over ? { marginInlineEnd: "auto" } : { marginInlineStart: "auto" }) }}>{away}</div> : null;
  return (
    <div style={{ containerType: "inline-size", containerName: "rvtt-actions", width: "100%", minWidth: 0 }}>
      <div data-actions={alone ? "alone" : ""} data-stand={over ? "over" : "in"} style={{ ...lineStyle(GAPS.group), justifyContent: over ? "flex-end" : "flex-start" }}>
        {over ? far : pair}
        {beside}
        {over ? pair : far}
      </div>
    </div>
  );
}

/** What must be left above a foot for it to stay in view. Less, and it would cover the form it belongs to. */
const LEFT_ABOVE = 200;

/**
 * Keeps a row of actions in view at the end of a panel's scrolling page,
 * with an optional line over it that says what will happen ("Mara and Bo
 * roll Stealth"). It stays only while 200 px of the page are left above it.
 * On a phone held sideways it stands at the end of the form.
 */
export function Foot(props: { line?: ReactNode; children: ReactElement }) {
  const foot = useRef<HTMLDivElement>(null);
  const [stays, setStays] = useState(true);
  useLayoutEffect(() => {
    const el = foot.current;
    const page = el?.closest<HTMLElement>("[data-pane-body]");
    if (!el || !page) return;
    const measure = () => setStays(page.clientHeight - el.offsetHeight >= LEFT_ABOVE);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const line = `${theme.line.border}px solid ${theme.color.border}`;
  return (
    <div ref={foot} data-foot="" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: GAPS.group, paddingTop: theme.space(3), borderTop: line, ...(stays ? { ...stickyPaneFoot(theme.space(3), theme.color.surface), zIndex: 1 } : null) }}>
      {props.line ? <div style={{ fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted, overflowWrap: "break-word" }}>{props.line}</div> : null}
      {props.children}
    </div>
  );
}
