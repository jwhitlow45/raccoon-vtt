import { EDIT_GONE, EDIT_TOO_MANY, EDIT_TOO_OLD, EDITS_MAX, editsOf, inEditWindow, messageToEdit, newestWords } from "../chatEdits.ts";
import { keys, parseKey, readEntity, revOf, type EntityKey, type ParsedKey } from "../keys.ts";
import { meetsNumbers, oldSrdIdGuards, playerLimitsOps, walksEndWithTurn, withOldSrdIds } from "../migrate.ts";
import { CHANGED_SINCE, MOVE_PLAYERS_FIRST_BACK } from "../permissions.ts";
import type { AreaTemplate, BuildChunk, Character, CompanionBlock, Encounter, FogDraft, Handout, HandoutDoc, Pin, RoomState, Scene, Token, Trap } from "../model.ts";
import type { OpOf, RestoreEntry } from "../protocol.ts";
import { LIMITS } from "../limits.ts";
import { allKeys, gridOfToken, stableStringify } from "../project.ts";
import { holderOf, linkHolds } from "../rules/attach.ts";
import { normalEffects } from "../rules/effects.ts";
import { autoWallsOf } from "../rules/autoWalls.ts";
import { restoreRefusal, restoredHolds, sceneHolds } from "../rules/grid.ts";
import { turnUnderWay } from "../rules/path.ts";
import { ON_ITS_TURN_NOW, actsOnCharacterTurn, rowsForSharedCompanions, syncOwners } from "./companions.ts";
import { rowLeadsMounts } from "./encounter.ts";
import { writeHpUndoLine } from "./hpUndo.ts";
import { forgetExplored } from "./map.ts";
import { gone, guardHash, invalid, Refuse, type Tx } from "./tx.ts";
import { keepNumbering } from "./numbering.ts";
import { prepareSaveOutcomeRestore, pruneSaveOutcomes, writeSaveOutcome } from "./saveOutcomes.ts";
import { playingAsRefusal, playingOf } from "./sound.ts";
import { ownEntry } from "../records.ts";
import { startFloor } from "../rules/floors.ts";
import type { Playing, Playlist, Sound, SoundId, SoundUse } from "../sound.ts";

export function logChat(tx: Tx, op: OpOf<"log.chat">): void {
  tx.addLog({ kind: "chat", from: tx.actor.memberId, text: op.text });
}

export function logWhisper(tx: Tx, op: OpOf<"log.whisper">): void {
  for (const id of op.to) if (!ownEntry(tx.state.members, id)) throw gone("member");
  tx.addLog({ kind: "whisper", from: tx.actor.memberId, to: op.to, text: op.text });
}

/**
 * New words for the actor's own message, as a line of their own
 * (shared/chatEdits.ts). The newest words saved again write nothing and are
 * taken before the limits are read, so a second device's same fix, or a
 * Save sent again after a lost answer, never fails.
 *
 * The line's kind, sender and recipients are the stored message's, never
 * the op's and never worked out again: a member who left is still named and
 * reads nothing, and a DM who joined since is not added.
 */
export function logRevise(tx: Tx, op: OpOf<"log.revise">): void {
  const { log } = tx.state;
  const message = messageToEdit(tx.state, tx.actor, op);
  if (!message) throw new Refuse("gone", EDIT_GONE);
  if (op.text === newestWords(log, message)) return;
  if (!inEditWindow(message.at, Date.parse(tx.env.at))) throw invalid(EDIT_TOO_OLD);
  if (editsOf(log, message).length >= EDITS_MAX) throw invalid(EDIT_TOO_MANY);
  tx.addLog({ kind: message.kind, from: message.from, ...(message.to ? { to: message.to } : {}), text: op.text, revises: message.id });
}

/**
 * Showing a handout again updates it in place, so a re-show is one upsert
 * and one log line. A handout of pages names its first page as `assetId`
 * too, written here so the two never drift, and a re-show as one image
 * drops the pages it had (docs/design/design-v1-pdf-handouts.md 3.3).
 */
export function handoutShow(tx: Tx, op: OpOf<"handout.show">): void {
  const input = op.handout;
  const existing = ownEntry(tx.state.handouts, input.id);
  const first = "pages" in input ? input.pages[0]?.assetId : input.assetId;
  if (first === undefined) throw invalid("a handout has at least one page");
  const handout: Handout = {
    id: input.id,
    rev: existing?.rev ?? 0,
    assetId: first,
    ...("pages" in input ? { pages: input.pages } : {}),
    title: input.title,
    to: input.to,
    shownAt: tx.env.at,
  };
  tx.write(keys.handout(handout.id), handout);
  tx.addEvent({ type: "handout", handoutId: handout.id });
}

export function handoutClose(tx: Tx, op: OpOf<"handout.close">): void {
  if (!ownEntry(tx.state.handouts, op.handoutId)) throw gone("handout");
  tx.remove(keys.handout(op.handoutId));
}

