import type pg from "pg";
import type { Member, MemberId, RoomState } from "#shared/model.ts";
import { HttpError } from "../auth/http.ts";
import type { Queryable } from "../auth/tx.ts";
import { ActorClosedError, RoomReplayFailed, SysOpRefused, SysOpUnstorable, ViewBusyError } from "./actor.ts";
import { RoomFullError, RoomNotFoundError, rosterOf, SNAPSHOT_SCHEMA_VERSION, type RoomGateway, type RosterEntry, type SocketFilter } from "./gateway.ts";
import { TooBusyError } from "./errors.ts";
import type { RoomManager } from "./manager.ts";

/**
 * The RoomGateway the HTTP routes use once the room engine exists: every
 * roster change becomes a server op through the room's actor queue, so the
 * actor stays the single writer of a loaded room, and socket closes reach
 * real sockets.
 */
export class ActorGateway implements RoomGateway {
  #manager: RoomManager;
  #pool: pg.Pool;

  constructor(manager: RoomManager, pool: pg.Pool) {
    this.#manager = manager;
    this.#pool = pool;
  }

  async createRoom(roomId: string, state: RoomState, tx?: Queryable, seq = 0): Promise<void> {
    await (tx ?? this.#pool).query(
      "insert into room_snapshots (room_id, seq, state, schema_version) values ($1, $4, $2::jsonb, $3)",
      [roomId, JSON.stringify(state), SNAPSHOT_SCHEMA_VERSION, seq],
    );
  }

  async addMember(roomId: string, member: Member): Promise<void> {
    const { rev: _rev, ...plain } = member;
    try {
      await this.#manager.withRoom(roomId, (actor) => actor.sys({ t: "sys.memberJoin", member: plain }, "gateway"));
    } catch (err) {
      if (err instanceof RoomReplayFailed) throw new HttpError(409, "read_only");
      if (err instanceof SysOpRefused && err.code === "quota") throw new RoomFullError();
      // A failure the join page shows rather than tries again: the same member would meet the same refusal, and reload the room again.
      if (err instanceof SysOpUnstorable) throw new HttpError(500, "internal");
      throw busyAsHttp(err);
    }
  }

  async setMemberKind(roomId: string, memberId: MemberId, kind: Member["kind"]): Promise<void> {
    try {
      await this.#manager.withRoom(roomId, (actor) => actor.sys({ t: "sys.memberSetKind", memberId, kind }, "gateway"));
    } catch (err) {
      // The room may be gone, or the member: nothing is left to relabel either way.
      if (err instanceof RoomNotFoundError || err instanceof SysOpRefused) return;
      throw busyAsHttp(err);
    }
  }

  async removeMember(roomId: string, memberId: MemberId): Promise<void> {
    try {
      await this.#manager.withRoom(roomId, (actor) => actor.sys({ t: "sys.memberRemove", memberId }, "gateway"));
    } catch (err) {
      if (err instanceof RoomReplayFailed) throw new HttpError(409, "read_only");
      throw busyAsHttp(err);
    }
  }

  closeSockets(roomId: string, filter: SocketFilter, code: number): void {
    this.#manager.get(roomId)?.closeSockets(filter, code);
  }

  accessChanged(roomId: string): void {
    this.#manager.get(roomId)?.notifyAccess();
  }

  joinRequestsChanged(roomId: string): void {
    this.#manager.get(roomId)?.notifyJoinRequests();
  }

  openSessions(roomId: string): ReadonlySet<string> {
    return this.#manager.get(roomId)?.openSessionIds() ?? new Set();
  }

  onlineMembers(roomId: string): ReadonlySet<MemberId> {
    return this.#manager.get(roomId)?.onlineMemberIds() ?? new Set();
  }

  async deleteRoom(roomId: string): Promise<boolean> {
    return this.#manager.deleting(roomId, async () => {
      await this.#manager.unloadForDelete(roomId);
      const result = await this.#pool.query("delete from rooms where id = $1", [roomId]);
      return result.rowCount === 1;
    });
  }

  async playerRoster(roomId: string): Promise<RosterEntry[] | null> {
    const members = await this.#members(roomId);
    return members ? rosterOf(members, "player") : null;
  }

  async dmRoster(roomId: string): Promise<RosterEntry[] | null> {
    const members = await this.#members(roomId);
    return members ? rosterOf(members, "dm") : null;
  }

  async getMember(roomId: string, memberId: MemberId): Promise<Member | null> {
    const members = await this.#members(roomId);
    return members?.[memberId] ?? null;
  }

  /**
   * The roster as of this call (RoomActor.asOf), its moment read before
   * anything here waits. A room that closes before it gives its view is
   * acquired again, as a closed one is.
   */
  async #members(roomId: string): Promise<RoomState["members"] | null> {
    const at = this.#manager.serverTime();
    try {
      return await this.#manager.withRoom(roomId, async (actor) => {
        try {
          return (await actor.asOf(at)).state.members;
        } catch (err) {
          if (err instanceof ViewBusyError && actor.closed) throw new ActorClosedError(roomId);
          throw err;
        }
      });
    } catch (err) {
      if (err instanceof RoomNotFoundError) return null;
      throw busyAsHttp(err);
    }
  }
}

/** A room that cannot load or give its view right now answers 503 with Retry-After, like every other transient refusal. */
function busyAsHttp(err: unknown): unknown {
  if (err instanceof TooBusyError) return new HttpError(503, "busy", { retryAfter: 30 });
  if (err instanceof ViewBusyError) return new HttpError(503, "busy", { retryAfter: err.retryAfter });
  return err;
}
