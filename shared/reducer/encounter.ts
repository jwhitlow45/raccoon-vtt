import { keys } from "../keys.ts";
import {
  TURN_FLAGS,
  TURN_MARKS,
  type DurationAnchor,
  type Effect,
  type EffectChange,
  type Encounter,
  type EncounterSnapshot,
  type InitEntry,
  type RoomState,
  type SavedWalk,
  type Token,
  type TokenPath,
  type TurnFlag,
  type TurnStart,
  type TurnUses,
  type Viewer,
} from "../model.ts";
import { MAX_EFFECTS, type EntryInput, type OpOf } from "../protocol.ts";
import {
  anchorsForEntry,
  bindToEntry,
  crossingsForNext,
  endsDue,
  entryMatchesAnchor,
  pausedAnchorForEntry,
  sameAnchor,
  tickEffects,
  unbindFromEntry,
  type StoredDuration,
} from "../rules/durations.ts";
import { attaches, clockTicks, combatUses, dmCharacters, hiddenRowsShareNoMount, keepsLairTick, logsByAudience, marksHadTurn, mountsOnPlayerScene, playerLimitsOps, revealsAtFirstTurn, revealsRowAnew, takesBackTurnOnly, timedEnds, walksEndWithTurn } from "../migrate.ts";
import { effectsFitAt } from "../rules/effects.ts";
import { clockNow, fightSeconds } from "../calendar.ts";
import { HISTORY_BYTES, LIMITS, serializedBytes } from "../limits.ts";
import { holderOf } from "../rules/attach.ts";
import { activeRowShownTo, inSightOfNonOwners, rowSeenByNonOwners, rowSeenMark, seenByNonOwners, seenMark, stableStringify } from "../project.ts";
import { effectEvent } from "../rules/hp.ts";
import { activeAfterRemoval, actorOfEntry, groupKeyFor, nextTurn, placeEntry, renumber, rowCharacter, scoredValue, sortEntries, turnMovedOn } from "../rules/initiative.ts";
import { gone, invalid, type Env, type ResolvedActor, type Tx } from "./tx.ts";
import { restoreTurnUses, savedHolder, startTurnUses, withoutTurnScoped } from "./uses.ts";
import { rollsInitiative } from "../players.ts";
import { ownEntry } from "../records.ts";
import { openFloor } from "../rules/floors.ts";
import { turnUnderWay } from "../rules/path.ts";
import { compareText } from "../order.ts";

/** How many `next` steps `prev` can walk back. */
export const MAX_HISTORY = 20;

function encounterOf(tx: Tx): Encounter {
  const encounter = tx.state.encounter;
  if (!encounter) throw gone("encounter");
  return encounter;
}

export function writeEncounter(tx: Tx, encounter: Encounter): void {
  tx.write(keys.encounter, { ...encounter, entries: renumber(sortEntries(encounter.entries)) });
}

/**
 * The encounter with a new active row, and the spot that row's creature
 * stands on as where its turn began (features section 10). A row without a
 * token, or whose token is gone, has no spot. The row is marked as having
 * had its turn, so its place in the order stays in players' view for the
 * rest of the fight (docs/design/design-v1-combat-flow.md 11.2). The turn's areas
 * remind anew (Tx.startTurn).
 */
function withTurn(tx: Tx, encounter: Encounter, activeEntryId: string | null): Encounter {
  tx.startTurn();
  const { turnStart: _previous, ...rest } = encounter;
  const next: Encounter = { ...rest, activeEntryId };
  const entry = activeEntryId === null ? undefined : encounter.entries.find((e) => e.id === activeEntryId);
  if (entry && !entry.hadTurn && marksHadTurn(tx.env.opVersion)) next.entries = encounter.entries.map((e) => (e === entry ? { ...e, hadTurn: true } : e));
  const token = entry?.tokenId !== undefined ? ownEntry(tx.state.tokens, entry.tokenId) : undefined;
  if (entry && token) {
    // The seq names this turn, so a path recorded during it is told from one of an earlier turn (rules/path.ts).
    const start: TurnStart = { entryId: entry.id, tokenId: token.id, sceneId: token.sceneId, x: token.x, y: token.y, elevation: token.elevation, seq: tx.env.seq };
    // Who saw the spot (project.ts seenMark): every player, or on a per-player scene the holders listed.
    const mark = seenMark(tx.state, token, tx.env, "anywhere");
    if (mark.seen) start.seen = true;
    if (mark.seenBy) start.seenBy = mark.seenBy;
    next.turnStart = start;
  }
  return next;
}

/**
 * Shows a hidden row as its turn begins, and its creature with it, while
 * "Show hidden creatures on their turn" is on: the rows with it shown, and
 * what Previous puts back of the creature. Before withTurn, so the turn's
 * spot and line are marked as players then see them, and a row that had a
 * turn already is told by its mark. From op version 79
 * (revealsAtFirstTurn) a row that had one stays as the DM hid it since, and
 * a turn that a removal passes on shows its row as Next does.
 */
function revealRow(tx: Tx, entries: InitEntry[], entryId: string): { entries: InitEntry[]; revealed: EncounterSnapshot["revealed"] } {
  const row = entries.find((e) => e.id === entryId)!;
  if (!tx.state.meta.settings.revealHiddenOnTurn || !row.hidden || (row.hadTurn && revealsAtFirstTurn(tx.env.opVersion))) return { entries, revealed: [] };
  // Older ops changed the row in place, the state's own when it kept its Reaction, and replay so (revealsRowAnew).
  if (!revealsRowAnew(tx.env.opVersion)) row.hidden = false;
  const shown = revealsRowAnew(tx.env.opVersion) ? entries.map((e) => (e === row ? { ...e, hidden: false } : e)) : entries;
  const token = row.tokenId !== undefined ? ownEntry(tx.state.tokens, row.tokenId) : undefined;
  if (!token) return { entries: shown, revealed: [] };
  tx.write(keys.token(token.id), { ...token, visibility: "all", fogExemptAuto: true });
  return { entries: shown, revealed: [{ tokenId: token.id, visibility: token.visibility, fogExemptAuto: token.fogExemptAuto }] };
}

/**
 * Takes every walk off its creature at a turn's end, from op version 65
 * (walksEndWithTurn), so the room keeps no walk past its turn, as no
 * player's copy does. Returns those of the turn `ended` names, for its
 * Next's step (`EncounterSnapshot.walks`), in id order. A walk of
 * `resumes`, the turn a Previous resumes, stays: only a Next from before
 * op version 65 leaves one, since a turn's seq is never reused. Any other
 * walk a room kept from before 65 goes into the history step that ended
 * its turn (keepOlderWalks), so Previous can still put it back.
 */
function endWalks(tx: Tx, ended: number | undefined, resumes?: number): SavedWalk[] {
  if (!walksEndWithTurn(tx.env.opVersion)) return [];
  const saved: SavedWalk[] = [];
  const older = new Map<number, SavedWalk[]>();
  for (const token of Object.values(tx.state.tokens).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (token.path === undefined || token.path.turn === resumes) continue;
    const { path, ...rest } = token;
    tx.write(keys.token(token.id), rest);
    const walk: SavedWalk = { tokenId: token.id, sceneId: token.sceneId, x: token.x, y: token.y, elevation: token.elevation, path: withoutSeenBy(path) };
    if (path.turn === ended) saved.push(walk);
    else older.set(path.turn, [...(older.get(path.turn) ?? []), walk]);
  }
  if (older.size > 0) keepOlderWalks(tx, older);
  return saved;
}