/**
 * Saves a PDF as a document of pages in the DM's library, under the id the
 * upload chose before it began (docs/design/design-v1-pdf-handouts.md 3.3). An id in
 * use is refused, so a create sent again after a lost answer never makes a
 * second document. Documents log nothing, as saved encounters do.
 */
export function handoutDocCreate(tx: Tx, op: OpOf<"handoutDoc.create">): void {
  if (ownEntry(tx.state.handoutDocs, op.doc.id)) throw invalid("that handout is already saved");
  const doc: HandoutDoc = { id: op.doc.id, rev: 0, title: op.doc.title, pages: op.doc.pages, createdAt: tx.env.at };
  tx.write(keys.handoutDoc(doc.id), doc);
}

/** Deletes a document. Its images stay until the DM's device deletes them through the library (section 3.5). */
export function handoutDocDelete(tx: Tx, op: OpOf<"handoutDoc.delete">): void {
  if (!ownEntry(tx.state.handoutDocs, op.docId)) throw gone("handout");
  tx.remove(keys.handoutDoc(op.docId));
}

/** The guard refusal, worded in permissions.ts, where a player's restore of a drawing they do not see answers it too. */
export { CHANGED_SINCE };

/** A restored creature's own conditions, normalized (rules/effects.ts normalEffects): the same object when nothing changes. */
function withNormalEffects(key: string, value: Token | Character): Token | Character {
  if ("sceneId" in value) {
    if (!("inline" in value.actor)) return value;
    const effects = normalEffects(key, value.actor.inline.effects);
    return sameIds(effects, value.actor.inline.effects) ? value : { ...value, actor: { inline: { ...value.actor.inline, effects } } };
  }
  const effects = normalEffects(key, value.actor.effects);
  return sameIds(effects, value.actor.effects) ? value : { ...value, actor: { ...value.actor, effects } };
}

function sameIds(a: readonly { id: string }[], b: readonly { id: string }[]): boolean {
  return a.length === b.length && a.every((e, i) => e.id === b[i]!.id);
}

/**
 * An absolute restore (design 7.7). Every entry's guard is checked before
 * anything is written, so a restore applies entirely or not at all. A
 * mismatch means someone changed the entity since, and the undo entry is
 * dropped rather than applied on top of their work.
 *
 * New entries are guarded by value (Tx.inverse). A rev guard is still
 * honored, because stored restores from before value guards replay with
 * the rev they were made with. A restore stored before the dragon turtle's
 * SRD id was renamed hashed its values with the old id, so its guard also
 * matches the entity spelled that way (shared/migrate.ts, op step 9 to 10).
 */
export function restore(tx: Tx, op: OpOf<"sys.restore">): void {
  const tracked = prepareSaveOutcomeRestore(tx, op);
  const removed: ParsedKey[] = [];
  const before = new Map<EntityKey, unknown>();
  for (const entry of op.entries) {
    const parsed = parseKey(entry.key);
    if (!parsed) throw invalid(`unknown entity key ${entry.key}`);
    if (parsed.kind === "saveOutcome") throw invalid("save outcomes are never restored through entity entries");
    // A group id is never used twice in the room, so its count only goes up (shared/numbering.ts).
    if (parsed.kind === "numbering") throw invalid("the creature number count is never restored");
    if (parsed.kind === "log" || parsed.kind === "trapLog" || parsed.kind === "trapSeen") throw invalid("log entries are never restored");
    const current = tx.read(entry.key);
    before.set(entry.key, current);
    const matches = guardMatches(entry, current, tx.env.opVersion) || (oldSrdIdGuards(tx.env.opVersion) && guardMatches(entry, withOldSrdIds(entry.key, current), tx.env.opVersion));
    if (!matches) throw invalid(CHANGED_SINCE);
    if (entry.key === keys.meta && (entry.value === null || entry.value === undefined)) throw invalid("the room meta cannot be removed");
    if (current !== null && (entry.value === null || entry.value === undefined)) removed.push(parsed);
  }
  // Restored chunks move walls, so their scenes' walls versions move on.
  const wallsMoved = new Set<string>();
  for (const entry of op.entries) {
    const parsed = parseKey(entry.key);
    if (parsed?.kind === "chunk") wallsMoved.add(parsed.sceneId);
  }
  const scenesWritten = new Set<string>();
  // Whether a restored creature's stored mark fits is read on the scenes as the restore leaves them (keepNumbering).
  // Ops stored before op version 60 wrote numbers as stored, and replay so.
  const marksFit = meetsNumbers(tx.env.opVersion) ? scenesAfter(tx.state, op.entries) : null;
  for (const entry of op.entries) {
    let value = entry.value === undefined ? null : entry.value;
    const parsed = parseKey(entry.key);
    if (parsed?.kind === "scene" && value !== null) {
      const current = ownEntry(tx.state.scenes, parsed.id);
      value = keepRegister(keepThumb(forwardWalls(value as Scene, current, wallsMoved.has(parsed.id)), current), current);
      scenesWritten.add(parsed.id);
    }
    if (marksFit && parsed?.kind === "token" && value !== null) value = keepNumbering(marksFit, value as Token, ownEntry(tx.state.tokens, parsed.id));
    // A restore stores conditions as every writer does (rules/effects.ts), so none puts back a hidden or edited automatic
    // Unconscious. From op version 61, and ops stored before replay as stored.
    if (value !== null && (parsed?.kind === "token" || parsed?.kind === "character") && playerLimitsOps(tx.env.opVersion)) value = withNormalEffects(entry.key, value as Token | Character);
    tx.write(entry.key, value);
  }
  // A walk lives only on its turn, so one a restore brings back from a turn since ended stays off (D-261120-100). From op
  // version 65, and ops stored before replay as stored.
  if (walksEndWithTurn(tx.env.opVersion)) keepTurnWalks(tx, op.entries, before);
  // A scene a restore takes away takes the party's explored layer with it, as bookkeeping (docs/design/design-v1-maps-vision.md
  // 4.3.3): it is no one's work, so it never counts as work that depends on the scene.
  for (const p of removed) if (p.kind === "scene" && !ownEntry(tx.state.scenes, p.id)) forgetExplored(tx, p.id);
  shapesHold(tx, op, before);
  // Only a restore the server marked checks references. An older build
  // accepted restores that strand work, and refusing one of those on replay
  // would stop the room's load and leave it read-only.
  if (op.deps) checkReferences(tx, op.entries, before, removed);
  companionsAfterRestore(tx, op.entries);
  if (op.rides) ridesBack(tx, op.rides);
  if (op.ops) tx.markUndone(op.ops, op.from === "undo", op.undid);
  if (op.undid !== undefined) writeHpUndoLine(tx, op.undid);
  for (const sceneId of [...wallsMoved].sort()) {
    if (!scenesWritten.has(sceneId) && ownEntry(tx.state.scenes, sceneId)) tx.bumpWalls(sceneId);
  }
  if (tracked) writeSaveOutcome(tx, op.saveOutcome!.id, tracked);
  else pruneSaveOutcomes(tx);
}

