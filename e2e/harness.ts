import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { createDecipheriv, createECDH, createHmac, randomUUID, webcrypto } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import { connect } from "node:net";
import { uuidv7 } from "#shared/ids.ts";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium, type BrowserContext, type CDPSession, type Locator, type Page, type Request } from "playwright-core";
import pg from "pg";
import WebSocket from "ws";
import { OP_VERSION } from "#shared/migrate.ts";
import type { LogEntry, RoomState } from "#shared/model.ts";
import { applyChanges, type ProjectedState } from "#shared/project.ts";
import type { HistoryMessage } from "#shared/undoContract.ts";
import { theme } from "../client/lib/theme.ts";
import { PRESS_AGAIN_MS } from "../client/lib/pressAgain.ts";
import { OP_RATE } from "../server/rooms/budgets.ts";
import { coverBrowser, coverContext } from "./coverage.ts";
import { foldLine } from "./helpers/groups.ts";
import { LOCALHOST_IN_CHROME, LOOPBACK } from "./helpers/localhost.ts";
import { RUN_ENV, RUN_HEADER } from "./helpers/namesItsRun.ts";
import { paceBrowser, paceContext, pacePresses } from "./helpers/pace.ts";

/**
 * Plumbing for the end-to-end smoke run (design section 18, Stage 3): the
 * real server as a child process, what each browser page receives on its
 * WebSocket, its console, numbered screenshots, and map coordinates.
 */

export const ROOT = fileURLToPath(new URL("..", import.meta.url));

export type ServerOptions = {
  port: number;
  assetDir: string;
  databaseUrl: string;
  /**
   * The desktop app's mode (docs/design/design-v1-local-app.md 4): a built
   * app in local mode on `host`, with a test key and no PUBLIC_ORIGIN.
   */
  local?: { host: "127.0.0.1" | "0.0.0.0" };
  /**
   * The TURN_ALERTS switch (docs/design/design-v1-turn-alerts.md 4.3), with
   * its pushes sent to a fake push service on loopback (FakePush) through
   * TURN_ALERTS_FAKE_PUSH. Left out, the switch is off whatever the shell says.
   */
  turnAlerts?: { fakePush: string };
};

/** A fixed 32-byte test key, base64, for local mode, which requires one. */
const LOCAL_TEST_KEY = Buffer.alloc(32, 7).toString("base64");

export type Server = {
  origin: string;
  /** Everything the process printed, for a failure message. */
  output(): string;
  alive(): boolean;
  /** SIGTERM, then wait for the graceful shutdown (design 15.4) to exit. */
  stop(): Promise<number | null>;
};

/** The process listening on a port, for a failure message. Nothing where lsof is missing. */
function holderOf(port: number): string {
  try {
    const out = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const pid = /^p(\d+)$/m.exec(out)?.[1];
    return pid ? ` by ${/^c(.+)$/m.exec(out)?.[1] ?? "a program"}, process ${pid}` : "";
  } catch {
    return "";
  }
}

/** Throws when something listens on the port already, on either address `localhost` names. On 127.0.0.1 the child could not listen, and on ::1 whoever opens the test server by hand would get the other one. */
export async function refuseTakenPort(port: number): Promise<void> {
  const answers = (host: string) =>
    new Promise<boolean>((resolve) => {
      const socket = connect({ host, port });
      socket.once("connect", () => (socket.destroy(), resolve(true)));
      socket.once("error", () => resolve(false));
    });
  const taken = await Promise.all([LOOPBACK, "::1"].map(answers));
  if (taken.includes(true)) throw new Error(`Port ${port} is taken${holderOf(port)}, so no test server can start there.`);
}

/** The run named by whoever answers /healthz on the port, or null when no one does or the answer names none. */
async function runAnswering(port: number, signal: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(`http://${LOOPBACK}:${port}/healthz`, { signal });
    await res.arrayBuffer();
    return res.ok ? res.headers.get(RUN_HEADER) : null;
  } catch {
    return null;
  }
}

/**
 * Waits until the child's own server answers /healthz. Another server can
 * take the port in the time the child boots, and would answer for it, so
 * only an answer that names the run the child was started for counts.
 */
export async function untilItAnswers(child: ChildProcess, port: number, run: string, output: () => string): Promise<void> {
  // Ends a request still under way too, since one that is never answered would outlast any deadline looked at between requests.
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), 20_000);
  try {
    for (;;) {
      const answered = (await runAnswering(port, deadline.signal)) === run;
      // Looked at after the answer, since the child can end while that is on its way.
      if (child.exitCode !== null || child.signalCode !== null) throw new Error(`The server exited during startup:\n${output()}`);
      if (answered) return;
      if (deadline.signal.aborted) {
        child.kill("SIGKILL");
        throw new Error(`The server did not answer /healthz within 20 s:\n${output()}`);
      }
      await sleep(100);
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Ends a child when this process ends, however that happens. The child's stdin must be a pipe. */
export const END_WITH_PARENT = ["--import", new URL("./helpers/endWithParent.ts", import.meta.url).href];
/** Has a child's /healthz answers name the run that RUN_ENV gave it. */
export const NAME_ITS_RUN = ["--import", new URL("./helpers/namesItsRun.ts", import.meta.url).href];

/**
 * Starts `node server/main.ts` serving dist/, the way the Docker image runs
 * it, and waits for /healthz. The creation limits are raised because every
 * run creates a room from 127.0.0.1, and the daily counts live in Postgres.
 */
export async function startServer(opts: ServerOptions): Promise<Server> {
  await refuseTakenPort(opts.port);
  const origin = `http://localhost:${opts.port}`;
  const run = randomUUID();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    [RUN_ENV]: run,
    NODE_ENV: "development",
    PORT: String(opts.port),
    HOST: LOOPBACK,
    PUBLIC_ORIGIN: origin,
    DATABASE_URL: opts.databaseUrl,
    ASSET_DIR: opts.assetDir,
    ROOMS_PER_IP_PER_DAY: "1000",
    ROOMS_PER_DAY: "1000",
  };
  delete env.TURN_ALERTS;
  delete env.TURN_ALERTS_FAKE_PUSH;
  if (opts.turnAlerts) Object.assign(env, { TURN_ALERTS: "1", TURN_ALERTS_FAKE_PUSH: opts.turnAlerts.fakePush });
  if (opts.local) {
    Object.assign(env, { NODE_ENV: "production", RACCOON_MODE: "local", HOST: opts.local.host, ROOM_SECRET_KEY: LOCAL_TEST_KEY });
    // Local mode refuses these, so a value from the shell must not reach it.
    for (const name of ["PUBLIC_ORIGIN", "TRUST_CF_CONNECTING_IP", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET", "ADMIN_PASSWORD_HASH", "EGRESS_STRICT_PROXY", "EGRESS_PUBLIC_PROXY"]) delete env[name];
  }
  const child: ChildProcess = spawn(process.execPath, [...END_WITH_PARENT, ...NAME_ITS_RUN, "server/main.ts"], {
    cwd: ROOT,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let out = "";
  child.stdout?.on("data", (b: Buffer) => (out += b.toString("utf8")));
  child.stderr?.on("data", (b: Buffer) => (out += b.toString("utf8")));
  const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
  let alive = true;
  void exited.then(() => (alive = false));

  await untilItAnswers(child, opts.port, run, () => out);

  // Module-level ids are made before a fresh database's first room load would set the id cutover, so the cutover is set
  // far in the past, as for a server that has run this build for a long time. The raw sockets make version 7 ids, as a
  // page from before version 8 ids does, so the cutover after which no room takes one is set far ahead.
  const seed = new pg.Client({ connectionString: opts.databaseUrl });
  await seed.connect();
  try {
    await seed.query(
      "insert into server_facts (one, ids_since, sealed_since) values (true, '2000-01-01T00:00:00Z', '9999-01-01T00:00:00Z') on conflict (one) do update set sealed_since = excluded.sealed_since",
    );
  } finally {
    await seed.end();
  }

  return {
    origin,
    output: () => out,
    alive: () => alive,
    async stop() {
      if (!alive) return exited;
      child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 30_000);
      const code = await exited;
      clearTimeout(timer);
      return code;
    },
  };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export type TouchAt = { x: number; y: number; id?: number };

/**
 * Touch input through the DevTools protocol with a finger's timing: each
 * event of a gesture carries its own time, `afterMs` past the one before,
 * and waits that long for real from 10 ms up. Sent back to back with no
 * times, a few moves read as a flick of tens of thousands of px per
 * second, to the page's own fling math and to Chrome's. A flick a test
 * needs keeps gaps of a few ms, as a fast finger's still has them. A
 * gesture that starts with every finger up starts at the real time, so a
 * pause between gestures counts. After a flick, see untilTapsClick.
 */
export class Touches {
  private readonly cdp: CDPSession;
  /** The time of the last event sent, in seconds since the epoch, as the protocol takes it. */
  private clock = 0;
  private lifted = true;

  constructor(cdp: CDPSession) {
    this.cdp = cdp;
  }

  private async send(type: "touchStart" | "touchMove" | "touchEnd", points: readonly TouchAt[], afterMs: number): Promise<void> {
    const fresh = this.lifted && type === "touchStart";
    if (!fresh && afterMs >= 10) await sleep(afterMs);
    this.clock = fresh ? Math.max(this.clock + afterMs / 1000, Date.now() / 1000) : Math.max(this.clock + afterMs / 1000, Date.now() / 1000 - 5);
    this.lifted = type === "touchEnd" && points.length === 0;
    await this.cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p) => ({ x: p.x, y: p.y, id: p.id ?? 1 })), timestamp: this.clock });
  }

  /** Fingers land: every finger down now, those already down included. */
  start(points: readonly TouchAt[], afterMs = 16): Promise<void> {
    return this.send("touchStart", points, afterMs);
  }

  move(points: readonly TouchAt[], afterMs = 16): Promise<void> {
    return this.send("touchMove", points, afterMs);
  }

  /** Fingers lift: the ones still down after it, none by default. */
  end(points: readonly TouchAt[] = [], afterMs = 16): Promise<void> {
    return this.send("touchEnd", points, afterMs);
  }
}

/**
 * Stops the page's own clock a second ahead. The clock may not go back, and
 * between reading it and stopping it a busy machine takes longer than the
 * 50 ms this once left. A stop that fails leaves every page of the context on
 * a clock that stands still, so each later hold would open nothing.
 */
export async function pauseClock(page: Page): Promise<void> {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
}

/**
 * After a flick, Chrome's touch emulation keeps a fling of its own going
 * for a second or more, even over content that cannot scroll, and the
 * first tap in that time only stops it: no click. A slower machine reaches
 * its next tap inside that time (pdf.e2e.ts 7b on Linux CI runners). This
 * taps `inert`, something a tap does nothing to, until a tap clicks again.
 */
export async function untilTapsClick(page: Page, inert: Locator, timeoutMs = 5_000): Promise<void> {
  await inert.evaluate((el) => {
    const target = el as unknown as { rvttClicks?: number; addEventListener(type: string, fn: () => void): void };
    if (target.rvttClicks === undefined) target.addEventListener("click", () => (target.rvttClicks = (target.rvttClicks ?? 0) + 1));
    target.rvttClicks = 0;
  });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await inert.tap();
    await sleep(150);
    if ((await inert.evaluate((el) => (el as unknown as { rvttClicks?: number }).rvttClicks ?? 0)) > 0) return;
    if (Date.now() > deadline) throw new Error(`A tap still made no click ${timeoutMs} ms after a flick`);
  }
}

