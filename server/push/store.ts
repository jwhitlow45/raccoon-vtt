import { createHash } from "node:crypto";
import type pg from "pg";
import type { Queryable } from "../auth/tx.ts";
import { withTx } from "../auth/tx.ts";

/**
 * The turn alert rows (db/schema.sql turn_alert_subscriptions,
 * docs/design/design-v1-turn-alerts.md 4.2): one per device and room.
 *
 * Every write that changes a row's endpoint or its `vapid_key` clears its
 * outcome columns (D-261128-279), so proof a push service gave one endpoint
 * under one key never carries over to another. A row's revision is its
 * session, room, endpoint hash and key (D-261128-281), and every outcome
 * write and delete names the revision the send read, so an answer that
 * lands after a PUT replaced the endpoint changes nothing on the new row.
 */

/** A browser's push subscription as the server stores it. */
export type Subscription = { endpoint: string; endpointHash: Buffer; p256dh: Buffer; auth: Buffer };
/** The row a send read, as every outcome write names it. */
export type Revision = { sessionId: string; roomId: string; endpointHash: Buffer; vapidKey: Buffer };
/** A row whose grant is a current player's in a live room session. */
export type LiveRow = Revision & {
  endpoint: string;
  p256dh: Buffer;
  auth: Buffer;
  /** A push service took a push for this endpoint under `vapidKey`. */
  proven: boolean;
  /** The row's own back-off after a 401 or 403 has not ended. */
  backedOff: boolean;
};
/** What a push service's answer means for the row: 2xx, 404 or 410, 401 or 403, 400 or 413. */
export type RowOutcome = "ok" | "gone" | "denied" | "failed";

/** The sender's view of the rows, which its tests replace. */
export interface TurnAlertRows {
  liveRows(roomId: string, memberId: string): Promise<LiveRow[]>;
  outcome(revision: Revision, outcome: RowOutcome): Promise<void>;
  sweep(): Promise<number>;
}

/** Rows a member may have in a room, in a room, and on the server (design 4.2). */
export type TurnAlertCaps = { member: number; room: number; server: number };
export const TURN_ALERT_CAPS: TurnAlertCaps = { member: 4, room: 100, server: 50_000 };
/** 400 or 413 answers in a row that delete a row. */
export const ROW_FAILURES = 5;

export type PutResult = "stored" | "no_grant" | "room_full" | "server_full";

export function endpointHash(endpoint: string): Buffer {
  return createHash("sha256").update(endpoint, "utf8").digest();
}

/** Each row PUT and rewrite holds this for its transaction, so the caps' counts and the endpoint moves never race. */
const WRITE_LOCK = "select pg_advisory_xact_lock(hashtext('raccoon:turn-alerts'))";

/** A refusal raised inside the transaction, so what it already rewrote rolls back. */
class Refused extends Error {
  readonly result: PutResult;
  constructor(result: PutResult) {
    super(result);
    this.result = result;
  }
}

/**
 * Every row of the session that holds the old endpoint, in whichever room,
 * takes the new subscription (D-261128-264, 275). Another session's row in
 * one of those rooms that already holds the new endpoint is that phone's
 * old enrollment under someone else, so it goes first.
 */
async function rewrite(tx: Queryable, sessionId: string, replaces: Buffer, sub: Subscription, vapidKey: Buffer): Promise<number> {
  await tx.query(
    `delete from turn_alert_subscriptions t
     where t.endpoint_hash = $3 and t.session_id <> $1
       and t.room_id in (select room_id from turn_alert_subscriptions where session_id = $1 and endpoint_hash = $2)`,
    [sessionId, replaces, sub.endpointHash],
  );
  const result = await tx.query(
    `update turn_alert_subscriptions set
       endpoint = $3, p256dh = $4, auth = $5,
       ok_at = case when endpoint_hash = $6 and vapid_key = $7 then ok_at end,
       denials = case when endpoint_hash = $6 and vapid_key = $7 then denials else 0 end,
       denied_until = case when endpoint_hash = $6 and vapid_key = $7 then denied_until end,
       failures = case when endpoint_hash = $6 and vapid_key = $7 then failures else 0 end,
       endpoint_hash = $6, vapid_key = $7
     where session_id = $1 and endpoint_hash = $2`,
    [sessionId, replaces, sub.endpoint, sub.p256dh, sub.auth, sub.endpointHash, vapidKey],
  );
  return result.rowCount ?? 0;
}