/**
 * Takes off each walk a restore brings back that is not of the turn under
 * way as the restore leaves the fight: a player's undo of a move made on a
 * turn since ended puts back the walk before the move, and a DM's undo of a
 * creature's delete its whole value. An undo of the turn's end puts back
 * the fight with the walks, and keeps them. A walk the creature holds
 * already, which a room kept from before op version 65 may, stays as it
 * is, so an undo writes nothing of a creature's but what it puts back. A
 * walk of the turn under way is the op's last step to judge (attach.ts
 * strayTurnWalks): it stays only on the turn's creature or a mount that
 * shares the turn in the room the restore leaves, so the undo of a mount's
 * move after it left the turn brings back no walk (D-261121-127).
 */
function keepTurnWalks(tx: Tx, entries: readonly RestoreEntry[], before: ReadonlyMap<EntityKey, unknown>): void {
  const seq = turnUnderWay(tx.state.encounter)?.seq;
  for (const entry of entries) {
    if (parseKey(entry.key)?.kind !== "token") continue;
    const token = readEntity(tx.state, entry.key) as Token | null;
    if (token?.path === undefined || token.path.turn === seq) continue;
    const held = (before.get(entry.key) as Token | null | undefined)?.path;
    if (held !== undefined && stableStringify(held) === stableStringify(token.path)) continue;
    const { path: _path, ...rest } = token;
    tx.write(entry.key, rest);
  }
}

/**
 * The shape's invariant on a restore (docs/design/design-v1-hex-grids.md HX-D14),
 * refused in the switch's words. Each value written onto a scene passes
 * the stamp check, which runs only when the value holds grid-keyed
 * content, and the phase check, which keeps from a hex scene what its
 * phase leaves out (restoredHolds). A restore that changes a scene's
 * shape, or brings a scene back, must leave that scene as a switch would:
 * nothing on it of another shape, nothing the phase leaves out. So neither
 * two DMs nor a long history brings square data onto hexes, hex data onto
 * squares, or a later phase's things into an earlier one. Stored restores
 * from before hex grids meet only square scenes, whose unstamped data
 * passes both, so they replay as they applied.
 */
function shapesHold(tx: Tx, op: OpOf<"sys.restore">, before: ReadonlyMap<EntityKey, unknown>): void {
  const reshaped = new Set<string>();
  for (const entry of op.entries) {
    const parsed = parseKey(entry.key);
    if (!parsed || entry.value === null || entry.value === undefined) continue;
    const value = tx.read(entry.key);
    if (parsed.kind === "scene") {
      const was = before.get(entry.key) as Scene | null | undefined;
      if (!was || was.gridShape !== (value as Scene).gridShape) reshaped.add(parsed.id);
      continue;
    }
    const placed = placedOn(parsed, value);
    if (!placed) continue;
    const scene = ownEntry(tx.state.scenes, placed.sceneId);
    if (!scene) continue;
    const found = restoredHolds(tx.state, placed.kind, placed.value, scene);
    if (found) throw invalid(restoreRefusal(op.from, found, scene));
  }
  for (const sceneId of [...reshaped].sort()) {
    const scene = ownEntry(tx.state.scenes, sceneId);
    const found = scene ? sceneHolds(tx.state, scene) : null;
    if (found && scene) throw invalid(restoreRefusal(op.from, found, scene));
  }
}

