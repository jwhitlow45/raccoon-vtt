import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { pushEndpointProblem } from "#shared/pushServices.ts";
import { accessErrors, type AuthKit, HttpError, parseBody, requireGrant, requireSession, roomParam } from "../auth/http.ts";
import { CheckoutTimeout, type Queryable } from "../auth/tx.ts";
import { turnAlertsOn } from "../config.ts";
import { deleteSubscription, endpointHash, putSubscription, renewSubscription, TURN_ALERT_CAPS, type NewerEpoch, type PutKind, type Subscription, type TurnAlertCaps } from "../push/store.ts";
import { vapidKeys } from "../push/vapid.ts";
import { subscriptionKeys } from "../push/webPush.ts";

/**
 * A device's turn alert subscriptions (docs/design/design-v1-turn-alerts.md 4.3):
 *
 * - PUT /api/rooms/:id/turn-alerts stores this device's subscription for
 *   one room, renewing every room it enrolled when it names the endpoint
 *   it `replaces`. Only a player grant holds one: a DM gets no alerts
 *   (D-261128-233).
 * - PUT /api/turn-alerts is the service worker's renewal after its
 *   subscription changed: it rewrites this session's rows that hold the old
 *   endpoint and creates none.
 * - DELETE /api/rooms/:id/turn-alerts removes this device's row in a room.
 *
 * The room PUT and the DELETE each carry the order of the intent they serve,
 * and the PUT the gen of its endpoint, which server/push/store.ts guards
 * (D-261129-431). A request the guard refuses answers 204 as one it applied,
 * since the browser's newer request already holds. One under an epoch below
 * the session's answers 409 turn_alerts_epoch with that epoch instead
 * (D-261129-432), so a page whose store was replaced learns the epoch it
 * must start above.
 *
 * Each takes the room cookie (a table display's session is no session
 * here), the CSRF rule and JSON bodies as every route does, and a bucket of
 * 30 an hour per session for every call that changes something. A room PUT
 * that changes nothing, as each room open and reload sends, takes a bucket
 * of its own (D-261129-510). While the server's switch is off each answers
 * 404 turn_alerts_off.
 */

/** Wide enough that a long endpoint reaches pushEndpointProblem and its own refusal, rather than reading as a malformed body. */
const EndpointText = z.string().max(4096);
const Keys = z.object({ p256dh: z.string().max(200), auth: z.string().max(100) });
/** An order or a gen: zod's `int()` takes only safe integers, so a seq is exact as a number and as a bigint. */
const Order = z.object({ epoch: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), seq: z.number().int().min(1) });
const RoomBody = z.object({ endpoint: EndpointText, keys: Keys, replaces: EndpointText.optional(), order: Order, gen: Order });
const SessionBody = z.object({ endpoint: EndpointText, keys: Keys, replaces: EndpointText });
const DeleteBody = z.object({ order: Order });

/** Each session's calls to these routes an hour that change something: a DELETE, a renewal, a refused call, and a room PUT that stores something new. */
export const TURN_ALERT_CALLS_PER_HOUR = 30;
/**
 * Each session's room PUTs an hour that change nothing, which a device
 * sends at each room open and reload (D-261129-510). One every 12 s for an
 * hour is past any person's room opens, and it stays bounded, since each
 * still takes a transaction under the turn alerts lock.
 */
export const TURN_ALERT_REPEATS_PER_HOUR = 300;

export type TurnAlertRouteOptions = { caps?: TurnAlertCaps };

/** The subscription a body offers, refused with its reason. */
function subscriptionOf(body: { endpoint: string; keys: { p256dh: string; auth: string } }): Subscription {
  const problem = pushEndpointProblem(body.endpoint);
  if (problem !== null) throw new HttpError(400, problem);
  const keys = subscriptionKeys(body.keys.p256dh, body.keys.auth);
  if (!keys) throw new HttpError(400, "push_keys_bad");
  const endpoint = new URL(body.endpoint).href;
  return { endpoint, endpointHash: endpointHash(endpoint), ...keys };
}

function olderEpoch(refused: NewerEpoch): HttpError {
  return new HttpError(409, "turn_alerts_epoch", { extra: { epoch: refused.newerEpoch } });
}

/**
 * The hash of the endpoint a renewal replaces, normalized as a new one is
 * (D-261128-275). Only its URL form is checked: a row stored under a host
 * the list has since dropped must still be found and rewritten.
 */
function replacedHash(text: string): Buffer {
  let href: string;
  try {
    href = new URL(text).href;
  } catch {
    throw new HttpError(400, "push_endpoint_bad");
  }
  return endpointHash(href);
}