/**
 * Keeps each walk a room held from before op version 65 in the history
 * step whose Next ended its turn, one saved before 65, which holds no
 * `walks` (D-261120-105). A step from 65 on always holds them, so it never
 * takes one. The history then keeps its newest steps within its bounds
 * (boundedHistory): a step its walk does not fit beside the newer ones goes
 * with every older step, as Previous unwinds newest first, so no step
 * Previous can resume is kept without the walk it ended
 * (FLR4INT-ASTRA-10). A Next's keptHistory then bounds it with the new
 * step, which keeps the steps that bounding both at once would. A walk no
 * step ended goes without a trace, since no Previous can resume its turn.
 */
function keepOlderWalks(tx: Tx, older: ReadonlyMap<number, SavedWalk[]>): void {
  let changed = false;
  const filed = tx.state.encounterHistory.map((step) => {
    const seq = step.encounter.turnStart?.seq;
    const walks = step.walks === undefined && seq !== undefined ? older.get(seq) : undefined;
    if (!walks) return step;
    changed = true;
    return { ...step, walks };
  });
  if (changed) tx.write(keys.encounterHistory, boundedHistory(filed));
}

/**
 * A walk as a history step keeps it: its stops without the lists of who saw
 * them. The measures count each list at the roster's widest, and the
 * history's bound has room for one a step, its turn start's. So on a Per
 * player scene a walk Previous puts back shows a player who does not own
 * its creature only the stops every player saw.
 */
function withoutSeenBy(path: TokenPath): TokenPath {
  if (!path.stops.some((stop) => stop.seenBy !== undefined)) return path;
  return { ...path, stops: path.stops.map(({ seenBy: _seenBy, ...stop }) => stop) };
}

/**
 * Puts back the walks of the turn a Previous resumes (`step` the deepest it
 * takes back), each on its creature while the creature stands where that
 * turn's end left it, on the same floor. One moved since starts the turn
 * again with no walk, as a move off its turn took its walk before.
 */
function walksBack(tx: Tx, step: EncounterSnapshot): void {
  const turn = turnUnderWay(tx.state.encounter);
  if (!turn) return;
  for (const walk of step.walks ?? []) {
    if (walk.path.turn !== turn.seq) continue;
    const token = ownEntry(tx.state.tokens, walk.tokenId);
    if (!token || token.sceneId !== walk.sceneId || token.x !== walk.x || token.y !== walk.y || token.elevation !== walk.elevation) continue;
    tx.write(keys.token(token.id), { ...token, path: walk.path });
  }
}

/**
 * A token's initiative row: its own, else its character's row that names
 * no token, so a mount on a character's row is found the same way wherever
 * its row is read (docs/design/design-v1-attach.md 7.1).
 */
export function tokenRow(entries: readonly InitEntry[], state: RoomState, tokenId: string): InitEntry | undefined {
  const own = entries.find((e) => e.tokenId === tokenId);
  if (own) return own;
  const token = ownEntry(state.tokens, tokenId);
  const ref = token && "ref" in token.actor ? token.actor.ref : undefined;
  return ref === undefined ? undefined : entries.find((e) => e.tokenId === undefined && e.characterId === ref);
}

/** Character-only rows can be public off-scene. Their rides must still be visible on the players' scene. */
export function mountSeenByAll(tx: Tx, token: Token): boolean {
  return (mountsOnPlayerScene(tx.env.opVersion) ? seenByNonOwners : inSightOfNonOwners)(tx.state, token, tx.env);
}

/**
 * The mounts a creature's turn shares (docs/design/design-v1-attach.md 7.1): up
 * its chain of controlled rides, each mount whose rider and itself every
 * player sees now, so the link is seen too, at most a turn's limit. Every
 * caller first asks whether the turn's row leads mounts at all
 * (rowLeadsMounts), since the tokens alone cannot say.
 */
export function sharedMounts(tx: Tx, creatureId: string): string[] {
  const mounts: string[] = [];
  const seen = new Set<string>();
  let rider = ownEntry(tx.state.tokens, creatureId);
  while (rider && !seen.has(rider.id) && mounts.length < LIMITS.turnMounts) {
    seen.add(rider.id);
    const link = rider.attached;
    const mount = link?.kind === "ride" && link.steer ? holderOf(tx.state.tokens, rider) : undefined;
    if (!mount || !mountSeenByAll(tx, rider) || !mountSeenByAll(tx, ownEntry(tx.state.tokens, mount.id)!)) break;
    mounts.push(mount.id);
    rider = ownEntry(tx.state.tokens, mount.id);
  }
  return mounts;
}

/**
 * Whether a rider's row may lead its controlled mount (docs/design/design-v1-attach.md
 * 7.1): share its turn with the mount, or give the mount's row its value and
 * place. From op version 18 only a row every player's tracker shows does,
 * by the encounter projection's own rule (project.ts rowSeenByNonOwners),
 * since the mount's row, its value, place and `markRound`, reaches players
 * who cannot see the rider's, and would tell them its value and whose turn
 * it is (reviews FU21A-OP-1 and FU21A-OP-2). `encounter` is the one the
 * row stands in, which a turn's start has not written yet. Older ops read
 * the tokens alone, as they did.
 */
export function rowLeadsMounts(tx: Tx, encounter: Encounter, row: InitEntry | undefined): boolean {
  if (!hiddenRowsShareNoMount(tx.env.opVersion)) return true;
  return row !== undefined && rowSeenByNonOwners({ ...tx.state, encounter }, row, tx.env);
}

/**
 * The turn that starts with the controlled mounts its creature rides
 * (docs/design/design-v1-attach.md 7.1): up the creature's chain of controlled
 * rides, each mount whose rider and itself every player sees now, so the
 * link is seen too, on a row every player sees (rowLeadsMounts). Each joins
 * `TurnStart.mounts`, and its row, if it has one, marks time this round
 * (`markRound`). On Next the row's Reaction comes back with its rider's
 * (`reactions`).
 */
function withMounts(tx: Tx, encounter: Encounter, reactions: boolean): Encounter {
  const start = encounter.turnStart;
  if (!start || !rowLeadsMounts(tx, encounter, encounter.entries.find((e) => e.id === start.entryId))) return encounter;
  const mounts = sharedMounts(tx, start.tokenId);
  if (mounts.length === 0) return encounter;
  const rows = new Set(mounts.flatMap((id) => tokenRow(encounter.entries, tx.state, id)?.id ?? []));
  const entries = encounter.entries.map((e) => (rows.has(e.id) ? { ...e, markRound: encounter.round, ...(reactions ? { reactionUsed: false } : {}) } : e));
  return { ...encounter, entries, turnStart: { ...start, mounts } };
}