/** A restored value the shape's checks read, with the scene it stands on. */
function placedOn(
  parsed: ParsedKey,
  value: unknown,
): { kind: "chunk"; value: BuildChunk; sceneId: string } | { kind: "fogDraft"; value: FogDraft; sceneId: string } | { kind: "trap"; value: Trap; sceneId: string } | { kind: "token"; value: Token; sceneId: string } | null {
  switch (parsed.kind) {
    case "chunk":
      return { kind: "chunk", value: value as BuildChunk, sceneId: parsed.sceneId };
    case "fogDraft":
      return { kind: "fogDraft", value: value as FogDraft, sceneId: parsed.sceneId };
    case "trap":
      return { kind: "trap", value: value as Trap, sceneId: (value as Trap).sceneId };
    case "token":
      return { kind: "token", value: value as Token, sceneId: (value as Token).sceneId };
    default:
      return null;
  }
}

/**
 * A restore writes saved values, so it could bring back a row for a
 * companion that now acts on its character's turn, or owners a companion's
 * character no longer has (docs/design/design-v1-combat-flow.md 3.6.4 and 3.6.8).
 * The row is refused: the undo of the companion's own change puts its row
 * back with its turn, which passes. The owners are reconciled rather than
 * refused, so an undo is never blocked by a companion: each companion of a
 * character the restore wrote, or of a companion token it wrote, takes
 * its character's owners. Stored restores from before companions find
 * none, so they replay as they applied.
 */
function companionsAfterRestore(tx: Tx, entries: RestoreEntry[]): void {
  const s = tx.state;
  // A restore that writes the fight, its history, or a companion that now acts on its character's turn is checked
  // against both: a token-only undo of a turn change can bring back a `shared` companion while another DM added its row.
  const touches = entries.some((e) => {
    if (e.key === keys.encounter || e.key === keys.encounterHistory) return true;
    const parsed = parseKey(e.key);
    return parsed?.kind === "token" && actsOnCharacterTurn(ownEntry(s.tokens, parsed.id));
  });
  if (touches && (rowsForSharedCompanions(s, s.encounter) || s.encounterHistory.some((step) => rowsForSharedCompanions(s, step.encounter)))) {
    throw invalid(ON_ITS_TURN_NOW);
  }
  const characters = new Set<string>();
  for (const entry of entries) {
    const parsed = parseKey(entry.key);
    if (parsed?.kind === "character") characters.add(parsed.id);
    if (parsed?.kind === "token") {
      const of = ownEntry(s.tokens, parsed.id)?.companion?.of;
      if (of !== undefined) characters.add(of);
    }
  }
  syncOwners(tx, [...characters].sort());
}

/**
 * A player's undo of a Get off, or redo of a mounting, puts the mount back
 * on the turn's list (docs/design/design-v1-attach.md 8.3): only for the turn the
 * step was made on, the same seq, and only while the restored ride is the
 * one it names, a mount the turn's creature rides by controlled rides that
 * hold, up the whole chain as the turn's start lists them, on an acting row
 * every player sees (rowLeadsMounts). It never adds a mount the turn did
 * not have and never touches `markRound`.
 */
function ridesBack(tx: Tx, rides: NonNullable<OpOf<"sys.restore">["rides"]>): void {
  for (const ride of rides) {
    const encounter = tx.state.encounter;
    const turn = turnUnderWay(encounter);
    if (!encounter || !turn || turn.seq !== ride.seq || turn.tokenId !== ride.rider) continue;
    if (!rowLeadsMounts(tx, encounter, encounter.entries.find((e) => e.id === turn.entryId))) continue;
    const mount = ownEntry(tx.state.tokens, ride.mount);
    if (!mount || !ridesUpTo(tx.state, ride.rider, mount.id)) continue;
    const mounts = turn.mounts ?? [];
    if (mounts.includes(mount.id) || mounts.length >= LIMITS.turnMounts) continue;
    tx.write(keys.encounter, { ...encounter, turnStart: { ...encounter.turnStart!, mounts: [...mounts, mount.id] } });
  }
}

