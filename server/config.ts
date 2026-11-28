import { createHash } from "node:crypto";
import { statfsSync } from "node:fs";
import { z } from "zod";

/**
 * Every environment variable the server reads, validated once at boot.
 *
 * A misconfiguration fails here, before the server listens, rather than
 * halfway through a session. Production refuses to start without the values
 * that its security depends on (design section 15.5): an exact public origin
 * for the WebSocket Origin check and CSRF, both egress proxies, so no
 * outbound request can ever go direct, and the key that keeps each room's
 * player password readable for its DM.
 *
 * Local mode (`RACCOON_MODE=local`, docs/design/design-v1-local-app.md 4) is
 * the desktop app's server: a built app on one computer, answering plain
 * HTTP at `localhost` and at that computer's own network addresses. It turns
 * off what assumes one HTTPS origin behind a proxy, and refuses the hosted
 * settings that would contradict that.
 */
/** Compose passes an unset variable as an empty string, which means the same as leaving it out. */
function emptyAsUnset<T extends z.ZodType>(schema: T) {
  return z.preprocess((v) => (v === "" ? undefined : v), schema);
}

const Env = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  /** `local` only from the desktop app's supervisor and the e2e harness (design 4, D-261113-054). */
  RACCOON_MODE: emptyAsUnset(z.enum(["server", "local"]).default("server")),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("127.0.0.1"),
  DATABASE_URL: z.string().min(1),
  PUBLIC_ORIGIN: z.string().url().optional(),
  ASSET_DIR: z.string().default(".data/assets"),
  /**
   * A folder on the disk that holds the database, for the log archive's
   * free-disk floor (server/assets/quota.ts hasFreeDisk). Unset, the archive
   * checks ASSET_DIR's disk, which is right while the two share one.
   */
  DATABASE_DISK_DIR: emptyAsUnset(z.string().optional()),
  TRUST_CF_CONNECTING_IP: z.enum(["0", "1"]).default("0"),
  SERPAPI_KEY: z.string().optional(),
  TURNSTILE_SITE_KEY: z.string().optional(),
  TURNSTILE_SECRET: z.string().optional(),
  EGRESS_STRICT_PROXY: z.string().url().optional(),
  EGRESS_PUBLIC_PROXY: z.string().url().optional(),
  ROOMS_PER_IP_PER_DAY: z.coerce.number().int().positive().default(5),
  ROOMS_PER_DAY: z.coerce.number().int().positive().default(20),
  ROOM_QUOTA_MB: z.coerce.number().int().positive().default(1024),
  ROOM_SECRET_KEY: z.string().optional(),
  /**
   * The admin page's password as an argon2id hash (docs/design/design-v1-dm-tools.md
   * 3.18), made by `node scripts/admin.ts hash-password`. Unset or empty,
   * there is no admin page: /admin is not found and every /api/admin route
   * answers 404.
   */
  ADMIN_PASSWORD_HASH: emptyAsUnset(z.string().regex(/^\$argon2id\$/, "must be an argon2id hash from: node scripts/admin.ts hash-password").optional()),
  /**
   * An Openverse registration (section 3.13), for 40 results a search and a
   * larger daily budget. Unset, searches are anonymous.
   */
  OPENVERSE_CLIENT_ID: emptyAsUnset(z.string().max(200).optional()),
  OPENVERSE_CLIENT_SECRET: emptyAsUnset(z.string().max(500).optional()),
  /** A join request's life in seconds, for end-to-end tests only: production always keeps the 10 minutes. */
  JOIN_REQUEST_LIFE_S: emptyAsUnset(z.coerce.number().int().min(5).max(600).optional()),
  /**
   * Animated maps (docs/design/design-v1-animated-maps.md 1, D-261102-510),
   * off unless "1". Cloudflare's CDN terms limit serving video on its
   * non-Enterprise plans, and the risk falls on the whole site, so the
   * server's owner opts in.
   */
  ANIMATED_MAPS: emptyAsUnset(z.enum(["0", "1"]).default("0")),
  /**
   * Sound files (docs/design/design-v1-music.md 1, D-261102-513), off unless
   * "1". Music streams to every device that plays it, about 60 MB an hour
   * each, through the server's CDN, so the server's owner opts in. Off, the
   * built-in effects still play, since each device makes them.
   */
  ROOM_SOUND: emptyAsUnset(z.enum(["0", "1"]).default("0")),
  /**
   * Turn alerts (docs/design/design-v1-turn-alerts.md, D-261128-220), off
   * unless "1". On, a player's device can ask for a "Your turn" notification
   * through its browser's push service, which learns the server's address
   * and roughly when each player's turns come, so the server's owner opts in.
   */
  TURN_ALERTS: emptyAsUnset(z.enum(["0", "1"]).default("0")),
  /**
   * The tests' fake push service, a loopback `http:` origin. Every push goes
   * there instead, keeping its endpoint's path. Refused in production.
   */
  TURN_ALERTS_FAKE_PUSH: emptyAsUnset(z.string().url().optional()),
  /**
   * The memory every socket's drag, ruler and area previews may hold at
   * once, in MiB (server/rooms/budgets.ts PreviewPool, docs/self-hosting.md):
   * 848 KiB a socket at full pace, 154 sockets at the default 128. A socket
   * past them still shows its camera, laser and pings.
   */
  PREVIEW_POOL_MB: emptyAsUnset(z.coerce.number().int().min(1).max(4_096).default(128)),
});