/**
 * A device's PUT for one room: the renewal across rooms first when it names
 * the endpoint it replaces, then this room's row, created or rewritten.
 * Only a current player grant may hold one. A new row past the member's
 * four replaces that member's oldest, and the room's and the server's caps
 * refuse it. A refusal rolls back the whole PUT.
 */
export async function putSubscription(
  pool: pg.Pool,
  put: { sessionId: string; roomId: string; sub: Subscription; vapidKey: Buffer; replaces: Buffer | null },
  caps: TurnAlertCaps = TURN_ALERT_CAPS,
): Promise<PutResult> {
  const { sessionId, roomId, sub, vapidKey } = put;
  try {
    return await withTx(pool, async (tx) => {
      await tx.query(WRITE_LOCK);
      const grant = await tx.query<{ member_id: string }>(
        `select g.member_id from grants g join rooms r on r.id = g.room_id
         where g.session_id = $1 and g.room_id = $2 and g.role = 'player' and g.epoch = r.player_epoch`,
        [sessionId, roomId],
      );
      const memberId = grant.rows[0]?.member_id;
      if (memberId === undefined) throw new Refused("no_grant");
      if (put.replaces) await rewrite(tx, sessionId, put.replaces, sub, vapidKey);
      // A known endpoint under another session moves to this one, so a phone that rejoined as someone else never
      // gets the old member's alerts.
      await tx.query("delete from turn_alert_subscriptions where room_id = $1 and endpoint_hash = $2 and session_id <> $3", [roomId, sub.endpointHash, sessionId]);
      const existing = await tx.query("select 1 from turn_alert_subscriptions where session_id = $1 and room_id = $2", [sessionId, roomId]);
      if (existing.rowCount === 0) {
        await tx.query(
          `delete from turn_alert_subscriptions where (session_id, room_id) in (
             select t.session_id, t.room_id from turn_alert_subscriptions t
             join grants g on g.session_id = t.session_id and g.room_id = t.room_id
             where t.room_id = $1 and g.member_id = $2
             order by t.created_at desc, t.session_id desc offset $3)`,
          [roomId, memberId, caps.member - 1],
        );
        const counts = await tx.query<{ room: number; server: number }>(
          "select count(*) filter (where room_id = $1)::int as room, count(*)::int as server from turn_alert_subscriptions",
          [roomId],
        );
        const { room = 0, server = 0 } = counts.rows[0] ?? {};
        if (room >= caps.room) throw new Refused("room_full");
        if (server >= caps.server) throw new Refused("server_full");
      }
      await tx.query(
        `insert into turn_alert_subscriptions as t (session_id, room_id, endpoint, endpoint_hash, p256dh, auth, vapid_key)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (session_id, room_id) do update set
           endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth,
           ok_at = case when t.endpoint_hash = excluded.endpoint_hash and t.vapid_key = excluded.vapid_key then t.ok_at end,
           denials = case when t.endpoint_hash = excluded.endpoint_hash and t.vapid_key = excluded.vapid_key then t.denials else 0 end,
           denied_until = case when t.endpoint_hash = excluded.endpoint_hash and t.vapid_key = excluded.vapid_key then t.denied_until end,
           failures = case when t.endpoint_hash = excluded.endpoint_hash and t.vapid_key = excluded.vapid_key then t.failures else 0 end,
           endpoint_hash = excluded.endpoint_hash, vapid_key = excluded.vapid_key`,
        [sessionId, roomId, sub.endpoint, sub.endpointHash, sub.p256dh, sub.auth, vapidKey],
      );
      return "stored" as const;
    });
  } catch (err) {
    if (err instanceof Refused) return err.result;
    // The grant went between the check and the insert.
    if ((err as { code?: unknown }).code === "23503") return "no_grant";
    throw err;
  }
}

/** The worker's renewal (design 4.3 PUT /api/turn-alerts): rewrites this session's rows that hold the old endpoint, and creates none. */
export async function renewSubscription(pool: pg.Pool, put: { sessionId: string; sub: Subscription; vapidKey: Buffer; replaces: Buffer }): Promise<number> {
  return withTx(pool, async (tx) => {
    await tx.query(WRITE_LOCK);
    return rewrite(tx, put.sessionId, put.replaces, put.sub, put.vapidKey);
  });
}

