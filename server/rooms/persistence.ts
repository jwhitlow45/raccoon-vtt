import type pg from "pg";
import { LIMITS, serializedBytes } from "#shared/limits.ts";
import { dmNumbered, logsInIdOrder, newestLine, whisperParties } from "#shared/logRings.ts";
import { COUNT_OP_VERSION, COUNT_SNAPSHOT_VERSION, DM_CHARACTERS_OP_VERSION, MAP_DISCOVERY_OP_VERSION, NUMBERING_OP_VERSION, OP_VERSION, PLAYER_LIMITS_OP_VERSION, PLAYER_LIMITS_SNAPSHOT_VERSION, SNAPSHOT_VERSION, hpSources, mapDiscoveryUpgrade, migrateOp, migrateSnapshot, needsDmCharactersUpgrade, needsMapDiscoveryUpgrade, needsNumberingUpgrade, opMigrations, type MigrationStep } from "#shared/migrate.ts";
import { dmCharactersUpgrade } from "#shared/dmCharacters.ts";
import { keys } from "#shared/keys.ts";
import { ownEntry } from "#shared/records.ts";
import { ZERO_HP_UNCONSCIOUS_ID } from "#shared/rules/hp.ts";
import { bareAutomatic, convertedEffectId, normalEffects } from "#shared/rules/effects.ts";
import { numberingUpgrade } from "#shared/reducer/numbering.ts";
import { sourceNormalize } from "#shared/project.ts";
import type { Effect, LogEntry, RoomState, Scene, SoundFacts, VideoFacts, Viewer } from "#shared/model.ts";
import { checkedVideoFacts, opSchema, type Op, type OpType } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { saveOutcomeLedgerSchema } from "#shared/saveOutcomeContract.ts";
import { soundFactsOfRow, type AssetMedia } from "../assets/store.ts";
import { CommitOutcomeUnknown, type Queryable } from "../auth/tx.ts";
import { refusesContent } from "../dbErrors.ts";
import { counted } from "./counted.ts";
import { recordIds, type IdRow } from "./createIds.ts";

/**
 * Everything the room engine reads from or writes to Postgres (design
 * section 16): loading a room from its snapshot and op log, committing a
 * batch, writing snapshots, and the small reads around them.
 *
 * The functions take the pool as an argument rather than holding one, so a
 * test can pass a wrapper that fails at a chosen point to exercise the
 * commit failure paths of section 7.2.
 */
export type Pool = Pick<pg.Pool, "query" | "connect">;

/**
 * The row count the archive was once trimmed to after every snapshot. It
 * keeps every row now, so this is only what an older archive may show:
 * one that reached it may have lost its oldest rows to the trim.
 */
export const LEGACY_LOG_STORED = 10_000;

/**
 * Whether the archive may take more rows now: false while the shared volume
 * is under its free-space floor (server/assets/quota.ts hasFreeDisk). Asked
 * before each archive write. A refused write skips only the log rows: the
 * ops, receipts and snapshots around them commit as they always do, and the
 * lines stay in the room's live log while it holds them.
 */
export type ArchiveGuard = () => Promise<boolean>;

export const ARCHIVE_ALWAYS: ArchiveGuard = () => Promise.resolve(true);

/** The guard's answer, a failed check counting as no. */
export async function archiveAdmitted(guard: ArchiveGuard): Promise<boolean> {
  try {
    return await guard();
  } catch {
    return false;
  }
}

/**
 * `lastActiveAt` is the room's last commit in ms since 1970, which the
 * sound's members rule counts from at load (docs/design/design-v1-music.md
 * 6.4). Absent counts from the load.
 */
export type RoomInfo = { roomId: string; pinned: boolean; createdIp: string | null; readOnly: boolean; lastActiveAt?: number };

export async function roomInfo(pool: Pool, roomId: string): Promise<RoomInfo | null> {
  const { rows } = await pool.query<{ pinned: boolean; created_ip: string | null; read_only: boolean; last_active_at: Date | string | null }>(
    "select pinned, created_ip, read_only, last_active_at from rooms where id = $1",
    [roomId],
  );
  const row = rows[0];
  if (!row) return null;
  const active = row.last_active_at === null ? NaN : new Date(row.last_active_at).getTime();
  return { roomId, pinned: row.pinned, createdIp: row.created_ip, readOnly: row.read_only, ...(Number.isFinite(active) ? { lastActiveAt: active } : {}) };
}

export type LoadedRoom = {
  state: RoomState;
  seq: number;
  /** The room count (counted.ts) the room resumes from. */
  pub: number;
  /**
   * The newest number whose op the loaded state holds, where reads of the
   * log and receipts stop: `pub` after a whole replay, and below it after a
   * replay failure, since the count still takes every number the stored
   * rows hold (replayedThrough).
   */
  through: number;
  /** The seq of the snapshot row the load started from. */
  snapshotSeq: number;
  /** The schema version the snapshot row was stored at, before migration. */
  snapshotVersion: number;
  /** The snapshot row owes a measure of every memory layer against its cap (`caps_pending`, actor.ts load). */
  capsPending?: boolean;
  /** The load dropped or mended records of the stored room (withoutStrays), so the room's next commit stores it as loaded. */
  strays?: boolean;
  /** Replay stopped at an op that did not validate or apply. The room serves reads only. */
  replayFailed: boolean;
  /** How many ops were replayed on top of the snapshot. */
  replayed: number;
  /** Serialized UTF-8 size of the loaded state, so the size guard starts informed. */
  stateBytes: number;
};

/** How many stored rows a load reads at a time, and how long it applies them before it gives up the event loop. */
export const REPLAY_PAGE_ROWS = 500;
export const REPLAY_TURN_MS = 8;

/** A stored row. `pub` is null on rows from before COUNT_OP_VERSION, and absent where a test's stand-in leaves it out. */
type OpRow = { seq: string; at: Date; actor_member_id: string; actor_role: Viewer["role"]; op: unknown; op_version: number; pub?: string | number | null };

/**
 * The number a stored row's envelope took: its `pub` from COUNT_OP_VERSION,
 * its seq before. Null for a row of that version or later stored without
 * one, which replay refuses rather than number by its seq.
 */
function rowNumber(r: OpRow): number | null {
  if (r.op_version < COUNT_OP_VERSION) return Number(r.seq);
  return r.pub === null || r.pub === undefined ? null : Number(r.pub);
}

/**
 * Loads the snapshot, migrates it, then replays every later op through the
 * shared reducer with the envelope each row stored (design 16.2), a page of
 * rows at a time and in turns of the event loop. A replay that fails stops
 * where it is: the state so far is served read-only, so a bug never gets to
 * guess at a room's contents.
 *
 * Each stored op runs through its migrations before the protocol schema
 * checks it, so a rule that tightens later adapts older ops there (see
 * `opMigrations`) instead of stopping their rooms. `migrations` is only
 * for tests.
 *
 * A snapshot from before map discovery takes its upgrade step once, over
 * the state recovered from everything stored before it
 * (docs/design/design-v1-map-discovery.md 5.5, ASTRA-31): just before the first
 * op of op version 26, or after the last op when none is that new. Older
 * ops replay by their own rules first, so the scenes they made or moved
 * the players to are marked by the step alone (MD-R6-1).
 *
 * Each row replays with the number its envelope took (rowNumber) and
 * whether it moved the count (counted.ts), never one worked out again. The
 * room's count is `rooms.pub`, written in the transaction of every commit
 * since the count began, and a snapshot this build wrote, whose seq counts
 * the server's own ops too, never stands in for it. A room without one,
 * never committed by a build with the count, counts on from its snapshot's
 * seq. Either way the count takes every number the stored rows hold, those
 * past a replay failure included, and the seq of a snapshot an older build
 * wrote, whose lines and turns that seq numbered, so the next line never
 * takes an id one of them holds, even after an older build wrote to a room
 * it could still load (a room whose replay failed here, or whose snapshot
 * here could not be written yet). Reads stop at the numbers the state holds
 * (`through`).
 */
