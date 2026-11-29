import assert from "node:assert/strict";
import { createDecipheriv, createECDH, hkdfSync, randomBytes, webcrypto, type ECDH } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { buildApp, type AppDeps } from "../app.ts";
import { ipKey } from "../auth/ipKey.ts";
import { randomIp, testConfig, TestClient } from "../auth/testing.ts";
import { sha256 } from "../auth/tokens.ts";
import type { Config } from "../config.ts";
import { applySchema } from "../db.ts";
import { formatDisplayCode } from "../auth/displaySessions.ts";
import { endpointHash, PgTurnAlertRows, putSubscription, type Order } from "../push/store.ts";
import { TURN_ALERT_CALLS_PER_HOUR, TURN_ALERT_REPEATS_PER_HOUR } from "./turnAlerts.ts";
import type { TurnAlert } from "../push/types.ts";
import { vapidKeys } from "../push/vapid.ts";

/*
 * Turn alerts' routes and rows against Postgres, then real sends through
 * the fake push service (docs/design/design-v1-turn-alerts.md 4.2, 4.3,
 * 4.6, 9): an HTTP server on loopback, reached through
 * TURN_ALERTS_FAKE_PUSH, that checks each VAPID token with WebCrypto,
 * decrypts each message with this test's own code, and answers as scripted.
 */

type Pushed = { path: string; headers: IncomingHttpHeaders; aud: string; sub: string; k: string; verified: boolean; payload: unknown };
type Answer = number | "hold";

/** A push service on loopback with browsers of its own, one per endpoint path. */
class FakePush {
  server!: Server;
  origin = "";
  got: Pushed[] = [];
  answers = new Map<string, Answer[]>();
  held: Array<{ path: string; respond(status: number): void }> = [];
  #browsers = new Map<string, { ua: ECDH; auth: Buffer }>();

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        void this.#take(req.url ?? "", req.headers, Buffer.concat(chunks), res);
      });
    });
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    for (const h of this.held) h.respond(503);
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  /** A browser's subscription on FCM, whose path the fake service answers for. */
  subscribe(name: string): { endpoint: string; keys: { p256dh: string; auth: string }; path: string } {
    const ua = createECDH("prime256v1");
    ua.generateKeys();
    const auth = randomBytes(16);
    const path = `/fcm/send/${name}-${randomBytes(6).toString("hex")}`;
    this.#browsers.set(path, { ua, auth });
    return { endpoint: `https://fcm.googleapis.com${path}`, keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") }, path };
  }

  to(path: string): Pushed[] {
    return this.got.filter((p) => p.path === path);
  }

  async #take(path: string, headers: IncomingHttpHeaders, body: Buffer, res: ServerResponse): Promise<void> {
    const match = /^vapid t=([^,]+), k=([A-Za-z0-9_-]+)$/.exec(String(headers.authorization));
    let verified = false;
    let claims: { aud?: string; sub?: string } = {};
    if (match) {
      const [header, payload, signature] = match[1]!.split(".");
      claims = JSON.parse(Buffer.from(payload!, "base64url").toString()) as typeof claims;
      const key = await webcrypto.subtle.importKey("raw", Buffer.from(match[2]!, "base64url"), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
      verified =
        Buffer.from(header!, "base64url").toString() === '{"typ":"JWT","alg":"ES256"}' &&
        (await webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(signature!, "base64url"), Buffer.from(`${header}.${payload}`)));
    }
    const browser = this.#browsers.get(path);
    this.got.push({ path, headers, aud: claims.aud ?? "", sub: claims.sub ?? "", k: match?.[2] ?? "", verified, payload: browser ? decrypt(body, browser.ua, browser.auth) : null });
    const answer = this.answers.get(path)?.shift() ?? 201;
    const respond = (status: number) => res.writeHead(status, status === 429 ? { "retry-after": "600" } : {}).end();
    if (answer === "hold") this.held.push({ path, respond });
    else respond(answer);
  }
}

/** RFC 8291 as a browser reads it, written here apart from webPush.ts. */
function decrypt(message: Buffer, ua: ECDH, auth: Buffer): unknown {
  const salt = message.subarray(0, 16);
  const asPublic = message.subarray(21, 21 + message[20]!);
  const sealed = message.subarray(21 + message[20]!);
  const h = (s: Buffer, k: Buffer, info: Buffer, n: number) => Buffer.from(hkdfSync("sha256", k, s, info, n));
  const ikm = h(auth, ua.computeSecret(asPublic), Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic]), 32);
  const d = createDecipheriv("aes-128-gcm", h(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16), h(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12));
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
  assert.equal(plain.length, 512, "padded to 512 bytes");
  return JSON.parse(plain.subarray(0, plain.indexOf(2)).toString());
}

async function until(what: string, cond: () => boolean | Promise<boolean>, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await cond())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

const KEY = randomBytes(32).toString("base64");

/** One app on the test database with turn alerts on through the fake push service, and its cleanup. */
type Kit = {
  app: FastifyInstance;
  config: Config;
  client(): TestClient;
  sessionOf(c: TestClient): Promise<string>;
  /** Every alert this kit's sender has finished with. */
  drained(): Promise<void>;
  alert(roomId: string, memberId: string, roomName?: string, still?: () => boolean): TurnAlert;
  close(): Promise<void>;
};

const pool = new pg.Pool({ connectionString: testConfig().DATABASE_URL, max: 10 });
const rooms = new Set<string>();
const ips = new Set<string>();
const userAgent = `raccoon-turnalerts-itest/${randomBytes(6).toString("hex")}`;

async function kit(fake: FakePush, env: Record<string, string> = {}, deps: Partial<AppDeps> = {}): Promise<Kit> {
  const config = testConfig({ TURN_ALERTS: "1", TURN_ALERTS_FAKE_PUSH: fake.origin, ROOM_SECRET_KEY: KEY, ...env });
  const app = await buildApp({ config, pool, turnAlerts: { limits: { retryMs: 200, rowGapMs: 0 } }, ...deps });
  await app.ready();
  let turn = 0;
  return {
    app,
    config,
    client() {
      const ip = randomIp();
      ips.add(ip);
      return new TestClient(app, ip, userAgent, (roomId) => rooms.add(roomId));
    },
    async sessionOf(c) {
      const { rows } = await pool.query<{ id: string }>("select id from sessions where token_hash = $1", [sha256(c.token!)]);
      return rows[0]!.id;
    },
    async drained() {
      await until("the sender to drain", () => (app.turnAlerts?.pending ?? 0) === 0);
    },
    alert(roomId, memberId, roomName = "Curse of Strahd", still = () => true) {
      const a = { roomId, memberId, roomName, turn: ++turn, deadline: Date.now() + 30_000 };
      app.turnAlerts!.turn(a, still);
      return a;
    },
    close: () => app.close(),
  };
}

/** An epoch as a page makes one: 9 base36 digits of its store's creation time, then random characters. */
let storeMade = Date.now();
const newEpoch = (): string => `${(++storeMade).toString(36).padStart(9, "0")}${randomBytes(6).toString("hex")}`;

/** One store's orders, as a page draws them: each call without its own order takes the next, so the latest call wins. */
const EPOCH = newEpoch();
let drawn = 0;
const draw = (): Order => ({ epoch: EPOCH, seq: ++drawn });

/** A store of its own, made after every one before it, and its orders by number, for the order guard's cases. */
function store(): (seq: number) => Order {
  const epoch = newEpoch();
  return (seq) => ({ epoch, seq });
}

const put = (c: TestClient, roomId: string, body: Record<string, unknown>) => {
  const order = draw();
  return c.request("PUT", `/api/rooms/${roomId}/turn-alerts`, { order, gen: order, ...body });
};
const del = (c: TestClient, roomId: string, body: Record<string, unknown> = { order: draw() }) => c.delete(`/api/rooms/${roomId}/turn-alerts`, body);

async function row(sessionId: string, roomId: string) {
  const { rows } = await pool.query<{
    endpoint: string;
    endpoint_hash: Buffer;
    vapid_key: Buffer;
    ok_at: Date | null;
    denials: number;
    denied_until: Date | null;
    failures: number;
    order: Order;
    gen: Order;
  }>(
    `select endpoint, endpoint_hash, vapid_key, ok_at, denials, denied_until, failures,
       json_build_object('epoch', order_epoch, 'seq', order_seq) as order, json_build_object('epoch', gen_epoch, 'seq', gen_seq) as gen
     from turn_alert_subscriptions where session_id = $1 and room_id = $2`,
    [sessionId, roomId],
  );
  return rows[0] ?? null;
}