/** Whether the server takes, serves and lets ops add videos. Off, every map shows its still. */
export function animatedMapsOn(config: Pick<Config, "ANIMATED_MAPS">): boolean {
  return config.ANIMATED_MAPS === "1";
}

/** Whether the server takes, serves and lets ops name sound files. Off, only the built-in effects play. */
export function roomSoundOn(config: Pick<Config, "ROOM_SOUND">): boolean {
  return config.ROOM_SOUND === "1";
}

/** Whether the server sends turn alerts and takes subscriptions for them. Off, /api/config offers none. */
export function turnAlertsOn(config: Pick<Config, "TURN_ALERTS">): boolean {
  return config.TURN_ALERTS === "1";
}

export type Config = z.infer<typeof Env> & {
  production: boolean;
  /** The desktop app's server (RACCOON_MODE=local). Always production too. */
  local: boolean;
  publicOrigin: string;
  /** AES-256-GCM key for the stored player passwords (server/auth/playerSecret.ts). */
  roomSecretKey: Buffer;
};

/**
 * The key development and tests run with when ROOM_SECRET_KEY is unset.
 * Anyone can read it here, so it protects nothing, which is fine for a
 * laptop's own database. Production refuses to start without its own key.
 */
export const DEVELOPMENT_ROOM_SECRET_KEY = createHash("sha256").update("raccoon-vtt development room secret key").digest();