/** Whether `mountId` is up `riderId`'s chain of controlled rides, each of which holds (7.1). */
function ridesUpTo(state: RoomState, riderId: string, mountId: string): boolean {
  const seen = new Set<string>();
  for (let rider = ownEntry(state.tokens, riderId); rider && !seen.has(rider.id); ) {
    seen.add(rider.id);
    const link = rider.attached;
    const holder = link?.kind === "ride" && link.steer === true ? (holderOf(state.tokens, rider) as Token | undefined) : undefined;
    if (!holder || !linkHolds(gridOfToken(state, rider), state.meta.settings, "ride", rider, holder)) return false;
    if (holder.id === mountId) return true;
    rider = holder;
  }
  return false;
}

/** The refusal when a restore would take away a scene, character or token that other work still uses. */
export const DEPENDED_ON = "other work depends on it";
/** The refusal when a restore would put back something whose scene, character or token was deleted since. */
export const PARENT_GONE = "what it belongs to was deleted since";

/** The current entities behind a reference refusal, for value-based attribution without applying any restore. */
export function restoreReferenceConflicts(state: RoomState, entries: readonly RestoreEntry[]): EntityKey[] {
  const restored = new Map(entries.map((entry) => [entry.key, entry.value ?? null]));
  const after = (key: string) => restored.has(key) ? restored.get(key) : readEntity(state, key);
  const removed = new Set(entries.filter((entry) => entry.value == null && readEntity(state, entry.key) !== null).map((entry) => entry.key));
  const conflicts = new Set<string>();
  for (const entry of entries) {
    const parsed = parseKey(entry.key);
    if (!parsed) continue;
    const held = new Set(referencesOf(parsed, readEntity(state, entry.key)));
    for (const ref of referencesOf(parsed, entry.value ?? null)) if (!held.has(ref) && after(ref) == null) conflicts.add(ref);
  }
  if (removed.size > 0) {
    for (const key of new Set([...allKeys(state), ...restored.keys()])) {
      const parsed = parseKey(key);
      if (parsed && referencesOf(parsed, after(key)).some((ref) => removed.has(ref))) conflicts.add(key);
    }
  }
  const holders = () => [...new Set([...allKeys(state), ...restored.keys()])].filter(namesSoundsInPlaces);
  const typed = mistypedSounds(entries, (key) => readEntity(state, key), after, holders);
  for (const key of [...typed.parents, ...typed.dependents]) conflicts.add(key);
  return [...conflicts];
}

/**
 * A restore never leaves anything pointing at a scene, a character or a
 * token that is gone (design 7.7). Guards compare only what the step itself
 * touched, so they miss work that merely refers to it: another DM painting
 * the scene this DM is undoing the creation of, placing a token of the
 * character being taken back, or rolling initiative for the token being
 * taken back. Removing it would strand that work, so the undo is refused
 * instead. The other way round, a token, an initiative row, an area or
 * anything on a scene put back after what it refers to was deleted would
 * be stranded the same way.
 *
 * Runs on the state after the restore's writes, so a step that takes a
 * scene back together with everything on it (undoing a scene delete's redo)
 * passes. Removing a scene or a token scans the room, which only an undo
 * ever asks for.
 *
 * A reference the entity already held before the restore is not checked
 * again. In a room with nothing stranded it still exists, or this restore
 * removes it and the scan refuses that. Only a room where a restore stored
 * by an older build stranded work holds one that is gone, and refusing every
 * later undo of that entity would not bring it back.
 *
 * Effect durations anchored to a token are not checked. Deleting a token
 * keeps them, paused (removeEntries and unbindDurations), so a restore that
 * takes a token away leaves them just as a delete would. A token that no
 * initiative row names has no running duration left to strand.
 *
 * A player's undo and redo of a move pass these checks too, since every
 * restore the server builds sets `deps`, and never trip them on a link
 * (docs/design/design-v1-attach.md 8.0 and 8.3). Such a restore writes only poses
 * and takes no token away, so the scans for work that depends on it never
 * run, and it puts a link back only to a holder that still exists
 * (server/rooms/undo.ts putBack) or keeps the one the token has now. So a
 * hidden holder, there or deleted since, never changes its answer.
 */
