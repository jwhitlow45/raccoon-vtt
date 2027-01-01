import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { uuidv7 } from "#shared/ids.ts";
import { historyMessageSchema, type HistoryMessage, type HistoryScope } from "#shared/undoContract.ts";
import { createInitialState } from "#shared/initial.ts";
import { lift, wall } from "#shared/discoveryTestutil.ts";
import { GROUND, UPPER, thornToken, tower, withStairs } from "#shared/floorLinksTestutil.ts";
import { chunkKey, holderChunkKey, holderTileKey } from "#shared/keys.ts";
import {
  BLOCK_SAVES_TOO_FAST,
  BLOCKS_AT_QUOTA,
  BLOCKS_AT_QUOTA_DM,
  BLOCKS_ROOM_TOO_FULL,
  BLOCKS_ROOM_TOO_FULL_DM,
  exploredReserve,
  FAR,
  HANDOUT_PAGES_FULL,
  LIMITS,
  NO_ROOM_TO_EXPLORE,
  ROOM_AT_QUOTA,
  ROOM_AT_QUOTA_DM,
  ROOM_FULL,
  serializedBytes,
  SHOWING_COUNTS_AGAIN,
  sizeRemedy,
  utf8Bytes,
} from "#shared/limits.ts";
import { partySight, type VisionWorld } from "#shared/rules/vision.ts";
import { groundAt } from "#shared/rules/heights.ts";
import { sceneWalls, splitCheck, splitRefusal } from "#shared/rules/walls.ts";
import { OP_VERSION, PLAYER_LIMITS_SNAPSHOT_VERSION, SNAPSHOT_VERSION } from "#shared/migrate.ts";
import { MOVE_OFF_MAP, MOVE_PLAYERS_FIRST, SOMETHING_BLOCKS_BACK } from "#shared/permissions.ts";
import type { Actor, ClassResource, FreeWall, MapPhase, Member, PcStats, RoomState, Trap } from "#shared/model.ts";
import { ASK_LOST, FORGET_ASK, MAX_NOTES, type Op, type OpOf, type ServerMessage } from "#shared/protocol.ts";
import { JOIN_CHANGED, WING_MOVED, type WingClear } from "#shared/rules/wingClear.ts";
import { projectState } from "#shared/project.ts";
import { applyOp } from "#shared/reducer.ts";
import { actor as testActor, character as testCharacter, companionBlock as testBlock, entry as testEntry, scene as testScene, template as testTemplate, token as testToken, trap as testTrap } from "#shared/testutil.ts";
import { ASK_CHAIN_MS, RoomActor, RoomReplayFailed, SysOpRefused, type ActorDeps } from "./actor.ts";
import { RESERVED_ID } from "#shared/reducer/tx.ts";
import { layerCharge, MEMORY_CAP } from "./memorySize.ts";
import { mapStepOps, memoryGrowth } from "./remember.ts";
import { layerHeld } from "#shared/reducer/memory.ts";
import { encodeTile, fullTileBits } from "#shared/rules/fog.ts";
import { SnapshotBudget } from "./budgets.ts";
import { Connection } from "./connection.ts";
import { roomExport, type RoomExport } from "./exportRoom.ts";
import { assertWithinLimits } from "./importRoom.ts";
import { HttpError } from "../auth/http.ts";
import { remapState } from "./remap.ts";
import type { RoomGateway } from "./gateway.ts";
import { checkWholeScenes, discoveryReserve, farRoomBytes, growthBound, heldBytes, measuredStateBytes, memoryReserves, memoryShare, memoryStateReserve, numberingAdjust, ownHeldBytes, roomLevelBytes, SHARE_MARGIN, SizeGuard, touchedScenes } from "./sizeGuard.ts";
import { loadRoom, type Pool } from "./persistence.ts";
import { SQUARES } from "../../shared/rules/grid.ts";
import { STANDING_CLOCK, within } from "./undoScopeTesting.ts";

/**
 * The actor's commit and replay failure paths (design 7.2 and 16.2), against
 * a pool that answers each statement from a test's own table. The real
 * database cannot be made to lose a COMMIT answer or a verification read on
 * cue, and these are exactly the paths where a mistake loops forever.
 */
type Result = { rows: unknown[]; rowCount?: number };

/**
 * A stand-in for the room's rows. `durableMax` is the highest seq stored, and
 * an insert at or below it fails on the primary key as Postgres would.
 * `freeze()` parks every later statement on a promise that never settles, so
 * a test that failed by looping leaves no timer behind to hold the process.
 */
class FakeDb {
  durableMax = 0;
  inserts = 0;
  assetLookups = 0;
  /** Every op written to the op log, as stored. */
  readonly storedOps: unknown[] = [];
  /** The same as op log rows, which a later load can replay. */
  readonly storedRows: unknown[] = [];
  #staged: number[] = [];
  #frozen = false;
  readonly snapshot: { state: RoomState; seq: number };
  readonly opRows: unknown[];
  readonly dmGrants: string[];
  /** The asset rows the room's lookups find (persistence.ts loadAssetFacts). */
  readonly assetRows: { id: string; room_id: string; kind: string; width: number; height: number; uploaders: string[] }[];
  readonly hooks: { commit?: (n: number) => void; verify?: (n: number) => void } = {};
  #commits = 0;
  #verifies = 0;

  /** The snapshot row's format, today's unless a test loads a room an older build saved. */
  readonly version: number;

  constructor(opts: { state: RoomState; opRows?: unknown[]; dmGrants: string[]; assetRows?: FakeDb["assetRows"]; version?: number }) {
    this.snapshot = { state: opts.state, seq: 0 };
    this.version = opts.version ?? SNAPSHOT_VERSION;
    this.opRows = opts.opRows ?? [];
    this.dmGrants = opts.dmGrants;
    this.assetRows = opts.assetRows ?? [];
    this.durableMax = this.opRows.length;
  }

  get verifies(): number {
    return this.#verifies;
  }

  freeze(): void {
    this.#frozen = true;
  }