export async function loadRoom(
  pool: Pool,
  roomId: string,
  onReplayFailure?: (seq: number, reason: string) => void,
  migrations: MigrationStep[] = opMigrations,
  admitArchive: ArchiveGuard = ARCHIVE_ALWAYS,
): Promise<LoadedRoom | null> {
  const snap = await pool.query<{ seq: string; state: unknown; schema_version: number; caps_pending?: boolean; imported_seq: string | null; pub?: string | number | null }>(
    "select s.seq, s.state, s.schema_version, s.caps_pending, r.imported_seq, r.pub from room_snapshots s left join rooms r on r.id = s.room_id where s.room_id = $1",
    [roomId],
  );
  const row = snap.rows[0];
  if (!row) return null;
  const snapshotSeq = Number(row.seq);
  // The reducer finds a line by its id in each log, so a stored log out of order is put in order before any op meets it.
  // An older build may have removed members and kept their views of HP lines' sources, which go before any op meets the
  // room or a reserve is counted (sourceNormalize, D-261222-277), again after each stored op of a build before them, and
  // at the end.
  let state = sourceNormalize(logsInIdOrder(migrateSnapshot(row.state, row.schema_version)));
  if (state.saveOutcomes !== undefined) saveOutcomeLedgerSchema.parse(state.saveOutcomes);
  // An import's lines are those at or below the seq the room started at, and an import from before imports kept seqs
  // numbered them all at seq 0. One made before imports wrote them to the archive, or while the disk was short, has
  // none there, so its lines still in the log are written now, and Show older reaches them once the live log moves
  // past them. An import writes them all in its transaction, so one of them in the archive means they came. An archive
  // that once held LEGACY_LOG_STORED rows may have had some of them trimmed while the archive kept only that many, and
  // is left as it is. Either way they are not written, and they are not written while the disk is short of space either.
  const importedThrough = row.imported_seq === null ? 0 : Number(row.imported_seq);
  const imported = state.log.filter((e) => Number(e.id.slice(0, e.id.indexOf(":"))) <= importedThrough);
  if (imported.length > 0) {
    const { rows } = await pool.query<{ held: boolean }>(
      `select exists (select 1 from room_log where room_id = $1 and id = any($2::text[]))
           or exists (select 1 from room_log where room_id = $1 offset $3) as held`,
      [roomId, imported.map((e) => e.id), LEGACY_LOG_STORED - 1],
    );
    if (!rows[0]?.held && (await archiveAdmitted(admitArchive))) await archiveLines(pool, roomId, imported);
  }
  let seq = snapshotSeq;
  let replayFailed = false;
  let replayed = 0;
  let lastNumber: number | null = null;
  let upgrade = needsMapDiscoveryUpgrade(row.schema_version);
  // The numbering upgrade settles an older room's numbers once, at the same kind of point (shared/reducer/numbering.ts).
  let numbering = needsNumberingUpgrade(row.schema_version);
  // So does the automatic Unconscious upgrade (automaticUpgrade), after the stored ops that may name its old id, with
  // the asks whose caster is gone (withCasterAsks).
  let automatic = row.schema_version < PLAYER_LIMITS_SNAPSHOT_VERSION;
  // Last, the DM's characters upgrade, which counts the lines and reads the tokens those ops and upgrades leave.
  let characters = needsDmCharactersUpgrade(row.schema_version);
  // Rows come a page at a time by seq, and the replay gives up the event loop every REPLAY_TURN_MS of applying, inside
  // a page too, so a long tail never holds every other room's work for its whole length. After a replay failure the
  // pages are still read, for the numbers their rows hold.
  let first: OpRow | undefined;
  let newestNumber = 0;
  let after = snapshotSeq;
  let turnStarted = performance.now();
  for (;;) {
    const page = await pool.query<OpRow>(
      "select seq, at, actor_member_id, actor_role, op, op_version, pub from room_ops where room_id = $1 and seq > $2 order by seq limit $3",
      [roomId, after, REPLAY_PAGE_ROWS],
    );
    const rows = page.rows.filter((r) => Number(r.seq) > after);
    for (const r of rows) {
      const rowSeq = Number(r.seq);
      after = rowSeq;
      first ??= r;
      const number = rowNumber(r);
      newestNumber = Math.max(newestNumber, number ?? 0);
      if (replayFailed) continue;
      let reason: string | null = null;
      if (rowSeq !== seq + 1) {
        reason = `op ${rowSeq} does not follow ${seq}`;
      } else {
        const stored = storedOp(r, rowSeq, migrations);
        if (!stored.ok) {
          reason = stored.reason;
        } else if (number === null) {
          reason = `op ${rowSeq} has no number`;
        } else {
          if (upgrade && r.op_version >= MAP_DISCOVERY_OP_VERSION) {
            state = besideStrays(state, mapDiscoveryUpgrade);
            upgrade = false;
          }
          if (numbering && r.op_version >= NUMBERING_OP_VERSION) {
            state = besideStrays(state, numberingUpgrade);
            numbering = false;
          }
          if (automatic && r.op_version >= PLAYER_LIMITS_OP_VERSION) {
            state = besideStrays(state, (s) => withCasterAsks(automaticUpgrade(s)));
            automatic = false;
          }
          if (characters && r.op_version >= DM_CHARACTERS_OP_VERSION) {
            state = besideStrays(state, dmCharactersUpgrade);
            characters = false;
          }
          // The stored version goes in the envelope, so an older op keeps the rules it was applied under (shared/migrate.ts).
          const uncounted = !counted(stored.op.t, r.op_version);
          const result = applyOp(state, stored.op, { memberId: r.actor_member_id, role: r.actor_role }, { seq: number, at: r.at.toISOString(), opVersion: r.op_version, ...(uncounted ? { uncounted: true as const } : {}) });
          if (!result.ok) reason = `op ${rowSeq} (${stored.op.t}) was refused on replay: ${result.message}`;
          else {
            state = hpSources(r.op_version) ? result.state : sourceNormalize(result.state);
            seq = rowSeq;
            lastNumber = number;
            replayed++;
          }
        }
      }
      if (reason !== null) {
        replayFailed = true;
        onReplayFailure?.(rowSeq, reason);
      }
      if (performance.now() - turnStarted >= REPLAY_TURN_MS) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        turnStarted = performance.now();
      }
    }
    // A short page is the last. So is one holding nothing past the last row, which a stand-in that ignores the
    // statement's bounds gives back.
    if (page.rows.length < REPLAY_PAGE_ROWS || rows.length === 0) break;
  }
  // No stored op is left to name a stray, so they go before the upgrades read every scene and creature.
  const whole = withoutStrays(state);
  const strays = whole !== state;
  state = whole;
  if (upgrade) state = mapDiscoveryUpgrade(state);
  if (numbering) state = numberingUpgrade(state);
  // A room whose replay failed too, before its reserve is counted.
  state = sourceNormalize(state);
  // Not after a replay failure, which serves the state as far as it got, read-only, and writes nothing.
  if (automatic && !replayFailed) state = withCasterAsks(automaticUpgrade(state));
  // After a replay failure too, as the upgrades above it: the room is still read, by today's rules.
  if (characters) state = dmCharactersUpgrade(state);
  let pub = row.pub === null || row.pub === undefined ? snapshotSeq : Number(row.pub);
  if (row.schema_version < COUNT_SNAPSHOT_VERSION) pub = Math.max(pub, snapshotSeq);
  pub = Math.max(pub, newestNumber);
  const through = replayFailed ? replayedThrough(state, lastNumber, snapshotSeq, row.schema_version, first) : pub;
  return { state, seq, pub, through, snapshotSeq, snapshotVersion: row.schema_version, ...(row.caps_pending === true ? { capsPending: true } : {}), ...(strays ? { strays: true } : {}), replayFailed, replayed, stateBytes: serializedBytes(state) };
}

/**
 * The newest number whose op a state a replay failure stopped holds. The
 * count cannot say, since it takes the numbers of the rows that did not
 * replay too. The last replayed row's number can: rows take their numbers
 * in order, and an uncounted row carries the count it was staged at, whose
 * op came before it. With no row replayed, a snapshot an older build wrote
 * holds every op up to its seq, which numbered them, and one this build
 * wrote every op below the first row's number, or up to it when that row
 * is uncounted. A first row that does not follow the snapshot or has no
 * number, which no build writes, says nothing, and the newest line the
 * state holds stands in, since that line's op and every op before it are
 * in the state.
 */
function replayedThrough(state: RoomState, lastNumber: number | null, snapshotSeq: number, snapshotVersion: number, first: OpRow | undefined): number {
  if (lastNumber !== null) return lastNumber;
  if (snapshotVersion < COUNT_SNAPSHOT_VERSION) return snapshotSeq;
  const number = first === undefined ? null : rowNumber(first);
  if (first === undefined || number === null || Number(first.seq) !== snapshotSeq + 1) return newestLine(state);
  const type = (first.op as { t?: unknown } | null)?.t;
  return typeof type === "string" && !counted(type as OpType, first.op_version) ? number : number - 1;
}

/** The maps an op of version 40 or lower could write a stray into, each of whose records holds its own id. */
const HOLD_IDS = [
  "members",
  "scenes",
  "labels",
  "tokens",
  "characters",
  "templates",
  "drawings",
  "handouts",
  "monsters",
  "savedEncounters",
  "stamps",
  "lights",
  "journal",
  "pins",
  "rolls",
  "handoutDocs",
  "companionBlocks",
  "casts",
  "traps",
] as const satisfies readonly (keyof RoomState)[];

type HoldsIds = (typeof HOLD_IDS)[number];
type Records = Record<string, { id?: unknown; sceneId?: unknown; bounds?: unknown } | null>;

/** Whether a record is a stray: one with no id of its own, a copy of such a scene, which has an id and no size, or a stamp placed on one, which names no scene. */
function isStray(kind: HoldsIds, record: Records[string] | undefined): boolean {
  if (typeof record?.id !== "string") return true;
  if (kind === "scenes") return record.bounds === undefined;
  return kind === "stamps" && typeof record.sceneId !== "string";
}

/** The state without its strays, and each map's strays apart. */
function straysApart(state: RoomState): { rest: RoomState; strays: [HoldsIds, Records][] } {
  let rest = state;
  const strays: [HoldsIds, Records][] = [];
  for (const kind of HOLD_IDS) {
    const records = Object.entries((state[kind] ?? {}) as Records);
    const found = records.filter(([, record]) => isStray(kind, record));
    if (found.length === 0) continue;
    rest = { ...rest, [kind]: Object.fromEntries(records.filter(([, record]) => !isStray(kind, record))) };
    strays.push([kind, Object.fromEntries(found)]);
  }
  return { rest, strays };
}

/**
 * An upgrade between two stored ops, which reads every scene and creature,
 * on the state without its strays. They go back after it, since a later
 * stored op may name one, and the replay of an op that names a record the
 * room lacks is refused.
 */
function besideStrays(state: RoomState, upgrade: (state: RoomState) => RoomState): RoomState {
  const { rest, strays } = straysApart(state);
  let out = upgrade(rest);
  for (const [kind, found] of strays) out = { ...out, [kind]: { ...out[kind], ...found } };
  return out;
}