/** One finger from `from` to `to` in `steps` even moves, `everyMs` apart, then up. */
export async function touchSwipe(cdp: CDPSession, from: TouchAt, to: TouchAt, opts: { steps?: number; everyMs?: number } = {}): Promise<void> {
  const steps = opts.steps ?? 10;
  const every = opts.everyMs ?? 16;
  const touches = new Touches(cdp);
  await touches.start([from]);
  for (let i = 1; i <= steps; i++) await touches.move([{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }], every);
  await touches.end([], every);
}

/** Polls until `check` returns something truthy, or fails with `what` and the last value seen. */
export async function waitFor<T>(what: string, check: () => T | Promise<T>, timeoutMs = 15_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  for (;;) {
    last = await check();
    if (last) return last as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}`);
    await sleep(50);
  }
}

/**
 * Waits until a control takes a tap: enabled and not busy. A control that
 * is busy while what it needs still loads drops a tap meanwhile, as In
 * lair does while its creature's block loads (kinds/TurnOn.tsx), so a test that
 * taps it then waits on an answer that never comes.
 */
export async function untilReady(control: Locator, what: string, timeoutMs = 15_000): Promise<void> {
  await waitFor(`${what} to take a tap`, async () => ((await control.getAttribute("aria-busy")) === null && (await control.isEnabled()) ? true : null), timeoutMs);
}

/**
 * Opens the page's room again, for a new window or interface size set just
 * before, with a new navigation. A reload keeps the tab's history, with
 * any Back entry a sheet the resize opened had pushed
 * (client/lib/backClose.ts), and the reloaded room sorts that entry out as
 * it starts. A new navigation starts on an entry of its own, so each size
 * of a sweep starts from the same history whatever the last size left.
 * The `reloadAt` helpers and a test of what a reload keeps still reload,
 * so a reload after a resize stays covered.
 */
export async function reopenRoom(page: Page): Promise<void> {
  await openPage(page, page.url());
}

/**
 * Opens `url` in the page with a new navigation, again if the page's own
 * history step aborted it (net::ERR_ABORTED). A sheet or an action bar
 * that closes, by a tap, Escape or a resize that changes the layout, steps
 * back off its Back entry (client/lib/backClose.ts) a moment later, and
 * that step aborts a navigation begun in the meantime, as a test that
 * closes or resizes and then navigates at once does under load. Each step
 * aborts one navigation and has landed by the time the abort is reported,
 * and a test closes at most a sheet and a bar together, hence three tries.
 *
 * A room opens as in a new tab, without where the page before was in it
 * (client/lib/place.ts). A reload brings that back, as it does for a person.
 */
export async function openPage(page: Page, url: string): Promise<void> {
  await forgetPlaces(page);
  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto(url);
      return;
    } catch (err) {
      if (attempt === 3 || !String(err).includes("net::ERR_ABORTED")) throw err;
      // Said in the run's output, so a log shows how often the race comes.
      console.log(`openPage: the page's own history step aborted opening ${url}, try ${attempt + 1}`);
    }
  }
}

/** Ends the records of where the page was in its rooms as it goes, right after the page itself has written them. */
async function forgetPlaces(page: Page): Promise<void> {
  await page.evaluate(() => {
    const forget = () => {
      try {
        for (const key of Object.keys(sessionStorage)) if (key.startsWith("rvtt.place.")) sessionStorage.removeItem(key);
      } catch {
        // A blank page has no storage.
      }
    };
    addEventListener("pagehide", forget);
    document.addEventListener("visibilitychange", forget);
  });
}

/**
 * Every fold of the Dice panel (client/features/dice/diceFolds.ts). That
 * module reads the window, which the e2e files are built without, so the
 * keys are listed here and diceFolds.test.ts checks the two lists match.
 */
export const DICE_FOLD_KEYS = [
  "pc.saves", "pc.skills", "pc.traits", "pc.actions", "pc.bonusActions", "pc.reactions", "pc.legendaryActions", "pc.spells",
  "companion.saves", "companion.skills", "companion.traits", "companion.actions", "companion.bonusActions", "companion.reactions", "companion.legendaryActions", "companion.spells",
  "monster.saves", "monster.skills", "monster.traits", "monster.actions", "monster.bonusActions", "monster.reactions", "monster.legendaryActions", "monster.spells",
  "group.saves", "group.skills", "group.sharedAttacks",
  "recent",
] as const;
/** The localStorage key the Dice panel keeps its folds under, listed here for the same reason as the folds. */
export const DICE_FOLDS_STORAGE_KEY = "rvtt.diceFolds";

/**
 * Stores every Dice panel fold open on each page the context opens, before
 * the page's own scripts run (docs/design/design-v1-dice-pass.md 11.1). A suite
 * that taps the roll options and is not about folds calls it once, so
 * the starts on a phone, such as Saves and checks folded, never hide what
 * it taps.
 */
export async function diceFoldsOpen(context: BrowserContext): Promise<void> {
  const value = JSON.stringify(Object.fromEntries(DICE_FOLD_KEYS.map((key) => [key, true])));
  await context.addInitScript(
    ({ key, value }) => {
      try {
        localStorage.setItem(key, value);
      } catch {
        // A page with no storage, such as about:blank, has no folds to open.
      }
    },
    { key: DICE_FOLDS_STORAGE_KEY, value },
  );
}

/** Set, the browser's JavaScript coverage is saved into this folder for `pnpm coverage --e2e` (e2e/coverage.ts). */
const COVERAGE_DIR = process.env.E2E_COVERAGE_DIR;

/**
 * Set, every launch that asks for the system Google Chrome (`channel: "chrome"`) runs this executable instead. CI sets it
 * to a pinned Chrome for Testing, so a runner image update cannot change the browser under a run. Unset, the system
 * Chrome runs, as on a developer's machine.
 */
const CHROME_PATH = process.env.E2E_CHROME_PATH;

function pinChrome<T extends { channel?: string; executablePath?: string }>(options: T): T {
  if (!CHROME_PATH || options.channel !== "chrome") return options;
  const { channel: _channel, ...rest } = options;
  return { ...rest, executablePath: CHROME_PATH } as unknown as T;
}

/** What Chrome starts with, whatever a file asks for: the pinned build, and `localhost` as one address. */
export function launchOptions<T extends { channel?: string; executablePath?: string; args?: string[] }>(options: T | undefined): T {
  return pinChrome({ ...options, args: [...(options?.args ?? []), LOCALHOST_IN_CHROME] } as T);
}

