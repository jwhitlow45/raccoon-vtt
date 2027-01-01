import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import type pg from "pg";
import yauzl from "yauzl";
import yazl from "yazl";
import type { LicenseId } from "#shared/licenses.ts";
import { STARTER_KINDS, indexWorks, starterAssetCredit, type StarterPack, type StarterUse, type StarterWork } from "#shared/starter.ts";
import { STARTER_PACKS } from "#shared/starterArt.ts";
import { STARTER_HOURLY } from "../assets/limits.ts";
import { PLAYER_PICK_FLOOR_MS, type FloorClock } from "../assets/starter.ts";
import { RoomQuota, roomStoredBytes } from "../assets/quota.ts";
import { FakeAuth, buildAssetApp, dropRooms, makeRoom, testConfig, testPool } from "../assets/app.testutil.ts";
import { solid, tempDir } from "../assets/images.testutil.ts";
import type { ExportManifest } from "../rooms/exportRoom.ts";
import { startEngine, tmpLeftovers, type Engine } from "../rooms/testing.ts";

/**
 * Starter picks (docs/design/design-v1-starter-art.md 5 and 12.10): the route that
 * copies a shipped work into a room, its refusals, the quota it never
 * counts toward, and a pick's way through a room export and import. The
 * tests build a small catalog of their own over files they make, so they
 * never depend on the shipped packs, and one more runs against those once
 * the build has written them.
 */

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

type Fixture = { packs: StarterPack[]; root: string; files: Record<string, Buffer>; cleanup(): Promise<void> };

/**
 * A pack of five works over fresh bytes each run: a token and handout
 * portrait, a map with a drawn grid, a public domain handout, a work
 * whose file is not the one the catalog pins, one whose file is missing,
 * and a stamp, which a pick never copies.
 */
async function starterFixture(): Promise<Fixture> {
  const { dir, cleanup } = await tempDir("rvtt-starter-");
  const folder = join(dir, "starter", "test-pack");
  await mkdir(folder, { recursive: true });
  const color = () => `#${randomBytes(3).toString("hex")}`;
  const files: Record<string, Buffer> = {
    knight: await solid(300, 300, color()).png().toBuffer(),
    inn: await solid(1000, 800, color()).png().toBuffer(),
    scroll: await solid(400, 600, color()).png().toBuffer(),
    changed: await solid(200, 200, color()).png().toBuffer(),
  };
  for (const [name, data] of Object.entries(files)) await writeFile(join(folder, `${name}.png`), data);
  const work = (name: string, uses: StarterUse[], size: [number, number], license: LicenseId, over: Partial<StarterWork> = {}): StarterWork => ({
    key: `test-pack/${name}`,
    id: `TP-${name}`,
    name,
    category: "Tests",
    tags: [],
    uses,
    file: `/starter/test-pack/${name}.png`,
    sha256: files[name] ? sha(files[name]) : "00".repeat(32),
    width: size[0],
    height: size[1],
    bytes: files[name]?.length ?? 1,
    original: { width: size[0] * 2, height: size[1] * 2 },
    credit: { title: `The ${name}`, author: "An Artist", source: `https://example.com/${name}`, license, changes: "Resized to half its size." },
    ...over,
  });
  const pack: StarterPack = {
    id: "test-pack",
    title: "Test pack",
    author: "An Artist",
    page: "https://example.com/pack",
    wayback: "https://web.archive.org/web/2020/https://example.com/pack",
    licenses: ["CC-BY-4.0", "public-domain-dedication"],
    changes: "Resized.",
    attribution: "Art by An Artist",
    works: [
      work("knight", ["token", "handout"], [300, 300], "CC-BY-4.0"),
      work("inn", ["map"], [1000, 800], "CC-BY-4.0", { grid: { cellPx: 50, originPx: { x: 12, y: 30 } }, gridColor: "#000000" }),
      work("scroll", ["handout"], [400, 600], "public-domain-dedication"),
      work("changed", ["token"], [200, 200], "CC-BY-4.0", { sha256: sha(Buffer.from("not these bytes")) }),
      work("missing", ["token"], [64, 64], "CC-BY-4.0"),
      work("bench", ["stamp"], [128, 128], "CC0-1.0", { file: "/stamps/test-pack-bench.webp", stamp: { key: "test-pack-bench", w: 1, h: 1 } }),
    ],
  };
  return { packs: [pack], root: dir, files, cleanup };
}

let pool: pg.Pool;
let dir: string;
let cleanupDir: () => Promise<void>;
let fixture: Fixture;
let auth: FakeAuth;
let app: FastifyInstance;
const rooms: string[] = [];

before(async () => {
  pool = await testPool();
  ({ dir, cleanup: cleanupDir } = await tempDir());
  fixture = await starterFixture();
  auth = new FakeAuth();
  app = await buildAssetApp({ pool, config: testConfig(dir), auth, options: { starter: { packs: fixture.packs, root: fixture.root } } });
});

after(async () => {
  await app.close();
  await dropRooms(pool, rooms);
  await pool.end();
  await cleanupDir();
  await fixture.cleanup();
});

async function room(opts: Parameters<typeof makeRoom>[1] = {}): Promise<string> {
  const id = await makeRoom(pool, opts);
  rooms.push(id);
  return id;
}

let ipCounter = 0;
function freshIp(): string {
  ipCounter++;
  return `starter-${process.pid}-${ipCounter}`;
}

function pick(target: FastifyInstance, roomId: string, who: { headers: Record<string, string> }, body: unknown) {
  return target.inject({
    method: "POST",
    url: `/api/rooms/${roomId}/assets/starter`,
    headers: { "content-type": "application/json", "cf-connecting-ip": freshIp(), ...who.headers },
    payload: JSON.stringify(body),
  });
}

function found(key: string) {
  const work = indexWorks(fixture.packs).get(key);
  assert.ok(work, key);
  return work;
}

async function rowsOf(roomId: string) {
  const { rows } = await pool.query<{ id: string; kind: string; starter: string | null; credit: unknown; sha256: Buffer }>(
    "select id, kind, starter, credit, sha256 from assets where room_id = $1 order by created_at, id",
    [roomId],
  );
  return rows;
}

