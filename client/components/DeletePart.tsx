import { useState, type ReactElement } from "react";
import { theme } from "../lib/theme.ts";
import { Remove, RemoveStep } from "./kinds/index.ts";
import { Help } from "./Panel.tsx";
import { useQuestionUnder } from "./questionUnder.ts";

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
 * opens under both, so the button that asked stays under the finger and the
 * one that deletes comes up clear of it (questionUnder.ts).
 *
 * `why` is why it cannot go now, in place of what is lost. `ask` is the
 * question, and `deed` its answer in its own words. `about` is what the
 * answer takes (kinds/asking.ts aboutOf). `onAsk` tells an editor that asks
 * about its own changes, so it takes that question back.
 */
export function DeletePart(props: { about: string; lost: string; why?: string | null; children: string; ask: string; deed: string; search?: string; onAsk?(): void; onRemove(): void }) {
  const [asked, setAsking] = useState(false);
  const asking = asked && !props.why;
  // A reason ends the question, or it would come back unasked once the reason goes.
  if (asked && !asking) setAsking(false);
  const { around, step, again } = useQuestionUnder(asking ? "delete" : null);
  return (
    <div {...around} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: theme.space(3), paddingTop: theme.space(4), borderTop: `${theme.line.border}px solid ${theme.color.border}` }}>
      <LossRow lost={props.why ?? props.lost}>
        <Remove
          asks="step"
          search={props.search}
          disabled={!!props.why}
          // Once it has asked, only the answer deletes: another press here may be the second tap of a double tap.
          onRemove={() => {
            if (asking) return again();
            props.onAsk?.();
            setAsking(true);
          }}
        >
          {props.children}
        </Remove>
      </LossRow>
      {asking ? (
        <div ref={step}>
          {/* Room under the question, so a page that scrolls for it leaves its buttons clear of the panel's edge. */}
          <div style={{ paddingBottom: theme.space(2) }}>
            <RemoveStep
              about={props.about}
              beside={props.lost}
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
        </div>
      ) : null}
    </div>
  );
}
