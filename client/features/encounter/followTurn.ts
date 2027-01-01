import type { Encounter, Token } from "#shared/model.ts";
import { setting } from "../device/settings.ts";

/**
 * "The DM's view can follow the active token" (features section 10): with
 * this on, the DM's camera shows whoever acts each time the turn moves,
 * where they are off the screen or under something.
 * It is a preference of this device, kept like the turn sound, and off by
 * default. Players' cameras never follow: they have "Follow me" and "Look
 * here" from the DM instead.
 */

const following = setting("rvtt.followTurn", (raw) => raw === "on", (on) => (on ? "on" : "off"));

export const useFollowTurn = following.use;
/** The setting as it stands, for the store's switch of floors with the turn (state/store.ts, docs/design/design-v1-floors.md 7.3). */
export const followsTurn = following.get;
export const setFollowTurn = following.set;

type Placed = Pick<Token, "id" | "sceneId" | "actor">;

/**
 * The active combatant's token on the scene shown, by its id, or null:
 * no fight, nobody acting, or their token is on another scene. A row added
 * for a character, with no token of its own, finds that character's token.
 * One whose own token is not among `tokens` finds none: another token of the
 * character would say who acts to someone who may not know (canvas/firstSight.ts).
 */
export function turnToken(
  encounter: Pick<Encounter, "activeEntryId" | "entries"> | null | undefined,
  tokens: Readonly<Record<string, Placed | undefined>>,
  sceneId: string,
): string | null {
  const entry = encounter?.entries.find((e) => e.id === encounter.activeEntryId);
  if (!entry) return null;
  const token =
    entry.tokenId !== undefined ? tokens[entry.tokenId]
    : entry.characterId !== undefined ? Object.values(tokens).find((t) => t !== undefined && t.sceneId === sceneId && "ref" in t.actor && t.actor.ref === entry.characterId)
    : undefined;
  return token && token.sceneId === sceneId ? token.id : null;
}