/**
 * The state without its strays: records with no id of their own. An op of
 * version 40 or lower that names a member of Object.prototype, such as
 * "constructor", as a thing in the room writes one as it replays: the few
 * fields it set, most often under the key "undefined" (shared/records.ts
 * readsOwnKeys). No device can show or name such a record, and the code
 * that reads every creature, scene or page throws on one without its other
 * fields. So a load drops them, rather than each such read allowing for
 * them, once the stored ops that may name one have replayed. The room's next
 * commit stores it without them (LoadedRoom `strays`), so a later op replays
 * on the room it was applied to.
 *
 * What a stray scene leaves behind is mended. The players stand on no scene
 * when theirs is one the room lacks, since a DM's page opens on the players'
 * scene and asks again for as long as it is not there. A scene made beside a
 * stray has no number for its order, which an import refuses, so it goes
 * after the others, by id as the Scenes panel lists equals.
 *
 * The same state when there is nothing to drop or mend.
 */
export function withoutStrays(state: RoomState): RoomState {
  const { rest } = straysApart(state);
  const players = rest.meta.playerSceneId;
  const lost = players !== null && !Object.hasOwn(rest.scenes, players);
  const placed = lost ? { ...rest, meta: { ...rest.meta, playerSceneId: null } } : rest;
  const scenes = scenesInOrder(placed.scenes);
  return scenes === placed.scenes ? placed : { ...placed, scenes };
}

/** The scenes with a number for every order: a scene with none goes after the others, its floors together. */
function scenesInOrder(scenes: RoomState["scenes"]): RoomState["scenes"] {
  const main = (scene: Scene) => scene.floor?.of ?? scene.id;
  const unplaced = Object.values(scenes).filter((scene) => !Number.isFinite(scene.order));
  if (unplaced.length === 0) return scenes;
  const last = Object.values(scenes).reduce((max, scene) => (Number.isFinite(scene.order) ? Math.max(max, scene.order) : max), -1);
  const order = [...new Set(unplaced.map(main))].sort();
  const out = { ...scenes };
  for (const scene of unplaced) out[scene.id] = { ...scene, order: last + 1 + order.indexOf(main(scene)) };
  return out;
}

/**
 * The state with every ask whose caster the room no longer holds dropped,
 * as each op from op version 61 drops them (reducer/casts.ts
 * dropCasterAsks), at the same version boundary of a room's load as the
 * automatic upgrade. An older room can hold asks whose caster went before
 * that rule. Left to the first live op, their removal would be in that
 * op's undo step, a change its player may not take back. It reads nothing
 * but the state, so two loads drop alike.
 */
export function withCasterAsks(state: RoomState): RoomState {
  const casts = state.casts ?? {};
  const kept = Object.entries(casts).filter(([, ask]) => ownEntry(state.tokens, ask.caster) !== undefined);
  return kept.length === Object.keys(casts).length ? state : { ...state, casts: Object.fromEntries(kept) };
}

/**
 * The automatic Unconscious upgrade (shared/rules/effects.ts): every stored
 * effect that holds the automatic id but is hidden or not bare goes on
 * under its converted id, an ordinary condition from then on, with every
 * reference to it by id rewritten alike: the actors on tokens and
 * characters, the fight's history steps (their effect lists, the effects a
 * Next ended and the counts and saves it changed, the effects a turn's
 * start removed), roll requests whose pass ends one, and save-ending lines.
 * A reference by id to the automatic id can only name one that is not bare,
 * since a bare one has no duration or save. Runs once, at the version
 * boundary of a room's load, after the stored ops from before it replay,
 * since those may name the old id. It reads nothing but the state, so two
 * loads before the room is saved again convert alike.
 */
export function automaticUpgrade(state: RoomState): RoomState {
  const holderOf = (id: string): string => (ownEntry(state.characters, id) ? keys.character(id) : keys.token(id));
  const converted = (holder: string, id: string): string => (id === ZERO_HP_UNCONSCIOUS_ID ? convertedEffectId(holder, id) : id);
  const effect = (holder: string, e: Effect): Effect => (e.id === ZERO_HP_UNCONSCIOUS_ID && !bareAutomatic(e) ? { ...e, id: convertedEffectId(holder, e.id) } : e);
  const list = (holder: string, effects: readonly Effect[]): Effect[] => normalEffects(holder, effects);
  let out = state;
  const tokens: RoomState["tokens"] = {};
  let tokensChanged = false;
  for (const [id, token] of Object.entries(state.tokens)) {
    if (!("inline" in token.actor)) {
      tokens[id] = token;
      continue;
    }
    const effects = list(keys.token(id), token.actor.inline.effects);
    if (sameIds(effects, token.actor.inline.effects)) tokens[id] = token;
    else {
      tokens[id] = { ...token, actor: { inline: { ...token.actor.inline, effects } } };
      tokensChanged = true;
    }
  }
  if (tokensChanged) out = { ...out, tokens };
  const characters: RoomState["characters"] = {};
  let charactersChanged = false;
  for (const [id, character] of Object.entries(state.characters)) {
    const effects = list(keys.character(id), character.actor.effects);
    if (sameIds(effects, character.actor.effects)) characters[id] = character;
    else {
      characters[id] = { ...character, actor: { ...character.actor, effects } };
      charactersChanged = true;
    }
  }
  if (charactersChanged) out = { ...out, characters };
  if (state.encounterHistory.length > 0) {
    out = {
      ...out,
      encounterHistory: state.encounterHistory.map((step) => ({
        ...step,
        effects: Object.fromEntries(Object.entries(step.effects).map(([id, effects]) => [id, list(holderOf(id), effects)])),
        ...(step.effectChanges
          ? {
              effectChanges: step.effectChanges.map((change) => {
                const holder = holderOf(change.holderId);
                return {
                  ...change,
                  ...(change.ended ? { ended: change.ended.map((x) => ({ ...x, effect: effect(holder, x.effect) })) } : {}),
                  ...(change.counted ? { counted: change.counted.map((x) => ({ ...x, id: converted(holder, x.id) })) } : {}),
                  ...(change.asked ? { asked: change.asked.map((x) => ({ ...x, id: converted(holder, x.id) })) } : {}),
                };
              }),
            }
          : {}),
        // A turn's start may keep the effects it removed whole in `removed`, which the stored schema takes.
        ...(step.turnUses
          ? {
              turnUses: step.turnUses.map((uses) => {
                const removed = (uses as { removed?: Effect[] }).removed;
                return removed ? ({ ...uses, removed: removed.map((e) => effect(holderOf(uses.holderId), e)) } as typeof uses) : uses;
              }),
            }
          : {}),
      })),
    };
  }
  const rolls: RoomState["rolls"] = {};
  let rollsChanged = false;
  for (const [id, roll] of Object.entries(state.rolls)) {
    const target = roll.targets[0];
    const holder = target?.characterId !== undefined ? keys.character(target.characterId) : target?.tokenId !== undefined ? keys.token(target.tokenId) : null;
    if (roll.ends && roll.ends.effect === ZERO_HP_UNCONSCIOUS_ID && holder !== null) {
      rolls[id] = { ...roll, ends: { ...roll.ends, effect: convertedEffectId(holder, roll.ends.effect) } };
      rollsChanged = true;
    } else rolls[id] = roll;
  }
  if (rollsChanged) out = { ...out, rolls };
  // Save-ending lines name the effect by id, and an HP line keeps whole the effects its change added and removed, which a
  // DM's undo from the log puts back.
  const lines = (log: readonly LogEntry[]): LogEntry[] | null => {
    let changed = false;
    const next = log.map((line) => {
      const data = line.data;
      if (data?.type !== "saveEnds" && data?.type !== "hp") return line;
      const holder = data.characterId !== undefined ? keys.character(data.characterId) : data.tokenId !== undefined ? keys.token(data.tokenId) : null;
      if (holder === null) return line;
      if (data.type === "saveEnds") {
        if (data.effectId !== ZERO_HP_UNCONSCIOUS_ID) return line;
        changed = true;
        return { ...line, data: { ...data, effectId: convertedEffectId(holder, data.effectId) } };
      }
      const revert = data.revert;
      if (!revert || ![...(revert.added ?? []), ...(revert.removed ?? [])].some((e) => e.id === ZERO_HP_UNCONSCIOUS_ID && !bareAutomatic(e))) return line;
      changed = true;
      const effects = (list: Effect[]) => list.map((e) => effect(holder, e));
      return { ...line, data: { ...data, revert: { ...revert, ...(revert.added ? { added: effects(revert.added) } : {}), ...(revert.removed ? { removed: effects(revert.removed) } : {}) } } };
    });
    return changed ? next : null;
  };
  const log = lines(state.log);
  if (log) out = { ...out, log };
  return out;
}

function sameIds(a: readonly Effect[], b: readonly Effect[]): boolean {
  return a.length === b.length && a.every((e, i) => e === b[i]);
}

/** One stored op, migrated to the current version and checked with the protocol schema, or why it cannot be replayed. */
function storedOp(r: OpRow, rowSeq: number, migrations: MigrationStep[]): { ok: true; op: Op } | { ok: false; reason: string } {
  let migrated: unknown;
  try {
    migrated = migrateOp(r.op, r.op_version, migrations);
  } catch (err) {
    return { ok: false, reason: `op ${rowSeq} cannot be migrated: ${err instanceof Error ? err.message : String(err)}` };
  }
  const parsed = opSchema.safeParse(migrated);
  if (!parsed.success) return { ok: false, reason: `op ${rowSeq} does not validate: ${parsed.error.issues[0]?.message ?? "invalid"}` };
  return { ok: true, op: parsed.data };
}