function buildEntry(tx: Tx, input: EntryInput, existing: InitEntry[]): InitEntry {
  if (existing.some((e) => e.id === input.id)) throw invalid("entry already exists");
  let token: Token | undefined;
  if (input.tokenId !== undefined) token = tx.token(input.tokenId);
  // A companion that acts on its character's turn has no row of its own, for anyone (docs/design/design-v1-combat-flow.md 3.6.7).
  if (token?.companion && token.companion.turn !== "own") throw invalid("it acts on its character's turn");
  if (input.characterId !== undefined) tx.character(input.characterId);
  const entry: InitEntry = {
    id: input.id,
    value: input.value ?? null,
    tieOrder: 0,
    hidden: input.hidden ?? token?.visibility === "dm",
    reactionUsed: false,
    inLair: input.inLair ?? false,
  };
  if (input.tokenId !== undefined) entry.tokenId = input.tokenId;
  if (input.characterId !== undefined) entry.characterId = input.characterId;
  if (input.label !== undefined) entry.label = input.label;
  if (input.advantage !== undefined) entry.advantage = input.advantage;
  const groupKey = input.groupKey ?? groupKeyFor(tx.state, entry, tx.env.opVersion);
  if (groupKey !== undefined) entry.groupKey = groupKey;
  // With initiative scores on, a monster enters at 10 + DEX modifier instead of waiting for a typed roll.
  if (entry.value === null && token && !(dmCharacters(tx.env.opVersion) ? rollsInitiative(tx.state, token, tx.actor.memberId) : token.kind === "pc")) {
    entry.value = scoredValue(actorOfEntry(tx.state, entry), tx.state.meta.settings);
  }
  return entry;
}

/** Binds every paused duration that names the entry's creature to the entry (design 9.5). */
export function bindDurations(tx: Tx, entry: InitEntry): void {
  const targets = anchorsForEntry(tx.state, entry);
  if (targets.length === 0) return;
  for (const resolved of tx.actors()) {
    const r = bindToEntry(resolved.actor.effects, entry.id, targets);
    if (r.changed) tx.putActor(resolved, { ...resolved.actor, effects: r.effects });
  }
}

/** Pauses durations anchored to an entry that leaves, logging each so the table knows why a timer stopped. */
function unbindDurations(tx: Tx, entry: InitEntry): void {
  const to = pausedAnchorForEntry(entry);
  for (const resolved of tx.actors()) {
    const r = unbindFromEntry(resolved.actor.effects, entry.id, to);
    if (!r.changed) continue;
    tx.putActor(resolved, { ...resolved.actor, effects: r.effects });
    for (const effect of r.paused) tx.addActorEvents(resolved, [effectEvent(effect, "pause")]);
  }
}

function clearAutoExempt(tx: Tx, tokenId: string | undefined): void {
  if (tokenId === undefined) return;
  const token = ownEntry(tx.state.tokens, tokenId);
  if (token?.fogExemptAuto) tx.write(keys.token(token.id), { ...token, fogExemptAuto: false });
}

export function encounterStart(tx: Tx, op: OpOf<"encounter.start">): void {
  if (tx.state.encounter) throw invalid("an encounter is already running");
  let entries: InitEntry[] = [];
  for (const input of op.entries) {
    const entry = buildEntry(tx, input, entries);
    entries = placeEntry(tx.state, entries, entry, tx.env.opVersion);
  }
  writeEncounter(tx, { rev: 0, round: 1, activeEntryId: null, entries, ...(logsByAudience(tx.env.opVersion) ? { startSeq: tx.env.seq } : {}) });
  for (const entry of entries) bindDurations(tx, entry);
  if (tx.state.encounterHistory.length > 0) tx.write(keys.encounterHistory, []);
  tx.addEvent({ type: "encounter", action: "start" });
}

export function encounterEnd(tx: Tx): void {
  const encounter = encounterOf(tx);
  for (const entry of encounter.entries) unbindDurations(tx, entry);
  for (const token of Object.values(tx.state.tokens).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    clearAutoExempt(tx, token.id);
  }
  // A fight's end is no rest (docs/design/design-v1-combat-controls.md 2.4): counted uses, recharges and pips stay. What lasts a
  // turn goes from every actor, a creature removed from the fight earlier included, since the next fight starts anew.
  if (combatUses(tx.env.opVersion)) {
    for (const resolved of tx.actors()) {
      const next = withoutTurnScoped(resolved.actor);
      if (next !== resolved.actor) tx.putActor(resolved, next);
    }
  }
  // The fight's rounds join the room's clock, 6 seconds each, the current one counted whole, with no line of their own
  // (docs/design/design-v1-calendar.md 4.6). An end that would take the clock past its bound stops it there rather than
  // refuse the end, since a fight that cannot end would be worse. A fight that never started adds nothing and leaves the
  // clock unwritten, so it guards no undo.
  const clock = tx.state.clock;
  if (clock && clockTicks(tx.env.opVersion)) {
    const t = Math.min(LIMITS.clockSecondsMax, clock.t + fightSeconds(encounter, true));
    if (t !== clock.t) tx.write(keys.clock, { ...clock, t });
  }
  tx.write(keys.encounter, null);
  if (tx.state.encounterHistory.length > 0) tx.write(keys.encounterHistory, []);
  // The fight's history goes, and the walks of its last turn with it.
  endWalks(tx, undefined);
  tx.addEvent({ type: "encounter", action: "end" });
}

export function encounterAdd(tx: Tx, op: OpOf<"encounter.add">): void {
  const encounter = encounterOf(tx);
  let entries = encounter.entries;
  const added: InitEntry[] = [];
  for (const input of op.entries) {
    const entry = buildEntry(tx, input, entries);
    entries = placeEntry(tx.state, entries, entry, tx.env.opVersion);
    added.push(entry);
  }
  writeEncounter(tx, { ...encounter, entries });
  for (const entry of added) bindDurations(tx, entry);
}

/**
 * Removes rows, pausing their durations and dropping the automatic fog
 * exemption their tokens got on reveal. When the active row goes, the turn
 * passes to the row after it without ticking anything. That turn starts as
 * any other does, with its own turn line: the line is where the turn's
 * clock starts and where the areas' once-per-turn window opens. A hidden
 * row whose first turn that is shows, and the removal's undo hides it again.
 */
export function removeEntries(tx: Tx, entryIds: string[]): void {
  const encounter = encounterOf(tx);
  const removing = new Set(entryIds);
  const sorted = sortEntries(encounter.entries);
  for (const id of removing) if (!sorted.some((e) => e.id === id)) throw gone("entry");
  const activeEntryId = activeAfterRemoval(sorted, encounter.activeEntryId, removing);
  const left = { ...encounter, entries: sorted.filter((e) => !removing.has(e.id)) };
  const shows = activeEntryId !== null && activeEntryId !== encounter.activeEntryId && revealsAtFirstTurn(tx.env.opVersion);
  const kept = shows ? { ...left, entries: revealRow(tx, left.entries, activeEntryId!).entries } : left;
  // A turn passed on by the removal starts where its creature stands now, with the mounts it rides (docs/design/design-v1-attach.md 7.1).
  const passed = activeEntryId === encounter.activeEntryId ? kept : withTurn(tx, kept, activeEntryId);
  writeEncounter(tx, passed !== kept && attaches(tx.env.opVersion) ? withMounts(tx, passed, false) : passed);
  // The turn it ends takes its walks with it. The removal's undo puts them back with the turn, and Previous never resumes
  // the turn of a row that left the fight.
  if (passed !== kept) endWalks(tx, undefined);
  for (const entry of sorted) {
    if (!removing.has(entry.id)) continue;
    unbindDurations(tx, entry);
    clearAutoExempt(tx, entry.tokenId);
  }
  const landing = activeEntryId !== encounter.activeEntryId ? kept.entries.find((e) => e.id === activeEntryId) : undefined;
  // The turn passed on starts for its creatures as Next starts one, with no saved step: the removal's undo takes it back.
  if (landing && combatUses(tx.env.opVersion)) startTurn(tx, tx.state.encounter ?? kept, landing, null);
  if (landing) tx.addEvent({ type: "turn", entryId: landing.id, round: encounter.round, ...rowSeenMark(tx.state, landing, tx.env) });
}

