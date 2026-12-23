import type { Character, RoomState, Token } from "./model.ts";
import { ownEntry } from "./records.ts";

/*
 * Who plays a creature, apart from shared/project.ts so the modules
 * project.ts imports can ask it too (shared/numbering.ts).
 */

/**
 * Whether a player, not a DM, is among these owners. A DM may own a
 * creature, and a player made DM keeps the ids of what they owned, so an
 * owner id alone does not make a creature a player's.
 */
export function anyPlayer(state: Pick<RoomState, "members">, ids: readonly string[] | undefined): boolean {
  return ids?.some((id) => ownEntry(state.members, id)?.kind === "player") ?? false;
}

/**
 * Whether a player plays the token (docs/design/design-v1-dm-tools.md 3.1): a member of
 * kind player owns the token or its character. Not `playerOwned`, which
 * counts a DM owner too, and not `partyVision`, which lends sight without a
 * player. Who plays which character is no secret at the table.
 */
export function playersToken(state: Pick<RoomState, "members" | "characters">, token: Pick<Token, "ownerIds" | "actor">): boolean {
  if (anyPlayer(state, token.ownerIds)) return true;
  const character = "ref" in token.actor ? ownEntry(state.characters, token.actor.ref) : undefined;
  return character !== undefined && anyPlayer(state, character.ownerIds);
}

/** What `partyMarked` reads of a room, which a selector's narrowed characters fit too. */
export type MarkedCharacters = { characters: Record<string, Pick<Character, "party"> | undefined> };

/**
 * Whether the token stands for a character the DM put in the party
 * (docs/design/design-v1-prepared-party.md 5). Every rule about the party's
 * tokens asks this beside its own question about owners, and no rule about
 * what an owner may read or do asks it. The mark is the character's, so a
 * companion, whose actor is its own, is never marked.
 */
export function partyMarked(state: MarkedCharacters, token: Pick<Token, "actor">): boolean {
  return "ref" in token.actor && ownEntry(state.characters, token.actor.ref)?.party === true;
}

/**
 * The derived `party` flag (docs/design/design-v1-dm-tools.md 3.1), and who a trap's
 * Who counts as the party: a player plays the token, or the DM marked its
 * character. The DM's `partyVision` alone does not count.
 */
export function partysToken(state: Pick<RoomState, "members" | "characters">, token: Pick<Token, "ownerIds" | "actor">): boolean {
  return playersToken(state, token) || partyMarked(state, token);
}

/**
 * Whether the character is the party's: the DM marked it in the party, or a
 * member owns it. A DM who owns one counts, since the app offers a character
 * to players alone, so that DM played it before they were a DM. Every other
 * character is the DM's own, whoever plays a token of it.
 *
 * A player's copy of a character they don't own names no owners. Only the
 * party's and those they play reach them, so there it reads as the party's
 * until the server's answer.
 */
export function partysCharacter(state: Pick<RoomState, "members">, character: Partial<Pick<Character, "ownerIds" | "party">>): boolean {
  if (character.party === true || character.ownerIds === undefined) return true;
  return character.ownerIds.some((id) => ownEntry(state.members, id) !== undefined);
}

/** The character a token plays, or undefined for one with an actor of its own. */
function playedCharacter(state: Pick<RoomState, "characters">, token: Pick<Token, "actor">): Character | undefined {
  return "ref" in token.actor ? ownEntry(state.characters, token.actor.ref) : undefined;
}

/**
 * Whether the token plays a character and does not say which: it hides its
 * name, or the character is the DM's own. Whoever owns neither the token nor
 * the character reads it as a creature with an actor of its own.
 */
export function coveredToken(state: Pick<RoomState, "members" | "characters">, token: Pick<Token, "actor" | "nameHidden">): boolean {
  const character = playedCharacter(state, token);
  return character !== undefined && (token.nameHidden === true || !partysCharacter(state, character));
}

/** Whether the token plays a character of the party's and hides its name. */
export function strangerToken(state: Pick<RoomState, "members" | "characters">, token: Pick<Token, "actor" | "nameHidden">): boolean {
  const character = playedCharacter(state, token);
  return character !== undefined && token.nameHidden === true && partysCharacter(state, character);
}
