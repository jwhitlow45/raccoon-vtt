import { sameImage } from "#shared/imageRef.ts";
import type { Character, RoomState, Token } from "#shared/model.ts";
import { ownEntry } from "#shared/records.ts";
import { coveredToken, takesFromPage } from "#shared/players.ts";
import type { Op } from "#shared/protocol.ts";

type State = Pick<RoomState, "members" | "characters" | "tokens">;

/**
 * Whether an op from a page from before op version 74 would copy a name or
 * a picture between a character's page and a token that keeps its own.
 *
 * A page of today says where each copy comes from (`fromPage`,
 * `fromToken`), and the reducer settles it. An older one sends plain ops: a
 * rename as the character's and then each of its tokens' of the same name,
 * alike from the page and from a token's header, and a picture as the
 * page's and then the tokens'. So:
 *
 * - A rename is refused in all its parts while one of those tokens is
 *   covered (shared/players.ts coveredToken), since nothing says on which
 *   side it was typed.
 * - A picture the page has by now is refused for a covered token alone.
 *
 * `may` is whether the sender may do an op, so the answer goes by the
 * tokens they rename themselves and tells them of no other.
 */
export function olderPageCopies(op: Op, state: State, may: (op: Op) => boolean): boolean {
  if (op.t === "character.update") {
    const character = ownEntry(state.characters, op.characterId);
    return character !== undefined && op.expect === undefined && op.fromToken === undefined && holdsOnly(op.patch, "name") && renamesCovered(state, character, may);
  }
  if (op.t !== "token.update" || op.fromPage) return false;
  const { patch } = op;
  const token = ownEntry(state.tokens, op.tokenId);
  const character = token && playedBy(state, token);
  if (!token || !character) return false;
  if (holdsOnly(patch, "image")) return sameImage(patch.image, character.defaultImage) && !takesFromPage(state, token, { image: patch.image ?? null });
  if (!holdsOnly(patch, "name") || patch.name === undefined) return false;
  if (patch.name === character.name) return !takesFromPage(state, token, { name: patch.name });
  // The rest of a rename whose first part was refused. A page that may not rename the character sends the token's alone.
  return token.name === character.name && may({ t: "character.update", characterId: character.id, patch: { name: patch.name } }) && renamesCovered(state, character, may);
}

/** Whether a rename of the character takes a covered token along: one of its name that the sender may rename. */
function renamesCovered(state: State, character: Character, may: (op: Op) => boolean): boolean {
  return Object.values(state.tokens).some(
    (token) => token.name === character.name && playedBy(state, token) === character && coveredToken(state, token) && may({ t: "token.update", tokenId: token.id, patch: { name: token.name } }),
  );
}

function playedBy(state: State, token: Token): Character | undefined {
  return "ref" in token.actor ? ownEntry(state.characters, token.actor.ref) : undefined;
}

function holdsOnly(patch: object, field: string): boolean {
  const fields = Object.keys(patch);
  return fields.length === 1 && fields[0] === field;
}
