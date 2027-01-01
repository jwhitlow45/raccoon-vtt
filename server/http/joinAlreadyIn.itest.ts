import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import pg from "pg";
import { sha256 } from "#core/server/tokens.ts";
import { CLOSE } from "../rooms/connection.ts";
import { startEngine, TEST_DATABASE_URL, type Engine, type Socket, type TestClient } from "../rooms/testing.ts";

const PASSWORD = "owlbear-druid-wand";
/** More join/complete requests at once than the app's pool has connections (10, as in production). */
const REQUESTS = 12;
const POOL_MAX = 10;
/** Each request answers within this from when it was sent. */
const ANSWER_MS = 3_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(what: string, check: () => Promise<boolean> | boolean, ms = 2_000): Promise<void> {
  const end = performance.now() + ms;
  while (!(await check())) {
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

/** The backend process ids of every connection in the pool, read by holding them all at once. */
async function poolPids(pool: pg.Pool): Promise<number[]> {
  // Settled, not all-or-nothing, so a checkout that fails still leaves the ones that came to be released.
  const settled = await Promise.allSettled(Array.from({ length: POOL_MAX }, () => pool.connect()));
  const clients = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  try {
    const failed = settled.find((r) => r.status === "rejected");
    if (failed) throw failed.reason;
    return await Promise.all(clients.map(async (c) => (await c.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid));
  } finally {
    for (const c of clients) c.release();
  }
}

/**
 * Devices already in a room send join/complete, more at once than the pool
 * has connections, so every connection is held by a grant transaction
 * waiting on the room row lock. The test holds that lock on a connection
 * of its own, writes each device's grant as another tab getting in first
 * would, and lets go. Each answer must still come at once: a member read
 * under the lock would need a connection of its own, to load the room or
 * for a batch's commit, and none is free.
 */
describe("join/complete from devices already in, more at once than the pool holds", () => {
  let t: Engine;
  before(async () => {
    // The test unloads the room itself, at the moment it chooses.
    t = await startEngine({ rooms: { idleUnloadMs: 60_000 } });
    assert.equal(t.pool.options.max, POOL_MAX);
  });
  after(() => t.close());

  async function crowd(name: string): Promise<{ roomId: string; dm: TestClient; pipId: string; devices: Array<{ client: TestClient; ticket: string; sessionId: string }> }> {
    const dm = t.client();
    const { roomId } = await dm.createRoom(name);
    const pipId = await t.client().join(roomId, "Pip");
    const devices: Array<{ client: TestClient; ticket: string; sessionId: string }> = [];
    for (let i = 0; i < REQUESTS; i++) {
      const client = t.client();
      const res = await client.post(`/api/rooms/${roomId}/join`, { password: PASSWORD });
      assert.equal(res.statusCode, 200, res.body);
      assert.ok(client.token);
      const { rows } = await t.pool.query<{ id: string }>("select id from sessions where token_hash = $1", [sha256(client.token)]);
      assert.ok(rows[0]);
      devices.push({ client, ticket: res.json<{ ticket: string }>().ticket, sessionId: rows[0].id });
    }
    return { roomId, dm, pipId, devices };
  }

  /**
   * Sends every device's join/complete while the room row is locked, runs
   * `meanwhile` once every pool connection waits on the lock, then writes
   * the devices' grants and lets go. The lock must be let go within the
   * grant's 2 s lock_timeout (server/auth/admit.ts), counted from the first
   * waiter. A slower `meanwhile` makes the waiters give up with busy, and
   * the test then fails on that answer rather than on what it checks.
   */
  async function storm(room: Awaited<ReturnType<typeof crowd>>, meanwhile: () => Promise<void>): Promise<Array<{ error: string; ms: number }>> {
    // This engine's own connections, since other test runs on the same database wait on rooms too.
    const pids = await poolPids(t.pool);
    const lock = new pg.Client({ connectionString: TEST_DATABASE_URL });
    await lock.connect();
    try {
      await lock.query("begin");
      await lock.query("select 1 from rooms where id = $1 for update", [room.roomId]);
      const answers = room.devices.map(async (d) => {
        const sent = performance.now();
        const res = await d.client.post(`/api/rooms/${room.roomId}/join/complete`, { ticket: d.ticket, memberId: room.pipId });
        return { error: res.json<{ error?: string }>().error ?? String(res.statusCode), ms: performance.now() - sent };
      });
      await until("every pool connection to wait on the room lock", async () => {
        // Row lock waiters queue behind the first one, so they are counted by what they wait in, not by whom. The
        // activity view is read once per transaction unless its snapshot is cleared.
        await lock.query("select pg_stat_clear_snapshot()");
        const { rows } = await lock.query<{ n: number }>(
          "select count(*)::int as n from pg_stat_activity where datname = current_database() and pid = any($1::int[]) and wait_event_type = 'Lock' and query like 'select join_mode, player_epoch, dm_epoch from rooms where id = $1 for update'",
          [pids],
        );
        return rows[0]?.n === POOL_MAX;
      });
      await meanwhile();
      await lock.query(
        "insert into grants (session_id, room_id, member_id, role, epoch) select s, $2, $3, 'player', r.player_epoch from unnest($1::uuid[]) s, rooms r where r.id = $2",
        [room.devices.map((d) => d.sessionId), room.roomId, room.pipId],
      );
      await lock.query("commit");
      return await Promise.all(answers);
    } finally {
      await lock.query("rollback").catch(() => undefined);
      await lock.end();
    }
  }

  function assertAnswered(answers: Array<{ error: string; ms: number }>): void {
    assert.deepEqual(answers.map((a) => a.error), Array<string>(REQUESTS).fill("already_in"));
    const slowest = Math.max(...answers.map((a) => a.ms));
    assert.ok(slowest < ANSWER_MS, `the slowest answer took ${Math.round(slowest)} ms`);
  }

  test("a loaded room with a batch waiting to commit: every device hears already_in at once, and the batch lands", async () => {
    const room = await crowd("Crowd, loaded");
    const socket: Socket = await t.connect(room.roomId, room.dm);
    await socket.snapshot("c1");
    await socket.apply({ t: "log.chat", text: "settled" });
    let n = 0;
    const answers = await storm(room, async () => {
      // A batch now waits for a connection to commit, so a member read of the room waits for that commit.
      const waiting = t.pool.waitingCount;
      n = socket.op({ t: "log.chat", text: "while the joins wait" });
      await until("the batch to wait for a connection", () => t.pool.waitingCount > waiting);
    });
    assertAnswered(answers);
    await socket.next("ev", (m) => m.acks?.includes(n) ?? false, ANSWER_MS);
    socket.close();
  });

  test("an unloaded room: every device hears already_in at once, and the room loads again", async () => {
    const room = await crowd("Crowd, unloaded");
    const answers = await storm(room, async () => {
      // As a crash would, so the unload itself needs no connection.
      await t.manager.unload(room.roomId, CLOSE.evicted, false);
      assert.equal(t.manager.get(room.roomId), null);
    });
    assertAnswered(answers);
    assert.equal((await room.devices[0]!.client.me(room.roomId)).memberId, room.pipId);
  });
});