let browserTold = false;
/** The version each run used goes to its log once per test file: a pinned build and the image's Chrome both show. */
function tellBrowser(version: string): void {
  if (browserTold) return;
  browserTold = true;
  console.error(`e2e browser: Chrome ${version}${CHROME_PATH ? " (E2E_CHROME_PATH)" : " (system)"}`);
}

// Every e2e file imports this module before it launches a browser, and shares this one `chromium`.
const launch = chromium.launch.bind(chromium);
chromium.launch = async (options?: Parameters<typeof chromium.launch>[0]) => {
  const browser = await launch(launchOptions(options));
  tellBrowser(browser.version());
  paceBrowser(browser);
  if (COVERAGE_DIR) coverBrowser(browser, COVERAGE_DIR);
  return browser;
};
const launchPersistent = chromium.launchPersistentContext.bind(chromium);
chromium.launchPersistentContext = async (...args: Parameters<typeof chromium.launchPersistentContext>) => {
  const [dir, options] = args;
  const context = await launchPersistent(dir, launchOptions(options));
  // A persistent context has no browser object in some Playwright builds, so it only tells when it has one.
  const version = context.browser()?.version();
  if (version) tellBrowser(version);
  await paceContext(context);
  if (COVERAGE_DIR) await coverContext(context, COVERAGE_DIR);
  return context;
};

type Json = Record<string, unknown>;

/** The address of a socket a DM's preview opens: `as=` for one player, `preview=` for the party and the TV. A real table display's is `as=display`. */
export const PREVIEW_SOCKET = /[?&](?:as=(?!display)|preview=)/;

/**
 * Follows the room socket of one page the way the client store does: the
 * snapshot replaces the state, each `ev` applies its changes. So `state` is
 * exactly the `confirmed` state that page holds, which is what a player
 * could ever see. Every frame is also kept as text, to check that a secret
 * never appears in any of them.
 */
export class SocketWatch {
  state: RoomState | null = null;
  you: { memberId: string; role: "dm" | "player"; sceneId: string | null } | null = null;
  /** Every frame the page received on a room socket, as text. */
  readonly received: string[] = [];
  /** Commands let browser tests distinguish reconciliation from an automatic resend. */
  readonly sent: string[] = [];
  /** Payload sizes of every snapshot, in bytes of JSON. */
  readonly snapshotBytes: number[] = [];
  /** Response headers of each room socket's handshake, lowercased. */
  readonly handshakes: Record<string, string>[] = [];
  sockets = 0;
  /** How many frames had come as each room socket opened, so what came on it can be told from what came before. */
  readonly openedAt: number[] = [];
  closes = 0;
  readonly label: string;

  constructor(label: string) {
    this.label = label;
  }

  async attach(context: BrowserContext, page: Page): Promise<void> {
    page.on("websocket", (ws) => {
      // A DM's "View as a player" opens a socket of its own (docs/design/design-v1-per-player-vision.md 7.4), which holds that audience's view, not this page's.
      if (!ws.url().includes("/ws?room=") || PREVIEW_SOCKET.test(ws.url())) return;
      this.sockets++;
      this.openedAt.push(this.received.length);
      ws.on("framereceived", ({ payload }) => this.receive(typeof payload === "string" ? payload : payload.toString("utf8")));
      ws.on("framesent", ({ payload }) => this.sent.push(typeof payload === "string" ? payload : payload.toString("utf8")));
      ws.on("close", () => this.closes++);
    });
    // Playwright's WebSocket object has no headers, so the handshake comes
    // from the DevTools protocol: it names the negotiated extensions.
    const cdp = await context.newCDPSession(page);
    cdp.on("Network.webSocketHandshakeResponseReceived", (e) => {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(e.response.headers)) headers[k.toLowerCase()] = String(v);
      this.handshakes.push(headers);
    });
    await cdp.send("Network.enable");
  }

  private receive(text: string): void {
    this.received.push(text);
    let msg: Json;
    try {
      msg = JSON.parse(text) as Json;
    } catch {
      return;
    }
    if (msg.t === "snapshot") {
      this.snapshotBytes.push(Buffer.byteLength(text));
      this.state = msg.state as RoomState;
      this.you = msg.you as SocketWatch["you"];
    } else if (msg.t === "ev" && this.state) {
      this.state = applyChanges(this.state as unknown as ProjectedState, msg.changes as never) as unknown as RoomState;
    }
  }

  /** Whether any frame this page ever received mentions `needle`. */
  everSaw(needle: string): boolean {
    return this.received.some((f) => f.includes(needle));
  }
}

/**
 * Console errors, warnings and uncaught exceptions. A WebSocket that cannot
 * connect logs one by itself, which is expected only while the test has the
 * server down or the page offline, so those windows are marked.
 */
export class ConsoleWatch {
  readonly errors: string[] = [];
  readonly warnings: string[] = [];
  expectSocketFailures = false;
  /** Errors expected at this point of the run, each with its reason at the place it is set. */
  allow: RegExp[] = [];
  readonly label: string;

  constructor(label: string) {
    this.label = label;
  }

  /** `timed` is for a page whose tasks the test times: it runs without the new-id check, which no person's page runs. */
  attach(page: Page, how: { timed?: boolean } = {}): void {
    void pacePresses(page);
    // The store's new-id check (client/state/store.ts NEW_ID_CHECK_FLAG) on in every page a run reads, from its next
    // load: an op that first brings an id the page made outside a field of a new thing's id logs an error here.
    if (!how.timed) void page.addInitScript(() => {
      try {
        localStorage.setItem("raccoon:newIdCheck", "1");
      } catch {
        // A page with no storage runs without the check.
      }
    });
    page.on("console", (msg) => {
      const type = msg.type();
      if (type !== "error" && type !== "warning") return;
      const text = msg.text();
      const line = `${text} (${msg.location().url})`;
      if (this.expectSocketFailures && /WebSocket connection to .* failed|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_REFUSED/.test(text)) return;
      // Chromium's GPU process reports its own driver stalls through the page's console, on CI runners without a GPU. They say nothing about the page.
      if (type === "warning" && /GL Driver Message \(OpenGL, Performance,/.test(text)) return;
      if (this.allow.some((re) => re.test(line))) return;
      (type === "error" ? this.errors : this.warnings).push(line);
    });
    // Some page errors arrive with an empty stack, which `??` keeps, and the
    // log read "uncaught: " with nothing after it.
    page.on("pageerror", (err) => this.errors.push(`uncaught: ${err.stack || err.message || String(err)}`));
  }
}

/**
 * A page's requests for the build's own files, to wait out the room's
 * background loads. Two seconds after it connects, the room loads the
 * code of every panel and tool option its role may open
 * (client/lib/retryableLazy.ts, preloadLazies). A load the network cuts
 * off fails, and Chrome keeps that failure for the life of the page, so a
 * test that takes the page offline in those moments leaves a panel that
 * never opens. On a CI runner notes.e2e.ts went offline just then, and
 * its Journal never opened.
 */
export class LoadWatch {
  readonly #open = new Set<Request>();
  #journalAsked = false;
  #quietSince = Date.now();

