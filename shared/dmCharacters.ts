import { newestLine } from "./logRings.ts";
import type { Character, RoomState, Token } from "./model.ts";
import { anyPlayer, coveredToken, partysCharacter } from "./players.ts";
import { ownEntry } from "./records.ts";

/**
 * The DM's characters upgrade: a room from before op version 74, settled
 * once for the rule that a character neither in the party nor a member's is
 * the DM's own (shared/migrate.ts dmCharacters). In this order:
 *
 * 1. A character no member owns is marked in the party when it stood there
 *    by its tokens alone (playedOpenly), so its place in the list, its
 *    sight and its name stay as they were.
 * 2. Each character that is still the DM's own, or that a token with a
 *    hidden name plays, takes the number of the room's newest line
 *    (Character.linesFrom).
 * 3. "Players see HP as" counts on a covered token from now on and did not
 *    before, so a setting that gives more than words becomes words.
 * 4. An NPC token of a character that is the DM's own is one that started
 *    so, and its kind goes by whose the character is from now on.
 *
 * A pure function of the state, so a reload before the next snapshot
 * settles the same room. Loading runs it after every stored op from before
 * it (server/rooms/persistence.ts), and an import on the file's own roster,
 * before its members get their new ids.
 */
export function dmCharactersUpgrade(state: RoomState): RoomState {
  const tokensOf = new Map<string, Token[]>();
  for (const token of Object.values(state.tokens)) {
    if (!("ref" in token.actor)) continue;
    const list = tokensOf.get(token.actor.ref);
    if (list) list.push(token);
    else tokensOf.set(token.actor.ref, [token]);
  }
  const newest = newestLine(state);
  const characters: RoomState["characters"] = {};
  let changed = false;
  for (const [id, character] of Object.entries(state.characters)) {
    const tokens = tokensOf.get(id) ?? [];
    let next: Character = character;
    if (!partysCharacter(state, character) && playedOpenly(state, character, tokens)) next = { ...next, party: true };
    if (!partysCharacter(state, next) || tokens.some((t) => t.nameHidden === true)) next = { ...next, linesFrom: newest };
    characters[id] = next;
    changed ||= next !== character;
  }
  const marked = changed ? { ...state, characters } : state;
  return kindsFollow(coveredHpInWords(marked));
}

/** The state with every NPC of a character that is the DM's own marked as one made that way (model.ts Token `kindFollows`), as a token of such a character started before the mark. */
function kindsFollow(state: RoomState): RoomState {
  const found = Object.entries(state.tokens).filter(([, t]) => {
    const character = t.kind === "npc" && "ref" in t.actor ? ownEntry(state.characters, t.actor.ref) : undefined;
    return character !== undefined && !partysCharacter(state, character);
  });
  if (found.length === 0) return state;
  return { ...state, tokens: { ...state.tokens, ...Object.fromEntries(found.map(([id, t]) => [id, { ...t, kindFollows: true as const }])) } };
}

/**
 * Whether the table knows the character by its tokens: a player owns a
 * player character's token of it under the character's own name, and every
 * token of it, on any scene and hidden or not, shows its name and is a
 * player's. The mark stays and covers every token there is, so one the
 * players know nothing of, or know by another name, keeps the character the
 * DM's to mark.
 */
function playedOpenly(state: RoomState, character: Character, tokens: readonly Token[]): boolean {
  return tokens.some((t) => t.kind === "pc" && t.name === character.name) && tokens.every((t) => t.nameHidden !== true && anyPlayer(state, t.ownerIds));
}

/** The state with every covered token's HP at words where its setting gives more. */
function coveredHpInWords(state: RoomState): RoomState {
  const found = Object.entries(state.tokens).filter(([, t]) => givesMoreThanWords(t) && coveredToken(state, t));
  if (found.length === 0) return state;
  return { ...state, tokens: { ...state.tokens, ...Object.fromEntries(found.map(([id, t]) => [id, { ...t, hpVisibility: "label" as const }])) } };
}

/**
 * Whether "Players see HP as" does nothing on the token: it plays one of the
 * party's characters under its own name, whose HP the room's party HP
 * setting rules.
 */
export function hpSettingIdle(state: Pick<RoomState, "members" | "characters">, token: Pick<Token, "actor" | "nameHidden">): boolean {
  return "ref" in token.actor && !coveredToken(state, token);
}

/** Whether "Players see HP as" gives numbers or a bar. */
export function givesMoreThanWords(token: Pick<Token, "hpVisibility">): boolean {
  return token.hpVisibility === "exact" || token.hpVisibility === "bar";
}
