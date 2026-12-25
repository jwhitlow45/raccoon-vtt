import type { Character, RoomState, Scene } from "#shared/model.ts";
import { anyPlayer, partysCharacter } from "#shared/players.ts";
import { perPlayerScene } from "#shared/project.ts";
import { ownEntry } from "#shared/records.ts";
import { floorsOf, onPlayersScene, openFloor, startFloor } from "#shared/rules/floors.ts";
import { describePending, type Pending } from "../tokens/placement.ts";

/*
 * What the DM is told before a character opens a floor to players
 * (docs/design/design-v1-prepared-party.md 3 and 5), as plain functions for
 * node --test. A floor opened to players stays open, and Undo does not close
 * it, so every control that puts a character in the party, and Add token
 * before it places one of the party, says so before the press. A control
 * that puts one in the party also says which name comes out (markNames).
 */

/** Whether a character counts for the party: the DM marked it, or anyone owns it, the two things of a character's that open a floor (shared/rules/floors.ts unhiddenPartyMember). */
function counts(character: Pick<Character, "party" | "ownerIds">): boolean {
  return character.party === true || (character.ownerIds?.length ?? 0) > 0;
}

/** A floor of the players' scene they have not reached, which a party member's arrival would open (shared/reducer/floors.ts markOpened). */
function unreached(view: RoomState, sceneId: string): boolean {
  return onPlayersScene(view, sceneId) && !openFloor(view, sceneId);
}

const nameOf = (floor: Scene) => floor.floor?.name ?? floor.name;

/**
 * What putting the character in the party would open, or null when it
 * opens nothing: with every floor of the players' scene reached, and for a
 * character that counts already, whose floors are open. `sceneId` is the
 * floor on the DM's screen. A DM's device holds every scene and opened
 * mark, and the tokens of the scene it shows alone. So on the players' scene it
 * names every floor where an unhidden token of the character stands, top
 * first, and on another scene it can only say what would happen if one does.
 */
export function markOpens(view: RoomState, character: Pick<Character, "id" | "name" | "party" | "ownerIds">, sceneId: string | null): string | null {
  if (counts(character)) return null;
  const start = startFloor(view);
  if (start === null) return null;
  const left = floorsOf(view, start).filter((f) => unreached(view, f.id));
  if (left.length === 0) return null;
  if (sceneId === null || !onPlayersScene(view, sceneId)) {
    return `Players are on ${ownEntry(view.scenes, start)?.name ?? "another scene"}. If ${character.name} stands on a floor there they haven't reached, this opens it to them.`;
  }
  const stood = new Set(Object.values(view.tokens).flatMap((t) => (t !== undefined && t.visibility !== "dm" && "ref" in t.actor && t.actor.ref === character.id ? [t.sceneId] : [])));
  const names = left.filter((f) => stood.has(f.id)).map(nameOf).reverse();
  if (names.length === 0) return null;
  if (names.length === 1) return `Players haven't reached ${names[0]}. ${character.name} stands there, so this opens it to them.`;
  return `${character.name} stands on floors players haven't reached: ${names.join(", ")}. This opens them.`;
}

/**
 * Which names players then know as the character's own, or null while its
 * tokens say the name on its page, or it is the party's already. The map
 * and the fight's order keep the token's name, and The party and the Log
 * say the character's. A token that hides its name keeps hiding it, so it is left
 * out, and one hidden from players counts, since they read it once it
 * shows. A DM's device holds the tokens of the scene it shows alone, so a
 * name on another scene goes unsaid.
 */
export function markNames(view: Pick<RoomState, "tokens" | "members">, character: Pick<Character, "id" | "name" | "party" | "ownerIds">): string | null {
  if (partysCharacter(view, character)) return null;
  const own = character.name.trim();
  const others = new Set(Object.values(view.tokens).flatMap((t) => (t !== undefined && t.nameHidden !== true && "ref" in t.actor && t.actor.ref === character.id && t.name.trim() !== own ? [t.name.trim()] : [])));
  if (others.size === 0) return null;
  // Two names at most, so the line stays short enough to read whole on a phone.
  const now = others.size > 2 ? "its tokens" : [...others].join(" and ");
  return `Players then know ${now} as ${own}.`;
}

/**
 * Whether In the party leaves the sight of one of the character's tokens
 * apart: on a Per player scene a token a player owns lends its sight to its
 * owners alone (shared/rules/vision.ts lendsTo), until its Shares sight
 * with the party is on. A DM's device holds the tokens of the scene it
 * shows alone, so one on another scene goes unsaid.
 */
export function ownedApart(view: Pick<RoomState, "tokens" | "members" | "scenes">, character: Pick<Character, "id">): boolean {
  return Object.values(view.tokens).some((t) => t !== undefined && "ref" in t.actor && t.actor.ref === character.id && t.partyVision !== true && anyPlayer(view, t.ownerIds) && perPlayerScene(ownEntry(view.scenes, t.sceneId)));
}

/** The characters the next tap of Add token would place unhidden. An encounter's batch names none, as its monsters open nothing. */
function placedCharacters(view: RoomState, pending: Pending): readonly string[] {
  if (pending.kind === "character") return pending.hidden ? [] : [pending.characterId];
  return pending.kind === "batch" ? (pending.party?.(view) ?? []) : [];
}

/**
 * What placing what Add token holds would open, or null: it holds a
 * character that counts for the party, played or marked, and the floor on
 * screen is one of the players' scene they have not reached. Add token
 * places such a character unhidden, so it opens that floor. It is told in
 * the words the options row has for what waits, so its two lines never
 * disagree.
 */
export function placingOpens(view: RoomState, pending: Pending, sceneId: string | null): string | null {
  const floor = sceneId === null ? undefined : ownEntry(view.scenes, sceneId);
  if (floor === undefined || !unreached(view, floor.id)) return null;
  const opens = placedCharacters(view, pending).some((id) => {
    const character = ownEntry(view.characters, id);
    return character !== undefined && counts(character);
  });
  return opens ? `Players haven't reached ${nameOf(floor)}. Placing ${describePending(pending, view)} here opens it to them.` : null;
}

/** The character Add token holds, where the DM keeps it out of the party, or null. */
export function placesKept(view: Pick<RoomState, "characters" | "members">, pending: Pending): Character | null {
  const character = pending.kind === "character" ? ownEntry(view.characters, pending.characterId) : undefined;
  return character !== undefined && !partysCharacter(view, character) ? character : null;
}

/**
 * What players read once a character the DM keeps to themselves is placed
 * on a floor they have reached, or null: its new token carries the name and
 * the picture of its page until the DM gives it others. Placed hidden, it
 * shows them neither.
 */
export function placingShows(view: RoomState, pending: Pending, sceneId: string | null): string | null {
  const character = placesKept(view, pending);
  if (character === null || (pending.kind === "character" && pending.hidden) || sceneId === null || !openFloor(view, sceneId)) return null;
  return character.defaultImage ? "Players will see this name and picture." : "Players will see this name.";
}
