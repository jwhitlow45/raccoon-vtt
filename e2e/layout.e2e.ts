import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { uuidv7 } from "#shared/ids.ts";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import sharp from "sharp";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { mapCanvasBox, ConsoleWatch, forgetChecks, openSceneGroup, openSideTab, OpSocket, pagePoint, pickTool, readCamera, sceneGroup, sceneGroupFold, Shots, showCells, sideTabName, SocketWatch, startServer, Touches, waitFor, wholeInReach, type Server, barControl } from "./harness.ts";
import { theme } from "../client/lib/theme.ts";
import { foldLine, foldPart, foldValue, openGroup } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { SCENE_GROUP_NAMES } from "./helpers/sceneGroups.ts";

/**
 * Layout and hierarchy (docs/design/design-v1-layout-hierarchy.md section 10):
 *
 * 1. On a short screen held sideways the tool's options stand in the
 *    toolbar's own row, beside the whole toolbar or Select and the last
 *    tool, on one line, and take none of the map's height
 *    (docs/design/design-v1-tool-options.md 4, which replaced the rail).
 * 2. Everywhere else they stack on the toolbar or float above it, and a
 *    rotation keeps the same element.
 * 3. The alerts column, its summary row, "Viewing as Pat" and a player's
 *    roll card keep clear of the tool's row and its line.
 * 4. Fit keeps the scene clear of the row and the line.
 * 5. From 900 px up the side panel hides and comes back, by its buttons
 *    and by S, and this device remembers it.
 * 6. A short wide layout starts with it hidden, and shown, its tabs scroll
 *    in one row.
 * 7. A phone's sideways sheet hides and comes back with its state, and on
 *    a screen too short for it, it opens modal over the whole screen with
 *    the room's notices inside it.
 * 8. The handout viewer and the Library's tiles, which open it.
 * 9. The hierarchy moves.
 * 10. Past 130% the size shown follows the window, This device says when
 *    it is smaller than the one chosen, and a change of size or of window
 *    that moves the layout across 900 px keeps This device open with focus
 *    on the checked size (docs/design/design-v1-interface-sizes.md 4.1, f4-a
 *    and f4-b).
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus eleven: plus eight is the
 * reach sweep's. The other environment variables are the smoke run's
 * (smoke.e2e.ts). Chrome only: that a hidden sheet or side panel keeps its
 * scroll and a half-typed draft in iOS Safari is checked by hand on a phone.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 11;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-layout-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;

before(async () => {
  server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
  browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
});

after(async () => {
  await browser?.close();
  await server?.stop();
  rmSync(work, { recursive: true, force: true });
});

// ------------------------------------------------------------ shared helpers

type Box = { x: number; y: number; width: number; height: number };
type Insets = { top?: number; side?: number; bottom?: number };

/** The window, its safe areas and the interface size, reloading only when the size changes. */
async function view(page: Page, cdp: CDPSession, size: { width: number; height: number }, insets: Insets = {}): Promise<void> {
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: insets.top ?? 0, bottom: insets.bottom ?? 0, left: insets.side ?? 0, right: insets.side ?? 0 } });
  await page.setViewportSize(size);
  await page.waitForTimeout(250);
}

async function reloadAt(page: Page, scale: number): Promise<void> {
  const now = await page.evaluate(() => localStorage.getItem("rvtt.uiScale"));
  if (now !== String(scale)) await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await forgetChecks(page);
  await page.reload();
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
  await page.waitForTimeout(300);
}

async function box(target: Locator): Promise<Box> {
  const b = await target.boundingBox();
  assert.ok(b, "the element has no box");
  return b;
}

function intersects(a: Box, b: Box): boolean {
  return a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
}

/**
 * The page's document as code run in the browser reads it. The e2e files
 * compile without the DOM's types, so each evaluate names what it uses.
 */
type DomRect = { x: number; y: number; width: number; height: number; top: number; left: number; right: number; bottom: number };
type DomEl = {
  tagName: string;
  id: string;
  textContent: string | null;
  hidden: boolean;
  isConnected: boolean;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  scrollWidth: number;
  clientWidth: number;
  dataset: Record<string, string | undefined>;
  labels?: ArrayLike<DomEl> | null;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  getBoundingClientRect(): DomRect;
  closest(selector: string): DomEl | null;
  contains(el: DomEl | null): boolean;
  querySelector(selector: string): DomEl | null;
  querySelectorAll(selector: string): ArrayLike<DomEl>;
};
type Dom = {
  document: {
    activeElement: DomEl | null;
    body: DomEl;
    querySelector(selector: string): DomEl | null;
    querySelectorAll(selector: string): ArrayLike<DomEl>;
    elementFromPoint(x: number, y: number): DomEl | null;
  };
  requestAnimationFrame(callback: () => void): number;
  getComputedStyle(el: DomEl): { paddingRight: string; paddingLeft: string };
  innerWidth: number;
  innerHeight: number;
};

/** What has focus: its tag, role and name. */
function focused(page: Page): Promise<{ tag: string; role: string | null; name: string }> {
  return page.evaluate(() => {
    const el = (globalThis as unknown as Dom).document.activeElement;
    if (!el) return { tag: "", role: null, name: "" };
    const name = el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent ?? el.textContent ?? "";
    return { tag: el.tagName.toLowerCase(), role: el.getAttribute("role"), name: name.trim() };
  });
}