/**
 * Starts a turn for every creature of it (docs/design/design-v1-combat-controls.md
 * 3.3), Next's and a removal's alike: its records and resets (uses.ts
 * startTurnUses). A row that only marks time this round starts nothing: its
 * mount's turn began with its rider's, which gave it its record.
 */
export function startTurn(tx: Tx, encounter: Encounter, landing: InitEntry, snapshot: EncounterSnapshot | null): void {
  if (landing.markRound === encounter.round) return;
  startTurnUses(tx, encounter, landing, sharedCompanions(tx, landing).map((t) => t.id), snapshot);
}

export function encounterRemove(tx: Tx, op: OpOf<"encounter.remove">): void {
  removeEntries(tx, op.entryIds);
}

function setValue(tx: Tx, encounter: Encounter, entryId: string, value: number | null): Encounter {
  const entry = encounter.entries.find((e) => e.id === entryId);
  if (!entry) throw gone("entry");
  return { ...encounter, entries: placeEntry(tx.state, encounter.entries, { ...entry, value }, tx.env.opVersion) };
}

export function encounterSetValue(tx: Tx, op: OpOf<"encounter.setValue">): void {
  writeEncounter(tx, setValue(tx, encounterOf(tx), op.entryId, op.value));
}

/**
 * Several values in one step. One that names what it was typed over (`was`)
 * is passed over where its row left the fight or has another value by now,
 * so a number set meanwhile stays, and a step that lands none of its values
 * changes nothing.
 */
export function encounterSetValues(tx: Tx, op: OpOf<"encounter.setValues">): void {
  let encounter = tx.state.encounter;
  for (const { entryId, value, was } of op.values) {
    if (was !== undefined && encounter?.entries.find((e) => e.id === entryId)?.value !== was) continue;
    encounter = setValue(tx, encounter ?? encounterOf(tx), entryId, value);
  }
  if (encounter && encounter !== tx.state.encounter) writeEncounter(tx, encounter);
}

/** Drag-to-reorder: the listed rows take the given order, and rows left out follow in their current order. */
export function encounterReorder(tx: Tx, op: OpOf<"encounter.reorder">): void {
  const encounter = encounterOf(tx);
  const byId = new Map(encounter.entries.map((e) => [e.id, e]));
  const listed: InitEntry[] = [];
  const seen = new Set<string>();
  for (const id of op.entryIds) {
    if (seen.has(id)) throw invalid("an entry appears twice");
    seen.add(id);
    const entry = byId.get(id);
    if (!entry) throw gone("entry");
    listed.push(entry);
  }
  const rest = sortEntries(encounter.entries).filter((e) => !seen.has(e.id));
  let ordered = renumber([...listed, ...rest]);
  const finished = op.finished;
  if (finished) {
    if (!seen.has(finished.entryId) || finished.round > encounter.round || (finished.round === encounter.round && finished.entryId === encounter.activeEntryId)) throw invalid("that turn has not finished");
    ordered = ordered.map((e) => e.id === finished.entryId ? { ...e, skipRound: finished.round } : e);
  }
  writeEncounter(tx, { ...encounter, entries: ordered });
}

export function encounterUpdate(tx: Tx, op: OpOf<"encounter.update">): void {
  const encounter = encounterOf(tx);
  const index = encounter.entries.findIndex((e) => e.id === op.entryId);
  const entry = encounter.entries[index];
  if (!entry) throw gone("entry");
  const next: InitEntry = { ...entry };
  const p = op.patch;
  if (p.hidden !== undefined) next.hidden = p.hidden;
  if (p.reactionUsed !== undefined) next.reactionUsed = p.reactionUsed;
  if (p.inLair !== undefined) next.inLair = p.inLair;
  if (p.advantage === null) delete next.advantage;
  else if (p.advantage !== undefined) next.advantage = p.advantage;
  if (p.label === null) delete next.label;
  else if (p.label !== undefined) next.label = p.label;
  if (p.groupKey === null) delete next.groupKey;
  else if (p.groupKey !== undefined) next.groupKey = p.groupKey;
  const entries = [...encounter.entries];
  entries[index] = next;
  writeEncounter(tx, { ...encounter, entries });
  if (op.counts) lairCounts(tx, entry, op.counts);
  if (p.inLair !== undefined && keepsLairTick(tx.env.opVersion)) lairTick(tx, entry, p.inLair);
}

/**
 * The row's In lair kept on its token (`Actor.inLair`), so the creature
 * joins a later fight as the DM left it here (encounters/drop.ts
 * joinEntry). Only a token's own actor carries it, since a join reads no
 * other. A switch that changes nothing on the token writes nothing.
 */
function lairTick(tx: Tx, entry: InitEntry, on: boolean): void {
  const resolved = entry.tokenId !== undefined ? tx.tryResolveActor({ tokenId: entry.tokenId }) : undefined;
  if (resolved?.holder !== "token" || (resolved.actor.inLair === true) === on) return;
  const { inLair: _was, ...actor } = resolved.actor;
  tx.putActor(resolved, on ? { ...actor, inLair: true } : actor);
}

/**
 * In lair's counts (docs/design/design-v1-combat-controls.md 2.4): the row's
 * creature takes the block's lair or base legendary counts and XP, which
 * the op carries since the reducer never reads a block. What it spent stays,
 * cut to the new counts.
 */
function lairCounts(tx: Tx, entry: InitEntry, counts: NonNullable<OpOf<"encounter.update">["counts"]>): void {
  const resolved = entry.tokenId !== undefined ? tx.tryResolveActor({ tokenId: entry.tokenId }) : entry.characterId !== undefined ? tx.tryResolveActor({ characterId: entry.characterId }) : undefined;
  if (!resolved) return;
  const was = resolved.actor.legendary;
  const legendary = {
    actionsMax: counts.actionsMax,
    actionsUsed: Math.min(was?.actionsUsed ?? 0, counts.actionsMax),
    resistMax: counts.resistMax,
    resistUsed: Math.min(was?.resistUsed ?? 0, counts.resistMax),
  };
  tx.putActor(resolved, { ...resolved.actor, legendary, ...(counts.xp !== undefined ? { xp: counts.xp } : {}) });
}

function holderId(resolved: ResolvedActor): string {
  return resolved.id;
}

/**
 * Whether a Next or Previous changes nothing (design 9.4): it names a turn
 * already over, or it is a player's guarded press while the acting row is
 * not theirs and in their view. A player's press only ever ends their own
 * turn, and permissions answer every guarded press of a player whose view
 * holds no acting row alike (shared/permissions.ts). So a press must move
 * nothing then, whatever it names: a hidden row's turn, or the player's own
 * row hidden by the DM or on another scene, whose turn their page never
 * shows. Ops without `from` keep the old rules. Whether the acting row is in
 * the player's view follows the op's envelope (activeRowShownTo), so a press
 * stored before op version 4 replays as it applied.
 */
export function pressChangesNothing(state: RoomState, actor: Viewer, op: OpOf<"encounter.next"> | OpOf<"encounter.prev">, env: Env): boolean {
  if (turnMovedOn(state.encounter, op)) return true;
  return op.from !== undefined && actor.role !== "dm" && !(activeRowShownTo(state, actor, env) && ownsActiveRow(state, actor));
}

