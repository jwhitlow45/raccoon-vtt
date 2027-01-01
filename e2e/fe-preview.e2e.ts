import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type WebSocketRoute } from "playwright-core";
import sharp from "sharp";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState } from "#shared/model.ts";
import { applyChanges, type ProjectedState } from "#shared/project.ts";
import { contrast } from "../client/lib/accent.ts";
import { DEFAULT_SNAPSHOT_BUDGET } from "../server/rooms/budgets.ts";
import { ConsoleWatch, openPage, openSideTab, OpSocket, Shots, sideTabName, sleep, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { foldPart, openGroup } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";

/**
 * The DM's View as the party and View as the TV
 * (docs/design/design-v1-audience-previews.md), for a DM who checks the room
 * before anyone has joined:
 *
 * - V1: View as the party is a player's page on the players' scene, with
 *   the banner naming it, "The party" on the name chip and one line in the
 *   place of the log and of the recent rolls.
 * - V2: View as the TV holds what a real display is sent. Every control in
 *   its menu pressed asks the server nothing, and a real display signed in
 *   on the same browser still works.
 * - V3: a prepared character's torch lights both in the dark, and one
 *   out of the party shows in neither.
 * - V4: a blackout pauses both, and Exit still works.
 * - V5: Escape, Exit by keys, and focus back on what opened it: the DM
 *   panel, the DM menu and the search, at a desk, at 200% and on a phone,
 *   where Back leaves a preview before the sheet under it.
 * - V6: the TV's page draws at a TV's size whatever the DM's interface
 *   size, and every name on the DM's board is back at the DM's on Exit.
 * - V7: on a phone both fill the screen upright, and line up at every size.
 * - V8: with the party upstairs the TV shows that floor, and the party's
 *   view the start floor.
 * - V9: the TV's turn and date stand whole under the strip, also under a
 *   notch, and the party's Initiative says that players read HP changes.
 * - V10: This device, changed inside the party's view, changes this device
 *   and sends nothing.
 * - V11: a player's X-card over the TV's page answers to its own keys.
 * - V12: with Follow me on, no preview opened, moved or closed moves a player's map.
 * - V13: a save asked of a character a player plays is sent to neither.
 * - V14: the TV's turn and a handout have a TV's size and stand under the
 *   strip, and only the handout's Close closes it, in the preview alone.
 * - V15: on a phone Escape first answers a question open in the previewed
 *   page's sheet, with the focus outside it, and then leaves the preview.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 93. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 93;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-preview-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const WIDE = { width: 1440, height: 900 };
const TABLET = { width: 820, height: 1180 };
const PHONE = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
const SMALL = { width: 320, height: 568 };
const BOUNDS = { w: 20, h: 14 };
type Kind = "party" | "tv";

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let anaContext: BrowserContext;
let tvContext: BrowserContext;
let dm: Page;
let tv: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const tvSocket = new SocketWatch("display");
const anaSocket = new SocketWatch("ana");
const consoles = { dm: new ConsoleWatch("dm"), ana: new ConsoleWatch("ana"), tv: new ConsoleWatch("display"), here: new ConsoleWatch("display on the DM's browser") };

const run = {
  roomId: "",
  roomName: `E2E previews ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  crypt: "",
  mat: uuidv7(),
  upper: uuidv7(),
  thorn: uuidv7(),
  wren: uuidv7(),
  thornToken: uuidv7(),
  wrenToken: uuidv7(),
  lurker: uuidv7(),
};
const LURKER = "Lurker in the dark";

type Html = { getAttribute(n: string): string | null; textContent: string | null };
type Doc = { activeElement: Html | null; body: unknown };

/** The preview socket the DM's page asked for last, as its store follows it: what each audience was sent, and what the page sent back. */
class PreviewTap {
  url = "";
  state: RoomState | null = null;
  received: string[] = [];
  sent: string[] = [];
  /** Set, the next socket is closed before it reaches the server, once. */
  refuse = 0;

  async attach(page: Page): Promise<void> {
    await page.routeWebSocket(/[?&]preview=/, (ws: WebSocketRoute) => {
      if (this.refuse > 0) {
        this.refuse--;
        void ws.close();
        return;
      }
      this.url = ws.url();
      this.state = null;
      this.received = [];
      this.sent = [];
      const upstream = ws.connectToServer();
      ws.onMessage((m) => {
        this.sent.push(text(m));
        upstream.send(m);
      });
      upstream.onMessage((m) => {
        this.receive(text(m));
        ws.send(m);
      });
      ws.onClose((code, reason) => upstream.close({ code, reason }));
      upstream.onClose((code, reason) => ws.close({ code, reason }));
    });
  }

  private receive(frame: string): void {
    this.received.push(frame);
    const msg = JSON.parse(frame) as { t: string; state?: RoomState; changes?: unknown };
    if (msg.t === "snapshot") this.state = msg.state ?? null;
    else if (msg.t === "ev" && this.state) this.state = applyChanges(this.state as unknown as ProjectedState, msg.changes as never) as unknown as RoomState;
  }

  /** What it sent past its hello and its heartbeat. */
  get said(): string[] {
    return this.sent.filter((frame) => !["hello", "ping"].includes((JSON.parse(frame) as { t: string }).t));
  }
}
const text = (m: string | Buffer) => (typeof m === "string" ? m : m.toString("utf8"));
const tap = new PreviewTap();

const sightTiles = (state: RoomState | null) => Object.keys((state as unknown as { sight?: Record<string, unknown> } | null)?.sight ?? {}).length;

function actor(hp: number) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

const previewOf = (kind: Kind) => dm.locator(`dialog[aria-label="Viewing as the ${kind === "tv" ? "TV" : "party"}"]`);
const banner = (preview: Locator) => preview.getByRole("status").filter({ hasText: /^Viewing as / });
const exit = (preview: Locator) => banner(preview).getByRole("button", { name: "Exit", exact: true });
const tvMenu = (preview: Locator) => preview.getByRole("menu", { name: "Table display" });
const strip = (preview: Locator) => preview.locator("[data-preview-strip]");
const tvPage = (preview: Locator) => preview.locator("[data-preview-tv]");
const viewButton = (kind: Kind) => dm.locator(`[data-search="dm.preview.${kind}"]`);

/** Waits for focus on `want`, which moves once the change is drawn. */
async function focusIs(want: Locator, what: string): Promise<void> {
  await waitFor(what, async () => (await want.count()) === 1 && (await want.evaluate((el) => (el as unknown as { ownerDocument: Doc }).ownerDocument.activeElement === (el as unknown))) ? true : null, 5_000).catch(async () => {
    const at = await dm.evaluate(() => {
      const a = (globalThis as unknown as { document: Doc }).document.activeElement;
      return a?.getAttribute("aria-label") ?? a?.textContent?.trim().slice(0, 60) ?? "nothing";
    });
    assert.fail(`${what}: focus is on ${JSON.stringify(at)}`);
  });
}

/** When the DM's session asked for each snapshot: its op socket's one, a load of the room, a preview opened. */
const asked: number[] = [];

/** Waits until the session's last minute leaves room for one more snapshot and a spare, so no page or preview has its own held back (docs/design/design.md 10.4). */
async function paced(): Promise<void> {
  const { windowMs, sessionCount } = DEFAULT_SNAPSHOT_BUDGET;
  const most = sessionCount - 2;
  const recent = asked.filter((at) => at > Date.now() - windowMs);
  if (recent.length >= most) await sleep(recent[recent.length - most]! + windowMs - Date.now() + 250);
  asked.push(Date.now());
}

/** Opens the DM's room again at a size and an interface size. */
async function reopenAt(size: { width: number; height: number }, scale = 1): Promise<void> {
  await paced();
  await dm.setViewportSize(size);
  await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  await dm.locator(".konvajs-content").first().waitFor();
}

/** The DM panel's Preview group, open, as a tab beside the map or as a sheet. */
async function previewGroup(): Promise<Locator> {
  let panel: Locator;
  if (await dm.getByRole("tablist", { name: "Panels" }).isVisible()) {
    await openSideTab(dm, "DM");
    panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
  } else {
    panel = dm.locator('dialog[data-rvtt-sheet][aria-label="DM"]');
    if (!(await panel.isVisible())) {
      await dm.locator('button[title="Panels"]').click();
      await dm.getByRole("list", { name: "Panels" }).getByRole("button", { name: "DM", exact: true }).click();
      await panel.waitFor();
    }
  }
  await openGroup(panel, "Preview");
  return foldPart(panel, "Preview");
}

/** Waits until a preview's snapshot is in and its page stands in the place of its wait. */
async function shown(kind: Kind): Promise<Locator> {
  const preview = previewOf(kind);
  await preview.waitFor();
  await waitFor(`the ${kind}'s snapshot`, () => tap.state);
  assert.match(tap.url, new RegExp(`[?&]preview=${kind}(&|$)`));
  assert.doesNotMatch(tap.url, /[?&]as=/);
  await preview.locator("[data-preview-wait]").waitFor({ state: "detached" });
  return preview;
}

/** Opens a preview from the DM panel by a press, as a mouse or a finger does. */
async function open(kind: Kind): Promise<Locator> {
  await previewGroup();
  await viewButton(kind).scrollIntoViewIfNeeded();
  await paced();
  tap.state = null;
  await viewButton(kind).click();
  return shown(kind);
}

async function leave(preview: Locator): Promise<void> {
  await exit(preview).click();
  await preview.waitFor({ state: "detached" });
}

/** The darkest and the lightest color an element draws, clear of its corners and edges. */
async function extremes(el: Locator): Promise<[string, string]> {
  const { data, info } = await sharp(await el.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const found: { sum: number; hex: string }[] = [];
  for (let y = 10; y < info.height - 10; y++) {
    for (let x = 4; x < info.width - 4; x++) {
      const i = (y * info.width + x) * 3;
      const rgb = [data[i]!, data[i + 1]!, data[i + 2]!];
      found.push({ sum: rgb[0]! + rgb[1]! + rgb[2]!, hex: `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}` });
    }
  }
  found.sort((a, b) => a.sum - b.sum);
  return [found[0]!.hex, found.at(-1)!.hex];
}

/** Uploads a handout's page in one color. */
const png = async (label: string) => {
  const image = await sharp({ create: { width: 300, height: 420, channels: 3, background: label } }).png().toBuffer();
  const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, { headers: { Origin: server.origin, "content-type": "image/png" }, data: image });
  assert.ok(res.ok(), `the upload answered ${res.status()}`);
  const { id: assetId, width, height } = (await res.json()) as { id: string; width: number; height: number };
  return { assetId, width, height };
};

/** Each name on a board with its drawn size in page px: the DM's own, or the preview's over it. */
function boardNames(which: "dm" | "preview"): Promise<Record<string, number>> {
  return dm.evaluate((which) => {
    type Node = { text(): string; fontSize(): number; isVisible(): boolean; getAbsoluteScale(): { x: number; y: number } };
    type Stage = { width(): number; find(s: string): Node[]; container(): { closest(s: string): unknown } };
    const stages = (globalThis as unknown as { Konva?: { stages: Stage[] } }).Konva?.stages ?? [];
    const out: Record<string, number> = {};
    for (const stage of stages) {
      if (stage.width() === 0 || (stage.container().closest('dialog[aria-label^="Viewing as"]') !== null) !== (which === "preview")) continue;
      for (const t of stage.find("Text")) if (t.isVisible() && t.text().trim() !== "") out[t.text()] = Math.round(t.fontSize() * Math.abs(t.getAbsoluteScale().y) * 100) / 100;
    }
    return out;
  }, which);
}

/** The board's names once `name` is among them and they have held still. */
async function settledNames(which: "dm" | "preview", name: string): Promise<Record<string, number>> {
  let last = "";
  return waitFor(`${name} on the ${which === "dm" ? "DM's" : "preview's"} board`, async () => {
    const names = await boardNames(which);
    const now = JSON.stringify(names);
    const still = now === last;
    last = now;
    if (!still) await sleep(200);
    return still && name in names ? names : null;
  });
}

/** Fails unless a banner's first words, whose view it is, stand whole inside the two lines its lead has and the banner's row (components/Notice.tsx). */
async function named(banner: Locator, words: string, at: string): Promise<void> {
  const cut = await banner.locator("strong").first().evaluate((el, length) => {
    type Rect = { left: number; top: number; right: number; bottom: number };
    type Node = { firstChild: unknown; parentElement: Node; getBoundingClientRect(): Rect; ownerDocument: { createRange(): { setStart(n: unknown, at: number): void; setEnd(n: unknown, at: number): void; getBoundingClientRect(): Rect } } };
    const strong = el as unknown as Node;
    const range = strong.ownerDocument.createRange();
    range.setStart(strong.firstChild, 0);
    range.setEnd(strong.firstChild, length);
    const text = range.getBoundingClientRect();
    const boxes = [strong.getBoundingClientRect(), strong.parentElement.getBoundingClientRect()];
    return boxes.some((box) => text.right > box.right + 1 || text.bottom > box.bottom + 1) ? JSON.stringify({ text, boxes }) : null;
  }, words.length);
  assert.equal(cut, null, `${words} is cut off, ${at}`);
}

type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (l: Locator, what: string): Promise<Box> => (await l.boundingBox()) ?? assert.fail(`${what} has no box`);

async function join(context: BrowserContext, name: string): Promise<void> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color: "#30a46c" } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
}

