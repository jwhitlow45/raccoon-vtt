import { useSyncExternalStore } from "react";
import type { Encounter, Token } from "#shared/model.ts";

/**
 * "The DM's view can follow the active token" (features section 10): with
 * this on, the DM's camera shows whoever acts each time the turn moves,
 * where they are off the screen or under something.
 * It is a preference of this device, kept like the turn sound, and off by
 * default. Players' cameras never follow: they have "Follow me" and "Look
 * here" from the DM instead.
 */

const FOLLOW_KEY = "rvtt.followTurn";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return localStorage.getItem(FOLLOW_KEY) === "on";
  } catch {
    return false;
  }
}

let following = read();

export function useFollowTurn(): boolean {
  const read = () => following;
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    read,
    // The same read serves a render to markup, so the room search's test can draw Initiative (features/search/anchors.test.ts).
    read,
  );
}

/** The setting as it stands, for the store's switch of floors with the turn (state/store.ts, docs/design/design-v1-floors.md 7.3). */
export function followsTurn(): boolean {
  return following;
}

export function setFollowTurn(on: boolean): void {
  following = on;
  try {
    localStorage.setItem(FOLLOW_KEY, on ? "on" : "off");
  } catch {
    // Private mode or storage full: the setting lasts until the page closes.
  }
  for (const fn of listeners) fn();
}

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
