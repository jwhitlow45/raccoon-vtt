import { createECDH, createHash, createPrivateKey, createSecretKey, hkdfSync, sign, type KeyObject } from "node:crypto";

/**
 * The server's VAPID identity (RFC 8292) and its Topic key, both derived
 * from ROOM_SECRET_KEY (docs/design/design-v1-turn-alerts.md 4.3, D-261128-225),
 * so turn alerts add no secret of their own to keep. The derivation is
 * labeled HKDF-SHA256 with a salt of its own, so these keys share nothing
 * with the player password's key or the id keys (server/auth/playerSecret.ts,
 * server/rooms/idKeys.ts).
 *
 * A push service binds each subscription to the public key the page
 * subscribed with, so a changed ROOM_SECRET_KEY is a new key every device
 * must subscribe under again, which each page does at its next room open.
 */

const SALT = "raccoon-vtt vapid";
const TOPIC_INFO = "topic v1";
/** P-256's group order: a private scalar is in [1, n - 1]. */
const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
/** RFC 8292 allows a token up to 24 hours. */
const TOKEN_LIFE_S = 12 * 3600;
/** A cached token is replaced this long before it ends, so none goes out about to expire. */
const RENEW_BEFORE_S = 3600;
/** The token header, exactly (design 4.4). */
export const TOKEN_HEADER = '{"typ":"JWT","alg":"ES256"}';
/** Push service origins with a cached token, past which the cache starts over. */
const MAX_CACHED_AUDIENCES = 1000;

export type VapidKeys = {
  /** The 65-byte uncompressed public key. */
  readonly publicKey: Buffer;
  /** The public key in base64url without padding: what /api/config serves, the page subscribes with, and `k=` sends. */
  readonly publicKeyText: string;
  /** The first 8 bytes of SHA-256 of the public key, which each row stores as `vapid_key` (D-261128-272). */
  readonly fingerprint: Buffer;
  /** The ES256 signing key, held only as a KeyObject. */
  readonly privateKey: KeyObject;
  /** The HMAC key of the Topic header (server/push/webPush.ts topicOf). */
  readonly topicKey: KeyObject;
};

/** One labeled HKDF output from the secret. */
function derive(secret: Buffer, info: string, length: number): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, SALT, info, length));
}

/**
 * SEC1's ECPrivateKey for P-256 in DER, so the scalar becomes a KeyObject
 * without passing through text: version 1, the scalar, the curve's OID and
 * the public point.
 */
function sec1Der(scalar: Buffer, publicKey: Buffer): Buffer {
  return Buffer.concat([
    Buffer.from("307702010104" + "20", "hex"),
    scalar,
    Buffer.from("a00a06082a8648ce3d030107" + "a144034200", "hex"),
    publicKey,
  ]);
}

/**
 * The key pair from the first `v1 <n>` output whose scalar is in range.
 * A 32-byte output falls outside P-256's order about once in four billion,
 * so this almost always takes n = 0.
 */
export function deriveVapidKeys(secret: Buffer): VapidKeys {
  for (let n = 0; n < 16; n++) {
    const scalar = derive(secret, `v1 ${n}`, 32);
    const value = BigInt(`0x${scalar.toString("hex")}`);
    if (value === 0n || value >= ORDER) {
      scalar.fill(0);
      continue;
    }
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(scalar);
    const publicKey = ecdh.getPublicKey();
    const der = sec1Der(scalar, publicKey);
    const privateKey = createPrivateKey({ key: der, format: "der", type: "sec1" });
    der.fill(0);
    scalar.fill(0);
    const topic = derive(secret, TOPIC_INFO, 32);
    const topicKey = createSecretKey(topic);
    topic.fill(0);
    return {
      publicKey,
      publicKeyText: publicKey.toString("base64url"),
      fingerprint: vapidFingerprint(publicKey),
      privateKey,
      topicKey,
    };
  }
  throw new Error("no VAPID key in range");
}

/** The fingerprint a row stores for the key the server offered at its PUT. */
export function vapidFingerprint(publicKey: Buffer): Buffer {
  return createHash("sha256").update(publicKey).digest().subarray(0, 8);
}

const derived = new WeakMap<Buffer, VapidKeys>();

/** The keys of a ROOM_SECRET_KEY, derived once per key buffer. */
export function vapidKeys(secret: Buffer): VapidKeys {
  let keys = derived.get(secret);
  if (!keys) derived.set(secret, (keys = deriveVapidKeys(secret)));
  return keys;
}

/** An ES256 JWT for one push service origin (RFC 8292 2), signed in IEEE P1363 form as JWS requires, never DER. */
export function signVapidToken(keys: Pick<VapidKeys, "privateKey">, audience: string, subject: string, expiresAt: number): string {
  const header = Buffer.from(TOKEN_HEADER).toString("base64url");
  const claims = Buffer.from(JSON.stringify({ aud: audience, exp: expiresAt, sub: subject })).toString("base64url");
  const signed = `${header}.${claims}`;
  const signature = sign("sha256", Buffer.from(signed), { key: keys.privateKey, dsaEncoding: "ieee-p1363" });
  return `${signed}.${signature.toString("base64url")}`;
}

/**
 * The Authorization header for each push service origin, from a token
 * cached until an hour before it ends. The subject is the public origin,
 * which tells a push service whose server this is.
 */
export class VapidSigner {
  readonly keys: VapidKeys;
  readonly #subject: string;
  readonly #now: () => number;
  readonly #tokens = new Map<string, { token: string; exp: number }>();

  constructor(keys: VapidKeys, subject: string, now: () => number = Date.now) {
    this.keys = keys;
    this.#subject = subject;
    this.#now = now;
  }

  token(audience: string): string {
    const nowS = Math.floor(this.#now() / 1000);
    const cached = this.#tokens.get(audience);
    if (cached && nowS < cached.exp - RENEW_BEFORE_S) return cached.token;
    if (this.#tokens.size >= MAX_CACHED_AUDIENCES) this.#tokens.clear();
    const exp = nowS + TOKEN_LIFE_S;
    const token = signVapidToken(this.keys, audience, this.#subject, exp);
    this.#tokens.set(audience, { token, exp });
    return token;
  }

  /** `vapid t=<token>, k=<key>` for an endpoint, whose origin is the token's audience. */
  authorization(endpoint: string): string {
    return `vapid t=${this.token(new URL(endpoint).origin)}, k=${this.keys.publicKeyText}`;
  }
}
