import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { describe, test, type TestContext } from "node:test";
import type { Actor, RoomState } from "#shared/model.ts";
import type { Op, ServerOnlyOp } from "#shared/protocol.ts";
import { applyOp } from "#shared/reducer.ts";
import { FrameReader, T0 } from "#shared/seqTestutil.ts";
import { chance, DM, env, pick } from "#shared/testutil.ts";
import type { HistoryDirection, HistoryScope } from "#shared/undoContract.ts";
import { RoomActor } from "./actor.ts";
import { SnapshotBudget } from "./budgets.ts";
import { ACTIONS, answerOf, hasWork, heroesOf, meets, movesOf, nothingMet, onEachPage, parted, Reading, roomsOf, type Move, type TwinKind } from "./dmCharactersTesting.ts";
import type { RoomGateway } from "./gateway.ts";
import type { Pool } from "./persistence.ts";
import { scopeObserver, ScopeClient, StoredRoomDb } from "./undoScopeTesting.ts";

/*
 * The twin rooms of dmCharacters.paired.random.test.ts on the real
 * room actor: its numbers and times, its queue and commits, its answers to
 * each socket, and a restart from the rows it stored. Each step runs in
 * both rooms at one clock time, and every frame that P1, P2, the table
 * display and the DM's view as P1 got must be the same in both.
 *
 * DM_CHARACTERS_ROOMS sets how many runs each kind takes.
 */
const RUNS = Number(process.env.DM_CHARACTERS_ROOMS ?? 5);
const STEPS = 36;
const BATCH_MS = 2;
const KINDS: readonly TwinKind[] = ["page", "absent", "inline", "which", "plain"];
const SCOPES: readonly HistoryScope[] = ["play", "setup"];
const PLAYERS = ["p1", "p2", "p3", "zed"] as const;
/** Who comes and goes ends a session in the actor, which priv.itest.ts and party.itest.ts cover. */
const LEFT_OUT = new Set(["a player leaves", "a player joins", "a player made a DM, or back"]);
const DRAWN = Object.keys(ACTIONS).filter((name) => !LEFT_OUT.has(name));
/** A character's token shows its name until the DM's next op hides it, and here each op reaches the sockets by itself. */
const SHOWS_FIRST = "place a token";
/** The room actor keeps which hits are one gesture, the DM's and a player's, so these come more often here, and each run begins with a second token of the character. */
const GESTURES = ["HP on two of its tokens at once", "a player hits it"];
const SECOND = "duplicate the token";
/** Live frames, which the actor routes by its own queue. */
const LIVE = ["it is dragged", "a ruler from it"];

/** The same with each picture under an id of the form the actor looks up. */
function pictured<T>(value: T): T {
  const text = JSON.stringify(value).replace(/"assetId":"((?:true-)?(?:face|another)-[^"]+)"/g, (_, name: string) => {
    const hex = createHash("sha256").update(name).digest("hex");
    return `"assetId":"${hex.slice(0, 8)}-${hex.slice(8, 12)}-7${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}"`;
  });
  return JSON.parse(text) as T;
}

/** The stored room, whose every picture is one the DM uploaded. */
class PicturedRoomDb extends StoredRoomDb {
  override pool(): Pool {
    const pool = super.pool();
    const query = async (sql: string, params: unknown[] = []) =>
      sql.includes("from assets") ? { rows: (params[0] as string[]).map((id) => ({ id, room_id: "UNDOSCOPE", kind: "token", width: 128, height: 128, uploaders: ["dm1"] })) } : pool.query(sql, params);
    return { query, connect: () => pool.connect() } as unknown as Pool;
  }
}

type Socket = { sent: unknown[]; conn: ScopeClient["conn"]; read: number };

/** One of the pair, on the real actor over rows that outlive it. */
class Table {
  readonly db: StoredRoomDb;
  readonly clock = { now: T0 };
  readonly #frames = new FrameReader();
  readonly #reading: Reading;
  readonly #t: TestContext;
  actor!: RoomActor;
  dm!: ScopeClient;
  players!: Record<string, ScopeClient>;
  watched!: Map<string, Socket>;

