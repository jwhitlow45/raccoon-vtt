import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { theme } from "../lib/theme.ts";
import { restOrder } from "./barDock.ts";
import { REST_FIELD_MIN, REST_FIELD_ROOM, restFit } from "./barButtons.ts";

/** One candidate of the quick row: its id in the strip's order (barDock.ts restOrder) and what it draws. */
export type RestItem = { id: string; node: ReactNode };

/**
 * How far the focus ring reaches past a control: its 2 px outline and its
 * 2 px offset (globals.css :focus-visible). The row clips what does not
 * fit this far past its own edges, by a clip path, which leaves the
 * layout alone: a control's ring shows whole, and the row never runs out
 * of its parent, as a padding pulled back by a negative margin would.
 */
const RING_ROOM = 4;

/**
 * Words without a box carry their tap area around them, so where one starts
 * the row its letters stand on the row's edge, under the name, as on any
 * line of controls (globals.css [data-line]). The clip leaves it that much
 * more room there.
 */
const HANG = theme.space(3);
const BARE: ReadonlySet<string> = new Set(["multiSelect", "roll", "details"]);

/**
 * A candidate that does not fit: out of the row's flow and unseen, but
 * mounted and measured where it stands. It stands at the row's right
 * corner, so one wider than the row runs out on the left, which no box
 * scrolls to, rather than widening what holds the row.
 */
const SKIPPED: CSSProperties = { position: "absolute", right: 0, top: 0, visibility: "hidden", pointerEvents: "none" };

/**
 * The resting strip's quick row (docs/design/design-v1-bar-compact.md 3.3): one
 * 44 px line that never wraps, in the strip's order on screen. Which
 * candidates show is the fit rule's (barButtons.ts restFit), read from
 * each one's drawn width, so the font, the interface size and the
 * browser's least font size count. "mode", the HP entry's lead, takes the
 * room the actions after it leave, its field 120 px at least where one of
 * them stands, 56 beside End turn. The lead's
 * field is the element marked `data-rest-field`, or else its input. The
 * ids are the bar's buttons (barButtons.ts BarButtonId), "details",
 * "crit", "useRoll" and "mode", a token's or a group's.
 *
 * Every node stays mounted once, under a wrapper keyed by its id, so the
 * HP field keeps what was typed, its caret and focus through Expand and
 * Collapse. A candidate that does not fit is measured where it stands,
 * out of the row's flow and unseen, which also takes it out of the focus
 * order and the accessibility tree. `onFit` hears the ids shown, in
 * order, whenever they change.
 */
export function RestRow(props: { items: readonly RestItem[]; critInHead?: boolean; conditionsInHead?: boolean; onFit?(shown: readonly string[]): void }) {
  const { critInHead, conditionsInHead } = props;
  const byId = new Map(props.items.map((item) => [item.id, item]));
  const order = restOrder([...byId.keys()]);
  const orderKey = order.join(" ");
  const rowRef = useRef<HTMLDivElement>(null);
  // Null until the first measure, which runs before the browser paints. `of` is the candidates it was fitted for.
  const [fitted, setFitted] = useState<{ of: string; ids: readonly string[] } | null>(null);
  const shown = fitted === null ? null : fitted.ids;
  const [measures, setMeasures] = useState(0);
  const onFit = useRef(props.onFit);
  onFit.current = props.onFit;
  const told = useRef<string | null>(null);

  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    // Every width as drawn, in screen px, so the chrome's zoom scales the room, the gap and the field's own room alike.
    const rowWidth = row.getBoundingClientRect().width;
    const scale = row.offsetWidth > 0 ? rowWidth / row.offsetWidth : 1;
    const widths: Record<string, number> = {};
    for (const el of row.querySelectorAll<HTMLElement>(":scope > [data-rest-item]")) {
      const id = el.dataset.restItem;
      if (id === undefined) continue;
      if (id !== "mode") {
        widths[id] = el.getBoundingClientRect().width;
        continue;
      }
      // The lead counts without its field, whose room the fit adds. It is measured as wide as it asks to be: drawn
      // squeezed, as on the first render where every candidate is drawn, its buttons break their words and give way, and
      // the fit would read that as room for more.
      const field = el.querySelector<HTMLElement>("[data-rest-field]") ?? el.querySelector<HTMLElement>("input");
      const { flex, width } = el.style;
      el.style.flex = "none";
      el.style.width = "max-content";
      widths[id] = Math.max(0, el.getBoundingClientRect().width - (field?.getBoundingClientRect().width ?? 0));
      el.style.flex = flex;
      el.style.width = width;
    }
    const fit = restFit(widths, rowWidth, theme.space(1) * scale, REST_FIELD_ROOM * scale, critInHead, conditionsInHead, REST_FIELD_MIN * scale);
    setFitted((prev) => (prev !== null && prev.of === orderKey && prev.ids.join(" ") === fit.join(" ") ? prev : { of: orderKey, ids: fit }));
  }, [orderKey, measures, critInHead, conditionsInHead]);
  // A width that changes after, as a font arriving, a chip's words or the row's own width, fits the row again.
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const observer = new ResizeObserver(() => setMeasures((n) => n + 1));
    observer.observe(row);
    for (const el of row.querySelectorAll(":scope > [data-rest-item]")) observer.observe(el);
    return () => observer.disconnect();
  }, [orderKey]);
  // An open bar listens to nothing (HpRest.onFit), and what it was told last is from before it opened. So a strip that comes back
  // with the lead alone tells it, or the scrolling strip would leave out below what the row no longer holds. The open bar's own fit
  // is never told: for one render it would have the header draw what the row is about to, and the focus on its way there would go with it.
  const heard = props.onFit !== undefined;
  useLayoutEffect(() => {
    if (fitted === null || !heard || fitted.of !== orderKey) return;
    const key = fitted.ids.join(" ");
    if (told.current === key) return;
    told.current = key;
    onFit.current?.(fitted.ids);
  }, [fitted, heard, orderKey]);

  const showing = new Set(shown ?? order);
  const hangs = shown !== null && shown[0] !== undefined && BARE.has(shown[0]);
  return (
    <div
      data-rest-row=""
      ref={rowRef}
      style={{ position: "relative", display: "flex", flexWrap: "nowrap", alignItems: "center", gap: theme.space(1), minWidth: 0, minHeight: theme.touch, clipPath: `inset(-${RING_ROOM}px -${RING_ROOM}px -${RING_ROOM}px -${hangs ? HANG : RING_ROOM}px)` }}
    >
      {order.map((id) => {
        const on = showing.has(id);
        return (
          <div key={id} data-rest-item={id} data-rest-shown={on ? "" : undefined} style={on ? { display: "flex", flex: id === "mode" ? "1 1 0" : "none", minWidth: 0, marginInlineStart: hangs && id === shown[0] ? -HANG : undefined } : { display: "flex", ...SKIPPED }}>
            {byId.get(id)?.node}
          </div>
        );
      })}
    </div>
  );
}
