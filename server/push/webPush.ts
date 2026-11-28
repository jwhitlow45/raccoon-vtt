import { createCipheriv, createECDH, createHmac, hkdfSync, randomBytes, type ECDH, type KeyObject } from "node:crypto";
import { request, type Dispatcher } from "undici";
import { untilAborted } from "../assets/egress.ts";

/**
 * Web Push messages: RFC 8291's `aes128gcm` encryption of a turn alert's
 * payload for one subscription, and the POST that carries it to the push
 * service (RFC 8030), all from node:crypto (docs/design/design-v1-turn-alerts.md
 * 4.4, D-261128-226).
 */

/** Every payload is padded to this many bytes before encryption, so a room name's length does not show (D-261128-221). */
export const PADDED_PLAINTEXT = 512;
/** RFC 8188's record size: one record holds the whole padded payload with its tag. */
const RECORD_SIZE = 4096;
const SALT_BYTES = 16;
const TAG_BYTES = 16;
/** How long a push service keeps an alert for a phone that is offline (D-261128-237). */
export const TTL_SECONDS = 600;

const KEY_INFO = Buffer.from("WebPush: info\0");
const CEK_INFO = Buffer.from("Content-Encoding: aes128gcm\0");
const NONCE_INFO = Buffer.from("Content-Encoding: nonce\0");

function hkdf(salt: Buffer, ikm: Buffer, info: Buffer, length: number): Buffer {
  return Buffer.from(hkdfSync("sha256", ikm, salt, info, length));
}

/**
 * The message for one subscription, under a fresh salt and a fresh
 * ephemeral key every time, so no two messages share a key or a nonce.
 */
export function encryptPush(payload: Buffer, uaPublic: Buffer, authSecret: Buffer): Buffer {
  const ephemeral = createECDH("prime256v1");
  ephemeral.generateKeys();
  return encryptPushWith(payload, PADDED_PLAINTEXT, uaPublic, authSecret, randomBytes(SALT_BYTES), ephemeral);
}

/**
 * RFC 8291 section 3 and RFC 8188 with a given salt and ephemeral key.
 * Internal: only encryptPush and webPush.test.ts's Appendix A vector call
 * it, and a test fails if anything else does, since a salt or key used
 * twice would reuse a nonce.
 *
 * One record: the payload, the 0x02 delimiter of a last record, and zeros
 * to `paddedLength`, sealed with AES-128-GCM, after the header of the salt,
 * the record size, and the server's ephemeral key as its key id.
 */
export function encryptPushWith(payload: Buffer, paddedLength: number, uaPublic: Buffer, authSecret: Buffer, salt: Buffer, ephemeral: ECDH): Buffer {
  if (payload.length + 1 > paddedLength) throw new Error("payload too long to pad");
  const asPublic = ephemeral.getPublicKey();
  const secret = ephemeral.computeSecret(uaPublic);
  const ikm = hkdf(authSecret, secret, Buffer.concat([KEY_INFO, uaPublic, asPublic]), 32);
  const cek = hkdf(salt, ikm, CEK_INFO, 16);
  const nonce = hkdf(salt, ikm, NONCE_INFO, 12);
  const plain = Buffer.alloc(paddedLength);
  payload.copy(plain);
  plain[payload.length] = 2;
  const cipher = createCipheriv("aes-128-gcm", cek, nonce, { authTagLength: TAG_BYTES });
  const sealed = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(SALT_BYTES + 4 + 1);
  salt.copy(header);
  header.writeUInt32BE(RECORD_SIZE, SALT_BYTES);
  header[SALT_BYTES + 4] = asPublic.length;
  return Buffer.concat([header, asPublic, sealed]);
}

/**
 * The alert's payload: the room's id and name, and nothing else from the
 * room (D-261128-221). The worker writes "Your turn" itself. A room name
 * is at most 80 characters, far under the padding, but a name that would
 * not fit is cut rather than refused.
 */
