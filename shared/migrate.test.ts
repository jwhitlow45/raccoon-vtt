import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compareLogIds, readEntity } from "./keys.ts";
import { LIMITS } from "./limits.ts";
import {
  COUNT_OP_VERSION,
  COUNT_SNAPSHOT_VERSION,
  OP_VERSION,
  SNAPSHOT_VERSION,
  TRAP_EDGE_OP_VERSION,
  FALL_ONCE_OP_VERSION,
  fallsOnce,
  SLOTS_SNAPSHOT_VERSION,
  USE_STAMP_OP_VERSION,
  MODELS_OP_VERSION,
  MODELS_SNAPSHOT_VERSION,
  OPPORTUNITY_OP_VERSION,
  CHAT_EDIT_OP_VERSION,
  EDIT_EXPECT_OP_VERSION,
  UNDO_NAMES_OP_VERSION,
  CHECK_PASS_OP_VERSION,
  keepsRoll,
  ONE_ROLL_OP_VERSION,
  TWO_AT_ONCE_OP_VERSION,
  marksChecks,
  resistPasses,
  PARTY_OP_VERSION,
  PARTY_SNAPSHOT_VERSION,
  DM_CHARACTERS_OP_VERSION,
  DM_CHARACTERS_SNAPSHOT_VERSION,
  dmCharacters,
  needsDmCharactersUpgrade,
  KEPT_ROLL_OP_VERSION,
  keptRollsMarked,
  HP_SOURCE_OP_VERSION,
  hpSources,
  dayApartDates,
  OPPORTUNITY_SNAPSHOT_VERSION,
  usesStamped,
  edgePinches,
  trapSettlesNamed,
  healRevivesDead,
  marksHadTurn,
  migrateOp,
  migrateSnapshot,
  oldSrdIdGuards,
  storedSrdId,
  opMigrations,
  oneLinkPerActor,
  resizeStop,
  reviveToOne,
  walksRoutes,
  attaches,
  trapsGoOff,
  syncsFromDdb,
  stopsOnTrap,
  walksOffFromGround,
  hiddenRowsShareNoMount,
  logsByAudience,
  combatUses,
  takesBackTurnOnly,
  seatsFromSnappedBox,
  seatsOnSqueeze,
  standsAcrossBands,
  holderLedgesOnHexes,
  draggedWalkFull,
  followsInSingleFile,
  keepsLairTick,
  boundsRollChanges,
  seatsFromSnappedFull,
  stopsFileApart,
  clockTicks,
  musicQueues,
  musicSetReveals,
  timedEnds,
  followsDaylight,
  floorLinksOps,
  FLOOR_LINKS_OP_VERSION,
  FLOOR_LINKS_SNAPSHOT_VERSION,
  FLOOR_SOURCE_OP_VERSION,
  NUMBERING_OP_VERSION,
  NUMBERING_SNAPSHOT_VERSION,
  OPENINGS_OP_VERSION,
  OPENINGS_SNAPSHOT_VERSION,
  opensOps,
  WALK_TRIM_OP_VERSION,
  WALK_TRIM_SNAPSHOT_VERSION,
  SEALED_IDS_SNAPSHOT_VERSION,
  walksEndWithTurn,
  classChangesWriteLines,
  companionByCopy,
  rollsFromOwnLines,
  meetsNumbers,
  needsNumberingUpgrade,
  seatsApart,
  hiddenTowStands,
  stopsStandClear,
  discoversMap,
  mapDiscoveryUpgrade,
  needsMapDiscoveryUpgrade,
  MAP_DISCOVERY_OP_VERSION,
  MAP_DISCOVERY_SNAPSHOT_VERSION,
  runMigrations,
  snapshotMigrations,
  todaysSrdId,
  withOldSrdIds,
  withTodaysSrdIds,
  type MigrationStep,
} from "./migrate.ts";
import type { Encounter, LogEntry, RoomState } from "./model.ts";
import { opSchema, type Op, type RestoreEntry } from "./protocol.ts";
import { projectArchivedLog, projectState } from "./project.ts";
import { applyOp } from "./reducer.ts";
import { CHANGED_SINCE, guardMatches } from "./reducer/misc.ts";
import { guardHash } from "./reducer/tx.ts";
import { AT, DM, FULL_TILE_BITS, P1, P2, actor, blockOf, character, companionBlock, comparable, entry, env, room, scene, srdImage, template, token } from "./testutil.ts";

/** What the v1 reducer left: today's state without the spot each turn began on. */
function v1Shape(state: RoomState): RoomState {
  const strip = (encounter: Encounter): Encounter => {
    const { turnStart: _spot, ...rest } = encounter;
    return rest;
  };
  return {
    ...state,
    encounter: state.encounter && strip(state.encounter),
    encounterHistory: state.encounterHistory.map((snapshot) => ({ ...snapshot, encounter: strip(snapshot.encounter) })),
  };
}

/** What the v2 reducer left: today's state without paths, and without the seq that names each turn. */
function v2Shape(state: RoomState): RoomState {
  const strip = (encounter: Encounter): Encounter => {
    if (!encounter.turnStart) return encounter;
    const { seq: _seq, ...spot } = encounter.turnStart;
    return { ...encounter, turnStart: spot };
  };
  const tokens = Object.fromEntries(
    Object.entries(state.tokens).map(([id, t]) => {
      const { path: _path, ...rest } = t;
      return [id, rest];
    }),
  );
  return {
    ...state,
    tokens,
    encounter: state.encounter && strip(state.encounter),
    encounterHistory: state.encounterHistory.map((snapshot) => ({ ...snapshot, encounter: strip(snapshot.encounter) })),
  };
}

/** Only the 1 to 2 step, for what it did on its own. */
const toV2 = (op: unknown) => runMigrations(op, 1, 2, opMigrations);

/**
 * The ops a v1 server stored for these DM steps, each "undo" resolved to
 * the restore its stack held, guarded by hashes of the states the v1
 * reducer left. Every op applies to the state before it, as it did then.
 */
function v1Log(start: RoomState, steps: (Op | "undo")[], shape: (state: RoomState) => RoomState = v1Shape): { ops: Op[]; end: RoomState } {
  let state = start;
  const ops: Op[] = [];
  const stack: RestoreEntry[][] = [];
  for (const [i, step] of steps.entries()) {
    const op: Op = step === "undo" ? { t: "sys.restore", entries: stack.pop()!, from: "undo", deps: true } : step;
    const result = applyOp(state, op, DM, env(i + 1));
    assert.ok(result.ok, `v1 step ${i} (${op.t}): ${result.ok ? "" : result.message}`);
    const after = shape(result.state);
    if (step !== "undo") {
      stack.push(result.inverse!.map((e) => (e.expectHash === undefined ? e : { ...e, expectHash: guardHash(e.key, readEntity(after, e.key)) })));
    }
    ops.push(op);
    state = after;
  }
  return { ops, end: state };
}

type Replayed = { ok: true; state: RoomState } | { ok: false; at: number; message: string; state: RoomState };

/** Replays stored ops of a version the way loading a room does, with or without the op migrations. */
function replay(start: RoomState, ops: Op[], migrate: boolean, version = 1): Replayed {
  let state = start;
  for (const [i, stored] of ops.entries()) {
    const op = opSchema.parse(migrate ? migrateOp(stored, version) : stored) as Op;
    const result = applyOp(state, op, DM, env(i + 1));
    if (!result.ok) return { ok: false, at: i, message: result.message, state };
    state = result.state;
  }
  return { ok: true, state };
}

/** A room with three goblins on the player scene, for v1 fights to replay in. */
function fightRoom(): RoomState {
  return room({ tokens: { a: token("a", { x: 1, y: 1 }), b: token("b", { x: 4, y: 1 }), c: token("c", { x: 7, y: 1 }) } });
}

const START: Op = {
  t: "encounter.start",
  entries: [
    { id: "n1", tokenId: "a", value: 15 },
    { id: "n2", tokenId: "b", value: 10 },
    { id: "n3", tokenId: "c", value: 5 },
  ],
};
const NEXT: Op = { t: "encounter.next" };

describe("migrations", () => {
  test("the current versions pass through unchanged", () => {
    const state = room();
    assert.equal(migrateSnapshot(state, SNAPSHOT_VERSION), state);
    const op = { t: "log.chat", text: "x" };
    assert.equal(migrateOp(op, OP_VERSION), op);
  });

  test("a room from before custom monsters gets none, and anything else passes through for the schema to judge", () => {
    const { monsters: _monsters, ...old } = room();
    const migrated = migrateSnapshot(old, 1);
    assert.deepEqual(migrated, room());
    const current = room();
    assert.equal(migrateSnapshot(current, 1), current);
    assert.equal(migrateSnapshot(null, 1), null);
    assert.equal(migrateSnapshot("garbage", 1), "garbage");
  });

  test("a room from before SRD monster images gets none, from either older version", () => {
    const { srdImages: _srdImages, savedEncounters: _saved, ...v2 } = room();
    assert.deepEqual(migrateSnapshot(v2, 2), room());
    const { srdImages: _again, monsters: _monsters, savedEncounters: _savedAgain, ...v1 } = room();
    assert.deepEqual(migrateSnapshot(v1, 1), room());
  });

  test("a room from before saved encounters gets none, and one that has them keeps them", () => {
    const { savedEncounters: _saved, ...v4 } = room();
    assert.deepEqual(migrateSnapshot(v4, 4), room());
    const withOne = room({ savedEncounters: { e1: { id: "e1", rev: 0, name: "Wolves", monsters: [] } } });
    assert.equal(migrateSnapshot(withOne, 4), withOne);
  });

  test("a room from before stamps and lights gets none of them, and nothing else about it changes", () => {
    const { stamps: _stamps, lights: _lights, ...v5 } = room();
    const migrated = migrateSnapshot(v5, 5);
    assert.deepEqual(migrated, room());
    assert.equal(migrated.scenes, v5.scenes, "its scenes read as before, under today's automatic walls");
    const withOne = room({ lights: { l1: { id: "l1", rev: 0, sceneId: "s1", x: 1, y: 1, bright: 20, dim: 20, on: true, walls: true } } });
    assert.equal(migrateSnapshot(withOne, 5), withOne);
  });

  test("a room from before the explored layer gets an empty one, and nothing else about it changes", () => {
    const { exploredTiles: _explored, ...v6 } = room();
    const migrated = migrateSnapshot(v6, 6);
    assert.deepEqual(migrated, room());
    assert.equal(migrated.scenes, v6.scenes, "its scenes read as before: movement not blocked, vision off");
    assert.equal(migrated.tokens, v6.tokens);
    const tile = { sceneId: "s1", tx: 0, ty: 0, rev: 1, bits: "A".repeat(683) + "=" };
    const withOne = room({ exploredTiles: { "s1:0,0": tile } });
    assert.equal(migrateSnapshot(withOne, 6), withOne);
    // Older steps reach it too.
    const { exploredTiles: _again, stamps: _stamps, lights: _lights, ...v5 } = room();
    assert.deepEqual(migrateSnapshot(v5, 5), room());
  });

  test("a room from before wave 5 gets no pages, pins or rolls, and nothing else about it changes (docs/design/design-v1-dm-tools.md 2.3)", () => {
    const { journal: _journal, pins: _pins, rolls: _rolls, ...v7 } = room();
    const migrated = migrateSnapshot(v7, 7);
    assert.deepEqual(migrated, room());
    assert.equal(migrated.meta, v7.meta, "everyone may draw, as before");
    assert.equal(migrated.tokens, v7.tokens);
    const withOne = room({ journal: { pg1: { id: "pg1", rev: 0, title: "P", access: "dm", blocks: [] } } });
    assert.equal(migrateSnapshot(withOne, 7), withOne);
    // Every older version reaches it.
    const { journal: _j, pins: _p, rolls: _r, exploredTiles: _e, stamps: _s, lights: _l, ...v5 } = room();
    assert.deepEqual(migrateSnapshot(v5, 5), room());
  });

  test("a room from before pdf handouts gets no documents, and nothing else about it changes (docs/design/design-v1-pdf-handouts.md 3.8)", () => {
    const { handoutDocs: _docs, ...v8 } = room({ handouts: { h1: { id: "h1", rev: 0, assetId: "a", title: "Letter", to: "all", shownAt: "" } } });
    const migrated = migrateSnapshot(v8, 8);
    assert.deepEqual(migrated, { ...v8, handoutDocs: {} });
    assert.equal(migrated.handouts, v8.handouts, "a stored handout reads as one image, as before");
    const withOne = room({ handoutDocs: { d1: { id: "d1", rev: 0, title: "Strange letter", pages: [{ assetId: "a", width: 1, height: 1 }], createdAt: "" } } });
    assert.equal(migrateSnapshot(withOne, 8), withOne);
    // Every older version reaches it.
    const { handoutDocs: _d, journal: _j, pins: _p, rolls: _r, ...v7 } = room();
    assert.deepEqual(migrateSnapshot(v7, 7), room());
  });

  test("a version 9 snapshot never migrates down to 8, so going back to an older build is a restore (docs/design/design-v1-pdf-handouts.md 3.8)", () => {
    assert.ok(SNAPSHOT_VERSION >= 9);
    assert.throws(() => runMigrations(room(), 9, 8, snapshotMigrations), /down/);
  });

  test("a room from before companion stat blocks gets none, and nothing else about it changes (docs/design/design-v1-companion-stat-blocks.md 3.6)", () => {
    const { companionBlocks: _blocks, ...v9 } = room({ characters: { c1: character("c1") } });
    const migrated = migrateSnapshot(v9, 9);
    assert.deepEqual(migrated, { ...v9, companionBlocks: {} });
    const withOne = room({ characters: { c1: character("c1") }, companionBlocks: { b1: companionBlock("b1", "c1") } });
    assert.equal(migrateSnapshot(withOne, 9), withOne, "a state that has them is left alone");
    // Every older version reaches it.
    const { companionBlocks: _c, handoutDocs: _d, journal: _j, pins: _p, rolls: _r, ...v7 } = room();
    assert.deepEqual(migrateSnapshot(v7, 7), room());
  });

  test("a version 10 snapshot never migrates down to 9, so going back to an older build is a restore (docs/design/design-v1-companion-stat-blocks.md 3.6)", () => {
    assert.ok(SNAPSHOT_VERSION >= 10);
    assert.throws(() => runMigrations(room(), 10, 9, snapshotMigrations), /down/);
  });

  test("a room's stored undo from before wave 5 replays onto the migrated room, its guards matching as they did", () => {
    // A token's guard hashes the token alone, which wave 5 did not change, so the run that stored the undo is today's.
    const live = room({ tokens: { t1: token("t1", { name: "Goblin" }) } });
    const renamed = applyOp(live, { t: "token.update", tokenId: "t1", patch: { name: "Snik" } }, DM, env(1));
    assert.ok(renamed.ok && renamed.inverse);
    const stored = { t: "sys.restore", entries: renamed.inverse, from: "undo", deps: true } as Op;
    // The snapshot from before the ops as a v7 room stored it, migrated as a load does, then the ops replayed.
    const { journal: _journal, pins: _pins, rolls: _rolls, ...v7 } = live;
    let replayed = migrateSnapshot(JSON.parse(JSON.stringify(v7)), 7);
    for (const [seq, op] of [
      [1, { t: "token.update", tokenId: "t1", patch: { name: "Snik" } }],
      [2, { t: "sys.memberRemove", memberId: "p1" }],
      [3, { t: "scene.delete", sceneId: "s2" }],
      [4, stored],
    ] as [number, Op][]) {
      const result = applyOp(replayed, migrateOp(JSON.parse(JSON.stringify(op)), OP_VERSION), DM, env(seq));
      assert.ok(result.ok, `${op.t}: ${result.ok ? "" : result.message}`);
      replayed = result.state;
    }
    assert.equal(replayed.tokens.t1!.name, "Goblin");
    assert.deepEqual(replayed.journal, {});
    assert.deepEqual(replayed.pins, {});
  });

  test("a room from before who may move any token takes the switch's answer: on is every player, off is no one", () => {
    const v3 = (on: boolean | undefined) => {
      const state = room();
      const { playersMoveAny: _new, ...settings } = state.meta.settings;
      return { ...state, meta: { ...state.meta, settings: on === undefined ? settings : { ...settings, playersMoveAnyToken: on } } };
    };
    assert.equal(migrateSnapshot(v3(true), 3).meta.settings.playersMoveAny, "all");
    assert.equal(migrateSnapshot(v3(false), 3).meta.settings.playersMoveAny, "none");
    assert.equal(migrateSnapshot(v3(undefined), 3).meta.settings.playersMoveAny, "none");
    assert.equal("playersMoveAnyToken" in migrateSnapshot(v3(true), 3).meta.settings, false);
    assert.equal(migrateSnapshot(v3(true), 1).meta.settings.playersMoveAny, "all", "from the oldest version too");
    assert.deepEqual(migrateSnapshot(room(), 3), room());
  });

  test("older ops that set the switch, or undo to settings that had it, take the new setting", () => {
    const parses = (op: unknown) => opSchema.safeParse(op).success;
    const on = migrateOp({ t: "room.update", settings: { playersMoveAnyToken: true, skipDefeated: false } }, 1);
    assert.deepEqual(on, { t: "room.update", settings: { skipDefeated: false, playersMoveAny: "all" } });
    assert.ok(parses(on));
    assert.deepEqual(migrateOp({ t: "room.update", settings: { playersMoveAnyToken: false } }, 1), { t: "room.update", settings: { playersMoveAny: "none" } });
    assert.deepEqual(migrateOp({ t: "room.update", settings: { skipDefeated: true } }, 1), { t: "room.update", settings: { skipDefeated: true } });
    assert.deepEqual(migrateOp({ t: "room.update", name: "Crypt" }, 1), { t: "room.update", name: "Crypt" });
    const { playersMoveAny: _new, ...oldSettings } = room().meta.settings;
    const oldMeta = { ...room().meta, settings: { ...oldSettings, playersMoveAnyToken: true } };
    const restore = toV2({
      t: "sys.restore",
      entries: [
        { key: "meta", value: oldMeta, expectHash: "a".repeat(32) },
        { key: "token:t1", value: null, expectHash: "b".repeat(32) },
      ],
      from: "undo",
      deps: true,
    });
    assert.deepEqual(restore, {
      t: "sys.restore",
      entries: [
        { key: "meta", value: { ...oldMeta, settings: { ...oldSettings, playersMoveAny: "all" } } },
        { key: "token:t1", value: null, expectHash: "b".repeat(32) },
      ],
      from: "undo",
      deps: true,
    });
    assert.ok(parses(restore));
    const chat = { t: "log.chat", text: "x" };
    assert.equal(migrateOp(chat, 1), chat);
  });

  test("an older undo of turns advanced replays, though turns now record where they began", () => {
    const start = fightRoom();
    const { ops, end } = v1Log(start, [START, NEXT, NEXT, NEXT, "undo", "undo", NEXT]);

    const raw = replay(start, ops, false);
    assert.ok(!raw.ok);
    assert.equal(raw.at, 4, "the first undo, of the third turn");
    assert.equal(raw.message, CHANGED_SINCE);
    const undo = ops[4] as Extract<Op, { t: "sys.restore" }>;
    const stale = undo.entries.filter((e) => !guardMatches(e, readEntity(raw.state, e.key))).map((e) => e.key);
    assert.deepEqual(stale.sort(), ["encounter", "encounterHistory"], "both the encounter and its history hold a spot they did not");

    const migrated = toV2(undo) as Extract<Op, { t: "sys.restore" }>;
    for (const entry of migrated.entries) {
      assert.equal(entry.expectHash, undefined, `${entry.key} drops its guard`);
      assert.deepEqual(entry.value, undo.entries.find((e) => e.key === entry.key)!.value, `${entry.key} puts back what it did`);
    }

    const replayed = replay(start, ops, true);
    assert.ok(replayed.ok, replayed.ok ? "" : `op ${replayed.at}: ${replayed.message}`);
    assert.deepEqual(comparable(v1Shape(replayed.state)), comparable(end));
    assert.equal(replayed.state.encounter!.turnStart!.tokenId, "b", "the turn advanced after the undos records its spot");
  });

  test("an older undo of a removal that passed the turn on, a turn taken back, or a token deleted on its turn replays", () => {
    const cases: [string, Op][] = [
      ["a removal", { t: "encounter.remove", entryIds: ["n2"] }],
      ["a turn taken back", { t: "encounter.prev" }],
      ["a token deleted", { t: "token.delete", tokenId: "b" }],
    ];
    for (const [name, op] of cases) {
      const start = fightRoom();
      const { ops, end } = v1Log(start, [START, NEXT, NEXT, op, "undo", NEXT]);
      const raw = replay(start, ops, false);
      assert.ok(!raw.ok && raw.at === 4 && raw.message === CHANGED_SINCE, `${name}: refused without the migration`);
      const replayed = replay(start, ops, true);
      assert.ok(replayed.ok, `${name}: ${replayed.ok ? "" : `op ${replayed.at}: ${replayed.message}`}`);
      assert.deepEqual(comparable(v1Shape(replayed.state)), comparable(end), name);
    }
  });

  test("a v1 undo keeps its guards on everything but the meta, the encounter and its history", () => {
    const guarded = { key: "token:t1", value: null, expectHash: "b".repeat(32) };
    const gone = { key: "encounter", value: { rev: 0 }, expectRev: null };
    const restore = toV2({ t: "sys.restore", entries: [guarded, gone, { key: "encounterHistory", value: [], expectHash: "c".repeat(32) }], from: "undo" });
    assert.deepEqual(restore, { t: "sys.restore", entries: [guarded, gone, { key: "encounterHistory", value: [] }], from: "undo" });
  });

  test("a v2 undo drops its guards on tokens, the encounter and its history, and keeps the rest", () => {
    const entries = [
      { key: "token:t1", value: { id: "t1" }, expectHash: "a".repeat(32) },
      { key: "token:t2", value: null, expectRev: null },
      { key: "encounter", value: { rev: 0 }, expectHash: "b".repeat(32) },
      { key: "encounterHistory", value: [], expectHash: "c".repeat(32) },
      { key: "drawing:d1", value: null, expectHash: "d".repeat(32) },
      { key: "meta", value: room().meta, expectHash: "e".repeat(32) },
    ];
    assert.deepEqual(migrateOp({ t: "sys.restore", entries, from: "redo", deps: true }, 2), {
      t: "sys.restore",
      entries: [
        { key: "token:t1", value: { id: "t1" } },
        { key: "token:t2", value: null, expectRev: null },
        { key: "encounter", value: { rev: 0 } },
        { key: "encounterHistory", value: [] },
        { key: "drawing:d1", value: null, expectHash: "d".repeat(32) },
        { key: "meta", value: room().meta, expectHash: "e".repeat(32) },
      ],
      from: "redo",
      deps: true,
    });
    const move = { t: "token.move", tokenId: "t1", x: 2, y: 2 };
    assert.equal(migrateOp(move, 2), move);
  });

  test("a v2 undo of the active creature's moves and of a turn replays, though moves now record a path", () => {
    const start = fightRoom();
    const move = (tokenId: string, x: number): Op => ({ t: "token.move", tokenId, x, y: 1 });
    // A's turn: it moves twice and the DM takes the second back. B's turn: C, not B, is moved and that is taken back, then the turn too.
    const { ops, end } = v1Log(start, [START, NEXT, move("a", 2), move("a", 3), "undo", NEXT, move("c", 9), "undo", "undo"], v2Shape);
    const raw = replay(start, ops, false, 2);
    assert.ok(!raw.ok);
    assert.equal(raw.at, 4, "the undo of a's second move");
    assert.equal(raw.message, CHANGED_SINCE);
    const replayed = replay(start, ops, true, 2);
    assert.ok(replayed.ok, replayed.ok ? "" : `op ${replayed.at}: ${replayed.message}`);
    assert.deepEqual(comparable(v2Shape(replayed.state)), comparable(end));
  });

  test("steps run in order and stop at the target", () => {
    const steps: MigrationStep[] = [
      { from: 1, to: 2, apply: (v) => ({ ...(v as object), a: 1 }) },
      { from: 2, to: 3, apply: (v) => ({ ...(v as object), b: 2 }) },
    ];
    assert.deepEqual(runMigrations({}, 1, 3, steps), { a: 1, b: 2 });
    assert.deepEqual(runMigrations({}, 2, 3, steps), { b: 2 });
    assert.deepEqual(runMigrations({ z: 0 }, 3, 3, steps), { z: 0 });
  });

  test("a version with no path, a downgrade, and a bad step all throw", () => {
    const steps: MigrationStep[] = [{ from: 1, to: 2, apply: (v) => v }];
    assert.throws(() => runMigrations({}, 1, 3, steps), /no migration from version 2/);
    assert.throws(() => runMigrations({}, 3, 1, steps), /down/);
    assert.throws(() => runMigrations({}, 1, 2, [{ from: 1, to: 1, apply: (v) => v }]), /no migration/);
    assert.throws(() => migrateSnapshot({}, 0), /no migration/);
  });
});

