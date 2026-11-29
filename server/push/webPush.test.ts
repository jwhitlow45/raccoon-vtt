import assert from "node:assert/strict";
import { createDecipheriv, createECDH, createHash, hkdfSync, randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Agent } from "undici";
import { vapidKeys } from "./vapid.ts";
import { encryptPush, encryptPushWith, PADDED_PLAINTEXT, pushHeaders, retryAfterSeconds, sendPush, subscriptionKeys, topicOf, turnPayload } from "./webPush.ts";

const b64u = (text: string) => Buffer.from(text, "base64url");

/** RFC 8291 Appendix A, the published test vector. */
const VECTOR = {
  plaintext: "V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24",
  asPrivate: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  asPublic: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  uaPrivate: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94",
  uaPublic: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  auth: "BTBZMqHH6r4Tts7J_aSIgg",
  message:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

/** A browser's side, written here from RFC 8291 rather than from webPush.ts, so a shared mistake cannot pass. */
function decrypt(message: Buffer, uaPrivate: Buffer, authSecret: Buffer): Buffer {
  const salt = message.subarray(0, 16);
  const idlen = message[20]!;
  const asPublic = message.subarray(21, 21 + idlen);
  const sealed = message.subarray(21 + idlen);
  const ua = createECDH("prime256v1");
  ua.setPrivateKey(uaPrivate);
  const secret = ua.computeSecret(asPublic);
  const h = (s: Buffer, k: Buffer, info: Buffer, n: number) => Buffer.from(hkdfSync("sha256", k, s, info, n));
  const ikm = h(authSecret, secret, Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic]), 32);
  const decipher = createDecipheriv("aes-128-gcm", h(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16), h(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12));
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  assert.equal(plain[end], 2, "a last record's delimiter, then only zeros");
  return plain.subarray(0, end);
}

function browser(): { ua: ReturnType<typeof createECDH>; p256dh: Buffer; auth: Buffer } {
  const ua = createECDH("prime256v1");
  ua.generateKeys();
  return { ua, p256dh: ua.getPublicKey(), auth: randomBytes(16) };
}

describe("RFC 8291 encryption (design 4.4)", () => {
  test("Appendix A, byte for byte, through the internal function", () => {
    const ephemeral = createECDH("prime256v1");
    ephemeral.setPrivateKey(b64u(VECTOR.asPrivate));
    assert.equal(ephemeral.getPublicKey().toString("base64url"), VECTOR.asPublic);
    const plaintext = b64u(VECTOR.plaintext);
    const message = encryptPushWith(plaintext, plaintext.length + 1, b64u(VECTOR.uaPublic), b64u(VECTOR.auth), b64u(VECTOR.salt), ephemeral);
    assert.equal(message.toString("base64url"), VECTOR.message);
    assert.equal(decrypt(message, b64u(VECTOR.uaPrivate), b64u(VECTOR.auth)).toString(), "When I grow up, I want to be a watermelon");
  });

  test("every message takes a fresh salt and a fresh ephemeral key", () => {
    const { p256dh, auth } = browser();
    const payload = turnPayload("K7QHMXA2", "Curse of Strahd");
    const a = encryptPush(payload, p256dh, auth);
    const b = encryptPush(payload, p256dh, auth);
    assert.notDeepEqual(a.subarray(0, 16), b.subarray(0, 16), "salt");
    assert.notDeepEqual(a.subarray(21, 86), b.subarray(21, 86), "ephemeral key");
    assert.notDeepEqual(a.subarray(86), b.subarray(86), "ciphertext");
  });

  test("a turn alert round-trips, padded to 512 bytes under the header RFC 8188 lays out", () => {
    const { ua, p256dh, auth } = browser();
    for (const name of ["A", "Curse of Strahd", "\u{1F409}".repeat(40), '"\\'.repeat(40)]) {
      const message = encryptPush(turnPayload("K7QHMXA2", name), p256dh, auth);
      assert.equal(message.length, 16 + 4 + 1 + 65 + 512 + 16, "the same size whatever the name");
      assert.equal(message.readUInt32BE(16), 4096, "rs");
      assert.equal(message[20], 65, "idlen");
      assert.equal(message[21], 4, "an uncompressed point");
      assert.deepEqual(JSON.parse(decrypt(message, ua.getPrivateKey(), auth).toString()), { v: 1, k: "turn", room: "K7QHMXA2", name });
    }
  });

  test("the payload holds the room id and name only", () => {
    assert.equal(turnPayload("K7QHMXA2", "Curse of Strahd").toString(), '{"v":1,"k":"turn","room":"K7QHMXA2","name":"Curse of Strahd"}');
    const long = turnPayload("K7QHMXA2", "\u{1F409}".repeat(500));
    assert.ok(long.length < PADDED_PLAINTEXT, "a name past the padding is cut to fit");
    assert.equal((JSON.parse(long.toString()) as { room: string }).room, "K7QHMXA2");
  });

  test("only webPush.ts and this test name the function that takes a given salt and key", async () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const found: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) await walk(path);
        else if (/\.(ts|tsx|js|mjs)$/.test(entry.name) && (await readFile(join(root, path), "utf8")).includes("encryptPushWith")) found.push(path);
      }
    };
    for (const dir of ["server", "shared", "client", "scripts", "e2e"]) await walk(dir);
    assert.deepEqual(found.sort(), [join("server", "push", "webPush.test.ts"), join("server", "push", "webPush.ts")]);
  });
});

