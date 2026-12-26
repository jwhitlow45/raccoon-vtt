import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import pg from "pg";
import type { ApiErrorCode } from "#shared/apiErrors.ts";
import { keyCopyIds } from "#shared/copyIds.ts";
import { registerCleanup, type CleanupOptions } from "./assets/cleanup.ts";
import { AssetError } from "./assets/errors.ts";
import { uploadedAssetIds } from "./assets/store.ts";
import { accessErrors, HttpError } from "./auth/http.ts";
import { narrowErr } from "./dbErrors.ts";
import type { PasswordHasher } from "./auth/passwords.ts";
import { setupAuth, type AccessOptions } from "./auth/plugin.ts";
import { animatedMapsOn, roomSoundOn, turnAlertsOn, type Config } from "./config.ts";
import { registerAdminRoutes } from "./http/admin.ts";
import { registerAssetRoutes, type AssetRouteOptions } from "./http/assets.ts";
import { registerDisplayRoutes } from "./http/display.ts";
import { registerDmRoutes } from "./http/dm.ts";
import { registerExportRoutes, type ExportOptions } from "./http/export.ts";
import { registerJoinRoutes } from "./http/join.ts";
import { registerJoinRequestRoutes } from "./http/joinRequests.ts";
import { registerLogRoutes, type LogRouteOptions } from "./http/log.ts";
import { watchPoolErrors } from "./db.ts";
import { LogScanBudget } from "./rooms/logScanBudget.ts";
import { registerReceiptRoutes, type ReceiptRouteOptions } from "./http/receipts.ts";
import { ReceiptLines, type ReceiptLinesOptions } from "./rooms/logHistory.ts";
import { LogHistoryMigration, type MigrationOptions } from "./rooms/logHistoryMigration.ts";
import { registerMemberRoutes } from "./http/members.ts";
import { registerRoomRoutes } from "./http/rooms.ts";
import { registerSecurity, securityHeaders } from "./http/security.ts";
import { builtPage, registerStatic } from "./http/static.ts";
import { registerTurnAlertRoutes } from "./http/turnAlerts.ts";
import { registerXCardRoutes } from "./http/xcard.ts";
import { dropForeignPeer, originPolicy, type OriginPolicy } from "./local/guard.ts";
import { localLogOutput } from "./local/logOutput.ts";
import { network, type LocalNetwork } from "./local/network.ts";
import { registerPlayerViewRoutes } from "./http/playerView.ts";
import { registerDdbImportRoutes, type DdbImportOptions } from "./http/ddbImport.ts";
import { sortedReplies } from "./http/sortedReplies.ts";
import { DEFAULT_ACTOR_OPTIONS, ViewBusyError } from "./rooms/actor.ts";
import { TooBusyError } from "./rooms/errors.ts";
import { RoomNotFoundError, type RoomGateway } from "./rooms/gateway.ts";
import { copyIdKey } from "./rooms/idKeys.ts";
import { RoomManager, type ManagerOptions } from "./rooms/manager.ts";
import { registerWebSocket, type WsOptions } from "./rooms/ws.ts";
import { TurnAlertSender, type SenderLimits } from "./push/sender.ts";
import { PgTurnAlertRows, type TurnAlertCaps } from "./push/store.ts";
import type { TurnAlertSink } from "./push/types.ts";
import { vapidKeys } from "./push/vapid.ts";