describe("op version 5: healing the dead and Revive (docs/design/design-v1-combat-flow.md 4.7)", () => {
  test("the step from 4 returns every op unchanged", () => {
    assert.ok(OP_VERSION >= 5);
    const ops: unknown[] = [
      { t: "actor.hp", target: { tokenId: "g1" }, change: { kind: "heal", amount: 5 } },
      { t: "actor.life", target: { tokenId: "g1" }, life: "alive" },
      { t: "sys.restore", entries: [{ key: "token:g1", value: null, expectHash: "abc" }], from: "undo", deps: true },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 4, 5, opMigrations), op);
  });

  test("healRevivesDead is false for a version 4 op whatever the setting, and otherwise reads absent as on", () => {
    assert.equal(healRevivesDead({ healRevives: true }, 4), false);
    assert.equal(healRevivesDead({}, 4), false);
    assert.equal(healRevivesDead({}, 3), false);
    assert.equal(healRevivesDead({ healRevives: true }, 5), true);
    assert.equal(healRevivesDead({}, 5), true);
    assert.equal(healRevivesDead({}), true, "a live op carries no version");
    assert.equal(healRevivesDead({ healRevives: true }), true);
    assert.equal(healRevivesDead({ healRevives: false }), false);
    assert.equal(healRevivesDead({ healRevives: false }, 5), false);
  });

  test("reviveToOne is false at version 4 and true at 5 and for a live op", () => {
    assert.equal(reviveToOne(4), false);
    assert.equal(reviveToOne(1), false);
    assert.equal(reviveToOne(5), true);
    assert.equal(reviveToOne(undefined), true);
  });
});

describe("op version 6: a resize is not movement (docs/design/design-v1-token-window.md 8.7)", () => {
  test("the step from 5 returns every op unchanged", () => {
    assert.ok(OP_VERSION >= 6);
    const ops: unknown[] = [
      { t: "token.update", tokenId: "g1", patch: { size: "large", x: 3, y: 0 } },
      { t: "token.update", tokenId: "g1", patch: { size: "huge" } },
      { t: "sys.restore", entries: [{ key: "token:g1", value: null, expectHash: "abc" }], from: "undo", deps: true },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 5, 6, opMigrations), op);
    assert.equal(migrateOp(ops[0], 5), ops[0]);
  });

  test("resizeStop is false before version 6, and true at 6 and for a live op", () => {
    assert.equal(resizeStop(5), false);
    assert.equal(resizeStop(1), false);
    assert.equal(resizeStop(6), true);
    assert.equal(resizeStop(undefined), true);
  });
});

describe("op version 6: an actor links one stat block (docs/design/design-v1-companion-stat-blocks.md 3.2 and 3.6)", () => {
  test("the step from 5 returns every op unchanged", () => {
    assert.ok(OP_VERSION >= 6);
    const ops: unknown[] = [
      { t: "token.update", tokenId: "g1", patch: { actor: { srdId: "owl" } } },
      { t: "token.update", tokenId: "g1", patch: { actor: { srdId: "owl", monsterId: null } } },
      { t: "token.update", tokenId: "g1", patch: { size: "large", x: 3, y: 4 } },
      { t: "sys.restore", entries: [{ key: "token:g1", value: null, expectHash: "abc" }], from: "undo", deps: true },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 5, 6, opMigrations), op);
    // Every older version reaches it.
    assert.deepEqual(migrateOp({ t: "log.chat", text: "hi" }, 4), { t: "log.chat", text: "hi" });
  });

  test("oneLinkPerActor is false at version 5 and before, and true at 6 and for a live op", () => {
    assert.equal(oneLinkPerActor(5), false);
    assert.equal(oneLinkPerActor(1), false);
    assert.equal(oneLinkPerActor(6), true);
    assert.equal(oneLinkPerActor(undefined), true);
  });

  test("a version 6 op never migrates down to 5", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 6, 5, opMigrations), /down/);
  });
});

describe("wave 7's one bump: op version 7 and snapshot version 11 (docs/design/design-v1-roll-request.md 7.5)", () => {
  test("is reached, and both steps return what they are given", () => {
    assert.ok(OP_VERSION >= 7);
    assert.ok(SNAPSHOT_VERSION >= 11);
    const ops: unknown[] = [
      { t: "roll.answer", rollId: "r1", target: { tokenId: "g1" }, total: 12 },
      { t: "log.chat", text: "hi" },
      { t: "sys.restore", entries: [{ key: "token:g1", value: null, expectHash: "abc" }], from: "undo", deps: true },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 6, 7, opMigrations), op);
    const state = room();
    assert.equal(runMigrations(state, 10, 11, snapshotMigrations), state);
    // Every older version reaches it.
    assert.deepEqual(migrateOp({ t: "log.chat", text: "hi" }, 4), { t: "log.chat", text: "hi" });
    const { companionBlocks: _c, ...v9 } = room();
    assert.deepEqual(migrateSnapshot(v9, 9), room());
  });

  test("a version 7 op and a version 11 snapshot never migrate down, so going back is the backup's restore", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 7, 6, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 11, 10, snapshotMigrations), /down/);
  });
});

describe("the order setting's bump: op version 8 and snapshot version 12 (docs/design/design-v1-combat-flow.md 11.4)", () => {
  test("is reached, and both steps return what they are given", () => {
    assert.ok(OP_VERSION >= 8);
    assert.ok(SNAPSHOT_VERSION >= 12);
    const ops: unknown[] = [
      { t: "encounter.next" },
      { t: "dice.roll", tag: "t1", to: "dm", rolls: [{ formula: "1d20+2", label: "Initiative", creature: { tokenId: "g1" } }] },
      { t: "sys.restore", entries: [{ key: "encounter", value: null, expectHash: "abc" }], from: "undo", deps: true },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 7, 8, opMigrations), op);
    const state = room();
    assert.equal(runMigrations(state, 11, 12, snapshotMigrations), state);
    assert.deepEqual(migrateOp({ t: "log.chat", text: "hi" }, 4), { t: "log.chat", text: "hi" });
  });

  test("marksHadTurn is false at version 7 and before, and true at 8 and for a live op", () => {
    assert.equal(marksHadTurn(7), false);
    assert.equal(marksHadTurn(1), false);
    assert.equal(marksHadTurn(8), true);
    assert.equal(marksHadTurn(undefined), true);
  });

  test("a version 8 op and a version 12 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 8, 7, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 12, 11, snapshotMigrations), /down/);
  });
});

describe("the Universal VTT mark's bump: op version 9 and snapshot version 13 (docs/design/design-v1-grid-detect.md section 6)", () => {
  test("is reached, and both steps return what they are given", () => {
    assert.ok(OP_VERSION >= 9);
    assert.ok(SNAPSHOT_VERSION >= 13);
    const ops: unknown[] = [
      { t: "scene.create", scene: { id: "s3", name: "Crypt", bounds: { w: 10, h: 10 }, autoWalls: "off" } },
      { t: "encounter.next" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 8, 9, opMigrations), op);
    const state = room();
    assert.equal(runMigrations(state, 12, 13, snapshotMigrations), state);
    assert.deepEqual(migrateOp({ t: "log.chat", text: "hi" }, 4), { t: "log.chat", text: "hi" });
  });

  test("a version 9 op and a version 13 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 9, 8, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 13, 12, snapshotMigrations), /down/);
  });
});