async function sessionEpoch(sessionId: string): Promise<string | null> {
  const { rows } = await pool.query<{ epoch: string }>("select epoch from turn_alert_epochs where session_id = $1", [sessionId]);
  return rows[0]?.epoch ?? null;
}

async function tombstone(sessionId: string, roomId: string): Promise<Order | null> {
  const { rows } = await pool.query<{ order: Order }>(
    "select json_build_object('epoch', order_epoch, 'seq', order_seq) as order from turn_alert_tombstones where session_id = $1 and room_id = $2",
    [sessionId, roomId],
  );
  return rows[0]?.order ?? null;
}

/** The changing calls charged to a session's bucket this hour. */
async function charged(sessionId: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>("select count(*)::int as n from rate_events where key = $1", [`talert:${sessionId}`]);
  return rows[0]!.n;
}

async function roomRows(roomId: string): Promise<number> {
  const { rows } = await pool.query<{ n: number }>("select count(*)::int as n from turn_alert_subscriptions where room_id = $1", [roomId]);
  return rows[0]!.n;
}

/** A row as a push service already took it: proven, under the key it holds. */
async function prove(sessionId: string, roomId: string): Promise<void> {
  await pool.query("update turn_alert_subscriptions set ok_at = now(), denials = 2, denied_until = now() - interval '1 minute', failures = 3 where session_id = $1 and room_id = $2", [sessionId, roomId]);
}

/** A room with its DM and a player who joined, on this kit. */
async function table(k: Kit, name = "Curse of Strahd") {
  const dm = k.client();
  const { roomId } = await dm.createRoom(name);
  const bree = k.client();
  const breeId = await bree.join(roomId, "Bree");
  return { dm, roomId, bree, breeId, breeSession: await k.sessionOf(bree) };
}

