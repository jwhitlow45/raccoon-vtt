/**
 * The DM guide's picture of turn alerts (docs/dm-guide.md, "Turn alerts"),
 * taken from the real server on the production build so it always shows the
 * app as it is:
 *
 * - turn-alerts.webp: a player's This device on a phone held upright, with the
 *   Turn alerts section open and its switch, Alert me on my turn, turned on.
 *
 * The server runs with TURN_ALERTS=1 and sends to the e2e fake push service
 * (e2e/harness.ts FakePush), so nothing leaves the machine. The phone's
 * browser has no push service in a headless run, so the page's push manager is
 * stubbed with real P-256 keys, as e2e/turnalerts.e2e.ts does.
 *
 * It needs `pnpm build` first and a Postgres in DATABASE_URL. It makes a room,
 * writes the picture at 390 x 844, as the guide's other phone pictures are,
 * and deletes the room:
 *
 *   DATABASE_URL=postgres://... GUIDE_PORT=3199 node scripts/guide-turn-alerts.ts
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import type { webcrypto } from "node:crypto";
import path from "node:path";
import { chromium, type Page } from "playwright-core";
import sharp from "sharp";
import { FakePush, ROOT, SocketWatch, startServer, waitFor } from "../e2e/harness.ts";

const PORT = Number(process.env.GUIDE_PORT ?? 3199);
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const OUT = path.join(ROOT, "docs", "dm-guide");
const PHONE = { width: 390, height: 844 };

/** The page's push manager, answering with an endpoint the server's list takes and keys made here. */
function stubPush(): void {
  const b64 = (buf: ArrayBuffer | Uint8Array) =>
    btoa(String.fromCharCode(...new Uint8Array(buf instanceof Uint8Array ? buf : new Uint8Array(buf))))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  const pm = (globalThis as unknown as { PushManager?: { prototype: Record<string, unknown> } }).PushManager;
  if (!pm) return;
  let made: { endpoint: string; key: string; p256dh: string; auth: string } | null = null;
  const wrap = (rec: NonNullable<typeof made>) => ({
    endpoint: rec.endpoint,
    expirationTime: null,
    options: { userVisibleOnly: true, applicationServerKey: bytes(rec.key).buffer },
    getKey: (name: string) => bytes(name === "p256dh" ? rec.p256dh : rec.auth).buffer,
    toJSON: () => ({ endpoint: rec.endpoint, expirationTime: null, keys: { p256dh: rec.p256dh, auth: rec.auth } }),
    unsubscribe: async () => {
      made = null;
      return true;
    },
  });
  pm.prototype.getSubscription = async () => (made ? wrap(made) : null);
  pm.prototype.subscribe = async (options: { applicationServerKey: ArrayBuffer | Uint8Array }) => {
    const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as webcrypto.CryptoKeyPair;
    made = {
      endpoint: `https://fcm.googleapis.com/fcm/send/guide-${crypto.randomUUID()}`,
      key: b64(options.applicationServerKey),
      p256dh: b64(await crypto.subtle.exportKey("raw", pair.publicKey)),
      auth: b64(crypto.getRandomValues(new Uint8Array(16))),
    };
    return wrap(made);
  };
}

/** The page as the guide shows it, at the quality its other pictures use. */
async function picture(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(800);
  const png = await page.screenshot();
  const info = await sharp(png).webp({ quality: 78, effort: 6 }).toFile(path.join(OUT, `${name}.webp`));
  console.log(`${name}.webp ${info.width} x ${info.height}, ${Math.round(info.size / 1024)} KB`);
}

const work = mkdtempSync(path.join(tmpdir(), "raccoon-guide-turn-alerts-"));
const push = await FakePush.start(PORT + 1);
const server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL, turnAlerts: { fakePush: push.origin } });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const roomName = "Guide examples";
let roomId = "";
const dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const patContext = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
try {
  const origin = server.origin;
  await patContext.addInitScript(stubPush);
  await patContext.grantPermissions(["notifications"], { origin });
  const dm = await dmContext.newPage();
  const dmSocket = new SocketWatch("dm");
  await dmSocket.attach(dmContext, dm);
  await dm.goto(`${origin}/`);
  await dm.getByLabel("Room name").fill(roomName);
  await dm.getByLabel("Your name").fill("Dana the DM");
  const password = await dm.getByLabel("Player password").inputValue();
  await dm.getByRole("button", { name: "Create room" }).click();
  await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
  const link = (await dm.locator("code").first().textContent()) ?? "";
  roomId = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link)![1]!.replace("-", "");
  await dm.getByLabel("I saved my DM link").check();
  await dm.getByRole("button", { name: "Continue to the room" }).click();
  await waitFor("the DM's snapshot", () => dmSocket.state);

  const headers = { Origin: origin, "content-type": "application/json" };
  const joined = await patContext.request.post(`${origin}/api/rooms/${roomId}/join`, { headers, data: { password } });
  const { ticket } = (await joined.json()) as { ticket: string };
  await patContext.request.post(`${origin}/api/rooms/${roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });

  const pat = await patContext.newPage();
  const patSocket = new SocketWatch("pat");
  await patSocket.attach(patContext, pat);
  await pat.goto(`${origin}/r/${roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("Pat's snapshot", () => patSocket.state);

  await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
  await pat.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).tap();
  const menu = pat.locator('dialog[data-rvtt-sheet][aria-label="Menu"]');
  await menu.getByRole("button", { name: /^This device/ }).tap();
  const fold = menu.locator("[data-group-fold]").filter({ hasText: "Turn alerts" });
  await fold.waitFor();
  if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.tap();
  await menu.locator('[data-turn-alerts-storage="ready"]').waitFor({ state: "attached" });
  const turnSwitch = menu.getByRole("switch", { name: "Alert me on my turn" });
  await turnSwitch.tap();
  await waitFor("the switch on", async () => ((await turnSwitch.getAttribute("aria-checked")) === "true" ? true : null), 20_000);
  await menu.locator("[data-turn-alerts-line]").filter({ hasText: "On for every room you play in on this device." }).waitFor();
  // Only the sheet's own scroller moves, so the sheet's header stays whole above the section.
  await fold.evaluate((el) => {
    type Box = { scrollTop: number; scrollHeight: number; clientHeight: number; parentElement: Box | null; getBoundingClientRect(): { top: number }; ownerDocument: { defaultView: { getComputedStyle(e: unknown): { overflowY: string } } } };
    const start = el as unknown as Box;
    let scroller: Box | null = start.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(start.ownerDocument.defaultView.getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
    if (scroller) scroller.scrollTop += start.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24;
  });
  await picture(pat, "turn-alerts");
} finally {
  if (roomId) await dmContext.request.delete(`${server.origin}/api/rooms/${roomId}`, { headers: { Origin: server.origin }, data: { name: roomName } }).catch(() => undefined);
  await browser.close();
  await server.stop();
  await push.close();
  rmSync(work, { recursive: true, force: true });
}