function checkReferences(tx: Tx, entries: RestoreEntry[], before: Map<EntityKey, unknown>, removed: ParsedKey[]): void {
  const s = tx.state;
  for (const entry of entries) {
    const parsed = parseKey(entry.key)!;
    const held = new Set(referencesOf(parsed, before.get(entry.key) ?? null));
    for (const ref of referencesOf(parsed, entry.value ?? null)) {
      if (!held.has(ref) && tx.read(ref) === null) throw invalid(PARENT_GONE);
    }
  }
  const scenes = new Set(removed.flatMap((p) => (p.kind === "scene" ? [p.id] : [])));
  const characters = new Set(removed.flatMap((p) => (p.kind === "character" ? [p.id] : [])));
  const tokens = new Set(removed.flatMap((p) => (p.kind === "token" ? [p.id] : [])));
  if (scenes.size > 0) {
    // The players' scene says what a delete of it says. Once they move, other work on the scene still refuses it below.
    const start = startFloor(s);
    if (start !== null && scenes.has(start)) throw invalid(MOVE_PLAYERS_FIRST_BACK);
    const named = (x: { sceneId: string }) => scenes.has(x.sceneId);
    if (
      Object.values(s.buildChunks).some(named) ||
      Object.values(s.labels).some(named) ||
      Object.values(s.tokens).some(named) ||
      Object.values(s.templates).some(named) ||
      Object.values(s.drawings).some(named) ||
      Object.values(s.fogTiles).some(named) ||
      Object.values(s.fogDrafts).some(named) ||
      Object.values(s.stamps).some(named) ||
      Object.values(s.lights).some(named) ||
      Object.values(s.pins).some(named) ||
      Object.values(s.traps ?? {}).some(named)
    ) {
      throw invalid(DEPENDED_ON);
    }
  }
  // A pin never names a page that is gone (docs/design/design-v1-dm-tools.md 3.8).
  const pages = new Set(removed.flatMap((p) => (p.kind === "journal" ? [p.id] : [])));
  if (pages.size > 0 && Object.values(s.pins).some((pin) => pin.pageId !== undefined && pages.has(pin.pageId))) throw invalid(DEPENDED_ON);
  if (characters.size > 0) {
    // A companion uses its character as a character token does (docs/design/design-v1-combat-flow.md 3.6.4), and so does a stat
    // block the character keeps (docs/design/design-v1-companion-stat-blocks.md 3.3).
    const tokenUses = Object.values(s.tokens).some((t) => ("ref" in t.actor && characters.has(t.actor.ref)) || (t.companion !== undefined && characters.has(t.companion.of)));
    const entryUses = s.encounter?.entries.some((e) => e.characterId !== undefined && characters.has(e.characterId)) ?? false;
    const blockUses = Object.values(s.companionBlocks).some((b) => characters.has(b.characterId));
    if (tokenUses || entryUses || blockUses) throw invalid(DEPENDED_ON);
  }
  if (tokens.size > 0) {
    const named = (id: string | undefined) => id !== undefined && tokens.has(id);
    const entryUses = s.encounter?.entries.some((e) => named(e.tokenId)) ?? false;
    const templateUses = Object.values(s.templates).some((t) => named(t.attachedTo) || named(t.casterId));
    // A token another one is attached to holds it (docs/design/design-v1-attach.md 8.3).
    const tokenUses = Object.values(s.tokens).some((t) => named(t.attached?.to));
    if (entryUses || templateUses || tokenUses) throw invalid(DEPENDED_ON);
  }
  soundReferencesHold(tx, entries, before, removed);
}

/**
 * A restore's sound references hold both ways (docs/design/design-v1-music.md
 * 6.6), on the state after its writes. A sound's use is part of what a
 * reference needs: a playlist plays music, and a scene's sound plays music
 * and background sounds, so naming a sound of another use is as broken as
 * naming one that is gone.
 *
 * A restore that gives a sound another use while the live run or a loop
 * plays it under its use now is refused in the panel's words, as the
 * sound's own update is (6.3), so the DM knows to stop it first. Effect
 * entries are history and never block. `playing` is only read here: no
 * Setup step writes it (D-261102-471), so no restore puts it back.
 */
function soundReferencesHold(tx: Tx, entries: RestoreEntry[], before: Map<EntityKey, unknown>, removed: ParsedKey[]): void {
  const s = tx.state;
  const playing = playingOf(s);
  for (const entry of entries) {
    const parsed = parseKey(entry.key);
    if (parsed?.kind !== "sound") continue;
    const was = before.get(entry.key) as Sound | null | undefined;
    const now = tx.read(entry.key) as Sound | null;
    if (!was || !now || was.use === now.use) continue;
    if (soundPlaces({ kind: "playing" }, playing).some((p) => p.soundId === parsed.id && p.use === was.use)) throw invalid(playingAsRefusal(was.name ?? "it", was.use));
  }
  const holders = () => [...Object.keys(s.playlists ?? {}).map(keys.playlist), ...Object.keys(s.scenes).map(keys.scene)];
  const typed = mistypedSounds(entries, (key) => before.get(key) ?? null, (key) => tx.read(key), holders);
  if (typed.parents.length > 0) throw invalid(PARENT_GONE);
  // A playlist is named by scenes' sounds, and a sound by playlists, scenes' sounds and the live run, never by a run's
  // label or an effect entry, which referencesOf leaves out.
  const gone = new Set(removed.flatMap((p) => (p.kind === "sound" ? [keys.sound(p.id)] : p.kind === "playlist" ? [keys.playlist(p.id)] : [])));
  if (gone.size > 0) {
    for (const key of [...holders(), keys.playing]) {
      if (referencesOf(parseKey(key)!, tx.read(key)).some((ref) => gone.has(ref))) throw invalid(DEPENDED_ON);
    }
  }
  if (typed.dependents.length > 0) throw invalid(DEPENDED_ON);
}

/** A sound named in a place, with the use the place takes. */
type SoundPlace = { soundId: SoundId; use: SoundUse };