/** A device's own row in a room, gone whether or not it was there. */
export async function deleteSubscription(q: Queryable, sessionId: string, roomId: string): Promise<void> {
  await q.query("delete from turn_alert_subscriptions where session_id = $1 and room_id = $2", [sessionId, roomId]);
}

const REVISION = "session_id = $1 and room_id = $2 and endpoint_hash = $3 and vapid_key = $4";

/** Each row's back-off after a 401 or 403: 15 minutes, doubling with each denial in a row, at most a day (D-261128-271). */
const DENIAL_BACKOFF = "least(interval '15 minutes' * power(2, least(denials, 8)), interval '1 day')";

/** The rows behind the sender: Postgres. */
export class PgTurnAlertRows implements TurnAlertRows {
  readonly #pool: Queryable;

  constructor(pool: Queryable) {
    this.#pool = pool;
  }

  /**
   * The member's rows in a room whose grant is a current player's, at the
   * room's player epoch, on a live room session. A password change leaves
   * a stale grant until its next check, and this reads past it.
   */
  async liveRows(roomId: string, memberId: string): Promise<LiveRow[]> {
    const { rows } = await this.#pool.query<{
      session_id: string;
      room_id: string;
      endpoint: string;
      endpoint_hash: Buffer;
      p256dh: Buffer;
      auth: Buffer;
      vapid_key: Buffer;
      proven: boolean;
      backed_off: boolean;
    }>(
      `select t.session_id, t.room_id, t.endpoint, t.endpoint_hash, t.p256dh, t.auth, t.vapid_key,
         t.ok_at is not null as proven, coalesce(t.denied_until > now(), false) as backed_off
       from turn_alert_subscriptions t
       join grants g on g.session_id = t.session_id and g.room_id = t.room_id
       join rooms r on r.id = t.room_id
       join sessions s on s.id = t.session_id
       where t.room_id = $1 and g.member_id = $2 and g.role = 'player' and g.epoch = r.player_epoch
         and s.purpose = 'room' and s.expires_at > now()
       order by t.created_at, t.session_id`,
      [roomId, memberId],
    );
    return rows.map((r) => ({
      sessionId: r.session_id,
      roomId: r.room_id,
      endpoint: r.endpoint,
      endpointHash: r.endpoint_hash,
      p256dh: r.p256dh,
      auth: r.auth,
      vapidKey: r.vapid_key,
      proven: r.proven,
      backedOff: r.backed_off,
    }));
  }

  async outcome(revision: Revision, outcome: RowOutcome): Promise<void> {
    const at = [revision.sessionId, revision.roomId, revision.endpointHash, revision.vapidKey];
    switch (outcome) {
      case "ok":
        await this.#pool.query(`update turn_alert_subscriptions set sent_at = now(), ok_at = now(), failures = 0, denials = 0, denied_until = null where ${REVISION}`, at);
        return;
      case "gone":
        await this.#pool.query(`delete from turn_alert_subscriptions where ${REVISION}`, at);
        return;
      case "denied":
        await this.#pool.query(`update turn_alert_subscriptions set sent_at = now(), denied_until = now() + ${DENIAL_BACKOFF}, denials = denials + 1 where ${REVISION}`, at);
        return;
      case "failed": {
        const { rows } = await this.#pool.query<{ failures: number }>(`update turn_alert_subscriptions set sent_at = now(), failures = failures + 1 where ${REVISION} returning failures`, at);
        if ((rows[0]?.failures ?? 0) >= ROW_FAILURES) await this.#pool.query(`delete from turn_alert_subscriptions where ${REVISION} and failures >= ${ROW_FAILURES}`, at);
        return;
      }
    }
  }

  /**
   * The hourly sweep (D-261128-235): rows whose grant is not a current
   * player's on a live room session, and rows at five failures. A row under
   * an old VAPID key stays, since a renewal must find every room it
   * enrolled (D-261128-280).
   */
  async sweep(): Promise<number> {
    const result = await this.#pool.query(
      `delete from turn_alert_subscriptions t
       where t.failures >= ${ROW_FAILURES}
          or not exists (
            select 1 from grants g
            join rooms r on r.id = g.room_id
            join sessions s on s.id = g.session_id
            where g.session_id = t.session_id and g.room_id = t.room_id and g.role = 'player' and g.epoch = r.player_epoch
              and s.purpose = 'room' and s.expires_at > now())`,
    );
    return result.rowCount ?? 0;
  }
}