describe("the dragon turtle's id: op version 10 and snapshot version 14", () => {
  const OLD = "dragon-tur-t-le";
  const NEW = "dragon-turtle";
  const renamed = <T>(value: T): T => JSON.parse(JSON.stringify(value).replaceAll(OLD, NEW)) as T;

  /**
   * A room that names the dragon turtle by its old id in every place a room
   * names an SRD monster: its image, a token, a character in its shape, a
   * saved encounter, a companion block, the fight and its history, and an
   * HP line's shapes. A chat line and a token's name mention the old id as
   * text, which stays.
   */
  function oldRoom(): RoomState {
    const turtleRow = entry("e1", { tokenId: "t1", groupKey: OLD });
    const encounter: Encounter = { rev: 2, round: 1, activeEntryId: "e1", entries: [turtleRow, entry("e2", { tokenId: "t2", groupKey: "goblin-warrior" })] };
    const shaped = actor({ srdId: OLD, wildShape: true, hp: { cur: 20, max: 20, temp: 5 }, unshaped: { ac: 12, speeds: { walk: 30 }, shapeTemp: true } });
    return room({
      srdImages: { [OLD]: srdImage(OLD, "img-turtle", { rev: 3 }), "goblin-warrior": srdImage("goblin-warrior", "img-goblin") },
      tokens: {
        t1: token("t1", { name: "Dragon Turtle", actor: { inline: actor({ srdId: OLD }) } }),
        t2: token("t2", { name: `not ${OLD}`, actor: { inline: actor({ srdId: "goblin-warrior" }) } }),
      },
      characters: { c1: character("c1", { actor: shaped }) },
      savedEncounters: { se1: { id: "se1", rev: 1, name: "Shell game", monsters: [{ srdId: OLD, count: 1, inLair: true }, { srdId: "goblin-warrior", count: 3 }] } },
      companionBlocks: { cb1: companionBlock("cb1", "c1", { fromSrd: OLD }) },
      encounter,
      encounterHistory: [{ encounter: { ...encounter, activeEntryId: "e2" }, effects: {}, revealed: [], at: AT }],
      log: [
        { id: "1:0", at: AT, kind: "event", data: { type: "hp", characterId: "c1", change: "temp", amount: 5, revert: { before: { hp: { cur: 20, max: 20, temp: 0 }, life: "alive", deathSaves: { ok: 0, fail: 0 } }, after: { hp: { cur: 20, max: 20, temp: 5 }, life: "alive", deathSaves: { ok: 0, fail: 0 } }, shapeTemp: { before: OLD, after: OLD } } } },
        { id: "2:0", at: AT, kind: "chat", from: "dm1", text: `${OLD} is how the old build spelled it` },
      ],
    } as Partial<RoomState>);
  }

  test("is reached", () => {
    assert.ok(OP_VERSION >= 10);
    assert.ok(SNAPSHOT_VERSION >= 14);
  });

  test("a room that used the old id in every place names the dragon turtle by its new id there, and nothing else changes", () => {
    const old = oldRoom();
    const before = JSON.stringify(old);
    const migrated = migrateSnapshot(JSON.parse(before), 13);
    assert.equal(JSON.stringify(old), before, "the stored value is not changed in place");
    const expected = renamed(old);
    // Text that mentions the old id is text, not an id.
    expected.tokens.t2!.name = `not ${OLD}`;
    expected.log[1]!.text = `${OLD} is how the old build spelled it`;
    // A fight's rows keep the group keys they were stored with, which the tracker reads as today's id (rowGroup).
    expected.encounter = old.encounter;
    expected.encounterHistory = old.encounterHistory;
    assert.deepEqual(migrated, expected);
    assert.deepEqual(Object.keys(migrated.srdImages).sort(), ["dragon-turtle", "goblin-warrior"]);
    assert.deepEqual(migrated.srdImages[NEW], { id: NEW, rev: 3, image: srdImage(NEW, "img-turtle").image });
    assert.equal(migrated.characters.c1!.actor.unshaped?.shapeTemp, true);
  });

  test("a room that never named the dragon turtle is the very same room", () => {
    const state = room({ tokens: { t1: token("t1", { actor: { inline: actor({ srdId: "goblin-warrior" }) } }) }, srdImages: { owlbear: srdImage("owlbear", "img-owl") } });
    assert.equal(runMigrations(state, 13, 14, snapshotMigrations), state);
  });

  test("a room holding both spellings of the image keeps the one the DM picked under the old id", () => {
    const state = room({ srdImages: { [NEW]: srdImage(NEW, "img-crafted"), [OLD]: srdImage(OLD, "img-picked") } });
    const migrated = migrateSnapshot(state, 13);
    assert.deepEqual(migrated.srdImages, { [NEW]: srdImage(NEW, "img-picked") });
  });

  test("every op that names an SRD monster by the old id takes the new one, and still validates", () => {
    const ops = [
      { t: "token.create", token: { id: "t9", sceneId: "s1", kind: "monster", name: "Dragon Turtle", size: "gargantuan", x: 1, y: 1, actor: { inline: actor({ srdId: OLD }) } } },
      { t: "token.update", tokenId: "t1", patch: { actor: { srdId: OLD } } },
      { t: "character.update", characterId: "c1", patch: { actor: { srdId: OLD, wildShape: true } } },
      { t: "character.create", character: { id: "c2", ownerIds: ["p1"], name: "Shelly", size: "medium", actor: actor({ srdId: OLD }) } },
      { t: "monster.setSrdImage", srdId: OLD, image: { icon: "lorc/turtle", color: "#ff6b4a" } },
      { t: "savedEncounter.create", encounter: { id: "se2", name: "Shell game", monsters: [{ srdId: OLD, count: 2 }] } },
      { t: "savedEncounter.update", encounterId: "se1", patch: { monsters: [{ srdId: "goblin-warrior", count: 1 }, { srdId: OLD, count: 1, inLair: true }] } },
      { t: "companionBlock.create", block: { ...blockOf(companionBlock("cb2", "c1")), id: "cb2", characterId: "c1", fromSrd: OLD } },
    ];
    for (const op of ops) {
      const migrated = migrateOp(JSON.parse(JSON.stringify(op)), 9);
      assert.deepEqual(migrated, renamed(op), op.t);
      assert.ok(opSchema.safeParse(migrated).success, `${op.t} validates`);
    }
  });

  test("a live op from a page open across the rename takes the new id too, and one that names none is the very same op", () => {
    const stale: Op = { t: "savedEncounter.create", encounter: { id: "se2", name: "Shell game", monsters: [{ srdId: OLD, count: 2 }] } };
    assert.deepEqual(withTodaysSrdIds(stale), renamed(stale));
    const today: Op = { t: "monster.setSrdImage", srdId: NEW, image: null };
    assert.equal(withTodaysSrdIds(today), today);
  });

  test("an op that names no SRD monster by the old id is the very same op, text and group keys that hold it included", () => {
    const ops: unknown[] = [
      { t: "log.chat", text: `the ${OLD} returns` },
      { t: "token.update", tokenId: "t1", patch: { name: OLD, actor: { srdId: "goblin-warrior" } } },
      { t: "encounter.next" },
      { t: "monster.setSrdImage", srdId: "owlbear", image: null },
      { t: "encounter.start", entries: [{ id: "e1", tokenId: "t1", groupKey: OLD }] },
      { t: "encounter.add", entries: [{ id: "e3", tokenId: "t9", groupKey: OLD }] },
      { t: "encounter.update", entryId: "e1", patch: { groupKey: OLD } },
    ];
    for (const op of ops) {
      assert.equal(runMigrations(op, 9, 10, opMigrations), op);
      assert.equal(withTodaysSrdIds(op as Op), op);
    }
  });

  test("a stored restore takes the new id in its values and in an SRD image's key, and keeps every guard and group key", () => {
    const turtle = token("t1", { actor: { inline: actor({ srdId: OLD }) } });
    const entries = [
      { key: "token:t1", value: turtle, expectHash: "a".repeat(32) },
      { key: "token:t9", value: null, expectRev: 4 },
      { key: `srdImage:${OLD}`, value: srdImage(OLD, "img-turtle"), expectHash: "b".repeat(32) },
      { key: `srdImage:${OLD}`, value: null, expectRev: null },
      { key: "srdImage:owlbear", value: null, expectHash: "c".repeat(32) },
      { key: "encounter", value: { rev: 1, round: 1, activeEntryId: null, entries: [entry("e1", { groupKey: OLD })] }, expectHash: "d".repeat(32) },
      { key: "drawing:d1", value: null, expectHash: "e".repeat(32) },
    ];
    const restore = { t: "sys.restore", entries, from: "undo", deps: true };
    const migrated = migrateOp(JSON.parse(JSON.stringify(restore)), 9);
    const expected = renamed(restore);
    expected.entries[5]!.value = entries[5]!.value;
    assert.deepEqual(migrated, expected);
    assert.deepEqual(
      (migrated as { entries: RestoreEntry[] }).entries.map((e) => e.key),
      ["token:t1", "token:t9", `srdImage:${NEW}`, `srdImage:${NEW}`, "srdImage:owlbear", "encounter", "drawing:d1"],
    );
    const untouched = { t: "sys.restore", entries: [entries[4], entries[6]], from: "redo" };
    assert.equal(runMigrations(untouched, 9, 10, opMigrations), untouched);
  });

  test("a guard stored before op version 10 also matches the entity spelled the old way, and today's guards do not", () => {
    assert.equal(oldSrdIdGuards(9), true);
    assert.equal(oldSrdIdGuards(1), true);
    assert.equal(oldSrdIdGuards(10), false);
    assert.equal(oldSrdIdGuards(undefined), false);
    const turtle = token("t1", { actor: { inline: actor({ srdId: NEW }) } });
    assert.deepEqual(withOldSrdIds("token:t1", turtle), token("t1", { actor: { inline: actor({ srdId: OLD }) } }));
    assert.deepEqual(withOldSrdIds(`srdImage:${NEW}`, srdImage(NEW, "img-turtle")), srdImage(OLD, "img-turtle"));
    const goblin = token("t2", { actor: { inline: actor({ srdId: "goblin-warrior" }) } });
    assert.equal(withOldSrdIds("token:t2", goblin), goblin);
    assert.equal(withOldSrdIds("srdImage:owlbear", null), null);
  });

  test("a fight's group keys are read back as they were stored, whichever spelling they hold, and a v9 op keys a new row as its build did", () => {
    const fight: Encounter = { rev: 1, round: 1, activeEntryId: null, entries: [entry("e1", { tokenId: "t1", groupKey: OLD }), entry("e2", { tokenId: "t2", groupKey: NEW })] };
    assert.equal(withOldSrdIds("encounter", fight), fight);
    const history = [{ encounter: fight, effects: {}, revealed: [], at: AT }];
    assert.equal(withOldSrdIds("encounterHistory", history), history);
    assert.equal(storedSrdId(NEW, 9), OLD);
    assert.equal(storedSrdId(NEW, 10), NEW);
    assert.equal(storedSrdId(NEW, undefined), NEW);
    assert.equal(storedSrdId("goblin-warrior", 9), "goblin-warrior");
    assert.equal(todaysSrdId(OLD), NEW);
    assert.equal(todaysSrdId(NEW), NEW);
  });

  test("a room's v13 snapshot and the v9 ops after it load as one room that names the dragon turtle by its new id, its guards still refusing a real change", () => {
    // What the older build stored: a room with the dragon turtle, then the DM renamed its token, set its image, and undid the rename.
    const live = oldRoom();
    const rename: Op = { t: "token.update", tokenId: "t1", patch: { name: "Old Shelly" } };
    const renamedToken = applyOp(live, rename, DM, env(1));
    assert.ok(renamedToken.ok && renamedToken.inverse);
    const setImage: Op = { t: "monster.setSrdImage", srdId: OLD, image: { icon: "lorc/turtle", color: "#30a46c" } };
    const undo = { t: "sys.restore", entries: renamedToken.inverse, from: "undo", deps: true } as Op;
    const load = (stored: Op[], opVersion: number | undefined): Replayed => {
      let state = migrateSnapshot(JSON.parse(JSON.stringify(live)), 13);
      for (const [i, op] of (JSON.parse(JSON.stringify(stored)) as Op[]).entries()) {
        const result = applyOp(state, opSchema.parse(migrateOp(op, 9)) as Op, DM, { ...env(i + 1), ...(opVersion === undefined ? {} : { opVersion }) });
        if (!result.ok) return { ok: false, at: i, message: result.message, state };
        state = result.state;
      }
      return { ok: true, state };
    };
    const loaded = load([rename, setImage, undo], 9);
    assert.ok(loaded.ok, loaded.ok ? "" : `op ${loaded.at}: ${loaded.message}`);
    const turtle = loaded.state.tokens.t1!;
    assert.equal(turtle.name, "Dragon Turtle");
    assert.deepEqual(turtle.actor, { inline: actor({ srdId: NEW }) });
    assert.deepEqual(loaded.state.srdImages[NEW]?.image, { icon: "lorc/turtle", color: "#30a46c" });
    // Only the fight's group keys still hold the old id, as stored.
    const { encounter: _encounter, encounterHistory: _history, ...rest } = loaded.state;
    assert.equal(JSON.stringify(rest).includes(`"${OLD}"`), false);
    assert.equal(loaded.state.encounter?.entries[0]?.groupKey, OLD);
    // By today's rule the undo's guard hashed a token that named the old id, which the migrated room no longer holds.
    const live10 = load([rename, setImage, undo], undefined);
    assert.ok(!live10.ok);
    assert.deepEqual([live10.at, live10.message], [2, CHANGED_SINCE]);
    // And a guard spelled the old way still refuses when the token really changed since.
    const changed = load([rename, { t: "token.update", tokenId: "t1", patch: { name: "Shelly the Third" } }, undo], 9);
    assert.ok(!changed.ok);
    assert.deepEqual([changed.at, changed.message], [2, CHANGED_SINCE]);
  });

  test("a version 10 op and a version 14 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 10, 9, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 14, 13, snapshotMigrations), /down/);
  });
});

describe("a Druid's known forms: op version 11 and snapshot version 15 (docs/design/design-v1-known-forms.md 3.4 and 3.5)", () => {
  const OLD = "dragon-tur-t-le";
  const NEW = "dragon-turtle";
  const BOTH = [OLD, NEW, "wolf"];

  test("is the version or older", () => {
    assert.ok(OP_VERSION >= 11);
    assert.ok(SNAPSHOT_VERSION >= 15);
  });

  test("both steps return what they are given", () => {
    const ops: unknown[] = [{ t: "character.update", characterId: "c1", patch: { knownForms: ["wolf", "owl"] } }, { t: "encounter.next" }];
    for (const op of ops) assert.equal(runMigrations(op, 10, 11, opMigrations), op);
    const state = room({ characters: { c1: character("c1", { knownForms: ["wolf"] }) } });
    assert.equal(runMigrations(state, 14, 15, snapshotMigrations), state);
  });

  test("a version 11 op and a version 15 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 11, 10, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 15, 14, snapshotMigrations), /down/);
  });

  test("both spellings of the dragon turtle become one known form, the first kept in place, in a live op, a stored op and a snapshot", () => {
    const op: Op = { t: "character.update", characterId: "c1", patch: { knownForms: BOTH } };
    assert.ok(opSchema.safeParse(op).success, "two spellings are two ids to the schema");
    const live = withTodaysSrdIds(op);
    assert.deepEqual(live.t === "character.update" && live.patch.knownForms, [NEW, "wolf"]);
    const stored = migrateOp(JSON.parse(JSON.stringify(op)), 9);
    assert.deepEqual(stored, { ...op, patch: { knownForms: [NEW, "wolf"] } });
    assert.ok(opSchema.safeParse(stored).success, "the stored op still replays");
    const restore = { t: "sys.restore", entries: [{ key: "character:c1", value: character("c1", { knownForms: BOTH }) }] };
    assert.deepEqual((migrateOp(restore, 9) as typeof restore).entries[0]!.value.knownForms, [NEW, "wolf"]);
    const snapshot = migrateSnapshot(room({ characters: { c1: character("c1", { knownForms: [NEW, OLD] }) } }), 13);
    assert.deepEqual(snapshot.characters.c1!.knownForms, [NEW]);
  });

  test("a list that names neither old id is the very same list", () => {
    const op: Op = { t: "character.update", characterId: "c1", patch: { knownForms: [NEW, "wolf"] } };
    assert.equal(withTodaysSrdIds(op), op);
    const state = room({ characters: { c1: character("c1", { knownForms: ["wolf", "owl"] }) } });
    assert.equal(runMigrations(state, 13, 14, snapshotMigrations), state);
  });
});

describe("a player's asks for saves: op version 12 and snapshot version 16 (docs/design/design-v1-player-save-spell.md 5.7)", () => {
  test("came before movement's versions", () => {
    assert.ok(OP_VERSION >= 12);
    assert.ok(SNAPSHOT_VERSION >= 16);
  });

  test("a room from before them starts with no asks, and one that has them keeps them", () => {
    const { casts: _casts, ...before } = room();
    const migrated = runMigrations(before, 15, 16, snapshotMigrations) as RoomState;
    assert.deepEqual(migrated.casts, {});
    const held = room({ casts: { k1: { id: "k1", rev: 1, by: "p1", caster: "t1", sceneId: "s1", spell: "Fireball", area: "a1", at: "2026-10-18T20:00:00.000Z" } } });
    assert.equal(runMigrations(held, 15, 16, snapshotMigrations), held);
  });

  test("the op step returns what it is given, an outcome with no ask among them", () => {
    const ops: unknown[] = [{ t: "actor.outcome", plan: "pl1", targets: [{ target: { tokenId: "t1" }, amount: 3 }] }, { t: "roll.close", rollIds: ["r1"] }];
    for (const op of ops) assert.equal(runMigrations(op, 11, 12, opMigrations), op);
  });

  test("a version 12 op and a version 16 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 12, 11, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 16, 15, snapshotMigrations), /down/);
  });
});

describe("walking routes: op version 13 and snapshot version 17 (docs/design/design-v1-movement.md 6.6)", () => {
  test("came before attached tokens' versions", () => {
    assert.ok(OP_VERSION >= 13);
    assert.ok(SNAPSHOT_VERSION >= 17);
  });

  test("both steps are the identity", () => {
    const state = room();
    assert.equal(runMigrations(state, 16, 17, snapshotMigrations), state);
    const ops: unknown[] = [{ t: "token.move", tokenId: "t1", x: 3, y: 4 }, { t: "build.stairs", sceneId: "s1", cells: ["1,1"], up: "a" }];
    for (const op of ops) assert.equal(runMigrations(op, 12, 13, opMigrations), op);
  });

  test("only ops stored before version 13 replay without the stop fields", () => {
    assert.equal(walksRoutes(12), false);
    assert.equal(walksRoutes(13), true);
    assert.equal(walksRoutes(undefined), true);
  });

  test("a version 13 op and a version 17 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 13, 12, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 17, 16, snapshotMigrations), /down/);
  });
});

describe("attached tokens: op version 14 and snapshot version 18 (docs/design/design-v1-attach.md 8.6)", () => {
  test("came before traps' versions", () => {
    assert.ok(OP_VERSION >= 14);
    assert.ok(SNAPSHOT_VERSION >= 18);
  });

  test("both steps are the identity", () => {
    const state = room();
    assert.equal(runMigrations(state, 17, 18, snapshotMigrations), state);
    const ops: unknown[] = [{ t: "token.move", tokenId: "t1", x: 3, y: 4 }, { t: "encounter.next" }];
    for (const op of ops) assert.equal(runMigrations(op, 13, 14, opMigrations), op);
  });

  test("only ops stored before version 14 replay without what attached tokens write", () => {
    assert.equal(attaches(13), false);
    assert.equal(attaches(14), true);
    assert.equal(attaches(undefined), true);
  });

  test("a version 14 op and a version 18 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 14, 13, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 18, 17, snapshotMigrations), /down/);
  });
});

describe("traps: op version 15 and snapshot version 19 (docs/design/design-v1-traps.md 6.6)", () => {
  test("came before re-sync's versions", () => {
    assert.ok(OP_VERSION >= 15);
    assert.ok(SNAPSHOT_VERSION >= 19);
  });

  test("a version 18 room starts with no traps and both trap logs empty, and a version 19 room is kept as it is", () => {
    const { traps: _traps, trapLog: _log, trapSeen: _seen, ...old } = room();
    const migrated = runMigrations(old, 18, 19, snapshotMigrations) as RoomState;
    assert.deepEqual(migrated.traps, {});
    assert.deepEqual(migrated.trapLog, []);
    assert.deepEqual(migrated.trapSeen, []);
    assert.deepEqual(migrated, { ...old, traps: {}, trapLog: [], trapSeen: [] });
    const state = room();
    assert.equal(runMigrations(state, 18, 19, snapshotMigrations), state);
  });

  test("the op step is the identity", () => {
    const ops: unknown[] = [{ t: "token.move", tokenId: "t1", x: 3, y: 4 }, { t: "door.set", sceneId: "s1", door: { edge: "1,1,n" }, state: "open" }];
    for (const op of ops) assert.equal(runMigrations(op, 14, 15, opMigrations), op);
  });

  test("only ops stored before version 15 replay without what traps write", () => {
    assert.equal(trapsGoOff(14), false);
    assert.equal(trapsGoOff(15), true);
    assert.equal(trapsGoOff(undefined), true);
  });

  test("a version 15 op and a version 19 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 15, 14, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 19, 18, snapshotMigrations), /down/);
  });
});

describe("re-sync from D&D Beyond: op version 16 and snapshot version 20 (docs/design/design-v1-resync.md 4)", () => {
  test("came before follow-up batch 20's op version", () => {
    assert.ok(OP_VERSION >= 16);
    assert.ok(SNAPSHOT_VERSION >= 20);
  });

  test("both steps are the identity, a room whose character holds a record and an op that writes one included", () => {
    const plain = room();
    assert.equal(runMigrations(plain, 19, 20, snapshotMigrations), plain);
    const synced = room({ characters: { bree: character("bree", { ddbSync: { at: AT, base: { level: 5 }, rolls: {} } }) } });
    assert.equal(runMigrations(synced, 19, 20, snapshotMigrations), synced);
    const ops: unknown[] = [
      { t: "token.move", tokenId: "t1", x: 3, y: 4 },
      { t: "character.update", characterId: "bree", patch: { stats: null } },
      { t: "character.update", characterId: "bree", patch: { level: 6, ddbSync: { base: { level: 6 }, rolls: {} } }, expect: { level: "0123456789ab" } },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 15, 16, opMigrations), op);
  });

  test("only ops stored before version 16 replay without what a sync record writes", () => {
    assert.equal(syncsFromDdb(15), false);
    assert.equal(syncsFromDdb(16), true);
    assert.equal(syncsFromDdb(undefined), true);
  });

  test("a version 16 op and a version 20 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 16, 15, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 20, 19, snapshotMigrations), /down/);
  });
});

describe("follow-up batch 20: op version 17, snapshot version 20 (docs/design/design-v1-traps.md 6.6, docs/design/design-v1-attach.md 8.6)", () => {
  test("came before follow-up batch 21's op version", () => {
    assert.ok(OP_VERSION >= 17);
    assert.ok(SNAPSHOT_VERSION >= 20);
  });

  test("the op step is the identity", () => {
    const ops: unknown[] = [{ t: "token.move", tokenId: "t1", x: 3, y: 4, route: [[3, 4, 0, 0]] }, { t: "token.moveMany", moves: [{ tokenId: "t1", x: 3, y: 4 }] }];
    for (const op of ops) assert.equal(runMigrations(op, 16, 17, opMigrations), op);
  });

  test("only ops stored before version 17 replay by the old trap stop and the seat start of a walk off a holder", () => {
    for (const gate of [stopsOnTrap, walksOffFromGround]) {
      assert.equal(gate(16), false);
      assert.equal(gate(17), true);
      assert.equal(gate(undefined), true);
    }
  });

  test("a version 17 op never migrates down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 17, 16, opMigrations), /down/);
  });
});

describe("follow-up batch 21: op version 18, snapshot version 20 (docs/design/design-v1-attach.md 7.1 and 8.6)", () => {
  test("came before follow-up batch 23's versions", () => {
    assert.ok(OP_VERSION >= 18);
    assert.ok(SNAPSHOT_VERSION >= 20);
  });

  test("the op step is the identity", () => {
    const ops: unknown[] = [
      { t: "token.attach", tokenId: "bree", to: "horse", kind: "ride", steer: true, x: 4, y: 4, elevation: 0 },
      { t: "encounter.next" },
      { t: "sys.restore", entries: [], from: "undo", deps: true, rides: [{ seq: 3, mount: "horse", rider: "bree" }] },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 17, 18, opMigrations), op);
  });

  test("only ops stored before version 18 let a rider's row some player cannot see lead its mount", () => {
    assert.equal(hiddenRowsShareNoMount(17), false);
    assert.equal(hiddenRowsShareNoMount(18), true);
    assert.equal(hiddenRowsShareNoMount(undefined), true);
  });

  test("a version 18 op never migrates down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 18, 17, opMigrations), /down/);
  });
});