  attach(page: Page): void {
    page.on("request", (req) => {
      const at = new URL(req.url()).pathname;
      if (!at.startsWith("/assets/")) return;
      this.#open.add(req);
      if (at.startsWith("/assets/JournalPanel-")) this.#journalAsked = true;
    });
    const done = (req: Request) => {
      if (this.#open.delete(req)) this.#quietSince = Date.now();
    };
    page.on("requestfinished", done);
    page.on("requestfailed", done);
  }

  /**
   * Waits until the background loads have run: the Journal's code, which
   * every role's loads ask for, has been asked for, and no request for the
   * build's files has been open for 300 ms. A page that opened the Journal
   * before its background loads began passes too early, so call it before
   * the Journal is first opened.
   */
  async preloaded(timeoutMs = 15_000): Promise<void> {
    await waitFor("the room's background loads", () => (this.#journalAsked && this.#open.size === 0 && Date.now() - this.#quietSince >= 300) || null, timeoutMs);
  }
}

/**
 * Picks an option of a tool's choice wherever the row put it
 * (docs/design/design-v1-tool-options.md 14): through its chip's popover, which a
 * pick closes, in the row as a choice of its own, or behind ⋯, which it
 * closes after. `group` is the choice's name ("Drawing tool", "Shape"), and
 * `option` the option's.
 */
export async function pickOption(page: Page, tool: string, group: string, option: string): Promise<void> {
  const bar = page.getByRole("toolbar", { name: `${tool} options` });
  // An option whose title says more is named by both: "Live, Players see each edit at once".
  const escaped = (words: string) => words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const named = new RegExp(`^${escaped(option)}(, |$)`);
  const chip = bar.getByRole("button", { name: new RegExp(`^${escaped(group)}:`) });
  const inRow = bar.locator("[data-options-row]").getByRole("radiogroup", { name: group }).getByRole("radio", { name: named });
  // A tool that loads its options on first use draws its row a moment after it is picked, and the row settles once measured.
  const deadline = Date.now() + 5_000;
  for (;;) {
    if ((await chip.count()) > 0 && (await chip.first().isVisible())) {
      await chip.first().click();
      const popover = page.getByRole("dialog", { name: group });
      await popover.getByRole("radio", { name: named }).click();
      await popover.waitFor({ state: "detached" });
      return;
    }
    if ((await inRow.count()) > 0 && (await inRow.first().isVisible())) {
      await inRow.first().click();
      return;
    }
    if (Date.now() > deadline) break;
    await sleep(100);
  }
  await bar.getByRole("button", { name: "More options" }).click();
  const more = page.getByRole("dialog", { name: `More ${tool} options` });
  await more.getByRole("radiogroup", { name: group }).getByRole("radio", { name: named }).click();
  await page.keyboard.press("Escape");
  await more.waitFor({ state: "detached" });
}

/** Presses a button among a tool's options, in the row where it fits, else behind ⋯, which it then closes. */
export async function pressOption(page: Page, tool: string, name: string): Promise<void> {
  const bar = page.getByRole("toolbar", { name: `${tool} options` });
  const named = (within: Locator) => within.getByRole("button", { name, exact: true }).or(within.getByRole("switch", { name, exact: true }));
  const own = named(bar.locator("[data-options-row]"));
  // A row that just changed, as when a tap selects a stamp, settles once measured.
  const deadline = Date.now() + 2_000;
  for (;;) {
    if ((await own.count()) > 0 && (await own.first().isVisible())) {
      await own.first().click();
      return;
    }
    if (Date.now() > deadline) break;
    await sleep(100);
  }
  await bar.getByRole("button", { name: "More options" }).click();
  const more = page.getByRole("dialog", { name: `More ${tool} options` });
  await named(more).click();
  if (await more.isVisible()) await page.keyboard.press("Escape");
  await more.waitFor({ state: "detached" });
}

/**
 * Makes a tool active whatever the toolbar shows (docs/design/design-v1-tool-options.md
 * 5): its own button, else its tile behind Setup on a phone, else, in the
 * pair, the Tools menu the last tool opens. A tool already active is left
 * as it is, since picking it again would hide its options.
 */
export async function pickTool(page: Page, label: string, within?: Locator): Promise<void> {
  // A preview such as "Viewing as Pat" draws a second toolbar of its own.
  const nav = (within ?? page).locator('nav[aria-label="Tools"]');
  const own = nav.getByRole("button", { name: label, exact: true });
  const setup = nav.getByRole("button", { name: /^Setup tools/ });
  const shows = async (l: Locator) => (await l.count()) > 0 && (await l.first().isVisible());
  // A toolbar that just appeared, as a preview's, draws its buttons once it has measured its room: wait for the tool's own button, Setup, or the pair.
  await nav.first().waitFor();
  const deadline = Date.now() + 3_000;
  for (;;) {
    const buttons = await nav.locator("button[data-active]").count();
    if ((await shows(own)) || (await shows(setup)) || (buttons > 0 && buttons <= 3) || Date.now() > deadline) break;
    await sleep(100);
  }
  if (await shows(own)) {
    if ((await own.first().getAttribute("data-active")) !== "true") await own.first().click();
    return;
  }
  if (await shows(setup)) {
    if ((await setup.first().getAttribute("aria-label")) === `Setup tools: ${label}`) return;
    await setup.first().click();
    await page.getByRole("menu", { name: "Setup tools" }).getByRole("menuitemradio", { name: label, exact: true }).click();
    return;
  }
  // The pair: its second button opens Tools once its own tool is active.
  const second = nav.locator("button[data-active]").nth(1);
  if ((await second.getAttribute("data-active")) !== "true") await second.click();
  await second.click();
  await page.getByRole("menu", { name: "Tools" }).getByRole("menuitemradio", { name: label, exact: true }).click();
}

/**
 * A control of the token bar, by its role and name. On a phone held
 * upright the bar rests as a strip at the map's foot, whose quick row
 * shows only what fits there (docs/design/design-v1-bar-compact.md 3): a control
 * not in it is behind Expand, which this presses first, or further down a
 * strip that scrolls, which the control's own tap scrolls to. In an open
 * bar it may be under More, which this unfolds, or in the menu of the
 * header's dots, which this opens and whose line it then gives. A bar that
 * has just grown or unfolded takes no second press in the same spot, so
 * after each of these it waits that out.
 */
export async function barControl(bar: Locator, name: string | RegExp, role: "button" | "checkbox" | "textbox" | "spinbutton" | "combobox" | "group" = "button"): Promise<Locator> {
  const exact = typeof name === "string";
  // What stays on or off is a switch, and a button to whoever looks for one here.
  const named = bar.getByRole(role, { name, exact });
  const control = (role === "button" ? named.or(bar.getByRole("switch", { name, exact })) : named).first();
  const there = async () => (await control.count()) > 0 && (await control.isVisible());
  if (await there()) return control;
  const resting = (await bar.getAttribute("data-bar-state")) === "rest";
  await expandBar(bar);
  if (resting) await sleep(PRESS_AGAIN_MS + 50);
  if (await there()) return control;
  // Stat block stands on the card, and the token's other pages in the header's menu, never under More.
  const page = exact && /^(Details|Stat block|View as )/.test(name);
  const more = bar.locator('button[data-kind="openLine"][aria-expanded="false"]').filter({ hasText: /^More/ });
  if (!page && (await more.count()) > 0) {
    await more.click();
    await sleep(PRESS_AGAIN_MS + 50);
    if (await there()) return control;
  }
  const dots = bar.getByRole("button", { name: /^More for / });
  if (role !== "button" || (await dots.count()) === 0) return control;
  await dots.click();
  await sleep(PRESS_AGAIN_MS + 50);
  const line = bar.page().getByRole("menu", { name: /^More for / }).getByRole("menuitem", { name, exact }).first();
  if ((await line.count()) > 0) return line;
  await bar.page().keyboard.press("Escape");
  return control;
}

/** What the HP entry can do with a number, by the words in its frame (client/features/tokens/HpSection.tsx HpEntry). */
export type HpWay = "Damage" | "Heal" | "Temp HP" | "Set";

/** One way in the entry's frame, to read its box or whether it is picked (`isChecked`). */
export function hpWay(scope: Page | Locator, way: HpWay): Locator {
  // "Set" alone does not say of what, so its name does.
  return scope.locator("[data-hp-rows]").getByRole("radio", { name: way === "Set" ? "Set HP" : way, exact: true });
}

/**
 * The one box that stands for the frame where the entry has no row for it,
 * as on a phone held sideways. Its name ends with the way that is picked.
 */
export function hpWayBox(scope: Page | Locator): Locator {
  return scope.locator("[data-hp-rows]").getByRole("button", { name: /^What the number does/ });
}

/** The entry's own Apply, since a card and a panel may hold others. */
export function hpApply(scope: Page | Locator): Locator {
  return scope.locator("[data-hp-rows]").getByRole("button", { name: "Apply", exact: true });
}

/**
 * Sends one change through the HP entry in `scope`, which holds one entry:
 * types `amount`, picks `way` where it is not picked already, and presses
 * Apply. Without `amount` it sends what stands in the field, such as a
 * rolled amount.
 */
export async function applyHp(scope: Page | Locator, way: HpWay, amount?: number | string): Promise<void> {
  if (amount !== undefined) await scope.locator("[data-hp-rows] [data-rest-field]").fill(String(amount));
  const box = hpWayBox(scope);
  if ((await box.count()) > 0) {
    const name = way === "Set" ? "Set HP" : way;
    if (!(await box.getAttribute("aria-label"))!.endsWith(`: ${name}`)) {
      await box.click();
      await box.page().getByRole("menuitemradio", { name, exact: true }).click();
    }
  } else {
    const choice = hpWay(scope, way);
    if (!(await choice.isChecked())) await choice.click();
  }
  await hpApply(scope).click();
}

/** The button with these words whose work is under way. Its words stay, and the turning circle shows the wait. */
export function busyButton(scope: Page | Locator, words: string): Locator {
  return scope.locator('button[aria-busy="true"]').filter({ hasText: words });
}

/** Presses Expand on a resting strip (barControl) and waits for the bar it grows into. Any other bar is left as it is. */
export async function expandBar(bar: Locator): Promise<void> {
  if ((await bar.getAttribute("data-bar-state")) !== "rest") return;
  const expand = bar.getByRole("button", { name: "Expand", exact: true });
  if ((await expand.count()) === 0) return;
  await expand.click();
  await waitFor("the bar to expand", async () => ((await bar.getAttribute("data-bar-state")) === "expanded" ? true : null), 5_000);
}

/**
 * Turns Multi-select on from a token's bar, by barControl, and waits for
 * an upright phone's bar to rest: Multi-select pressed in the expanded
 * bar rests it, so the map it covered takes the taps that gather
 * (docs/design/design-v1-bar-compact.md 5.3, D-261024-22).
 */
export async function multiSelect(bar: Locator): Promise<void> {
  await (await barControl(bar, "Multi-select")).click();
  if ((await bar.getAttribute("data-bar-mode")) !== "span") return;
  await waitFor("the strip to rest", async () => ((await bar.getAttribute("data-bar-state")) !== "expanded" ? true : null), 5_000);
}

/** Numbered screenshots that never overwrite an earlier run's. */
export class Shots {
  private next: number | null = null;
  readonly taken: string[] = [];
  readonly dir: string | null;

  constructor(dir: string | null) {
    this.dir = dir;
  }

  async take(page: Page, name: string): Promise<void> {
    if (!this.dir) return;
    if (this.next === null) {
      mkdirSync(this.dir, { recursive: true });
      const used = readdirSync(this.dir)
        .map((f) => /^(\d+)-/.exec(f)?.[1])
        .filter((n): n is string => n !== undefined)
        .map(Number);
      this.next = used.length > 0 ? Math.max(...used) + 1 : 1;
    }
    let file: string;
    do file = path.join(this.dir, `${String(this.next++).padStart(3, "0")}-${name}.png`);
    while (existsSync(file));
    await page.screenshot({ path: file });
    this.taken.push(file);
  }
}

/** What a roll's result line shows and reads (resultLines). */
export type ResultLine = { readable: string; shown: string; missing: string; visible: boolean; hasDetail: boolean; showsDetail: boolean; height: number; compactHeight: number; detailHeight: number };

/**
 * Every roll result line in `scope` (client/features/rolls/card.ts
 * RollResultLine): the words it shows, the added words it keeps for screen
 * readers alone when they do not fit, both as one text in reading order,
 * and its parent's height with each wording, swapped in place and back
 * within one task. The detailed words may show only if they cost the
 * parent no height over the compact ones (D-261030-584), so `height` must
 * equal `compactHeight` either way.
 */
export async function resultLines(scope: Locator): Promise<ResultLine[]> {
  return scope.locator("[data-roll-result-base]").evaluateAll((bases) =>
    bases.map((node) => {
      type Box = { hidden: boolean; textContent: string | null; parentElement: Box | null; querySelector(s: string): Box | null; getBoundingClientRect(): { height: number } };
      const base = node as unknown as Box;
      const root = base.parentElement!;
      const detail = root.querySelector(":scope > [data-roll-result-detail]");
      const missing = root.querySelector(":scope > [data-roll-result-missing]");
      const parent = root.parentElement ?? root;
      const height = () => parent.getBoundingClientRect().height;
      const was = { base: base.hidden, detail: detail?.hidden ?? true, missing: missing?.hidden ?? true, height: height() };
      const as = (detailed: boolean) => {
        base.hidden = detailed;
        if (detail) detail.hidden = !detailed;
        if (missing) missing.hidden = detailed;
        return height();
      };
      const compactHeight = as(false);
      const detailHeight = detail ? as(true) : compactHeight;
      base.hidden = was.base;
      if (detail) detail.hidden = was.detail;
      if (missing) missing.hidden = was.missing;
      const showsDetail = detail !== null && !was.detail;
      const shown = (showsDetail ? detail!.textContent : base.textContent) ?? "";
      const kept = missing && !was.missing ? (missing.textContent ?? "") : "";
      // Neither wording shown is a result gone from view, however its words read.
      const visible = showsDetail || !was.base;
      return { readable: visible ? shown + kept : kept, shown: visible ? shown : "", missing: kept, visible, hasDetail: detail !== null, showsDetail, height: was.height, compactHeight, detailHeight };
    }),
  );
}

/** The one result line in `scope` whose readable words match `words`, waited for. */
export async function resultLine(scope: Locator, words: RegExp): Promise<ResultLine> {
  let seen: ResultLine[] = [];
  try {
    return await waitFor(`a result reading ${words}`, async () => {
      seen = await resultLines(scope);
      const found = seen.filter((line) => words.test(line.readable));
      assert.ok(found.length <= 1, `two results read ${words}: ${JSON.stringify(found)}`);
      return found[0] ?? null;
    });
  } catch (err) {
    throw new Error(`${(err as Error).message}, results: ${JSON.stringify(seen)}`);
  }
}

/** What holds the round and the turn buttons in Initiative: the panel's foot in a phone's sheet tall enough for it, else the round header (client/panels/TrackerPanel.tsx). */
export const TURN_BOX = "[data-turn-foot], [data-round-header]";

/** Opens or shuts one of Initiative's folded parts, by its title, and gives what it holds. */
export async function trackerFold(page: Page | Locator, title: "Add creatures" | "Initiative values" | "HP changes" | "Fight settings", open = true): Promise<Locator> {
  const fold = page.getByRole("button", { name: new RegExp(`^${title}`) }).filter({ visible: true }).first();
  await fold.waitFor();
  if ((await fold.getAttribute("aria-expanded")) !== String(open)) {
    // The rows over it may have come this moment, and a press in Initiative then does nothing (client/components/rowsInPlace.ts). What it opens takes none that soon either.
    await sleep(PRESS_AGAIN_MS + 50);
    await fold.click();
    await sleep(PRESS_AGAIN_MS + 50);
  }
  // It names what it holds only while that is there.
  const holds = open ? await waitFor(`${title} open`, () => fold.getAttribute("aria-controls")) : "";
  return page.locator(`[id="${holds}"]`);
}

type StageCamera = { x: number; y: number; scale: number };

/** A side panel tab's name: its title, and what its count says when it carries one, "N unread" or the DM panel's "1 upload waiting". */
export function sideTabName(title: string): RegExp {
  return new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( \\d+ [a-z ]+)?$`);
}

/**
 * Opens a panel in the side panel from 900 px up (docs/design/design-v1-panel-tabs.md
 * 11.3): nothing when it is already chosen, a click on its tab where the
 * row holds it, else More (the tab with a menu) and its item in More's
 * list. Then waits for the tab panel named by it. `page` may be a part of
 * the page, such as "view as a player"'s dialog with its own side panel.
 *
 * The row fits its tabs again as a badge lands or the room loads, and a
 * new fit can move the panel between the row and More's menu, or move the
 * menu, under a click that then waits for an item no longer there. So each
 * try reads the row again, and a click that lost its target is one try.
 *
 * A page narrower than SIDE_PANEL_MIN_WINDOW is refused at once. Just made
 * that narrow, it still shows the side panel it had until it lays itself
 * out again, and a try that found the tab there passed only by luck.
 */
export async function openSideTab(page: Page | Locator, title: string): Promise<void> {
  const size = "viewportSize" in page ? page.viewportSize() : null;
  if (size !== null && size.width < SIDE_PANEL_MIN_WINDOW) throw new Error(`openSideTab: a ${size.width} px page shows no side panel, so open ${title} as a phone does`);
  const name = sideTabName(title);
  const list = page.getByRole("tablist", { name: "Panels" });
  const tab = list.getByRole("tab", { name });
  const menu = page.getByRole("menu", { name: "More panels" });
  const chosen = page.getByRole("tabpanel", { name });
  let lost: unknown = null;
  try {
    await waitFor(`the ${title} tab panel`, async () => {
      if (await chosen.isVisible()) return true;
      try {
        if ((await tab.count()) > 0 && (await tab.getAttribute("aria-haspopup", { timeout: SIDE_TAB_TRY_MS })) === null) {
          // A try before may have left More's menu open, and the panel has since become a row tab: the open menu would take the click.
          if (await menu.isVisible()) await menu.press("Escape", { timeout: SIDE_TAB_TRY_MS });
          await tab.click({ timeout: SIDE_TAB_TRY_MS });
        } else {
          // A try before may have left the menu open, and More's tab would close it.
          if (!(await menu.isVisible())) await list.locator('[role="tab"][aria-haspopup="menu"]').click({ timeout: SIDE_TAB_TRY_MS });
          await menu.getByRole("menuitemradio", { name }).click({ timeout: SIDE_TAB_TRY_MS });
        }
        await chosen.waitFor({ timeout: SIDE_TAB_TRY_MS });
        return true;
      } catch (err) {
        lost = err;
        return null;
      }
    }, 30_000);
  } catch (err) {
    throw new Error(`${(err as Error).message}, the last try: ${lost instanceof Error ? lost.message : String(lost)}`);
  }
}

/** One try of openSideTab's: long enough for a click on a loaded machine, short enough to read the row again within its wait. */
const SIDE_TAB_TRY_MS = 5_000;

/** The narrowest page that can show the side panel: 900 px of layout at the smallest interface size, 85% (features/device/settings.ts UI_SCALES). */
const SIDE_PANEL_MIN_WINDOW = Math.ceil(theme.layout.wideMinWidth * 0.85);

/** A group of the scene settings page, its header's fold (docs/design/design-v1-scenes-reorg.md 3): one of SCENE_GROUP_NAMES (helpers/sceneGroups.ts). */
export const sceneGroupFold = (panel: Locator, name: string): Locator => foldLine(panel, name);

/** The box of a scene settings group, folded or open, which is no section (client/features/scenes/SceneFold.tsx). */
export const sceneGroup = (panel: Locator, name: string): Locator => sceneGroupFold(panel, name).locator("xpath=ancestor::*[@data-panel-group][1]");

/**
 * Opens a group of the scene settings page where it is folded, as every group
 * but Light and weather starts, and returns its box. A group stays as it was
 * left on that device.
 */
export async function openSceneGroup(panel: Locator, name: string): Promise<Locator> {
  await leaveNewScene(panel);
  const fold = sceneGroupFold(panel, name);
  await fold.waitFor();
  if ((await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  return sceneGroup(panel, name);
}

/** New scene's page, which takes the Scenes panel's place. */
const newScenePage = (panel: Page | Locator): Locator => panel.locator("[data-new-scene]");

/** Opens New scene's page in the Scenes panel, where it does not show yet, and returns it. A room with no scene opens on it. */
export async function openNewScene(panel: Page | Locator): Promise<Locator> {
  const form = newScenePage(panel);
  const add = panel.getByRole("button", { name: "New scene…", exact: true });
  await form.or(add).first().waitFor();
  if (!(await form.isVisible())) {
    await add.click();
    // The list takes no press for a moment after a scene in it came or went, which moves New scene at its end (client/components/rowsInPlace.ts).
    const opened = await form.waitFor({ timeout: 2_000 }).then(() => true, () => false);
    if (!opened) {
      await add.click();
      await form.waitFor();
    }
  }
  return form;
}

/** The first page of the Scenes panel, back from New scene's where that shows. What the DM filled in there stays. */
export async function leaveNewScene(panel: Page | Locator): Promise<void> {
  if (!(await newScenePage(panel).isVisible())) return;
  await ("page" in panel ? panel.page() : panel).getByRole("button", { name: "Back to Scenes", exact: true }).filter({ visible: true }).click();
  await newScenePage(panel).waitFor({ state: "detached" });
}

/** The menu behind the three dots of a scene's row, opened. */
export async function openSceneMenu(page: Page, name: string): Promise<Locator> {
  await leaveNewScene(page);
  await page.getByRole("button", { name: `More for ${name}`, exact: true }).click();
  const menu = page.getByRole("menu", { name: `More for ${name}`, exact: true });
  await menu.waitFor();
  // Where the screen is so low that the menu covers its button, none of its items takes a tap for a moment, however far from the last (components/Menu.tsx).
  await page.waitForTimeout(PRESS_AGAIN_MS);
  return menu;
}

/** The line that moves the players to a scene, in its row's menu, which is open then and takes a press. What the move asks first opens under the row. */
export async function movePlayersLine(page: Page, name: string): Promise<Locator> {
  return (await openSceneMenu(page, name)).getByRole("menuitem", { name: "Move players here", exact: true });
}

/** Asks to delete a scene from its row's menu, and returns the question, which takes an answer by now. */
export async function askSceneDelete(page: Page, name: string): Promise<Locator> {
  await (await openSceneMenu(page, name)).getByRole("menuitem", { name: /^Delete scene…/ }).click();
  const ask = page.getByRole("dialog", { name: `Delete ${name}` });
  await ask.waitFor();
  await sleep(PRESS_AGAIN_MS + 50);
  return ask;
}

/** Shows the DM the floor whose page is open. The floor they look at already says so in the button's place. */
export async function goToFloor(page: Locator): Promise<void> {
  const go = page.getByRole("button", { name: "Go to this floor", exact: true });
  await go.or(page.getByRole("button", { name: "On your screen", exact: true })).waitFor();
  if ((await go.count()) > 0) await go.click();
}

/** Deletes the journal page that is open, past the question at its end, which takes no answer for its first half second. */
export async function deletePage(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Delete page…", exact: true }).click();
  await sleep(PRESS_AGAIN_MS + 50);
  await page.getByRole("button", { name: "Delete page", exact: true }).click();
}

/** The file input of New scene's VTT file, the page opened first. */
export async function newSceneFromVtt(panel: Page | Locator): Promise<Locator> {
  const form = await openNewScene(panel);
  await form.getByRole("radio", { name: "VTT file", exact: true }).click();
  return form.getByLabel("Choose files", { exact: true });
}

/** The map stage's camera, read from Konva, which puts itself on the page as a global. */
/**
 * Whether `target` shows whole and takes a tap as things stand, with
 * nothing scrolled first: a tap at its middle, and one just inside the
 * middle of each edge, lands on it. A control cut off by its card's foot
 * can still take a tap at its middle.
 */
export async function wholeInReach(target: Locator): Promise<boolean> {
  // Something hidden is not in reach, and a locator that matches nothing would wait for it.
  if ((await target.count()) === 0) return false;
  const b = await target.boundingBox();
  if (!b) return false;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  const points = [
    [x, y],
    [x, b.y + 3],
    [x, b.y + b.height - 3],
    [b.x + 3, y],
    [b.x + b.width - 3, y],
  ] as const;
  return target.evaluate(
    (el, at) =>
      at.every(([px, py]) => {
        const top = el.ownerDocument.elementFromPoint(px, py);
        return top !== null && el.contains(top);
      }),
    points,
  );
}

/**
 * The map canvas's box on the page. The stage remounts on a new stage key
 * (canvas/Stage.tsx), which a window resize can bring, and a read between
 * the old canvas's destroy and the new one's mount finds no canvas: the
 * box is read until there is one.
 */
export async function mapCanvasBox(page: Page, only: { visible?: boolean } = {}): Promise<{ x: number; y: number; width: number; height: number }> {
  const canvas = (only.visible ? page.locator(".konvajs-content").filter({ visible: true }) : page.locator(".konvajs-content")).first();
  return waitFor("the map canvas on the page", () => canvas.boundingBox());
}

export function readCamera(page: Page): Promise<StageCamera | null> {
  return page.evaluate(() => {
    const konva = (globalThis as unknown as { Konva?: { stages: { x(): number; y(): number; scaleX(): number }[] } }).Konva;
    const stage = konva?.stages[0];
    return stage ? { x: stage.x(), y: stage.y(), scale: stage.scaleX() } : null;
  });
}

/**
 * The page point of a world point (in cells) on a scene's canvas. A fitted
 * scene follows the bars over the map (Stage.tsx), so a tool whose options
 * just appeared, and then loaded and wrapped, can still move it. The camera
 * is read until it has held still for 300 ms.
 */
export async function pagePoint(page: Page, world: { x: number; y: number }): Promise<{ x: number; y: number }> {
  return (await restingView(page))(world);
}

/** One reading of the resting camera, for a step that needs several points of the same view. */
async function restingView(page: Page): Promise<(world: { x: number; y: number }) => { x: number; y: number }> {
  const box = await mapCanvasBox(page);
  const cam = await restingCamera(page);
  return (world) => ({ x: box.x + cam.x + world.x * cam.scale, y: box.y + cam.y + world.y * cam.scale });
}

/** The map's camera once it has held still for 300 ms. */
export async function restingCamera(page: Page): Promise<StageCamera> {
  let cam = await readCamera(page);
  let still = 0;
  for (let i = 0; i < 60 && still < 6; i++) {
    await sleep(50);
    const next = await readCamera(page);
    still = cam && next && next.x === cam.x && next.y === cam.y && next.scale === cam.scale ? still + 1 : 0;
    cam = next;
  }
  if (!cam) throw new Error("The map stage has no camera");
  return cam;
}

/**
 * Presses Fit the map and waits until the camera rests: the whole map, or
 * for a player under fog what they see of it. For steps that press all over
 * a map, since a phone opens on a part of it.
 */
export async function pressFit(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
  await restingCamera(page);
}

/**
 * Brings cells a test is about to press onto the open map. A scene opens on
 * the part of it that matters to the viewer (canvas/firstView.ts), which
 * need not hold them. This presses Fit the map, then zooms out with `-`
 * while a cell still lies off the canvas or under something over it, and
 * throws once the zoom goes no further. A test calls it by name before it
 * works out any point, and never before it checks where the map stands.
 */
export async function showCells(page: Page, cells: readonly { x: number; y: number }[]): Promise<void> {
  await pressFit(page);
  for (;;) {
    const { x, y, scale } = await restingCamera(page);
    const box = await mapCanvasBox(page);
    let hidden: string | null = null;
    for (const cell of cells) {
      hidden = await assertCanvasAt(page, { x: box.x + x + (cell.x + 0.5) * scale, y: box.y + y + (cell.y + 0.5) * scale }).then(() => null, (e: Error) => `Cell ${cell.x},${cell.y}: ${e.message}`);
      if (hidden) break;
    }
    if (!hidden) return;
    await page.keyboard.press("-");
    if ((await restingCamera(page)).scale >= scale) throw new Error(`The map cannot show every cell. ${hidden}`);
  }
}

/** Fails when something other than the map canvas would take a tap at this point, such as a sheet or a bar. */
export async function assertCanvasAt(page: Page, p: { x: number; y: number }): Promise<void> {
  const found = await page.evaluate(
    ([x, y]) => {
      const el = document.elementFromPoint(x, y);
      return el ? { tag: el.tagName, words: (el.textContent ?? "").trim().slice(0, 80) } : null;
    },
    [p.x, p.y] as const,
  );
  if (found?.tag !== "CANVAS") throw new Error(`Expected the map canvas at ${Math.round(p.x)},${Math.round(p.y)}, found ${found ? `${found.tag} "${found.words}"` : "nothing"}`);
}

/** Taps a cell's center. */
export async function tapCell(page: Page, cell: { x: number; y: number }): Promise<void> {
  const p = await pagePoint(page, { x: cell.x + 0.5, y: cell.y + 0.5 });
  await assertCanvasAt(page, p);
  await page.mouse.click(p.x, p.y);
}

/** Drags between two world points in small steps, the way a finger or a mouse would. */
export async function dragWorld(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  const at = await restingView(page);
  const a = at(from);
  const b = at(to);
  await assertCanvasAt(page, a);
  await assertCanvasAt(page, b);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + (b.x - a.x) * 0.1, a.y + (b.y - a.y) * 0.1, { steps: 3 });
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
}

/** Drags from one cell's center to another's. */
export async function dragCells(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  await dragWorld(page, { x: from.x + 0.5, y: from.y + 0.5 }, { x: to.x + 0.5, y: to.y + 0.5 });
}

export type SnapshotSize = { extensions: string; json: number; wire: number };

/**
 * Opens one more room socket as an existing browser session, says hello and
 * counts the bytes that arrive until the snapshot, with or without
 * permessage-deflate. The browser's own sockets cannot report bytes on the
 * wire, and design section 18 asks for the snapshot size both ways. The
 * count also holds a `presence` frame or two, a few dozen bytes each.
 */
export async function measureSnapshot(input: { origin: string; roomId: string; cookie: string; deflate: boolean }): Promise<SnapshotSize> {
  const url = `${input.origin.replace(/^http/, "ws")}/ws?room=${input.roomId}`;
  const ws = new WebSocket(url, { headers: { Origin: input.origin, Cookie: input.cookie }, perMessageDeflate: input.deflate });
  return new Promise<SnapshotSize>((resolve, reject) => {
    let readBefore = 0;
    let socket: { bytesRead: number } | null = null;
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error("No snapshot within 10 s"));
    }, 10_000);
    ws.on("upgrade", (res) => {
      socket = res.socket;
    });
    ws.on("open", () => {
      readBefore = socket?.bytesRead ?? 0;
      ws.send(JSON.stringify({ t: "hello", clientId: randomUUID(), resumeFrom: 1, opVersion: OP_VERSION }));
    });
    ws.on("message", (data) => {
      const text = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
      if ((JSON.parse(text) as { t?: unknown }).t !== "snapshot") return;
      clearTimeout(timer);
      const size = { extensions: ws.extensions, json: Buffer.byteLength(text), wire: (socket?.bytesRead ?? 0) - readBefore };
      ws.close(1000);
      resolve(size);
    });
    ws.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/**
 * A second room socket for a browser session, which sends ops and waits for
 * each to be acknowledged. A run uses it to lay out a scene quickly (walls,
 * heights, tokens) and then drives the browsers through what it tests, so
 * the setup is not the part under test. It speaks as the session's member,
 * with its own client ID.
 */
export class OpSocket {
  private readonly ws: WebSocket;
  private next = 1;
  private readonly waiting = new Map<number, { t: string; resolve(): void; reject(err: Error): void }>();
  /**
   * Why the server will answer nothing more, once it closed the socket or
   * resynced it (a resynced socket hears nothing until a new hello, which
   * this one never sends). Each op waiting then, and each sent after, fails
   * at once with it, rather than as an op that got no answer.
   */
  private gone: string | null = null;
  private history: HistoryMessage | null;
  private readonly historyWaiters = new Set<() => void>();
  /** Each op still waiting for its answer as it went out, so a retry sends it again under its number. */
  private readonly unanswered = new Map<number, string>();
  private resend: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;

  /** The Concentration saves that still wait in the room, by their lines. */
  private readonly openChecks = new Set<string>();

  private constructor(ws: WebSocket, history: HistoryMessage | null) {
    this.ws = ws;
    this.history = history;
    ws.on("message", (data) => {
      const msg = JSON.parse(Buffer.isBuffer(data) ? data.toString("utf8") : String(data)) as {
        t?: string;
        acks?: number[];
        rejects?: { n: number; code: string; message: string }[];
        n?: number;
        code?: string;
        reason?: string;
        changes?: { key: string; value: unknown }[];
      };
      for (const c of msg.changes ?? []) if (c.key.startsWith("log:")) this.noteCheck(c.key.slice(4), c.value as LogEntry | null);
      if (msg.t === "history") {
        this.history = msg as HistoryMessage;
        for (const wake of [...this.historyWaiters]) wake();
      } else if (msg.t === "ev") {
        if (msg.acks?.length) this.retries = 0;
        for (const n of msg.acks ?? []) this.waiting.get(n)?.resolve();
        for (const r of msg.rejects ?? []) {
          const w = this.waiting.get(r.n);
          w?.reject(new Error(`op ${r.n} (${w.t}) refused: ${r.code}: ${r.message}`));
        }
      } else if (msg.t === "retry" && msg.n !== undefined) {
        this.retryFrom(msg.n);
      } else if (msg.t === "resync") {
        this.end(`the server resynced the op socket (${msg.reason ?? "no reason"})`);
      }
    });
    ws.on("close", (code, reason) => this.end(`the op socket closed with ${code}${reason.length ? ` (${reason.toString()})` : ""}`));
  }

  /**
   * A busy or gap answer asks for the op again: every op still unanswered
   * goes again under its number, in number order, as the app sends them
   * (client/state/store.ts retryOps). The server can answer a later op
   * busy before an earlier one, and the answers to the rest of the burst
   * ride on the resend already waiting. Each resend in a row waits longer,
   * and never less than the room needs to take every op it holds, or as many
   * as it takes at once: a quicker one is answered busy again, and ten
   * seconds of those close the socket.
   * A run's setup sends faster than one socket's op rate whenever the room
   * answers quickly, so it meets busy as a member's device can.
   */
  private retryFrom(n: number): void {
    if (!this.unanswered.has(n) || this.resend) return;
    const longer = Math.min(2_000, 200 * 2 ** this.retries++);
    this.resend = setTimeout(() => {
      this.resend = null;
      if (this.gone) return;
      for (const [, text] of [...this.unanswered].sort((a, b) => a[0] - b[0])) this.ws.send(text);
    }, Math.max(longer, (Math.min(this.unanswered.size, OP_RATE.burst) / OP_RATE.perSec) * 1_000));
  }

  private end(why: string): void {
    this.gone ??= why;
    if (this.resend) clearTimeout(this.resend);
    this.resend = null;
    for (const [n, w] of [...this.waiting]) w.reject(new Error(`op ${n} got no answer: ${this.gone}`));
    for (const wake of [...this.historyWaiters]) wake();
  }

  static async open(input: { origin: string; roomId: string; cookie: string }): Promise<OpSocket> {
    const ws = new WebSocket(`${input.origin.replace(/^http/, "ws")}/ws?room=${input.roomId}`, { headers: { Origin: input.origin, Cookie: input.cookie } });
    // The summary after the snapshot can arrive before the socket's own listener is on.
    let early: HistoryMessage | null = null;
    let log: LogEntry[] = [];
    const keep = (data: WebSocket.RawData) => {
      const msg = JSON.parse(Buffer.isBuffer(data) ? data.toString("utf8") : String(data)) as { t?: unknown };
      if (msg.t === "history") early = msg as HistoryMessage;
    };
    ws.on("message", keep);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("No snapshot within 10 s")), 10_000);
      ws.on("open", () => ws.send(JSON.stringify({ t: "hello", clientId: randomUUID(), resumeFrom: 1, opVersion: OP_VERSION })));
      ws.on("message", function first(data) {
        const text = Buffer.isBuffer(data) ? data.toString("utf8") : String(data);
        const msg = JSON.parse(text) as { t?: unknown; state?: { log?: LogEntry[] } };
        if (msg.t !== "snapshot") return;
        log = msg.state?.log ?? [];
        clearTimeout(timer);
        ws.off("message", first);
        resolve();
      });
      ws.on("error", reject);
    });
    const socket = new OpSocket(ws, early);
    for (const line of log) socket.noteCheck(line.id, line);
    ws.off("message", keep);
    return socket;
  }

  /**
   * Sends a stack Undo or Redo naming the head from the newest history summary that covers
   * this socket's ops, as a page captures it. An empty history sends an id no step has.
   */
  async step(t: "undo" | "redo", scope: "play" | "setup" = "play"): Promise<void> {
    const covered = this.next - 1;
    const summary = await new Promise<HistoryMessage>((resolve, reject) => {
      const check = () => {
        if (this.gone) {
          clearTimeout(timer);
          this.historyWaiters.delete(check);
          reject(new Error(this.gone));
          return;
        }
        if (!this.history || this.history.watermark < covered) return;
        clearTimeout(timer);
        this.historyWaiters.delete(check);
        resolve(this.history);
      };
      const timer = setTimeout(() => {
        this.historyWaiters.delete(check);
        reject(new Error(`no history summary covering op ${covered} within 10 s`));
      }, 10_000);
      this.historyWaiters.add(check);
      check();
    });
    const head = summary[scope]?.[t].head?.id ?? uuidv7();
    return this.send({ t, head, ...(scope === "setup" ? { scope } : {}) });
  }

  /** Sends one op and resolves once the server took it, or rejects with its refusal. */
  send(op: Record<string, unknown>): Promise<void> {
    const n = this.next++;
    if (this.gone) return Promise.reject(new Error(`op ${n} (${String(op.t)}) not sent: ${this.gone}`));
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`op ${n} (${String(op.t)}) got no answer within 10 s`)), 10_000);
      this.waiting.set(n, {
        t: String(op.t),
        resolve: () => {
          clearTimeout(timer);
          this.waiting.delete(n);
          this.unanswered.delete(n);
          resolve();
        },
        reject: (err) => {
          clearTimeout(timer);
          this.waiting.delete(n);
          this.unanswered.delete(n);
          reject(err);
        },
      });
      const text = JSON.stringify({ t: "op", n, op });
      this.unanswered.set(n, text);
      this.ws.send(text);
    });
  }

  /**
   * Ends the fight if one runs. The server decides, since it applies this
   * socket's ops in order: a page's socket can still lack an earlier start
   * or end this socket sent, so a test that asks its page's copy whether a
   * fight runs can skip an end it needs. Only the refusal that says there
   * is no fight is taken, so any other failure still stops the test.
   */
  endFight(): Promise<void> {
    return this.sendUnlessGone({ t: "encounter.end" }, "encounter");
  }

  /** Stops the room clock if one runs, decided by the server for the reason endFight gives. */
  stopClock(): Promise<void> {
    return this.sendUnlessGone({ t: "clock.stop" }, "the clock");
  }

  private noteCheck(id: string, line: LogEntry | null): void {
    if (line?.data?.type === "concentration" && !line.data.ended && !line.data.gone) this.openChecks.add(id);
    else this.openChecks.delete(id);
  }

  /**
   * Passes every Concentration save that still waits. Every page opened asks
   * those (client/features/encounter/logic.ts openChecks), so a step that
   * loads the room again would begin with the cards an earlier step left.
   */
  async passChecks(): Promise<void> {
    for (const check of [...this.openChecks]) {
      try {
        await this.send({ t: "actor.checkPass", check });
      } catch (err) {
        // A card tapped as the step before this one ended may still be on its way.
        if (!(err instanceof Error) || !/already (passed|ended)/.test(err.message)) throw err;
      }
    }
  }

  private async sendUnlessGone(op: Record<string, unknown>, what: string): Promise<void> {
    try {
      await this.send(op);
    } catch (err) {
      if (!(err instanceof Error) || !err.message.includes(`refused: gone: ${what} is not here`)) throw err;
    }
  }

  close(): void {
    this.end("the op socket closed locally");
    this.ws.close(1000);
  }
}

const namedIds = new Map<string, string>();
/** A version 7 id for a name a test spells out, the same each time the name is asked for. */
export function namedId(name: string): string {
  let id = namedIds.get(name);
  if (id === undefined) {
    id = uuidv7();
    namedIds.set(name, id);
  }
  return id;
}

// ---------------------------------------------------------------- the fake push service

/** A push the fake push service took, as the server sent it. */
export type FakePushed = { path: string; headers: Record<string, string>; body: Buffer; at: number };

/** A subscription the page made, whose private key lets the test read what was sent to it. */
export type FakeSubscription = { endpoint: string; privateJwk: webcrypto.JsonWebKey; auth: string };

const b64url = (text: string) => Buffer.from(text, "base64url");
const hmac = (key: Buffer, data: Buffer) => createHmac("sha256", key).update(data).digest();

/**
 * RFC 8291's aes128gcm decryption, written for the test alone so it never
 * shares a mistake with the server's encryption (docs/design/design-v1-turn-alerts.md
 * 4.4): the header's salt, record size and the server's ephemeral key, the
 * ECDH secret with the subscription's private key, the two HKDF steps, then
 * AES-128-GCM, and the padding after the 0x02 delimiter taken off.
 */
export function decryptPush(body: Buffer, sub: FakeSubscription): { payload: string; recordSize: number; paddedTo: number } {
  const salt = body.subarray(0, 16);
  const recordSize = body.readUInt32BE(16);
  const idlen = body[20]!;
  const serverKey = body.subarray(21, 21 + idlen);
  const sealed = body.subarray(21 + idlen);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(b64url(sub.privateJwk.d!));
  const ownKey = ecdh.getPublicKey();
  const secret = ecdh.computeSecret(serverKey);
  const prkKey = hmac(b64url(sub.auth), secret);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), ownKey, serverKey, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  assert.equal(plain[end], 2, "the record ends with the last record's delimiter before its padding");
  return { payload: plain.subarray(0, end).toString("utf8"), recordSize, paddedTo: plain.length };
}

/**
 * The fake push service the server reaches through TURN_ALERTS_FAKE_PUSH: an
 * HTTP server on loopback that takes each push at the endpoint's own path,
 * checks its headers and its VAPID token, a JWT signed with ES256 that it
 * verifies with WebCrypto against the key the header names, and answers
 * `status`. Each push it could not accept adds a problem, which a test
 * expects none of.
 */
export class FakePush {
  readonly origin: string;
  readonly pushes: FakePushed[] = [];
  readonly problems: string[] = [];
  /** What the next pushes are answered. */
  status = 201;
  /** The server's public origin, which every token's `sub` names. */
  sub: string | null = null;
  private readonly subscriptions = new Map<string, FakeSubscription>();
  private readonly server: HttpServer;

  private constructor(server: HttpServer, origin: string) {
    this.server = server;
    this.origin = origin;
  }

  static async start(port: number): Promise<FakePush> {
    const server = createServer();
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => resolve());
    });
    const fake = new FakePush(server, `http://127.0.0.1:${port}`);
    server.on("request", (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(req.headers)) headers[k] = String(v);
        const push: FakePushed = { path: req.url ?? "", headers, body: Buffer.concat(chunks), at: Date.now() };
        void fake.check(req.method ?? "", push).then(() => {
          fake.pushes.push(push);
          res.writeHead(fake.status).end();
        });
      });
    });
    return fake;
  }