describe("subscription keys", () => {
  test("a browser's point and auth secret are taken, with or without padding", () => {
    const { p256dh, auth } = browser();
    const keys = subscriptionKeys(p256dh.toString("base64url"), auth.toString("base64url"));
    assert.deepEqual(keys, { p256dh, auth });
    assert.ok(subscriptionKeys(p256dh.toString("base64url") + "=", auth.toString("base64url") + "=="));
  });

  test("a point off the curve, a compressed point, a wrong length or a bad auth secret is refused", () => {
    const { p256dh, auth } = browser();
    const off = Buffer.from(p256dh);
    off[64] = off[64]! ^ 1;
    const compressed = Buffer.concat([Buffer.of(2 + (p256dh[64]! & 1)), p256dh.subarray(1, 33)]);
    // OpenSSL agrees a secret with the hybrid form, so only the prefix check keeps it out.
    const hybrid = Buffer.concat([Buffer.of(6 + (p256dh[64]! & 1)), p256dh.subarray(1)]);
    const a = auth.toString("base64url");
    for (const [point, secret] of [
      [off.toString("base64url"), a],
      [Buffer.alloc(65, 4).toString("base64url"), a],
      [compressed.toString("base64url"), a],
      [hybrid.toString("base64url"), a],
      [p256dh.subarray(0, 64).toString("base64url"), a],
      [Buffer.concat([Buffer.of(5), p256dh.subarray(1)]).toString("base64url"), a],
      [p256dh.toString("base64url"), randomBytes(15).toString("base64url")],
      [p256dh.toString("base64url"), randomBytes(17).toString("base64url")],
      [p256dh.toString("base64"), a.replace(/[_-]/g, "+") + "!"],
      ["", a],
    ] as const) {
      assert.equal(subscriptionKeys(point, secret), null, `${point.slice(0, 12)} ${secret}`);
    }
  });
});

