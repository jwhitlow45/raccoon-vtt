import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type pg from "pg";
import { z } from "zod";
import { LIMITS } from "#shared/limits.ts";
import { deviceLabel } from "../auth/device.ts";
import { checkGrant, putGrant, revokeGrants } from "../auth/grants.ts";
import {
  accessErrors,
  type AuthKit,
  Color,
  DM_COLOR,
  enforce,
  HttpError,
  Name,
  parseStoredBody,
  requireGrant,
  requireSession,
  roomParam,
  Token,
} from "../auth/http.ts";
import { dmLink, inviteLink } from "../auth/roomId.ts";
import { newMember, replaceDmKey } from "../auth/roomRecords.ts";
import { randomToken, sha256, tokenMatches } from "#core/server/tokens.ts";
import { withTx } from "../auth/tx.ts";
import { RoomFullError } from "../rooms/gateway.ts";

/**
 * DM access (design section 10.2): claiming DM with the key, device invites,
 * the DM devices list, removing a co-DM, and replacing the DM link.
 */

const MemberParam = z.string().min(1).max(64);
/**
 * Who a device with no member in the room becomes: one of the room's
 * current DM members (`memberId`, "This is me"), or a new DM member (`name`).
 * With neither, the answer is the list to choose from.
 */
const Who = { name: Name.optional(), color: Color.optional(), memberId: MemberParam.optional() };
const ClaimBody = z.object({ key: Token, ...Who });
const RedeemBody = z.object({ token: Token, ...Who });
const SessionParam = z.uuid();

const INVITE_MINUTES = 10;
/** Unused invites a room may hold at once, so a DM device cannot fill the table. */
const MAX_OPEN_INVITES = 20;

/**
 * The redemption statement from the design, verbatim in effect: an invite
 * from another room, a used one, an expired one, or one minted before a link
 * replacement matches nothing.
 */
const REDEEM = `update dm_invites set used_at = now()
  where token_hash = $1 and room_id = $2 and used_at is null and expires_at > now()
    and dm_epoch = (select dm_epoch from rooms where id = $2)
  returning room_id`;

const INVITE_VALID = `select 1 from dm_invites
  where token_hash = $1 and room_id = $2 and used_at is null and expires_at > now()
    and dm_epoch = (select dm_epoch from rooms where id = $2)`;

/** The invite's issuer still holds a current DM grant, locked so a sign-out of that device in flight is waited out and then seen. */
const ISSUER_HOLDS = `select 1 from dm_invites i
  join rooms r on r.id = i.room_id and r.dm_epoch = i.dm_epoch
  join grants g on g.session_id = i.created_by_session and g.room_id = i.room_id and g.role = 'dm' and g.epoch = r.dm_epoch
  where i.token_hash = $1 and i.room_id = $2
  for share of g`;

type LockedRoom = { dm_epoch: number; dm_key_hash: Buffer };

/**
 * What a DM claim and an invite redemption share once the secret checks
 * out: rotate the session (or create one), make the caller's member a DM
 * member, and write a DM grant at the current `dm_epoch`.
 *
 * `consume` re-checks the secret inside the transaction, under the room row
 * lock, so a link replaced or an invite spent a moment ago is refused.
 * `giveBack` undoes what `consume` spent, for a room that fills after the
 * pre-check.
 */