  /** A subscription the page made, so pushes to its endpoint can be read. */
  expect(sub: FakeSubscription): void {
    this.subscriptions.set(new URL(sub.endpoint).pathname, sub);
  }

  /** The pushes sent to one endpoint. */
  to(endpoint: string): FakePushed[] {
    const path = new URL(endpoint).pathname;
    return this.pushes.filter((p) => p.path === path);
  }

  /** What a push to a subscription the page made said. */
  read(push: FakePushed): ReturnType<typeof decryptPush> {
    const sub = this.subscriptions.get(push.path);
    assert.ok(sub, `no subscription for ${push.path}`);
    return decryptPush(push.body, sub);
  }

  private async check(method: string, push: FakePushed): Promise<void> {
    const problem = (text: string) => this.problems.push(`${push.path}: ${text}`);
    if (method !== "POST") problem(`method ${method}`);
    const h = push.headers;
    if (h["content-encoding"] !== "aes128gcm") problem(`content-encoding ${h["content-encoding"]}`);
    if (h.ttl !== "600") problem(`ttl ${h.ttl}`);
    if (h.urgency !== "high") problem(`urgency ${h.urgency}`);
    if (!/^[A-Za-z0-9_-]{22}$/.test(h.topic ?? "")) problem(`topic ${h.topic}`);
    const auth = /^vapid t=([^,\s]+), k=([A-Za-z0-9_-]+)$/.exec(h.authorization ?? "");
    if (!auth) return void problem(`authorization ${h.authorization}`);
    const [header, claims, signature] = auth[1]!.split(".");
    if (!header || !claims || !signature) return void problem("a token without three parts");
    if (b64url(header).toString("utf8") !== '{"typ":"JWT","alg":"ES256"}') problem(`token header ${b64url(header).toString("utf8")}`);
    const c = JSON.parse(b64url(claims).toString("utf8")) as { aud?: string; exp?: number; sub?: string };
    const sub = this.subscriptions.get(push.path);
    if (sub && c.aud !== new URL(sub.endpoint).origin) problem(`aud ${c.aud}`);
    const now = Date.now() / 1000;
    if (typeof c.exp !== "number" || c.exp <= now || c.exp > now + 24 * 3600) problem(`exp ${c.exp}`);
    if (this.sub !== null && c.sub !== this.sub) problem(`sub ${c.sub}`);
    const sig = b64url(signature);
    if (sig.length !== 64) problem(`a ${sig.length}-byte signature`);
    const key = await webcrypto.subtle.importKey("raw", b64url(auth[2]!), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sig, Buffer.from(`${header}.${claims}`));
    if (!ok) problem("a token whose signature does not verify");
  }

  close(): Promise<void> {
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}
