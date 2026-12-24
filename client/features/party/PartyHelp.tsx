import type { Character, Member } from "#shared/model.ts";
import { theme } from "../../lib/theme.ts";
import { useRoomView } from "../../state/view.ts";
import { markNames, markOpens, ownedApart } from "./markOpens.ts";

/** What putting the character in the party shows players for good: a name they don't know yet, then the floors it opens (markOpens.ts). It follows the room, so another DM's move shows in it at once. */
export function useMarkWarnings(character: Character): string[] {
  const names = useRoomView((s) => (s.view ? markNames(s.view, character) : null));
  const opens = useRoomView((s) => (s.view ? markOpens(s.view, character, s.sceneId) : null));
  return [names, opens].filter((line) => line !== null);
}

/** Said only where one of the character's tokens has it (ownedApart), since with it the row is taller than a small phone's sheet at a large text size. */
const OWNED_APART = " A token a player owns shares its sight by its own switch.";

/**
 * What the switch does, naming the DMs who own the character, since it is
 * the party's while they do. Short, so with a short name the row fits a
 * small phone's sheet at a large text size.
 */
function partyWords(name: string, dms: readonly Pick<Member, "name">[], apart: string): string {
  if (dms.length === 0) return `On, players know ${name} by name, always see it and share its sight.${apart} Off, they know only its token, by its own name and picture. What it showed stays shown.`;
  const own = `${dms.map((m) => `${m.name} (DM)`).join(" and ")} ${dms.length === 1 ? "owns" : "own"} it`;
  return `Players know ${name} by name while ${own}. On, they also always see it and share its sight.${apart} What it shows them stays shown.`;
}

/**
 * The help of an In the party switch, on the character's page and its
 * token (docs/design/design-v1-prepared-party.md 3): what the press shows
 * players for good, in the warning color, then what the switch does. The
 * warnings come first, since on a small phone at a large text size the row
 * can be taller than the sheet, and the switch, in the row's middle, would be
 * in reach before a line at its end. All of it is the switch's description. In
 * spans, since a Switch is a button.
 */
export function PartyHelp(props: { character: Character; dms: readonly Pick<Member, "name">[] }) {
  const { character, dms } = props;
  const warnings = useMarkWarnings(character);
  const apart = useRoomView((s) => (s.view !== null && ownedApart(s.view, character) ? OWNED_APART : ""));
  return (
    // A name may be one unbroken word as long as the protocol allows.
    <span style={{ overflowWrap: "anywhere" }}>
      {warnings.map((line) => (
        // The space keeps the sentences apart where a screen reader runs the lines together.
        <span key={line} style={{ display: "block", marginBottom: theme.space(1), color: theme.color.warning }}>
          {`${line} `}
        </span>
      ))}
      {partyWords(character.name, dms, apart)}
    </span>
  );
}
