import type { Actor, Effect, Encounter, EntryId, InitEntry, OrderReveal, RoomSettings, RoomState, Viewer } from "../model.ts";
import { dmCharacters, storedSrdId, todaysSrdId } from "../migrate.ts";
import { shownName } from "../numbering.ts";
import { coveredToken, partysCharacter } from "../players.ts";
import { INCAPACITATING_KEYS } from "./hp.ts";
import type { ActorTarget } from "../protocol.ts";
import { ownEntry } from "../records.ts";
import { compareText } from "../order.ts";

/**
 * Initiative order and turn stepping (design section 9.4). The encounter's
 * entries are kept sorted by the reducer: value descending, null values last,
 * then tieOrder ascending.
 */

export function compareEntries(a: InitEntry, b: InitEntry): number {
  const av = a.value ?? Number.NEGATIVE_INFINITY;
  const bv = b.value ?? Number.NEGATIVE_INFINITY;
  if (av !== bv) return bv - av;
  return a.tieOrder - b.tieOrder;
}

export function sortEntries(entries: InitEntry[]): InitEntry[] {
  return [...entries].sort(compareEntries);
}

/** The active row once `removing` leave the fight: as it is where it stays, else the first after it in the order, around the end, that stays, or null where none does. */
export function activeAfterRemoval(sorted: readonly InitEntry[], active: EntryId | null, removing: ReadonlySet<EntryId>): EntryId | null {
  if (active === null || !removing.has(active)) return active;
  const index = sorted.findIndex((e) => e.id === active);
  for (let step = 1; step <= sorted.length; step++) {
    const candidate = sorted[(index + step) % sorted.length]!;
    if (!removing.has(candidate.id)) return candidate.id;
  }
  return null;
}

/** What the default tie rule looks at: PCs before the rest, then higher initBonus, then name. Two that are equal stand in the order their totals came in. */
export type TieKey = { isPc: boolean; initBonus: number; name: string };

export function compareTieKeys(a: TieKey, b: TieKey): number {
  if (a.isPc !== b.isPc) return a.isPc ? -1 : 1;
  if (a.initBonus !== b.initBonus) return b.initBonus - a.initBonus;
  return compareText(a.name, b.name);
}

/** The actor behind an entry, through its token or its character. */
export function actorOfEntry(state: RoomState, entry: InitEntry): Actor | undefined {
  if (entry.tokenId !== undefined) {
    const token = ownEntry(state.tokens, entry.tokenId);
    if (!token) return undefined;
    return "ref" in token.actor ? ownEntry(state.characters, token.actor.ref)?.actor : token.actor.inline;
  }
  if (entry.characterId !== undefined) return ownEntry(state.characters, entry.characterId)?.actor;
  return undefined;
}

/**
 * The character a row stands for, for its companions
 * (docs/design/design-v1-combat-flow.md 3.6.7 and 3.6.8): its token's character
 * when the row has a token, none for a token with its own actor, and the
 * row's `characterId` only for a row with no token. So a row naming one
 * player's token and another player's character, which the protocol
 * allows, is its token's, as its actor and name already are. Nesting and
 * the Reaction reset both ask this, so they always agree.
 */
export function rowCharacter(state: Pick<RoomState, "tokens">, entry: Pick<InitEntry, "tokenId" | "characterId">): string | undefined {
  if (entry.tokenId !== undefined) {
    const token = ownEntry(state.tokens, entry.tokenId);
    return token && "ref" in token.actor ? token.actor.ref : undefined;
  }
  return entry.characterId;
}

/**
 * The creature a token or a row stands for, which takes one row in a fight
 * (D-261128-039): its character's, shared by every token of it, else its
 * own token's, in the holder form the DM's cards name creatures by (client
 * holderOf), so Shade's two tokens are one creature. A row with neither, a
 * label alone, is no creature.
 */
export function creatureKey(state: Pick<RoomState, "tokens">, entry: Pick<InitEntry, "tokenId" | "characterId">): string | undefined {
  const characterId = rowCharacter(state, entry);
  if (characterId !== undefined) return `character:${characterId}`;
  return entry.tokenId !== undefined ? `token:${entry.tokenId}` : undefined;
}