describe("a starter pick's refusals", () => {
  test("a room id of the wrong shape is a 404", async () => {
    const res = await pick(app, "not-a-room", { headers: {} }, { work: "test-pack/knight", kind: "token" });
    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "not_found" });
  });

  test("a caller with no grant for the room is refused", async () => {
    const roomId = await room();
    auth.allow(roomId, "dm");
    const elsewhere = await room();
    const stranger = auth.allow(elsewhere, "dm");
    for (const who of [{ headers: {} }, stranger]) {
      const res = await pick(app, roomId, who, { work: "test-pack/knight", kind: "token" });
      assert.equal(res.statusCode, 403);
      assert.deepEqual(res.json(), { error: "forbidden" });
    }
    assert.deepEqual(await rowsOf(roomId), []);
  });

  test("a work key of the wrong shape is a 400", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    for (const work of ["knight", "Test-Pack/knight", "test-pack/../knight", "../test-pack/knight", "test-pack/knight.png", "", 42]) {
      const res = await pick(app, roomId, dm, { work, kind: "token" });
      assert.equal(res.statusCode, 400, String(work));
      assert.deepEqual(res.json(), { error: "bad_request" });
    }
    assert.equal((await pick(app, roomId, dm, { work: "test-pack/knight", kind: "stamp" })).statusCode, 400);
    assert.equal((await pick(app, roomId, dm, { work: "test-pack/knight", kind: "thumb" })).statusCode, 400);
  });

  test("a work the catalog does not have is a 404", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const res = await pick(app, roomId, dm, { work: "test-pack/owlbear", kind: "token" });
    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { error: "not_found" });
  });

  test("a kind that is not among the work's uses is a 400", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const res = await pick(app, roomId, dm, { work: "test-pack/knight", kind: "map" });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { error: "bad_request" });
    assert.deepEqual(await rowsOf(roomId), []);
  });

  test("a stamp-only work is never copied in, as any kind", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    for (const kind of STARTER_KINDS) {
      const res = await pick(app, roomId, dm, { work: "test-pack/bench", kind });
      assert.equal(res.statusCode, 400, kind);
    }
    assert.deepEqual(await rowsOf(roomId), []);
  });

  test("a player may not pick a map", async () => {
    const roomId = await room();
    const player = auth.allow(roomId, "player");
    const res = await pick(app, roomId, player, { work: "test-pack/inn", kind: "map" });
    assert.equal(res.statusCode, 403);
    assert.deepEqual(res.json(), { error: "forbidden" });
  });

  test("a player may not pick a handout", async () => {
    const roomId = await room();
    const player = auth.allow(roomId, "player");
    for (const work of ["test-pack/scroll", "test-pack/knight"]) {
      const res = await pick(app, roomId, player, { work, kind: "handout" });
      assert.equal(res.statusCode, 403, work);
    }
    assert.deepEqual(await rowsOf(roomId), []);
  });

  test("a read-only room takes no pick", async () => {
    const roomId = await room({ readOnly: true });
    const dm = auth.allow(roomId, "dm");
    const res = await pick(app, roomId, dm, { work: "test-pack/knight", kind: "token" });
    assert.equal(res.statusCode, 409);
    assert.deepEqual(res.json(), { error: "read_only" });
  });

  test("a pick spends an hourly budget of its own, and is refused once it is spent", async () => {
    const roomId = await room();
    const player = auth.allow(roomId, "player");
    const checks = app.assets.starterHourlyChecks(player.sessionId, "x", roomId).slice(0, 1);
    for (let i = 0; i < STARTER_HOURLY.session; i++) app.assets.hourly.record(checks);
    const res = await pick(app, roomId, player, { work: "test-pack/knight", kind: "token" });
    assert.equal(res.statusCode, 429);
    assert.ok(Number(res.headers["retry-after"]) > 0);
    assert.deepEqual(await rowsOf(roomId), []);
  });

  test("a pick never spends the upload budget, and with that budget spent a pick still goes", async () => {
    const roomId = await room();
    const player = auth.allow(roomId, "player");
    const uploads = app.assets.hourlyChecks(player.sessionId, "x", roomId, "token").slice(0, 1);
    for (let i = 0; i < 30; i++) app.assets.hourly.record(uploads);
    const res = await pick(app, roomId, player, { work: "test-pack/knight", kind: "token" });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(app.assets.hourly.retryAfter(app.assets.starterHourlyChecks(player.sessionId, "x", roomId).slice(0, 1)), 0);
  });

  test("a player's pick spends the budget held work or fresh, so a player at the budget is refused alike for both", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    assert.equal((await pick(app, roomId, dm, { work: "test-pack/knight", kind: "token" })).statusCode, 200, "the DM picks the knight, so the room holds it");
    const player = auth.allow(roomId, "player");
    const checks = app.assets.starterHourlyChecks(player.sessionId, "x", roomId).slice(0, 1);
    for (let i = 1; i < STARTER_HOURLY.session; i++) app.assets.hourly.record(checks);
    // One left: the held knight takes it, as a fresh copy would.
    assert.equal((await pick(app, roomId, player, { work: "test-pack/knight", kind: "token" })).statusCode, 200);
    // At the budget, the held knight and a work the room never held ("changed", which a pick would otherwise copy) answer alike.
    const refusal = async (work: string) => {
      const res = await pick(app, roomId, player, { work, kind: "token" });
      return { status: res.statusCode, body: res.json() as unknown, connection: res.headers.connection, retryAfter: Number(res.headers["retry-after"]) };
    };
    const held = await refusal("test-pack/knight");
    const fresh = await refusal("test-pack/changed");
    assert.equal(held.status, 429);
    assert.deepEqual({ ...fresh, retryAfter: 0 }, { ...held, retryAfter: 0 });
    // The same budget's wait, read a few ms apart, which may cross a second.
    assert.ok(held.retryAfter > 0 && Math.abs(fresh.retryAfter - held.retryAfter) <= 1, JSON.stringify({ held, fresh }));
    assert.equal((await rowsOf(roomId)).length, 1);
  });

  test("a DM's pick of a work the room already holds as that kind spends nothing, even with the pick budget spent", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    assert.equal((await pick(app, roomId, dm, { work: "test-pack/knight", kind: "token" })).statusCode, 200);
    // The first pick spent one, and this spends the rest of the session's budget.
    const checks = app.assets.starterHourlyChecks(dm.sessionId, "x", roomId).slice(0, 1);
    for (let i = 1; i < STARTER_HOURLY.session; i++) app.assets.hourly.record(checks);
    for (let i = 0; i < 2; i++) {
      const again = await pick(app, roomId, dm, { work: "test-pack/knight", kind: "token" });
      assert.equal(again.statusCode, 200, again.body);
    }
    // The same work as another kind makes a new image, so the spent budget refuses it.
    assert.equal((await pick(app, roomId, dm, { work: "test-pack/knight", kind: "handout" })).statusCode, 429);
    assert.equal((await rowsOf(roomId)).length, 1);
  });

  test("a pick takes an intake slot as an upload does, and is refused while none is free", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const held = [1, 2, 3].map((i) => app.assets.slots.tryAcquire({ kind: "upload", roomId: `HOLDST0${i}`, ip: `hs${i}`, sessionId: `hs${i}`, pinned: false }));
    try {
      const res = await pick(app, roomId, dm, { work: "test-pack/knight", kind: "token" });
      assert.equal(res.statusCode, 503);
      assert.ok(Number(res.headers["retry-after"]) > 0);
    } finally {
      for (const release of held) release?.();
    }
    assert.equal(app.assets.slots.inUse, 0);
  });

  test("a body with a field besides the work and the kind, such as a credit or a file, is a 400 and stores nothing", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const extras: Record<string, unknown>[] = [
      { credit: { title: "Mine", creator: "Me", license: "cc0", landingUrl: "https://example.com/me", attribution: "Mine", originalWidth: 1, originalHeight: 1 } },
      { file: "/starter/test-pack/inn.png" },
      { sha256: "ab".repeat(32) },
    ];
    for (const extra of extras) {
      const res = await pick(app, roomId, dm, { work: "test-pack/knight", kind: "token", ...extra });
      assert.equal(res.statusCode, 400, Object.keys(extra)[0]);
      assert.deepEqual(res.json(), { error: "bad_request" });
    }
    assert.deepEqual(await rowsOf(roomId), []);
  });
});