describe("follow-up batch 23: op version 19, snapshot version 21 (design 7.3, Log)", () => {
  test("came before combat uses' versions", () => {
    assert.ok(OP_VERSION >= 19);
    assert.ok(SNAPSHOT_VERSION >= 21);
  });

  test("the snapshot step is the identity, and a version 21 snapshot never migrates down", () => {
    const state = room();
    state.log = [{ id: "1:0", at: AT, kind: "chat", from: "p1", text: "hi" }];
    assert.equal(runMigrations(state, 20, 21, snapshotMigrations), state);
    assert.throws(() => runMigrations(state, 21, 20, snapshotMigrations), /down/);
  });

  test("the op step is the identity", () => {
    const ops: unknown[] = [
      { t: "log.whisper", to: ["dm1"], text: "psst" },
      { t: "token.move", tokenId: "g1", x: 6, y: 5 },
      { t: "encounter.next" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 18, 19, opMigrations), op);
  });

  test("only ops stored before version 19 keep one ring for every line", () => {
    assert.equal(logsByAudience(18), false);
    assert.equal(logsByAudience(19), true);
    assert.equal(logsByAudience(undefined), true);
  });

  test("a version 19 op never migrates down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 19, 18, opMigrations), /down/);
  });

  /** A full log, and a goblin's turn beside an area hidden from players (sorting first) and one they see. */
  function full(): RoomState {
    const state = room();
    state.tokens.g1 = token("g1", { name: "Goblin", number: 1, x: 2, y: 5 });
    state.templates.aglyph = template("aglyph", { shape: "sphere", size: 10, origin: { x: 6.5, y: 5.5, z: 0 }, spell: "Glyph", visibility: "dm", ownerId: "dm1", triggers: ["enter"] });
    state.templates.web = template("web", { shape: "cube", size: 10, origin: { x: 6, y: 5, z: 0 }, spell: "Web", ownerId: "dm1", triggers: ["enter"] });
    state.encounter = { rev: 0, round: 1, activeEntryId: "e-g1", entries: [entry("e-g1", { tokenId: "g1", value: 15 })] };
    state.log = Array.from({ length: 200 }, (_, i) => ({ id: `1:${i}`, at: AT, kind: "chat" as const, from: "p1", text: `m${i}` }));
    return state;
  }

  test("an op stored before version 19 replays to the lines the archive holds from it, and a later one keeps the rings", () => {
    const moveIn: Op = { t: "token.move", tokenId: "g1", x: 6, y: 5 };
    const whisper: Op = { t: "log.whisper", to: ["p1"], text: "Roll Wisdom." };
    const stored = applyOp(full(), moveIn, DM, { ...env(2), opVersion: 18 });
    assert.ok(stored.ok);
    // As the build before the rings wrote them: in order, in the one ring of 200, the oldest chat lines pushed out.
    assert.deepEqual(stored.log.map((e) => e.id), ["2:0", "2:1"]);
    assert.deepEqual(stored.state.log.slice(0, 2).map((e) => e.id), ["1:2", "1:3"]);
    const old = applyOp(stored.state, whisper, DM, { ...env(3), opVersion: 18 });
    assert.ok(old.ok);
    assert.equal(old.state.log[0]!.id, "1:3", "a whisper pushed out a chat line then");
    // Live, the same ops keep each audience apart.
    const live = applyOp(full(), moveIn, DM, env(2));
    assert.ok(live.ok);
    assert.deepEqual(live.log.map((e) => e.id), ["2:900000", "2:0"]);
    const after = applyOp(live.state, whisper, DM, env(3));
    assert.ok(after.ok);
    assert.equal(after.state.log.filter((e) => e.kind === "chat").length, 199, "the move's Web line pushed out one, the glyph's and the whisper none");
    // A room replayed across the change: the stored op by its rule, the next by today's.
    const across = applyOp(stored.state, whisper, DM, env(3));
    assert.ok(across.ok);
    assert.equal(across.state.log.filter((e) => e.kind === "chat").length, 198);
    assert.deepEqual(projectState(across.state, P2, { sceneId: "s1" }).log, projectState(stored.state, P2, { sceneId: "s1" }).log, "the whisper to P1 changed nothing P2 holds");
  });

  test("a room from before the rings loads with every line its viewers held", () => {
    // The one ring of 200 held lines of every audience: whispers, the DM's notes and the rest.
    const state = room();
    state.tokens.g1 = token("g1", { name: "Goblin", visibility: "dm" });
    state.log = Array.from({ length: 200 }, (_, i) =>
      i % 4 === 0
        ? { id: `${i + 1}:0`, at: AT, kind: "whisper" as const, from: "p1", to: ["dm1"], text: "psst" }
        : i % 4 === 1
          ? { id: `${i + 1}:0`, at: AT, kind: "event" as const, data: { type: "teleport" as const, tokenId: "g1", past: "wall" as const } }
          : { id: `${i + 1}:0`, at: AT, kind: "chat" as const, from: "p2", text: "hi" },
    );
    const loaded = migrateSnapshot(JSON.parse(JSON.stringify(state)), 20);
    for (const viewer of [DM, P1, P2]) {
      assert.deepEqual(projectState(loaded, viewer, { sceneId: "s1" }).log, state.log.filter((e) => e.kind !== "whisper" || viewer.role === "dm" || viewer.memberId === "p1").filter((e) => viewer.role === "dm" || e.kind !== "event"), viewer.memberId);
    }
    // Its first new line of each audience drops only what that audience's own bound says: the chat line nothing, and
    // the whisper the oldest of the 50 between P1 and the DM.
    let next = loaded;
    for (const [i, op] of ([{ t: "log.chat", text: "back" }, { t: "log.whisper", to: ["dm1"], text: "again" }] as Op[]).entries()) {
      const r = applyOp(next, op, P1, env(300 + i));
      assert.ok(r.ok);
      next = r.state;
    }
    const kept = new Set(next.log.map((e) => e.id));
    assert.deepEqual(loaded.log.filter((e) => !kept.has(e.id)).map((e) => e.id), ["1:0"]);
    assert.equal(next.log.length, 201);
  });

  test("a room from before the rings with more whispers and DM lines than their bounds keeps every line within reach", () => {
    const whisper = (i: number) => ({ id: `${i + 1}:0`, at: AT, kind: "whisper" as const, from: i % 4 === 0 ? "p1" : "dm1", to: [i % 4 === 0 ? "dm1" : "p1"], text: "psst" });
    const note = (i: number) => ({ id: `${i + 1}:0`, at: AT, kind: "event" as const, data: { type: "teleport" as const, tokenId: "g1", past: "wall" as const } });
    const chat = (i: number) => ({ id: `${i + 1}:0`, at: AT, kind: "chat" as const, from: "p2", text: "hi" });
    const layouts: [string, (i: number) => LogEntry][] = [
      // 60 whispers between P1 and the DM, 110 of the DM's notes, and 30 chat lines.
      ["whispers first", (i) => (i < 120 && i % 2 === 0 ? whisper(i) : i < 170 ? note(i) : chat(i))],
      // 120 of the DM's notes among 80 chat lines.
      ["the DM's notes among chat", (i) => (i % 5 < 3 ? note(i) : chat(i))],
    ];
    for (const [name, line] of layouts) {
      const state = room();
      state.tokens.g1 = token("g1", { name: "Goblin", visibility: "dm", actor: { inline: actor({ hp: { cur: 1_000, max: 1_000, temp: 0 } }) } });
      state.log = Array.from({ length: 200 }, (_, i) => line(i));
      // Ops wrote every line to the archive as they came, so a line before a live log reaches its viewer from there.
      const archive = [...state.log];
      let next = migrateSnapshot(JSON.parse(JSON.stringify(state)), 20);
      for (let i = 0; i < 40; i++) {
        const r = applyOp(next, i % 2 === 0 ? { t: "log.whisper", to: ["dm1"], text: `more ${i}` } : { t: "log.chat", text: `back ${i}` }, P1, env(300 + i));
        assert.ok(r.ok);
        archive.push(...r.log);
        next = r.state;
      }
      // An old room held 200 lines in all, so the DM's own hits on the goblin since bring their lines past the ring's bound.
      for (let i = 0; i < 100; i++) {
        const r = applyOp(next, { t: "actor.damageMany", hits: [{ target: { tokenId: "g1" }, amount: 1 }] }, DM, env(400 + i));
        assert.ok(r.ok);
        archive.push(...r.log);
        next = r.state;
      }
      assert.ok(archive.filter((e) => e.kind === "event").length > LIMITS.dmLogLines, name);
      for (const viewer of [DM, P1, P2]) {
        const live = projectState(next, viewer, { sceneId: "s1" }).log;
        const readable = projectArchivedLog(next, archive, viewer, { sceneId: "s1" });
        const first = live[0]!.id;
        const pages = readable.filter((e) => compareLogIds(e.id, first) < 0);
        assert.deepEqual([...pages, ...live].map((e) => e.id), readable.map((e) => e.id), `${name}, ${viewer.memberId}: the archive's pages and the live log together hold every line`);
      }
    }
  });
});

describe("combat uses: op version 20, snapshot version 22 (docs/design/design-v1-combat-controls.md 3.6)", () => {
  test("came before class resources from D&D Beyond", () => {
    assert.ok(SNAPSHOT_VERSION >= 22);
  });

  test("the snapshot step is the identity, a room holding every new field included", () => {
    const plain = room();
    assert.equal(runMigrations(plain, 21, 22, snapshotMigrations), plain);
    const held = room({
      characters: {
        bree: character("bree", {
          resources: [{ id: "rage", name: "Rage", max: 3, used: 1, reset: "shortOne", preset: "rage", level: 3, atLevel: 3 }],
          actor: actor({ uses: { "actions:fire-breath": { kind: "recharge", name: "Fire Breath", used: 1, max: 1, min: 5 } }, hurt: ["fire"], turnRecord: { id: 4, entryId: "e1", round: 1, hp: 10, life: "alive" } }),
        }),
      },
    });
    assert.equal(runMigrations(held, 21, 22, snapshotMigrations), held);
    assert.throws(() => runMigrations(held, 22, 21, snapshotMigrations), /down/);
  });

  test("the op step is the identity", () => {
    const ops: unknown[] = [
      { t: "encounter.next" },
      { t: "actor.use", target: { tokenId: "g1" }, use: { kind: "resist" } },
      { t: "actor.deathRoll", tag: "r1", target: { characterId: "bree" }, record: 4 },
      { t: "encounter.update", entryId: "e1", patch: { inLair: true }, counts: { actionsMax: 4, resistMax: 4 } },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 19, 20, opMigrations), op);
  });

  test("only ops stored before version 20 replay without what combat uses write", () => {
    assert.equal(combatUses(19), false);
    assert.equal(combatUses(20), true);
    assert.equal(combatUses(undefined), true);
  });

  test("a version 20 op never migrates down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 20, 19, opMigrations), /down/);
  });
});

describe("Previous takes back only the turn: op version 21 (design 9.4)", () => {
  test("came before class resources from D&D Beyond, and kept the snapshot version", () => {
    assert.ok(OP_VERSION >= 21);
    assert.ok(SNAPSHOT_VERSION >= 22);
  });

  test("the op step is the identity", () => {
    const ops: unknown[] = [{ t: "encounter.next" }, { t: "encounter.prev", from: { entry: "e1", round: 2 } }, { t: "encounter.add", entries: [{ id: "e9", value: 12 }] }];
    for (const op of ops) assert.equal(runMigrations(op, 20, 21, opMigrations), op);
  });

  test("only ops stored before version 21 put back the whole encounter", () => {
    assert.equal(takesBackTurnOnly(20), false);
    assert.equal(takesBackTurnOnly(21), true);
    assert.equal(takesBackTurnOnly(undefined), true);
  });

  test("a version 21 op never migrates down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 21, 20, opMigrations), /down/);
  });
});

describe("class resources from D&D Beyond: op version 22, snapshot version 23 (docs/design/design-v1-ddb-resources.md 5)", () => {
  test("brought op version 22 and snapshot version 23", () => {
    assert.ok(opMigrations.some((s) => s.from === 21 && s.to === 22));
    assert.ok(snapshotMigrations.some((s) => s.from === 22 && s.to === 23));
  });

  test("the snapshot step is the identity, a room with a record's resource part and an r: marker included", () => {
    const plain = room();
    assert.equal(runMigrations(plain, 22, 23, snapshotMigrations), plain);
    const record = { at: "2026-10-24T10:00:00.000Z", base: {}, rolls: {}, res: { "0123456789ab": { k: "r:0123456789ab", h: "ba9876543210" } }, gone: ["w:aaaaaaaaaaaa", "r:bbbbbbbbbbbb"] };
    const held = room({ characters: { bree: character("bree", { ddbSync: record, resources: [{ id: "rage", name: "Rage", max: 3, used: 1, reset: "shortOne" }] }) } });
    assert.equal(runMigrations(held, 22, 23, snapshotMigrations), held);
    assert.throws(() => runMigrations(held, 23, 22, snapshotMigrations), /down/);
  });

  test("the op step is the identity, an update with a count spent and the resources expect included", () => {
    const ops: unknown[] = [
      { t: "character.update", characterId: "bree", patch: { resources: [{ id: "rage", name: "Rage", max: 3, used: 2, reset: "shortOne" }] }, expect: { resources: "0123456789ab" } },
      { t: "character.update", characterId: "bree", patch: { resources: [{ id: "rage", name: "Rage", max: 3, reset: "shortOne" }] } },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 21, 22, opMigrations), op);
  });

  test("a version 22 op never migrates down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 22, 21, opMigrations), /down/);
  });
});

describe("per-player vision: op version 23, snapshot version 24 (docs/design/design-v1-per-player-vision.md 6.7)", () => {
  test("brought op version 23 and snapshot version 24", () => {
    assert.ok(OP_VERSION >= 23);
    assert.ok(SNAPSHOT_VERSION >= 24);
    assert.ok(opMigrations.some((s) => s.from === 22 && s.to === 23));
    assert.ok(snapshotMigrations.some((s) => s.from === 23 && s.to === 24));
  });

  test("a version 23 room gets an empty holder list and holder layers, and nothing else about it changes", () => {
    const { holders: _holders, exploredBy: _exploredBy, ...v23 } = room({ scenes: { s1: { ...room().scenes.s1!, vision: { on: true, light: "dark" } } } });
    const migrated = runMigrations(structuredClone(v23), 23, 24, snapshotMigrations) as RoomState;
    assert.deepEqual(migrated, { ...v23, holders: {}, exploredBy: {} });
    assert.deepEqual(migrateSnapshot(structuredClone(v23), 23), migrated);
    // Every scene stays a whole-party one: no scene of a v23 room is per player.
    assert.ok(Object.values(migrated.scenes).every((s) => s.vision?.perPlayer === undefined));
  });

  test("a room that has both already is the very same room", () => {
    const current = room();
    assert.equal(runMigrations(current, 23, 24, snapshotMigrations), current);
    assert.equal(runMigrations(null, 23, 24, snapshotMigrations), null);
  });

  test("the op step is the identity, a vision patch, an explore and a pick of holders included", () => {
    const ops: unknown[] = [
      { t: "scene.update", sceneId: "s1", patch: { vision: { on: true, light: "dark" } } },
      { t: "sys.explore", sceneId: "s1", tiles: [] },
      { t: "log.chat", text: "hi" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 22, 23, opMigrations), op);
  });

  test("a version 23 op and a version 24 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 23, 22, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 24, 23, snapshotMigrations), /down/);
  });
});

describe("hex grids, phase H1: op version 24, snapshot version 25 (docs/design/design-v1-hex-grids.md section 7)", () => {
  test("brought op version 24 and snapshot version 25", () => {
    assert.ok(OP_VERSION >= 24);
    assert.ok(SNAPSHOT_VERSION >= 25);
    assert.ok(opMigrations.some((s) => s.from === 23 && s.to === 24));
    assert.ok(snapshotMigrations.some((s) => s.from === 24 && s.to === 25));
  });

  test("the snapshot step is the identity, a room with a hex scene, its default and every stamp included", () => {
    const plain = room();
    assert.equal(runMigrations(plain, 24, 25, snapshotMigrations), plain);
    assert.equal(migrateSnapshot(plain, 24), plain);
    const hex = room({
      meta: { ...room().meta, settings: { ...room().meta.settings, newScenes: "hexRows" } },
      scenes: { s1: { ...room().scenes.s1!, gridShape: "hexColumns" }, s2: room().scenes.s2! },
      templates: { a1: template("a1", { shape: "emanation", footprint: { w: 2, h: 2, elevation: 0, height: 10, size: "large" } }) },
    });
    assert.equal(runMigrations(hex, 24, 25, snapshotMigrations), hex);
  });

  test("the op step is the identity, a create, a switch, a default and a stationary footprint included", () => {
    const ops: unknown[] = [
      { t: "scene.create", scene: { id: "s9", name: "Mat", bounds: { w: 30, h: 20 }, gridShape: "hexRows" } },
      { t: "scene.update", sceneId: "s1", patch: { gridShape: "squares" } },
      { t: "room.update", settings: { newScenes: "hexColumns" } },
      {
        t: "template.create",
        template: { id: "a1", sceneId: "s1", shape: "emanation", size: 10, origin: { x: 5, y: 5, z: 0 }, yaw: 0, footprint: { w: 2, h: 2, elevation: 0, height: 10, size: "large" }, includeOrigin: false, color: "#ff0000", ownerId: "dm1", visibility: "all" },
      },
      { t: "log.chat", text: "hi" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 23, 24, opMigrations), op);
    // Each is an op today's protocol takes.
    for (const op of ops) assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
  });

  test("a version 24 op and a version 25 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 24, 23, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 25, 24, snapshotMigrations), /down/);
  });
});

describe("the isometric view: op version 25, snapshot version 26 (docs/design/design-v1-isometric-view.md 7)", () => {
  test("brought op version 25 and snapshot version 26", () => {
    assert.ok(OP_VERSION >= 25);
    assert.ok(SNAPSHOT_VERSION >= 26);
    assert.ok(opMigrations.some((s) => s.from === 24 && s.to === 25));
    assert.ok(snapshotMigrations.some((s) => s.from === 25 && s.to === 26));
  });

  test("the snapshot step is the identity, a scene's suggested view included", () => {
    const plain = room();
    assert.equal(runMigrations(plain, 25, 26, snapshotMigrations), plain);
    assert.equal(migrateSnapshot(plain, 25), plain);
    const suggesting = room({ scenes: { s1: { ...room().scenes.s1!, suggestedView: "isometric" }, s2: room().scenes.s2! } });
    assert.equal(runMigrations(suggesting, 25, 26, snapshotMigrations), suggesting);
  });

  test("the op step is the identity, a suggested view's patch included", () => {
    const ops: unknown[] = [
      { t: "scene.update", sceneId: "s1", patch: { suggestedView: "isometric" } },
      { t: "scene.update", sceneId: "s1", patch: { suggestedView: "topDown", name: "Crypt" } },
      { t: "log.chat", text: "hi" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 24, 25, opMigrations), op);
    assert.deepEqual(migrateOp({ t: "log.chat", text: "hi" }, 24), { t: "log.chat", text: "hi" });
  });

  test("a version 25 op and a version 26 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 25, 24, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 26, 25, snapshotMigrations), /down/);
  });
});

