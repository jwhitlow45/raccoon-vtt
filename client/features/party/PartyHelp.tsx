import type { ReactNode } from "react";
import type { Character } from "#shared/model.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { markOpens } from "./markOpens.ts";

/** What putting the character in the party opens to players now, or null (markOpens.ts). It follows the room, so another DM's move shows in it at once. */
export function useMarkOpens(character: Character): string | null {
  return useRoomView((s) => (s.view ? markOpens(s.view, character, s.sceneId) : null));
}

/**
 * The help of an In the party switch (docs/design/design-v1-prepared-party.md 3):
 * what the mark does, then the floors it opens on a line of their own in
 * the warning color. Both are the switch's description, so they are read before
 * the press. In spans, since a Switch is a button.
 */
export function PartyHelp(props: { character: Character; children: ReactNode }) {
  const opens = useMarkOpens(props.character);
  return (
    // A name may be one unbroken word as long as the protocol allows.
    <span style={{ overflowWrap: "anywhere" }}>
      {props.children}
      {/* The space keeps the two sentences apart where a screen reader runs the lines together. */}
      {opens === null ? null : " "}
      {opens === null ? null : <span style={{ display: "block", marginTop: theme.space(1), color: theme.color.warning }}>{opens}</span>}
    </span>
  );
}