/** Signs a page in as a table display, by a code from the DM panel. */
async function connectDisplay(page: Page): Promise<void> {
  await openSideTab(dm, "DM");
  await openGroup(dm, "Table display");
  await dm.getByRole("button", { name: "Add a TV" }).click();
  const code = (await dm.locator('[aria-label^="Display code "]').textContent()) ?? "";
  await dm.getByRole("button", { name: "Done" }).click();
  await page.goto(`${server.origin}/display`);
  await page.getByLabel("Code from the DM's screen").fill(code);
  await page.getByRole("button", { name: "Connect" }).click();
  await page.locator(".konvajs-content").first().waitFor();
}

describe("fe-preview: the room as the party and as the TV, before anyone has joined", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: WIDE });
    // V6 picks Isometric through the board's test hook, as iso.e2e.ts does.
    await dmContext.addInitScript("globalThis.__rvttIsoTest = true;");
    anaContext = await browser.newContext({ viewport: WIDE });
    tvContext = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    dm = await dmContext.newPage();
    tv = await tvContext.newPage();
    consoles.dm.attach(dm);
    consoles.tv.attach(tv);
    await tap.attach(dm);
    await dmSocket.attach(dmContext, dm);
    await tvSocket.attach(tvContext, tv);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of Object.values(consoles)) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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
    rmSync(work, { recursive: true, force: true });
  });

  // A step that failed leaves no preview up for the next.
  beforeEach(async () => {
    if (!run.roomId) return;
    const left = dm.locator('dialog[aria-label^="Viewing as"]');
    if ((await left.count()) > 0) await reopenAt(WIDE);
  });

  test("fe-preview-0. a DM alone in Crypt of Bones, dark and in fog, with a hidden Lurker, and a table display on the players' scene", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, "the DM link names the room");
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.crypt = dmSocket.state!.meta.playerSceneId!;
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    asked.push(Date.now(), Date.now());
    await ops.send({ t: "scene.update", sceneId: run.crypt, patch: { name: "Crypt of Bones", bounds: BOUNDS, fogEnabled: true, vision: { on: true, light: "dark" } } });
    await ops.send({ t: "scene.create", scene: { id: run.mat, name: "Battle mat", bounds: BOUNDS } });
    await ops.send({ t: "token.create", token: { id: run.lurker, sceneId: run.crypt, kind: "monster", name: LURKER, size: "medium", visibility: "dm", disposition: "hostile", actor: { inline: actor(12) }, x: 12, y: 9 } });
    await connectDisplay(tv);
    await waitFor("the display's snapshot", () => tvSocket.state);
  });

  test("fe-preview-1. V1: with nobody joined, View as the party is a player's page on the players' scene, its chip The party, its log one line", async () => {
    const group = await previewGroup();
    await group.getByText("See what every player sees, or what a TV at the table shows, before anyone joins. Nothing you do there is saved.").waitFor();
    assert.equal(await group.getByText("View as a player").count(), 0, "nobody to pick");
    await shots.take(dm, "fe-preview-group");
    const preview = await open("party");
    assert.match(await banner(preview).innerText(), /^Viewing as the party on Crypt of Bones\. What every player sees without a character of their own\. Nothing here is saved\./);
    const chip = preview.locator('header[data-rvtt-topbar] [data-chip="you"]');
    assert.equal(await chip.getAttribute("aria-label"), "The party, your options");
    await chip.click();
    const menu = dm.locator('[role="menu"][data-chip-menu="you"]');
    assert.equal(await menu.locator('[data-chip-item="xcard"]').getAttribute("aria-disabled"), "true", "the X-card is off");
    await dm.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
    const asked: string[] = [];
    const watch = (r: { url(): string }) => void (/\/log(\?|$)/.test(r.url()) && asked.push(r.url()));
    dm.on("request", watch);
    await openSideTab(preview, "Chat");
    const log = preview.getByRole("tabpanel", { name: sideTabName("Chat") });
    await log.getByText("Players read chat, rolls and HP changes here. The party's view has no log, so view as a player to see them.").waitFor();
    assert.equal(await log.getByRole("textbox").count(), 0, "no chat box");
    await sleep(500);
    dm.off("request", watch);
    assert.deepEqual(asked, [], "no archive page was asked for");
    await openSideTab(preview, "Dice");
    await preview.getByRole("tabpanel", { name: sideTabName("Dice") }).getByText("Players read rolls here. The party's view has no log, so view as a player to see them.").waitFor();
    assert.ok(!tap.received.some((f) => f.includes(LURKER)), "the hidden monster was sent");
    assert.deepEqual(tap.said, []);
    await shots.take(dm, "fe-preview-party");
    await leave(preview);
  });

  test("fe-preview-2. V2: View as the TV holds what the real display is sent, and every control of its menu pressed leaves the server, this device and a display signed in on this browser alone", async () => {
    const here = await dmContext.newPage();
    consoles.here.attach(here);
    const hereSocket = new SocketWatch("display on the DM's browser");
    await hereSocket.attach(dmContext, here);
    await connectDisplay(here);
    await waitFor("its snapshot", () => hereSocket.state);
    await dm.bringToFront();
    const kept = () => dm.evaluate(() => JSON.stringify(Object.entries(localStorage).filter(([k]) => /display/i.test(k) || k === "rvtt.uiScale" || k.startsWith("rvtt.handoutsClosed")).sort()));
    const before = await kept();

    const preview = await open("tv");
    assert.match(await banner(preview).innerText(), /^Viewing as the TV on Crypt of Bones\. Framed for this screen, not the TV's\. Nothing here is saved\./);
    const { log: _a, ...sent } = tap.state as unknown as Record<string, unknown>;
    const { log: _b, ...real } = tvSocket.state as unknown as Record<string, unknown>;
    assert.deepEqual(sent, real, "what the preview holds is what the display holds");
    assert.ok(!tap.received.some((f) => f.includes(LURKER)), "the hidden monster was sent");

    const asked: string[] = [];
    const watch = (r: { url(): string; method(): string }) => void (/\/api\//.test(r.url()) && asked.push(`${r.method()} ${new URL(r.url()).pathname}`));
    dm.on("request", watch);
    const at = dm.url();
    await tvPage(preview).click({ position: { x: 300, y: 300 } });
    const menu = tvMenu(preview);
    await menu.waitFor();
    const words = () => menu.getByRole("menuitem").or(menu.getByRole("menuitemradio")).or(menu.getByRole("menuitemcheckbox")).allInnerTexts();
    assert.deepEqual((await words()).map((w) => w.trim()), ["Follow the scene", "Top-down", "Isometric", "Show whose turn it is", "Show the date and time"]);
    await shots.take(dm, "fe-preview-tv-menu");
    await menu.getByRole("menuitemradio", { name: "Isometric" }).click();
    const rows = menu.locator("button");
    await waitFor("the turns of Isometric", async () => (await rows.count()) === 7 || null);
    for (let i = 0; i < (await rows.count()); i++) await rows.nth(i).click();
    assert.ok(await menu.isVisible(), "no press closed it");
    await sleep(300);
    dm.off("request", watch);
    assert.deepEqual(asked.filter((r) => !r.startsWith("GET /api/assets/")), []);
    assert.equal(dm.url(), at);
    assert.equal(await kept(), before, "this device's choices for a real display");
    assert.deepEqual(tap.said, []);
    await dm.keyboard.press("Escape");
    await leave(preview);
    await here.reload();
    await here.locator(".konvajs-content").first().waitFor();
    assert.equal(await here.getByLabel("Code from the DM's screen").count(), 0, "still signed in");
    await here.close();
  });

  test("fe-preview-3. V3: in the dark a prepared Thorn's torch lights both, and Wren, out of the party, shows in neither", async () => {
    await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [], party: true, actor: actor(24) } });
    await ops.send({ t: "character.create", character: { id: run.wren, name: "Wren", size: "medium", ownerIds: [], actor: actor(18) } });
    await ops.send({ t: "token.create", token: { id: run.thornToken, sceneId: run.crypt, kind: "pc", name: "Thorn", size: "medium", visibility: "all", disposition: "ally", actor: { ref: run.thorn }, x: 4, y: 4, light: { bright: 20, dim: 20 } } });
    await ops.send({ t: "token.create", token: { id: run.wrenToken, sceneId: run.crypt, kind: "pc", name: "Wren", size: "medium", visibility: "all", disposition: "ally", actor: { ref: run.wren }, x: 16, y: 11 } });
    for (const kind of ["party", "tv"] as const) {
      const preview = await open(kind);
      await waitFor(`Thorn for the ${kind}`, () => tap.state?.tokens[run.thornToken]);
      await waitFor(`Thorn's light for the ${kind}`, () => sightTiles(tap.state) > 0 || null);
      assert.equal(tap.state?.tokens[run.wrenToken], undefined, `Wren shows to the ${kind}`);
      assert.ok("Thorn" in (await settledNames("preview", "Thorn")));
      await shots.take(dm, `fe-preview-${kind}-torch`);
      await ops.send({ t: "character.update", characterId: run.thorn, patch: { party: false } });
      await waitFor(`Thorn gone for the ${kind}`, () => (tap.state?.tokens[run.thornToken] === undefined && sightTiles(tap.state) === 0) || null);
      await ops.send({ t: "character.update", characterId: run.thorn, patch: { party: true } });
      await waitFor(`Thorn back for the ${kind}`, () => tap.state?.tokens[run.thornToken]);
      await leave(preview);
    }
  });

  test("fe-preview-4. V4: in a blackout both say that the DM has paused the game, the banner names no scene until it ends, and Exit works", async () => {
    await ops.send({ t: "view.blackout", blackout: true });
    for (const kind of ["party", "tv"] as const) {
      const preview = await open(kind);
      await preview.getByText("The DM has paused the game.").first().waitFor();
      assert.deepEqual(Object.keys(tap.state?.tokens ?? {}), [], "nothing under the blackout is sent");
      await banner(preview).filter({ hasText: `Viewing as the ${kind === "tv" ? "TV" : "party"}. The players' screens are black. Nothing here is saved.` }).waitFor();
      assert.doesNotMatch(await banner(preview).innerText(), /Crypt/);
      await shots.take(dm, `fe-preview-${kind}-blackout`);
      await ops.send({ t: "view.blackout", blackout: false });
      await banner(preview).filter({ hasText: "on Crypt of Bones." }).waitFor();
      await leave(preview);
      await ops.send({ t: "view.blackout", blackout: kind === "party" });
    }
  });

  test("fe-preview-5. V5: Escape and Exit by keys leave from every state, and focus goes back to what opened it", async () => {
    const pages = [await png("#6b4f2a"), await png("#2a4f6b")] as const;
    for (const kind of ["party", "tv"] as const) {
      const preview = await open(kind);
      await dm.keyboard.press("Escape");
      await preview.waitFor({ state: "detached" });
      await focusIs(viewButton(kind), `focus on View as the ${kind}`);
    }

    // The TV's menu closes first, from its page and from the banner.
    const preview = await open("tv");
    for (const from of ["page", "banner"] as const) {
      await tvPage(preview).click({ position: { x: 300, y: 300 } });
      await tvMenu(preview).waitFor();
      if (from === "banner") await exit(preview).focus();
      await dm.keyboard.press("Escape");
      await tvMenu(preview).waitFor({ state: "detached" });
      assert.ok(await preview.isVisible(), `Escape in the ${from} closed the menu alone`);
    }
    await dm.keyboard.press("Escape");
    await preview.waitFor({ state: "detached" });

    // Tab reaches Exit, and Enter and Space press it, at rest and over a handout.
    const handouts = [
      null,
      { id: uuidv7(), assetId: pages[0].assetId, title: "Old letter", to: "all" },
      { id: uuidv7(), pages: [...pages], title: "Ship's log", to: "all" },
    ] as const;
    const presses = [["Enter", "Space"], ["Enter", "Escape"], ["Space", "Escape"]] as const;
    for (const [i, handout] of handouts.entries()) {
      if (handout) await ops.send({ t: "handout.show", handout });
      for (const key of presses[i]!) {
        const over = await open("tv");
        if (handout) await over.getByRole("dialog", { name: handout.title }).waitFor();
        if (key !== "Escape") {
          await dm.keyboard.press("Tab");
          await focusIs(exit(over), "Tab to Exit");
        }
        await dm.keyboard.press(key);
        await over.waitFor({ state: "detached" });
        await focusIs(viewButton("tv"), `focus back after ${key} over ${handout?.title ?? "the map"}`);
      }
      if (handout) await ops.send({ t: "handout.close", handoutId: handout.id });
    }

    // From the DM menu and the search, at 200% and on a phone.
    for (const [size, scale] of [[WIDE, 1], [WIDE, 2], [PHONE, 1]] as const) {
      const at = `${size.width} at ${scale * 100}%`;
      await reopenAt(size, scale);
      const chip = dm.locator('header[data-rvtt-topbar] [data-chip="dm"]').first();
      for (const kind of ["party", "tv"] as const) {
        await paced();
        await chip.click();
        await dm.locator(`[role="menu"][data-chip-menu="dm"] [data-chip-item="${kind === "tv" ? "viewAsTv" : "viewAsParty"}"]`).click();
        const fromMenu = await shown(kind);
        await dm.keyboard.press("Escape");
        await fromMenu.waitFor({ state: "detached" });
        await focusIs(chip, `focus on the DM chip, ${at}`);
      }
      const search = dm.locator('[data-search-open="bar"]');
      if ((await search.count()) === 0 || !(await search.first().isVisible())) continue;
      for (const by of ["button", "key"] as const) {
        await paced();
        if (by === "button") await search.first().click();
        else {
          await search.first().focus();
          await dm.keyboard.press("Control+k");
        }
        await dm.locator("[data-search-field]").fill("view as the tv");
        const row = dm.locator('[data-search-row="item:viewAsTv"]');
        await row.waitFor();
        await dm.keyboard.press("Enter");
        const fromSearch = await shown("tv");
        await dm.keyboard.press("Escape");
        await fromSearch.waitFor({ state: "detached" });
        await focusIs(search.first(), `focus on the search's opener, by ${by}, ${at}`);
      }
    }

    // Still on the phone, where the DM panel is a sheet and Back is a gesture.
    const room = dm.url();
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-label="DM"]');
    for (const kind of ["party", "tv"] as const) {
      const over = await open(kind);
      await dm.goBack();
      await over.waitFor({ state: "detached" });
      assert.ok(await sheet.isVisible(), `Back closed the DM's sheet under View as the ${kind}`);
      await focusIs(viewButton(kind), `focus on View as the ${kind} after Back`);
    }
    // The previewed page's own sheet goes before it by Back, and with it by Escape, once no menu is open.
    for (const by of ["Back", "Escape"] as const) {
      const over = await open("party");
      await over.locator('button[title="Panels"]').click();
      await over.getByRole("list", { name: "Panels" }).getByRole("button", { name: "Dice", exact: true }).click();
      const own = over.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
      await own.waitFor();
      if (by === "Back") {
        await dm.goBack();
        await own.waitFor({ state: "detached" });
        assert.ok(await over.isVisible(), "Back closed the previewed page's sheet alone");
        await dm.goBack();
      } else {
        const names = over.locator('header[data-rvtt-topbar] [data-chip="you"]');
        await names.click();
        const menu = dm.locator('[role="menu"][data-chip-menu="you"]');
        await menu.waitFor();
        await dm.keyboard.press("Escape");
        await menu.waitFor({ state: "detached" });
        assert.ok(await over.isVisible(), "Escape closed the open menu alone");
        await dm.keyboard.press("Escape");
      }
      await over.waitFor({ state: "detached" });
      assert.ok(await sheet.isVisible(), `${by} left the DM's sheet open`);
    }
    await dm.goBack();
    await sheet.waitFor({ state: "detached" });
    assert.equal(dm.url(), room);

    // A tablet that turns moves the DM's panel between the side and a sheet under the preview. Back leaves the preview first, either way.
    await reopenAt(WIDE);
    const narrowed = await open("party");
    await dm.setViewportSize(PHONE);
    await sheet.waitFor({ state: "attached" });
    await dm.goBack();
    await narrowed.waitFor({ state: "detached" });
    assert.ok(await sheet.isVisible(), "Back left the sheet that came up under the preview");
    // Escape too, once the page was pressed: Chrome then asks the sheet, which came up last, and never the preview.
    for (const kind of ["party", "tv"] as const) {
      await reopenAt(WIDE);
      const under = await open(kind);
      await (kind === "tv" ? tvPage(under) : under.locator(".konvajs-content").first()).click({ position: { x: 300, y: 300 } });
      if (kind === "tv") {
        await tvMenu(under).waitFor();
        await dm.keyboard.press("Escape");
        await tvMenu(under).waitFor({ state: "detached" });
      }
      await dm.setViewportSize(PHONE);
      await sheet.waitFor({ state: "attached" });
      // The TV's menu takes the key first over that sheet too, from its page and from the banner.
      for (const from of kind === "tv" ? (["page", "banner"] as const) : []) {
        await tvPage(under).click({ position: { x: 100, y: 300 } });
        await tvMenu(under).waitFor();
        if (from === "banner") await exit(under).focus();
        await dm.keyboard.press("Escape");
        await tvMenu(under).waitFor({ state: "detached" });
        assert.ok(await under.isVisible(), `Escape in the ${from} closed the menu alone, over the DM's sheet`);
      }
      await dm.keyboard.press("Escape");
      await under.waitFor({ state: "detached", timeout: 5_000 });
      assert.ok(await sheet.isVisible(), `Escape in View as the ${kind} left the sheet under it`);
    }
    const widened = await open("party");
    await dm.setViewportSize(WIDE);
    await sheet.waitFor({ state: "detached" });
    await dm.goBack();
    await widened.waitFor({ state: "detached" });
    assert.ok(await dm.getByRole("tabpanel", { name: sideTabName("DM") }).isVisible(), "and the panel beside the map");
    assert.equal(dm.url(), room);
    await reopenAt(WIDE);
  });

  test("fe-preview-6. V6: at 200% the TV's page draws as at 100%, and every name on the DM's board is back at 200% on Exit, in Top-down and in Isometric, also after a preview that could not load", async () => {
    await reopenAt(WIDE, 1);
    let preview = await open("tv");
    const small = { page: await boxOf(strip(preview), "the strip"), names: await settledNames("preview", "Thorn") };
    const dmSmall = await settledNames("dm", "Thorn");
    await leave(preview);
    await reopenAt(WIDE, 2);
    for (const view of ["topDown", "isometric"] as const) {
      await dm.evaluate((v) => (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void } }).__rvttIsoHook.pick(v), view);
      const before = await settledNames("dm", "Thorn");
      if (view === "topDown") assert.ok(before["Thorn"]! > dmSmall["Thorn"]!, "the DM's names are larger at 200%");
      preview = await open("tv");
      const names = await settledNames("preview", "Thorn");
      if (view === "topDown") {
        const wide = await boxOf(strip(preview), "the strip");
        assert.ok(wide.height > small.page.height, "the strip grows with the DM's size");
        assert.ok(Math.abs(names["Thorn"]! - small.names["Thorn"]!) < 0.5, `the TV's names do not: ${small.names["Thorn"]} px, then ${names["Thorn"]} px`);
        await shots.take(dm, "fe-preview-tv-200");
      }
      // Thorn moves and is hurt under the preview.
      await ops.send({ t: "token.move", tokenId: run.thornToken, x: view === "topDown" ? 6 : 4, y: 5 });
      await ops.send({ t: "actor.hp", target: { tokenId: run.thornToken }, change: { kind: "damage", amount: 1 } });
      // The TV frames what the party sees, so its zoom may move with him, at most every REFIT_MS (display/logic.ts).
      await waitFor("the move in the preview", () => tap.state?.tokens[run.thornToken]?.y === 5 || null);
      await sleep(2_500);
      const moved = await settledNames("preview", "Thorn");
      await leave(preview);
      const back = await settledNames("dm", "Thorn");
      for (const [name, px] of Object.entries(back)) if (name in before) assert.equal(px, before[name], `${name} after Exit, ${view}`);

      const group = await previewGroup();
      tap.refuse = 1;
      await group.getByRole("button", { name: "View as the TV", exact: true }).click();
      preview = previewOf("tv");
      await preview.getByRole("alert").filter({ hasText: "Could not load what the TV shows." }).waitFor();
      await leave(preview);
      assert.equal((await settledNames("dm", "Thorn"))["Thorn"], before["Thorn"], `after a preview that could not load, ${view}`);
      preview = await open("tv");
      assert.equal((await settledNames("preview", "Thorn"))["Thorn"], moved["Thorn"], "and the next one draws as the first did");
      await leave(preview);
    }
    await dm.evaluate(() => (globalThis as unknown as { __rvttIsoHook: { pick(p: string): void } }).__rvttIsoHook.pick("topDown"));
    await reopenAt(WIDE);
  });

  test("fe-preview-7. V7: the group, the party's banner and the TV's strip line up at every size, and the TV's page fills the screen under its strip, upright on a phone", async () => {
    const lines: string[] = [];
    const measure = async (root: Locator, screen: string) => {
      lines.push(...alignmentLines(await measureAlignment(root), screen));
      const past = await root.evaluate((el) => {
        const e = el as unknown as { scrollWidth: number; clientWidth: number };
        return e.scrollWidth - e.clientWidth;
      });
      if (past > 1) lines.push(`${screen}: ${past} px past its side`);
    };
    // A window dragged to each size, with one load and one preview of each for each interface size, so the sweep keeps to the session's snapshots.
    for (const [scale, sizes] of [[1, [WIDE, TABLET, PHONE, SIDEWAYS, SMALL]], [1.3, [WIDE, TABLET, PHONE, SIDEWAYS, SMALL]], [2, [WIDE]]] as const) {
      const percent = Math.round(scale * 100);
      const resized = async (size: { width: number; height: number }) => {
        await dm.setViewportSize(size);
        await sleep(400);
        return `${size.width}x${size.height} at ${percent}%`;
      };
      await reopenAt(WIDE, scale);
      for (const size of sizes) {
        const at = await resized(size);
        const group = await previewGroup();
        await viewButton("tv").scrollIntoViewIfNeeded();
        // Its line and its words reach past the text's edge by design, so what sticks out is the alignment sweep's to say (alignmentRoom.ts audiencePreviewScreens).
        lines.push(...alignmentLines(await measureAlignment(group), `Preview group, ${at}`));
      }
      await reopenAt(WIDE, scale);
      let preview = await open("party");
      for (const size of sizes) {
        const at = await resized(size);
        await measure(banner(preview), `the party's banner, ${at}`);
        await named(banner(preview), "Viewing as the party", at);
        await shots.take(dm, `fe-preview-party-${size.width}-${size.height}-${percent}`);
      }
      await resized(WIDE);
      await leave(preview);
      preview = await open("tv");
      for (const size of sizes) {
        const at = await resized(size);
        await measure(strip(preview), `the TV's strip, ${at}`);
        await named(banner(preview), "Viewing as the TV", at);
        const [top, page] = [await boxOf(strip(preview), "the strip"), await boxOf(tvPage(preview), "the TV's page")];
        assert.ok(Math.abs(top.y) <= 1 && Math.abs(top.y + top.height - page.y) <= 1, `the page starts where the strip ends, ${at}`);
        assert.ok(Math.abs(page.width - size.width) <= 1 && Math.abs(page.y + page.height - size.height) <= 1, `the page fills the rest, ${at}`);
        const canvas = await boxOf(tvPage(preview).locator(".konvajs-content").first(), "the TV's map");
        if (size === PHONE) assert.ok(canvas.height > canvas.width, "upright on a phone held upright");
        await shots.take(dm, `fe-preview-tv-${size.width}-${size.height}-${percent}`);
      }
      await resized(WIDE);
      await leave(preview);
    }
    await reopenAt(WIDE);
    assert.deepEqual(lines, []);
  });

  test("fe-preview-8. V8: with the party on the upper floor the TV shows that floor at once, and the party's view the start floor", async () => {
    await ops.send({ t: "scene.create", scene: { id: run.upper, name: "Crypt of Bones", bounds: BOUNDS }, floor: { beside: run.crypt, side: "above", besideName: "Ground floor", name: "Gallery" } });
    await ops.send({ t: "token.delete", tokenId: run.thornToken });
    run.thornToken = uuidv7();
    await ops.send({ t: "token.create", token: { id: run.thornToken, sceneId: run.upper, kind: "pc", name: "Thorn", size: "medium", visibility: "all", disposition: "ally", actor: { ref: run.thorn }, x: 4, y: 4, light: { bright: 20, dim: 20 } } });
    let preview = await open("tv");
    assert.ok("Thorn" in (await settledNames("preview", "Thorn")));
    await shots.take(dm, "fe-preview-tv-upper");
    await leave(preview);
    preview = await open("party");
    assert.ok(tap.state?.tokens[run.thornToken], "the party's view holds the upper floor too");
    await preview.locator(".konvajs-content").first().waitFor();
    await sleep(500);
    assert.ok(!("Thorn" in (await boardNames("preview"))), "and starts on the ground floor, where Thorn is not");
    await leave(preview);
    await ops.send({ t: "token.delete", tokenId: run.thornToken });
    run.thornToken = uuidv7();
    await ops.send({ t: "token.create", token: { id: run.thornToken, sceneId: run.crypt, kind: "pc", name: "Thorn", size: "medium", visibility: "all", disposition: "ally", actor: { ref: run.thorn }, x: 4, y: 4, light: { bright: 20, dim: 20 } } });
  });

  test("fe-preview-9. V9: in a fight, the TV's turn and date stand whole under the strip, also with a notch, whose room the strip alone gives", async () => {
    await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.thornToken, value: 20 }] });
    await ops.send({ t: "encounter.next" });
    await reopenAt(WIDE);
    const party = await open("party");
    await openSideTab(party, "Initiative");
    const fight = party.getByRole("tabpanel", { name: sideTabName("Initiative") });
    await openGroup(fight, "HP changes");
    await fight.getByText("Players read HP changes here. The party's view has no log, so view as a player to see them.").waitFor();
    await shots.take(dm, "fe-preview-party-fight");
    await leave(party);

    // A small phone's sheet reaches up to the banner, which then stands in it, narrower and at the interface size.
    await reopenAt(SMALL, 1.3);
    const phone = await open("party");
    await phone.locator('button[title="Panels"]').click();
    await phone.getByRole("list", { name: "Panels" }).getByRole("button", { name: "Dice", exact: true }).click();
    const sheet = phone.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
    await banner(sheet).waitFor();
    await sleep(400);
    await named(banner(sheet), "Viewing as the party", "in a sheet at 320x568 at 130%");
    assert.deepEqual(alignmentLines(await measureAlignment(banner(sheet)), "the banner in a sheet"), []);
    await shots.take(dm, "fe-preview-party-sheet-320-568-130");
    await dm.goBack();
    await sheet.waitFor({ state: "detached" });
    await leave(phone);
    await reopenAt(WIDE);
    const preview = await open("tv");
    await tvPage(preview).click({ position: { x: 100, y: 300 } });
    await tvMenu(preview).getByRole("menuitemcheckbox", { name: /^Show whose turn/, checked: true }).waitFor();
    await tvMenu(preview).getByRole("menuitemcheckbox", { name: /^Show the date/ }).click();
    await dm.keyboard.press("Escape");
    await tvMenu(preview).waitFor({ state: "detached" });
    for (const size of [WIDE, PHONE, SIDEWAYS, SMALL]) {
      await dm.setViewportSize(size);
      let level: number | null = null;
      for (const notch of [0, 47]) {
        await dm.evaluate((px) => {
          const { style } = (globalThis as unknown as { document: { documentElement: { style: { setProperty(n: string, v: string): void; removeProperty(n: string): void } } } }).document.documentElement;
          if (px > 0) style.setProperty("--rvtt-safe-top", `${px}px`);
          else style.removeProperty("--rvtt-safe-top");
        }, notch);
        await sleep(400);
        const at = `${size.width}x${size.height}, a notch of ${notch}`;
        const [top, page] = [await boxOf(strip(preview), "the strip"), await boxOf(tvPage(preview), "the page")];
        const turn = await boxOf(tvPage(preview).getByRole("status").filter({ hasText: /Thorn/ }).first(), `the turn, ${at}`);
        const date = await boxOf(tvPage(preview).getByRole("status", { name: /^Time: / }), `the date, ${at}`);
        for (const [what, box] of [["turn", turn], ["date", date]] as const) {
          assert.ok(box.y >= top.y + top.height && box.y + box.height <= page.y + page.height && box.x >= 0 && box.x + box.width <= size.width, `the ${what} is whole under the strip, ${at}`);
        }
        const under = Math.round(turn.y - page.y);
        if (level === null) level = under;
        else assert.equal(under, level, `no empty band under the strip, ${at}`);
        await shots.take(dm, `fe-preview-tv-turn-${size.width}-${size.height}-${notch}`);
      }
    }
    await dm.setViewportSize(WIDE);
    await leave(preview);
    await ops.send({ t: "encounter.end" });
    await reopenAt(WIDE);
  });

  test("fe-preview-10. V10: Interface size, Theme and Volume changed inside the party's view change this device, stay so after Exit, and send nothing", async () => {
    const preview = await open("party");
    const asked: string[] = [];
    const watch = (r: { url(): string; method(): string }) => void (r.method() !== "GET" && asked.push(`${r.method()} ${r.url()}`));
    dm.on("request", watch);
    await openSideTab(preview, "Menu");
    const menu = preview.getByRole("tabpanel", { name: "Menu" });
    await menu.getByRole("button", { name: /^This device/ }).click();
    for (const group of ["Interface size", "Theme", "Sounds"]) await openGroup(menu, group);
    await menu.getByRole("radiogroup", { name: "Theme" }).getByRole("radio", { name: "Light", exact: true }).check();
    const volume = menu.getByRole("slider", { name: "Volume", exact: true });
    await volume.focus();
    await dm.keyboard.press("ArrowLeft");
    await menu.getByRole("radiogroup", { name: "Interface size" }).getByRole("radio", { name: "115%" }).check({ force: true });
    await sleep(500);
    dm.off("request", watch);
    assert.deepEqual([asked, tap.said], [[], []]);
    await shots.take(dm, "fe-preview-party-device");
    const kept = () => dm.evaluate(() => ({ size: localStorage.getItem("rvtt.uiScale"), theme: localStorage.getItem("rvtt.theme") }));
    assert.deepEqual(await kept(), { size: "1.15", theme: "light" });
    await leave(preview);
    assert.deepEqual(await kept(), { size: "1.15", theme: "light" }, "and on Exit");
    await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    await reopenAt(WIDE);
  });

  test("fe-preview-11. V11: a player's X-card over the TV's page answers Enter, Space and Escape itself, and the TV's menu neither opens nor closes", async () => {
    await join(anaContext, "Ana");
    // Taps within ten seconds of a card merge into it, and a session sends six an hour (server/http/xcard.ts).
    let last = 0;
    const send = async () => {
      await sleep(Math.max(0, last + 10_500 - Date.now()));
      const res = await anaContext.request.post(`${server.origin}/api/rooms/${run.roomId}/xcard`, { headers: { Origin: server.origin } });
      assert.ok(res.ok(), `the X-card answered ${res.status()}`);
      last = Date.now();
      await card.waitFor();
      assert.equal(await dm.locator('dialog[aria-label="X-card"]').count(), 1, "the TV's page shows no card of its own");
    };
    const card = dm.locator('dialog[aria-label="X-card"]').filter({ has: dm.getByRole("button", { name: "Dismiss" }) });
    const preview = await open("tv");
    for (const [key, menuOpen] of [["Enter", false], ["Space", true], ["Escape", true]] as const) {
      await send();
      if (menuOpen) {
        // The card is modal, so the menu under it is opened by its tap's own handler, as one that was open when the card came.
        await tvPage(preview).locator('div[aria-hidden][style*="touch-action: none"]').dispatchEvent("pointerup", { button: 0, bubbles: true });
        await tvMenu(preview).waitFor();
      }
      if (key !== "Escape") await card.getByRole("button", { name: "Dismiss" }).focus();
      await dm.keyboard.press(key);
      await card.waitFor({ state: "detached" });
      assert.ok(await preview.isVisible(), `${key} left the preview up`);
      assert.equal(await tvMenu(preview).count(), menuOpen ? 1 : 0, `${key} with the TV's menu ${menuOpen ? "open" : "closed"}`);
      if (menuOpen) {
        await dm.keyboard.press("Escape");
        await tvMenu(preview).waitFor({ state: "detached" });
      }
    }

    await send();
    await card.getByRole("button", { name: "Pause the game" }).focus();
    await dm.keyboard.press("Enter");
    await card.getByRole("button", { name: "The game is paused" }).waitFor();
    await dm.keyboard.press("Enter");
    await sleep(300);
    assert.equal(await tvMenu(preview).count(), 0, "Enter with focus dropped to the page opened the TV's menu");
    await shots.take(dm, "fe-preview-tv-xcard");
    if ((await card.count()) > 0) await card.getByRole("button", { name: "Dismiss" }).click();
    await leave(preview);
    await ops.send({ t: "view.blackout", blackout: false });
  });

  test("fe-preview-12. V12: with Follow me on and the DM's text at 200%, View as Ana, as the party and as the TV open, move and close without a place sent to Ana, whose map then follows the DM's next move", async () => {
    const ana = await anaContext.newPage();
    // Each place a player's phone is sent makes it buzz, which Chrome refuses a page nobody has touched.
    consoles.ana.allow = [/Blocked call to navigator\.vibrate/];
    consoles.ana.attach(ana);
    await anaSocket.attach(anaContext, ana);
    await ana.goto(`${server.origin}/r/${run.roomId}`);
    await waitFor("Ana's snapshot", () => anaSocket.state);
    await ops.send({ t: "view.follow", follow: true });
    await reopenAt(WIDE, 2);
    await dm.bringToFront();
    const places = () => [dmSocket.sent, anaSocket.received].map((frames) => frames.filter((f) => f.includes('"k":"focus"')).length) as [number, number];
    /** A pan of the DM's own map, which Follow me passes on. Nobody here plays a character, so a zoom alone stays on the DM's screen (canvas/firstSight.ts goesOut). */
    const moves = async (by: number) => {
      const before = places()[1];
      await dm.mouse.move(900, 300);
      await dm.mouse.down();
      await dm.mouse.move(900 + by, 340, { steps: 4 });
      await dm.mouse.up();
      await waitFor("the DM's move, at Ana's", () => (places()[1] > before ? true : null));
    };
    await moves(-60);
    for (const who of ["Ana", "party", "tv"] as const) {
      const group = await previewGroup();
      await sleep(1_000);
      const before = places();
      let preview: Locator;
      if (who === "Ana") {
        preview = dm.locator('dialog[aria-label="Viewing as Ana"]');
        await paced();
        await group.getByRole("button", { name: "View as Ana", exact: true }).click();
        await preview.locator(".konvajs-content").first().waitFor();
      } else preview = await open(who);
      await sleep(500);
      assert.deepEqual(places(), before, `View as ${who} opened: places sent by the DM, and to Ana`);
      await dm.mouse.move(500, 500);
      await dm.mouse.wheel(0, -240);
      await dm.mouse.down();
      await dm.mouse.move(620, 540, { steps: 4 });
      await dm.mouse.up();
      await sleep(500);
      assert.deepEqual(places(), before, `the map moved in View as ${who}: places sent by the DM, and to Ana`);
      await leave(preview);
      await sleep(500);
      assert.deepEqual(places(), before, `View as ${who} closed: places sent by the DM, and to Ana`);
    }
    // At 200% the DM panel is a sheet over the map.
    await dm.keyboard.press("Escape");
    await dm.locator('dialog[data-rvtt-sheet][aria-label="DM"]').waitFor({ state: "detached" });
    await moves(60);
    await ops.send({ t: "view.follow", follow: false });
    await ana.close();
    await reopenAt(WIDE);
  });

  test("fe-preview-13. V13: a save the DM asks of Thorn, whom Ana plays by now, is hers and the DM's, and neither preview is sent anything of it", async () => {
    const ana = Object.values(dmSocket.state!.members).find((m) => m?.name === "Ana")!;
    await ops.send({ t: "character.update", characterId: run.thorn, patch: { ownerIds: [ana.id] } });
    const ask = uuidv7();
    await ops.send({ t: "roll.ask", request: { id: ask, test: { kind: "save", choices: [{ ability: "dex" }] }, dc: 14, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn }] } });
    await waitFor("the ask in the DM's copy", () => dmSocket.state?.rolls[ask]);
    for (const kind of ["party", "tv"] as const) {
      const preview = await open(kind);
      assert.ok(tap.state?.tokens[run.thornToken], `Thorn shows to the ${kind}`);
      assert.deepEqual(tap.state?.rolls, {});
      assert.ok(!tap.received.some((f) => f.includes(ask)), `the ${kind} was sent the ask`);
      await shots.take(dm, `fe-preview-${kind}-asked`);
      await leave(preview);
    }
    await ops.send({ t: "roll.close", rollIds: [ask] });
  });

  test("held-2. V15: in View as Ana on a phone, Escape closes the question open in a panel's sheet, with the focus elsewhere in the page and on the banner, and the next one leaves the preview", async () => {
    await reopenAt(PHONE);
    const group = await previewGroup();
    await paced();
    await group.getByRole("button", { name: "View as Ana", exact: true }).click();
    const preview = dm.locator('dialog[aria-label="Viewing as Ana"]');
    await preview.locator(".konvajs-content").first().waitFor();
    await preview.locator('button[title="Panels"]').click();
    await preview.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Characters?$/ }).click();
    const sheet = preview.locator("dialog[data-rvtt-sheet]").filter({ visible: true });
    await sheet.getByText("Thorn", { exact: true }).first().click();
    const asks = sheet.getByRole("button", { name: "Delete…", exact: true });
    const question = sheet.getByRole("group").filter({ hasText: "Delete Thorn?" });
    for (const from of ["page", "banner"] as const) {
      // The place where the last question stood takes no press for a moment.
      await pressSettled();
      await asks.click();
      await question.waitFor();
      if (from === "banner") await exit(preview).focus();
      else await sheet.getByRole("heading").first().click();
      assert.equal(await question.evaluate((el) => (el as unknown as { contains(n: unknown): boolean }).contains((globalThis as unknown as { document: Doc }).document.activeElement)), false, `the focus is outside it, on the ${from}`);
      await dm.keyboard.press("Escape");
      await question.waitFor({ state: "detached", timeout: 3_000 });
      assert.ok(await preview.isVisible(), `Escape from the ${from} answered the question alone`);
      assert.ok(await sheet.isVisible());
    }
    await shots.take(dm, "held-2-question-closed");
    await dm.keyboard.press("Escape");
    await preview.waitFor({ state: "detached", timeout: 5_000 });
    await reopenAt(WIDE);
  });

  test("tv-7. V14: the TV's page in the preview has a TV's size, frames its map right under the turn, and keeps a handout through a tap, whose Close stands whole under the strip and closes it there alone", async () => {
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.thornToken, value: 20 }] });
    await ops.send({ t: "encounter.next" });
    await reopenAt({ width: 1920, height: 1080 }, 2);
    let preview = await open("tv");
    const turn = tvPage(preview).getByRole("status").filter({ hasText: /^Round 1, Thorn's turn$/ });
    await turn.waitFor();
    await sleep(400);
    const size = await turn.evaluate((el) => (globalThis as unknown as { getComputedStyle(el: unknown): { fontSize: string } }).getComputedStyle(el).fontSize);
    assert.equal(size, "33px", "150% of 22 px, a TV's own, beside a room at 200%");
    assert.equal(await turn.getAttribute("aria-live"), "off");
    const [page, pill] = [await boxOf(tvPage(preview), "the page"), await boxOf(turn, "the turn")];
    assert.ok(Math.abs(pill.y - page.y - 12) <= 1, `the turn stands ${pill.y - page.y} px under the strip`);
    const top = await dm.evaluate(() => {
      type Stage = { width(): number; y(): number; container(): { closest(s: string): unknown; getBoundingClientRect(): { top: number } } };
      const { stages } = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
      const stage = stages.find((s) => s.width() > 0 && s.container().closest("[data-preview-tv]") !== null)!;
      return stage.container().getBoundingClientRect().top + stage.y();
    });
    await shots.take(dm, "tv-7-turn");
    assert.ok(top >= pill.y + pill.height + 23, `the map starts at ${top}, the turn ends at ${pill.y + pill.height}`);
    await leave(preview);

    const title = "The last will and testament of Baron Osric Vandermeer, signed in his own hand";
    const pages = [await png("#6b4f2a"), await png("#2a4f6b")] as const;
    await reopenAt(SIDEWAYS, 2);
    const lines: string[] = [];
    for (const kind of ["picture", "pages"] as const) {
      const id = uuidv7();
      await ops.send({ t: "handout.show", handout: kind === "pages" ? { id, pages: [...pages], title, to: "all" } : { id, assetId: pages[0].assetId, title, to: "all" } });
      preview = await open("tv");
      const handout = tvPage(preview).getByRole("dialog", { name: title });
      const close = handout.getByRole("button", { name: "Close", exact: true });
      await close.waitFor();
      for (const opened of [false, true]) {
        if (opened) await banner(preview).getByRole("button", { name: "More", exact: true }).click();
        await sleep(400);
        // The mouse stands on the button that More turned into, and once more on More itself.
        const toggle = banner(preview).getByRole("button", { name: opened ? "Less" : "More", exact: true });
        await toggle.hover();
        await sleep(200);
        const [dark, light] = await extremes(toggle);
        assert.ok(contrast(dark, light) >= 4.5, `${opened ? "Less" : "More"} under a mouse: ${dark} on ${light}`);
        const at = `${kind}, the strip ${opened ? "opened" : "folded"}`;
        const [over, whole, button] = [await boxOf(strip(preview), "the strip"), await boxOf(tvPage(preview), "the page"), await boxOf(close, "Close")];
        assert.ok(button.y >= over.y + over.height && button.y + button.height <= whole.y + whole.height && button.x >= 0 && button.x + button.width <= whole.width, `Close is cut, ${at}: ${JSON.stringify([over, whole, button])}`);
        const picture = await boxOf(handout.locator("img:not([aria-hidden])"), "the picture");
        assert.ok(picture.y + picture.height <= button.y + 0.5 && picture.height > 0, `the picture meets the bar, ${at}`);
        lines.push(...alignmentLines(await measureAlignment(handout), at));
        await shots.take(dm, `tv-7-${kind}-${opened ? "opened" : "folded"}`);
      }
      const box = await boxOf(handout, "the handout");
      await dm.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
      await dm.keyboard.press("ArrowRight");
      assert.equal(await handout.count(), 1, "a tap or a key closed it");
      await close.click();
      await handout.waitFor({ state: "detached" });
      assert.equal(await tv.getByRole("dialog", { name: title }).count(), 1, "the real TV keeps it");
      await leave(preview);
      await ops.send({ t: "handout.close", handoutId: id });
    }
    await ops.send({ t: "encounter.end" });
    await reopenAt(WIDE);
    assert.deepEqual(lines, []);
  });

  test("fe-preview-14. no console errors", () => {
    for (const c of Object.values(consoles)) assert.deepEqual(c.errors, [], c.label);
  });
});