/** One row of a batch: `seq` its place in storage, `pub` the number its envelope took (counted.ts). */
export type OpRecord = { seq: number; pub: number; at: string; actor: Viewer; op: Op; log: LogEntry[] };

export type WatermarkKey = { sessionId: string; clientId: string };

/** One receipt as the table holds it (docs/design/design-v1-dice.md 1.2). */
export type ReceiptRow = {
  memberId: string;
  tag: string;
  part: number;
  state: "committed" | "refused";
  seq: number | null;
  code: string | null;
  message: string | null;
  /** ISO time it was written. */
  at: string;
  /** A damage roll's: the ask for saves that took it, null or absent while none has. */
  ask?: string | null;
};

/** A roll's receipt taken by an ask for saves, written in the ask's batch. */
export type ReceiptTake = { memberId: string; tag: string; part: number; ask: string };

export type BatchWrite = {
  ops: readonly OpRecord[];
  watermarks: ReadonlyArray<WatermarkKey & { n: number }>;
  /** The receipts of the tagged ops this batch settles, written with them, so a settled op and its receipt are durable together. */
  receipts?: readonly ReceiptRow[];
  /** The roll receipts this batch's asks for saves took, written after `receipts`, so a roll settled in the same batch is taken too. */
  takes?: readonly ReceiptTake[];
  /** The ids the batch's applied ops brought (createIds.ts), recorded with them and rolled back with them. */
  ids?: readonly IdRow[];
  /**
   * The room's name after this batch, set only when an op in it renamed the
   * room. The join page, the DM link page and the admin CLI read `rooms.name`
   * rather than loading the room, so it is written with the ops that changed it.
   */
  name?: string;
  /** False when the free-disk guard refused the batch's log rows (ArchiveGuard): the rest commits without them. */
  archive?: boolean;
  /**
   * The room's stored number (counted.ts) after this batch, written as
   * `rooms.pub` when the batch holds ops or watermarks. It is the number at
   * the batch's close, never a higher one a device's read was handed, so a
   * read is never made durable by the commit after it.
   */
  pub?: number;
  /**
   * The room's snapshot at the batch's seq, built before the commit
   * (snapshotJson), written with the prune of the rows it covers in the
   * batch's own transaction. The actor gives one only to a batch that holds
   * ops or watermarks, which batchCommitted can find.
   */
  /** `capsPending` marks a state that owes a measure of every memory layer (storeSnapshot). */
  snapshot?: { seq: number; json: string; capsPending?: boolean };
};

// One class for every commit whose answer was lost, the room's batches and
// the access routes' transactions alike. Re-exported so the room engine
// keeps importing it from here.
export { CommitOutcomeUnknown };

/**
 * Writes one batch in one transaction (design 7.2): the op rows, the log rows
 * they produced (`on conflict do nothing`, so a replay never duplicates
 * them), the room's new name if it changed, the receipts of the tagged ops
 * it settles, and the client watermarks. Watermarks only ever move up.
 *
 * A batch that holds ops or watermarks writes the room's stored number
 * too, so a restart resumes from it as it was when its answers went out, and
 * so does the snapshot a batch carries. One that holds neither answered
 * nothing, and its number is the one stored already.
 *
 * An error before COMMIT is a clean failure and is rethrown as it is. An
 * error from the COMMIT statement is wrapped, because the connection may
 * have dropped after Postgres applied it.
 */
export async function commitBatch(pool: Pool, roomId: string, batch: BatchWrite): Promise<void> {
  const client = await pool.connect();
  let committing = false;
  let broken = false;
  try {
    await client.query("begin");
    if (batch.ops.length > 0) {
      await writeOps(client, roomId, batch.ops);
      if (batch.archive !== false) await archiveLines(client, roomId, batch.ops.flatMap((r) => r.log));
    }
    await writeRoomRow(client, roomId, { ops: batch.ops.length, watermarks: batch.watermarks.length, name: batch.name, pub: batch.pub });
    if (batch.snapshot) await storeSnapshot(client, roomId, batch.snapshot.seq, batch.snapshot.json, batch.snapshot.capsPending);
    await writeReceipts(client, roomId, batch.receipts ?? []);
    await writeTakes(client, roomId, batch.takes ?? []);
    if (batch.ids && batch.ids.length > 0) await recordIds(client, roomId, batch.ids);
    await writeWatermarks(client, roomId, batch.watermarks);
    committing = true;
    await client.query("commit");
  } catch (err) {
    if (committing) {
      // The connection's transaction state is unknown, so the pool must not hand it to anyone else.
      broken = true;
      throw new CommitOutcomeUnknown(err);
    }
    await client.query("rollback").catch(() => {
      broken = true;
    });
    throw err;
  } finally {
    client.release(broken);
  }
}

/*
 * The pieces of a batch's write, each with its statements as commitBatch
 * has always sent them: commitBatch runs them in order in one transaction,
 * and probeBatch runs them piece by piece to find which one Postgres
 * refuses.
 */

async function writeOps(q: Queryable, roomId: string, records: readonly OpRecord[]): Promise<void> {
  if (records.length === 0) return;
  const seqs: number[] = [];
  const ats: string[] = [];
  const members: string[] = [];
  const roles: string[] = [];
  const ops: string[] = [];
  const pubs: number[] = [];
  for (const r of records) {
    seqs.push(r.seq);
    ats.push(r.at);
    members.push(r.actor.memberId);
    roles.push(r.actor.role);
    ops.push(JSON.stringify(r.op));
    pubs.push(r.pub);
  }
  await q.query(
    `insert into room_ops (room_id, seq, at, actor_member_id, actor_role, op, op_version, pub)
     select $1, s, a::timestamptz, m, r, o::jsonb, $7, p
     from unnest($2::bigint[], $3::text[], $4::text[], $5::text[], $6::text[], $8::bigint[]) as t(s, a, m, r, o, p)`,
    [roomId, seqs, ats, members, roles, ops, OP_VERSION, pubs],
  );
}

/**
 * The room row: `last_active_at`, the name and the stored number with ops,
 * the number alone with watermarks and no ops, and nothing with neither.
 * A name with no number keeps the stored one (`coalesce`).
 */
async function writeRoomRow(q: Queryable, roomId: string, write: { ops: number; watermarks: number; name?: string | undefined; pub?: number | undefined }): Promise<void> {
  if (write.ops > 0) {
    const pub = write.pub ?? null;
    if (write.name === undefined) await q.query("update rooms set last_active_at = now(), pub = coalesce($2, pub) where id = $1", [roomId, pub]);
    else await q.query("update rooms set last_active_at = now(), name = $2, pub = coalesce($3, pub) where id = $1", [roomId, write.name, pub]);
  } else if (write.watermarks > 0 && write.pub !== undefined) {
    await q.query("update rooms set pub = $2 where id = $1", [roomId, write.pub]);
  }
}

async function writeReceipts(q: Queryable, roomId: string, receipts: readonly ReceiptRow[]): Promise<void> {
  if (receipts.length === 0) return;
  // A tag used again after its 24 hours of memory replaces its old row, which keeps the newest outcome. The row it
  // replaces is copied out first, in this transaction, so each receipt stays readable by its own time
  // (readReceipts). Only a row older than its replacement is copied, so a batch written again adds nothing.
  await q.query(
    `insert into roll_receipts_retired (room_id, member_id, tag, part, state, seq, code, message, at)
     select r.room_id, r.member_id, r.tag, r.part, r.state, r.seq, r.code, r.message, r.at
     from unnest($2::text[], $3::text[], $4::int[], $5::text[]) as x(m, t, p, a)
     join roll_receipts r on r.room_id = $1 and r.member_id = x.m and r.tag = x.t and r.part = x.p
     where r.at < x.a::timestamptz
     on conflict do nothing`,
    [roomId, receipts.map((r) => r.memberId), receipts.map((r) => r.tag), receipts.map((r) => r.part), receipts.map((r) => r.at)],
  );
  await q.query(
    `insert into roll_receipts (room_id, member_id, tag, part, state, seq, code, message, at)
     select $1, m, t, p, s, q, c, g, a::timestamptz
     from unnest($2::text[], $3::text[], $4::int[], $5::text[], $6::bigint[], $7::text[], $8::text[], $9::text[]) as x(m, t, p, s, q, c, g, a)
     on conflict (room_id, member_id, tag, part) do update
       set state = excluded.state, seq = excluded.seq, code = excluded.code, message = excluded.message, at = excluded.at, ask = null`,
    [
      roomId,
      receipts.map((r) => r.memberId),
      receipts.map((r) => r.tag),
      receipts.map((r) => r.part),
      receipts.map((r) => r.state),
      receipts.map((r) => r.seq),
      receipts.map((r) => r.code),
      receipts.map((r) => r.message),
      receipts.map((r) => r.at),
    ],
  );
}

async function writeTakes(q: Queryable, roomId: string, takes: readonly ReceiptTake[]): Promise<void> {
  if (takes.length === 0) return;
  await q.query(
    `update roll_receipts r set ask = x.a
     from unnest($2::text[], $3::text[], $4::int[], $5::text[]) as x(m, t, p, a)
     where r.room_id = $1 and r.member_id = x.m and r.tag = x.t and r.part = x.p`,
    [roomId, takes.map((t) => t.memberId), takes.map((t) => t.tag), takes.map((t) => t.part), takes.map((t) => t.ask)],
  );
}

async function writeWatermarks(q: Queryable, roomId: string, watermarks: BatchWrite["watermarks"]): Promise<void> {
  if (watermarks.length === 0) return;
  await q.query(
    `insert into client_watermarks (room_id, session_id, client_id, n, updated_at)
     select $1, s::uuid, c, n, now() from unnest($2::text[], $3::text[], $4::bigint[]) as t(s, c, n)
     on conflict (room_id, session_id, client_id) do update
       set n = greatest(client_watermarks.n, excluded.n), updated_at = now()`,
    [roomId, watermarks.map((w) => w.sessionId), watermarks.map((w) => w.clientId), watermarks.map((w) => w.n)],
  );
}