/** Whether the viewer plays the acting row's creature. Missing owner lists, as a player's projection holds them, count as none. */
function ownsActiveRow(state: RoomState, viewer: Viewer): boolean {
  const encounter = state.encounter;
  const entry = encounter?.entries.find((e) => e.id === encounter.activeEntryId);
  if (!entry) return false;
  const token = entry.tokenId !== undefined ? ownEntry(state.tokens, entry.tokenId) : undefined;
  const ref = entry.characterId ?? (token && "ref" in token.actor ? token.actor.ref : undefined);
  const character = ref !== undefined ? ownEntry(state.characters, ref) : undefined;
  return (token?.ownerIds ?? []).includes(viewer.memberId) || (character?.ownerIds ?? []).includes(viewer.memberId);
}

/**
 * Advances the turn (design 9.4): ticks durations across the boundaries the
 * step crosses, resets the per-turn resources of the row that starts, reveals
 * a hidden combatant on its first turn (revealRow), and records what it
 * changed so `prev` can put it all back.
 */
export function encounterNext(tx: Tx, op: OpOf<"encounter.next">): void {
  if (pressChangesNothing(tx.state, tx.actor, op, tx.env)) return;
  const encounter = encounterOf(tx);
  const settings = tx.state.meta.settings;
  const mounted = attaches(tx.env.opVersion);
  const step = nextTurn(tx.state, encounter, settings, mounted);
  if (!step) throw invalid("the encounter has no combatants");
  const snapshot: EncounterSnapshot = { encounter, effects: {}, revealed: [], at: tx.env.at };
  const round = encounter.round + (step.wrapped ? 1 : 0);

  // A row that marks time this round keeps its spent Reaction: it came back on its rider's turn (docs/design/design-v1-attach.md 7.1).
  const keepsReaction = (e: InitEntry) => mounted && e.markRound === round;
  let entries = encounter.entries.map((e) => (e.id === step.landing && !keepsReaction(e) ? { ...e, reactionUsed: false } : e));
  // The reveal comes before the durations tick: expiry lines are stamped
  // seen or not from the state when they are written, and a creature this
  // turn reveals has its expiries marked as its turn line is, seen where
  // players see it stand.
  const shown = revealRow(tx, entries, step.landing);
  entries = shown.entries;
  snapshot.revealed.push(...shown.revealed);
  const landing = entries.find((e) => e.id === step.landing)!;

  clearCompanionReactions(tx, landing, snapshot);

  const crossings = crossingsForNext(encounter, step.skipped, step.landing);
  // A time span ends at the Next that starts the round its end falls in, inside the tick, so Previous brings it back
  // with the round (docs/design/design-v1-calendar-c2c3.md 4.3).
  const clock = tx.state.clock;
  const due = clock && timedEnds(tx.env.opVersion) ? { clock, now: clockNow(clock, { round, activeEntryId: step.landing }) } : undefined;
  for (const resolved of tx.actors()) {
    const r = tickEffects(resolved.actor.effects, crossings, due);
    if (!r.changed) continue;
    snapshot.effects[holderId(resolved)] = resolved.actor.effects;
    tx.putActor(resolved, { ...resolved.actor, effects: r.effects });
    for (const effect of r.expired) tx.addActorEvents(resolved, [effectEvent(effect, "expire")]);
  }
  const ended = encounter.activeEntryId === null ? undefined : encounter.entries.find((e) => e.id === encounter.activeEntryId);
  if (ended) askSavesAtTurnEnd(tx, ended, snapshot);
  // From op version 21 the step names what the tick and the saves changed, so Previous takes back those alone (takesBackTurnOnly).
  if (takesBackTurnOnly(tx.env.opVersion)) {
    const changes = effectChanges(tx.state, snapshot.effects);
    if (changes.length > 0) snapshot.effectChanges = changes;
  }

  // Ops stored before combat uses refilled the landing row's pips alone, a row that marks time included, and replay so.
  const combat = combatUses(tx.env.opVersion);
  const landingActor = combat
    ? undefined
    : landing.tokenId !== undefined
      ? tx.tryResolveActor({ tokenId: landing.tokenId })
      : landing.characterId !== undefined
        ? tx.tryResolveActor({ characterId: landing.characterId })
        : undefined;
  if (landingActor?.actor.legendary && landingActor.actor.legendary.actionsUsed !== 0) {
    snapshot.legendary = { holderId: holderId(landingActor), actionsUsed: landingActor.actor.legendary.actionsUsed };
    tx.putActor(landingActor, { ...landingActor.actor, legendary: { ...landingActor.actor.legendary, actionsUsed: 0 } });
  }

  // The turn's walks end with it, kept in its step for Previous (walksEndWithTurn). From 65 every step holds the list,
  // empty too, so one without it is a step from before 65 (keepOlderWalks).
  if (walksEndWithTurn(tx.env.opVersion)) snapshot.walks = endWalks(tx, turnUnderWay(encounter)?.seq);

  // After the reveal, so a creature this turn reveals has its starting spot marked as its turn line is.
  let turned = withTurn(tx, { ...encounter, round, entries }, step.landing);
  // The mounts the starting creature rides join its turn, their Reactions back with its own (7.1).
  if (mounted) turned = withMounts(tx, turned, true);
  entries = turned.entries;
  writeEncounter(tx, turned);
  // After the mounts join, which are the turn's creatures too (docs/design/design-v1-combat-controls.md 2.3).
  if (combat) startTurn(tx, turned, landing, snapshot);
  if (takesBackTurnOnly(tx.env.opVersion)) snapshot.turnFlags = flagsChanged(encounter.entries, turned.entries);
  tx.write(keys.encounterHistory, playerLimitsOps(tx.env.opVersion) ? keptHistory(tx.state.encounterHistory, snapshot) : [...tx.state.encounterHistory, snapshot].slice(-MAX_HISTORY));
  tx.addEvent({ type: "turn", entryId: step.landing, round, ...rowSeenMark(tx.state, landing, tx.env) });
}

/** Sizes of history steps already measured. A stored step is never changed in place, so its size stands. */
const stepSizes = new WeakMap<object, number>();

function stepBytes(step: EncounterSnapshot): number {
  let bytes = stepSizes.get(step);
  if (bytes === undefined) {
    bytes = serializedBytes(step);
    stepSizes.set(step, bytes);
  }
  return bytes;
}

/**
 * The history after a Next keeps `step` on its newest MAX_HISTORY steps
 * and within HISTORY_BYTES, dropping the oldest until it fits. A step past
 * the budget alone is not kept, and none before it, so Previous then has
 * nothing to go back to. From op version 61, so the fight's history is
 * bounded by bytes as well as steps (shared/limits.ts HARD).
 */
export function keptHistory(history: readonly EncounterSnapshot[], step: EncounterSnapshot): EncounterSnapshot[] {
  return boundedHistory([...history, step]);
}

/** The newest steps of `history`, at most MAX_HISTORY and within HISTORY_BYTES: from the first that does not fit, none older. */
function boundedHistory(history: readonly EncounterSnapshot[]): EncounterSnapshot[] {
  let bytes = 0;
  let from = history.length;
  while (from > 0 && history.length - from < MAX_HISTORY) {
    bytes += stepBytes(history[from - 1]!);
    if (bytes > HISTORY_BYTES) break;
    from--;
  }
  return history.slice(from);
}