export function turnPayload(roomId: string, roomName: string): Buffer {
  let name = roomName;
  for (;;) {
    const payload = Buffer.from(JSON.stringify({ v: 1, k: "turn", room: roomId, name }));
    if (payload.length < PADDED_PLAINTEXT) return payload;
    name = [...name].slice(0, -1).join("");
  }
}

/**
 * The Topic header: 22 base64url characters of HMAC-SHA256 under the
 * server's topic key over the room id, a zero byte and the endpoint's hash.
 * A newer alert replaces an older one waiting for the same phone, and a
 * push service cannot group a room's devices by it, since it differs from
 * subscription to subscription (D-261128-263).
 */
export function topicOf(topicKey: KeyObject, roomId: string, endpointHash: Buffer): string {
  return createHmac("sha256", topicKey).update(roomId, "utf8").update(Buffer.of(0)).update(endpointHash).digest("base64url").slice(0, 22);
}

/** The request's headers (design 4.3, D-261128-237). */
export function pushHeaders(authorization: string, topic: string): Record<string, string> {
  return {
    "content-encoding": "aes128gcm",
    "content-type": "application/octet-stream",
    ttl: String(TTL_SECONDS),
    urgency: "high",
    topic,
    authorization,
  };
}

/**
 * A subscription's keys from the page, as stored: a P-256 point the server
 * can agree a secret with, checked by one ECDH, and a 16-byte auth secret.
 * Null for anything else, so a bad key is refused when it is offered
 * rather than failing every send.
 */
export function subscriptionKeys(p256dh: string, auth: string): { p256dh: Buffer; auth: Buffer } | null {
  const base64url = /^[A-Za-z0-9_-]+={0,2}$/;
  if (!base64url.test(p256dh) || !base64url.test(auth)) return null;
  const point = Buffer.from(p256dh, "base64url");
  const secret = Buffer.from(auth, "base64url");
  if (point.length !== 65 || point[0] !== 4 || secret.length !== 16) return null;
  try {
    const probe = createECDH("prime256v1");
    probe.generateKeys();
    probe.computeSecret(point);
  } catch {
    return null;
  }
  return { p256dh: point, auth: secret };
}

/** A push service's answer: its status and any Retry-After in seconds, or no answer at all. */
export type PushAnswer = { kind: "status"; status: number; retryAfterS: number | null } | { kind: "failed" } | { kind: "aborted" };

const MAX_ANSWER_BYTES = 16 * 1024;

/** Retry-After as seconds from now: a number of seconds or an HTTP date. */
export function retryAfterSeconds(value: string | string[] | undefined, now: number): number | null {
  const text = Array.isArray(value) ? value[0] : value;
  if (text === undefined) return null;
  if (/^\d+$/.test(text.trim())) return Number(text.trim());
  const at = Date.parse(text);
  return Number.isNaN(at) ? null : Math.max(0, Math.ceil((at - now) / 1000));
}

/**
 * One POST of a message, which follows no redirect (undici's request
 * follows none), within `timeoutMs`, ended at once by `stop`. The answer's
 * body is read and dropped. A request `stop` ended is `aborted`, any other
 * failure, a timeout included, is `failed`.
 */
export async function sendPush(
  dispatcher: Dispatcher,
  url: string,
  headers: Record<string, string>,
  body: Buffer,
  stop: AbortSignal,
  timeoutMs: number,
  now: () => number = Date.now,
): Promise<PushAnswer> {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(timeoutMs)]);
  try {
    const pending = request(url, { dispatcher, method: "POST", headers, body, signal, headersTimeout: timeoutMs, bodyTimeout: timeoutMs });
    const res = await untilAborted(pending, signal, (late) => late.body.destroy());
    await res.body.dump({ limit: MAX_ANSWER_BYTES }).catch(() => undefined);
    return { kind: "status", status: res.statusCode, retryAfterS: retryAfterSeconds(res.headers["retry-after"], now()) };
  } catch {
    return stop.aborted ? { kind: "aborted" } : { kind: "failed" };
  }
}
