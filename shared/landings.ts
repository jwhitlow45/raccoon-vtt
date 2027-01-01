import { keys, type EntityKey } from "./keys.ts";
import { takenBackLines } from "./logRings.ts";
import type { LogEntry, RoomState } from "./model.ts";
import { ownEntry } from "./records.ts";
import { isWritable } from "./writable.ts";

/**
 * Where a roll has landed (docs/design/design-v1-one-roll-once.md 1.3), one
 * question for the page and the room. An HP line keeps the `batch` of the
 * roll it came from, and everything here reads only what a viewer holds:
 * their live log, and the character a token plays where their copy of it
 * says so. The page asks it of its confirmed room, and the room of the
 * sender's own projection (project.ts rollView), so two rooms that read
 * alike to a player answer them alike.
 */

/** What a viewer holds: their live log and their copies of the tokens. */
export type LandingsView = { log: readonly LogEntry[]; tokens: SeenTokens };
export type SeenTokens = Readonly<Record<string, { actor: { ref: string } | { inline: unknown } }>>;

/** One landing of a roll: the HP line, and the creature it is on (creatureSeen). */
export type Landing = { id: string; creature: string };

/** Whose HP a token's is, by its entity key: its character's, shared by every token of it, or its own. */
export function hpHolder(token: { id: string; actor: { ref: string } | { inline: unknown } }): EntityKey {
  return "ref" in token.actor ? keys.character(token.actor.ref) : keys.token(token.id);
}

/**
 * The creature a line, a die or a press names, as its viewer sees it now:
 * the character it names, or whom their copy of the token says it plays,
 * else the token itself. So a hit on a cloaked figure is on the character
 * once the disguise comes off, and a disguise that stands stays apart. The
 * pages' chips, HP entries and save rows name their `holder` by hpHolder,
 * so a landing finds its chip.
 */
export function creatureSeen(tokens: SeenTokens, ref: { tokenId?: string; characterId?: string }): EntityKey {
  if (ref.characterId !== undefined) return keys.character(ref.characterId);
  const id = ref.tokenId!;
  const token = ownEntry(tokens, id);
  return token ? hpHolder({ id, actor: token.actor }) : keys.token(id);
}

/** The HP lines that came from a roll, each with its creature, without those taken back, which only a DM's copy says. */
export function landings(view: LandingsView, batch: string): Landing[] {
  const { takenBack } = rollsOf(view.log);
  return linesOfRoll(view.log, batch).hits.flatMap(({ id, data }) => (data?.type === "hp" && !takenBack.has(id) ? [{ id, creature: creatureSeen(view.tokens, data) }] : []));
}

/** The landings of a roll that a press did not say its sender was told of. */
export function newLandings(view: LandingsView, batch: string, landed: readonly string[]): Landing[] {
  const told = new Set(landed);
  return landings(view, batch).filter(({ id }) => !told.has(id));
}

/**
 * The roll whose first line a press names, by its `batch`, or null where it
 * is too old to check: the line is not in the viewer's live log, they read
 * no die on it, or it says itself that it is a later part of its roll. The
 * first part, and with it a hit made between the parts, can have left the
 * log then. Only a DM and the roller are told `part`, so the copy is asked
 * and never the stored line, which could tell a player of a first part that
 * a hidden creature rolled.
 */
export function rollBatch(log: readonly LogEntry[], lineId: string): string | null {
  const data = log.find((line) => line.id === lineId)?.data;
  return data?.type === "dice" && data.rolls.length > 0 && (data.part ?? 0) === 0 ? (data.batch ?? null) : null;
}

/** The refusal of a press whose roll already landed on a creature it names, and one of a roll too old to check. A page knows a refusal by its words. */
export const ALREADY_APPLIED = "This roll was already applied there, so nothing changed.";
export const ROLL_TOO_OLD = "That roll is too old to check, so nothing changed. Type the amount to apply it.";

/** A roll's dice lines, the HP lines that came from it, and the damage lines that spent its critical hit (criticals.ts). */
type RollLines = { dice: LogEntry[]; hits: LogEntry[]; damage: LogEntry[] };
const NO_LINES: RollLines = { dice: [], hits: [], damage: [] };
type LogRolls = { rolls: ReadonlyMap<string, RollLines>; takenBack: ReadonlySet<string> };

/** Each log's lines by the roll they belong to, and the hits taken back, kept per log, which is replaced and never changed once an op is done. */
const kept = new WeakMap<readonly LogEntry[], LogRolls>();

function rollsOf(log: readonly LogEntry[]): LogRolls {
  const held = kept.get(log);
  if (held) return held;
  const rolls = new Map<string, RollLines>();
  const add = (batch: string | undefined, kind: keyof RollLines, line: LogEntry): void => {
    if (batch === undefined) return;
    let lines = rolls.get(batch);
    if (!lines) rolls.set(batch, (lines = { dice: [], hits: [], damage: [] }));
    lines[kind].push(line);
  };
  for (const line of log) {
    const data = line.data;
    if (data?.type === "hp") add(data.batch, "hits", line);
    if (data?.type !== "dice") continue;
    add(data.batch, "dice", line);
    add(data.spent, "damage", line);
  }
  const out = { rolls, takenBack: takenBackLines(log) };
  if (!isWritable(log)) kept.set(log, out);
  return out;
}

/** A roll's lines of each kind, in the log's order. */
export function linesOfRoll(log: readonly LogEntry[], batch: string): Readonly<RollLines> {
  return rollsOf(log).rolls.get(batch) ?? NO_LINES;
}

/**
 * The HP lines of every roll with a dice line among `touched`, in either
 * room of a batch. Whether a player reads which roll a hit came from goes
 * by the dice they read (project.ts readsRollOf), so a dice line that
 * changes for them, or enters or leaves their live log, takes its hits with
 * it, on creatures the batch did not touch too.
 */
export function hitsOfRolls(rooms: readonly Pick<RoomState, "log">[], touched: Iterable<EntityKey>): EntityKey[] {
  const ids = new Set<string>();
  for (const key of touched) if (key.startsWith("log:")) ids.add(key.slice("log:".length));
  if (ids.size === 0) return [];
  const batches = new Set<string>();
  for (const { log } of rooms) for (const [batch, { dice }] of rollsOf(log).rolls) if (dice.some((line) => ids.has(line.id))) batches.add(batch);
  return [...batches].flatMap((batch) => rooms.flatMap(({ log }) => linesOfRoll(log, batch).hits.map((line) => keys.log(line.id))));
}
