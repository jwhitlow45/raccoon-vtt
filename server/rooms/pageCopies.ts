import { ownModel, sameImage, samePicture, wearing } from "#shared/imageRef.ts";
import type { Character, CharacterId, RoomState } from "#shared/model.ts";
import { takesFromPage } from "#shared/players.ts";
import type { Op } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";

/*
 * A name or a picture that goes on from a character's page to its tokens,
 * or from a token's header to the page, reaches only what still goes by the
 * old one as it arrives. The device that sends it may be a change behind
 * another DM's, who gave the token a name or a picture meanwhile. The
 * server settles this before it stores the change, so what is stored
 * replays as it stands.
 */

/** What a character's page said before a gesture changed it. */
export type PageBefore = Pick<Character, "name" | "defaultImage">;

type State = Pick<RoomState, "members" | "characters" | "tokens">;

/**
 * The op to apply for one that arrived, or null for one that has nothing
 * left to change. `before` says what each page said before this op's own
 * gesture, for the pages it changed. Without it the op stands.
 */
export function settledCopy(op: Op, state: State, before: ReadonlyMap<CharacterId, PageBefore> | undefined, byPlayer: boolean): Op | null {
  if (op.t === "character.update" && op.fromToken !== undefined) {
    const token = ownEntry(state.tokens, op.fromToken);
    const character = ownEntry(state.characters, op.characterId);
    // A player is not told by the answer that the name under a token's hood is another one.
    if (!token || !character || (byPlayer && token.nameHidden)) return op;
    return token.name === character.name ? op : null;
  }
  if (op.t !== "token.update" || !op.fromPage) return op;
  const token = ownEntry(state.tokens, op.tokenId);
  if (!token || !("ref" in token.actor) || (byPlayer && token.nameHidden)) return op;
  const character = ownEntry(state.characters, token.actor.ref);
  const was = before?.get(token.actor.ref);
  if (!character || !was) return op;
  const { name, image } = op.patch;
  if (name !== undefined && token.name !== was.name) return null;
  if (image === undefined || !token.image) return op;
  if (!samePicture(token.image, was.defaultImage)) return null;
  const model = ownModel(token.image, was.defaultImage);
  if (!model) return op;
  const page = character.defaultImage;
  if (!image || !page || !sameImage(wearing(image, model), wearing(page, model)) || !takesFromPage(state, token, { ...op.patch, image: page })) return null;
  // Stored as a plain change: the reducer takes only the page's very picture for a copy, and this one wears the token's model.
  return { t: "token.update", tokenId: op.tokenId, patch: { ...op.patch, image: wearing(page, model) } };
}