describe("a player's pick waits out a floor, so its timing never tells what the room holds", () => {
  /** A clock that stands still unless `step` moves it on each reading, and records what the route waits. */
  function stillClock(step = 0): FloorClock & { waits: number[] } {
    let at = 0;
    const waits: number[] = [];
    return {
      waits,
      now: () => (at += step),
      wait: async (ms) => {
        waits.push(ms);
      },
    };
  }

  async function timedApp(clock: FloorClock): Promise<FastifyInstance> {
    return buildAssetApp({ pool, config: testConfig(dir), auth, options: { starter: { packs: fixture.packs, root: fixture.root }, pickClock: clock } });
  }

  test("a player's fresh pick and a pick of the same work once held both wait the floor, and the DM's waits nothing", async () => {
    const clock = stillClock();
    const timed = await timedApp(clock);
    try {
      const roomId = await room();
      const dm = auth.allow(roomId, "dm");
      for (const who of [auth.allow(roomId, "player"), auth.allow(roomId, "player")]) {
        const res = await pick(timed, roomId, who, { work: "test-pack/knight", kind: "token" });
        assert.equal(res.statusCode, 200, res.body);
      }
      assert.deepEqual(clock.waits, [PLAYER_PICK_FLOOR_MS, PLAYER_PICK_FLOOR_MS], "the fresh copy, then the held work");
      for (const work of ["test-pack/knight", "test-pack/scroll"]) {
        const res = await pick(timed, roomId, dm, { work, kind: work === "test-pack/knight" ? "token" : "handout" });
        assert.equal(res.statusCode, 200, res.body);
      }
      assert.equal(clock.waits.length, 2, "the DM's held and fresh picks keep the fast path");
      assert.equal((await rowsOf(roomId)).length, 2);
    } finally {
      await timed.close();
    }
  });

  test("a pick that already took the floor answers at once", async () => {
    const clock = stillClock(PLAYER_PICK_FLOOR_MS);
    const timed = await timedApp(clock);
    try {
      const roomId = await room();
      const res = await pick(timed, roomId, auth.allow(roomId, "player"), { work: "test-pack/knight", kind: "token" });
      assert.equal(res.statusCode, 200, res.body);
      assert.deepEqual(clock.waits, []);
    } finally {
      await timed.close();
    }
  });

  test("a refused pick answers without the wait", async () => {
    const clock = stillClock();
    const timed = await timedApp(clock);
    try {
      const roomId = await room();
      const res = await pick(timed, roomId, auth.allow(roomId, "player"), { work: "test-pack/inn", kind: "map" });
      assert.equal(res.statusCode, 403);
      assert.deepEqual(clock.waits, []);
    } finally {
      await timed.close();
    }
  });

  /** A clock whose first wait stays open until the test opens it, so a request can be caught inside its floor. Later waits end at once. */
  function gateClock(): FloorClock & { opens: Array<() => void> } {
    const opens: Array<() => void> = [];
    return { opens, now: () => 0, wait: () => (opens.length > 0 ? Promise.resolve() : new Promise<void>((open) => opens.push(open))) };
  }

  async function until(what: string, check: () => boolean): Promise<void> {
    for (let i = 0; i < 1000 && !check(); i++) await new Promise((r) => setTimeout(r, 5));
    assert.ok(check(), what);
  }

  /** What a player can read of an answer: its status, its body as far as it is not an id, and its headers that matter. */
  function seen(res: { statusCode: number; headers: Record<string, unknown>; json(): unknown }) {
    const body = res.json() as Record<string, unknown>;
    const { id: _id, ...rest } = body;
    return { status: res.statusCode, body: rest, retryAfter: res.headers["retry-after"], connection: res.headers.connection };
  }

  test("a second pick sent while a player's first waits out its floor is refused alike, held work or fresh, since the first keeps its slot", async () => {
    const outcomes: Record<string, unknown> = {};
    for (const held of [true, false]) {
      const clock = gateClock();
      const timed = await timedApp(clock);
      try {
        const roomId = await room();
        if (held) assert.equal((await pick(timed, roomId, auth.allow(roomId, "dm"), { work: "test-pack/knight", kind: "token" })).statusCode, 200);
        const player = auth.allow(roomId, "player");
        // One device: the same session and address for both picks.
        const device = { headers: { ...player.headers, "cf-connecting-ip": freshIp() } };
        const first = pick(timed, roomId, device, { work: "test-pack/knight", kind: "token" });
        await until("the first pick reaches its floor", () => clock.opens.length === 1);
        const second = await pick(timed, roomId, device, { work: "test-pack/knight", kind: "token" });
        for (const open of clock.opens) open();
        const answered = await first;
        outcomes[held ? "held" : "fresh"] = { first: answered.statusCode, firstBody: seen(answered).body, second: seen(second) };
      } finally {
        await timed.close();
      }
    }
    assert.deepEqual(outcomes.held, outcomes.fresh, JSON.stringify(outcomes));
    assert.deepEqual((outcomes.held as { second: { status: number } }).second.status, 503);
  });

  test("from a player's pick until its answer, their library and the image's address show the same for a held work and a fresh one, and both take the pick once it answers", async () => {
    const seenBy: Record<string, unknown> = {};
    for (const held of [true, false]) {
      const clock = gateClock();
      const timed = await timedApp(clock);
      try {
        const roomId = await room();
        if (held) assert.equal((await pick(timed, roomId, auth.allow(roomId, "dm"), { work: "test-pack/knight", kind: "token" })).statusCode, 200);
        const player = auth.allow(roomId, "player");
        const library = async () => ((await timed.inject({ method: "GET", url: `/api/rooms/${roomId}/assets`, headers: player.headers })).json() as { assets: { id: string }[] }).assets.map((a) => a.id);
        const file = async (id: string) => (await timed.inject({ method: "GET", url: `/api/assets/${id}/full`, headers: player.headers })).statusCode;
        const rowIds = async () => (await pool.query<{ id: string }>("select id from assets where room_id = $1", [roomId])).rows.map((r) => r.id);
        const before = await library();
        const answer = pick(timed, roomId, player, { work: "test-pack/knight", kind: "token" });
        // Polled over and over while the pick copies or reuses, then once more inside its floor.
        const polled = new Set<string>();
        const files = new Set<number>();
        while (clock.opens.length === 0) {
          for (const id of await library()) polled.add(id);
          for (const id of await rowIds()) files.add(await file(id));
          await new Promise((r) => setTimeout(r, 2));
        }
        const [id] = await rowIds();
        assert.ok(id);
        for (const x of await library()) polled.add(x);
        files.add(await file(id));
        for (const open of clock.opens) open();
        const res = await answer;
        assert.equal(res.statusCode, 200, res.body);
        assert.equal((res.json() as { id: string }).id, id);
        const after = { library: (await library()).map((x) => (x === id ? "the pick" : x)), file: await file(id) };
        seenBy[held ? "held" : "fresh"] = { before, during: { library: [...polled], files: [...files] }, after };
      } finally {
        await timed.close();
      }
    }
    assert.deepEqual(seenBy.held, seenBy.fresh, JSON.stringify(seenBy));
    assert.deepEqual(seenBy.fresh, { before: [], during: { library: [], files: [404] }, after: { library: ["the pick"], file: 200 } });
  });

  test("a full processing queue refuses a player's pick alike, held work or fresh, and the DM's pick of a held work still goes", async () => {
    const timed = await timedApp(stillClock());
    // Each job starts only once the one before ends, so one gate holds them all.
    let open = () => {};
    const gate = new Promise<void>((done) => (open = done));
    const blockers: Promise<unknown>[] = [];
    try {
      const heldRoom = await room();
      const dm = auth.allow(heldRoom, "dm");
      assert.equal((await pick(timed, heldRoom, dm, { work: "test-pack/knight", kind: "token" })).statusCode, 200);
      for (let i = 0; i < timed.assets.queue.maxJobs; i++) blockers.push(timed.assets.queue.run(() => gate));
      const freshRoom = await room();
      const held = await pick(timed, heldRoom, auth.allow(heldRoom, "player"), { work: "test-pack/knight", kind: "token" });
      const fresh = await pick(timed, freshRoom, auth.allow(freshRoom, "player"), { work: "test-pack/knight", kind: "token" });
      assert.equal(held.statusCode, 503, held.body);
      assert.deepEqual(seen(fresh), seen(held));
      assert.equal((await pick(timed, heldRoom, dm, { work: "test-pack/knight", kind: "token" })).statusCode, 200, "the DM's held pick needs no turn in the queue");
    } finally {
      open();
      await Promise.all(blockers);
      await timed.close();
    }
  });

  test("a player's pick that fails after taking its slot still waits out the floor", async () => {
    const clock = stillClock();
    const timed = await timedApp(clock);
    try {
      const roomId = await room();
      // The shipped file is not the one the catalog pins, so the copy fails.
      const res = await pick(timed, roomId, auth.allow(roomId, "player"), { work: "test-pack/changed", kind: "token" });
      assert.equal(res.statusCode, 500);
      assert.deepEqual(clock.waits, [PLAYER_PICK_FLOOR_MS]);
    } finally {
      await timed.close();
    }
  });

  test("a player's pick of a held work, and their upload of bytes the room held, list first in their library, as new ones do", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const player = auth.allow(roomId, "player");
    const put = (who: { headers: Record<string, string> }, png: Buffer) =>
      app.inject({ method: "PUT", url: `/api/rooms/${roomId}/assets?kind=token`, headers: { "content-type": "image/png", "cf-connecting-ip": freshIp(), ...who.headers }, payload: png });
    const idOf = (res: { json(): unknown }) => (res.json() as { id: string }).id;
    // The DM picks the knight and uploads a picture, before the player adds anything.
    assert.equal((await pick(app, roomId, dm, { work: "test-pack/knight", kind: "token" })).statusCode, 200);
    const shared = await solid(64, 64, "#994411").png().toBuffer();
    assert.equal((await put(dm, shared)).statusCode, 200);
    // Then the player uploads a portrait of their own, then picks the knight and uploads the DM's picture, both rows the room held.
    const portrait = await put(player, await solid(64, 64, "#336699").png().toBuffer());
    assert.equal(portrait.statusCode, 200, portrait.body);
    const picked = await pick(app, roomId, player, { work: "test-pack/knight", kind: "token" });
    assert.equal(picked.statusCode, 200, picked.body);
    const reused = await put(player, shared);
    assert.equal(reused.statusCode, 200, reused.body);
    const listed = await app.inject({ method: "GET", url: `/api/rooms/${roomId}/assets`, headers: player.headers });
    const ids = (listed.json() as { assets: { id: string }[] }).assets.map((a) => a.id);
    assert.deepEqual(ids, [idOf(reused), idOf(picked), idOf(portrait)], "newest first, by when the player added each");
    // The DM's library keeps the room's order: the portrait, the only row made last, leads.
    const dmListed = await app.inject({ method: "GET", url: `/api/rooms/${roomId}/assets`, headers: dm.headers });
    assert.equal((dmListed.json() as { assets: { id: string }[] }).assets[0]?.id, idOf(portrait));
  });

  test("an uploader row from before added_at takes its image's created_at, so an older library keeps its order", async () => {
    const roomId = await room();
    const player = auth.allow(roomId, "player");
    const res = await app.inject({ method: "PUT", url: `/api/rooms/${roomId}/assets?kind=token`, headers: { "content-type": "image/png", "cf-connecting-ip": freshIp(), ...player.headers }, payload: await solid(48, 48, "#123456").png().toBuffer() });
    assert.equal(res.statusCode, 200, res.body);
    const id = (res.json() as { id: string }).id;
    // In a transaction rolled back after, so the shared database never keeps the column as it stood before the migration.
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("alter table asset_uploaders alter column added_at drop not null");
      await client.query("update asset_uploaders set added_at = null where asset_id = $1", [id]);
      await client.query("update assets set created_at = now() - interval '3 days' where id = $1", [id]);
      // What a start runs.
      await client.query(await readFile(new URL("../../db/schema.sql", import.meta.url), "utf8"));
      const { rows } = await client.query<{ same: boolean; old: boolean }>(
        "select u.added_at = a.created_at as same, u.added_at < now() - interval '2 days' as old from asset_uploaders u join assets a on a.id = u.asset_id where a.id = $1",
        [id],
      );
      assert.deepEqual(rows, [{ same: true, old: true }]);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});

describe("a starter pick", () => {
  test("copies the work in with the catalog's credit and its mark, which both listings carry", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const player = auth.allow(roomId, "player");
    const res = await pick(app, roomId, player, { work: "test-pack/knight", kind: "token" });
    assert.equal(res.statusCode, 200, res.body);
    const body = res.json();
    assert.deepEqual(Object.keys(body).sort(), ["credit", "height", "id", "kind", "sha256", "starter", "variants", "width"]);
    assert.equal(body.sha256, sha(fixture.files.knight!));
    assert.equal(body.kind, "token");
    assert.equal(body.starter, "test-pack/knight");
    assert.deepEqual([body.width, body.height], [300, 300]);
    const credit = starterAssetCredit(found("test-pack/knight"));
    assert.deepEqual(body.credit, credit);
    assert.equal(credit.attribution, "Art by An Artist");
    assert.equal(credit.changes, "Resized to half its size. Converted to WebP for this room.");

    const [row] = await rowsOf(roomId);
    assert.ok(row);
    assert.equal(row.starter, "test-pack/knight");
    assert.deepEqual(row.credit, credit);
    // The bytes stored are the shipped file's, which the catalog pins.
    assert.equal(row.sha256.toString("hex"), sha(fixture.files.knight!));
    const uploaders = await pool.query<{ member_id: string }>("select member_id from asset_uploaders where asset_id = $1", [row.id]);
    assert.deepEqual(uploaders.rows.map((r) => r.member_id), [player.memberId]);

    for (const who of [dm, player]) {
      const listed = (await app.inject({ url: `/api/rooms/${roomId}/assets`, headers: who.headers })).json().assets;
      assert.equal(listed.length, 1);
      assert.equal(listed[0].starter, "test-pack/knight");
      assert.equal(listed[0].sha256, sha(fixture.files.knight!), "a pick's file, for a client to check its catalog against");
      assert.deepEqual(listed[0].credit, credit);
    }
    // The picker reads it as it reads an upload.
    assert.equal((await app.inject({ url: `/api/assets/${body.id}/full`, headers: player.headers })).statusCode, 200);
    assert.deepEqual(await tmpLeftovers(join(dir, "tmp")), []);
  });

  test("the credit stored is the catalog's, whatever a request might say, and a public domain work names its dedication", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const forged = { title: "Mine", creator: "Me", license: "cc0", landingUrl: "https://example.com/me", attribution: "Mine", originalWidth: 1, originalHeight: 1 };
    assert.equal((await pick(app, roomId, dm, { work: "test-pack/scroll", kind: "handout", credit: forged })).statusCode, 400);
    const res = await pick(app, roomId, dm, { work: "test-pack/scroll", kind: "handout" });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().created, true);
    const [row] = await rowsOf(roomId);
    assert.deepEqual(row?.credit, starterAssetCredit(found("test-pack/scroll")));
    const stored = row?.credit as { license: string; licenseVersion?: string; landingUrl: string };
    assert.equal(stored.license, "public-domain");
    assert.equal(stored.licenseVersion, undefined);
    assert.equal(stored.landingUrl, "https://web.archive.org/web/2020/https://example.com/pack", "the snapshot where the dedication can be read");
  });

  test("a map answers the catalog's grid, origin and all, and is made with every map variant", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const res = await pick(app, roomId, dm, { work: "test-pack/inn", kind: "map" });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().cellPx, 50);
    assert.deepEqual(res.json().originPx, { x: 12, y: 30 });
    assert.deepEqual(res.json().variants, ["full", "mobile", "thumb"]);
    assert.deepEqual([res.json().width, res.json().height], [1000, 800]);
  });

  test("lies outside the quota: a room at its quota can still pick, and its stored bytes do not grow", async () => {
    const quotaDir = await tempDir();
    const small = await buildAssetApp({
      pool,
      config: testConfig(quotaDir.dir, { ROOM_QUOTA_MB: "1" }),
      auth,
      options: { starter: { packs: fixture.packs, root: fixture.root } },
    });
    try {
      const roomId = await room();
      const dm = auth.allow(roomId, "dm");
      // A row standing for images the room already holds, past its 1 MiB.
      await pool.query(
        `insert into assets (id, room_id, sha256, kind, pipeline, width, height, bytes, variants) values ($1, $2, $3, 'token', 1, 1, 1, $4, '{full}')`,
        [randomUUID(), roomId, randomBytes(32), 2 * 1024 * 1024],
      );
      const before = await roomStoredBytes(pool, roomId);
      const upload = await small.inject({
        method: "PUT",
        url: `/api/rooms/${roomId}/assets?kind=token`,
        headers: { "content-type": "image/png", "cf-connecting-ip": freshIp(), ...dm.headers },
        payload: await solid(40, 40, "#123456").png().toBuffer(),
      });
      assert.equal(upload.statusCode, 413);
      for (const [work, kind] of [["test-pack/knight", "token"], ["test-pack/inn", "map"], ["test-pack/knight", "handout"]] as const) {
        const res = await pick(small, roomId, dm, { work, kind });
        assert.equal(res.statusCode, 200, `${work} ${kind}: ${res.body}`);
      }
      assert.equal(await roomStoredBytes(pool, roomId), before);
      assert.equal(small.assets.quota.reservedBytes(roomId), 0);
      const marked = (await rowsOf(roomId)).filter((r) => r.starter !== null);
      assert.equal(marked.length, 3);
    } finally {
      await small.close();
      await quotaDir.cleanup();
    }
  });

  test("a second pick of the work as the same kind reuses the row, adds the picker, and answers the same", async () => {
    const roomId = await room();
    const first = auth.allow(roomId, "player");
    const second = auth.allow(roomId, "player");
    const a = await pick(app, roomId, first, { work: "test-pack/knight", kind: "token" });
    const b = await pick(app, roomId, second, { work: "test-pack/knight", kind: "token" });
    assert.equal(a.statusCode, 200, a.body);
    assert.equal(b.statusCode, 200, b.body);
    assert.equal(a.body, b.body);
    const rows = await rowsOf(roomId);
    assert.equal(rows.length, 1);
    const uploaders = await pool.query<{ member_id: string }>("select member_id from asset_uploaders where asset_id = $1 order by member_id", [a.json().id]);
    assert.deepEqual(uploaders.rows.map((r) => r.member_id).sort(), [first.memberId, second.memberId].sort());
    // The same work as another kind is a row of its own.
    const dm = auth.allow(roomId, "dm");
    const handout = await pick(app, roomId, dm, { work: "test-pack/knight", kind: "handout" });
    assert.equal(handout.statusCode, 200, handout.body);
    assert.notEqual(handout.json().id, a.json().id);
    assert.equal((await rowsOf(roomId)).length, 2);
  });

  test("a pick of a work the room holds answers from its row, reading no shipped file, exactly as the pick that made it", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    const first = await pick(app, roomId, dm, { work: "test-pack/inn", kind: "map" });
    assert.equal(first.statusCode, 200, first.body);
    assert.deepEqual([first.json().cellPx, first.json().originPx, first.json().sha256], [50, { x: 12, y: 30 }, sha(fixture.files.inn!)]);
    // With the shipped file gone, a copy would fail as a broken build (500), so a 200 here never read it.
    const path = join(fixture.root, "starter", "test-pack", "inn.png");
    await rm(path);
    try {
      const player = auth.allow(roomId, "player");
      const again = await pick(app, roomId, dm, { work: "test-pack/inn", kind: "map" });
      assert.equal(again.statusCode, 200, again.body);
      assert.equal(again.body, first.body);
      assert.deepEqual(await tmpLeftovers(join(dir, "tmp")), []);
      // The role rule still comes first: a map the room holds is no more a player's to pick.
      assert.equal((await pick(app, roomId, player, { work: "test-pack/inn", kind: "map" })).statusCode, 403);
      // A player's held pick still makes them an uploader of the row, which is their read access to it.
      const token = await pick(app, roomId, dm, { work: "test-pack/knight", kind: "token" });
      const theirs = await pick(app, roomId, player, { work: "test-pack/knight", kind: "token" });
      assert.equal(theirs.body, token.body);
      const uploaders = await pool.query<{ member_id: string }>("select member_id from asset_uploaders where asset_id = $1", [token.json().id]);
      assert.ok(uploaders.rows.some((r) => r.member_id === player.memberId));
    } finally {
      await writeFile(path, fixture.files.inn!);
    }
  });

  test("an upload of the same bytes the room already holds stays an upload, counted, and the pick answers as a pick", async () => {
    const roomId = await room();
    const player = auth.allow(roomId, "player");
    const upload = await app.inject({
      method: "PUT",
      url: `/api/rooms/${roomId}/assets?kind=token`,
      headers: { "content-type": "image/png", "cf-connecting-ip": freshIp(), ...player.headers },
      payload: fixture.files.knight!,
    });
    assert.equal(upload.statusCode, 200, upload.body);
    const stored = await roomStoredBytes(pool, roomId);
    const res = await pick(app, roomId, auth.allow(roomId, "player"), { work: "test-pack/knight", kind: "token" });
    assert.equal(res.statusCode, 200, res.body);
    assert.equal(res.json().id, upload.json().id);
    assert.equal(res.json().starter, "test-pack/knight");
    const [row] = await rowsOf(roomId);
    assert.equal(row?.starter, null);
    // The same bytes are that work under that license, so the row gains the catalog's credit, as an Openverse pick's reuse does.
    assert.deepEqual(row?.credit, starterAssetCredit(found("test-pack/knight")));
    assert.equal(await roomStoredBytes(pool, roomId), stored);
    const listed = (await app.inject({ url: `/api/rooms/${roomId}/assets`, headers: player.headers })).json().assets;
    assert.deepEqual([listed[0].starter, listed[0].sha256], [undefined, undefined], "an upload lists no mark and no hash");
  });

  test("a shipped file that is not the catalog's is refused with a 500, and nothing is stored", async () => {
    const roomId = await room();
    const dm = auth.allow(roomId, "dm");
    for (const work of ["test-pack/changed", "test-pack/missing"]) {
      const res = await pick(app, roomId, dm, { work, kind: "token" });
      assert.equal(res.statusCode, 500, work);
      assert.deepEqual(res.json(), { error: "internal" });
    }
    assert.deepEqual(await rowsOf(roomId), []);
    assert.deepEqual(await tmpLeftovers(join(dir, "tmp")), []);
    assert.equal(app.assets.slots.inUse, 0);
  });
});