describe("map discovery: op version 26, snapshot version 27 (docs/design/design-v1-map-discovery.md 5.5)", () => {
  test("brought op version 26 and snapshot version 27", () => {
    assert.ok(OP_VERSION >= 26);
    assert.ok(SNAPSHOT_VERSION >= 27);
    assert.equal(MAP_DISCOVERY_OP_VERSION, 26);
    assert.equal(MAP_DISCOVERY_SNAPSHOT_VERSION, 27);
  });

  test("a version 26 room gets empty memory and no marks, whatever its scenes, and nothing else about it changes", () => {
    const explored = room({ scenes: { s1: { ...room().scenes.s1!, fogEnabled: true, vision: { on: true, light: "dark" } }, s2: room().scenes.s2! } });
    const { memory: _m, memoryBy: _b, playedScenes: _p, memoryShared: _s, ...v26 } = explored;
    const migrated = runMigrations(structuredClone(v26), 26, 27, snapshotMigrations) as RoomState;
    // The marks wait for the upgrade step, which runs once replay has recovered every older op (ASTRA-31).
    assert.deepEqual(migrated, { ...v26, memory: {}, memoryBy: {}, playedScenes: {}, memoryShared: {} });
    assert.deepEqual(migrateSnapshot(structuredClone(v26), 26), migrated);
  });

  test("a room that has all four already is the very same room", () => {
    const current = room();
    assert.equal(runMigrations(current, 26, 27, snapshotMigrations), current);
    assert.equal(migrateSnapshot(current, 26), current);
    assert.equal(runMigrations(null, 26, 27, snapshotMigrations), null);
  });

  test("the op step is the identity, and each new field is an op today's protocol takes", () => {
    const ops: unknown[] = [
      { t: "room.setPlayerScene", sceneId: "s2" },
      { t: "room.update", settings: { newScenePlayers: "explore" } },
      { t: "build.paint", sceneId: "s1", terrain: "stone", cells: ["1,1"], forget: true },
      { t: "token.move", tokenId: "t1", x: 2, y: 2, teleport: "unknown" },
      { t: "sys.remember", sceneId: "s1", layers: [{ chunks: [{ cx: 0, cy: 0, set: { cells: { "1,1": null } } }] }] },
      { t: "log.chat", text: "hi" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 25, 26, opMigrations), op);
    for (const op of ops) assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
  });

  test("a version 26 op and a version 27 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 26, 25, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 27, 26, snapshotMigrations), /down/);
  });

  test("only ops of version 26 on, and live ones, write what map discovery adds (MD-R6-1)", () => {
    assert.equal(discoversMap(undefined), true);
    assert.equal(discoversMap(26), true);
    assert.equal(discoversMap(25), false);
    assert.equal(discoversMap(1), false);
    assert.equal(needsMapDiscoveryUpgrade(26), true);
    assert.equal(needsMapDiscoveryUpgrade(1), true);
    assert.equal(needsMapDiscoveryUpgrade(27), false);
  });
});

describe("hex grids, phase H2: op version 27, snapshot version 28 (docs/design/design-v1-hex-grids.md section 7)", () => {
  test("brought op version 27 and snapshot version 28", () => {
    assert.ok(OP_VERSION >= 27);
    assert.ok(SNAPSHOT_VERSION >= 28);
    assert.ok(opMigrations.some((s) => s.from === 26 && s.to === 27));
    assert.ok(snapshotMigrations.some((s) => s.from === 27 && s.to === 28));
  });

  test("the snapshot step is the identity, a hex scene's free walls and stamped difficult ground included", () => {
    const plain = room();
    assert.equal(runMigrations(plain, 27, 28, snapshotMigrations), plain);
    assert.equal(migrateSnapshot(plain, 27), plain);
    const hex = room({
      scenes: { s1: { ...room().scenes.s1!, gridShape: "hexRows" }, s2: room().scenes.s2! },
      buildChunks: {
        "s1:0,0": { sceneId: "s1", cx: 0, cy: 0, rev: 0, cells: {}, edges: {}, walls: [{ id: "abcdefghijkl", a: [1, 0.578125], b: [2, 0.578125], f: { kind: "wall" } }], rough: "d".padEnd(256, "."), grid: "hexRows" },
      },
    });
    assert.equal(runMigrations(hex, 27, 28, snapshotMigrations), hex);
  });

  test("the op step is the identity, and each op H2 takes on hexes is one today's protocol takes", () => {
    const ops: unknown[] = [
      { t: "build.walls", sceneId: "s1", put: [{ id: "abcdefghijkl", a: [1, 0.578125], b: [2, 0.578125], f: { kind: "wall" } }] },
      { t: "build.erase", sceneId: "s1", cells: ["3,21"] },
      { t: "build.rough", sceneId: "s1", cells: ["29,229"], on: true },
      { t: "log.chat", text: "hi" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 26, 27, opMigrations), op);
    for (const op of ops) assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
  });

  test("a version 27 op and a version 28 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 27, 26, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 28, 27, snapshotMigrations), /down/);
  });
});

describe("hex grids, phase H3: op version 28, snapshot version 29 (docs/design/design-v1-hex-grids.md section 7)", () => {
  test("brought op version 28 and snapshot version 29", () => {
    assert.ok(OP_VERSION >= 28);
    assert.ok(SNAPSHOT_VERSION >= 29);
    assert.ok(opMigrations.some((s) => s.from === 27 && s.to === 28));
    assert.ok(snapshotMigrations.some((s) => s.from === 28 && s.to === 29));
  });

  test("the snapshot step is the identity, a hex scene's stamped Reveal room draft included", () => {
    const plain = room();
    assert.equal(runMigrations(plain, 28, 29, snapshotMigrations), plain);
    assert.equal(migrateSnapshot(plain, 28), plain);
    const hex = room({
      scenes: { s1: { ...room().scenes.s1!, gridShape: "hexColumns" }, s2: room().scenes.s2! },
      fogDrafts: { s1: { sceneId: "s1", rev: 0, grid: "hexColumns", ops: [{ id: "f1", mode: "reveal", shape: { kind: "cells", cells: ["3,21", "4,21"] } }] } },
    });
    assert.equal(runMigrations(hex, 28, 29, snapshotMigrations), hex);
    // H2's stairs, on squares by compass letters, come through as they were: a hex stair's facings are new at 29 (HX-8).
    const stairs = room({ buildChunks: { "s1:0,0": { sceneId: "s1", cx: 0, cy: 0, rev: 1, cells: {}, edges: {}, up: "nesw".padEnd(256, "a") } } });
    assert.equal(runMigrations(stairs, 28, 29, snapshotMigrations), stairs);
    assert.equal(migrateSnapshot(stairs, 28), stairs);
  });

  test("the op step is the identity, and each op H3 takes on hexes is one today's protocol takes", () => {
    const ops: unknown[] = [
      { t: "fog.draft", sceneId: "s1", add: [{ id: "f1", mode: "reveal", shape: { kind: "cells", cells: ["3,21", "4,21"] } }] },
      { t: "fog.live", sceneId: "s1", ops: [{ id: "f2", mode: "reveal", shape: { kind: "cells", cells: ["29,229"] } }] },
      { t: "build.stairs", sceneId: "s1", cells: ["3,21"], up: "4" },
      { t: "log.chat", text: "hi" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 27, 28, opMigrations), op);
    for (const op of ops) assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
  });

  test("a version 28 op and a version 29 snapshot never migrate down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 28, 27, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 29, 28, snapshotMigrations), /down/);
  });
});

describe("follow-up batch 35: op version 29, a rider's seat on a squeezing mount on hexes and squares (D-261029-52, D-261029-53)", () => {
  test("retains the op-29 step alongside the later snapshot-30 upgrade", () => {
    assert.ok(OP_VERSION >= 29);
    assert.ok(SNAPSHOT_VERSION >= 30);
    assert.ok(opMigrations.some((s) => s.from === 28 && s.to === 29));
    assert.ok(snapshotMigrations.some((s) => s.from === 29 && s.to === 30));
  });

  test("the op step is the identity, a squeezed riding move on hexes included", () => {
    const ops: unknown[] = [
      { t: "token.move", tokenId: "horse", x: 8.5, y: 4.696152422706632, squeeze: true, route: [[8.5, 4.696152422706632, 1, 0]] },
      { t: "token.detach", tokenId: "brom", x: 10, y: 5.196152422706632, elevation: 0 },
      { t: "token.move", tokenId: "horse", x: 11.5, y: 9.5, squeeze: true },
      { t: "token.detach", tokenId: "brom", x: 14, y: 11, elevation: 0 },
      { t: "log.chat", text: "hi" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 28, 29, opMigrations), op);
    for (const op of ops) assert.equal(migrateOp(op, 28), op);
    for (const op of ops) assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
  });

  test("ops stored before version 29 keep the offset, later and live ops take the seat", () => {
    assert.equal(seatsOnSqueeze(28), false);
    assert.equal(seatsOnSqueeze(1), false);
    assert.equal(seatsOnSqueeze(29), true);
    assert.equal(seatsOnSqueeze(undefined), true);
  });

  test("a version 29 op never migrates down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 29, 28, opMigrations), /down/);
  });
});

describe("follow-up batch 36: op version 30, passengers on a holder that starts its walk squeezed and stands across a stair band (D-261029-56, D-261029-58)", () => {
  test("retains the op-30 step alongside the later snapshot-30 upgrade", () => {
    assert.ok(OP_VERSION >= 30);
    assert.ok(SNAPSHOT_VERSION >= 30);
    assert.ok(opMigrations.some((s) => s.from === 29 && s.to === 30));
    assert.ok(snapshotMigrations.some((s) => s.from === 29 && s.to === 30));
  });

  test("the op step is the identity, a squeezed holder's moves on squares and hexes included", () => {
    const ops: unknown[] = [
      { t: "token.move", tokenId: "mammoth", x: 11.5, y: 9.5, squeeze: true },
      { t: "token.move", tokenId: "mammoth", x: 17, y: 9, route: [[12.5, 9.5, 0, 0], [17, 9, 0, 0]] },
      { t: "token.move", tokenId: "horse", x: 8.5, y: 4.696152422706632, squeeze: true, route: [[8.5, 4.696152422706632, 1, 0]] },
      { t: "token.detach", tokenId: "kira", x: 14, y: 11, elevation: 0 },
      { t: "log.chat", text: "hi" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 29, 30, opMigrations), op);
    for (const op of ops) assert.equal(migrateOp(op, 29), op);
    for (const op of ops) assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
  });

  test("ops stored before version 30 carry a squeezed holder's seats by its stored box, later and live ops by its snapped one", () => {
    assert.equal(seatsFromSnappedBox(29), false);
    assert.equal(seatsFromSnappedBox(1), false);
    assert.equal(seatsFromSnappedBox(30), true);
    assert.equal(seatsFromSnappedBox(undefined), true);
  });

  test("ops stored before version 30 read a stair band's zigzag side as a wall inside a stand, later and live ops do not", () => {
    assert.equal(standsAcrossBands(29), false);
    assert.equal(standsAcrossBands(1), false);
    assert.equal(standsAcrossBands(30), true);
    assert.equal(standsAcrossBands(undefined), true);
  });

  test("a version 30 op never migrates down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 30, 29, opMigrations), /down/);
  });
});

describe("follow-up batch 37: op version 32, a walk off a holder on hexes crosses the raised sides between its hexes, and a dragged creature walks full size (D-261029-170, D-261029-171)", () => {
  test("retains the op-32 step alongside the later snapshot-30 upgrade", () => {
    assert.ok(OP_VERSION >= 32);
    assert.ok(SNAPSHOT_VERSION >= 30);
    assert.ok(opMigrations.some((s) => s.from === 31 && s.to === 32));
    assert.ok(snapshotMigrations.some((s) => s.from === 29 && s.to === 30));
  });

  test("the op step is the identity, a rider's walk off a mount on hexes included", () => {
    const ops: unknown[] = [
      { t: "token.move", tokenId: "bree", x: 9, y: 7.005553499465135, elevation: 0 },
      { t: "token.move", tokenId: "bree", x: 9.5, y: 7.871578903249572, elevation: 0, route: [[8, 7.005553499465135, 0, 0], [9.5, 7.871578903249572, 0, 0]] },
      { t: "token.detach", tokenId: "bree", x: 9, y: 7.005553499465135, elevation: 0 },
      { t: "log.chat", text: "hi" },
    ];
    for (const op of ops) assert.equal(runMigrations(op, 31, 32, opMigrations), op);
    for (const op of ops) assert.equal(migrateOp(op, 31), op);
    for (const op of ops) assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
  });

  test("ops stored before version 32 meet every ledge on a walk off a holder on hexes, later and live ops cross those between its hexes", () => {
    assert.equal(holderLedgesOnHexes(31), false);
    assert.equal(holderLedgesOnHexes(1), false);
    assert.equal(holderLedgesOnHexes(32), true);
    assert.equal(holderLedgesOnHexes(undefined), true);
  });

  test("ops stored before version 32 read a dragged creature's point on its squeezed anchors as squeezed on hexes, later and live ops read it full size", () => {
    assert.equal(draggedWalkFull(31), false);
    assert.equal(draggedWalkFull(1), false);
    assert.equal(draggedWalkFull(32), true);
    assert.equal(draggedWalkFull(undefined), true);
  });

  test("a version 32 op never migrates down", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hi" }, 32, 31, opMigrations), /down/);
  });
});

describe("follow-up batch 39: op version 33", () => {
  test("keeps stored operations unchanged through the identity step", () => {
    assert.ok(OP_VERSION >= 34);
    const op = { t: "vision.holders", sceneId: "s1", on: ["p1"] };
    assert.equal(runMigrations(op, 32, 33, opMigrations), op);
    assert.throws(() => runMigrations(op, 33, 32, opMigrations), /down/);
  });
});

describe("follow-up batch 45: op version 38, single file behind a squeezing holder, its passengers apart, a hidden creature's stand in tow and a trap stop's full stand (D-261101-250, D-261101-251, D-261101-274, review FU45B-ASTRA-10)", () => {
  test("keeps stored operations unchanged through the identity step, and gates each rule at 38", () => {
    assert.ok(OP_VERSION >= 38);
    const op = { t: "token.move", tokenId: "horse", x: 9.5, y: 5.5, squeeze: true, route: [[2.5, 5.5, 1, 0], [9.5, 5.5, 2, 0]] };
    assert.equal(runMigrations(op, 37, 38, opMigrations), op);
    assert.equal(migrateOp(op, 37), op);
    assert.throws(() => runMigrations(op, 38, 37, opMigrations), /down/);
    for (const gate of [followsInSingleFile, seatsApart, hiddenTowStands, stopsStandClear]) {
      assert.deepEqual([gate(1), gate(37), gate(38), gate(undefined)], [false, false, true, true]);
    }
  });
});

describe("follow-up batch 46: op version 39, a row's In lair kept on its token (LAIR-TICK-CARRY)", () => {
  test("keeps stored operations unchanged through the identity step, and gates the tick at 39 with the snapshot at 31", () => {
    assert.ok(OP_VERSION >= 39);
    assert.ok(SNAPSHOT_VERSION >= 31, "a snapshot without the tick is still whole");
    const op = { t: "encounter.update", entryId: "e1", patch: { inLair: true } };
    assert.equal(runMigrations(op, 38, 39, opMigrations), op);
    assert.equal(migrateOp(op, 38), op);
    assert.throws(() => runMigrations(op, 39, 38, opMigrations), /down/);
    assert.deepEqual([keepsLairTick(1), keepsLairTick(38), keepsLairTick(39), keepsLairTick(undefined)], [false, false, true, true]);
  });
});

describe("batch 47: op version 40, Lucky and an added die held to the dice grammar's bounds (FU47-ASTRA-01)", () => {
  test("keeps stored operations unchanged through the identity step, and gates the bounds at 40 with the snapshot at 31", () => {
    assert.ok(OP_VERSION >= 40);
    assert.ok(SNAPSHOT_VERSION >= 31, "no snapshot field changes");
    const op = { t: "roll.change", rollId: "r1", target: { characterId: "c1" }, ask: { id: "a1", on: "t1", reason: "lucky" } };
    assert.equal(runMigrations(op, 39, 40, opMigrations), op);
    assert.equal(migrateOp(op, 39), op);
    assert.throws(() => runMigrations(op, 40, 39, opMigrations), /down/);
    assert.deepEqual([boundsRollChanges(1), boundsRollChanges(39), boundsRollChanges(40), boundsRollChanges(undefined)], [false, false, true, true]);
  });
});

describe("op version 41, seats on a full-size walk carried by the holder's snapped box (RIDER-LED-HALF-SEAT) and a stopped file stepped apart (TRAP-STOP-STACK)", () => {
  test("keeps stored operations unchanged through the identity step, and gates the seats at 41 with the snapshot at 31", () => {
    assert.ok(OP_VERSION >= 41);
    assert.ok(SNAPSHOT_VERSION >= 31, "no snapshot field changes");
    const op = { t: "token.move", tokenId: "mount", x: 6, y: 8 };
    assert.equal(runMigrations(op, 40, 41, opMigrations), op);
    assert.equal(migrateOp(op, 40), op);
    assert.throws(() => runMigrations(op, 41, 40, opMigrations), /down/);
    assert.deepEqual([seatsFromSnappedFull(1), seatsFromSnappedFull(40), seatsFromSnappedFull(41), seatsFromSnappedFull(undefined)], [false, false, true, true]);
    assert.deepEqual([stopsFileApart(1), stopsFileApart(40), stopsFileApart(41), stopsFileApart(undefined)], [false, false, true, true]);
  });
});

describe("op version 42 and snapshot 32, the in-game clock (docs/design/design-v1-calendar.md 6.6)", () => {
  test("keeps stored operations and snapshots unchanged through the identity steps, and gates the clock at 42", () => {
    assert.ok(OP_VERSION >= 42);
    assert.ok(SNAPSHOT_VERSION >= 32);
    const op = { t: "encounter.end" };
    assert.equal(runMigrations(op, 41, 42, opMigrations), op);
    assert.equal(migrateOp(op, 41), op);
    assert.throws(() => runMigrations(op, 42, 41, opMigrations), /down/);
    const state = room();
    assert.equal(runMigrations(state, 31, 32, snapshotMigrations), state);
    assert.throws(() => runMigrations(state, 32, 31, snapshotMigrations), /down/);
    assert.deepEqual([clockTicks(1), clockTicks(41), clockTicks(42), clockTicks(undefined)], [false, false, true, true]);
  });
});