/** What takes a tap at the middle of `target` and at each edge's middle, for a failure's message. */
function whatTakes(target: Locator): Promise<string> {
  return target.evaluate((el) => {
    const e = el as unknown as DomEl;
    const r = e.getBoundingClientRect();
    const w = globalThis as unknown as Dom;
    const at = (x: number, y: number) => {
      const top = w.document.elementFromPoint(x, y);
      return top ? `${top.tagName.toLowerCase()}[${top.getAttribute("aria-label") ?? top.textContent?.trim().slice(0, 20) ?? ""}]${e.contains(top) ? "" : "!"}` : "none";
    };
    return [at(r.left + r.width / 2, r.top + r.height / 2), at(r.left + r.width / 2, r.top + 3), at(r.left + r.width / 2, r.bottom - 3), at(r.left + 3, r.top + r.height / 2), at(r.right - 3, r.top + r.height / 2)].join(", ") + ` box ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
  });
}

/**
 * Whether `target` takes a tap at its middle and just inside the middle of
 * each edge, read in the page from its own rectangle. Playwright's boxes of
 * an element in a zoomed dialog in the browser's top layer, the very short
 * sheet at 130%, came out off by the zoom.
 */
async function reachable(target: Locator): Promise<boolean> {
  if ((await target.count()) === 0) return false;
  return target.evaluate((el) => {
    const e = el as unknown as DomEl;
    const r = e.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const w = globalThis as unknown as Dom;
    const points = [
      [r.left + r.width / 2, r.top + r.height / 2],
      [r.left + r.width / 2, r.top + 3],
      [r.left + r.width / 2, r.bottom - 3],
      [r.left + 3, r.top + r.height / 2],
      [r.right - 3, r.top + r.height / 2],
    ] as const;
    return points.every(([x, y]) => e.contains(w.document.elementFromPoint(x, y)));
  });
}

/** A target's rectangle as the page reads it, in the window's pixels. */
function rect(target: Locator): Promise<Box> {
  return target.evaluate((el) => {
    const r = (el as unknown as DomEl).getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height };
  });
}

function topBar(page: Page): Locator {
  return page.locator("header:has(h1)").first();
}

function toolbar(page: Page): Locator {
  return page.getByRole("navigation", { name: "Tools" });
}

function options(page: Page, tool: string): Locator {
  return page.getByRole("toolbar", { name: `${tool} options` });
}

/** The DM's or a player's actor, for a creature made by op. */
function actor(hp: number) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 2, passivePerception: 13, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

function picture(rgb: [number, number, number], w = 500, h = 400): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } })
    .png()
    .toBuffer();
}

// ------------------------------------------------------------ layout and hierarchy (cases 1 to 7, 9)

describe("raccoon-vtt: layout and hierarchy", { timeout: 1_200_000 }, () => {
  /** The DM at a computer with a mouse. */
  let deskContext: BrowserContext;
  let desk: Page;
  let deskCdp: CDPSession;
  /** The same DM on a phone, signed in by the DM link. */
  let phoneContext: BrowserContext;
  let phone: Page;
  let phoneCdp: CDPSession;
  /** Pat, a player, on a phone. */
  let playerContext: BrowserContext;
  let player: Page;
  let playerCdp: CDPSession;
  let ops: OpSocket;
  const deskSocket = new SocketWatch("desk");
  const phoneSocket = new SocketWatch("phone");
  const playerSocket = new SocketWatch("player");
  const consoles = { desk: new ConsoleWatch("desk"), phone: new ConsoleWatch("phone"), player: new ConsoleWatch("player") };

  const run = {
    roomId: "",
    roomName: `E2E layout ${new Date().toISOString().slice(0, 19)}`,
    dmLink: "",
    password: "",
    sceneId: "",
    patId: "",
    thorn: { id: uuidv7(), characterId: uuidv7(), entryId: uuidv7() },
    goblin: { id: uuidv7(), entryId: uuidv7() },
    hag: { id: uuidv7(), entryId: uuidv7() },
    lore: uuidv7(),
    phases: [uuidv7(), uuidv7()],
  };

  async function join(context: BrowserContext, name: string, color: string): Promise<string> {
    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    return ((await done.json()) as { member: { id: string } }).member.id;
  }

  async function upload(kind: "map" | "handout" | "token", data: Buffer): Promise<{ id: string; width: number; height: number }> {
    const res = await deskContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=${kind}`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
    assert.ok(res.ok(), `the upload answered ${res.status()}`);
    const row = (await res.json()) as { id: string; width: number; height: number };
    return row;
  }

  async function startFight(first: "goblin" | "thorn" = "goblin"): Promise<void> {
    await ops.send({ t: "encounter.end" }).catch(() => undefined);
    // A room takes each id once, so every fight's entries are new.
    for (const who of [run.goblin, run.thorn, run.hag]) who.entryId = uuidv7();
    await ops.send({
      t: "encounter.start",
      entries: [
        { id: run.goblin.entryId, tokenId: run.goblin.id, value: first === "goblin" ? 18 : 10 },
        { id: run.thorn.entryId, tokenId: run.thorn.id, value: first === "thorn" ? 18 : 15 },
        { id: run.hag.entryId, tokenId: run.hag.id, value: 5 },
      ],
    });
    await ops.send({ t: "encounter.next" });
  }

  async function endFight(): Promise<void> {
    await ops.send({ t: "encounter.end" }).catch(() => undefined);
  }

  before(async () => {
    deskContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    desk = await deskContext.newPage();
    consoles.desk.attach(desk);
    await deskSocket.attach(deskContext, desk);
    deskCdp = await deskContext.newCDPSession(desk);
    phoneContext = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
    phone = await phoneContext.newPage();
    consoles.phone.attach(phone);
    await phoneSocket.attach(phoneContext, phone);
    phoneCdp = await phoneContext.newCDPSession(phone);
    playerContext = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
    player = await playerContext.newPage();
    consoles.player.attach(player);
    await playerSocket.attach(playerContext, player);
    playerCdp = await playerContext.newCDPSession(player);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") for (const c of Object.values(consoles)) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
    ops?.close();
    if (run.roomId && deskContext) {
      try {
        await deskContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await deskContext?.close();
    await phoneContext?.close();
    await playerContext?.close();
  });

  test("1. a DM's room on a computer and a phone, Pat's Thorn, a goblin, a concentrating Hag, a journal page and a scene with two phases", async () => {
    await desk.goto(`${server.origin}/`);
    await desk.getByLabel("Room name").fill(run.roomName);
    await desk.getByLabel("Your name").fill("Dana the DM");
    run.password = await desk.getByLabel("Player password").inputValue();
    await desk.getByRole("button", { name: "Create room" }).click();
    await desk.getByRole("heading", { name: "Save your DM link" }).waitFor();
    run.dmLink = (await desk.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(run.dmLink);
    assert.ok(match, `DM link looks wrong: ${run.dmLink}`);
    run.roomId = match[1]!.replace("-", "");
    await desk.getByLabel("I saved my DM link").check();
    await desk.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => deskSocket.state);
    run.sceneId = deskSocket.state!.meta.playerSceneId!;

    run.patId = await join(playerContext, "Pat", "#30a46c");

    const cookie = (await deskContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    // Pat's order holds the Hag before its turn, so the very short sheet scrolls an order of three as before (docs/design/design-v1-combat-flow.md 11).
    await ops.send({ t: "room.update", settings: { playersSeeOrder: "all" } });
    await ops.send({ t: "character.create", character: { id: run.thorn.characterId, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: actor(24) } });
    const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...extra } });
    await ops.send(token(run.thorn.id, { kind: "pc", name: "Thorn", x: 8, y: 6, disposition: "ally", actor: { ref: run.thorn.characterId } }));
    await ops.send(token(run.goblin.id, { kind: "monster", name: "Goblin 1", x: 12, y: 9, disposition: "hostile", actor: { inline: actor(7) } }));
    await ops.send(token(run.hag.id, { kind: "monster", name: "Hag", x: 3, y: 14, disposition: "hostile", actor: { inline: actor(900) } }));
    await ops.send({ t: "actor.effect.add", target: { tokenId: run.hag.id }, effect: { id: uuidv7(), key: "concentrating", spell: "Hex" } });
    await ops.send({ t: "journal.create", page: { id: run.lore, title: "Lore", access: "all", blocks: [{ id: randomUUID().replace(/-/g, "").slice(0, 12), text: "The citadel fell." }] } });

    // Two map phases on the scene, for the DM's Phase menu (case 9).
    const day = await upload("map", await picture([150, 140, 120]));
    const night = await upload("map", await picture([40, 50, 90]));
    await ops.send({ t: "scene.setMap", sceneId: run.sceneId, map: { assetId: day.id, widthPx: day.width, heightPx: day.height, cellPx: 25, originPx: { x: 0, y: 0 } } });
    await ops.send({
      t: "scene.update",
      sceneId: run.sceneId,
      patch: {
        phases: [
          { id: run.phases[0], name: "Day", assetId: day.id, widthPx: day.width, heightPx: day.height },
          { id: run.phases[1], name: "Night", assetId: night.id, widthPx: night.width, heightPx: night.height },
        ],
      },
    });
    await waitFor("the scene's two phases", () => (deskSocket.state?.scenes[run.sceneId]?.phases?.length === 2 ? true : null));

    // The DM link signs the phone in as the same DM.
    consoles.phone.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/, /status of 409 .*\/api\/rooms\/[0-9A-Z]{8}\/dm\)$/];
    await phone.goto(run.dmLink);
    await phone.getByRole("button", { name: /Dana the DM/ }).click();
    await waitFor("the DM phone's snapshot", () => phoneSocket.state);
    await phone.getByRole("status", { name: "Connected" }).first().waitFor();
    consoles.phone.allow = [];

    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    await waitFor("Thorn on the player's map", () => playerSocket.state?.tokens[run.thorn.id]);
  });

  /** The side panel from 900 px up, by the tab list it holds. */
  function sidePanel(page: Page): Locator {
    return page.locator('aside:has([role="tablist"][aria-label="Panels"])');
  }

  /** A Lore page edit from the DM's other device, which marks it unread wherever it is not on screen. */
  async function editLore(text: string): Promise<void> {
    await ops.send({ t: "journal.update", pageId: run.lore, patch: { blocks: [{ id: randomUUID().replace(/-/g, "").slice(0, 12), text }] } });
  }

  // ------------------------------------------------ where the tool's options stand (cases 1, 2 and 4, docs/design/design-v1-tool-options.md 4)

  const TOOLS = { dm: ["Ruler", "Area", "Draw", "Ping", "Fog", "Map builder", "Line up grid", "Add token", "Pin", "Trap"], player: ["Ruler", "Area", "Draw", "Ping"] } as const;
  /**
   * The sideways phones of 4.3: where the options stand for each role at
   * 100% and 130%, and the map's height between the top bar and the
   * toolbar in layout px (section 2.1). The toolbar's own row leaves that
   * height whole. The DM's row stacks at 100%, where the map can spare it
   * and every tool stays on the toolbar.
   */
  const SIDEWAYS = [
    { width: 844, height: 390, insets: { side: 47, bottom: 21 }, player: ["merged", "pair"], dm: ["stacked", "pair"], map: [256, 166] },
    { width: 667, height: 375, insets: {}, player: ["merged", "pair"], dm: ["stacked", "pair"], map: [262, 176] },
  ] as const;
  /** What a row of its own takes from the map in layout px: stacked on a phone's toolbar, or floating above a wide layout's with the gap under it. */
  const STACKED_PX = theme.layout.options.row;
  const FLOATING_PX = 60;

  /** Whether the row's controls stand on one line, by their boxes as drawn, and the row never scrolls sideways. */
  function oneLine(target: Locator): Promise<boolean> {
    return target.evaluate((el) => {
      const row = (el as unknown as DomEl).querySelector("[data-options-row]");
      if (!row) return true;
      const boxes = Array.from(row.querySelectorAll(":scope > [data-rvtt-slot]"), (c) => c.getBoundingClientRect()).filter((r) => r.height > 0);
      const flat = !boxes.some((a) => boxes.some((b) => a.top >= b.bottom - 0.5));
      return flat && (row as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth <= (row as unknown as { clientWidth: number }).clientWidth + 1;
    });
  }

  /** The map's height left between the top bars and the toolbar, in screen px. */
  async function mapBetweenBars(page: Page): Promise<number> {
    return (await box(toolbar(page))).y - ((await box(topBar(page))).y + (await box(topBar(page))).height);
  }

  async function selectToken(page: Page, socket: SocketWatch, id: string, name: string): Promise<Locator> {
    const t = socket.state!.tokens[id]!;
    const p = await pagePoint(page, socket.state!.scenes[run.sceneId]!.bounds, { x: t.x + 0.5, y: t.y + 0.5 });
    await page.touchscreen.tap(p.x, p.y);
    const bar = page.getByRole("dialog", { name: `${name} actions` });
    await bar.waitFor();
    return bar;
  }

  /** What stands over the map's foot: the options element's top where it stacks or floats, else the toolbar's, and the line's top above either. */
  async function foot(page: Page, tool: string): Promise<{ row: number; line: number | null }> {
    const el = options(page, tool);
    const arrangement = await el.getAttribute("data-rvtt-arrangement");
    const row = arrangement === "stacked" || arrangement === "floating" ? (await box(el)).y : (await box(toolbar(page))).y;
    const pill = el.locator("[data-options-line]");
    return { row, line: (await pill.count()) > 0 ? (await box(pill)).y : null };
  }

  /** The map's height a tool's row takes above the toolbar, in screen px: none where it stands in the toolbar's own row. */
  async function rowTakes(page: Page, tool: string): Promise<number> {
    return (await box(toolbar(page))).y - (await foot(page, tool)).row;
  }

  for (const size of SIDEWAYS) {
    for (const [i, scale] of [1, 1.3].entries()) {
      const label = `${size.width} x ${size.height} at ${Math.round(scale * 100)}%`;
      test(`1. ${label}: every tool's options stand on one line, in the toolbar's row where they take none of the map's height, or stacked on it as one row of ${STACKED_PX} px`, async () => {
        for (const [page, cdp, role] of [
          [phone, phoneCdp, "dm"],
          [player, playerCdp, "player"],
        ] as const) {
          await view(page, cdp, size, size.insets);
          await reloadAt(page, scale);
          const who = `${label}, ${role === "dm" ? "the DM" : "a player"}`;
          await pickTool(page, "Select");
          const bare = await mapBetweenBars(page);
          const doc = size.map[i]! * scale;
          assert.ok(Math.abs(bare - doc) <= 2, `${who}: the map between the bars is ${bare} px, section 2.1 measured ${doc}`);
          for (const tool of TOOLS[role]) {
            await pickTool(page, tool);
            const el = options(page, tool);
            await el.waitFor();
            assert.equal(await el.getAttribute("data-rvtt-arrangement"), size[role][i], `${who}: ${tool}'s options stand ${size[role][i]}`);
            assert.equal(await oneLine(el), true, `${who}: ${tool}'s controls stand on one line`);
            assert.ok(Math.abs((await mapBetweenBars(page)) - bare) <= 1, `${who}: ${tool}'s options move no bar`);
            const own = size[role][i] === "stacked" ? STACKED_PX * scale : 0;
            const takes = await rowTakes(page, tool);
            assert.ok(Math.abs(takes - own) <= 1, `${who}: ${tool}'s options take ${takes} px of the map's height, not ${own}`);
          }
          if (scale === 1.3 && size.width === 844) await shots.take(page, `layout-options-${role}-844x390-130-pin-or-ping`);
          // Multi-select's row stands there too.
          await pickTool(page, "Select");
          const [socket, picked] = role === "dm" ? [phoneSocket, run.goblin.id] : [playerSocket, run.thorn.id];
          await showCells(page, socket.state!.scenes[run.sceneId]!.bounds, [socket.state!.tokens[picked]!]);
          const bar = role === "dm" ? await selectToken(page, phoneSocket, run.goblin.id, "Goblin 1") : await selectToken(page, playerSocket, run.thorn.id, "Thorn");
          await (await barControl(bar, "Multi-select")).tap();
          await options(page, "Select").waitFor();
          assert.equal(await options(page, "Select").getAttribute("data-rvtt-arrangement"), size[role][i], `${who}: Multi-select stands with the tools`);
          assert.equal(await oneLine(options(page, "Select")), true, `${who}: Multi-select is one row`);
          await bar.getByRole("button", { name: "Close", exact: true }).first().tap();
          await options(page, "Select").getByRole("button", { name: "Done", exact: true }).tap();
          await options(page, "Select").waitFor({ state: "detached" });
        }
      });
    }
  }

  test("1. 844 x 390 at 130%: Pin picked for the first time is never painted anywhere but the toolbar's row", async () => {
    await view(phone, phoneCdp, { width: 844, height: 390 }, { side: 47, bottom: 21 });
    await reloadAt(phone, 1.3);
    await phone.evaluate(() => {
      const w = globalThis as unknown as Dom & { placesSeen: string[] };
      w.placesSeen = [];
      const look = () => {
        const bar = w.document.querySelector('[role="toolbar"][aria-label="Pin options"]');
        if (bar) w.placesSeen.push(bar.dataset.rvttArrangement ?? "none");
        w.requestAnimationFrame(look);
      };
      w.requestAnimationFrame(look);
    });
    await pickTool(phone, "Pin");
    await options(phone, "Pin").waitFor();
    await phone.waitForTimeout(500);
    const seen = await phone.evaluate(() => (globalThis as unknown as { placesSeen: string[] }).placesSeen);
    assert.ok(seen.length > 0, "no frame was seen");
    assert.deepEqual([...new Set(seen)], ["pair"], "a frame showed Pin's options anywhere else");
    await pickTool(phone, "Select");
  });

  test("2. the options stack at 480 x 320 and upright, and float on a computer", async () => {
    const sizes = [
      { size: { width: 480, height: 320 }, insets: { side: 47, bottom: 21 }, scales: [1, 1.3] },
      { size: { width: 390, height: 844 }, insets: { top: 47, bottom: 34 }, scales: [1] },
    ];
    for (const { size, insets, scales } of sizes) {
      for (const scale of scales) {
        await view(phone, phoneCdp, size, insets);
        await reloadAt(phone, scale);
        for (const tool of ["Ruler", "Area"]) {
          await pickTool(phone, tool);
          await options(phone, tool).waitFor();
          assert.equal(await options(phone, tool).getAttribute("data-rvtt-arrangement"), "stacked", `${size.width} x ${size.height} at ${Math.round(scale * 100)}%: ${tool} stacks`);
        }
        await pickTool(phone, "Select");
      }
    }
    await pickTool(desk, "Ruler");
    assert.equal(await options(desk, "Ruler").getAttribute("data-rvtt-arrangement"), "floating", "1280 x 800: the Ruler floats");
    await pickTool(desk, "Select");
  });

  test("2. turning the phone moves the options between the toolbar's row and the stack on the same element", async () => {
    await view(phone, phoneCdp, { width: 844, height: 390 }, { side: 47, bottom: 21 });
    // At 130% a row of its own would leave the map too short sideways, so the options join the toolbar there.
    await reloadAt(phone, 1.3);
    await pickTool(phone, "Area");
    await options(phone, "Area").waitFor();
    assert.equal(await options(phone, "Area").getAttribute("data-rvtt-arrangement"), "pair");
    await options(phone, "Area").evaluate((el) => ((el as unknown as { marked: boolean }).marked = true));
    await view(phone, phoneCdp, { width: 390, height: 844 }, { top: 47, bottom: 34 });
    assert.equal(await options(phone, "Area").getAttribute("data-rvtt-arrangement"), "stacked", "turned upright");
    await view(phone, phoneCdp, { width: 844, height: 390 }, { side: 47, bottom: 21 });
    assert.equal(await options(phone, "Area").getAttribute("data-rvtt-arrangement"), "pair", "turned back");
    assert.equal(await options(phone, "Area").evaluate((el) => (el as unknown as { marked?: boolean }).marked === true), true, "the options were never mounted again");
    await pickTool(phone, "Select");
  });

  /*
   * Case 3. With the Area tool the token bar never shows, so the column
   * shares the right with nothing but notices. Its cards and its summary
   * row stop above the tool's row and its line (docs/design/design-v1-tool-options.md 10.3).
   */
  for (const size of [
    { width: 844, height: 390, insets: { side: 47, bottom: 21 } },
    { width: 667, height: 375, insets: {} },
  ]) {
    test(`3. ${size.width} x ${size.height} at 130%: the alerts column and its summary row stop above the tool's row and line, every card's buttons in reach, and the row stays in reach under a lasting notice`, async () => {
      await view(phone, phoneCdp, size, size.insets);
      await reloadAt(phone, 1.3);
      await startFight();
      await pickTool(phone, "Area");
      await options(phone, "Area").waitFor();
      const line = options(phone, "Area").locator("[data-options-line]");
      const lineBox = await box(line);
      await ops.send({ t: "actor.hp", target: { tokenId: run.hag.id }, change: { kind: "damage", amount: 1 } });
      await ops.send({ t: "actor.hp", target: { tokenId: run.hag.id }, change: { kind: "damage", amount: 1 } });
      const cards = phone.locator('[data-alert="concentration"]');
      await cards.first().waitFor({ state: "attached" });
      await phone.waitForTimeout(400);
      const row = phone.getByRole("button", { name: /^Concentration save/ });
      const label = `${size.width} x ${size.height} at 130%`;
      const controls = options(phone, "Area").locator("[data-options-row] > [data-rvtt-slot] button, [data-rvtt-more] button");
      const checkColumn = async (when: string) => {
        for (let i = 0; i < (await cards.count()); i++) {
          const card = cards.nth(i);
          if (!(await card.isVisible())) continue;
          // The column scrolls as a whole: a card below its foot comes into view first.
          await card.scrollIntoViewIfNeeded();
          // The column stops above the line. Opened from its summary row, the cards stand over the options down to the toolbar until a tap elsewhere (bar dock 1.3).
          if (when === "the column") assert.ok(!intersects(await box(card), lineBox), `${label}, ${when}: a card meets the tool's line`);
          for (const name of ["Passed", "Failed"]) {
            const b = card.getByRole("button", { name, exact: true });
            if (!(await waitFor(`${name} in reach`, () => reachable(b), 2000).catch(() => false))) assert.fail(`${label}, ${when}: ${name} takes no tap: ${await whatTakes(b)}`);
          }
        }
        if ((await row.count()) > 0 && (await row.first().isVisible())) {
          for (let i = 0; i < (await controls.count()); i++) assert.ok(!intersects(await box(row.first()), await box(controls.nth(i))), `${label}, ${when}: the summary row meets a control in the row`);
        }
      };
      await checkColumn("the column");
      if ((await row.count()) > 0 && (await row.first().isVisible())) {
        await row.first().tap();
        await phone.waitForTimeout(300);
        await checkColumn("opened from its summary row");
      }
      await shots.take(phone, `layout-options-column-${size.width}x${size.height}-130`);
      for (let i = 0; i < 2; i++) {
        const card = cards.first();
        if ((await card.count()) > 0 && (await card.isVisible())) await card.getByRole("button", { name: "Passed", exact: true }).tap();
        // The next check moves up where this one stood.
        await pressSettled();
      }
      await endFight();
      // A notice that lasts spans the map or stands beside the lane, and the tool's controls stay in reach under it.
      await pickTool(phone, "Select");
      await openPanel(phone, "Scenes");
      // A phone starts the Size and view group folded (docs/design/design-v1-map-discovery.md 8.4).
      await (await openSceneGroup(sheet(phone, "Scenes"), "Size and view")).getByRole("button", { name: "Save current view" }).tap();
      const framing = phone.getByRole("group", { name: "Starting view" });
      await framing.waitFor();
      await pickTool(phone, "Area");
      await phone.waitForTimeout(300);
      for (let i = 0; i < (await controls.count()); i++) assert.ok(await reachable(controls.nth(i)), `${label}: a control in the row takes no tap under the Starting view notice: ${await whatTakes(controls.nth(i))}`);
      await shots.take(phone, `layout-options-notice-${size.width}x${size.height}-130`);
      await framing.getByRole("button", { name: "Cancel" }).tap();
      await pickTool(phone, "Select");
    });
  }

  test("3. 667 x 375 at 130%: a player's roll card at the foot stands above the tool's line, and \"Viewing as Pat\" keeps off the preview's options", async () => {
    await view(player, playerCdp, { width: 667, height: 375 });
    await reloadAt(player, 1.3);
    await pickTool(player, "Area");
    await options(player, "Area").waitFor();
    const id = uuidv7();
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
    const card = player.getByRole("dialog", { name: "The DM asks for a roll" });
    const row = player.getByRole("button", { name: /^Roll asked/ });
    await waitFor("the card or the row that stands for it", async () => ((await card.isVisible()) || (await row.isVisible()) ? true : null));
    const below = await foot(player, "Area");
    if (await card.isVisible()) {
      // At the foot it stands on the row and the line (docs/design/design-v1-tool-options.md 10.3).
      const cardBox = await box(card);
      assert.ok(cardBox.y + cardBox.height <= (below.line ?? below.row) + 0.5, `the roll card's foot at ${cardBox.y + cardBox.height} stands over the tool's line at ${below.line ?? below.row}`);
      assert.ok(Math.abs(cardBox.x) <= 0.5, "the roll card starts at the left edge");
    } else {
      // Too short for it there: its row stands in, and its tap stands the card on the toolbar, from the left edge.
      await row.tap();
      await card.waitFor();
      const cardBox = await box(card);
      assert.ok(cardBox.y + cardBox.height <= (await box(toolbar(player))).y + 0.5, "the summoned card stands on the toolbar");
      assert.ok(Math.abs(cardBox.x) <= 0.5, "the roll card starts at the left edge");
    }
    await shots.take(player, "layout-options-roll-card-667x375-130");
    await ops.send({ t: "roll.close", rollIds: [id] });
    await pickTool(player, "Select");

    await view(phone, phoneCdp, { width: 667, height: 375 });
    await reloadAt(phone, 1.3);
    await openPanel(phone, "DM");
    // Setup, so it starts folded.
    await openGroup(sheet(phone, "DM"), "Preview");
    await sheet(phone, "DM").getByRole("button", { name: "View as Pat", exact: true }).tap();
    const preview = phone.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.waitFor();
    await pickTool(phone, "Area", preview);
    const previewOptions = preview.getByRole("toolbar", { name: "Area options" });
    await previewOptions.waitFor();
    await phone.waitForTimeout(300);
    const banner = preview.getByText(/^Viewing as Pat/);
    assert.ok(!intersects(await box(banner), await box(previewOptions)), "\"Viewing as Pat\" meets the options");
    assert.ok(!intersects(await box(banner), await box(previewOptions.locator("[data-options-line]"))), "\"Viewing as Pat\" meets the options' line");
    await shots.take(phone, "layout-options-preview-notice-667x375-130");
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
    await sheet(phone, "DM").getByRole("button", { name: "Close DM" }).tap();
  });

  test("4. Fit with a tool's options leaves no part of the scene under the row or the line", async () => {
    for (const size of [
      { width: 667, height: 375, insets: {}, scale: 1.3 },
      { width: 390, height: 844, insets: { top: 47, bottom: 34 }, scale: 1 },
    ]) {
      await view(phone, phoneCdp, size, size.insets);
      await reloadAt(phone, size.scale);
      await pickTool(phone, "Area");
      await options(phone, "Area").waitFor();
      await phone.getByRole("button", { name: "Fit the map to the screen" }).tap();
      await phone.waitForTimeout(400);
      const cam = await readCamera(phone);
      assert.ok(cam);
      const canvas = await mapCanvasBox(phone);
      const bounds = phoneSocket.state!.scenes[run.sceneId]!.bounds;
      const sceneBottom = canvas.y + cam.y + bounds.h * cam.scale;
      const below = await foot(phone, "Area");
      assert.ok(sceneBottom <= (below.line ?? below.row) + 0.5, `${size.width} x ${size.height}: the scene ends at ${sceneBottom}, under the tool's line at ${below.line ?? below.row}`);
      await shots.take(phone, `layout-options-fit-${size.width}x${size.height}`);
      await pickTool(phone, "Select");
    }
  });

  // ------------------------------------------------ a phone's sideways sheet (case 7)

  function sheet(page: Page, title: string): Locator {
    return page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  }

  function sheetOpen(page: Page, title: string): Promise<boolean> {
    return sheet(page, title).evaluate((el) => (el as unknown as { open: boolean }).open);
  }

  /** Opens a panel from the phone's list of panels. */
  async function openPanel(page: Page, title: string): Promise<void> {
    await toolbar(page).getByRole("button", { name: /^Panels/ }).tap();
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).tap();
    await sheet(page, title).waitFor();
  }

  test("7. 844 x 390: a tap on the turn strip opens Initiative and leaves focus on the strip, and its Close goes back to the strip, since the token bar beside the sheet never folded", async () => {
    await view(phone, phoneCdp, { width: 844, height: 390 }, { side: 47, bottom: 21 });
    await reloadAt(phone, 1);
    await startFight();
    const bar = await selectToken(phone, phoneSocket, run.goblin.id, "Goblin 1");
    const strip = topBar(phone).getByRole("button", { name: /^Initiative, round/ });
    await strip.focus();
    await strip.tap();
    await sheet(phone, "Initiative").waitFor();
    assert.equal(await sheet(phone, "Initiative").getAttribute("aria-modal"), null, "a sheet beside the map is no modal");
    assert.match((await focused(phone)).name, /^Initiative, round/, "focus stays on the strip");
    await sheet(phone, "Initiative").getByRole("button", { name: "Close Initiative" }).tap();
    await sheet(phone, "Initiative").waitFor({ state: "detached" });
    // The sheet's opener, not the token bar: the bar showed beside the sheet all along (D-261222-071 r1).
    await waitFor("focus back on the strip", async () => (/^Initiative, round/.test((await focused(phone)).name) ? true : null));
    await bar.getByRole("button", { name: "Close", exact: true }).first().tap();
  });

  test("7. 844 x 390: Hide by keyboard keeps Initiative mounted and scrolled, Panels brings it back, and Escape passes over it", async () => {
    await pickTool(phone, "Ruler");
    await openPanel(phone, "Initiative");
    const initiative = sheet(phone, "Initiative");
    assert.equal(await options(phone, "Ruler").count(), 0, "the sheet hides the options");
    await initiative.locator(":scope > section").evaluate((el) => {
      const scroller = Array.from((el as unknown as DomEl).querySelectorAll("div")).find((d) => d.scrollHeight > d.clientHeight + 10) as unknown as { scrollTop: number } | undefined;
      if (scroller) scroller.scrollTop = 120;
    });
    const scrolled = await initiative.locator(":scope > section").evaluate((el) => Array.from((el as unknown as DomEl).querySelectorAll("div")).map((d) => d.scrollTop).find((t) => t > 0) ?? 0);
    assert.ok(scrolled > 0, "the Initiative body scrolled");
    await initiative.getByRole("button", { name: "Hide Initiative" }).focus();
    await phone.keyboard.press("Enter");
    await waitFor("the sheet hidden", async () => ((await sheetOpen(phone, "Initiative")) ? null : true));
    assert.equal(await initiative.count(), 1, "the panel stays mounted");
    assert.equal(await initiative.getAttribute("aria-modal"), null);
    assert.deepEqual(await focused(phone), { tag: "button", role: null, name: "Panels" });
    const panels = toolbar(phone).getByRole("button", { name: /^Panels/ });
    assert.equal(await panels.getAttribute("aria-pressed"), "false", "a hidden sheet leaves Panels unpressed");
    const described = await panels.getAttribute("aria-describedby");
    assert.ok(described);
    assert.equal(await phone.locator(`[id="${described}"]`).textContent(), "Shows Initiative again.");
    await options(phone, "Ruler").waitFor();
    assert.equal(await options(phone, "Ruler").getAttribute("data-rvtt-arrangement"), "stacked", "the options come back above the toolbar");
    // The docked token bar and the alerts column keep the same right edge, the map's, with no sheet there.
    await pickTool(phone, "Select");
    const bar = await selectToken(phone, phoneSocket, run.goblin.id, "Goblin 1");
    await ops.send({ t: "actor.hp", target: { tokenId: run.hag.id }, change: { kind: "damage", amount: 1 } });
    const check = phone.locator('[data-alert="concentration"]').first();
    await check.waitFor();
    await phone.waitForTimeout(300);
    const barBox = await box(bar);
    const checkBox = await box(check);
    // Both read the free area's right edge with no sheet: the column's cards at it, the bar at it or beside the 312 px lane.
    const right = 844 - 47 - 8;
    const barRight = barBox.x + barBox.width;
    assert.ok(Math.abs(checkBox.x + checkBox.width - right) <= 1, `the column's right edge is ${checkBox.x + checkBox.width}`);
    assert.ok(Math.abs(barRight - right) <= 1 || Math.abs(barRight - (right - 312)) <= 1, `the token bar's right edge is ${barRight}`);
    await check.getByRole("button", { name: "Passed", exact: true }).tap();
    await shots.take(phone, "layout-sheet-hidden-844x390");
    // Escape lets go of the token bar, and leaves the hidden sheet as it is.
    await phone.keyboard.press("Escape");
    await bar.waitFor({ state: "detached" });
    assert.equal(await sheetOpen(phone, "Initiative"), false);
    assert.equal(await initiative.count(), 1);
    await panels.tap();
    await waitFor("the sheet shown", async () => ((await sheetOpen(phone, "Initiative")) ? true : null));
    assert.deepEqual(await focused(phone), { tag: "h2", role: null, name: "Initiative" }, "focus goes to its title");
    const back = await initiative.locator(":scope > section").evaluate((el) => Array.from((el as unknown as DomEl).querySelectorAll("div")).map((d) => d.scrollTop).find((t) => t > 0) ?? 0);
    assert.equal(back, scrolled, "it comes back scrolled where it was");
    await initiative.getByRole("button", { name: "Close Initiative" }).tap();
    await initiative.waitFor({ state: "detached" });
    await endFight();
  });

  test("7. 844 x 390: Escape ends Multi-select under a hidden Token sheet, Close then Panels opens the list, and upright a hidden sheet shows as a bottom sheet", async () => {
    await pickTool(phone, "Select");
    const bar = await selectToken(phone, phoneSocket, run.goblin.id, "Goblin 1");
    await (await barControl(bar, "Multi-select")).tap();
    await options(phone, "Select").waitFor();
    await (await barControl(bar, "Details")).tap();
    await sheet(phone, "Token").waitFor();
    await sheet(phone, "Token").getByRole("button", { name: "Hide Token" }).tap();
    await waitFor("the Token sheet hidden", async () => ((await sheetOpen(phone, "Token")) ? null : true));
    await phone.keyboard.press("Escape");
    await options(phone, "Select").waitFor({ state: "detached" });
    // Close for good, then Panels opens the list.
    await toolbar(phone).getByRole("button", { name: /^Panels/ }).tap();
    await sheet(phone, "Token").getByRole("button", { name: "Close Token" }).tap();
    await sheet(phone, "Token").waitFor({ state: "detached" });
    await toolbar(phone).getByRole("button", { name: /^Panels/ }).tap();
    await sheet(phone, "Panels").waitFor();
    await sheet(phone, "Panels").getByRole("button", { name: "Close Panels" }).tap();
    // Hidden, then turned upright: Panels shows it at the foot.
    await openPanel(phone, "Chat");
    await sheet(phone, "Chat").getByRole("button", { name: "Hide Chat" }).tap();
    await view(phone, phoneCdp, { width: 390, height: 844 }, { top: 47, bottom: 34 });
    assert.equal(await sheetOpen(phone, "Chat"), false, "turning upright keeps it hidden");
    await toolbar(phone).getByRole("button", { name: /^Panels/ }).tap();
    await waitFor("the Log shown", async () => ((await sheetOpen(phone, "Chat")) ? true : null));
    const log = await box(sheet(phone, "Chat"));
    assert.ok(log.x <= 1 && log.width >= 389, "a bottom sheet spans the phone");
    assert.equal(await sheet(phone, "Chat").getByRole("button", { name: "Hide Chat" }).count(), 0, "a bottom sheet has no Hide");
    await sheet(phone, "Chat").getByRole("button", { name: "Close Chat" }).tap();
    await view(phone, phoneCdp, { width: 844, height: 390 }, { side: 47, bottom: 21 });
  });

  test("7. a player hides a sheet holding an open journal page, the DM edits the page, and Panels counts it", async () => {
    await view(player, playerCdp, { width: 844, height: 390 }, { side: 47, bottom: 21 });
    await reloadAt(player, 1);
    await openPanel(player, "Journal");
    await sheet(player, "Journal").getByRole("button", { name: /^Lore/ }).tap();
    await player.getByRole("heading", { name: "Lore" }).waitFor();
    await sheet(player, "Journal").getByRole("button", { name: "Hide Journal" }).tap();
    await waitFor("the Journal hidden", async () => ((await sheetOpen(player, "Journal")) ? null : true));
    await editLore("The citadel fell at dusk.");
    await toolbar(player).getByRole("button", { name: /^Panels/ }).getByText("1 unread").waitFor();
    await toolbar(player).getByRole("button", { name: /^Panels/ }).tap();
    await player.getByText("The citadel fell at dusk.").waitFor();
    await waitFor("the page read once it shows", async () => ((await toolbar(player).getByRole("button", { name: /^Panels/ }).getByText("unread").count()) === 0 ? true : null));
    await sheet(player, "Journal").getByRole("button", { name: "Close Journal" }).tap();
  });

  // ------------------------------------------------ the very short mode (case 7)

  const modal = (page: Page) => page.locator('dialog[data-rvtt-sheet][aria-modal="true"]');

  /** Whether `inner` lies inside `outer`. */
  function inside(inner: Box, outer: Box): boolean {
    return inner.x >= outer.x - 0.5 && inner.y >= outer.y - 0.5 && inner.x + inner.width <= outer.x + outer.width + 0.5 && inner.y + inner.height <= outer.y + outer.height + 0.5;
  }

  async function expectHeaderButtons(page: Page, title: string, label: string): Promise<void> {
    const dialog = modal(page);
    const whole = await rect(dialog);
    const heading = await rect(dialog.locator(":scope > section > header h2"));
    const buttons = [dialog.getByRole("button", { name: "All panels" }), dialog.getByRole("button", { name: `Hide ${title}` }), dialog.getByRole("button", { name: `Close ${title}` })];
    const boxes: Box[] = [];
    for (const b of buttons) {
      const r = await rect(b);
      // At 130% the 44 px buttons draw 57 px wide and tall.
      assert.ok(r.width >= 44 && r.height >= 44, `${label}: ${await b.getAttribute("aria-label")} is ${r.width} x ${r.height}`);
      assert.ok(inside(r, whole), `${label}: ${await b.getAttribute("aria-label")} is inside the sheet`);
      assert.ok(!intersects(r, heading), `${label}: ${await b.getAttribute("aria-label")} meets the title`);
      for (const other of boxes) assert.ok(!intersects(r, other), `${label}: two of the header's buttons meet`);
      if (!(await waitFor("the header's button in reach", () => reachable(b), 3000).catch(() => false))) assert.fail(`${label}: ${await b.getAttribute("aria-label")} takes no tap: ${await whatTakes(b)}`);
      boxes.push(r);
    }
  }

  test("7. 480 x 320 at 130%: a Log line about a creature with an unbroken 80-letter name wraps inside the very short sheet's 241 px", async () => {
    await view(phone, phoneCdp, { width: 480, height: 320 }, { side: 47, bottom: 21 });
    await reloadAt(phone, 1.3);
    await startFight();
    const id = uuidv7();
    const name = "Q".repeat(80);
    await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name, x: 20, y: 2, disposition: "hostile", actor: { inline: actor(9) } } });
    await ops.send({ t: "actor.hp", target: { tokenId: id }, change: { kind: "damage", amount: 1 } });
    try {
      await openPanel(phone, "Chat");
      const dialog = modal(phone);
      await dialog.waitFor();
      const line = dialog.locator("li", { hasText: `The DM applied 1 damage to ${name}` });
      await line.waitFor();
      const fit = await line.evaluate((el) => {
        type El = { scrollWidth: number; clientWidth: number; getBoundingClientRect(): { left: number; right: number; width: number }; closest(s: string): El; querySelector(s: string): El };
        const li = el as unknown as El;
        const body = li.closest("[data-pane-body]");
        const text = li.querySelector("span");
        return {
          inner: body.clientWidth,
          lineOverflows: li.scrollWidth > li.clientWidth + 0.5,
          textOverflows: text.scrollWidth > text.clientWidth + 0.5,
          bodyScrolls: body.scrollWidth > body.clientWidth + 0.5,
          inside: li.getBoundingClientRect().right <= body.getBoundingClientRect().right + 0.5,
        };
      });
      // The body's own width inside its padding: the very short sheet's 241 px (docs/design/design-v1-layout-hierarchy.md 4.2) and the padding's 32.
      assert.ok(Math.abs(fit.inner - 32 - 241) <= 3, `the body is ${fit.inner - 32} px inside its padding`);
      assert.deepEqual({ lineOverflows: fit.lineOverflows, textOverflows: fit.textOverflows, bodyScrolls: fit.bodyScrolls, inside: fit.inside }, { lineOverflows: false, textOverflows: false, bodyScrolls: false, inside: true });
      await shots.take(phone, "layout-very-short-480x320-130-log-long-name");
    } finally {
      const close = modal(phone).getByRole("button", { name: "Close Chat" });
      if (await close.isVisible()) await close.click();
      await ops.send({ t: "token.delete", tokenId: id });
      await endFight();
    }
  });

  test("7. 480 x 320 at 130%: Initiative opens modal over the whole screen, its header and body in reach, Tab kept inside", async () => {
    await view(phone, phoneCdp, { width: 480, height: 320 }, { side: 47, bottom: 21 });
    await reloadAt(phone, 1.3);
    await startFight();
    await openPanel(phone, "Initiative");
    const dialog = modal(phone);
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute("aria-label"), "Initiative");
    assert.equal(await phone.getByRole("dialog", { name: "Initiative" }).count(), 1, "a dialog named by its panel");
    const whole = await rect(dialog);
    assert.deepEqual([Math.round(whole.x), Math.round(whole.y), Math.round(whole.width), Math.round(whole.height)], [0, 0, 480, 320], "over the whole screen");
    // No border, which at the screen's edges would frame nothing and took 2 px from a body this short (4.2: 169 px, the header's one row).
    const borders = await dialog.evaluate((el) => {
      const style = (globalThis as unknown as { getComputedStyle(el: unknown): Record<string, string> }).getComputedStyle(el);
      return [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth];
    });
    assert.deepEqual(borders, ["0px", "0px", "0px", "0px"], "the very short sheet draws no border");
    const bodyPx = (await rect(dialog.locator("[data-pane-body]"))).height / 1.3;
    assert.ok(bodyPx >= 169 - 0.5, `the body is ${bodyPx} px`);
    // Above the bars: what lies at the toolbar's middle and the top bar's is the sheet.
    const atBars = await phone.evaluate(() => {
      const w = globalThis as unknown as Dom;
      const sheetEl = w.document.querySelector('dialog[aria-modal="true"]')!;
      return [w.document.elementFromPoint(240, 310), w.document.elementFromPoint(240, 20)].every((el) => sheetEl.contains(el));
    });
    assert.equal(atBars, true, "the sheet lies over the top bar and the toolbar");
    await expectHeaderButtons(phone, "Initiative", "480 x 320 at 130%");
    const next = dialog.getByRole("button", { name: "Next turn", exact: true });
    // Once the dialog has settled in the top layer.
    if (!(await waitFor("Next in reach", () => reachable(next), 3000).catch(() => false))) assert.fail(`Next is not in view or takes no tap: ${await whatTakes(next)}`);
    for (let i = 0; i < 12; i++) {
      await phone.keyboard.press("Tab");
      const kept = await phone.evaluate(() => {
        const w = globalThis as unknown as Dom;
        return w.document.querySelector('dialog[aria-modal="true"]')!.contains(w.document.activeElement);
      });
      assert.equal(kept, true, `Tab ${i + 1} left the sheet`);
    }
    await shots.take(phone, "layout-very-short-480x320-130-initiative");
  });

  test("7. 480 x 320 at 130%: with a token and a check waiting, the dock's buttons join a stacked header, and the folded alerts speak inside the sheet", async () => {
    const dialog = modal(phone);
    await dialog.getByRole("button", { name: "Close Initiative" }).tap();
    await dialog.waitFor({ state: "detached" });
    await showCells(phone, phoneSocket.state!.scenes[run.sceneId]!.bounds, [phoneSocket.state!.tokens[run.goblin.id]!]);
    // Here the compact token bar covers the toolbar (docs/design/design-v1-bar-dock.md 1.4): the turn strip opens Initiative and leaves the bar as it is.
    const bar = await selectToken(phone, phoneSocket, run.goblin.id, "Goblin 1");
    await ops.send({ t: "actor.hp", target: { tokenId: run.hag.id }, change: { kind: "damage", amount: 1 } });
    await phone.locator('[data-alert="concentration"]').first().waitFor({ state: "attached" });
    await topBar(phone).getByRole("button", { name: /^Initiative, round/ }).tap();
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute("aria-label"), "Initiative");
    assert.equal(await bar.isHidden(), true, "the token bar folds while the sheet is over the screen");
    const show = dialog.getByRole("button", { name: "Show Goblin 1 actions" });
    const summary = dialog.getByRole("button", { name: /^Concentration save/ });
    await show.waitFor();
    await summary.waitFor();
    const heading = await rect(dialog.locator(":scope > section > header h2"));
    const back = await rect(dialog.getByRole("button", { name: "All panels" }));
    assert.ok(heading.y >= back.y + back.height - 1, "the header stacks: the title under its buttons");
    for (const b of [show, summary]) if (!(await waitFor("the dock's button in reach", () => reachable(b), 3000).catch(() => false))) assert.fail(`${await b.getAttribute("aria-label")} takes no tap: ${await whatTakes(b)}`);
    await expectHeaderButtons(phone, "Initiative", "480 x 320 at 130%, stacked");
    await shots.take(phone, "layout-very-short-480x320-130-stacked-header");
    // A new check arrives while the sheet is open: its words in a status region inside the dialog.
    const status = dialog.locator("[data-rvtt-fold-status]");
    await status.waitFor({ state: "attached" });
    assert.equal(await status.textContent(), "", "the region starts empty in its new place");
    await ops.send({ t: "actor.hp", target: { tokenId: run.hag.id }, change: { kind: "damage", amount: 1 } });
    await waitFor("the new check spoken inside the sheet", async () => (/Concentration save for Hag/.test((await status.textContent()) ?? "") ? true : null));
    assert.equal(await phone.getByRole("status").filter({ hasText: "Concentration save for Hag" }).count(), 1, "in the accessibility tree");
    // Escape closes it, and opened again, twice with no tap between: closed in the room's state with no modal left behind.
    await phone.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await bar.waitFor();
    await topBar(phone).getByRole("button", { name: /^Initiative, round/ }).tap();
    await dialog.waitFor();
    await phone.keyboard.press("Escape");
    await phone.keyboard.press("Escape");
    await sheet(phone, "Initiative").waitFor({ state: "detached" });
    assert.equal(await phone.locator('[aria-modal="true"]').count(), 0, "no element keeps aria-modal");
    assert.equal(await phone.evaluate(() => (globalThis as unknown as Dom).document.querySelectorAll("dialog[data-rvtt-sheet][open]").length), 0);
    await endFight();
  });

  test("7. 480 x 320 at 130%: a map layer that did not load, the connection banner and a toast show inside the sheet", async () => {
    // The height marks' code fails before it loads: its notice is a quiet one with the reload.
    consoles.phone.allow = [/HeightLayer/, /dynamically imported module/, /ERR_INTERNET_DISCONNECTED|ERR_FAILED|net::/, /WebSocket connection/];
    await phone.route("**/assets/HeightLayer-*.js", (route) => route.abort("internetdisconnected"));
    // The room's socket through a route, so the test can drop it: the browser's offline switch alone leaves an open socket open.
    let dropped = false;
    let live: { close(): Promise<void> } | null = null;
    await phone.routeWebSocket(/\/ws\?room=/, (ws) => {
      if (dropped) {
        void ws.close();
        return;
      }
      ws.connectToServer();
      live = ws;
    });
    await reloadAt(phone, 1.3);
    await phone.getByText("The height marks can't load while offline.").waitFor();
    await openPanel(phone, "Initiative");
    const dialog = modal(phone);
    await dialog.waitFor();
    const quiet = dialog.getByText("The height marks can't load while offline.");
    await quiet.waitFor();
    assert.equal(await reachable(dialog.locator('[data-rvtt-modal-slot="quiet"]').getByRole("button", { name: "Reload" })), true, "its Reload takes a tap inside the sheet");
    await shots.take(phone, "layout-very-short-quiet-notice-in-sheet");
    await phone.unroute("**/assets/HeightLayer-*.js");

    // Taken offline, the connection banner shows inside the sheet.
    await phoneContext.setOffline(true);
    dropped = true;
    await (live as { close(): Promise<void> } | null)?.close();
    // The socket notices within its ping's 10 s, and the banner shows 3 s later.
    await dialog.locator('[data-rvtt-modal-slot="connection"]').getByText(/^You are offline/).waitFor({ timeout: 30_000 });
    await shots.take(phone, "layout-very-short-offline-in-sheet");
    dropped = false;
    await phoneContext.setOffline(false);
    await phone.evaluate(() => (globalThis as unknown as { dispatchEvent(e: Event): void }).dispatchEvent(new Event("online")));
    await dialog.locator('[data-rvtt-modal-slot="connection"]').getByText(/^You are offline/).waitFor({ state: "detached", timeout: 30_000 });

    /*
     * A toast that arrives while the sheet shows, inside it, reachable and
     * read out: a whisper from Pat while the Log is closed. A refusal for
     * something gone, such as a whisper to a member another DM device just
     * removed, is a race the store answers with no toast (state/store.ts
     * isRace), so the whisper's own notice stands for every toast here.
     */
    const playerCookie = (await playerContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const pat = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: playerCookie });
    try {
      await pat.send({ t: "log.whisper", to: [phoneSocket.you!.memberId], text: "Behind you!" });
    } finally {
      pat.close();
    }
    const toast = dialog.locator('[data-rvtt-modal-slot="toasts"] [data-toast]');
    await toast.first().waitFor({ timeout: 10_000 });
    assert.equal(await reachable(toast.first()), true, "the toast takes a tap inside the sheet");
    // Read out from the toasts' status region, which speaks from inside the sheet while it shows (review FU22B-OP-3).
    await dialog.locator('[data-rvtt-modal-slot="status"] [data-rvtt-toast-status]').filter({ hasText: "Behind you!" }).waitFor({ state: "attached" });
    await shots.take(phone, "layout-very-short-toast-in-sheet");
    const text = "Behind you!";
    await dialog.getByRole("button", { name: "Close Initiative" }).tap();
    await dialog.waitFor({ state: "detached" });
    await phone.waitForTimeout(300);
    assert.equal(await phone.locator("[data-toast]").filter({ hasText: text }).count(), 0, "the toast went with the sheet, never shown again over the map");
    assert.equal(await phone.getByRole("status").filter({ hasText: text }).count(), 0, "the toast was said again over the map");
    await phone.unrouteAll();
    // The height marks' failed import stays failed for this page, so the next steps start from a fresh one.
    await reloadAt(phone, 1.3);
    consoles.phone.allow = [];
  });

  test("7. 480 x 320 at 130%: Hide takes the modal away at once, so the map's keys work, and Panels shows it modal again with its draft", async () => {
    await pickTool(phone, "Select");
    const before = phoneSocket.state!.tokens[run.goblin.id]!;
    await showCells(phone, phoneSocket.state!.scenes[run.sceneId]!.bounds, [phoneSocket.state!.tokens[run.goblin.id]!]);
    const bar = await selectToken(phone, phoneSocket, run.goblin.id, "Goblin 1");
    // The turn strip opens Initiative with the token still selected, and All panels leads to the Log.
    void bar;
    await startFight();
    await topBar(phone).getByRole("button", { name: /^Initiative, round/ }).tap();
    const dialog = modal(phone);
    await dialog.getByRole("button", { name: "All panels" }).tap();
    await phone.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).tap();
    await sheet(phone, "Chat").waitFor();
    await dialog.getByLabel(/^(Message|Whisper)$/).fill("Half a plan");
    await dialog.getByRole("button", { name: "Hide Chat" }).tap();
    await waitFor("the Log hidden", async () => ((await sheetOpen(phone, "Chat")) ? null : true));
    assert.deepEqual(await focused(phone), { tag: "button", role: null, name: "Panels" });
    assert.equal(await phone.locator('[aria-modal="true"]').count(), 0);
    await phone.keyboard.press("ArrowRight");
    await waitFor("the goblin nudged a square", () => (phoneSocket.state!.tokens[run.goblin.id]!.x === before.x + 1 ? true : null));
    await phone.keyboard.press("r");
    assert.equal(await toolbar(phone).getByRole("button", { name: "Ruler", exact: true }).getAttribute("aria-pressed"), "true", "R picks the Ruler");
    await phone.keyboard.press("Escape");
    await pickTool(phone, "Select");
    await phone.waitForTimeout(300);
    assert.equal(await phone.getByRole("dialog", { name: "Goblin 1 actions" }).count(), 0, "Escape let go of the goblin");
    await toolbar(phone).getByRole("button", { name: /^Panels/ }).tap();
    await dialog.waitFor();
    assert.equal(await dialog.getAttribute("aria-label"), "Chat");
    assert.equal(await dialog.getByLabel(/^(Message|Whisper)$/).inputValue(), "Half a plan", "the draft is kept");
    await dialog.getByRole("button", { name: "Close Chat" }).tap();
    await ops.send({ t: "token.move", tokenId: run.goblin.id, x: before.x, y: before.y });
    await endFight();
  });

  test("7. 480 x 320 at 130%: \"Your turn\" speaks inside a player's sheet", async () => {
    await view(player, playerCdp, { width: 480, height: 320 }, { side: 47, bottom: 21 });
    await reloadAt(player, 1.3);
    await endFight();
    await openPanel(player, "Chat");
    const dialog = modal(player);
    await dialog.waitFor();
    await startFight("thorn");
    const turn = dialog.locator('[role="status"][aria-live="assertive"]', { hasText: "Your turn" });
    await turn.waitFor();
    await shots.take(player, "layout-very-short-your-turn-in-sheet");
    await dialog.getByRole("button", { name: "Close Chat" }).tap();
    await endFight();
  });

  test("7. 480 x 320 at 130%: with Initiative open and scrolled, \"Your turn\" and a toast push the body down, each whole and clear of the round header", async () => {
    await view(player, playerCdp, { width: 480, height: 320 }, { side: 47, bottom: 21 });
    await reloadAt(player, 1.3);
    await startFight();
    await openPanel(player, "Initiative");
    const dialog = modal(player);
    await dialog.waitFor();
    const header = dialog.locator("[data-round-header]");
    await header.waitFor();
    const body = dialog.locator("[data-pane-body]");
    // To the order's end, where the round header sticks over the rows while the rule gives it room to.
    const scrollToEnd = () => dialog.locator("[data-round-section]").evaluate((el) => (el as unknown as { scrollIntoView(o: { block: string }): void }).scrollIntoView({ block: "end" }));
    await scrollToEnd();
    /** The notice shows whole and takes a tap, side by side with the round header, which shows whole too while it is stuck at the body's top. */
    const bothShow = async (notice: Locator, label: string) => {
      assert.equal(await reachable(notice), true, `${label} shows whole, nothing over it: ${await whatTakes(notice)}`);
      const h = await rect(header);
      assert.equal(intersects(await rect(notice), h), false, `${label} meets the round header`);
      const b = await rect(body);
      const sticky = await header.evaluate((el) => (globalThis as unknown as { getComputedStyle(el: unknown): { position: string } }).getComputedStyle(el).position === "sticky");
      if (sticky && h.y >= b.y - 1 && h.y + h.height <= b.y + b.height + 1) assert.equal(await reachable(header), true, `the round header is covered while ${label} shows: ${await whatTakes(header)}`);
    };

    await ops.send({ t: "encounter.next" });
    const turn = dialog.locator('[role="status"][aria-live="assertive"]', { hasText: "Your turn" });
    await turn.waitFor();
    await scrollToEnd();
    await bothShow(turn, "Your turn");
    await shots.take(player, "layout-very-short-your-turn-over-scrolled-initiative");

    // A whisper's notice, which goes through the same toasts as a refusal does.
    await ops.send({ t: "log.whisper", to: [run.patId], text: "Behind you!" });
    const toast = dialog.locator('[data-rvtt-modal-slot="toasts"] [data-toast]');
    await toast.first().waitFor({ timeout: 10_000 });
    await scrollToEnd();
    await bothShow(toast.first(), "the toast");
    await shots.take(player, "layout-very-short-toast-over-scrolled-initiative");
    await dialog.getByRole("button", { name: "Close Initiative" }).tap();
    await endFight();
  });

  test("7. a DM's \"view as a player\" at 480 x 320 at 130%: \"Viewing as Pat\" stands above the very short sheet, and its Exit leaves", async () => {
    await openPanel(phone, "DM");
    await openGroup(modal(phone), "Preview");
    await modal(phone).getByRole("button", { name: "View as Pat", exact: true }).tap();
    const preview = phone.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.waitFor();
    await preview.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
    await preview.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).tap();
    const inner = preview.locator('dialog[data-rvtt-sheet][aria-modal="true"][aria-label="Chat"]');
    await inner.waitFor();
    const exit = inner.getByRole("button", { name: "Exit", exact: true });
    await exit.waitFor();
    assert.equal(await reachable(exit), true, "Exit takes a tap above the sheet's content");
    assert.ok(inside(await rect(inner.getByText(/^Viewing as Pat/)), await rect(inner)));
    await shots.take(phone, "layout-very-short-preview-notice");
    await exit.tap();
    await preview.waitFor({ state: "detached" });
    await modal(phone).getByRole("button", { name: "Close DM" }).tap();
  });

  // An upright phone's bottom sheet turns modal only once it fills the screen, and the preview it stands in must stay under it (B52-OPUS-1).
  test("7. a DM's \"view as a player\" at 390 x 844: a sheet filled on Pat's page stands above the preview, with \"Viewing as Pat\" and its Exit", async () => {
    await view(phone, phoneCdp, { width: 390, height: 844 }, { top: 47, bottom: 34 });
    await reloadAt(phone, 1);
    await openPanel(phone, "DM");
    await openGroup(sheet(phone, "DM"), "Preview");
    await sheet(phone, "DM").getByRole("button", { name: "View as Pat", exact: true }).tap();
    const preview = phone.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.waitFor();
    await preview.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
    await preview.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).tap();
    const log = preview.locator('dialog[data-rvtt-sheet][aria-label="Chat"]');
    await log.waitFor();
    await log.getByRole("button", { name: "Expand sheet" }).focus();
    await phone.keyboard.press("Enter");
    await waitFor("the filled Log sheet modal", async () => ((await log.getAttribute("aria-modal")) === "true" ? true : null));
    const close = log.getByRole("button", { name: "Close Chat" });
    assert.equal(await reachable(close), true, `Close Log takes a tap above the preview: ${await whatTakes(close)}`);
    const exit = log.getByRole("button", { name: "Exit", exact: true });
    await exit.waitFor();
    assert.equal(await reachable(exit), true, `Exit takes a tap above the preview: ${await whatTakes(exit)}`);
    assert.ok(inside(await rect(log.getByText(/^Viewing as Pat/)), await rect(log)));
    await shots.take(phone, "layout-preview-filled-sheet-390x844");
    await exit.tap();
    await preview.waitFor({ state: "detached" });
    await sheet(phone, "DM").getByRole("button", { name: "Close DM" }).tap();
  });

  /*
   * At 844 x 390 and 667 x 375 at 130% the strip and a player's End turn
   * still fit the top bar, the room's name giving way first. At 480 x 320
   * at 100% they do not, and the band would leave a side sheet a body of
   * 83 px (section 8.1).
   */
  test("7. 480 x 320 at 100%: the turn band arriving with a player's own turn switches a side sheet to the very short mode on the same element, focus and draft kept, and back", async () => {
    run.roomName = "The Long Hall Beneath the Mountain of Kings";
    await ops.send({ t: "room.update", name: run.roomName });
    await view(player, playerCdp, { width: 480, height: 320 }, { side: 47, bottom: 21 });
    await reloadAt(player, 1);
    await openPanel(player, "Chat");
    const log = sheet(player, "Chat");
    assert.equal(await log.getAttribute("aria-modal"), null, "a side sheet with no band");
    await log.evaluate((el) => ((el as unknown as { marked: boolean }).marked = true));
    const field = log.getByLabel(/^(Message|Whisper)$/);
    await field.fill("On my way");
    await field.focus();
    await startFight("thorn");
    await waitFor("the very short mode", async () => ((await log.getAttribute("aria-modal")) === "true" ? true : null));
    assert.equal(await log.evaluate((el) => (el as unknown as { marked?: boolean }).marked === true), true, "the same element");
    assert.equal((await focused(player)).tag, "input", "the field keeps focus");
    assert.equal(await field.inputValue(), "On my way");
    await shots.take(player, "layout-band-switches-to-very-short");
    await endFight();
    await waitFor("the side mode again", async () => ((await log.getAttribute("aria-modal")) === null ? true : null));
    assert.equal(await log.evaluate((el) => (el as unknown as { marked?: boolean }).marked === true), true, "still the same element");
    assert.equal((await focused(player)).tag, "input");
    assert.equal(await field.inputValue(), "On my way");
    await log.getByRole("button", { name: "Close Chat" }).tap();
  });

  test("7. a change of mode saves no draft: a partial initiative and a partial Armor Class stay unsaved and in their fields, side to very short and back, and a fold closed over the kept draft saves it", async () => {
    // 480 x 380 leaves a side sheet a body even with the turn band, and 470 x 260 does not, so a resize switches the mode with the band in place.
    // The width changes too: a page only made shorter while a field has focus is the on-screen keyboard, which never changes the mode (features/device/layout.ts steadySize).
    const tall = { width: 480, height: 380 };
    const short = { width: 470, height: 260 };
    const insets = { side: 47, bottom: 21 };
    const modal = async (title: string, want: boolean) =>
      waitFor(`${title} ${want ? "in the very short mode" : "beside the map"}`, async () => (((await sheet(phone, title).getAttribute("aria-modal")) === "true") === want ? true : null));
    const initiativeOf = () => phoneSocket.state!.encounter!.entries.find((e) => e.id === run.goblin.entryId)!.value;
    const acOf = () => (phoneSocket.state!.tokens[run.goblin.id]!.actor as unknown as { inline: { ac: number } }).inline.ac;
    await view(phone, phoneCdp, tall, insets);
    await reloadAt(phone, 1);
    await startFight();

    await openPanel(phone, "Initiative");
    await modal("Initiative", false);
    await sheet(phone, "Initiative").getByRole("button", { name: /^Goblin 1 Initiative 18, tap to type it$/ }).tap();
    const editor = sheet(phone, "Initiative").getByRole("textbox", { name: "Goblin 1 Initiative", exact: true });
    await editor.fill("1");
    await view(phone, phoneCdp, short, insets);
    await modal("Initiative", true);
    assert.equal(await editor.count(), 1, "the editor stayed open");
    assert.deepEqual([(await focused(phone)).tag, await editor.inputValue()], ["input", "1"], "the editor keeps focus and its draft");
    assert.equal(initiativeOf(), 18, "the change of mode saved the draft");
    await phone.keyboard.type("2");
    await view(phone, phoneCdp, tall, insets);
    await modal("Initiative", false);
    assert.deepEqual([(await focused(phone)).tag, await editor.inputValue()], ["input", "12"], "back beside the map, the editor keeps focus and its draft");
    assert.equal(initiativeOf(), 18);
    await phone.keyboard.press("Enter");
    await waitFor("the initiative saved by Enter", async () => (initiativeOf() === 12 ? true : null));
    await sheet(phone, "Initiative").getByRole("button", { name: "Close Initiative" }).tap();

    await showCells(phone, phoneSocket.state!.scenes[run.sceneId]!.bounds, [phoneSocket.state!.tokens[run.goblin.id]!]);
    const bar = await selectToken(phone, phoneSocket, run.goblin.id, "Goblin 1");
    await (await barControl(bar, "Details")).tap();
    await modal("Token", false);
    const stats = sheet(phone, "Token").getByRole("button", { name: "Stats", exact: true });
    if ((await stats.getAttribute("aria-expanded")) === "false") await stats.tap();
    const ac = sheet(phone, "Token").getByRole("textbox", { name: "Armor Class", exact: true });
    await ac.fill("1");
    await view(phone, phoneCdp, short, insets);
    await modal("Token", true);
    assert.deepEqual([(await focused(phone)).name, await ac.inputValue()], ["Armor Class", "1"], "the field keeps focus and its draft");
    assert.equal(acOf(), 15, "the change of mode saved the draft");
    await phone.keyboard.type("7");
    await view(phone, phoneCdp, tall, insets);
    await modal("Token", false);
    assert.deepEqual([(await focused(phone)).name, await ac.inputValue()], ["Armor Class", "17"]);
    assert.equal(acOf(), 15);
    await phone.keyboard.press("Enter");
    await waitFor("the Armor Class saved by Enter", async () => (acOf() === 17 ? true : null));
    await ac.fill("15");
    await ac.press("Enter");
    await waitFor("the Armor Class put back", async () => (acOf() === 15 ? true : null));
    // Kept through a change of mode, a draft is saved when a fold closes over it (docs/design/design-v1-token-panel.md 3.5).
    await ac.fill("1");
    await view(phone, phoneCdp, short, insets);
    await modal("Token", true);
    assert.equal(acOf(), 15, "the change of mode saved the draft");
    await stats.tap();
    await waitFor("the draft saved by the fold that closed over it", async () => (acOf() === 1 ? true : null));
    await stats.tap();
    await ac.fill("15");
    await ac.press("Enter");
    await waitFor("the Armor Class put back again", async () => (acOf() === 15 ? true : null));
    await view(phone, phoneCdp, tall, insets);
    await modal("Token", false);
    await sheet(phone, "Token").getByRole("button", { name: "Close Token" }).tap();
    await sheet(phone, "Token").waitFor({ state: "detached" });
    if (await bar.isVisible()) await phone.keyboard.press("Escape");
    await endFight();
  });

  // ------------------------------------------------ the hierarchy moves (case 9)

  test("9. the DM's toolbar has the play tools first with Fog fourth, a divider, then the setup tools, and a player's order is as before", async () => {
    const names = (page: Page) => toolbar(page).locator("button[aria-label]").evaluateAll((els) => els.map((el) => (el as unknown as DomEl).getAttribute("aria-label")));
    assert.deepEqual((await names(desk)).filter((n) => n !== "Panels"), ["Select", "Ruler", "Area", "Fog", "Draw", "Ping", "Add token", "Pin", "Trap", "Map builder", "Line up grid"]);
    const divider = await toolbar(desk).locator("[data-rvtt-divider]").evaluate((el) => (el as unknown as { nextElementSibling: DomEl | null }).nextElementSibling?.getAttribute("aria-label"));
    assert.equal(divider, "Add token", "the divider stands before the first setup tool");
    assert.deepEqual((await names(player)).filter((n) => n !== "Panels"), ["Select", "Ruler", "Area", "Draw", "Ping"]);
    assert.equal(await toolbar(player).locator("[data-rvtt-divider]").count(), 0);
  });

  test("9. Undo and Redo sit in the DM's top bar with a mouse, and the DM panel has no Undo of its own", async () => {
    await view(desk, deskCdp, { width: 1280, height: 800 });
    for (const name of ["Undo", "Redo"]) assert.equal(await topBar(desk).getByRole("button", { name, exact: true }).isVisible(), true, `${name} in the top bar`);
    assert.equal(await topBar(desk).getByLabel("Map phase").isVisible(), true, "the Phase menu fits a 1280 px row");
    assert.equal(await topBar(desk).getByRole("button", { name: "Full screen", exact: true }).isVisible(), true, "and Full screen beside it");
    if (await sidePanel(desk).isHidden()) await toolbar(desk).getByRole("button", { name: "Panels" }).click();
    await openSideTab(desk, "DM");
    const panel = desk.getByRole("tabpanel", { name: "DM" });
    await panel.getByRole("switch", { name: "Follow me" }).waitFor();
    assert.equal(await panel.getByRole("heading", { name: "Undo", exact: true }).count(), 0);
    assert.equal(await panel.getByRole("button", { name: "Undo", exact: true }).count(), 0);
  });

  test("9. at 900 x 800 with a two-phase scene in a fight, the DM's row gives way: the chip to its dot, then the Phase menu, and nothing overflows", async () => {
    await startFight();
    await view(desk, deskCdp, { width: 900, height: 800 });
    await desk.waitForTimeout(400);
    const row = topBar(desk).locator("> div").first();
    // As the row's own check counts it: the last button tucks into the bar's padding by a negative margin, which is room the row has.
    const fits = await row.evaluate((el) => {
      const e = el as unknown as DomEl & { lastElementChild: DomEl | null };
      const w = globalThis as unknown as { getComputedStyle(el: unknown): { marginRight: string } };
      const tuck = e.lastElementChild ? Math.max(0, -parseFloat(w.getComputedStyle(e.lastElementChild).marginRight) || 0) : 0;
      return e.scrollWidth - e.clientWidth - tuck;
    });
    assert.ok(fits <= 0, `the row overflows by ${fits} px`);
    // Search gives way to its icon first, and never leaves the bar from 900 px up (docs/design/design-v1-qol.md 4, The give-way).
    assert.equal(await topBar(desk).locator('[data-search-open="bar"]').getAttribute("data-search-form"), "icon", "Search is its icon");
    assert.equal(await topBar(desk).locator('[data-chip="dm"][data-chip-form="dot"]').isVisible(), true, "the DM chip shows its dot");
    assert.equal(await topBar(desk).getByLabel("Map phase").count(), 0, "the Phase menu left the bar");
    // Full screen leaves before the Phase menu, and Menu, This device and W still reach it.
    assert.equal(await topBar(desk).getByRole("button", { name: "Full screen", exact: true }).count(), 0, "Full screen left the bar");
    // Once Isometric is offered the gaps narrow next. The turn chip's Next and Search's icon now share the row, so View folds into the Menu too, before the turn chip's name gives way (docs/design/design-v1-qol.md 4, The give-way, steps 10 and 11).
    assert.equal(await topBar(desk).getByRole("button", { name: /^View: / }).count(), 0, "the View button folded into the Menu");
    // Beside Chat's button the turn chip's name is cut and never goes: Redo leaves for it, and 60 px more bring Redo back (LP122B-BAR-2).
    const turnName = topBar(desk).locator("[data-rvtt-strip-name]");
    const redo = topBar(desk).getByRole("button", { name: "Redo", exact: true });
    const named = () => turnName.evaluate((el) => ((el as unknown as { querySelector(s: string): { textContent: string } | null }).querySelector(":scope > [aria-hidden]") ?? (el as unknown as { textContent: string })).textContent);
    for (let width = 900; width <= 924; width += 4) {
      await view(desk, deskCdp, { width, height: 800 });
      assert.match(await named(), /^[A-Z][a-z]/, `the turn chip names the creature at ${width} px`);
    }
    await view(desk, deskCdp, { width: 900, height: 800 });
    assert.equal(await redo.count(), 0, "Redo left the bar");
    // Chat's button tucks into the bar's padding, so all three stay inside the top bar's own box, short of the side panel.
    const bar = await box(topBar(desk));
    for (const target of [topBar(desk).getByRole("button", { name: /^Chat/ }), topBar(desk).getByRole("button", { name: "Fit the map to the screen" }), topBar(desk).getByRole("button", { name: /^Initiative, round/ })]) {
      const b = await box(target);
      assert.ok(b.x >= bar.x - 1 && b.x + b.width <= bar.x + bar.width + 1, `${await target.getAttribute("aria-label")} is inside the top bar`);
    }
    await shots.take(desk, "layout-desk-900-top-bar");
    await view(desk, deskCdp, { width: 960, height: 800 });
    await waitFor("Redo back at 960 px", async () => ((await redo.isVisible()) ? true : null), 5_000);
    await endFight();
    await view(desk, deskCdp, { width: 1280, height: 800 });
  });

  test("9. at 900 x 800 in a fight with a long active name and the players' screens black, narrow gaps alone do not fit: View folds into the side panel's Menu, and a widening that brings it back hands focus to the Menu's tab", async () => {
    await startFight();
    const goblinName = deskSocket.state!.tokens[run.goblin.id]!.name;
    await ops.send({ t: "view.blackout", blackout: true });
    try {
      // The compact blackout badge now fits where the DM dot did. A longer turn name still requires View to fold.
      await ops.send({ t: "token.update", tokenId: run.goblin.id, patch: { name: "Goblin captain 1" } });
      await view(desk, deskCdp, { width: 900, height: 800 });
      await topBar(desk).locator('[data-chip="dm"][data-chip-form="eye"]').waitFor();
      const viewButton = topBar(desk).getByRole("button", { name: /^View: / });
      await waitFor("the View button folded into the Menu", async () => ((await viewButton.count()) === 0 ? true : null));
      if (await sidePanel(desk).isHidden()) await toolbar(desk).getByRole("button", { name: "Panels" }).click();
      await openSideTab(desk, "Menu");
      const menu = desk.getByRole("tabpanel", { name: sideTabName("Menu") });
      const row = menu.getByRole("button", { name: /^View/ });
      await row.click();
      const sheet = desk.getByRole("dialog", { name: "View" });
      await sheet.waitFor();
      await shots.take(desk, "layout-desk-900-blackout-view-from-menu");

      await view(desk, deskCdp, { width: 1280, height: 800 });
      await viewButton.waitFor();
      await sheet.waitFor({ state: "detached" });
      // The side panel draws no title, so focus, which was in the sheet, goes to the tab that names the Menu, never to the page under it (ISO5P2-ASTRA-01).
      const label = await menu.getAttribute("aria-labelledby");
      await waitFor("focus on the Menu's tab", () =>
        desk.evaluate((id) => {
          const active = (globalThis as unknown as { document: { activeElement: { id?: string } | null } }).document.activeElement;
          return active?.id === id ? true : null;
        }, label),
      );
    } finally {
      await ops.send({ t: "token.update", tokenId: run.goblin.id, patch: { name: goblinName } });
      await ops.send({ t: "view.blackout", blackout: false });
      await endFight();
      await view(desk, deskCdp, { width: 1280, height: 800 });
    }
  });

  /** The tooltips on show, their words. */
  const tips = (page: Page) => page.locator('[role="tooltip"]:popover-open').evaluateAll((els) => els.map((el) => ((el as unknown as DomEl).textContent ?? "").trim()));

  /** Each tool as the toolbar draws it: the word under its icon, or "" for the icon alone, whether that word is cut, and the button's box. */
  function toolsDrawn(page: Page): Promise<{ word: string; cut: boolean; x: number; width: number; right: number }[]> {
    return toolbar(page)
      .locator("[data-tool]")
      .evaluateAll((els) =>
        els.map((el) => {
          const e = el as unknown as DomEl;
          const words = Array.from(e.querySelectorAll("span")).filter((w) => w.getAttribute("aria-hidden") !== "true" && w.querySelector("svg, span") === null && (w.textContent ?? "").trim() !== "");
          const r = e.getBoundingClientRect() as unknown as { left: number; width: number };
          return { word: (words[0]?.textContent ?? "").trim(), cut: words.some((w) => w.scrollWidth > w.clientWidth + 1), x: r.left, width: r.width, right: r.left + r.width };
        }),
      );
  }

  test("fd-11a. a computer's toolbar draws every tool's name where all of them fit and its icons alone where they do not, as wide as it measured them, and no panel that opens moves it", async () => {
    const names = ["Select", "Ruler", "Area", "Fog", "Draw", "Ping", "Add", "Pin", "Trap", "Builder", "Grid"];
    try {
      for (const [size, named] of [
        [{ width: 1440, height: 900 }, true],
        [{ width: 1024, height: 768 }, true],
        [{ width: 900, height: 700 }, false],
      ] as const) {
        const at = `${size.width} x ${size.height}`;
        await view(desk, deskCdp, size);
        if (await sidePanel(desk).isHidden()) await toolbar(desk).getByRole("button", { name: "Panels" }).click();
        await openSideTab(desk, "Initiative");
        const drawn = await toolsDrawn(desk);
        assert.deepEqual(drawn.map((t) => t.word), named ? names : names.map(() => ""), `${at}: the names`);
        assert.ok(!drawn.some((t) => t.cut), `${at}: a name is cut: ${JSON.stringify(drawn)}`);
        const nav = await rect(toolbar(desk));
        if (named) {
          const measured = await rect(toolbar(desk).locator("[data-tool-names]"));
          const width = drawn.at(-1)!.right - drawn[0]!.x;
          assert.ok(Math.abs(width - measured.width) <= 0.5, `${at}: the row is ${width} px and measured ${measured.width}`);
          assert.ok(drawn.at(-1)!.right <= nav.x + nav.width, `${at}: the row leaves the map`);
        }
        for (const title of ["Encounters", "Dice", "Menu", "Initiative"]) {
          await openSideTab(desk, title);
          assert.deepEqual(await toolsDrawn(desk), drawn, `${at}: ${title} moved a tool`);
        }
        await shots.take(desk, `layout-fd-11-toolbar-${size.width}x${size.height}`);
      }
      // With the side panel hidden the map is wide enough for the names, Panels' own among them.
      await desk.getByRole("button", { name: "Hide panels" }).click();
      await waitFor("the names on a wider map", async () => ((await toolsDrawn(desk)).every((t) => t.word !== "") ? true : null));
      await toolbar(desk).getByRole("button", { name: "Panels" }).click();
      await waitFor("the icons alone again", async () => ((await toolsDrawn(desk)).every((t) => t.word === "") ? true : null));
    } finally {
      await view(desk, deskCdp, { width: 1280, height: 800 });
    }
  });

  test("fd-11b. on a computer the keyboard's focus on a named tool shows its name with its key, clear of the next tool, Escape puts it away and nothing else, and a click shows none", async () => {
    await view(desk, deskCdp, { width: 1440, height: 900 });
    try {
      await pickTool(desk, "Select");
      const t = deskSocket.state!.tokens[run.goblin.id]!;
      const at = await pagePoint(desk, deskSocket.state!.scenes[run.sceneId]!.bounds, { x: t.x + 0.5, y: t.y + 0.5 });
      await desk.mouse.click(at.x, at.y);
      const bar = desk.getByRole("dialog", { name: / actions$/ });
      await bar.waitFor();
      await toolbar(desk).locator('[data-tool="area"]').focus();
      await desk.waitForTimeout(400);
      assert.deepEqual(await tips(desk), [], "focus the page moved by itself shows no name");
      await desk.keyboard.press("Tab");
      await waitFor("Fog's name and key", async () => ((await tips(desk)).join() === "Fog (F)" ? true : null), 2_000);
      const tip = await box(desk.locator('[role="tooltip"]:popover-open'));
      const next = await box(toolbar(desk).locator('[data-tool="draw"]'));
      assert.ok(tip.y + tip.height <= next.y || tip.x + tip.width <= next.x, "the name covers the next tool");
      await shots.take(desk, "layout-fd-11-focus-fog");
      await desk.keyboard.press("Escape");
      await waitFor("the name gone", async () => ((await tips(desk)).length === 0 ? true : null), 2_000);
      assert.equal(await bar.isVisible(), true, "the same Escape closed the token's window too");
      assert.equal((await focused(desk)).name, "Fog", "focus stays on Fog");
      await desk.keyboard.press("Escape");
      await bar.waitFor({ state: "detached" });

      await toolbar(desk).locator('[data-tool="ruler"]').click();
      await desk.mouse.move(700, 400);
      await desk.waitForTimeout(800);
      assert.deepEqual(await tips(desk), [], "a click left a name on show");
    } finally {
      await pickTool(desk, "Select");
      await view(desk, deskCdp, { width: 1280, height: 800 });
    }
  });

  /** Moves focus to a control by the keyboard alone, from the stop after it, so its name shows as it does for a person who tabs there. */
  async function tabTo(page: Page, target: Locator, name: string): Promise<void> {
    await target.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await waitFor(`"${name}" on show`, async () => ((await tips(page)).join() === name ? true : null), 2_000);
  }

  /** Clicks a token and waits for its window, which the next Escape closes. */
  async function openTokenWindow(page: Page, socket: SocketWatch, tokenId: string): Promise<Locator> {
    const t = socket.state!.tokens[tokenId]!;
    const at = await pagePoint(page, socket.state!.scenes[run.sceneId]!.bounds, { x: t.x + 0.5, y: t.y + 0.5 });
    await page.mouse.click(at.x, at.y);
    const bar = page.getByRole("dialog", { name: / actions$/ });
    await bar.waitFor();
    return bar;
  }

  test("fd-11c. a tool with no key whose name comes to stand under its icon while the keyboard's focus is on it lets its tooltip go: the next Escape closes the token's window, and its icon alone names itself on hover again", async () => {
    // Fog on R leaves the Ruler with no key, so the word under its icon says all its tooltip would.
    await desk.evaluate(() => localStorage.setItem("rvtt.keys", JSON.stringify({ v: 1, keys: { "tool:fog": "r" } })));
    const alone = { width: 900, height: 700 };
    const named = { width: 1440, height: 900 };
    const word = async () => (await toolsDrawn(desk))[1]!.word;
    try {
      await view(desk, deskCdp, alone);
      await reloadAt(desk, 1);
      if (await sidePanel(desk).isHidden()) await toolbar(desk).getByRole("button", { name: "Panels" }).click();
      await pickTool(desk, "Select");
      const ruler = toolbar(desk).locator('[data-tool="ruler"]');
      const bar = await openTokenWindow(desk, deskSocket, run.goblin.id);
      await tabTo(desk, ruler, "Ruler");
      await view(desk, deskCdp, named);
      await waitFor("the Ruler's word", async () => ((await word()) === "Ruler" ? true : null));
      await waitFor("no tooltip beside it", async () => ((await tips(desk)).length === 0 ? true : null), 2_000);
      assert.equal((await focused(desk)).name, "Ruler", "focus stays on the Ruler");
      await desk.keyboard.press("Escape");
      await bar.waitFor({ state: "detached", timeout: 3_000 });

      await view(desk, deskCdp, alone);
      await waitFor("the icon alone", async () => ((await word()) === "" ? true : null));
      await tabTo(desk, ruler, "Ruler");
      await view(desk, deskCdp, named);
      await waitFor("the Ruler's word again", async () => ((await word()) === "Ruler" ? true : null));
      await view(desk, deskCdp, alone);
      await waitFor("the icon alone again", async () => ((await word()) === "" ? true : null));
      await ruler.hover();
      await waitFor("the Ruler's name on hover", async () => ((await tips(desk)).join() === "Ruler" ? true : null), 2_000);
    } finally {
      await desk.mouse.move(400, 300);
      await desk.evaluate(() => localStorage.removeItem("rvtt.keys"));
      await view(desk, deskCdp, { width: 1280, height: 800 });
      await reloadAt(desk, 1);
    }
  });

  test("fd-11d. an Escape held down on a dialog's Close closes the name the keyboard's focus shows there and not the dialog, and the next press closes the dialog", async () => {
    await view(desk, deskCdp, { width: 1280, height: 800 });
    await pickTool(desk, "Select");
    await desk.keyboard.press("?");
    const sheet = desk.getByRole("dialog", { name: "Shortcuts" });
    await sheet.waitFor();
    try {
      const close = sheet.getByRole("button", { name: /^Close/ });
      await tabTo(desk, close, (await close.getAttribute("aria-label"))!);
      // Each press down without a lift between is a held key's repeat.
      for (let i = 0; i < 6; i++) await desk.keyboard.down("Escape");
      await desk.waitForTimeout(300);
      assert.deepEqual(await tips(desk), [], "the first of them closed the name");
      assert.equal(await sheet.isVisible(), true, "a held Escape closed the dialog too");
      await desk.keyboard.up("Escape");
      await desk.keyboard.press("Escape");
      await sheet.waitFor({ state: "detached", timeout: 3_000 });
    } finally {
      await desk.keyboard.up("Escape");
      if (await sheet.isVisible()) await desk.keyboard.press("Escape");
    }
  });

  test("fd-12a. a wide top bar shows words beside View, Fit the map and Find my token, a long room name takes Find my token's first and stands whole, and a fight takes every word before Search or a chip gives way", async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await playerContext.storageState() });
    try {
      const page = await context.newPage();
      const watch = new ConsoleWatch("player at a computer");
      watch.attach(page);
      const rename = async (name: string) => {
        await ops.send({ t: "room.update", name });
        await page.getByRole("heading", { level: 1, name, exact: true }).waitFor();
        await page.waitForTimeout(200);
      };
      await ops.send({ t: "room.update", name: "Crypt" });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      const words = () =>
        topBar(page)
          .locator("button")
          .evaluateAll((els) => els.map((el) => ((el as unknown as DomEl).textContent ?? "").trim()).filter((w) => ["Find my token", "View", "Fit the map"].includes(w)));
      const nameCut = () => topBar(page).locator("h1").evaluate((el) => (el as unknown as DomEl).scrollWidth - (el as unknown as DomEl).clientWidth);
      const searchForm = () => topBar(page).locator('[data-search-open="bar"]').getAttribute("data-search-form");
      const settled = (what: string, want: readonly string[]) => waitFor(what, async () => ((await words()).join() === want.join() ? true : null), 5_000);

      await settled("every word beside its icon", ["Find my token", "View", "Fit the map"]);
      assert.equal(await topBar(page).getByRole("button", { name: "Full screen", exact: true }).textContent(), "", "Full screen draws its icon alone");
      // Each name begins with the words on show, so a voice command by them finds the button.
      for (const [name, shown] of [["Find my token", "Find my token"], [/^View: /, "View"], ["Fit the map to the screen", "Fit the map"]] as const) {
        assert.equal(await topBar(page).getByRole("button", { name, exact: true }).textContent(), shown);
      }
      await shots.take(page, "layout-fd-12-words");

      await rename("Crypt of the Ash Abbot");
      await settled("Find my token's words gone for the long name", ["View", "Fit the map"]);
      assert.equal(await nameCut(), 0, "the long name stands whole");
      assert.equal(await searchForm(), "field", "Search keeps its field");
      await shots.take(page, "layout-fd-12-long-name");
      await rename("Crypt");
      await settled("the words back with a short name", ["Find my token", "View", "Fit the map"]);

      // Narrower and narrower in a fight: a word never stands beside a part that has given way.
      await startFight("thorn");
      for (const width of [1440, 1360, 1280, 1200, 1120, 1040, 960, 900]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(250);
        const left = await words();
        assert.ok(!left.includes("Find my token") || left.length === 3, `${width}: Find my token's words outlast another's: ${left.join(", ")}`);
        assert.ok(!left.includes("Fit the map") || left.includes("View"), `${width}: Fit the map's words outlast View's: ${left.join(", ")}`);
        if (left.length > 0) assert.equal(await searchForm(), "field", `${width}: Search gave way before ${left.join(" and ")}`);
        const row = await topBar(page).locator("> div").first().evaluate((el) => (el as unknown as DomEl).scrollWidth - (el as unknown as DomEl).clientWidth);
        assert.ok(row <= 8, `${width}: the row overflows by ${row} px`);
      }
      assert.deepEqual(await words(), [], "at 900 no word is left");
      assert.deepEqual(watch.errors, [], "the page logged errors");
    } finally {
      await endFight();
      await ops.send({ t: "room.update", name: run.roomName });
      await context.close();
    }
  });

  test("fd-12c. a top bar button that gets its words while the keyboard's focus shows its name lets the name go: the next Escape closes the token's window, and its icon alone names itself on hover again", async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await playerContext.storageState() });
    try {
      const page = await context.newPage();
      const socket = new SocketWatch("player at a computer");
      await socket.attach(context, page);
      const find = topBar(page).getByRole("button", { name: "Find my token", exact: true });
      const rename = async (name: string, words: string) => {
        await ops.send({ t: "room.update", name });
        await waitFor(`Find my token drawn as "${words}"`, async () => ((await find.textContent()) === words ? true : null), 5_000);
      };
      const long = "Crypt of the Ash Abbot one-shot";
      await ops.send({ t: "room.update", name: long });
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      await waitFor("Pat's snapshot", () => socket.state?.tokens[run.thorn.id] ?? null);
      await rename(long, "");

      const bar = await openTokenWindow(page, socket, run.thorn.id);
      await tabTo(page, find, "Find my token");
      await rename("Crypt", "Find my token");
      await waitFor("no tooltip beside the words", async () => ((await tips(page)).length === 0 ? true : null), 2_000);
      assert.equal((await focused(page)).name, "Find my token", "focus stays on the button");
      await page.keyboard.press("Escape");
      await bar.waitFor({ state: "detached", timeout: 3_000 });

      await rename(long, "");
      await tabTo(page, find, "Find my token");
      await rename("Crypt", "Find my token");
      await rename(long, "");
      await find.hover();
      await waitFor("the name on hover", async () => ((await tips(page)).join() === "Find my token" ? true : null), 2_000);
    } finally {
      await ops.send({ t: "room.update", name: run.roomName });
      await context.close();
    }
  });

  test("fd-12b. on a phone a tap on Find my token or Fit the map does it and shows its name for a moment, and a tap on View opens it with none", async () => {
    await view(player, playerCdp, { width: 390, height: 844 }, { top: 47, bottom: 34 });
    await reloadAt(player, 1);
    for (const name of ["Find my token", "Fit the map to the screen"]) {
      const before = await readCamera(player);
      await topBar(player).getByRole("button", { name, exact: true }).tap();
      await waitFor(`${name} shown as it acts`, async () => ((await tips(player)).join() === name ? true : null), 1_000);
      await waitFor(`${name} to move the map`, async () => (JSON.stringify(await readCamera(player)) !== JSON.stringify(before) ? true : null), 3_000);
      if (name === "Find my token") await shots.take(player, "layout-fd-12-tap-find");
      await waitFor(`${name} gone again`, async () => ((await tips(player)).length === 0 ? true : null), 4_000);
    }
    await topBar(player).getByRole("button", { name: /^View: / }).tap();
    await player.getByRole("dialog", { name: "View" }).waitFor();
    assert.deepEqual(await tips(player), [], "View's own sheet names it");
    await player.keyboard.press("Escape");
    await player.getByRole("dialog", { name: "View" }).waitFor({ state: "detached" });
  });

  /** The tool's line: its words, its height in the screen's px, the lines its words take, and whether it ends in an ellipsis. */
  function toolLine(page: Page, tool: string): Promise<{ words: string; height: number; lines: number; cut: boolean }> {
    return options(page, tool)
      .locator('[data-options-line="shown"]')
      .evaluate((el) => {
        const words = (el as unknown as DomEl).querySelector("[data-options-words]")!;
        const range = (globalThis as unknown as { document: { createRange(): { selectNodeContents(n: unknown): void; getClientRects(): ArrayLike<{ top: number }> } } }).document.createRange();
        range.selectNodeContents(words);
        return {
          words: (words.textContent ?? "").trim(),
          height: (el as unknown as DomEl).getBoundingClientRect().height,
          lines: new Set(Array.from(range.getClientRects(), (r) => Math.round(r.top))).size,
          cut: words.scrollWidth > words.clientWidth + 1 || words.scrollHeight > words.clientHeight + 1,
        };
      });
  }

  test("fd-13. at 320 x 568 at 130% a tool's hint and Fog's warning wrap whole, and the map holds still as the Ruler's hint becomes a drag's one-line reading", async () => {
    const fogWas = phoneSocket.state!.scenes[run.sceneId]!.fogEnabled;
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { fogEnabled: false } });
    await view(phone, phoneCdp, { width: 320, height: 568 });
    await reloadAt(phone, 1.3);
    try {
      for (const [tool, words] of [
        ["Add token", "Pick a blank token, a monster or a character, then tap the map."],
        ["Fog", "Fog is off for this scene, so players see all of it."],
      ] as const) {
        await pickTool(phone, tool);
        const line = await waitFor(`${tool}'s line`, async () => ((await options(phone, tool).locator('[data-options-line="shown"]').count()) > 0 ? toolLine(phone, tool) : null));
        assert.equal(line.words, words);
        assert.ok(line.lines >= 2 && !line.cut, `${tool}: ${JSON.stringify(line)}`);
        const row = await foot(phone, tool);
        assert.ok(row.line !== null && row.line < row.row, `${tool}: the line stands above its row`);
        await shots.take(phone, `layout-fd-13-${tool.replace(" ", "-").toLowerCase()}`);
      }
      await pickTool(phone, "Ruler");
      await phone.getByRole("button", { name: "Fit the map to the screen" }).tap();
      const bounds = phoneSocket.state!.scenes[run.sceneId]!.bounds;
      const from = await pagePoint(phone, bounds, { x: 1.5, y: 1.5 });
      const to = await pagePoint(phone, bounds, { x: bounds.w - 3.5, y: 1.5 });
      const hint = await toolLine(phone, "Ruler");
      assert.ok(hint.lines >= 2 && !hint.cut, `the Ruler's hint: ${JSON.stringify(hint)}`);
      const still = await readCamera(phone);
      const touches = new Touches(phoneCdp);
      await touches.start([from]);
      for (let i = 1; i <= 10; i++) await touches.move([{ x: from.x + ((to.x - from.x) * i) / 10, y: from.y }], 30);
      const reading = await waitFor("the drag's reading", async () => {
        const now = await toolLine(phone, "Ruler");
        return / ft/.test(now.words) ? now : null;
      });
      assert.equal(reading.lines, 1, `the reading keeps one line: ${JSON.stringify(reading)}`);
      assert.ok(reading.height < hint.height, "the line itself grew shorter, so the map had a reason to move");
      await phone.waitForTimeout(200);
      assert.deepEqual(await readCamera(phone), still, "the map moved under the finger");
      await shots.take(phone, "layout-fd-13-ruler-drag");
      await touches.end();
      await phone.waitForTimeout(300);
      assert.deepEqual(await readCamera(phone), still, "the map moved as the finger lifted");
    } finally {
      await pickTool(phone, "Select");
      await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { fogEnabled: fogWas } });
      await view(phone, phoneCdp, { width: 844, height: 390 });
      await reloadAt(phone, 1);
    }
  });

  test("9. the Panels list in play order for both roles, with the DM's groups labeled", async () => {
    await view(phone, phoneCdp, { width: 390, height: 844 }, { top: 47, bottom: 34 });
    await reloadAt(phone, 1);
    await view(player, playerCdp, { width: 390, height: 844 }, { top: 47, bottom: 34 });
    await reloadAt(player, 1);
    const list = async (page: Page) => {
      await toolbar(page).getByRole("button", { name: /^Panels/ }).tap();
      const region = page.getByRole("region", { name: "Panels" });
      await region.waitFor();
      const items = await region.getByRole("list", { name: "Panels" }).evaluate((ul) =>
        Array.from((ul as unknown as DomEl).querySelectorAll(":scope > li")).map((li) => {
          const heading = li.querySelector("h2, h3, h4");
          if (heading) return `# ${heading.textContent?.trim() ?? ""}`;
          if (li.hasAttribute("aria-hidden")) return "---";
          // A tile's unread badge reads "1" and, hidden, "1 unread" after its name.
          return (li.querySelector("button")?.textContent ?? "").replace(/\d+ unread$/, "").trim();
        }),
      );
      await region.getByRole("button", { name: "Close Panels" }).tap();
      return items;
    };
    // Chat has its button in the top bar, so its entry stands beside Menu, and Dice comes before the Journal (docs/design/design-v1-dice.md 8.1).
    assert.deepEqual(await list(phone), ["# In play", "Token", "Initiative", "Party", "Dice", "Journal", "Areas", "# Run the table", "DM", "Scenes", "Sound", "Time", "# Prepare", "Monsters", "Encounters", "Characters", "Outliner", "Library", "---", "Chat", "Menu"]);
    assert.deepEqual(await list(player), ["Token", "Initiative", "Dice", "Characters", "Journal", "Areas", "Outliner", "Library", "Chat", "Menu"]);
  });

  // ------------------------------------------------ the bar dock review's follow-ups in the notices and modal layers

  test("follow-up: a roll card that arrives at a phone's foot while the alerts are open over the screen is inert under them", async () => {
    await view(player, playerCdp, { width: 480, height: 320 }, { side: 47, bottom: 21 });
    await reloadAt(player, 1.3);
    await endFight();
    await pickTool(player, "Ruler");
    await ops.send({ t: "actor.effect.add", target: { tokenId: run.thorn.id }, effect: { id: uuidv7(), key: "concentrating", spell: "Bless" } });
    await ops.send({ t: "actor.hp", target: { tokenId: run.thorn.id }, change: { kind: "damage", amount: 1 } });
    const row = player.getByRole("button", { name: /^Concentration save/ });
    await row.waitFor();
    await row.tap();
    const alerts = player.getByRole("dialog", { name: "Alerts" });
    await alerts.waitFor();
    // Anything that arrives on the page while the alerts are over the screen is made inert as it arrives, as a portal's card would be.
    await player.evaluate(() => {
      const d = (globalThis as unknown as { document: { createElement(t: string): DomEl & { id: string }; body: { append(el: unknown): void } } }).document;
      const late = d.createElement("div");
      late.id = "rvtt-e2e-late";
      d.body.append(late);
    });
    await waitFor("the late arrival made inert", async () => ((await player.locator("#rvtt-e2e-late").evaluate((el) => (el as unknown as DomEl).closest("[inert]") !== null)) ? true : null), 3000);
    await player.locator("#rvtt-e2e-late").evaluate((el) => (el as unknown as { remove(): void }).remove());
    const id = uuidv7();
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
    await waitFor("the roll on the player's side", () => playerSocket.state?.rolls[id]);
    await player.waitForTimeout(800);
    // Whatever the roll mounts beside the room while the alerts are over the screen, its foot card above all, takes no tap or focus.
    const live = await player.evaluate(() => {
      const w = globalThis as unknown as Dom;
      const alertsBox = w.document.querySelector('[role="dialog"][aria-labelledby]');
      return Array.from(w.document.querySelectorAll('[aria-label="The DM asks for a roll"]')).filter((el) => !el.closest("[inert]") && !(alertsBox?.contains(el) ?? false)).length;
    });
    await shots.take(player, "layout-follow-up-roll-card-inert-under-alerts");
    // The alerts may give way to the roll's own card as it arrives: then nothing is over it, and nothing may stay inert.
    if ((await alerts.count()) > 0) {
      assert.equal(live, 0, "a roll card arrived live above the alerts over the screen");
      await alerts.getByRole("button", { name: "Close", exact: true }).tap();
      await alerts.waitFor({ state: "detached" });
    }
    assert.equal(await player.locator("[inert]").count(), 0, "nothing stays inert once the alerts are gone");
    await ops.send({ t: "roll.close", rollIds: [id] });
    await ops.send({ t: "actor.hp", target: { tokenId: run.thorn.id }, change: { kind: "heal", amount: 1 } });
    await player.getByRole("dialog", { name: "The DM asks for a roll" }).waitFor({ state: "detached" });
    // The check still waits: a fresh page starts the next step without it.
    await reloadAt(player, 1.3);
    await pickTool(player, "Select");
  });

  test("follow-up: at 480 x 320 at 130% with no fight, the Roll asked row stands clear of the Ruler's options, its hint included", async () => {
    await view(player, playerCdp, { width: 480, height: 320 }, { side: 47, bottom: 21 });
    await reloadAt(player, 1.3);
    await endFight();
    await pickTool(player, "Ruler");
    const id = uuidv7();
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thorn.characterId }] } });
    const card = player.getByRole("dialog", { name: "The DM asks for a roll" });
    const row = player.getByRole("button", { name: /^Roll asked/ });
    await waitFor("the card or the row", async () => ((await card.isVisible()) || (await row.isVisible()) ? true : null));
    if (await card.isVisible()) await card.getByRole("button", { name: "Later" }).tap();
    await row.waitFor();
    await player.waitForTimeout(300);
    const ruler = options(player, "Ruler");
    const hint = ruler.locator('[aria-live="polite"]').first();
    const rowBox = await box(row);
    for (const part of [hint, ruler.getByRole("button").first()]) assert.ok(!intersects(rowBox, await box(part)), `the row ${JSON.stringify(rowBox)} meets the Ruler's options ${JSON.stringify(await box(part))}`);
    assert.equal(await reachable(row), true, "the row takes a tap");
    await shots.take(player, "layout-follow-up-roll-asked-row-480x320-130");
    await ops.send({ t: "roll.close", rollIds: [id] });
    await pickTool(player, "Select");
  });

  test("5. at a computer, Hide panels and Panels hide and show the side panel, and focus follows", async () => {
    const side = sidePanel(desk);
    const map = desk.locator(".konvajs-content").first();
    await openSideTab(desk, "Chat");
    await desk.getByLabel("Message", { exact: true }).fill("Half a thought");
    const before = (await box(map)).width;
    await desk.getByRole("button", { name: "Hide panels" }).click();
    await side.waitFor({ state: "hidden" });
    assert.deepEqual(await focused(desk), { tag: "button", role: null, name: "Panels" }, "focus goes to Panels, since Hide panels is gone");
    await waitFor("the map to widen", async () => ((await box(map)).width >= before + 359 ? true : null));
    const panels = toolbar(desk).getByRole("button", { name: "Panels" });
    assert.equal(await panels.getAttribute("aria-expanded"), "false");
    assert.equal(await panels.getAttribute("aria-controls"), await side.getAttribute("id"));
    assert.equal(await desk.evaluate(() => localStorage.getItem("rvtt.sidePanel")), "hidden");
    await shots.take(desk, "layout-desk-side-panel-hidden");

    // A chat message from Pat while the Log is hidden counts on its own button, not on Panels.
    const playerCookie = (await playerContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const pat = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: playerCookie });
    try {
      await pat.send({ t: "log.chat", text: "Is anyone there?" });
      await desk.getByRole("banner").getByRole("button", { name: "Chat, 1 unread", exact: true }).waitFor();
      assert.equal(await panels.getByText("unread").count(), 0, "Panels counts it too");
      // The widest count stays inside its button: a pixel past it was a top bar that never fits (LP122B-BAR-1).
      for (let i = 2; i <= 10; i++) await pat.send({ t: "log.chat", text: `Hello ${i}` });
    } finally {
      pat.close();
    }
    const chat = desk.getByRole("banner").getByRole("button", { name: "Chat, 10 unread", exact: true });
    const [button, count] = [await box(chat), await box(chat.getByText("9+", { exact: true }).locator(".."))];
    assert.ok(count.x >= button.x && count.x + count.width <= button.x + button.width, `"9+" ${JSON.stringify(count)} passes its button ${JSON.stringify(button)}`);

    // Escape is not a way to hide or show it: it is no sheet.
    await desk.keyboard.press("Escape");
    assert.equal(await side.isHidden(), true);

    await panels.click();
    await side.waitFor();
    assert.deepEqual(await focused(desk), { tag: "button", role: "tab", name: "Chat" }, "focus goes to the chosen tab, since Panels is gone");
    assert.equal(await desk.getByLabel("Message", { exact: true }).inputValue(), "Half a thought", "the half-typed message survived");
    assert.equal(await desk.evaluate(() => localStorage.getItem("rvtt.sidePanel")), "shown");
    await desk.getByRole("banner").getByRole("button", { name: "Chat", exact: true, pressed: true }).waitFor();
  });

  test("5. S hides from a focused tab and shows from Panels, and a reload keeps the choice", async () => {
    const side = sidePanel(desk);
    await desk.getByRole("tab", { name: /^Chat/ }).or(desk.getByRole("tab", { name: /^More/ })).first().focus();
    await desk.keyboard.press("s");
    await side.waitFor({ state: "hidden" });
    assert.deepEqual(await focused(desk), { tag: "button", role: null, name: "Panels" });
    await desk.keyboard.press("s");
    await side.waitFor();
    assert.deepEqual(await focused(desk), { tag: "button", role: "tab", name: "Chat" });
    // From the map, S leaves focus where it is.
    await desk.getByRole("img", { name: "Map" }).focus();
    await desk.keyboard.press("s");
    await side.waitFor({ state: "hidden" });
    assert.deepEqual((await focused(desk)).name, "Map");
    await desk.reload();
    await desk.getByRole("status", { name: "Connected" }).first().waitFor();
    await desk.locator(".konvajs-content").first().waitFor();
    assert.equal(await side.isHidden(), true, "the choice is remembered on this device");
    await toolbar(desk).getByRole("button", { name: "Panels" }).waitFor();
  });

  test("5. Details on the token bar shows a hidden side panel on the Token tab, and the choice stays stored", async () => {
    const side = sidePanel(desk);
    const goblin = deskSocket.state!.tokens[run.goblin.id]!;
    const p = await pagePoint(desk, deskSocket.state!.scenes[run.sceneId]!.bounds, { x: goblin.x + 0.5, y: goblin.y + 0.5 });
    await desk.mouse.click(p.x, p.y);
    const bar = desk.getByRole("dialog", { name: "Goblin 1 actions" });
    await bar.waitFor();
    await (await barControl(bar, "Details")).click();
    await side.waitFor();
    assert.deepEqual(await focused(desk), { tag: "button", role: "tab", name: "Token" });
    assert.equal(await desk.getByRole("tab", { name: "Token", exact: true }).getAttribute("aria-selected"), "true");
    assert.equal(await desk.evaluate(() => localStorage.getItem("rvtt.sidePanel")), "hidden", "a request to see a panel leaves the stored choice alone");
    await desk.keyboard.press("Escape");
    await desk.getByRole("button", { name: "Hide panels" }).click();
    await side.waitFor({ state: "hidden" });
  });

  test("6. a large phone held sideways starts with the side panel hidden, the DM's options float above a toolbar that keeps every tool, and shown, the panel's tabs stand in one row with More", async () => {
    await view(phone, phoneCdp, { width: 932, height: 430 }, { side: 59, bottom: 21 });
    await reloadAt(phone, 1);
    const side = sidePanel(phone);
    assert.equal(await side.isHidden(), true, "a short layout with no stored choice starts hidden");
    assert.equal(await phone.evaluate(() => localStorage.getItem("rvtt.sidePanel")), null, "the default is not stored");
    // M10: a touch screen from 900 px up names each tool under its icon.
    for (const name of ["Select", "Ruler"]) assert.match((await toolbar(phone).getByRole("button", { name, exact: true }).textContent()) ?? "", new RegExp(name));
    assert.match((await toolbar(phone).getByRole("button", { name: "Panels" }).textContent()) ?? "", /Panels/);
    await pickTool(phone, "Ruler");
    // The DM's ten tools leave a row in the toolbar 117 px, so the options float above it, and every tool stays on it (docs/design/design-v1-tool-options.md 4.3).
    assert.equal(await options(phone, "Ruler").getAttribute("data-rvtt-arrangement"), "floating");
    const floats = await rowTakes(phone, "Ruler");
    assert.ok(Math.abs(floats - FLOATING_PX) <= 1, `the floating row takes ${floats} px of the map's height, not ${FLOATING_PX}`);
    for (const name of TOOLS.dm) assert.equal(await toolbar(phone).getByRole("button", { name, exact: true }).count(), 1, `${name} is on the toolbar`);
    await shots.take(phone, "layout-932x430-hidden-floating");

    await startFight();
    await toolbar(phone).getByRole("button", { name: "Panels" }).click();
    await side.waitFor();
    assert.equal(await options(phone, "Ruler").getAttribute("data-rvtt-arrangement"), "floating", "beside the side panel the options float too");
    // The map no longer reaches the right edge, so its chrome drops the 59 px inset there.
    const pads = await phone.evaluate(() => {
      const w = globalThis as unknown as Dom;
      const header = w.document.querySelector("header:has(h1)")!;
      const nav = w.document.querySelector('nav[aria-label="Tools"]')!;
      return { header: parseFloat(w.getComputedStyle(header).paddingRight), toolbar: parseFloat(w.getComputedStyle(nav).paddingRight), left: parseFloat(w.getComputedStyle(header).paddingLeft) };
    });
    assert.deepEqual(pads, { header: 12, toolbar: 4, left: 59 + 12 });
    // One row of tabs that does not scroll: Token, Initiative and Dice as their icons, then More (docs/design/design-v1-panel-tabs.md 9.1, docs/design/design-v1-icons-2.md 3.1).
    const tablist = phone.getByRole("tablist", { name: "Panels" });
    const row = await tablist.evaluate((el) => {
      const e = el as unknown as DomEl;
      const tabs = Array.from(e.querySelectorAll('[role="tab"]'), (t) => t.getBoundingClientRect().top);
      return { scrolls: e.scrollWidth > e.clientWidth, rows: new Set(tabs.map(Math.round)).size };
    });
    assert.deepEqual(row, { scrolls: false, rows: 1 });
    const more = tablist.locator('[role="tab"][aria-haspopup="menu"]');
    const rowTabs = await tablist.locator('[role="tab"]:not([aria-haspopup])').allTextContents();
    // Past the phone's cutout the row is 236 px, and Dice is the first item of More's menu.
    assert.deepEqual(rowTabs, ["Token", "Initiative"]);
    assert.equal(await more.count(), 1, "More ends the row");
    // Hide panels draws its own icon, unlike More's caret a few pixels away.
    const icons = await tablist.evaluate((el) => {
      const d = (globalThis as unknown as Dom).document;
      const hide = d.querySelector('button[aria-label="Hide panels"] svg') as unknown as { innerHTML: string } | null;
      const caret = (el as unknown as DomEl).querySelector('[aria-haspopup="menu"] svg') as unknown as { innerHTML: string } | null;
      return { hide: hide?.innerHTML ?? "", caret: caret?.innerHTML ?? "" };
    });
    assert.ok(icons.hide !== "" && icons.caret !== "", `no icons to compare: ${JSON.stringify(icons)}`);
    assert.notEqual(icons.hide, icons.caret, "Hide panels looks like More's caret");
    const listBox = await box(tablist);
    const chosen = phone.getByRole("tab", { selected: true });
    const chosenBox = await box(chosen);
    assert.ok(chosenBox.x >= listBox.x - 1 && chosenBox.x + chosenBox.width <= listBox.x + listBox.width + 1, "the chosen tab is in view");
    assert.equal(await phone.getByRole("button", { name: "Party", exact: false }).first().getAttribute("aria-expanded"), "false", "the party bar starts folded on a short layout");
    const body = phone.getByRole("tabpanel", { name: "Initiative" });
    assert.ok((await box(body)).height >= 200, `the Initiative body is ${(await box(body)).height} px tall`);
    assert.equal(await wholeInReach(body.getByRole("button", { name: "Next turn", exact: true })), true, "Next is in view");
    await shots.take(phone, "layout-932x430-side-panel-shown");

    // The tab keys move along Token, Initiative and More, which takes focus and chooses nothing.
    await chosen.focus();
    const isFocused = (target: Locator) => target.evaluate((el) => el === el.ownerDocument.activeElement);
    for (const [key, to] of [
      ["ArrowRight", "More"],
      ["Home", "Token"],
      ["ArrowLeft", "More"],
      ["ArrowLeft", "Initiative"],
      ["End", "More"],
    ] as const) {
      await phone.keyboard.press(key);
      const f = await focused(phone);
      assert.equal(f.role, "tab", `${key} left the tabs`);
      const target = to === "More" ? more : tablist.getByRole("tab", { name: to, exact: true });
      assert.ok(await isFocused(target), `${key} goes to ${to}: ${JSON.stringify(f)}`);
      if (to === "More") assert.equal(await more.getAttribute("aria-selected"), "false", `${key}: More chooses nothing`);
      else assert.equal(await target.getAttribute("aria-selected"), "true", `${key}: ${to} is chosen`);
      const b = await box(target);
      const list = await box(tablist);
      assert.ok(b.x >= list.x - 1 && b.x + b.width <= list.x + list.width + 1, `${key}: ${to} is in view`);
    }
    await phone.getByRole("tab", { name: "Initiative" }).click();
    await endFight();
    await phone.getByRole("button", { name: "Hide panels" }).click();
    await side.waitFor({ state: "hidden" });
    await pickTool(phone, "Select");
  });

  test("fu20b-6. a large phone turned sideways with a sheet open starts the side panel shown on that panel, though the stored choice is hidden, and turned back the sheet opens again (LP11-REG-2)", async () => {
    await view(phone, phoneCdp, { width: 430, height: 932 }, { top: 59, bottom: 34 });
    await reloadAt(phone, 1);
    assert.equal(await phone.evaluate(() => localStorage.getItem("rvtt.sidePanel")), "hidden", "step 6 stored the choice");
    await openPanel(phone, "Initiative");
    await view(phone, phoneCdp, { width: 932, height: 430 }, { side: 59, bottom: 21 });
    const side = sidePanel(phone);
    await side.waitFor();
    assert.equal(await phone.getByRole("tab", { name: "Initiative", exact: true }).getAttribute("aria-selected"), "true");
    assert.equal(await phone.evaluate(() => localStorage.getItem("rvtt.sidePanel")), "hidden", "the stored choice is left alone");
    await shots.take(phone, "layout-fu20b-sideways-with-sheet");
    await view(phone, phoneCdp, { width: 430, height: 932 }, { top: 59, bottom: 34 });
    await sheet(phone, "Initiative").waitFor();
    assert.equal(await sheetOpen(phone, "Initiative"), true, "the sheet opens again on the turn back");
    await sheet(phone, "Initiative").getByRole("button", { name: "Close Initiative" }).tap();
    await sheet(phone, "Initiative").waitFor({ state: "detached" });
  });

  test("5. a player's open journal page hidden with the side panel counts as unread until it shows again", async () => {
    await view(player, playerCdp, { width: 1280, height: 800 });
    await reloadAt(player, 1);
    const side = sidePanel(player);
    await openSideTab(player, "Journal");
    await player.getByRole("tabpanel", { name: /^Journal/ }).getByRole("button", { name: /^Lore/ }).click();
    await player.getByRole("heading", { name: "Lore" }).waitFor();
    await player.getByRole("button", { name: "Hide panels" }).click();
    await side.waitFor({ state: "hidden" });
    await editLore("The citadel fell at dawn.");
    const panels = toolbar(player).getByRole("button", { name: "Panels" });
    await panels.getByText("1 unread").waitFor();
    await panels.click();
    await side.waitFor();
    await player.getByText("The citadel fell at dawn.").waitFor();
    // The Journal is in More at 1280 x 800: More says its count in its description, and its corner badge shows it.
    const more = player.getByRole("tablist", { name: "Panels" }).locator('[role="tab"][aria-haspopup="menu"]');
    const described = () => more.evaluate((el) => el.ownerDocument.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent ?? "");
    await waitFor("the page read once it shows", async () => (!(await described()).includes("unread") ? true : null));
    await player.getByRole("button", { name: "Back to Journal" }).click();
  });

  // ------------------------------------------------------------ interface sizes past 130% (docs/design/design-v1-interface-sizes.md 4.1, 9)

  /** The interface size the room shows, read from the zoom the top bar's chrome takes. */
  function shownZoom(page: Page): Promise<number> {
    return page
      .locator("header[data-rvtt-topbar]")
      .first()
      .evaluate((el) => Math.round(((el as unknown as { currentCSSZoom?: number }).currentCSSZoom ?? 1) * 100) / 100);
  }

  /** Waits for the room to show `zoom` and for the map's canvas to be drawn again on the page. */
  async function showsAt(page: Page, zoom: number, where: string): Promise<void> {
    await waitFor(`the room at ${Math.round(zoom * 100)}% ${where}`, async () => ((await shownZoom(page)) === zoom ? true : null));
    const map = await mapCanvasBox(page, { visible: true });
    assert.ok(map.width > 0 && map.height > 0, `the map is drawn ${where}`);
  }

  /** The Menu sheet, where the layout is under 900 px. */
  function menuSheet(page: Page): Locator {
    return page.locator('dialog[data-rvtt-sheet][aria-label="Menu"]');
  }

  /** The Menu wherever the layout puts it: the side panel's tab from 900 px, shown again where it was hidden, else the sheet from the Panels list. */
  async function menuOf(page: Page): Promise<Locator> {
    if (await menuSheet(page).isVisible()) return menuSheet(page);
    const tabs = page.getByRole("tablist", { name: "Panels" });
    if (!(await tabs.isVisible())) {
      await toolbar(page).getByRole("button", { name: /^Panels/ }).click();
      await waitFor("the side panel or the Panels list", async () => ((await tabs.isVisible()) || (await page.getByRole("region", { name: "Panels" }).isVisible()) ? true : null));
    }
    if (await tabs.isVisible()) {
      await openSideTab(page, "Menu");
      return page.getByRole("tabpanel", { name: sideTabName("Menu") });
    }
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Menu/ }).click();
    await menuSheet(page).waitFor();
    return menuSheet(page);
  }

  /** This device's Interface size group in `menu`, its page opened from the Menu's root where it is not open, and the group unfolded. */
  async function sizeGroup(menu: Locator): Promise<{ radios: Locator; status: Locator; fold: Locator }> {
    const radios = menu.getByRole("radiogroup", { name: "Interface size" });
    if (!(await radios.isVisible())) {
      const back = backToMenu(menu.page());
      if (await back.isVisible()) await back.click();
      await menu.getByRole("button", { name: /^This device/ }).click();
      await openGroup(menu, "Interface size");
    }
    return { radios, status: foldPart(menu, "Interface size").locator('[role="status"]'), fold: foldLine(menu, "Interface size") };
  }

  /** The Menu's way back from a page to its root: in the sheet's header, or the side panel's above its tab panel. */
  function backToMenu(page: Page): Locator {
    return page.getByRole("button", { name: /^Back to Menu/ }).filter({ visible: true });
  }

  /** The radio that holds focus, as a viewer's keyboard finds it: its words and whether it is checked, or null where focus is on no radio. */
  function focusedRadio(page: Page): Promise<{ words: string; checked: boolean; group: string | null } | null> {
    return page.evaluate(() => {
      type Radio = DomEl & { type?: string; checked?: boolean };
      const el = (globalThis as unknown as Dom).document.activeElement as Radio | null;
      if (!el || el.type !== "radio") return null;
      const words = el.getAttribute("aria-label") ?? el.labels?.[0]?.textContent ?? el.closest("label")?.textContent ?? "";
      return { words: words.trim(), checked: el.checked === true, group: el.closest('[role="radiogroup"]')?.getAttribute("aria-label") ?? null };
    });
  }

  /** Waits for focus on the Interface size radio that reads `words`, checked. */
  async function focusOnSize(page: Page, words: string, where: string): Promise<void> {
    let last: Awaited<ReturnType<typeof focusedRadio>> = null;
    try {
      await waitFor(`focus on ${words} ${where}`, async () => {
        last = await focusedRadio(page);
        return last?.words === words && last.checked && last.group === "Interface size" ? true : null;
      }, 5_000);
    } catch (err) {
      throw new Error(`${(err as Error).message}: focus is on ${JSON.stringify(last ?? (await focused(page)))}`);
    }
  }

  /** The status line under the sizes: its words, and whether the radio group's description names it. */
  async function fitLine(radios: Locator, status: Locator): Promise<{ words: string; named: boolean }> {
    const words = ((await status.textContent()) ?? "").trim();
    const ids = ((await radios.getAttribute("aria-describedby")) ?? "").split(" ").filter(Boolean);
    let named = false;
    for (const id of ids) if ((await status.locator(`[id="${id}"]`).count()) === 1) named = true;
    return { words, named };
  }

  /** Each row of the six radios' tops, by how many radios stand on it. */
  async function radioRows(radios: Locator): Promise<number[]> {
    const tops = await radios.getByRole("radio").evaluateAll((els) => els.map((el) => {
      const box = ((el as unknown as DomEl).closest("label") ?? (el as unknown as DomEl)).getBoundingClientRect();
      return Math.round(box.top);
    }));
    const rows = new Map<number, number>();
    for (const t of tops) rows.set(t, (rows.get(t) ?? 0) + 1);
    return [...rows.values()];
  }

  const TOO_SMALL = (chosen: string, shown: string) => `This screen is too small for ${chosen}, so the room shows at ${shown}.`;

  /** The room at `scale` from storage and a reload, its side panel shown where the layout has one, as a step before may have hidden it. */
  async function sizedAt(page: Page, scale: number): Promise<void> {
    await page.evaluate(() => localStorage.removeItem("rvtt.sidePanel"));
    await reloadAt(page, scale);
  }

  /** The Interface size group open in the Menu, in the side panel or the sheet, as a crossing of 900 px left it: never opened again here, so a page lost on the way fails. */
  async function sizesKept(page: Page, where: string): Promise<{ radios: Locator; status: Locator; fold: Locator }> {
    const hosts = [menuSheet(page), page.getByRole("tabpanel", { name: sideTabName("Menu") })];
    const host = await waitFor(`This device still open ${where}`, async () => {
      for (const h of hosts) if (await h.getByRole("radiogroup", { name: "Interface size" }).isVisible()) return h;
      return null;
    });
    return sizeGroup(host);
  }

  /** The stored sizes a radio's arrow steps through, and their words. */
  const STORED = ["1", "1.15", "1.3", "1.5", "2"];
  const WORDS: Record<string, string> = { "1": "100%", "1.15": "115%", "1.3": "130%", "1.5": "150%", "2": "200%" };

  /** One arrow press in the focused sizes: the size it chooses stored, and focus on that size's radio, wherever the Menu stands after it. */
  async function arrowTo(page: Page, key: "ArrowRight" | "ArrowLeft", stored: string, where: string): Promise<void> {
    await page.keyboard.press(key);
    await waitFor(`${WORDS[stored]} chosen ${where}`, async () => ((await page.evaluate(() => localStorage.getItem("rvtt.uiScale"))) === stored ? true : null));
    await focusOnSize(page, WORDS[stored]!, where);
  }

  test("f4-a. This device on a phone: its status line mounted empty before any choice, 200% says the room shows at 150% and the folded group says so, three by three, then 150% quiets both, and a page opened again after a choice takes no focus", async () => {
    await view(phone, phoneCdp, { width: 390, height: 844 }, { top: 47, bottom: 34 });
    await sizedAt(phone, 1);
    try {
      const menu = await menuOf(phone);
      const { radios, status, fold } = await sizeGroup(menu);
      // Mounted, empty, before any choice: a status inserted with its words is often not announced (D-261220-039).
      assert.equal(await status.count(), 1, "the size group holds one status element");
      assert.equal(((await status.textContent()) ?? "").trim(), "", "the status line is empty before a choice");
      assert.equal((await fitLine(radios, status)).named, false, "the group's description names no empty line");
      assert.deepEqual(await radios.getByRole("radio").evaluateAll((els) => els.map((el) => ((el as unknown as DomEl).closest("label")?.textContent ?? "").trim())), ["85%", "100%", "115%", "130%", "150%", "200%"]);
      assert.deepEqual(await radioRows(radios), [3, 3], "six even options, each with room for its check, stand three by three in a phone's sheet at 100%");

      await radios.getByRole("radio", { name: "200%" }).check({ force: true });
      await showsAt(phone, 1.5, "for 200% on a 390 px phone");
      await waitFor("the status line for 200% shown at 150%", async () => ((await fitLine(radios, status)).words === TOO_SMALL("200%", "150%") ? true : null));
      assert.equal((await fitLine(radios, status)).named, true, "the group's description names the line while it holds words");
      assert.equal(await radios.getByRole("radio", { name: "200%" }).isChecked(), true, "the chosen size stays checked where the room shows another");
      assert.deepEqual(await radioRows(radios), [3, 3], "six even options stand three by three in a phone's sheet at 150%, under 284 px of row");
      await shots.take(phone, "f4-a-phone-200-shown-150");
      // Folded, the group says both sizes.
      await fold.click();
      await waitFor("the folded group's summary", async () => ((await foldValue(fold)) === "200%, shown at 150%" ? true : null), 5_000);
      await openGroup(menu, "Interface size");

      await radios.getByRole("radio", { name: "150%" }).check({ force: true });
      await waitFor("the status line empty again", async () => ((await fitLine(radios, status)).words === "" ? true : null));
      assert.equal((await fitLine(radios, status)).named, false, "the group's description names no line once it is empty");
      await fold.click();
      await waitFor("the folded group's summary", async () => {
        return (await foldValue(fold)) === "150%" ? true : null;
      }, 5_000);

      // A choice on a phone crosses no 900 px, so it leaves no focus to take: This device opened again keeps focus off the sizes (F4-R18).
      await openGroup(menu, "Interface size");
      await radios.getByRole("radio", { name: "200%" }).check({ force: true });
      await waitFor("the line for 200% again", async () => ((await fitLine(radios, status)).words === TOO_SMALL("200%", "150%") ? true : null));
      await backToMenu(phone).click();
      await menu.getByRole("button", { name: /^This device/ }).click();
      await foldLine(menu, "Interface size").waitFor();
      await phone.waitForTimeout(300);
      assert.equal(await focusedRadio(phone), null, "This device opened again moved focus to a size radio");
    } finally {
      await sizedAt(phone, 1);
    }
  });

  test("f4-a. This device on a computer: 200% chosen by keyboard on 1440 x 900 keeps This device open in a sheet with focus on 200%, and 100% back gives the side panel with focus on 100%, the same on 1180 x 820 with 150%, and the Menu closed or left for another tab opens at its root", async () => {
    try {
      for (const { size, to, steps } of [
        { size: { width: 1440, height: 900 }, to: "200%", steps: 4 },
        { size: { width: 1180, height: 820 }, to: "150%", steps: 3 },
      ]) {
        const where = `on ${size.width} x ${size.height}`;
        await view(desk, deskCdp, size);
        await sizedAt(desk, 1);
        const wide = await menuOf(desk);
        assert.equal(await menuSheet(desk).isVisible(), false, `the Menu is in the side panel at 100% ${where}`);
        const before = await sizeGroup(wide);
        await before.radios.getByRole("radio", { name: "100%" }).focus();
        // Each arrow chooses the next size at once. The last moves the layout under 900 px: the Menu is a sheet then, on This device, with focus back on the checked radio (D-261220-038).
        for (let i = 1; i <= steps; i++) await arrowTo(desk, "ArrowRight", STORED[i]!, where);
        await menuSheet(desk).getByRole("radiogroup", { name: "Interface size" }).waitFor();
        assert.equal(WORDS[STORED[steps]!], to);
        await shots.take(desk, `f4-a-keyboard-${size.width}x${size.height}-${to.replace("%", "")}`);
        for (let i = steps - 1; i >= 0; i--) await arrowTo(desk, "ArrowLeft", STORED[i]!, where);
        await desk.getByRole("tabpanel", { name: sideTabName("Menu") }).getByRole("radiogroup", { name: "Interface size" }).waitFor();
        assert.equal(await menuSheet(desk).isVisible(), false, `no Menu sheet stays at 100% ${where}`);
      }

      // Another tab and back: the Menu at its root.
      await view(desk, deskCdp, { width: 1440, height: 900 });
      await openSideTab(desk, "Chat");
      await openSideTab(desk, "Menu");
      const menu = desk.getByRole("tabpanel", { name: sideTabName("Menu") });
      await menu.getByRole("button", { name: /^This device/ }).waitFor();
      assert.equal(await backToMenu(desk).count(), 0, "another tab and back leaves the Menu at its root");

      // The Menu's sheet at 200% closed and opened again: its root too.
      await sizedAt(desk, 2);
      const sheet = await menuOf(desk);
      assert.equal(await menuSheet(desk).isVisible(), true, "the Menu is a sheet at 200% on 1440 x 900");
      await sizeGroup(sheet);
      await sheet.getByRole("button", { name: "Close Menu" }).click();
      await menuSheet(desk).waitFor({ state: "detached" });
      const again = await menuOf(desk);
      await again.getByRole("button", { name: /^This device/ }).waitFor();
      assert.equal(await backToMenu(desk).count(), 0, "the Menu closed and opened again stands at its root");
      await again.getByRole("button", { name: "Close Menu" }).click();
    } finally {
      await view(desk, deskCdp, { width: 1280, height: 800 });
      await sizedAt(desk, 1);
    }
  });

  test("f4-b. the size shown follows the window: 1440 x 900 at 200% made 590 and 440 tall shows 150% and 130% and back, the map drawn each time and This device's line following, a phone at 200% turned sideways shows 130% and 150% turned back, and focus in the sizes survives a resize across 900 px both ways and leaves nothing to take after", async () => {
    try {
      await view(desk, deskCdp, { width: 1440, height: 900 });
      await sizedAt(desk, 2);
      await showsAt(desk, 2, "on 1440 x 900");
      let menu = await menuOf(desk);
      let group = await sizeGroup(menu);
      assert.equal((await fitLine(group.radios, group.status)).words, "", "200% shows as chosen on 1440 x 900");
      // SOL-F4-BUILD-001: each Interface size status is marked with its words as it enters the page, so the line that comes after a remount shows whether its status was there empty first.
      await desk.evaluate(() => {
        type El = { matches(q: string): boolean; querySelectorAll(q: string): ArrayLike<El>; textContent: string | null; parentElement: El | null; querySelector(q: string): El | null; setAttribute(n: string, v: string): void; hasAttribute(n: string): boolean };
        const win = globalThis as unknown as { document: { body: El; querySelectorAll(q: string): ArrayLike<El> }; MutationObserver: new (cb: (records: { addedNodes: ArrayLike<unknown> }[]) => void) => { observe(target: El, opts: object): void } };
        const SIZE = '[role="radiogroup"][aria-label="Interface size"]';
        const mark = (el: El) => {
          if (!el.hasAttribute("data-f4b-first") && el.parentElement?.querySelector(SIZE)) el.setAttribute("data-f4b-first", (el.textContent ?? "").trim());
        };
        for (const el of Array.from(win.document.querySelectorAll('[role="status"]'))) mark(el);
        new win.MutationObserver((records) => {
          for (const r of records)
            for (const node of Array.from(r.addedNodes) as El[]) {
              if (typeof node.matches !== "function") continue;
              if (node.matches('[role="status"]')) mark(node);
              for (const el of Array.from(node.querySelectorAll('[role="status"]'))) mark(el);
            }
        }).observe(win.document.body, { childList: true, subtree: true });
      });
      for (const { height, zoom, shown } of [
        { height: 590, zoom: 1.5, shown: "150%" },
        { height: 440, zoom: 1.3, shown: "130%" },
        { height: 900, zoom: 2, shown: null },
      ]) {
        const where = `at 1440 x ${height}`;
        await desk.setViewportSize({ width: 1440, height });
        await showsAt(desk, zoom, where);
        // The Menu may have moved between the side panel and the sheet, with This device still open (D-261220-038).
        group = await sizesKept(desk, where);
        const want = shown === null ? "" : TOO_SMALL("200%", shown);
        await waitFor(`This device's line ${where}`, async () => ((await fitLine(group.radios, group.status)).words === want ? true : null));
        assert.equal(await group.status.getAttribute("role"), "status", "the line is a polite status");
        // 590 px tall moves the layout from 720 to 960 px, so This device remounts in the side panel: its status was in the page, empty, before the line came (D-261220-039).
        assert.equal(await group.status.getAttribute("data-f4b-first"), "", `the status holding the line ${where} came into the page with words in it`);
        await shots.take(desk, `f4-b-1440x${height}-chosen-200`);
      }

      // SOL-F4-006: 1440 x 900 at 150% lays out 960 px, and 1348 px wide lays out 898.7, a crossing at an unchanged size.
      await sizedAt(desk, 1.5);
      menu = await menuOf(desk);
      group = await sizeGroup(menu);
      await group.radios.getByRole("radio", { name: "150%" }).focus();
      await desk.setViewportSize({ width: 1348, height: 900 });
      // A 898.7 px layout holds the Menu in a sheet, This device still open there. The side panel's copy stands until the resize lays the room out again.
      await menuSheet(desk).getByRole("radiogroup", { name: "Interface size" }).waitFor();
      await focusOnSize(desk, "150%", "in the sheet at 1348 x 900");
      await desk.setViewportSize({ width: 1440, height: 900 });
      menu = desk.getByRole("tabpanel", { name: sideTabName("Menu") });
      await menu.getByRole("radiogroup", { name: "Interface size" }).waitFor();
      await focusOnSize(desk, "150%", "in the side panel at 1440 x 900");
      // Each crossing's flag went to the remount it caused: This device opened again a frame later takes no focus (F4-R17).
      await desk.evaluate(() => new Promise<void>((done) => (globalThis as unknown as Dom).requestAnimationFrame(() => (globalThis as unknown as Dom).requestAnimationFrame(() => done()))));
      await backToMenu(desk).click();
      await menu.getByRole("button", { name: /^This device/ }).click();
      await foldLine(menu, "Interface size").waitFor();
      await desk.waitForTimeout(300);
      assert.equal(await focusedRadio(desk), null, "a crossing left a flag that This device opened again took");

      // A phone at 200%: 150% upright, 130% sideways, 150% again.
      for (const { size, insets, zoom, shown } of [
        { size: { width: 390, height: 844 }, insets: { top: 47, bottom: 34 }, zoom: 1.5, shown: "150%" },
        { size: { width: 844, height: 390 }, insets: { side: 47, bottom: 21 }, zoom: 1.3, shown: "130%" },
        { size: { width: 390, height: 844 }, insets: { top: 47, bottom: 34 }, zoom: 1.5, shown: "150%" },
      ]) {
        const where = `at ${size.width} x ${size.height}`;
        await view(phone, phoneCdp, size, insets);
        if ((await phone.evaluate(() => localStorage.getItem("rvtt.uiScale"))) !== "2") await sizedAt(phone, 2);
        await showsAt(phone, zoom, where);
        const phoneGroup = (await menuSheet(phone).isVisible()) ? await sizesKept(phone, where) : await sizeGroup(await menuOf(phone));
        await waitFor(`This device's line ${where}`, async () => ((await fitLine(phoneGroup.radios, phoneGroup.status)).words === TOO_SMALL("200%", shown) ? true : null));
        await shots.take(phone, `f4-b-phone-${size.width}x${size.height}-chosen-200`);
      }
    } finally {
      await view(desk, deskCdp, { width: 1280, height: 800 });
      await sizedAt(desk, 1);
      await view(phone, phoneCdp, { width: 844, height: 390 }, { side: 47, bottom: 21 });
      await sizedAt(phone, 1);
    }
  });

  // ------------------------------------------------------------ the room's bars at large interface sizes (docs/design/design-v1-interface-sizes.md 4.2)

  /** The toolbar's button whose name starts with `name`: alone, or with more after it, as "Setup tools: Pin" and a Panels button with a count. */
  function toolButton(page: Page, name: string): Locator {
    return toolbar(page).getByRole("button", { name: new RegExp(`^${name}\\b`) });
  }

  /** Waits for focus on the button, field or tick whose name is `name`. */
  async function focusOn(page: Page, name: string, when: string): Promise<void> {
    let last: Awaited<ReturnType<typeof focused>> | null = null;
    await waitFor(`focus on ${name} ${when}`, async () => ((last = await focused(page)).name === name ? true : null), 5_000).catch((err: Error) => {
      throw new Error(`${err.message}: focus is on ${JSON.stringify(last)}`);
    });
  }

  /** The desk's window at 200%, `height` tall and `width` wide, with no fight and Select active. */
  async function deskAt200(width: number, height: number): Promise<void> {
    await view(desk, deskCdp, { width, height });
    await sizedAt(desk, 2);
    await showsAt(desk, 2, `on ${width} x ${height}`);
  }

  test("sh-a. at 200% on a laptop's window every DM tool stays on the toolbar, with the options in a row above it where the map can spare one: 1440 x 790, 1440 x 720 and 1536 x 730 stack, 1920 x 1080 floats, and 1366 x 657 and 1280 x 610 keep the pair. Tab reaches each tool, then Setup tools and Panels, and Enter on Setup tools shows its five tiles", async () => {
    try {
      for (const { width, height, map, arrangement } of [
        { width: 1440, height: 790, map: 229, arrangement: "stacked" },
        { width: 1440, height: 720, map: 194, arrangement: "stacked" },
        { width: 1536, height: 730, map: 199, arrangement: "stacked" },
        { width: 1920, height: 1080, map: 367, arrangement: "floating" },
        { width: 1366, height: 657, map: null, arrangement: "pair" },
        { width: 1280, height: 610, map: null, arrangement: "pair" },
      ] as const) {
        const where = `${width} x ${height} at 200%`;
        await deskAt200(width, height);
        await pickTool(desk, "Ruler");
        await options(desk, "Ruler").waitFor();
        assert.equal(await options(desk, "Ruler").getAttribute("data-rvtt-arrangement"), arrangement, `${where}: the Ruler's options`);
        await shots.take(desk, `sh-a-${width}x${height}-200`);
        const takes = (await rowTakes(desk, "Ruler")) / 2;
        const own = arrangement === "stacked" ? STACKED_PX : arrangement === "floating" ? FLOATING_PX : 0;
        assert.ok(Math.abs(takes - own) <= 1, `${where}: the options take ${takes} layout px of the map, not ${own}`);
        const left = (await mapBetweenBars(desk)) / 2 - takes;
        if (map !== null) assert.ok(Math.abs(left - map) <= 2, `${where}: the map keeps ${left} layout px, not ${map}`);
        for (const name of ["Select", "Ruler", "Area", "Fog", "Draw", "Ping"]) {
          const there = await toolButton(desk, name).count();
          assert.equal(there, arrangement !== "pair" || name === "Select" || name === "Ruler" ? 1 : 0, `${where}: ${name} on the toolbar`);
        }
        assert.equal(await toolButton(desk, "Setup tools").count(), arrangement === "stacked" ? 1 : 0, `${where}: Setup tools on the toolbar`);
        await pickTool(desk, "Select");
      }

      await deskAt200(1440, 790);
      await toolButton(desk, "Select").focus();
      for (const name of ["Ruler", "Area", "Fog", "Draw", "Ping", "Setup tools", "Panels"]) {
        await desk.keyboard.press("Tab");
        assert.match((await focused(desk)).name, new RegExp(`^${name}`), "Tab goes along the toolbar");
        assert.equal(await wholeInReach(toolButton(desk, name)), true, `${name} shows whole as it takes focus`);
      }
      await toolButton(desk, "Setup tools").focus();
      await desk.keyboard.press("Enter");
      const menu = desk.getByRole("menu", { name: "Setup tools" });
      await menu.waitFor();
      assert.equal(await menu.getByRole("menuitemradio").count(), 5, "Setup tools holds its five tools");
      await shots.take(desk, "sh-a-setup-1440x790-200");
      await desk.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
      await focusOn(desk, "Setup tools", "once its menu closes");
    } finally {
      await view(desk, deskCdp, { width: 1280, height: 800 });
      await sizedAt(desk, 1);
    }
  });

  test("sh-b. a window made shorter at 200% and tall again keeps focus on the tool in use as the toolbar turns into the pair and back, and an open Setup tools menu closes with focus on the button that holds its tool", async () => {
    /** Resizes the window and waits for the toolbar that height draws. */
    const resize = async (height: number, pair: boolean): Promise<void> => {
      await desk.setViewportSize({ width: 1440, height });
      await waitFor(`the toolbar at 1440 x ${height}`, async () => ((await toolButton(desk, "Setup tools").count()) === (pair ? 0 : 1) ? true : null));
    };
    try {
      await deskAt200(1440, 900);
      await pickTool(desk, "Draw");
      await toolButton(desk, "Draw").focus();
      await resize(650, true);
      await focusOn(desk, "Draw", "in the pair");
      await resize(900, false);
      await focusOn(desk, "Draw", "on the whole toolbar again");

      // Pin stands behind Setup tools, whose button is gone in the pair, where Pin is the second button.
      await pickTool(desk, "Pin");
      await toolButton(desk, "Setup tools").focus();
      await resize(650, true);
      await focusOn(desk, "Pin", "in the pair");
      await shots.take(desk, "sh-b-pin-1440x650-200");
      await resize(900, false);
      await focusOn(desk, "Setup tools: Pin", "on the whole toolbar again");

      await desk.keyboard.press("Enter");
      const menu = desk.getByRole("menu", { name: "Setup tools" });
      await menu.waitFor();
      await resize(650, true);
      await menu.waitFor({ state: "detached" });
      await focusOn(desk, "Pin", "once the menu's button is gone");
      await pickTool(desk, "Select");
    } finally {
      await view(desk, deskCdp, { width: 1280, height: 800 });
      await sizedAt(desk, 1);
    }
  });

  test("sh-c. on 1440 x 790 at 200% a fight takes the band under the top bar, whose row keeps the DM chip's word, Search, the room's name whole, and Full screen and Chat at its end", async () => {
    /** The top bar's row as it stands: whether the turn strip is in the band under it, the DM chip's form, whether Search shows, whether the name is whole, and the last two buttons' names. */
    const read = () =>
      topBar(desk).evaluate((el) => {
        const header = el as unknown as DomEl;
        const name = header.querySelector("h1")!;
        const row = name.getBoundingClientRect();
        const strip = header.querySelector("[data-rvtt-strip-name]");
        const buttons = Array.from(header.querySelectorAll("button"))
          .map((b) => ({ name: (b.getAttribute("aria-label") ?? b.textContent ?? "").trim(), box: b.getBoundingClientRect() }))
          .filter((b) => b.box.width > 0 && b.box.top < row.bottom && b.box.bottom > row.top)
          .sort((a, b) => a.box.left - b.box.left);
        const chip = header.querySelector('[data-chip="dm"]');
        return {
          band: strip !== null && strip.getBoundingClientRect().top >= row.bottom - 0.5,
          chip: chip === null ? "none" : (chip.getAttribute("data-chip-form") ?? "word"),
          search: header.querySelector('[data-search-open="bar"]') !== null,
          nameWhole: name.scrollWidth <= name.clientWidth,
          last: buttons.slice(-2).map((b) => b.name),
        };
      });
    const holds = async (want: Awaited<ReturnType<typeof read>>, when: string): Promise<void> => {
      let last: Awaited<ReturnType<typeof read>> | null = null;
      await waitFor(`the bar ${when}`, async () => (JSON.stringify((last = await read())) === JSON.stringify(want) ? true : null), 5_000).catch(() => undefined);
      assert.deepEqual(last, want, `the bar ${when}`);
    };
    const whole = { chip: "word", search: true, nameWhole: true, last: ["Full screen", "Chat"] };
    try {
      await ops.send({ t: "room.update", name: "The Sunken Citadel" });
      await deskAt200(1440, 790);
      await holds({ band: false, ...whole }, "with no fight");
      await startFight();
      await holds({ band: true, ...whole }, "in a fight");
      await shots.take(desk, "sh-c-1440x790-200-fight");
    } finally {
      await endFight();
      await ops.send({ t: "room.update", name: run.roomName });
      await view(desk, deskCdp, { width: 1280, height: 800 });
      await sizedAt(desk, 1);
    }
  });

  test("sh-d. This device's Tab row stands on every window a smaller size gives the side panel, with a line where the panels open from Panels: 1440 x 900 at 200%, 844 x 390 and 820 x 1180. Search finds it there, a focused tick keeps focus across 900 px both ways, and a phone held upright has none", async () => {
    const LINE = "At this interface size the panels open from Panels. The tab row shows beside the map at a smaller size.";
    const ROW = "section:menu.this-device.tab-row";
    const found = (page: Page) => page.locator("[data-search-row]").evaluateAll((els) => els.map((el) => (el as unknown as DomEl).getAttribute("data-search-row") ?? ""));
    /** Whether Search lists the Tab row for "tabs", once it lists This device's Theme, so its index is read. */
    const searchFinds = async (page: Page, where: string): Promise<boolean> => {
      await page.keyboard.press("Control+k");
      const search = page.locator("dialog[data-search-sheet]");
      await search.waitFor();
      const field = page.locator("[data-search-field]");
      await field.fill("theme");
      await waitFor(`Search lists Theme ${where}`, async () => ((await found(page)).includes("section:menu.this-device.theme") ? true : null));
      await field.fill("tabs");
      await waitFor(`Search answers "tabs" ${where}`, async () => ((await found(page)).includes("section:menu.this-device.theme") ? null : true));
      await page.waitForTimeout(300);
      const lists = (await found(page)).includes(ROW);
      await page.keyboard.press("Escape");
      await search.waitFor({ state: "detached" });
      return lists;
    };
    /** The Menu on This device, wherever the layout puts it. */
    const deviceOf = async (page: Page): Promise<Locator> => {
      const menu = await menuOf(page);
      await sizeGroup(menu);
      return menu;
    };
    const ticksIn = (host: Locator) => host.getByRole("group", { name: "Panels that may be tabs", exact: true });
    try {
      for (const { page, cdp, size, insets, scale, line } of [
        { page: desk, cdp: deskCdp, size: { width: 1440, height: 900 }, insets: {}, scale: 1, line: false },
        { page: desk, cdp: deskCdp, size: { width: 1440, height: 900 }, insets: {}, scale: 2, line: true },
        { page: phone, cdp: phoneCdp, size: { width: 844, height: 390 }, insets: { side: 47, bottom: 21 }, scale: 1, line: true },
        { page: phone, cdp: phoneCdp, size: { width: 820, height: 1180 }, insets: {}, scale: 1, line: true },
      ]) {
        const where = `on ${size.width} x ${size.height} at ${scale * 100}%`;
        await view(page, cdp, size, insets);
        await sizedAt(page, scale);
        assert.equal(await searchFinds(page, where), true, `Search finds the Tab row ${where}`);
        const menu = await deviceOf(page);
        await openGroup(menu, "Tab row");
        await ticksIn(menu).waitFor();
        assert.equal(await menu.getByText(LINE, { exact: true }).count(), line ? 1 : 0, `the line about Panels ${where}`);
        await ticksIn(menu).scrollIntoViewIfNeeded();
        await shots.take(page, `sh-d-${size.width}x${size.height}-${scale * 100}`);
      }

      // The desk at 150% lays out 960 px, and 1348 px wide 898.7, as f4-b's crossing does.
      await view(desk, deskCdp, { width: 1440, height: 900 });
      await sizedAt(desk, 1.5);
      const wide = await deviceOf(desk);
      await openGroup(wide, "Tab row");
      await ticksIn(wide).getByRole("button", { name: "Dice", exact: true }).focus();
      await desk.setViewportSize({ width: 1348, height: 900 });
      await ticksIn(menuSheet(desk)).waitFor();
      await focusOn(desk, "Dice", "in the sheet at 1348 x 900");
      await desk.setViewportSize({ width: 1440, height: 900 });
      await ticksIn(desk.getByRole("tabpanel", { name: sideTabName("Menu") })).waitFor();
      await focusOn(desk, "Dice", "in the side panel at 1440 x 900");
      assert.equal(await ticksIn(desk.getByRole("tabpanel", { name: sideTabName("Menu") })).getByRole("button", { name: "Dice", exact: true }).evaluate((el) => (el as unknown as { matches(s: string): boolean }).matches(":focus")), true, "focus is on the pill, not the Dice tab");

      // No size gives a 390 px window the side panel.
      await view(phone, phoneCdp, { width: 390, height: 844 }, { top: 47, bottom: 34 });
      await sizedAt(phone, 1);
      assert.equal(await searchFinds(phone, "on 390 x 844"), false, "Search lists a Tab row that an upright phone never shows");
      const upright = await deviceOf(phone);
      assert.equal(await foldLine(upright, "Tab row").count(), 0, "an upright phone has a Tab row");
    } finally {
      await view(desk, deskCdp, { width: 1280, height: 800 });
      await sizedAt(desk, 1);
      await view(phone, phoneCdp, { width: 844, height: 390 }, { side: 47, bottom: 21 });
      await sizedAt(phone, 1);
    }
  });

  test("no page of this run threw", () => {
    for (const c of Object.values(consoles)) assert.deepEqual(c.errors.filter((e) => e.startsWith("uncaught")), [], `${c.label} threw`);
  });
});