describe("the shipped catalog", () => {
  const copyable = STARTER_KINDS.flatMap((kind) => {
    const work = STARTER_PACKS.flatMap((p) => p.works).find((w) => (w.uses as readonly string[]).includes(kind));
    return work ? [{ kind, work }] : [];
  });

  test(
    "a pick of a shipped work of each kind copies the server's own file in",
    { skip: copyable.length === 0 ? "the catalog is empty until the build fills it" : false },
    async () => {
      const shippedDir = await tempDir();
      const shipped = await buildAssetApp({ pool, config: testConfig(shippedDir.dir), auth });
      try {
        const roomId = await room();
        const dm = auth.allow(roomId, "dm");
        for (const { kind, work } of copyable) {
          const res = await pick(shipped, roomId, dm, { work: work.key, kind });
          assert.equal(res.statusCode, 200, `${work.key} ${kind}: ${res.body}`);
          assert.equal(res.json().starter, work.key);
        }
        const rows = await rowsOf(roomId);
        for (const { work } of copyable) assert.ok(rows.some((r) => r.sha256.toString("hex") === work.sha256), work.key);
      } finally {
        await shipped.close();
        await shippedDir.cleanup();
      }
    },
  );
});

// ---------------------------------------------------------------- export and import

async function unzip(buffer: Buffer): Promise<Map<string, Buffer>> {
  const zip = await yauzl.fromBufferPromise(buffer);
  const out = new Map<string, Buffer>();
  for await (const entry of zip.eachEntry()) {
    const stream = await zip.openReadStreamPromise(entry);
    const chunks: Buffer[] = [];
    for await (const chunk of stream as AsyncIterable<Buffer>) chunks.push(chunk);
    out.set(entry.fileName, Buffer.concat(chunks));
  }
  return out;
}

