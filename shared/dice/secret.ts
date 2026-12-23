import type { RoomState } from "../model.ts";
import { dmCharacters } from "../migrate.ts";
import { anyPlayer, playerPlays, playersToken } from "../project.ts";
import type { ActorTarget } from "../protocol.ts";
import { ownEntry } from "../records.ts";

/**
 * Whether a player plays the creature a roll is for: a character a player
 * owns, or one of its tokens a player owns, or a token a player owns or
 * whose character a player owns. A creature that is gone counts as no
 * player's, so a roll for it never starts in the open.
 */
export function playedCreature(state: Pick<RoomState, "members" | "characters" | "tokens">, target: ActorTarget): boolean {
  if ("characterId" in target) {
    const character = ownEntry(state.characters, target.characterId);
    return character !== undefined && playerPlays(state, { character });
  }
  const token = ownEntry(state.tokens, target.tokenId);
  return token !== undefined && playersToken(state, token);
}

/**
 * Whether a roll starts hidden from players (docs/design/design-v1-dice.md 17,
 * the project owner, 2026-10-17): only a DM's roll for a monster, a
 * creature no player plays, so the table never learns its numbers by
 * default. The Dice panel's Secret follows the selection, so a formula the
 * DM types with a monster selected counts as a roll for it and starts
 * hidden too. A formula with no creature selected, and a roll for a
 * creature a player plays, start in the open, and the roll's own Secret
 * hides one. A player's roll always starts in the open. A roll for several
 * creatures starts hidden when any of them is a monster.
 *
 * A token that hides its name starts one as a monster does, whoever is
 * behind it, unless a player owns the token itself: players know that one
 * as a player's. An op stored before version 74 asks who plays the creature
 * alone.
 */
export function startsSecret(state: Pick<RoomState, "members" | "characters" | "tokens">, dm: boolean, creatures: readonly ActorTarget[], opVersion?: number): boolean {
  const unnamed = (c: ActorTarget): boolean => {
    const token = "tokenId" in c && dmCharacters(opVersion) ? ownEntry(state.tokens, c.tokenId) : undefined;
    return token?.nameHidden === true && !anyPlayer(state, token.ownerIds);
  };
  return dm && creatures.some((c) => !playedCreature(state, c) || unnamed(c));
}

/**
 * The DC a dice line may carry (W7-SOL-01). A line open to everyone gives
 * its DC to every player, so a DC they may not see stays off it: a
 * save-ends effect's, which only the DM's view holds, a concentration
 * check's, which tells the damage to whoever lacks the creature's exact HP,
 * or a group save's the DM keeps from players. The device that rolled
 * compares the total with the DC itself. A secret line reaches only the
 * DMs and its roller, who had the DC to send.
 */
export function dcOnLine(to: "all" | "dm", dc: number | undefined, playersSee: boolean): number | undefined {
  return dc !== undefined && (to === "dm" || playersSee) ? dc : undefined;
}