describe("op version 43 and snapshot 33, weather (docs/design/design-v1-weather.md 9.4)", () => {
  test("keeps stored operations and snapshots unchanged through the identity steps, a scene's weather included", () => {
    assert.ok(OP_VERSION >= 43);
    assert.ok(SNAPSHOT_VERSION >= 33);
    const op = { t: "scene.update", sceneId: "s1", patch: { name: "Forest road" } };
    assert.equal(runMigrations(op, 42, 43, opMigrations), op);
    assert.equal(migrateOp(op, 42), op);
    const rainy = { t: "scene.update", sceneId: "s1", patch: { weather: { kind: "rain", heavy: true } } };
    assert.equal(migrateOp(rainy, 43), rainy);
    const state = room({ scenes: { s1: scene("s1", { weather: { kind: "snow", wind: "moderate" } }) } });
    assert.equal(runMigrations(state, 32, 33, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 32), state);
  });

  test("a build at 42 and 32 refuses a room from this one, so it never drops a scene's weather unseen", () => {
    const op = { t: "scene.update", sceneId: "s1", patch: { weather: { kind: "rain" } } };
    assert.throws(() => runMigrations(op, 43, 42, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 33, 32, snapshotMigrations), /down/);
    assert.throws(() => migrateOp(op, OP_VERSION + 1), /down/, "a newer op than this build knows");
    assert.throws(() => migrateSnapshot(room(), SNAPSHOT_VERSION + 1), /down/, "a newer snapshot than this build knows");
  });
});

describe("op version 44 and snapshot 34, snap off for a drag (docs/design/design-v1-snap-off.md 5.7)", () => {
  test("keeps stored operations and snapshots unchanged through the identity steps, a drop between squares included", () => {
    assert.ok(OP_VERSION >= 44);
    assert.ok(SNAPSHOT_VERSION >= 34);
    const op = { t: "token.move", tokenId: "t1", x: 3, y: 3 };
    assert.equal(runMigrations(op, 43, 44, opMigrations), op);
    assert.equal(migrateOp(op, 43), op);
    const free = { t: "token.move", tokenId: "t1", x: 3, y: 3, drawnAt: { x: 3.375, y: 2.625 } };
    assert.equal(migrateOp(free, 44), free);
    const inPlace = { t: "token.update", tokenId: "t1", patch: { drawnAt: null } };
    assert.equal(migrateOp(inPlace, 44), inPlace);
    const state = room({ tokens: { t1: token("t1", { x: 3, y: 3, nudge: { x: 3, y: -3 } }) } });
    assert.equal(runMigrations(state, 33, 34, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 33), state);
  });

  test("a build at 43 and 33 refuses a room from this one, so it never drops a nudge unseen", () => {
    const op = { t: "token.move", tokenId: "t1", x: 3, y: 3, drawnAt: { x: 3.375, y: 3 } };
    assert.throws(() => runMigrations(op, 44, 43, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 34, 33, snapshotMigrations), /down/);
  });
});

describe("op version 45 and snapshot 35, animated maps (docs/design/design-v1-animated-maps.md 9.4)", () => {
  const video = { assetId: "v1", widthPx: 1920, heightPx: 1080, container: "webm", video: "vp09.00.40.08", fps: 30, durationMs: 2000, kbps: 800 } as const;
  const map = { assetId: "a1", widthPx: 1920, heightPx: 1080, cellPx: 64, originPx: { x: 0, y: 0 } };

  test("keeps stored operations and snapshots unchanged through the identity steps, a map's video included", () => {
    assert.ok(OP_VERSION >= 45);
    assert.ok(SNAPSHOT_VERSION >= 35);
    const op = { t: "scene.setMap", sceneId: "s1", map };
    assert.equal(runMigrations(op, 44, 45, opMigrations), op);
    assert.equal(migrateOp(op, 44), op);
    const moving = { t: "scene.setMap", sceneId: "s1", map: { ...map, video } };
    assert.equal(migrateOp(moving, 45), moving);
    const phases = { t: "scene.update", sceneId: "s1", patch: { phases: [{ id: "p1", name: "Day", ...map, video }] } };
    assert.equal(migrateOp(phases, 45), phases);
    const state = room({ scenes: { s1: scene("s1", { map: { ...map, video } }) } });
    assert.equal(runMigrations(state, 34, 35, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 34), state);
  });

  test("a build at 44 and 34 refuses a room from this one, so it never drops a video unseen", () => {
    const op = { t: "scene.setMap", sceneId: "s1", map: { ...map, video } };
    assert.throws(() => runMigrations(op, 45, 44, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 35, 34, snapshotMigrations), /down/);
  });
});

describe("op version 46 and snapshot 36, synced music and sound (docs/design/design-v1-music.md 6.7)", () => {
  test("keeps stored operations and snapshots unchanged through the identity steps, a room without sound included", () => {
    assert.ok(OP_VERSION >= 46);
    assert.ok(SNAPSHOT_VERSION >= 36);
    const op = { t: "scene.update", sceneId: "s1", patch: { name: "Forest road" } };
    assert.equal(runMigrations(op, 45, 46, opMigrations), op);
    assert.equal(migrateOp(op, 45), op);
    const setting = { t: "room.update", settings: { soundNames: true } };
    assert.equal(migrateOp(setting, 46), setting);
    // Absent reads as an empty library and silence everywhere, so an older room needs nothing filled in.
    const state = room();
    assert.equal(runMigrations(state, 35, 36, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 35), state);
  });

  test("a build at 45 and 35 refuses a room from this one, so it never sends players what the DM keeps", () => {
    const op = { t: "music.stop" };
    assert.throws(() => runMigrations(op, 46, 45, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 36, 35, snapshotMigrations), /down/);
  });
});

describe("op version 47 and snapshot 37, turned and stretched videos (docs/design/design-v1-video-turns.md 9)", () => {
  const video = { assetId: "v1", widthPx: 1920, heightPx: 1080, container: "mp4", video: "avc1.640028", fps: 30, durationMs: 2000, kbps: 800 } as const;
  const map = { assetId: "a1", widthPx: 1920, heightPx: 1080, cellPx: 64, originPx: { x: 0, y: 0 } };

  test("keeps stored operations and snapshots unchanged through the identity steps, so a stored video without the fields stays plain", () => {
    assert.ok(OP_VERSION >= 47);
    assert.ok(SNAPSHOT_VERSION >= 37);
    const plain = { t: "scene.setMap", sceneId: "s1", map: { ...map, video } };
    assert.equal(runMigrations(plain, 46, 47, opMigrations), plain);
    assert.equal(migrateOp(plain, 46), plain);
    const turned = { t: "scene.update", sceneId: "s1", patch: { phases: [{ id: "p1", name: "Day", ...map, widthPx: 1080, heightPx: 1920, video: { ...video, turn: 90 } }] } };
    assert.equal(migrateOp(turned, 47), turned);
    const state = room({ scenes: { s1: scene("s1", { map: { ...map, video } }) } });
    assert.equal(runMigrations(state, 36, 37, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 36), state);
  });

  test("a build at 46 and 36 refuses a room from this one, so it never draws a turned video on its side", () => {
    const op = { t: "scene.setMap", sceneId: "s1", map: { ...map, video: { ...video, turn: 90 } } };
    assert.throws(() => runMigrations(op, 47, 46, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 37, 36, snapshotMigrations), /down/);
  });
});

describe("op version 48 and snapshot 38, the queue (docs/design/design-v1-music-player.md 6.5)", () => {
  const run = { run: "r1", playlistId: "pl1", order: ["m2", "m1"], index: 0, repeat: "all", fade: 5, now: { soundId: "m2", at: 1_000 } } as const;
  const sounds = {
    m1: { id: "m1", rev: 0, name: "Tavern", assetId: "a1", ms: 120_000, use: "music" },
    m2: { id: "m2", rev: 0, name: "Road", assetId: "a2", ms: 90_000, use: "music" },
  } as const;

  test("keeps stored operations and snapshots unchanged through the identity steps, a shuffled run included, and gates the queue's rules at 48", () => {
    assert.ok(OP_VERSION >= 48);
    assert.ok(SNAPSHOT_VERSION >= 38);
    const scene = { t: "sound.scene", sceneId: "s1", run: "r2", order: ["m1", "m2"] };
    assert.equal(runMigrations(scene, 47, 48, opMigrations), scene);
    assert.equal(migrateOp(scene, 47), scene);
    const ops = [
      { t: "music.play", run: "r1", playlistId: "pl1", order: ["m2", "m1"], repeat: "all", fade: 5, shuffle: true },
      { t: "music.queue", from: "r1", edit: { t: "shuffle", seed: "s1" } },
      { t: "music.jump", run: "r2", from: "r1", soundId: "m1", ms: 30_000, on: "m2" },
      { t: "playlist.add", id: "pl1", soundId: "m1" },
    ];
    for (const op of ops) assert.equal(migrateOp(op, 48), op);
    const state = room({ sounds, playlists: { pl1: { id: "pl1", rev: 0, name: "Night", sounds: ["m1", "m2"], repeat: "all", fade: 5 } }, playing: { rev: 1, music: { ...run, order: [...run.order], shuffle: true }, loops: {}, effects: [], volume: { music: 100, effects: 100 } } });
    assert.equal(runMigrations(state, 37, 38, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 37), state);
    assert.deepEqual([musicQueues(1), musicQueues(47), musicQueues(48), musicQueues(undefined)], [false, false, true, true]);
  });

  test("a build at 47 and 37 refuses a room from this one, so it never drops a run's Shuffle unseen, and this build refuses a newer one", () => {
    const op = { t: "music.queue", from: "r1", edit: { t: "unshuffle" } };
    assert.throws(() => runMigrations(op, 48, 47, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 38, 37, snapshotMigrations), /down/);
    assert.throws(() => migrateOp(op, OP_VERSION + 1), /down/, "a newer op than this build knows");
    assert.throws(() => migrateSnapshot(room(), SNAPSHOT_VERSION + 1), /down/, "a newer snapshot than this build knows");
  });
});

describe("op version 48: stored ops from before replay by the rules they met (docs/design/design-v1-music-player.md 6.5)", () => {
  const sounds = {
    m1: { id: "m1", rev: 0, name: "Tavern", assetId: "a1", ms: 120_000, use: "music" },
    m2: { id: "m2", rev: 0, name: "Road", assetId: "a2", ms: 90_000, use: "music" },
    m3: { id: "m3", rev: 0, name: "Harbor", assetId: "a3", ms: 100_000, use: "music" },
  } as const;
  /** A v37 room whose players' scene plays Night shuffled. */
  const before = (): RoomState =>
    room({
      sounds: structuredClone(sounds) as RoomState["sounds"],
      playlists: { pl1: { id: "pl1", rev: 0, name: "Night", sounds: ["m1", "m2", "m3"], repeat: "all", fade: 5 } },
      scenes: { s1: scene("s1", { sound: { music: { playlistId: "pl1", repeat: "all", fade: 5, shuffle: true }, loops: [] } }), s2: scene("s2", { order: 1 }) },
      playing: null,
    });
  const stored = { t: "sound.scene", sceneId: "s1", run: "r1", order: ["m2", "m3", "m1"] };
  const at = (seq: number, opVersion?: number) => ({ seq, at: new Date(Date.parse(AT) + seq * 1_000).toISOString(), ...(opVersion !== undefined ? { opVersion } : {}) });
  /** What a version 47 build left after the scene's sound: the run with no Shuffle, which it had no field for. */
  const runOf47 = { run: "r1", playlistId: "pl1", order: ["m2", "m3", "m1"], index: 0, repeat: "all", fade: 5, now: { soundId: "m2", at: Date.parse(AT) + 1_000 + 400 } };

  test("a stored sound.scene of a shuffled scene replays with no Shuffle from a snapshot before it, as a snapshot after it holds, while a live one sets it", () => {
    const replayed = applyOp(migrateSnapshot(before(), 37), opSchema.parse(migrateOp(structuredClone(stored), 47)) as Op, DM, at(1, 47));
    assert.ok(replayed.ok, replayed.ok ? "" : replayed.message);
    assert.deepEqual(replayed.state.playing?.music, runOf47);
    const after = migrateSnapshot({ ...before(), playing: { rev: 1, music: structuredClone(runOf47), loops: {}, effects: [], volume: { music: 100, effects: 100 } } } as RoomState, 37);
    assert.deepEqual(replayed.state.playing, after.playing, "replayed from before or loaded after, the same run");
    // A version 48 op after it meets the same run on both paths: Shuffle off of a run with no flag writes nothing.
    const unshuffle = { t: "music.queue", from: "r1", edit: { t: "unshuffle" } } as Op;
    for (const [name, state] of [["replayed", replayed.state], ["loaded", after]] as const) {
      const r = applyOp(state, unshuffle, DM, at(2, 48));
      assert.ok(r.ok && r.touched.length === 0, `${name}: Shuffle off writes nothing`);
    }
    const live = applyOp(before(), stored as Op, DM, at(1));
    assert.ok(live.ok);
    assert.deepEqual(live.state.playing?.music, { ...runOf47, shuffle: true });
    const at48 = applyOp(before(), stored as Op, DM, at(1, 48));
    assert.ok(at48.ok && at48.state.playing?.music?.shuffle === true);
  });

  test("a delete stored before 48 met the refusal of every queued track, and replays a delete of a sound no run names", () => {
    const playing = applyOp(before(), stored as Op, DM, at(1, 47));
    assert.ok(playing.ok);
    const queued = applyOp(playing.state, { t: "sound.delete", id: "m1" }, DM, at(2, 47));
    assert.ok(!queued.ok, "the queued track's delete was refused, so no such op was stored");
    const now = applyOp(playing.state, { t: "sound.delete", id: "m1" }, DM, at(2, 48));
    assert.ok(now.ok && now.state.playing?.music?.order?.join() === "m2,m3", "from 48 it leaves the order");
  });
});

describe("op version 49, the guarded reveal (docs/design/design-v1-qol.md 6, D-261106-172)", () => {
  test("keeps stored operations unchanged through the identity step, a lift with and without its scene, and the snapshot at 38", () => {
    assert.ok(OP_VERSION >= 49);
    assert.ok(SNAPSHOT_VERSION >= 38, "no state changes shape");
    const plain = { t: "view.blackout", blackout: false };
    assert.equal(runMigrations(plain, 48, 49, opMigrations), plain);
    assert.equal(migrateOp(plain, 48), plain);
    const guarded = { t: "view.blackout", blackout: false, whilePlayersOn: "s2" };
    assert.equal(migrateOp(guarded, 49), guarded);
    assert.ok(opSchema.safeParse(guarded).success);
  });

  test("a build at 48 refuses a room with a version 49 op, so it never reads a guard it would skip", () => {
    const op = { t: "view.blackout", blackout: false, whilePlayersOn: "s2" };
    assert.throws(() => runMigrations(op, 49, 48, opMigrations), /down/);
  });
});

describe("op version 50 and snapshot 39, only DM devices play (docs/design/design-v1-sound-dm-only.md 8)", () => {
  test("keeps stored operations and snapshots unchanged through the identity steps, the switch on and off included", () => {
    assert.ok(OP_VERSION >= 50);
    assert.ok(SNAPSHOT_VERSION >= 39);
    const op = { t: "music.set", fade: 2 };
    assert.equal(runMigrations(op, 49, 50, opMigrations), op);
    assert.equal(migrateOp(op, 49), op);
    for (const on of [true, false]) {
      const setting = { t: "room.update", settings: { soundDmOnly: on } };
      assert.equal(migrateOp(setting, 50), setting);
      assert.ok(opSchema.safeParse(setting).success);
    }
    // Absent reads as off, so an older room needs nothing filled in.
    const state = room();
    assert.equal(runMigrations(state, 38, 39, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 38), state);
  });

  test("gates the next track's 20 s window after a music.set at 50", () => {
    assert.deepEqual([musicSetReveals(1), musicSetReveals(49), musicSetReveals(50), musicSetReveals(undefined)], [false, false, true, true]);
  });

  test("a build at 49 and 38 refuses a room from this one, so it never sends players the sound the switch keeps from them", () => {
    const op = { t: "room.update", settings: { soundDmOnly: true } };
    assert.throws(() => runMigrations(op, 50, 49, opMigrations), /down/);
    const state = room();
    state.meta.settings = { ...state.meta.settings, soundDmOnly: true };
    assert.throws(() => runMigrations(state, 39, 38, snapshotMigrations), /down/);
  });
});

describe("op version 54 and snapshot 41, time spans (docs/design/design-v1-calendar-c2c3.md 4.7)", () => {
  const H = 3_600;
  const clocked = (): RoomState => room({ characters: { bree: character("bree") }, clock: { id: "c1", rev: 1, t: 0, shown: true, calendar: { kind: "days" } } });

  test("keeps stored operations and snapshots unchanged through the identity steps", () => {
    assert.ok(OP_VERSION >= 54);
    assert.ok(SNAPSHOT_VERSION >= 41);
    for (const op of [{ t: "encounter.next" }, { t: "encounter.prev" }, { t: "encounter.end" }, { t: "clock.advance", by: 60 }, { t: "sys.restore", entries: [], from: "undo", saveOutcome: undefined }]) {
      assert.equal(runMigrations(op, 53, 54, opMigrations), op);
      assert.equal(migrateOp(op, 53), op);
    }
    const span = { t: "actor.effect.add", target: { characterId: "bree" }, effect: { id: "x", key: "blessed", duration: { mode: "span", seconds: 600 } } };
    assert.equal(migrateOp(span, 54), span);
    assert.ok(opSchema.safeParse(span).success);
    const state = clocked();
    assert.equal(runMigrations(state, 40, 41, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 40), state);
  });

  test("gates the scan, the Next tick and the Previous filter at 54", () => {
    assert.deepEqual([timedEnds(1), timedEnds(53), timedEnds(54), timedEnds(undefined)], [false, false, true, true]);
    // An older replay of a clock step, a Next, an End and a restore ends nothing, so a hand-made room with a span replays as stored.
    const timed = clocked();
    timed.characters.bree!.actor.effects = [{ id: "x", key: "blessed", ends: { span: 60, at: 60, clock: "c1" } }];
    for (const [op, v] of [[{ t: "clock.advance", by: H }, 53], [{ t: "clock.set", at: H }, 53]] as [Op, number][]) {
      const old = applyOp(timed, op, DM, { ...env(3), opVersion: v });
      assert.ok(old.ok);
      assert.equal(old.state.characters.bree!.actor.effects.length, 1, `${op.t} at ${v}`);
      const now = applyOp(timed, op, DM, { ...env(3), opVersion: 54 });
      assert.ok(now.ok);
      assert.equal(now.state.characters.bree!.actor.effects.length, 0, `${op.t} at 54`);
    }
  });

  test("a build at 53 and 40 refuses a room from this one, so it never sends players a hidden clock's time", () => {
    const op = { t: "actor.effect.add", target: { characterId: "bree" }, effect: { id: "x", key: "blessed", duration: { mode: "span", seconds: 600 } } };
    assert.throws(() => runMigrations(op, 54, 53, opMigrations), /down/);
    assert.throws(() => runMigrations(clocked(), 41, 40, snapshotMigrations), /down/);
  });
});

