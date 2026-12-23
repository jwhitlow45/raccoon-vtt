import fastifyWebsocket from "@fastify/websocket";
import type { FastifyInstance } from "fastify";
import type { RawData, WebSocket } from "ws";
import type { ApiErrorCode } from "#shared/apiErrors.ts";
import { HARD } from "#shared/limits.ts";
import { OP_VERSION } from "#shared/migrate.ts";
import { clientMessageSchema, previewIdOf, type ClientMessage } from "#shared/protocol.ts";
import { unstorableAt } from "#shared/storable.ts";
import { clientIp } from "../auth/clientIp.ts";
import { renewClosedDisplay } from "../auth/displaySessions.ts";
import { ipKey } from "../auth/ipKey.ts";
import { parseRoomId } from "../auth/roomId.ts";
import type { GrantContext } from "../auth/types.ts";
import type { Config } from "../config.ts";
import { thisComputer } from "../local/guard.ts";
import { ViewBusyError, type RoomActor } from "./actor.ts";
import { SlidingWindow, SocketRegistry, SustainedViolation, type Clock, type SocketCaps } from "./budgets.ts";
import { CLOSE, Connection } from "./connection.ts";
import { TooBusyError } from "./errors.ts";
import { RoomNotFoundError } from "./gateway.ts";
import type { RoomManager } from "./manager.ts";

/**
 * The WebSocket endpoint, `/ws?room=` (design sections 7.1, 7.2, 7.5, 7.6
 * and 10.4).
 *
 * Before the upgrade completes: an allowed Origin (the exact public origin,
 * or the desktop app's own, server/local/guard.ts), the session cookie, a
 * current-epoch grant for the room, and the socket caps. After it: the
 * socket is bound to that grant, the room loads (or the socket closes with
 * 4011), and every frame passes its count and raw-byte budget before it is
 * parsed, then pays by the kind it parsed to (design 7.6).
 *
 * `/ws?room=&as=display` is a table display's socket (docs/design/design-v1-dm-tools.md
 * 3.1): it takes only a display session from the display cookie, and its
 * connection keeps the role `'player'` with the `display` flag. Every other
 * socket reads only the room cookie, where a display session is none.
 *
 * `/ws?room=&as=<memberId>` is a DM's view as one player
 * (docs/design/design-v1-per-player-vision.md 7.4): only a DM grant may open one,
 * and only for a member of the room's roster who is a player, decided here
 * as the display's is, so anything else is refused before the upgrade
 * (review R2-SEC-1). It is read only, as a display is.
 *
 * `/ws?room=&preview=party` or `preview=tv` is a DM's view as the party or
 * the TV (docs/design/design-v1-audience-previews.md 5), which works with
 * nobody joined. Only a DM grant may open one, with no `as` beside it. It
 * views as an id nobody on the roster can have (shared/protocol.ts
 * PREVIEW_IDS), so it takes a table display's projection, and it is read
 * only too.
 *
 * Message listeners are attached synchronously in the handler, because a
 * frame that arrives before a listener exists is lost: @fastify/websocket
 * hands over a socket that is already open. Frames that arrive while the
 * room is still loading are kept, in order, and handled once it is.
 */
export type WsOptions = {
  caps?: Partial<SocketCaps>;
  /** Protocol-level ping interval (design 7.5): 30 s. */
  pingMs?: number;
  /** A socket whose send buffer stays above this for `bufferedHoldMs` is closed (design 10.4): HARD.sendBufferBytes, 18 MiB, for 10 s. */
  bufferedLimit?: number;
  bufferedHoldMs?: number;
  /** `scene` rate: 1 per 2 s per socket and 4 per 10 s per session. */
  scenePerSocketMs?: number;
  scenePerSessionWindowMs?: number;
  scenePerSession?: number;
  /** Frames kept while the room loads. */
  pendingFrames?: number;
  /** How long a socket may take to answer the shutdown's close before it is cut off: 2 s. */
  closeGraceMs?: number;
  /** The clock each socket's frame, op and ephemeral budgets read. It exists for tests, so a burst can be judged with no refill between its frames. */
  now?: Clock;
};

export const MAX_FRAME_BYTES = 64 * 1024;
/**
 * The send buffer a socket may hold for `bufferedHoldMs` before it is
 * closed: the bound on the largest DM snapshot, the room's stored bound
 * (shared/limits.ts HARD), and 1 MiB more, rounded up to a whole MiB, so
 * one snapshot alone never closes a slow socket. A room at the far line
 * sends its DM the scene, the companion stat blocks beside it and the DM's
 * own log, about 12.6 MiB in the full test room, below that bound
 * (server/rooms/limits.bounds.test.ts).
 */