/**
 * The sounds an entity names, each with the use its place takes: a
 * playlist's tracks and a scene's one track are music, a scene's loops
 * background, and the live run's tracks and loops the same. A fired
 * effect names none: it is history (6.3).
 */
function soundPlaces(parsed: ParsedKey, value: unknown): SoundPlace[] {
  if (value === null || typeof value !== "object") return [];
  const music = (soundId: SoundId): SoundPlace => ({ soundId, use: "music" });
  const loop = (soundId: SoundId): SoundPlace => ({ soundId, use: "loop" });
  switch (parsed.kind) {
    case "playlist":
      return ((value as Partial<Playlist>).sounds ?? []).map(music);
    case "scene": {
      const sound = (value as Partial<Scene>).sound;
      if (!sound) return [];
      return [...(sound.music?.soundId !== undefined ? [music(sound.music.soundId)] : []), ...sound.loops.map((l) => loop(l.soundId))];
    }
    case "playing": {
      const { music: run, loops } = value as Partial<Playing>;
      const tracks = run ? new Set([...(run.order ?? []), run.now.soundId, ...(run.next ? [run.next.soundId] : [])]) : [];
      return [...[...tracks].map(music), ...Object.values(loops ?? {}).map((l) => loop(l.soundId))];
    }
    default:
      return [];
  }
}

/** A playlist or a scene: the Setup places that must not name a sound under a use it no longer has. The live run is checked apart, in the panel's words. */
function namesSoundsInPlaces(key: EntityKey): boolean {
  const kind = parseKey(key)?.kind;
  return kind === "playlist" || kind === "scene";
}

/**
 * The typed half of the sound references on the state after a restore,
 * which `after` reads: `parents`, the sounds a restored entity names under
 * a use they do not have, and `dependents`, the playlists and scenes among
 * `holders` that name a sound the restore gives another use under one it
 * no longer has. So an undo of a use change that also puts back the
 * scenes it took the sound out of passes, and one that leaves them behind
 * is refused. A sound that is gone is presence's to refuse (referencesOf).
 */
function mistypedSounds(
  entries: readonly RestoreEntry[],
  before: (key: EntityKey) => unknown,
  after: (key: EntityKey) => unknown,
  holders: () => Iterable<EntityKey>,
): { parents: EntityKey[]; dependents: EntityKey[] } {
  const useAfter = (soundId: SoundId) => (after(keys.sound(soundId)) as Sound | null)?.use;
  const parents = new Set<EntityKey>();
  for (const entry of entries) {
    const parsed = parseKey(entry.key);
    if (!parsed || entry.value == null) continue;
    for (const place of soundPlaces(parsed, after(entry.key))) {
      const use = useAfter(place.soundId);
      if (use !== undefined && use !== place.use) parents.add(keys.sound(place.soundId));
    }
  }
  const changed = new Map<SoundId, SoundUse>();
  for (const entry of entries) {
    if (parseKey(entry.key)?.kind !== "sound") continue;
    const was = before(entry.key) as Sound | null;
    const now = after(entry.key) as Sound | null;
    if (was && now && was.use !== now.use) changed.set(now.id, now.use);
  }
  const dependents: EntityKey[] = [];
  if (changed.size > 0) {
    for (const key of holders()) {
      const misplaced = soundPlaces(parseKey(key)!, after(key)).some((p) => changed.has(p.soundId) && changed.get(p.soundId) !== p.use);
      if (misplaced) dependents.push(key);
    }
  }
  return { parents: [...parents], dependents };
}

/**
 * The entity keys of the scenes, characters, tokens, journal pages, sounds
 * and playlists an entity refers to, a companion block's character among
 * them. The scans in checkReferences look for the same references, so the
 * two change together.
 */
function referencesOf(parsed: ParsedKey, value: unknown): EntityKey[] {
  if (value === null || typeof value !== "object") return [];
  const refs: EntityKey[] = [];
  const sceneId = sceneIdOf(parsed, value as Record<string, unknown>);
  if (sceneId !== undefined) refs.push(keys.scene(sceneId));
  if (parsed.kind === "token") {
    const { actor: ref, companion, attached } = value as Partial<Token>;
    if (ref && "ref" in ref) refs.push(keys.character(ref.ref));
    if (companion) refs.push(keys.character(companion.of));
    if (attached) refs.push(keys.token(attached.to));
  }
  if (parsed.kind === "pin") {
    const { pageId } = value as Partial<Pin>;
    if (pageId !== undefined) refs.push(keys.journal(pageId));
  }
  // A token's `blockId` is no reference: a link to a deleted block stays, and reads as deleted (section 3.2, rule 4).
  if (parsed.kind === "companionBlock") {
    const { characterId } = value as Partial<CompanionBlock>;
    if (characterId !== undefined) refs.push(keys.character(characterId));
  }
  if (parsed.kind === "template") {
    const { attachedTo, casterId } = value as Partial<AreaTemplate>;
    if (attachedTo !== undefined) refs.push(keys.token(attachedTo));
    if (casterId !== undefined) refs.push(keys.token(casterId));
  }
  if (parsed.kind === "encounter") {
    for (const row of (value as Partial<Encounter>).entries ?? []) {
      if (row.characterId !== undefined) refs.push(keys.character(row.characterId));
      if (row.tokenId !== undefined) refs.push(keys.token(row.tokenId));
    }
  }
  // A playlist names its tracks, a scene's sound its playlist and sounds, and the live run its tracks and loops
  // (docs/design/design-v1-music.md 6.6). soundReferencesHold checks the use each place takes.
  if (parsed.kind === "scene") {
    const playlistId = (value as Partial<Scene>).sound?.music?.playlistId;
    if (playlistId !== undefined) refs.push(keys.playlist(playlistId));
  }
  for (const place of soundPlaces(parsed, value)) refs.push(keys.sound(place.soundId));
  return refs;
}

