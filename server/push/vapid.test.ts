import assert from "node:assert/strict";
import { createECDH, hkdfSync, randomBytes, webcrypto } from "node:crypto";
import { describe, test } from "node:test";
import { deriveVapidKeys, signVapidToken, TOKEN_HEADER, VapidSigner, vapidFingerprint, vapidKeys } from "./vapid.ts";

const ORIGIN = "https://vtt.example.com";

function parts(token: string): { header: string; claims: Record<string, unknown>; signed: string; signature: Buffer } {
  const [header, claims, signature] = token.split(".");
  assert.ok(header && claims && signature, "three parts");
  for (const part of [header, claims, signature]) assert.match(part, /^[A-Za-z0-9_-]+$/, "base64url without padding");
  return {
    header: Buffer.from(header, "base64url").toString(),
    claims: JSON.parse(Buffer.from(claims, "base64url").toString()) as Record<string, unknown>,
    signed: `${header}.${claims}`,
    signature: Buffer.from(signature, "base64url"),
  };
}

async function verifies(publicKey: Buffer, signed: string, signature: Buffer): Promise<boolean> {
  const key = await webcrypto.subtle.importKey("raw", publicKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  return webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, signature, Buffer.from(signed));
}

describe("the VAPID key (design 4.3, 4.4)", () => {
  test("the same secret derives the same key, and another secret another", () => {
    const secret = randomBytes(32);
    const a = deriveVapidKeys(secret);
    const b = deriveVapidKeys(Buffer.from(secret));
    assert.deepEqual(a.publicKey, b.publicKey);
    assert.equal(a.publicKeyText, b.publicKeyText);
    assert.deepEqual(a.fingerprint, b.fingerprint);
    const other = deriveVapidKeys(randomBytes(32));
    assert.notDeepEqual(other.publicKey, a.publicKey);
    assert.notDeepEqual(other.fingerprint, a.fingerprint);
  });

  test("the key and the topic key are the design's labeled HKDF outputs, so no edit re-keys every device unseen", () => {
    const secret = randomBytes(32);
    const keys = deriveVapidKeys(secret);
    const scalar = Buffer.from(hkdfSync("sha256", secret, "raccoon-vtt vapid", "v1 0", 32));
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(scalar);
    assert.deepEqual(keys.publicKey, ecdh.getPublicKey());
    assert.deepEqual(keys.topicKey.export(), Buffer.from(hkdfSync("sha256", secret, "raccoon-vtt vapid", "topic v1", 32)));
  });

  test("the public key is a 65-byte uncompressed point, served as base64url, and its fingerprint is 8 bytes of its SHA-256", () => {
    const keys = vapidKeys(randomBytes(32));
    assert.equal(keys.publicKey.length, 65);
    assert.equal(keys.publicKey[0], 4);
    assert.equal(keys.publicKeyText, keys.publicKey.toString("base64url"));
    assert.doesNotMatch(keys.publicKeyText, /[=+/]/);
    assert.equal(keys.fingerprint.length, 8);
    assert.deepEqual(keys.fingerprint, vapidFingerprint(keys.publicKey));
  });

  test("the topic key differs from secret to secret and is not the signing key", () => {
    const secret = randomBytes(32);
    const a = deriveVapidKeys(secret).topicKey.export();
    assert.deepEqual(a, deriveVapidKeys(secret).topicKey.export());
    assert.notDeepEqual(a, deriveVapidKeys(randomBytes(32)).topicKey.export());
    assert.equal(a.length, 32);
  });

  test("nothing that prints the keys prints the private scalar", () => {
    const keys = vapidKeys(randomBytes(32));
    const jwk = keys.privateKey.export({ format: "jwk" });
    assert.ok(jwk.d);
    const printed = JSON.stringify(keys);
    assert.ok(!printed.includes(jwk.d));
    assert.ok(!printed.includes(Buffer.from(jwk.d, "base64url").toString("hex")));
    assert.equal(keys.privateKey.type, "private");
  });
});

describe("the VAPID token (RFC 8292, design 4.4)", () => {
  test("its header is exactly the JWT ES256 header, and its claims are aud, exp and sub", () => {
    const keys = vapidKeys(randomBytes(32));
    const token = signVapidToken(keys, "https://fcm.googleapis.com", ORIGIN, 1_900_000_000);
    const { header, claims } = parts(token);
    assert.equal(header, TOKEN_HEADER);
    assert.equal(header, '{"typ":"JWT","alg":"ES256"}');
    assert.deepEqual(Object.keys(claims), ["aud", "exp", "sub"]);
    assert.deepEqual(claims, { aud: "https://fcm.googleapis.com", exp: 1_900_000_000, sub: ORIGIN });
  });

  test("its signature is 64 bytes of r and s, never DER, and WebCrypto verifies it with the served key", async () => {
    const keys = vapidKeys(randomBytes(32));
    for (let i = 0; i < 8; i++) {
      const { signed, signature } = parts(signVapidToken(keys, "https://web.push.apple.com", ORIGIN, 1_900_000_000 + i));
      assert.equal(signature.length, 64);
      assert.ok(await verifies(Buffer.from(keys.publicKeyText, "base64url"), signed, signature));
    }
    const other = vapidKeys(randomBytes(32));
    const { signed, signature } = parts(signVapidToken(keys, "https://web.push.apple.com", ORIGIN, 1_900_000_000));
    assert.equal(await verifies(other.publicKey, signed, signature), false, "another key does not verify it");
  });

  test("the signer's audience is the endpoint's origin, exp 12 hours ahead, and k the served key", () => {
    let now = Date.UTC(2026, 10, 28, 12);
    const keys = vapidKeys(randomBytes(32));
    const signer = new VapidSigner(keys, ORIGIN, () => now);
    const header = signer.authorization("https://fcm.googleapis.com/fcm/send/abc:def?x=1");
    const match = /^vapid t=([^,]+), k=([A-Za-z0-9_-]+)$/.exec(header);
    assert.ok(match, header);
    assert.equal(match[2], keys.publicKeyText);
    const { claims } = parts(match[1]!);
    assert.equal(claims.aud, "https://fcm.googleapis.com");
    assert.equal(claims.sub, ORIGIN);
    assert.equal(claims.exp, now / 1000 + 12 * 3600);
    assert.ok((claims.exp as number) - now / 1000 < 24 * 3600, "under the 24 hours RFC 8292 allows");
    now += 1000;
    assert.equal(signer.authorization("https://fcm.googleapis.com/fcm/send/other"), header, "one token per origin, cached");
    assert.notEqual(signer.token("https://updates.push.services.mozilla.com"), signer.token("https://fcm.googleapis.com"));
  });

  test("a cached token is replaced an hour before it ends", () => {
    let now = Date.UTC(2026, 10, 28, 12);
    const signer = new VapidSigner(vapidKeys(randomBytes(32)), ORIGIN, () => now);
    const first = signer.token("https://fcm.googleapis.com");
    now += 10 * 3600 * 1000;
    assert.equal(signer.token("https://fcm.googleapis.com"), first, "10 hours in, still cached");
    now += 3600 * 1000;
    const second = signer.token("https://fcm.googleapis.com");
    assert.notEqual(second, first, "11 hours in, an hour before it ends, a new one");
    assert.equal(parts(second).claims.exp, Math.floor(now / 1000) + 12 * 3600);
  });
});