export const DEFAULT_BUFFERED_LIMIT = HARD.sendBufferBytes;

/** The grant a socket is bound to. A table display's has the role `'player'` and `display` set, and a DM's preview names the player it views as, or the party or the TV. */
type SocketGrant = Omit<GrantContext, "role"> & { role: GrantContext["role"]; display: boolean; previewOf?: string };

declare module "fastify" {
  interface FastifyRequest {
    wsGrant: SocketGrant | null;
    wsIp: string | null;
  }
  interface FastifyInstance {
    /**
     * The open sockets, and the distinct addresses other than this
     * computer's holding one, for the desktop app's status
     * (docs/design/design-v1-local-app.md 4).
     */
    openSockets(): { total: number; remoteDevices: number };
  }
}

export async function registerWebSocket(app: FastifyInstance, deps: { manager: RoomManager; config: Config; page: string | null; options?: WsOptions }): Promise<void> {
  const { manager, config, page } = deps;
  const opts = deps.options ?? {};
  const registry = new SocketRegistry(opts.caps);
  const sceneSocket = new SlidingWindow(opts.scenePerSocketMs ?? 2_000, 1);
  const sceneSession = new SlidingWindow(opts.scenePerSessionWindowMs ?? 10_000, opts.scenePerSession ?? 4);
  const pingMs = opts.pingMs ?? 30_000;
  const bufferedLimit = opts.bufferedLimit ?? DEFAULT_BUFFERED_LIMIT;
  const bufferedHoldMs = opts.bufferedHoldMs ?? 10_000;
  const pendingFrames = opts.pendingFrames ?? 64;
  const trustCf = config.TRUST_CF_CONNECTING_IP === "1";
  /** Open table display sockets per session, so the last one to close can renew its session. */
  const displaySockets = new Map<string, number>();

  await app.register(fastifyWebsocket, {
    options: { maxPayload: MAX_FRAME_BYTES, perMessageDeflate: { threshold: 1024 } },
    errorHandler(error, socket, request) {
      request.log.warn({ err: error }, "websocket error");
      socket.terminate();
    },
    // Shutdown steps 1 and 2 (design 15.4). The server's close waits for every
    // connection to end, and the rooms save their snapshots only after it, so
    // nothing may keep one open (LP44-OPS-1). Fastify closes the HTTP
    // connections once every preClose hook has run (server/app.ts).
    //
    // While it closes, Fastify answers each new request with 503 and closes
    // its connection. An upgrade gets that 503 before any hook runs, so the
    // plugin's hook that destroys a refused upgrade's socket never runs, and
    // a page reconnecting at once on 1012 would leave a socket half open
    // after it hangs up. That socket is no HTTP connection Fastify can close.
    // With the upgrade listener gone, as the plugin's own preClose leaves it,
    // Node hands such a request to Fastify as an ordinary one.
    //
    // Every socket then closes with 1012 before the actors finish their
    // commits. A client slow to answer is cut off after a moment. Otherwise
    // the server's close waits out ws's 30 s close timeout, past the deploy's
    // own limit, and the socket's last-seen stamp would start after the pool
    // had ended (server/shutdown.ts). The stamps of the sockets it closes are
    // the stop's own, so one that fails fails the stop. The step logs how long
    // it took, the one value of the stop not counted from its start.
    preClose(done) {
      const started = Date.now();
      this.server.removeAllListeners("upgrade");
      manager.closeWrites.stopping();
      const open = [...this.websocketServer.clients];
      for (const client of open) client.close(CLOSE.restarting, "restarting");
      this.websocketServer.close();
      void socketsClosed(open, opts.closeGraceMs ?? 2_000).then((cutOff) => {
        this.log.info({ sockets: open.length, cutOff, tookMs: Date.now() - started }, "shutdown: sockets closed");
        done();
      });
    },
  });
  app.decorateRequest("wsGrant", null);
  app.decorateRequest("wsIp", null);
  app.decorate("openSockets", () => ({ total: registry.total, remoteDevices: registry.remoteDevices((ip) => thisComputer(ip, app.localNetwork)) }));

  /**
   * Whether the room's roster holds a player with this id as of the
   * request's arrival (RoomActor.asOf). The room loads for it, as the
   * socket's attach would, and one that cannot load or give that view gets
   * the answer the attach would close with, before the upgrade.
   */
  const rosterPlayer = async (roomId: string, memberId: string, at: number): Promise<boolean | { status: number; error: ApiErrorCode }> => {
    try {
      const room = await manager.acquire(roomId);
      return (await room.asOf(at)).state.members[memberId]?.kind === "player";
    } catch (err) {
      if (err instanceof TooBusyError || err instanceof ViewBusyError) return { status: 503, error: "busy" };
      if (err instanceof RoomNotFoundError) return { status: 404, error: "room_not_found" };
      throw err;
    }
  };

  app.get(
    "/ws",
    {
      websocket: true,
      preHandler: async (req, reply) => {
        if (!app.originPolicy.originAllowed(req.headers.origin)) return reply.code(403).send({ error: "cross_origin" satisfies ApiErrorCode });
        const query = req.query as { room?: unknown; as?: unknown; preview?: unknown };
        const roomId = parseRoomId(query.room);
        if (!roomId) return reply.code(404).send({ error: "room_not_found" satisfies ApiErrorCode });
        let grant: SocketGrant | null = null;
        if (query.preview !== undefined) {
          const previewOf = query.as === undefined ? previewIdOf(query.preview) : null;
          const room = previewOf === null ? null : await app.auth.grant(req, reply, roomId);
          if (previewOf !== null && room?.role === "dm") grant = { ...room, display: false, previewOf };
        } else if (query.as === "display") {
          const display = await app.auth.displayGrant(req, roomId);
          if (display) grant = { sessionId: display.sessionId, roomId, memberId: display.memberId, role: "player", display: true };
        } else if (query.as !== undefined) {
          const room = await app.auth.grant(req, reply, roomId);
          if (room?.role === "dm" && typeof query.as === "string") {
            const listed = await rosterPlayer(roomId, query.as, req.arrivedAt);
            if (typeof listed === "object") return reply.code(listed.status).send({ error: listed.error });
            if (listed) grant = { ...room, display: false, previewOf: query.as };
          }
        } else {
          const room = await app.auth.grant(req, reply, roomId);
          if (room) grant = { ...room, display: false };
        }
        if (!grant) return reply.code(403).send({ error: "no_access" satisfies ApiErrorCode });
        const ip = ipKey(clientIp(req, trustCf));
        if (!registry.canOpen(grant.sessionId, roomId, ip)) return reply.code(429).send({ error: "too_many_sockets" satisfies ApiErrorCode });
        req.wsGrant = grant;
        req.wsIp = ip;
        return undefined;
      },
    },
    (socket, req) => {
      const grant = req.wsGrant;
      const ip = req.wsIp ?? "unknown";
      if (!grant) {
        socket.close(CLOSE.authFailure, "no grant");
        return;
      }
      const conn = new Connection(socket, grant, ip, { now: opts.now });
      const release = registry.open(grant.sessionId, grant.roomId, ip);
      if (conn.display) displaySockets.set(conn.sessionId, (displaySockets.get(conn.sessionId) ?? 0) + 1);
      let actor: RoomActor | null = null;
      const pending: Array<{ data: RawData; isBinary: boolean }> = [];
      let inbound: Promise<void> = Promise.resolve();
      const stalled = new SustainedViolation(bufferedHoldMs);

      /** Keeps the socket's messages in order while each one does its own reads before joining the room queue. */
      const chain = (work: () => Promise<void> | void): void => {
        inbound = inbound.then(work).catch((err: unknown) => {
          req.log.warn({ err, roomId: grant.roomId }, "websocket message failed");
          conn.close(1011, "internal error");
        });
      };

      const handle = (data: RawData, isBinary: boolean): void => {
        const room = actor;
        const bytes = rawLength(data);
        if (!room || conn.closed) return;
        if (isBinary) {
          conn.close(CLOSE.authFailure, "binary frame");
          return;
        }
        let json: unknown;
        try {
          json = JSON.parse(rawToString(data));
        } catch {
          conn.close(CLOSE.authFailure, "not json");
          return;
        }
        const parsed = clientMessageSchema.safeParse(json);
        // The schema's text rules refuse what jsonb cannot store, so the room's commits keep working (shared/storable.ts).
        // This walk backs them up for a field they miss. An op's own fields are walked where the room parses the op
        // (actor.ts), which refuses it to its sender alone, in its turn.
        if (!parsed.success || (parsed.data.t !== "op" && unstorableAt(parsed.data) !== null)) {
          // An oversized or malformed ephemeral event is dropped like an over-budget frame. Anything else is a broken client.
          // A table display and a preview send none at all, so one from them closes them as a valid one would (dispatch below).
          if (!conn.display && conn.previewBy === null && json !== null && typeof json === "object" && (json as { t?: unknown }).t === "eph") return;
          conn.close(CLOSE.authFailure, "invalid message");
          return;
        }
        // The parsed kind decides what a frame pays, never its text: a frame that names `t` twice is what it parsed to.
        // An `eph` pays one token of the socket's ephemeral rate whatever its size, and every other message its bytes.
        const verdict = parsed.data.t === "eph" ? (conn.display || conn.previewBy !== null ? "ok" : conn.eph.accept()) : conn.frames.charge(bytes);
        if (verdict === "abuse") {
          conn.close(CLOSE.abuse, parsed.data.t === "eph" ? "ephemeral rate" : "frame budget");
          return;
        }
        if (verdict === "drop") return;
        dispatch(room, parsed.data);
      };

      const dispatch = (room: RoomActor, msg: ClientMessage): void => {
        // A table display and a preview send nothing but `hello`, `ping` and `time`. Only a hostile client would.
        if (conn.display && msg.t !== "hello" && msg.t !== "ping" && msg.t !== "time") {
          conn.close(CLOSE.authFailure, "a table display sends nothing");
          return;
        }
        if (conn.previewBy !== null && msg.t !== "hello" && msg.t !== "ping" && msg.t !== "time") {
          conn.close(CLOSE.authFailure, "a preview sends nothing");
          return;
        }
        switch (msg.t) {
          case "ping":
            conn.send({ t: "pong", k: msg.k });
            return;
          // A device measuring the server's time for synced sound (docs/design/design-v1-music.md 5.1), answered at once
          // from the clock every op's time reads. A display plays sound too, so it asks as members do.
          case "time":
            conn.send({ t: "time", k: msg.k, at: room.serverTime() });
            return;
          case "hello":
            if (!conn.helloAllowed || conn.helloPending) {
              conn.close(CLOSE.authFailure, "unexpected hello");
              return;
            }
            conn.helloAllowed = false;
            conn.helloPending = true;
            // A page that sends its op version reads `takes`, which the room sends after this, ahead of the snapshot.
            conn.takesFrames = msg.opVersion !== undefined;
            // Ahead of the snapshot, so a page on older code knows before it shows the room.
            if (msg.opVersion !== undefined) {
              conn.send({ t: "build", opVersion: OP_VERSION });
              if (page !== null) conn.send({ t: "page", script: page });
            }
            chain(() => room.hello(conn, msg));
            return;
          case "op":
            if (conn.helloCount === 0) {
              conn.close(CLOSE.authFailure, "op before hello");
              return;
            }
            chain(() => room.op(conn, msg.n, msg.op, msg.g, msg.groupScope));
            return;
          // A device's question after a reconnect: which of its own new things' ids the room took
          // (docs/design/design-v1-player-limits.md 3.4). The room answers it in its queue, after the ops before it, so it
          // waits behind them here as they do.
          case "ids":
            if (conn.helloCount === 0) {
              conn.close(CLOSE.authFailure, "ids before hello");
              return;
            }
            chain(() => room.ids(conn, msg));
            return;
          case "eph":
            // The frame's moment is read as it arrives, before anything waits, and the room routes it as of then.
            room.ephemeral(conn, msg, room.serverTime());
            return;
          // The page showed its member's own turn notice while visible (docs/design/design-v1-turn-alerts.md 4.5). It
          // is answered with nothing and never closes the socket, even when it names a turn long gone or a row the
          // member cannot see: a page racing a Next is no broken client (D-261128-261).
          case "turnSeen":
            room.turnSeen(conn, msg);
            return;
          case "scene":
            if (conn.role !== "dm") {
              conn.close(CLOSE.authFailure, "scene is for the DM");
              return;
            }
            if (conn.helloCount === 0 || conn.helloPending || !sceneSocket.tryAdd(`c:${conn.id}`) || !sceneSession.tryAdd(`s:${conn.sessionId}`)) {
              conn.send({ t: "retry", code: "busy" });
              return;
            }
            room.scene(conn);
            return;
        }
      };

      socket.on("message", (data: RawData, isBinary: boolean) => {
        try {
          if (conn.closed) return;
          // Every frame's count and raw bytes, before any parsing. What else it pays waits on what it parses to (handle).
          const verdict = conn.frames.accept(rawLength(data));
          if (verdict === "abuse") {
            conn.close(CLOSE.abuse, "frame budget");
            return;
          }
          // Counted first: a socket the room is closing reads nothing more, but its frames still spend its budget (RULES-OPUS-9).
          if (verdict === "drop" || conn.closing) return;
          if (!actor) {
            if (pending.length < pendingFrames) pending.push({ data, isBinary });
            return;
          }
          handle(data, isBinary);
        } catch (err) {
          req.log.warn({ err, roomId: grant.roomId }, "websocket frame failed");
          conn.close(1011, "internal error");
        }
      });
      socket.on("close", () => {
        try {
          release();
          // Connection ids never repeat, so this key would otherwise wait for a sweep.
          sceneSocket.forget(`c:${conn.id}`);
          conn.closed = true;
          conn.clearTimers();
          actor?.detach(conn);
          // The room gives the socket's share of the preview pool back as it detaches it. One whose room went first gives it back here.
          conn.releasePreviews?.();
          actor = null;
          if (conn.display) displayClosed(conn);
        } catch (err) {
          req.log.warn({ err, roomId: grant.roomId }, "websocket close failed");
        }
      });
      socket.on("pong", () => {
        conn.alive = true;
      });
      socket.on("error", () => undefined);

      conn.every(pingMs, () => {
        if (!conn.alive) {
          conn.terminate();
          return;
        }
        conn.alive = false;
        try {
          socket.ping();
        } catch {
          conn.terminate();
        }
      });
      conn.every(1_000, () => {
        if (socket.bufferedAmount > bufferedLimit) {
          if (stalled.over()) conn.close(CLOSE.stalled, "send buffer full");
        } else {
          stalled.reset();
        }
      });

      /**
       * A display's session ends 30 days after its last socket closed
       * (docs/design/design-v1-dm-tools.md 3.1). A socket the server closed with
       * 4001 renews nothing, so a sign out, a password change or an expired
       * session is never undone by the close that follows it.
       */
      const displayClosed = (closing: Connection): void => {
        const left = (displaySockets.get(closing.sessionId) ?? 1) - 1;
        if (left > 0) {
          displaySockets.set(closing.sessionId, left);
          return;
        }
        displaySockets.delete(closing.sessionId);
        if (closing.closedWith === CLOSE.grantRevoked) return;
        manager.closeWrites.run(
          () => renewClosedDisplay(app.pool, closing.sessionId),
          (err) => req.log.warn({ err }, "display session renewal failed"),
        );
      };

      void (async () => {
        try {
          for (let attempt = 0; attempt < 2 && !actor; attempt++) {
            const room = await manager.acquire(grant.roomId);
            if (conn.closed) return;
            if (room.attach(conn)) actor = room;
          }
          if (!actor) {
            conn.close(CLOSE.tooBusy, "room unavailable");
            return;
          }
          for (const frame of pending.splice(0)) handle(frame.data, frame.isBinary);
        } catch (err) {
          if (err instanceof TooBusyError) conn.close(CLOSE.tooBusy, "too busy");
          else if (err instanceof RoomNotFoundError) conn.close(CLOSE.roomClosed, "room not found");
          else {
            req.log.error({ err, roomId: grant.roomId }, "room load failed");
            conn.close(1011, "internal error");
          }
        }
      })();
    },
  );
}

function rawLength(data: RawData): number {
  if (Array.isArray(data)) return data.reduce((n, b) => n + b.length, 0);
  return data.byteLength;
}

function rawToString(data: RawData): string {
  if (Array.isArray(data)) return Buffer.concat(data).toString("utf8");
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString("utf8");
  return data.toString("utf8");
}

/**
 * Resolves once every socket has closed, cutting off those still open after
 * `graceMs`, with how many it cut off. The socket layer's own close listener
 * was added first, so a socket's close writes have started by the time it
 * counts as closed here.
 */
async function socketsClosed(sockets: WebSocket[], graceMs: number): Promise<number> {
  if (sockets.length === 0) return 0;
  const closed = Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.once("close", () => resolve()))));
  if (await within(closed, graceMs)) return 0;
  const late = sockets.filter((socket) => socket.readyState !== socket.CLOSED);
  for (const socket of late) socket.terminate();
  // A socket cut off reports its close a moment later.
  await within(closed, 1_000);
  return late.length;
}

async function within(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  const done = await Promise.race([
    work.then(() => true),
    new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), ms);
    }),
  ]);
  clearTimeout(timer);
  return done;
}