export type AppDeps = {
  config: Config;
  pool: pg.Pool;
  /** The gateway the HTTP routes use. Defaults to the room manager's actor-backed one. */
  gateway?: RoomGateway;
  /** Tests pass their own to control the argon2 queue. */
  hasher?: PasswordHasher;
  /** The join paths' bounds and lifetimes, for tests (docs/design/design-v1-join-requests.md). */
  access?: AccessOptions;
  /** Room engine limits and timings, for tests. */
  rooms?: Partial<ManagerOptions>;
  ws?: WsOptions;
  export?: ExportOptions;
  /** When image cleanup's daily job first runs (docs/design/design-v1-dm-tools.md 3.19). */
  cleanup?: CleanupOptions;
  /** The D&D Beyond import's limits and way out, for tests (docs/design/design-v1-pc-stats.md 6.3). */
  ddb?: Partial<DdbImportOptions>;
  /** The asset service's options, for tests: a starter catalog of their own (docs/design/design-v1-starter-art.md 5). */
  assets?: AssetRouteOptions;
  /** The log archive reader's admission and batches, its metadata worker, and the receipt lookup's archive reads, for tests. */
  log?: Omit<LogRouteOptions, "pool"> & { migration?: Partial<Omit<MigrationOptions, "budget" | "guard">>; receipts?: Omit<ReceiptRouteOptions, "lines"> & Pick<ReceiptLinesOptions, "checkoutMs" | "queryMs" | "beforeQuery"> };
  /** This computer's network addresses, for local mode's tests. Defaults to the system's own (server/local/network.ts). */
  network?: LocalNetwork;
  /** The turn alert sender's limits and the rows' caps, for tests (docs/design/design-v1-turn-alerts.md 4.6). */
  turnAlerts?: { limits?: Partial<SenderLimits>; caps?: TurnAlertCaps };
  /** Tests only: a build of the client of their own to serve. Defaults to dist/. */
  dist?: string;
  /** Tests only: where the server's log lines go, as production writes them (loggerOptions), even under NODE_ENV test. */
  logStream?: LogStream;
};

/** A destination for log lines, one JSON line per write. */
export type LogStream = { write(line: string): void };

/**
 * The server's one logger configuration: off under NODE_ENV test unless a
 * test gives a stream, and every error logged through `err` goes through
 * narrowErr, so no log line holds what Postgres quoted of a refused row
 * (docs/design/design.md 7.2). Local mode writes to stdout through Node's
 * own stream, which a dead supervisor can never stall (server/local/logOutput.ts).
 */
export function loggerOptions(config: Config, stream?: LogStream): false | { level: string; stream?: LogStream; serializers: { err: (err: FastifyError) => SerializedErr } } {
  if (config.NODE_ENV === "test" && stream === undefined) return false;
  const out = stream ?? (config.local ? localLogOutput() : undefined);
  // Fastify types the serializer's answer as pino's, with a message and a stack, which a narrowed error leaves out on purpose.
  return { level: config.production ? "info" : "debug", ...(out ? { stream: out } : {}), serializers: { err: narrowErr as (err: FastifyError) => SerializedErr } };
}

type SerializedErr = { [key: string]: unknown; type: string; message: string; stack: string };

/**
 * The log archive's scans take their connections from a pool of their own,
 * one connection per lease of the scan budget (server/rooms/logScanBudget.ts),
 * so no archive reader can take a connection a room needs to commit. Taking a
 * connection and every query on one are bounded, so a stalled connection
 * cannot hold a scan's turn or lease past its request's deadline.
 */
const LOG_SCAN_CHECKOUT_MS = 500;
const LOG_SCAN_QUERY_MS = 15_000;

/** The log metadata worker's own connections (server/rooms/logHistoryMigration.ts), named so an operator can tell them apart. */
const LOG_METADATA_APP = "raccoon-log-metadata";
const LOG_METADATA_CONNECT_MS = 5_000;

/**
 * The status of a 4xx that Fastify itself raised, or null for any other
 * error, a thrown `null` or a plain object included. Its own errors carry an
 * `FST_` code, and a body that fails to parse is a SyntaxError with status 400
 * and no code. Anything else with a status below 500 comes from a library or
 * from our own code, and nothing promises its message is safe to send.
 */
function fastifyClientStatus(err: unknown): number | null {
  if (typeof err !== "object" || err === null) return null;
  const { statusCode, code } = err as { statusCode?: unknown; code?: unknown };
  if (typeof statusCode !== "number" || !Number.isInteger(statusCode) || statusCode < 400 || statusCode > 499) return null;
  if (typeof code === "string" && code.startsWith("FST_")) return statusCode;
  return err instanceof SyntaxError && statusCode === 400 && code === undefined ? statusCode : null;
}

