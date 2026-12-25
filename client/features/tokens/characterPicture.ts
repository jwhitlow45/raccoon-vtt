import { goesBy, ownModel, wearing } from "#shared/imageRef.ts";
import type { Character, CharacterId, ImageRef, RoomState } from "#shared/model.ts";
import { coveredToken, partysCharacter } from "#shared/players.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { characterOf } from "./access.ts";

type View = Pick<RoomState, "characters" | "tokens" | "members">;

/**
 * What a new picture or 3D model on a character's page sends. It also goes
 * on this character's tokens in view that still show the old one, so the
 * map changes with the page. Tokens given their own image (a disguise, or
 * another color, crop or none) keep it, and so do those players read without the character
 * (shared/players.ts coveredToken), whatever they show. One given a 3D
 * model of its own keeps that with the new picture, and keeps both where
 * the page's is removed, since a model stands on a picture.
 */
export function characterPictureOps(view: View, characterId: CharacterId, image: ImageRef | null): ClientOp[] {
  const character = view.characters[characterId];
  if (!character) return [];
  const ops: ClientOp[] = [{ t: "character.update", characterId: character.id, patch: { defaultImage: image } }];
  for (const token of Object.values(view.tokens)) {
    if (!token || characterOf(view, token) !== character || coveredToken(view, token)) continue;
    if (!goesBy(token.image, character.defaultImage)) continue;
    const model = ownModel(token.image, character.defaultImage);
    if (model && !image) continue;
    ops.push({ t: "token.update", tokenId: token.id, patch: { image: model && image ? wearing(image, model) : image }, fromPage: true });
  }
  return ops;
}

/** What the page says under Image of the tokens a new picture leaves as they are, because players read them without the character. */
export function pagePictureNote(view: View, character: Character): string | null {
  if (!partysCharacter(view, character)) return "Its tokens keep their own pictures.";
  const hides = Object.values(view.tokens).some((token) => token && characterOf(view, token) === character && coveredToken(view, token));
  return hides ? "A token that hides its name keeps its own picture." : null;
}
