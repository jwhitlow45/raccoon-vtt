import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { pushEndpointProblem } from "#shared/pushServices.ts";
import { accessErrors, type AuthKit, HttpError, parseBody, requireGrant, requireSession, roomParam } from "../auth/http.ts";
import { turnAlertsOn } from "../config.ts";
import { deleteSubscription, endpointHash, putSubscription, renewSubscription, TURN_ALERT_CAPS, type Subscription, type TurnAlertCaps } from "../push/store.ts";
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
 * Each takes the room cookie (a table display's session is no session
 * here), the CSRF rule and JSON bodies as every route does, and a bucket of
 * 30 an hour per session. While the server's switch is off each answers
 * 404 turn_alerts_off.
 */

/** Wide enough that a long endpoint reaches pushEndpointProblem and its own refusal, rather than reading as a malformed body. */
const EndpointText = z.string().max(4096);
const Keys = z.object({ p256dh: z.string().max(200), auth: z.string().max(100) });
const RoomBody = z.object({ endpoint: EndpointText, keys: Keys, replaces: EndpointText.optional() });
const SessionBody = z.object({ endpoint: EndpointText, keys: Keys, replaces: EndpointText });

/** Each session's calls to these routes an hour. A device makes one at each room open. */
export const TURN_ALERT_CALLS_PER_HOUR = 30;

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
   * Charged before the body is read, so a call its body then fails counts too. A call the bucket refuses is not
   * charged, so it never pushes the wait further out. Kept in the limits' table, on the database's clock.
   */
  const charge = async (sessionId: string): Promise<void> => {
    const key = `talert:${sessionId}`;
    const { rows } = await kit.pool.query<{ n: number; wait: number | null }>(
      `select count(*)::int as n, extract(epoch from min(at) + interval '1 hour' - now())::float8 as wait
       from rate_events where key = $1 and at > now() - interval '1 hour'`,
      [key],
    );
    const row = rows[0];
    if (row && row.n >= TURN_ALERT_CALLS_PER_HOUR) throw new HttpError(429, "rate_limited", { retryAfter: Math.max(1, Math.ceil(row.wait ?? 1)) });
    await kit.pool.query("insert into rate_events (key, at) values ($1, now())", [key]);
  };

  await app.register(async (r) => {
    r.setErrorHandler(accessErrors);

    r.put("/api/rooms/:id/turn-alerts", async (req, reply) => {
      off();
      const roomId = roomParam(req);
      const grant = await requireGrant(kit, req, reply, roomId);
      if (grant.role !== "player") throw new HttpError(403, "not_a_player");
      await charge(grant.sessionId);
      const body = parseBody(RoomBody, req.body);
      const sub = subscriptionOf(body);
      const replaces = body.replaces === undefined ? null : replacedHash(body.replaces);
      const result = await putSubscription(kit.pool, { sessionId: grant.sessionId, roomId, sub, vapidKey: offered(), replaces }, caps);
      if (result === "no_grant") throw new HttpError(403, "no_access");
      if (result === "room_full") throw new HttpError(409, "turn_alerts_full");
      if (result === "server_full") throw new HttpError(507, "turn_alerts_full");
      return reply.code(204).send();
    });

    r.put("/api/turn-alerts", async (req, reply) => {
      off();
      const session = await requireSession(kit, req, reply);
      await charge(session.sessionId);
      const body = parseBody(SessionBody, req.body);
      const sub = subscriptionOf(body);
      await renewSubscription(kit.pool, { sessionId: session.sessionId, sub, vapidKey: offered(), replaces: replacedHash(body.replaces) });
      return reply.code(204).send();
    });

    r.delete("/api/rooms/:id/turn-alerts", async (req: FastifyRequest, reply) => {
      off();
      const roomId = roomParam(req);
      // A device with no session has no row anywhere, so there is nothing to refuse.
      const session = await kit.auth.session(req, reply);
      if (session) {
        await charge(session.sessionId);
        await deleteSubscription(kit.pool, session.sessionId, roomId);
      }
      return reply.code(204).send();
    });
  });
}