const KEY_HINT = "32 random bytes in base64, made with: openssl rand -base64 32";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  const c = parsed.data;
  const production = c.NODE_ENV === "production";
  const local = c.RACCOON_MODE === "local";
  if (local) {
    checkLocal(c);
  } else if (production) {
    const missing = (["PUBLIC_ORIGIN", "EGRESS_STRICT_PROXY", "EGRESS_PUBLIC_PROXY", "ROOM_SECRET_KEY"] as const).filter((k) => !c[k]);
    if (missing.length > 0) {
      const hint = missing.includes("ROOM_SECRET_KEY") ? ` ROOM_SECRET_KEY is ${KEY_HINT}.` : "";
      throw new Error(`Refusing to start in production without ${missing.join(", ")}.${hint}`);
    }
  }
  // Turnstile needs the site key in the page and the secret on the server.
  // Either one alone would refuse every room creation as a failed check.
  if (Boolean(c.TURNSTILE_SITE_KEY) !== Boolean(c.TURNSTILE_SECRET)) {
    throw new Error("Set both TURNSTILE_SITE_KEY and TURNSTILE_SECRET, or neither.");
  }
  // A registration needs both halves to get a token. One alone would fail every search Openverse answers.
  if (Boolean(c.OPENVERSE_CLIENT_ID) !== Boolean(c.OPENVERSE_CLIENT_SECRET)) {
    throw new Error("Set both OPENVERSE_CLIENT_ID and OPENVERSE_CLIENT_SECRET, or neither.");
  }
  // Development serves the SPA through Vite on 5173, which proxies to this
  // server, so that is the origin a browser presents. Local mode's own pages
  // open at localhost, and server/local/guard.ts adds the network addresses.
  const publicOrigin = local ? new URL(`http://localhost:${c.PORT}`).origin : c.PUBLIC_ORIGIN === undefined ? "http://localhost:5173" : originOf(c.PUBLIC_ORIGIN);
  // The key's text is dropped once decoded, so nothing that prints the
  // config can print it.
  const { ROOM_SECRET_KEY: keyText, ...rest } = c;
  const roomSecretKey = keyText ? secretKeyOf(keyText) : DEVELOPMENT_ROOM_SECRET_KEY;
  const fakePush = checkTurnAlerts(c, production, publicOrigin, roomSecretKey);
  return { ...rest, TURN_ALERTS_FAKE_PUSH: fakePush, production, local, publicOrigin, roomSecretKey };
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** A host a push service would refuse as the VAPID `sub`, or that names this computer alone. */
function loopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return LOOPBACK_HOSTS.has(host) || host.endsWith(".localhost") || /^127\.\d+\.\d+\.\d+$/.test(host);
}

/**
 * Turn alerts' own rules (D-261128-267), returning the fake push service's
 * origin when there is one. A real push signs with a VAPID key derived from
 * ROOM_SECRET_KEY (server/push/vapid.ts), so the development key, which
 * anyone can read, would let anyone sign as this server. Its `sub` is the
 * public origin, which Apple refuses unless it is https on a real host.
 * The tests' fake push service is the one exception, and never in
 * production.
 */
function checkTurnAlerts(c: z.infer<typeof Env>, production: boolean, publicOrigin: string, roomSecretKey: Buffer): string | undefined {
  let fake: string | undefined;
  if (c.TURN_ALERTS_FAKE_PUSH !== undefined) {
    if (production) throw new Error("TURN_ALERTS_FAKE_PUSH is for tests and is refused in production.");
    const url = new URL(c.TURN_ALERTS_FAKE_PUSH);
    if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname) || url.pathname !== "/" || url.search !== "" || url.username !== "" || url.password !== "") {
      throw new Error(`TURN_ALERTS_FAKE_PUSH must be a loopback http origin like http://127.0.0.1:8080: got ${c.TURN_ALERTS_FAKE_PUSH}`);
    }
    fake = url.origin;
  }
  if (c.TURN_ALERTS !== "1" || fake !== undefined) return fake;
  if (!c.ROOM_SECRET_KEY || roomSecretKey.equals(DEVELOPMENT_ROOM_SECRET_KEY)) {
    throw new Error(`TURN_ALERTS=1 needs this server's own ROOM_SECRET_KEY, which signs its pushes. It is ${KEY_HINT}.`);
  }
  const origin = new URL(publicOrigin);
  if (origin.protocol !== "https:" || loopbackHost(origin.hostname)) {
    throw new Error(`TURN_ALERTS=1 needs a PUBLIC_ORIGIN on https at a real host name, which push services require: got ${publicOrigin}`);
  }
  return undefined;
}

/**
 * Local mode's own rules. It is a built app, so production, with its own
 * room key. It binds loopback alone or every IPv4 address, nothing between,
 * since its Host and Origin lists are built from those two. And each hosted
 * setting below would either break plain HTTP or let a device on the network
 * past a check, so it stops the boot with its reason rather than being
 * ignored (D-261113-054).
 */
