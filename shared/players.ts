import { sameImage } from "./imageRef.ts";
import type { Actor, Character, ImageRef, RoomState, Token } from "./model.ts";
import type { ActorTarget, TokenInput } from "./protocol.ts";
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
  const character = playedCharacter(state, token);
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
export function playedCharacter(state: Pick<RoomState, "characters">, token: Pick<Token, "actor">): Character | undefined {
  return "ref" in token.actor ? ownEntry(state.characters, token.actor.ref) : undefined;
}

/** The actor a token stands for: its own, or its character's, and undefined for a character the state does not hold. */
export function actorOfToken(state: Pick<RoomState, "characters">, token: Pick<Token, "actor">): Actor | undefined {
  return "inline" in token.actor ? token.actor.inline : ownEntry(state.characters, token.actor.ref)?.actor;
}

/** The actor an op's target names, a token's (actorOfToken) or a character's. */
export function actorOfTarget(state: Pick<RoomState, "characters" | "tokens">, target: ActorTarget): Actor | undefined {
  if ("characterId" in target) return ownEntry(state.characters, target.characterId)?.actor;
  const token = ownEntry(state.tokens, target.tokenId);
  return token && actorOfToken(state, token);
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

/**
 * A new token as the room takes it: one of a character the DM keeps, sent
 * without a word on who sees it, is hidden from players. Another DM may
 * have taken the character out of the party since the sender's page last
 * heard, and a name shown by mistake cannot be taken back. Asked as an op
 * arrives and where a page predicts that, never of a stored op, which
 * replays as it stands.
 */
export function placedToken(state: Pick<RoomState, "members" | "characters">, input: TokenInput): TokenInput {
  const character = input.visibility === undefined ? playedCharacter(state, input) : undefined;
  return character && !partysCharacter(state, character) ? { ...input, visibility: "dm" } : input;
}

/**
 * Whether a token takes a name or a picture off the page of the character
 * it plays, and only what the page holds by now. A picture goes only on a
 * token players read with its character (coveredToken). A name goes on a
 * token that hides it too, which shows it to nobody, but never off the page
 * of a character that is the DM's own. The server asks this as each change
 * arrives, so a page shown before another DM hid the token, or took the
 * character out of the party, changes the page alone.
 */
export function takesFromPage(state: Pick<RoomState, "members" | "characters">, token: Pick<Token, "actor" | "nameHidden">, patch: { name?: string; image?: ImageRef | null }): boolean {
  const character = playedCharacter(state, token);
  if (!character || !partysCharacter(state, character)) return false;
  if (patch.name !== undefined && patch.name !== character.name) return false;
  return patch.image === undefined || (token.nameHidden !== true && sameImage(patch.image, character.defaultImage));
}

/** The other way round: whether a name typed on a token is its character's page's too. */
export function givesToPage(state: Pick<RoomState, "members" | "characters" | "tokens">, tokenId: string, characterId: string): boolean {
  const token = ownEntry(state.tokens, tokenId);
  return token !== undefined && playedCharacter(state, token)?.id === characterId && !coveredToken(state, token);
}

/** How openly a token stands for its character: 2 for one that says whose it is, 1 for one that shows a name of its own, 0 for one that hides its name. */
export function tokenOpenness(state: Pick<RoomState, "members" | "characters">, token: Pick<Token, "actor" | "nameHidden">): number {
  if (!coveredToken(state, token)) return 2;
  return token.nameHidden === true ? 0 : 1;
}

/**
 * The creature an act through a token names: the character the token plays
 * where it says whose it is, else the token itself, as the table reads it.
 */
export function actsAs(state: Pick<RoomState, "members" | "characters">, token: Pick<Token, "id" | "actor" | "nameHidden">): ActorTarget {
  return "ref" in token.actor && !coveredToken(state, token) ? { characterId: token.actor.ref } : { tokenId: token.id };
}

/** Of a character's tokens, the one it acts through: the `chosen` one, else one that says whose it is, else the first. */
export function actingToken<T extends Pick<Token, "id" | "actor" | "nameHidden">>(state: Pick<RoomState, "members" | "characters">, tokens: readonly T[], chosen: string | undefined): T | undefined {
  return tokens.find((t) => t.id === chosen) ?? tokens.find((t) => !coveredToken(state, t)) ?? tokens[0];
}

/** Whether the token plays a character of the party's and hides its name. */
export function strangerToken(state: Pick<RoomState, "members" | "characters">, token: Pick<Token, "actor" | "nameHidden">): boolean {
  const character = playedCharacter(state, token);
  return character !== undefined && token.nameHidden === true && partysCharacter(state, character);
}

/**
 * What a character counts as at 0 HP: the party's as a player character, the
 * DM's own as an NPC, as it reads on the map. A starting score asks who
 * plays it too (rollsInitiative).
 *
 * A player's copy of a character they don't own names no owners
 * (partysCharacter). There, one with no mark that they play through a token
 * of their own is the DM's own, lent to them, and any other is the party's.
 */
export function characterPlaysAs(state: Pick<RoomState, "members" | "tokens">, character: Partial<Pick<Character, "ownerIds" | "party">> & Pick<Character, "id">, memberId: string): "pc" | "npc" {
  if (character.ownerIds !== undefined || character.party === true) return partysCharacter(state, character) ? "pc" : "npc";
  const lent = Object.values(state.tokens).some((t: Pick<Token, "actor"> & Partial<Pick<Token, "ownerIds">>) => "ref" in t.actor && t.actor.ref === character.id && t.ownerIds?.includes(memberId));
  return lent ? "npc" : "pc";
}

/** The kind a token counts as where the rules read it: a player character's that plays the DM's own is an NPC (characterPlaysAs). */
export function tokenPlaysAs(state: Pick<RoomState, "members" | "characters" | "tokens">, token: Pick<Token, "kind" | "actor">, memberId: string): Token["kind"] {
  const character = token.kind === "pc" ? playedCharacter(state, token) : undefined;
  return character === undefined ? token.kind : characterPlaysAs(state, character, memberId);
}

/**
 * Whether a token's row waits for a typed roll where a creature's takes its
 * starting score. A player character's does, for its player rolls, also
 * while the token hides its name. One that no player plays takes its score
 * once its token does not say who it is, as the creature it reads as would.
 * Only the character's owners count: a token lent to a player keeps the
 * score any creature lent to them has.
 *
 * On a player's copy of a character they don't own, which names no owners,
 * the row waits until the server's answer, but for one of the DM's own that
 * is lent to them.
 */
export function rollsInitiative(state: Pick<RoomState, "members" | "characters" | "tokens">, token: Pick<Token, "kind" | "actor" | "nameHidden">, memberId: string): boolean {
  if (tokenPlaysAs(state, token, memberId) !== "pc") return false;
  const owners: Character["ownerIds"] | undefined = playedCharacter(state, token)?.ownerIds;
  return owners === undefined || anyPlayer(state, owners) || !coveredToken(state, token);
}
