import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { webcrypto } from "node:crypto";
import pg from "pg";
import { uuidv7 } from "#shared/ids.ts";
import { ConsoleWatch, decryptPush, FakePush, OpSocket, openSideTab, Shots, sideTabName, SocketWatch, startServer, waitFor, type FakeSubscription, type Server } from "./harness.ts";
import { pressSettled } from "./helpers/pressAgain.ts";

/**
 * Turn alerts on a locked or backgrounded phone (docs/design/design-v1-turn-alerts.md):
 * the server with TURN_ALERTS=1 sending to the fake push service
 * (e2e/harness.ts FakePush), a DM, and Pat in Chrome with Bree in the
 * fight. Pat's browser has a real worker at /sw.js, and its
 * `pushManager.subscribe` is stubbed to an endpoint on a listed host with
 * keys made in the page, which the fake push service decrypts with. The
 * switch with the permission refused and granted, the row it stores, the
 * DM's Next with Pat's page visible (no push) and hidden (one push), a push
 * dispatched in the worker shown and closed as the page shows, Leave room,
 * Leave room offline, the worker finding a room page Home opened in place, a missing chunk with
 * the worker installed, and the server's switch off.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus forty-seven, and the fake
 * push service on plus forty-eight, one file after another as the others.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 47;
const PUSH_PORT = PORT + 1;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-turnalerts-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESKTOP = { width: 1440, height: 900 };
/** The words a step reads, from section 1. */
const ON_LINE = "On for every room you play in on this device. On a computer, alerts come while the browser is running.";
const BLOCKED = "Notifications are blocked for RaccoonVTT on this device. Allow them in the browser's settings for this site, or on an iPhone in Settings, Notifications, RaccoonVTT. Then turn this on.";
/** Home's notice while a Leave is not done (client/features/turnAlerts/words.ts). */
const LEAVE_PENDING = "Turn alerts for that room haven't stopped yet. RaccoonVTT keeps trying while it's open and stops them as soon as it can.";
/** Long enough past the server's 5 s grace for a push that was going to go. */
const PAST_GRACE_MS = 9_000;

let server: Server;
let push: FakePush;
let db: pg.Client;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dm: Page;
let pat: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const dmConsole = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");