async function becomeDm(
  kit: AuthKit,
  req: FastifyRequest,
  reply: FastifyReply,
  roomId: string,
  who: { name?: string | undefined; color?: string | undefined; memberId?: string | undefined },
  consume: (tx: pg.PoolClient, room: LockedRoom) => Promise<void>,
  giveBack?: (tx: pg.PoolClient) => Promise<void>,
): Promise<{ roomId: string; memberId: string; role: "dm" }> {
  const ip = kit.ip(req);
  const current = await kit.sessions.lookup(req);
  const existing = current ? await checkGrant(kit.pool, kit.gateway, current.id, roomId) : null;

  // A device that is already in the room keeps its member: a player becomes
  // a DM member, and only this session's grant changes. That member's other
  // devices keep their player grants.
  //
  // A device with no member here is one DM's second phone or laptop far
  // more often than a new co-DM, so it may continue as a current DM member,
  // which keeps one person one member: one undo history, one set of
  // whispers. The DM key or invite already gives full DM rights. Picking a
  // DM member also opens that member's whispers, which the owner accepted:
  // whoever holds the DM key is trusted as the DM (design 10.2). A player
  // member can never be picked, which would put a player's whispers behind
  // the DM key.
  let memberId: string;
  let created: ReturnType<typeof newMember> | undefined;
  if (existing) {
    memberId = existing.memberId;
  } else if (who.memberId) {
    const member = await kit.gateway.getMember(roomId, who.memberId);
    if (!member) throw new HttpError(409, "member_removed");
    if (member.kind !== "dm") throw new HttpError(403, "not_a_dm");
    memberId = member.id;
  } else if (who.name) {
    // Refused here, a full room spends nothing. A join that fills the room
    // between this read and the add is met at the add below.
    const [players, dms] = await Promise.all([kit.gateway.playerRoster(roomId), kit.gateway.dmRoster(roomId)]);
    if (!players || !dms) throw new HttpError(404, "room_not_found");
    if (players.length + dms.length >= LIMITS.membersPerRoom) throw new HttpError(409, "room_full");
    created = newMember(who.name, who.color ?? DM_COLOR, "dm");
    memberId = created.id;
  } else {
    // Answered before the transaction, so asking never spends an invite.
    const dmMembers = (await kit.gateway.dmRoster(roomId)) ?? [];
    throw new HttpError(409, "choose_member", { extra: { roomId, dmMembers } });
  }

  const session = await withTx(kit.pool, async (tx) => {
    const { rows } = await tx.query<LockedRoom>("select dm_epoch, dm_key_hash from rooms where id = $1 for update", [
      roomId,
    ]);
    const room = rows[0];
    if (!room) throw new HttpError(404, "room_not_found");
    await consume(tx, room);
    let row = current ? await kit.sessions.rotate(tx, req, current.id) : await kit.sessions.create(tx, req);
    // A session adopted from the device's ask token keeps its id, so the
    // device's waiting requests follow it, and gets a new token, as every
    // DM claim does.
    if (row.adopted) row = await kit.sessions.rotate(tx, req, row.id);
    await putGrant(tx, { sessionId: row.id, roomId, memberId, role: "dm", epoch: room.dm_epoch });
    return row;
  });
  // The old token died with the commit, so the new cookie goes out whatever
  // happens next.
  kit.sessions.setCookie(reply, session.token);
  // A DM claim gets the device in: its join request here ends, and every
  // ask it began before now is refused (docs/design/design-v1-join-requests.md 5.1).
  kit.joinRequests.gotIn(roomId, session.id);

  if (created) {
    try {
      await kit.gateway.addMember(roomId, created);
    } catch (err) {
      // Even this rollback of a grant written a moment ago goes through the
      // one cleanup every DM grant removal uses. A room that filled since the
      // pre-check added nothing, so the invite comes back with the grant's
      // removal, before the access signal that has its issuer's invite card
      // read it again. Any other failure may have added the member, and a
      // second claim with the same invite would add another.
      await revokeGrants(kit, roomId, { by: "session", sessionId: session.id, role: "dm" }, err instanceof RoomFullError ? giveBack : undefined);
      throw err;
    }
  } else {
    await kit.gateway.setMemberKind(roomId, memberId, "dm");
    if (!(await kit.gateway.getMember(roomId, memberId))) {
      // The DM removed this device's member while it claimed. A grant must
      // never outlive its member: the device signs in again as a new one.
      await revokeGrants(kit, roomId, { by: "session", sessionId: session.id, role: "dm" });
      throw new HttpError(409, "member_removed");
    }
  }
  // Counted only once the member is in. A claim refused for a full room or a
  // removed member is not a join, and counting it would let a few refused
  // claims lock the room's joins for an hour.
  // Best effort: the claim has worked by now, so a failed count must not turn it into a 500 or skip the access change below.
  await kit.limits.recordSuccess(kit.pool, ip, roomId).catch((err: unknown) => req.log.warn({ err, roomId }, "a DM claim's join count could not be recorded"));
  // A new DM device, and maybe an invite used: the DM devices list and an
  // invite card waiting for its device change on every DM's screen. Its
  // member may already be online on another device, so presence alone does
  // not say so.
  kit.gateway.accessChanged(roomId);
  return { roomId, memberId, role: "dm" };
}

/** Redeems an invite for a room already known to hold it. */
async function redeem(
  kit: AuthKit,
  req: FastifyRequest,
  reply: FastifyReply,
  roomId: string,
  body: z.infer<typeof RedeemBody>,
): Promise<{ roomId: string; memberId: string; role: "dm" }> {
  const hash = sha256(body.token);
  enforce(await kit.limits.successes(kit.ip(req), roomId));
  // Checked before anything else, so a dead invite reads as dead rather than
  // asking for a name it will never use.
  const valid = await kit.pool.query(INVITE_VALID, [hash, roomId]);
  if (valid.rowCount !== 1) throw new HttpError(403, "bad_invite");
  return becomeDm(
    kit,
    req,
    reply,
    roomId,
    body,
    async (tx) => {
      const spent = await tx.query(REDEEM, [hash, roomId]);
      if (spent.rowCount !== 1) throw new HttpError(403, "bad_invite");
    },
    async (tx) => {
      // The room row first, as a link replacement locks it before the
      // grants, so the two never wait on each other. Only while the issuer
      // is still a DM device: signing it out deletes its unused invites,
      // and giving this one back after that would revive it.
      await tx.query("select 1 from rooms where id = $1 for update", [roomId]);
      const issuer = await tx.query(ISSUER_HOLDS, [hash, roomId]);
      if (issuer.rowCount === 1) await tx.query("update dm_invites set used_at = null where token_hash = $1 and room_id = $2", [hash, roomId]);
    },
  );
}