/** A bare code for Fastify's own client errors, and a logged, bare 500 for everything else, whatever was thrown. */
function answerError(err: unknown, req: FastifyRequest, reply: FastifyReply): FastifyReply {
  const status = fastifyClientStatus(err);
  if (status !== null) return reply.code(status).send({ error: clientErrorCode(status) });
  req.log.error({ err }, "request failed");
  return reply.code(500).send({ error: "internal" satisfies ApiErrorCode });
}

/** The bare code for a Fastify client error, worded as the asset routes word theirs (server/http/assets.ts). */
function clientErrorCode(status: number): ApiErrorCode {
  return status === 413 ? "too_large" : status === 415 ? "unsupported_type" : status === 404 ? "not_found" : "bad_request";
}

/**
 * Builds the HTTP and WebSocket server without listening, so integration
 * tests can drive it with `app.inject` and a real WebSocket client.
 *
 * Each area registers its routes from its own module (server/http/*,
 * server/rooms/*). Add the registration here, one line per module, after
 * setupAuth: the rate limiter only covers routes registered after it.
 */
export async function buildApp({ config, pool, gateway, hasher, access, rooms, ws, export: exportOptions, cleanup, ddb, assets, log, network: localNet = network, turnAlerts, logStream, dist = fileURLToPath(new URL("../dist/", import.meta.url)) }: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: loggerOptions(config, logStream),
    // cloudflared keeps idle origin connections for 90 s. A shorter Node
    // keep-alive makes it reuse sockets Node already closed, which shows up
    // as sporadic 502s on uploads (design section 10.7).
    keepAliveTimeout: 95_000,
    // On close, every HTTP connection closes once the preClose hooks have run (the sockets' grace, design 15.4), a
    // request in flight included: one still running as the server stops listening keeps its connection through that
    // keep-alive, and the rooms save their snapshots only once the server has closed (LP44-OPS-1).
    forceCloseConnections: true,
    bodyLimit: 64 * 1024,
    // A URL that does not decode (`/%zz`) fails in the router, before any hook or route runs. Fastify's own answer
    // would echo the path and skip the security headers, which the onRequest hook adds.
    frameworkErrors: (err, req, reply) => {
      reply.headers(securityHeaders(config));
      return answerError(err, req, reply);
    },
  });
  app.server.headersTimeout = 96_000;
  // Before any scope registers, so every route's JSON reply inherits it.
  sortedReplies(app);
  app.decorate("config", config);
  app.decorate("pool", pool);
  // Each request's arrival on the rooms' clock, read before any hook or route awaits anything: a route that answers
  // from a room's state answers as of this moment (RoomActor.asOf), whatever its session, grant and limit reads cost.
  const roomClock = rooms?.actor?.now ?? DEFAULT_ACTOR_OPTIONS.now;
  app.decorateRequest("arrivedAt", 0);
  app.addHook("onRequest", (req, _reply, done) => {
    req.arrivedAt = roomClock();
    done();
  });

  // Every scope's own handler answers the refusals it expects and passes the
  // rest up to here. An unexpected failure is logged in full and answered
  // with a bare code: Fastify's default would send the error's own message
  // and code, such as a database address, to anyone who can trigger it.
  // Only Fastify's own client errors keep their 4xx, and they too answer a
  // bare code, since their messages can echo what the client sent.
  app.setErrorHandler((err: FastifyError, req, reply) => {
    // The limiter's refusal and the like, typed so no scope has to know them.
    if (err instanceof HttpError) return accessErrors(err, req, reply);
    return answerError(err, req, reply);
  });

  const policy = originPolicy(config, localNet);
  app.decorate("localNetwork", localNet);
  app.decorate("originPolicy", policy);

  // The desktop app's server answers plain HTTP on a network
  // (docs/design/design-v1-local-app.md 6). A peer outside the private
  // ranges is closed before HTTP reads it, and a request naming a host
  // other than this computer's own (a domain an attacker re-points here) is
  // turned away before anything else sees it.
  if (config.local) {
    app.server.prependListener("connection", dropForeignPeer);
    app.addHook("onRequest", async (req, reply) => {
      if (policy.hostAllowed(req.headers.host)) return;
      // A WebSocket upgrade's socket is out of the HTTP server's hands, and
      // the socket layer, whose own hook would end it after any answer, has
      // not seen the request yet, so it is ended here.
      if (req.headers.upgrade !== undefined) reply.raw.once("finish", () => req.raw.socket.destroy());
      return reply.code(421).send();
    });
  }

  // Headers and CSRF before anything else, so they cover every route.
  registerSecurity(app, config, policy);

  // Turn alerts (docs/design/design-v1-turn-alerts.md 4.3): a sender only while the switch is on, which every room's
  // turn watch hands its alerts. Real pushes leave by the strict egress port, read at each send, since the asset
  // service that holds it registers below.
  const turnAlertSender = turnAlertsOn(config)
    ? new TurnAlertSender({
        rows: new PgTurnAlertRows(pool),
        keys: vapidKeys(config.roomSecretKey),
        subject: config.publicOrigin,
        dispatcher: () => app.assets.egress.strict,
        fakeOrigin: config.TURN_ALERTS_FAKE_PUSH,
        log: app.log,
        limits: turnAlerts?.limits,
      })
    : null;
  app.decorate("turnAlerts", turnAlertSender);
  // Ends its sends in flight at once, so a stop never waits on a push service (design 15.4).
  app.addHook("onClose", async () => turnAlertSender?.close());
  const alertSink: { turnAlerts?: TurnAlertSink } = turnAlertSender ? { turnAlerts: turnAlertSender } : {};

  // Before any room loads, since a load projects the room.
  keyCopyIds(copyIdKey(config.roomSecretKey));
  const manager = new RoomManager({
    pool,
    log: app.log,
    options: {
      previewPoolMb: config.PREVIEW_POOL_MB,
      ...rooms,
      actor: {
        quotaBytes: config.ROOM_QUOTA_MB * 1024 * 1024,
        // The archive shares the asset volume's floor. The asset service is registered below, before any room loads.
        archiveGuard: () => app.assets.archiveDiskOk(),
        animatedMaps: animatedMapsOn(config),
        roomSound: roomSoundOn(config),
        idSecret: config.roomSecretKey,
        ...alertSink,
        ...rooms?.actor,
      },
    },
  });
  app.decorate("rooms", manager);
  // Shutdown steps 3 and 4 (design 15.4): the socket layer's preClose has already sent 1012.
  app.addHook("onClose", async () => manager.close());

  // Status only, never a room id (design 10.7).
  app.get("/healthz", async () => ({ status: manager.degraded() ? "degraded" : "ok" }));

  const roomGateway = gateway ?? manager.gateway;
  app.decorate("gateway", roomGateway);
  const kit = await setupAuth(app, { config, pool, gateway: roomGateway, hasher, access });

  await registerRoomRoutes(app, kit);
  await registerJoinRoutes(app, kit);
  await registerJoinRequestRoutes(app, kit);
  await registerDmRoutes(app, kit);
  await registerMemberRoutes(app, kit);
  await registerTurnAlertRoutes(app, kit, { caps: turnAlerts?.caps });
  await registerAssetRoutes(app, assets);
  // A player's visible assets come from the room's projection (design 11.2) as of the request's arrival, plus their own uploads.
  app.assets.setVisibleAssets(async (roomId, memberId, at) => {
    const ids = await uploadedAssetIds(pool, roomId, memberId);
    try {
      const actor = await manager.acquire(roomId);
      for (const id of await actor.visibleAssets(memberId, at)) ids.add(id);
    } catch (err) {
      if (err instanceof TooBusyError) throw new AssetError(503, "busy", { retryAfter: 30 });
      if (err instanceof ViewBusyError) throw new AssetError(503, "busy", { retryAfter: err.retryAfter });
      if (!(err instanceof RoomNotFoundError)) throw err;
    }
    return ids;
  });
  // After the asset routes: the display image route reads `app.assets`.
  await registerDisplayRoutes(app, kit, { manager });
  await registerCleanup(app, cleanup);
  await registerAdminRoutes(app, kit);
  await registerWebSocket(app, { manager, config, page: builtPage(dist), options: ws });
  await registerExportRoutes(app, kit, { manager, options: exportOptions });
  const { migration: migrationOptions, receipts: receiptOptions, ...logOptions } = log ?? {};
  // One budget for the readers and the metadata worker's backfill, so its batches wait behind a room's readers.
  const budget = logOptions.budget instanceof LogScanBudget ? logOptions.budget : new LogScanBudget(logOptions.budget);
  const leases = budget.options.leases;
  const scanPool = new pg.Pool({ ...pool.options, max: leases.page + leases.export, connectionTimeoutMillis: LOG_SCAN_CHECKOUT_MS, query_timeout: LOG_SCAN_QUERY_MS });
  // A connection that drops while a scan holds it errors on the client, which must never go unheard.
  watchPoolErrors(scanPool, (err, where) => app.log.warn({ err, where }, "log scan connection failed"));
  app.addHook("onClose", async () => scanPool.end());
  const logMigration = new LogHistoryMigration({
    connect: async () => {
      const client = new pg.Client({ ...pool.options, application_name: LOG_METADATA_APP, connectionTimeoutMillis: LOG_METADATA_CONNECT_MS });
      // Heard from the start: an error event with no listener would end the process.
      client.on("error", (err) => app.log.warn({ err }, "log metadata connection failed"));
      await client.connect();
      return client;
    },
    log: app.log,
    ...migrationOptions,
    budget,
    guard: () => app.assets.archiveDiskOk(),
  });
  app.decorate("logMigration", logMigration);
  manager.onDelete((roomId) => logMigration.cancelRoom(roomId));
  // As a delete starts, so an ask that slips in before the row goes finds the
  // generation moved. deleteRoomAndFiles drops them again after the row is gone.
  manager.onDelete((roomId) => kit.joinRequests.dropRoom(roomId));
  // Started by server/main.ts once the server listens. Stopped first on close: its job's connection is gone before the pools end.
  app.addHook("preClose", async () => logMigration.stop());
  await registerLogRoutes(app, kit, { manager, options: { ...logOptions, budget, pool: scanPool, history: { ...logOptions.history, metadata: logMigration } } });
  const receiptLines = new ReceiptLines({ pool, metadata: logMigration, checkoutMs: receiptOptions?.checkoutMs, queryMs: receiptOptions?.queryMs, beforeQuery: receiptOptions?.beforeQuery });
  await registerReceiptRoutes(app, kit, { manager, options: { deadlineMs: receiptOptions?.deadlineMs, lines: receiptLines } });
  await registerXCardRoutes(app, kit, { manager });
  await registerPlayerViewRoutes(app, kit, { manager });
  // On the strict egress port, whose squid list names D&D Beyond's character service alone (docs/design/design-v1-pc-stats.md 6.3).
  await registerDdbImportRoutes(app, { dispatcher: app.assets.egress.strict, ...ddb });

  // The built SPA, when there is one. In development Vite serves it instead.
  if (existsSync(dist)) await registerStatic(app, dist);

  return app;
}

declare module "fastify" {
  interface FastifyRequest {
    /** When the request arrived, on the rooms' clock (RoomManager.serverTime), stamped before anything else runs. */
    arrivedAt: number;
  }
  interface FastifyInstance {
    config: Config;
    pool: pg.Pool;
    rooms: RoomManager;
    /** The log archive's metadata worker, which server/main.ts starts once the server listens. */
    logMigration: LogHistoryMigration;
    /** The turn alert sender, or null while the server's TURN_ALERTS switch is off. */
    turnAlerts: TurnAlertSender | null;
    /** This computer's network addresses, which local mode's checks and links read. */
    localNetwork: LocalNetwork;
    /** The origins and hosts the app's own pages use (server/local/guard.ts). */
    originPolicy: OriginPolicy;
  }
}