/** A piece of a batch's write a probe tries on its own (probeBatch). */
export type ProbePiece = "op" | "log" | "name" | "receipt" | "take" | "id" | "number" | "snapshot" | "watermarks";

/**
 * Which command each piece of a write came from, in the write's own order,
 * null for a server step: each op record, receipt, take and id row, and
 * the room's name. Commands are tried in the order of `order`, the order
 * the room handled them in.
 */
export type PieceOrigins<C extends { readonly order: number }> = {
  ops: ReadonlyArray<C | null>;
  receipts: ReadonlyArray<C | null>;
  takes: ReadonlyArray<C | null>;
  ids: ReadonlyArray<C | null>;
  name: C | null;
};

/** A piece Postgres refused with a content code (dbErrors.ts refusesContent): its command, null for a step, and the error. */
export type ProbeFailure<C> = { piece: ProbePiece; origin: C | null; err: pg.DatabaseError; record?: OpRecord };

/**
 * A probe's answer: the pieces refused for what they hold, or `ended` when
 * the probe met any other error or its deadline, which says nothing about
 * the batch.
 */
export type ProbeAnswer<C> = { ended: false; failures: ProbeFailure<C>[] } | { ended: true; err: unknown };

/**
 * Finds which pieces of a batch Postgres refuses for what they hold
 * (docs/design/design.md 7.2): one connection, one transaction that is
 * always rolled back, under the deadline a snapshot write has. Each
 * command's pieces go in under a savepoint of their own, in the order the
 * room handled the commands, the room's name with the command that set
 * it, then each step's record under its own, and the number, the snapshot
 * and the watermarks only when no command failed. A savepoint that holds
 * is released, so a later piece finds what an earlier one wrote, as in the
 * commit, and one that fails is rolled back, so the next piece runs in a
 * live transaction. It follows `write.archive` as the failed attempt had
 * it: log rows the free-disk guard refused are not tried. Only a content
 * refusal (dbErrors.ts refusesContent) fails a piece: any other error, or
 * the deadline, ends the probe.
 */
export async function probeBatch<C extends { readonly order: number }>(pool: Pool, roomId: string, write: BatchWrite, origins: PieceOrigins<C>, deadlineMs = SNAPSHOT_WRITE_MS): Promise<ProbeAnswer<C>> {
  const started = performance.now();
  const left = () => deadlineMs - (performance.now() - started);
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new ProbeTimeout(roomId, deadlineMs)), deadlineMs);
  });
  expired.catch(() => undefined);
  const checkout = pool.connect();
  let client: pg.PoolClient;
  try {
    client = await Promise.race([checkout, expired]);
  } catch (err) {
    clearTimeout(timer);
    checkout.then((late) => late.release(), () => undefined);
    return { ended: true, err };
  }
  let broken = false;
  const bounded: Queryable = {
    query: async <R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>> => {
      const ms = Math.floor(left());
      if (ms < 1) throw new ProbeTimeout(roomId, deadlineMs);
      await client.query("select set_config('statement_timeout', $1, true)", [String(ms)]);
      return client.query<R>(text, values);
    },
  };
  const failures: ProbeFailure<C>[] = [];
  /** Runs one piece's statements under a savepoint: true when they held, false when refused for content. Any other error ends the probe. */
  const attempt = async (pieces: ReadonlyArray<[ProbePiece, () => Promise<void>]>, origin: C | null, record?: OpRecord): Promise<boolean> => {
    if (pieces.length === 0) return true;
    await bounded.query("savepoint probe");
    for (const [piece, run] of pieces) {
      try {
        await run();
      } catch (err) {
        if (!refusesContent(err)) throw err;
        // Straight to the connection: the transaction is failed until the rollback, so no timeout can be set first.
        await client.query("rollback to savepoint probe");
        await bounded.query("release savepoint probe");
        failures.push({ piece, origin, err, ...(record ? { record } : {}) });
        return false;
      }
    }
    await bounded.query("release savepoint probe");
    return true;
  };
  const probe = (async (): Promise<ProbeAnswer<C>> => {
    await client.query("begin");
    try {
      const commands = new Map<C, { records: OpRecord[]; receipts: ReceiptRow[]; takes: ReceiptTake[]; ids: IdRow[] }>();
      const steps: Array<{ pieces: Array<[ProbePiece, () => Promise<void>]>; record?: OpRecord }> = [];
      const of = (origin: C) => {
        let held = commands.get(origin);
        if (!held) commands.set(origin, (held = { records: [], receipts: [], takes: [], ids: [] }));
        return held;
      };
      const logs = write.archive !== false;
      write.ops.forEach((r, i) => {
        const origin = origins.ops[i] ?? null;
        if (origin) of(origin).records.push(r);
        else steps.push({ pieces: [["op", () => writeOps(bounded, roomId, [r])], ...(logs && r.log.length > 0 ? [["log", () => archiveLines(bounded, roomId, r.log)] as [ProbePiece, () => Promise<void>]] : [])], record: r });
      });
      (write.receipts ?? []).forEach((r, i) => {
        const origin = origins.receipts[i] ?? null;
        if (origin) of(origin).receipts.push(r);
        else steps.push({ pieces: [["receipt", () => writeReceipts(bounded, roomId, [r])]] });
      });
      (write.takes ?? []).forEach((t, i) => {
        const origin = origins.takes[i] ?? null;
        if (origin) of(origin).takes.push(t);
        else steps.push({ pieces: [["take", () => writeTakes(bounded, roomId, [t])]] });
      });
      (write.ids ?? []).forEach((row, i) => {
        const origin = origins.ids[i] ?? null;
        if (origin) of(origin).ids.push(row);
        else steps.push({ pieces: [["id", () => recordIds(bounded, roomId, [row])]] });
      });
      const name = write.name;
      if (name !== undefined && origins.name !== null) of(origins.name);
      else if (name !== undefined) steps.push({ pieces: [["name", () => writeRoomRow(bounded, roomId, { ops: 1, watermarks: 0, name })]] });
      let commandFailed = false;
      for (const [origin, held] of [...commands].sort(([a], [b]) => a.order - b.order)) {
        const pieces: Array<[ProbePiece, () => Promise<void>]> = [];
        if (held.records.length > 0) pieces.push(["op", () => writeOps(bounded, roomId, held.records)]);
        const lines = logs ? held.records.flatMap((r) => r.log) : [];
        if (lines.length > 0) pieces.push(["log", () => archiveLines(bounded, roomId, lines)]);
        if (name !== undefined && origins.name === origin) pieces.push(["name", () => writeRoomRow(bounded, roomId, { ops: 1, watermarks: 0, name })]);
        if (held.receipts.length > 0) pieces.push(["receipt", () => writeReceipts(bounded, roomId, held.receipts)]);
        if (held.takes.length > 0) pieces.push(["take", () => writeTakes(bounded, roomId, held.takes)]);
        if (held.ids.length > 0) pieces.push(["id", () => recordIds(bounded, roomId, held.ids)]);
        if (!(await attempt(pieces, origin, held.records[0]))) commandFailed = true;
      }
      for (const step of steps) await attempt(step.pieces, null, step.record);
      if (!commandFailed) {
        const pub = write.pub;
        await attempt([["number", () => writeRoomRow(bounded, roomId, { ops: write.ops.length, watermarks: write.watermarks.length, pub })]], null);
        const snapshot = write.snapshot;
        if (snapshot) await attempt([["snapshot", () => storeSnapshot(bounded, roomId, snapshot.seq, snapshot.json, snapshot.capsPending)]], null);
        await attempt([["watermarks", () => writeWatermarks(bounded, roomId, write.watermarks)]], null);
      }
      return { ended: false, failures };
    } finally {
      // Nothing a probe wrote is ever kept.
      await client.query("rollback").catch(() => (broken = true));
    }
  })();
  probe.catch(() => undefined);
  try {
    return await Promise.race([probe, expired]);
  } catch (err) {
    if (err instanceof ProbeTimeout) broken = true;
    return { ended: true, err };
  } finally {
    clearTimeout(timer);
    // A probe past its deadline may still hold its statement: its connection goes, which ends the transaction.
    client.release(broken);
  }
}

/** A probe that ran past its deadline: it says nothing about the batch. */
export class ProbeTimeout extends Error {
  constructor(roomId: string, ms: number) {
    super(`room ${roomId}'s commit probe passed its ${ms} ms`);
    this.name = "ProbeTimeout";
  }
}

/**
 * Whether a batch whose COMMIT answer was lost is in the database (design
 * 7.2): the room's `max(seq)` for a batch with ops, and the watermark rows
 * for a batch that holds only watermark updates.
 */
export async function batchCommitted(pool: Pool, roomId: string, batch: BatchWrite): Promise<boolean> {
  const last = batch.ops[batch.ops.length - 1];
  if (last) {
    const { rows } = await pool.query<{ max: string | null }>("select max(seq)::text as max from room_ops where room_id = $1", [roomId]);
    return Number(rows[0]?.max ?? 0) >= last.seq;
  }
  if (batch.watermarks.length === 0) return true;
  const { rows } = await pool.query<{ session_id: string; client_id: string; n: string }>(
    `select session_id, client_id, n::text from client_watermarks
     where room_id = $1 and session_id = any($2::uuid[]) and client_id = any($3::text[])`,
    [roomId, batch.watermarks.map((w) => w.sessionId), batch.watermarks.map((w) => w.clientId)],
  );
  const stored = new Map(rows.map((r) => [`${r.session_id}|${r.client_id}`, Number(r.n)]));
  return batch.watermarks.every((w) => (stored.get(`${w.sessionId}|${w.clientId}`) ?? -1) >= w.n);
}