export async function registerTurnAlertRoutes(app: FastifyInstance, kit: AuthKit, options: TurnAlertRouteOptions = {}): Promise<void> {
  const caps = options.caps ?? TURN_ALERT_CAPS;
  const on = turnAlertsOn(kit.config);
  const offered = (): Buffer => vapidKeys(kit.config.roomSecretKey).fingerprint;
  const off = (): void => {
    if (!on) throw new HttpError(404, "turn_alerts_off");
  };

  /**
   * A DELETE and a renewal are charged before the body is read, so a call its body then fails counts too, and a room
   * PUT once it is known what it does, a body it refuses as a change. A call the bucket refuses is not charged, so it
   * never pushes the wait further out. Kept in the limits' table, on the database's clock. `q` is the PUT's own
   * transaction inside it, never the pool, since a second checkout while the PUT holds its connection and the lock
   * would leave every PUT waiting on the pool (TA-B-OPUS-28, D-261129-520).
   */
  const charge = async (q: Queryable, sessionId: string, kind: PutKind = "change"): Promise<void> => {
    const key = kind === "change" ? `talert:${sessionId}` : `talert-same:${sessionId}`;
    const max = kind === "change" ? TURN_ALERT_CALLS_PER_HOUR : TURN_ALERT_REPEATS_PER_HOUR;
    const { rows } = await q.query<{ n: number; wait: number | null }>(
      `select count(*)::int as n, extract(epoch from min(at) + interval '1 hour' - now())::float8 as wait
       from rate_events where key = $1 and at > now() - interval '1 hour'`,
      [key],
    );
    const row = rows[0];
    if (row && row.n >= max) throw new HttpError(429, "rate_limited", { retryAfter: Math.max(1, Math.ceil(row.wait ?? 1)) });
    await q.query("insert into rate_events (key, at) values ($1, now())", [key]);
  };
  /** A store transaction that got no connection in time is a busy server, which the page tries again. */
  const unstalled = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      if (err instanceof CheckoutTimeout) throw new HttpError(503, "busy", { retryAfter: 2 });
      throw err;
    }
  };

  await app.register(async (r) => {
    r.setErrorHandler(accessErrors);

    r.put("/api/rooms/:id/turn-alerts", async (req, reply) => {
      off();
      const roomId = roomParam(req);
      const grant = await requireGrant(kit, req, reply, roomId);
      if (grant.role !== "player") throw new HttpError(403, "not_a_player");
      let parsed: { body: z.infer<typeof RoomBody>; sub: Subscription; replaces: Buffer | null };
      try {
        const body = parseBody(RoomBody, req.body);
        parsed = { body, sub: subscriptionOf(body), replaces: body.replaces === undefined ? null : replacedHash(body.replaces) };
      } catch (err) {
        await charge(kit.pool, grant.sessionId);
        throw err;
      }
      const { body, sub, replaces } = parsed;
      // The bucket follows what the PUT does, so a room open's repeat never spends the calls that turning alerts on needs.
      const result = await unstalled(() =>
        putSubscription(kit.pool, { sessionId: grant.sessionId, roomId, sub, vapidKey: offered(), replaces, order: body.order, gen: body.gen }, caps, (tx, kind) => charge(tx, grant.sessionId, kind)),
      );
      if (result === "no_grant") throw new HttpError(403, "no_access");
      if (result === "room_full") throw new HttpError(409, "turn_alerts_full");
      if (result === "server_full") throw new HttpError(507, "turn_alerts_full");
      if (typeof result === "object") throw olderEpoch(result);
      return reply.code(204).send();
    });

    r.put("/api/turn-alerts", async (req, reply) => {
      off();
      const session = await requireSession(kit, req, reply);
      await charge(kit.pool, session.sessionId);
      const body = parseBody(SessionBody, req.body);
      const sub = subscriptionOf(body);
      await unstalled(() => renewSubscription(kit.pool, { sessionId: session.sessionId, sub, vapidKey: offered(), replaces: replacedHash(body.replaces) }));
      return reply.code(204).send();
    });

    r.delete("/api/rooms/:id/turn-alerts", async (req: FastifyRequest, reply) => {
      off();
      const roomId = roomParam(req);
      // A device with no session has no row anywhere, so there is nothing to refuse.
      const session = await kit.auth.session(req, reply);
      if (session) {
        await charge(kit.pool, session.sessionId);
        const body = parseBody(DeleteBody, req.body);
        const result = await unstalled(() => deleteSubscription(kit.pool, { sessionId: session.sessionId, roomId, order: body.order }));
        if (typeof result === "object") throw olderEpoch(result);
      }
      return reply.code(204).send();
    });
  });
}
