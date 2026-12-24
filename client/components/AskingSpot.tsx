import { useRef, useState, type ReactNode } from "react";
import { theme } from "../lib/theme.ts";

/** The room a button had at rest, and where its longer words may go. */
type Spot = { width: number; height: number; from: "start" | "end"; room: number };

/**
 * Round a button that turns into its question, such as a trash can and
 * "Delete it?". The question is longer than the button was, and in a row
 * that wraps it went to the next line: the second tap landed on what slid
 * under the finger. So the button keeps its place and its room in the row,
 * and the question is drawn over what stands beside it, on the side with
 * more room, for as long as it asks. `grow` is for a button that shares
 * its line's spare room with the ones beside it.
 */
export function AskingSpot(props: { asks: boolean; grow?: boolean; children: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null);
  const [rest, setRest] = useState<Spot | null>(null);
  const spot = props.asks ? rest : null;
  const measure = () => {
    const el = box.current;
    if (props.asks || !el) return;
    const own = el.getBoundingClientRect();
    let row = own;
    // A parent that only fits the button has no room to give.
    for (let up = el.parentElement; up && row.width < own.width + 1; up = up.parentElement) row = up.getBoundingClientRect();
    // Not offsetWidth, which rounds: a box a fraction wider than the button was can wrap a full row.
    const width = parseFloat(getComputedStyle(el).width);
    // The interface size zooms the page's boxes, and not the lengths a style takes.
    const zoom = own.width / width || 1;
    const [toEnd, toStart] = [(row.right - own.left) / zoom, (own.right - row.left) / zoom];
    setRest({ width, height: own.height / zoom, from: toEnd >= toStart ? "start" : "end", room: Math.max(toEnd, toStart) });
  };
  // Grids, so a button that filled its column still does.
  return (
    <span ref={box} onClickCapture={measure} style={{ position: "relative", display: "inline-grid", flex: props.grow && !spot ? "1 1 auto" : "none", maxWidth: "100%", ...(spot ? { width: spot.width, height: spot.height } : null) }}>
      <span
        style={
          spot
            ? { position: "absolute", top: 0, ...(spot.from === "start" ? { left: 0 } : { right: 0 }), zIndex: 1, display: "grid", width: "max-content", minWidth: "100%", maxWidth: spot.room, borderRadius: theme.radius.md, background: theme.color.surface }
            : { display: "grid", minWidth: 0 }
        }
      >
        {props.children}
      </span>
    </span>
  );
}