  pool(): Pool {
    const run = (sql: string, params: unknown[] = []): Promise<Result> => {
      if (this.#frozen) return new Promise(() => undefined);
      return Promise.resolve().then(() => this.#answer(sql.trim(), params));
    };
    return {
      query: run,
      connect: () => (this.#frozen ? new Promise(() => undefined) : Promise.resolve({ query: run, release: () => undefined })),
    } as unknown as Pool;
  }

  #answer(sql: string, params: unknown[]): Result {
    if (sql.includes("from room_snapshots")) return { rows: [{ seq: String(this.snapshot.seq), state: this.snapshot.state, schema_version: this.version }] };
    if (sql.includes("max(seq)")) {
      this.#verifies++;
      this.hooks.verify?.(this.#verifies);
      return { rows: [{ max: String(this.durableMax) }] };
    }
    if (sql.includes("from room_ops")) return { rows: this.opRows };
    if (sql.includes("from assets")) {
      this.assetLookups++;
      const ids = new Set((params[0] as string[] | undefined) ?? []);
      return { rows: this.assetRows.filter((row) => ids.has(row.id)) };
    }
    if (sql.includes("from grants")) return { rows: this.dmGrants.map((member_id) => ({ member_id })) };
    if (sql.startsWith("insert into room_ops")) {
      this.inserts++;
      const seqs = params[1] as number[];
      if (seqs.some((seq) => seq <= this.durableMax)) throw new Error('duplicate key value violates unique constraint "room_ops_pkey"');
      this.#staged = seqs;
      for (const op of params[5] as string[]) this.storedOps.push(JSON.parse(op));
      const [, , ats, members, roles, ops, version, pubs] = params as [string, number[], string[], string[], string[], string[], number, number[]];
      for (const [i, seq] of seqs.entries()) {
        this.storedRows.push({ seq: String(seq), at: new Date(ats[i]!), actor_member_id: members[i], actor_role: roles[i], op: JSON.parse(ops[i]!), op_version: version, pub: String(pubs[i]) });
      }
      return { rows: [] };
    }
    if (sql === "commit") {
      this.#commits++;
      this.durableMax = Math.max(this.durableMax, ...this.#staged);
      this.#staged = [];
      this.hooks.commit?.(this.#commits);
      return { rows: [] };
    }
    return { rows: [], rowCount: 0 };
  }
}

const ROOM = "TESTR00M";
const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined };

function deps(db: FakeDb, info: Partial<ActorDeps["info"]> = {}): ActorDeps {
  return {
    pool: db.pool(),
    info: { roomId: ROOM, pinned: false, createdIp: null, readOnly: false, ...info },
    log: quiet,
    budget: new SnapshotBudget(),
    gateway: {} as RoomGateway,
    // The id gate is off: these tests send fixture ids (createIds.ts).
    options: { batchMs: 1, retryBaseMs: 5, retryMaxMs: 20, snapshotIdleMs: 60_000, grantRecheckMs: 60_000, numberClock: STANDING_CLOCK, standingClock: true, idGate: false },
  };
}

function member(name: string, kind: Member["kind"]): Member {
  return { id: uuidv7(), rev: 0, name, color: "#336699", kind, createdAt: new Date().toISOString() };
}

const inline: Actor = {
  hp: { cur: 7, max: 7, temp: 0 },
  life: "alive",
  ac: 15,
  speeds: { walk: 30 },
  initBonus: 2,
  passivePerception: 9,
  senses: "",
  effects: [],
  deathSaves: { ok: 0, fail: 0 },
  notes: "",
  dmNotes: "",
};

/** A room with one goblin on its scene, and the goblin's id. */
function roomWithGoblin(dm: Member): { state: RoomState; tokenId: string } {
  const initial = createInitialState({ roomName: "Fake", dm });
  const tokenId = uuidv7();
  const sceneId = initial.meta.playerSceneId!;
  const created = applyOp(
    initial,
    { t: "token.create", token: { id: tokenId, sceneId, kind: "monster", name: "Goblin", size: "medium", x: 1, y: 1, actor: { inline } } },
    { memberId: dm.id, role: "dm" },
    { seq: 1, at: new Date().toISOString() },
  );
  assert.ok(created.ok);
  return { state: created.state, tokenId };
}

/** An op row that cannot replay, as a bug or a hand edit would leave one. */
function brokenRow(dm: Member): unknown {
  return { seq: "1", at: new Date(), actor_member_id: dm.id, actor_role: "dm", op: { t: "token.delete", tokenId: "missing" }, op_version: 1 };
}

type HistoryRequest = { t: "undo" | "redo"; scope?: HistoryScope; of?: number; forget?: number };
type TestOp = Op | HistoryRequest;
const delivered = new WeakMap<Connection, ServerMessage[]>();
const forgetHeads = new WeakMap<Connection, Map<number, string>>();

/** Normal fixture commands capture delivered heads. Raw legacy refusals live in undo.scope.test.ts. */
async function sendWithHistory(actor: RoomActor, conn: Connection, n: number, raw: unknown, group?: string): Promise<void> {
  let op = raw;
  if (raw && typeof raw === "object" && "t" in raw && (raw.t === "undo" || raw.t === "redo") && !("head" in raw) && !("log" in raw)) {
    const sent = delivered.get(conn);
    assert.ok(sent, "fixture connection captures history");
    if (n > 1) assert.notEqual(await answerTo(sent, n - 1), "stuck", "capture the head after the preceding command commits");
    const messages = sent as (ServerMessage | HistoryMessage)[];
    const summary = messages.findLast((m) => m.t === "history");
    assert.ok(summary, "normal Undo fixtures require delivered history");
    const history = historyMessageSchema.parse(summary);
    assert.ok(history.watermark >= n - 1, "history covers the preceding terminal answer");
    const request = raw as HistoryRequest;
    const scope = request.scope ?? "play";
    const questions = forgetHeads.get(conn) ?? new Map<number, string>();
    forgetHeads.set(conn, questions);
    // Empty-stack probes still send a valid opaque head. They must never become legacy-command probes.
    const head = request.forget === undefined ? (history[scope]?.[request.t].head?.id ?? uuidv7()) : questions.get(request.forget);
    assert.ok(head, "a forget answer keeps the head captured by its question");
    questions.set(n, head);
    op = { ...request, head };
  }
  await actor.op(conn, n, op, group);
}

/** A socket stand-in that keeps what the actor sends. */
function connect(actor: RoomActor, who: Member, role: "dm" | "player" = "dm", now?: () => number): { conn: Connection; sent: ServerMessage[] } {
  const sent: ServerMessage[] = [];
  const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => sent.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
  const conn = new Connection(socket as never, { sessionId: uuidv7(), roomId: ROOM, memberId: who.id, role }, "203.0.113.9", { now });
  actor.attach(conn);
  delivered.set(conn, sent);
  return { conn, sent };
}

/**
 * A hello as a device sends it: a device sends ops only once its snapshot
 * came, and a hello is answered at the close of the batch it joins. Waits
 * until the socket holds that snapshot or closed, or a while for one the
 * snapshot budget delays.
 */
async function hello(actor: RoomActor, conn: Connection, msg: Parameters<RoomActor["hello"]>[1]): Promise<void> {
  await actor.hello(conn, msg);
  for (let i = 0; i < 250 && conn.held === null && !conn.closed; i++) await new Promise((r) => setTimeout(r, 2));
}

async function answerTo(sent: ServerMessage[], n: number): Promise<Extract<ServerMessage, { t: "ev" }> | "stuck"> {
  const found = (): Extract<ServerMessage, { t: "ev" }> | undefined =>
    sent.find((m): m is Extract<ServerMessage, { t: "ev" }> => m.t === "ev" && ((m.acks?.includes(n) ?? false) || (m.rejects?.some((r) => r.n === n) ?? false)));
  // The polling stops once `within` gives up, so a stuck answer fails its test rather than keeping the file running.
  let looking = true;
  return within(
    2_000,
    (async (): Promise<Extract<ServerMessage, { t: "ev" }> | "stuck"> => {
      while (looking) {
        const ev = found();
        if (ev) return ev;
        await new Promise((r) => setTimeout(r, 5));
      }
      return "stuck";
    })(),
  ).finally(() => {
    looking = false;
  });
}

/**
 * The retry the actor sends op `n`, waited for. A busy answer given in the op's
 * turn of the queue reaches the socket after `actor.op` has returned, so a
 * test reads it only once it came. The deadline fires only on a real hang.
 */
async function retryTo(sent: ServerMessage[], n: number, code = "busy"): Promise<Extract<ServerMessage, { t: "retry" }> | "stuck"> {
  const found = () => sent.find((m): m is Extract<ServerMessage, { t: "retry" }> => m.t === "retry" && m.n === n && m.code === code);
  let looking = true;
  return within(
    10_000,
    (async (): Promise<Extract<ServerMessage, { t: "retry" }> | "stuck"> => {
      while (looking) {
        const retry = found();
        if (retry) return retry;
        await new Promise((r) => setTimeout(r, 2));
      }
      return "stuck";
    })(),
  ).finally(() => {
    looking = false;
  });
}

describe("room actor commits", () => {
  test("a lost COMMIT answer is read back until the read works, and the batch is never written twice", async () => {
    const dm = member("DM", "dm");
    const db = new FakeDb({ state: createInitialState({ roomName: "Lost answer", dm }), dmGrants: [dm.id] });
    // The first COMMIT is applied but its answer is lost, then the first read-back fails too.
    db.hooks.commit = (n) => {
      if (n === 1) throw new Error("Connection terminated unexpectedly");
    };
    db.hooks.verify = (n) => {
      if (n === 1) throw new Error("connect ECONNREFUSED 127.0.0.1:5432");
    };
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const joined = actor.sys({ t: "sys.memberJoin", member: { id: uuidv7(), name: "Pip", color: "#336699", kind: "player", createdAt: new Date().toISOString() } });
      assert.equal(await within(2_000, joined.then(() => "durable")), "durable");
      assert.equal(db.inserts, 1);
      assert.equal(db.verifies, 2);
      assert.equal(actor.committed.seq, 1);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("server-built ops", () => {
  test("one the protocol schema refuses is refused before it applies, since replay would stop on it", async () => {
    const dm = member("DM", "dm");
    const db = new FakeDb({ state: createInitialState({ roomName: "Checked", dm }), dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    const join = (name: string) =>
      actor.sys({ t: "sys.memberJoin", member: { id: uuidv7(), name, color: "#336699", kind: "player", createdAt: new Date().toISOString() } });
    try {
      for (const name of ["Sa\u2028m", "Sa\u2029m"]) {
        await assert.rejects(join(name), (err: unknown) => err instanceof SysOpRefused && err.code === "invalid");
      }
      assert.equal(db.inserts, 0);
      assert.equal(actor.committed.seq, 0);
      await join("Sam");
      assert.equal(actor.committed.seq, 1);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("replaying ops from before a rule tightened", () => {
  test("an Exhaustion level out of 1 to 6, stored before new ops were held to it, replays as it applied then", async () => {
    const dm = member("DM", "dm");
    const { state, tokenId } = roomWithGoblin(dm);
    const target = { tokenId };
    const row = (seq: number, op: unknown) => ({ seq: String(seq), at: new Date(), actor_member_id: dm.id, actor_role: "dm", op, op_version: 2 });
    const opRows = [
      row(1, { t: "actor.effect.add", target, effect: { id: "x", key: "exhaustion", level: 7 } }),
      row(2, { t: "actor.effect.add", target, effect: { id: "y", key: "exhaustion", level: 0 } }),
      row(3, { t: "actor.effect.update", target, effectId: "x", patch: { level: null } }),
    ];
    const db = new FakeDb({ state, opRows, dmGrants: [dm.id] });
    try {
      const actor = await within(2_000, RoomActor.load(deps(db)));
      assert.ok(actor !== "stuck" && actor !== null, "the load finished");
      assert.equal(actor.replayFailed, false);
      const goblin = actor.committed.state.tokens[tokenId]!.actor;
      assert.deepEqual("inline" in goblin ? goblin.inline.effects.map((e) => [e.id, e.level]) : null, [["x", undefined], ["y", 0]]);
      // A new op is held to the rule, where it arrives.
      const table = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(table.conn, 1, { t: "actor.effect.add", target, effect: { id: "z", key: "exhaustion", level: 7 } });
      const answer = await answerTo(table.sent, 1);
      assert.ok(answer !== "stuck");
      assert.deepEqual(answer.rejects, [{ n: 1, code: "invalid", message: "Exhaustion is level 1 to 6" }]);
      await actor.shutdown({ code: 1012, snapshot: false });
    } finally {
      db.freeze();
    }
  });
});

describe("a trap's Apply per creature across the deploy of change format 66 (docs/design/design-v1-traps.md 6.2)", () => {
  /** Hidden Pit hit Thorn and Bree, whom the DM moved to another scene before Apply. */
  function pitRoom(dm: Member) {
    const state = createInitialState({ roomName: "Pit", dm });
    const sceneId = state.meta.playerSceneId!;
    const away = uuidv7();
    state.scenes[away] = testScene(away, { name: "Cellar", order: 1 });
    const thorn = uuidv7();
    const bree = uuidv7();
    state.tokens[thorn] = testToken(thorn, { sceneId, name: "Thorn", x: 4, y: 4, actor: { inline } });
    state.tokens[bree] = testToken(bree, { sceneId: away, name: "Bree", actor: { inline } });
    const due = "3:0";
    const trapId = uuidv7();
    const base = testTrap(trapId, { sceneId });
    state.traps = { [trapId]: { ...base, rig: { ...base.rig!, damage: [{ formula: "1d6", type: "bludgeoning" }], due: [{ id: due, at: new Date().toISOString(), how: "enter", by: [thorn], hits: [bree, thorn].sort() }] } } };
    const hp = (s: RoomState, id: string) => {
      const a = s.tokens[id]!.actor;
      return "inline" in a ? a.inline.hp.cur : null;
    };
    return { state, sceneId, thorn, bree, trapId, due, hp };
  }

  test("a new page settles Thorn, then an old page's queued whole Apply for Thorn is refused: Thorn takes it once, and Bree stays on the card", async () => {
    const dm = member("DM", "dm");
    const room = pitRoom(dm);
    const db = new FakeDb({ state: room.state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const fresh = connect(actor, dm);
      const old = connect(actor, dm);
      await hello(actor, fresh.conn, { clientId: "new", resumeFrom: 1 });
      await hello(actor, old.conn, { clientId: "old", resumeFrom: 1 });
      const damage = [{ target: { tokenId: room.thorn }, amount: 3 }];
      await actor.op(fresh.conn, 1, { t: "actor.outcome", plan: uuidv7(), trap: { trapId: room.trapId, due: room.due, tokenIds: [room.thorn] }, targets: damage });
      const first = await answerTo(fresh.sent, 1);
      assert.ok(first !== "stuck");
      assert.equal(first.rejects, undefined);
      await actor.op(old.conn, 1, { t: "actor.outcome", plan: uuidv7(), trap: { trapId: room.trapId, due: room.due }, targets: damage });
      const second = await answerTo(old.sent, 1);
      assert.ok(second !== "stuck");
      assert.deepEqual(second.rejects, [{ n: 1, code: "invalid", message: "It was settled meanwhile." }]);
      const committed = actor.committed.state;
      assert.equal(room.hp(committed, room.thorn), 4, "Thorn took the pit's damage once");
      assert.deepEqual(committed.traps[room.trapId]!.rig!.due!.map((d) => d.hits), [[room.bree]], "Bree's wait is kept");
      assert.equal(room.hp(committed, room.bree), 7);
      await actor.shutdown({ code: 1012, snapshot: false });
    } finally {
      db.freeze();
    }
  });

  test("a whole Apply stored at change format 65 replays whole, and the same op live is refused", async () => {
    const dm = member("DM", "dm");
    const room = pitRoom(dm);
    const op = { t: "actor.outcome", plan: uuidv7(), trap: { trapId: room.trapId, due: room.due }, targets: [{ target: { tokenId: room.thorn }, amount: 3 }] };
    const opRows = [{ seq: "1", at: new Date(), actor_member_id: dm.id, actor_role: "dm", op, op_version: 65, pub: "1" }];
    const db = new FakeDb({ state: room.state, opRows, dmGrants: [dm.id] });
    try {
      const actor = await within(2_000, RoomActor.load(deps(db)));
      assert.ok(actor !== "stuck" && actor !== null, "the load finished");
      assert.equal(actor.replayFailed, false);
      assert.equal(actor.committed.state.traps[room.trapId]!.rig!.due, undefined, "the whole springing settled, Bree too, as it ran");
      assert.equal(room.hp(actor.committed.state, room.thorn), 4);
      await actor.shutdown({ code: 1012, snapshot: false });
    } finally {
      db.freeze();
    }
    const fresh = pitRoom(dm);
    const again = new FakeDb({ state: fresh.state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(again));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(table.conn, 1, { ...op, trap: { trapId: fresh.trapId, due: fresh.due }, targets: [{ target: { tokenId: fresh.thorn }, amount: 3 }] });
      const answer = await answerTo(table.sent, 1);
      assert.ok(answer !== "stuck");
      assert.deepEqual(answer.rejects, [{ n: 1, code: "invalid", message: "It was settled meanwhile." }]);
      await actor.shutdown({ code: 1012, snapshot: false });
    } finally {
      again.freeze();
    }
  });
});

describe("a room whose replay failed", () => {
  test("loads without waiting on a relabel it cannot write, and refuses roster changes", async () => {
    const dm = member("Former DM", "dm");
    // No DM grant is left, so loading would relabel this member, which needs a write.
    const db = new FakeDb({ state: createInitialState({ roomName: "Broken", dm }), opRows: [brokenRow(dm)], dmGrants: [] });
    try {
      const actor = await within(2_000, RoomActor.load(deps(db)));
      assert.ok(actor !== "stuck" && actor !== null, "the load finished");
      assert.equal(actor.replayFailed, true);
      assert.equal(actor.committed.state.members[dm.id]?.kind, "dm");
      await assert.rejects(
        actor.sys({ t: "sys.memberJoin", member: { id: uuidv7(), name: "Pip", color: "#336699", kind: "player", createdAt: new Date().toISOString() } }),
        RoomReplayFailed,
      );
      assert.equal(db.inserts, 0);
      await actor.shutdown({ code: 1012, snapshot: false });
    } finally {
      db.freeze();
    }
  });

  test("refuses deletions too, which only a room at its storage quota accepts", async () => {
    const dm = member("DM", "dm");
    const { state, tokenId } = roomWithGoblin(dm);
    const db = new FakeDb({ state, opRows: [brokenRow(dm)], dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(conn, 1, { t: "token.delete", tokenId });
      const ev = await answerTo(sent, 1);
      assert.notEqual(ev, "stuck");
      assert.equal(ev !== "stuck" && ev.rejects?.[0]?.code, "quota");
      assert.equal(db.inserts, 0);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a room at its storage quota still takes a Withdraw and a Dismiss of an ask for saves, but no new ask (docs/design/design-v1-player-save-spell.md 5.4)", async () => {
    const dm = member("DM", "dm");
    const pc = member("Thorn's player", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[pc.id] = pc;
    const sceneId = state.meta.playerSceneId!;
    state.tokens[tokenId] = { ...state.tokens[tokenId]!, ownerIds: [pc.id] };
    const at = new Date().toISOString();
    const ask = (id: string) => ({ id, rev: 1, by: pc.id, caster: tokenId, sceneId, spell: "Fireball", targets: [tokenId], at });
    state.casts = { k1: ask("k1"), k2: ask("k2") };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db, { readOnly: true }));
    assert.ok(actor);
    try {
      const player = connect(actor, pc, "player");
      await hello(actor, player.conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(player.conn, 1, { t: "cast.close", castId: "k1", end: "withdrawn" });
      const withdrawn = await answerTo(player.sent, 1);
      assert.ok(withdrawn !== "stuck" && withdrawn.rejects === undefined);
      await actor.op(player.conn, 2, { t: "cast.ask", cast: { id: "k3", caster: tokenId, sceneId, spell: "Fireball", targets: [tokenId] } });
      const asked = await answerTo(player.sent, 2);
      assert.equal(asked !== "stuck" && asked.rejects?.[0]?.code, "quota");
      const desk = connect(actor, dm);
      await hello(actor, desk.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(desk.conn, 1, { t: "cast.close", castId: "k2", end: "dismissed" });
      const dismissed = await answerTo(desk.sent, 1);
      assert.ok(dismissed !== "stuck" && dismissed.rejects === undefined);
      assert.deepEqual(actor.committed.state.casts, {});
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("while a room at its storage quota still takes the deletion", async () => {
    const dm = member("DM", "dm");
    const { state, tokenId } = roomWithGoblin(dm);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db, { readOnly: true }));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(conn, 1, { t: "token.delete", tokenId });
      const ev = await answerTo(sent, 1);
      assert.notEqual(ev, "stuck");
      assert.equal(ev !== "stuck" && ev.rejects, undefined);
      assert.equal(actor.committed.state.tokens[tokenId], undefined);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  // The players' scene is deleted only once they are moved, so a full room refused the move and could never delete it (LP9F-1).
  test("while a room at its storage quota still moves its players, so the scene they left can be deleted", async () => {
    const dm = member("DM", "dm");
    const { state } = roomWithGoblin(dm);
    const first = state.meta.playerSceneId!;
    const road = uuidv7();
    const made = applyOp(state, { t: "scene.create", scene: { id: road, name: "Road", bounds: { w: 10, h: 10 } } }, { memberId: dm.id, role: "dm" }, { seq: 2, at: new Date().toISOString() });
    assert.ok(made.ok);
    const db = new FakeDb({ state: made.state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db, { readOnly: true }));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(conn, 1, { t: "scene.delete", sceneId: first });
      const refused = await answerTo(sent, 1);
      assert.ok(refused !== "stuck");
      assert.deepEqual(refused.rejects, [{ n: 1, code: "invalid", message: MOVE_PLAYERS_FIRST }]);
      await actor.op(conn, 2, { t: "room.setPlayerScene", sceneId: road });
      const moved = await answerTo(sent, 2);
      assert.ok(moved !== "stuck");
      assert.equal(moved.rejects, undefined, "the move was refused");
      await actor.op(conn, 3, { t: "scene.delete", sceneId: first });
      const deleted = await answerTo(sent, 3);
      assert.ok(deleted !== "stuck");
      assert.equal(deleted.rejects, undefined, "the delete was refused");
      assert.equal(actor.committed.state.meta.playerSceneId, road);
      assert.equal(actor.committed.state.scenes[first], undefined);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("op admission", () => {
  test("an op over its socket's lookup rate is turned away before its asset lookup reaches the database, and answered busy in its turn", async () => {
    const dm = member("DM", "dm");
    const { state, tokenId } = roomWithGoblin(dm);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      const image = { assetId: "0192f0aa-0000-4000-8000-000000000001", crop: { cx: 0, cy: 0, zoom: 1 } };
      await actor.op(conn, 1, { t: "token.update", tokenId, patch: { image } });
      assert.equal(db.assetLookups, 1);
      // Spend the socket's whole lookup burst, as a flood of asset ops would.
      while (conn.lookupRate.take()) {
        // spent
      }
      const from = sent.length;
      await actor.op(conn, 2, { t: "token.update", tokenId, patch: { image } });
      assert.equal(db.assetLookups, 1);
      // Answered in its turn, so the retry is waited for, then read among the frames after it, which a presence frame can follow.
      assert.deepEqual(await retryTo(sent, 2), { t: "retry", n: 2, code: "busy" });
      const after = sent.slice(from);
      assert.deepEqual(after.filter((m) => m.t === "retry"), [{ t: "retry", n: 2, code: "busy" }]);
      assert.ok(!after.some((m) => m.t === "ev" && m.acks?.includes(2)), "op 2 is not acked");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a page left open across the dragon turtle's rename places, saves and pictures it under the new id, which the room stores and loads again", async () => {
    const OLD = "dragon-tur-t-le";
    const NEW = "dragon-turtle";
    const dm = member("DM", "dm");
    const initial = createInitialState({ roomName: "Shell", dm });
    const db = new FakeDb({ state: initial, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      const tokenId = uuidv7();
      const entryId = uuidv7();
      const encounterId = uuidv7();
      const picture = { icon: "lorc/turtle", color: "#30a46c" };
      const stale: Op[] = [
        { t: "token.create", token: { id: tokenId, sceneId: initial.meta.playerSceneId!, kind: "monster", name: "Dragon Turtle", size: "gargantuan", x: 1, y: 1, actor: { inline: { ...inline, srdId: OLD } } } },
        { t: "savedEncounter.create", encounter: { id: encounterId, name: "Shell game", monsters: [{ srdId: OLD, count: 2 }] } },
        { t: "monster.setSrdImage", srdId: OLD, image: picture },
        { t: "encounter.start", entries: [{ id: entryId, tokenId, groupKey: OLD }] },
      ];
      for (const [i, op] of stale.entries()) {
        await sendWithHistory(actor, conn, i + 1, op);
        const answer = await answerTo(sent, i + 1);
        assert.ok(answer !== "stuck" && answer.acks?.includes(i + 1), `${op.t} is applied`);
      }
      const state = actor.committed.state;
      // A row's group key is kept as sent, which the tracker reads as today's id (rowGroup), so only it holds the old id.
      const { encounter, encounterHistory: _history, ...rest } = state;
      assert.equal(JSON.stringify(rest).includes(OLD), false);
      assert.deepEqual(state.tokens[tokenId]?.actor, { inline: { ...inline, srdId: NEW } });
      assert.deepEqual(state.savedEncounters[encounterId]?.monsters, [{ srdId: NEW, count: 2 }]);
      assert.deepEqual(Object.keys(state.srdImages), [NEW]);
      assert.equal(state.srdImages[NEW]?.id, NEW);
      assert.equal(encounter?.entries[0]?.groupKey, OLD);
      const storedOps = db.storedRows.map((row) => (row as { op: Op }).op);
      assert.equal(JSON.stringify(storedOps.filter((op) => op.t !== "encounter.start")).includes(OLD), false, "no other stored op names the old id");
      assert.ok(db.storedRows.every((row) => (row as { op_version: number }).op_version === OP_VERSION));

      // The fight's undo and redo take it back and bring it again under the id it was stored with.
      await sendWithHistory(actor, conn, 5, { t: "undo" });
      const undone = await answerTo(sent, 5);
      assert.ok(undone !== "stuck" && undone.acks?.includes(5));
      assert.equal(actor.committed.state.encounter, null);
      await sendWithHistory(actor, conn, 6, { t: "redo" });
      const redone = await answerTo(sent, 6);
      assert.ok(redone !== "stuck" && redone.acks?.includes(6));

      const reasons: string[] = [];
      const reloaded = new FakeDb({ state: initial, opRows: db.storedRows, dmGrants: [dm.id] });
      const loaded = await loadRoom(reloaded.pool(), ROOM, (_seq, reason) => reasons.push(reason));
      assert.deepEqual(reasons, []);
      assert.equal(loaded?.replayFailed, false);
      assert.deepEqual(loaded?.state, actor.committed.state);
      assert.deepEqual(loaded?.state.srdImages[NEW]?.image, picture);
      assert.equal(loaded?.state.encounter?.entries[0]?.groupKey, OLD);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("handout pages (docs/design/design-v1-pdf-handouts.md 3.1)", () => {
  /** A room with two handout images and a map, by id. */
  function handoutRoom() {
    const dm = member("DM", "dm");
    const state = createInitialState({ roomName: "Handouts", dm });
    const ids = { first: uuidv7(), second: uuidv7(), map: uuidv7() };
    const row = (id: string, kind: string, width: number, height: number) => ({ id, room_id: ROOM, kind, width, height, uploaders: [dm.id] });
    const assetRows = [row(ids.first, "handout", 1584, 2048), row(ids.second, "handout", 2048, 1448), row(ids.map, "map", 4096, 4096)];
    return { dm, ids, db: new FakeDb({ state, dmGrants: [dm.id], assetRows }) };
  }
  const page = (assetId: string, width = 1, height = 1) => ({ assetId, width, height });

  test("a show of pages takes each page's size from its row, whatever the client sent", async () => {
    const { dm, ids, db } = handoutRoom();
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      const pages = [page(ids.first, 9, 9), page(ids.second), page(ids.first, 8192, 1)];
      await actor.op(conn, 1, { t: "handout.show", handout: { id: "h1", pages, title: "Strange letter", to: "all" } });
      const ev = await answerTo(sent, 1);
      assert.ok(ev !== "stuck" && ev.rejects === undefined);
      const shown = actor.committed.state.handouts.h1;
      assert.equal(shown?.assetId, ids.first);
      assert.deepEqual(shown?.pages, [page(ids.first, 1584, 2048), page(ids.second, 2048, 1448), page(ids.first, 1584, 2048)]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a page with no row, or a row of another kind, keeps the client's size and the show is refused as not here", async () => {
    const { dm, ids, db } = handoutRoom();
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      for (const [n, other] of [[1, uuidv7()], [2, ids.map]] as const) {
        await actor.op(conn, n, { t: "handout.show", handout: { id: `h${n}`, pages: [page(ids.first), page(other)], title: "Strange letter", to: "all" } });
        const ev = await answerTo(sent, n);
        assert.ok(ev !== "stuck");
        assert.equal(ev.rejects?.[0]?.code, "gone");
      }
      assert.deepEqual(actor.committed.state.handouts, {});
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a saved document takes each page's size from its row too", async () => {
    const { dm, ids, db } = handoutRoom();
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(conn, 1, { t: "handoutDoc.create", doc: { id: "d1", title: "Strange letter", pages: [page(ids.second, 3, 3), page(ids.first)] } });
      const ev = await answerTo(sent, 1);
      assert.ok(ev !== "stuck" && ev.rejects === undefined);
      assert.deepEqual(actor.committed.state.handoutDocs.d1?.pages, [page(ids.second, 2048, 1448), page(ids.first, 1584, 2048)]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a room at its storage quota deletes a document but saves none (docs/design/design-v1-pdf-handouts.md 3.3)", async () => {
    const { dm, ids, db } = handoutRoom();
    db.snapshot.state.handoutDocs.d1 = { id: "d1", rev: 0, title: "Strange letter", pages: [page(ids.first, 1584, 2048)], createdAt: new Date().toISOString() };
    const actor = await RoomActor.load(deps(db, { readOnly: true }));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(conn, 1, { t: "handoutDoc.create", doc: { id: "d2", title: "Map pack", pages: [page(ids.second)] } });
      const refused = await answerTo(sent, 1);
      assert.ok(refused !== "stuck");
      assert.equal(refused.rejects?.[0]?.code, "quota");
      await actor.op(conn, 2, { t: "handoutDoc.delete", docId: "d1" });
      const taken = await answerTo(sent, 2);
      assert.ok(taken !== "stuck" && taken.rejects === undefined);
      assert.deepEqual(actor.committed.state.handoutDocs, {});
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a show past the room's handout pages says that showing counts a document's pages again, and a save past them says what frees some", async () => {
    const { dm, ids, db } = handoutRoom();
    const full = Array.from({ length: LIMITS.handoutPages }, () => page(ids.first, 1584, 2048));
    for (let i = 0; i < LIMITS.handoutPagesPerRoom / LIMITS.handoutPages; i++) {
      db.snapshot.state.handoutDocs[`d${i}`] = { id: `d${i}`, rev: 0, title: "Strange letter", pages: full, createdAt: new Date().toISOString() };
    }
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(conn, 1, { t: "handout.show", handout: { id: "h1", pages: [page(ids.second)], title: "Strange letter", to: "all" } });
      const shown = await answerTo(sent, 1);
      assert.ok(shown !== "stuck");
      assert.deepEqual(shown.rejects, [{ n: 1, code: "quota", message: `${HANDOUT_PAGES_FULL}. ${SHOWING_COUNTS_AGAIN}` }]);
      await actor.op(conn, 2, { t: "handoutDoc.create", doc: { id: "d99", title: "Map pack", pages: [page(ids.second)] } });
      const saved = await answerTo(sent, 2);
      assert.ok(saved !== "stuck");
      assert.deepEqual(saved.rejects, [{ n: 2, code: "quota", message: HANDOUT_PAGES_FULL }]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("undo", () => {
  test("a brush stroke sent in several ops under one undo group undoes in one step", async () => {
    const dm = member("DM", "dm");
    const state = createInitialState({ roomName: "Strokes", dm });
    const sceneId = state.meta.playerSceneId!;
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      // A stroke across two chunks, flushed three times.
      await actor.op(conn, 1, { t: "build.paint", sceneId, terrain: "stone", cells: ["1,1"] }, "stroke");
      await actor.op(conn, 2, { t: "build.paint", sceneId, terrain: "stone", cells: ["2,1", "3,1"] }, "stroke");
      await actor.op(conn, 3, { t: "build.paint", sceneId, terrain: "stone", cells: ["17,1"] }, "stroke");
      assert.notEqual(await answerTo(sent, 3), "stuck");
      assert.equal(Object.keys(actor.committed.state.buildChunks).length, 2);
      await sendWithHistory(actor, conn, 4, { t: "undo" });
      const undone = await answerTo(sent, 4);
      assert.ok(undone !== "stuck" && undone.acks?.includes(4));
      assert.deepEqual(actor.committed.state.buildChunks, {});
      await sendWithHistory(actor, conn, 5, { t: "undo" });
      const empty = await answerTo(sent, 5);
      assert.ok(empty !== "stuck" && empty.rejects?.[0]?.message === "Play history changed. Check the next change.");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a folder of one scene renamed from its header undoes as the rename, and Move to folder as a move", async () => {
    const dm = member("DM", "dm");
    const state = createInitialState({ roomName: "Folders", dm });
    const sceneId = state.meta.playerSceneId!;
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, name: "Crypt", folder: "Act one" };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      // As the Scenes panel sends a rename (client/features/scenes/folders.ts sendFolderRename): one op, under a group.
      await actor.op(conn, 1, { t: "scene.update", sceneId, patch: { folder: "Act two" } }, "rename");
      await sendWithHistory(actor, conn, 2, { t: "undo", scope: "setup" });
      const renamed = await answerTo(sent, 2);
      assert.ok(renamed !== "stuck");
      assert.deepEqual(renamed.restored, [{ n: 2, what: "renaming the folder Act one to Act two" }]);
      // "Move to folder" sends the same op alone, and reads as the move it is.
      await actor.op(conn, 3, { t: "scene.update", sceneId, patch: { folder: "Act two" } });
      await sendWithHistory(actor, conn, 4, { t: "undo", scope: "setup" });
      const moved = await answerTo(sent, 4);
      assert.ok(moved !== "stuck");
      assert.deepEqual(moved.restored, [{ n: 4, what: "moving the scene Crypt to the folder Act two" }]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("an encounter placed as one gesture undoes in one step, named for every token it added", async () => {
    const dm = member("DM", "dm");
    const { state, tokenId } = roomWithGoblin(dm);
    const sceneId = state.meta.playerSceneId!;
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(conn, 1, { t: "encounter.start", entries: [{ id: uuidv7(), tokenId, value: 12 }] });
      // As the encounter builder sends it (client/features/encounters/drop.ts): the tokens, then their rows.
      const placed = [uuidv7(), uuidv7(), uuidv7()];
      let n = 2;
      for (const [i, id] of placed.entries()) {
        await actor.op(conn, n++, { t: "token.create", token: { id, sceneId, kind: "monster", name: "Wolf", size: "medium", x: 3 + i, y: 3, actor: { inline } } }, "drop");
      }
      await actor.op(conn, n++, { t: "encounter.add", entries: placed.map((id) => ({ id: uuidv7(), tokenId: id })) }, "drop");
      assert.notEqual(await answerTo(sent, n - 1), "stuck");
      assert.equal(actor.committed.state.encounter?.entries.length, 4);
      await sendWithHistory(actor, conn, n, { t: "undo" });
      const undone = await answerTo(sent, n);
      assert.ok(undone !== "stuck");
      assert.deepEqual(undone.restored, [{ n, what: "adding 3 tokens" }]);
      assert.deepEqual(Object.keys(actor.committed.state.tokens), [tokenId]);
      assert.equal(actor.committed.state.encounter?.entries.length, 1);
      await sendWithHistory(actor, conn, n + 1, { t: "redo" });
      const redone = await answerTo(sent, n + 1);
      assert.ok(redone !== "stuck");
      assert.deepEqual(redone.restored, [{ n: n + 1, what: "adding 3 tokens" }]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("undo answers", () => {
  test("a refused undo of the party's Long Rest names who changed since, not the first who rested", async () => {
    const [dm, other] = [member("DM", "dm"), member("Laptop", "dm")];
    const { state } = roomWithGoblin(dm);
    const hurt = { ...inline, hp: { cur: 3, max: 20, temp: 0 } };
    state.characters = { thorn: testCharacter("thorn", { name: "Thorn", actor: hurt }), bree: testCharacter("bree", { name: "Bree", actor: hurt }), vex: testCharacter("vex", { name: "Vex", actor: hurt }) };
    const db = new FakeDb({ state, dmGrants: [dm.id, other.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, dm);
      const laptop = connect(actor, other);
      await hello(actor, phone.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, laptop.conn, { clientId: "c2", resumeFrom: 1 });
      let n = 0;
      let hits = 0;
      for (const [hit, words] of [
        [["bree"], "Bree was changed since"],
        [["vex", "bree"], "Bree and Vex were changed since"],
        [["thorn", "bree", "vex"], "Thorn and 2 others were changed since"],
      ] as const) {
        for (const characterId of ["thorn", "bree", "vex"]) await actor.op(phone.conn, ++n, { t: "actor.rest", target: { characterId }, kind: "long" }, words);
        assert.notEqual(await answerTo(phone.sent, n), "stuck");
        for (const characterId of hit) await actor.op(laptop.conn, ++hits, { t: "actor.hp", target: { characterId }, change: { kind: "damage", amount: 1 } });
        assert.notEqual(await answerTo(laptop.sent, hits), "stuck");
        await sendWithHistory(actor, phone.conn, ++n, { t: "undo" });
        const refused = await answerTo(phone.sent, n);
        assert.ok(refused !== "stuck");
        assert.deepEqual(refused.rejects, [{ n, code: "invalid", message: `could not undo a Long Rest for 3 characters: ${words}` }]);
      }
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("undos of one token chain, say what they took back, and a refusal names the step", async () => {
    const dm = member("DM", "dm");
    const other = member("Laptop", "dm");
    const { state, tokenId } = roomWithGoblin(dm);
    const db = new FakeDb({ state, dmGrants: [dm.id, other.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, dm);
      const laptop = connect(actor, other);
      await hello(actor, phone.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, laptop.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "token.move", tokenId, x: 2, y: 2 });
      await actor.op(phone.conn, 2, { t: "token.update", tokenId, patch: { name: "Snik" } });
      await actor.op(phone.conn, 3, { t: "token.move", tokenId, x: 3, y: 3 });
      await sendWithHistory(actor, phone.conn, 4, { t: "undo" });
      await sendWithHistory(actor, phone.conn, 5, { t: "undo", scope: "setup" });
      const second = await answerTo(phone.sent, 5);
      assert.ok(second !== "stuck");
      const restored = phone.sent.flatMap((m) => (m.t === "ev" ? (m.restored ?? []) : []));
      assert.deepEqual(restored, [
        { n: 4, what: "moving Snik" },
        { n: 5, what: "renaming Goblin to Snik" },
      ]);
      assert.deepEqual([actor.committed.state.tokens[tokenId]!.name, actor.committed.state.tokens[tokenId]!.x], ["Goblin", 2]);
      // The laptop moves it, so the phone's first move is no longer its to take back.
      await actor.op(laptop.conn, 1, { t: "token.move", tokenId, x: 9, y: 9 });
      assert.notEqual(await answerTo(laptop.sent, 1), "stuck");
      await sendWithHistory(actor, phone.conn, 6, { t: "undo" });
      const refused = await answerTo(phone.sent, 6);
      assert.ok(refused !== "stuck");
      assert.deepEqual(refused.rejects, [{ n: 6, code: "invalid", message: "could not undo moving Goblin: it was changed since" }]);
      assert.equal(refused.restored, undefined);
      assert.equal(laptop.sent.some((m) => m.t === "ev" && m.restored), false, "only the member who undid hears what");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a player's undo of a drawing on a scene the players have left answers that it is not here, whether the scene is still there or not", async () => {
    const dm = member("DM", "dm");
    const ayla = member("Ayla", "player");
    const bram = member("Bram", "player");
    const { state } = roomWithGoblin(dm);
    state.members[ayla.id] = ayla;
    state.members[bram.id] = bram;
    const mat = state.meta.playerSceneId!;
    const cave = uuidv7();
    const made = applyOp(state, { t: "scene.create", scene: { id: cave, name: "Cave", bounds: { w: 10, h: 10 } } }, { memberId: dm.id, role: "dm" }, { seq: 2, at: new Date().toISOString() });
    assert.ok(made.ok);
    const db = new FakeDb({ state: made.state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phones = [connect(actor, ayla, "player"), connect(actor, bram, "player")];
      await hello(actor, table.conn, { clientId: "dm", resumeFrom: 1 });
      const drawings: string[] = [];
      for (const [i, phone] of phones.entries()) {
        const who = i === 0 ? ayla : bram;
        const id = uuidv7();
        drawings.push(id);
        await hello(actor, phone.conn, { clientId: who.name, resumeFrom: 1 });
        const drawing = { id, sceneId: mat, kind: "line" as const, points: [1, 1, 2, 2], style: { stroke: "#ffffff", width: 2, opacity: 1 }, ownerId: who.id, visibility: "all" as const };
        await actor.op(phone.conn, 1, { t: "drawing.create", drawing });
        await actor.op(phone.conn, 2, { t: "drawing.delete", drawingId: id });
        assert.notEqual(await answerTo(phone.sent, 2), "stuck");
      }
      // The players move on, and the scene they drew on stays for Ayla's undo and is deleted before Bram's.
      await actor.op(table.conn, 1, { t: "room.setPlayerScene", sceneId: cave });
      assert.notEqual(await answerTo(table.sent, 1), "stuck");
      await sendWithHistory(actor, phones[0]!.conn, 3, { t: "undo" });
      const kept = await answerTo(phones[0]!.sent, 3);
      await actor.op(table.conn, 2, { t: "scene.delete", sceneId: mat });
      assert.notEqual(await answerTo(table.sent, 2), "stuck");
      await sendWithHistory(actor, phones[1]!.conn, 3, { t: "undo" });
      const deleted = await answerTo(phones[1]!.sent, 3);
      for (const answer of [kept, deleted]) {
        assert.ok(answer !== "stuck");
        assert.deepEqual(answer.rejects, [{ n: 3, code: "gone", message: "could not undo erasing a drawing: that is not here" }]);
      }
      assert.deepEqual(drawings.map((id) => actor.committed.state.drawings[id]), [undefined, undefined]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("taking an HP change back from the log", () => {
  test("the DM takes back anyone's change from its line, once, and a change since refuses it", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[player.id] = player;
    state.meta.settings.playersApplyDamage = true;
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      const goblinHp = () => {
        const a = actor.committed.state.tokens[tokenId]!.actor;
        return "inline" in a ? a.inline.hp.cur : -1;
      };
      const lastHpLine = () => [...actor.committed.state.log].reverse().find((e) => e.data?.type === "hp" && !e.data.back)!.id;
      await actor.op(phone.conn, 1, { t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 3 } });
      assert.notEqual(await answerTo(phone.sent, 1), "stuck");
      const line = lastHpLine();
      await sendWithHistory(actor, phone.conn, 2, { t: "undo", log: line });
      const forbidden = await answerTo(phone.sent, 2);
      assert.ok(forbidden !== "stuck");
      assert.deepEqual(forbidden.rejects, [{ n: 2, code: "forbidden", message: "only the DM takes back a change from the log" }]);
      await sendWithHistory(actor, table.conn, 1, { t: "undo", log: line });
      const undone = await answerTo(table.sent, 1);
      assert.ok(undone !== "stuck");
      assert.deepEqual(undone.restored, [{ n: 1, what: "damaging Goblin" }]);
      assert.equal(goblinHp(), 7);
      // A change taken back from the log goes on no stack: Redo would put it back with no line to say so.
      await sendWithHistory(actor, table.conn, 2, { t: "redo" });
      const redone = await answerTo(table.sent, 2);
      assert.ok(redone !== "stuck");
      assert.deepEqual(redone.rejects, [{ n: 2, code: "invalid", message: "Play history changed. Check the next change." }]);
      assert.equal(goblinHp(), 7);
      await sendWithHistory(actor, table.conn, 3, { t: "undo" });
      const undone3 = await answerTo(table.sent, 3);
      assert.ok(undone3 !== "stuck");
      assert.deepEqual(undone3.rejects, [{ n: 3, code: "invalid", message: "Play history changed. Check the next change." }]);
      assert.equal(goblinHp(), 7);
      await sendWithHistory(actor, table.conn, 4, { t: "undo", log: line });
      const twice = await answerTo(table.sent, 4);
      assert.ok(twice !== "stuck");
      assert.deepEqual(twice.rejects, [{ n: 4, code: "invalid", message: "could not undo damaging Goblin: it was already taken back" }]);
      // Two more hits: the older one is no longer what the goblin holds.
      await actor.op(table.conn, 5, { t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 2 } });
      assert.notEqual(await answerTo(table.sent, 5), "stuck");
      const older = lastHpLine();
      await actor.op(table.conn, 6, { t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 1 } });
      assert.notEqual(await answerTo(table.sent, 6), "stuck");
      await sendWithHistory(actor, table.conn, 7, { t: "undo", log: older });
      const changed = await answerTo(table.sent, 7);
      assert.ok(changed !== "stuck");
      assert.deepEqual(changed.rejects, [{ n: 7, code: "invalid", message: "could not undo damaging Goblin: it was changed since" }]);
      assert.equal(goblinHp(), 4);
      const restores = db.storedOps.filter((op) => (op as { t: string }).t === "sys.restore") as { undid?: string; deps?: boolean }[];
      assert.ok(restores.some((op) => op.undid === line && op.deps === true), "the stored restore names its line");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("a condition the DM hid", () => {
  test("gets the owner the same refusal, code and words alike, as a condition that is not there", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[player.id] = player;
    const goblin = state.tokens[tokenId]!;
    const actorOf = goblin.actor as { inline: Actor };
    state.tokens[tokenId] = { ...goblin, ownerIds: [player.id], actor: { inline: { ...actorOf.inline, effects: [{ id: "secret", key: "poisoned", hiddenFromPlayers: true }] } } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      const refusal = async (n: number, effectId: string, op: "update" | "remove") => {
        const target = { tokenId };
        await actor.op(phone.conn, n, op === "update" ? { t: "actor.effect.update", target, effectId, patch: { level: 2 } } : { t: "actor.effect.remove", target, effectId });
        const answer = await answerTo(phone.sent, n);
        assert.ok(answer !== "stuck");
        return answer.rejects?.map((r) => ({ code: r.code, message: r.message }));
      };
      assert.deepEqual(await refusal(1, "secret", "update"), await refusal(2, "removed", "update"));
      assert.deepEqual(await refusal(3, "secret", "remove"), await refusal(4, "removed", "remove"));
      assert.deepEqual(await refusal(5, "secret", "remove"), [{ code: "gone", message: "that is not here" }]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("a player's undo", () => {
  test("takes back their own move alone, keeps damage dealt since, and refuses once someone moved the token", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[player.id] = player;
    state.tokens[tokenId] = { ...state.tokens[tokenId]!, ownerIds: [player.id] };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "token.move", tokenId, x: 5, y: 5 });
      await actor.op(table.conn, 1, { t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 3 } });
      assert.notEqual(await answerTo(table.sent, 1), "stuck");
      await sendWithHistory(actor, phone.conn, 2, { t: "undo" });
      const undone = await answerTo(phone.sent, 2);
      assert.ok(undone !== "stuck");
      assert.deepEqual(undone.restored, [{ n: 2, what: "moving Goblin" }]);
      const goblin = () => actor.committed.state.tokens[tokenId]!;
      assert.deepEqual([goblin().x, goblin().y], [1, 1]);
      const hurt = goblin().actor;
      assert.equal("inline" in hurt && hurt.inline.hp.cur, 4);
      await sendWithHistory(actor, phone.conn, 3, { t: "redo" });
      assert.notEqual(await answerTo(phone.sent, 3), "stuck");
      assert.deepEqual([goblin().x, goblin().y], [5, 5]);
      // The DM moves it on, so the player's move is no longer theirs to take back.
      await sendWithHistory(actor, phone.conn, 4, { t: "undo" });
      await sendWithHistory(actor, phone.conn, 5, { t: "redo" });
      await actor.op(table.conn, 2, { t: "token.move", tokenId, x: 8, y: 8 });
      assert.notEqual(await answerTo(table.sent, 2), "stuck");
      await sendWithHistory(actor, phone.conn, 6, { t: "undo" });
      const refused = await answerTo(phone.sent, 6);
      assert.ok(refused !== "stuck");
      assert.deepEqual(refused.rejects, [{ n: 6, code: "invalid", message: "could not undo moving Goblin: it was moved or resized since" }]);
      assert.deepEqual([goblin().x, goblin().y], [8, 8]);
      const restores = db.storedOps.filter((op) => (op as { t: string }).t === "sys.restore");
      assert.ok(restores.length >= 3 && restores.every((op) => (op as { deps?: boolean }).deps === true));
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("takes back their own change of elevation after a move on its own, then the move", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[player.id] = player;
    state.tokens[tokenId] = { ...state.tokens[tokenId]!, ownerIds: [player.id] };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      const goblin = () => actor.committed.state.tokens[tokenId]!;
      await actor.op(phone.conn, 1, { t: "token.move", tokenId, x: 5, y: 5 });
      await actor.op(phone.conn, 2, { t: "token.update", tokenId, patch: { elevation: 10 } });
      await sendWithHistory(actor, phone.conn, 3, { t: "undo" });
      const first = await answerTo(phone.sent, 3);
      assert.ok(first !== "stuck");
      assert.deepEqual(first.restored, [{ n: 3, what: "changing Goblin" }]);
      assert.deepEqual([goblin().x, goblin().y, goblin().elevation], [5, 5, 0]);
      await sendWithHistory(actor, phone.conn, 4, { t: "undo" });
      const second = await answerTo(phone.sent, 4);
      assert.ok(second !== "stuck");
      assert.deepEqual(second.restored, [{ n: 4, what: "moving Goblin" }]);
      assert.deepEqual([goblin().x, goblin().y, goblin().elevation], [1, 1, 0]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("the bar's undos walk a drag and its height changes back one step at a time, each named by its op", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[player.id] = player;
    state.tokens[tokenId] = { ...state.tokens[tokenId]!, ownerIds: [player.id] };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      const goblin = () => actor.committed.state.tokens[tokenId]!;
      await actor.op(phone.conn, 1, { t: "token.move", tokenId, x: 5, y: 5 });
      for (const [n, elevation] of [[2, 5], [3, 10], [4, 15]] as const) await actor.op(phone.conn, n, { t: "token.update", tokenId, patch: { elevation } });
      for (const [n, of, after] of [[5, 4, [5, 5, 10]], [6, 3, [5, 5, 5]], [7, 2, [5, 5, 0]], [8, 1, [1, 1, 0]]] as const) {
        await sendWithHistory(actor, phone.conn, n, { t: "undo", of });
        const answer = await answerTo(phone.sent, n);
        assert.ok(answer !== "stuck" && answer.restored?.length === 1, `the undo of op ${of}`);
        assert.deepEqual([goblin().x, goblin().y, goblin().elevation], after);
      }
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("takes back their own change of elevation on a locked token, which they may make", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[player.id] = player;
    state.tokens[tokenId] = { ...state.tokens[tokenId]!, ownerIds: [player.id], locked: true };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "token.update", tokenId, patch: { elevation: 10 } });
      await sendWithHistory(actor, phone.conn, 2, { t: "undo" });
      const undone = await answerTo(phone.sent, 2);
      assert.ok(undone !== "stuck");
      assert.deepEqual(undone.restored, [{ n: 2, what: "changing Goblin" }]);
      assert.equal(actor.committed.state.tokens[tokenId]!.elevation, 0);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("an undo meant for one move takes back that move or nothing, whatever this or another device did since", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[player.id] = player;
    state.tokens[tokenId] = { ...state.tokens[tokenId]!, ownerIds: [player.id] };
    const other = uuidv7();
    state.tokens[other] = { ...state.tokens[tokenId]!, id: other, name: "Wolf" };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      const laptop = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, laptop.conn, { clientId: "c2", resumeFrom: 1 });
      const at = (id: string) => [actor.committed.state.tokens[id]!.x, actor.committed.state.tokens[id]!.y];
      const notNewest = { code: "invalid", message: "could not undo that move: it is no longer your newest change" };

      await actor.op(phone.conn, 1, { t: "token.move", tokenId, x: 5, y: 5 });
      await actor.op(phone.conn, 2, { t: "token.move", tokenId: other, x: 6, y: 6 });
      await sendWithHistory(actor, phone.conn, 3, { t: "undo" });
      assert.notEqual(await answerTo(phone.sent, 3), "stuck");
      assert.deepEqual(at(other), [1, 1]);
      // The Wolf's bar still offered its move: the Goblin's stays where it is.
      await sendWithHistory(actor, phone.conn, 4, { t: "undo", of: 2 });
      const stale = await answerTo(phone.sent, 4);
      assert.ok(stale !== "stuck");
      assert.deepEqual(stale.rejects, [{ n: 4, ...notNewest }]);
      assert.deepEqual(at(tokenId), [5, 5]);

      // The laptop's move, under the same op number, is not the phone's.
      await actor.op(laptop.conn, 1, { t: "token.move", tokenId: other, x: 7, y: 7 });
      assert.notEqual(await answerTo(laptop.sent, 1), "stuck");
      await sendWithHistory(actor, phone.conn, 5, { t: "undo", of: 1 });
      const covered = await answerTo(phone.sent, 5);
      assert.ok(covered !== "stuck");
      assert.deepEqual(covered.rejects, [{ n: 5, ...notNewest }]);
      assert.deepEqual(at(other), [7, 7]);

      await sendWithHistory(actor, laptop.conn, 2, { t: "undo", of: 1 });
      const own = await answerTo(laptop.sent, 2);
      assert.ok(own !== "stuck");
      assert.deepEqual(own.restored, [{ n: 2, what: "moving Wolf" }]);
      await sendWithHistory(actor, phone.conn, 6, { t: "undo", of: 1 });
      const first = await answerTo(phone.sent, 6);
      assert.ok(first !== "stuck");
      assert.deepEqual(first.restored, [{ n: 6, what: "moving Goblin" }]);
      assert.deepEqual(at(tokenId), [1, 1]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("refuses once the DM sent the token to another scene, though it stands on the same spot there", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[player.id] = player;
    state.tokens[tokenId] = { ...state.tokens[tokenId]!, ownerIds: [player.id] };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "token.move", tokenId, x: 5, y: 5 });
      const crypt = uuidv7();
      await actor.op(table.conn, 1, { t: "scene.create", scene: { id: crypt, name: "Crypt", bounds: { w: 30, h: 30 } } });
      await actor.op(table.conn, 2, { t: "token.update", tokenId, patch: { sceneId: crypt } });
      await actor.op(table.conn, 3, { t: "room.setPlayerScene", sceneId: crypt });
      assert.notEqual(await answerTo(table.sent, 3), "stuck");
      await sendWithHistory(actor, phone.conn, 2, { t: "undo" });
      const refused = await answerTo(phone.sent, 2);
      assert.ok(refused !== "stuck");
      assert.deepEqual(refused.rejects, [{ n: 2, code: "invalid", message: "could not undo moving Goblin: it was moved or resized since" }]);
      const goblin = actor.committed.state.tokens[tokenId]!;
      assert.deepEqual([goblin.sceneId, goblin.x, goblin.y], [crypt, 5, 5]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("names a token with a hidden name as the player saw it", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[player.id] = player;
    state.meta.settings.playersMoveAny = [player.id];
    state.tokens[tokenId] = { ...state.tokens[tokenId]!, name: "Doppelganger", number: 2, nameHidden: true, publicName: "Merchant" };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "token.move", tokenId, x: 5, y: 5 });
      await sendWithHistory(actor, phone.conn, 2, { t: "undo" });
      const undone = await answerTo(phone.sent, 2);
      assert.ok(undone !== "stuck");
      assert.deepEqual(undone.restored, [{ n: 2, what: "moving Merchant" }]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("undo and replay", () => {
  test("an undo is stored with the server's mark, so its reference checks apply live and on replay alike", async () => {
    const dm = member("DM", "dm");
    const other = member("Laptop", "dm");
    const db = new FakeDb({ state: createInitialState({ roomName: "Marked", dm }), dmGrants: [dm.id, other.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, dm);
      const laptop = connect(actor, other);
      await hello(actor, phone.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, laptop.conn, { clientId: "c2", resumeFrom: 1 });
      const sceneId = uuidv7();
      await actor.op(phone.conn, 1, { t: "scene.create", scene: { id: sceneId, name: "Crypt", bounds: { w: 30, h: 30 } } });
      assert.notEqual(await answerTo(phone.sent, 1), "stuck");
      const tokenId = uuidv7();
      await actor.op(laptop.conn, 1, { t: "token.create", token: { id: tokenId, sceneId, kind: "monster", name: "Rat", size: "tiny", x: 1, y: 1, actor: { inline } } });
      assert.notEqual(await answerTo(laptop.sent, 1), "stuck");
      // The laptop's token is on the scene, so the phone may not take the scene back.
      await sendWithHistory(actor, phone.conn, 2, { t: "undo", scope: "setup" });
      const refused = await answerTo(phone.sent, 2);
      assert.ok(refused !== "stuck");
      assert.match(refused.rejects?.[0]?.message ?? "", /^could not undo .*: other work depends on it$/);
      assert.ok(actor.committed.state.scenes[sceneId]);
      await sendWithHistory(actor, laptop.conn, 2, { t: "undo" });
      const undone = await answerTo(laptop.sent, 2);
      assert.ok(undone !== "stuck" && undone.acks?.includes(2));
      assert.equal(actor.committed.state.tokens[tokenId], undefined);
      const restores = db.storedOps.filter((op) => (op as { t: string }).t === "sys.restore");
      assert.equal(restores.length, 1);
      assert.equal((restores[0] as { deps?: boolean }).deps, true);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("the path of a turn and a player's undo", () => {
  test("the bar's undos take back a mark that a move doesn't count, then the move with its leg, and damage dealt since stays", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, tokenId } = roomWithGoblin(dm);
    state.members[player.id] = player;
    state.tokens[tokenId] = { ...state.tokens[tokenId]!, ownerIds: [player.id] };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(table.conn, 1, { t: "encounter.start", entries: [{ id: uuidv7(), tokenId, value: 12 }] });
      await actor.op(table.conn, 2, { t: "encounter.next" });
      const goblin = () => actor.committed.state.tokens[tokenId]!;
      const legs = () => goblin().path?.stops.map((s) => [s.x, s.y, s.uncounted === true]);
      await actor.op(phone.conn, 1, { t: "token.move", tokenId, x: 5, y: 5 });
      await actor.op(phone.conn, 2, { t: "token.countLeg", tokenId, counts: false });
      await actor.op(table.conn, 3, { t: "actor.hp", target: { tokenId }, change: { kind: "damage", amount: 3 } });
      assert.notEqual(await answerTo(table.sent, 3), "stuck");
      assert.deepEqual(legs(), [[1, 1, false], [5, 5, true]]);
      await sendWithHistory(actor, phone.conn, 3, { t: "undo", of: 2 });
      const unmarked = await answerTo(phone.sent, 3);
      assert.ok(unmarked !== "stuck");
      assert.deepEqual(unmarked.restored, [{ n: 3, what: "not counting the last move of Goblin" }]);
      assert.deepEqual(legs(), [[1, 1, false], [5, 5, false]]);
      await sendWithHistory(actor, phone.conn, 4, { t: "undo", of: 1 });
      assert.notEqual(await answerTo(phone.sent, 4), "stuck");
      assert.deepEqual([goblin().x, goblin().y, goblin().path], [1, 1, undefined]);
      const hurt = goblin().actor;
      assert.equal("inline" in hurt && hurt.inline.hp.cur, 4);
      await sendWithHistory(actor, phone.conn, 5, { t: "redo" });
      assert.notEqual(await answerTo(phone.sent, 5), "stuck");
      assert.deepEqual(legs(), [[1, 1, false], [5, 5, false]], "a redo puts the leg back with the move");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("an area's damage", () => {
  test("takes every creature's HP back in one undo, named for how many it hit", async () => {
    const dm = member("DM", "dm");
    const { state, tokenId } = roomWithGoblin(dm);
    const second = uuidv7();
    state.tokens[second] = { ...state.tokens[tokenId]!, id: second, x: 2, number: 2, actor: { inline: { ...inline, hp: { cur: 7, max: 7, temp: 3 } } } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      const hp = (id: string) => {
        const a = actor.committed.state.tokens[id]!.actor;
        return "inline" in a ? a.inline.hp : null;
      };
      await actor.op(table.conn, 1, { t: "actor.damageMany", hits: [{ target: { tokenId }, amount: 6 }, { target: { tokenId: second }, amount: 6 }] });
      assert.notEqual(await answerTo(table.sent, 1), "stuck");
      assert.deepEqual([hp(tokenId), hp(second)], [{ cur: 1, max: 7, temp: 0 }, { cur: 4, max: 7, temp: 0 }]);
      await sendWithHistory(actor, table.conn, 2, { t: "undo" });
      const undone = await answerTo(table.sent, 2);
      assert.ok(undone !== "stuck");
      assert.deepEqual(undone.restored, [{ n: 2, what: "damaging 2 creatures" }]);
      assert.deepEqual([hp(tokenId), hp(second)], [{ cur: 7, max: 7, temp: 0 }, { cur: 7, max: 7, temp: 3 }]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("logs each creature's HP as one change, so the DM takes one back alone, and the area's own undo then refuses", async () => {
    const dm = member("DM", "dm");
    const { state, tokenId } = roomWithGoblin(dm);
    const second = uuidv7();
    state.tokens[second] = { ...state.tokens[tokenId]!, id: second, x: 2, number: 2, actor: { inline: { ...inline, hp: { cur: 7, max: 7, temp: 3 } } } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      const hp = (id: string) => {
        const a = actor.committed.state.tokens[id]!.actor;
        return "inline" in a ? a.inline.hp : null;
      };
      await actor.op(table.conn, 1, { t: "actor.damageMany", hits: [{ target: { tokenId }, amount: 6 }, { target: { tokenId: second }, amount: 6 }] });
      assert.notEqual(await answerTo(table.sent, 1), "stuck");
      const lineOf = (id: string) => {
        const entry = actor.committed.state.log.find((e) => e.data?.type === "hp" && e.data.tokenId === id && !e.data.back);
        assert.ok(entry?.data?.type === "hp");
        return { id: entry.id, data: entry.data };
      };
      assert.deepEqual([lineOf(tokenId).data.left, lineOf(tokenId).data.revert?.before.hp], [{ cur: 1, max: 7, temp: 0 }, { cur: 7, max: 7, temp: 0 }]);
      assert.deepEqual([lineOf(second).data.left, lineOf(second).data.revert?.before.hp], [{ cur: 4, max: 7, temp: 0 }, { cur: 7, max: 7, temp: 3 }]);
      await sendWithHistory(actor, table.conn, 2, { t: "undo", log: lineOf(second).id });
      const one = await answerTo(table.sent, 2);
      assert.ok(one !== "stuck");
      // The table numbered the two Goblins as the first batch met them, in id order.
      assert.deepEqual(one.restored, [{ n: 2, what: `damaging Goblin ${actor.committed.state.tokens[second]!.number}` }]);
      assert.ok(actor.committed.state.tokens[second]!.number !== undefined);
      assert.deepEqual([hp(tokenId), hp(second)], [{ cur: 1, max: 7, temp: 0 }, { cur: 7, max: 7, temp: 3 }]);
      // The area's step would put back the creature the DM already took back, so it refuses and changes nothing.
      await sendWithHistory(actor, table.conn, 3, { t: "undo" });
      const whole = await answerTo(table.sent, 3);
      assert.ok(whole !== "stuck");
      assert.deepEqual(whole.rejects, [{ n: 3, code: "invalid", message: "could not undo damaging 2 creatures: Goblin 2 was changed since" }]);
      assert.deepEqual([hp(tokenId), hp(second)], [{ cur: 1, max: 7, temp: 0 }, { cur: 7, max: 7, temp: 3 }]);
      // The other creature's line still comes back on its own.
      await sendWithHistory(actor, table.conn, 4, { t: "undo", log: lineOf(tokenId).id });
      const other = await answerTo(table.sent, 4);
      assert.ok(other !== "stuck");
      assert.deepEqual(other.restored, [{ n: 4, what: `damaging Goblin ${actor.committed.state.tokens[tokenId]!.number}` }]);
      assert.deepEqual(hp(tokenId), { cur: 7, max: 7, temp: 0 });
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("pit traps' walls counted ahead in the limits step (docs/design/design-v1-traps.md 6.7)", () => {
  test("a pit trap that would take a vision scene past its sight pieces is refused when made, and one without a pit never counts", async () => {
    const dm = member("DM", "dm");
    const state = createInitialState({ roomName: "Pits", dm });
    const sceneId = state.meta.playerSceneId!;
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, bounds: { w: 200, h: 200 }, vision: { on: true, light: "bright" } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      let n = 0;
      const send = async (op: Op) => {
        await sendWithHistory(actor, conn, ++n, op);
        const answer = await answerTo(sent, n);
        assert.ok(answer !== "stuck");
        return answer.rejects?.find((r) => r.n === n) ?? null;
      };
      const rig = (pit: boolean) => ({ on: ["enter" as const], who: "any" as const, floor: true, resets: "never" as const, stops: true, foundOnSpring: true, hits: "trigger" as const, actions: [], find: [], notice: false, ...(pit ? { pit: { floor: -10 } } : {}) });
      // Pits of 20 x 20 squares, set apart so each counts its own rim, until the next is refused.
      let made = 0;
      let refusal = null;
      for (let i = 0; i < 49 && refusal === null; i++) {
        const x = (i % 8) * 24;
        const y = Math.floor(i / 8) * 24;
        refusal = await send({ t: "trap.create", trap: { id: `pit${i}`, sceneId, name: "Pit", zone: { cells: [{ x, y, w: 20, h: 20 }] }, rig: rig(true) } });
        if (refusal === null) made++;
      }
      assert.ok(made > 0 && refusal !== null, `${made} made`);
      assert.equal(refusal.code, "quota");
      assert.match(refusal.message, /more than vision can handle/);
      assert.equal(Object.keys(actor.committed.state.traps).length, made);
      // A plate opens nothing, so it is taken however full the count is.
      assert.equal(await send({ t: "trap.create", trap: { id: "plate", sceneId, name: "Plate", zone: { cells: [{ x: 0, y: 190, w: 20, h: 5 }] }, rig: rig(false) } }), null);
      // Taking a pit away is taken too.
      assert.equal(await send({ t: "trap.update", trapId: "pit0", patch: { rig: { pit: null } } }), null);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("the split's caps in the limits step", () => {
  const wall = (id: number, ax: number, ay: number, bx: number, by: number) => ({ id: `w${String(id).padStart(11, "0")}`, a: [ax, ay] as [number, number], b: [bx, by] as [number, number], f: { kind: "wall" as const } });

  test("a dense pile of free walls in one cell is refused at the op that would make it", async () => {
    const dm = member("DM", "dm");
    const state = createInitialState({ roomName: "Pile", dm });
    const sceneId = state.meta.playerSceneId!;
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      const pile = Array.from({ length: 300 }, (_, k) => wall(k, 10 + (k % 64) / 64, 10, 10 + ((k * 7) % 64) / 64, 11));
      await actor.op(conn, 1, { t: "build.walls", sceneId, put: pile.slice(0, 20) });
      await actor.op(conn, 2, { t: "build.walls", sceneId, put: pile });
      const accepted = await answerTo(sent, 1);
      assert.ok(accepted !== "stuck" && accepted.acks?.includes(1));
      const refused = await answerTo(sent, 2);
      assert.ok(refused !== "stuck");
      assert.deepEqual(refused.rejects, [{ n: 2, code: "quota", message: splitRefusal("pieces") }]);
      const walls = Object.values(actor.committed.state.buildChunks).flatMap((c) => c.walls ?? []);
      assert.equal(walls.length, 20);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("painting, drawing edges and turning automatic walls on are refused when their walls would cross free walls past a cap", async () => {
    const dm = member("DM", "dm");
    const state = createInitialState({ roomName: "Stripes", dm });
    const sceneId = state.meta.playerSceneId!;
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const { conn, sent } = connect(actor, dm);
      await hello(actor, conn, { clientId: "c1", resumeFrom: 1 });
      let n = 0;
      const send = async (op: Parameters<RoomActor["op"]>[2]) => {
        await sendWithHistory(actor, conn, ++n, op);
        const answer = await answerTo(sent, n);
        assert.ok(answer !== "stuck");
        return answer.rejects?.find((r) => r.n === n) ?? null;
      };
      const refused = { code: "quota", message: splitRefusal("pieces") };
      // Two batches of near-vertical free walls, which never meet each other, each a twentieth of the pieces cap.
      const size = LIMITS.splitPiecesPerScene / 20;
      const batch = (y0: number, base: number) => Array.from({ length: size }, (_, k) => wall(base + k, 0.5 + k / 32, y0, 0.5 + k / 32 + 1 / 64, y0 + 7));
      assert.equal(await send({ t: "build.walls", sceneId, put: batch(0.5, 0) }), null);
      assert.equal(await send({ t: "build.walls", sceneId, put: batch(8.5, size) }), null);
      const row = (y: number) => Array.from({ length: 18 }, (_, x) => `${x},${y}`);
      // Rows 1, 3, 5 and 7 painted: walls along y = 1 to 8, seven of them across the first batch, 7 x 2 pieces a wall, 70% of the cap.
      assert.equal(await send({ t: "build.paint", sceneId, terrain: "stone", cells: [1, 3, 5, 7].flatMap(row) }), null);
      // Four more lines across the second batch would add 40% more.
      assert.deepEqual(await send({ t: "build.paint", sceneId, terrain: "stone", cells: [9, 11].flatMap(row) }), { n, ...refused });
      const lines = [9, 10, 11, 12].flatMap((y) => Array.from({ length: 18 }, (_, x) => ({ key: `${x},${y},n`, feature: { kind: "wall" as const } })));
      assert.deepEqual(await send({ t: "build.edge", sceneId, edges: lines }), { n, ...refused });
      // With automatic walls off, the same paint makes no walls, and turning them back on is what is refused.
      assert.equal(await send({ t: "scene.update", sceneId, patch: { autoWalls: "off" } }), null);
      assert.equal(await send({ t: "build.paint", sceneId, terrain: "stone", cells: [9, 11].flatMap(row) }), null);
      assert.deepEqual(await send({ t: "scene.update", sceneId, patch: { autoWalls: "all" } }), { n, ...refused });
      assert.equal(actor.committed.state.scenes[sceneId]!.autoWalls, "off");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("an undo that would put the scene over a cap says so", async () => {
    const dm = member("DM", "dm");
    const other = member("Laptop", "dm");
    const state = createInitialState({ roomName: "Undo pile", dm });
    const sceneId = state.meta.playerSceneId!;
    const db = new FakeDb({ state, dmGrants: [dm.id, other.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, dm);
      const laptop = connect(actor, other);
      await hello(actor, phone.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, laptop.conn, { clientId: "c2", resumeFrom: 1 });
      // Two families of parallel walls on either side of the chunk border at x = 16. Each alone is fine, together they cross thousands of times.
      const west = Array.from({ length: 150 }, (_, k) => wall(k, 15, 10 + k / 64, 16.5, 10.5 + k / 64));
      const east = Array.from({ length: 150 }, (_, k) => wall(k, 15.5, 10.5 + k / 64, 17, 10 + k / 64));
      await actor.op(phone.conn, 1, { t: "build.walls", sceneId, put: west });
      await actor.op(phone.conn, 2, { t: "build.walls", sceneId, remove: west.map((w) => ({ cx: 0, cy: 0, id: w.id })) });
      await actor.op(laptop.conn, 1, { t: "build.walls", sceneId, put: east });
      const placed = await answerTo(laptop.sent, 1);
      assert.ok(placed !== "stuck" && placed.acks?.includes(1));
      await sendWithHistory(actor, phone.conn, 3, { t: "undo" });
      const undo = await answerTo(phone.sent, 3);
      assert.ok(undo !== "stuck");
      assert.equal(undo.rejects?.[0]?.code, "quota");
      assert.match(undo.rejects?.[0]?.message ?? "", /^could not undo .*: this scene's walls would cross too often: they would split into more than [\d,]+ extra pieces$/);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("the pillar cap in the limits step", () => {
  const W = 60;
  // The kth cell of a 60-wide scene, row by row.
  const cells = (from: number, count: number) => Array.from({ length: count }, (_, k) => `${(from + k) % W},${Math.floor((from + k) / W)}`);
  const refused = { code: "quota", message: `this scene can hold at most ${LIMITS.pillarsPerScene.toLocaleString("en-US")} pillars` };

  /** A room whose first scene is 60 x 40, with `pillars` pillar cells already stored. */
  function roomWith(name: string, dm: Member, pillars: number): { state: RoomState; sceneId: string } {
    const state = createInitialState({ roomName: name, dm });
    const sceneId = state.meta.playerSceneId!;
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, bounds: { w: W, h: 40 } };
    for (const key of cells(0, pillars)) {
      const [x, y] = key.split(",").map(Number) as [number, number];
      const id = chunkKey(sceneId, Math.floor(x / 16), Math.floor(y / 16));
      const chunk = (state.buildChunks[id] ??= { sceneId, cx: Math.floor(x / 16), cy: Math.floor(y / 16), rev: 1, cells: {}, edges: {} });
      chunk.cells[key] = "pillar";
    }
    return { state, sceneId };
  }

  async function withActor(state: RoomState, dms: Member[], run: (actor: RoomActor, send: (who: number, op: Parameters<RoomActor["op"]>[2]) => Promise<{ n: number; code: string; message: string } | null>) => Promise<void>): Promise<void> {
    const db = new FakeDb({ state, dmGrants: dms.map((m) => m.id) });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const conns = dms.map((m) => connect(actor, m));
      for (const [i, c] of conns.entries()) await hello(actor, c.conn, { clientId: `c${i}`, resumeFrom: 1 });
      const counters = conns.map(() => 0);
      await run(actor, async (who, op) => {
        const n = ++counters[who]!;
        await sendWithHistory(actor, conns[who]!.conn, n, op);
        const answer = await answerTo(conns[who]!.sent, n);
        assert.ok(answer !== "stuck");
        return answer.rejects?.find((r) => r.n === n) ?? null;
      });
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  }

  test("painting pillars up to the cap is accepted, and one more is refused", async () => {
    const dm = member("DM", "dm");
    const { state, sceneId } = roomWith("Columns", dm, 0);
    await withActor(state, [dm], async (actor, send) => {
      assert.equal(await send(0, { t: "build.paint", sceneId, terrain: "pillar", cells: cells(0, LIMITS.pillarsPerScene) }), null);
      assert.deepEqual(await send(0, { t: "build.paint", sceneId, terrain: "pillar", cells: cells(LIMITS.pillarsPerScene, 1) }), { n: 2, ...refused });
      // Other terrain still paints, and a pillar painted over another pillar adds none.
      assert.equal(await send(0, { t: "build.paint", sceneId, terrain: "stone", cells: cells(LIMITS.pillarsPerScene, 1) }), null);
      assert.equal(await send(0, { t: "build.paint", sceneId, terrain: "pillar", cells: cells(0, 1) }), null);
      const pillars = Object.values(actor.committed.state.buildChunks).flatMap((c) => Object.values(c.cells)).filter((t) => t === "pillar");
      assert.equal(pillars.length, LIMITS.pillarsPerScene);
    });
  });

  test("a room already over the cap loads and takes other edits, and refuses only more pillars", async () => {
    const dm = member("DM", "dm");
    const { state, sceneId } = roomWith("Old columns", dm, LIMITS.pillarsPerScene + 100);
    await withActor(state, [dm], async (_actor, send) => {
      const fresh = cells(LIMITS.pillarsPerScene + 200, 1);
      assert.equal(await send(0, { t: "build.paint", sceneId, terrain: "stone", cells: fresh }), null);
      assert.equal(await send(0, { t: "build.label", sceneId, labelId: uuidv7(), label: { text: "Hall", x: 5.5, y: 39.5, size: 1 } }), null);
      assert.deepEqual(await send(0, { t: "build.paint", sceneId, terrain: "pillar", cells: fresh }), { n: 3, ...refused });
      // Taking pillars away is fine, and the count stays over the cap, so a new one is still refused.
      assert.equal(await send(0, { t: "build.erase", sceneId, cells: cells(0, 10) }), null);
      assert.deepEqual(await send(0, { t: "build.paint", sceneId, terrain: "pillar", cells: fresh }), { n: 5, ...refused });
    });
  });

  test("a scene over the cap cannot be duplicated, since the copy is a new scene whose count rises from none", async () => {
    const dm = member("DM", "dm");
    const { state, sceneId } = roomWith("Old columns to copy", dm, LIMITS.pillarsPerScene + 100);
    await withActor(state, [dm], async (actor, send) => {
      const copyId = uuidv7();
      const include = { creatures: true, characters: false, fog: false, drawings: false };
      assert.deepEqual(await send(0, { t: "scene.duplicate", sceneId, newSceneId: copyId, name: "Copy", include }), { n: 1, ...refused });
      assert.equal(actor.committed.state.scenes[copyId], undefined);
    });
  });

  test("an undo that would bring pillars back past the cap says so", async () => {
    const phone = member("DM", "dm");
    const laptop = member("Laptop", "dm");
    const { state, sceneId } = roomWith("Undo columns", phone, 0);
    await withActor(state, [phone, laptop], async (actor, send) => {
      assert.equal(await send(0, { t: "build.paint", sceneId, terrain: "pillar", cells: cells(0, LIMITS.pillarsPerScene) }), null);
      assert.equal(await send(0, { t: "build.erase", sceneId, cells: cells(0, 10) }), null);
      assert.equal(await send(1, { t: "build.paint", sceneId, terrain: "pillar", cells: cells(LIMITS.pillarsPerScene, 10) }), null);
      const undo = await send(0, { t: "undo" });
      assert.equal(undo?.code, "quota");
      assert.match(undo?.message ?? "", new RegExp(`^could not undo .*: ${refused.message}$`));
      const pillars = Object.values(actor.committed.state.buildChunks).flatMap((c) => Object.values(c.cells)).filter((t) => t === "pillar");
      assert.equal(pillars.length, LIMITS.pillarsPerScene);
    });
  });
});

describe("the door and window cap in the limits step", () => {
  const cap = LIMITS.doorsAndWindowsPerScene;
  const refused = { code: "quota", message: `this scene can hold at most ${cap.toLocaleString("en-US")} doors and windows` };
  // The kth west edge of a 60 x 40 scene, row by row.
  const key = (k: number) => `${1 + (k % 59)},${Math.floor(k / 59)},w`;
  const opening = (k: number) => (k % 3 === 0 ? ({ kind: "window" } as const) : ({ kind: "door", state: "closed", secret: k % 3 === 1, discovered: false } as const));
  const edges = (from: number, count: number) => Array.from({ length: count }, (_, k) => ({ key: key(from + k), feature: opening(from + k) }));

  /** A room whose first scene is 60 x 40, with `count` door and window edges already stored. */
  function roomWith(name: string, dm: Member, count: number): { state: RoomState; sceneId: string } {
    const state = createInitialState({ roomName: name, dm });
    const sceneId = state.meta.playerSceneId!;
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, bounds: { w: 60, h: 40 } };
    for (let k = 0; k < count; k++) {
      const [x, y] = key(k).split(",").map(Number) as [number, number];
      const id = chunkKey(sceneId, Math.floor(x / 16), Math.floor(y / 16));
      const chunk = (state.buildChunks[id] ??= { sceneId, cx: Math.floor(x / 16), cy: Math.floor(y / 16), rev: 1, cells: {}, edges: {} });
      chunk.edges[key(k)] = opening(k);
    }
    return { state, sceneId };
  }

  async function withActor(state: RoomState, dms: Member[], run: (actor: RoomActor, send: (who: number, op: Parameters<RoomActor["op"]>[2]) => Promise<{ n: number; code: string; message: string } | null>) => Promise<void>): Promise<void> {
    const db = new FakeDb({ state, dmGrants: dms.map((m) => m.id) });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const conns = dms.map((m) => connect(actor, m));
      for (const [i, c] of conns.entries()) await hello(actor, c.conn, { clientId: `c${i}`, resumeFrom: 1 });
      const counters = conns.map(() => 0);
      await run(actor, async (who, op) => {
        const n = ++counters[who]!;
        await sendWithHistory(actor, conns[who]!.conn, n, op);
        const answer = await answerTo(conns[who]!.sent, n);
        assert.ok(answer !== "stuck");
        return answer.rejects?.find((r) => r.n === n) ?? null;
      });
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  }

  const count = (state: RoomState) =>
    Object.values(state.buildChunks).reduce(
      (sum, c) => sum + Object.values(c.edges).filter((f) => f.kind === "door" || f.kind === "window").length + (c.walls ?? []).filter((w) => w.f.kind !== "wall").length,
      0,
    );

  test("doors and windows up to the cap, free ones included, are accepted, and one more is refused", async () => {
    const dm = member("DM", "dm");
    const { state, sceneId } = roomWith("Doors", dm, 0);
    await withActor(state, [dm], async (actor, send) => {
      const free = 300;
      for (let k = 0; k < cap - free; k += 500) assert.equal(await send(0, { t: "build.edge", sceneId, edges: edges(k, Math.min(500, cap - free - k)) }), null);
      const windows = Array.from({ length: free }, (_, k) => ({ id: `w${String(k).padStart(11, "0")}`, a: [0.5 + k / 8, 30] as [number, number], b: [0.5 + k / 8, 31] as [number, number], f: { kind: "window" as const } }));
      assert.equal(await send(0, { t: "build.walls", sceneId, put: windows }), null);
      assert.equal(count(actor.committed.state), cap);
      const past = await send(0, { t: "build.edge", sceneId, edges: edges(cap, 1) });
      assert.deepEqual(past && { code: past.code, message: past.message }, refused);
      // A plain wall still draws, and a door turned into a window adds none.
      assert.equal(await send(0, { t: "build.edge", sceneId, edges: [{ key: key(cap), feature: { kind: "wall" } }] }), null);
      assert.equal(await send(0, { t: "build.edge", sceneId, edges: [{ key: key(1), feature: { kind: "window" } }] }), null);
      assert.equal(count(actor.committed.state), cap);
    });
  });

  test("a room already over the cap loads and takes other edits, and refuses only more doors and windows", async () => {
    const dm = member("DM", "dm");
    const { state, sceneId } = roomWith("Old doors", dm, cap + 100);
    await withActor(state, [dm], async (_actor, send) => {
      const fresh = edges(cap + 200, 1);
      assert.equal(await send(0, { t: "build.paint", sceneId, terrain: "stone", cells: ["5,39"] }), null);
      assert.equal(await send(0, { t: "build.edge", sceneId, edges: [{ key: fresh[0]!.key, feature: { kind: "wall" } }] }), null);
      assert.deepEqual(await send(0, { t: "build.edge", sceneId, edges: fresh }), { n: 3, ...refused });
      // Taking doors away is fine, and the count stays over the cap, so a new one is still refused.
      assert.equal(await send(0, { t: "build.edge", sceneId, edges: edges(0, 10).map((e) => ({ key: e.key, feature: null })) }), null);
      assert.deepEqual(await send(0, { t: "build.edge", sceneId, edges: fresh }), { n: 5, ...refused });
    });
  });

  test("a scene over the cap cannot be duplicated", async () => {
    const dm = member("DM", "dm");
    const { state, sceneId } = roomWith("Old doors to copy", dm, cap + 100);
    await withActor(state, [dm], async (actor, send) => {
      const copyId = uuidv7();
      const include = { creatures: true, characters: false, fog: false, drawings: false };
      assert.deepEqual(await send(0, { t: "scene.duplicate", sceneId, newSceneId: copyId, name: "Copy", include }), { n: 1, ...refused });
      assert.equal(actor.committed.state.scenes[copyId], undefined);
    });
  });

  test("an undo that would bring doors back past the cap says so", async () => {
    const phone = member("DM", "dm");
    const laptop = member("Laptop", "dm");
    const { state, sceneId } = roomWith("Undo doors", phone, cap);
    await withActor(state, [phone, laptop], async (actor, send) => {
      assert.equal(await send(0, { t: "build.edge", sceneId, edges: edges(0, 10).map((e) => ({ key: e.key, feature: null })) }), null);
      assert.equal(await send(1, { t: "build.edge", sceneId, edges: edges(cap, 10) }), null);
      const undo = await send(0, { t: "undo" });
      assert.equal(undo?.code, "quota");
      assert.match(undo?.message ?? "", new RegExp(`^could not undo .*: ${refused.message}$`));
      assert.equal(count(actor.committed.state), cap);
    });
  });
});

describe("the drawn edge cap in the limits step", () => {
  const cap = LIMITS.drawnEdgesPerScene;
  const refused = { code: "quota", message: `this scene can hold at most ${cap.toLocaleString("en-US")} walls, doors, windows and No wall marks on the grid` };
  // The kth edge of a 120 x 100 scene, room for the cap and more: its west edges row by row, then its north ones.
  const W = 120;
  const H = 100;
  const west = (W - 1) * H;
  const key = (k: number) => (k < west ? `${1 + (k % (W - 1))},${Math.floor(k / (W - 1))},w` : `${(k - west) % W},${1 + Math.floor((k - west) / W)},n`);
  const edges = (from: number, count: number) => Array.from({ length: count }, (_, k) => ({ key: key(from + k), feature: { kind: "wall" as const } }));

  /** A room whose first scene is 120 x 100, with `count` drawn walls already stored. */
  function roomWith(name: string, dm: Member, count: number): { state: RoomState; sceneId: string } {
    const state = createInitialState({ roomName: name, dm });
    const sceneId = state.meta.playerSceneId!;
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, bounds: { w: W, h: H } };
    for (let k = 0; k < count; k++) {
      const [x, y] = key(k).split(",").map(Number) as [number, number];
      const id = chunkKey(sceneId, Math.floor(x / 16), Math.floor(y / 16));
      const chunk = (state.buildChunks[id] ??= { sceneId, cx: Math.floor(x / 16), cy: Math.floor(y / 16), rev: 1, cells: {}, edges: {} });
      chunk.edges[key(k)] = { kind: "wall" };
    }
    return { state, sceneId };
  }

  async function withActor(state: RoomState, dms: Member[], run: (actor: RoomActor, send: (who: number, op: Parameters<RoomActor["op"]>[2]) => Promise<{ code: string; message: string } | null>) => Promise<void>): Promise<void> {
    const db = new FakeDb({ state, dmGrants: dms.map((m) => m.id) });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const conns = dms.map((m) => connect(actor, m));
      for (const [i, c] of conns.entries()) await hello(actor, c.conn, { clientId: `c${i}`, resumeFrom: 1 });
      const counters = conns.map(() => 0);
      await run(actor, async (who, op) => {
        const n = ++counters[who]!;
        await sendWithHistory(actor, conns[who]!.conn, n, op);
        const answer = await answerTo(conns[who]!.sent, n);
        assert.ok(answer !== "stuck");
        const r = answer.rejects?.find((x) => x.n === n);
        return r ? { code: r.code, message: r.message } : null;
      });
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  }

  const count = (state: RoomState) => Object.values(state.buildChunks).reduce((sum, c) => sum + Object.keys(c.edges).length, 0);

  test("drawn edges up to the cap are accepted, removals included, and one more is refused", async () => {
    const dm = member("DM", "dm");
    const { state, sceneId } = roomWith("Walls", dm, 0);
    await withActor(state, [dm], async (actor, send) => {
      // A removed automatic wall is a stored entry too.
      assert.equal(await send(0, { t: "build.edge", sceneId, edges: edges(0, 100).map((e) => ({ key: e.key, feature: { kind: "none" as const } })) }), null);
      for (let k = 100; k < cap; k += 500) assert.equal(await send(0, { t: "build.edge", sceneId, edges: edges(k, Math.min(500, cap - k)) }), null);
      assert.equal(count(actor.committed.state), cap);
      assert.deepEqual(await send(0, { t: "build.edge", sceneId, edges: edges(cap, 1) }), refused);
      // Redrawing a stored edge adds none, and painting still works.
      assert.equal(await send(0, { t: "build.edge", sceneId, edges: [{ key: key(0), feature: { kind: "window" } }] }), null);
      assert.equal(await send(0, { t: "build.paint", sceneId, terrain: "stone", cells: ["5,5"] }), null);
      assert.equal(count(actor.committed.state), cap);
    });
  });

  test("a room already over the cap loads and takes other edits, and refuses only more drawn edges", async () => {
    const dm = member("DM", "dm");
    const { state, sceneId } = roomWith("Old walls", dm, cap + 100);
    await withActor(state, [dm], async (_actor, send) => {
      assert.equal(await send(0, { t: "build.paint", sceneId, terrain: "stone", cells: ["5,39"] }), null);
      assert.equal(await send(0, { t: "build.label", sceneId, labelId: uuidv7(), label: { text: "Hall", x: 5.5, y: 30.5, size: 1 } }), null);
      assert.deepEqual(await send(0, { t: "build.edge", sceneId, edges: edges(cap + 200, 1) }), refused);
      // Taking edges away is fine, and the count stays over the cap, so a new one is still refused.
      assert.equal(await send(0, { t: "build.edge", sceneId, edges: edges(0, 10).map((e) => ({ key: e.key, feature: null })) }), null);
      assert.deepEqual(await send(0, { t: "build.edge", sceneId, edges: edges(cap + 200, 1) }), refused);
    });
  });

  test("an undo that would bring drawn edges back past the cap says so", async () => {
    const phone = member("DM", "dm");
    const laptop = member("Laptop", "dm");
    const { state, sceneId } = roomWith("Undo walls", phone, cap);
    await withActor(state, [phone, laptop], async (actor, send) => {
      assert.equal(await send(0, { t: "build.edge", sceneId, edges: edges(0, 10).map((e) => ({ key: e.key, feature: null })) }), null);
      assert.equal(await send(1, { t: "build.edge", sceneId, edges: edges(cap, 10) }), null);
      const undo = await send(0, { t: "undo" });
      assert.equal(undo?.code, "quota");
      assert.match(undo?.message ?? "", new RegExp(`^could not undo .*: ${refused.message}$`));
      assert.equal(count(actor.committed.state), cap);
    });
  });
});

/**
 * A room whose battle mat has party vision in the dark, with fog: a
 * player's character with darkvision 30 ft at (2, 2) and a goblin three
 * cells east of it, which the party sees. A second scene has vision and fog
 * too, for moving players there.
 */
function darkRoom(dm: Member, player: Member): { state: RoomState; sceneId: string; otherSceneId: string; pcId: string; characterId: string; goblinId: string } {
  const state = createInitialState({ roomName: "Dark", dm });
  state.members[player.id] = player;
  const sceneId = state.meta.playerSceneId!;
  state.scenes[sceneId] = { ...state.scenes[sceneId]!, fogEnabled: true, vision: { on: true, light: "dark" } };
  const otherSceneId = uuidv7();
  state.scenes[otherSceneId] = { ...state.scenes[sceneId]!, id: otherSceneId, name: "Crypt", order: 1 };
  const characterId = uuidv7();
  state.characters[characterId] = testCharacter(characterId, { ownerIds: [player.id], actor: testActor({ senses: "Darkvision 30 ft." }) });
  const pcId = uuidv7();
  state.tokens[pcId] = testToken(pcId, { sceneId, kind: "pc", name: "Ayla", disposition: "ally", x: 2, y: 2, actor: { ref: characterId } });
  const goblinId = uuidv7();
  state.tokens[goblinId] = testToken(goblinId, { sceneId, x: 5, y: 2 });
  return { state, sceneId, otherSceneId, pcId, characterId, goblinId };
}

/** The keys of every change the socket was sent in `ev`s since `from`. */
function changedKeys(sent: ServerMessage[], from = 0): string[] {
  return sent.slice(from).flatMap((m) => (m.t === "ev" ? m.changes.map((c) => c.key) : []));
}

describe("the explore step (docs/design/design-v1-maps-vision.md 4.3.3)", () => {
  test("a move stores what the party explored right after it, in the same batch, and replay rebuilds the layer as stored", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, pcId } = darkRoom(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      const marks = { dm: table.sent.length, player: phone.sent.length };
      await actor.op(phone.conn, 1, { t: "token.move", tokenId: pcId, x: 20, y: 2 });
      assert.notEqual(await answerTo(phone.sent, 1), "stuck");
      const stored = db.storedRows as { seq: string; actor_member_id: string; op: { t: string; sceneId?: string } }[];
      assert.deepEqual(
        stored.map((r) => [r.op.t, r.actor_member_id]),
        [
          ["token.move", player.id],
          ["sys.explore", "server"],
        ],
      );
      assert.equal(stored[1]!.op.sceneId, sceneId);
      const explored = Object.keys(actor.committed.state.exploredTiles).sort();
      assert.deepEqual(explored, [`${sceneId}:0,0`, `${sceneId}:1,0`]);
      // The DM receives the explored layer, and players their fog, the two layers merged, with the party's sight.
      const dmKeys = changedKeys(table.sent, marks.dm);
      assert.ok(dmKeys.includes(`explored:${sceneId}:1,0`));
      const playerKeys = changedKeys(phone.sent, marks.player);
      assert.ok(playerKeys.includes(`fog:${sceneId}:1,0`) && playerKeys.includes(`sight:${sceneId}:1,0`));
      assert.ok(!playerKeys.some((k) => k.startsWith("explored:")), "the explored layer is the DM's");

      const again = new FakeDb({ state, opRows: db.storedRows, dmGrants: [dm.id] });
      const replayed = await RoomActor.load(deps(again));
      assert.ok(replayed && !replayed.replayFailed);
      assert.equal(JSON.stringify(replayed.committed.state.exploredTiles), JSON.stringify(actor.committed.state.exploredTiles));
      again.freeze();
      void replayed.shutdown({ code: 1012, snapshot: false });
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("nothing is explored behind a blackout, nor on a vision scene the DM previews, and a hide is explored again where the party looks", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, otherSceneId, pcId, goblinId } = darkRoom(dm, player);
    const elf = uuidv7();
    state.tokens[elf] = testToken(elf, { sceneId: otherSceneId, kind: "npc", partyVision: true, x: 4, y: 4, actor: { inline: testActor({ senses: "Darkvision 60 ft." }) } });
    await withRoom(state, dm, async (actor, send, db) => {
      const explores = () => db.storedOps.filter((op) => (op as { t: string }).t === "sys.explore").length;
      assert.equal(await send({ t: "token.move", tokenId: goblinId, x: 6, y: 2 }), null);
      assert.equal(explores(), 1, "the first batch records what the party already saw");
      assert.equal(await send({ t: "token.move", tokenId: elf, x: 6, y: 4 }), null);
      assert.equal(explores(), 1, "the DM's other scene is not where players are");
      assert.equal(await send({ t: "view.blackout", blackout: true }), null);
      assert.equal(await send({ t: "token.move", tokenId: pcId, x: 20, y: 2 }), null);
      assert.equal(explores(), 1, "players see nothing behind a blackout");
      assert.equal(actor.committed.state.exploredTiles[`${sceneId}:1,0`], undefined);
      assert.equal(await send({ t: "view.blackout", blackout: false }), null);
      assert.equal(explores(), 2, "lifting it explores what the party sees");
      // A hide over where the party looks clears the layer there, and the same batch explores it again.
      const before = actor.committed.state.exploredTiles[`${sceneId}:1,0`]!;
      assert.equal(await send({ t: "fog.live", sceneId, ops: [{ id: "h", mode: "hide", shape: { kind: "rect", x: 20, y: 0, w: 2, h: 20 } }] }), null);
      const after = actor.committed.state.exploredTiles[`${sceneId}:1,0`]!;
      assert.equal(after.bits, before.bits);
      assert.equal(after.rev, before.rev + 2, "cleared and explored again");
    });
  });

  test("the DM's immediate undo of a fog reset applies, with the batch's explore between, and keeps what the party sees", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, goblinId } = darkRoom(dm, player);
    await withRoom(state, dm, async (actor, send) => {
      assert.equal(await send({ t: "fog.live", sceneId, ops: [{ id: "r", mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 30, h: 20 } }] }), null);
      assert.equal(await send({ t: "token.move", tokenId: goblinId, x: 6, y: 2 }), null);
      const explored = actor.committed.state.exploredTiles[`${sceneId}:0,0`]!;
      assert.equal(await send({ t: "fog.reset", sceneId, to: "hidden" }), null);
      assert.deepEqual(actor.committed.state.fogTiles, {});
      assert.equal(actor.committed.state.exploredTiles[`${sceneId}:0,0`]?.bits, explored.bits, "the same batch explored what the party sees again");
      assert.equal(await send({ t: "undo" }), null);
      assert.ok(Object.keys(actor.committed.state.fogTiles).length > 0, "the DM's fog is back");
      assert.equal(actor.committed.state.exploredTiles[`${sceneId}:0,0`]?.bits, explored.bits);
    });
  });

  test("an actor op on a character changes the party's sight for players, and what it shows", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, characterId, goblinId } = darkRoom(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      const snapshot = phone.sent.find((m) => m.t === "snapshot") as Extract<ServerMessage, { t: "snapshot" }>;
      const view = snapshot.state as { tokens: Record<string, unknown>; sight: Record<string, unknown> };
      assert.ok(view.tokens[goblinId], "the party sees the goblin");
      assert.ok(view.sight[`${sceneId}:0,0`]);
      const mark = phone.sent.length;
      await actor.op(table.conn, 1, { t: "actor.effect.add", target: { characterId }, effect: { id: "b", key: "blinded" } });
      assert.notEqual(await answerTo(table.sent, 1), "stuck");
      const ev = phone.sent.slice(mark).find((m): m is Extract<ServerMessage, { t: "ev" }> => m.t === "ev");
      assert.ok(ev, "the player hears of it");
      // Blinded, the party sees nothing, so its sight tile goes and the goblin with it.
      const gone = new Set(ev.changes.filter((c) => "deleted" in c).map((c) => c.key));
      assert.ok(gone.has(`sight:${sceneId}:0,0`));
      assert.ok(gone.has(`token:${goblinId}`));
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("a walk on the scene where traps go off runs the steps of the batch staged before it, in place", () => {
  /**
   * The DM's ops sent one after another in one turn of the queue, so they
   * would share a batch, and the stored ops of each commit in order.
   */
  async function sentTogether(
    state: RoomState,
    dm: Member,
    send: (actor: RoomActor, conn: Connection) => number,
    options: Partial<ActorDeps["options"]> = {},
  ): Promise<{ batches: { t: string; tokenId?: string }[][]; actor: RoomActor; db: FakeDb; sent: ServerMessage[] }> {
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const commits: number[] = [];
    db.hooks.commit = () => commits.push(db.storedOps.length);
    const base = deps(db);
    const actor = await RoomActor.load({ ...base, options: { ...base.options, ...options } });
    assert.ok(actor);
    const table = connect(actor, dm);
    await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
    const last = send(actor, table.conn);
    assert.notEqual(await answerTo(table.sent, last), "stuck");
    return { batches: batchesOf(db, commits), actor, db, sent: table.sent };
  }

  /** The stored ops of each commit, in order, from the op counts the commits saw. */
  function batchesOf(db: FakeDb, commits: readonly number[]): { t: string; tokenId?: string }[][] {
    const ops = db.storedOps as { t: string; tokenId?: string }[];
    return commits.map((end, i) => ops.slice(commits[i - 1] ?? 0, end)).filter((b) => b.length > 0);
  }

  /** The op numbers a socket was acked, in the order it heard them, one list an `ev`. */
  const acksOf = (sent: readonly ServerMessage[]) => sent.flatMap((m) => (m.t === "ev" && m.acks && m.acks.length > 0 ? [m.acks] : []));

  const batchOf = (batches: { t: string; tokenId?: string }[][], t: string, tokenId?: string) => batches.findIndex((b) => b.some((op) => op.t === t && (tokenId === undefined || op.tokenId === tokenId)));

  test("an eye that steps in and out around a walk: the batch's explore runs before the walk, in the same batch, so the ground it saw is explored", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, pcId, goblinId } = darkRoom(dm, player);
    // The Goblin stands where the eye's step in shows it, so its walk is one every player sees leave its spot.
    state.tokens[goblinId] = { ...state.tokens[goblinId]!, x: 18 };
    const { batches, actor, db } = await sentTogether(state, dm, (actor, conn) => {
      void actor.op(conn, 1, { t: "token.move", tokenId: pcId, x: 20, y: 2 });
      void actor.op(conn, 2, { t: "token.move", tokenId: goblinId, x: 17, y: 2 });
      void actor.op(conn, 3, { t: "token.move", tokenId: pcId, x: 2, y: 2 });
      return 3;
    });
    try {
      // One batch, as a commit just before the walk would have stored it: the eye's step in, what it saw, the walk, the
      // step out, and what it sees at the end.
      assert.deepEqual(
        batches.map((batch) => batch.map((op) => op.t)),
        [["token.move", "sys.explore", "token.move", "token.move", "sys.explore"]],
        "the eye's step in, and what it saw, explored before the walk",
      );
      assert.equal(batchOf(batches, "token.move", goblinId), 0);
      assert.ok(actor.committed.state.exploredTiles[`${sceneId}:1,0`], "the ground the eye saw was explored and sent");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a batch that holds only a server op runs its steps before the walk too, and the walk joins it", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, goblinId } = darkRoom(dm, player);
    const { batches, actor, db } = await sentTogether(state, dm, (actor, conn) => {
      void actor.sys({ t: "sys.memberJoin", member: { id: uuidv7(), name: "Pip", color: "#336699", kind: "player", createdAt: new Date().toISOString() } });
      void actor.op(conn, 1, { t: "token.move", tokenId: goblinId, x: 6, y: 2 });
      return 1;
    });
    try {
      assert.equal(batchOf(batches, "sys.memberJoin"), 0);
      assert.equal(batchOf(batches, "token.move", goblinId), 0);
      const ops = batches[0]!.map((op) => op.t);
      assert.ok(ops.indexOf("sys.memberJoin") < ops.indexOf("token.move"), ops.join());
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a moveMany walk runs the steps too, and the ops keep their order in the one batch, ops queued behind each walk after it", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, pcId, goblinId } = darkRoom(dm, player);
    // The Goblin stands where the eye's step in shows it, so each of its walks is one every player sees leave its spot.
    state.tokens[goblinId] = { ...state.tokens[goblinId]!, x: 18 };
    // Ops 1 to 5 in one turn of the queue: the walks at 2 and 4 each run the steps of what came before them, in place.
    const { batches, actor, db, sent } = await sentTogether(state, dm, (actor, conn) => {
      void actor.op(conn, 1, { t: "token.move", tokenId: pcId, x: 20, y: 2 });
      void actor.op(conn, 2, { t: "token.moveMany", moves: [{ tokenId: goblinId, x: 17, y: 2 }] });
      void actor.op(conn, 3, { t: "log.chat", text: "one" });
      void actor.op(conn, 4, { t: "token.move", tokenId: goblinId, x: 16, y: 2 });
      void actor.op(conn, 5, { t: "log.chat", text: "two" });
      return 5;
    });
    try {
      // The rows the commits before each walk stored, in one batch, and the Goblin the eye holds met at its end. The goblin's
      // steps change no sight, so later explores add nothing.
      assert.deepEqual(batches.map((batch) => batch.map((op) => op.t)), [["token.move", "sys.explore", "token.moveMany", "log.chat", "token.move", "log.chat", "sys.meet"]]);
      assert.deepEqual(acksOf(sent), [[1, 2, 3, 4, 5]], "acked with their batch, in the order sent");
      assert.ok(!sent.some((m) => m.t === "retry"), "no op was answered out of turn");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a walk on the room's last rate token runs the steps and is staged after them, its rate counted once", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, pcId, goblinId } = darkRoom(dm, player);
    // One op a second with a burst of two: the eye's step takes the first token, and the walk needs the last.
    const { batches, actor, db, sent } = await sentTogether(
      state,
      dm,
      (actor, conn) => {
        void actor.op(conn, 1, { t: "token.move", tokenId: pcId, x: 20, y: 2 });
        void actor.op(conn, 2, { t: "token.move", tokenId: goblinId, x: 6, y: 2 });
        return 2;
      },
      { roomOpsPerSec: 1 },
    );
    try {
      assert.equal(batchOf(batches, "token.move", pcId), 0);
      assert.equal(batchOf(batches, "token.move", goblinId), 0, "the walk was staged after the steps, in the same batch");
      assert.ok(!sent.some((m) => m.t === "retry"), "never answered busy");
      assert.deepEqual(acksOf(sent), [[1, 2]]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  for (const rate of ["socket's", "room's"] as const) {
    test(`a walk over its ${rate} rate is answered busy and forces no commit`, async (t) => {
      const dm = member("DM", "dm");
      const player = member("Ayla", "player");
      const { state, pcId, goblinId } = darkRoom(dm, player);
      const db = new FakeDb({ state, dmGrants: [dm.id] });
      const commits: number[] = [];
      db.hooks.commit = () => commits.push(db.storedOps.length);
      const base = deps(db);
      // The rates' clock stands still, so what is spent stays spent however slow the machine.
      const at = Date.now();
      const now = () => at;
      // A slow batch, so a commit before its timer is the walk's. The room's rate, one a second with a burst of two, is spent by two ops.
      const actor = await RoomActor.load({ ...base, options: { ...base.options, now, batchMs: 400, ...(rate === "room's" ? { roomOpsPerSec: 1 } : {}) } });
      assert.ok(actor);
      try {
        const table = connect(actor, dm, "dm", now);
        const laptop = connect(actor, dm, "dm", now);
        await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
        await hello(actor, laptop.conn, { clientId: "c2", resumeFrom: 1 });
        // The batch timer is the only mocked one, from here on, so it fires only when the test moves it.
        t.mock.timers.enable({ apis: ["setTimeout"] });
        void actor.op(table.conn, 1, { t: "token.move", tokenId: pcId, x: 20, y: 2 });
        void actor.op(laptop.conn, 1, { t: "log.chat", text: "hi" });
        if (rate === "socket's") while (table.conn.opRate.wouldAllow()) table.conn.opRate.allow();
        void actor.op(table.conn, 2, { t: "token.move", tokenId: goblinId, x: 6, y: 2 });
        // Event-loop turns alone, with a real deadline that fires only on a hang.
        const deadline = Date.now() + 10_000;
        while (!table.sent.some((m) => m.t === "retry" && m.n === 2 && m.code === "busy") && Date.now() < deadline) await new Promise((r) => setImmediate(r));
        assert.ok(table.sent.some((m) => m.t === "retry" && m.n === 2 && m.code === "busy"), "the walk is answered busy");
        assert.deepEqual(commits, [], "nothing committed before the batch's own timer");
        t.mock.timers.tick(400);
        t.mock.timers.reset();
        assert.notEqual(await answerTo(table.sent, 1), "stuck");
        const batches = batchesOf(db, commits);
        assert.equal(batchOf(batches, "log.chat"), batchOf(batches, "token.move", pcId), "the eye's step and the chat share one batch");
        assert.equal(batchOf(batches, "token.move", goblinId), -1, "the walk was never staged");
      } finally {
        db.freeze();
        void actor.shutdown({ code: 1012, snapshot: false });
      }
    });
  }

  for (const where of ["a prep scene", "a blackout", "a scene with fog and no party vision"] as const) {
    test(`a walk on ${where} keeps batching`, async () => {
      const dm = member("DM", "dm");
      const player = member("Ayla", "player");
      const { state, sceneId, otherSceneId, pcId, goblinId } = darkRoom(dm, player);
      let walker = goblinId;
      if (where === "a prep scene") {
        walker = uuidv7();
        state.tokens[walker] = testToken(walker, { sceneId: otherSceneId, x: 5, y: 2 });
      }
      if (where === "a blackout") state.meta = { ...state.meta, view: { ...state.meta.view, blackout: true } };
      if (where === "a scene with fog and no party vision") state.scenes[sceneId] = { ...state.scenes[sceneId]!, vision: { on: false, light: "dark" } };
      const { batches, actor, db } = await sentTogether(state, dm, (actor, conn) => {
        void actor.op(conn, 1, { t: "token.move", tokenId: pcId, x: 20, y: 2 });
        void actor.op(conn, 2, { t: "token.move", tokenId: walker, x: 6, y: 2 });
        return 2;
      });
      try {
        assert.equal(batchOf(batches, "token.move", walker), batchOf(batches, "token.move", pcId), "one batch");
      } finally {
        db.freeze();
        void actor.shutdown({ code: 1012, snapshot: false });
      }
    });
  }
});

/** A room's bytes as the DM's lines read them: without what players' seats hold (sizeGuard.ts heldBytes). */
const dmPart = (s: RoomState): number => serializedBytes(s) - heldBytes(s);

/** One DM driving a loaded room, op by op, with the refusal or null each op got. */
async function withRoom(
  state: RoomState,
  dm: Member,
  run: (actor: RoomActor, send: (op: Parameters<RoomActor["op"]>[2]) => Promise<{ code: string; message: string } | null>, db: FakeDb) => Promise<void>,
  options: Partial<ActorDeps["options"]> = {},
  version?: number,
): Promise<void> {
  const db = new FakeDb({ state, dmGrants: [dm.id], ...(version === undefined ? {} : { version }) });
  const base = deps(db);
  const actor = await RoomActor.load({ ...base, options: { ...base.options, ...options } });
  assert.ok(actor);
  try {
    const table = connect(actor, dm);
    await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
    let n = 0;
    await run(
      actor,
      async (op) => {
        n++;
        await sendWithHistory(actor, table.conn, n, op);
        const answer = await answerTo(table.sent, n);
        assert.ok(answer !== "stuck");
        const refusal = answer.rejects?.find((r) => r.n === n);
        return refusal ? { code: refusal.code, message: refusal.message } : null;
      },
      db,
    );
  } finally {
    db.freeze();
    void actor.shutdown({ code: 1012, snapshot: false });
  }
}

describe("the explored layer's reserve at a reduced room limit (docs/design/design-v1-maps-vision.md 2.4)", () => {
  test("explore spends only what was reserved, ordinary ops keep fitting around it, and moving players needs the new scene's reserve", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, otherSceneId, pcId, goblinId } = darkRoom(dm, player);
    // Room for the player scene's whole layer and players' memory of it (docs/design/design-v1-map-discovery.md 5.5) and a few
    // hundred bytes of play, and not for a second scene's layer.
    const stateLimit = dmPart(state) + exploredReserve(state) + memoryStateReserve(state) + 600;
    assert.ok(exploredReserve({ ...state, meta: { ...state.meta, playerSceneId: otherSceneId } }) > 1_200);
    await withRoom(
      state,
      dm,
      async (actor, send) => {
        const within = (when: string) => {
          const now = actor.committed.state;
          const bytes = dmPart(now);
          assert.ok(bytes + exploredReserve(now) + memoryStateReserve(now) <= stateLimit, `${when}: ${bytes} + ${exploredReserve(now)} over ${stateLimit}`);
        };
        assert.equal(await send({ t: "token.move", tokenId: pcId, x: 20, y: 2 }), null);
        within("after the first explore");
        // An op that fits the room but not the room and the reserve is refused as a full room.
        const big: Op = { t: "token.update", tokenId: goblinId, patch: { notes: "n".repeat(700) } };
        const alone = applyOp(actor.committed.state, big, { memberId: dm.id, role: "dm" }, { seq: 1_000, at: new Date().toISOString() });
        assert.ok(alone.ok && dmPart(alone.state) + memoryStateReserve(alone.state) <= stateLimit, "it fits without the reserve");
        assert.deepEqual(await send(big), { code: "quota", message: sizeRemedy(ROOM_FULL, "dm") });

        // Each hide where the party looks clears explored bits and the batch explores them again, so the tile's rev climbs by two.
        const tile = () => actor.committed.state.exploredTiles[`${sceneId}:1,0`]!;
        const crossed = new Set<number>();
        for (let round = 0; tile().rev < 104; round++) {
          const digits = String(tile().rev).length;
          assert.equal(await send({ t: "fog.live", sceneId, ops: [{ id: `h${round}`, mode: "hide", shape: { kind: "rect", x: 20, y: 0, w: 2, h: 20 } }] }), null);
          within(`round ${round}`);
          if (String(tile().rev).length > digits) {
            crossed.add(tile().rev);
            // A move that adds nothing right after the layer grew a digit still fits.
            assert.equal(await send({ t: "token.move", tokenId: goblinId, x: round % 2 === 0 ? 6 : 5, y: 2 }), null);
            within(`the move after round ${round}`);
          }
        }
        assert.deepEqual([...crossed], [11, 101]);

        // The export carries the layer, and the import fits as the room did.
        const exported = JSON.parse(JSON.stringify(roomExport("TESTR00M", actor.committed.seq, actor.committed.state, [dm.id]))) as RoomExport;
        const imported = remapState(exported.state, { assets: new Map(), newId: () => uuidv7() });
        assert.equal(Object.keys(imported.exploredTiles).length, Object.keys(actor.committed.state.exploredTiles).length);
        assert.ok(dmPart(imported) + exploredReserve(imported) + memoryStateReserve(imported) <= stateLimit);

        assert.deepEqual(await send({ t: "room.setPlayerScene", sceneId: otherSceneId }), { code: "quota", message: NO_ROOM_TO_EXPLORE });
        assert.equal(actor.committed.state.meta.playerSceneId, sceneId);
        // Turning vision off there takes its reserve away, and the move goes through.
        assert.equal(await send({ t: "scene.update", sceneId: otherSceneId, patch: { vision: { on: false, light: "dark" } } }), null);
        assert.equal(await send({ t: "room.setPlayerScene", sceneId: otherSceneId }), null);
        within("after moving players");
      },
      { sizeLimits: { stateLimit } },
    );
  });
});

describe("explore's growth under a scene ID that JSON escapes (docs/design/design-v1-maps-vision.md 2.4)", () => {
  test("the guard counts an explored tile's escaped key, so an edit right after explore that would pass the limit is refused", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const room = darkRoom(dm, player);
    // The same room with its player scene under 64 control characters, each six bytes once escaped.
    const sceneId = "\u0001".repeat(64);
    const state: RoomState = {
      ...room.state,
      meta: { ...room.state.meta, playerSceneId: sceneId },
      scenes: Object.fromEntries(Object.entries(room.state.scenes).map(([id, s]) => (id === room.sceneId ? [sceneId, { ...s, id: sceneId }] : [id, s]))),
      tokens: Object.fromEntries(Object.entries(room.state.tokens).map(([id, t]) => [id, t.sceneId === room.sceneId ? { ...t, sceneId } : t])),
    };
    // Creature numbers count at their widest (numberingAdjust).
    const stateLimit = dmPart(state) + numberingAdjust(state) + exploredReserve(state) + memoryStateReserve(state) + 200;
    await withRoom(
      state,
      dm,
      async (actor, send) => {
        assert.equal(await send({ t: "token.move", tokenId: room.goblinId, x: 6, y: 2 }), null);
        const explored = Object.values(actor.committed.state.exploredTiles);
        assert.ok(explored.length > 0, "the first batch explored what the party sees");
        assert.ok(utf8Bytes(JSON.stringify(`${sceneId}:0,0`)) > 380, "the key escapes to six bytes a character");
        // A hundred and fifty bytes more than the room has left once the layer's reserve is counted: less than the 310 bytes
        // an unescaped key would leave out of the explored tile, so a guard counting it short would let this through unmeasured.
        const note = (n: number): Op => ({ t: "token.update", tokenId: room.goblinId, patch: { notes: "n".repeat(n) } });
        const room0 = actor.committed.state;
        const spare = stateLimit - dmPart(room0) - numberingAdjust(room0) - exploredReserve(room0) - memoryStateReserve(room0);
        assert.ok(spare >= 0 && spare < 300, `${spare} bytes spare`);
        assert.deepEqual(await send(note(spare + 150)), { code: "quota", message: sizeRemedy(ROOM_FULL, "dm") });
        assert.equal(await send(note(Math.max(0, spare - 40))), null, "an edit that fits still passes");
        const now = actor.committed.state;
        assert.ok(dmPart(now) + numberingAdjust(now) + exploredReserve(now) + memoryStateReserve(now) <= stateLimit);
      },
      { sizeLimits: { stateLimit } },
    );
  });
});

describe("a turn ended from two places at once", () => {
  /** A fight with Ayla (the player's) at 20, then two goblins: the turn order the tests step through. */
  function fight(dm: Member, player: Member): { state: RoomState; rows: string[] } {
    const { state: start, tokenId: goblin } = roomWithGoblin(dm);
    const sceneId = start.meta.playerSceneId!;
    const ayla = uuidv7();
    const second = uuidv7();
    let state = { ...start, members: { ...start.members, [player.id]: player } };
    for (const token of [
      { id: ayla, sceneId, kind: "pc" as const, name: "Ayla", size: "medium" as const, x: 2, y: 2, ownerIds: [player.id], actor: { inline } },
      { id: second, sceneId, kind: "monster" as const, name: "Goblin", size: "medium" as const, x: 3, y: 3, actor: { inline } },
    ]) {
      const created = applyOp(state, { t: "token.create", token }, { memberId: dm.id, role: "dm" }, { seq: 1, at: new Date().toISOString() });
      assert.ok(created.ok);
      state = created.state;
    }
    const rows = [uuidv7(), uuidv7(), uuidv7()];
    const started = applyOp(
      state,
      { t: "encounter.start", entries: [{ id: rows[0]!, tokenId: ayla, value: 20 }, { id: rows[1]!, tokenId: goblin, value: 15 }, { id: rows[2]!, tokenId: second, value: 10 }] },
      { memberId: dm.id, role: "dm" },
      { seq: 1, at: new Date().toISOString() },
    );
    assert.ok(started.ok);
    return { state: started.state, rows };
  }

  async function taken(sent: ServerMessage[], n: number): Promise<void> {
    const answer = await answerTo(sent, n);
    assert.ok(answer !== "stuck", `op ${n} got no answer`);
    assert.ok(answer.acks?.includes(n), `op ${n} was refused: ${JSON.stringify(answer.rejects)}`);
  }

  test("a player's End Turn and the DM's Next, two DM devices, or a double tap each move the turn once, and the late press is taken quietly", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, rows } = fight(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    const active = () => actor.committed.state.encounter!.activeEntryId;
    try {
      const table = connect(actor, dm);
      const laptop = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, laptop.conn, { clientId: "c2", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c3", resumeFrom: 1 });
      // Start, pressed twice: the fight starts on the first row.
      await Promise.all([actor.op(table.conn, 1, { t: "encounter.next", from: { entry: null, round: 1 } }), actor.op(table.conn, 2, { t: "encounter.next", from: { entry: null, round: 1 } })]);
      await taken(table.sent, 1);
      await taken(table.sent, 2);
      assert.equal(active(), rows[0]);
      // Ayla's player ends her turn as the DM presses Next.
      await Promise.all([actor.op(phone.conn, 1, { t: "encounter.next", from: { entry: rows[0]!, round: 1 } }), actor.op(table.conn, 3, { t: "encounter.next", from: { entry: rows[0]!, round: 1 } })]);
      await taken(phone.sent, 1);
      await taken(table.sent, 3);
      assert.equal(active(), rows[1], "the first goblin's turn was skipped");
      // Two DM devices press Next for the first goblin.
      await Promise.all([actor.op(laptop.conn, 1, { t: "encounter.next", from: { entry: rows[1]!, round: 1 } }), actor.op(table.conn, 4, { t: "encounter.next", from: { entry: rows[1]!, round: 1 } })]);
      await taken(laptop.sent, 1);
      await taken(table.sent, 4);
      assert.equal(active(), rows[2]);
      // A double tap on Previous walks back one turn.
      await Promise.all([actor.op(table.conn, 5, { t: "encounter.prev", from: { entry: rows[2]!, round: 1 } }), actor.op(table.conn, 6, { t: "encounter.prev", from: { entry: rows[2]!, round: 1 } })]);
      await taken(table.sent, 5);
      await taken(table.sent, 6);
      assert.equal(active(), rows[1]);
      // A player's late press when it is no longer their turn says nothing either.
      await actor.op(phone.conn, 2, { t: "encounter.next", from: { entry: rows[0]!, round: 1 } });
      await taken(phone.sent, 2);
      assert.equal(active(), rows[1]);
      const turns = actor.committed.state.log.filter((e) => e.data?.type === "turn" && e.data.back !== true).map((e) => (e.data as { entryId: string }).entryId);
      assert.deepEqual(turns, [rows[0], rows[1], rows[2]]);
      await actor.shutdown({ code: 1012, snapshot: false });
    } finally {
      db.freeze();
    }
  });

  test("a lone combatant's turn pressed twice moves one round, not two", async () => {
    const dm = member("DM", "dm");
    const { state: start, tokenId } = roomWithGoblin(dm);
    const row = uuidv7();
    const started = applyOp(start, { t: "encounter.start", entries: [{ id: row, tokenId, value: 12 }] }, { memberId: dm.id, role: "dm" }, { seq: 1, at: new Date().toISOString() });
    assert.ok(started.ok);
    const db = new FakeDb({ state: started.state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const laptop = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, laptop.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(table.conn, 1, { t: "encounter.next", from: { entry: null, round: 1 } });
      await taken(table.sent, 1);
      await Promise.all([actor.op(table.conn, 2, { t: "encounter.next", from: { entry: row, round: 1 } }), actor.op(laptop.conn, 1, { t: "encounter.next", from: { entry: row, round: 1 } })]);
      await taken(table.sent, 2);
      await taken(laptop.sent, 1);
      assert.equal(actor.committed.state.encounter!.round, 2);
      assert.equal(actor.committed.state.encounter!.activeEntryId, row);
      await actor.shutdown({ code: 1012, snapshot: false });
    } finally {
      db.freeze();
    }
  });

  test("Next and Previous stored without the turn they end replay as they applied then", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, rows } = fight(dm, player);
    const row = (seq: number, op: unknown) => ({ seq: String(seq), at: new Date(), actor_member_id: dm.id, actor_role: "dm", op, op_version: 3 });
    const opRows = [
      row(1, { t: "encounter.next" }),
      row(2, { t: "encounter.next" }),
      row(3, { t: "encounter.next" }),
      row(4, { t: "encounter.prev" }),
      // A late press stored with the field stays the nothing it was.
      row(5, { t: "encounter.next", from: { entry: rows[0]!, round: 1 } }),
    ];
    const db = new FakeDb({ state, opRows, dmGrants: [dm.id] });
    try {
      const actor = await within(2_000, RoomActor.load(deps(db)));
      assert.ok(actor !== "stuck" && actor !== null, "the load finished");
      assert.equal(actor.replayFailed, false);
      assert.equal(actor.committed.state.encounter!.activeEntryId, rows[1]);
      await actor.shutdown({ code: 1012, snapshot: false });
    } finally {
      db.freeze();
    }
  });
});

describe("the lit token light cap in the limits step (docs/design/design-v1-maps-vision.md 2.4)", () => {
  const refused = { code: "quota", message: "This scene already has 20 lit token lights." };
  const lit = { bright: 20, dim: 20 };
  const dmOf = (dm: Member) => ({ memberId: dm.id, role: "dm" as const });
  const world: VisionWorld = { walls: sceneWalls };

  /**
   * A dark vision room, 30 x 20, walled across row 10. The player's unlit
   * character stands at (1, 1). Below the wall, out of the party's sight,
   * stand `shown` lit monsters, `hidden` lit monsters the DM hid, an unlit
   * one, and a hidden lit one in a fight whose turn comes after Ayla's.
   */
  function roomWith(dm: Member, player: Member, shown: number, hidden: number): { state: RoomState; pc: string; lurker: string; unlit: string } {
    let state = createInitialState({ roomName: "Torches", dm });
    const sceneId = state.meta.playerSceneId!;
    state.members[player.id] = player;
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, fogEnabled: true, vision: { on: true, light: "dark" } };
    const at = { seq: 1, at: new Date().toISOString() };
    const walled = applyOp(state, { t: "build.edge", sceneId, edges: Array.from({ length: 30 }, (_, x) => ({ key: `${x},10,n`, feature: { kind: "wall" as const } })) }, dmOf(dm), at);
    assert.ok(walled.ok);
    state = walled.state;
    const pc = uuidv7();
    const lurker = uuidv7();
    const unlit = uuidv7();
    const tokens = [
      { id: pc, kind: "pc" as const, name: "Ayla", x: 1, y: 1, ownerIds: [player.id] },
      { id: lurker, kind: "monster" as const, name: "Lurker", x: 28, y: 18, visibility: "dm" as const, light: { bright: 10, dim: 10 } },
      { id: unlit, kind: "monster" as const, name: "Goblin", x: 28, y: 12 },
      ...Array.from({ length: shown }, (_, k) => ({ id: uuidv7(), kind: "monster" as const, name: "Goblin", x: k, y: 14, light: lit })),
      ...Array.from({ length: hidden }, (_, k) => ({ id: uuidv7(), kind: "monster" as const, name: "Goblin", x: k, y: 17, visibility: "dm" as const, light: lit })),
    ];
    for (const t of tokens) {
      const created = applyOp(state, { t: "token.create", token: { sceneId, size: "medium", actor: { inline }, ...t } }, dmOf(dm), at);
      assert.ok(created.ok);
      state = created.state;
    }
    const started = applyOp(state, { t: "encounter.start", entries: [{ id: uuidv7(), tokenId: pc, value: 20 }, { id: uuidv7(), tokenId: lurker, value: 10, hidden: true }] }, dmOf(dm), at);
    assert.ok(started.ok);
    return { state: started.state, pc, lurker, unlit };
  }

  async function withRoom(state: RoomState, dm: Member, player: Member, run: (actor: RoomActor, send: (who: "dm" | "player", op: Op) => Promise<{ n: number; code: string; message: string } | null>) => Promise<void>): Promise<void> {
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const conns = { dm: connect(actor, dm), player: connect(actor, player, "player") };
      await hello(actor, conns.dm.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, conns.player.conn, { clientId: "c2", resumeFrom: 1 });
      const counters = { dm: 0, player: 0 };
      await run(actor, async (who, op) => {
        const n = ++counters[who];
        await sendWithHistory(actor, conns[who].conn, n, op);
        const answer = await answerTo(conns[who].sent, n);
        assert.ok(answer !== "stuck");
        return answer.rejects?.find((r) => r.n === n) ?? null;
      });
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  }

  /** Whether the party sees Ayla's own square, which only her torch lights. */
  const aylaLit = (state: RoomState) => partySight(state, state.meta.playerSceneId!, world).seesToken({ size: "medium", x: 1, y: 1 }, SQUARES);

  test("a player's torch is never refused, and lights, at 20 and 25 lit creatures, shown out of sight or hidden", async () => {
    const cap = LIMITS.litTokenLightsPerScene;
    for (const [shown, hidden] of [[cap, 0], [cap + 5, 0], [cap - 1, 6], [cap, 6]] as const) {
      const dm = member("DM", "dm");
      const player = member("Ayla", "player");
      const { state, pc } = roomWith(dm, player, shown, hidden);
      await withRoom(state, dm, player, async (actor, send) => {
        const label = `${shown} shown, ${hidden} hidden`;
        assert.equal(aylaLit(actor.committed.state), false, `${label}: lit before the torch`);
        assert.equal(await send("player", { t: "token.update", tokenId: pc, patch: { light: lit } }), null, label);
        assert.equal(aylaLit(actor.committed.state), true, `${label}: the torch lights`);
      });
    }
  });

  test("the DM's light past the cap is refused, so is showing a lit creature, and a reveal on its turn goes through", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, lurker, unlit, pc } = roomWith(dm, player, LIMITS.litTokenLightsPerScene, 3);
    await withRoom(state, dm, player, async (actor, send) => {
      const sceneId = actor.committed.state.meta.playerSceneId!;
      assert.deepEqual(await send("dm", { t: "token.update", tokenId: unlit, patch: { light: lit } }), { n: 1, ...refused });
      const created = { id: uuidv7(), sceneId, kind: "monster" as const, name: "Goblin", size: "medium" as const, x: 27, y: 13, actor: { inline }, light: lit };
      assert.deepEqual(await send("dm", { t: "token.create", token: created }), { n: 2, ...refused });
      assert.deepEqual(await send("dm", { t: "token.update", tokenId: lurker, patch: { visibility: "all" } }), { n: 3, ...refused });
      assert.equal(actor.committed.state.tokens[lurker]!.visibility, "dm");
      // The fight starts on Ayla's turn, and her player ends it: the hidden combatant is revealed, never refused.
      assert.equal(await send("dm", { t: "encounter.next" }), null);
      assert.equal(await send("player", { t: "encounter.next" }), null);
      const revealed = actor.committed.state.tokens[lurker]!;
      assert.deepEqual([revealed.visibility, revealed.fogExemptAuto], ["all", true]);
      // Over the cap now, the DM's edits that light no more go through, and the player's torch still lights.
      assert.equal(await send("dm", { t: "token.update", tokenId: lurker, patch: { name: "Lurker in the light" } }), null);
      assert.equal(await send("player", { t: "token.update", tokenId: pc, patch: { light: lit } }), null);
      assert.equal(aylaLit(actor.committed.state), true);
    });
  });
  /**
   * The stairs tower (shared/floorLinksTestutil.ts) with Thorn, Ana's
   * creature, carrying a torch on the stairs' lower end, and its DM and
   * Ana as members.
   */
  function litTower(): { state: RoomState; dm: Member; ana: Member } {
    const state = withStairs(tower({ tokens: { thorn: thornToken({ light: lit }) } }));
    return { state, dm: state.members.dm1!, ana: state.members.p1! };
  }
  const climbUp: Op = { t: "token.climb", tokenId: "thorn", linkId: "l1" };

  test("a DM's climb that would add a 21st lit creature upstairs is refused by the far floor's cap, and the same climb by its player passes (FL2-ASTRA-03)", async () => {
    for (const who of ["dm", "player"] as const) {
      const { state, dm, ana } = litTower();
      for (let k = 0; k < LIMITS.litTokenLightsPerScene; k++) state.tokens[`g${k}`] = testToken(`g${k}`, { sceneId: UPPER, x: k % 10, y: 10 + Math.floor(k / 10), light: lit });
      await withRoom(state, dm, ana, async (actor, send) => {
        assert.deepEqual(await send(who, climbUp), who === "dm" ? { n: 1, ...refused } : null, who);
        assert.equal(actor.committed.state.tokens.thorn!.sceneId, who === "dm" ? GROUND : UPPER, who);
      });
    }
  });

  /** The lit tower with `traps` plates on a floor, as many as a room made before traps met their cap can hold. */
  function trapped(sceneId: string, traps: number): ReturnType<typeof litTower> {
    const room = litTower();
    const rig = { on: ["enter"], who: "any", floor: true, resets: "never", stops: false, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false };
    for (let k = 0; k < traps; k++) {
      const made = applyOp(room.state, { t: "trap.create", trap: { id: `plate${k}`, sceneId, name: "Plate", visibility: "dm", zone: { cells: [{ x: 10 + (k % 10), y: 10 + Math.floor(k / 10), w: 1, h: 1 }] }, rig } } as Op, dmOf(room.dm), { seq: 50 + k, at: new Date().toISOString() });
      assert.ok(made.ok, made.ok ? "" : made.message);
      room.state = made.state;
    }
    return room;
  }

  /** A player's climb, Undo and Redo by its history, each answer's refusal or null, and Thorn's floor after each. */
  async function climbUndoRedo(room: ReturnType<typeof litTower>): Promise<unknown[]> {
    const out: unknown[] = [];
    const db = new FakeDb({ state: room.state, dmGrants: [room.dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const ana = connect(actor, room.ana, "player");
      await hello(actor, ana.conn, { clientId: "c2", resumeFrom: 1 });
      let n = 0;
      const send = async (op: unknown) => {
        n++;
        await sendWithHistory(actor, ana.conn, n, op);
        const answer = await answerTo(ana.sent, n);
        assert.ok(answer !== "stuck");
        const no = answer.rejects?.find((r) => r.n === n);
        out.push([no ? [no.code, no.message] : null, actor.committed.state.tokens.thorn!.sceneId]);
      };
      const head = (direction: "undo" | "redo") => {
        const history = ana.sent.filter((m): m is HistoryMessage => m.t === "history").at(-1);
        return history?.play?.[direction].head?.id;
      };
      await send(climbUp);
      await send({ t: "undo", head: head("undo") });
      await send({ t: "redo", head: head("redo") });
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
    return out;
  }

  test("a player's climb, its Undo and its Redo answer alike whatever a floor they are taken to hides past its cap (FL2-SOL-05)", async () => {
    const over = LIMITS.trapsPerScene + 1;
    const plain = await climbUndoRedo(litTower());
    assert.deepEqual(plain, [[null, UPPER], [null, GROUND], [null, UPPER]], "the climb, the undo and the redo all apply");
    // Hidden plates upstairs: the climb and the redo take Thorn there, and the undo takes him from there.
    assert.deepEqual(await climbUndoRedo(trapped(UPPER, over)), plain, "upstairs past its cap");
    assert.deepEqual(await climbUndoRedo(trapped(UPPER, over - 1)), plain, "upstairs at its cap");
  });

  test("the same climb from a floor past its cap is taken, as any player's move there is: the room's caps answer the DM", async () => {
    const answers = await climbUndoRedo(trapped(GROUND, LIMITS.trapsPerScene + 1));
    assert.deepEqual(answers[0], [null, UPPER]);
  });
});

describe("every op's growth counts on the scenes it wrote into (docs/design/design-v1-dm-tools.md 2.4)", () => {
  /** A DM, a player who owns the second goblin, and three goblins with inline actors on the player scene. */
  function goblins(dm: Member, player: Member): { state: RoomState; sceneId: string; ids: string[] } {
    const { state: start, tokenId } = roomWithGoblin(dm);
    const sceneId = start.meta.playerSceneId!;
    let state: RoomState = { ...start, members: { ...start.members, [player.id]: player } };
    const ids = [tokenId];
    for (const ownerIds of [[player.id], []]) {
      const id = uuidv7();
      const created = applyOp(state, { t: "token.create", token: { id, sceneId, kind: "monster", name: "Goblin", size: "medium", x: 2, y: 2, ownerIds, actor: { inline } } }, { memberId: dm.id, role: "dm" }, { seq: 1, at: new Date().toISOString() });
      assert.ok(created.ok);
      state = created.state;
      ids.push(id);
    }
    // A full log of chat lines a little longer than an effect's line, so every new line drops an older one and the
    // room-level part never grows: what an op adds to a scene is then all that can carry it past its limit.
    state = { ...state, log: Array.from({ length: 200 }, (_, i) => ({ id: `0:${i}`, at: new Date().toISOString(), kind: "chat" as const, from: dm.id, text: "c".repeat(80) })) };
    return { state, sceneId, ids };
  }

  test("group edits, pins, pages and roll asks are each held to the scene limit as they are applied", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, ids } = goblins(dm, player);
    // Room for a few ops and no more, measured as a DM's projection of the scene, as the guard measures it.
    const sceneLimit = serializedBytes(projectState({ ...state, sight: {} } as unknown as RoomState, { memberId: dm.id, role: "dm" }, { sceneId })) + 900;
    let n = 0;
    const next = (): Op => {
      n++;
      // Conditions are an exempt kind (shared/farLine.ts), which no byte line refuses.
      switch (n % 4) {
        case 1:
          return { t: "token.updateMany", tokenIds: ids, patch: { image: { icon: "lorc/wolf-head", color: n % 8 === 1 ? "#336699" : "#99663300" } } };
        case 2:
          return { t: "pin.put", pin: { id: uuidv7(), sceneId, x: 1, y: 1, label: "A pin with a long label", color: "#ff8800", visibility: "all" } };
        case 3:
          return { t: "journal.create", page: { id: uuidv7(), title: "Notes", access: "dm", blocks: [{ id: "abcdefghijkl", text: "n".repeat(60) }] } };
        default:
          return { t: "roll.ask", request: { id: uuidv7(), test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ tokenId: ids[1]! }] } };
      }
    };
    await withRoom(
      state,
      dm,
      async (actor, send) => {
        let refused = 0;
        for (let i = 0; i < 60; i++) {
          const op = next();
          const answer = await send(op);
          if (answer) {
            assert.equal(answer.code, "quota", `${op.t}: ${answer.message}`);
            refused++;
          }
          // What the guard took op by op is what a whole check of the room takes: no op's growth escaped its scene.
          const whole = checkWholeScenes(actor.committed.state, sceneLimit);
          assert.ok(whole.ok, `after ${op.t} (${i}): ${whole.ok ? "" : whole.message}`);
        }
        assert.ok(refused > 0, "the limit was reached");
      },
      { sizeLimits: { sceneLimit } },
    );
  });

  test("conditions added to several creatures at once are taken past their scene's limit, and the growth they add refuses the next group edit there", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, ids } = goblins(dm, player);
    // The guard adds what players' copies may hold (discoveryReserve): the scene is squares with fog off and automatic walls on.
    const players = discoveryReserve(state, state.scenes[sceneId]!, MEMORY_CAP);
    const sceneLimit = serializedBytes(projectState({ ...state, sight: {} } as unknown as RoomState, { memberId: dm.id, role: "dm" }, { sceneId })) + players + 300;
    const frighten = (label: string): Op => ({ t: "actor.effects", add: ids.map((tokenId) => ({ target: { tokenId }, effect: { id: uuidv7(), key: "frightened", label } })) });
    const long = "Frightened of the dark, the deep water and the thing that waits below the ford";
    // The op adds to the scene's tokens more than is left, while the room-level part, with its log, does not grow.
    const dmView = { memberId: dm.id, role: "dm" as const };
    const probe = applyOp(state, frighten(long), dmView, { seq: 2, at: new Date().toISOString() });
    assert.ok(probe.ok);
    assert.ok(roomLevelBytes(probe.state) <= roomLevelBytes(state));
    assert.ok(serializedBytes(projectState({ ...probe.state, sight: {} } as unknown as RoomState, dmView, { sceneId })) + players > sceneLimit);
    await withRoom(
      state,
      dm,
      async (actor, send) => {
        // Three effects of about 150 bytes each on the scene's tokens, past the 300 bytes left: an exempt kind, taken.
        assert.equal(await send(frighten(long)), null);
        // The op named no scene, yet its growth was counted against the scene its tokens stand on.
        const image = { t: "token.updateMany", tokenIds: ids, patch: { image: { icon: "lorc/wolf-head", color: "#336699" } } } as Op;
        assert.equal((await send(image))?.code, "quota");
      },
      { sizeLimits: { sceneLimit } },
    );
  });
});

describe("companion stat blocks at the room actor (docs/design/design-v1-companion-stat-blocks.md 3.4 to 3.6)", () => {
  /** Bree, the player's character, with her token on the players' scene and one block. */
  /** `owned` false leaves Bree with no player, so her block and token are the DM's part, which the room's state limit reads. */
  function breeRoom(dm: Member, player: Member, owned = true): { state: RoomState; characterId: string; pcId: string } {
    const state = createInitialState({ roomName: "Familiars", dm });
    state.members[player.id] = player;
    const characterId = uuidv7();
    state.characters[characterId] = testCharacter(characterId, { name: "Bree", ownerIds: owned ? [player.id] : [] });
    const pcId = uuidv7();
    state.tokens[pcId] = testToken(pcId, { sceneId: state.meta.playerSceneId!, kind: "pc", name: "Bree", x: 2, y: 2, actor: { ref: characterId } });
    state.companionBlocks.moth = testBlock("moth", characterId);
    return { state, characterId, pcId };
  }

  const create = (characterId: string, id = uuidv7()): Op => {
    const { rev: _rev, ...block } = testBlock(id, characterId);
    return { t: "companionBlock.create", block };
  };

  async function withSockets(
    state: RoomState,
    dm: Member,
    player: Member,
    run: (actor: RoomActor, sockets: { dm: ReturnType<typeof connect>; player: ReturnType<typeof connect> }) => Promise<void>,
    info: Partial<ActorDeps["info"]> = {},
    options: Partial<ActorDeps["options"]> = {},
  ): Promise<void> {
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const base = deps(db, info);
    const actor = await RoomActor.load({ ...base, options: { ...base.options, ...options } });
    assert.ok(actor);
    try {
      const sockets = { dm: connect(actor, dm), player: connect(actor, player, "player") };
      await hello(actor, sockets.dm.conn, { clientId: "c1", resumeFrom: 1, opVersion: OP_VERSION });
      await hello(actor, sockets.player.conn, { clientId: "c2", resumeFrom: 1, opVersion: OP_VERSION });
      await run(actor, sockets);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  }

  /** The answer to op `n`: null when taken, else its refusal. */
  async function answer(sent: ServerMessage[], n: number): Promise<{ code: string; message: string } | null> {
    const ev = await answerTo(sent, n);
    assert.ok(ev !== "stuck", `op ${n} got no answer`);
    const refusal = ev.rejects?.find((r) => r.n === n);
    return refusal ? { code: refusal.code, message: refusal.message } : null;
  }

  test("a player's eleventh save in a burst is refused, never busy, the moves and HP changes after it go on at once, and one passes again 6 s later", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, characterId, pcId } = breeRoom(dm, player);
    const clock = { now: Date.now() };
    await withSockets(
      state,
      dm,
      player,
      async (actor, { dm: dmSocket, player: p }) => {
        // Ten saves, a delete among them, then the eleventh, then a move and an HP change, all sent before any answer.
        for (let n = 1; n <= 9; n++) await actor.op(p.conn, n, create(characterId));
        await actor.op(p.conn, 10, { t: "companionBlock.delete", blockId: "moth" });
        await actor.op(p.conn, 11, create(characterId));
        await actor.op(p.conn, 12, { t: "token.move", tokenId: pcId, x: 3, y: 2 });
        await actor.op(p.conn, 13, { t: "actor.hp", target: { tokenId: pcId }, change: { kind: "damage", amount: 2 } });
        for (let n = 1; n <= 10; n++) assert.equal(await answer(p.sent, n), null, `save ${n}`);
        assert.deepEqual(await answer(p.sent, 11), { code: "quota", message: BLOCK_SAVES_TOO_FAST });
        assert.equal(await answer(p.sent, 12), null, "the move after it is taken");
        assert.equal(await answer(p.sent, 13), null, "and the HP change");
        assert.ok(!p.sent.some((m) => m.t === "retry"), "no busy and no gap");
        assert.equal(actor.committed.state.tokens[pcId]!.x, 3);
        assert.equal(Object.keys(actor.committed.state.companionBlocks).length, 9);
        // One more after 6 s, and not two.
        clock.now += LIMITS.companionBlockWriteRefillMs;
        await actor.op(p.conn, 14, create(characterId));
        await actor.op(p.conn, 15, create(characterId));
        assert.equal(await answer(p.sent, 14), null);
        assert.deepEqual(await answer(p.sent, 15), { code: "quota", message: BLOCK_SAVES_TOO_FAST });
        // The DM's saves are not counted.
        for (let n = 1; n <= 15; n++) await actor.op(dmSocket.conn, n, create(characterId));
        for (let n = 1; n <= 15; n++) assert.equal(await answer(dmSocket.sent, n), null, `the DM's save ${n}`);
      },
      {},
      { now: () => clock.now },
    );
  });

  test("a room at its storage quota takes a block's delete from its player and the DM, refuses a save in the blocks' words, and every other change in its role's words", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, characterId } = breeRoom(dm, player);
    state.companionBlocks.owl = testBlock("owl", characterId, { name: "Owl" });
    await withSockets(
      state,
      dm,
      player,
      async (actor, { dm: d, player: p }) => {
        await actor.op(p.conn, 1, create(characterId));
        assert.deepEqual(await answer(p.sent, 1), { code: "quota", message: BLOCKS_AT_QUOTA });
        await actor.op(p.conn, 2, { t: "companionBlock.update", blockId: "moth", patch: { ac: 13 } });
        assert.deepEqual(await answer(p.sent, 2), { code: "quota", message: BLOCKS_AT_QUOTA });
        await actor.op(p.conn, 3, { t: "companionBlock.delete", blockId: "moth" });
        assert.equal(await answer(p.sent, 3), null);
        await actor.op(d.conn, 1, { t: "companionBlock.update", blockId: "owl", patch: { ac: 13 } });
        assert.deepEqual(await answer(d.sent, 1), { code: "quota", message: BLOCKS_AT_QUOTA_DM });
        await actor.op(d.conn, 2, { t: "companionBlock.delete", blockId: "owl" });
        assert.equal(await answer(d.sent, 2), null);
        assert.deepEqual(actor.committed.state.companionBlocks, {});
        // Other ops read the room's storage words, in the words each role can act on (LP47A-QUOTA-1).
        await actor.op(d.conn, 3, { t: "log.chat", text: "hi" });
        assert.deepEqual(await answer(d.sent, 3), { code: "quota", message: ROOM_AT_QUOTA_DM });
        await actor.op(p.conn, 4, { t: "log.chat", text: "hi" });
        assert.deepEqual(await answer(p.sent, 4), { code: "quota", message: ROOM_AT_QUOTA });
        // So does an Undo, here of the DM's delete, which would bring the block back.
        const history = historyMessageSchema.parse((d.sent as (ServerMessage | HistoryMessage)[]).findLast((m) => m.t === "history"));
        const scope = history.setup?.undo.head ? "setup" : "play";
        await sendWithHistory(actor, d.conn, 4, { t: "undo", scope });
        assert.deepEqual(await answer(d.sent, 4), { code: "quota", message: ROOM_AT_QUOTA_DM });
      },
      { readOnly: true },
    );
  });

  test("a block save the room's state limit refuses says what to do about it, keeping the code, and other ops keep the guard's words", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    // The DM's own block and token: the state limit answers the DM alone, over what no player's character holds.
    const { state, characterId, pcId } = breeRoom(dm, player, false);
    const stateLimit = serializedBytes(state) + 2_500;
    await withSockets(
      state,
      dm,
      player,
      async (actor, { dm: p }) => {
        // A small block fits, and one that carries the room past its limit does not.
        await actor.op(p.conn, 1, { t: "companionBlock.update", blockId: "moth", patch: { ac: 13 } });
        assert.equal(await answer(p.sent, 1), null);
        const { rev: _rev, ...big } = testBlock(uuidv7(), characterId, { traits: [{ name: "", text: "x".repeat(3_000) }] });
        await actor.op(p.conn, 2, { t: "companionBlock.create", block: big });
        assert.deepEqual(await answer(p.sent, 2), { code: "quota", message: BLOCKS_ROOM_TOO_FULL_DM });
        await actor.op(p.conn, 3, { t: "companionBlock.update", blockId: "moth", patch: { traits: [{ name: "", text: "x".repeat(3_000) }] } });
        assert.deepEqual(await answer(p.sent, 3), { code: "quota", message: BLOCKS_ROOM_TOO_FULL_DM });
        await actor.op(p.conn, 4, { t: "token.update", tokenId: pcId, patch: { notes: "n".repeat(3_000) } });
        assert.deepEqual(await answer(p.sent, 4), { code: "quota", message: sizeRemedy(ROOM_FULL, "dm") });
        // A delete never grows the room.
        await actor.op(p.conn, 5, { t: "companionBlock.delete", blockId: "moth" });
        assert.equal(await answer(p.sent, 5), null);
      },
      {},
      { sizeLimits: { stateLimit } },
    );
  });

  /*
   * A character's own stat block (docs/design/design-v1-pc-stats.md 4.1) spends the same budget: a create carrying one, and an
   * update naming it, removing it included. An update of anything else is not counted.
   */
  const pcStats = (stats: object | null, characterId: string): Op => ({ t: "character.update", characterId, patch: { stats } as never });

  test("every player op that writes a character's stat block spends the blocks' budget, and other character edits do not", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, characterId } = breeRoom(dm, player);
    state.meta.settings.playersCreateCharacters = true;
    await withSockets(state, dm, player, async (actor, { player: p }) => {
      const mine = (id: string, stats?: object): Op => ({
        t: "character.create",
        character: { id, name: "Mira", size: "medium", ownerIds: [player.id], actor: { ...testActor(), dmNotes: "" }, ...(stats ? { stats } as never : {}) },
      });
      await actor.op(p.conn, 1, mine(uuidv7(), { abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, saves: [], skills: {}, adjust: {}, defenses: {}, rolls: [] }));
      for (let n = 2; n <= 8; n++) await actor.op(p.conn, n, pcStats({ saves: n % 2 ? ["dex"] : [] }, characterId));
      await actor.op(p.conn, 9, pcStats(null, characterId));
      await actor.op(p.conn, 10, { t: "character.update", characterId, patch: { name: "Bree Tallow" } });
      await actor.op(p.conn, 11, mine(uuidv7()));
      await actor.op(p.conn, 12, create(characterId));
      await actor.op(p.conn, 13, pcStats({}, characterId));
      for (let n = 1; n <= 12; n++) assert.equal(await answer(p.sent, n), null, `op ${n}`);
      assert.deepEqual(await answer(p.sent, 13), { code: "quota", message: BLOCK_SAVES_TOO_FAST }, "a create with a block, seven saves, a removal and a companion block's create are ten");
    });
  });

  test("a room at its storage quota takes a character's block removal alone, and refuses its save in the blocks' words", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, characterId } = breeRoom(dm, player);
    state.characters[characterId] = { ...state.characters[characterId]!, stats: { abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, saves: [], skills: {}, adjust: {}, defenses: {}, rolls: [] } };
    await withSockets(
      state,
      dm,
      player,
      async (actor, { dm: p }) => {
        await actor.op(p.conn, 1, pcStats({ saves: ["dex"] }, characterId));
        assert.deepEqual(await answer(p.sent, 1), { code: "quota", message: BLOCKS_AT_QUOTA_DM });
        await actor.op(p.conn, 2, { t: "character.update", characterId, patch: { stats: null, name: "Bree" } });
        assert.equal((await answer(p.sent, 2))?.code, "quota", "a removal with another change is an edit");
        await actor.op(p.conn, 3, pcStats(null, characterId));
        assert.equal(await answer(p.sent, 3), null);
        assert.equal(actor.committed.state.characters[characterId]!.stats, undefined);
      },
      { readOnly: true },
    );
  });

  test("a character's block save the room's state limit refuses says what to do about it", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, characterId } = breeRoom(dm, player, false);
    const stateLimit = serializedBytes(state) + 2_500;
    await withSockets(
      state,
      dm,
      player,
      async (actor, { dm: p }) => {
        const rolls = Array.from({ length: 30 }, (_, i) => ({ id: `r${i}`, name: "x".repeat(60), kind: "other", dice: [{ formula: "1d6".padEnd(40, " ") }] }));
        await actor.op(p.conn, 1, pcStats({ rolls }, characterId));
        assert.deepEqual(await answer(p.sent, 1), { code: "quota", message: BLOCKS_ROOM_TOO_FULL_DM });
      },
      {},
      { sizeLimits: { stateLimit } },
    );
  });

  test("a player's save of their character's block, refused at the players' far line, reads in the blocks' words", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, characterId } = breeRoom(dm, player);
    // The DM's hidden notes on scenes of their own, until the room's far reading as the player reads it is past its line.
    const reading = () => farRoomBytes(state, true, measuredStateBytes(state), ownHeldBytes(state, player.id));
    for (let k = 0; reading() <= FAR.roomBytes; k++) {
      const sceneId = `pad-${k}`;
      const pads = Array.from({ length: 100 }, (_, i) => testToken(`pad-${k}-${i}`, { sceneId, visibility: "dm", x: i, y: 0, notes: "n".repeat(MAX_NOTES) }));
      state.scenes = { ...state.scenes, [sceneId]: testScene(sceneId, { order: 10 + k }) };
      state.tokens = { ...state.tokens, ...Object.fromEntries(pads.map((t) => [t.id, t])) };
    }
    await withSockets(state, dm, player, async (actor, { player: p }) => {
      await actor.op(p.conn, 1, pcStats({ saves: ["dex"] }, characterId));
      assert.deepEqual(await answer(p.sent, 1), { code: "quota", message: BLOCKS_ROOM_TOO_FULL });
      await actor.op(p.conn, 2, { t: "character.update", characterId, patch: { name: "Bree Tallow" } });
      assert.deepEqual(await answer(p.sent, 2), { code: "quota", message: sizeRemedy(ROOM_FULL, "player") }, "another edit keeps the room's words");
    });
  });

  /*
   * A re-sync's record rides with the block (docs/design/design-v1-resync.md 4): a patch naming it with nothing of the block, as
   * an Apply that changed only the level sends, spends one and is refused in the block's words.
   */
  const hex12 = (n: number) => n.toString(16).padStart(12, "0");
  const resync = (characterId: string, level: number, filled = false): Op => ({
    t: "character.update",
    characterId,
    patch: {
      level,
      ddbSync: {
        from: "123456789",
        base: { level },
        rolls: filled ? Object.fromEntries(Array.from({ length: 40 }, (_, i) => [hex12(i), { k: `w:${hex12(i)}`, h: hex12(i + 100) }])) : {},
        ...(filled ? { gone: Array.from({ length: 40 }, (_, i) => `s:${hex12(i)}`) } : {}),
      },
    },
  });

  test("a player's patch naming only the sync record and the level spends the blocks' budget, its undo too, and a level alone does not", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, characterId } = breeRoom(dm, player);
    await withSockets(state, dm, player, async (actor, { player: p }) => {
      for (let n = 1; n <= 8; n++) await actor.op(p.conn, n, pcStats({ saves: n % 2 ? ["dex"] : [] }, characterId));
      await actor.op(p.conn, 9, { t: "character.update", characterId, patch: { level: 4 } });
      await actor.op(p.conn, 10, resync(characterId, 6));
      await actor.op(p.conn, 11, { t: "character.update", characterId, patch: { level: 4, ddbSync: null } });
      await actor.op(p.conn, 12, resync(characterId, 6));
      for (let n = 1; n <= 11; n++) assert.equal(await answer(p.sent, n), null, `op ${n}`);
      assert.deepEqual(await answer(p.sent, 12), { code: "quota", message: BLOCK_SAVES_TOO_FAST }, "eight saves, a sync and its undo are ten");
      assert.equal(actor.committed.state.characters[characterId]!.level, 4);
      assert.equal(actor.committed.state.characters[characterId]!.ddbSync, undefined);
    });
  });

  test("a sync the room's state limit or storage quota refuses reads in the blocks' words", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, characterId } = breeRoom(dm, player, false);
    const stateLimit = serializedBytes(state) + 2_500;
    const big = resync(characterId, 6, true);
    assert.ok(serializedBytes(big) > 2_500, "the record alone is past the room's room to grow");
    await withSockets(
      state,
      dm,
      player,
      async (actor, { dm: p }) => {
        await actor.op(p.conn, 1, big);
        assert.deepEqual(await answer(p.sent, 1), { code: "quota", message: BLOCKS_ROOM_TOO_FULL_DM });
        await actor.op(p.conn, 2, resync(characterId, 6));
        assert.equal(await answer(p.sent, 2), null, "a small one fits");
      },
      {},
      { sizeLimits: { stateLimit } },
    );
    const full = breeRoom(dm, player);
    await withSockets(
      full.state,
      dm,
      player,
      async (actor, { player: p }) => {
        await actor.op(p.conn, 1, resync(full.characterId, 6));
        assert.deepEqual(await answer(p.sent, 1), { code: "quota", message: BLOCKS_AT_QUOTA });
      },
      { readOnly: true },
    );
  });
});

describe("a player's undo of getting on and off (docs/design/design-v1-attach.md 8.3)", () => {
  test("Ride, then Undo move on the same turn, and Get off, then its undo, through the room actor's own steps", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const initial = createInitialState({ roomName: "Fake", dm });
    const sceneId = initial.meta.playerSceneId!;
    initial.members[player.id] = player;
    initial.tokens.thorn = testToken("thorn", { sceneId, name: "Thorn", kind: "pc", disposition: "ally", ownerIds: [player.id], x: 4, y: 6, actor: { inline: testActor({ speeds: { walk: 30 } }) } });
    initial.tokens.horse = testToken("horse", { sceneId, name: "Warhorse", kind: "npc", size: "large", disposition: "ally", ownerIds: [player.id], x: 4, y: 4, actor: { inline: testActor({ speeds: { walk: 60 } }) } });
    const db = new FakeDb({ state: initial, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(table.conn, 1, { t: "encounter.start", entries: [{ id: "et", tokenId: "thorn", value: 20 }, { id: "eh", tokenId: "horse", value: 8 }] });
      await actor.op(table.conn, 2, { t: "encounter.next" });
      assert.notEqual(await answerTo(table.sent, 2), "stuck");
      const thorn = () => actor.committed.state.tokens.thorn!;
      const mounts = () => actor.committed.state.encounter?.turnStart?.mounts;
      const ok = async (n: number, op: TestOp) => {
        await sendWithHistory(actor, phone.conn, n, op);
        const ev = await answerTo(phone.sent, n);
        assert.ok(ev !== "stuck" && !(ev.rejects?.some((r) => r.n === n) ?? false), `${op.t} ${n}: ${JSON.stringify(ev)}`);
        return ev;
      };
      const ride: Op = { t: "token.attach", tokenId: "thorn", to: "horse", kind: "ride", steer: true, x: 4, y: 5, elevation: 0 };
      await ok(1, ride);
      assert.deepEqual(mounts(), ["horse"]);
      // A mistaken Ride is taken back by Undo move, link, seat and the turn's sharing alike.
      const undone = await ok(2, { t: "undo" });
      assert.deepEqual(undone.restored, [{ n: 2, what: "putting Thorn on Warhorse" }]);
      assert.equal(thorn().attached, undefined);
      assert.deepEqual([thorn().x, thorn().y], [4, 6]);
      assert.equal(mounts(), undefined);
      await ok(3, ride);
      await ok(4, { t: "token.detach", tokenId: "thorn", x: 6, y: 6 });
      assert.equal(mounts(), undefined);
      // Undoing the Get off on the same turn puts the ride back, and the mount on the turn's list (the restore's rides).
      await ok(5, { t: "undo" });
      assert.deepEqual(thorn().attached, { to: "horse", kind: "ride", steer: true });
      assert.deepEqual(mounts(), ["horse"]);
      const restores = db.storedOps.filter((op) => (op as { t: string }).t === "sys.restore") as { rides?: unknown[] }[];
      assert.ok(restores.some((op) => op.rides !== undefined), "the restore names the ride it puts back");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

describe("traps in the actor (docs/design/design-v1-traps.md 6.5 and 6.7)", () => {
  const plate = (sceneId: string, over: Partial<Trap["rig"]> = {}, x = 4): Trap => ({
    id: "plate",
    rev: 0,
    sceneId,
    name: "Plate",
    zone: { cells: [{ x, y: 2, w: 1, h: 1 }] },
    state: "armed",
    found: false,
    rig: { on: ["enter"], who: "any", floor: true, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", actions: [], find: [], notice: false, message: "Click.", ...over },
  });

  /** A DM and Thorn's player at one table, each op answered with its refusal or null. */
  async function withTable(
    state: RoomState,
    dm: Member,
    pc: Member,
    run: (actor: RoomActor, dmSend: (op: TestOp, group?: string) => Promise<{ code: string; message: string } | null>, pcSend: (op: TestOp, group?: string) => Promise<{ code: string; message: string } | null>) => Promise<void>,
    options: Partial<ActorDeps["options"]> = {},
  ): Promise<void> {
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const base = deps(db);
    const actor = await RoomActor.load({ ...base, options: { ...base.options, ...options } });
    assert.ok(actor);
    try {
      const sender = async (who: Member, role: "dm" | "player", client: string) => {
        const c = connect(actor, who, role);
        await hello(actor, c.conn, { clientId: client, resumeFrom: 1 });
        let n = 0;
        return async (op: TestOp, group?: string) => {
          n++;
          await sendWithHistory(actor, c.conn, n, op, group);
          const answer = await answerTo(c.sent, n);
          assert.ok(answer !== "stuck");
          const refusal = answer.rejects?.find((r) => r.n === n);
          return refusal ? { code: refusal.code, message: refusal.message } : null;
        };
      };
      await run(actor, await sender(dm, "dm", "c1"), await sender(pc, "player", "c2"));
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  }

  function table(over: Partial<Trap["rig"]> = {}): { state: RoomState; dm: Member; pc: Member; sceneId: string } {
    const dm = member("DM", "dm");
    const pc = member("Thorn's player", "player");
    const state = createInitialState({ roomName: "Traps", dm });
    state.members[pc.id] = pc;
    const sceneId = state.meta.playerSceneId!;
    state.tokens.thorn = testToken("thorn", { sceneId, kind: "pc", name: "Thorn", disposition: "ally", x: 1, y: 2, ownerIds: [pc.id] });
    state.tokens.imp = testToken("imp", { sceneId, kind: "npc", name: "Imp", x: 1, y: 3, ownerIds: [pc.id], visibility: "dm" });
    state.tokens.gob = testToken("gob", { sceneId, name: "Goblin", x: 1, y: 2 + 2 });
    state.traps = { plate: plate(sceneId, over) };
    return { state, dm, pc, sceneId };
  }

  test("a player's undo of a move a trap stopped is refused and dropped, and the DM's takes it back", async () => {
    const { state, dm, pc } = table();
    await withTable(state, dm, pc, async (actor, dmSend, pcSend) => {
      assert.equal(await pcSend({ t: "token.move", tokenId: "thorn", x: 8, y: 2 }), null);
      assert.equal(actor.committed.state.tokens.thorn!.x, 4, "stopped on the plate");
      assert.deepEqual(await pcSend({ t: "undo" }), { code: "invalid", message: "could not undo moving Thorn: something happened on the way. Ask the DM" });
      assert.deepEqual(await pcSend({ t: "undo" }), { code: "invalid", message: "Play history changed. Check the next change." }, "the step was dropped");
      assert.equal(actor.committed.state.tokens.thorn!.x, 4);
      assert.equal(await dmSend({ t: "token.move", tokenId: "gob", x: 8, y: 4 }), null);
      assert.equal(await dmSend({ t: "undo" }), null);
      assert.equal(actor.committed.state.tokens.gob!.x, 1);
    });
  });

  test("the ack marks a player's op whose trap step refuses its Undo move, and only that one", async () => {
    for (const [x, marked] of [[8, true], [4, false]] as const) {
      // Silent and never marking itself found: only a stop short of where the move asked shows.
      const { state, dm, pc } = table({ message: undefined, foundOnSpring: false });
      const db = new FakeDb({ state, dmGrants: [dm.id] });
      const actor = await RoomActor.load(deps(db));
      assert.ok(actor);
      try {
        const { conn, sent } = connect(actor, pc, "player");
        await hello(actor, conn, { clientId: "c2", resumeFrom: 1 });
        await actor.op(conn, 1, { t: "token.move", tokenId: "thorn", x, y: 2 });
        const answer = await answerTo(sent, 1);
        assert.ok(answer !== "stuck" && answer.acks?.includes(1));
        assert.equal(actor.committed.state.traps.plate!.state, "sprung");
        assert.deepEqual(answer.trapped, marked ? [1] : undefined, `a move to ${x}`);
        await sendWithHistory(actor, conn, 2, { t: "undo" });
        const undone = await answerTo(sent, 2);
        assert.ok(undone !== "stuck");
        assert.equal(undone.rejects?.length ?? 0, marked ? 1 : 0, "the undo answers as the mark says");
      } finally {
        db.freeze();
        void actor.shutdown({ code: 1012, snapshot: false });
      }
    }
  });

  test("one trapped op marks its whole gesture, so the merged step's undo is refused too", async () => {
    const { state, dm, pc } = table();
    await withTable(state, dm, pc, async (actor, _dmSend, pcSend) => {
      assert.equal(await pcSend({ t: "token.move", tokenId: "thorn", x: 2, y: 2 }, "drag-1"), null);
      assert.equal(await pcSend({ t: "token.move", tokenId: "thorn", x: 8, y: 2 }, "drag-1"), null);
      assert.equal(actor.committed.state.tokens.thorn!.x, 4);
      assert.equal((await pcSend({ t: "undo" }))?.message, "could not undo moving Thorn: something happened on the way. Ask the DM");
    });
  });

  test("after a silent trap, or one only the player's hidden imp set off, the player's undo moves the token back", async () => {
    const silent = table({ stops: false, message: undefined, foundOnSpring: false });
    await withTable(silent.state, silent.dm, silent.pc, async (actor, _dmSend, pcSend) => {
      assert.equal(await pcSend({ t: "token.move", tokenId: "thorn", x: 8, y: 2 }), null);
      assert.equal(actor.committed.state.traps.plate!.state, "sprung");
      assert.equal(await pcSend({ t: "undo" }), null);
      assert.equal(actor.committed.state.tokens.thorn!.x, 1);
      assert.equal(actor.committed.state.traps.plate!.state, "sprung", "the trap's writes stay");
    });
    const hidden = table();
    hidden.state.traps.plate = { ...hidden.state.traps.plate!, zone: { cells: [{ x: 4, y: 3, w: 1, h: 1 }] } };
    await withTable(hidden.state, hidden.dm, hidden.pc, async (actor, _dmSend, pcSend) => {
      assert.equal(await pcSend({ t: "token.moveMany", moves: [{ tokenId: "imp", x: 8, y: 3 }] }), null);
      assert.equal(actor.committed.state.tokens.imp!.x, 8);
      assert.equal(actor.committed.state.traps.plate!.rig!.due?.[0]?.hidden, true);
      assert.equal(await pcSend({ t: "undo" }), null);
      assert.equal(actor.committed.state.tokens.imp!.x, 1);
    });
  });

  test("the Passive Perception hint is the DM's alone: the player's undo of the move it came with moves the token back", async () => {
    const { state, dm, pc } = table({ notice: true, find: [{ ability: "wis", skill: "perception", dc: 5 }] });
    state.traps.plate = { ...state.traps.plate!, zone: { cells: [{ x: 8, y: 2, w: 1, h: 1 }] } };
    await withTable(state, dm, pc, async (actor, _dmSend, pcSend) => {
      assert.equal(await pcSend({ t: "token.move", tokenId: "thorn", x: 6, y: 2 }), null);
      assert.equal(actor.committed.state.traps.plate!.rig!.noticedBy, "thorn");
      assert.equal(actor.committed.state.trapLog.at(-1)?.data?.type, "trapNotice");
      assert.equal(await pcSend({ t: "undo" }), null);
      assert.equal(actor.committed.state.tokens.thorn!.x, 1);
      assert.equal(actor.committed.state.traps.plate!.rig!.noticedBy, "thorn", "the hint stays");
    });
  });

  test("a pit whose opened ground would split its scene's walls past the cap: the import refuses it, and a room holding one keeps it shut", async () => {
    // Short upright walls, 1/64 of a square apart, across four strips of pit: opened, each strip's two ledges cut every wall.
    // Each cut makes two pieces: 500 walls make 8,000 extra, past the cap of 5,000, and 250 make 4,000.
    const xs = Array.from({ length: 600 }, (_, k) => (1 + k) / 64).filter((x) => !Number.isInteger(x));
    const strips = [1, 3, 5, 7].map((y) => ({ x: 0, y, w: 20, h: 1 }));
    for (const count of [500, 250]) {
      const { state, dm, pc, sceneId } = table();
      state.scenes[sceneId] = { ...state.scenes[sceneId]!, bounds: { w: 40, h: 30 } };
      const walls: FreeWall[] = xs.slice(0, count).map((x, k) => ({ id: `w${String(k).padStart(11, "0")}`, a: [x, 0.5], b: [x, 8.5], f: { kind: "wall" } }));
      const built = applyOp(state, { t: "build.walls", sceneId, put: walls }, { memberId: dm.id, role: "dm" }, { seq: 1, at: new Date().toISOString() });
      assert.ok(built.ok);
      const room = built.state;
      room.traps = { plate: { ...plate(sceneId, { pit: { floor: -10 } }), zone: { cells: strips } } };
      // Past the walls' east end, so his walk meets no wall.
      room.tokens.thorn = { ...room.tokens.thorn!, x: 18 };
      const opens = count === 250;
      // The import counts every pit's border ahead, as the limits step does.
      if (opens) assert.doesNotThrow(() => assertWithinLimits(room));
      else assert.throws(() => assertWithinLimits(room), (err: unknown) => err instanceof HttpError && err.status === 413 && err.extra?.reason === splitRefusal("pieces"));
      // A room that holds such a pit anyway, as one kept from before a cap was lowered, skips it.
      await withTable(room, dm, pc, async (actor, _dmSend, pcSend) => {
        assert.equal(await pcSend({ t: "token.move", tokenId: "thorn", x: 18, y: 3 }), null);
        const line = actor.committed.state.trapLog.at(-1)?.data;
        assert.equal(line?.type, "trap");
        assert.deepEqual(line?.type === "trap" ? line.did : null, [{ action: -1, ok: opens }], `${count} walls`);
        assert.equal(groundAt(actor.committed.state.buildChunks, sceneId, 18, 3), opens ? -10 : 0);
        assert.ok(splitCheck(actor.committed.state, sceneId).ok, "the room stays within the split's caps");
      });
    }
  });

  test("rooms just under the size limit answer the same whether a silent trap goes off or not", async () => {
    const answers: string[][] = [];
    for (const armed of [true, false]) {
      const { state, dm, pc } = table({ stops: false, message: undefined, damage: [{ formula: "1d6", type: "fire" }] });
      if (!armed) state.traps.plate = { ...state.traps.plate!, state: "disarmed" };
      const stateLimit = measuredStateBytes(state) + exploredReserve(state) + 600;
      const out: string[] = [];
      await withTable(
        state,
        dm,
        pc,
        async (actor, dmSend, pcSend) => {
          assert.equal(await pcSend({ t: "token.move", tokenId: "thorn", x: 8, y: 2 }), null);
          assert.equal(actor.committed.state.traps.plate!.state, armed ? "sprung" : "disarmed");
          for (let extra = 0; extra < 12; extra++) {
            const room0 = actor.committed.state;
            const spare = stateLimit - measuredStateBytes(room0) - exploredReserve(room0);
            const had = room0.tokens.gob!.notes?.length ?? 0;
            const sent = await dmSend({ t: "token.update", tokenId: "gob", patch: { notes: "n".repeat(Math.max(0, had + spare - 30 + 4 * extra)) } });
            out.push(sent ? `${sent.code}: ${sent.message}` : "ok");
          }
        },
        { sizeLimits: { stateLimit } },
      );
      answers.push(out);
    }
    assert.deepEqual(answers[0], answers[1]);
    assert.ok(answers[0]!.includes("ok") && answers[0]!.some((a) => a.startsWith("quota")), answers[0]!.join(", "));
  });
});

describe("a hidden line never changes whether a player's op passes (design 10.5, Log)", () => {
  /** A player's hero on its turn, and a glyph hidden from players on its way or far off, at the same digits. */
  function glyphRoom(glyphX: number): { state: RoomState; dm: Member; pc: Member } {
    const dm = member("DM", "dm");
    const pc = member("Ayla's player", "player");
    const state = createInitialState({ roomName: "Glyphs", dm });
    state.members[pc.id] = pc;
    const sceneId = state.meta.playerSceneId!;
    state.tokens.hero = testToken("hero", { sceneId, kind: "pc", name: "Ayla", disposition: "ally", x: 2, y: 5, ownerIds: [pc.id] });
    state.templates.glyph = testTemplate("glyph", { sceneId, shape: "sphere", size: 10, origin: { x: glyphX, y: 5.5, z: 0 }, spell: "Glyph of Warding", visibility: "dm", ownerId: dm.id, triggers: ["enter"] });
    state.encounter = {
      rev: 0,
      round: 1,
      activeEntryId: "e-hero",
      entries: [testEntry("e-hero", { tokenId: "hero", value: 15 })],
      turnStart: { entryId: "e-hero", tokenId: "hero", sceneId, x: 2, y: 5, elevation: 0, seen: true, seq: 1 },
    };
    return { state, dm, pc };
  }

  const move: Op = { t: "token.move", tokenId: "hero", x: 6, y: 5 };

  /** The player's move at these limits, through the room actor. */
  async function answer(room: { state: RoomState; dm: Member; pc: Member }, sizeLimits: { stateLimit?: number; sceneLimit?: number }): Promise<string> {
    const db = new FakeDb({ state: room.state, dmGrants: [room.dm.id] });
    const base = deps(db);
    const actor = await RoomActor.load({ ...base, options: { ...base.options, sizeLimits } });
    assert.ok(actor);
    try {
      const phone = connect(actor, room.pc, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, move);
      const ev = await answerTo(phone.sent, 1);
      assert.ok(ev !== "stuck");
      const refusal = ev.rejects?.find((r) => r.n === 1);
      return refusal ? `${refusal.code}: ${refusal.message}` : "ok";
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  }

  test("a player's move at the edge of either limit is taken with and without a hidden area's reminder: the near lines answer the DM alone", async () => {
    const away = glyphRoom(9.5);
    const into = glyphRoom(6.5);
    const viewer = { memberId: away.pc.id, role: "player" as const };
    const probe = applyOp(into.state, move, viewer, { seq: 1, at: new Date().toISOString() });
    assert.ok(probe.ok && probe.log.some((e) => e.data?.type === "area" && e.data.hidden === true), "the move into the glyph writes a hidden reminder");
    // The smallest limits at which the move passes in the room without the reminder, as the actor's guard measures it.
    const passes = (which: "stateLimit" | "sceneLimit", limit: number) => {
      const r = applyOp(away.state, move, viewer, { seq: 1, at: new Date().toISOString() });
      assert.ok(r.ok);
      const guard = new SizeGuard({ stateLimit: which === "stateLimit" ? limit : 1 << 30, sceneLimit: which === "sceneLimit" ? limit : 1 << 30 });
      return guard.check(r.state, touchedScenes(away.state, r.state, r.touched), growthBound(away.state, r.state, r.touched), away.state).ok;
    };
    for (const which of ["stateLimit", "sceneLimit"] as const) {
      let lo = 0;
      let hi = 1 << 24;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (passes(which, mid)) hi = mid;
        else lo = mid + 1;
      }
      for (const limit of [lo - 1, lo]) {
        const answers = [await answer(away, { [which]: limit }), await answer(into, { [which]: limit })];
        assert.equal(answers[1], answers[0], `${which} ${limit}`);
        assert.equal(answers[0], "ok", `${which} ${limit}: a move meets no near line`);
      }
    }
  });
});

describe("map discovery on the actor (docs/design/design-v1-map-discovery.md 5.3 and 6)", () => {
  /**
   * A 100 x 60 dark scene with fog and party vision on and walls stopping
   * moves, its party layer holding every cell from (0, 0) to (95, 47), and
   * Ayla (the player's, darkvision 30 ft) at (90, 50), seeing 84..96 x
   * 44..56. Cells (0..95, 0..43) are stone, out of her sight.
   */
  function discovery(dm: Member, player: Member, opts: { blinded?: boolean } = {}) {
    const { state, sceneId, pcId, characterId, goblinId } = darkRoom(dm, player);
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, bounds: { w: 100, h: 60 }, blockMovement: true };
    state.tokens[pcId] = { ...state.tokens[pcId]!, x: 90, y: 50 };
    if (opts.blinded) state.characters[characterId] = testCharacter(characterId, { ownerIds: [player.id], actor: testActor({ senses: "Darkvision 30 ft.", effects: [{ id: "e1", key: "blinded", name: "Blinded" } as never] }) });
    for (let ty = 0; ty < (opts.blinded ? 4 : 3); ty++) for (let tx = 0; tx < 6; tx++) state.exploredTiles[`${sceneId}:${tx},${ty}`] = { sceneId, tx, ty, rev: 0, bits: encodeTile(fullTileBits()) };
    for (let cy = 0; cy < 3; cy++) {
      for (let cx = 0; cx < 6; cx++) {
        const cells: Record<string, "stone"> = {};
        for (let y = cy * 16; y < Math.min(44, cy * 16 + 16); y++) for (let x = cx * 16; x < cx * 16 + 16; x++) cells[`${x},${y}`] = "stone";
        state.buildChunks[chunkKey(sceneId, cx, cy)] = { sceneId, cx, cy, rev: 0, cells, edges: {} };
      }
    }
    return { state, sceneId, pcId, goblinId };
  }

  test("an edit out of sight is remembered in its own batch, no frame the player gets holds it, and a replay rebuilds the memory", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      const mark = phone.sent.length;
      await actor.op(table.conn, 1, { t: "build.paint", sceneId, terrain: "wood", cells: ["10,10"] });
      assert.notEqual(await answerTo(table.sent, 1), "stuck");
      const stored = (db.storedRows as { op: { t: string } }[]).map((r) => r.op.t);
      assert.deepEqual(stored.slice(-3), ["build.paint", "sys.explore", "sys.remember"], "the step follows the edit and the explore in the same batch");
      assert.equal(actor.committed.state.memory?.[chunkKey(sceneId, 0, 0)]?.cells?.["10,10"], "stone");
      const frames = phone.sent.slice(mark).flatMap((m) => (m.t === "ev" ? m.changes : []));
      assert.ok(!frames.some((c) => "value" in c && JSON.stringify(c.value).includes('"10,10":"wood"')), "no frame shows the wood");
      assert.ok(!frames.some((c) => c.key.startsWith("memory")), "memory reaches no player");
      const again = new FakeDb({ state, opRows: db.storedRows, dmGrants: [dm.id] });
      const replayed = await RoomActor.load(deps(again));
      assert.ok(replayed && !replayed.replayFailed);
      assert.equal(JSON.stringify(replayed.committed.state.memory), JSON.stringify(actor.committed.state.memory));
      again.freeze();
      void replayed.shutdown({ code: 1012, snapshot: false });
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a walk the real build stops lands at its last clear spot, and the sender is told it was blocked (MD-R9-1)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, pcId } = discovery(dm, player);
    // A wall just past her sight, on ground the party never held.
    state.buildChunks[chunkKey(sceneId, 5, 3)] = { sceneId, cx: 5, cy: 3, rev: 0, cells: {}, edges: { "83,50,w": { kind: "wall" } } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "token.move", tokenId: pcId, x: 80, y: 50 });
      const answer = await answerTo(phone.sent, 1);
      assert.ok(answer !== "stuck");
      assert.ok(answer.acks?.includes(1) && !answer.rejects?.length, JSON.stringify(answer.rejects));
      assert.deepEqual(answer.blocked, [1]);
      const moved = actor.committed.state.tokens[pcId]!;
      assert.deepEqual([moved.x, moved.y], [83, 50], "stored as the move made");
      const stored = (db.storedRows as { op: { t: string; x?: number } }[]).find((r) => r.op.t === "token.move")!;
      assert.equal(stored.op.x, 83);
      // A walk nothing stops is not blocked.
      await actor.op(phone.conn, 2, { t: "token.move", tokenId: pcId, x: 86, y: 50 });
      const free = await answerTo(phone.sent, 2);
      assert.ok(free !== "stuck" && free.blocked === undefined);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("the DM is asked before players' remembered map is forgotten, and a yes forgets whole tiles to stay within the cap", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    await withRoom(state, dm, async (actor, send) => {
      // Rows of the ground repainted, at most 2,000 cells an op, until one would pass the cap.
      const rects: Op[] = [0, 20, 40].map((y) => ({ t: "build.rect", sceneId, terrain: "wood", x: 0, y, w: 96, h: y === 40 ? 4 : 20 }));
      let asked: Op | null = null;
      for (const rect of rects) {
        const answer = await send(rect);
        if (answer === null) continue;
        assert.deepEqual(answer, { code: "forget", message: FORGET_ASK });
        asked = rect;
        break;
      }
      assert.ok(asked && asked !== rects[0], "the first rows fit, and a later one asks");
      const y = (asked as { y: number }).y;
      assert.equal(actor.committed.state.buildChunks[chunkKey(sceneId, 0, Math.floor(y / 16))]?.cells[`1,${y}`], "stone", "a no changes nothing");
      assert.equal(await send({ ...asked, forget: true } as Op), null);
      const now = actor.committed.state;
      assert.equal(now.buildChunks[chunkKey(sceneId, 0, Math.floor(y / 16))]?.cells[`1,${y}`], "wood");
      assert.ok(layerCharge(now, now.scenes[sceneId]!, null) <= MEMORY_CAP, "within the cap");
      // The estimate counts every cell as new, so the yes may forget nothing: the step keeps what fits either way.
      assert.ok(Object.keys(now.memory ?? {}).length > 0, "what fits is kept");
      // Small edits after it ask nothing.
      assert.equal(await send({ t: "build.paint", sceneId, terrain: "stone", cells: ["94,40"] }), null);
    });
  });

  test("only an estimate whose copy may be staged takes the complete scan: an undo's preflight reads the cheaper one (FU40PERF-1)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    const scans: boolean[] = [];
    const recorded: typeof memoryGrowth = (before, after, touched, forMapStep) => {
      scans.push(forMapStep === true);
      return memoryGrowth(before, after, touched, forMapStep);
    };
    await withRoom(
      state,
      dm,
      async (_actor, send) => {
        const scanned = async (op: Parameters<typeof send>[0]) => {
          scans.length = 0;
          assert.equal(await send(op), null);
          return [...scans];
        };
        assert.deepEqual(await scanned({ t: "build.paint", sceneId, terrain: "wood", cells: ["2,2", "3,2"] }), [true], "an applied edit shares its scan with the map step");
        assert.deepEqual(await scanned({ t: "undo" }), [false, true], "the preflight's copy is thrown away, and the restore that applies is scanned whole");
      },
      { memoryGrowth: recorded },
    );
  });

  test("a gesture of bands asks first: none of it applies before the question, a no leaves it unmade, a yes builds it whole (builder's item 10)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      // The room's first answer explores the sight the fixture shows, so another device's chat comes first.
      const first = connect(actor, dm);
      await hello(actor, first.conn, { clientId: "c0", resumeFrom: 1 });
      await actor.op(first.conn, 1, { t: "log.chat", text: "ready" });
      assert.notEqual(await answerTo(first.sent, 1), "stuck");
      const table = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      // A gesture that fits: its ask is taken and changes nothing, and its ops apply.
      const small: OpOf<"build.paint">[] = [{ t: "build.paint", sceneId, terrain: "grass", cells: ["2,2"] }, { t: "build.paint", sceneId, terrain: "grass", cells: ["3,2"] }];
      const before = actor.committed.state;
      await actor.op(table.conn, 1, { t: "build.ask", sceneId, ops: small, part: 0 }, "g0");
      const taken = await answerTo(table.sent, 1);
      assert.ok(taken !== "stuck" && taken.acks?.includes(1) && taken.changes.length === 0, JSON.stringify(taken));
      assert.equal(actor.committed.state.buildChunks, before.buildChunks, "the ask applied nothing");
      for (const [i, op] of small.entries()) await actor.op(table.conn, 2 + i, op, "g0");
      assert.notEqual(await answerTo(table.sent, 3), "stuck");
      assert.equal(actor.committed.state.buildChunks[chunkKey(sceneId, 0, 0)]?.cells["3,2"], "grass");
      // The rectangle of the earlier test as its bands: the first fits the cap alone, the whole does not.
      const bands: OpOf<"build.rect">[] = [0, 20, 40].map((y) => ({ t: "build.rect", sceneId, terrain: "wood", x: 0, y, w: 96, h: y === 40 ? 4 : 20 }));
      const cell = (y: number) => actor.committed.state.buildChunks[chunkKey(sceneId, 0, Math.floor(y / 16))]?.cells[`1,${y}`];
      // Sent as a device sends them, one after another without waiting: the ask, then its bands, all under the gesture's group.
      await actor.op(table.conn, 4, { t: "build.ask", sceneId, ops: bands, part: 0 }, "g1");
      for (const [i, band] of bands.entries()) await actor.op(table.conn, 5 + i, band, "g1");
      for (let n = 4; n <= 7; n++) {
        const answer = await answerTo(table.sent, n);
        assert.ok(answer !== "stuck");
        assert.deepEqual(answer.rejects?.find((r) => r.n === n), { n, code: "forget", message: FORGET_ASK }, `op ${n}`);
      }
      assert.deepEqual([cell(0), cell(20), cell(40)], ["stone", "stone", "stone"], "a no leaves nothing built");
      // The yes sends the bands again with it, under the same group.
      for (const [i, band] of bands.entries()) await actor.op(table.conn, 8 + i, { ...band, forget: true }, "g1");
      for (let n = 8; n <= 10; n++) {
        const answer = await answerTo(table.sent, n);
        assert.ok(answer !== "stuck" && !answer.rejects?.some((r) => r.n === n), `op ${n}`);
      }
      assert.deepEqual([cell(0), cell(20), cell(40)], ["wood", "wood", "wood"]);
      assert.ok(!(db.storedRows as { op: { t: string } }[]).some((r) => r.op.t === "build.ask"), "no ask is stored");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a gesture past one frame asks in parts that read on, the last answering, and a player's ask is refused", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      const bands: OpOf<"build.rect">[] = [0, 20, 40].map((y) => ({ t: "build.rect", sceneId, terrain: "wood", x: 0, y, w: 96, h: y === 40 ? 4 : 20 }));
      // Each part alone fits, and the parts together do not.
      await actor.op(table.conn, 1, { t: "build.ask", sceneId, ops: bands.slice(0, 1), part: 0, more: true }, "g1");
      await actor.op(table.conn, 2, { t: "build.ask", sceneId, ops: bands.slice(1), part: 1 }, "g1");
      const first = await answerTo(table.sent, 1);
      assert.ok(first !== "stuck" && first.acks?.includes(1), "a part with more to come is taken");
      const last = await answerTo(table.sent, 2);
      assert.ok(last !== "stuck");
      assert.deepEqual(last.rejects?.find((r) => r.n === 2)?.code, "forget");
      await actor.op(phone.conn, 1, { t: "build.ask", sceneId, ops: bands.slice(0, 1), part: 0 }, "p1");
      const theirs = await answerTo(phone.sent, 1);
      assert.ok(theirs !== "stuck");
      assert.equal(theirs.rejects?.find((r) => r.n === 1)?.code, "forbidden");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a wing's ask checks its join and footprint against the room as each part is read, and a refusal drops the chain (dungeon generator phase 3, 3.6)", async () => {
    const dm = member("DM", "dm");
    const initial = createInitialState({ roomName: "Wing", dm });
    const sceneId = initial.meta.playerSceneId!;
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
    const painted = applyOp(initial, { t: "build.paint", sceneId, terrain: "stone", cells: range(10, 19).flatMap((y) => range(10, 19).map((x) => `${x},${y}`)) }, { memberId: dm.id, role: "dm" }, { seq: 1, at: new Date().toISOString() });
    assert.ok(painted.ok);
    const clear: WingClear = { margin: 2, join: { grid: "squares", edges: [{ key: "10,14,w", feature: null, ground: 0 }] }, autoWalls: "all" };
    const corridor: OpOf<"build.paint"> = { t: "build.paint", sceneId, terrain: "stone", cells: range(3, 9).map((x) => `${x},14`) };
    const door: OpOf<"build.edge"> = { t: "build.edge", sceneId, edges: [{ key: "10,14,w", feature: { kind: "door", state: "closed", secret: false, discovered: false } }] };
    const db = new FakeDb({ state: painted.state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const other = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, other.conn, { clientId: "c2", resumeFrom: 1 });
      let n = 0;
      const ask = async (ops: Op[], group: string, more: Partial<OpOf<"build.ask">> = {}) => {
        n++;
        await actor.op(table.conn, n, { t: "build.ask", sceneId, ops: ops as OpOf<"build.ask">["ops"], part: 0, clear, ...more }, group);
        const answer = await answerTo(table.sent, n);
        assert.ok(answer !== "stuck");
        return answer.rejects?.find((r) => r.n === n) ?? null;
      };
      let m = 0;
      const elsewhere = async (op: Op) => {
        m++;
        await actor.op(other.conn, m, op);
        assert.notEqual(await answerTo(other.sent, m), "stuck");
      };
      assert.equal(await ask([corridor, door], "g1"), null, "clear: taken");
      // A token walks into the corridor's footprint: the wing moved.
      const goblin = uuidv7();
      await elsewhere({ t: "token.create", token: { id: goblin, sceneId, kind: "monster", name: "Goblin", size: "medium", x: 5, y: 14, actor: { inline } } });
      assert.deepEqual(await ask([corridor, door], "g2"), { n, code: "invalid", message: WING_MOVED });
      await elsewhere({ t: "token.move", tokenId: goblin, x: 30, y: 25 });
      assert.equal(await ask([corridor, door], "g3"), null, "the token walked off");
      // The join's wall drawn over: the join changed.
      await elsewhere({ t: "build.edge", sceneId, edges: [{ key: "10,14,w", feature: { kind: "wall" } }] });
      assert.deepEqual(await ask([corridor, door], "g4"), { n, code: "invalid", message: JOIN_CHANGED });
      await elsewhere({ t: "build.edge", sceneId, edges: [{ key: "10,14,w", feature: null }] });
      // An op lands between two parts, only in part 0's footprint: the last part checks the union and refuses.
      assert.equal(await ask([corridor], "g5", { more: true }), null, "part 0 taken");
      await elsewhere({ t: "token.move", tokenId: goblin, x: 4, y: 14 });
      n++;
      await actor.op(table.conn, n, { t: "build.ask", sceneId, ops: [door], part: 1, clear }, "g5");
      const last = await answerTo(table.sent, n);
      assert.ok(last !== "stuck");
      assert.deepEqual(last.rejects?.find((r) => r.n === n), { n, code: "invalid", message: WING_MOVED }, "the union catches part 0's cells");
      // A refused part drops the chain: a part after it finds none.
      n++;
      await actor.op(table.conn, n, { t: "build.ask", sceneId, ops: [door], part: 2, clear }, "g5");
      const after = await answerTo(table.sent, n);
      assert.ok(after !== "stuck");
      assert.deepEqual(after.rejects?.find((r) => r.n === n), { n, code: "invalid", message: ASK_LOST });
      assert.ok(!(db.storedRows as { op: { t: string } }[]).some((r) => r.op.t === "build.ask"), "no ask is stored");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("the rest of a stroke after its first op asked about goes unmade with it, though it would fit alone", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      const band = (y: number, h: number): OpOf<"build.rect"> => ({ t: "build.rect", sceneId, terrain: "wood", x: 0, y, w: 96, h });
      const dab: OpOf<"build.paint"> = { t: "build.paint", sceneId, terrain: "wood", cells: ["1,41"] };
      const sent = [band(0, 20), band(20, 20), band(40, 4), dab];
      for (const [i, op] of sent.entries()) await actor.op(table.conn, 1 + i, op, "s1");
      const answers = await Promise.all(sent.map((_, i) => answerTo(table.sent, 1 + i)));
      const codes = answers.map((a, i) => (a === "stuck" ? "stuck" : (a.rejects?.find((r) => r.n === i + 1)?.code ?? "taken")));
      assert.deepEqual(codes, ["taken", "taken", "forget", "forget"]);
      // The same dab alone, in a gesture of its own, fits.
      await actor.op(table.conn, 5, dab, "s2");
      const alone = await answerTo(table.sent, 5);
      assert.ok(alone !== "stuck" && alone.acks?.includes(5), JSON.stringify(alone));
      assert.equal(actor.committed.state.buildChunks[chunkKey(sceneId, 0, 2)]?.cells["1,41"], "wood");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  /** A DM's device on a socket of its own, under a session that outlives the room's restart. */
  function dmDevice(actor: RoomActor, dm: Member, sessionId = uuidv7(), now?: () => number): { conn: Connection; sent: ServerMessage[]; sessionId: string } {
    const sent: ServerMessage[] = [];
    const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => sent.push(JSON.parse(text) as ServerMessage), close: () => undefined, terminate: () => undefined };
    const conn = new Connection(socket as never, { sessionId, roomId: ROOM, memberId: dm.id, role: "dm" }, "203.0.113.9", { now });
    actor.attach(conn);
    delivered.set(conn, sent);
    return { conn, sent, sessionId };
  }

  /** A pool over the fake database whose COMMIT waits from `hold` until `open`, as a slow database's would. `waiting` says one does. */
  function commitGate(db: FakeDb): { pool: Pool; hold: () => void; open: () => void; waiting: () => boolean } {
    let gate: Promise<void> | null = null;
    let waits = false;
    let release: () => void = () => undefined;
    const inner = db.pool();
    const held =
      (query: (sql: string, params?: unknown[]) => Promise<unknown>) =>
      (sql: string, params?: unknown[]): Promise<unknown> =>
        sql.trim() === "commit" && gate ? ((waits = true), gate.then(() => query(sql, params))) : query(sql, params);
    const pool = {
      query: held((sql, params) => inner.query(sql, params as never[])),
      connect: async () => {
        const client = await inner.connect();
        return { query: held((sql, params) => client.query(sql, params as never[])), release: () => client.release() };
      },
    } as unknown as Pool;
    return {
      pool,
      waiting: () => waits,
      hold: () => {
        gate = new Promise((resolve) => (release = resolve));
      },
      open: () => {
        gate = null;
        release();
      },
    };
  }

  /** What became of op `n`: taken, or its refusal's code and words. */
  async function outcome(sent: ServerMessage[], n: number): Promise<string> {
    const answer = await answerTo(sent, n);
    if (answer === "stuck") return "stuck";
    const refused = answer.rejects?.find((r) => r.n === n);
    return refused ? `${refused.code}: ${refused.message}` : "taken";
  }

  test("a later part of an ask that finds no earlier part is refused as lost, never read as a first: after a restart, after a refusal of the client's, and out of turn (MD4-ASTRA-5)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const bands: OpOf<"build.rect">[] = [0, 20, 40].map((y) => ({ t: "build.rect", sceneId, terrain: "wood", x: 0, y, w: 96, h: y === 40 ? 4 : 20 }));
    const ask = (part: number, ops: OpOf<"build.rect">[], more = false): Op => ({ t: "build.ask", sceneId, ops, part, ...(more ? { more: true as const } : {}) });
    const lost = `invalid: ${ASK_LOST}`;
    const first = await RoomActor.load(deps(db));
    assert.ok(first);
    const a = dmDevice(first, dm);
    await hello(first, a.conn, { clientId: "c1", resumeFrom: 1 });
    await first.op(a.conn, 1, ask(0, bands.slice(0, 1), true), "g1");
    assert.equal(await outcome(a.sent, 1), "taken");
    // The room restarts: its chains lived only in memory. It replays what the first room stored, the explore of the sight
    // the fixture shows that the first answer ran.
    await first.shutdown({ code: 1012, snapshot: false });
    db.opRows.push(...db.storedRows);
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const b = dmDevice(actor, dm, a.sessionId);
      // The fake database keeps no watermarks, so the device's numbers start again on the new room.
      await hello(actor, b.conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(b.conn, 1, ask(1, bands.slice(1)), "g1");
      assert.equal(await outcome(b.sent, 1), lost, "the rest of the gesture after a restart");
      // Asked again from the start under a group of its own, the parts read on and the last answers for the whole.
      await actor.op(b.conn, 2, ask(0, bands.slice(0, 1), true), "g2");
      await actor.op(b.conn, 3, ask(1, bands.slice(1)), "g2");
      assert.deepEqual([await outcome(b.sent, 2), await outcome(b.sent, 3)], ["taken", `forget: ${FORGET_ASK}`]);
      // A refusal of any of the client's ops ends its chain.
      await actor.op(b.conn, 4, ask(0, bands.slice(0, 1), true), "g3");
      await actor.op(b.conn, 5, { t: "build.paint", sceneId: uuidv7(), terrain: "wood", cells: ["1,1"] }, "g3");
      await actor.op(b.conn, 6, ask(1, bands.slice(1)), "g3");
      assert.deepEqual([await outcome(b.sent, 4), (await outcome(b.sent, 5)) !== "taken", await outcome(b.sent, 6)], ["taken", true, lost]);
      // A part out of turn.
      await actor.op(b.conn, 7, ask(0, bands.slice(0, 1), true), "g4");
      await actor.op(b.conn, 8, ask(2, bands.slice(1)), "g4");
      assert.equal(await outcome(b.sent, 8), lost);
      assert.equal(actor.committed.state.buildChunks[chunkKey(sceneId, 0, 0)]?.cells["1,1"], "stone", "no ask built anything");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("no gesture's asks outlive it: two devices gone mid-gesture leave nothing, nor does another group's op or a chain left waiting (MD4-ASTRA-6, MD4-LK-6)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    let now = Date.now();
    const base = deps(db);
    const actor = await RoomActor.load({ ...base, options: { ...base.options, now: () => now } });
    assert.ok(actor);
    try {
      const bands: OpOf<"build.rect">[] = [0, 20, 40].map((y) => ({ t: "build.rect", sceneId, terrain: "wood", x: 0, y, w: 96, h: y === 40 ? 4 : 20 }));
      const ask = (part: number, ops: OpOf<"build.rect">[], more = false): Op => ({ t: "build.ask", sceneId, ops, part, ...(more ? { more: true as const } : {}) });
      const a = dmDevice(actor, dm);
      const b = dmDevice(actor, dm);
      await hello(actor, a.conn, { clientId: "a", resumeFrom: 1 });
      await hello(actor, b.conn, { clientId: "b", resumeFrom: 1 });
      const e = dmDevice(actor, dm);
      await hello(actor, e.conn, { clientId: "e", resumeFrom: 1 });
      // Two devices' gestures left mid-way, and a third device's gesture refused.
      await actor.op(a.conn, 1, ask(0, bands.slice(0, 1), true), "g1");
      await actor.op(b.conn, 1, ask(0, bands.slice(0, 1), true), "g2");
      await actor.op(e.conn, 1, ask(0, bands.slice(0, 2), true), "g3");
      await actor.op(e.conn, 2, ask(1, bands.slice(2)), "g3");
      assert.deepEqual([await outcome(a.sent, 1), await outcome(b.sent, 1), await outcome(e.sent, 2)], ["taken", "taken", `forget: ${FORGET_ASK}`]);
      assert.deepEqual(actor.askState, { asking: 2, refused: 1, reading: false });
      for (const gone of [a, b, e]) actor.detach(gone.conn);
      assert.deepEqual(actor.askState, { asking: 0, refused: 0, reading: false }, "nothing left of any");
      // A part read from a turn of its own, whose socket goes while it waits there, keeps no chain either.
      const f = dmDevice(actor, dm);
      await hello(actor, f.conn, { clientId: "f", resumeFrom: 1 });
      await actor.op(f.conn, 1, ask(0, bands.slice(0, 1), true), "g7");
      assert.equal(actor.askState.reading, true, "the arrival's turn reads none of it");
      actor.detach(f.conn);
      for (let i = 0; i < 200 && actor.askState.reading; i++) await new Promise((r) => setTimeout(r, 5));
      assert.equal(actor.askState.asking, 0, "a gone socket's part");
      // Nor does a last part past the cap whose socket goes while it waits to be read (MD4-ASTRA-12).
      const g = dmDevice(actor, dm);
      await hello(actor, g.conn, { clientId: "g", resumeFrom: 1 });
      await actor.op(g.conn, 1, ask(0, bands), "g8");
      assert.equal(actor.askState.reading, true);
      actor.detach(g.conn);
      for (let i = 0; i < 200 && actor.askState.reading; i++) await new Promise((r) => setTimeout(r, 5));
      assert.deepEqual(actor.askState, { asking: 0, refused: 0, reading: false }, "a gone socket's refused gesture");
      // The next op of another group ends a chain, and so does ASK_CHAIN_MS without its next part.
      const c = dmDevice(actor, dm);
      await hello(actor, c.conn, { clientId: "c", resumeFrom: 1 });
      await actor.op(c.conn, 1, ask(0, bands.slice(0, 1), true), "g4");
      await outcome(c.sent, 1);
      assert.equal(actor.askState.asking, 1);
      await actor.op(c.conn, 2, { t: "build.paint", sceneId, terrain: "grass", cells: ["2,2"] }, "g5");
      await outcome(c.sent, 2);
      assert.equal(actor.askState.asking, 0, "another group's op");
      await actor.op(c.conn, 3, ask(0, bands.slice(0, 1), true), "g6");
      await outcome(c.sent, 3);
      now += ASK_CHAIN_MS + 1;
      const d = dmDevice(actor, dm);
      await hello(actor, d.conn, { clientId: "d", resumeFrom: 1 });
      await actor.op(d.conn, 1, { t: "build.paint", sceneId, terrain: "grass", cells: ["3,2"] });
      await outcome(d.sent, 1);
      assert.equal(actor.askState.asking, 0, "a chain left waiting, ended by anyone's next op");
      await actor.op(c.conn, 4, ask(1, bands.slice(1)), "g6");
      assert.equal(await outcome(c.sent, 4), `invalid: ${ASK_LOST}`);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("an ask whose reading meets an earlier batch's COMMIT in flight is answered once that commit ends, with no op after it (MD4-ASTRA-10)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, pcId } = discovery(dm, player);
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, bounds: { w: 200, h: 200 } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const { pool, hold, open, waiting } = commitGate(db);
    const actor = await RoomActor.load({ ...deps(db), pool });
    assert.ok(actor);
    try {
      const table = dmDevice(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      hold();
      // Ayla's step, which changes what the party sees, whose batch commits a millisecond on and waits at its COMMIT, then an ask read in turns meanwhile.
      await actor.op(table.conn, 1, { t: "token.move", tokenId: pcId, x: 89, y: 50 }, "g1");
      for (let i = 0; i < 400 && !waiting(); i++) await new Promise((r) => setTimeout(r, 5));
      assert.equal(waiting(), true, "the step's batch waits at its COMMIT");
      const bands: OpOf<"build.rect">[] = Array.from({ length: 16 }, (_, k) => ({ t: "build.rect", sceneId, terrain: "wood", x: 0, y: 60 + k * 8, w: 200, h: 8 }));
      await actor.op(table.conn, 2, { t: "build.ask", sceneId, ops: bands, part: 0 }, "g2");
      for (let i = 0; i < 100 && actor.askState.reading; i++) await new Promise((r) => setTimeout(r, 10));
      open();
      assert.equal(await outcome(table.sent, 1), "taken");
      assert.equal(await outcome(table.sent, 2), "taken", "the ask's answer went with no op after it");
      // Its batch began where the step's ends, so its answer carries nothing the step's already did, such as the sight it changed.
      const asked = await answerTo(table.sent, 2);
      const stepped = await answerTo(table.sent, 1);
      assert.ok(asked !== "stuck" && stepped !== "stuck" && asked !== stepped);
      assert.ok(stepped.changes.length > 0);
      assert.deepEqual(asked.changes, [], "the ask's answer sent the step's changes again");
    } finally {
      open();
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a batch an ask begins while the batch before it commits starts where that one ends, so the players remember the floor that one made (MD4-ENSURE-TEST)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, pcId } = discovery(dm, player);
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, bounds: { w: 200, h: 200 } };
    // Ayla on the stone floor, the cell beside her in her sight.
    state.tokens[pcId] = { ...state.tokens[pcId]!, x: 10, y: 10 };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const { pool, hold, open } = commitGate(db);
    const actor = await RoomActor.load({ ...deps(db), pool });
    assert.ok(actor);
    try {
      const table = dmDevice(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      const remembered = () => actor.committed.state.memory?.[chunkKey(sceneId, 0, 0)]?.cells?.["11,10"] ?? null;
      hold();
      // The seen cell painted wood: its batch commits a millisecond on and waits at its COMMIT, while an ask reads and then begins the next batch.
      await actor.op(table.conn, 1, { t: "build.paint", sceneId, terrain: "wood", cells: ["11,10"] }, "g1");
      const bands: OpOf<"build.rect">[] = Array.from({ length: 16 }, (_, k) => ({ t: "build.rect", sceneId, terrain: "dirt", x: 0, y: 60 + k * 8, w: 200, h: 8 }));
      await actor.op(table.conn, 2, { t: "build.ask", sceneId, ops: bands, part: 0 }, "g2");
      for (let i = 0; i < 100 && actor.askState.reading; i++) await new Promise((r) => setTimeout(r, 10));
      assert.equal(actor.askState.reading, false);
      // Ayla walks off out of sight of the cell, and the cell is painted grass: both wait for the COMMIT, then join the ask's batch.
      await actor.op(table.conn, 3, { t: "token.move", tokenId: pcId, x: 40, y: 10 }, "g3");
      await actor.op(table.conn, 4, { t: "build.paint", sceneId, terrain: "grass", cells: ["11,10"] }, "g4");
      open();
      for (const n of [1, 2, 3, 4]) assert.equal(await outcome(table.sent, n), "taken", `op ${n}`);
      assert.equal(actor.committed.state.buildChunks[chunkKey(sceneId, 0, 0)]?.cells["11,10"], "grass");
      assert.equal(remembered(), "wood", "the players remember the wood they last saw");
    } finally {
      open();
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("an ask reads in turns that let the event loop go, its sender's later ops wait behind it, and it costs an op of rate for each op it reads (MD4-ASTRA-7)", async (t) => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, bounds: { w: 200, h: 200 } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      // FU39-C, FU34-OPUS-4: only the rate clock stops. The event loop still yields normally.
      const table = dmDevice(actor, dm, undefined, () => 0);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      // Held stone ground keeps every band's detailed comparisons active. Narrow bands
      // keep their combined memory growth below the cap, so the ask reads all 16.
      const bands: OpOf<"build.rect">[] = Array.from({ length: 16 }, (_, k) => ({ t: "build.rect", sceneId, terrain: "wood", x: 0, y: k, w: 96, h: 1 }));
      // The loop's clock moves 3 ms each time it is read, so a turn of the read takes three bands on any machine, fast or
      // loaded (GP3-FLAKE-ACTOR), and the ask is read in six turns.
      let loop = 0;
      t.mock.method(performance, "now", () => (loop += 3));
      // Counts the event loop's turns while the ask is read: a read that never let go would leave none.
      let turnsWhileReading = 0;
      let done = false;
      const tick = () => {
        if (actor.askState.reading) turnsWhileReading++;
        if (!done) setImmediate(tick);
      };
      setImmediate(tick);
      await actor.op(table.conn, 1, { t: "build.ask", sceneId, ops: bands, part: 0 }, "g1");
      assert.equal(actor.askState.reading, true, "still reading after its first turn");
      await actor.op(table.conn, 2, { t: "build.paint", sceneId, terrain: "grass", cells: ["2,2"] }, "g2");
      const asked = await answerTo(table.sent, 1);
      const painted = await answerTo(table.sent, 2);
      done = true;
      assert.ok(asked !== "stuck" && painted !== "stuck");
      assert.ok(asked.acks?.includes(1), "the bands fit");
      assert.ok(table.sent.indexOf(asked) <= table.sent.indexOf(painted) && (asked !== painted || asked.acks!.indexOf(1) < asked.acks!.indexOf(2)), "the paint was answered after the ask");
      assert.ok(turnsWhileReading >= 2, `the loop got ${turnsWhileReading} turns while the ask was read`);
      // A socket that spent most of its burst is told busy for an ask of 16, though one op would go.
      // The 60-op burst paid 16 for the ask and one for the paint, with no refill.
      assert.ok(table.conn.opRate.wouldAllow(43) && !table.conn.opRate.wouldAllow(44));
      for (let i = 0; i < 33; i++) assert.ok(table.conn.opRate.allow());
      assert.ok(table.conn.opRate.wouldAllow(1) && !table.conn.opRate.wouldAllow(16));
      const from = table.sent.length;
      await actor.op(table.conn, 3, { t: "build.ask", sceneId, ops: bands, part: 0 }, "g3");
      assert.deepEqual(await retryTo(table.sent, 3), { t: "retry", n: 3, code: "busy" });
      const after = table.sent.slice(from);
      assert.deepEqual(after.filter((m) => m.t === "retry"), [{ t: "retry", n: 3, code: "busy" }]);
      assert.ok(!after.some((m) => m.t === "ev" && m.acks?.includes(3)), "the ask is not acked");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("the DM's Undo asks before its step is popped, a yes names the undo it answers, and a stale yes is refused", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    await withRoom(state, dm, async (actor, send) => {
      // Two bands of the ground fit the cap, and the second's undo, counted as if every cell it restores were new, would not.
      const band = (y: number): Op => ({ t: "build.rect", sceneId, terrain: "wood", x: 0, y, w: 96, h: 20 });
      assert.equal(await send(band(0)), null);
      assert.equal(await send(band(20)), null);
      const cell = () => actor.committed.state.buildChunks[chunkKey(sceneId, 0, 1)]?.cells["1,30"];
      assert.equal(cell(), "wood");
      assert.deepEqual(await send({ t: "undo" }), { code: "forget", message: FORGET_ASK });
      assert.equal(cell(), "wood", "the step stays until yes");
      // The undo just refused was the client's op 3.
      assert.equal(await send({ t: "undo", forget: 3 }), null);
      assert.equal(cell(), "stone");
      // Another step on top makes an earlier yes stale.
      assert.equal(await send(band(20)), null);
      assert.deepEqual(await send({ t: "undo" }), { code: "forget", message: FORGET_ASK });
      assert.equal(await send({ t: "build.paint", sceneId, terrain: "grass", cells: ["2,2"] }), null);
      assert.deepEqual(await send({ t: "undo", forget: 6 }), { code: "invalid", message: "Play history changed. Check the next change." });
      assert.equal(cell(), "wood");
    });
  });

  test("a layer above its scene's fixed share forgets whole tiles at the room's first batch on this format, and the share holds however full the room grows (6.4)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, goblinId } = discovery(dm, player);
    state.playedScenes = { [sceneId]: { sceneId, rev: 0 } };
    state.memory = {};
    for (let cx = 0; cx < 4; cx++) {
      const cells: Record<string, "wood"> = {};
      for (let k = 0; k < 120; k++) cells[`${cx * 16 + (k % 16)},${Math.floor(k / 16)}`] = "wood";
      state.memory[chunkKey(sceneId, cx, 0)] = { sceneId, cx, cy: 0, rev: 0, cells };
    }
    const held = layerCharge(state, state.scenes[sceneId]!, null);
    // The scene's share, fixed below what the party remembers, as an update can leave it.
    const share = Math.floor(held / 2);
    state.memoryShared = { [sceneId]: { sceneId, rev: 0, share } };
    const stateLimit = measuredStateBytes(state) + exploredReserve(state) + held + 2_000;
    await withRoom(
      state,
      dm,
      async (actor, send) => {
        // The Goblin, which no player sees, has a new id from the room's first load on this build (reid.ts).
        const goblin = Object.keys(actor.committed.state.tokens).filter((id) => state.tokens[id] === undefined);
        assert.equal(goblin.length, 1, `the Goblin alone is renamed, from ${goblinId}`);
        const goblinNow = goblin[0]!;
        assert.equal(await send({ t: "token.update", tokenId: goblinNow, patch: { notes: "n".repeat(Math.floor(held / 2)) } }), null);
        const now = actor.committed.state;
        const charge = layerCharge(now, now.scenes[sceneId]!, null);
        assert.ok(charge <= share, `${charge} within ${share}`);
        // Ayla's sight adds tiles at her corner, so the forgotten ground is read tile by tile, its memory gone with it.
        const forgotten = [0, 1, 2, 3].filter((tx) => !now.exploredTiles[`${sceneId}:${tx},0`]);
        assert.ok(forgotten.length > 0, "a whole tile was forgotten");
        for (const tx of forgotten) assert.equal(now.memory?.[chunkKey(sceneId, tx, 0)], undefined, `tile ${tx},0 took its memory with it`);
        // A growing edit moves no share.
        assert.equal(await send({ t: "token.update", tokenId: goblinNow, patch: { notes: "m".repeat(4_000) } }), null);
        assert.equal(actor.committed.state.memoryShared?.[sceneId]?.share, share);
      },
      { sizeLimits: { stateLimit: stateLimit + held } },
      PLAYER_LIMITS_SNAPSHOT_VERSION - 1,
    );
  });

  test("a map step the schema or the reducer refuses fails closed for its own scene, and another scene's step stands (MD3-LK-2)", async () => {
    for (const corrupt of ["reducer", "schema"] as const) {
      const dm = member("DM", "dm");
      const player = member("Ayla", "player");
      const { state, sceneId } = discovery(dm, player);
      const other = Object.keys(state.scenes).find((id) => id !== sceneId)!;
      // The other scene played, explored and built, out of everyone's sight.
      state.playedScenes = { ...state.playedScenes, [other]: { sceneId: other, rev: 0 } };
      state.exploredTiles[`${other}:0,0`] = { sceneId: other, tx: 0, ty: 0, rev: 0, bits: encodeTile(fullTileBits()) };
      state.buildChunks[chunkKey(other, 0, 0)] = { sceneId: other, cx: 0, cy: 0, rev: 0, cells: { "3,3": "stone" }, edges: {} };
      // The players' scene's step made into one the reducer refuses (a cell outside its chunk) or the schema does (a position past the widest).
      const broken = (op: OpOf<"sys.remember">): OpOf<"sys.remember"> =>
        op.sceneId !== sceneId ? op : { ...op, layers: [{ chunks: [corrupt === "reducer" ? { cx: 0, cy: 0, set: { cells: { "40,40": "stone" } } } : { cx: 99, cy: 0, set: {} }] }] };
      const db = new FakeDb({ state, dmGrants: [dm.id] });
      const base = deps(db);
      const actor = await RoomActor.load({ ...base, options: { ...base.options, batchMs: 200, mapStep: (input) => mapStepOps(input).map(broken) } });
      assert.ok(actor);
      try {
        const table = connect(actor, dm);
        await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
        void actor.op(table.conn, 1, { t: "build.paint", sceneId, terrain: "wood", cells: ["10,10"] });
        await actor.op(table.conn, 2, { t: "build.paint", sceneId: other, terrain: "wood", cells: ["3,3"] });
        const ev = await answerTo(table.sent, 2);
        assert.ok(ev !== "stuck" && ev.acks?.includes(1) && ev.acks.includes(2), `${corrupt}: one batch`);
        const now = actor.committed.state;
        assert.equal(now.exploredTiles[`${sceneId}:0,0`], undefined, `${corrupt}: the scene's layer forgot what it does not see`);
        assert.ok(Object.keys(now.exploredTiles).some((k) => k.startsWith(`${sceneId}:`)), `${corrupt}: and kept Ayla's sight`);
        const shown = projectState(now, { memberId: player.id, role: "player" }, { sceneId }).buildChunks;
        assert.ok(!JSON.stringify(shown).includes('"10,10":"wood"'), `${corrupt}: the edit out of sight shows to no one`);
        assert.equal(now.memory?.[chunkKey(other, 0, 0)]?.cells?.["3,3"], "stone", `${corrupt}: the other scene's step stands`);
      } finally {
        db.freeze();
        void actor.shutdown({ code: 1012, snapshot: false });
      }
    }
  });

  test("a batch whose map step fails past the step's own catch still commits, and fails closed for the scenes it wrote on", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const base = deps(db);
    let failing = true;
    // A result the step cannot read: it fails where the step's own catch does not reach.
    const mapStep: typeof mapStepOps = (input) => {
      if (!failing) return mapStepOps(input);
      failing = false;
      return null as unknown as ReturnType<typeof mapStepOps>;
    };
    const actor = await RoomActor.load({ ...base, options: { ...base.options, mapStep } });
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(table.conn, 1, { t: "build.paint", sceneId, terrain: "wood", cells: ["10,10"] });
      const ev = await answerTo(table.sent, 1);
      assert.ok(ev !== "stuck" && ev.acks?.includes(1), "the batch commits");
      assert.equal(failing, false, "the step failed");
      const now = actor.committed.state;
      assert.equal(now.exploredTiles[`${sceneId}:0,0`], undefined, "the scene's layer forgot what it does not see");
      const shown = projectState(now, { memberId: player.id, role: "player" }, { sceneId }).buildChunks;
      assert.ok(!JSON.stringify(shown).includes('"10,10":"wood"'), "the edit out of sight shows to no one");
      await actor.op(table.conn, 2, { t: "log.chat", text: "later" });
      assert.notEqual(await answerTo(table.sent, 2), "stuck", "the room goes on");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a command that throws logs its room, member, kind, message and stack, each capped, and never the op or the error", async () => {
    const dm = member("DM", "dm");
    const db = new FakeDb({ state: createInitialState({ roomName: "Fault line", dm }), dmGrants: [dm.id] });
    const base = deps(db);
    const tag = uuidv7();
    const errors: { fields: Record<string, unknown>; what: string }[] = [];
    const log = { ...quiet, error: (fields: Record<string, unknown>, what: string) => errors.push({ fields, what }) };
    // Fields a thrower attached, which a logged error object would carry along.
    const draw = () => {
      throw Object.assign(new Error("x".repeat(3_000)), { op: { tag }, detail: tag });
    };
    const actor = await RoomActor.load({ ...base, log: log as unknown as ActorDeps["log"], options: { ...base.options, draw } });
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(table.conn, 1, { t: "dice.roll", tag, to: "all", rolls: [{ formula: "1d20" }] });
      // Thrown before the op was staged, so it is refused and the socket stays (THROW-REFUSE).
      assert.equal(table.conn.closed, false, "the sender's socket stays open");
      const answer = await answerTo(table.sent, 1);
      assert.ok(answer !== "stuck" && answer.rejects?.[0]?.code === "invalid", "the op is refused");
      assert.equal(errors.length, 1);
      const [line] = errors;
      assert.equal(line!.what, "room command failed");
      assert.deepEqual(Object.keys(line!.fields).sort(), ["kind", "memberId", "message", "roomId", "stack"]);
      assert.equal(line!.fields.roomId, ROOM);
      assert.equal(line!.fields.memberId, dm.id);
      assert.equal(line!.fields.kind, "dice.roll");
      assert.equal(line!.fields.message, "x".repeat(300));
      assert.equal((line!.fields.stack as string).length, 2_000);
      assert.ok((line!.fields.stack as string).startsWith("Error: xxx"));
      assert.ok(!JSON.stringify(line!.fields).includes(tag), "nothing of the op or the error's own fields is logged");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("the third fault refusal in a minute reaches its socket before the socket closes, though the batch commits before the device reconnects", async () => {
    const dm = member("DM", "dm");
    const db = new FakeDb({ state: createInitialState({ roomName: "Third fault", dm }), dmGrants: [dm.id] });
    const base = deps(db);
    const errors: string[] = [];
    const log = { ...quiet, error: (_fields: unknown, what: string) => errors.push(what) };
    const draw = () => {
      throw new Error("scripted draw fault");
    };
    const actor = await RoomActor.load({ ...base, log: log as unknown as ActorDeps["log"], options: { ...base.options, draw } });
    assert.ok(actor);
    const sessionId = uuidv7();
    /** A socket of the one device, which notes how much it was sent when it was closed. */
    const open = () => {
      const sent: ServerMessage[] = [];
      const at = { close: -1 };
      const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send: (text: string) => sent.push(JSON.parse(text) as ServerMessage), close: () => (at.close = sent.length), terminate: () => undefined };
      const conn = new Connection(socket as never, { sessionId, roomId: ROOM, memberId: dm.id, role: "dm" }, "203.0.113.9");
      actor.attach(conn);
      return { conn, sent, at };
    };
    const roll = () => ({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d20" }] });
    const words = (ev: Awaited<ReturnType<typeof answerTo>>, n: number) => (ev === "stuck" ? "stuck" : ev.rejects?.find((r) => r.n === n)?.message);
    const FAULT_WORDS = "That change could not be made: something went wrong on the server.";
    try {
      const first = open();
      await hello(actor, first.conn, { clientId: "c1", resumeFrom: 1 });
      for (const n of [1, 2]) {
        await actor.op(first.conn, n, roll());
        assert.equal(words(await answerTo(first.sent, n), n), FAULT_WORDS, `fault ${n} is refused with the server's words`);
        assert.equal(first.conn.closed, false, `fault ${n} keeps the socket`);
      }
      await actor.op(first.conn, 3, roll());
      // Sent before the refusal's batch commits: a socket the server is closing reads nothing more, as one closed at once would.
      await actor.op(first.conn, 4, { t: "log.chat", text: "sent while closing" });
      const third = await answerTo(first.sent, 3);
      assert.equal(words(third, 3), FAULT_WORDS, "the third fault's refusal reaches its own socket");
      assert.equal(first.conn.closedWith, 1011, "and the socket closes after it");
      assert.ok(third !== "stuck" && first.sent.indexOf(third) < first.at.close, "the refusal came before the close");
      // Read, it would have been answered with the third, in the same batch.
      const answers4 = first.sent.filter((m) => m.t === "ev" && ((m.acks ?? []).includes(4) || (m.rejects ?? []).some((r) => r.n === 4)));
      assert.deepEqual(answers4, [], "the op sent while closing is not answered there");
      assert.equal(errors.length, 3, "nor read, so it logs no fault");
      assert.ok(!JSON.stringify(actor.committed.state).includes("sent while closing"), "nor applied");
      // The batch committed before the device came back, so its next socket starts after the refusal.
      const back = open();
      await hello(actor, back.conn, { clientId: "c1", resumeFrom: 4 });
      await actor.op(back.conn, 4, { t: "log.chat", text: "sent while closing" });
      const resent = await answerTo(back.sent, 4);
      assert.ok(resent !== "stuck" && resent.acks?.includes(4), "the resend is taken");
      assert.equal(JSON.stringify(actor.committed.state).split("sent while closing").length - 1, 1, "and applied once");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  /**
   * A room whose draw always throws, so every roll is refused for a fault, and sockets of one session the test opens as it
   * likes. Each socket notes how much it was sent when it was closed, and may throw on sending one kind of message.
   */
  async function faultRoom(budget?: SnapshotBudget) {
    const dm = member("DM", "dm");
    const db = new FakeDb({ state: createInitialState({ roomName: "Faults", dm }), dmGrants: [dm.id] });
    const base = deps(db);
    const draw = () => {
      throw new Error("scripted draw fault");
    };
    const actor = await RoomActor.load({ ...base, ...(budget ? { budget } : {}), options: { ...base.options, draw } });
    assert.ok(actor);
    const sessionId = uuidv7();
    const open = (opts: { session?: string; failing?: ServerMessage["t"] } = {}) => {
      const sent: ServerMessage[] = [];
      const at = { close: -1 };
      const send = (text: string) => {
        const msg = JSON.parse(text) as ServerMessage;
        if (msg.t === opts.failing) throw new Error("scripted send fault");
        sent.push(msg);
      };
      const socket = { readyState: 1, OPEN: 1, CONNECTING: 0, send, close: () => (at.close = sent.length), terminate: () => undefined };
      const conn = new Connection(socket as never, { sessionId: opts.session ?? sessionId, roomId: ROOM, memberId: dm.id, role: "dm" }, "203.0.113.9");
      actor.attach(conn);
      return { conn, sent, at };
    };
    const roll = () => ({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d20" }] });
    return { db, actor, open, roll };
  }

  const FAULT_WORDS = "That change could not be made: something went wrong on the server.";

  /** The words of op `n`'s refusal in a `refusals` message, which a device keeps for its next snapshot, and where it came. */
  function keptRefusal(sent: ServerMessage[], n: number): { message: string | undefined; at: number } {
    const at = sent.findIndex((m) => m.t === "refusals" && m.rejects.some((r) => r.n === n));
    const message = at < 0 ? undefined : (sent[at] as Extract<ServerMessage, { t: "refusals" }>).rejects.find((r) => r.n === n)?.message;
    return { message, at };
  }

  async function until(done: () => boolean, what: string): Promise<void> {
    for (let i = 0; i < 400 && !done(); i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(done(), what);
  }

  test("the third fault refusal reaches a socket a scene resync left without its snapshot before the fault ran (RULES-ASTRA-03)", async () => {
    const { db, actor, open, roll } = await faultRoom();
    try {
      const first = open();
      await hello(actor, first.conn, { clientId: "c1", resumeFrom: 1 });
      for (const n of [1, 2]) {
        await actor.op(first.conn, n, roll());
        const ev = await answerTo(first.sent, n);
        assert.ok(ev !== "stuck" && ev.rejects?.[0]?.message === FAULT_WORDS, `fault ${n} is refused on the socket`);
      }
      // The queue waits behind a commit whose answer is lost and whose read-back keeps failing.
      let holding = true;
      db.hooks.commit = () => {
        if (holding) throw new Error("Connection terminated unexpectedly");
      };
      db.hooks.verify = () => {
        if (holding) throw new Error("connect ECONNREFUSED 127.0.0.1:5432");
      };
      const other = open({ session: uuidv7() });
      await hello(actor, other.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(other.conn, 1, { t: "log.chat", text: "holds the queue" });
      await until(() => actor.retrying, "the commit retries");
      // The device sent its third while it held its snapshot, and a scene resync takes that snapshot before the op is read.
      await actor.op(first.conn, 3, roll());
      actor.scene(first.conn);
      assert.equal(first.conn.held, null, "the resync took the snapshot");
      await hello(actor, first.conn, { clientId: "c1", resumeFrom: 4 });
      holding = false;
      await until(() => first.conn.closed, "the socket closes");
      const kept = keptRefusal(first.sent, 3);
      assert.equal(kept.message, FAULT_WORDS, "the third fault's refusal reaches the socket, kept for the device's next snapshot");
      assert.ok(kept.at >= 0 && kept.at < first.at.close, "ahead of the close");
      assert.equal(first.conn.closedWith, 1011);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("the third fault refusal reaches a socket still waiting on a delayed snapshot, and a refusal that fails to send still lets it close", async () => {
    for (const failing of [false, true]) {
      // One snapshot a minute per session, so the device's second socket waits on its snapshot.
      const { db, actor, open, roll } = await faultRoom(new SnapshotBudget({ sessionCount: 1 }));
      try {
        const first = open();
        await hello(actor, first.conn, { clientId: "c1", resumeFrom: 1 });
        for (const n of [1, 2]) {
          await actor.op(first.conn, n, roll());
          assert.notEqual(await answerTo(first.sent, n), "stuck", `fault ${n} is answered`);
        }
        const back = open(failing ? { failing: "refusals" } : {});
        await hello(actor, back.conn, { clientId: "c1", resumeFrom: 3 });
        assert.ok(back.sent.some((m) => m.t === "wait") && back.conn.held === null, "its snapshot is delayed");
        // A crafted client need not wait for its snapshot to send.
        await actor.op(back.conn, 3, roll());
        await until(() => back.conn.closed, "the socket closes");
        assert.equal(back.conn.closedWith, 1011, failing ? "a failed send still closes it" : "it closes");
        if (!failing) {
          const kept = keptRefusal(back.sent, 3);
          assert.equal(kept.message, FAULT_WORDS, "the third fault's refusal reaches it");
          assert.ok(kept.at >= 0 && kept.at < back.at.close, "ahead of the close");
        }
      } finally {
        db.freeze();
        void actor.shutdown({ code: 1012, snapshot: false });
      }
    }
  });

  test("a player's whole list they may not edit is refused alike whether or not the stored list holds a legacy reserved id (RULES-PRIV-04)", async () => {
    // Each list as stored before ids were checked, with an entry named for a member, and the same entry in a player's op.
    const resource = { id: "constructor", name: "Old", max: 2, used: 0, reset: "long" as const };
    const roll = { id: "constructor", name: "Old", kind: "other" as const, dice: [{ formula: "1d6" }] };
    const phase = { id: "constructor", name: "Old", assetId: uuidv7(), widthPx: 100, heightPx: 100 };
    const stats = (rolls: unknown[]) => ({ abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, saves: [], skills: {}, adjust: {}, defenses: {}, rolls }) as unknown as PcStats;
    const cases: { what: string; store: (s: RoomState, sceneId: string) => void; op: (sceneId: string) => unknown }[] = [
      { what: "a class resource", store: (s) => (s.characters.c1 = { ...s.characters.c1!, resources: [resource] as ClassResource[] }), op: () => ({ t: "character.update", characterId: "c1", patch: { resources: [resource] } }) },
      { what: "a stat block roll", store: (s) => (s.characters.c1 = { ...s.characters.c1!, stats: stats([roll]) }), op: () => ({ t: "character.update", characterId: "c1", patch: { stats: { rolls: [roll] } } }) },
      { what: "a map phase", store: (s, sceneId) => (s.scenes[sceneId] = { ...s.scenes[sceneId]!, phases: [phase] as MapPhase[] }), op: (sceneId) => ({ t: "scene.update", sceneId, patch: { phases: [phase] } }) },
    ];
    for (const { what, store, op } of cases) {
      const answers: string[] = [];
      for (const legacy of [false, true]) {
        const dm = member("DM", "dm");
        const pat = member("Pat", "player");
        const bree = member("Bree", "player");
        const state = createInitialState({ roomName: "Lists", dm });
        state.members[pat.id] = pat;
        state.members[bree.id] = bree;
        state.characters.c1 = testCharacter("c1", { name: "Bree's", ownerIds: [bree.id], stats: stats([]) });
        const sceneId = state.meta.playerSceneId!;
        if (legacy) store(state, sceneId);
        const db = new FakeDb({ state, dmGrants: [dm.id] });
        const actor = await RoomActor.load(deps(db));
        assert.ok(actor);
        try {
          const table = connect(actor, pat, "player");
          await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
          await actor.op(table.conn, 1, op(sceneId));
          const ev = await answerTo(table.sent, 1);
          assert.ok(ev !== "stuck" && ev.rejects?.[0], `${what}: refused`);
          answers.push(JSON.stringify([ev.rejects[0].code, ev.rejects[0].message]));
        } finally {
          db.freeze();
          void actor.shutdown({ code: 1012, snapshot: false });
        }
      }
      assert.equal(answers[1], answers[0], `${what}: the refusal says nothing of what the list stores`);
      assert.ok(!answers[0]!.includes(RESERVED_ID), `${what}: refused for the permission, which comes first`);
    }
  });

  test("ground a reminder rests on is explored, though a later op in its batch looks away (MD2's review, pendingGround)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, pcId, characterId, goblinId } = darkRoom(dm, player);
    // An area out past Ayla's darkvision from (2, 2), in a running turn, so a creature entering it is a reminder.
    state.templates.sg = testTemplate("sg", { sceneId, shape: "sphere", size: 10, origin: { x: 14.5, y: 2.5, z: 0 }, spell: "Spirit Guardians", visibility: "all", ownerId: dm.id, triggers: ["enter"] });
    state.encounter = { rev: 0, round: 1, activeEntryId: "e-gob", entries: [testEntry("e-gob", { tokenId: goblinId, value: 10 })] };
    // Ayla stands where she sees the area: a walk there commits the batch before it, so she is placed rather than walked.
    state.tokens[pcId] = { ...state.tokens[pcId]!, x: 10 };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const base = deps(db);
    const actor = await RoomActor.load({ ...base, options: { ...base.options, batchMs: 200 } });
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      // One batch: the goblin walks into the area, and Ayla is blinded, so the party sees nothing by the batch's end.
      void actor.op(table.conn, 1, { t: "token.move", tokenId: goblinId, x: 14, y: 2 });
      await actor.op(table.conn, 2, { t: "actor.effect.add", target: { characterId }, effect: { id: "b", key: "blinded" } });
      const ev = await answerTo(table.sent, 2);
      assert.ok(ev !== "stuck");
      assert.deepEqual(ev.acks, [1, 2], "the two ops went in one batch");
      const now = actor.committed.state;
      const line = now.log.find((e) => e.data?.type === "area");
      assert.ok(line && line.data?.type === "area" && line.data.hidden !== true, "the reminder reaches players, judged on Ayla's sight then");
      const held = layerHeld(now, now.scenes[sceneId]!, null);
      assert.ok(held.key("14,2") && held.key("15,2"), "the ground under the reminder is explored, so players hold what it rests on");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a remembered door the DM took away answers GONE once reached, and that touch drops it from their map (MD-O-6)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, pcId } = discovery(dm, player, { blinded: true });
    // The party remembers a door at Ayla's side, and the DM took it away while she was blinded.
    state.memory = { [chunkKey(sceneId, 5, 3)]: { sceneId, cx: 5, cy: 3, rev: 0, edges: { "91,50,w": { kind: "door", state: "closed", secret: false, discovered: false } } } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "door.set", sceneId, door: { edge: "91,50,w" }, state: "open", by: pcId });
      const answer = await answerTo(phone.sent, 1);
      assert.ok(answer !== "stuck");
      assert.equal(answer.rejects?.[0]?.code, "gone", JSON.stringify(answer.rejects));
      assert.equal(actor.committed.state.memory?.[chunkKey(sceneId, 5, 3)]?.edges?.["91,50,w"], undefined, "the touch dropped the door they remembered");
      assert.deepEqual((db.storedRows as { op: { t: string } }[]).map((r) => r.op.t).slice(-1), ["sys.remember"], "by the map step, stored");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  for (const change of ["close", "unchanged", "lock", "unlock", "add secret", "move secret", "unchanged secret"] as const) for (const routed of [false, true]) test(`FU40AC-OPUS-${change.includes("secret") ? 8 : 6}: a refused redo reads the door held before its batch, change=${change}, routed=${routed}`, async () => {
    const secret = change.includes("secret");
    const visibleChanged = change === "close" || change === "add secret" || change === "move secret";
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const state = createInitialState({ roomName: "Door memory", dm });
    state.members[player.id] = player;
    const sceneId = state.meta.playerSceneId!;
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, bounds: { w: 24, h: 16 }, blockMovement: false, autoWalls: "off", fogEnabled: true, vision: { on: true, light: "dark" } };
    const pcId = uuidv7();
    state.tokens[pcId] = testToken(pcId, { sceneId, kind: "pc", name: "Ayla", disposition: "ally", ownerIds: [player.id], x: 2, y: 5, actor: { inline: { ...inline, effects: [{ id: "e1", key: "blinded", name: "Blinded" } as never] } } });
    lift(state, "dm", { x: 0, y: 3, w: 8, h: 5 }, sceneId);
    lift(state, "party", { x: 8, y: 5, w: 2, h: 1 }, sceneId);
    const door: FreeWall = { id: "aaaaaaaaaaaa", a: [8 + 6 / 64, 5 + 6 / 64], b: [8 + 6 / 64, 6 - 6 / 64], f: { kind: "door", state: change === "close" ? "open" : change === "unlock" ? "locked" : "closed", secret, discovered: false } };
    if (change !== "add secret") {
      const offset = change === "move secret" ? 1 : 0;
      wall(state, door.id, [door.a[0] + offset, door.a[1]], [door.b[0] + offset, door.b[1]], door.f, sceneId);
    }
    const key = chunkKey(sceneId, 0, 0);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    let commits = 0;
    db.hooks.commit = () => { commits++; };
    const base = deps(db);
    const actor = await RoomActor.load({ ...base, options: { ...base.options, batchMs: 200 } });
    assert.ok(actor);
    try {
      const table = connect(actor, dm);
      const phone = connect(actor, player, "player");
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      // Prepare a redo while movement is unrestricted, so the unchanged closed-door control has the same history.
      await actor.op(phone.conn, 1, { t: "token.move", tokenId: pcId, x: 12, y: 5, ...(routed ? { route: [[12, 5, 0, 0]] } : {}) });
      const moved = await answerTo(phone.sent, 1);
      assert.ok(moved !== "stuck" && moved.acks?.includes(1));
      assert.equal(actor.committed.state.tokens[pcId]!.x, 12);
      await sendWithHistory(actor, phone.conn, 2, { t: "undo" });
      const undone = await answerTo(phone.sent, 2);
      assert.ok(undone !== "stuck" && undone.acks?.includes(2));
      await actor.op(table.conn, 1, { t: "scene.update", sceneId, patch: { blockMovement: true } });
      assert.notEqual(await answerTo(table.sent, 1), "stuck");
      assert.equal(actor.committed.state.tokens[pcId]!.x, 2);
      assert.equal(actor.committed.state.memory?.[key]?.walls?.[door.id], undefined, "the door still needs no remembered difference");
      const shownWalls = () => projectState(actor.committed.state, { memberId: player.id, role: "player" }, { sceneId }).buildChunks[key]?.walls ?? [];
      const beforeWalls = shownWalls();
      assert.equal(beforeWalls.length, change === "add secret" ? 0 : 1);
      if (secret) assert.ok(beforeWalls.every((w) => w.f.kind === "wall"), "unfound secret doors are only wall pieces to the player");
      else assert.deepEqual(beforeWalls, [{ ...door, f: { kind: "door", state: change === "close" ? "open" : "closed", secret: false, discovered: false } }], "a visible door hides its lock");
      const beforeCommits = commits;
      const edit: Op = change === "unchanged secret"
        ? { t: "scene.update", sceneId, patch: { name: "Same door" } }
        : secret ? { t: "build.walls", sceneId, put: [door] }
        : { t: "door.set", sceneId, door: { cx: 0, cy: 0, id: door.id }, state: change === "lock" ? "locked" : "closed" };
      void actor.op(table.conn, 2, edit);
      await sendWithHistory(actor, phone.conn, 3, { t: "redo" });
      const closed = await answerTo(table.sent, 2);
      const refused = await answerTo(phone.sent, 3);
      assert.ok(closed !== "stuck" && closed.acks?.includes(2), `the door edit is taken: ${JSON.stringify(closed)}`);
      assert.ok(refused !== "stuck");
      assert.equal(closed.seq, refused.seq, "the door edit and redo settled in one batch");
      assert.equal(commits - beforeCommits, 1, "both terminal answers used one commit");
      assert.deepEqual(shownWalls(), beforeWalls, "the player's wall and door pieces stay as they were before the batch");
      if (secret && visibleChanged) assert.equal(actor.committed.state.memory?.[key]?.walls?.[door.id]?.find((v) => v.cells.includes("8,5"))?.wall, null, "the batch-end map remembers no wall in the new cell");
      assert.equal(actor.committed.state.tokens[pcId]!.x, 2, "the redo stays refused in place");
      assert.equal(refused.rejects?.find((r) => r.n === 3)?.message, `could not redo moving Ayla: ${visibleChanged ? SOMETHING_BLOCKS_BACK : "a wall is in the way"}`);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a layer cap a failed step could not answer is answered by the next batch's step (MD3-D-8)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, goblinId } = discovery(dm, player);
    state.playedScenes = { [sceneId]: { sceneId, rev: 0 } };
    state.memory = {};
    for (let cx = 0; cx < 4; cx++) {
      const cells: Record<string, "wood"> = {};
      for (let k = 0; k < 120; k++) cells[`${cx * 16 + (k % 16)},${Math.floor(k / 16)}`] = "wood";
      state.memory[chunkKey(sceneId, cx, 0)] = { sceneId, cx, cy: 0, rev: 0, cells };
    }
    const held = layerCharge(state, state.scenes[sceneId]!, null);
    const share = Math.floor(held / 2);
    state.memoryShared = { [sceneId]: { sceneId, rev: 0, share } };
    // The step throws the first time it is asked to measure every layer, as a bug would.
    let failed = false;
    const mapStep: typeof mapStepOps = (input) => {
      if (input.everyLayer && !failed) {
        failed = true;
        throw new Error("a step that fails");
      }
      return mapStepOps(input);
    };
    await withRoom(
      state,
      dm,
      async (actor, send) => {
        // An op on another scene: the step of the room's first batch must measure every layer, and fails.
        const other = Object.keys(actor.committed.state.scenes).find((id) => id !== sceneId)!;
        assert.equal(await send({ t: "scene.update", sceneId: other, patch: { name: "Elsewhere" } }), null);
        assert.ok(failed, "the step failed in the room's first batch");
        assert.ok(layerCharge(actor.committed.state, actor.committed.state.scenes[sceneId]!, null) > share, "nothing it wrote on, so nothing forgotten yet");
        assert.equal(await send({ t: "scene.update", sceneId: other, patch: { name: "Elsewhere again" } }), null);
        const now = actor.committed.state;
        assert.ok(layerCharge(now, now.scenes[sceneId]!, null) <= share, "the next step measured every layer");
        void goblinId;
      },
      // A load that gives the room's ids anew measures every layer first (actor.ts layersCapped): off, so the first
      // batch's step is the first to measure.
      { mapStep, reidAtLoad: false },
      PLAYER_LIMITS_SNAPSHOT_VERSION - 1,
    );
  });

  test("after a fold, a holder's layer is asked about and kept by its own whole cap, while the party's share is small (MD3-ASTRA-4)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId } = discovery(dm, player);
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, vision: { on: true, light: "dark", perPlayer: true } };
    state.holders = { [sceneId]: { sceneId, rev: 0, entries: [{ memberId: player.id, on: true }] } };
    state.playedScenes = { [sceneId]: { sceneId, rev: 0 } };
    state.memoryShared = { [sceneId]: { sceneId, rev: 0, party: true } };
    state.exploredBy = {};
    for (const t of Object.values(state.exploredTiles)) state.exploredBy[holderTileKey(sceneId, player.id, t.tx, t.ty)] = { ...t, memberId: player.id };
    // Ayla's own memory of the room, some 4 KB: well under a whole cap, far over the party's share.
    const cells: Record<string, "wood"> = {};
    for (let k = 0; k < 200; k++) cells[`${k % 16},${Math.floor(k / 16)}`] = "wood";
    state.memoryBy = { [holderChunkKey(sceneId, player.id, 0, 0)]: { sceneId, cx: 0, cy: 0, rev: 0, memberId: player.id, cells } };
    const held = layerCharge(state, state.scenes[sceneId]!, player.id);
    const share = 500;
    assert.ok(held > share && held < MEMORY_CAP, `held ${held}`);
    const stateLimit = measuredStateBytes(state) + exploredReserve(state) + memoryReserves(state).whole + SHARE_MARGIN + share;
    await withRoom(
      state,
      dm,
      async (actor, send) => {
        // On ground both layers hold and neither sees: the estimate asks of no layer, and the step forgets nothing of hers.
        assert.equal(await send({ t: "build.paint", sceneId, terrain: "wood", cells: ["20,20"] }), null);
        const now = actor.committed.state;
        assert.equal(now.memoryBy?.[holderChunkKey(sceneId, player.id, 0, 0)]?.cells?.["3,3"], "wood");
        assert.equal(now.memoryBy?.[holderChunkKey(sceneId, player.id, 1, 1)]?.cells?.["20,20"], "stone", "the edit is remembered in her layer");
      },
      { sizeLimits: { stateLimit } },
    );
  });

  test("a player's move that ends past the scene's edge is refused and the token stays, with or without walls that stop moves, while the DM's is taken (DROP-OFF-MAP)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, pcId } = darkRoom(dm, player);
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      const table = connect(actor, dm);
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      const { w, h } = actor.committed.state.scenes[sceneId]!.bounds;
      let n = 0;
      let tableN = 0;
      const tryMove = async (x: number, y: number) => {
        n++;
        await actor.op(phone.conn, n, { t: "token.move", tokenId: pcId, x, y });
        const answer = await answerTo(phone.sent, n);
        assert.notEqual(answer, "stuck");
        return answer !== "stuck" ? answer.rejects?.find((r) => r.n === n) : undefined;
      };
      for (const blocking of [false, true]) {
        tableN++;
        await actor.op(table.conn, tableN, { t: "scene.update", sceneId, patch: { blockMovement: blocking } });
        await answerTo(table.sent, tableN);
        for (const [x, y] of [[-1, 2], [2, -10], [w, 2], [2, h]] as const) {
          const refused = await tryMove(x, y);
          assert.equal(refused?.code, "forbidden", `${blocking} ${x},${y}`);
          assert.equal(refused?.message, MOVE_OFF_MAP);
          assert.deepEqual([actor.committed.state.tokens[pcId]!.x, actor.committed.state.tokens[pcId]!.y], [2, 2], "the token stays");
        }
        assert.equal(await tryMove(w - 1, h - 1), undefined);
        assert.deepEqual([actor.committed.state.tokens[pcId]!.x, actor.committed.state.tokens[pcId]!.y], [w - 1, h - 1]);
        assert.equal(await tryMove(2, 2), undefined);
      }
      tableN++;
      await actor.op(table.conn, tableN, { t: "token.move", tokenId: pcId, x: -3, y: -3 });
      await answerTo(table.sent, tableN);
      assert.deepEqual([actor.committed.state.tokens[pcId]!.x, actor.committed.state.tokens[pcId]!.y], [-3, -3], "the DM may park a token past the edge");
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a player's walk up a stair onto a platform their copy does not hold lands at the platform's height, as does Teleport here (vision step 5)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    let { state, sceneId, pcId } = darkRoom(dm, player);
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, blockMovement: true, autoWalls: "off" };
    const cells = (x0: number, y0: number, x1: number, y1: number) => Array.from({ length: (x1 - x0 + 1) * (y1 - y0 + 1) }, (_, i) => `${x0 + (i % (x1 - x0 + 1))},${y0 + Math.floor(i / (x1 - x0 + 1))}`);
    const DM_VIEW = { memberId: dm.id, role: "dm" as const };
    // A wall along column 9 splits the platform's top, as in the vision e2e.
    const wall = Array.from({ length: 6 }, (_, i) => ({ key: `9,${12 + i},w`, feature: { kind: "wall" as const } }));
    for (const op of [
      { t: "build.edge", sceneId, edges: wall },
      { t: "build.height", sceneId, cells: cells(6, 12, 11, 17), height: 10 },
      { t: "build.stairs", sceneId, cells: ["5,14"], up: "a" },
    ] as Op[]) {
      const r = applyOp(state, op, DM_VIEW, { seq: 1, at: new Date().toISOString() });
      assert.ok(r.ok, r.ok ? "" : r.message);
      state = r.state;
    }
    state.tokens[pcId] = { ...state.tokens[pcId]!, x: 5, y: 14, elevation: 0 };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      // The device holds no heights there, so it sends the walk at 0 ft.
      await actor.op(phone.conn, 1, { t: "token.move", tokenId: pcId, x: 7, y: 14, elevation: 0 });
      const walked = await answerTo(phone.sent, 1);
      assert.ok(walked !== "stuck" && !walked.rejects?.length, JSON.stringify(walked !== "stuck" && walked.rejects));
      assert.deepEqual([actor.committed.state.tokens[pcId]!.x, actor.committed.state.tokens[pcId]!.elevation], [7, 10], "on the platform, 10 ft up");
      const stored = (db.storedRows as { op: Op }[]).map((r) => r.op).find((o) => o.t === "token.move") as OpOf<"token.move">;
      assert.equal(stored.elevation, 10, "the move stored is the landed one");
      // Down off the platform and back by Teleport here: it lands on the platform too.
      await actor.op(phone.conn, 2, { t: "token.move", tokenId: pcId, x: 5, y: 14, elevation: 10 });
      await answerTo(phone.sent, 2);
      assert.equal(actor.committed.state.tokens[pcId]!.elevation, 0);
      await actor.op(phone.conn, 3, { t: "token.move", tokenId: pcId, x: 8, y: 15, elevation: 0, teleport: "unknown" });
      const teleported = await answerTo(phone.sent, 3);
      assert.ok(teleported !== "stuck" && !teleported.rejects?.length, JSON.stringify(teleported !== "stuck" && teleported.rejects));
      assert.equal(actor.committed.state.tokens[pcId]!.elevation, 10);
      // Back to the stair, then a walk across the platform into the wall its copy does not hold: the touch rule lands it at the last clear spot, on the platform.
      await actor.op(phone.conn, 4, { t: "token.move", tokenId: pcId, x: 5, y: 14, elevation: 10, teleport: "unknown" });
      await answerTo(phone.sent, 4);
      assert.equal(actor.committed.state.tokens[pcId]!.elevation, 0);
      await actor.op(phone.conn, 5, { t: "token.move", tokenId: pcId, x: 11, y: 14, elevation: 0 });
      const cut = await answerTo(phone.sent, 5);
      assert.ok(cut !== "stuck" && !cut.rejects?.length, JSON.stringify(cut !== "stuck" && cut.rejects));
      const { x, elevation } = actor.committed.state.tokens[pcId]!;
      assert.deepEqual([x, elevation], [8, 10], "stopped by the wall, 10 ft up");
      // A height set where it stands is no landing.
      await actor.op(phone.conn, 6, { t: "token.move", tokenId: pcId, x: 8, y: 14, elevation: 20 });
      await answerTo(phone.sent, 6);
      assert.equal(actor.committed.state.tokens[pcId]!.elevation, 20);
      // The DM's moves, and a player's where fog is off, whose copy holds the whole build, keep the height they send.
      const table = connect(actor, dm);
      await hello(actor, table.conn, { clientId: "c1", resumeFrom: 1 });
      await actor.op(table.conn, 1, { t: "token.move", tokenId: pcId, x: 8, y: 16, elevation: 25 });
      await answerTo(table.sent, 1);
      assert.equal(actor.committed.state.tokens[pcId]!.elevation, 25);
      await actor.op(table.conn, 2, { t: "scene.update", sceneId, patch: { fogEnabled: false } });
      await answerTo(table.sent, 2);
      await actor.op(phone.conn, 7, { t: "token.move", tokenId: pcId, x: 7, y: 16, elevation: 30 });
      const sent = await answerTo(phone.sent, 7);
      assert.ok(sent !== "stuck" && !sent.rejects?.length, JSON.stringify(sent !== "stuck" && sent.rejects));
      assert.equal(actor.committed.state.tokens[pcId]!.elevation, 30);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a player's group drag, Get off and own token placed onto a platform their copy does not hold land on it (MD3-D-14, MD3-ASTRA-5)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    /** The vision e2e's platform and stair, 10 ft up unless the case says, and Ayla's creatures where it puts them. */
    const platform = (place: (state: RoomState, sceneId: string, pcId: string) => void, height = 10) => {
      let { state, sceneId, pcId, characterId } = darkRoom(dm, player);
      state.scenes[sceneId] = { ...state.scenes[sceneId]!, blockMovement: true, autoWalls: "off" };
      const cells = Array.from({ length: 36 }, (_, i) => `${6 + (i % 6)},${12 + Math.floor(i / 6)}`);
      for (const op of [
        { t: "build.height", sceneId, cells, height },
        { t: "build.stairs", sceneId, cells: ["5,14"], up: "a" },
      ] as Op[]) {
        const r = applyOp(state, op, { memberId: dm.id, role: "dm" }, { seq: 1, at: new Date().toISOString() });
        assert.ok(r.ok, r.ok ? "" : r.message);
        state = r.state;
      }
      place(state, sceneId, pcId);
      return { state, sceneId, pcId, characterId };
    };
    const run = async (state: RoomState, op: Op, check: (after: RoomState) => void) => {
      const db = new FakeDb({ state, dmGrants: [dm.id] });
      const actor = await RoomActor.load(deps(db));
      assert.ok(actor);
      try {
        const phone = connect(actor, player, "player");
        await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
        // The device holds no heights there, so it sends 0 ft.
        await sendWithHistory(actor, phone.conn, 1, op);
        const answer = await answerTo(phone.sent, 1);
        assert.ok(answer !== "stuck" && !answer.rejects?.length, `${op.t}: ${JSON.stringify(answer !== "stuck" && answer.rejects)}`);
        check(actor.committed.state);
      } finally {
        db.freeze();
        void actor.shutdown({ code: 1012, snapshot: false });
      }
    };
    // Astra's case: the stair walk sent as a group with a second creature of hers.
    const group = platform((state, sceneId, pcId) => {
      state.tokens[pcId] = { ...state.tokens[pcId]!, x: 5, y: 14, elevation: 0 };
      state.tokens.pet = testToken("pet", { sceneId, name: "Pip", disposition: "ally", ownerIds: [player.id], x: 4, y: 16 });
    });
    const moves = [
      { tokenId: group.pcId, x: 7, y: 14, elevation: 0 },
      { tokenId: "pet", x: 4, y: 15, elevation: 0 },
    ];
    await run(group.state, { t: "token.moveMany", moves }, (after) => {
      assert.deepEqual([after.tokens[group.pcId]!.x, after.tokens[group.pcId]!.elevation], [7, 10], "on the platform, 10 ft up");
      assert.equal(after.tokens.pet!.elevation, 0, "on the floor below");
    });
    // Off her pony on the stair, onto a platform 5 ft up beside it, within reach of the pony.
    const getOff = platform((state, sceneId, pcId) => {
      state.tokens.pony = testToken("pony", { sceneId, name: "Pony", disposition: "ally", x: 5, y: 14 });
      state.tokens[pcId] = { ...state.tokens[pcId]!, x: 5, y: 14, elevation: 0, attached: { to: "pony", kind: "ride" } };
    }, 5);
    await run(getOff.state, { t: "token.detach", tokenId: getOff.pcId, x: 6, y: 14, elevation: 0 }, (after) => {
      const { x, elevation, attached } = after.tokens[getOff.pcId]!;
      assert.deepEqual([x, elevation, attached], [6, 5, undefined]);
    });
    // Her second character's token, placed on the platform.
    const placed = platform((state) => {
      state.meta = { ...state.meta, settings: { ...state.meta.settings, playersCreateCharacters: true } };
      state.characters.bree = testCharacter("bree", { ownerIds: [player.id], name: "Bree" });
    });
    const token = { id: uuidv7(), sceneId: placed.sceneId, kind: "pc" as const, name: "Bree", size: "medium" as const, x: 8, y: 15, actor: { ref: "bree" } };
    await run(placed.state, { t: "token.create", token }, (after) => assert.equal(after.tokens[token.id]!.elevation, 10));
    // A companion takes its character's token's height, which reads no build: beside Ayla flying 20 ft up, it flies there too.
    const flying = platform((state, _sceneId, pcId) => {
      state.tokens[pcId] = { ...state.tokens[pcId]!, x: 2, y: 12, elevation: 20 };
    });
    const wolf = { id: uuidv7(), sceneId: flying.sceneId, kind: "npc" as const, name: "Wolf", size: "medium" as const, x: 3, y: 12, elevation: 20, layer: "token" as const, actor: { inline: testActor({ dmNotes: "" }) }, companion: { of: flying.characterId, turn: "shared" as const } };
    await run(flying.state, { t: "token.create", token: wolf }, (after) => assert.equal(after.tokens[wolf.id]!.elevation, 20));
  });

  test("a creature a player rides off its mount onto a platform their copy does not hold lands on it", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    let { state, sceneId, pcId } = darkRoom(dm, player);
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, blockMovement: true, autoWalls: "off" };
    const DM_VIEW = { memberId: dm.id, role: "dm" as const };
    for (const op of [
      { t: "build.height", sceneId, cells: ["7,14", "8,14"], height: 10 },
      { t: "build.stairs", sceneId, cells: ["6,14"], up: "a" },
    ] as Op[]) {
      const r = applyOp(state, op, DM_VIEW, { seq: 1, at: new Date().toISOString() });
      assert.ok(r.ok, r.ok ? "" : r.message);
      state = r.state;
    }
    const ponyId = uuidv7();
    state.tokens[ponyId] = testToken(ponyId, { sceneId, name: "Pony", disposition: "ally", x: 5, y: 14 });
    state.tokens[pcId] = { ...state.tokens[pcId]!, x: 5, y: 14, elevation: 0, attached: { to: ponyId, kind: "ride" } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "token.move", tokenId: pcId, x: 7, y: 14, elevation: 0 });
      const off = await answerTo(phone.sent, 1);
      assert.ok(off !== "stuck" && !off.rejects?.length, JSON.stringify(off !== "stuck" && off.rejects));
      const { x, elevation } = actor.committed.state.tokens[pcId]!;
      assert.deepEqual([x, elevation], [7, 10]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a creature a player moves on a mount that straddles a platform's edge keeps the mount's height", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    let { state, sceneId, pcId } = darkRoom(dm, player);
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, blockMovement: true, autoWalls: "off" };
    const r = applyOp(state, { t: "build.height", sceneId, cells: ["6,13", "6,14", "7,13", "7,14"], height: 10 }, { memberId: dm.id, role: "dm" }, { seq: 1, at: new Date().toISOString() });
    assert.ok(r.ok, r.ok ? "" : r.message);
    state = r.state;
    // A large mount half on the platform stands on its top. Its rider sits at its height wherever it moves on it.
    const ponyId = uuidv7();
    state.tokens[ponyId] = testToken(ponyId, { sceneId, name: "Horse", size: "large", disposition: "ally", x: 5, y: 13, elevation: 10 });
    state.tokens[pcId] = { ...state.tokens[pcId]!, x: 6, y: 13, elevation: 10, attached: { to: ponyId, kind: "ride" } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "token.move", tokenId: pcId, x: 5, y: 14, elevation: 0 });
      const moved = await answerTo(phone.sent, 1);
      assert.ok(moved !== "stuck" && !moved.rejects?.length, JSON.stringify(moved !== "stuck" && moved.rejects));
      const { x, elevation, attached } = actor.committed.state.tokens[pcId]!;
      assert.deepEqual([x, elevation, attached?.to], [5, 10, ponyId]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a rider gets off a mount that straddles a 5 ft step onto the low ground beside it and lands on that ground, judged by the mount's footing (MD3-ASTRA-7)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    let { state, sceneId, pcId } = darkRoom(dm, player);
    state.scenes[sceneId] = { ...state.scenes[sceneId]!, blockMovement: true, autoWalls: "off" };
    const r = applyOp(state, { t: "build.height", sceneId, cells: ["6,13", "6,14"], height: 5 }, { memberId: dm.id, role: "dm" }, { seq: 1, at: new Date().toISOString() });
    assert.ok(r.ok, r.ok ? "" : r.message);
    state = r.state;
    // A large horse half on the step stands at 5 ft, on the ground. Its rider sits over the low half at the horse's height.
    const horseId = uuidv7();
    state.tokens[horseId] = testToken(horseId, { sceneId, name: "Horse", size: "large", disposition: "ally", x: 5, y: 13, elevation: 5 });
    state.tokens[pcId] = { ...state.tokens[pcId]!, x: 5, y: 13, elevation: 5, attached: { to: horseId, kind: "ride" } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "token.detach", tokenId: pcId, x: 4, y: 13, elevation: 5 });
      const off = await answerTo(phone.sent, 1);
      assert.ok(off !== "stuck" && !off.rejects?.length, JSON.stringify(off !== "stuck" && off.rejects));
      const { x, elevation, attached } = actor.committed.state.tokens[pcId]!;
      // Judged by her own footing, 5 ft over low ground, she would keep 5 ft.
      assert.deepEqual([x, elevation, attached], [4, 0, undefined]);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a door a player touches shows as it is to everyone who shares that memory (MD-O-6)", async () => {
    const dm = member("DM", "dm");
    const player = member("Ayla", "player");
    const { state, sceneId, pcId } = discovery(dm, player, { blinded: true });
    // The party remembers the door at Ayla's side open, and the DM closed it while she was blinded.
    state.buildChunks[chunkKey(sceneId, 5, 3)] = { sceneId, cx: 5, cy: 3, rev: 0, cells: {}, edges: { "91,50,w": { kind: "door", state: "closed", secret: false, discovered: false } } };
    state.memory = { [chunkKey(sceneId, 5, 3)]: { sceneId, cx: 5, cy: 3, rev: 0, edges: { "91,50,w": { kind: "door", state: "open", secret: false, discovered: false } } } };
    const db = new FakeDb({ state, dmGrants: [dm.id] });
    const actor = await RoomActor.load(deps(db));
    assert.ok(actor);
    try {
      const phone = connect(actor, player, "player");
      await hello(actor, phone.conn, { clientId: "c2", resumeFrom: 1 });
      await actor.op(phone.conn, 1, { t: "door.set", sceneId, door: { edge: "91,50,w" }, state: "closed", by: pcId });
      const answer = await answerTo(phone.sent, 1);
      assert.ok(answer !== "stuck" && !answer.rejects?.length, JSON.stringify(answer !== "stuck" && answer.rejects));
      assert.equal(actor.committed.state.memory?.[chunkKey(sceneId, 5, 3)]?.edges?.["91,50,w"], undefined);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});

for (const pendingCommit of [false, true]) test(`role resync clears all four histories, pending commit ${pendingCommit}`, async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const dm = member("DM", "dm");
  const { state, tokenId } = roomWithGoblin(dm);
  const db = new FakeDb({ state, dmGrants: [dm.id] });
  let role: "dm" | "player" = "dm";
  const base = db.pool();
  let pause = false;
  let waiting = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  t.after(release);
  const pool = {
    ...base,
    connect: async () => {
      const client = await base.connect();
      return { ...client, query: async (sql: string, params: unknown[] = []) => {
        if (pause && sql.trim() === "commit") {
          waiting = true;
          await gate;
        }
        return client.query(sql, params);
      } };
    },
  } as Pool;
  const query = async (sql: string, params: unknown[] = []) => sql.includes("g.session_id = $1")
    ? { rows: [{ member_id: dm.id, role, epoch: 1, player_epoch: 1, dm_epoch: 1 }] }
    : base.query(sql, params);
  const actor = await RoomActor.load({ ...deps(db), pool: { ...pool, query } as Pool });
  assert.ok(actor);
  t.after(() => actor.shutdown({ code: 1012, snapshot: false }));
  const { conn, sent } = connect(actor, dm);
  const clientId = uuidv7();
  await hello(actor, conn, { clientId, resumeFrom: 1 });
  const history = () => historyMessageSchema.parse(sent.findLast((m) => m.t === "history"));
  let n = 0;
  const accepted = async (op: Op) => {
    await actor.op(conn, ++n, op);
    const answer = await answerTo(sent, n);
    assert.notEqual(answer, "stuck");
    assert.ok(answer !== "stuck" && answer.acks?.includes(n));
  };
  await accepted({ t: "token.move", tokenId, x: 2, y: 1 });
  await accepted({ t: "token.move", tokenId, x: 3, y: 1 });
  await accepted({ t: "undo", head: history().play.undo.head!.id });
  await accepted({ t: "room.update", name: "Private setup one" });
  await accepted({ t: "room.update", name: "Private setup two" });
  await accepted({ t: "undo", scope: "setup", head: history().setup!.undo.head!.id });
  const old = history();
  for (const pair of [old.play, old.setup!]) assert.deepEqual([pair.undo.depth, pair.redo.depth], [1, 1]);
  if (pendingCommit) {
    pause = true;
    await actor.op(conn, ++n, { t: "room.update", name: "Pending DM edit" });
    assert.equal(await within(2_000, (async () => {
      while (!waiting) await new Promise((resolve) => setTimeout(resolve, 2));
      return "waiting";
    })()), "waiting");
  }
  for (const nextRole of ["player", "dm"] as const) {
    role = nextRole;
    t.mock.timers.tick(60_000);
    assert.equal(await within(2_000, (async () => {
      while (conn.role !== role) await new Promise((resolve) => setTimeout(resolve, 2));
      return "changed";
    })()), "changed");
    release();
    await actor.deletionStep(async () => ({ deleted: [], result: undefined }));
    await hello(actor, conn, { clientId, resumeFrom: n + 1 });
    const cleared = history();
    assert.deepEqual([cleared.play.undo.depth, cleared.play.redo.depth], [0, 0]);
    if (nextRole === "dm") assert.deepEqual([cleared.setup!.undo.depth, cleared.setup!.redo.depth], [0, 0]);
    else assert.equal(cleared.setup, undefined);
    assert.ok(cleared.serial > old.serial);
  }
  const before = actor.committed.state;
  await actor.op(conn, ++n, { t: "undo", head: old.play.undo.head!.id });
  const refused = await answerTo(sent, n);
  assert.ok(refused !== "stuck" && refused.rejects?.length === 1);
  assert.deepEqual(actor.committed.state, before);
});

test("member kind changes clear disconnected DM histories before a player reconnects", async (t) => {
  const dm = member("DM", "dm");
  const { state, tokenId } = roomWithGoblin(dm);
  const db = new FakeDb({ state, dmGrants: [dm.id] });
  const actor = await RoomActor.load(deps(db));
  assert.ok(actor);
  t.after(() => actor.shutdown({ code: 1012, snapshot: false }));
  const original = connect(actor, dm);
  await hello(actor, original.conn, { clientId: uuidv7(), resumeFrom: 1 });
  await actor.op(original.conn, 1, { t: "token.move", tokenId, x: 2, y: 1 });
  assert.notEqual(await answerTo(original.sent, 1), "stuck");
  const head = historyMessageSchema.parse(original.sent.findLast((m) => m.t === "history")).play.undo.head;
  assert.ok(head);
  original.conn.close(1000);
  await actor.sys({ t: "sys.memberSetKind", memberId: dm.id, kind: "player" });
  const player = connect(actor, dm, "player");
  await hello(actor, player.conn, { clientId: uuidv7(), resumeFrom: 1 });
  const history = historyMessageSchema.parse(player.sent.findLast((m) => m.t === "history"));
  assert.equal(history.play.undo.head, null);
  assert.equal(history.setup, undefined);
});

describe("the log archive's guards", () => {
  /** The pool's statements as they are sent, with the quota's measure answered as `stored`. */
  function recording(db: FakeDb, stored = 0): { pool: Pool; sql: string[] } {
    const sql: string[] = [];
    const inner = db.pool();
    const query = (text: string, params?: unknown[]) => {
      sql.push(text.trim());
      if (/ as bytes$/.test(text.trim())) return Promise.resolve({ rows: [{ bytes: String(stored) }] });
      return inner.query(text, params);
    };
    const pool = {
      query,
      connect: async () => {
        const client = (await inner.connect()) as unknown as { release: () => void };
        return { query, release: client.release };
      },
    } as unknown as Pool;
    return { pool, sql };
  }

  const join = (actor: RoomActor, name: string) =>
    actor.sys({ t: "sys.memberJoin", member: { id: uuidv7(), name, color: "#336699", kind: "player", createdAt: new Date().toISOString() } });

  test("a batch whose lines the free-disk guard refuses commits without them, each batch asks again, and the warning comes once a minute with a count", async () => {
    const dm = member("DM", "dm");
    const db = new FakeDb({ state: createInitialState({ roomName: "Short disk", dm }), dmGrants: [dm.id] });
    const { pool, sql } = recording(db);
    const warnings: string[] = [];
    const refused: unknown[] = [];
    let answer: () => Promise<boolean> = () => Promise.resolve(false);
    let clock = 5_000_000;
    const d = deps(db, { roomId: `SHORTDSK` });
    const actor = await RoomActor.load({
      ...d,
      pool,
      log: {
        ...quiet,
        warn: (obj: unknown, msg?: string) => {
          warnings.push(msg ?? "");
          refused.push((obj as { refused?: number }).refused);
        },
      },
      options: { ...d.options, now: () => clock, archiveGuard: () => answer() },
    });
    assert.ok(actor);
    const archived = () => sql.filter((s) => s.includes("insert into room_log (")).length;
    try {
      await join(actor, "Pip");
      assert.equal(actor.committed.seq, 1);
      assert.equal(db.inserts, 1, "the op is written");
      assert.equal(archived(), 0, "its line is not");
      assert.equal(warnings.length, 1);
      assert.match(warnings[0]!, /not archived/);
      assert.ok(actor.committed.state.log.some((e) => e.id.startsWith("1:")), "the line stays in the live log");
      answer = () => Promise.reject(new Error("statfs failed"));
      await join(actor, "Quin");
      assert.equal(archived(), 0, "a failed check counts as no");
      assert.equal(warnings.length, 1, "not again within the minute");
      clock += 60_000;
      answer = () => Promise.resolve(false);
      await join(actor, "Sam");
      assert.equal(archived(), 0);
      assert.equal(warnings.length, 2);
      assert.deepEqual(refused, [1, 2], "the minute's second warning counts both refusals since the first");
      answer = () => Promise.resolve(true);
      await join(actor, "Rho");
      assert.equal(archived(), 1);
      assert.equal(actor.committed.seq, 4);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a room read-only at its quota is measured again as it loads, before any write, and takes ops once it is under", async () => {
    const dm = member("DM", "dm");
    const db = new FakeDb({ state: createInitialState({ roomName: "Was full", dm }), dmGrants: [dm.id] });
    const { pool, sql } = recording(db, 10);
    const d = deps(db, { readOnly: true });
    const actor = await RoomActor.load({ ...d, pool, options: { ...d.options, quotaBytes: 1_000 } });
    assert.ok(actor);
    try {
      assert.equal(actor.readOnly, false);
      assert.ok(sql.some((s) => s.startsWith("update rooms set read_only")), "the stored flag is cleared");
      await join(actor, "Pip");
      assert.equal(actor.committed.seq, 1);
    } finally {
      db.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });

  test("a room still over its quota as it loads stays read-only, and one whose replay failed stays read-only after its flag clears", async () => {
    const dm = member("DM", "dm");
    const over = new FakeDb({ state: createInitialState({ roomName: "Still full", dm }), dmGrants: [dm.id] });
    const still = recording(over, 5_000);
    const d = deps(over, { readOnly: true });
    const full = await RoomActor.load({ ...d, pool: still.pool, options: { ...d.options, quotaBytes: 1_000 } });
    assert.ok(full);
    assert.equal(full.readOnly, true);
    assert.ok(!still.sql.some((s) => s.startsWith("update rooms set read_only")));
    over.freeze();
    void full.shutdown({ code: 1012, snapshot: false });

    const broken = new FakeDb({ state: createInitialState({ roomName: "Broken and was full", dm }), opRows: [brokenRow(dm)], dmGrants: [dm.id] });
    const small = recording(broken, 10);
    const b = deps(broken, { readOnly: true });
    const actor = await RoomActor.load({ ...b, pool: small.pool, options: { ...b.options, quotaBytes: 1_000 } });
    assert.ok(actor);
    try {
      assert.equal(actor.replayFailed, true);
      assert.ok(small.sql.some((s) => s.startsWith("update rooms set read_only")), "only the quota flag is recomputed");
      assert.equal(actor.readOnly, true, "the failed replay keeps the room read-only");
      await assert.rejects(join(actor, "Pip"), RoomReplayFailed);
    } finally {
      broken.freeze();
      void actor.shutdown({ code: 1012, snapshot: false });
    }
  });
});
