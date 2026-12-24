import { useId, useLayoutEffect, useRef, useState } from "react";
import { Remove, RemoveStep, Together, type RemoveSign } from "../../components/kinds/index.ts";
import { useSwapGuard } from "../../components/swapGuard.ts";
import { nearInScrollBox } from "../../lib/reveal.ts";
import { theme } from "../../lib/theme.ts";
import { effectiveZoom } from "../device/layout.ts";
import { useKeyed } from "./keyed.ts";

/**
 * The last line of a creature's card, panel or page: what goes at the left,
 * and its red button at the right end, where the arrows and the switches of
 * the lines over it end. Where the words need the width the button stands
 * under them, still at the right.
 *
 * It always asks first, since the right is where a thumb rests. The question
 * opens under the button, which stays where it is. A card or a page may have
 * to scroll for it, and its red button would then come up to where the finger
 * is. So it scrolls on until that spot is empty, into room kept under the
 * question. The second tap of a double tap does nothing there either.
 */
export function AwayRow(props: {
  /** The button's word, "Delete". */
  children: string;
  sign?: RemoveSign;
  /** What goes, in words that stand there before anyone asks. */
  lost: string;
  /** The question, "Delete Goblin 2?", and what else to know. */
  question: string;
  /** The shortcut that does the same (state/shortcuts.ts keyHint). */
  shortcut?: string;
  busy?: boolean;
  busyWords?: string;
  /** Runs while the question still stands, with the row, for a caller that hands the focus on. */
  onRemove(row: HTMLElement | null): void;
}) {
  const [asks, setAsks] = useState(false);
  const row = useRef<HTMLDivElement>(null);
  const step = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLSpanElement>(null);
  /** Where the opener stood as it was pressed. */
  const pressed = useRef<Edges | null>(null);
  const lostId = useId();
  const keyed = useKeyed();
  const guard = useSwapGuard(asks ? "question" : "line");
  useLayoutEffect(() => {
    const el = step.current;
    if (!asks || !el) return;
    nearInScrollBox(el);
    const red = Array.from(el.querySelectorAll("button")).at(-1);
    const over = pressed.current && red ? overSpot(pressed.current, red.getBoundingClientRect()) : 0;
    if (over === 0) return;
    el.style.paddingBottom = `${over / effectiveZoom(el)}px`;
    nearInScrollBox(el);
  }, [asks]);
  const busy = props.busyWords === undefined ? {} : { busy: props.busy === true, busyWords: props.busyWords };
  return (
    <div ref={row} data-away-row="" {...guard}>
      <Together>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}>
          <span id={lostId} style={{ flex: "1 1 140px", minWidth: 0, fontSize: theme.font.small, lineHeight: theme.leading.body, color: theme.color.textMuted, overflowWrap: "break-word" }}>
            {props.lost}
          </span>
          <span ref={opener} style={{ display: "flex", minWidth: 0, marginInlineStart: "auto" }}>
            <Remove
              sign={props.sign}
              asks="step"
              {...(props.shortcut === undefined ? null : keyed.on(props.shortcut, props.children))}
              aria-expanded={asks}
              aria-describedby={lostId}
              onRemove={() => {
                pressed.current = opener.current?.getBoundingClientRect() ?? null;
                setAsks(!asks);
              }}
            >
              {props.children}
            </Remove>
          </span>
        </div>
        {asks ? (
          <div ref={step}>
            <RemoveStep {...busy} lost={props.question} onLeave={() => setAsks(false)} onRemove={() => props.onRemove(row.current)}>
              {props.children}
            </RemoveStep>
          </div>
        ) : null}
      </Together>
    </div>
  );
}

type Edges = Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom">;

/** How much farther up a button must go, in px of the screen, to stand clear above the spot another was pressed at, and 0 where it is clear of it already. */
export function overSpot(spot: Edges, now: Edges): number {
  const apart = now.right <= spot.left || now.left >= spot.right || now.bottom <= spot.top || now.top >= spot.bottom;
  return apart ? 0 : now.bottom - spot.top + theme.space(1);
}
