import { goesBy, ownModel, sameImage, wearing } from "#shared/imageRef.ts";
import { parseKey, type EntityKey } from "#shared/keys.ts";
import type { Character, CharacterId, ImageRef, RoomState, Token, TokenId } from "#shared/model.ts";
import { coveredToken, partysCharacter, takesFromPage } from "#shared/players.ts";
import type { Op } from "#shared/protocol.ts";
import { ownEntry } from "#shared/records.ts";

/*
 * A new name or picture on a character's page goes on to its tokens in ops
 * of their own, and a name typed in a token's header goes to the page and
 * then to the token. Between those ops other people's changes arrive, and
 * the device that sends them may not have heard of the latest ones. So the
 * server settles which token takes what, before it stores the change, and
 * what is stored replays as it stands.
 *
 * One rule: a token takes the page's value only while it is behind the
 * page. It falls behind as the page changes under a token that went by it,
 * and any change to its own value ends that, whether it takes the page's
 * or is given one of its own. It takes what the page says by then, so two
 * changes of one page leave every token with the later one.
 */

type State = Pick<RoomState, "members" | "characters" | "tokens">;
type PictureBehind = { of: CharacterId; /** It wears a 3D model of its own, which it keeps. */ own: boolean };
type CopyPatch = { name?: string; image?: ImageRef | null };

export class PageCopies {
  readonly #names = new Map<TokenId, CharacterId>();
  readonly #pictures = new Map<TokenId, PictureBehind>();
  /** Each client's latest name from a token's header that its page took, whose own token.update is still to come. */
  readonly #headers = new Map<string, { group: string; tokenId: TokenId }>();

  /** The op to apply for one that arrived, or null for one that has nothing left to change. */
  settle(op: Op, state: State, client: string, group: string | undefined): Op | null {
    if (op.t === "character.update" && op.fromToken !== undefined) {
      const token = ownEntry(state.tokens, op.fromToken);
      const character = ownEntry(state.characters, op.characterId);
      if (!token || !character || !plays(token, character.id)) return op;
      return !coveredToken(state, token) && (token.name === character.name || this.#names.get(token.id) === character.id) ? op : null;
    }
    if (op.t !== "token.update") return op;
    const typed = this.#typedHalf(op, client, group);
    if (!op.fromPage && !typed) return op;
    const token = ownEntry(state.tokens, op.tokenId);
    const character = token && "ref" in token.actor ? ownEntry(state.characters, token.actor.ref) : undefined;
    if (!token || !character) return op;
    if (typed) {
      // Once the character is the DM's own, the token keeps the name typed on it, as it would had that change come first.
      if (!takesFromPage(state, token, { name: character.name })) return op;
      return this.#names.get(token.id) === character.id ? { ...op, patch: { ...op.patch, name: character.name } } : null;
    }
    const patch: CopyPatch = {};
    if (op.patch.name !== undefined && this.#names.get(token.id) === character.id) patch.name = character.name;
    const behind = op.patch.image === undefined ? undefined : this.#pictures.get(token.id);
    const page = character.defaultImage ?? null;
    if (behind?.of === character.id) patch.image = page;
    if ((patch.name === undefined && patch.image === undefined) || !takesFromPage(state, token, patch)) return null;
    const model = behind?.own && patch.image ? token.image?.model : undefined;
    if (!model || !page) return { ...op, patch };
    // Stored as a plain change: the reducer takes only the page's very picture for a copy, and this one wears the token's model.
    return { t: "token.update", tokenId: op.tokenId, patch: { ...patch, image: wearing(page, model) } };
  }

  /** Follows one applied change of the room, whoever made it: a copy, a direct change, an undo or the server's own. */
  applied(before: State, after: State, touched: readonly EntityKey[]): void {
    const ids = (kind: "token" | "character") => touched.flatMap((key) => {
      const at = parseKey(key);
      return at?.kind === kind ? [at.id] : [];
    });
    for (const id of ids("token")) {
      const [was, now] = [ownEntry(before.tokens, id), ownEntry(after.tokens, id)];
      if (now?.name !== was?.name) this.#names.delete(id);
      if (!now || !sameImage(now.image, was?.image)) this.#pictures.delete(id);
    }
    for (const id of ids("character")) {
      const [was, now] = [ownEntry(before.characters, id), ownEntry(after.characters, id)];
      if (!was || !now) continue;
      if (now.name !== was.name) this.#pageChanged(before, after, was, (token) => this.#nameChanged(before, token, was, now));
      if (!sameImage(now.defaultImage, was.defaultImage)) this.#pageChanged(before, after, was, (token) => this.#pictureChanged(before, token, was, now));
    }
  }

  /** Remembers the token whose header a page's new name came from, once the page took it. A page takes none from a token that is off the board, which an undo may bring back before the token's own half arrives. */
  took(op: Op, before: State, client: string, group: string | undefined): void {
    if (group !== undefined && op.t === "character.update" && op.fromToken !== undefined && ownEntry(before.tokens, op.fromToken)) this.#headers.set(client, { group, tokenId: op.fromToken });
  }

  #typedHalf(op: Extract<Op, { t: "token.update" }>, client: string, group: string | undefined): boolean {
    const header = this.#headers.get(client);
    if (op.fromPage || op.patch.name === undefined || group === undefined || header?.group !== group || header.tokenId !== op.tokenId) return false;
    this.#headers.delete(client);
    return true;
  }

  /** Asks each token that played the character through the change and kept its own value in it. */
  #pageChanged(before: State, after: State, character: Character, each: (token: Token) => void): void {
    for (const token of Object.values(after.tokens)) if (token && plays(token, character.id) && ownEntry(before.tokens, token.id)) each(token);
  }

  #nameChanged(before: State, token: Token, was: Character, now: Character): void {
    const had = ownEntry(before.tokens, token.id)!;
    const went = partysCharacter(before, was) && had.name === token.name && (token.name === was.name || this.#names.get(token.id) === was.id);
    if (went && token.name !== now.name) this.#names.set(token.id, was.id);
    else this.#names.delete(token.id);
  }

  #pictureChanged(before: State, token: Token, was: Character, now: Character): void {
    const had = ownEntry(before.tokens, token.id)!;
    const behind = this.#pictures.get(token.id);
    const already = behind?.of === was.id ? behind : undefined;
    const went = !coveredToken(before, had) && sameImage(had.image, token.image) && (already !== undefined || goesBy(token.image, was.defaultImage));
    const own = already?.own ?? ownModel(token.image, was.defaultImage) !== undefined;
    // A model stands on a picture, so a token with one of its own keeps both where the page's is removed.
    const next = own ? now.defaultImage && wearing(now.defaultImage, token.image!.model!) : now.defaultImage;
    if (went && !(own && !next) && !sameImage(token.image, next)) this.#pictures.set(token.id, { of: was.id, own });
    else this.#pictures.delete(token.id);
  }
}

const plays = (token: Pick<Token, "actor">, characterId: CharacterId): boolean => "ref" in token.actor && token.actor.ref === characterId;
