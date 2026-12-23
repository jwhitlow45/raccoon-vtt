import { hmacKey, hmacSha256, type HmacKey } from "./hmac.ts";
import { CONVERTED_EFFECT_ID } from "./protocol.ts";
import { ZERO_HP_UNCONSCIOUS_ID } from "./rules/hp.ts";

/**
 * Ids a player's copy gives in place of the room's: a character's
 * conditions on a token that reads as a creature of its own (project.ts
 * projectPlayerToken) carry ids of that token's, so no two copies of one
 * condition share an id.
 *
 * Each is an HMAC of the token's id and the condition's, so one token's
 * condition keeps its id for every reader and through every change, and
 * whoever lacks the key cannot work one out from ids they hold. A server
 * keys them from its own secret (server/rooms/idKeys.ts copyIdKey), which
 * keeps them through a restart. Anywhere else the key is random and lasts
 * as long as the page.
 */
let key: HmacKey = hmacKey(crypto.getRandomValues(new Uint8Array(32)));

/** Sets the key for the whole process. */
export function keyCopyIds(bytes: Uint8Array): void {
  key = hmacKey(bytes);
}

const encoder = new TextEncoder();

/**
 * The id a condition has on the copy of a token: as long as the ids
 * devices make, and in the converted form where the stored one is. The
 * automatic Unconscious keeps its own, which is the same on every creature.
 */
export function copyEffectId(tokenId: string, effectId: string): string {
  if (effectId === ZERO_HP_UNCONSCIOUS_ID) return effectId;
  // No id holds U+0000 (protocol.ts), so no two pairs read as one.
  const mac = hmacSha256(key, encoder.encode(`effect\u0000${tokenId}\u0000${effectId}`));
  const hex = Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
  if (CONVERTED_EFFECT_ID.test(effectId)) return effectId.slice(0, -hex.length) + hex;
  // A version 8 id's fixed digits (ids.ts sealedId): the version, and the variant's two bits.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${((mac[8]! & 0x3f) | 0x80).toString(16)}${hex.slice(18, 20)}-${hex.slice(20, 32)}`;
}