/**
 * The row an initiative roll for a creature fills, among `rows` as the
 * roller's copy holds them: its token's own, else the first of the
 * character it plays, for those who play the whole character, its owners
 * and the DM. Whoever plays one token alone fills that token's row or none.
 * The DM's copy names each row's creature, since it lacks the tokens of
 * other scenes (project.ts dmEncounter). The Dice panel and the roll's line
 * (reducer/dice.ts) both ask this, so the line names the row it fills.
 */
export function initiativeRowOf<T extends Pick<InitEntry, "tokenId" | "characterId"> & { creature?: string }>(state: Pick<RoomState, "tokens" | "characters">, viewer: Viewer, creature: ActorTarget, rows: readonly T[]): T | undefined {
  const own = "tokenId" in creature ? rows.find((e) => e.tokenId === creature.tokenId) : undefined;
  if (own) return own;
  const characterId = rowCharacter(state, creature);
  const character = characterId === undefined ? undefined : ownEntry(state.characters, characterId);
  // A player's copy of a character they do not own names no owners.
  if (!character || (viewer.role !== "dm" && !character.ownerIds?.includes(viewer.memberId))) return undefined;
  const key = creatureKey(state, { characterId: character.id });
  return rows.find((e) => (e.creature ?? creatureKey(state, e)) === key);
}

/**
 * A row's place among equal totals, by what the table reads: the name
 * players are shown, and the player characters before the rest only where a
 * token says it plays one. A character that is the DM's own, or whose token
 * hides its name, ranks with the creatures, so a place never tells the two
 * apart. Ops stored before version 74 rank by the token's own kind and name.
 */
export function tieKeyOf(state: RoomState, entry: InitEntry, opVersion?: number): TieKey {
  const shown = dmCharacters(opVersion);
  const actor = actorOfEntry(state, entry);
  let isPc = false;
  let name = entry.label ?? "";
  if (entry.tokenId !== undefined) {
    const token = ownEntry(state.tokens, entry.tokenId);
    if (token) {
      isPc = token.kind === "pc" && !(shown && coveredToken(state, token));
      name = shown ? shownName(token) : token.name;
    }
  } else if (entry.characterId !== undefined) {
    const character = ownEntry(state.characters, entry.characterId);
    isPc = !shown || character === undefined || partysCharacter(state, character);
    name = character?.name ?? name;
  }
  return { isPc, initBonus: actor?.initBonus ?? 0, name };
}

/**
 * Inserts or re-inserts one entry and renumbers tieOrder. Within its tie
 * group the entry goes right after the last row the default rule ranks at or
 * above it, so a DM's dragged order is disturbed as little as possible. The
 * DM can still drag it afterwards.
 */
export function placeEntry(state: RoomState, entries: InitEntry[], entry: InitEntry, opVersion?: number): InitEntry[] {
  const others = sortEntries(entries.filter((e) => e.id !== entry.id));
  const key = tieKeyOf(state, entry, opVersion);
  const value = entry.value ?? Number.NEGATIVE_INFINITY;
  let index = others.length;
  let groupStart = -1;
  for (let i = 0; i < others.length; i++) {
    const other = others[i]!;
    const otherValue = other.value ?? Number.NEGATIVE_INFINITY;
    if (otherValue > value) continue;
    if (otherValue < value) {
      if (groupStart < 0) index = i;
      break;
    }
    if (groupStart < 0) {
      groupStart = i;
      index = i;
    }
    if (compareTieKeys(tieKeyOf(state, other, opVersion), key) <= 0) index = i + 1;
  }
  others.splice(index, 0, entry);
  return renumber(others);
}

export function renumber(entries: InitEntry[]): InitEntry[] {
  return entries.map((e, i) => (e.tieOrder === i ? e : { ...e, tieOrder: i }));
}

/** The reminder next to a row: Invisible rolls with advantage, Surprised or Incapacitated with disadvantage. Both cancel. */
export function advantageHint(effects: Effect[]): "adv" | "dis" | undefined {
  const adv = effects.some((e) => e.key === "invisible");
  const dis = effects.some((e) => e.key === "surprised" || INCAPACITATING_KEYS.has(e.key));
  if (adv && !dis) return "adv";
  if (dis && !adv) return "dis";
  return undefined;
}

