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
import { endpointHash, putSubscription } from "../push/store.ts";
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

const put = (c: TestClient, roomId: string, body: Record<string, unknown>) => c.request("PUT", `/api/rooms/${roomId}/turn-alerts`, body);

async function row(sessionId: string, roomId: string) {
  const { rows } = await pool.query<{ endpoint: string; endpoint_hash: Buffer; vapid_key: Buffer; ok_at: Date | null; denials: number; denied_until: Date | null; failures: number }>(
    "select endpoint, endpoint_hash, vapid_key, ok_at, denials, denied_until, failures from turn_alert_subscriptions where session_id = $1 and room_id = $2",
    [sessionId, roomId],
  );
  return rows[0] ?? null;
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
        for (const res of [await put(c, roomId, sub), await c.request("PUT", "/api/turn-alerts", { ...sub, replaces: sub.endpoint }), await c.delete(`/api/rooms/${roomId}/turn-alerts`)]) {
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
      assert.equal((await t.bree.delete(`/api/rooms/${t.roomId}/turn-alerts`)).statusCode, 204);
      assert.equal(await row(t.breeSession, t.roomId), null);
      assert.equal((await t.bree.delete(`/api/rooms/${t.roomId}/turn-alerts`)).statusCode, 204);
      assert.equal((await k.client().delete(`/api/rooms/${t.roomId}/turn-alerts`)).statusCode, 204, "no session, nothing to remove");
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
        const full = await put(dan, c.roomId, fake.subscribe("c3"));
        assert.equal(full.statusCode, 409);
        assert.deepEqual(full.json(), { error: "turn_alerts_full" });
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

    test("each session gets 30 calls an hour across the three routes", async () => {
      const t = await table(k);
      const sub = fake.subscribe("bucket");
      for (let i = 0; i < 15; i++) assert.equal((await put(t.bree, t.roomId, sub)).statusCode, 204, String(i));
      for (let i = 0; i < 15; i++) assert.equal((await t.bree.delete(`/api/rooms/${t.roomId}/turn-alerts`)).statusCode, 204, String(i));
      const res = await put(t.bree, t.roomId, sub);
      assert.equal(res.statusCode, 429);
      assert.deepEqual(res.json(), { error: "rate_limited" });
      assert.ok(Number(res.headers["retry-after"]) > 3000);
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