describe("turn alerts", () => {
  const fake = new FakePush();
  let k: Kit;

  before(async () => {
    await applySchema(pool);
    await fake.start();
    k = await kit(fake);
  });

  after(async () => {
    await k.close();
    await fake.stop();
    const roomIds = [...rooms];
    await pool.query("delete from rooms where id = any($1::text[])", [roomIds]);
    const sessions = await pool.query<{ id: string }>("delete from sessions where user_agent = $1 returning id", [userAgent]);
    const fragments = [...roomIds, ...[...ips].map(ipKey), ...sessions.rows.map((r) => r.id)];
    if (fragments.length > 0) await pool.query("delete from rate_events where exists (select 1 from unnest($1::text[]) f where position(f in key) > 0)", [fragments]);
    await pool.end();
  });

  describe("the routes", () => {
    test("with the switch off the routes answer 404, /api/config offers no key, and there is no sender", async () => {
      const off = await buildApp({ config: testConfig(), pool });
      try {
        const c = new TestClient(off, randomIp(), userAgent, (roomId) => rooms.add(roomId));
        const { roomId } = await c.createRoom("Off");
        const sub = fake.subscribe("off");
        // Bodies with no order too: the switch is read before the body.
        for (const res of [
          await put(c, roomId, sub),
          await c.request("PUT", `/api/rooms/${roomId}/turn-alerts`, sub),
          await c.request("PUT", "/api/turn-alerts", { ...sub, replaces: sub.endpoint }),
          await del(c, roomId),
          await c.delete(`/api/rooms/${roomId}/turn-alerts`),
        ]) {
          assert.equal(res.statusCode, 404);
          assert.deepEqual(res.json(), { error: "turn_alerts_off" });
        }
        assert.equal((await c.get("/api/config")).json<{ turnAlerts: unknown }>().turnAlerts, null);
        assert.equal(off.turnAlerts, null);
      } finally {
        await off.close();
      }
    });

    test("/api/config offers the key the sender signs with", async () => {
      const res = await k.client().get("/api/config");
      assert.deepEqual(res.json<{ turnAlerts: unknown }>().turnAlerts, { key: vapidKeys(k.config.roomSecretKey).publicKeyText });
    });

    test("a player's PUT stores the normalized endpoint under the offered key, unproven", async () => {
      const t = await table(k);
      const sub = fake.subscribe("bree");
      const res = await put(t.bree, t.roomId, { ...sub, endpoint: sub.endpoint.replace("fcm.googleapis.com", "FCM.GoogleAPIs.com:443"), expirationTime: null });
      assert.equal(res.statusCode, 204);
      const stored = await row(t.breeSession, t.roomId);
      assert.ok(stored);
      assert.equal(stored.endpoint, sub.endpoint);
      assert.deepEqual(stored.endpoint_hash, endpointHash(sub.endpoint));
      assert.deepEqual(stored.vapid_key, vapidKeys(k.config.roomSecretKey).fingerprint);
      assert.equal(stored.ok_at, null);
    });

    test("a DM's grant, no session and a table display are refused, storing nothing", async () => {
      const t = await table(k);
      const sub = fake.subscribe("dm");
      const dm = await put(t.dm, t.roomId, sub);
      assert.equal(dm.statusCode, 403);
      assert.deepEqual(dm.json(), { error: "not_a_player" });
      const stranger = await put(k.client(), t.roomId, sub);
      assert.equal(stranger.statusCode, 403);
      assert.deepEqual(stranger.json(), { error: "no_access" });
      const tv = k.client();
      const code = (await t.dm.post(`/api/rooms/${t.roomId}/display/code`)).json<{ code: string }>().code;
      assert.equal((await tv.post("/api/display/redeem", { code: formatDisplayCode(code) })).statusCode, 200);
      assert.equal((await put(tv, t.roomId, sub)).statusCode, 403, "a display session is no session");
      assert.equal((await tv.request("PUT", "/api/turn-alerts", { ...sub, replaces: sub.endpoint })).statusCode, 401);
      assert.equal(await roomRows(t.roomId), 0);
    });

    test("the store itself takes a row only for a current player grant, whatever its caller checked", async () => {
      const t = await table(k);
      const sub = fake.subscribe("store");
      const offer = (sessionId: string) =>
        putSubscription(pool, {
          sessionId,
          roomId: t.roomId,
          sub: { endpoint: sub.endpoint, endpointHash: endpointHash(sub.endpoint), p256dh: Buffer.from(sub.keys.p256dh, "base64url"), auth: Buffer.from(sub.keys.auth, "base64url") },
          vapidKey: vapidKeys(k.config.roomSecretKey).fingerprint,
          replaces: null,
          order: draw(),
          gen: draw(),
        });
      assert.equal(await offer(await k.sessionOf(t.dm)), "no_grant", "a DM's grant");
      await pool.query("update rooms set player_epoch = player_epoch + 1 where id = $1", [t.roomId]);
      assert.equal(await offer(t.breeSession), "no_grant", "a grant from before a password change");
      await pool.query("update rooms set player_epoch = player_epoch - 1 where id = $1", [t.roomId]);
      assert.equal(await offer(t.breeSession), "stored");
    });

    test("an endpoint on an unlisted or private host, a bad endpoint or a bad key is refused with its reason", async () => {
      const t = await table(k);
      const sub = fake.subscribe("bad");
      const cases: Array<[Record<string, unknown>, string]> = [
        [{ ...sub, endpoint: "https://evil.example.com/push" }, "push_service_unknown"],
        [{ ...sub, endpoint: "https://127.0.0.1/push" }, "push_service_unknown"],
        [{ ...sub, endpoint: "https://evil.notify.windows.com.example.com/w" }, "push_service_unknown"],
        [{ ...sub, endpoint: "http://fcm.googleapis.com/fcm/send/x" }, "push_endpoint_bad"],
        [{ ...sub, endpoint: "https://u:p@fcm.googleapis.com/fcm/send/x" }, "push_endpoint_bad"],
        [{ ...sub, endpoint: `https://fcm.googleapis.com/${"a".repeat(1100)}` }, "push_endpoint_bad"],
        [{ ...sub, keys: { ...sub.keys, p256dh: Buffer.alloc(65, 4).toString("base64url") } }, "push_keys_bad"],
        [{ ...sub, keys: { ...sub.keys, auth: randomBytes(8).toString("base64url") } }, "push_keys_bad"],
        [{ ...sub, replaces: "not a url" }, "push_endpoint_bad"],
      ];
      for (const [body, error] of cases) {
        const res = await put(t.bree, t.roomId, body);
        assert.equal(res.statusCode, 400, error);
        assert.deepEqual(res.json(), { error }, JSON.stringify(body).slice(0, 80));
      }
      assert.equal((await put(t.bree, t.roomId, { endpoint: sub.endpoint })).json<{ error: string }>().error, "invalid_body");
      assert.equal(await roomRows(t.roomId), 0);
    });

    test("DELETE removes the device's row and answers 204 whether or not one was there", async () => {
      const t = await table(k);
      assert.equal((await put(t.bree, t.roomId, fake.subscribe("leave"))).statusCode, 204);
      assert.equal((await del(t.bree, t.roomId)).statusCode, 204);
      assert.equal(await row(t.breeSession, t.roomId), null);
      assert.equal((await del(t.bree, t.roomId)).statusCode, 204);
      assert.equal((await k.client().delete(`/api/rooms/${t.roomId}/turn-alerts`)).statusCode, 204, "no session, nothing to remove, and no body read");
    });

    test("`replaces` rewrites every room the device enrolled, and the worker's route rewrites and creates nothing", async () => {
      const t = await table(k);
      const second = await t.dm.createRoom("Second");
      await t.bree.join(second.roomId, "Bree");
      const third = await t.dm.createRoom("Third");
      await t.bree.join(third.roomId, "Bree");
      const old = fake.subscribe("old");
      assert.equal((await put(t.bree, t.roomId, old)).statusCode, 204);
      assert.equal((await put(t.bree, second.roomId, old)).statusCode, 204);
      await prove(t.breeSession, t.roomId);
      const renewed = fake.subscribe("new");
      assert.equal((await put(t.bree, t.roomId, { ...renewed, replaces: old.endpoint })).statusCode, 204);
      for (const roomId of [t.roomId, second.roomId]) {
        const r = await row(t.breeSession, roomId);
        assert.equal(r?.endpoint, renewed.endpoint, roomId);
        assert.deepEqual([r?.ok_at, r?.denials, r?.denied_until, r?.failures], [null, 0, null, 0], "a rewritten row starts unproven");
      }
      const worker = fake.subscribe("worker");
      assert.equal((await t.bree.request("PUT", "/api/turn-alerts", { ...worker, replaces: renewed.endpoint })).statusCode, 204);
      for (const roomId of [t.roomId, second.roomId]) assert.equal((await row(t.breeSession, roomId))?.endpoint, worker.endpoint);
      assert.equal(await row(t.breeSession, third.roomId), null, "a room never enrolled gets no row");
      assert.equal((await t.bree.request("PUT", "/api/turn-alerts", { ...fake.subscribe("x"), replaces: "https://fcm.googleapis.com/fcm/send/unknown" })).statusCode, 204);
      assert.equal(await roomRows(third.roomId), 0, "the session route creates nothing");
      assert.equal((await t.bree.request("PUT", "/api/turn-alerts", { ...worker })).json<{ error: string }>().error, "invalid_body", "replaces is required there");
    });

    test("a known endpoint under another session moves to the session that PUT it", async () => {
      const t = await table(k);
      const sub = fake.subscribe("shared");
      assert.equal((await put(t.bree, t.roomId, sub)).statusCode, 204);
      const cara = k.client();
      await cara.join(t.roomId, "Cara");
      assert.equal((await put(cara, t.roomId, sub)).statusCode, 204);
      assert.equal(await row(t.breeSession, t.roomId), null);
      assert.equal((await row(await k.sessionOf(cara), t.roomId))?.endpoint, sub.endpoint);
    });

    test("a write that changes the endpoint or the key clears the outcome, and one that changes neither keeps it (D-261128-279)", async () => {
      const t = await table(k);
      const sub = fake.subscribe("keep");
      await put(t.bree, t.roomId, sub);
      await prove(t.breeSession, t.roomId);
      assert.equal((await put(t.bree, t.roomId, sub)).statusCode, 204);
      const kept = await row(t.breeSession, t.roomId);
      assert.ok(kept?.ok_at);
      assert.deepEqual([kept.denials, kept.failures], [2, 3]);
      await put(t.bree, t.roomId, fake.subscribe("other"));
      const cleared = await row(t.breeSession, t.roomId);
      assert.deepEqual([cleared?.ok_at, cleared?.denials, cleared?.denied_until, cleared?.failures], [null, 0, null, 0]);
    });

    test("a member's fifth device replaces their oldest, and the room's and the server's caps refuse a new row", async () => {
      const t = await table(k);
      // Five devices of one member: each join makes a member of its own, so every grant is pointed at the first's.
      const devices: TestClient[] = [];
      const sessions: string[] = [];
      for (let i = 0; i < 5; i++) {
        const device = k.client();
        await device.join(t.roomId, `Bree ${i}`);
        devices.push(device);
        sessions.push(await k.sessionOf(device));
      }
      const { rows: first } = await pool.query<{ member_id: string }>("select member_id from grants where session_id = $1 and room_id = $2", [sessions[0], t.roomId]);
      await pool.query("update grants set member_id = $1 where room_id = $2 and session_id = any($3::uuid[])", [first[0]!.member_id, t.roomId, sessions]);
      for (let i = 0; i < 4; i++) {
        assert.equal((await put(devices[i]!, t.roomId, fake.subscribe(`d${i}`))).statusCode, 204);
        await pool.query("update turn_alert_subscriptions set created_at = now() - make_interval(secs => $2) where session_id = $1", [sessions[i], 100 - i]);
      }
      assert.equal((await put(devices[4]!, t.roomId, fake.subscribe("d4"))).statusCode, 204);
      assert.equal(await row(sessions[0]!, t.roomId), null, "the oldest of the member's four went");
      for (const s of sessions.slice(1)) assert.ok(await row(s, t.roomId), s);
      assert.equal(await roomRows(t.roomId), 4);

      const capped = await kit(fake, {}, { turnAlerts: { caps: { member: 4, room: 2, server: 50_000 } } });
      try {
        const c = await table(capped);
        assert.equal((await put(c.bree, c.roomId, fake.subscribe("c1"))).statusCode, 204);
        const cara = capped.client();
        await cara.join(c.roomId, "Cara");
        assert.equal((await put(cara, c.roomId, fake.subscribe("c2"))).statusCode, 204);
        const dan = capped.client();
        await dan.join(c.roomId, "Dan");
        const danSession = await capped.sessionOf(dan);
        const full = await put(dan, c.roomId, fake.subscribe("c3"));
        assert.equal(full.statusCode, 409);
        assert.deepEqual(full.json(), { error: "turn_alerts_full" });
        assert.equal(await charged(danSession), 1, "the refusal keeps its charge while its writes roll back (D-261129-520)");
        assert.equal(await row(danSession, c.roomId), null);
        assert.equal((await put(cara, c.roomId, fake.subscribe("c2b"))).statusCode, 204, "a device's own row may still change");
      } finally {
        await capped.close();
      }
      const { rows: count } = await pool.query<{ n: number }>("select count(*)::int as n from turn_alert_subscriptions");
      const serverCapped = await kit(fake, {}, { turnAlerts: { caps: { member: 4, room: 100, server: count[0]!.n } } });
      try {
        const c = await table(serverCapped);
        const res = await put(c.bree, c.roomId, fake.subscribe("s1"));
        assert.equal(res.statusCode, 507);
        assert.deepEqual(res.json(), { error: "turn_alerts_full" });
      } finally {
        await serverCapped.close();
      }
    });

    test("a kick, a password change and a room's deletion take the rows with the grant", async () => {
      const t = await table(k);
      await put(t.bree, t.roomId, fake.subscribe("kick"));
      assert.equal((await t.dm.delete(`/api/rooms/${t.roomId}/members/${t.breeId}/grants`)).statusCode, 204);
      assert.equal(await row(t.breeSession, t.roomId), null);

      const u = await table(k);
      await put(u.bree, u.roomId, fake.subscribe("password"));
      assert.equal((await u.dm.post(`/api/rooms/${u.roomId}/password`, { password: "lantern-griffon-moss" })).statusCode, 204);
      assert.equal(await row(u.breeSession, u.roomId), null);

      const v = await table(k, "Doomed");
      await put(v.bree, v.roomId, fake.subscribe("deleted"));
      assert.equal((await v.dm.delete(`/api/rooms/${v.roomId}`, { name: "Doomed" })).statusCode, 204);
      assert.equal(await roomRows(v.roomId), 0);
    });

    test("each session gets 30 calls an hour across the three routes that change something", async () => {
      const t = await table(k);
      const sub = fake.subscribe("bucket");
      // Each PUT after a DELETE stores a new row.
      for (let i = 0; i < 15; i++) {
        assert.equal((await put(t.bree, t.roomId, sub)).statusCode, 204, String(i));
        assert.equal((await del(t.bree, t.roomId)).statusCode, 204, String(i));
      }
      const res = await put(t.bree, t.roomId, sub);
      assert.equal(res.statusCode, 429);
      assert.deepEqual(res.json(), { error: "rate_limited" });
      assert.ok(Number(res.headers["retry-after"]) > 3000);
      assert.equal(await row(t.breeSession, t.roomId), null, "the refused PUT stored nothing");
    });

    test("room opens and reloads past 30 PUTs in an hour still get answers, while the 31st PUT that changes something gets a 429, and the repeats have a bound of their own (TURNALERTB-SEC-08, D-261129-510)", async () => {
      const t = await table(k);
      const first = fake.subscribe("reloads");
      assert.equal((await put(t.bree, t.roomId, first)).statusCode, 204, "a new row: the first change");
      // A room open repeats the row: the same endpoint, keys and key, the order and gen raised at most.
      const repeat = () => put(t.bree, t.roomId, first);
      for (let i = 0; i < 40; i++) assert.equal((await repeat()).statusCode, 204, `repeat ${i}`);
      const order = draw();
      for (let i = 0; i < 5; i++) assert.equal((await t.bree.request("PUT", `/api/rooms/${t.roomId}/turn-alerts`, { ...first, order, gen: order })).statusCode, 204, "the same order and gen again");
      // Each new endpoint is a change: 29 more make 30.
      let last = first;
      for (let i = 0; i < 29; i++) {
        last = fake.subscribe(`change-${i}`);
        assert.equal((await put(t.bree, t.roomId, last)).statusCode, 204, `change ${i + 2}`);
      }
      const refused = await put(t.bree, t.roomId, fake.subscribe("change-31"));
      assert.equal(refused.statusCode, 429, "the 31st change");
      assert.equal((await row(t.breeSession, t.roomId))?.endpoint, last.endpoint, "and it stored nothing");
      const still = await t.bree.request("PUT", `/api/rooms/${t.roomId}/turn-alerts`, { ...last, order: draw(), gen: { ...order, seq: 1 } });
      assert.equal(still.statusCode, 204, "a repeat still answers with the changing calls spent");
      // 40 + 5 + 1 repeats so far, then the bound.
      for (let i = 46; i < TURN_ALERT_REPEATS_PER_HOUR; i++) assert.equal((await t.bree.request("PUT", `/api/rooms/${t.roomId}/turn-alerts`, { ...last, order: draw(), gen: { ...order, seq: 1 } })).statusCode, 204, `repeat ${i}`);
      const bounded = await t.bree.request("PUT", `/api/rooms/${t.roomId}/turn-alerts`, { ...last, order: draw(), gen: { ...order, seq: 1 } });
      assert.equal(bounded.statusCode, 429, "repeats past their own bound");
    });

    test("a PUT with no current grant keeps its charge, which runs on the PUT's own transaction, and a 429 rolls the PUT back with nothing charged (TA-B-OPUS-28)", async () => {
      const t = await table(k);
      const sub = fake.subscribe("stale-grant");
      const dmSession = await k.sessionOf(t.dm);
      const kinds: string[] = [];
      const offer = (sessionId: string, refuse = false) =>
        putSubscription(
          pool,
          {
            sessionId,
            roomId: t.roomId,
            sub: { endpoint: sub.endpoint, endpointHash: endpointHash(sub.endpoint), p256dh: Buffer.from(sub.keys.p256dh, "base64url"), auth: Buffer.from(sub.keys.auth, "base64url") },
            vapidKey: vapidKeys(k.config.roomSecretKey).fingerprint,
            replaces: null,
            order: draw(),
            gen: draw(),
          },
          undefined,
          async (tx, kind) => {
            kinds.push(kind);
            await tx.query("insert into rate_events (key, at) values ($1, now())", [`talert:${sessionId}`]);
            if (refuse) throw new Error("the bucket's 429");
          },
        );
      assert.equal(await offer(dmSession), "no_grant");
      assert.equal(await charged(dmSession), 1, "the commit kept it");
      await assert.rejects(offer(t.breeSession, true), /429/);
      assert.equal(await charged(t.breeSession), 0, "rolled back with the PUT");
      assert.equal(await row(t.breeSession, t.roomId), null, "which stored nothing");
      assert.deepEqual(kinds, ["change", "change"]);
    });

    test("twelve room PUTs at once against a pool of four each answer within a few seconds, since none checks out a second connection while it holds one and the lock (TA-B-OPUS-28)", async () => {
      // A pool of its own, so one that stalls holds no other test, and its connections can be ended by name.
      const name = `turnalerts-itest-burst-${randomBytes(4).toString("hex")}`;
      const small = new pg.Pool({ connectionString: testConfig().DATABASE_URL, max: 4, application_name: name });
      // Connections a stall leaves are ended below, and the pool reports each as an error.
      small.on("error", () => undefined);
      const burst = await kit(fake, {}, { pool: small });
      let stalled = false;
      const within = <T>(work: Promise<T>, ms: number): Promise<T> =>
        Promise.race([
          work,
          new Promise<never>((_, reject) =>
            setTimeout(() => {
              stalled = true;
              reject(new Error(`no answer within ${ms} ms`));
            }, ms).unref(),
          ),
        ]);
      try {
        const t = await table(burst);
        const answers = await Promise.all(
          Array.from({ length: 12 }, async (_, i) => {
            const began = Date.now();
            const res = await within(put(t.bree, t.roomId, fake.subscribe(`burst-${i}`)), 5_000);
            return { status: res.statusCode, ms: Date.now() - began };
          }),
        );
        for (const [i, a] of answers.entries()) {
          assert.equal(a.status, 204, String(i));
          assert.ok(a.ms < 5_000, `${i}: ${a.ms} ms`);
        }
        assert.equal(await roomRows(t.roomId), 1, "the last endpoint holds the one row");
      } finally {
        // A pool that stalled holds the lock and queues more PUTs behind it: its connections are ended until none is left, so the lock frees for the tests after.
        const closing = within(burst.close(), 3_000).catch(() => undefined);
        for (let i = 0; stalled && i < 30; i++) {
          const { rows } = await pool.query<{ n: number }>("select count(pg_terminate_backend(pid))::int as n from pg_stat_activity where application_name = $1", [name]);
          if (rows[0]!.n === 0) break;
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        await closing;
        await within(small.end(), 2_000).catch(() => undefined);
      }
    });

    test("two live sessions sharing one browser subscription, then a Leave, leave no row for either session (TURNALERTB-SEC-08)", async () => {
      const t = await table(k);
      const sub = fake.subscribe("two-sessions");
      assert.equal((await put(t.bree, t.roomId, sub)).statusCode, 204);
      // The same browser signs in to the room again: a new session, the same subscription, and the room open's PUT under it.
      const again = k.client();
      await again.join(t.roomId, "Bree again");
      const againSession = await k.sessionOf(again);
      assert.equal((await put(again, t.roomId, sub)).statusCode, 204);
      assert.equal((await put(again, t.roomId, sub)).statusCode, 204, "a reload's repeat");
      assert.equal(await row(t.breeSession, t.roomId), null, "the endpoint moved off the old session");
      assert.equal((await del(again, t.roomId)).statusCode, 204, "Leave room");
      assert.equal(await row(t.breeSession, t.roomId), null);
      assert.equal(await row(againSession, t.roomId), null);
      assert.equal(await roomRows(t.roomId), 0);
    });
  });

  describe("the order guard (D-261129-431, 432)", () => {
    test("a PUT for an old intent that lands after a higher DELETE changes nothing", async () => {
      // The Open's PUT lost its answer, and its work was still pending when the Forget's DELETE landed.
      const t = await table(k);
      const at = store();
      assert.equal((await del(t.bree, t.roomId, { order: at(2) })).statusCode, 204);
      assert.deepEqual(await tombstone(t.breeSession, t.roomId), at(2), "a DELETE with no row still leaves its order");
      assert.equal((await put(t.bree, t.roomId, { ...fake.subscribe("pending"), order: at(1), gen: at(1) })).statusCode, 204, "answers as done");
      assert.equal(await row(t.breeSession, t.roomId), null);
      assert.deepEqual(await tombstone(t.breeSession, t.roomId), at(2));
    });

    test("a closed tab's PUT that lands long after another tab's Forget, past the hourly sweep, still changes nothing", async () => {
      // Tab A stored the row at 1 and drew 2 for its next PUT, then closed. Tab B's Forget drew 3. No clock is read.
      const t = await table(k);
      const at = store();
      const sub = fake.subscribe("closed-tab");
      assert.equal((await put(t.bree, t.roomId, { ...sub, order: at(1), gen: at(1) })).statusCode, 204);
      assert.equal((await del(t.bree, t.roomId, { order: at(3) })).statusCode, 204);
      assert.equal(await row(t.breeSession, t.roomId), null);
      await k.app.turnAlerts!.sweep();
      assert.deepEqual(await tombstone(t.breeSession, t.roomId), at(3), "a live grant's tombstone stays through the sweep");
      assert.equal((await put(t.bree, t.roomId, { ...sub, order: at(2), gen: at(1) })).statusCode, 204);
      assert.equal(await row(t.breeSession, t.roomId), null);
    });

    test("a newer Open's PUT above the tombstone stores the row and removes the tombstone", async () => {
      const t = await table(k);
      const at = store();
      const sub = fake.subscribe("reopen");
      await put(t.bree, t.roomId, { ...sub, order: at(1), gen: at(1) });
      await del(t.bree, t.roomId, { order: at(2) });
      assert.equal((await put(t.bree, t.roomId, { ...sub, order: at(3), gen: at(1) })).statusCode, 204);
      const stored = await row(t.breeSession, t.roomId);
      assert.equal(stored?.endpoint, sub.endpoint);
      assert.deepEqual([stored.order, stored.gen], [at(3), at(1)], "a new row takes the PUT's gen whatever it is");
      assert.equal(await tombstone(t.breeSession, t.roomId), null);
    });

    test("a stale PUT under e1 at the same order, landing after the re-PUT under e2 with a higher gen, leaves the row on e2", async () => {
      const t = await table(k);
      const at = store();
      const e1 = fake.subscribe("e1");
      const e2 = fake.subscribe("e2");
      // The page adopted e1 at 1 and drew 2 for an Open. Before that PUT landed it adopted e2 at 3 and sent the Open again.
      assert.equal((await put(t.bree, t.roomId, { ...e2, order: at(2), gen: at(3) })).statusCode, 204);
      await prove(t.breeSession, t.roomId);
      assert.equal((await put(t.bree, t.roomId, { ...e1, order: at(2), gen: at(1) })).statusCode, 204);
      const kept = await row(t.breeSession, t.roomId);
      assert.equal(kept?.endpoint, e2.endpoint);
      assert.deepEqual([kept.order, kept.gen], [at(2), at(3)]);
      assert.ok(kept.ok_at, "the stale PUT cleared nothing");
      assert.equal((await put(t.bree, t.roomId, { ...e2, order: at(2), gen: at(3) })).statusCode, 204);
      assert.ok((await row(t.breeSession, t.roomId))?.ok_at, "an equal gen with the same endpoint is a retry");
    });

    test("a newer-order PUT under an older gen raises the order and keeps the endpoint", async () => {
      const t = await table(k);
      const at = store();
      const e1 = fake.subscribe("older-gen");
      const e2 = fake.subscribe("newer-gen");
      await put(t.bree, t.roomId, { ...e2, order: at(2), gen: at(3) });
      assert.equal((await put(t.bree, t.roomId, { ...e1, order: at(5), gen: at(1) })).statusCode, 204);
      const raised = await row(t.breeSession, t.roomId);
      assert.equal(raised?.endpoint, e2.endpoint);
      assert.deepEqual([raised.order, raised.gen], [at(5), at(3)]);
      assert.equal((await del(t.bree, t.roomId, { order: at(4) })).statusCode, 204);
      assert.ok(await row(t.breeSession, t.roomId), "a DELETE below the raised order changes nothing");
      assert.equal((await put(t.bree, t.roomId, { ...e1, order: at(3), gen: at(4) })).statusCode, 204);
      const moved = await row(t.breeSession, t.roomId);
      assert.equal(moved?.endpoint, e1.endpoint, "a higher gen takes the endpoint under a lower order");
      assert.deepEqual([moved.order, moved.gen], [at(5), at(4)], "and the order stays at its highest");
    });

    test("after the worker moves the row from e1 to e2, a stale room PUT under e1 at the row's gen leaves it on e2", async () => {
      const t = await table(k);
      const at = store();
      const e1 = fake.subscribe("worker-e1");
      const e2 = fake.subscribe("worker-e2");
      await put(t.bree, t.roomId, { ...e1, order: at(1), gen: at(1) });
      assert.equal((await t.bree.request("PUT", "/api/turn-alerts", { ...e2, replaces: e1.endpoint })).statusCode, 204);
      const moved = await row(t.breeSession, t.roomId);
      assert.equal(moved?.endpoint, e2.endpoint);
      assert.deepEqual([moved.order, moved.gen], [at(1), at(1)], "the worker's move keeps the order and the gen");
      assert.equal((await put(t.bree, t.roomId, { ...e1, order: at(2), gen: at(1) })).statusCode, 204);
      const kept = await row(t.breeSession, t.roomId);
      assert.equal(kept?.endpoint, e2.endpoint);
      assert.deepEqual([kept.order, kept.gen], [at(2), at(1)]);
    });

    test("a PUT whose gen is not above the row's runs neither the renewal across rooms nor the move from another session", async () => {
      const t = await table(k);
      const at = store();
      const second = await t.dm.createRoom("Second");
      await t.bree.join(second.roomId, "Bree");
      // The page went from e0 at gen 1 to e1 at 2 to e2 at 3, and its PUT naming e1 lands last.
      const [e0, e1, e2] = [fake.subscribe("held-e0"), fake.subscribe("held-e1"), fake.subscribe("held-e2")];
      await put(t.bree, second.roomId, { ...e0, order: at(1), gen: at(1) });
      await put(t.bree, t.roomId, { ...e2, order: at(2), gen: at(3) });
      const cara = k.client();
      await cara.join(t.roomId, "Cara");
      await put(cara, t.roomId, e1);
      assert.equal((await put(t.bree, t.roomId, { ...e1, replaces: e0.endpoint, order: at(4), gen: at(2) })).statusCode, 204);
      const kept = await row(t.breeSession, t.roomId);
      assert.equal(kept?.endpoint, e2.endpoint);
      assert.deepEqual(kept.order, at(4));
      assert.equal((await row(t.breeSession, second.roomId))?.endpoint, e0.endpoint, "no renewal across rooms");
      assert.equal((await row(await k.sessionOf(cara), t.roomId))?.endpoint, e1.endpoint, "no move from Cara's session");
    });

    test("a DELETE at the row's or the tombstone's order is a replay, and a lower one changes nothing", async () => {
      const t = await table(k);
      const at = store();
      await put(t.bree, t.roomId, { ...fake.subscribe("replay"), order: at(5), gen: at(5) });
      for (const seq of [5, 4]) {
        assert.equal((await del(t.bree, t.roomId, { order: at(seq) })).statusCode, 204, String(seq));
        assert.ok(await row(t.breeSession, t.roomId), String(seq));
        assert.equal(await tombstone(t.breeSession, t.roomId), null, String(seq));
      }
      await del(t.bree, t.roomId, { order: at(6) });
      assert.equal(await row(t.breeSession, t.roomId), null);
      assert.deepEqual(await tombstone(t.breeSession, t.roomId), at(6));
      for (const seq of [6, 2]) {
        assert.equal((await del(t.bree, t.roomId, { order: at(seq) })).statusCode, 204, String(seq));
        assert.deepEqual(await tombstone(t.breeSession, t.roomId), at(6), String(seq));
      }
      await del(t.bree, t.roomId, { order: at(7) });
      assert.deepEqual(await tombstone(t.breeSession, t.roomId), at(7), "a higher DELETE raises the tombstone");
    });

    test("a lower epoch's PUT and DELETE get 409 with the session's epoch and change nothing", async () => {
      const t = await table(k);
      const old = store();
      const live = store();
      const sub = fake.subscribe("epoch-live");
      await put(t.bree, t.roomId, { ...sub, order: live(1), gen: live(1) });
      const answers = [
        await put(t.bree, t.roomId, { ...fake.subscribe("epoch-old"), order: old(50), gen: old(50) }),
        await del(t.bree, t.roomId, { order: old(99) }),
      ];
      for (const res of answers) {
        assert.equal(res.statusCode, 409);
        assert.deepEqual(res.json(), { error: "turn_alerts_epoch", epoch: live(1).epoch });
      }
      const kept = await row(t.breeSession, t.roomId);
      assert.equal(kept?.endpoint, sub.endpoint);
      assert.deepEqual([kept.order, kept.gen], [live(1), live(1)]);
      assert.equal(await tombstone(t.breeSession, t.roomId), null);
      assert.equal(await sessionEpoch(t.breeSession), live(1).epoch);
    });

    test("a higher epoch outranks the lower one's rows, tombstones and gens even with a lower seq, and a lower gen epoch is not above", async () => {
      const t = await table(k);
      const second = await t.dm.createRoom("Second");
      await t.bree.join(second.roomId, "Bree");
      const third = await t.dm.createRoom("Third");
      await t.bree.join(third.roomId, "Bree");
      const old = store();
      const fresh = store();
      const e1 = fake.subscribe("outrank-e1");
      const e2 = fake.subscribe("outrank-e2");
      await put(t.bree, t.roomId, { ...e1, order: old(50), gen: old(50) });
      await del(t.bree, second.roomId, { order: old(60) });
      await put(t.bree, third.roomId, { ...e1, order: old(70), gen: old(70) });
      // The browser lost its store, so its counter started over under a newer epoch.
      assert.equal((await put(t.bree, t.roomId, { ...e2, order: fresh(1), gen: fresh(1) })).statusCode, 204);
      const renewed = await row(t.breeSession, t.roomId);
      assert.equal(renewed?.endpoint, e2.endpoint, "a gen under a newer epoch takes the endpoint");
      assert.deepEqual([renewed.order, renewed.gen], [fresh(1), fresh(1)]);
      assert.equal((await put(t.bree, second.roomId, { ...e2, order: fresh(2), gen: fresh(1) })).statusCode, 204);
      assert.equal((await row(t.breeSession, second.roomId))?.endpoint, e2.endpoint);
      assert.equal(await tombstone(t.breeSession, second.roomId), null, "above the older epoch's tombstone");
      assert.equal((await del(t.bree, third.roomId, { order: fresh(3) })).statusCode, 204);
      assert.equal(await row(t.breeSession, third.roomId), null, "above the older epoch's row");
      assert.deepEqual(await tombstone(t.breeSession, third.roomId), fresh(3));
      // The client sends both under one epoch, but the gen is compared on its own.
      assert.equal((await put(t.bree, t.roomId, { ...e1, order: fresh(4), gen: old(99) })).statusCode, 204);
      const kept = await row(t.breeSession, t.roomId);
      assert.equal(kept?.endpoint, e2.endpoint, "a gen under a lower epoch is not above");
      assert.deepEqual([kept.order, kept.gen], [fresh(4), fresh(1)]);
      const newest = store();
      assert.equal((await put(t.bree, t.roomId, { ...e1, order: fresh(5), gen: newest(1) })).statusCode, 204);
      const moved = await row(t.breeSession, t.roomId);
      assert.equal(moved?.endpoint, e1.endpoint, "a gen under a higher epoch is above");
      assert.deepEqual([moved.order, moved.gen], [fresh(5), newest(1)]);
      assert.equal(await sessionEpoch(t.breeSession), fresh(1).epoch, "only the order's epoch moves the session's");
    });

    test("a request still on the wire from a store the browser lost gets 409 and leaves the newer store's row", async () => {
      // E0's first PUT is on the wire, the store is evicted, and E1's PUT under a new endpoint lands first.
      const t = await table(k);
      const e0 = store();
      const e1 = store();
      const lost = fake.subscribe("evicted-e0");
      const live = fake.subscribe("evicted-e1");
      assert.equal((await put(t.bree, t.roomId, { ...live, order: e1(1), gen: e1(1) })).statusCode, 204);
      const late = await put(t.bree, t.roomId, { ...lost, order: e0(1), gen: e0(1) });
      assert.equal(late.statusCode, 409);
      assert.deepEqual(late.json(), { error: "turn_alerts_epoch", epoch: e1(1).epoch });
      assert.equal((await row(t.breeSession, t.roomId))?.endpoint, live.endpoint);
      assert.equal(await sessionEpoch(t.breeSession), e1(1).epoch, "the late request never took the session's epoch");
      assert.equal((await del(t.bree, t.roomId, { order: e1(2) })).statusCode, 204);
      assert.equal(await row(t.breeSession, t.roomId), null, "E1's later DELETE applies");
      assert.equal((await put(t.bree, t.roomId, { ...live, order: e1(3), gen: e1(1) })).statusCode, 204);
      assert.equal((await row(t.breeSession, t.roomId))?.endpoint, live.endpoint, "and so does its later PUT");
    });

    test("a tombstoned room sends nothing, and no cap counts a tombstone", async () => {
      const t = await table(k);
      const sub = fake.subscribe("tombstoned");
      await put(t.bree, t.roomId, sub);
      await del(t.bree, t.roomId);
      assert.ok(await tombstone(t.breeSession, t.roomId));
      assert.deepEqual(await new PgTurnAlertRows(pool).liveRows(t.roomId, t.breeId), []);
      k.alert(t.roomId, t.breeId);
      await k.drained();
      assert.equal(fake.to(sub.path).length, 0);

      // One member's four devices with one tombstoned: a new device's row evicts none of the three left.
      const member = await table(k);
      const devices: TestClient[] = [];
      const sessions: string[] = [];
      for (let i = 0; i < 4; i++) {
        const device = k.client();
        await device.join(member.roomId, `Bree ${i}`);
        devices.push(device);
        sessions.push(await k.sessionOf(device));
      }
      const { rows: first } = await pool.query<{ member_id: string }>("select member_id from grants where session_id = $1 and room_id = $2", [sessions[0], member.roomId]);
      await pool.query("update grants set member_id = $1 where room_id = $2 and session_id = any($3::uuid[])", [first[0]!.member_id, member.roomId, sessions]);
      for (let i = 0; i < 3; i++) await put(devices[i]!, member.roomId, fake.subscribe(`m${i}`));
      await del(devices[0]!, member.roomId);
      assert.equal((await put(devices[3]!, member.roomId, fake.subscribe("m3"))).statusCode, 204);
      for (const s of sessions.slice(1)) assert.ok(await row(s, member.roomId), s);
      assert.ok(await tombstone(sessions[0]!, member.roomId), "the member cap leaves the tombstone");

      const capped = await kit(fake, {}, { turnAlerts: { caps: { member: 4, room: 2, server: 50_000 } } });
      try {
        const c = await table(capped);
        await put(c.bree, c.roomId, fake.subscribe("r1"));
        const cara = capped.client();
        await cara.join(c.roomId, "Cara");
        await put(cara, c.roomId, fake.subscribe("r2"));
        await del(cara, c.roomId);
        const dan = capped.client();
        await dan.join(c.roomId, "Dan");
        assert.equal((await put(dan, c.roomId, fake.subscribe("r3"))).statusCode, 204, "the room cap counts one row and no tombstone");
        const erin = capped.client();
        await erin.join(c.roomId, "Erin");
        assert.equal((await put(erin, c.roomId, fake.subscribe("r4"))).statusCode, 409);
      } finally {
        await capped.close();
      }
      const { rows: count } = await pool.query<{ rows: number; tombstones: number }>(
        "select (select count(*)::int from turn_alert_subscriptions) as rows, (select count(*)::int from turn_alert_tombstones) as tombstones",
      );
      assert.ok(count[0]!.tombstones > 0);
      const serverCapped = await kit(fake, {}, { turnAlerts: { caps: { member: 4, room: 100, server: count[0]!.rows + 1 } } });
      try {
        const c = await table(serverCapped);
        assert.equal((await put(c.bree, c.roomId, fake.subscribe("s1"))).statusCode, 204, "the server cap counts rows only");
        const cara = serverCapped.client();
        await cara.join(c.roomId, "Cara");
        assert.equal((await put(cara, c.roomId, fake.subscribe("s2"))).statusCode, 507);
      } finally {
        await serverCapped.close();
      }
    });

    test("the sweep takes a tombstone whose grant is stale and keeps a live one", async () => {
      const live = await table(k);
      const stale = await table(k);
      for (const t of [live, stale]) {
        await put(t.bree, t.roomId, fake.subscribe("swept"));
        await del(t.bree, t.roomId);
      }
      await pool.query("update rooms set player_epoch = player_epoch + 1 where id = $1", [stale.roomId]);
      await k.app.turnAlerts!.sweep();
      assert.equal(await tombstone(stale.breeSession, stale.roomId), null);
      assert.ok(await tombstone(live.breeSession, live.roomId));
    });

    test("the renewal rewrite and the move from another session leave tombstones alone", async () => {
      const t = await table(k);
      const second = await t.dm.createRoom("Second");
      await t.bree.join(second.roomId, "Bree");
      const e1 = fake.subscribe("renew-e1");
      await put(t.bree, t.roomId, e1);
      await put(t.bree, second.roomId, e1);
      await del(t.bree, second.roomId);
      const left = await tombstone(t.breeSession, second.roomId);
      assert.ok(left);
      const e2 = fake.subscribe("renew-e2");
      assert.equal((await t.bree.request("PUT", "/api/turn-alerts", { ...e2, replaces: e1.endpoint })).statusCode, 204);
      const e3 = fake.subscribe("renew-e3");
      assert.equal((await put(t.bree, t.roomId, { ...e3, replaces: e2.endpoint })).statusCode, 204);
      assert.equal((await row(t.breeSession, t.roomId))?.endpoint, e3.endpoint);
      assert.equal(await row(t.breeSession, second.roomId), null, "neither renewal brought the room back");
      assert.deepEqual(await tombstone(t.breeSession, second.roomId), left);
      const cara = k.client();
      await cara.join(second.roomId, "Cara");
      assert.equal((await put(cara, second.roomId, e1)).statusCode, 204);
      assert.deepEqual(await tombstone(t.breeSession, second.roomId), left, "another session taking the endpoint leaves it");
    });

    test("a DELETE with no grant to hold a tombstone answers 204 and stores nothing", async () => {
      const t = await table(k);
      const elsewhere = k.client();
      await elsewhere.createRoom("Elsewhere");
      assert.equal((await del(elsewhere, t.roomId)).statusCode, 204);
      const kicked = await table(k);
      await put(kicked.bree, kicked.roomId, fake.subscribe("kicked-delete"));
      await del(kicked.bree, kicked.roomId);
      assert.ok(await tombstone(kicked.breeSession, kicked.roomId));
      assert.equal((await kicked.dm.delete(`/api/rooms/${kicked.roomId}/members/${kicked.breeId}/grants`)).statusCode, 204);
      assert.equal(await tombstone(kicked.breeSession, kicked.roomId), null, "the kick took the tombstone with the grant");
      assert.equal((await del(kicked.bree, kicked.roomId)).statusCode, 204);
      const { rows } = await pool.query<{ n: number }>("select count(*)::int as n from turn_alert_tombstones where session_id = any($1::uuid[])", [
        [await k.sessionOf(elsewhere), kicked.breeSession],
      ]);
      assert.equal(rows[0]!.n, 0);
    });

    test("a PUT without its order or gen, a DELETE without its order, and a bad epoch or seq are 400 invalid_body", async () => {
      const t = await table(k);
      const sub = fake.subscribe("schema");
      const ok = draw();
      const bad: unknown[] = [
        { epoch: "", seq: 1 },
        { epoch: "a".repeat(65), seq: 1 },
        { epoch: "a b", seq: 1 },
        { epoch: "é", seq: 1 },
        { seq: 1 },
        { epoch: "a", seq: 0 },
        { epoch: "a", seq: -1 },
        { epoch: "a", seq: 1.5 },
        { epoch: "a", seq: 2 ** 53 },
        { epoch: "a", seq: "1" },
      ];
      const puts: unknown[] = [{ ...sub, gen: ok }, { ...sub, order: ok }, ...bad.map((order) => ({ ...sub, order, gen: ok })), { ...sub, order: ok, gen: bad[0] }];
      const dels: Array<unknown> = [undefined, {}, ...bad.map((order) => ({ order }))];
      const answers = [
        ...(await Promise.all(puts.map((body) => t.bree.request("PUT", `/api/rooms/${t.roomId}/turn-alerts`, body as Record<string, unknown>)))),
        ...(await Promise.all(dels.map((body) => t.bree.delete(`/api/rooms/${t.roomId}/turn-alerts`, body as Record<string, unknown> | undefined)))),
      ];
      for (const [i, res] of answers.entries()) {
        assert.equal(res.statusCode, 400, String(i));
        assert.equal(res.json<{ error: string }>().error, "invalid_body", String(i));
      }
      const widest = { epoch: `${"A".repeat(31)}_z-${"9".repeat(30)}`, seq: Number.MAX_SAFE_INTEGER };
      assert.equal((await put(t.bree, t.roomId, { ...sub, order: widest, gen: widest })).statusCode, 204, "the widest good order");
      assert.deepEqual((await row(t.breeSession, t.roomId))?.order, widest);
    });
  });

  describe("sends through the fake push service", () => {
    test("an alert reaches the device once, signed under the served key and decrypting to the payload, and proves the row", async () => {
      const t = await table(k, "Curse of Strahd");
      const sub = fake.subscribe("send");
      await put(t.bree, t.roomId, sub);
      k.alert(t.roomId, t.breeId);
      await until("the push", () => fake.to(sub.path).length === 1);
      const got = fake.to(sub.path)[0]!;
      assert.equal(got.verified, true, "WebCrypto verifies the token under its k");
      assert.equal(got.k, (await t.bree.get("/api/config")).json<{ turnAlerts: { key: string } }>().turnAlerts.key);
      assert.equal(got.aud, "https://fcm.googleapis.com");
      assert.equal(got.sub, k.config.publicOrigin);
      assert.deepEqual(got.payload, { v: 1, k: "turn", room: t.roomId, name: "Curse of Strahd" });
      assert.equal(got.headers.ttl, "600");
      assert.equal(got.headers.urgency, "high");
      assert.equal(got.headers["content-encoding"], "aes128gcm");
      assert.match(String(got.headers.topic), /^[A-Za-z0-9_-]{22}$/);
      await k.drained();
      assert.ok((await row(t.breeSession, t.roomId))?.ok_at, "proven");
    });

    test("410 deletes the row, 401 backs off only that row, 500 is retried, and a stale epoch gets nothing", async () => {
      const t = await table(k);
      const gone = fake.subscribe("gone");
      await put(t.bree, t.roomId, gone);
      fake.answers.set(gone.path, [410]);
      k.alert(t.roomId, t.breeId);
      await k.drained();
      assert.equal(await row(t.breeSession, t.roomId), null);

      const denied = fake.subscribe("denied");
      await put(t.bree, t.roomId, denied);
      fake.answers.set(denied.path, [401]);
      k.alert(t.roomId, t.breeId);
      await k.drained();
      const backed = await row(t.breeSession, t.roomId);
      assert.equal(backed?.denials, 1);
      assert.ok(backed.denied_until && backed.denied_until.getTime() > Date.now() + 14 * 60_000, "15 minutes");
      k.alert(t.roomId, t.breeId);
      await k.drained();
      assert.equal(fake.to(denied.path).length, 1, "backed off, no request");

      const flaky = fake.subscribe("flaky");
      await put(t.bree, t.roomId, flaky);
      fake.answers.set(flaky.path, [500, 201]);
      k.alert(t.roomId, t.breeId);
      await until("the retry", () => fake.to(flaky.path).length === 2);
      await k.drained();
      assert.ok((await row(t.breeSession, t.roomId))?.ok_at);

      await pool.query("update rooms set player_epoch = player_epoch + 1 where id = $1", [t.roomId]);
      k.alert(t.roomId, t.breeId);
      await k.drained();
      assert.equal(fake.to(flaky.path).length, 2, "a stale grant's row gets no push");
      assert.ok((await k.app.turnAlerts!.sweep()) >= 1);
      assert.equal(await row(t.breeSession, t.roomId), null, "and the sweep takes it");
    });

    test("five 400 or 413 answers in a row delete the row, and each 401 doubles the row's own back-off", async () => {
      const t = await table(k);
      const broken = fake.subscribe("broken");
      await put(t.bree, t.roomId, broken);
      fake.answers.set(broken.path, [400, 413, 400, 400]);
      for (let i = 0; i < 4; i++) {
        k.alert(t.roomId, t.breeId);
        await k.drained();
      }
      assert.equal((await row(t.breeSession, t.roomId))?.failures, 4);
      fake.answers.set(broken.path, [413]);
      k.alert(t.roomId, t.breeId);
      await k.drained();
      assert.equal(await row(t.breeSession, t.roomId), null, "the fifth deletes it");

      const refused = fake.subscribe("refused");
      await put(t.bree, t.roomId, refused);
      fake.answers.set(refused.path, [401, 403]);
      k.alert(t.roomId, t.breeId);
      await k.drained();
      await pool.query("update turn_alert_subscriptions set denied_until = now() - interval '1 second' where session_id = $1", [t.breeSession]);
      k.alert(t.roomId, t.breeId);
      await k.drained();
      const backed = await row(t.breeSession, t.roomId);
      assert.equal(backed?.denials, 2);
      const minutes = (backed.denied_until!.getTime() - Date.now()) / 60_000;
      assert.ok(minutes > 29 && minutes <= 30.1, `${minutes} minutes`);
      assert.equal(fake.to(refused.path).length, 2);
    });

    test("a 201 or a 410 that lands after a PUT replaced the endpoint changes nothing on the new row", async () => {
      for (const late of [201, 410]) {
        const t = await table(k);
        const old = fake.subscribe(`late${late}`);
        await put(t.bree, t.roomId, old);
        fake.answers.set(old.path, ["hold"]);
        k.alert(t.roomId, t.breeId);
        await until("the held push", () => fake.held.some((h) => h.path === old.path));
        const replacement = fake.subscribe(`replacement${late}`);
        assert.equal((await put(t.bree, t.roomId, replacement)).statusCode, 204);
        const held = fake.held.find((h) => h.path === old.path)!;
        fake.held.splice(fake.held.indexOf(held), 1);
        held.respond(late);
        await k.drained();
        const now = await row(t.breeSession, t.roomId);
        assert.equal(now?.endpoint, replacement.endpoint, String(late));
        assert.equal(now.ok_at, null, `a late ${late} proves nothing`);
      }
    });

    test("a kick or an unload while the alert waits in the queue stops it before dispatch", async () => {
      // Four held sends fill every slot, so Bree's alert waits behind them.
      const blockers = await table(k);
      const others: Array<{ path: string; member: string }> = [];
      for (let i = 0; i < 4; i++) {
        const c = k.client();
        const member = await c.join(blockers.roomId, `Blocker ${i}`);
        const sub = fake.subscribe(`block${i}`);
        await put(c, blockers.roomId, sub);
        fake.answers.set(sub.path, ["hold"]);
        others.push({ path: sub.path, member });
      }
      const t = await table(k);
      const kicked = fake.subscribe("kicked");
      await put(t.bree, t.roomId, kicked);
      const cara = k.client();
      const caraId = await cara.join(t.roomId, "Cara");
      const unloaded = fake.subscribe("unloaded");
      await put(cara, t.roomId, unloaded);
      for (const o of others) k.alert(blockers.roomId, o.member);
      await until("four held sends", () => others.every((o) => fake.held.some((h) => h.path === o.path)));
      k.alert(t.roomId, t.breeId);
      let open = true;
      k.alert(t.roomId, caraId, "Curse of Strahd", () => open);
      assert.equal((await t.dm.delete(`/api/rooms/${t.roomId}/members/${t.breeId}/grants`)).statusCode, 204);
      open = false;
      for (const h of fake.held.splice(0)) h.respond(201);
      await k.drained();
      assert.equal(fake.to(kicked.path).length, 0, "the kick stopped Bree's");
      assert.equal(fake.to(unloaded.path).length, 0, "the unload stopped Cara's");
    });

    test("after a key change, old-key rows get no request and stay through the sweep, and one room's renewal mends both", async () => {
      const t = await table(k);
      const second = await t.dm.createRoom("Second");
      const breeSecond = await t.bree.join(second.roomId, "Bree");
      const old = fake.subscribe("rotated");
      await put(t.bree, t.roomId, old);
      await put(t.bree, second.roomId, old);
      await prove(t.breeSession, t.roomId);
      const rotated = await kit(fake, { ROOM_SECRET_KEY: randomBytes(32).toString("base64") });
      try {
        rotated.alert(t.roomId, t.breeId);
        rotated.alert(second.roomId, breeSecond);
        await rotated.drained();
        assert.equal(fake.to(old.path).length, 0, "no request under the old key");
        await rotated.app.turnAlerts!.sweep();
        assert.ok(await row(t.breeSession, t.roomId));
        assert.ok(await row(t.breeSession, second.roomId), "kept through the sweep");
        // The page unsubscribes and subscribes under the new key, then PUTs from the one room it opened.
        const renewed = fake.subscribe("renewed");
        const device = new TestClient(rotated.app, t.bree.ip, userAgent, () => undefined);
        device.token = t.bree.token;
        assert.equal((await put(device, t.roomId, { ...renewed, replaces: old.endpoint })).statusCode, 204);
        assert.deepEqual((await row(t.breeSession, second.roomId))?.vapid_key, vapidKeys(rotated.config.roomSecretKey).fingerprint);
        rotated.alert(t.roomId, t.breeId);
        rotated.alert(second.roomId, breeSecond);
        await rotated.drained();
        assert.equal(fake.to(renewed.path).length, 2, "both rooms alert");
      } finally {
        await rotated.close();
      }
    });

    test("after a key change, a PUT repeating a proven row's endpoint leaves it unproven, so its 403 backs off only itself (R4-OPUS-01)", async () => {
      const t = await table(k);
      const same = fake.subscribe("same");
      await put(t.bree, t.roomId, same);
      await prove(t.breeSession, t.roomId);
      const rotated = await kit(fake, { ROOM_SECRET_KEY: randomBytes(32).toString("base64") });
      try {
        const device = new TestClient(rotated.app, t.bree.ip, userAgent, () => undefined);
        device.token = t.bree.token;
        assert.equal((await put(device, t.roomId, same)).statusCode, 204);
        const restamped = await row(t.breeSession, t.roomId);
        assert.deepEqual(restamped?.vapid_key, vapidKeys(rotated.config.roomSecretKey).fingerprint);
        assert.deepEqual([restamped.ok_at, restamped.denials, restamped.denied_until, restamped.failures], [null, 0, null, 0]);
        // Cara's row on the same host, proven under the new key.
        const cara = new TestClient(rotated.app, randomIp(), userAgent, () => undefined);
        const caraId = await cara.join(t.roomId, "Cara");
        const caraSub = fake.subscribe("cara");
        await put(cara, t.roomId, caraSub);
        await prove(await rotated.sessionOf(cara), t.roomId);
        fake.answers.set(same.path, [403]);
        rotated.alert(t.roomId, t.breeId);
        await rotated.drained();
        assert.equal((await row(t.breeSession, t.roomId))?.denials, 1, "the row backed off");
        rotated.alert(t.roomId, caraId);
        await rotated.drained();
        assert.equal(fake.to(caraSub.path).length, 1, "the host did not");
      } finally {
        await rotated.close();
      }
    });
  });
});
