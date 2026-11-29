import { createHash } from "node:crypto";
import type pg from "pg";
import type { Queryable } from "../auth/tx.ts";
import { type TxOptions, withTx } from "../auth/tx.ts";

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
 *
 * Each room PUT and DELETE carries an order (D-261129-431): the epoch of the
 * browser's store and a number drawn from that store's counter. The server
 * applies only an order above the row's, or above the tombstone a DELETE
 * leaves in turn_alert_tombstones, so a closed tab's PUT that lands after
 * another tab's Forget stores nothing. A PUT also carries the gen of the
 * endpoint it offers, and a row takes that endpoint only when the gen is
 * above its own, so a late PUT never puts back an endpoint the browser has
 * since replaced. A refusal answers as a success does, since the browser's
 * newer request already holds, except a request from an older store epoch
 * (D-261129-432), which is refused with the session's current epoch.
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

/** A room PUT's or DELETE's order, or a PUT's gen: its browser store's epoch and a number from that store's counter. */
export type Order = { epoch: string; seq: number };

/** A request under an epoch below the session's, refused with that newer epoch (D-261129-432). */
export type NewerEpoch = { newerEpoch: string };

/** `stale`: the order guard refused it, and it answers as `stored` does. */
export type PutResult = "stored" | "stale" | "no_grant" | "room_full" | "server_full" | NewerEpoch;

/**
 * What a room PUT does, for the route's buckets (D-261129-510): `change`
 * stores something new, a row, an endpoint, keys or a key, moves the
 * endpoint from another session, renews across rooms, or starts a new store
 * epoch, and `same` changes nothing past raising the row's order or gen, as
 * each room open and reload repeats.
 */
export type PutKind = "change" | "same";

export function endpointHash(endpoint: string): Buffer {
  return createHash("sha256").update(endpoint, "utf8").digest();
}

/**
 * Each row PUT, rewrite and DELETE holds this for its transaction, so the caps' counts and the endpoint moves never
 * race, and a room's PUTs and DELETEs and a session's epochs are read and written in one order.
 */
const WRITE_LOCK = "select pg_advisory_xact_lock(hashtext('raccoon:turn-alerts'))";
/**
 * Every transaction here waits this long at most for its connection, so a
 * stalled pool refuses a request at once rather than holding it, and none
 * checks out a second connection while it holds one and the lock
 * (TA-B-OPUS-28, D-261129-520).
 */
const TX: TxOptions = { checkoutMs: 2_000 };

/** A refusal raised inside the transaction, so what it already rewrote rolls back. */
class Refused extends Error {
  readonly result: "no_grant" | "room_full" | "server_full";
  constructor(result: Refused["result"]) {
    super(result);
    this.result = result;
  }
}

/**
 * The epoch rule (D-261129-432). A browser that lost its store starts a new
 * epoch, whose counter starts over. An epoch begins with the time its store
 * was made, so epochs compare as text in the order their stores began, and
 * the session keeps only its highest. A request under a higher epoch makes
 * it current, and one under a lower epoch gets the current one back and
 * changes nothing. So a request still on the wire from a store the browser
 * since lost can never take over from the live one. Null when `epoch` is
 * current once the rule has run.
 */
async function newerEpoch(tx: Queryable, sessionId: string, epoch: string): Promise<string | null> {
  const { rows } = await tx.query<{ epoch: string }>("select epoch from turn_alert_epochs where session_id = $1", [sessionId]);
  const current = rows[0]?.epoch;
  if (current !== undefined && epoch < current) return current;
  if (epoch !== current) {
    await tx.query("insert into turn_alert_epochs (session_id, epoch) values ($1, $2) on conflict (session_id) do update set epoch = excluded.epoch", [
      sessionId,
      epoch,
    ]);
  }
  return null;
}

/**
 * Whether `next` is above `stored`: a higher epoch, or the same epoch and a
 * higher seq. Epochs compare by code unit here rather than in SQL, whose
 * collation could order them otherwise. The '' of a value from before the
 * guard is below every epoch a browser sends.
 */