/**
 * What a `next` changed in each creature's effects (EncounterSnapshot.effectChanges),
 * from the lists it saved before its tick and saves (`before`, by holder) and
 * the lists the state holds after them: the effects ended, the counts
 * lowered and the occurrences opened.
 */
function effectChanges(state: RoomState, before: Readonly<Record<string, Effect[]>>): EffectChange[] {
  const changes: EffectChange[] = [];
  for (const [holderId, was] of Object.entries(before).sort(([a], [b]) => compareText(a, b))) {
    const now = effectsOf(state, holderId) ?? [];
    const change: EffectChange = { holderId };
    const ended = was.flatMap((effect, at) => (now.some((e) => e.id === effect.id) ? [] : [{ at, effect }]));
    const counted: NonNullable<EffectChange["counted"]> = [];
    const asked: NonNullable<EffectChange["asked"]> = [];
    for (const effect of now) {
      const old = was.find((e) => e.id === effect.id);
      if (!old) continue;
      if (old.duration && effect.duration && old.duration.remaining !== effect.duration.remaining) counted.push({ id: effect.id, from: old.duration.remaining, to: effect.duration.remaining });
      if (effect.due && stableStringify(old.due ?? null) !== stableStringify(effect.due)) asked.push({ id: effect.id, from: old.due ?? null, to: effect.due });
    }
    if (ended.length > 0) change.ended = ended;
    if (counted.length > 0) change.counted = counted;
    if (asked.length > 0) change.asked = asked;
    if (ended.length + counted.length + asked.length > 0) changes.push(change);
  }
  return changes;
}

/** The effects of a character or of a token's own actor, by holder id, as restoreEffects writes them. */
function effectsOf(state: RoomState, id: string): Effect[] | undefined {
  const character = ownEntry(state.characters, id);
  if (character) return character.actor.effects;
  const token = ownEntry(state.tokens, id);
  return token && "inline" in token.actor ? token.actor.inline.effects : undefined;
}

/** The flags of each row a turn's start changed (EncounterSnapshot.turnFlags), so Previous takes back those alone. */
function flagsChanged(before: readonly InitEntry[], after: readonly InitEntry[]): NonNullable<EncounterSnapshot["turnFlags"]> {
  const was = new Map(before.map((e) => [e.id, e]));
  return after.flatMap((e) => {
    const old = was.get(e.id);
    const flags = old ? TURN_FLAGS.filter((flag) => old[flag] !== e[flag]) : [];
    return flags.length > 0 ? [{ entryId: e.id, flags }] : [];
  });
}

/**
 * The saves that end effects at the end of a turn (docs/design/design-v1-roll-options.md
 * 6.1): on each creature the ended row stands for (a companion acting on
 * its character's turn among them), each effect with `save` that is still
 * there after the tick gets one `saveEnds` line, and that line's id becomes
 * its pending occurrence. Only the row whose turn ended asks, never a row the
 * step skipped. A request linked to the occurrence before closes in the same
 * op (rolls.ts endSaves). Previous takes back an occurrence it opened while
 * the effect still holds it, so its request closes, and keeps one settled
 * during the turn (undoEffects). Before op version 21 it put the effects
 * back as they were, since the step saves them first. No stored effect has
 * `save`, so replay is unchanged.
 */
function askSavesAtTurnEnd(tx: Tx, ended: InitEntry, snapshot: EncounterSnapshot): void {
  for (const resolved of tx.actors()) {
    const of = resolved.holder === "token" ? { tokenId: resolved.id } : { characterId: resolved.id };
    // A player's view has no DC, and the server writes the line for it.
    const asks = (e: Effect) => e.save?.dc !== undefined;
    if (!resolved.actor.effects.some(asks) || !entryMatchesAnchor(tx.state, ended, of)) continue;
    snapshot.effects[holderId(resolved)] ??= resolved.actor.effects;
    const effects = resolved.actor.effects.map((effect): Effect => {
      if (!effect.save || effect.save.dc === undefined) return effect;
      const line = tx.addEvent({ type: "saveEnds", ...of, effectId: effect.id, key: effect.key, ability: effect.save.ability, dc: effect.save.dc });
      return { ...effect, due: { id: line.id, state: "pending" } };
    });
    tx.putActor(resolved, { ...resolved.actor, effects });
  }
}

/**
 * A `shared` companion keeps a Reaction of its own on its token
 * (docs/design/design-v1-combat-flow.md 3.6.8), which its character's turn
 * starting clears, as the row's own. The landing row's character is
 * `rowCharacter`'s, the one nesting reads, and only its companions on the
 * row token's scene, or the players' scene for a row with no token, are
 * cleared: one left on another scene keeps its flag. The ids go in the
 * saved step for Previous, which absent means none.
 */
function clearCompanionReactions(tx: Tx, landing: InitEntry, snapshot: EncounterSnapshot): void {
  const cleared: string[] = [];
  for (const token of sharedCompanions(tx, landing)) {
    const companion = token.companion!;
    if (!companion.reactionUsed) continue;
    const { reactionUsed: _spent, ...link } = companion;
    tx.write(keys.token(token.id), { ...token, companion: link });
    cleared.push(token.id);
  }
  if (cleared.length > 0) snapshot.companionReactions = cleared;
}

/** The `shared` companions a row's turn is also theirs (clearCompanionReactions), by id. */
function sharedCompanions(tx: Tx, landing: InitEntry): Token[] {
  const characterId = rowCharacter(tx.state, landing);
  if (characterId === undefined) return [];
  // A row with no token clears its companions on every floor players have reached (docs/design/design-v1-floors.md 8.3).
  const tokenScene = landing.tokenId !== undefined ? (ownEntry(tx.state.tokens, landing.tokenId)?.sceneId ?? null) : undefined;
  const here = (sceneId: string) => (tokenScene === undefined ? openFloor(tx.state, sceneId) : sceneId === tokenScene);
  return Object.values(tx.state.tokens)
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .filter((token) => token.companion?.of === characterId && token.companion.turn === "shared" && here(token.sceneId));
}

/**
 * Walks one `next` back from the history (design 9.4): the effects it
 * ticked, the legendary actions it reset, the tokens it revealed, the
 * companion Reactions it cleared, the records its turn start replaced, and
 * the encounter. From op version 21 only what the step changed goes back
 * (takenBack, undoEffects), so the rows and effects the DM added, removed
 * or changed during the turn stay as the DM left them, and a turn that
 * would resume on a row that has left the fight is taken back too
 * (stepsTakenBack). Older ops, and a step saved before then, put back the
 * step's whole encounter and effect lists.
 */
