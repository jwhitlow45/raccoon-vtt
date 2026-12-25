import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { effectiveZoom } from "../features/device/layout.ts";
import { nearInScrollBox } from "../lib/reveal.ts";
import { theme } from "../lib/theme.ts";
import { Remove, RemoveStep } from "./kinds/index.ts";
import { Help } from "./Panel.tsx";

/** What is lost at the left and the Remove that takes it at the right end, on the line where the arrows and the switches end, or under the words where they need the width. */
export function LossRow(props: { lost?: string; children: ReactElement }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "flex-end", gap: `${theme.space(2)}px ${theme.space(4)}px` }}>
      {props.lost ? (
        <div style={{ flex: "1 1 150px", minWidth: 0 }}>
          <Help>{props.lost}</Help>
        </div>
      ) : null}
      {props.children}
    </div>
  );
}

/**
 * The last section of a page whose subject can go (LossRow). The question
 * opens under both, so the button that asked stays under the finger. The page
 * may have to scroll for the question, and its red button would then come up
 * to where the finger is. So it scrolls on until that spot is empty, into room
 * kept under the question.
 *
 * `why` is why it cannot go now, in place of what is lost. `ask` is the
 * question, and `deed` its answer in its own words.
 */
export function DeletePart(props: { lost: string; why?: string | null; children: string; ask: string; deed: string; search?: string; onRemove(): void }) {
  const [asking, setAsking] = useState(false);
  const step = useRef<HTMLDivElement>(null);
  const part = useRef<HTMLDivElement>(null);
  /** Where the opener stood as it was pressed. */
  const pressed = useRef<Edges | null>(null);
  const opener = () => part.current?.querySelector("button") ?? null;
  useLayoutEffect(() => {
    const el = step.current;
    if (!asking || !el) return;
    // The step takes the focus without a scroll, and at the end of a page it opens under what is in view.
    nearInScrollBox(el);
    const red = Array.from(el.querySelectorAll("button")).at(-1);
    const over = pressed.current && red ? overSpot(pressed.current, red.getBoundingClientRect()) : 0;
    if (over === 0) return;
    el.style.paddingBottom = `${over / effectiveZoom(el)}px`;
    nearInScrollBox(el);
  }, [asking]);
  return (
    <div ref={part} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(3), paddingTop: theme.space(4), borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
      <LossRow lost={props.why ?? props.lost}>
        <Remove
          asks="step"
          search={props.search}
          disabled={!!props.why}
          // Once it has asked, only the answer deletes: another press here may be the second tap of a double tap.
          onRemove={() => {
            if (asking) return step.current?.querySelector<HTMLElement>('[role="group"]')?.focus();
            pressed.current = opener()?.getBoundingClientRect() ?? null;
            setAsking(true);
          }}
        >
          {props.children}
        </Remove>
      </LossRow>
      {asking && !props.why ? (
        <div ref={step}>
          <RemoveStep
            lost={props.ask}
            onLeave={() => setAsking(false)}
            onRemove={() => {
              setAsking(false);
              props.onRemove();
            }}
          >
            {props.deed}
          </RemoveStep>
        </div>
      ) : null}
    </div>
  );
}

type Edges = Pick<DOMRectReadOnly, "left" | "top" | "right" | "bottom">;

/** How much farther up a button must go, in px of the screen, to stand clear above the spot another was pressed at, and 0 where it is clear of it already. */
export function overSpot(spot: Edges, now: Edges): number {
  const apart = now.right <= spot.left || now.left >= spot.right || now.bottom <= spot.top || now.top >= spot.bottom;
  return apart ? 0 : now.bottom - spot.top + theme.space(1);
}