export async function readWatermark(pool: Pool, roomId: string, key: WatermarkKey): Promise<number> {
  const { rows } = await pool.query<{ n: string }>(
    "select n::text from client_watermarks where room_id = $1 and session_id = $2 and client_id = $3",
    [roomId, key.sessionId, key.clientId],
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * Writes the committed state as the room's snapshot, then prunes what it
 * covers (design 16.2): ops at or below its seq that are also older than an
 * hour, in one transaction within SNAPSHOT_WRITE_MS (writeSnapshotJson). The
 * log archive is never trimmed: it keeps every line for the members who may
 * read it. Returns the serialized size in UTF-8 bytes.
 */
export async function writeSnapshot(pool: Pool, roomId: string, seq: number, state: RoomState, capsPending = false): Promise<number> {
  const json = snapshotJson(state);
  await writeSnapshotJson(pool, roomId, seq, json, capsPending);
  return Buffer.byteLength(json);
}

/** How long a snapshot write may take, from asking for its connection to its commit. */
export const SNAPSHOT_WRITE_MS = 5_000;

/** A snapshot write that ran past its deadline: its transaction ended with its connection, and nothing of it is stored. */
export class SnapshotWriteTimeout extends Error {
  constructor(roomId: string, ms: number) {
    super(`room ${roomId}'s snapshot write passed its ${ms} ms`);
    this.name = "SnapshotWriteTimeout";
  }
}

/**
 * Writes a snapshot already built (snapshotJson) with its `capsPending`
 * mark, on one connection in one transaction: the row and the prune of the
 * rows it covers (storeSnapshot), so the two land together or not at all.
 * The whole write has `deadlineMs` from asking for the connection: the
 * checkout waits at most that, every statement runs under a statement
 * timeout of what is left, and once it has passed the connection is
 * released as broken, which ends the transaction, and the write fails
 * (SnapshotWriteTimeout). A connection the pool hands over after that goes
 * straight back unused.
 */
export async function writeSnapshotJson(pool: Pool, roomId: string, seq: number, json: string, capsPending = false, deadlineMs = SNAPSHOT_WRITE_MS): Promise<void> {
  const started = performance.now();
  const left = () => deadlineMs - (performance.now() - started);
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new SnapshotWriteTimeout(roomId, deadlineMs)), deadlineMs);
  });
  expired.catch(() => undefined);
  const checkout = pool.connect();
  let client: pg.PoolClient;
  try {
    client = await Promise.race([checkout, expired]);
  } catch (err) {
    clearTimeout(timer);
    checkout.then((late) => late.release(), () => undefined);
    throw err;
  }
  let broken = false;
  const bounded: Queryable = {
    query: async <R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<pg.QueryResult<R>> => {
      const ms = Math.floor(left());
      if (ms < 1) throw new SnapshotWriteTimeout(roomId, deadlineMs);
      await client.query("select set_config('statement_timeout', $1, true)", [String(ms)]);
      return client.query<R>(text, values);
    },
  };
  const write = (async () => {
    await client.query("begin");
    try {
      await storeSnapshot(bounded, roomId, seq, json, capsPending);
      await bounded.query("commit");
    } catch (err) {
      if (!broken) await client.query("rollback").catch(() => (broken = true));
      throw err;
    }
  })();
  write.catch(() => undefined);
  try {
    await Promise.race([write, expired]);
  } catch (err) {
    if (err instanceof SnapshotWriteTimeout) broken = true;
    throw err;
  } finally {
    clearTimeout(timer);
    client.release(broken);
  }
}

/** A state as its snapshot row stores it, its save ledger checked first, so a ledger that does not check is never stored. */
export function snapshotJson(state: RoomState): string {
  if (state.saveOutcomes !== undefined) saveOutcomeLedgerSchema.parse(state.saveOutcomes);
  return JSON.stringify(state);
}

/**
 * snapshotJson in pieces, whose join is the same text: each field of the
 * state, and each entry of a field that is a record or a list, as its own
 * piece. A mark builds the snapshot from them across turns of the event
 * loop (actor.ts #mark), so a room near its size line never holds the loop
 * for the whole build. The state is a committed one, which nothing writes
 * into again (shared/writable.ts), so the pieces read the same room
 * however many turns apart they are read.
 */
export function* snapshotSlices(state: RoomState): Generator<string, void, undefined> {
  if (state.saveOutcomes !== undefined) saveOutcomeLedgerSchema.parse(state.saveOutcomes);
  let open = "{";
  for (const [field, value] of Object.entries(state)) {
    if (!inJson(value)) continue;
    const name = `${open}${JSON.stringify(field)}:`;
    open = ",";
    if (value === null || typeof value !== "object" || typeof (value as { toJSON?: unknown }).toJSON === "function") {
      yield name + JSON.stringify(value);
    } else if (Array.isArray(value)) {
      yield `${name}[`;
      for (let i = 0; i < value.length; i++) yield (i === 0 ? "" : ",") + (inJson(value[i]) ? JSON.stringify(value[i]) : "null");
      yield "]";
    } else {
      yield `${name}{`;
      let comma = "";
      for (const [id, entry] of Object.entries(value)) {
        if (!inJson(entry)) continue;
        yield `${comma}${JSON.stringify(id)}:${JSON.stringify(entry)}`;
        comma = ",";
      }
      yield "}";
    }
  }
  yield open === "{" ? "{}" : "}";
}

/** Whether JSON.stringify writes a value where an object holds it, rather than leaving the key out. */
function inJson(value: unknown): boolean {
  return value !== undefined && typeof value !== "function" && typeof value !== "symbol";
}

/**
 * Writes a snapshot row, always at today's schema version, so a build from
 * before it refuses the room, with `capsPending` where the state still owes
 * a measure of every memory layer (actor.ts load), and prunes the rows it
 * covers that are older than an hour.
 */
export async function storeSnapshot(q: Queryable, roomId: string, seq: number, json: string, capsPending = false): Promise<void> {
  await q.query(
    `insert into room_snapshots (room_id, seq, state, schema_version, caps_pending, written_at) values ($1, $2, $3::jsonb, $4, $5, now())
     on conflict (room_id) do update set seq = excluded.seq, state = excluded.state, schema_version = excluded.schema_version, caps_pending = excluded.caps_pending, written_at = now()`,
    [roomId, seq, json, SNAPSHOT_VERSION, capsPending],
  );
  await q.query("delete from room_ops where room_id = $1 and seq <= $2 and at < now() - interval '1 hour'", [roomId, seq]);
}

/** The room's receipts written since `since`: those younger than 24 hours, which the actor holds in memory (docs/design/design-v1-dice.md 1.2). */
export async function loadReceipts(pool: Pool, roomId: string, since: Date): Promise<ReceiptRow[]> {
  const { rows } = await pool.query<{ member_id: string; tag: string; part: number; state: ReceiptRow["state"]; seq: string | null; code: string | null; message: string | null; at: Date; ask?: string | null }>(
    `select member_id, tag, part, state, seq::text, code, message, at, ask from roll_receipts
     where room_id = $1 and at > $2 order by at`,
    [roomId, since.toISOString()],
  );
  return rows.map((r) => ({ memberId: r.member_id, tag: r.tag, part: r.part, state: r.state, seq: r.seq === null ? null : Number(r.seq), code: r.code, message: r.message, at: r.at.toISOString(), ...(r.ask ? { ask: r.ask } : {}) }));
}

/** How long a receipt is kept from its own time, which bounds what a lookup reads. */
const RECEIPT_KEPT_MS = LIMITS.receiptDays * 24 * 60 * 60_000;

/**
 * One member's receipts of one tag as of a tick, every part, read by key:
 * the lookup reads nothing of anyone else's. For each part it takes the
 * newest row written before `before` and within the receipt days of it,
 * from roll_receipts and the rows reused tags replaced alike, in one
 * statement, so one snapshot answers for both tables and a replacement
 * landing during the read shows its old row in exactly one of them. A row
 * written at or after `before` is left out whether or not its batch has
 * landed, so a later commit never changes the answer.
 */
export async function readReceipts(q: Queryable, roomId: string, memberId: string, tag: string, before: number): Promise<ReceiptRow[]> {
  const { rows } = await q.query<{ part: number; state: ReceiptRow["state"]; seq: string | null; code: string | null; message: string | null; at: Date }>(
    `select distinct on (part) part, state, seq::text, code, message, at from (
       select part, state, seq, code, message, at from roll_receipts
       where room_id = $1 and member_id = $2 and tag = $3 and at < $4::timestamptz and at > $5::timestamptz
       union all
       select part, state, seq, code, message, at from roll_receipts_retired
       where room_id = $1 and member_id = $2 and tag = $3 and at < $4::timestamptz and at > $5::timestamptz
     ) kept order by part, at desc`,
    [roomId, memberId, tag, new Date(before).toISOString(), new Date(before - RECEIPT_KEPT_MS).toISOString()],
  );
  return rows.map((r) => ({ memberId, tag, part: r.part, state: r.state, seq: r.seq === null ? null : Number(r.seq), code: r.code, message: r.message, at: r.at.toISOString() }));
}