const run = {
  roomId: "",
  roomName: `E2E turn alerts ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  patId: "",
  sceneId: uuidv7(),
  bree: uuidv7(),
  breeToken: uuidv7(),
  goblin: uuidv7(),
  orc: uuidv7(),
  entries: { goblin: uuidv7(), bree: uuidv7(), orc: uuidv7() },
  /** The subscription Pat's page made, once the switch is on. */
  sub: null as FakeSubscription | null,
};

/** The page's globals this file reads, typed by hand, since the e2e files compile without the DOM library. */
type PageNotification = { title: string; body: string; tag: string; data: unknown };
type PageRegistration = { scope: string; active: { scriptURL: string } | null; getNotifications(options: { tag: string }): Promise<PageNotification[]> };
type PageWin = {
  navigator: { serviceWorker: { controller: unknown; getRegistration(scope: string): Promise<PageRegistration | undefined> } };
  document: { dispatchEvent(event: unknown): void };
  Document: { prototype: object };
  Event: new (type: string) => unknown;
  __e2eHidden?: boolean;
};

const actor = (hp: number) => ({ hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" });

/*
 * Pat's browser's push service, stubbed in the page (design 9): an
 * endpoint on fcm.googleapis.com, which the server's list takes, and real
 * P-256 keys made in the page, kept in storage so the next page load's
 * room open finds the same subscription. The private key is kept for the
 * test, which hands it to the fake push service. The worker itself is the
 * real public/sw.js. A page made hidden by the test reads as hidden, since
 * a headless page is always visible.
 */
function stubPush(): void {
  const KEY = "e2e.pushSub";
  type Rec = { endpoint: string; key: string; p256dh: string; auth: string; privateJwk: webcrypto.JsonWebKey };
  const read = (): Rec | null => {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? "null") as Rec | null;
    } catch {
      return null;
    }
  };
  const b64 = (buf: ArrayBuffer | Uint8Array) =>
    btoa(String.fromCharCode(...new Uint8Array(buf instanceof Uint8Array ? buf : new Uint8Array(buf))))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  const wrap = (rec: Rec) => ({
    endpoint: rec.endpoint,
    expirationTime: null,
    options: { userVisibleOnly: true, applicationServerKey: bytes(rec.key).buffer },
    getKey: (name: string) => bytes(name === "p256dh" ? rec.p256dh : rec.auth).buffer,
    toJSON: () => ({ endpoint: rec.endpoint, expirationTime: null, keys: { p256dh: rec.p256dh, auth: rec.auth } }),
    unsubscribe: async () => {
      if (read()?.endpoint === rec.endpoint) localStorage.removeItem(KEY);
      return true;
    },
  });
  const pm = (globalThis as unknown as { PushManager?: { prototype: Record<string, unknown> } }).PushManager;
  if (pm) {
    pm.prototype.getSubscription = async function () {
      const rec = read();
      return rec ? wrap(rec) : null;
    };
    pm.prototype.subscribe = async function (options: { applicationServerKey: ArrayBuffer | Uint8Array }) {
      const now = read();
      const key = b64(options.applicationServerKey);
      if (now) {
        if (now.key !== key) throw new DOMException("A subscription with another key exists", "InvalidStateError");
        return wrap(now);
      }
      const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as webcrypto.CryptoKeyPair;
      const rec: Rec = {
        endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${crypto.randomUUID()}`,
        key,
        p256dh: b64(await crypto.subtle.exportKey("raw", pair.publicKey)),
        auth: b64(crypto.getRandomValues(new Uint8Array(16))),
        privateJwk: await crypto.subtle.exportKey("jwk", pair.privateKey),
      };
      localStorage.setItem(KEY, JSON.stringify(rec));
      return wrap(rec);
    };
  }
  const win = globalThis as unknown as PageWin;
  Object.defineProperty(win.Document.prototype, "visibilityState", { configurable: true, get: () => (win.__e2eHidden ? "hidden" : "visible") });
  Object.defineProperty(win.Document.prototype, "hidden", { configurable: true, get: () => win.__e2eHidden === true });
}

/** Pat's page shown or hidden, as a phone's screen locking would, with the event the page listens for. */
async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((h) => {
    const win = globalThis as unknown as PageWin;
    win.__e2eHidden = h;
    win.document.dispatchEvent(new win.Event("visibilitychange"));
  }, hidden);
}

async function rows(): Promise<{ endpoint: string; session_id: string }[]> {
  const res = await db.query<{ endpoint: string; session_id: string }>("select endpoint, session_id::text from turn_alert_subscriptions where room_id = $1", [run.roomId]);
  return res.rows;
}

async function openDevice(page: Page): Promise<Locator> {
  await openSideTab(page, "Menu");
  const menu = page.getByRole("tabpanel", { name: sideTabName("Menu") });
  const back = page.getByRole("button", { name: /^Back to Menu/ });
  if (await back.isVisible()) await back.click();
  await menu.getByRole("button", { name: /^This device/ }).click();
  await menu.getByRole("switch", { name: "Turn sound" }).waitFor();
  return menu;
}

const turnSwitch = (menu: Locator) => menu.getByRole("switch", { name: "Alert me on my turn" });

/** The switch once the page's store is open. While it opens the switch is enabled but takes no tap, so Playwright's wait for enabled is not enough. */
async function readySwitch(menu: Locator): Promise<Locator> {
  await menu.locator('[data-turn-alerts-storage="ready"]').waitFor({ state: "attached" });
  return turnSwitch(menu);
}