  constructor(t: TestContext, kind: TwinKind, state: RoomState, second: boolean) {
    this.#t = t;
    this.#reading = new Reading(kind, second);
    this.db = new PicturedRoomDb(pictured(state));
  }

  get state(): RoomState {
    return this.actor.committed.state;
  }

  async load(): Promise<void> {
    const actor = await RoomActor.load({
      pool: this.db.pool(),
      info: { roomId: "UNDOSCOPE", pinned: false, createdIp: null, readOnly: false },
      log: { info() {}, warn() {}, error() {}, debug() {} },
      budget: new SnapshotBudget({ ipCount: 100_000, sessionCount: 100_000 }, () => this.clock.now),
      gateway: {} as RoomGateway,
      options: { batchMs: BATCH_MS, retryBaseMs: 5, retryMaxMs: 20, snapshotIdleMs: 60_000, grantRecheckMs: 60_000, snapshotOps: 1_000_000, draw: (sides) => Math.ceil(sides / 2), now: () => this.clock.now, standingClock: true, idGate: false, previewSweepMs: null },
    });
    assert.ok(actor);
    this.actor = actor;
    this.#t.after(() => actor.shutdown({ code: 1012, snapshot: false }));
    await this.open();
  }

  /** Opens every socket afresh, as a page load does. */
  async open(): Promise<void> {
    for (const { conn } of this.watched?.values() ?? []) this.actor.detach(conn);
    const { members } = this.state;
    // A preview's age is read from the room's clock and its socket's together.
    const now = () => this.clock.now;
    this.dm = await ScopeClient.open(this.actor, members.dm1!, "dm", now);
    this.players = {};
    for (const id of PLAYERS) this.players[id] = await ScopeClient.open(this.actor, members[id]!, "player", now);
    this.watched = new Map<string, Socket>([
      ["P1", { sent: this.players.p1!.sent, conn: this.players.p1!.conn, read: 0 }],
      ["P2", { sent: this.players.p2!.sent, conn: this.players.p2!.conn, read: 0 }],
      ["the TV", { ...(await scopeObserver(this.actor, { memberId: "display:abcdefghijkl", role: "player", display: true })), read: 0 }],
      ["the DM's view as P1", { ...(await scopeObserver(this.actor, { memberId: "dm1", role: "dm", previewOf: "p1" })), read: 0 }],
    ]);
  }

  async restart(snapshot: boolean): Promise<void> {
    await this.actor.shutdown({ code: 1012, snapshot });
    await this.load();
  }

  /** Until nothing is queued and nothing more is stored for longer than a batch's tick. */
  async settle(): Promise<void> {
    let stored = -1;
    for (let quiet = 0; quiet < 3; ) {
      const now = this.db.stored.length;
      quiet = now === stored && this.actor.queueLength === 0 ? quiet + 1 : 0;
      stored = now;
      await delay(BATCH_MS);
    }
  }

  async take(moves: readonly (Move | null)[]): Promise<void> {
    for (const m of pictured(moves)) {
      if (m === null || "undo" in m || "redo" in m) continue;
      if ("live" in m) this.actor.ephemeral((m.who.role === "dm" ? this.dm : this.players[m.who.memberId]!).conn, { sceneId: m.sceneId, e: m.live });
      else if (m.who.memberId === "server") await this.actor.sys(m.op as ServerOnlyOp);
      else if (m.who.role === "dm") {
        const answer = await this.dm.send(m.op, m.group);
        assert.deepEqual(answer.rejects ?? [], [], `the DM's ${JSON.stringify(m.op).slice(0, 300)}`);
      }
      else await this.players[m.who.memberId]!.send(m.op, m.group);
    }
  }

  heads(): Record<HistoryScope, string | undefined> {
    const history = this.dm.history();
    return { play: history.play?.undo?.head?.id, setup: history.setup?.undo?.head?.id };
  }