describe("the request's headers (design 4.3, D-261128-237, D-261128-263)", () => {
  test("aes128gcm, a 600 s TTL, high urgency, the topic and the vapid authorization", () => {
    assert.deepEqual(pushHeaders("vapid t=a.b.c, k=K", "T"), {
      "content-encoding": "aes128gcm",
      "content-type": "application/octet-stream",
      ttl: "600",
      urgency: "high",
      topic: "T",
      authorization: "vapid t=a.b.c, k=K",
    });
  });

  test("the topic is stable for one subscription in a room, and differs between subscriptions and rooms", () => {
    const { topicKey } = vapidKeys(randomBytes(32));
    const hash = (endpoint: string) => createHash("sha256").update(endpoint).digest();
    const bree = hash("https://fcm.googleapis.com/fcm/send/bree");
    const cara = hash("https://fcm.googleapis.com/fcm/send/cara");
    const topic = topicOf(topicKey, "K7QHMXA2", bree);
    assert.match(topic, /^[A-Za-z0-9_-]{22}$/);
    assert.equal(topicOf(topicKey, "K7QHMXA2", bree), topic);
    assert.notEqual(topicOf(topicKey, "K7QHMXA2", cara), topic, "two devices in one room");
    assert.notEqual(topicOf(topicKey, "M2XA7QH3", bree), topic, "one device in two rooms");
    assert.notEqual(topicOf(vapidKeys(randomBytes(32)).topicKey, "K7QHMXA2", bree), topic, "another server's key");
  });

  test("Retry-After in seconds or as a date", () => {
    const now = Date.UTC(2026, 10, 28, 12);
    assert.equal(retryAfterSeconds("120", now), 120);
    assert.equal(retryAfterSeconds(new Date(now + 90_000).toUTCString(), now), 90);
    assert.equal(retryAfterSeconds(new Date(now - 90_000).toUTCString(), now), 0);
    assert.equal(retryAfterSeconds(undefined, now), null);
    assert.equal(retryAfterSeconds("soon", now), null);
  });
});

/*
 * Bounded throughout, so a loopback server that stalls under load fails the
 * suite with a message rather than holding it: each test, the hooks, and a
 * close that ends every connection rather than waiting on one.
 */
describe("sending", { timeout: 30_000 }, () => {
  let server: Server;
  let origin: string;
  const agent = new Agent();
  let answer: (res: import("node:http").ServerResponse) => void = (res) => res.writeHead(201).end();
  const seen: Array<{ url: string; headers: import("node:http").IncomingHttpHeaders; body: Buffer }> = [];

  before(
    async () => {
      server = createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c: Buffer) => chunks.push(c));
        req.on("end", () => {
          seen.push({ url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) });
          answer(res);
        });
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    { timeout: 5_000 },
  );
  after(
    async () => {
      // Destroyed rather than closed: a close waits on every request still out, as one the server never answered.
      await agent.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
    { timeout: 5_000 },
  );

  test("a POST with the headers and body, answered with its status and Retry-After", async () => {
    answer = (res) => res.writeHead(429, { "retry-after": "30" }).end("slow down");
    const body = randomBytes(614);
    const got = await sendPush(agent, `${origin}/fcm/send/x`, pushHeaders("vapid t=a, k=b", "T"), body, new AbortController().signal, 2_000);
    assert.deepEqual(got, { kind: "status", status: 429, retryAfterS: 30 });
    const last = seen.at(-1)!;
    assert.equal(last.url, "/fcm/send/x");
    assert.deepEqual(last.body, body);
    assert.equal(last.headers["content-encoding"], "aes128gcm");
    assert.equal(last.headers.ttl, "600");
    assert.equal(last.headers.urgency, "high");
    assert.equal(last.headers.topic, "T");
    assert.equal(last.headers.authorization, "vapid t=a, k=b");
    assert.equal(last.headers["content-length"], "614");
  });

  test("a redirect is an answer, never followed", async () => {
    answer = (res) => res.writeHead(307, { location: `${origin}/elsewhere` }).end();
    const before = seen.length;
    const got = await sendPush(agent, `${origin}/fcm/send/x`, {}, Buffer.alloc(1), new AbortController().signal, 2_000);
    assert.deepEqual(got, { kind: "status", status: 307, retryAfterS: null });
    assert.equal(seen.length, before + 1);
  });

  test("a push service that never answers fails within the budget, and a stop ends a send at once", async () => {
    answer = () => undefined;
    const started = Date.now();
    assert.deepEqual(await sendPush(agent, `${origin}/slow`, {}, Buffer.alloc(1), new AbortController().signal, 200), { kind: "failed" });
    assert.ok(Date.now() - started < 2_000);
    const stop = new AbortController();
    const pending = sendPush(agent, `${origin}/slow`, {}, Buffer.alloc(1), stop.signal, 10_000);
    setTimeout(() => stop.abort(), 50);
    assert.deepEqual(await pending, { kind: "aborted" });
    answer = (res) => res.writeHead(201).end();
    server.closeAllConnections();
  });
});