function above(next: Order, stored: Order): boolean {
  return next.epoch > stored.epoch || (next.epoch === stored.epoch && next.seq > stored.seq);
}

type HeldRow = { order: Order; gen: Order; endpointHash: Buffer; p256dh: Buffer; auth: Buffer; vapidKey: Buffer };

/** What the session holds for the room: a row with its order, gen and what it sends with, a tombstone's order, or neither. */
async function heldFor(tx: Queryable, sessionId: string, roomId: string): Promise<{ row: HeldRow | null; tombstone: Order | null }> {
  // Each seq is a safe integer, so the bigint's text reads back exactly.
  const rows = await tx.query<{ order_epoch: string; order_seq: string; gen_epoch: string; gen_seq: string; endpoint_hash: Buffer; p256dh: Buffer; auth: Buffer; vapid_key: Buffer }>(
    "select order_epoch, order_seq, gen_epoch, gen_seq, endpoint_hash, p256dh, auth, vapid_key from turn_alert_subscriptions where session_id = $1 and room_id = $2",
    [sessionId, roomId],
  );
  const tombstones = await tx.query<{ order_epoch: string; order_seq: string }>(
    "select order_epoch, order_seq from turn_alert_tombstones where session_id = $1 and room_id = $2",
    [sessionId, roomId],
  );
  const r = rows.rows[0];
  const t = tombstones.rows[0];
  return {
    row: r
      ? { order: { epoch: r.order_epoch, seq: Number(r.order_seq) }, gen: { epoch: r.gen_epoch, seq: Number(r.gen_seq) }, endpointHash: r.endpoint_hash, p256dh: r.p256dh, auth: r.auth, vapidKey: r.vapid_key }
      : null,
    tombstone: t ? { epoch: t.order_epoch, seq: Number(t.order_seq) } : null,
  };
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
 * Whether a PUT whose gen the row takes stores anything new: a row, an
 * endpoint, keys or a key, the move of its endpoint from another session in
 * the room, or a renewal of this session's rows under `replaces`. One that
 * repeats the row only raises its gen (D-261129-510).
 */
async function changes(tx: Queryable, put: { sessionId: string; roomId: string; sub: Subscription; vapidKey: Buffer; replaces: Buffer | null }, row: HeldRow | null): Promise<boolean> {
  const { sub } = put;
  if (row === null || !row.endpointHash.equals(sub.endpointHash) || !row.p256dh.equals(sub.p256dh) || !row.auth.equals(sub.auth) || !row.vapidKey.equals(put.vapidKey)) return true;
  const moved = await tx.query("select 1 from turn_alert_subscriptions where room_id = $1 and endpoint_hash = $2 and session_id <> $3 limit 1", [put.roomId, sub.endpointHash, put.sessionId]);
  if ((moved.rowCount ?? 0) > 0) return true;
  if (put.replaces === null) return false;
  const renews = await tx.query("select 1 from turn_alert_subscriptions where session_id = $1 and endpoint_hash = $2 limit 1", [put.sessionId, put.replaces]);
  return (renews.rowCount ?? 0) > 0;
}

/**
 * A device's PUT for one room. Only a current player grant may hold a row.
 * Past the order guard (D-261129-431), the row's order rises to the PUT's
 * and any tombstone goes. The row takes the PUT's endpoint only when the
 * PUT's gen is above its own, and only then do the renewal across rooms and
 * the move from another session run. A new row past the member's four
 * replaces that member's oldest, and the room's and the server's caps refuse
 * it. A refusal rolls back the PUT's writes and keeps its charge. `charge`
 * is told what the PUT does before it writes anything of its own, on the
 * PUT's own transaction, so a bucket's 429 it throws rolls the PUT back
 * whole, and it never needs a second connection while this one holds the
 * lock (TA-B-OPUS-28).
 */
export async function putSubscription(
  pool: pg.Pool,
  put: { sessionId: string; roomId: string; sub: Subscription; vapidKey: Buffer; replaces: Buffer | null; order: Order; gen: Order },
  caps: TurnAlertCaps = TURN_ALERT_CAPS,
  charge: (tx: Queryable, kind: PutKind) => Promise<void> = async () => undefined,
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
      if (memberId === undefined) {
        // Charged as a change, so a refusal is never free, and answered rather than thrown, so the commit keeps the charge.
        await charge(tx, "change");
        return "no_grant" as const;
      }
      const epochs = await tx.query<{ epoch: string }>("select epoch from turn_alert_epochs where session_id = $1", [sessionId]);
      const epochMoves = epochs.rows[0]?.epoch !== put.order.epoch;
      const newer = await newerEpoch(tx, sessionId, put.order.epoch);
      if (newer !== null) {
        await charge(tx, "same");
        return { newerEpoch: newer };
      }
      const { row, tombstone } = await heldFor(tx, sessionId, roomId);
      if (tombstone && !above(put.order, tombstone)) {
        await charge(tx, "same");
        return "stale" as const;
      }
      const order = row === null || above(put.order, row.order) ? put.order : row.order;
      // Only the order's epoch moves the session's, so a gen is compared with the row's alone.
      const takes = row === null || above(put.gen, row.gen);
      // A new store epoch is a change whatever the row does. A PUT whose gen the row refuses only raises its order.
      await charge(tx, epochMoves || (takes && (await changes(tx, put, row))) ? "change" : "same");
      // A refusal from here on undoes the PUT's writes alone, so the commit keeps the charge, and the caps' refusals are never free either.
      await tx.query("savepoint put_writes");
      try {
        return await writePut(tx, put, caps, { row, tombstone, order, takes, memberId });
      } catch (err) {
        const refused = err instanceof Refused ? err.result : (err as { code?: unknown }).code === "23503" ? "no_grant" : null;
        if (refused === null) throw err;
        await tx.query("rollback to savepoint put_writes");
        return refused;
      }
    }, TX);
  } catch (err) {
    // The grant went between the check and the insert.
    if ((err as { code?: unknown }).code === "23503") return "no_grant";
    throw err;
  }
}