/** The scene an entity belongs to, from its key or its value, for those that belong to one. */
function sceneIdOf(parsed: ParsedKey, value: Record<string, unknown>): string | undefined {
  switch (parsed.kind) {
    case "chunk":
    case "fog":
    case "fogDraft":
      return parsed.sceneId;
    case "label":
    case "token":
    case "template":
    case "drawing":
    case "stamp":
    case "light":
    case "pin":
    case "trap":
      return typeof value.sceneId === "string" ? value.sceneId : undefined;
    case "meta": {
      const id = value.playerSceneId;
      return typeof id === "string" ? id : undefined;
    }
    default:
      return undefined;
  }
}

/**
 * Whether an entity's current value (null when absent) is what a restore
 * entry's guard expects. An entry with no guard at all, a stored restore
 * from before guards, always matches. `opVersion` is the restore's, whose
 * guards were hashed by that version's rule (guardHash).
 */
export function guardMatches(entry: RestoreEntry, current: unknown, opVersion?: number): boolean {
  if (entry.expectRev === null) return current === null;
  if (entry.expectRev !== undefined) return revOf(current) === entry.expectRev;
  if (entry.expectHash !== undefined) return guardHash(entry.key, current, opVersion) === entry.expectHash;
  return true;
}

/**
 * A restored scene never takes its walls version back (design 7.7): the
 * rules caches are keyed on it, and a version they saw before with other
 * walls would serve those. So it keeps the higher of the restored and the
 * current version, one more when the same restore moves walls, a change of
 * the scene's automatic walls included (docs/design/design-v1-maps-vision.md 2.1).
 * The scene is written once either way, so its rev moves exactly as it did
 * when stored restores were first applied.
 */
function forwardWalls(restored: Scene, current: Scene | undefined, wallsMoved: boolean): Scene {
  const was = typeof restored.wallsVersion === "number" ? restored.wallsVersion : 0;
  const moved = wallsMoved || (current !== undefined && autoWallsOf(current) !== autoWallsOf(restored));
  const version = Math.max(was, current?.wallsVersion ?? 0) + (moved ? 1 : 0);
  return version === restored.wallsVersion ? restored : { ...restored, wallsVersion: version };
}

/**
 * A restored scene keeps the creature numbers it has now
 * (shared/numbering.ts): a name's count never goes down, so no number is
 * given twice. A scene a restore brings back from nothing comes with the
 * numbers it was deleted with, beside its creatures.
 */
function keepRegister(restored: Scene, current: Scene | undefined): Scene {
  if (current === undefined || restored.numbers === current.numbers) return restored;
  const { numbers: _stored, ...rest } = restored;
  return current.numbers === undefined ? rest : { ...rest, numbers: current.numbers };
}

/** The room's scenes as a restore of `entries` leaves them, their numbers kept as keepRegister keeps them. */
function scenesAfter(state: RoomState, entries: readonly RestoreEntry[]): Pick<RoomState, "scenes"> {
  let scenes: Record<string, Scene> | undefined;
  for (const entry of entries) {
    const parsed = parseKey(entry.key);
    if (parsed?.kind !== "scene") continue;
    scenes ??= { ...state.scenes };
    const value = (entry.value ?? null) as Scene | null;
    if (value === null) delete scenes[parsed.id];
    else scenes[parsed.id] = keepRegister(value, ownEntry(state.scenes, parsed.id));
  }
  return { scenes: scenes ?? state.scenes };
}

/**
 * A restored scene keeps the thumbnail it has now (section 3.3): a
 * thumbnail is bookkeeping like the walls version, so an undo never puts
 * back a stale picture. A scene a restore brings back from nothing keeps
 * the one it had.
 */
function keepThumb(restored: Scene, current: Scene | undefined): Scene {
  if (current === undefined || restored.thumb === current.thumb) return restored;
  const { thumb: _stale, ...rest } = restored;
  return current.thumb === undefined ? rest : { ...rest, thumb: current.thumb };
}