function zipOf(entries: Map<string, Buffer>): Promise<Buffer> {
  const zip = new yazl.ZipFile();
  for (const [name, data] of entries) zip.addBuffer(data, name);
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
}

describe("a starter pick in a room export and import (docs/design/design-v1-starter-art.md 12.10)", () => {
  let t: Engine;
  let files: Map<string, Buffer>;
  let manifest: ExportManifest;

  before(async () => {
    t = await startEngine({ assets: { starter: { packs: fixture.packs, root: fixture.root } } });
    const dm = t.client();
    const { roomId } = await dm.createRoom("Starter source");
    for (const body of [{ work: "test-pack/knight", kind: "token" }, { work: "test-pack/inn", kind: "map" }]) {
      const res = await dm.post(`/api/rooms/${roomId}/assets/starter`, body);
      assert.equal(res.statusCode, 200, res.body);
    }
    const res = await dm.get(`/api/rooms/${roomId}/export`);
    assert.equal(res.statusCode, 200, res.body);
    files = await unzip(res.rawPayload);
    manifest = JSON.parse(files.get("assets.json")!.toString()) as ExportManifest;
  });
  after(() => t.close());

  /** Imports the export with its manifest's assets changed by `change`, and the zip's entries renamed by `rename`. */
  async function importWith(change: (m: ExportManifest) => unknown = (m) => m, rename: (name: string) => string = (n) => n) {
    const entries = new Map<string, Buffer>();
    for (const [name, data] of files) entries.set(rename(name), name === "assets.json" ? Buffer.from(JSON.stringify(change(structuredClone(manifest)))) : data);
    const importer = t.client();
    const res = await importer.request(
      "POST",
      "/api/rooms/import",
      undefined,
      { "content-type": "application/zip", "x-import-form": Buffer.from(JSON.stringify({ playerPassword: "owlbear-druid-wand", dmName: "Importer" })).toString("base64url") },
      await zipOf(entries),
    );
    assert.equal(res.statusCode, 201, res.body);
    const { roomId } = res.json<{ roomId: string }>();
    t.track(roomId);
    const { rows } = await t.pool.query<{ kind: string; starter: string | null; credit: unknown; sha256: Buffer; bytes: string }>(
      "select kind, starter, credit, sha256, bytes from assets where room_id = $1 order by kind",
      [roomId],
    );
    return { roomId, rows };
  }

  test("the export carries each pick's mark and credit, under manifest version 2", () => {
    assert.equal(manifest.formatVersion, 2);
    const knight = manifest.assets.find((a) => a.kind === "token");
    const inn = manifest.assets.find((a) => a.kind === "map");
    assert.equal(knight?.starter, "test-pack/knight");
    assert.deepEqual(knight?.credit, starterAssetCredit(found("test-pack/knight")));
    assert.equal(inn?.starter, "test-pack/inn");
    assert.equal(knight?.sha256, sha(fixture.files.knight!));
    // The files travel too, so the room is whole on a server without the pack.
    for (const a of manifest.assets) assert.ok(files.has(`assets/${a.sha256}-${a.kind}-full.webp`), a.kind);
  });

  test("an import keeps the mark where this server ships the work with the same bytes, copying the shipped file outside the quota", async () => {
    const { roomId, rows } = await importWith();
    assert.deepEqual(rows.map((r) => [r.kind, r.starter]), [["map", "test-pack/inn"], ["token", "test-pack/knight"]]);
    // From the shipped file: the zip holds the WebP variant, whose hash differs.
    assert.equal(rows.find((r) => r.kind === "token")?.sha256.toString("hex"), sha(fixture.files.knight!));
    assert.deepEqual(rows.find((r) => r.kind === "token")?.credit, starterAssetCredit(found("test-pack/knight")));
    const counted = await t.pool.query<{ bytes: string }>("select coalesce(sum(bytes), 0) as bytes from assets where room_id = $1 and starter is null", [roomId]);
    assert.equal(Number(counted.rows[0]?.bytes), 0);
  });

  test("a work this server does not ship imports as an ordinary upload, counted, with its credit", async () => {
    const { roomId, rows } = await importWith((m) => ({ ...m, assets: m.assets.map((a) => ({ ...a, starter: a.kind === "token" ? "test-pack/owlbear" : a.starter })) }));
    const token = rows.find((r) => r.kind === "token");
    assert.equal(token?.starter, null);
    assert.notEqual(token?.sha256.toString("hex"), sha(fixture.files.knight!));
    assert.deepEqual(token?.credit, starterAssetCredit(found("test-pack/knight")));
    assert.equal(rows.find((r) => r.kind === "map")?.starter, "test-pack/inn");
    assert.ok((await roomStoredBytes(t.pool, roomId)) >= Number(token?.bytes));
  });

  test("a work whose SHA-256 differs from this server's imports as an ordinary upload, counted", async () => {
    const other = "cd".repeat(32);
    const knight = manifest.assets.find((a) => a.kind === "token")!.sha256;
    const { roomId, rows } = await importWith(
      (m) => ({ ...m, assets: m.assets.map((a) => (a.sha256 === knight ? { ...a, sha256: other } : a)) }),
      (name) => name.replace(knight, other),
    );
    const token = rows.find((r) => r.kind === "token");
    assert.equal(token?.starter, null);
    assert.deepEqual(token?.credit, starterAssetCredit(found("test-pack/knight")));
    assert.ok((await roomStoredBytes(t.pool, roomId)) >= Number(token?.bytes));
  });

  /** Imports the export as a version 1 manifest, so every image comes from the zip and reserves quota, into `engine`. */
  async function importAllFromZip(engine: Engine) {
    const entries = new Map(files);
    const v1 = { formatVersion: 1, assets: manifest.assets.map(({ starter: _starter, ...a }) => a) };
    entries.set("assets.json", Buffer.from(JSON.stringify(v1)));
    return engine.client().request(
      "POST",
      "/api/rooms/import",
      undefined,
      { "content-type": "application/zip", "x-import-form": Buffer.from(JSON.stringify({ playerPassword: "owlbear-druid-wand", dmName: "Importer" })).toString("base64url") },
      await zipOf(entries),
    );
  }

  const roomsNamed = async (engine: Engine) => (await engine.pool.query<{ n: string }>("select count(*) as n from rooms where name = $1", ["Starter source"])).rows[0]?.n;

  test("an import whose images do not fit the room's quota is refused whole, and its room is removed", async () => {
    // Each zip image reserves its entry's size (docs/design/design-v1-animated-maps.md 9.3), which a 100-byte quota never has room for.
    const small = await startEngine({ assets: { starter: { packs: fixture.packs, root: fixture.root } } });
    try {
      (small.app.assets as unknown as { quota: RoomQuota }).quota = new RoomQuota(100, (roomId) => roomStoredBytes(small.pool, roomId));
      const before = await roomsNamed(small);
      const res = await importAllFromZip(small);
      assert.equal(res.statusCode, 413, res.body);
      assert.deepEqual(res.json(), { error: "quota_exceeded" });
      assert.equal(await roomsNamed(small), before);
    } finally {
      await small.close();
    }
  });

  test("an import whose image's variants outgrow its reservation past the quota is refused whole at commit, and its room is removed", async () => {
    const small = await startEngine({ assets: { starter: { packs: fixture.packs, root: fixture.root } } });
    try {
      // A map near its 32 MiB cap whose variants come out bigger than the upload, within a room's last few MiB,
      // stands here as a reservation of one byte against a quota of 1,000: admission passes, and the variants'
      // real total then meets the quota's second look at commit (quota.ts commitReservation).
      const quota = new RoomQuota(1000, (roomId) => roomStoredBytes(small.pool, roomId));
      // The room each reservation names, which is the one the import made, since the refusal removes the room before its id could be read anywhere else.
      const reservedFor = new Set<string>();
      const reserve = quota.reserve.bind(quota);
      quota.reserve = (roomId: string) => {
        reservedFor.add(roomId);
        return reserve(roomId, 1);
      };
      (small.app.assets as unknown as { quota: RoomQuota }).quota = quota;
      const before = await roomsNamed(small);
      const res = await importAllFromZip(small);
      assert.equal(res.statusCode, 413, res.body);
      assert.deepEqual(res.json(), { error: "quota_exceeded" });
      assert.equal(await roomsNamed(small), before);
      const [roomId, ...others] = reservedFor;
      assert.ok(roomId !== undefined && others.length === 0, `every image reserved for the one room the import made: ${[...reservedFor].join(", ")}`);
      assert.equal(quota.reservedBytes(roomId), 0, "the refused import left nothing reserved");
    } finally {
      await small.close();
    }
  });

  test("a version 1 manifest, which has no marks, imports every image as an upload", async () => {
    const { rows } = await importWith((m) => ({ formatVersion: 1, assets: m.assets.map(({ starter: _starter, ...a }) => a) }));
    assert.deepEqual(rows.map((r) => r.starter), [null, null]);
    assert.ok(rows.every((r) => r.credit !== null));
  });

  test("a mark that is not a work key is no mark, and the image still comes through", async () => {
    const { rows } = await importWith((m) => ({ ...m, assets: m.assets.map((a) => ({ ...a, starter: a.kind === "token" ? "../../etc/passwd" : 7 })) }));
    assert.deepEqual(rows.map((r) => r.starter), [null, null]);
    assert.equal(rows.length, 2);
  });

  test("a shipped file that changed on this server makes the import take the image from the zip, as an upload", async () => {
    const path = join(fixture.root, "starter", "test-pack", "knight.png");
    await writeFile(path, await solid(300, 300, "#010203").png().toBuffer());
    try {
      const { rows } = await importWith();
      const token = rows.find((r) => r.kind === "token");
      assert.equal(token?.starter, null);
      assert.notEqual(token?.sha256.toString("hex"), sha(fixture.files.knight!));
      assert.equal(rows.find((r) => r.kind === "map")?.starter, "test-pack/inn");
    } finally {
      await writeFile(path, fixture.files.knight!);
    }
  });
});
