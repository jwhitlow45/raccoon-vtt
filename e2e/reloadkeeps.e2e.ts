import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { DEFAULT_SNAPSHOT_BUDGET } from "../server/rooms/budgets.ts";
import { ConsoleWatch, openPage, openSideTab, OpSocket, Shots, sideTabName, sleep, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";
import { openGroup } from "./helpers/groups.ts";
import { cookieOf, createRoom, creature, deleteRoom, joinRoom } from "./helpers/room.ts";

/**
 * What a page that reloads opens on again
 * (docs/design/design-v1-reload-keeps.md, steps `rk-`): the DM's own scene
 * and floor, a player's pick of a floor, the open panel with its page and
 * scroll, and the selection with its bar. And where it opens as it always
 * did: in a preview, after the room was left or the seat was lost, and in a
 * new tab. pageupdate.e2e.ts has the same over an update, and the map's
 * place and the tool in hand are reloadkeeps-map's and reloadkeeps-tools'.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and twelve. The
 * other environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 112;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-reloadkeeps-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

let server: Server;
let browser: Browser;
let ops: OpSocket;

const run = {
  roomId: "",
  roomName: `E2E reload keeps ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  patId: "",
  mat: "",
  loft: uuidv7(),
  crypt: uuidv7(),
  cellar: uuidv7(),
  thorn: uuidv7(),
  thornToken: uuidv7(),
  goblin: uuidv7(),
  rat: uuidv7(),
  lore: uuidv7(),
  secret: uuidv7(),
  thornEntry: uuidv7(),
  goblinEntry: uuidv7(),
};

/** One person's page, with what came and went on its socket. */
class Seat {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly socket: SocketWatch;
  readonly console: ConsoleWatch;
  /** When this session asked for each snapshot, which every page of one cookie shares. */
  readonly asked: number[];
  constructor(label: string, context: BrowserContext, page: Page, asked: number[] = []) {
    this.asked = asked;
    this.context = context;
    this.page = page;
    this.socket = new SocketWatch(label);
    this.console = new ConsoleWatch(label);
    this.console.expectSocketFailures = true;
    this.console.attach(page);
  }
  /** Leaves room in the session's minute, so no page waits for its own snapshot (docs/design/design.md 10.4). */
  async paced(): Promise<void> {
    const { windowMs, sessionCount } = DEFAULT_SNAPSHOT_BUDGET;
    const most = sessionCount - 3;
    const recent = this.asked.filter((at) => at > Date.now() - windowMs);
    if (recent.length >= most) await sleep(recent[recent.length - most]! + windowMs - Date.now() + 250);
    this.asked.push(Date.now());
  }
  /** Runs what opens the room anew, until its snapshot is in and its page drew it, or its black screen. */
  async opens(how: () => Promise<unknown>, dark = false): Promise<void> {
    await this.paced();
    const sockets = this.socket.sockets;
    await how();
    await waitFor(`${this.socket.label}'s room`, () => (this.socket.sockets > sockets && this.socket.received.slice(this.socket.openedAt.at(-1)).some((f) => f.startsWith('{"t":"snapshot"'))) || null);
    if (!dark) await this.page.locator(".konvajs-content").first().waitFor();
    await twoFrames(this.page);
  }
  reload(): Promise<void> {
    return this.opens(() => this.page.reload());
  }
  /** The frames sent since the page's newest socket opened that name a scene. */
  get asks(): { t: string; sceneId: string | null }[] {
    return this.socket.sent.map((f) => JSON.parse(f) as { t: string; sceneId?: string }).filter((m) => m.t === "hello" || m.t === "scene").map((m) => ({ t: m.t, sceneId: m.sceneId ?? null }));
  }
  /** The record this tab keeps, as the page stored it. */
  record(): Promise<string | null> {
    return this.page.evaluate((id) => sessionStorage.getItem(`rvtt.place.${id}`), run.roomId);
  }
}

const twoFrames = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

async function seat(label: string, options: Parameters<Browser["newContext"]>[0], same?: Seat): Promise<Seat> {
  const on = same?.context ?? (await browser.newContext(options));
  on.setDefaultTimeout(15_000);
  const page = await on.newPage();
  const made = new Seat(label, on, page, same?.asked);
  await made.socket.attach(on, page);
  return made;
}

let dana: Seat;
let pat: Seat;
const roomUrl = () => `${server.origin}/r/${run.roomId}`;
const closed: Seat[] = [];

/** What a person has open, read off the page: the floor its button names, the tab, and the bar's creature. */
async function standing(s: Seat): Promise<{ floor: string | null; tab: string | null; bar: string | null }> {
  const first = async (selector: string) => {
    const el = s.page.locator(selector).filter({ visible: true }).first();
    return (await el.count()) === 0 ? null : el;
  };
  const floor = await (await first('[data-floors="button"]'))?.getAttribute("aria-label");
  const tab = await (await first('[role="tablist"][aria-label="Panels"] [role="tab"][aria-selected="true"]'))?.innerText();
  const bar = await (await first('[aria-label$=" actions"]'))?.getAttribute("aria-label");
  return { floor: floor?.replace(/^Floor: /, "").replace(/\. Show another floor$/, "") ?? null, tab: tab?.trim() ?? null, bar: bar ?? null };
}

/** How far the panel on screen is scrolled. */
const scrolled = (s: Seat) => s.page.getByRole("tabpanel").first().evaluate((el) => {
  type Box = { scrollTop: number; querySelectorAll(q: string): Iterable<Box> };
  const box = el as unknown as Box;
  return Math.round(Math.max(box.scrollTop, ...[...box.querySelectorAll("*")].map((e) => e.scrollTop)));
});
const toasts = (s: Seat) => s.page.locator("[data-toast]").allInnerTexts();
const headed = async (s: Seat, name: string) => s.page.getByRole("heading", { name }).filter({ visible: true }).first().waitFor();

/** Presses a key of the map's, with the pointer over it and focus off every field. */
async function key(s: Seat, k: string): Promise<void> {
  await s.page.mouse.move(450, 450);
  await s.page.keyboard.press(k);
  await twoFrames(s.page);
}

async function goTo(s: Seat, scene: string, id: string): Promise<void> {
  await openSideTab(s.page, "Scenes");
  await s.paced();
  await s.page.getByRole("tabpanel").getByRole("button", { name: new RegExp(`^${scene}`) }).first().click();
  await waitFor(`${s.socket.label} on ${scene}`, () => s.socket.you?.sceneId === id || null);
  await twoFrames(s.page);
}

describe("raccoon-vtt a page that reloads comes back as it was", { timeout: 600_000, concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dana = await seat("dana", { viewport: DESK });
    const made = await createRoom(dana.page, { origin: server.origin, roomName: run.roomName, yourName: "Dana" });
    run.roomId = made.roomId;
    run.password = made.password;
    await waitFor("Dana's snapshot", () => dana.socket.state);
    run.mat = dana.socket.state!.meta.playerSceneId!;
    pat = await seat("pat", { viewport: DESK });
    run.patId = await joinRoom(pat.context, { origin: server.origin, roomId: run.roomId, password: run.password, name: "Pat", color: "#4ea1ff" });
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(dana.context, server.origin) });
    const monster = (id: string, name: string, sceneId: string, x: number) => ({ t: "token.create" as const, token: { id, sceneId, kind: "monster" as const, name, x, y: 6, size: "medium" as const, disposition: "hostile" as const, visibility: "all" as const, actor: { inline: creature(12) } } });
    const paragraph = (text: string) => ({ id: `b${Math.random().toString(36).slice(2, 12).padEnd(11, "0")}`, text });
    const list: Parameters<OpSocket["send"]>[0][] = [
      { t: "scene.create", scene: { id: run.loft, name: "Battle mat", bounds: { w: 30, h: 20 } }, floor: { beside: run.mat, side: "above", besideName: "Ground floor" } },
      { t: "floor.open", sceneId: run.loft, open: true },
      { t: "scene.create", scene: { id: run.crypt, name: "Crypt", bounds: { w: 30, h: 20 } } },
      { t: "scene.create", scene: { id: run.cellar, name: "Crypt", bounds: { w: 30, h: 20 } }, floor: { beside: run.crypt, side: "below", besideName: "Nave" } },
      { t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: creature(20) } },
      { t: "token.create", token: { id: run.thornToken, sceneId: run.mat, kind: "pc", name: "Thorn", x: 5, y: 6, size: "medium", disposition: "ally", visibility: "all", actor: { ref: run.thorn } } },
      monster(run.goblin, "Goblin", run.mat, 10),
      monster(run.rat, "Rat", run.cellar, 10),
      { t: "journal.create", page: { id: run.lore, title: "The old well", access: "all", blocks: Array.from({ length: 40 }, (_, i) => paragraph(`Line ${i} of what the well says at night.`)) } },
    ];
    for (const op of list) await ops.send(op);
    await pat.opens(() => pat.page.goto(roomUrl()));
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") for (const s of [dana, pat]) console.error(`[${s?.socket.label}]`, s?.console.errors, s?.console.warnings);
    ops?.close();
    if (run.roomId) await deleteRoom(dana.context, server.origin, run);
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("rk-1. a DM on a floor of their own scene, with a creature selected and its panel scrolled, comes back there, however often, and the players' scene never shows", async () => {
    await goTo(dana, "Crypt", run.crypt);
    await key(dana, "[");
    await tapCell(dana.page, { x: 10, y: 6 });
    await openSideTab(dana.page, "Token");
    await dana.page.getByRole("tabpanel", { name: sideTabName("Token") }).getByText("Uses and rest").hover();
    await dana.page.mouse.wheel(0, 260);
    await waitFor("the Token panel scrolled", async () => (await scrolled(dana)) >= 200 || null);
    await sleep(300);
    const was = { ...(await standing(dana)), scroll: await scrolled(dana) };
    assert.match(was.floor ?? "", /floor/i);
    assert.equal(was.tab, "Token");
    await shots.take(dana.page, "rk-1-before");

    const entries = await dana.page.evaluate(() => history.length);
    const asks = dana.asks.length;
    await dana.reload();
    await waitFor("the Token panel where it was", async () => (await scrolled(dana)) === was.scroll || null);
    assert.deepEqual({ ...(await standing(dana)), scroll: await scrolled(dana) }, was);
    assert.deepEqual(dana.asks.slice(asks), [{ t: "hello", sceneId: run.crypt }], "asked for with the first message, and nothing after it");
    assert.deepEqual(await toasts(dana), ["Only you see Crypt. Players are on Battle mat."]);
    assert.deepEqual(await dana.page.evaluate(() => [document.activeElement === document.body, history.length]), [true, entries], "nothing took focus or a step of Back");
    await shots.take(dana.page, "rk-1-after");

    // Twice in one breath: the second reload may come before the first page read anything.
    await dana.opens(async () => {
      await dana.page.evaluate(() => void setTimeout(() => location.reload(), 100));
      await dana.page.reload({ waitUntil: "commit" }).catch(() => undefined);
      await dana.page.reload();
    });
    assert.deepEqual(await standing(dana), { floor: was.floor, tab: was.tab, bar: was.bar });
    for (let i = 0; i < 5; i++) await dana.reload();
    await waitFor("the Token panel where it was after seven reloads", async () => (await scrolled(dana)) === was.scroll || null);
    assert.deepEqual(await standing(dana), { floor: was.floor, tab: was.tab, bar: was.bar });
  });

  test("rk-1. over a line so slow that the room comes long after the page, the panel still comes back where it was scrolled", async () => {
    const page = await dana.context.newPage();
    const slow = { ms: 0 };
    await page.routeWebSocket(/\/ws\?room=/, (ws) => {
      const up = ws.connectToServer();
      ws.onMessage((m) => up.send(m));
      up.onMessage((m) => void setTimeout(() => ws.send(m), slow.ms));
    });
    const s = new Seat("the slow page", dana.context, page, dana.asked);
    const opens = async (how: () => Promise<unknown>) => {
      await s.paced();
      await how();
      await page.locator(".konvajs-content").first().waitFor();
      await twoFrames(page);
    };
    await opens(() => page.goto(roomUrl()));
    await tapCell(page, { x: 10, y: 6 });
    await openSideTab(page, "Token");
    await page.getByRole("tabpanel", { name: sideTabName("Token") }).getByText("Uses and rest").hover();
    await page.mouse.wheel(0, 260);
    await waitFor("the Token panel scrolled", async () => (await scrolled(s)) >= 200 || null);
    await sleep(300);
    const at = await scrolled(s);
    slow.ms = 2_500;
    await opens(async () => {
      await page.reload();
      // The room is not there yet, and the panel does not say that nothing is selected.
      const panel = page.getByRole("tabpanel", { name: sideTabName("Token") });
      await panel.getByText("Loading…").waitFor();
      assert.equal(await panel.getByText("Click a token to see it here").filter({ visible: true }).count(), 0);
    });
    await waitFor("the Token panel where it was", async () => (await scrolled(s)) === at || null, 5_000);
    assert.deepEqual(s.console.errors, []);
    await page.close();
  });

  test("rk-2. a page whose process dies comes back to the place of at most five seconds before, and one that died there twice opens as it always did", async () => {
    // A page that crashed answers Playwright no more, so this one is driven through the browser's own port.
    const dir = mkdtempSync(path.join(work, "chrome-"));
    const context = await chromium.launchPersistentContext(dir, { channel: "chrome", headless: process.env.E2E_HEADED !== "1", viewport: DESK, args: ["--remote-debugging-port=0"] });
    try {
      await context.addCookies(await dana.context.cookies(server.origin));
      const page = context.pages()[0] ?? (await context.newPage());
      const dies = new Seat("the page that dies", context, page, dana.asked);
      await dies.socket.attach(context, page);
      await dies.opens(() => page.goto(roomUrl()));
      await goTo(dies, "Crypt", run.crypt);
      await openSideTab(page, "Journal");
      await waitFor("the timer's record", async () => ((await dies.record()) ?? "").includes('"tab":"journal"') || null, 8_000);

      const port = readFileSync(path.join(dir, "DevToolsActivePort"), "utf8").split("\n")[0]!;
      const target = ((await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[]).find((t) => t.type === "page" && t.url.includes("/r/"))!;
      /** One command of the DevTools protocol, which a page that is dying may never answer. */
      const tell = async (method: string, params: object = {}): Promise<unknown> => {
        const socket = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((open, fail) => ((socket.onopen = open), (socket.onerror = fail)));
        const answer = new Promise((done) => (socket.onmessage = (m) => {
          const got = JSON.parse(String(m.data)) as { id?: number; result?: unknown };
          if (got.id === 1) done(got.result);
        }));
        socket.send(JSON.stringify({ id: 1, method, params }));
        const got = await Promise.race([answer, sleep(2_500)]);
        socket.close();
        return got;
      };
      const read = async () => {
        const got = (await tell("Runtime.evaluate", { returnByValue: true, expression: `JSON.stringify([document.querySelector('[role="tab"][aria-selected="true"]')?.textContent?.trim(), JSON.parse(sessionStorage.getItem("rvtt.place.${run.roomId}") ?? "null")?.reads ?? null, document.querySelector("[data-toast]")?.textContent ?? null, document.querySelector(".konvajs-content") !== null])` })) as { result?: { value?: string } } | undefined;
        return JSON.parse(got?.result?.value ?? "[]") as [string?, (number | null)?, (string | null)?, boolean?];
      };
      const seen: (string | undefined)[] = [];
      for (let death = 1; death <= 3; death++) {
        await tell("Page.crash");
        await sleep(500);
        await dies.paced();
        await tell("Page.reload");
        const [tab] = await waitFor(`the page after death ${death}`, async () => {
          const now = await read();
          return now[3] === true ? now : null;
        }, 20_000);
        seen.push(tab);
      }
      assert.deepEqual(seen, ["Journal", "Journal", "Initiative"]);
    } finally {
      await Promise.race([context.close(), sleep(5_000)]);
    }
  });

  test("rk-3. with a preview open there is no record, and a reload by hand ends on the players' scene with Initiative, as it always did", async () => {
    await waitFor("a record", () => dana.record(), 8_000);
    for (const kind of ["party", "tv"] as const) {
      await goTo(dana, "Crypt", run.crypt);
      await openPreview(kind);
      assert.equal(await dana.record(), null, `${kind}: dropped as it opens`);
      await sleep(5_500);
      assert.equal(await dana.record(), null, `${kind}: and the timer writes none`);
      if (kind === "party") {
        await dana.page.locator('dialog[aria-label^="Viewing as"]').getByRole("button", { name: "Exit", exact: true }).first().click();
        await waitFor("a record again after Exit", () => dana.record(), 8_000);
        await openPreview(kind);
      }
      await dana.reload();
      assert.equal(dana.socket.you?.sceneId, run.mat);
      assert.equal((await standing(dana)).tab, "Initiative");
      assert.deepEqual(await toasts(dana), []);
    }
  });

  test("rk-5. the kept scene deleted meanwhile gives the players' scene with Select and nothing selected, and says nothing of a failure", async () => {
    const tomb = uuidv7();
    const bat = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tomb, name: "Tomb", bounds: { w: 30, h: 20 } } });
    await ops.send({ t: "token.create", token: { id: bat, sceneId: tomb, kind: "monster", name: "Bat", x: 10, y: 6, size: "medium", disposition: "hostile", visibility: "all", actor: { inline: creature(4) } } });
    await goTo(dana, "Tomb", tomb);
    await tapCell(dana.page, { x: 10, y: 6 });
    await openSideTab(dana.page, "Journal");
    assert.equal((await standing(dana)).bar, "Bat actions");
    await dana.opens(async () => {
      await dana.page.goto("about:blank");
      await ops.send({ t: "scene.delete", sceneId: tomb });
      await dana.page.goBack();
    });
    assert.equal(dana.socket.you?.sceneId, run.mat);
    assert.deepEqual(await standing(dana), { floor: "Ground floor", tab: "Journal", bar: null });
    assert.equal(await dana.page.locator('nav[aria-label="Tools"] button[data-active="true"]').first().getAttribute("aria-label").then((l) => l?.startsWith("Select") ?? null), true);
    assert.deepEqual(await toasts(dana), []);
  });

  test("rk-5. in the background the words wait until the page is looked at, and say where the players are by then", async () => {
    await goTo(dana, "Crypt", run.crypt);
    await ops.send({ t: "room.setPlayerScene", sceneId: run.crypt });
    await waitFor("the players in the crypt", () => dana.socket.state?.meta.playerSceneId === run.crypt || null);
    const looks = (on: boolean) => dana.page.evaluate((now) => {
      (globalThis as unknown as { rvttLooks: boolean }).rvttLooks = now;
      document.dispatchEvent(new Event("visibilitychange"));
    }, on);
    await dana.page.addInitScript(() => {
      const g = globalThis as unknown as { rvttLooks?: boolean };
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (g.rvttLooks === true ? "visible" : "hidden") });
    });
    // The players were on the DM's scene, and another DM moves them off it while the page is gone.
    await dana.opens(async () => {
      await dana.page.goto("about:blank");
      await ops.send({ t: "room.setPlayerScene", sceneId: run.mat });
      await dana.page.goBack();
    });
    assert.equal(dana.socket.you?.sceneId, run.crypt, "the DM stays, as on an open page");
    assert.deepEqual(await toasts(dana), []);
    await looks(true);
    await dana.page.locator("[data-toast]").filter({ hasText: "Only you see Crypt. Players are on Battle mat." }).waitFor();

    await dana.reload();
    await ops.send({ t: "room.setPlayerScene", sceneId: run.crypt });
    await waitFor("the players in the crypt again", () => dana.socket.state?.meta.playerSceneId === run.crypt || null);
    await looks(true);
    await sleep(300);
    assert.deepEqual(await toasts(dana), [], "they are here by then");
    await ops.send({ t: "room.setPlayerScene", sceneId: run.mat });
    await waitFor("the players on the mat", () => dana.socket.state?.meta.playerSceneId === run.mat || null);
    // A page of its own again, which the browser shows.
    const fresh = await seat("dana", {}, dana);
    closed.push(dana);
    await dana.page.close();
    dana = fresh;
    await dana.opens(() => dana.page.goto(roomUrl()));
    assert.equal(dana.socket.you?.sceneId, run.mat, "a new tab opens as it always did");
    assert.equal((await standing(dana)).tab, "Initiative");
  });

  test("rk-6. a player's pick of a floor comes back as a pick, and ends with their own turn, a closed floor or their creature's move", async () => {
    const floor = async () => (await standing(pat)).floor;
    const away = (meanwhile: () => Promise<unknown>) => pat.opens(async () => {
      await pat.page.goto("about:blank");
      await meanwhile();
      await pat.page.goBack();
    });
    const pickLoft = async () => {
      for (let i = 0; i < 2 && (await floor()) === "Ground floor"; i++) await key(pat, "]");
      assert.notEqual(await floor(), "Ground floor");
    };
    assert.equal(await floor(), "Ground floor");
    await pickLoft();
    const loft = await floor();
    await pat.reload();
    await pat.reload();
    assert.equal(await floor(), loft);
    await pat.page.locator("[data-toast]").count().then((n) => assert.equal(n, 0, "a player is told nothing"));

    await ops.send({ t: "encounter.start", entries: [{ id: run.goblinEntry, tokenId: run.goblin, value: 20 }, { id: run.thornEntry, tokenId: run.thornToken, value: 10 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("the Goblin's turn", () => pat.socket.state?.encounter?.activeEntryId === run.goblinEntry || null);
    await pickLoft();
    await pat.reload();
    assert.equal(await floor(), loft, "another's turn runs on");
    await away(() => ops.send({ t: "encounter.next" }));
    assert.equal(await floor(), "Ground floor", "their own turn began meanwhile");
    await pickLoft();
    await pat.reload();
    assert.equal(await floor(), loft, "picked in their own turn, which still runs");
    await away(() => ops.send({ t: "token.update", tokenId: run.thornToken, patch: { sceneId: run.loft, x: 4, y: 4 } }).then(() => ops.send({ t: "token.update", tokenId: run.thornToken, patch: { sceneId: run.loft, x: 5, y: 4 } })));
    assert.equal(await floor(), loft, "their creature's floor by now");
    await ops.send({ t: "token.update", tokenId: run.thornToken, patch: { sceneId: run.mat, x: 5, y: 6 } });
    await waitFor("Pat follows Thorn down", async () => (await floor()) === "Ground floor" || null);
    await pickLoft();
    await away(() => ops.send({ t: "floor.open", sceneId: run.loft, open: false }));
    assert.equal(await floor(), null, "one floor is left, which has no button");
    await ops.send({ t: "floor.open", sceneId: run.loft, open: true });
    await ops.send({ t: "encounter.end" });
  });

  test("rk-6. a creature hidden meanwhile is not selected, and a Journal page taken from its readers gives the list, while one still theirs comes back where it was read", async () => {
    await openSideTab(pat.page, "Journal");
    await pat.page.getByRole("tabpanel").getByRole("button", { name: /The old well/ }).first().click();
    await headed(pat, "The old well");
    await pat.page.getByRole("tabpanel", { name: sideTabName("Journal") }).hover();
    await pat.page.mouse.wheel(0, 400);
    await waitFor("the page scrolled", async () => (await scrolled(pat)) >= 200 || null);
    await tapCell(pat.page, { x: 10, y: 6 });
    await waitFor("the Goblin selected", async () => (await standing(pat)).bar === "Goblin actions" || null);
    const at = await scrolled(pat);
    await pat.reload();
    await headed(pat, "The old well");
    await waitFor("the page where it was read", async () => (await scrolled(pat)) === at || null);
    assert.equal((await standing(pat)).bar, "Goblin actions");

    await pat.opens(async () => {
      await pat.page.goto("about:blank");
      await ops.send({ t: "token.update", tokenId: run.goblin, patch: { visibility: "dm" } });
      await ops.send({ t: "journal.update", pageId: run.lore, patch: { access: "dm" } });
      await pat.page.goBack();
    });
    assert.deepEqual([(await standing(pat)).tab, (await standing(pat)).bar], ["Journal", null]);
    assert.equal(await pat.page.getByRole("heading", { name: "The old well" }).count(), 0);
    const record = await waitFor("a record of the new page", async () => {
      const now = await pat.record();
      return now !== null && (JSON.parse(now) as { reads: number; pages: { journal: string | null } }).pages.journal === null ? now : null;
    }, 8_000);
    assert.equal(record.includes(run.goblin) || record.includes(run.lore), false, "nothing of either is kept on");
    await ops.send({ t: "journal.update", pageId: run.lore, patch: { access: "all" } });
    await ops.send({ t: "token.update", tokenId: run.goblin, patch: { visibility: "all" } });
    await sleep(500);
    assert.equal(await pat.page.getByRole("heading", { name: "The old well" }).count(), 0, "and it does not open by itself once it is back");
    assert.equal((await standing(pat)).bar, null);
  });

  test("rk-7. a reload into a blackout keeps the panel and drops what was on the map", async () => {
    await tapCell(pat.page, { x: 10, y: 6 });
    await waitFor("the Goblin selected", async () => (await standing(pat)).bar === "Goblin actions" || null);
    await pat.opens(async () => {
      await pat.page.goto("about:blank");
      await ops.send({ t: "view.blackout", blackout: true });
      await pat.page.goBack();
    }, true);
    await ops.send({ t: "view.blackout", blackout: false });
    await pat.page.locator(".konvajs-content").first().waitFor();
    await twoFrames(pat.page);
    assert.deepEqual(await standing(pat), { floor: "Ground floor", tab: "Journal", bar: null });
  });

  test("rk-7. Leave room, Back to Home and a lost seat leave no record, and a link in a new tab brings none", async () => {
    const had = () => waitFor("a record", () => pat.record(), 8_000);
    await had();
    const other = await seat("pat's second tab", {}, pat);
    await other.opens(() => other.page.goto(roomUrl()));
    assert.equal((await standing(other)).tab, "Initiative");
    await other.page.close();

    await openSideTab(pat.page, "Menu");
    await pat.page.getByRole("tabpanel").getByRole("button", { name: /^Leave room/ }).first().click();
    await waitFor("Home", () => new URL(pat.page.url()).pathname === "/" || null);
    assert.equal(await pat.record(), null, "left by its button");

    await pat.opens(() => pat.page.evaluate((path) => {
      history.pushState(null, "", path);
      dispatchEvent(new PopStateEvent("popstate"));
    }, `/r/${run.roomId}`));
    assert.equal((await standing(pat)).tab, "Initiative");
    await had();
    await pat.page.goBack();
    await waitFor("Home again", () => new URL(pat.page.url()).pathname === "/" || null);
    assert.equal(await pat.record(), null, "left by Back");

    // The seat goes while the page is open, and the same player comes in again elsewhere.
    await pat.opens(() => openPage(pat.page, roomUrl()));
    await openSideTab(pat.page, "Journal");
    await had();
    pat.console.allow.push(/status of 40[13] .*\/me\)$/);
    const kicked = await dana.context.request.delete(`${server.origin}/api/rooms/${run.roomId}/members/${run.patId}/grants`, { headers: { Origin: server.origin } });
    assert.equal(kicked.status(), 204);
    await waitFor("the record gone with the seat", async () => (await pat.record()) === null || null);
    const again = await joinRoom(pat.context, { origin: server.origin, roomId: run.roomId, password: run.password, name: "Pat", color: "#4ea1ff" });
    await pat.reload();
    assert.equal((await standing(pat)).tab, "Initiative", "a new seat starts as one");

    // And while the page is away.
    await openSideTab(pat.page, "Journal");
    await waitFor("a record of the Journal", async () => ((await pat.record()) ?? "").includes('"tab":"journal"') || null, 8_000);
    await pat.page.goto("about:blank");
    assert.equal((await dana.context.request.delete(`${server.origin}/api/rooms/${run.roomId}/members/${again}/grants`, { headers: { Origin: server.origin } })).status(), 204);
    await pat.page.goBack();
    await pat.page.getByLabel("Player password").waitFor();
    assert.equal(await pat.record(), null);
  });

  test("rk-7. a phone's sheet comes back open at its normal height, and Back closes it and then leaves the room", async () => {
    const phone = await seat("sam", { viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await joinRoom(phone.context, { origin: server.origin, roomId: run.roomId, password: run.password, name: "Sam", color: "#c05050" });
    await openPage(phone.page, `${server.origin}/`);
    await phone.opens(() => phone.page.goto(roomUrl()));
    const sheet = phone.page.locator('dialog[data-rvtt-sheet][aria-label="Journal"]');
    await phone.page.locator('button[title="Panels"]').tap();
    await phone.page.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Journal/ }).tap();
    await sheet.waitFor();
    await sleep(400);
    const [height, entries] = [(await sheet.boundingBox())!.height, await phone.page.evaluate(() => history.length)];
    for (let i = 0; i < 3; i++) await phone.reload();
    await sheet.waitFor();
    await sleep(400);
    assert.deepEqual([(await sheet.boundingBox())!.height, await phone.page.evaluate(() => history.length)], [height, entries]);
    assert.equal(await phone.page.evaluate(() => ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName ?? "")), false, "no keyboard opens");
    await shots.take(phone.page, "rk-7-phone-sheet");
    await phone.page.goBack();
    await sheet.waitFor({ state: "detached" });
    assert.equal(new URL(phone.page.url()).pathname.startsWith("/r/"), true);
    await phone.page.goBack();
    await waitFor("Home", () => new URL(phone.page.url()).pathname === "/" || null);
    assert.deepEqual(phone.console.errors, []);
    await phone.context.close();
  });

  test("rk-10. no page logged an error", () => {
    for (const s of [dana, pat, ...closed]) assert.deepEqual(s.console.errors, [], s.socket.label);
  });
});

/** Opens the party's or the TV's view from the DM panel. */
async function openPreview(kind: "party" | "tv"): Promise<void> {
  await openSideTab(dana.page, "DM");
  await openGroup(dana.page.getByRole("tabpanel", { name: sideTabName("DM") }), "Preview");
  await dana.paced();
  await dana.page.locator(`[data-search="dm.preview.${kind}"]`).click();
  await dana.page.locator('dialog[aria-label^="Viewing as"]').waitFor();
}
