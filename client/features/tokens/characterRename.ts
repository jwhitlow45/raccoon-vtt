import type { Character, CharacterId, RoomState, Token, TokenId } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { dispatchGesture } from "../../state/actions.ts";
import type { RoomActions, RoomView } from "../../state/types.ts";
import { characterAccess, characterOf, tokenAccess } from "./access.ts";

/*
 * Renaming a creature from its header (CreatureHeader.tsx `rename`). A
 * character's page, its list row and its tokens each keep a name of their
 * own, so a rename of one alone left the others with the old one. A token
 * renamed on purpose, such as a disguise, no longer has the character's
 * name and keeps the one it was given.
 */

type You = Pick<NonNullable<RoomView["you"]>, "role" | "memberId">;
type View = Pick<RoomState, "characters" | "tokens">;
type Room = { getState(): Pick<RoomView, "view" | "you"> };
type Send = Pick<RoomActions, "dispatch" | "newId">;

/** The name a field's text gives, or null where it gives none: empty, or the name it already is. */
function newName(text: string, now: string): string | null {
  const name = text.trim();
  return name === "" || name === now ? null : name;
}

function mayRename(character: Character, you: You): boolean {
  return characterAccess({ role: you.role, memberId: you.memberId, character }).canEdit("name");
}

/**
 * What renames a character: its own name, and each of its tokens in this
 * view that still has the old one and that this viewer may rename. A token
 * the DM made another kind is not its player's to rename, and asking would
 * be refused.
 */
export function characterRenameOps(view: View, you: You, characterId: CharacterId, text: string): ClientOp[] {
  const character = view.characters[characterId];
  if (!character || !mayRename(character, you)) return [];
  const name = newName(text, character.name);
  if (name === null) return [];
  const ops: ClientOp[] = [{ t: "character.update", characterId, patch: { name } }];
  for (const token of Object.values(view.tokens)) {
    if (!token || characterOf(view, token) !== character || token.name !== character.name) continue;
    if (!tokenAccess({ role: you.role, memberId: you.memberId, view, token }).canEditToken("name")) continue;
    ops.push({ t: "token.update", tokenId: token.id, patch: { name } });
  }
  return ops;
}

/**
 * What a new name in a token's header sends. A character's token that goes
 * by the character's name renames the character, for a viewer who may, so
 * the page, the list and the map agree. Any other token is renamed alone.
 */
export function tokenRenameOps(view: View, you: You, tokenId: TokenId, text: string): ClientOp[] {
  const token: Token | undefined = view.tokens[tokenId];
  if (!token) return [];
  const character = characterOf(view, token);
  if (character && character.name === token.name && mayRename(character, you)) return characterRenameOps(view, you, character.id, text);
  const name = newName(text, token.name);
  return name === null ? [] : [{ t: "token.update", tokenId, patch: { name } }];
}

/** Renames a character and its tokens that go by its name, as one undo step. */
export function characterRename(room: Room, actions: Send, characterId: CharacterId, name: string): void {
  const { view, you } = room.getState();
  if (view && you) dispatchGesture(actions, characterRenameOps(view, you, characterId, name));
}

/** Renames a token, and its character with it where the two go by one name, as one undo step. */
export function tokenRename(room: Room, actions: Send, tokenId: TokenId, name: string): void {
  const { view, you } = room.getState();
  if (view && you) dispatchGesture(actions, tokenRenameOps(view, you, tokenId, name));
}