describe("op version 55 and snapshot 42, time of day light (docs/design/design-v1-calendar-c2c3.md 6.6)", () => {
  const H = 3_600;
  const daylit = (): RoomState => {
    const state = room({ clock: { id: "c1", rev: 1, t: 17 * H + 30 * 60, shown: false, calendar: { kind: "days" }, daylight: { dawn: 5 * H, dusk: 18 * H } } });
    state.scenes.s1 = scene("s1", { vision: { on: false, light: "bright", byClock: true } });
    return state;
  };

  test("keeps stored operations and snapshots unchanged through the identity steps", () => {
    assert.ok(OP_VERSION >= 55);
    assert.ok(SNAPSHOT_VERSION >= 42);
    for (const op of [{ t: "clock.advance", by: 60 }, { t: "scene.update", sceneId: "s1", patch: { vision: { on: true, light: "dim" } } }, { t: "sys.restore", entries: [], from: "undo" }]) {
      assert.equal(runMigrations(op, 54, 55, opMigrations), op);
      assert.equal(migrateOp(op, 54), op);
    }
    for (const op of [{ t: "clock.update", daylight: { dawn: 5 * H, dusk: 19 * H } }, { t: "scene.update", sceneId: "s1", patch: { vision: { on: true, light: "dim", byClock: true } } }]) {
      assert.equal(migrateOp(op, 55), op);
      assert.ok(opSchema.safeParse(op).success);
    }
    const state = daylit();
    assert.equal(runMigrations(state, 41, 42, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 41), state);
  });

  test("gates the pass at 55", () => {
    assert.deepEqual([followsDaylight(1), followsDaylight(54), followsDaylight(55), followsDaylight(undefined)], [false, false, true, true]);
    // An older replay of a step relights nothing, so a hand-made room with the flag replays as stored.
    const old = applyOp(daylit(), { t: "clock.advance", by: H }, DM, { ...env(3), opVersion: 54 });
    assert.ok(old.ok);
    assert.equal(old.state.scenes.s1!.vision!.light, "bright");
    const now = applyOp(daylit(), { t: "clock.advance", by: H }, DM, { ...env(3), opVersion: 55 });
    assert.ok(now.ok);
    assert.equal(now.state.scenes.s1!.vision!.light, "dim");
  });

  test("a build at 54 and 41 refuses a room from this one, so it never tells players a scene follows the clock", () => {
    const op = { t: "clock.update", daylight: { dawn: 5 * H, dusk: 19 * H } };
    assert.throws(() => runMigrations(op, 55, 54, opMigrations), /down/);
    assert.throws(() => runMigrations(daylit(), 42, 41, snapshotMigrations), /down/);
  });
});

describe("op version 57 and snapshot 44, the room count (server/rooms/counted.ts)", () => {
  test("keeps stored operations and snapshots unchanged through the identity steps", () => {
    assert.equal(COUNT_OP_VERSION, 57);
    assert.equal(COUNT_SNAPSHOT_VERSION, 44);
    assert.ok(OP_VERSION >= COUNT_OP_VERSION && SNAPSHOT_VERSION >= COUNT_SNAPSHOT_VERSION);
    for (const op of [{ t: "log.chat", text: "hello" }, { t: "sys.explore", sceneId: "s1", tiles: [] }, { t: "sys.restore", entries: [], from: "undo" }]) {
      assert.equal(runMigrations(op, 56, 57, opMigrations), op);
    }
    const state = room();
    assert.equal(runMigrations(state, 43, 44, snapshotMigrations), state);
  });

  test("a build at 56 and 43 refuses the rows and the snapshot this one writes", () => {
    assert.throws(() => runMigrations({ t: "log.chat", text: "hello" }, 57, 56, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 44, 43, snapshotMigrations), /down/);
  });
});

describe("op version 58 and snapshot 45, stairs and ladders between floors (docs/design/design-v1-floors.md phase 2, 12)", () => {
  const ops = [
    { t: "floorLink.put", link: { id: "l1", pairId: "l2", sceneId: "s1", to: "s2", rect: { x: 1, y: 1, w: 2, h: 2 }, kind: "stairs" } },
    { t: "floorLink.update", linkId: "l1", patch: { locked: true } },
    { t: "floorLink.delete", linkId: "l1" },
    { t: "token.climb", tokenId: "t1", linkId: "l1" },
  ];

  test("keeps stored operations and snapshots unchanged through the identity steps", () => {
    assert.equal(FLOOR_LINKS_OP_VERSION, 58);
    assert.equal(FLOOR_LINKS_SNAPSHOT_VERSION, 45);
    assert.ok(OP_VERSION >= FLOOR_LINKS_OP_VERSION);
    assert.ok(SNAPSHOT_VERSION >= FLOOR_LINKS_SNAPSHOT_VERSION);
    for (const op of [{ t: "floor.order", sceneId: "s1", floors: ["s2", "s1"] }, { t: "token.update", tokenId: "t1", patch: { sceneId: "s2" } }]) {
      assert.equal(runMigrations(op, 57, 58, opMigrations), op);
      assert.equal(migrateOp(op, 57), op);
    }
    for (const op of ops) {
      assert.equal(migrateOp(op, 58), op);
      assert.ok(opSchema.safeParse(op).success, op.t);
    }
    const state = room({ floorLinks: {} });
    assert.equal(runMigrations(state, 44, 45, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 44), state);
  });

  test("the ops refuse a side past 4, two ends with one id, and stairs from a floor to itself", () => {
    const put = (link: object) => ({ t: "floorLink.put", link: { id: "l1", pairId: "l2", sceneId: "s1", to: "s2", rect: { x: 1, y: 1, w: 2, h: 2 }, kind: "stairs", ...link } });
    for (const link of [{ rect: { x: 1, y: 1, w: 5, h: 1 } }, { rect: { x: 1, y: 1, w: 1, h: 0 } }, { pairId: "l1" }, { to: "s1" }, { id: "a b" }, { kind: "lift" }]) {
      assert.equal(opSchema.safeParse(put(link)).success, false, JSON.stringify(link));
    }
    assert.equal(opSchema.safeParse({ t: "floorLink.update", linkId: "l1", patch: {} }).success, false);
    assert.equal(opSchema.safeParse({ t: "floorLink.update", linkId: "l1", patch: { to: "s3" } }).success, false);
  });

  test("gates the fold and the stairs' removal at 58", () => {
    assert.deepEqual([floorLinksOps(1), floorLinksOps(57), floorLinksOps(58), floorLinksOps(undefined)], [false, false, true, true]);
  });

  test("a build at 57 and 44 refuses a room from this one, so it never keeps creatures only stairs let reach a floor", () => {
    assert.throws(() => runMigrations(ops[0], 58, 57, opMigrations), /down/);
    assert.throws(() => runMigrations(room({ floorLinks: {} }), 45, 44, snapshotMigrations), /down/);
  });
});

describe("op version 59, floors from a file or a dungeon (docs/design/design-v1-floors.md phase 3, 3.3)", () => {
  const own = { bounds: { w: 40, h: 30 }, background: "#1b1b20", grid: { show: true, color: "#ffffff", opacity: 0.25, lineWidth: 1 }, autoWalls: "off" };
  const sourced = { t: "scene.create", scene: { id: "n", name: "Tower", bounds: { w: 10, h: 10 } }, floor: { beside: "s1", side: "above", name: "Crypt", own } };
  const blank = { t: "scene.create", scene: { id: "n", name: "Tower", bounds: { w: 10, h: 10 } }, floor: { beside: "s1", side: "above" } };

  test("keeps stored adds unchanged through the identity step, and the snapshot version stays", () => {
    assert.equal(FLOOR_SOURCE_OP_VERSION, 59);
    assert.ok(OP_VERSION >= FLOOR_SOURCE_OP_VERSION);
    assert.equal(snapshotMigrations.find((step) => step.from === FLOOR_LINKS_SNAPSHOT_VERSION)?.to, NUMBERING_SNAPSHOT_VERSION, "no stored record changes shape at 59");
    assert.equal(runMigrations(blank, 58, 59, opMigrations), blank);
    assert.equal(migrateOp(blank, 58), blank);
    assert.equal(migrateOp(sourced, 59), sourced);
    assert.ok(opSchema.safeParse(sourced).success);
  });

  test("a build at 58 refuses an op from this one, so it never replays a sourced add without its settings", () => {
    assert.throws(() => runMigrations(sourced, 59, 58, opMigrations), /down/);
  });
});

describe("op version 60 and snapshot 46, creature numbers the table gives", () => {
  const create = { t: "token.create", token: { id: "g1", sceneId: "s1", kind: "monster", name: "Goblin", size: "medium", x: 1, y: 1, actor: { ref: "c1" }, number: 3 } };
  const update = { t: "token.update", tokenId: "g1", patch: { number: null } };

  test("keeps stored operations and snapshots unchanged through the identity steps, numbers included", () => {
    assert.equal(NUMBERING_OP_VERSION, 60);
    assert.equal(NUMBERING_SNAPSHOT_VERSION, 46);
    assert.ok(OP_VERSION >= NUMBERING_OP_VERSION);
    assert.ok(SNAPSHOT_VERSION >= NUMBERING_SNAPSHOT_VERSION);
    for (const op of [create, update]) {
      assert.equal(runMigrations(op, 59, 60, opMigrations), op);
      assert.equal(migrateOp(op, 59), op);
      assert.ok(opSchema.safeParse(op).success, op.t);
    }
    const meet = { t: "sys.meet", tokenIds: ["g1", "g2"] };
    assert.equal(migrateOp(meet, 60), meet);
    assert.ok(opSchema.safeParse(meet).success);
    const state = room({ numbering: { rev: 1, groups: 1 } });
    assert.equal(runMigrations(state, 45, 46, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 45), state);
  });

  test("gates the meeting rules at 60 and the upgrade below 46", () => {
    assert.deepEqual([meetsNumbers(1), meetsNumbers(59), meetsNumbers(60), meetsNumbers(undefined)], [false, false, true, true]);
    assert.deepEqual([needsNumberingUpgrade(1), needsNumberingUpgrade(45), needsNumberingUpgrade(46)], [true, true, false]);
  });

  test("a build at 59 and 45 refuses a room from this one", () => {
    assert.throws(() => runMigrations(update, 60, 59, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 46, 45, snapshotMigrations), /down/);
  });
});

describe("op version 64 and snapshot 48, openings between floors (docs/design/design-v1-floors.md phase 4, 11)", () => {
  const climb = { t: "token.climb", tokenId: "thorn", linkId: "l1" };
  const put = { t: "floorLink.put", link: { id: "l1", pairId: "l2", sceneId: "s1", to: "s2", rect: { x: 1, y: 1, w: 2, h: 2 }, kind: "stairs" } };
  const opening = { t: "floorLink.put", link: { id: "o1", pairId: "o2", sceneId: "s2", to: "s1", rect: { x: 1, y: 1, w: 8, h: 8 }, kind: "opening" } };
  const settle = { t: "fall.settle", fallId: "120:0" };

  test("keeps stored ops and snapshots unchanged through the identity steps, and the new ops parse", () => {
    assert.equal(OPENINGS_OP_VERSION, 64);
    assert.equal(OPENINGS_SNAPSHOT_VERSION, 48);
    assert.ok(OP_VERSION >= OPENINGS_OP_VERSION);
    assert.ok(SNAPSHOT_VERSION >= OPENINGS_SNAPSHOT_VERSION);
    for (const op of [climb, put]) {
      assert.equal(runMigrations(op, 63, 64, opMigrations), op);
      assert.equal(migrateOp(op, 62), op);
      assert.equal(migrateOp(op, 63), op);
      assert.ok(opSchema.safeParse(op).success, op.t);
    }
    for (const op of [opening, settle]) {
      assert.equal(migrateOp(op, 64), op);
      assert.ok(opSchema.safeParse(op).success, op.t);
    }
    const state = room({ floorLinks: {} });
    assert.equal(runMigrations(state, 47, 48, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 47), state);
  });

  test("gates the openings' passes at 64, so ops stored at 62 and 63 replay as they ran", () => {
    assert.deepEqual([opensOps(1), opensOps(62), opensOps(63), opensOps(64), opensOps(undefined)], [false, false, false, true, true]);
  });

  test("a build at 63 and 47 refuses a room from this one, so it never draws an opening as a ladder", () => {
    assert.throws(() => runMigrations(opening, 64, 63, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 48, 47, snapshotMigrations), /down/);
  });
});

describe("snapshot 50, version 8 ids", () => {
  test("a v49 room is a v50 room as it is, and a build at 49 refuses a v50 snapshot", () => {
    assert.equal(SEALED_IDS_SNAPSHOT_VERSION, 50);
    assert.ok(SNAPSHOT_VERSION >= SEALED_IDS_SNAPSHOT_VERSION);
    assert.ok(OP_VERSION >= FALL_ONCE_OP_VERSION, "no op changes shape");
    const state = room();
    assert.equal(runMigrations(state, 49, 50, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 49), state);
    assert.throws(() => runMigrations(state, 50, 49, snapshotMigrations), /down/);
  });
});

describe("op version 65 and snapshot 49, walks that end with their turn", () => {
  const shown = { kind: "stairs", rect: { x: 1, y: 1, w: 2, h: 2 }, pairRect: { x: 1, y: 1, w: 2, h: 2 } };
  const climb = { tokenId: "thorn", linkId: "l1", rev: 3, made: 12, from: "s1", to: "s2" };
  const fall = { tokenId: "thorn", linkId: "o1", rev: 1, made: 14, from: "s2", to: "s1", fallId: "120:0" };
  const restore = (extra: object) => ({ t: "sys.restore", entries: [{ key: "token:thorn", value: null }], from: "undo", deps: true, ...extra });
  const shed = { t: "sys.shed", lines: ["9:900000", "10:900001", "10:900002"], steps: 2 };

  test("keeps stored ops and snapshots unchanged through the identity steps, and the new op and fields parse", () => {
    assert.equal(WALK_TRIM_OP_VERSION, 65);
    assert.equal(WALK_TRIM_SNAPSHOT_VERSION, 49);
    assert.ok(OP_VERSION >= FALL_ONCE_OP_VERSION);
    assert.ok(SNAPSHOT_VERSION >= WALK_TRIM_SNAPSHOT_VERSION);
    const old = restore({ climb, falls: [fall] });
    assert.equal(runMigrations(old, 64, 65, opMigrations), old);
    assert.equal(migrateOp(old, 64), old);
    for (const op of [old, restore({ climb: { ...climb, shown }, falls: [{ ...fall, shown: { ...shown, kind: "opening", grid: "hexRows" } }] }), shed, { ...shed, lines: [] }, { ...shed, steps: 0 }]) {
      assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    }
    const state = room();
    assert.equal(runMigrations(state, 48, 49, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 48), state);
  });

  test("a shed names something, its lines once each in id order and its steps short of the history's newest", () => {
    for (const op of [
      { ...shed, lines: [], steps: 0 },
      { ...shed, lines: ["10:900001", "9:900000"] },
      { ...shed, lines: ["9:900000", "9:900000"] },
      { ...shed, steps: 20 },
      { ...shed, steps: -1 },
      { ...shed, lines: ["x"] },
      { ...shed, lines: Array.from({ length: LIMITS.dmLogLines + 1 }, (_, i) => `${i + 1}:900000`) },
    ]) {
      assert.equal(opSchema.safeParse(op).success, false, JSON.stringify(op).slice(0, 120));
    }
    assert.ok(opSchema.safeParse({ ...shed, lines: Array.from({ length: LIMITS.dmLogLines }, (_, i) => `${i + 1}:900000`), steps: 19 }).success);
  });

  test("gates every rule of the step at 65, so ops stored at 64 and before replay as they ran", () => {
    for (const gate of [walksEndWithTurn, classChangesWriteLines, companionByCopy, rollsFromOwnLines]) {
      assert.deepEqual([gate(1), gate(63), gate(64), gate(65), gate(undefined)], [false, false, false, true, true], gate.name);
    }
  });

  test("a build at 64 and 48 refuses a room from this one", () => {
    assert.throws(() => runMigrations(shed, 65, 64, opMigrations), /down/);
    assert.throws(() => runMigrations(room(), 49, 48, snapshotMigrations), /down/);
  });
});

describe("the map discovery upgrade step (docs/design/design-v1-map-discovery.md 5.5, ASTRA-31)", () => {
  const scenes = {
    s1: scene("s1", { fogEnabled: true, vision: { on: true, light: "dark" } }),
    s2: scene("s2", { order: 1, fogEnabled: true }),
    s3: scene("s3", { order: 2, fogEnabled: false, vision: { on: true, light: "dim" } }),
    s4: scene("s4", { order: 3, fogEnabled: true, vision: { on: true, light: "bright", perPlayer: true } }),
    s5: scene("s5", { order: 4, fogEnabled: true, vision: { on: false, light: "dark", perPlayer: true } }),
  };

  test("marks every scene there is played, and every scene with fog and party vision on as sharing the room", () => {
    const upgraded = mapDiscoveryUpgrade(room({ scenes }));
    assert.deepEqual(Object.keys(upgraded.playedScenes!).sort(), ["s1", "s2", "s3", "s4", "s5"]);
    for (const [id, mark] of Object.entries(upgraded.playedScenes!)) assert.deepEqual(mark, { sceneId: id, rev: 0 });
    // A fog-only scene, a dimmed whole map and a per-player scene with sight off keep no memory, so share nothing.
    assert.deepEqual(Object.keys(upgraded.memoryShared!).sort(), ["s1", "s4"]);
    assert.deepEqual([upgraded.memory, upgraded.memoryBy], [{}, {}]);
  });

  test("reads the state alone, whatever anyone explored, and changes nothing else", () => {
    const plain = room({ scenes });
    const explored = room({ scenes, exploredTiles: { "s2:0,0": { sceneId: "s2", tx: 0, ty: 0, rev: 0, bits: FULL_TILE_BITS } } });
    const a = mapDiscoveryUpgrade(plain);
    const b = mapDiscoveryUpgrade(explored);
    assert.deepEqual([a.playedScenes, a.memoryShared], [b.playedScenes, b.memoryShared], "no mark reads an explored layer");
    const { playedScenes: _p, memoryShared: _s, ...rest } = a;
    const { playedScenes: _p0, memoryShared: _s0, ...was } = plain;
    assert.deepEqual(rest, was);
    // Twice is once: the same state gives the same marks, so a reload before the next snapshot leaves what the first load did.
    assert.deepEqual(mapDiscoveryUpgrade(a), a);
  });

  test("keeps marks a state already holds, and fills collections a state lacks", () => {
    const { memory: _m, memoryBy: _b, playedScenes: _p, memoryShared: _s, ...bare } = room({ scenes: { s1: scenes.s1 } });
    const upgraded = mapDiscoveryUpgrade(bare as RoomState);
    assert.deepEqual([upgraded.memory, upgraded.memoryBy], [{}, {}]);
    const kept = mapDiscoveryUpgrade(room({ scenes: { s1: scenes.s1 }, playedScenes: { s1: { sceneId: "s1", rev: 3 } } }));
    assert.deepEqual(kept.playedScenes, { s1: { sceneId: "s1", rev: 3 } });
  });
});