  /** What each watched socket got since the last call, in order, less what the pair may differ in after a step that took `moves`. */
  frames(moves: readonly (Move | null)[]): Map<string, string[]> {
    this.#reading.heroes = heroesOf(this.state);
    return new Map([...this.watched].map(([name, socket]) => [name, this.#reading.read(name, this.#frames.texts(socket.sent.slice(socket.read, (socket.read = socket.sent.length))), onEachPage(moves))]));
  }
}

/** What one gesture on several tokens of a character leaves of its HP: what the first of its ops does. `again` where the next one would leave less or more. */
function gestureHp(state: RoomState, moves: readonly (Move | null)[]): { id: string; hp: Actor["hp"]; again: boolean } | null {
  const [first, next] = moves;
  if (!first || !("op" in first) || first.group === undefined || first.op.t !== "actor.hp" || !("tokenId" in first.op.target)) return null;
  const token = state.tokens[first.op.target.tokenId];
  if (!token || !("ref" in token.actor) || answerOf(state, first, 1).op === null) return null;
  const id = token.actor.ref;
  const hit = applyOp(state, first.op, first.who, env(1));
  if (!hit.ok) return null;
  const { hp } = hit.state.characters[id]!.actor;
  const twice = next && "op" in next && answerOf(hit.state, next, 2).op !== null ? applyOp(hit.state, next.op, next.who, env(2)) : null;
  return { id, hp, again: twice?.ok === true && JSON.stringify(twice.state.characters[id]!.actor.hp) !== JSON.stringify(hp) };
}

/** The first place where two frames part, with what stands around it. */
function firstApart(a: readonly string[], b: readonly string[]): string {
  const i = a.findIndex((text, n) => text !== b[n]);
  const [x, y] = [a[i < 0 ? a.length : i] ?? "no frame", b[i < 0 ? a.length : i] ?? "no frame"];
  let at = 0;
  while (at < x.length && x[at] === y[at]) at++;
  return `frame ${i < 0 ? a.length : i}: ...${x.slice(Math.max(0, at - 80), at + 120)} | ...${y.slice(Math.max(0, at - 80), at + 120)}`;
}

describe("the DM's own characters and hidden names on the real room", () => {
  const met = nothingMet();
  /** Who hit two tokens of a character with one gesture. */
  const hitTwo = new Set<string>();
  /** The live frames the watched sockets of the first room got. */
  let live = 0;

  // Most of a run waits for its rooms to settle, so the kinds run side by side.
  describe("each pair", { concurrency: true }, () => {
    for (const kind of KINDS) {
      test(`${kind}: each socket gets the same frames from both rooms`, async (t) => {
        for (let seed = 1; seed <= RUNS; seed++) {
          const { r, rooms, hero, apart } = roomsOf(kind, seed);
          const pair = rooms.map((state, i) => new Table(t, kind, state, i === 1));
          const settled = () => Promise.all(pair.map((table) => table.settle()));
          const same = (where: string, moves: readonly (Move | null)[] = []) => {
            const [x, y] = pair.map((table) => table.frames(moves));
            for (const [name, frames] of x!) if (frames.join("\n") !== y!.get(name)!.join("\n")) assert.fail(`${kind} seed ${seed}, ${where}, ${name}: ${firstApart(frames, y!.get(name)!)}`);
          };
          for (const table of pair) await table.load();
          await settled();
          // The ground in sight counts as explored from the first op on, so both rooms take one before any goes to one alone.
          for (const table of pair) await table.players.p1!.send({ t: "token.move", tokenId: "ana", x: 4, y: 4 });
          await settled();
          same("the opening");
          for (let step = 1; step <= STEPS; step++) {
            const at = T0 + step * 1_000;
            for (const table of pair) table.clock.now = at;
            if (chance(r, 0.12)) {
              const how = pick(r, ["reload", "restart", "restart from a snapshot"] as const);
              for (const table of pair) {
                if (how === "reload") await table.open();
                else await table.restart(how !== "restart");
              }
              await settled();
              met.endings[how] = (met.endings[how] ?? 0) + 1;
              same(`step ${step} (${how})`);
              continue;
            }
            const c = { r, kind, s: pair[0]!.state, hero, apart, n: step };
            const few = [chance(r, 0.35) ? pick(r, [...GESTURES, ...LIVE]) : pick(r, DRAWN), pick(r, DRAWN), pick(r, DRAWN)];
            const action = step === 1 ? SECOND : (few.find((name) => hasWork(name, c)) ?? few[0]!);
            if (action === SHOWS_FIRST && (kind === "which" || kind === "plain")) continue;
            const lists = movesOf(c, action, pair.map((table) => table.state), step * 100);
            if (!lists) continue;
            met.actions[action]!++;
            const before = pair.map((table) => table.heads());
            const once = pair.map((table, i) => gestureHp(table.state, lists[i]!));
            for (const [i, table] of pair.entries()) await table.take(lists[i]!);
            await settled();
            const [first] = lists[0]!;
            if (once[0]?.again && first && "who" in first) hitTwo.add(first.who.memberId);
            for (const [i, table] of pair.entries()) if (once[i]) assert.deepEqual(table.state.characters[once[i]!.id]!.actor.hp, once[i]!.hp, `${kind} seed ${seed}, step ${step}: one gesture reaches a character once`);
            if (parted(kind, pair[0]!.state, pair[1]!.state)) break;
            for (const { sent, read } of pair[0]!.watched.values()) live += sent.slice(read).filter((f) => (f as { t: string }).t === "eph").length;
            same(`step ${step} (${action})`, lists[0]);
            meets(met, kind, pair[0]!.state, new Set(Object.keys(pair[0]!.state.tokens).filter((id) => pair[0]!.players.p1!.sent.some((f) => JSON.stringify(f).includes(`"token:${id}"`))).map((id) => `token:${id}`)));
            if (lists[0]!.length > 1 || !chance(r, 0.25)) continue;
            const changed = pair.map((table, i) => SCOPES.filter((scope) => table.heads()[scope] !== before[i]![scope]));
            for (const direction of (chance(r, 0.5) ? ["undo", "redo"] : ["undo"]) as HistoryDirection[]) {
              for (const [i, table] of pair.entries()) for (const scope of changed[i]!) await table.dm.restore(scope, direction);
              await settled();
              met.actions[direction]!++;
              same(`step ${step} (${direction} of ${action})`);
            }
          }
          for (const table of pair) await table.actor.shutdown({ code: 1012, snapshot: false });
        }
      });
    }
  });

  test("a disguise's change comes in the same frame as another creature's from both rooms", async (t) => {
    const { rooms } = roomsOf("which", 1);
    const pair = rooms.map((state, i) => new Table(t, "which", state, i === 1));
    for (const table of pair) await table.load();
    for (const table of pair) await table.settle();
    const mask = Object.keys(rooms[0]!.tokens).find((id) => id.startsWith("mask"))!;
    // Both heroes are hit, so whichever of them the disguise plays, what it shows changes with the goblin's own.
    const hit: Op = { t: "actor.damageMany", hits: [{ characterId: "thorn" }, { characterId: "pike" }, { tokenId: "gob" }].map((target) => ({ target, amount: 14 })) };
    const [x, y] = await Promise.all(pair.map(async (table) => {
      table.frames([]);
      await table.take([{ who: DM, op: hit }]);
      await table.settle();
      return table.frames([]);
    }));
    assert.equal(parted("which", pair[0]!.state, pair[1]!.state), null);
    for (const [name, frames] of x!) {
      assert.deepEqual(frames, y!.get(name), name);
      const changed = frames.map((text) => ((JSON.parse(text) as { changes?: { key: string }[] }).changes ?? []).map((c) => c.key));
      assert.ok(changed.some((keys) => keys.includes(`token:${mask}`) && keys.includes("token:gob")), `${name} is told of both at once: ${JSON.stringify(changed)}`);
    }
  });

  test("the runs above met undo, redo, reloads, restarts, live frames and gestures on two tokens by the DM and by a player", () => {
    for (const name of ["undo", "redo"]) assert.ok(met.actions[name]! > 0, name);
    assert.deepEqual([...hitTwo].sort(), ["dm1", "p1"], "the DM and a player each hit two tokens at once");
    assert.ok(live > 0, "live frames reach the watched sockets");
    for (const how of ["reload", "restart", "restart from a snapshot"]) assert.ok((met.endings[how] ?? 0) > 0, how);
    assert.ok(DRAWN.filter((name) => met.actions[name]! > 0).length > DRAWN.length / 2, "half of the actions are drawn");
  });
});