export function encounterPrev(tx: Tx, op: OpOf<"encounter.prev">): void {
  if (pressChangesNothing(tx.state, tx.actor, op, tx.env)) return;
  const encounter = encounterOf(tx);
  const history = tx.state.encounterHistory;
  const steps = stepsTakenBack(encounter, history, takesBackTurnOnly(tx.env.opVersion));
  const deepest = steps[steps.length - 1];
  if (!deepest) throw invalid("nothing to go back to");
  const turnOnly = takesBackTurnOnly(tx.env.opVersion) && steps[0]!.turnFlags !== undefined;
  // The line names the turn taken back, marked from the state before the
  // undo, as its own turn line was: a row this step re-hides keeps both out
  // of the players' log alike. It also names the row whose turn resumes,
  // marked from the state after, which is when that turn begins again.
  const taken = encounter.entries.find((e) => e.id === encounter.activeEntryId);
  const takenSeen = taken !== undefined ? rowSeenMark(tx.state, taken, tx.env) : {};
  const back = turnOnly ? takenBack(encounter, steps) : deepest.encounter;
  writeEncounter(tx, back);
  // The turn put back reminds anew, as the turn line it got did before op version 19: no record of it is kept to restore.
  tx.startTurn();
  // The rows the steps held, for an ended effect put back that counts one of them.
  const known = new Map(steps.flatMap((step) => step.encounter.entries.map((e) => [e.id, e] as const)));
  for (const step of steps) {
    if (turnOnly) for (const change of step.effectChanges ?? []) undoEffects(tx, change, step.effects[change.holderId] ?? [], known);
    else restoreEffectLists(tx, step);
    undoStep(tx, step);
  }
  tx.write(keys.encounterHistory, history.slice(0, history.length - steps.length));
  // The turn taken back ends its walks, and the one that resumes gets its own back (walksEndWithTurn). A step from before
  // 65 saved none, and left the resumed turn's walk on its creature, where it stays.
  if (walksEndWithTurn(tx.env.opVersion)) {
    endWalks(tx, undefined, turnUnderWay(tx.state.encounter)?.seq);
    walksBack(tx, deepest);
  }
  if (taken) {
    // Older ops name the step's copy of the row, which is the row as it now stands.
    const resumed = (turnOnly ? (tx.state.encounter?.entries ?? []) : back.entries).find((e) => e.id === back.activeEntryId);
    tx.addEvent({
      type: "turn",
      entryId: taken.id,
      round: encounter.round,
      back: true,
      ...takenSeen,
      ...(resumed ? { to: resumed.id, ...toMark(rowSeenMark(tx.state, resumed, tx.env)) } : {}),
    });
  }
}

/** A row's mark as a take-back's resumed row carries it: `toSeen`, or on a per-player scene `toSeenBy` (6.5 of docs/design/design-v1-per-player-vision.md). */
function toMark(mark: { seen?: true; seenBy?: string[] }): { toSeen?: true; toSeenBy?: string[] } {
  return mark.seen ? { toSeen: true } : mark.seenBy ? { toSeenBy: mark.seenBy } : {};
}

/** Whether the turn a step resumes is a row's that has left the fight: one the step says is gone, or one `inFight` lacks. */
function resumesGone(step: EncounterSnapshot, inFight: ReadonlySet<string>): boolean {
  const resumes = step.encounter.activeEntryId;
  return step.resumesGone === true || (resumes !== null && !inFight.has(resumes));
}

/**
 * The saved steps one Previous takes back, newest first: the last one, and
 * from op version 21, while the turn the deepest would resume is a row's
 * that has left the fight (resumesGone), the step before it too, so the
 * turn that resumes is a creature's still in the fight. A step saved
 * before op version 21 names no flags and ends the walk, and so does the
 * history's end. Read by the client's replay check too (shared/reads.ts).
 */
export function stepsTakenBack(encounter: Encounter, history: readonly EncounterSnapshot[], turnOnly: boolean): EncounterSnapshot[] {
  const top = history[history.length - 1];
  if (!top) return [];
  if (!turnOnly || !top.turnFlags) return [top];
  const inFight = new Set(encounter.entries.map((e) => e.id));
  const steps = [top];
  for (let i = history.length - 2; i >= 0; i--) {
    const below = history[i]!;
    if (!resumesGone(steps[steps.length - 1]!, inFight) || !below.turnFlags) break;
    steps.push(below);
  }
  return steps;
}

/**
 * The encounter with the steps' turns taken back (op version 21): the
 * deepest step's round, active row and turn start, and on each row still in
 * the fight that a step holds its TURN_MARKS and the flags its Next
 * changed, as that step held them, the deepest last. A row a step does not
 * hold was added since, so only turns taken back can have marked it, and it
 * loses its marks. The marks go back whole, since a turn a removal passed on
 * since is taken back too. Every other field of a row, its value, In lair
 * and place among them, stays as it is now, a row added since stays, and a
 * row removed since stays out. When the deepest step's turn has left the
 * fight, which only the history's end or a step saved before op version 21
 * leaves, no row acts.
 */
function takenBack(encounter: Encounter, steps: readonly EncounterSnapshot[]): Encounter {
  let entries = encounter.entries;
  for (const step of steps) {
    const before = new Map(step.encounter.entries.map((e) => [e.id, e]));
    const changed = new Map((step.turnFlags ?? []).map((f) => [f.entryId, f.flags]));
    entries = entries.map((e) => {
      const was = before.get(e.id);
      return was ? withFields(e, was, [...TURN_MARKS, ...(changed.get(e.id) ?? [])]) : withFields(e, { id: e.id } as InitEntry, TURN_MARKS);
    });
  }
  const last = steps[steps.length - 1]!;
  const deepest = last.encounter;
  const gone = resumesGone(last, new Set(entries.map((e) => e.id)));
  const active = gone ? null : deepest.activeEntryId;
  const { turnStart: _now, ...rest } = encounter;
  return { ...rest, round: deepest.round, activeEntryId: active, entries, ...(active !== null && deepest.turnStart ? { turnStart: deepest.turnStart } : {}) };
}

/** The row with each named field as `was` held it, absent where it was absent. */
function withFields(row: InitEntry, was: InitEntry, fields: readonly (TurnFlag | (typeof TURN_MARKS)[number])[]): InitEntry {
  const next: Record<string, unknown> = { ...row };
  for (const field of fields) {
    if (was[field] === undefined) delete next[field];
    else next[field] = was[field];
  }
  return next as InitEntry;
}

/** The whole effect lists a step saved, as Previous put them back before op version 21. */
function restoreEffectLists(tx: Tx, snapshot: EncounterSnapshot): void {
  for (const [id, effects] of Object.entries(snapshot.effects).sort(([a], [b]) => compareText(a, b))) {
    restoreEffects(tx, id, effects);
  }
}

/**
 * Takes back what one `next` changed in a creature's effects (op version
 * 21): an occurrence a turn-end save opened and a count its tick lowered,
 * each only while the effect still holds what that `next` wrote (a count,
 * only while its duration is the one the tick counted), and an
 * effect its tick ended, unless one of its id is there or the list is
 * full. An effect added, removed or edited during the turn stays as it is,
 * a save settled during it included: a passed save's effect stays ended and
 * a settled occurrence stays settled. A creature gone since gets nothing
 * back.
 *
 * An ended effect goes back right after the nearest effect that came before
 * it in the list `before` the `next` and is still there, so an effect the
 * DM added during the turn keeps its place after it, as it would have had
 * the turn never come.
 */