async function openRoom(page: Page, watch: SocketWatch): Promise<void> {
  await page.goto(`${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("the snapshot", () => watch.state);
}

/** Moves the turn on as the DM until `entryId` acts. */
async function turnTo(entryId: string): Promise<void> {
  for (let i = 0; i < 6 && dmSocket.state?.encounter?.activeEntryId !== entryId; i++) {
    const encounter = dmSocket.state!.encounter!;
    await ops.send({ t: "encounter.next", from: { entry: encounter.activeEntryId, round: encounter.round } });
    await waitFor("the turn moved", () => (dmSocket.state?.encounter?.activeEntryId !== encounter.activeEntryId || dmSocket.state?.encounter?.round !== encounter.round ? true : null));
  }
  assert.equal(dmSocket.state?.encounter?.activeEntryId, entryId);
}

const turnSeens = () => patSocket.sent.filter((f) => f.includes('"t":"turnSeen"'));

/** What the worker says of its permission, its icon, a notification of its own and those that stand, or that it said nothing in 5 s. */
async function shownByHand(): Promise<string> {
  const worker = patContext.serviceWorkers().find((w) => w.url() === `${server.origin}/sw.js`);
  if (!worker) return "no worker runs";
  const said = worker.evaluate(async () => {
    const g = globalThis as unknown as { Notification: { permission: string }; registration: { showNotification(title: string, options: { tag: string }): Promise<void>; getNotifications(): Promise<{ tag: string }[]> } };
    const timed = async (what: string, run: () => Promise<unknown>) => {
      const from = performance.now();
      const how = await run().then(() => "done", String);
      return `${what} ${how} in ${Math.round(performance.now() - from)} ms`;
    };
    const said = [`permission ${g.Notification.permission}`, await timed("icon", () => fetch("/icons/app-192.png")), await timed("shown", () => g.registration.showNotification("By hand", { tag: "by-hand" }))];
    return [...said, `standing [${(await g.registration.getNotifications()).map((n) => n.tag).join(", ")}]`].join(", ");
  });
  return Promise.race([said, new Promise<string>((resolve) => setTimeout(() => resolve("no answer from the worker in 5 s"), 5_000))]);
}

async function notifications(page: Page): Promise<{ title: string; body: string; tag: string; data: unknown }[]> {
  return page.evaluate(async (tag) => {
    const reg = await (globalThis as unknown as PageWin).navigator.serviceWorker.getRegistration("/");
    return ((await reg?.getNotifications({ tag })) ?? []).map((n) => ({ title: n.title, body: n.body, tag: n.tag, data: n.data }));
  }, `turn:${run.roomId}`);
}

describe("raccoon-vtt: turn alerts", { timeout: 600_000 }, () => {
  before(async () => {
    push = await FakePush.start(PUSH_PORT);
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL, turnAlerts: { fakePush: push.origin } });
    push.sub = server.origin;
    db = new pg.Client({ connectionString: DATABASE_URL });
    await db.connect();
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESKTOP });
    patContext = await browser.newContext({ viewport: DESKTOP });
    await patContext.addInitScript(stubPush);
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    dmConsole.attach(dm);
    patConsole.attach(pat);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, patConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
    if (run.roomId && dmContext) {
      try {
        const res = await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    await push?.close();
    await db?.end();
    rmSync(work, { recursive: true, force: true });
  });

  test("ta-0. the fake push service reads RFC 8291 Appendix A's message, so its own decryption is known to be right", () => {
    const body = Buffer.from(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
      "base64url",
    );
    const read = decryptPush(body, { endpoint: "https://push.example.net/x", privateJwk: { d: "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94" }, auth: "BTBZMqHH6r4Tts7J_aSIgg" });
    assert.deepEqual(read, { payload: "When I grow up, I want to be a watermelon", recordSize: 4096, paddedTo: 42 });
  });

  test("ta-1. a room with Bree, Pat's character, in a fight, and the server's push key in /api/config", async () => {
    const config = (await (await fetch(`${server.origin}/api/config`)).json()) as { turnAlerts?: { key: string } | null };
    assert.match(config.turnAlerts?.key ?? "", /^B[A-Za-z0-9_-]{86}$/, "a 65-byte uncompressed P-256 key, unpadded base64url");

    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, `DM link looks wrong: ${link}`);
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);

    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    run.patId = ((await done.json()) as { member: { id: string } }).member.id;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "scene.create", scene: { id: run.sceneId, name: "Crossroads", bounds: { w: 20, h: 14 }, fogEnabled: false } });
    await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
    await ops.send({ t: "character.create", character: { id: run.bree, name: "Bree", size: "medium", ownerIds: [run.patId], actor: actor(24) } });
    const token = (id: string, extra: Record<string, unknown>) => ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, visibility: "all", size: "medium", ...extra } });
    await token(run.breeToken, { kind: "pc", name: "Bree", x: 4, y: 4, disposition: "ally", actor: { ref: run.bree } });
    await token(run.goblin, { kind: "monster", name: "Goblin", x: 8, y: 4, disposition: "hostile", actor: { inline: actor(7) } });
    await token(run.orc, { kind: "monster", name: "Orc", x: 10, y: 6, disposition: "hostile", actor: { inline: actor(15) } });
    await ops.send({
      t: "encounter.start",
      entries: [
        { id: run.entries.goblin, tokenId: run.goblin, value: 20 },
        { id: run.entries.bree, tokenId: run.breeToken, value: 15 },
        { id: run.entries.orc, tokenId: run.orc, value: 10 },
      ],
    });
    await waitFor("the fight", () => dmSocket.state?.encounter);
    await turnTo(run.entries.goblin);

    patConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
    await openRoom(pat, patSocket);
    patConsole.allow = [];
  });

  test("ta-2. Pat's This device holds Alert me on my turn after Turn sound, off, with its help, and no worker until a tap", async () => {
    const menu = await openDevice(pat);
    // It comes once the server has said that it sends alerts, so the order is read after it.
    const sw = turnSwitch(menu);
    await sw.waitFor();
    type El = { getAttribute(n: string): string | null; ownerDocument: { getElementById(id: string): { textContent: string | null } | null } };
    const names = await menu.getByRole("switch").evaluateAll((all) => (all as unknown as El[]).map((el) => el.ownerDocument.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent ?? ""));
    assert.equal(names[names.indexOf("Turn sound") + 1], "Alert me on my turn", names.join(", "));
    assert.equal(await sw.getAttribute("aria-checked"), "false");
    await menu.getByText("When your turn comes and RaccoonVTT isn't on screen, this device shows \"Your turn\" and the room's name, even with the screen locked.", { exact: true }).waitFor();
    assert.equal(await menu.getByText("As the DM you get no alerts here.", { exact: false }).count(), 0, "a player's help");
    assert.equal(await pat.evaluate(async () => (await (globalThis as unknown as PageWin).navigator.serviceWorker.getRegistration("/")) === undefined), true, "no worker registered before a tap");
    await shots.take(pat, "ta-2-turn-alerts-off");
  });

  test("ta-3. with notifications refused, the tap shows the blocked words and stores nothing", async () => {
    const menu = await openDevice(pat);
    const sw = await readySwitch(menu);
    // A headless page with no grant answers its permission prompt with a refusal, as a person tapping Block would.
    await patContext.clearPermissions();
    await sw.click();
    await menu.locator("[data-turn-alerts-line]").filter({ hasText: BLOCKED }).waitFor();
    assert.equal(await sw.getAttribute("aria-checked"), "false");
    assert.deepEqual(await rows(), []);
    await shots.take(pat, "ta-3-turn-alerts-blocked");
  });

  test("ta-4. with notifications allowed, the tap turns alerts on: the worker at /sw.js, the line, and one row for Pat's endpoint", async () => {
    await patContext.grantPermissions(["notifications"], { origin: server.origin });
    // A refusal the page read before the grant is read again as the page shows.
    await setHidden(pat, true);
    await setHidden(pat, false);
    const menu = await openDevice(pat);
    const sw = await readySwitch(menu);
    await sw.click();
    await waitFor("the switch on", async () => ((await sw.getAttribute("aria-checked")) === "true" ? true : null), 20_000);
    await menu.locator("[data-turn-alerts-line]").filter({ hasText: ON_LINE }).waitFor();
    const reg = await pat.evaluate(async () => {
      const workers = (globalThis as unknown as PageWin).navigator.serviceWorker;
      const r = await workers.getRegistration("/");
      return r ? { scope: r.scope, script: r.active?.scriptURL ?? null, controlled: workers.controller !== null } : null;
    });
    assert.deepEqual(reg, { scope: `${server.origin}/`, script: `${server.origin}/sw.js`, controlled: false });
    const rec = await pat.evaluate(() => JSON.parse(localStorage.getItem("e2e.pushSub") ?? "null") as { endpoint: string; auth: string; privateJwk: webcrypto.JsonWebKey } | null);
    assert.ok(rec, "the page subscribed");
    run.sub = { endpoint: rec.endpoint, privateJwk: rec.privateJwk, auth: rec.auth };
    push.expect(run.sub);
    const stored = await rows();
    assert.equal(stored.length, 1);
    assert.equal(stored[0]!.endpoint, rec.endpoint);
    await shots.take(pat, "ta-4-turn-alerts-on");
  });

  test("ta-5. the DM's Next to Bree with Pat's page visible: the page sends turnSeen and no device of Pat's gets a push", async () => {
    const before = turnSeens().length;
    await turnTo(run.entries.bree);
    await waitFor("Pat's turnSeen", () => (turnSeens().length > before ? true : null));
    assert.match(turnSeens().at(-1)!, new RegExp(`"entry":"${run.entries.bree}"`));
    await new Promise((resolve) => setTimeout(resolve, PAST_GRACE_MS));
    assert.deepEqual(push.to(run.sub!.endpoint), [], "a visible page mutes the alert");
  });

  /*
   * A headless page always shows, and Page.setWebLifecycleState does not freeze one that shows (it went on sending
   * turnSeen), so Pat's page reads as hidden through the visibility the page itself reads, as a locked phone's would.
   */
  test("ta-6. Pat's page hidden, the turn comes round to Bree again: one push after the grace, encrypted to Pat's keys, holding only the room", async () => {
    await turnTo(run.entries.orc);
    await setHidden(pat, true);
    try {
      const before = turnSeens().length;
      const sentAt = Date.now();
      await turnTo(run.entries.bree);
      await waitFor("the push", () => (push.to(run.sub!.endpoint).length > 0 ? true : null), 20_000);
      assert.equal(turnSeens().length, before, "a hidden page names no turn");
      const [first] = push.to(run.sub!.endpoint);
      assert.ok(first!.at - sentAt >= 4_500, `the push waited the grace (${first!.at - sentAt} ms)`);
      const read = decryptPush(first!.body, run.sub!);
      assert.deepEqual(JSON.parse(read.payload), { v: 1, k: "turn", room: run.roomId, name: run.roomName });
      assert.equal(read.paddedTo, 512, "padded to 512 bytes, so the name's length does not show");
      assert.equal(read.recordSize, 4096);
      assert.equal(first!.body.length, 16 + 4 + 1 + 65 + 512 + 16);
      assert.deepEqual(push.problems, []);
      await new Promise((resolve) => setTimeout(resolve, PAST_GRACE_MS - 4_000));
      assert.equal(push.to(run.sub!.endpoint).length, 1, "one push for the turn");
    } finally {
      await setHidden(pat, false);
    }
  });

  test("ta-7. a push dispatched in the worker shows Your turn with the room's name while the page is hidden, and closes when it shows or arrives while it shows", async () => {
    const cdp = await patContext.newCDPSession(pat);
    const regs: { registrationId: string; scopeURL: string; isDeleted: boolean }[] = [];
    cdp.on("ServiceWorker.workerRegistrationUpdated", (e: { registrations: typeof regs }) => regs.push(...e.registrations));
    const states: string[] = [];
    cdp.on("ServiceWorker.workerVersionUpdated", (e: { versions: { runningStatus: string; status: string }[] }) => states.push(...e.versions.map((v) => `${v.status} ${v.runningStatus}`)));
    cdp.on("ServiceWorker.workerErrorReported", (e: { errorMessage: { errorMessage: string } }) => states.push(e.errorMessage.errorMessage));
    await cdp.send("ServiceWorker.enable");
    const reg = await waitFor("the worker's registration", () => regs.find((r) => r.scopeURL === `${server.origin}/` && !r.isDeleted));
    const deliver = () => cdp.send("ServiceWorker.deliverPushMessage", { origin: server.origin, registrationId: reg.registrationId, data: JSON.stringify({ v: 1, k: "turn", room: run.roomId, name: run.roomName }) });
    try {
      await setHidden(pat, true);
      await deliver();
      // Red now and then on CI's machines alone, with nothing said of how far the push came, so its message says that.
      const shown = await waitFor("the notification", async () => ((await notifications(pat)).length > 0 ? notifications(pat) : null)).catch(async (e: Error) => {
        throw new Error(`${e.message}. Pushed to ${reg.registrationId} of ${regs.map((r) => `${r.registrationId}${r.isDeleted ? " (deleted)" : ""}`).join(", ")}. The worker: ${states.join(", ")}. One shown by hand: ${await shownByHand()}`);
      });
      assert.deepEqual(shown, [{ title: "Your turn", body: run.roomName, tag: `turn:${run.roomId}`, data: { room: run.roomId } }]);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      assert.equal((await notifications(pat)).length, 1, "a hidden page leaves it");
      await setHidden(pat, false);
      await waitFor("the notification closed as the page shows", async () => ((await notifications(pat)).length === 0 ? true : null));
      // While the page shows, the worker's word closes a new one at once.
      await deliver();
      await waitFor("the notification closed on the worker's word", async () => ((await notifications(pat)).length === 0 ? true : null));
    } finally {
      await cdp.send("ServiceWorker.disable").catch(() => undefined);
      await cdp.detach();
    }
  });

  test("ta-8. Leave room and Home's Forget each drop Pat's row, and opening the room again with alerts on adds it back", async () => {
    await openSideTab(pat, "Menu");
    const menu = pat.getByRole("tabpanel", { name: sideTabName("Menu") });
    const back = pat.getByRole("button", { name: /^Back to Menu/ });
    if (await back.isVisible()) await back.click();
    await menu.getByRole("button", { name: /^Leave room/ }).click();
    await pat.waitForURL(`${server.origin}/`);
    await waitFor("the row gone after Leave room", async () => ((await rows()).length === 0 ? true : null));
    await openRoom(pat, patSocket);
    await waitFor("the row back", async () => ((await rows()).length === 1 ? true : null));
    assert.equal((await rows())[0]!.endpoint, run.sub!.endpoint, "the same subscription");

    await pat.goto(`${server.origin}/`);
    await pat.getByRole("button", { name: `Forget ${run.roomName}…`, exact: true }).click();
    const asks = pat.getByRole("dialog", { name: `Forget ${run.roomName}?` });
    await asks.waitFor();
    await pressSettled();
    await asks.getByRole("button", { name: "Forget room", exact: true }).click();
    await waitFor("the row gone after Forget", async () => ((await rows()).length === 0 ? true : null));
    await openRoom(pat, patSocket);
    await waitFor("the row back again", async () => ((await rows()).length === 1 ? true : null));
  });

  test("ta-8a. Leave room offline: Home says alerts for the room haven't stopped, and back online its DELETE lands with Pat still on Home, and the notice goes (LP67-LEAVE-1)", async () => {
    await waitFor("the row", async () => ((await rows()).length === 1 ? true : null));
    await openSideTab(pat, "Menu");
    const menu = pat.getByRole("tabpanel", { name: sideTabName("Menu") });
    const back = pat.getByRole("button", { name: /^Back to Menu/ });
    if (await back.isVisible()) await back.click();
    // The room's socket and the DELETE fail while offline, as they would on a phone that lost its signal.
    patConsole.expectSocketFailures = true;
    const notice = pat.getByRole("status").filter({ hasText: LEAVE_PENDING });
    try {
      await patContext.setOffline(true);
      await menu.getByRole("button", { name: /^Leave room/ }).click();
      await pat.waitForURL(`${server.origin}/`);
      await notice.waitFor();
      await shots.take(pat, "ta-8a-leave-offline");
      assert.equal((await rows()).length, 1, "the row stays while the DELETE cannot go");
    } finally {
      await patContext.setOffline(false);
    }
    await waitFor("the row gone, Pat still on Home", async () => ((await rows()).length === 0 ? true : null));
    assert.equal(new URL(pat.url()).pathname, "/");
    await notice.waitFor({ state: "detached" });
    patConsole.expectSocketFailures = false;
  });

  test("ta-8b. the room opened from Home's list, a move in place: the real worker finds that window by asking it, though the window loaded at Home (LP65-CLICK-1)", async () => {
    await pat.goto(`${server.origin}/`);
    const name = run.roomName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    await pat.getByRole("button", { name: new RegExp(`^${name}`) }).click();
    await pat.getByRole("status", { name: "Connected" }).first().waitFor();
    await waitFor("the snapshot", () => patSocket.state);
    assert.equal(await pat.evaluate(() => new URL((globalThis as unknown as { performance: { getEntriesByType(t: string): { name: string }[] } }).performance.getEntriesByType("navigation")[0]!.name).pathname), "/", "the page loaded at Home and moved in place");
    const cdp = await patContext.newCDPSession(pat);
    try {
      await cdp.send("ServiceWorker.enable");
      await cdp.send("ServiceWorker.startWorker", { scopeURL: `${server.origin}/` });
      const worker = await waitFor("the worker running", () => patContext.serviceWorkers().find((w) => w.url() === `${server.origin}/sw.js`) ?? null);
      const found = await worker.evaluate((room) => (globalThis as unknown as { roomWindows(room: string): Promise<unknown[]> }).roomWindows(room).then((windows) => windows.length), run.roomId);
      assert.equal(found, 1, "the room's window, which a tap focuses rather than opening a second");
    } finally {
      await cdp.send("ServiceWorker.disable").catch(() => undefined);
      await cdp.detach();
    }
  });

  test("ta-9. a chunk missing after a deploy, with the worker installed, still shows the update's words and reload: no request passes through the worker", async () => {
    const page = await patContext.newPage();
    const watch = new ConsoleWatch("pat second page");
    watch.attach(page);
    try {
      let missing = 0;
      await page.route(/\/assets\/LogPanel-[^/]*\.js$/, (route) => {
        missing++;
        return route.fulfill({ status: 404, body: "" });
      });
      watch.allow = [/status of 404 .*\/assets\/LogPanel-/];
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      assert.equal(await page.evaluate(() => (globalThis as unknown as PageWin).navigator.serviceWorker.controller !== null), true, "a page loaded under the worker's scope has it as its controller");
      await openSideTab(page, "Chat");
      await page.getByText("RaccoonVTT was updated. Reload to continue.", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Reload", exact: true }).first().waitFor();
      assert.ok(missing > 0, "the chunk's request reached the network, where the test answered it, with nothing in between");
      await shots.take(page, "ta-9-missing-chunk-with-worker");
    } finally {
      await page.close();
    }
  });

  test("ta-9b. with IndexedDB refused in a page, the switch reads on over the subscription made before, a tap turns it off with no request, and focus stays on the switch, which then takes no tap (TA-B-OPUS-18, 19)", async () => {
    const page = await patContext.newPage();
    const watch = new ConsoleWatch("pat page with no IndexedDB");
    watch.attach(page);
    try {
      // Every open errors in this page, as in a browser that keeps no site data, so the store is blocked.
      await page.addInitScript(() => {
        const idb = (globalThis as unknown as { indexedDB: { open: (...args: unknown[]) => unknown } }).indexedDB;
        idb.open = () => {
          const req: { onerror?: () => void } = {};
          setTimeout(() => req.onerror?.(), 0);
          return req;
        };
      });
      const requests: string[] = [];
      page.on("request", (req) => {
        if (req.url().includes("/turn-alerts")) requests.push(`${req.method()} ${req.url()}`);
      });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      const menu = await openDevice(page);
      await menu.locator('[data-turn-alerts-storage="blocked"]').waitFor({ state: "attached" });
      const sw = turnSwitch(menu);
      await waitFor("the switch on over the subscription the browser holds", async () => ((await sw.getAttribute("aria-checked")) === "true" ? true : null));
      await sw.focus();
      await page.keyboard.press("Space");
      await waitFor("the switch off", async () => ((await sw.getAttribute("aria-checked")) === "false" ? true : null));
      await waitFor("unsubscribed", async () => ((await page.evaluate(() => localStorage.getItem("e2e.pushSub"))) === null ? true : null));
      assert.equal(await sw.getAttribute("aria-disabled"), "true");
      assert.equal(await sw.evaluate((el) => el === (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement), true, "focus stays on the switch");
      await page.keyboard.press("Space");
      assert.equal(await sw.getAttribute("aria-checked"), "false", "an aria-disabled switch takes no tap");
      assert.deepEqual(requests, [], "the Off sends nothing: every row dies at its 410");
      await shots.take(page, "ta-9b-no-indexeddb-off");
      assert.deepEqual(watch.errors, []);
    } finally {
      await page.close();
    }
  });

  test("ta-10. the server's switch off: the group hides, the routes answer 404, and Pat's next page, Home here, drops the subscription and the worker (LP65-OFF-3)", async () => {
    // Both pages lose their sockets while the server restarts.
    dmConsole.expectSocketFailures = true;
    patConsole.expectSocketFailures = true;
    await server.stop();
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    const config = (await (await fetch(`${server.origin}/api/config`)).json()) as { turnAlerts?: unknown };
    assert.equal(config.turnAlerts, null);
    // Home, which runs no room open's sync, as a DM's page runs none.
    await pat.goto(`${server.origin}/`);
    await waitFor("the worker gone", async () => (await pat.evaluate(async () => (await (globalThis as unknown as PageWin).navigator.serviceWorker.getRegistration("/")) === undefined)) || null);
    assert.equal(await pat.evaluate(() => localStorage.getItem("e2e.pushSub")), null, "unsubscribed");
    await openRoom(pat, patSocket);
    const menu = await openDevice(pat);
    await menu.getByText("Sounds", { exact: true }).first().waitFor();
    assert.equal(await turnSwitch(menu).count(), 0, "no Turn alerts group");
    const headers = { Origin: server.origin, "content-type": "application/json" };
    const put = await patContext.request.put(`${server.origin}/api/rooms/${run.roomId}/turn-alerts`, { headers, data: { endpoint: run.sub!.endpoint, keys: { p256dh: "x", auth: "y" } } });
    assert.equal(put.status(), 404);
    assert.equal(((await put.json()) as { error?: string }).error, "turn_alerts_off");
    const del = await patContext.request.delete(`${server.origin}/api/rooms/${run.roomId}/turn-alerts`, { headers: { Origin: server.origin } });
    assert.equal(del.status(), 404);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    dmConsole.expectSocketFailures = false;
    patConsole.expectSocketFailures = false;
  });

  test("ta-11. no console errors", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
