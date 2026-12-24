import { isAssetImage } from "#shared/imageRef.ts";
import type { Character, CharacterId, ImageRef, RoomState } from "#shared/model.ts";
import { coveredToken, partysCharacter } from "#shared/players.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { characterOf } from "./access.ts";

type View = Pick<RoomState, "characters" | "tokens" | "members">;

/**
 * What a new picture or 3D model on a character's page sends. It also goes
 * on this character's tokens in view that still show the old one, so the
 * map changes with the page. Tokens given their own image (a disguise)
 * keep it, and so do those players read without the character
 * (shared/players.ts coveredToken), whatever they show.
 */
export function characterPictureOps(view: View, characterId: CharacterId, image: ImageRef | null): ClientOp[] {
  const character = view.characters[characterId];
  if (!character) return [];
  const ops: ClientOp[] = [{ t: "character.update", characterId: character.id, patch: { defaultImage: image } }];
  for (const token of Object.values(view.tokens)) {
    if (!token || characterOf(view, token) !== character || coveredToken(view, token)) continue;
    if (token.image && !samePicture(token.image, character.defaultImage)) continue;
    ops.push({ t: "token.update", tokenId: token.id, patch: { image }, fromPage: true });
  }
  return ops;
}

/** What the page says under Image of the tokens a new picture leaves as they are, because players read them without the character. */
export function pagePictureNote(view: View, character: Character): string | null {
  if (!partysCharacter(view, character)) return "Its tokens keep their own pictures.";
  const hides = Object.values(view.tokens).some((token) => token && characterOf(view, token) === character && coveredToken(view, token));
  return hides ? "A token that hides its name keeps its own picture." : null;
}

/** Whether a token still shows the old portrait's picture, whatever its crop: the same upload, or the same icon. */
function samePicture(image: ImageRef, old: ImageRef | undefined): boolean {
  if (!old) return false;
  return isAssetImage(image) ? isAssetImage(old) && image.assetId === old.assetId : !isAssetImage(old) && image.icon === old.icon;
}