/**
 * Writes log lines to the archive (`room_log`), each with its op seq, line
 * number and access rows (lineAccess) in one statement, so a row either
 * lands with all of its metadata or not at all, whether or not the caller
 * holds a transaction. A row already stored is left as it is: `on conflict`
 * never writes a line twice, so a replay or a second load is harmless. One
 * stored without metadata (an older server's write) gets it here, but only
 * when its entry is this very line, so its access rows come from what it
 * holds. An id the metadata cannot hold (storedKey) is stored without any,
 * which leaves its room on the complete raw reader.
 */
export async function archiveLines(q: Queryable, roomId: string, lines: readonly LogEntry[]): Promise<void> {
  if (lines.length === 0) return;
  const seen = new Set<string>();
  const src: { ids: string[]; ats: string[]; entries: string[]; seqs: (string | null)[]; nos: (number | null)[] } = { ids: [], ats: [], entries: [], seqs: [], nos: [] };
  const access = accessColumns();
  for (const e of lines) {
    // One statement cannot update a row twice, so a line named twice is written once.
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    const key = storedKey(e.id);
    src.ids.push(e.id);
    src.ats.push(e.at);
    src.entries.push(JSON.stringify(e));
    src.seqs.push(key?.seq ?? null);
    src.nos.push(key?.line ?? null);
    if (key) access.add(e, key);
  }
  await q.query(
    `with src as (
       insert into room_log (room_id, id, at, entry, seq, line_no)
       select $1, i, a::timestamptz, e::jsonb, s, n from unnest($2::text[], $3::text[], $4::text[], $5::bigint[], $6::int[]) as t(i, a, e, s, n)
       on conflict (room_id, id) do update set seq = excluded.seq, line_no = excluded.line_no
         where room_log.seq is null and excluded.seq is not null and room_log.entry = excluded.entry
       returning id
     )
     insert into room_log_access (room_id, stream, member_id, seq, line_no, id)
     select $1, st, m, s, n, i from unnest($7::text[], $8::text[], $9::text[], $10::bigint[], $11::int[]) as x(i, st, m, s, n)
     where i in (select id from src)
     on conflict do nothing`,
    [roomId, src.ids, src.ats, src.entries, src.seqs, src.nos, ...access.params()],
  );
}

/**
 * The streams a reader's archive reads come from (room_log_access): the
 * shared and DM lines, each party reader's copies and each member's
 * whispers. They only narrow which rows a read looks at: every row read is
 * projected for its reader, as the raw reader's are.
 */
export type LogStream = "shared" | "dm" | "party" | "whisper";
export type LogAccess = { stream: LogStream; memberId: string };

/** A stored id as the reducer writes it: decimal with no leading zero, the seq a bigint and the line six digits at most. */
const STORED_ID = /^(0|[1-9]\d{0,17}):(0|[1-9]\d{0,5})$/;

/**
 * A stored id's op seq (as text, since it is a bigint) and line number, or
 * null for an id the metadata cannot hold. Two ids that differ only by a
 * leading zero would share one key, so only the reducer's own form counts.
 */
export function storedKey(id: string): { seq: string; line: number } | null {
  const m = STORED_ID.exec(id);
  return m ? { seq: m[1]!, line: Number(m[2]) } : null;
}

/**
 * The streams a line is a candidate in, for every reader the projector
 * (shared/project.ts projectLogEntry) could ever let read it: a whisper in
 * each of its parties', a party copy in its one reader's, a line numbered
 * with the DM's in the DM stream, and every other line in the shared one.
 *
 * It goes by what a line's id and fields say alone, never by what anyone
 * can see now, so a later change of sight never needs a row rewritten. A
 * line from before op version 19 that only lineAudience's event rule makes
 * a DM line (neverRead) is filed as shared: the projector still keeps it
 * from players, and a rule about events can change without leaving a
 * readable line out of every player's stream.
 */
export function lineAccess(entry: Pick<LogEntry, "id" | "kind" | "from" | "to">): LogAccess[] {
  if (entry.kind === "whisper") return whisperParties(entry).map((memberId) => ({ stream: "whisper", memberId }));
  if (entry.to !== undefined) return entry.to[0] === undefined ? [] : [{ stream: "party", memberId: entry.to[0] }];
  return [{ stream: dmNumbered(entry.id) ? "dm" : "shared", memberId: "" }];
}

/** The streams a viewer's reads merge: a player's own party copies, a DM's lines, and each one's own whispers. */
export function readerStreams(viewer: Viewer): LogAccess[] {
  const own: LogAccess = viewer.role === "dm" ? { stream: "dm", memberId: "" } : { stream: "party", memberId: viewer.memberId };
  return [{ stream: "shared", memberId: "" }, own, { stream: "whisper", memberId: viewer.memberId }];
}

function accessColumns() {
  const ids: string[] = [];
  const streams: string[] = [];
  const members: string[] = [];
  const seqs: string[] = [];
  const nos: number[] = [];
  return {
    add(e: Pick<LogEntry, "id" | "kind" | "from" | "to">, key: { seq: string; line: number }) {
      for (const a of lineAccess(e)) {
        ids.push(e.id);
        streams.push(a.stream);
        members.push(a.memberId);
        seqs.push(key.seq);
        nos.push(key.line);
      }
    },
    params: () => [ids, streams, members, seqs, nos],
  };
}

/**
 * Whether a room holds an archive row without its metadata. Only this
 * decides whether a read may use the access rows: any such row, from an
 * older server, a backfill not yet done or an id the metadata cannot hold,
 * sends the read to the complete raw reader. Quick only with the partial
 * index on rows whose seq is null (logHistoryMigration.ts), so asked only
 * once that index is valid.
 */
export async function archiveIncomplete(q: Queryable, roomId: string): Promise<boolean> {
  const { rows } = await q.query<{ incomplete: boolean }>("select exists (select 1 from room_log where room_id = $1 and seq is null) as incomplete", [roomId]);
  return rows[0]?.incomplete === true;
}

/** Up to `limit` of a room's rows without metadata, for the backfill: by the partial index, in no order, since each batch completes the rows it read. */
export async function incompleteLines(q: Queryable, roomId: string, limit: number): Promise<{ id: string; entry: LogEntry }[]> {
  const { rows } = await q.query<{ id: string; entry: LogEntry }>("select id, entry from room_log where room_id = $1 and seq is null limit $2", [roomId, Math.trunc(limit)]);
  return rows;
}

/**
 * Completes stored rows' metadata: the numbers and every access row, in one
 * statement, so a row's seq is set only with all of its access rows. Only a
 * row still without them is touched, so a second run, or a write that
 * repaired the row first, changes nothing. Every id must pass storedKey.
 * Returns how many rows it completed.
 */
export async function completeLines(q: Queryable, roomId: string, rows: readonly { id: string; entry: LogEntry }[]): Promise<number> {
  if (rows.length === 0) return 0;
  const ids: string[] = [];
  const seqs: string[] = [];
  const nos: number[] = [];
  const access = accessColumns();
  for (const { id, entry } of rows) {
    const key = storedKey(id);
    if (!key) throw new Error(`log row ${JSON.stringify(id)} has no stored id`);
    ids.push(id);
    seqs.push(key.seq);
    nos.push(key.line);
    // The row's own id, not the entry's, names it: they agree for every line the reducer writes.
    access.add({ ...entry, id }, key);
  }
  const { rows: out } = await q.query<{ completed: string }>(
    `with done as (
       update room_log l set seq = c.s, line_no = c.n
       from unnest($2::text[], $3::bigint[], $4::int[]) as c(i, s, n)
       where l.room_id = $1 and l.id = c.i and l.seq is null
       returning l.id
     ), acc as (
       insert into room_log_access (room_id, stream, member_id, seq, line_no, id)
       select $1, st, m, s, n, i from unnest($5::text[], $6::text[], $7::text[], $8::bigint[], $9::int[]) as x(i, st, m, s, n)
       where i in (select id from done)
       on conflict do nothing
     )
     select count(*)::text as completed from done`,
    [roomId, ids, seqs, nos, ...access.params()],
  );
  return Number(out[0]?.completed ?? 0);
}

/**
 * The next `limit` candidate ids of one stream inside a range, in the
 * range's order, by the access table's key: `after` is the last id this
 * stream gave, which the next call starts past.
 */
export async function fetchAccessIds(q: Queryable, range: LogScanRange, access: LogAccess, after: { seq: string; line: number } | null, limit: number): Promise<{ id: string; seq: string; line: number }[]> {
  const params: unknown[] = [range.roomId, access.stream, access.memberId, range.maxSeq];
  const where = ["room_id = $1", "stream = $2", "member_id = $3", "seq <= $4"];
  const asc = range.order === "asc";
  const bounds: [LogBound | undefined, ">" | "<"][] = [
    [range.lower, ">"],
    [range.upper, "<"],
  ];
  for (const [b, op] of bounds) {
    // Past the first call the stream's own last id replaces the bound it travels from.
    const travelling = (op === ">") === asc;
    if (travelling && after) {
      params.push(after.seq, after.line);
      where.push(`(seq, line_no) ${op} ($${params.length - 1}::bigint, $${params.length}::int)`);
      continue;
    }
    if (!b) continue;
    params.push(b.seq, b.index);
    where.push(`(seq, line_no) ${op}${b.inclusive ? "=" : ""} ($${params.length - 1}::bigint, $${params.length}::int)`);
  }
  const dir = asc ? "asc" : "desc";
  params.push(Math.trunc(limit));
  // The seq comes back as text under another name: an output column named seq would be what `order by seq` sorts, as text.
  const { rows } = await q.query<{ id: string; seq_text: string; line_no: number }>(
    `select id, seq::text as seq_text, line_no from room_log_access where ${where.join(" and ")} order by seq ${dir}, line_no ${dir} limit $${params.length}`,
    params,
  );
  return rows.map((r) => ({ id: r.id, seq: r.seq_text, line: r.line_no }));
}