// ------------------------------------------------------------ raccoon-vtt: the handout viewer and the Library (case 8)

describe("raccoon-vtt: the handout viewer and the Library (case 8)", () => {
  /**
   * The handout viewer and the DM's Library (docs/design/design-v1-layout-hierarchy.md
   * section 5, move M6, and section 10 e2e case 8). A player's popup on a
   * computer opens as a card and grows to the window on the first zoom step,
   * by the wheel, a button or a key, and Zoom out or Reset zoom takes it back.
   * Expand grows it without a zoom. A sideways phone shows it whole-screen
   * from the start. On a touch tablet a pinch keeps the card's size until the
   * fingers lift. A tap on any image the Library lists opens it in the same
   * viewer, its details in the header (docs/design/design-v1-pdf-handouts.md 8.4).
   */

  let dmContext: BrowserContext;
  let dm: Page;
  /** Pat at a computer with a mouse. */
  let deskContext: BrowserContext;
  let desk: Page;
  /** Pip on a phone: held sideways, then upright. */
  let phoneContext: BrowserContext;
  let phone: Page;
  let phoneCdp: CDPSession;
  /** Pia on a touch tablet held upright. */
  let tabletContext: BrowserContext;
  let tablet: Page;
  let tabletCdp: CDPSession;
  let ops: OpSocket;
  const dmSocket = new SocketWatch("dm");
  const consoles = [new ConsoleWatch("dm"), new ConsoleWatch("desk"), new ConsoleWatch("phone"), new ConsoleWatch("tablet")] as const;

  const run = {
    roomId: "",
    roomName: `E2E viewer ${new Date().toISOString().slice(0, 19)}`,
    password: "",
    handoutImage: "",
    handoutTitle: "The old map",
    mapImage: "",
    tokenImage: "",
  };

  type Box = { x: number; y: number; width: number; height: number };

  /** A picture in one color, twice as wide as tall, as a map handout is. */
  function widePicture(): Promise<Buffer> {
    return sharp({ create: { width: 2000, height: 1000, channels: 3, background: { r: 60, g: 90, b: 160 } } }).png().toBuffer();
  }

  function square(rgb: [number, number, number]): Promise<Buffer> {
    return sharp({ create: { width: 256, height: 256, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
  }

  /** Screenshots named `viewer-<name>.png`, never over one already there. */
  async function shot(page: Page, name: string): Promise<void> {
    if (SHOT_DIR === "0") return;
    mkdirSync(SHOT_DIR, { recursive: true });
    let file = path.join(SHOT_DIR, `viewer-${name}.png`);
    for (let n = 2; existsSync(file); n++) file = path.join(SHOT_DIR, `viewer-${name}-${n}.png`);
    await page.screenshot({ path: file });
  }

  /** Joins as a player through the API, so the page opens straight into the room. */
  async function join(context: BrowserContext, page: Page, name: string): Promise<void> {
    const origin = server.origin;
    const headers = { Origin: origin, "content-type": "application/json" };
    const joined = await context.request.post(`${origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await context.request.post(`${origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color: "#30a46c" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    await page.goto(`${origin}/r/${run.roomId}`);
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
  }

  async function upload(context: BrowserContext, kind: "handout" | "map" | "token", data: Buffer): Promise<string> {
    const res = await context.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=${kind}`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
    assert.ok(res.ok(), `uploading a ${kind} answered ${res.status()}`);
    return ((await res.json()) as { id: string }).id;
  }

  /**
   * The viewer's parts on the screen: the card (the dialog's first section),
   * the stage (the image's viewport, its wrapper's parent) and the image as
   * drawn, transform included.
   */
  async function parts(dialog: Locator): Promise<{ card: Box; stage: Box; img: Box }> {
    return dialog.evaluate((el) => {
      type Node = { querySelector(s: string): Node | null; parentElement: Node | null; getBoundingClientRect(): { x: number; y: number; width: number; height: number } };
      const root = el as unknown as Node;
      const box = (n: Node) => {
        const r = n.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      };
      const img = root.querySelector("img")!;
      return { card: box(root.querySelector("section")!), stage: box(img.parentElement!.parentElement!), img: box(img) };
    });
  }

  /** Waits until the image has loaded and shows. */
  async function loaded(dialog: Locator, name: string): Promise<void> {
    await dialog.getByRole("img", { name }).waitFor();
    await waitFor("the image drawn", () =>
      dialog.getByRole("img", { name }).evaluate((el) => {
        const img = el as unknown as { complete: boolean; naturalWidth: number };
        return img.complete && img.naturalWidth > 0;
      }),
    );
  }

  const near = (a: number, b: number, within = 1.5) => Math.abs(a - b) <= within;

  /** Waits until the card fills the window, or until it is a card again (narrower than the window by its margin). */
  async function cardIs(dialog: Locator, want: "window" | "card", what: string): Promise<{ card: Box; stage: Box; img: Box }> {
    const vp = dialog.page().viewportSize()!;
    let last: { card: Box; stage: Box; img: Box } | null = null;
    try {
      await waitFor(what, async () => {
        last = await parts(dialog);
        const full = near(last.card.x, 0) && near(last.card.y, 0) && near(last.card.width, vp.width) && near(last.card.height, vp.height);
        return want === "window" ? full : !full && last.card.width < vp.width - 16;
      });
    } catch (err) {
      throw new Error(`${(err as Error).message}: ${JSON.stringify(last)}`);
    }
    return last!;
  }

  /** The image fitted to the stage, whole and centered: one side fills the stage, the other is centered in it. */
  function assertFitted(p: { stage: Box; img: Box }, what: string): void {
    const { stage, img } = p;
    const across = near(img.width, stage.width) && near(img.y - stage.y, (stage.height - img.height) / 2);
    const down = near(img.height, stage.height) && near(img.x - stage.x, (stage.width - img.width) / 2);
    assert.ok(across || down, `${what}: the image is not fitted to the stage: ${JSON.stringify(p)}`);
    assert.ok(img.x >= stage.x - 1 && img.y >= stage.y - 1 && img.x + img.width <= stage.x + stage.width + 1 && img.y + img.height <= stage.y + stage.height + 1, `${what}: the image runs past the stage: ${JSON.stringify(p)}`);
  }

  async function focusedName(page: Page): Promise<string> {
    return page.evaluate(() => {
      const el = (globalThis as unknown as { document: { activeElement: { getAttribute(n: string): string | null; textContent: string | null } | null } }).document.activeElement;
      return el?.getAttribute("aria-label") ?? el?.textContent?.trim() ?? "";
    });
  }

  /**
   * Focus on Expand, then a window too short for a card, which takes Expand
   * away: focus goes to Zoom in, inside the viewer, where + still zooms. The
   * window then goes back to `size` and the viewer to its rest.
   */
  async function expandLeavesWithFocus(page: Page, dialog: Locator, size: { width: number; height: number }): Promise<void> {
    const expand = dialog.getByRole("switch", { name: "Expand", exact: true });
    await expand.focus();
    await page.setViewportSize({ width: size.width, height: 460 });
    await expand.waitFor({ state: "detached" });
    assert.equal(await focusedName(page), "Zoom in", "focus after Expand left with it");
    const before = (await parts(dialog)).img.width;
    await page.keyboard.press("+");
    await waitFor("+ zooms with focus where Expand handed it", async () => (await parts(dialog)).img.width > before * 1.2);
    await page.keyboard.press("0");
    await page.setViewportSize(size);
    await expand.waitFor();
    const reset = dialog.getByRole("button", { name: "Reset zoom" });
    if ((await reset.count()) > 0) await reset.click();
    await cardIs(dialog, "card", "the card again in a tall window");
  }

  /** Tab, up to a bound, until the named button has focus. */
  async function tabTo(page: Page, name: string): Promise<void> {
    for (let i = 0; i < 12; i++) {
      if ((await focusedName(page)) === name) return;
      await page.keyboard.press("Tab");
    }
    throw new Error(`Tab never reached ${name}, focus is on "${await focusedName(page)}"`);
  }

  /** Two fingers on a line through `at`, spread from `from` px apart to `to`, in small steps. The fingers stay down until `lift` is called. */
  async function pinch(cdp: CDPSession, at: { x: number; y: number }, from: number, to: number): Promise<{ lift(): Promise<void> }> {
    const points = (d: number) => [
      { x: at.x - d / 2, y: at.y, id: 1 },
      { x: at.x + d / 2, y: at.y, id: 2 },
    ];
    const touches = new Touches(cdp);
    await touches.start(points(from));
    const stepsN = 10;
    for (let i = 1; i <= stepsN; i++) await touches.move(points(from + ((to - from) * i) / stepsN));
    return { lift: () => touches.end() };
  }

  async function insets(cdp: CDPSession, page: Page, size: { width: number; height: number }, i: { top: number; bottom: number; side: number }): Promise<void> {
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: i.top, bottom: i.bottom, left: i.side, right: i.side } });
    await page.setViewportSize(size);
    await page.waitForTimeout(250);
  }

  function popup(page: Page): Locator {
    return page.getByRole("dialog", { name: run.handoutTitle });
  }

  describe("raccoon-vtt handout viewer run", { timeout: 300_000 }, () => {
    before(async () => {
      dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      dm = await dmContext.newPage();
      deskContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      desk = await deskContext.newPage();
      phoneContext = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      phone = await phoneContext.newPage();
      phoneCdp = await phoneContext.newCDPSession(phone);
      tabletContext = await browser.newContext({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      tablet = await tabletContext.newPage();
      tabletCdp = await tabletContext.newCDPSession(tablet);
      [dm, desk, phone, tablet].forEach((p, i) => consoles[i]!.attach(p));
      await dmSocket.attach(dmContext, dm);
    });

    after(async () => {
      if (process.env.E2E_DEBUG === "1") {
        for (const c of consoles) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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
      await dmContext?.close();
      await deskContext?.close();
      await phoneContext?.close();
      await tabletContext?.close();
    });

    test("1. a DM's room, three players and a wide handout shown to all", async () => {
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
      const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
      ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });

      await join(deskContext, desk, "Pat");
      await insets(phoneCdp, phone, { width: 844, height: 390 }, { top: 0, bottom: 21, side: 47 });
      await join(phoneContext, phone, "Pip");
      await join(tabletContext, tablet, "Pia");

      run.handoutImage = await upload(dmContext, "handout", await widePicture());
      run.mapImage = await upload(dmContext, "map", await square([90, 140, 80]));
      await ops.send({ t: "handout.show", handout: { id: uuidv7(), assetId: run.handoutImage, title: run.handoutTitle, to: "all" } });
      for (const page of [desk, phone, tablet]) await loaded(popup(page), run.handoutTitle);
    });

    test("2. on a computer the popup is a card, one wheel step takes the window, and Zoom out or Reset zoom brings the card back", async () => {
      const dialog = popup(desk);
      const start = await cardIs(dialog, "card", "the popup as a card");
      assert.ok(near(start.card.width, 720), `the card is ${start.card.width} wide`);
      assertFitted(start, "card fit");
      await dialog.getByRole("switch", { name: "Expand", exact: true }).waitFor();
      assert.equal(await dialog.getByRole("button", { name: "Zoom out", exact: true }).isDisabled(), true, "Zoom out at card fit");
      assert.equal(await dialog.getByRole("button", { name: "Reset zoom" }).count(), 0, "Reset zoom at card fit");
      await shot(desk, "desk-card-fit");

      for (const back of ["Zoom out", "Reset zoom"]) {
        await desk.mouse.move(start.img.x + start.img.width / 2, start.img.y + start.img.height / 2);
        await desk.mouse.wheel(0, -100);
        const grown = await cardIs(dialog, "window", "the card at the window after one wheel step");
        assertFitted(grown, "window fit");
        assert.ok(grown.img.width > start.img.width + 100, `the image did not grow: ${JSON.stringify([start.img, grown.img])}`);
        assert.equal(await dialog.getByRole("button", { name: "Zoom out", exact: true }).isEnabled(), true, "Zoom out at the window's fit");
        if (back === "Zoom out") await shot(desk, "desk-window-fit");
        await dialog.getByRole("button", { name: back, exact: true }).click();
        const again = await cardIs(dialog, "card", `the card again after ${back}`);
        assertFitted(again, `card fit after ${back}`);
      }

      // A double click is a first step too, and the next one zooms in on the spot.
      await desk.mouse.dblclick(start.img.x + start.img.width / 2, start.img.y + start.img.height / 2);
      const clicked = await cardIs(dialog, "window", "the card at the window after a double click");
      assertFitted(clicked, "window fit after a double click");
      await desk.mouse.dblclick(clicked.img.x + clicked.img.width / 2, clicked.img.y + clicked.img.height / 2);
      await waitFor("magnified by a double click", async () => (await parts(dialog)).img.width > clicked.img.width * 2);
      await dialog.getByRole("button", { name: "Reset zoom" }).click();
      await cardIs(dialog, "card", "the card again after Reset zoom");
    });

    test("3. the zoom buttons by keyboard, and + − 0 and the arrows", async () => {
      const dialog = popup(desk);
      const zoomOut = dialog.getByRole("button", { name: "Zoom out", exact: true });
      await tabTo(desk, "Zoom in");
      await desk.keyboard.press("Enter");
      const window = await cardIs(dialog, "window", "Zoom in by keyboard");
      await desk.keyboard.press("Enter");
      await waitFor("magnified by keyboard", async () => (await parts(dialog)).img.width > window.img.width * 1.4);
      await desk.keyboard.press("Shift+Tab");
      assert.equal(await focusedName(desk), "Zoom out");
      await desk.keyboard.press("Enter");
      await waitFor("back at the window's fit", async () => near((await parts(dialog)).img.width, window.img.width));
      await desk.keyboard.press("Enter");
      await cardIs(dialog, "card", "Zoom out by keyboard to the card");
      // Zoom out is now disabled, and focus moved on to Zoom in rather than falling to the page.
      assert.equal(await zoomOut.isDisabled(), true);
      assert.equal(await focusedName(desk), "Zoom in");
      await desk.keyboard.press("Enter");
      await cardIs(dialog, "window", "Zoom in again");
      await tabTo(desk, "Reset zoom");
      await desk.keyboard.press("Enter");
      await cardIs(dialog, "card", "Reset zoom by keyboard");
      assert.equal(await focusedName(desk), "Zoom in");

      // The keys, from the dialog itself as it has focus when it opens.
      await dialog.focus();
      await desk.keyboard.type("+");
      const keyed = await cardIs(dialog, "window", "+ to the window");
      await desk.keyboard.press("=");
      await waitFor("= magnifies", async () => (await parts(dialog)).img.width > keyed.img.width * 1.4);
      const magnified = await parts(dialog);
      await desk.keyboard.press("ArrowRight");
      await waitFor("ArrowRight pans a tenth of the stage", async () => near((await parts(dialog)).img.x, magnified.img.x - magnified.stage.width / 10));
      await desk.keyboard.press("ArrowDown");
      await waitFor("ArrowDown pans a tenth of the stage", async () => near((await parts(dialog)).img.y, magnified.img.y - magnified.stage.height / 10));
      await desk.keyboard.press("ArrowLeft");
      await desk.keyboard.press("ArrowUp");
      await waitFor("back where it was", async () => {
        const p = await parts(dialog);
        return near(p.img.x, magnified.img.x) && near(p.img.y, magnified.img.y);
      });
      await shot(desk, "desk-magnified");
      await desk.keyboard.press("-");
      await waitFor("− to the window's fit", async () => near((await parts(dialog)).img.width, keyed.img.width));
      await desk.keyboard.press("-");
      await cardIs(dialog, "card", "− to the card");
      await desk.keyboard.type("+");
      await desk.keyboard.type("+");
      await waitFor("magnified by keys", async () => (await parts(dialog)).img.width > keyed.img.width * 1.4);
      await desk.keyboard.press("0");
      await cardIs(dialog, "card", "0 to the card");
    });

    test("4. Expand takes the card to the window without a zoom, and Zoom out stops at the window while it is pressed", async () => {
      const dialog = popup(desk);
      const expand = dialog.getByRole("switch", { name: "Expand", exact: true });
      const zoomOut = dialog.getByRole("button", { name: "Zoom out", exact: true });
      assert.equal(await expand.getAttribute("aria-checked"), "false");
      await expand.click();
      assert.equal(await expand.getAttribute("aria-checked"), "true");
      const expanded = await cardIs(dialog, "window", "Expand to the window");
      assertFitted(expanded, "Expand's window fit");
      assert.equal(await zoomOut.isDisabled(), true, "Zoom out at the window's fit with Expand pressed");
      assert.equal(await dialog.getByRole("button", { name: "Reset zoom" }).count(), 0, "Reset zoom at the window's fit with Expand pressed");
      await shot(desk, "desk-expanded");
      await dialog.getByRole("button", { name: "Zoom in", exact: true }).click();
      await waitFor("magnified with Expand pressed", async () => (await parts(dialog)).img.width > expanded.img.width * 1.4);
      await zoomOut.click();
      await waitFor("Zoom out stopped at the window's fit", async () => near((await parts(dialog)).img.width, expanded.img.width));
      assert.equal(await zoomOut.isDisabled(), true);
      await desk.keyboard.press("-");
      await desk.waitForTimeout(150);
      await cardIs(dialog, "window", "still the window after − with Expand pressed");
      await expand.click();
      assert.equal(await expand.getAttribute("aria-checked"), "false");
      await cardIs(dialog, "card", "Expand again back to the card");
    });

    test("4. a window too short for a card takes Expand away, and focus on it goes to Zoom in, where the keys still reach the popup", async () => {
      const dialog = popup(desk);
      await cardIs(dialog, "card", "the popup as a card");
      await expandLeavesWithFocus(desk, dialog, { width: 1280, height: 800 });
    });

    test("5. a sideways phone shows the popup whole-screen from the start, with no Expand, and Zoom in magnifies", async () => {
      const dialog = popup(phone);
      const start = await cardIs(dialog, "window", "the whole screen from the start");
      assertFitted(start, "the sideways phone's fit");
      assert.equal(await dialog.getByRole("switch", { name: "Expand", exact: true }).count(), 0, "Expand on a sideways phone");
      assert.equal(await dialog.getByRole("button", { name: "Zoom out", exact: true }).isDisabled(), true, "Zoom out at the fit");
      assert.equal(await dialog.getByRole("button", { name: "Reset zoom" }).count(), 0);
      // The header's and the zoom buttons' boxes keep clear of the 47 px sides and the 21 px foot.
      for (const name of [`Close ${run.handoutTitle}`, "Zoom in", "Download"]) {
        const b = (await dialog.getByRole("button", { name, exact: true }).boundingBox())!;
        assert.ok(b.x >= 47 - 1 && b.x + b.width <= 844 - 47 + 1 && b.y + b.height <= 390 - 21 + 1, `${name} sits under a safe area: ${JSON.stringify(b)}`);
      }
      await shot(phone, "phone-844x390-fit");
      await dialog.getByRole("button", { name: "Zoom in", exact: true }).tap();
      await waitFor("magnified on the sideways phone", async () => (await parts(dialog)).img.height > start.img.height * 1.4);
      await cardIs(dialog, "window", "still the whole screen");
      await shot(phone, "phone-844x390-magnified");
      await dialog.getByRole("button", { name: "Reset zoom" }).tap();
      await waitFor("back at the fit", async () => near((await parts(dialog)).img.height, start.img.height));
    });

    test("6. on a touch tablet a pinch keeps the card until the fingers lift, then grows it keeping the image's box", async () => {
      const dialog = popup(tablet);
      const start = await cardIs(dialog, "card", "the tablet's card");
      const center = { x: start.stage.x + start.stage.width / 2, y: start.stage.y + start.stage.height / 2 };

      const fingers = await pinch(tabletCdp, center, 100, 250);
      await tablet.waitForTimeout(150);
      const during = await parts(dialog);
      assert.deepEqual(during.card, start.card, "the card changed size under the fingers");
      assert.ok(near(during.img.width, start.img.width * 2.5, 3), `the pinch did not zoom 2.5 times: ${JSON.stringify([start.img, during.img])}`);
      await fingers.lift();
      const grown = await cardIs(dialog, "window", "the card at the window once the fingers lift");
      for (const k of ["x", "y", "width", "height"] as const) assert.ok(Math.abs(grown.img[k] - during.img[k]) < 2, `the image's ${k} moved: ${during.img[k]} to ${grown.img[k]}`);
      assert.equal(await dialog.getByRole("button", { name: "Zoom out", exact: true }).isEnabled(), true);
      await shot(tablet, "tablet-pinch-grown");
      await dialog.getByRole("button", { name: "Reset zoom" }).tap();
      await cardIs(dialog, "card", "Reset zoom back to the card");

      // A small pinch, short of the window's fit (820 / 720 times the card's here): the card grows and the image settles fitted to the window.
      const small = await pinch(tabletCdp, center, 200, 210);
      await tablet.waitForTimeout(150);
      assert.deepEqual((await parts(dialog)).card, start.card, "the card changed size under a small pinch");
      await small.lift();
      const settled = await cardIs(dialog, "window", "the card at the window after a small pinch");
      assertFitted(settled, "a small pinch's window fit");
      assert.equal(await dialog.getByRole("button", { name: "Zoom out", exact: true }).isEnabled(), true, "Zoom out after a small pinch");
      await dialog.getByRole("button", { name: "Reset zoom" }).waitFor();
      await shot(tablet, "tablet-small-pinch-settled");
    });

    test("7. an upright phone zooms a wide image into the stage's whole height", async () => {
      await insets(phoneCdp, phone, { width: 390, height: 844 }, { top: 47, bottom: 34, side: 0 });
      const dialog = popup(phone);
      const start = await cardIs(dialog, "window", "the upright phone's whole screen");
      assertFitted(start, "the upright phone's fit");
      assert.ok(start.img.height < start.stage.height * 0.4, `a wide image at the fit is already tall: ${JSON.stringify(start)}`);
      for (let i = 0; i < 3; i++) await dialog.getByRole("button", { name: "Zoom in", exact: true }).tap();
      let p = start;
      await waitFor("the image over most of the stage's height", async () => {
        p = await parts(dialog);
        const top = Math.max(p.img.y, p.stage.y);
        const bottom = Math.min(p.img.y + p.img.height, p.stage.y + p.stage.height);
        return bottom - top > p.stage.height * 0.8;
      });
      await shot(phone, "phone-390x844-zoomed");
    });

    test("8. the DM's Library: handouts first, clean-up at the foot, and every tile opening the viewer", async () => {
      run.tokenImage = await upload(dmContext, "token", await square([200, 160, 60]));
      await openSideTab(dm, "Library");
      const handouts = dm.getByRole("tabpanel", { name: "Library" }).getByRole("list", { name: "Handouts in this room" });
      await handouts.waitFor();
      // Handouts, Maps, Token images, then the clean-up under its label.
      const order = await dm.evaluate(() => {
        const doc = (globalThis as unknown as { document: { querySelectorAll(s: string): ArrayLike<{ getAttribute(n: string): string | null; textContent: string | null; tagName: string }> } }).document;
        return Array.from(doc.querySelectorAll('ul[aria-label$="in this room"], h3, button')).flatMap((el) => {
          const label = el.tagName === "UL" ? el.getAttribute("aria-label") : (el.textContent ?? "").trim();
          return label && /in this room|^Cleanup$|^Delete \d+ not in use/.test(label) ? [label] : [];
        });
      });
      assert.deepEqual(
        order.map((l) => l.replace(/ \(.*\)/, "")),
        ["Handouts in this room", "Maps in this room", "Token images in this room", "Cleanup", "Delete 2 not in use…"],
        "the DM's library order",
      );
      await shot(dm, "library-dm-order");

      // A tap on a handout's tile opens the viewer at once, under the title of the handout showing it (docs/design/design-v1-pdf-handouts.md 8.4).
      const library = dm.getByRole("tabpanel", { name: "Library" });
      const tile = handouts.getByRole("button", { name: "Handout", exact: true });
      await shot(dm, "library-dm-handout-tile");
      await tile.click();
      const viewer = dm.getByRole("dialog", { name: run.handoutTitle });
      await loaded(viewer, run.handoutTitle);
      assert.equal(await viewer.getByRole("button", { name: "Download" }).count(), 0, "Download in the Library's viewer");
      // Its details sit in the header, and an image in use has no Delete.
      await viewer.getByText(/^2000 × 1000 px, .+\. In use\.$/).waitFor();
      assert.equal(await viewer.getByRole("button", { name: /^Delete/ }).count(), 0, "Delete on an image in use");
      await viewer.getByRole("switch", { name: "Expand", exact: true }).waitFor();
      assertFitted(await cardIs(viewer, "card", "the Library viewer as a card"), "the Library viewer's fit");
      await expandLeavesWithFocus(dm, viewer, { width: 1280, height: 800 });
      await viewer.getByRole("button", { name: "Zoom in", exact: true }).click();
      await cardIs(viewer, "window", "the Library viewer at the window");
      await shot(dm, "library-dm-handout-window");
      await viewer.getByRole("button", { name: `Close ${run.handoutTitle}` }).click();
      await viewer.waitFor({ state: "detached" });
      assert.equal(await focusedName(dm), "Handout", "focus back on the tile");
      // No card under the grid.
      assert.equal(await library.getByRole("button", { name: "View as Pat", exact: true }).count(), 0, "a View card under the grid");

      // A map's viewer is titled "Map". While its image is on the way, the viewer says so.
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      const image = `**/api/assets/${run.mapImage}/full`;
      await dm.route(image, async (route) => {
        await held;
        await route.continue();
      });
      await library.getByRole("list", { name: "Maps in this room" }).getByRole("button", { name: /^Map/ }).click();
      const map = dm.getByRole("dialog", { name: "Map", exact: true });
      await map.getByRole("status").filter({ hasText: "Loading the image…" }).waitFor();
      assert.equal(await map.getByRole("button", { name: "Zoom in", exact: true }).count(), 0, "zoom buttons before the image arrived");
      await shot(dm, "library-dm-map-loading");
      release();
      await loaded(map, "Map");
      await map.getByRole("status").filter({ hasText: "Loading the image…" }).waitFor({ state: "detached" });
      await dm.unroute(image);
      assert.equal(await map.getByRole("button", { name: "Download" }).count(), 0);
      await shot(dm, "library-dm-map");
      await map.getByRole("button", { name: "Close Map" }).click();
      await map.waitFor({ state: "detached" });
    });

    test("9. a player's token image opens in the viewer too", async () => {
      await upload(deskContext, "token", await square([180, 60, 60]));
      await popup(desk).getByRole("button", { name: `Close ${run.handoutTitle}` }).click();
      await popup(desk).waitFor({ state: "detached" });
      await openSideTab(desk, "Library");
      await desk.getByRole("list", { name: "Token images in this room" }).getByRole("button", { name: /^Token image/ }).first().click();
      const viewer = desk.getByRole("dialog", { name: "Token image" });
      await loaded(viewer, "Token image");
      assert.equal(await viewer.getByRole("button", { name: "Download" }).count(), 0);
      await shot(desk, "library-player-token");
      await desk.keyboard.press("Escape");
      await viewer.waitFor({ state: "detached" });
    });

    test("9. focus on Zoom in, as the DM shows the next handout and its image loads, goes to Close, not the page", async () => {
      const pat = Object.values(dmSocket.state!.members).find((m) => m.name === "Pat")!.id;
      // Each its own color, so neither is an image the room already holds.
      const tinted = (rgb: [number, number, number]) => sharp({ create: { width: 2000, height: 1000, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
      const [first, second] = [await upload(dmContext, "handout", await tinted([150, 60, 60])), await upload(dmContext, "handout", await tinted([60, 150, 60]))];
      await ops.send({ t: "handout.show", handout: { id: uuidv7(), assetId: first, title: "The first page", to: [pat] } });
      const firstPopup = desk.getByRole("dialog", { name: "The first page" });
      await loaded(firstPopup, "The first page");
      await firstPopup.getByRole("button", { name: "Zoom in", exact: true }).focus();
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      const image = `**/api/assets/${second}/full`;
      await desk.route(image, async (route) => {
        await held;
        await route.continue();
      });
      await ops.send({ t: "handout.show", handout: { id: uuidv7(), assetId: second, title: "The second page", to: [pat] } });
      const secondPopup = desk.getByRole("dialog", { name: "The second page" });
      await secondPopup.getByRole("status").filter({ hasText: "Loading the image…" }).waitFor();
      assert.equal(await secondPopup.getByRole("button", { name: "Zoom in", exact: true }).count(), 0, "the zoom buttons wait for the image");
      assert.equal(await focusedName(desk), "Close The second page", "focus after the zoom buttons left");
      release();
      await loaded(secondPopup, "The second page");
      await desk.unroute(image);
      for (const title of ["The second page", "The first page"]) {
        const open = desk.getByRole("dialog", { name: title });
        if ((await open.count()) === 0) continue;
        await open.getByRole("button", { name: `Close ${title}` }).click();
        await open.waitFor({ state: "detached" });
      }
    });

    test("10. no page logged an error", () => {
      for (const c of consoles) assert.deepEqual(c.errors, [], `${c.label} logged errors`);
    });
  });
});

// ------------------------------------------------------------ raccoon-vtt: the moves in the DM panel, Scenes, Members, Characters and the party bar (case 9)

describe("raccoon-vtt: the moves in the DM panel, Scenes, Members, Characters and the party bar (case 9)", () => {
  /**
   * The hierarchy pass's moves M4, M5, M7, M8 and M9
   * (docs/design/design-v1-layout-hierarchy.md 6.3, e2e case 9), for a DM at a
   * computer with the side panel, then on a phone:
   *
   * - M4: the DM panel leads with Handouts, then Players' screens, Check
   *   their view, the player link and the table display. Away from the
   *   players' scene, its notice leads Players' screens.
   * - M5, regrouped by the map discovery work and again by the Scenes
   *   reorganization (ms2-1, docs/design/design-v1-map-discovery.md 8.4,
   *   docs/design/design-v1-scenes-reorg.md 3): the scene's name under This
   *   scene, then Light and weather, Fog and vision, Map image with Map
   *   phases after the image, Grid, Walls and movement and Size and view, each a fold that stays as the device left it, then Export.
   *   Scene sound joins them only where the server offers sound files, which
   *   this run's does not.
   * - M7: each other member's Manage opens their Kick and Remove, and
   *   another DM's Remove DM too.
   * - M8: Long rest for the party sits below the list of characters.
   * - M9: the party bar shows AC as an image named "Armor Class 15" and
   *   passive Perception as the text "PP 13".
   *
   * A scratch file, to be folded into e2e/layout.e2e.ts. Panels and sections
   * are found by name, never by position, since the panels' order changes
   * with M3. It runs on E2E_PORT plus eleven, with the smoke run's other
   * environment variables (smoke.e2e.ts).
   */

  let dmContext: BrowserContext;
  let dm: Page;
  let playerContext: BrowserContext;
  let quinnContext: BrowserContext;
  let ops: OpSocket;
  const dmSocket = new SocketWatch("dm");
  const dmConsole = new ConsoleWatch("dm");
  const phoneConsole = new ConsoleWatch("phone");
  const shotsTaken: string[] = [];

  const run = {
    roomId: "",
    roomName: `E2E moves ${new Date().toISOString().slice(0, 19)}`,
    sceneId: "",
    patId: "",
    quinnId: "",
    cellarId: uuidv7(),
    thorn: { id: uuidv7(), characterId: uuidv7() },
    bree: { characterId: uuidv7() },
  };

  /** The few DOM parts the page functions read, typed by hand: the e2e files compile without the DOM library. */
  type El = {
    textContent: string | null;
    parentElement: El | null;
    children: ArrayLike<El>;
    closest(selector: string): El | null;
    querySelectorAll(selector: string): ArrayLike<El>;
  };

  function actor(ac: number, passivePerception: number) {
    return {
      hp: { cur: 24, max: 24, temp: 0 },
      life: "alive",
      ac,
      speeds: { walk: 30 },
      initBonus: 0,
      passivePerception,
      senses: "",
      effects: [],
      deathSaves: { ok: 0, fail: 0 },
      notes: "",
      dmNotes: "",
    };
  }

  /** A screenshot named `moves-<name>.png`, numbered on rather than written over one already there. */
  async function shot(target: Page | Locator, name: string): Promise<void> {
    if (SHOT_DIR === "0") return;
    mkdirSync(SHOT_DIR, { recursive: true });
    let file = path.join(SHOT_DIR, `moves-${name}.png`);
    for (let n = 2; existsSync(file); n++) file = path.join(SHOT_DIR, `moves-${name}-${n}.png`);
    // For a picture taller than the window Chrome lays the page out at the picture's own width for a moment, and the panel would move to a phone's sheet and lose what it asks. So the window grows first.
    const page = "page" in target ? target.page() : null;
    const window = page?.viewportSize();
    const tall = page && window ? Math.ceil((await (target as Locator).boundingBox())?.height ?? 0) : 0;
    if (page && window && tall > window.height) {
      await page.setViewportSize({ width: window.width, height: tall + 200 });
      await target.screenshot({ path: file });
      await page.setViewportSize(window);
    } else await target.screenshot({ path: file });
    shotsTaken.push(file);
  }

  /** The side panel's tab panel after its tab is chosen, or its item in More's list, found by the panel's name. */
  async function sideTab(page: Page, name: string): Promise<Locator> {
    await openSideTab(page, name);
    return page.getByRole("tabpanel", { name: sideTabName(name) });
  }

  /** On a phone: the panel's sheet, opened from the list of panels. */
  async function phoneSheet(page: Page, name: string): Promise<Locator> {
    await page.locator('nav[aria-label="Tools"] button[title="Panels"]').click();
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name, exact: true }).click();
    // The outer match is the panel's sheet, should a panel ever draw a section of the same name inside it, as Party's bar once did.
    const sheet = page.locator(`section[aria-label="${name}"]`).first();
    await sheet.waitFor();
    return sheet;
  }

  /**
   * Each section's and group's label in a panel, in order: the first heading that belongs to the part itself, for the panel's
   * own parts, not one inside a group (Switches). A group is no section (components/Panel.tsx), and its heading
   * holds what it holds while folded, so a group gives its name alone.
   */
  function sectionLabels(panel: Locator): Promise<string[]> {
    const PART = "section, [data-panel-group]";
    return panel.evaluate(
      (root, part) => {
        const panelPart = (root as unknown as El).closest(part);
        const headingOf = (section: El) => Array.from(section.querySelectorAll("h2, h3, h4")).find((h) => h.closest(part) === section);
        // A section with no heading of its own only draws the line over the part in it.
        const partAround = (section: El) => {
          let around = section.parentElement?.closest(part) ?? null;
          while (around && around !== panelPart && !headingOf(around)) around = around.parentElement?.closest(part) ?? null;
          return around;
        };
        return Array.from((root as unknown as El).querySelectorAll(part))
          .filter((section) => partAround(section) === panelPart)
          .map((section) => {
            const heading = headingOf(section);
            const name = heading?.querySelectorAll("[data-words], span[id]")[0];
            return (name ?? heading)?.textContent?.trim() ?? "";
          })
          .filter((label) => label !== "");
      },
      PART,
    );
  }

  async function box(target: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
    const b = await target.boundingBox();
    assert.ok(b, "not on the page");
    return b;
  }

  describe("raccoon-vtt: the hierarchy pass's moves in the DM panel, Scenes, Members, Characters and the party bar", { timeout: 300_000 }, () => {
    before(async () => {
      dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      dm = await dmContext.newPage();
      dmConsole.attach(dm);
      await dmSocket.attach(dmContext, dm);
      playerContext = await browser.newContext();
      quinnContext = await browser.newContext();
    });

    after(async () => {
      if (process.env.E2E_DEBUG === "1") {
        console.error(`[${dmConsole.label}] errors`, dmConsole.errors, "warnings", dmConsole.warnings);
        console.error(server?.output().split("\n").slice(-40).join("\n"));
      }
      if (shotsTaken.length > 0) console.error(`screenshots:\n${shotsTaken.join("\n")}`);
      ops?.close();
      if (run.roomId && dmContext) {
        try {
          const res = await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
          if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
        } catch (err) {
          console.error(`Deleting room ${run.roomId} failed`, err);
        }
      }
      await dmContext?.close();
      await playerContext?.close();
      await quinnContext?.close();
    });

    test("1. a DM's room with Pat, who plays Thorn (AC 15, passive Perception 13), Bree with no player yet, and Quinn, a second DM", async () => {
      await dm.goto(`${server.origin}/`);
      await dm.getByLabel("Room name").fill(run.roomName);
      await dm.getByLabel("Your name").fill("Dana the DM");
      const password = await dm.getByLabel("Player password").inputValue();
      await dm.getByRole("button", { name: "Create room" }).click();
      await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
      const link = (await dm.locator("code").first().textContent()) ?? "";
      const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
      assert.ok(match, `DM link looks wrong: ${link}`);
      run.roomId = match[1]!.replace("-", "");
      await dm.getByLabel("I saved my DM link").check();
      await dm.getByRole("button", { name: "Continue to the room" }).click();
      await waitFor("the DM's snapshot", () => dmSocket.state);
      run.sceneId = dmSocket.state!.meta.playerSceneId!;
      const bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;

      // Pat joins over the API alone: the roster and the party bar need a player, not a player's screen.
      const headers = { Origin: server.origin, "content-type": "application/json" };
      const joined = await playerContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
      assert.ok(joined.ok(), `joining answered ${joined.status()}`);
      const { ticket } = (await joined.json()) as { ticket: string };
      const done = await playerContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
      assert.ok(done.ok(), `completing the join answered ${done.status()}`);
      run.patId = ((await done.json()) as { member: { id: string } }).member.id;

      // Quinn becomes a DM through an invite, so the roster has a DM row to manage.
      const invite = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/dm/invite`, { headers, data: {} });
      assert.ok(invite.ok(), `minting an invite answered ${invite.status()}`);
      const { token } = (await invite.json()) as { token: string };
      const redeemed = await quinnContext.request.post(`${server.origin}/api/rooms/${run.roomId}/dm/redeem`, { headers, data: { token, name: "Quinn" } });
      assert.ok(redeemed.ok(), `redeeming the invite answered ${redeemed.status()}`);
      run.quinnId = ((await redeemed.json()) as { memberId: string }).memberId;

      const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
      ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
      await ops.send({ t: "character.create", character: { id: run.thorn.characterId, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: actor(15, 13) } });
      await ops.send({ t: "character.create", character: { id: run.bree.characterId, name: "Bree", size: "medium", ownerIds: [], actor: actor(12, 11) } });
      await ops.send({
        t: "token.create",
        token: { id: run.thorn.id, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "pc", name: "Thorn", x: Math.floor(bounds.w / 2), y: Math.floor(bounds.h / 2), disposition: "ally", actor: { ref: run.thorn.characterId } },
      });
      await waitFor("Thorn's token in the DM's view", () => dmSocket.state?.tokens[run.thorn.id]);
    });

    test("2. M4: the DM panel leads with what the players' screens show, then the checks, the player link and the table display", async () => {
      const panel = await sideTab(dm, "DM");
      const show = panel.getByRole("button", { name: "Show a handout…", exact: true });
      await show.waitFor();
      const folds = await panel.locator('[data-kind="openLine"]').evaluateAll((all) => all.map((el) => (el as unknown as { querySelector(s: string): { textContent: string | null } | null }).querySelector("[data-words]")?.textContent?.trim()));
      assert.deepEqual(folds, ["Preview", "Player link", "Table display"]);

      // Black out, rare and drastic, does not sit under the panel's first control.
      const order = [show, panel.getByRole("button", { name: "Bring everyone here" }), panel.getByRole("switch", { name: "Follow me" }), panel.getByRole("switch", { name: "Black out players' screens" }), foldLine(panel, "Preview")];
      for (let i = 1; i < order.length; i++) assert.ok((await box(order[i - 1]!)).y < (await box(order[i]!)).y, `the DM panel in order at ${i}`);

      await openGroup(panel, "Preview");
      const checks = foldPart(panel, "Preview");
      await checks.getByRole("combobox", { name: "View as a player" }).waitFor();
      assert.equal(await checks.getByRole("switch", { name: /^Follow me|^Black out/ }).count(), 0);
      await shot(panel, "dm-panel-order");
    });

    test("3. M4: away from the players' scene, the notice leads the DM panel, and Party sight sits in Preview", async () => {
      const players = dmSocket.state!.scenes[run.sceneId]!.name;
      await ops.send({
        t: "scene.create",
        scene: { id: run.cellarId, name: "Cellar", bounds: { w: 12, h: 8 }, background: "#2b2b31", fogEnabled: false, autoWalls: "off", blockMovement: false, vision: { on: true, light: "dark" } },
      });
      const scenes = await sideTab(dm, "Scenes");
      await scenes.getByRole("button", { name: /^Cellar/ }).click();
      await waitFor("the DM on the cellar", () => dmSocket.you?.sceneId === run.cellarId || null, 30_000);

      const panel = await sideTab(dm, "DM");
      const notice = panel.getByRole("status").filter({ hasText: /^You are looking at a different scene than the players/ });
      await notice.waitFor();
      assert.ok((await box(notice)).y < (await box(panel.getByRole("button", { name: "Show a handout…", exact: true }))).y, "the notice comes first");
      assert.equal(await panel.getByRole("button", { name: "Bring everyone here" }).getAttribute("aria-disabled"), "true");
      await foldPart(panel, "Preview").getByRole("switch", { name: /^Party sight/ }).waitFor();
      assert.equal(await panel.getByRole("switch", { name: /^Party sight/ }).count(), 1);
      await shot(panel, "dm-panel-away-from-players");

      await (await sideTab(dm, "Scenes")).getByRole("button", { name: new RegExp(`^${players}`) }).click();
      await waitFor("the DM back on the players' scene", () => dmSocket.you?.sceneId === run.sceneId || null, 30_000);
    });

    test("4. ms2-1: the scene's settings are its name under This scene, then Light and weather, Fog and vision, Map image, Grid, Walls and movement, Size and view and Export, each a fold the device remembers, with no Delete", async () => {
      let panel = await sideTab(dm, "Scenes");
      // This run's server offers no sound files, so Scene sound is not drawn (docs/design/design-v1-scenes-reorg.md 5).
      const groups = SCENE_GROUP_NAMES.filter((group) => group !== "Scene sound");
      // docs/design/design-v1-map-discovery.md 8.4 and docs/design/design-v1-design-pass.md 4.1: the name first, under This scene, then the groups.
      const name = panel.getByRole("textbox", { name: "Scene name" }).last();
      await name.waitFor();
      assert.equal(await name.evaluate((el) => (el as unknown as El).closest("section")?.querySelectorAll("h2, h3, h4")[0]?.textContent), "This scene", "the name is under its own label, apart from New scene");
      let labels = await sectionLabels(panel);
      assert.deepEqual(labels.slice(labels.indexOf("This scene")), ["This scene", ...groups]);
      // Light and weather alone starts open, each header a button saying so.
      for (const group of groups) assert.equal(await sceneGroupFold(panel, group).getAttribute("aria-expanded"), group === "Light and weather" ? "true" : "false", `${group} on a computer`);
      for (const group of groups) await openSceneGroup(panel, group);
      // The map image has a group of its own over the grid's, and Fog sits in Fog and vision.
      let map = sceneGroup(panel, "Map image");
      const grid = sceneGroup(panel, "Grid");
      const add = map.getByRole("button", { name: "Add a map image…" });
      await map.getByText("No map image yet.", { exact: true }).waitFor();
      assert.ok((await box(add)).y < (await box(grid.getByRole("switch", { name: "Grid lines" }))).y, "the map image comes before the grid");
      assert.equal(await grid.getByRole("switch", { name: /^Fog/ }).count(), 0, "Fog is left in Grid");
      const walls = sceneGroup(panel, "Walls and movement");
      const order = [walls.getByRole("switch", { name: /^Walls and ledges block players' moves/ }), walls.getByRole("combobox", { name: "Automatic walls" }), walls.getByRole("button", { name: "Open the builder" }), walls.getByRole("button", { name: "Clear the build" })];
      for (let i = 1; i < order.length; i++) assert.ok((await box(order[i - 1]!)).y <= (await box(order[i]!)).y, `Walls and movement in order at ${i}`);
      const sceneOwn = sceneGroup(panel, "Size and view");
      for (const what of ["Squares across", "Background color"]) await sceneOwn.getByLabel(what).waitFor();
      await sceneOwn.getByRole("button", { name: "Save current view" }).waitFor();
      await map.scrollIntoViewIfNeeded();
      await shot(dm, "scenes-settings-no-map");

      // A group folded stays folded on this device after a reload, and opens again with a tap.
      const fold = sceneGroupFold(panel, "Size and view");
      await fold.click();
      assert.equal(await fold.getAttribute("aria-expanded"), "false");
      assert.equal(await sceneOwn.getByRole("button", { name: "Save current view" }).isVisible(), false, "a folded group hides its settings");
      await dm.reload();
      await dm.getByRole("status", { name: "Connected" }).first().waitFor();
      panel = await sideTab(dm, "Scenes");
      await waitFor("Size and view folded after the reload", async () => ((await sceneGroupFold(panel, "Size and view").getAttribute("aria-expanded")) === "false" ? true : null));
      assert.equal(await sceneGroupFold(panel, "Map image").getAttribute("aria-expanded"), "true");
      await openSceneGroup(panel, "Size and view");
      map = sceneGroup(panel, "Map image");

      // On the players' scene the picker comes after its warning, with the first map's fog choice, under the row as before.
      await map.getByRole("button", { name: "Add a map image…" }).click();
      const picker = map.getByLabel("Choose the image");
      await picker.waitFor({ state: "attached" });
      await map.getByText(/^The players are on this scene\./).waitFor();
      await map.getByRole("checkbox", { name: /^Start it under fog/ }).waitFor();
      await shot(map, "scenes-map-image-asks-first");
      const image = path.join(work, "cave.png");
      await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: 90, g: 80, b: 70 } } }).png().toFile(image);
      await picker.setInputFiles(image);
      await waitFor("the map on the scene", () => dmSocket.state?.scenes[run.sceneId]?.map ?? null, 30_000);
      // A first image with no scale in its name brings up the grid tool, as before.
      await dm.getByRole("button", { name: "Select", exact: true }).click();

      panel = await sideTab(dm, "Scenes");
      map = sceneGroup(panel, "Map image");
      const replace = map.getByRole("button", { name: "Replace map image…" });
      await replace.waitFor();
      await map.getByRole("button", { name: "Remove map image" }).waitFor();
      await map.getByText("A 500 × 400 px image.", { exact: true }).waitFor();
      // Map phases shows once the scene has a map image, between the image and the grid, a part of the group and no section.
      const phases = map.getByRole("heading", { name: "Map phases", exact: true });
      assert.ok((await box(replace)).y < (await box(phases)).y && (await box(phases)).y < (await box(grid.getByRole("switch", { name: "Grid lines" }))).y, "Map phases comes between the image and the grid");
      labels = await sectionLabels(panel);
      assert.deepEqual(labels.slice(labels.indexOf("This scene")), ["This scene", ...groups]);
      await map.scrollIntoViewIfNeeded();
      await shot(dm, "scenes-settings-with-map");
      // Step 8's phone page shares this device's storage, and opens on the starts.
      await dm.evaluate(() => (globalThis as unknown as { localStorage: { removeItem(k: string): void } }).localStorage.removeItem("rvtt.sceneSettingsFolds"));
    });

    test("5. M7: Manage on a member's row opens their Kick and Remove, and another DM's Remove DM, each with its confirm, and closes them again", async () => {
      await sideTab(dm, "Menu");
      await dm.getByRole("button", { name: /^Members/ }).click();
      const roster = dm.getByRole("list", { name: "Members" });
      await roster.waitFor();
      const manage = roster.getByRole("button", { name: "Manage Pat", exact: true });
      assert.equal(await manage.getAttribute("aria-expanded"), "false");
      assert.equal(await dm.getByRole("button", { name: "Kick…", exact: true }).count(), 0, "Kick shows before Manage");
      assert.equal(await dm.getByRole("button", { name: "Remove…", exact: true }).count(), 0, "Remove shows before Manage");
      // The DM's own row has nothing to manage.
      assert.equal(await roster.getByRole("button", { name: /^Manage Dana/ }).count(), 0);

      await manage.click();
      assert.equal(await manage.getAttribute("aria-expanded"), "true");
      const actions = dm.locator(`[id="${await manage.getAttribute("aria-controls")}"]`);
      assert.equal(await actions.getAttribute("aria-label"), "Manage Pat");
      await actions.getByRole("button", { name: "Kick…", exact: true }).waitFor();
      await actions.getByRole("button", { name: "Remove…", exact: true }).waitFor();
      assert.equal(await actions.getByRole("button", { name: "Remove DM" }).count(), 0, "a player has no Remove DM");
      await shot(dm, "members-manage-open");

      // Remove asks first, as before, and Cancel leaves Pat as they are.
      await actions.getByRole("button", { name: "Remove…", exact: true }).click();
      const removing = actions.getByRole("group", { name: /^Sign Pat out on every device and take them off this list\?/ });
      await removing.waitFor();
      await removing.getByRole("button", { name: "Cancel" }).click();
      await removing.waitFor({ state: "detached" });

      // Kick asks first, then signs Pat out and says so.
      await actions.getByRole("button", { name: "Kick…", exact: true }).click();
      const kicking = actions.getByRole("group", { name: /^Sign Pat out on every device\?/ });
      await kicking.waitFor();
      await pressSettled();
      await kicking.getByRole("button", { name: "Kick", exact: true }).click();
      await dm.getByRole("status").filter({ hasText: "Pat was signed out." }).waitFor();
      assert.ok(dmSocket.state?.members[run.patId], "a kick keeps Pat in the roster");

      // Manage closes the actions, and what happened still shows under the row.
      await manage.click();
      assert.equal(await manage.getAttribute("aria-expanded"), "false");
      assert.equal(await manage.getAttribute("aria-controls"), null);
      assert.equal(await dm.getByRole("button", { name: "Kick…", exact: true }).count(), 0, "Kick still shows after Manage closed");
      await dm.getByRole("status").filter({ hasText: "Pat was signed out." }).waitFor();

      // Another DM's row holds Remove DM as well, first, as before.
      const manageQuinn = roster.getByRole("button", { name: "Manage Quinn", exact: true });
      assert.equal(await dm.getByRole("button", { name: "Remove DM" }).count(), 0, "Remove DM shows before Manage");
      await manageQuinn.click();
      assert.equal(await manageQuinn.getAttribute("aria-expanded"), "true");
      const quinn = dm.locator(`[id="${await manageQuinn.getAttribute("aria-controls")}"]`);
      assert.deepEqual((await quinn.getByRole("button").allTextContents()).map((t) => t.trim()), ["Kick…", "Remove DM…", "Remove…"]);
      await quinn.getByRole("button", { name: "Remove DM…", exact: true }).click();
      const undoing = quinn.getByRole("group", { name: /^Quinn loses DM on every device/ });
      await undoing.waitFor();
      await undoing.getByRole("button", { name: "Cancel" }).click();
      await manageQuinn.click();
      assert.equal(await dm.getByRole("button", { name: "Remove DM" }).count(), 0, "Remove DM still shows after Manage closed");
      await dm.getByRole("button", { name: "Back to Menu" }).click();
    });

    test("6. M8: Long rest for the party sits below the DM's list of characters", async () => {
      const panel = await sideTab(dm, "Characters");
      const rest = panel.getByRole("button", { name: "Long Rest for the party", exact: true });
      await rest.waitFor();
      const restTop = (await box(rest)).y;
      for (const name of ["Bree", "Thorn"]) {
        const row = panel.getByRole("button", { name: new RegExp(`^${name}\\b`) });
        const b = await box(row);
        assert.ok(b.y + b.height <= restTop, `${name}'s row ends at ${b.y + b.height}, under Long Rest at ${restTop}`);
      }
      assert.ok((await box(panel.getByRole("button", { name: "New character…" }))).y < restTop, "New character still leads");
      await shot(panel, "characters-long-rest-below");
    });

    test("7. M9: the party bar shows Thorn's AC as an image named Armor Class 15 and passive Perception as PP 13", async () => {
      const party = dm.getByRole("region", { name: "Party" });
      await party.waitFor();
      const badge = party.getByRole("img", { name: "Armor Class 15", exact: true });
      await badge.waitFor();
      assert.equal(await badge.getAttribute("title"), "Armor Class");
      const size = await box(badge);
      assert.deepEqual([size.width, size.height], [20, 18], "the sm badge for two digits");
      await party.getByText("PP 13", { exact: true }).waitFor();
      assert.equal(await party.getByText("Passive Perception 13", { exact: true }).count(), 1, "the words a screen reader reads");
      // The value is no longer named only in a tooltip.
      assert.equal(await party.locator('[title="AC"], [title="Passive Perception"]').count(), 0);
      await shot(party, "party-bar-ac-pp");
    });

    test("8. on a phone: Manage takes a 44 px tap, and the moved controls show in their sheets", async () => {
      // A page of its own: reloading the wide one just after it shrank to a phone's size sometimes landed on Home.
      const phone = await dmContext.newPage();
      phoneConsole.attach(phone);
      await phone.setViewportSize({ width: 390, height: 844 });
      await phone.goto(`${server.origin}/r/${run.roomId}`);
      await phone.getByRole("status", { name: "Connected" }).first().waitFor();

      let sheet = await phoneSheet(phone, "Menu");
      await sheet.getByRole("button", { name: /^Members/ }).click();
      const manage = sheet.getByRole("button", { name: "Manage Pat", exact: true });
      await manage.click();
      const m = await box(manage);
      assert.ok(m.width >= 44 && m.height >= 44, `Manage is ${m.width} by ${m.height}`);
      for (const name of ["Kick…", "Remove…"]) {
        const b = await box(sheet.getByRole("button", { name, exact: true }));
        assert.ok(b.width >= 44 && b.height >= 44, `${name} is ${b.width} by ${b.height}`);
      }
      await shot(phone, "phone-members-manage-open");
      await sheet.getByRole("button", { name: /^Close (Menu|Members)$/ }).click();

      sheet = await phoneSheet(phone, "DM");
      await sheet.getByRole("button", { name: "Show a handout…", exact: true }).waitFor();
      await shot(phone, "phone-dm-panel");
      await sheet.getByRole("button", { name: "Close DM" }).click();

      sheet = await phoneSheet(phone, "Scenes");
      // A phone starts every group but Light and weather folded (docs/design/design-v1-scenes-reorg.md 3).
      for (const group of SCENE_GROUP_NAMES.filter((name) => name !== "Scene sound")) {
        const open = group === "Light and weather" ? "true" : "false";
        assert.equal(await sceneGroupFold(sheet, group).getAttribute("aria-expanded"), open, `${group} on a phone`);
      }
      await shot(phone, "phone-scenes-folded");
      const replace = (await openSceneGroup(sheet, "Map image")).getByRole("button", { name: "Replace map image…" });
      await replace.scrollIntoViewIfNeeded();
      const r = await box(replace);
      assert.ok(r.height >= 44, `Replace map image is ${r.height} tall`);
      await shot(phone, "phone-scenes-map-image");
      await sheet.getByRole("button", { name: "Close Scenes" }).click();

      sheet = await phoneSheet(phone, "Party");
      await sheet.getByRole("img", { name: "Armor Class 15", exact: true }).waitFor();
      await sheet.getByText("PP 13", { exact: true }).waitFor();
      await shot(phone, "phone-party");
      await sheet.getByRole("button", { name: "Close Party" }).click();
      await phone.close();
    });

    test("9. no page errors along the way", () => {
      assert.deepEqual([...dmConsole.errors, ...phoneConsole.errors].filter((e) => e.startsWith("uncaught")), []);
    });
  });
});