export async function registerDmRoutes(app: FastifyInstance, kit: AuthKit): Promise<void> {
  await app.register(async (r) => {
    r.setErrorHandler(accessErrors);
    r.post("/api/rooms/:id/dm", async (req, reply) => {
      const roomId = roomParam(req);
      const body = parseStoredBody(ClaimBody, req.body);
      const { rows } = await kit.pool.query<{ dm_key_hash: Buffer }>("select dm_key_hash from rooms where id = $1", [
        roomId,
      ]);
      const room = rows[0];
      if (!room) throw new HttpError(404, "room_not_found");

      const ip = kit.ip(req);
      enforce(await kit.limits.failures(roomId, ip));
      enforce(await kit.limits.successes(ip, roomId));
      if (!tokenMatches(body.key, room.dm_key_hash)) {
        await kit.limits.recordFailure(roomId, ip);
        throw new HttpError(403, "bad_key");
      }
      return becomeDm(kit, req, reply, roomId, body, async (_tx, locked) => {
        if (!tokenMatches(body.key, locked.dm_key_hash)) throw new HttpError(403, "bad_key");
      });
    });

    r.post("/api/rooms/:id/dm/invite", async (req, reply) => {
      const roomId = roomParam(req);
      const grant = await requireGrant(kit, req, reply, roomId, "dm");
      const open = await kit.pool.query<{ n: number }>(
        "select count(*)::int as n from dm_invites where room_id = $1 and used_at is null and expires_at > now()",
        [roomId],
      );
      if ((open.rows[0]?.n ?? 0) >= MAX_OPEN_INVITES) throw new HttpError(429, "too_many_invites");
      const token = randomToken();
      const { rows } = await kit.pool.query<{ expires_at: Date }>(
        `insert into dm_invites (token_hash, room_id, created_by_session, dm_epoch, expires_at)
         select $1, id, $3, dm_epoch, now() + make_interval(mins => $4) from rooms where id = $2
         returning expires_at`,
        [sha256(token), roomId, grant.sessionId, INVITE_MINUTES],
      );
      const invite = rows[0];
      if (!invite) throw new HttpError(404, "room_not_found");
      return reply
        .code(201)
        .send({ token, link: inviteLink(roomId, token), expiresAt: invite.expires_at.toISOString() });
    });

    r.post("/api/rooms/:id/dm/redeem", async (req, reply) => {
      const roomId = roomParam(req);
      const body = parseStoredBody(RedeemBody, req.body);
      return redeem(kit, req, reply, roomId, body);
    });

    // A bare token, typed without its link, names no room. The invite's
    // primary key finds it, then the same redemption runs.
    r.post("/api/dm/redeem", async (req, reply) => {
      const body = parseStoredBody(RedeemBody, req.body);
      const { rows } = await kit.pool.query<{ room_id: string }>("select room_id from dm_invites where token_hash = $1", [
        sha256(body.token),
      ]);
      const invite = rows[0];
      if (!invite) throw new HttpError(403, "bad_invite");
      return redeem(kit, req, reply, invite.room_id, body);
    });

    // Table displays are listed too (docs/design/design-v1-dm-tools.md 3.1), marked
    // `display`, so a DM can see a TV and sign it out like any DM device.
    r.get("/api/rooms/:id/dm/devices", async (req, reply) => {
      const roomId = roomParam(req);
      // Apart from a grant that is gone: a browser whose sign-in was renewed a moment ago may still send the old one, and a tab that keeps the room's new DM link must not take that for the end of its access.
      await requireSession(kit, req, reply);
      const grant = await requireGrant(kit, req, reply, roomId, "dm");
      const { rows } = await kit.pool.query<{
        session_id: string;
        member_id: string;
        role: "dm" | "display";
        user_agent: string | null;
        last_seen_at: Date;
        dm_epoch: number;
      }>(
        `select g.session_id, g.member_id, g.role, s.user_agent, s.last_seen_at, r.dm_epoch
         from grants g
         join rooms r on r.id = g.room_id
         join sessions s on s.id = g.session_id
         where g.room_id = $1
           and ((g.role = 'dm' and g.epoch = r.dm_epoch)
             or (g.role = 'display' and g.epoch = r.player_epoch and s.expires_at > now()))
         order by s.last_seen_at desc`,
        [roomId],
      );
      // Read again with the list, since this device may have been signed out after the check above, and the DM link's revision is for a DM alone.
      const own = rows.find((row) => row.session_id === grant.sessionId && row.role === "dm");
      if (!own) throw new HttpError(403, "no_access");
      const open = kit.gateway.openSessions(roomId);
      // This device's own recent invites, so its invite card can tell when one was used.
      const invites = await kit.pool.query<{ expires_at: Date; used_at: Date | null }>(
        `select expires_at, used_at from dm_invites
         where room_id = $1 and created_by_session = $2 and expires_at > now() - interval '1 hour'
         order by expires_at`,
        [roomId, grant.sessionId],
      );
      return {
        devices: rows.map((row) => ({
          sessionId: row.session_id,
          memberId: row.member_id,
          device: deviceLabel(row.user_agent),
          lastSeenAt: row.last_seen_at.toISOString(),
          online: open.has(row.session_id),
          current: row.session_id === grant.sessionId,
          ...(row.role === "display" ? { display: true } : {}),
        })),
        invites: invites.rows.map((row) => ({ expiresAt: row.expires_at.toISOString(), used: row.used_at !== null })),
        // Which DM link is the room's now, so a tab that keeps a new one unsaved learns that another has taken its place.
        revision: own.dm_epoch,
      };
    });

    r.delete("/api/rooms/:id/dm/devices/:sessionId", async (req, reply) => {
      const roomId = roomParam(req);
      await requireGrant(kit, req, reply, roomId, "dm");
      const target = SessionParam.safeParse((req.params as { sessionId?: unknown }).sessionId);
      if (!target.success) throw new HttpError(404, "not_found");
      const { removed } = await revokeGrants(kit, roomId, { by: "session", sessionId: target.data, role: ["dm", "display"] });
      if (removed.length === 0) throw new HttpError(404, "not_found");
      return reply.code(204).send();
    });

    r.delete("/api/rooms/:id/dm/members/:memberId", async (req, reply) => {
      const roomId = roomParam(req);
      const grant = await requireGrant(kit, req, reply, roomId, "dm");
      const target = MemberParam.safeParse((req.params as { memberId?: unknown }).memberId);
      if (!target.success) throw new HttpError(404, "member_not_found");
      // Stepping down would lock a sole DM out of every device at once. A DM
      // who means it can revoke this device from the devices list instead.
      if (target.data === grant.memberId) throw new HttpError(400, "cannot_remove_self");
      if (!(await kit.gateway.getMember(roomId, target.data))) throw new HttpError(404, "member_not_found");
      await revokeGrants(kit, roomId, { by: "member", memberId: target.data, role: "dm" });
      return reply.code(204).send();
    });

    /**
     * After a leak: a new key and the next `dm_epoch`, which also voids every
     * invite. Every DM grant except this device's is deleted, and every
     * other DM member goes back to 'player'.
     */
    r.post("/api/rooms/:id/dm/replace-link", async (req, reply) => {
      const roomId = roomParam(req);
      const grant = await requireGrant(kit, req, reply, roomId, "dm");
      let key = "";
      let revision = 0;
      const { removed } = await revokeGrants(kit, roomId, { by: "role", role: "dm", exceptSessionId: grant.sessionId }, async (tx) => {
        // Re-check under the room lock: a concurrent replacement from another
        // DM device may have removed this one's grant since the check above.
        const { rows } = await tx.query<{ ok: boolean }>(
          `select g.epoch = r.dm_epoch as ok from rooms r
           join grants g on g.room_id = r.id and g.session_id = $2 and g.role = 'dm'
           where r.id = $1 for update of r`,
          [roomId, grant.sessionId],
        );
        if (!rows[0]?.ok) throw new HttpError(403, "no_access");
        const replaced = await replaceDmKey(tx, roomId);
        key = replaced.key;
        revision = replaced.epoch;
        await tx.query("update grants set epoch = $3 where session_id = $1 and room_id = $2", [
          grant.sessionId,
          roomId,
          replaced.epoch,
        ]);
      });
      // This device's other tabs keep their sockets, and one of them may hold the link that ended. The answer below may be lost too. With a device signed out the revoke has told them already.
      if (removed.length === 0) kit.gateway.accessChanged(roomId);
      // The revision tells two tabs of this device which of two links is the newer, whatever order the answers come in.
      return { dmLink: dmLink(roomId, key), revision };
    });
  });
}