/** The lines one op wrote in a reader's streams, by the access table's key and then the archive's, in line order. */
export async function readOpLinesByAccess(q: Queryable, roomId: string, seq: number, streams: readonly LogAccess[]): Promise<LogEntry[]> {
  const { rows } = await q.query<{ id: string; entry: LogEntry }>(
    `select l.id, l.entry from unnest($3::text[], $4::text[]) as s(stream, member_id)
     join room_log_access a on a.room_id = $1 and a.stream = s.stream and a.member_id = s.member_id and a.seq = $2
     join room_log l on l.room_id = a.room_id and l.id = a.id
     order by a.line_no`,
    [roomId, seq, streams.map((s) => s.stream), streams.map((s) => s.memberId)],
  );
  const seen = new Set<string>();
  return rows.flatMap((r) => (seen.has(r.id) ? [] : (seen.add(r.id), [r.entry])));
}

/** The log rows one op wrote, `<seq>:<index>`, in order. An older archive's trim or a short disk may have kept some out. */
export async function readLogLines(q: Queryable, roomId: string, seq: number): Promise<LogEntry[]> {
  const { rows } = await q.query<{ entry: LogEntry }>(
    `select entry from room_log where room_id = $1 and split_part(id, ':', 1) = $2
     order by split_part(id, ':', 2)::int`,
    [roomId, String(seq)],
  );
  return rows.map((r) => r.entry);
}

/**
 * How far past a receipt's days the sweep waits before deleting it. A lookup
 * reads only rows inside its own days (readReceipts) and gives up within
 * seconds of its arrival, so a row the sweep deletes is one no lookup
 * still running could read, whatever the two clocks say within the hour.
 */
export const RECEIPT_SWEEP_LAG_MS = 60 * 60_000;

/**
 * Receipt retention (docs/design/design-v1-dice.md 1.2): each receipt is
 * kept `receiptDays` from its own time, in either receipt table, whatever
 * other receipts the room holds. The sweep deletes by time alone, a
 * RECEIPT_SWEEP_LAG_MS past that, so it needs nothing from any room and
 * waits for none. A receipt younger than 24 hours is never deleted, so the
 * duplicate rule holds for its whole day. Run daily, and once at start.
 */
export async function pruneReceipts(pool: Pool): Promise<number> {
  const params = [LIMITS.receiptDays, RECEIPT_SWEEP_LAG_MS];
  const live = await pool.query("delete from roll_receipts where at < now() - interval '1 day' * $1 - interval '1 millisecond' * $2", params);
  const retired = await pool.query("delete from roll_receipts_retired where at < now() - interval '1 day' * $1 - interval '1 millisecond' * $2", params);
  return (live.rowCount ?? 0) + (retired.rowCount ?? 0);
}

/** Watermark rows unused for 7 days (design 16.2). Run daily. */
export async function pruneWatermarks(pool: Pool): Promise<number> {
  const result = await pool.query("delete from client_watermarks where updated_at < now() - interval '7 days'");
  return result.rowCount ?? 0;
}

export async function setReadOnly(pool: Pool, roomId: string, readOnly: boolean): Promise<void> {
  await pool.query("update rooms set read_only = $2 where id = $1", [roomId, readOnly]);
}

/** One end of an archive scan: an entry id, split, and whether the id itself is inside. */
export type LogBound = { seq: string; index: number; inclusive: boolean };

/**
 * A pass over one room's archive in id order, numeric by op seq then line
 * index, through rows at or below `maxSeq`: the newest number whose op the
 * committed state the reader captured holds (logHistory.ts HistoryView), so
 * a row committed later, or one a replay failure left out, never meets a
 * state that lacks it.
 */
export type LogScanRange = { roomId: string; maxSeq: number; order: "asc" | "desc"; lower?: LogBound; upper?: LogBound };

/**
 * Opens a cursor named `name` over the ids of a range, on a connection in
 * a transaction. The ids are ordered once, by one sort for the whole pass,
 * and fetched a batch at a time (fetchLogIds) with their entries read by
 * key (readLogEntries), so no batch sorts the room again and no batch holds
 * more than its own rows.
 */
export async function declareLogScan(client: Queryable, name: string, range: LogScanRange): Promise<void> {
  const params: unknown[] = [range.roomId, range.maxSeq];
  const where = ["room_id = $1", "split_part(id, ':', 1)::bigint <= $2"];
  const key = "(split_part(id, ':', 1)::bigint, split_part(id, ':', 2)::int)";
  for (const [bound, op] of [
    [range.lower, ">"],
    [range.upper, "<"],
  ] as const) {
    if (!bound) continue;
    params.push(bound.seq, bound.index);
    where.push(`${key} ${op}${bound.inclusive ? "=" : ""} ($${params.length - 1}::bigint, $${params.length}::int)`);
  }
  const dir = range.order === "asc" ? "asc" : "desc";
  await client.query(
    `declare ${name} no scroll cursor for select id from room_log where ${where.join(" and ")}
     order by split_part(id, ':', 1)::bigint ${dir}, split_part(id, ':', 2)::int ${dir}`,
    params,
  );
}

export async function fetchLogIds(client: Queryable, name: string, n: number): Promise<string[]> {
  const { rows } = await client.query<{ id: string }>(`fetch ${Math.trunc(n)} from ${name}`);
  return rows.map((r) => r.id);
}

/** The entries of `ids`, in that order, read by the archive's key. */
export async function readLogEntries(client: Queryable, roomId: string, ids: readonly string[]): Promise<LogEntry[]> {
  if (ids.length === 0) return [];
  const { rows } = await client.query<{ id: string; entry: LogEntry }>("select id, entry from room_log where room_id = $1 and id = any($2::text[])", [roomId, ids]);
  const byId = new Map(rows.map((r) => [r.id, r.entry]));
  return ids.flatMap((id) => {
    const entry = byId.get(id);
    return entry ? [entry] : [];
  });
}

/**
 * `video` is a video row's facts (docs/design/design-v1-animated-maps.md 9.2),
 * which `withAssetSizes` copies over every field of a map's `video` but its id.
 * Absent for an image.
 */
export type AssetFact = { id: string; roomId: string; kind: "map" | "token" | "handout" | "thumb" | "video" | "sound" | "model"; width: number; height: number; uploaders: string[]; video?: VideoFacts; audio?: SoundFacts };

/** An asset row as loadAssetFacts reads it. */
export type AssetFactRow = { id: string; room_id: string; kind: AssetFact["kind"]; width: number; height: number; uploaders: string[] | null; media?: unknown; video?: unknown; audio?: unknown };

/**
 * The rows behind the asset ids an op names, for the reference checks in
 * canApply (design 8.2), with a video row's facts for `withAssetSizes`.
 * The video columns are read through the row's JSON, which answers null
 * for a column the database does not have, so an image lookup never fails
 * on them.
 */
export async function loadAssetFacts(pool: Queryable, ids: readonly string[]): Promise<Map<string, AssetFact>> {
  const facts = new Map<string, AssetFact>();
  if (ids.length === 0) return facts;
  const { rows } = await pool.query<AssetFactRow>(
    `select a.id, a.room_id, a.kind, a.width, a.height,
       array(select u.member_id from asset_uploaders u where u.asset_id = a.id) as uploaders,
       to_jsonb(a) -> 'media' as media, to_jsonb(a) -> 'video' as video, to_jsonb(a) -> 'audio' as audio
     from assets a where a.id = any($1::uuid[])`,
    [ids],
  );
  for (const r of rows) facts.set(r.id, assetFactOf(r));
  return facts;
}

/**
 * One row's fact. A video's facts are its `media` column, its size and its
 * `video` column's JSON (docs/design/design-v1-animated-maps.md 9.1), held
 * to the protocol's bounds. A sound's are its `audio` column
 * (docs/design/design-v1-music.md 7.2), read by the rule the intake writes
 * it by and serving reads it by (store.ts soundFactsOfRow), so a row means
 * the same to every reader. A row whose facts do not check gets none, so
 * the actor refuses it as it refuses a missing row, and no unchecked number
 * reaches a map or the schedule.
 */
export function assetFactOf(r: AssetFactRow): AssetFact {
  const fact: AssetFact = { id: r.id, roomId: r.room_id, kind: r.kind, width: r.width, height: r.height, uploaders: r.uploaders ?? [] };
  if (r.kind === "sound") {
    const audio = soundFactsOfRow({ kind: r.kind, media: (r.media ?? null) as AssetMedia | null, audio: r.audio ?? null });
    if (audio !== undefined) fact.audio = audio;
    return fact;
  }
  if (r.kind !== "video" || r.video === null || typeof r.video !== "object") return fact;
  const video = checkedVideoFacts({ ...r.video, widthPx: r.width, heightPx: r.height, container: r.media ?? (r.video as { container?: unknown }).container });
  if (video !== undefined) fact.video = video;
  return fact;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Every `assetId` string in a raw op, and a scene's `thumb`, found before
 * the op is parsed, so the rows can be read outside the actor's synchronous
 * pipeline. Only well-formed UUIDs are worth a query. The walk is bounded by
 * the frame size.
 */
export function assetIdsOf(raw: unknown, depth = 0): string[] {
  if (depth > 8 || raw === null || typeof raw !== "object") return [];
  const out: string[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) out.push(...assetIdsOf(item, depth + 1));
    return out;
  }
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if ((key === "assetId" || key === "thumb") && typeof value === "string" && UUID.test(value)) out.push(value.toLowerCase());
    else if (value && typeof value === "object") out.push(...assetIdsOf(value, depth + 1));
  }
  return out;
}