/** A PUT's writes past the order guard and its charge. A refusal throws Refused, which its caller rolls back to before them. */
async function writePut(
  tx: Queryable,
  put: { sessionId: string; roomId: string; sub: Subscription; vapidKey: Buffer; replaces: Buffer | null; order: Order; gen: Order },
  caps: TurnAlertCaps,
  held: { row: HeldRow | null; tombstone: Order | null; order: Order; takes: boolean; memberId: string },
): Promise<"stored"> {
  const { sessionId, roomId, sub, vapidKey } = put;
  const { row, tombstone, order, takes, memberId } = held;
  if (!takes) {
    await tx.query("update turn_alert_subscriptions set order_epoch = $3, order_seq = $4 where session_id = $1 and room_id = $2", [
      sessionId,
      roomId,
      order.epoch,
      order.seq,
    ]);
    return "stored" as const;
  }
  if (put.replaces) await rewrite(tx, sessionId, put.replaces, sub, vapidKey);
  // A known endpoint under another session moves to this one, so a phone that rejoined as someone else never
  // gets the old member's alerts.
  await tx.query("delete from turn_alert_subscriptions where room_id = $1 and endpoint_hash = $2 and session_id <> $3", [roomId, sub.endpointHash, sessionId]);
  if (row === null) {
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
    `insert into turn_alert_subscriptions as t (session_id, room_id, endpoint, endpoint_hash, p256dh, auth, vapid_key, order_epoch, order_seq, gen_epoch, gen_seq)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict (session_id, room_id) do update set
       endpoint = excluded.endpoint, p256dh = excluded.p256dh, auth = excluded.auth,
       ok_at = case when t.endpoint_hash = excluded.endpoint_hash and t.vapid_key = excluded.vapid_key then t.ok_at end,
       denials = case when t.endpoint_hash = excluded.endpoint_hash and t.vapid_key = excluded.vapid_key then t.denials else 0 end,
       denied_until = case when t.endpoint_hash = excluded.endpoint_hash and t.vapid_key = excluded.vapid_key then t.denied_until end,
       failures = case when t.endpoint_hash = excluded.endpoint_hash and t.vapid_key = excluded.vapid_key then t.failures else 0 end,
       endpoint_hash = excluded.endpoint_hash, vapid_key = excluded.vapid_key,
       order_epoch = excluded.order_epoch, order_seq = excluded.order_seq, gen_epoch = excluded.gen_epoch, gen_seq = excluded.gen_seq`,
    [sessionId, roomId, sub.endpoint, sub.endpointHash, sub.p256dh, sub.auth, vapidKey, order.epoch, order.seq, put.gen.epoch, put.gen.seq],
  );
  if (tombstone) await tx.query("delete from turn_alert_tombstones where session_id = $1 and room_id = $2", [sessionId, roomId]);
  return "stored" as const;
}