describe("op version 66, trap cards per creature and squeezes along the map's edge", () => {
  const named = { t: "actor.outcome", trap: { trapId: "t1", due: 3, tokenIds: ["thorn"] } };

  test("is the identity step at version 66, with room format 50 as before", () => {
    assert.equal(TRAP_EDGE_OP_VERSION, 66);
    assert.ok(OP_VERSION >= TRAP_EDGE_OP_VERSION);
    assert.ok(SNAPSHOT_VERSION >= 50);
    assert.equal(runMigrations(named, 65, 66, opMigrations), named);
    assert.equal(migrateOp(named, 65), named);
    assert.equal(migrateOp(named, 66), named);
  });

  test("gates both rules at 66, so ops stored at 65 and before replay as they ran", () => {
    for (const gate of [trapSettlesNamed, edgePinches]) {
      assert.deepEqual([gate(1), gate(64), gate(65), gate(66), gate(undefined)], [false, false, false, true, true], gate.name);
    }
  });

  test("a build at 65 refuses an op from this one by number", () => {
    assert.throws(() => runMigrations(named, 66, 65, opMigrations), /cannot migrate from version 66 down to 65/);
  });
});

describe("op version 67, a creature falls once a step", () => {
  const restore = { t: "sys.restore", from: "undo", entries: [{ key: "token:thorn", value: null }], deps: true, falls: [{ tokenId: "thorn", linkId: "o1", rev: 1, made: 14, from: "s2", to: "s1", fallId: "120:0" }] };

  test("is the identity step at version 67, with room format 50 as before", () => {
    assert.equal(FALL_ONCE_OP_VERSION, 67);
    assert.ok(OP_VERSION >= FALL_ONCE_OP_VERSION);
    assert.ok(SNAPSHOT_VERSION >= 50);
    assert.equal(runMigrations(restore, 66, 67, opMigrations), restore);
    assert.equal(migrateOp(restore, 66), restore);
    assert.equal(migrateOp(restore, 67), restore);
  });

  test("gates the rule at 67, so ops stored at 66 and before replay as they ran", () => {
    assert.deepEqual([fallsOnce(1), fallsOnce(64), fallsOnce(65), fallsOnce(66), fallsOnce(67), fallsOnce(undefined)], [false, false, false, false, true, true]);
  });

  test("a build at 66 refuses an op from this one by number", () => {
    assert.throws(() => runMigrations(restore, 67, 66, opMigrations), /cannot migrate from version 67 down to 66/);
  });
});

describe("op version 68 and snapshot 51, spell slots and Hit Point Dice", () => {
  const use = { t: "actor.use", target: { characterId: "bree" }, use: { kind: "slot", level: 3 } };
  const roll = { t: "actor.hitDieRoll", tag: "t1", target: { characterId: "bree" }, die: 10 };
  const classes = { t: "character.update", characterId: "bree", patch: { classes: [{ id: "wizard", level: 5 }] } };

  test("are identity steps at 68 and 51, and the new ops parse", () => {
    assert.equal(USE_STAMP_OP_VERSION, 68);
    assert.ok(OP_VERSION >= USE_STAMP_OP_VERSION);
    assert.equal(SLOTS_SNAPSHOT_VERSION, 51);
    assert.ok(SNAPSHOT_VERSION >= SLOTS_SNAPSHOT_VERSION);
    for (const op of [use, roll, classes]) {
      assert.equal(runMigrations(op, 67, 68, opMigrations), op);
      assert.equal(migrateOp(op, 67), op);
      assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    }
    const state = room();
    assert.equal(runMigrations(state, 50, 51, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 50), state);
  });

  test("gates the use stamp at 68, so rests and uses stored at 67 and before replay as they ran", () => {
    assert.deepEqual([usesStamped(1), usesStamped(66), usesStamped(67), usesStamped(68), usesStamped(undefined)], [false, false, false, true, true]);
  });

  test("a build at 67 refuses an op from this one by number, and a build at 50 a v51 snapshot", () => {
    assert.throws(() => runMigrations(use, 68, 67, opMigrations), /cannot migrate from version 68 down to 67/);
    assert.throws(() => runMigrations(room(), 51, 50, snapshotMigrations), /down/);
  });
});

describe("op version 69 and snapshot 52, 3D models on pictures (docs/design/design-v1-token-models.md 4.2)", () => {
  const model = { assetId: "sheet", side: 1.4, anchorY: 0.82, boxes: Array.from({ length: 8 }, () => [20, 10, 80, 95]) };
  const update = { t: "token.update", tokenId: "t1", patch: { image: { assetId: "face", crop: { cx: 0, cy: 0, zoom: 1 }, model } } };
  const portrait = { t: "character.update", characterId: "bree", patch: { defaultImage: { icon: "lorc/wolf-head", color: "#336699", model } } };
  const restore = { t: "sys.restore", from: "undo", deps: true, entries: [{ key: "token:t1", value: null }] };

  test("are identity steps at 69 and 52, and an op carrying a model parses", () => {
    assert.equal(MODELS_OP_VERSION, 69);
    assert.ok(OP_VERSION >= MODELS_OP_VERSION);
    assert.equal(MODELS_SNAPSHOT_VERSION, 52);
    assert.ok(SNAPSHOT_VERSION >= MODELS_SNAPSHOT_VERSION);
    for (const op of [update, portrait, restore]) {
      assert.equal(runMigrations(op, 68, 69, opMigrations), op);
      assert.equal(migrateOp(op, 68), op);
      assert.equal(migrateOp(op, 67), op, "and from before spell slots, through both steps");
      assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    }
    const state = room();
    assert.equal(runMigrations(state, 51, 52, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 51), state);
    assert.equal(migrateSnapshot(state, 50), state);
  });

  test("a build at 68 refuses an op from this one by number, and a build at 51 a v52 snapshot", () => {
    assert.throws(() => runMigrations(update, 69, 68, opMigrations), /cannot migrate from version 69 down to 68/);
    assert.throws(() => runMigrations(room(), 52, 51, snapshotMigrations), /down/);
  });
});

describe("op version 70 and snapshot 53, Opportunity Attack notices (docs/design/design-v1-opportunity-attacks.md 4)", () => {
  const update = { t: "room.update", settings: { skipDefeated: true } };
  const named = { t: "room.update", name: "Crypt" };
  const restore = { t: "sys.restore", from: "undo", deps: true, entries: [{ key: "room", value: null }] };

  test("are identity steps at 70 and 53", () => {
    assert.equal(OPPORTUNITY_OP_VERSION, 70);
    assert.ok(OP_VERSION >= OPPORTUNITY_OP_VERSION);
    assert.equal(OPPORTUNITY_SNAPSHOT_VERSION, 53);
    assert.ok(SNAPSHOT_VERSION >= OPPORTUNITY_SNAPSHOT_VERSION);
    for (const op of [update, named, restore]) {
      assert.equal(runMigrations(op, 69, 70, opMigrations), op);
      assert.equal(migrateOp(op, 69), op);
      assert.equal(migrateOp(op, 68), op, "and from before 3D models, through both steps");
    }
    const state = room();
    assert.equal(runMigrations(state, 52, 53, snapshotMigrations), state);
    assert.equal(migrateSnapshot(state, 52), state);
    assert.equal(migrateSnapshot(state, 51), state);
  });

  test("a build at 69 refuses an op from this one by number, and a build at 52 a v53 snapshot", () => {
    assert.throws(() => runMigrations(update, 70, 69, opMigrations), /cannot migrate from version 70 down to 69/);
    assert.throws(() => runMigrations(room(), 53, 52, snapshotMigrations), /down/);
  });
});

describe("op version 71, an open roll no player could see is written hidden (KEPT_ROLL_OP_VERSION)", () => {
  const dice = { t: "dice.roll", tag: "0192f0a8-6c1e-7a4b-9c3d-2e1f0a9b8c7d", to: "all", rolls: [{ formula: "1d20" }] };

  test("is an identity step at 71, with the snapshot format unchanged", () => {
    assert.equal(KEPT_ROLL_OP_VERSION, 71);
    assert.ok(OP_VERSION >= KEPT_ROLL_OP_VERSION);
    assert.ok(SNAPSHOT_VERSION >= OPPORTUNITY_SNAPSHOT_VERSION);
    assert.equal(runMigrations(dice, 70, 71, opMigrations), dice);
    assert.equal(migrateOp(dice, 70), dice);
  });

  test("only ops at 71 and live ops write the mark", () => {
    assert.equal(keptRollsMarked(70), false);
    assert.equal(keptRollsMarked(71), true);
    assert.equal(keptRollsMarked(undefined), true);
  });

  test("a build at 70 refuses an op from this one by number", () => {
    assert.throws(() => runMigrations(dice, 71, 70, opMigrations), /cannot migrate from version 71 down to 70/);
  });
});

describe("op version 72, an HP line records where the change came from (HP_SOURCE_OP_VERSION)", () => {
  const hp = { t: "actor.hp", target: { tokenId: "t1" }, change: { kind: "damage", amount: 9 }, roll: "12:0" };
  const outcome = { t: "actor.outcome", plan: "p1", origin: { tokenId: "dragon" }, targets: [{ target: { tokenId: "t1" }, amount: 14 }] };

  test("is an identity step at 72, with the snapshot format unchanged", () => {
    assert.equal(HP_SOURCE_OP_VERSION, 72);
    assert.ok(OP_VERSION >= HP_SOURCE_OP_VERSION);
    assert.ok(SNAPSHOT_VERSION >= OPPORTUNITY_SNAPSHOT_VERSION);
    assert.equal(runMigrations(hp, 71, 72, opMigrations), hp);
    assert.equal(migrateOp(outcome, 71), outcome);
  });

  test("only ops at 72 and live ops record a source and read a day apart from its month", () => {
    assert.equal(hpSources(71), false);
    assert.equal(hpSources(72), true);
    assert.equal(hpSources(undefined), true);
    assert.equal(dayApartDates(71), false);
    assert.equal(dayApartDates(72), true);
    assert.equal(dayApartDates(undefined), true);
  });

  test("a build at 71 refuses an op from this one by number", () => {
    assert.throws(() => runMigrations(hp, 72, 71, opMigrations), /cannot migrate from version 72 down to 71/);
  });
});

describe("op version 73 and snapshot 54, a prepared party (docs/design/design-v1-prepared-party.md 5)", () => {
  const mark = { t: "character.update", characterId: "thorn", patch: { party: true } };
  const taken = { t: "character.update", characterId: "thorn", patch: { party: false } };
  const rename = { t: "character.update", characterId: "thorn", patch: { name: "Thornwood" } };

  test("are identity steps at 73 and 54, and leave every character as it stood", () => {
    assert.equal(PARTY_OP_VERSION, 73);
    assert.ok(OP_VERSION >= PARTY_OP_VERSION);
    assert.equal(PARTY_SNAPSHOT_VERSION, 54);
    assert.ok(SNAPSHOT_VERSION >= PARTY_SNAPSHOT_VERSION);
    for (const op of [mark, taken, rename]) {
      assert.equal(runMigrations(op, 72, 73, opMigrations), op);
      assert.equal(migrateOp(op, 71), op, "and from before HP sources, through both steps");
      assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    }
    const state = room({ characters: { thorn: character("thorn"), wren: character("wren", { ownerIds: ["p1"] }) } });
    assert.equal(runMigrations(state, 53, 54, snapshotMigrations), state);
    for (const c of Object.values(migrateSnapshot(state, 53).characters)) assert.equal("party" in c, false, "a room from before has nobody new in its party");
  });

  test("a build at 72 refuses an op from this one by number, and a build at 53 a v54 snapshot", () => {
    assert.throws(() => runMigrations(mark, 73, 72, opMigrations), /cannot migrate from version 73 down to 72/);
    assert.throws(() => runMigrations(room(), 54, 53, snapshotMigrations), /down/);
  });
});

describe("op version 74 and snapshot 55, characters that are the DM's own", () => {
  const hit = { t: "actor.hp", target: { characterId: "thorn" }, amount: 5, kind: "damage" };

  test("are identity steps at 74 and 55: the room's own upgrade waits for its stored ops", () => {
    assert.equal(DM_CHARACTERS_OP_VERSION, 74);
    assert.equal(DM_CHARACTERS_SNAPSHOT_VERSION, 55);
    assert.equal(SNAPSHOT_VERSION, DM_CHARACTERS_SNAPSHOT_VERSION);
    assert.equal(runMigrations(hit, 73, 74, opMigrations), hit);
    assert.equal(migrateOp(hit, 72), hit);
    const state = room({ characters: { thorn: character("thorn", { ownerIds: [] }) } });
    assert.equal(runMigrations(state, 54, 55, snapshotMigrations), state);
    assert.equal("linesFrom" in migrateSnapshot(state, 54).characters.thorn!, false);
  });

  test("ops at 74 and live ops take the rule, and a snapshot from before 55 the upgrade", () => {
    assert.deepEqual([73, 74, undefined].map(dmCharacters), [false, true, true]);
    assert.deepEqual([1, 54, 55].map(needsDmCharactersUpgrade), [true, true, false]);
  });

  test("a build at 73 refuses an op from this one by number, and a build at 54 a v55 snapshot", () => {
    assert.throws(() => runMigrations(hit, 74, 73, opMigrations), /cannot migrate from version 74 down to 73/);
    assert.throws(() => runMigrations(room(), 55, 54, snapshotMigrations), /down/);
  });
});

describe("op version 75, an author fixes a chat message (CHAT_EDIT_OP_VERSION)", () => {
  const edit = { t: "log.revise", id: "12:0", kind: "whisper", to: ["p2"], text: "fixed" };
  const chat = { t: "log.chat", text: "hi" };

  test("is an identity step at 75", () => {
    assert.equal(CHAT_EDIT_OP_VERSION, 75);
    for (const op of [edit, chat]) {
      assert.equal(runMigrations(op, 74, 75, opMigrations), op);
      assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    }
  });

  test("a build at 74 refuses every op from this one by number, plain chat included", () => {
    for (const op of [edit, chat]) assert.throws(() => runMigrations(op, 75, 74, opMigrations), /cannot migrate from version 75 down to 74/);
  });
});

describe("op version 76, a save says what it was made from (EDIT_EXPECT_OP_VERSION)", () => {
  const save = { t: "journal.update", pageId: "p1", patch: { blocks: [] }, expect: { blocks: "0123456789ab" } };
  const chat = { t: "log.chat", text: "hi" };

  test("is an identity step at 76", () => {
    assert.equal(EDIT_EXPECT_OP_VERSION, 76);
    for (const op of [save, chat]) {
      assert.equal(runMigrations(op, 75, 76, opMigrations), op);
      assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    }
  });

  test("a build at 75 refuses every op from this one by number", () => {
    for (const op of [save, chat]) assert.throws(() => runMigrations(op, 76, 75, opMigrations), /cannot migrate from version 76 down to 75/);
  });
});

describe("op version 77, an undo names the ops it takes back (UNDO_NAMES_OP_VERSION)", () => {
  const undo = { t: "sys.restore", entries: [{ key: "token:hag", value: null, expectRev: null }], from: "undo", scope: "play", correction: { label: "damage" }, ops: [12] };
  const chat = { t: "log.chat", text: "hi" };

  test("is an identity step at 77", () => {
    assert.equal(UNDO_NAMES_OP_VERSION, 77);
    for (const op of [undo, chat]) {
      assert.equal(runMigrations(op, 76, 77, opMigrations), op);
      assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    }
  });

  test("a build at 76 refuses every op from this one by number", () => {
    for (const op of [undo, chat]) assert.throws(() => runMigrations(op, 77, 76, opMigrations), /cannot migrate from version 77 down to 76/);
  });
});

describe("op version 78, a concentration check is settled once (CHECK_PASS_OP_VERSION)", () => {
  const passed = { t: "actor.checkPass", check: "12:0" };
  const resisted = { t: "actor.outcome", plan: "plan", label: "Legendary Resistance", targets: [{ target: { tokenId: "hag" }, resist: true }], check: "12:0" };

  test("is an identity step at 78, and the room format stays", () => {
    assert.equal(CHECK_PASS_OP_VERSION, 78);
    for (const op of [passed, resisted]) {
      assert.equal(runMigrations(op, 77, 78, opMigrations), op);
      assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    }
  });

  test("a build at 77 refuses every op from this one by number", () => {
    for (const op of [passed, resisted]) assert.throws(() => runMigrations(op, 78, 77, opMigrations), /cannot migrate from version 78 down to 77/);
  });

  test("a Legendary Resistance stored before passes no check as it replays", () => {
    assert.deepEqual([76, 77, 78, undefined].map(resistPasses), [false, false, true, true]);
  });
});

describe("op version 79, one roll lands once (ONE_ROLL_OP_VERSION)", () => {
  const hit = { t: "actor.hp", target: { tokenId: "hag" }, change: { kind: "damage", amount: 4 }, roll: "12:0" };
  const save = { t: "actor.outcome", plan: "plan", targets: [{ target: { tokenId: "hag" }, amount: 4 }], roll: "12:0" };

  test("is an identity step at 79, and the room format stays", () => {
    assert.equal(ONE_ROLL_OP_VERSION, 79);
    for (const op of [hit, save]) {
      assert.equal(runMigrations(op, 78, 79, opMigrations), op);
      assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    }
  });

  test("a build at 78 refuses every op from this one by number", () => {
    for (const op of [hit, save]) assert.throws(() => runMigrations(op, 79, 78, opMigrations), /cannot migrate from version 79 down to 78/);
  });

  test("an HP line stored before keeps no roll as it replays", () => {
    assert.deepEqual([77, 78, 79, undefined].map(keepsRoll), [false, false, true, true]);
  });
});

describe("op version 80, a change says what it changes (TWO_AT_ONCE_OP_VERSION)", () => {
  const OPS = [
    { t: "encounter.setValues", values: [{ entryId: "e1", value: 12, was: null }] },
    { t: "scene.update", sceneId: "s1", patch: { phase: { swap: ["day", "night"] } } },
    { t: "scene.setMap", sceneId: "s1", map: { assetId: "a1", widthPx: 10, heightPx: 10, cellPx: 1, originPx: { x: 0, y: 0 } }, phaseId: "day" },
    { t: "scene.setGrid", sceneId: "s1", cellPx: 5, originPx: { x: 0, y: 0 }, of: { widthPx: 10, heightPx: 10 } },
    { t: "room.setPlayerScene", sceneId: "s1", sound: { run: "r1", seed: "k1" } },
    { t: "scene.update", sceneId: "s1", patch: { vision: { light: "dark" } } },
    { t: "build.lights", sceneId: "s1", put: [], only: ["on"] },
    { t: "pin.put", pin: { id: "p1", sceneId: "s1", x: 1, y: 1, color: "#ff0000", visibility: "all" }, expect: "0123456789ab" },
  ];

  test("is an identity step at 80, and the room format stays", () => {
    assert.equal(TWO_AT_ONCE_OP_VERSION, 80);
    assert.equal(OP_VERSION, TWO_AT_ONCE_OP_VERSION);
    assert.equal(SNAPSHOT_VERSION, DM_CHARACTERS_SNAPSHOT_VERSION);
    for (const op of OPS) {
      assert.equal(runMigrations(op, 79, 80, opMigrations), op);
      assert.ok(opSchema.safeParse(op).success, JSON.stringify(op));
    }
  });

  test("a concentration check stored before gets no mark as it replays", () => {
    assert.deepEqual([78, 79, 80, undefined].map(marksChecks), [false, false, true, true]);
  });

  test("a build at 79 refuses every op from this one by number", () => {
    for (const op of OPS) assert.throws(() => runMigrations(op, 80, 79, opMigrations), /cannot migrate from version 80 down to 79/);
  });
});
