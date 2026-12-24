import { useEffect, useRef, useState } from "react";
import { theme } from "../lib/theme.ts";
import { Remove, RemoveStep } from "./kinds/index.ts";
import { Help } from "./Panel.tsx";

/**
 * The last section of a page whose subject can go: what is lost at the left
 * and the red button at the right end, on the line where the arrows and the
 * switches end, or under the words where they need the width. The question
 * opens under both, so the button that asked stays under the finger and the
 * one that deletes is nowhere near it.
 *
 * `why` is why it cannot go now, in place of what is lost. `ask` is the
 * question, and `deed` its answer in its own words.
 */
export function DeletePart(props: { lost: string; why?: string | null; children: string; ask: string; deed: string; search?: string; onRemove(): void }) {
  const [asking, setAsking] = useState(false);
  const step = useRef<HTMLDivElement>(null);
  // The step takes the focus without a scroll, and at the end of a page it opens under what is in view.
  useEffect(() => {
    if (asking) step.current?.scrollIntoView({ block: "nearest" });
  }, [asking]);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(3), paddingTop: theme.space(4), borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: `${theme.space(2)}px ${theme.space(4)}px` }}>
        <div style={{ flex: "1 1 150px", minWidth: 0 }}>
          <Help>{props.why ?? props.lost}</Help>
        </div>
        <div style={{ display: "flex", maxWidth: "100%", marginInlineStart: "auto" }}>
          <Remove
            asks="step"
            search={props.search}
            disabled={!!props.why}
            // Once it has asked, only the answer deletes: another press here may be the second tap of a double tap.
            onRemove={() => (asking ? step.current?.querySelector<HTMLElement>('[role="group"]')?.focus() : setAsking(true))}
          >
            {props.children}
          </Remove>
        </div>
      </div>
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