function undoEffects(tx: Tx, change: EffectChange, before: readonly Effect[], known: ReadonlyMap<string, InitEntry>): void {
  const list = effectsOf(tx.state, change.holderId);
  if (!list) return;
  let next = list.map((effect) => {
    let out = effect;
    const asked = change.asked?.find((a) => a.id === effect.id);
    if (asked && stableStringify(out.due ?? null) === stableStringify(asked.to)) {
      const { due: _opened, ...rest } = out;
      out = asked.from ? { ...rest, due: asked.from } : rest;
    }
    const counted = change.counted?.find((c) => c.id === effect.id);
    const saved = before.find((e) => e.id === effect.id)?.duration;
    if (counted && out.duration && saved && out.duration.remaining === counted.to && sameDuration(tx.state, saved, out.duration, known)) {
      out = { ...out, duration: { ...out.duration, remaining: counted.from } };
    }
    return out;
  });
  // A time span the clock has since moved past stays ended, with no second line (docs/design/design-v1-calendar-c2c3.md 4.3).
  const clock = tx.state.clock;
  const now = clock && timedEnds(tx.env.opVersion) ? clockNow(clock, tx.state.encounter) : undefined;
  // From op version 61 an ended condition comes back only while its class has room, and normalized as every writer
  // stores it, so a hidden or edited automatic Unconscious comes back as the ordinary condition it became.
  const byClass = playerLimitsOps(tx.env.opVersion);
  const holder = ownEntry(tx.state.characters, change.holderId) ? keys.character(change.holderId) : keys.token(change.holderId);
  for (const { at, effect: ended } of [...(change.ended ?? [])].sort((a, b) => a.at - b.at)) {
    if ((!byClass && next.length >= MAX_EFFECTS) || next.some((e) => e.id === ended.id)) continue;
    // The step's own copy, which every rewrite of the history keeps counting a row of the step (companions.ts stepWithout, the import).
    const effect = before.find((e) => e.id === ended.id) ?? ended;
    if (clock && now !== undefined && endsDue(effect, clock, now)) continue;
    const was = before.findIndex((e) => e.id === effect.id);
    let place = was < 0 ? Math.min(at, next.length) : 0;
    for (let j = was - 1; j >= 0; j--) {
      const k = next.findIndex((e) => e.id === before[j]!.id);
      if (k >= 0) {
        place = k + 1;
        break;
      }
    }
    const back = countingRowInFight(tx.state, effect, known);
    if (!byClass) {
      next = [...next.slice(0, place), back, ...next.slice(place)];
      continue;
    }
    const fit = effectsFitAt(holder, next, place, back);
    if (fit.ok) next = fit.effects;
  }
  if (stableStringify(next) !== stableStringify(list)) restoreEffects(tx, change.holderId, next);
}

/**
 * Whether a duration is still the one a tick counted (`saved`, the step's
 * copy): the same boundary, counting the same creature. A removal, an add,
 * a companion's conversion and an import move a duration between a row of
 * its creature and the creature itself, and it stays the same. Rows that
 * have left the fight are read from the steps walked (`known`).
 */
function sameDuration(state: RoomState, saved: StoredDuration, now: StoredDuration, known: ReadonlyMap<string, InitEntry>): boolean {
  if (saved.boundary !== now.boundary) return false;
  const theirs = creatureAnchors(state, now.anchor, known);
  return creatureAnchors(state, saved.anchor, known).some((a) => theirs.some((b) => sameAnchor(a, b)));
}

/** The anchor with every other anchor that names its creature (anchorsForEntry). */
function creatureAnchors(state: RoomState, anchor: DurationAnchor, known: ReadonlyMap<string, InitEntry>): DurationAnchor[] {
  if (!("entryId" in anchor)) return [anchor, ...anchorsForEntry(state, anchor)];
  const row = state.encounter?.entries.find((e) => e.id === anchor.entryId) ?? known.get(anchor.entryId);
  return row ? [anchor, ...anchorsForEntry(state, row)] : [anchor];
}

/**
 * An ended effect put back, counting a row that is in the fight (design
 * 9.5) when its creature has one: one counting a row that has left pauses
 * on that row's creature, as a removal pauses it, and one paused on a
 * creature binds to that creature's first row in the fight, by the rule an
 * add binds by (bindDurations). A row neither the fight nor a step walked
 * holds is named only by an effect a step's copy lacks, which a hand-made
 * file alone can give, so that effect stays as saved.
 */
function countingRowInFight(state: RoomState, effect: Effect, known: ReadonlyMap<string, InitEntry>): Effect {
  const d = effect.duration;
  if (!d) return effect;
  const rows = state.encounter?.entries ?? [];
  let paused = d.anchor;
  if ("entryId" in paused) {
    const entryId = paused.entryId;
    if (rows.some((e) => e.id === entryId)) return effect;
    const row = known.get(entryId);
    if (!row) return effect;
    paused = pausedAnchorForEntry(row);
  }
  const creature = paused;
  const to = sortEntries(rows).find((e) => anchorsForEntry(state, e).some((a) => sameAnchor(a, creature)));
  const anchor = to ? { entryId: to.id } : creature;
  return sameAnchor(anchor, d.anchor) ? effect : { ...effect, duration: { ...d, anchor } };
}

/** What one step changed outside the encounter and the effects: the pips it refilled, the records, the reveals and the companion Reactions. */
function undoStep(tx: Tx, snapshot: EncounterSnapshot): void {
  if (snapshot.legendary) restoreLegendary(tx, snapshot.legendary, snapshot.turnUses);
  if (snapshot.turnUses) restoreTurnUses(tx, snapshot.turnUses);
  for (const revealed of snapshot.revealed) {
    const token = ownEntry(tx.state.tokens, revealed.tokenId);
    if (!token) continue;
    tx.write(keys.token(token.id), { ...token, visibility: revealed.visibility, fogExemptAuto: revealed.fogExemptAuto });
  }
  // A companion converted, detached or deleted since gets nothing back.
  for (const tokenId of snapshot.companionReactions ?? []) {
    const token = ownEntry(tx.state.tokens, tokenId);
    if (token?.companion?.turn !== "shared" || token.companion.reactionUsed) continue;
    tx.write(keys.token(token.id), { ...token, companion: { ...token.companion, reactionUsed: true } });
  }
}

/**
 * Puts back the legendary actions a creature had used, if it still has legendary actions to count. From op version 20
 * a Next saves the landing creature's turn with its block link (uses.ts startTurnUses), so a creature relinked or
 * converted since gets no pips back, as its marks do not (docs/design/design-v1-combat-controls.md 3.3). A step saved before
 * holds no turns, and its pips go back as they always did.
 */
function restoreLegendary(tx: Tx, saved: NonNullable<EncounterSnapshot["legendary"]>, turns: readonly TurnUses[] | undefined): void {
  const turn = turns?.find((t) => t.holderId === saved.holderId);
  const resolved = turns
    ? turn && savedHolder(tx, turn)
    : ownEntry(tx.state.characters, saved.holderId)
      ? tx.tryResolveActor({ characterId: saved.holderId })
      : tx.tryResolveActor({ tokenId: saved.holderId });
  const legendary = resolved?.actor.legendary;
  if (!resolved || !legendary) return;
  // In lair may have lowered the count since (docs/design/design-v1-combat-controls.md 2.4). Older ops put the pips back as they were.
  const actionsUsed = combatUses(tx.env.opVersion) ? Math.min(saved.actionsUsed, legendary.actionsMax) : saved.actionsUsed;
  if (legendary.actionsUsed === actionsUsed) return;
  tx.putActor(resolved, { ...resolved.actor, legendary: { ...legendary, actionsUsed } });
}

function restoreEffects(tx: Tx, id: string, effects: Effect[]): void {
  const character = ownEntry(tx.state.characters, id);
  if (character) {
    tx.write(keys.character(id), { ...character, actor: { ...character.actor, effects } });
    return;
  }
  const token = ownEntry(tx.state.tokens, id);
  if (token && "inline" in token.actor) {
    tx.write(keys.token(id), { ...token, actor: { inline: { ...token.actor.inline, effects } } });
  }
}