function checkLocal(c: z.infer<typeof Env>): void {
  const problems: string[] = [];
  if (c.NODE_ENV !== "production") problems.push("NODE_ENV must be production: local mode is the built app.");
  if (!c.ROOM_SECRET_KEY) problems.push(`ROOM_SECRET_KEY is required. It is ${KEY_HINT}.`);
  if (c.HOST !== "127.0.0.1" && c.HOST !== "0.0.0.0") problems.push(`HOST must be 127.0.0.1 (only this computer) or 0.0.0.0 (players on this network), not ${c.HOST}.`);
  const refused: Array<[string, boolean, string]> = [
    ["PUBLIC_ORIGIN", c.PUBLIC_ORIGIN !== undefined, "local pages open at localhost and this computer's network addresses, on PORT."],
    ["TRUST_CF_CONNECTING_IP=1", c.TRUST_CF_CONNECTING_IP === "1", "a device on the network could claim 127.0.0.1 with the header."],
    ["TURNSTILE_SITE_KEY", Boolean(c.TURNSTILE_SITE_KEY), "only this computer makes rooms, so there is no challenge to show."],
    ["TURNSTILE_SECRET", Boolean(c.TURNSTILE_SECRET), "only this computer makes rooms, so there is no challenge to check."],
    ["ADMIN_PASSWORD_HASH", c.ADMIN_PASSWORD_HASH !== undefined, "the desktop app's window lists the rooms, and an admin page would be open to the network."],
    ["EGRESS_STRICT_PROXY", c.EGRESS_STRICT_PROXY !== undefined, "local mode connects directly and refuses every address that is not public."],
    ["EGRESS_PUBLIC_PROXY", c.EGRESS_PUBLIC_PROXY !== undefined, "local mode connects directly and refuses every address that is not public."],
    ["TURN_ALERTS=1", c.TURN_ALERTS === "1", "players reach local mode over plain HTTP, where browsers offer no push, and the DM's own window gets no alerts."],
    ["TURN_ALERTS_FAKE_PUSH", c.TURN_ALERTS_FAKE_PUSH !== undefined, "it is for tests of the hosted server."],
  ];
  for (const [name, set, reason] of refused) if (set) problems.push(`${name} is refused: ${reason}`);
  if (problems.length > 0) throw new Error(`RACCOON_MODE=local refuses to start:\n${problems.map((p) => `- ${p}`).join("\n")}`);
}

/**
 * DATABASE_DISK_DIR, when set, must be a folder whose disk can be measured,
 * since the log archive's free-disk floor reads it before every write
 * (server/assets/quota.ts hasFreeDisk). A wrong path would refuse every
 * archive write for as long as the server runs, each failed check counting
 * as a full disk, so the boot stops here instead, once. The check at each
 * write still fails closed.
 */
export function checkDatabaseDisk(config: Pick<Config, "DATABASE_DISK_DIR">, measure: (dir: string) => unknown = statfsSync): void {
  const dir = config.DATABASE_DISK_DIR;
  if (dir === undefined) return;
  try {
    measure(dir);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`DATABASE_DISK_DIR must be a folder on the database's disk that the server can read: ${reason}`);
  }
}

/**
 * Node's base64 decoder skips characters it does not know, so a pasted key
 * with a stray character would quietly become a different, shorter key.
 * The text is checked first, and the decoded length after.
 */
function secretKeyOf(value: string): Buffer {
  const text = value.trim();
  const key = /^[A-Za-z0-9+/]+={0,2}$/.test(text) ? Buffer.from(text, "base64") : Buffer.alloc(0);
  if (key.length !== 32) throw new Error(`ROOM_SECRET_KEY must be ${KEY_HINT}.`);
  return key;
}

/**
 * The WebSocket and CSRF checks compare the browser's `Origin` header with
 * this exactly, and a browser sends a bare origin: scheme, host and port,
 * no trailing slash. So `https://vtt.example.com/` is normalized to that,
 * while a path, query or credentials mean the value is not an origin at all
 * and would refuse every socket, so they stop the boot instead.
 */
function originOf(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error(`PUBLIC_ORIGIN must be http or https, not ${url.protocol}`);
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "" || url.username !== "" || url.password !== "") {
    throw new Error(`PUBLIC_ORIGIN must be an origin like https://vtt.example.com, with no path: got ${value}`);
  }
  return url.origin;
}
