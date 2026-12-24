import type { Character, RoomState, Token } from "#shared/model.ts";
import { coveredToken, partysCharacter } from "#shared/players.ts";
import type { Op } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";

/*
 * What a page from before op version 74 sends of a character and its
 * tokens. A page of today says where a copy comes from (`fromPage`,
 * `fromToken`), and the reducer settles it by the room as it stands. An
 * older one sends plain ops, which do not say.
 */

type State = Pick<RoomState, "members" | "characters" | "tokens">;

/**
 * Whether an older page's op may join a character's page and a token that
 * players read without it (shared/players.ts coveredToken), so the page is
 * asked to reload:
 *
 * - A name or a picture for a covered token, whatever it holds.
 * - A name for the character, or for any of its tokens, while one of them
 *   is covered. A rename is the same ops whether it was typed on the page
 *   or in a token's header, the covered one's too. A re-sync's name comes
 *   with what else it changes, and goes to the page alone.
 *
 * `may` is whether the sender may do an op, so the answer goes by the
 * tokens they may rename themselves and tells them of no other.
 */
export function olderPageJoins(op: Op, state: State, may: (op: Op) => boolean): boolean {
  if (op.t === "character.update") {
    const character = ownEntry(state.characters, op.characterId);
    return character !== undefined && op.fromToken === undefined && Object.keys(op.patch).join() === "name" && hasCovered(state, character, may);
  }
  if (op.t !== "token.update" || op.fromPage || (op.patch.name === undefined && op.patch.image === undefined)) return false;
  const token = ownEntry(state.tokens, op.tokenId);
  const character = token && playedBy(state, token);
  if (!token || !character) return false;
  return coveredToken(state, token) || (op.patch.name !== undefined && hasCovered(state, character, may));
}

/** Whether the character has a covered token that the sender may rename. */
function hasCovered(state: State, character: Character, may: (op: Op) => boolean): boolean {
  return Object.values(state.tokens).some((token) => playedBy(state, token) === character && coveredToken(state, token) && may({ t: "token.update", tokenId: token.id, patch: { name: token.name } }));
}

function playedBy(state: State, token: Pick<Token, "actor">): Character | undefined {
  return "ref" in token.actor ? ownEntry(state.characters, token.actor.ref) : undefined;
}

/**
 * A token an older DM's page places. Such a page starts every character's
 * token as a player character's with its HP in numbers, so one that does
 * not say whose it is starts in words, and as an NPC where the character
 * is the DM's own, as a page of today's does. What a page of today sends
 * is the DM's own pick, and stands.
 */
export function olderPagePlaces(op: Op, state: State): Op {
  if (op.t !== "token.create" || !coveredToken(state, { actor: op.token.actor, nameHidden: op.token.nameHidden === true })) return op;
  const character = playedBy(state, op.token);
  const token = { ...op.token };
  if (token.hpVisibility !== "hidden") token.hpVisibility = "label";
  if (token.kind === "pc" && character && !partysCharacter(state, character)) token.kind = "npc";
  return { ...op, token };
}
