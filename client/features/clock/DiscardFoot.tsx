import type { ReactElement } from "react";
import { AskRow } from "../../components/kinds/index.ts";
import { DISCARD_WORD } from "./useDiscard.ts";

/**
 * The foot of a dialog that asks through useDiscard: its own row of actions
 * (`children`), and while the question stands in the status line, the two
 * answers in its place. So nothing that saves stands beside the red button,
 * and Discard comes up where the main button stood, never under the Cancel
 * that asked. `about` is what Discard throws away (aboutOf).
 */
export function DiscardFoot(props: { asking: boolean; about: string; onStay(): void; onDiscard(): void; children: ReactElement }) {
  return (
    <div data-shows={props.asking ? "asking" : "editing"} style={{ flex: "1 1 100%", minWidth: 0 }}>
      {props.asking ? (
        <AskRow about={props.about} leave="Keep editing" onLeave={props.onStay} onRemove={props.onDiscard}>
          {DISCARD_WORD}
        </AskRow>
      ) : (
        props.children
      )}
    </div>
  );
}