/** The value `encounter.add` gives a monster when the room uses initiative scores instead of rolls. */
export function scoredValue(actor: Actor | undefined, settings: RoomSettings): number | null {
  if (!settings.monsterInitScore || !actor || actor.initScore === undefined) return null;
  return actor.initScore;
}

/** Which creatures players see in the order before their turn. Absent, in rooms from before the setting, is the whole order they always saw. */
export function orderRevealOf(settings: Pick<RoomSettings, "playersSeeOrder">): OrderReveal {
  return settings.playersSeeOrder ?? "all";
}

export function isDefeated(state: RoomState, entry: InitEntry): boolean {
  return actorOfEntry(state, entry)?.life === "dead";
}

/**
 * Whether a Next or Previous names a turn that is already over (`from`,
 * features section 10): the player's End Turn, another DM device or the
 * first of a double tap moved it first, so this press changes nothing. A
 * turn is its row and its round, because a lone combatant, or the last one
 * standing, acts again in the next round with the same row. One that names
 * no turn, as every op stored before the field, moves the turn as it always
 * did.
 */
export function turnMovedOn(encounter: Pick<Encounter, "activeEntryId" | "round"> | null, op: { from?: { entry: EntryId | null; round: number } }): boolean {
  if (op.from === undefined) return false;
  return !encounter || (encounter.activeEntryId ?? null) !== op.from.entry || encounter.round !== op.from.round;
}

export type TurnStep = { landing: EntryId; skipped: EntryId[]; wrapped: boolean };

/**
 * Where `next` lands. From no active entry it lands on the first row. It
 * skips defeated rows when the room says so, and never loops: when every row
 * is defeated it lands on the next one regardless.
 */
export function nextTurn(state: RoomState, encounter: Encounter, settings: RoomSettings, passOver = true): TurnStep | null {
  const entries = sortEntries(encounter.entries);
  if (entries.length === 0) return null;
  const activeIndex = encounter.activeEntryId === null ? -1 : entries.findIndex((e) => e.id === encounter.activeEntryId);
  const skipped: EntryId[] = [];
  let wrapped = false;
  let index = activeIndex;
  for (let step = 0; step < entries.length; step++) {
    index += 1;
    if (index >= entries.length) {
      index = 0;
      wrapped = true;
    }
    const entry = entries[index]!;
    // A controlled mount mounted after its row acted is passed over for the rest of that round, its durations untouched,
    // so they never tick twice in one round (docs/design/design-v1-attach.md 7.1). Ops from before op version 14 pass none.
    if (passOver && entry.skipRound !== undefined && entry.skipRound === encounter.round + (wrapped ? 1 : 0)) continue;
    if (settings.skipDefeated && isDefeated(state, entry)) {
      skipped.push(entry.id);
      continue;
    }
    return { landing: entry.id, skipped, wrapped };
  }
  // Everyone is defeated: take the plain next row, and let the DM sort it out.
  const fallback = entries[(activeIndex + 1) % entries.length]!;
  return { landing: fallback.id, skipped: [], wrapped: activeIndex + 1 >= entries.length };
}

/**
 * The group key identical monsters share, for the tracker's grouping: the
 * SRD id, or the base name. An op stored before op version 10 keys an SRD
 * monster's row by the id as its build spelled it (`storedSrdId`), so its
 * replay writes the very row a later stored undo's guard hashed.
 */
export function groupKeyFor(state: Pick<RoomState, "tokens">, entry: Pick<InitEntry, "tokenId" | "characterId">, opVersion?: number): string | undefined {
  if (entry.tokenId === undefined) return undefined;
  const token = ownEntry(state.tokens, entry.tokenId);
  if (!token || token.kind === "pc" || "ref" in token.actor) return undefined;
  const { srdId } = token.actor.inline;
  return srdId !== undefined ? storedSrdId(srdId, opVersion) : token.name;
}

/**
 * The group a row is in, for every reader that groups or compares rows. A
 * row keeps the key it was stored with (shared/migrate.ts, SRD_ID_FIELDS),
 * so one keyed before the dragon turtle's SRD id was renamed still reads
 * `dragon-tur-t-le`. It is today's id here, so it groups with the rows
 * added since.
 */
export function rowGroup(entry: Pick<InitEntry, "groupKey">): string | undefined {
  return entry.groupKey === undefined ? undefined : todaysSrdId(entry.groupKey);
}
