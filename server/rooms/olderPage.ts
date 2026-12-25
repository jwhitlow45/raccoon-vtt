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
 * - A name for a character, or for any token of one. A rename is the same
 *   ops whether it was typed on the page or in a token's header, and
 *   another DM may change either before it arrives. A re-sync's name
 *   comes with what else it changes, and goes to the page alone.
 * - A picture for a covered token, whatever it holds.
 */
export function olderPageJoins(op: Op, state: State): boolean {
  if (op.t === "character.update") return op.fromToken === undefined && Object.keys(op.patch).join() === "name";
  if (op.t !== "token.update" || op.fromPage) return false;
  const token = ownEntry(state.tokens, op.tokenId);
  if (!token || !playedBy(state, token)) return false;
  return op.patch.name !== undefined || (op.patch.image !== undefined && coveredToken(state, token));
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