/**
 * The worker's renewal (design 4.3 PUT /api/turn-alerts): rewrites this session's rows that hold the old endpoint, and
 * creates none. It carries no order, so each row keeps its order and gen, and a tombstone, kept in its own table, is
 * never brought back.
 */
export async function renewSubscription(pool: pg.Pool, put: { sessionId: string; sub: Subscription; vapidKey: Buffer; replaces: Buffer }): Promise<number> {
  return withTx(
    pool,
    async (tx) => {
      await tx.query(WRITE_LOCK);
      return rewrite(tx, put.sessionId, put.replaces, put.sub, put.vapidKey);
    },
    TX,
  );
}

/** `stale`: the order guard refused it, and it answers as `removed` does. */
export type DeleteResult = "removed" | "stale" | NewerEpoch;

/**
 * A device's DELETE for one room (D-261129-431). Past the order guard, its
 * row goes and a tombstone keeps the order, so an older PUT that lands later
 * stores nothing. An order equal to the row's or the tombstone's is a replay.
 * With no grant to hold a tombstone the row is already gone with it, so
 * there is nothing to keep.
 */
export async function deleteSubscription(pool: pg.Pool, del: { sessionId: string; roomId: string; order: Order }): Promise<DeleteResult> {
  const { sessionId, roomId, order } = del;
  try {
    return await withTx(pool, async (tx) => {
      await tx.query(WRITE_LOCK);
      const newer = await newerEpoch(tx, sessionId, order.epoch);
      if (newer !== null) return { newerEpoch: newer };
      const { row, tombstone } = await heldFor(tx, sessionId, roomId);
      const last = row?.order ?? tombstone;
      if (last && !above(order, last)) return "stale" as const;
      await tx.query("delete from turn_alert_subscriptions where session_id = $1 and room_id = $2", [sessionId, roomId]);
      await tx.query(
        `insert into turn_alert_tombstones (session_id, room_id, order_epoch, order_seq)
         select session_id, room_id, $3, $4 from grants where session_id = $1 and room_id = $2
         on conflict (session_id, room_id) do update set order_epoch = excluded.order_epoch, order_seq = excluded.order_seq`,
        [sessionId, roomId, order.epoch, order.seq],
      );
      return "removed" as const;
    }, TX);
  } catch (err) {
    // The grant or the session went during the DELETE, and the row went with it.
    if ((err as { code?: unknown }).code === "23503") return "removed";
    throw err;
  }
}

const REVISION = "session_id = $1 and room_id = $2 and endpoint_hash = $3 and vapid_key = $4";

/** The sweep's test of a row's or a tombstone's grant `t`: a current player's, on a live room session. */
const LIVE_GRANT = `exists (
  select 1 from grants g
  join rooms r on r.id = g.room_id
  join sessions s on s.id = g.session_id
  where g.session_id = t.session_id and g.room_id = t.room_id and g.role = 'player' and g.epoch = r.player_epoch
    and s.purpose = 'room' and s.expires_at > now())`;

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
   * enrolled (D-261128-280). Tombstones go by the same grant rule, so they
   * stay bounded by the live grants. The count is of rows only.
   */
  async sweep(): Promise<number> {
    const result = await this.#pool.query(`delete from turn_alert_subscriptions t where t.failures >= ${ROW_FAILURES} or not ${LIVE_GRANT}`);
    await this.#pool.query(`delete from turn_alert_tombstones t where not ${LIVE_GRANT}`);
    return result.rowCount ?? 0;
  }
}
