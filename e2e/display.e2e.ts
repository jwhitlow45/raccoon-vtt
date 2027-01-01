import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type WebSocketRoute } from "playwright-core";
import sharp from "sharp";
import { addSound, soundProbe, SOUND_TEST_FLAG } from "./soundRoom.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { mapCanvasBox, ConsoleWatch, openSideTab, OpSocket, Shots, sleep, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";

/**
 * The table display (docs/design/design-v1-dm-tools.md 3.1) where the live play
 * review after wave 5 found it broken (LP5-DISPLAY): a DM on a desktop, a
 * TV at 1920 x 1080 paired with a code, and a player on a phone for the
 * X-card and for saving a handout with its Download button.
 *
 * It runs with `pnpm test:e2e` on its own port: E2E_PORT plus four, as
 * tools.e2e.ts does, since the runs never overlap. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 4;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-display-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);
const TV = { width: 1920, height: 1080 };

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let tvContext: BrowserContext;
let playerContext: BrowserContext;
let dm: Page;
let tv: Page;
let player: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const tvSocket = new SocketWatch("display");
const playerSocket = new SocketWatch("player");
const dmConsole = new ConsoleWatch("dm");
const tvConsole = new ConsoleWatch("display");
const playerConsole = new ConsoleWatch("player");

const run = {
  roomId: "",
  roomName: `E2E display ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  password: "",
  handoutImage: "",
  fight: { scenes: ["", ""] as readonly [string, string] },
  otherRoomId: "",
  otherRoomName: `E2E display other ${new Date().toISOString().slice(0, 19)}`,
};

/** The camera of a page's map, the display's unless told otherwise, from Konva's own stage. */
async function mapCamera(page = tv): Promise<{ x: number; y: number; scale: number; width: number; height: number } | null> {
  return page.evaluate(() => {
    const konva = (globalThis as unknown as { Konva?: { stages: { x(): number; y(): number; scaleX(): number; width(): number; height(): number }[] } }).Konva;
    const stage = konva?.stages[0];
    return stage ? { x: stage.x(), y: stage.y(), scale: stage.scaleX(), width: stage.width(), height: stage.height() } : null;
  });
}

type View = { x: number; y: number; w: number; h: number };

/** The last DM camera the display received. */
function lastView(): View | null {
  for (let i = tvSocket.received.length - 1; i >= 0; i--) {
    const f = JSON.parse(tvSocket.received[i]!) as { t?: string; e?: { k?: string } & View };
    if (f.t === "eph" && f.e?.k === "view") return f.e;
  }
  return null;
}

/** Waits until the display fits the area a DM device sent: the same center, and the whole area in sight. */
async function waitForTvOn(view: () => View | null, what: string): Promise<void> {
  let seen = "";
  try {
    await waitFor(what, async () => {
      const v = view();
      const cam = await mapCamera();
      if (!v || !cam) return (seen = `view ${JSON.stringify(v)}, camera ${JSON.stringify(cam)}`) && null;
      const cx = (cam.width / 2 - cam.x) / cam.scale;
      const cy = (cam.height / 2 - cam.y) / cam.scale;
      const across = cam.width / cam.scale;
      const down = cam.height / cam.scale;
      seen = `view ${JSON.stringify(v)}, display center ${cx.toFixed(2)},${cy.toFixed(2)} showing ${across.toFixed(2)} by ${down.toFixed(2)}`;
      return Math.abs(cx - v.x) < 0.25 && Math.abs(cy - v.y) < 0.25 && across >= v.w * 0.98 && down >= v.h * 0.98 && (across <= v.w * 1.02 || down <= v.h * 1.02);
    });
  } catch (err) {
    throw new Error(`${(err as Error).message}: ${seen}`);
  }
}

/** That the display's view is the DM's own map: the ground in the middle of the DM's screen, and as much around it. */
async function assertDmsOwn(view: View): Promise<void> {
  const own = await mapCamera(dm);
  assert.ok(own);
  const at = { x: (own.width / 2 - own.x) / own.scale, y: (own.height / 2 - own.y) / own.scale, w: own.width / own.scale, h: own.height / own.scale };
  for (const side of ["x", "y", "w", "h"] as const) assert.ok(Math.abs(view[side] - at[side]) < 0.05, `the display got ${JSON.stringify(view)} of a map at ${JSON.stringify(at)}`);
}

type Part = { left: number; top: number; right: number; bottom: number };

const turnBanner = (page = tv) => page.getByRole("status").filter({ hasText: /^Round \d/ });
const datePill = (page = tv) => page.getByRole("status", { name: /^Time: / });

/** The room in the turn's pill over the box of its first line and under its last one's, and how far each line, or the one both share, stands from its middle. */
const turnRoom = () =>
  turnBanner().evaluate((el) => {
    type Rect = { left: number; top: number; right: number; bottom: number };
    type El = { getBoundingClientRect(): Rect; querySelector(q: string): El | null; children: ArrayLike<El>; lastElementChild: El };
    const document = (globalThis as unknown as { document: { createRange(): { selectNodeContents(n: unknown): void; getBoundingClientRect(): Rect } } }).document;
    const letters = (e: El) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return range.getBoundingClientRect();
    };
    const pill = el as unknown as El;
    const box = pill.getBoundingClientRect();
    const name = pill.lastElementChild;
    const [round, who] = [letters(pill.children[0]!), letters(name.querySelector("span[aria-hidden]") ?? name)];
    const off = (left: number, right: number) => (left + right) / 2 - (box.left + box.right) / 2;
    const two = who.top >= round.bottom - 1;
    // A name cut beside the round may end up to a letter before its room does.
    const sides = two ? [off(round.left, round.right), off(who.left, who.right)] : name.querySelector("span[aria-hidden]") ? [] : [off(round.left, who.right)];
    return { over: pill.children[0]!.getBoundingClientRect().top - box.top, under: box.bottom - name.getBoundingClientRect().bottom, sides };
  });

/** The words of what has the focus on the TV, or "" with nothing focused. */
const focusedWords = () =>
  tv.evaluate(() => {
    const { activeElement: at, body } = (globalThis as unknown as { document: { body: unknown; activeElement: { textContent: string | null; getAttribute(name: string): string | null } | null } }).document;
    return at === null || at === body ? "" : (at.getAttribute("aria-label") ?? at.textContent ?? "");
  });

/** The display's camera once two looks at it agree, of the map that shows: a new scene or Text size brings a new one. */
async function restingCamera(page = tv): Promise<{ x: number; y: number; scale: number } | null> {
  let last = "";
  return waitFor("the display's map at rest", async () => {
    await sleep(150);
    const now = await page.evaluate(() => {
      type Stage = { x(): number; y(): number; scaleX(): number; width(): number; visible(): boolean; container(): { isConnected: boolean } };
      const { stages } = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
      const stage = stages.filter((s) => s.width() > 0 && s.visible() && s.container().isConnected).at(-1);
      return stage ? { x: stage.x(), y: stage.y(), scale: stage.scaleX() } : null;
    });
    const same = JSON.stringify(now) === last;
    last = JSON.stringify(now);
    return same ? now : null;
  });
}

/** That the whole scene, which has no fog, shows under the turn and the date, with the fit's own room between. */
async function assertFramedUnder(what: string): Promise<void> {
  const cam = (await restingCamera())!;
  let foot = 0;
  for (const pill of [turnBanner(), datePill()]) {
    const box = (await pill.count()) > 0 ? await pill.boundingBox() : null;
    if (box) foot = Math.max(foot, box.y + box.height);
  }
  assert.ok(foot > 0 && cam.y >= foot + 23, `the map starts at ${cam.y} and its cover ends at ${foot}, ${what}`);
}

/** A name that must reach no player and no display. */
const LURKER = "Zhentarim Lurker";

/** Two goblins of one name, a hero and a creature the players can't see, in a fight not yet started, on a scene of their own. */
async function startFight(): Promise<void> {
  const scenes = [uuidv7(), uuidv7()] as const;
  run.fight.scenes = scenes;
  await ops.send({ t: "scene.create", scene: { id: scenes[0], name: "The bridge", bounds: { w: 24, h: 14 }, background: "#3a3a30" } });
  await ops.send({ t: "scene.create", scene: { id: scenes[1], name: "The far bank", bounds: { w: 30, h: 12 }, background: "#30403a" } });
  await ops.send({ t: "room.setPlayerScene", sceneId: scenes[0] });
  await waitFor("the display on the bridge", () => (tvSocket.state?.meta.playerSceneId === scenes[0] ? true : null));
  const actor = { hp: { cur: 11, max: 11, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
  const [first, second, hero, lurker] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
  const token = (id: string, extra: Record<string, unknown>) => ops.send({ t: "token.create", token: { id, sceneId: scenes[0], size: "medium", visibility: "all", actor: { inline: actor }, ...extra } });
  await token(hero, { kind: "pc", name: "Thorn Ironbark", disposition: "ally", x: 4, y: 7 });
  await token(first, { kind: "monster", name: "Goblin Warrior", disposition: "hostile", x: 16, y: 5 });
  await token(second, { kind: "monster", name: "Goblin Warrior", disposition: "hostile", x: 18, y: 8 });
  await token(lurker, { kind: "monster", name: LURKER, disposition: "hostile", visibility: "dm", x: 20, y: 3 });
  await ops.send({ t: "encounter.start", entries: [[first, 20], [lurker, 15], [hero, 12], [second, 5]].map(([tokenId, value]) => ({ id: uuidv7(), tokenId, value })) });
  await waitFor("the fight on the display", () => (tvSocket.state?.encounter ? true : null));
}

async function endFight(): Promise<void> {
  await ops.send({ t: "encounter.end" });
  await turnBanner().waitFor({ state: "detached" });
  await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
  for (const sceneId of run.fight.scenes) await ops.send({ t: "scene.delete", sceneId });
}

/** A handout's parts on screen once two looks at them agree: each line of its title by its letters, the line under it, the room its picture is fitted to, and its bar. */
async function settledParts(dialog: Locator) {
  let last = "";
  return waitFor("the handout at rest", async () => {
    await sleep(100);
    const now = await dialog.evaluate((el) => {
      type Rect = { left: number; top: number; right: number; bottom: number };
      type El = { getBoundingClientRect(): Rect; querySelector(q: string): El | null; querySelectorAll(q: string): ArrayLike<El>; textContent: string | null; getAttribute(n: string): string | null; firstChild: unknown };
      const d = el as unknown as El;
      const box = (e: El): Rect => {
        const { left, top, right, bottom } = e.getBoundingClientRect();
        return { left, top, right, bottom };
      };
      const letters = (e: El): Rect => {
        const range = (globalThis as unknown as { document: { createRange(): { selectNodeContents(n: unknown): void; getBoundingClientRect(): Rect } } }).document.createRange();
        range.selectNodeContents(e);
        const { left, top, right, bottom } = range.getBoundingClientRect();
        return { left, top, right, bottom };
      };
      const title = d.querySelector("h2");
      const titleLines = title ? Array.from(title.querySelectorAll("span")).map(letters) : [];
      return {
        rows: titleLines.length,
        titleLines,
        title: title ? box(title) : null,
        under: box(d.querySelector("p")!),
        picture: box(d.querySelector("img:not([aria-hidden])")!),
        bar: box(d.querySelector('[role="toolbar"]')!),
        buttons: Array.from(d.querySelectorAll('[role="toolbar"] button')).map((b) => ({ ...box(b), words: b.getAttribute("aria-label") ?? b.textContent ?? "" })),
      };
    });
    const same = JSON.stringify(now) === last;
    last = JSON.stringify(now);
    return same ? now : null;
  });
}

/** Presses a handout's Close, which takes no press for half a second from the first look at it. */
async function closeHandout(page: Page, title: string): Promise<void> {
  const dialog = page.getByRole("dialog", { name: title });
  await dialog.waitFor();
  await pressSettled();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
}

/** A picture in one color, wider than tall as most handouts are. */
function picture(width: number, height: number, background = { r: 60, g: 60, b: 200 }): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
}

type Pixel = { x: number; y: number; cell: { x: number; y: number } };

/**
 * The bright pixels of the display's screen, each with the world cell its
 * middle shows, read through the map edge's own transform, so Top-down and
 * Isometric read alike. On a scene with a dark ground, no grid and nothing
 * on it, the map's edge is all there is brighter than the ground and the
 * fog. `cellPx` is a cell's size on screen along the ground.
 */
async function brightPixels(): Promise<{ pixels: Pixel[]; scale: number }> {
  const t = await waitFor("the edge on the display's map", () =>
    tv.evaluate(() => {
      type Stage = { width(): number; visible(): boolean; container(): { getBoundingClientRect(): { left: number; top: number } }; findOne(s: string): { getAbsoluteTransform(): { getMatrix(): number[] } } | undefined };
      const { stages } = (globalThis as unknown as { Konva: { stages: Stage[] } }).Konva;
      for (const s of stages) {
        const edge = s.width() > 0 && s.visible() ? s.findOne(".mapEdge") : undefined;
        if (!edge) continue;
        const { left, top } = s.container().getBoundingClientRect();
        const [a, b, c, d, e, f] = edge.getAbsoluteTransform().getMatrix() as [number, number, number, number, number, number];
        return { a, b, c, d, e: e + left, f: f + top };
      }
      return null;
    }),
  );
  const det = t.a * t.d - t.b * t.c;
  const { data, info } = await sharp(await tv.screenshot()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixels: Pixel[] = [];
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 3;
      if (Math.max(data[i]!, data[i + 1]!, data[i + 2]!) < 60) continue;
      const dx = x + 0.5 - t.e;
      const dy = y + 0.5 - t.f;
      pixels.push({ x, y, cell: { x: (t.d * dx - t.c * dy) / det, y: (t.a * dy - t.b * dx) / det } });
    }
  }
  return { pixels, scale: Math.sqrt(Math.abs(det)) };
}

/** What the page's share sheet does, stubbed: missing ("none"), sharing, or closed by the player ("cancel"). */
async function shareStub(page: Page, mode: "none" | "share" | "cancel"): Promise<void> {
  await page.evaluate((m) => {
    type Shared = { name: string; type: string; bytes: string };
    const w = globalThis as unknown as { navigator: object; __shared?: Shared | null; btoa(s: string): string };
    w.__shared = null;
    const canShare = m === "none" ? undefined : () => true;
    const share =
      m === "none"
        ? undefined
        : async (data: { files: { name: string; type: string; arrayBuffer(): Promise<ArrayBuffer> }[] }) => {
            const file = data.files[0]!;
            const bytes = new Uint8Array(await file.arrayBuffer());
            let text = "";
            for (const b of bytes) text += String.fromCharCode(b);
            w.__shared = { name: file.name, type: file.type, bytes: w.btoa(text) };
            if (m === "cancel") throw new DOMException("The share was cancelled", "AbortError");
          };
    Object.defineProperty(w.navigator, "canShare", { configurable: true, value: canShare });
    Object.defineProperty(w.navigator, "share", { configurable: true, value: share });
  }, mode);
}

/** The file the stubbed share sheet was given, or null. */
function sharedFile(page: Page): Promise<{ name: string; type: string; bytes: string } | null> {
  return page.evaluate(() => (globalThis as unknown as { __shared?: { name: string; type: string; bytes: string } | null }).__shared ?? null);
}

describe("raccoon-vtt table display run", { timeout: 300_000 }, () => {
  before(async () => {
    // vol-d plays room sound on the display, which the server allows only with its switch on.
    process.env.ROOM_SOUND = "1";
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1", args: ["--autoplay-policy=no-user-gesture-required"] });
    dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    tvContext = await browser.newContext({ viewport: TV });
    playerContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    await tvContext.addInitScript(SOUND_TEST_FLAG);
    dm = await dmContext.newPage();
    tv = await tvContext.newPage();
    player = await playerContext.newPage();
    dmConsole.attach(dm);
    tvConsole.attach(tv);
    playerConsole.attach(player);
    await dmSocket.attach(dmContext, dm);
    await tvSocket.attach(tvContext, tv);
    await playerSocket.attach(playerContext, player);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, tvConsole, playerConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
    for (const [roomId, name] of [[run.roomId, run.roomName], [run.otherRoomId, run.otherRoomName]] as const) {
      if (!roomId || !dmContext) continue;
      try {
        const res = await dmContext.request.delete(`${server.origin}/api/rooms/${roomId}`, { headers: { Origin: server.origin }, data: { name } });
        if (!res.ok()) console.error(`Deleting room ${roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("1. the DM creates a room, and a TV with no room cookie pairs with a code", async () => {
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
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });

    await openSideTab(dm, "DM");
    await openGroup(dm, "Table display");
    await dm.getByRole("button", { name: "Add a TV" }).click();
    const code = (await dm.locator('[aria-label^="Display code "]').textContent()) ?? "";
    await dm.getByText("0 is zero and 1 is one. A code has no letters O, I or L.").waitFor();
    await dm.getByRole("button", { name: "Done" }).click();
    await tv.goto(`${server.origin}/display`);
    await tv.getByLabel("Code from the DM's screen").fill(code);
    await tv.getByRole("button", { name: "Connect" }).click();
    await waitFor("the display's snapshot", () => tvSocket.state);
    await dm.getByRole("status").filter({ hasText: "1 table display connected." }).waitFor();
  });

  test("2. a handout shown to everyone fits the TV whole, its shape kept", async () => {
    const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, {
      headers: { Origin: server.origin, "content-type": "image/png" },
      data: await picture(800, 600),
    });
    assert.ok(res.ok(), `uploading the handout answered ${res.status()}`);
    run.handoutImage = ((await res.json()) as { id: string }).id;
    const handoutId = uuidv7();
    await ops.send({ t: "handout.show", handout: { id: handoutId, assetId: run.handoutImage, title: "Map of the crypt", to: "all" } });

    const img = tv.getByRole("dialog", { name: "Map of the crypt" }).getByRole("img", { name: "Map of the crypt" });
    await waitFor("the handout's picture", () =>
      img.evaluate((el) => {
        const picture = el as unknown as { complete: boolean; naturalWidth: number };
        const style = (globalThis as unknown as { getComputedStyle(el: unknown): { opacity: string } }).getComputedStyle(el);
        return picture.complete && picture.naturalWidth > 0 && style.opacity === "1";
      }),
    );
    // The picture is drawn inside its box, contained, so the box must lie on the screen.
    const box = await img.boundingBox();
    assert.ok(box, "the handout's picture has no box");
    assert.ok(box.y >= 0 && box.y + box.height <= TV.height && box.x >= 0 && box.x + box.width <= TV.width, `the handout runs off the screen: ${JSON.stringify(box)}`);
    // Contained, a 4:3 picture on a 16:9 screen is as tall as its box and narrower.
    const drawnWidth = (box.height * 800) / 600;
    assert.ok(drawnWidth <= box.width + 1, `the picture is cut: ${JSON.stringify(box)}`);
    await shots.take(tv, "display-handout-fits");

    await ops.send({ t: "handout.close", handoutId });
    await tv.getByRole("dialog", { name: "Map of the crypt" }).waitFor({ state: "detached" });
  });

  test("tv-1. a new TV starts at 150% with the round and whose turn it is over the map, which is framed under them, and keeps only what is picked", async () => {
    const menu = tv.getByRole("menu", { name: "Table display" });
    const openMenu = async () => {
      await tv.keyboard.press("Enter");
      await menu.waitFor();
    };
    const kept = () => tv.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("rvtt.display")).sort());
    assert.deepEqual(await kept(), ["rvtt.display.room"], "a first look stores no choice");
    for (const height of [1080, 980]) {
      await tv.setViewportSize({ width: 1920, height });
      await openMenu();
      await menu.getByRole("group", { name: "Text size" }).getByRole("menuitemradio", { name: "150%", checked: true }).waitFor();
      assert.ok(await menu.getByRole("menuitemcheckbox", { name: "Show whose turn it is", checked: true }).isVisible());
      assert.ok(await menu.getByRole("menuitemcheckbox", { name: "Show the date and time", checked: false }).isVisible());
      await tv.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
    }
    await tv.setViewportSize(TV);

    await startFight();
    const free = (await restingCamera())!;
    assert.equal(await turnBanner().count(), 0, "not before the first turn");
    await ops.send({ t: "encounter.next" });
    await turnBanner().waitFor();
    assert.equal(await turnBanner().textContent(), "Round 1, Goblin Warrior 1's turn");
    await assertFramedUnder("the turn");
    assert.ok((await restingCamera())!.y > free.y, "the map moved down for it");
    await shots.take(tv, "tv-1-banner");

    // The date under it, each at every size the menu has, and the map under both.
    await ops.send({ t: "clock.start", id: uuidv7(), at: 6 * 3_600, shown: true, calendar: { kind: "days" } });
    await openMenu();
    await menu.getByRole("menuitemcheckbox", { name: "Show the date and time" }).click();
    const lines: string[] = [];
    for (const percent of ["85%", "100%", "115%", "130%", "150%", "200%"]) {
      await menu.getByRole("group", { name: "Text size" }).getByRole("menuitemradio", { name: percent, exact: true }).click();
      await tv.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
      for (const size of [TV, { width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
        await tv.setViewportSize(size);
        await restingCamera();
        const at = `${size.width} x ${size.height} at ${percent}`;
        const px = Math.round(22 * Number.parseInt(percent)) / 100;
        for (const pill of [turnBanner(), datePill()]) {
          const box = (await pill.boundingBox())!;
          assert.ok(box.x >= 0 && box.x + box.width <= size.width && box.width <= size.width * 0.8 + 1, `a pill runs off, ${at}: ${JSON.stringify(box)}`);
          assert.equal(await pill.evaluate((el) => Number.parseFloat((globalThis as unknown as { getComputedStyle(el: unknown): { fontSize: string } }).getComputedStyle(el).fontSize)), px, at);
        }
        lines.push(...alignmentLines(await measureAlignment(datePill()), `the date, ${at}`));
        // The sweep's rule takes the round for the turn's one line, and it has two on an upright phone.
        const room = await turnRoom();
        if (Math.abs(room.over - room.under) > 1 || room.sides.some((by) => Math.abs(by) > 1)) lines.push(`the turn, ${at}: ${JSON.stringify(room)}`);
        const [turn, date] = [(await turnBanner().boundingBox())!, (await datePill().boundingBox())!];
        assert.ok(turn.y + turn.height < date.y, `the date is not under the turn, ${at}`);
        // A phone at 200% has no room under them for a few squares, so its map takes the whole height.
        if (size.width > 400 || percent !== "200%") await assertFramedUnder(at);
        await shots.take(tv, `tv-1-pills-${size.width}-${percent.slice(0, -1)}`);
      }
      await tv.setViewportSize(TV);
      await openMenu();
    }
    await menu.getByRole("group", { name: "Text size" }).getByRole("menuitemradio", { name: "150%", exact: true }).click();
    await menu.getByRole("menuitemcheckbox", { name: "Show the date and time" }).click();

    await menu.getByRole("menuitemcheckbox", { name: "Show whose turn it is" }).click();
    await turnBanner().waitFor({ state: "detached" });
    await waitFor("the map back where it was with neither on", async () => (await restingCamera())!.y === free.y || null);
    await tv.reload();
    await tv.locator(".konvajs-content").first().waitFor();
    await restingCamera();
    assert.equal(await turnBanner().count(), 0, "the pick holds on the next visit");
    await openMenu();
    await menu.getByRole("menuitemcheckbox", { name: "Show whose turn it is" }).click();
    await turnBanner().waitFor();
    await tv.keyboard.press("Escape");
    assert.deepEqual(lines, [], lines.join("\n"));
  });

  test("tv-2. the banner keeps the number of a name it cuts, names no creature the players can't see, and goes with a pause and with the fight", async () => {
    try {
      // The size picked on the TV stays 150%, which an upright phone has little room for.
      for (const size of [{ width: 390, height: 844 }, { width: 320, height: 568 }]) {
        await tv.setViewportSize(size);
        const drawn = () => turnBanner().locator("span[aria-hidden]").textContent();
        await waitFor(`a cut name at ${size.width} px`, async () => ((await turnBanner().locator("span[aria-hidden]").count()) === 1 ? true : null));
        assert.match((await drawn())!, /^\S.*… 1('s turn)?$/, `${size.width} px`);
        assert.equal(await turnBanner().textContent().then((t) => t!.endsWith("Goblin Warrior 1's turn")), true, "a screen reader hears all of it");
        await shots.take(tv, `tv-2-cut-${size.width}`);
      }
    } finally {
      await tv.setViewportSize(TV);
    }

    await ops.send({ t: "room.update", settings: { revealHiddenOnTurn: false } });
    await ops.send({ t: "encounter.next" });
    await waitFor("the hidden creature's turn", async () => ((await turnBanner().textContent()) === "Round 1, Another creature's turn" ? true : null));
    assert.ok(!(await tv.content()).includes(LURKER), "the page names the hidden creature");
    assert.ok(!tvSocket.received.some((f) => f.includes(LURKER)), "the display was sent the hidden creature");
    await shots.take(tv, "tv-2-hidden");

    await ops.send({ t: "view.blackout", blackout: true });
    await tv.getByText("The DM has paused the game.").waitFor();
    assert.equal(await turnBanner().count(), 0);
    await ops.send({ t: "view.blackout", blackout: false });
    await turnBanner().waitFor();
  });

  test("LP123B-B-1. without a connection the display's notice and the turn both read, with the date on, at every size, and the map holds still under them", async () => {
    const res = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/display/code`, { headers: { Origin: server.origin } });
    assert.equal(res.status(), 201, await res.text());
    const { code } = (await res.json()) as { code: string };
    // A display of its own, whose socket this step closes and keeps closed, so the TV of the other steps never drops.
    const context = await browser.newContext({ viewport: TV });
    const page = await context.newPage();
    const open = new Set<WebSocketRoute>();
    let away = false;
    await page.routeWebSocket(/\/ws\?room=/, (ws) => {
      if (away) return void ws.close();
      open.add(ws);
      ws.connectToServer();
    });
    const menu = page.getByRole("menu", { name: "Table display" });
    const notice = page.getByRole("status").filter({ hasText: "This display is offline. It reconnects on its own." });
    const cut = async () => {
      away = true;
      await context.setOffline(true);
      for (const ws of open) await ws.close();
      open.clear();
      await notice.waitFor({ timeout: 15_000 });
    };
    const back = async () => {
      away = false;
      await context.setOffline(false);
      await notice.waitFor({ state: "detached", timeout: 30_000 });
    };
    const top = async () => Math.round((await notice.boundingBox())!.y);
    const pick = async (item: Locator) => {
      await page.keyboard.press("Enter");
      await item.click();
      await page.keyboard.press("Escape");
      await menu.waitFor({ state: "detached" });
    };
    const handoutId = uuidv7();
    try {
      await page.goto(`${server.origin}/display`);
      await page.getByLabel("Code from the DM's screen").fill(code);
      await page.getByRole("button", { name: "Connect" }).click();
      await turnBanner(page).waitFor();

      await ops.send({ t: "view.blackout", blackout: true });
      await page.getByText("The DM has paused the game.").waitFor();
      await cut();
      assert.equal(await top(), 12, "a pause has no turn to keep clear of");
      await back();
      await ops.send({ t: "view.blackout", blackout: false });
      await turnBanner(page).waitFor();
      await ops.send({ t: "encounter.next" });
      await waitFor("Thorn's turn", async () => ((await turnBanner(page).textContent()) === "Round 1, Thorn Ironbark's turn" ? true : null));
      await pick(menu.getByRole("menuitemcheckbox", { name: "Show the date and time", exact: true }));
      await datePill(page).waitFor();

      await ops.send({ t: "handout.show", handout: { id: handoutId, assetId: run.handoutImage, title: "Torn page", to: "all" } });
      await page.getByRole("dialog", { name: "Torn page" }).waitFor();
      const at = await restingCamera(page);
      await cut();
      assert.equal(await top(), 12, "nor has a handout");
      await closeHandout(page, "Torn page");
      assert.deepEqual(await restingCamera(page), at, "the map moved for the notice");

      for (const percent of ["85%", "100%", "115%", "130%", "150%", "200%"]) {
        await pick(menu.getByRole("group", { name: "Text size" }).getByRole("menuitemradio", { name: percent, exact: true }));
        for (const size of [TV, { width: 1280, height: 720 }, { width: 844, height: 390 }, { width: 568, height: 320 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
          await page.setViewportSize(size);
          await restingCamera(page);
          const where = `${size.width} x ${size.height} at ${percent}`;
          const [said, turn, date] = [(await notice.boundingBox())!, (await turnBanner(page).boundingBox())!, (await datePill(page).boundingBox())!];
          assert.ok(said.y >= 0 && said.y + said.height <= size.height, `the notice runs off, ${where}: ${JSON.stringify(said)}`);
          assert.ok(said.y >= turn.y + turn.height, `the notice covers the turn, ${where}: ${JSON.stringify([said, turn])}`);
          // On the lowest screens the two pills leave it no room, and it stands over the date.
          if (date.y + date.height + 8 + said.height + 12 <= size.height) assert.ok(Math.abs(said.y - date.y - date.height - 8) <= 1, `the notice stands right under the date, ${where}: ${JSON.stringify([said, date])}`);
          else assert.ok(size.height < 400, `no room for the notice, ${where}: ${JSON.stringify([said, date])}`);
          await shots.take(page, `lp123b-offline-${size.width}-${percent.slice(0, -1)}`);
        }
        await page.setViewportSize(TV);
      }
      await pick(menu.getByRole("menuitemcheckbox", { name: "Show the date and time", exact: true }));
      await waitFor("the notice right under the turn with no date", async () => {
        const [said, turn] = [(await notice.boundingBox())!, (await turnBanner(page).boundingBox())!];
        return Math.abs(said.y - turn.y - turn.height - 8) <= 1 ? true : null;
      });
      await pick(menu.getByRole("menuitemcheckbox", { name: "Show whose turn it is", exact: true }));
      await waitFor("the notice at the top with neither on", async () => ((await top()) === 12 ? true : null));
      await back();
      await ops.send({ t: "handout.close", handoutId });
    } finally {
      await context.setOffline(false);
      const left = await context.request.delete(`${server.origin}/api/display/session`, { headers: { Origin: server.origin } });
      assert.equal(left.status(), 204, "the display's place in the room");
      await context.close();
    }
  });

  test("tv-3. a handout closes only with its Close, and the map behind it stays where it is", async () => {
    const at = await restingCamera();
    const one = uuidv7();
    await ops.send({ t: "handout.show", handout: { id: one, assetId: run.handoutImage, title: "Sketch of the Rusty Flagon", to: "all" } });
    const dialog = tv.getByRole("dialog", { name: "Sketch of the Rusty Flagon" });
    const close = dialog.getByRole("button", { name: "Close", exact: true });
    await close.waitFor();
    await dialog.getByText("Handout shown by the DM", { exact: true }).waitFor();
    assert.equal(await turnBanner().isVisible(), false, "the turn stands over the handout");
    await tv.waitForTimeout(600);
    await shots.take(tv, "tv-3-picture");

    // A mouse, a finger's tap and a remote's keys, everywhere but on Close.
    for (const [x, y] of [[960, 540], [20, 20], [1900, 1060], [960, 60]] as const) await tv.mouse.click(x, y);
    assert.equal(await focusedWords(), "", "it takes no focus by itself");
    for (const key of ["Enter", "ArrowRight", "Escape", " "]) {
      await tv.keyboard.press(key);
      await waitFor(`focus on Close after ${key}`, async () => ((await focusedWords()) === "Close" ? true : null));
      await tv.keyboard.press("Escape");
      await waitFor("the focus out of the bar", async () => ((await focusedWords()) === "" ? true : null));
    }
    // Held down, neither OK nor Space goes on to press what the first press came to.
    for (const key of ["Enter", "Space"]) {
      await tv.keyboard.down(key);
      for (let i = 0; i < 4; i++) await tv.keyboard.down(key);
      await tv.keyboard.up(key);
      assert.equal(await focusedWords(), "Close");
      await tv.keyboard.press("Escape");
    }
    assert.equal(await dialog.count(), 1);
    assert.deepEqual(await restingCamera(), at, "the map moved behind the handout");
    await tv.keyboard.press("Enter");
    await shots.take(tv, "tv-3-close-focused");
    await tv.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await turnBanner().isVisible(), true);
    assert.deepEqual(await restingCamera(), at, "the map moved as the handout closed");
    await ops.send({ t: "handout.close", handoutId: one });

    // The players go to another scene while it shows, in either camera mode: the map is framed by the time it closes.
    const menu = tv.getByRole("menu", { name: "Table display" });
    for (const [i, mode] of (["Follow the DM", "Fit the map"] as const).entries()) {
      await tv.keyboard.press("Enter");
      await menu.getByRole("menuitemradio", { name: mode }).click();
      await tv.keyboard.press("Escape");
      const [id, title] = [uuidv7(), `Letter ${i + 1}`];
      await ops.send({ t: "handout.show", handout: { id, assetId: run.handoutImage, title, to: "all" } });
      const letter = tv.getByRole("dialog", { name: title });
      await letter.waitFor();
      const scene = run.fight.scenes[1 - i]!;
      await ops.send({ t: "room.setPlayerScene", sceneId: scene });
      await waitFor("the display on the other scene", () => (tvSocket.state?.meta.playerSceneId === scene ? true : null));
      const behind = await restingCamera();
      await pressSettled();
      await letter.getByRole("button", { name: "Close", exact: true }).click();
      await letter.waitFor({ state: "detached" });
      assert.deepEqual(await restingCamera(), behind, `${mode}: the map jumped as the handout closed`);
      await assertFramedUnder(mode);
      await ops.send({ t: "handout.close", handoutId: id });
    }
  });

  test("tv-3b. a handout fits every screen whole at 200%: its title gives way, then its picture, and never Close", async () => {
    const title = "The last will and testament of Baron Osric Vandermeer, signed in his own hand";
    const pages = [];
    for (const [width, height] of [[600, 900], [900, 600]] as const) {
      const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, { headers: { Origin: server.origin, "content-type": "image/png" }, data: await picture(width, height) });
      const answer = (await res.json()) as { id: string; width: number; height: number };
      pages.push({ assetId: answer.id, width: answer.width, height: answer.height });
    }
    const menu = tv.getByRole("menu", { name: "Table display" });
    const pick = async (percent: string) => {
      await tv.keyboard.press("Enter");
      await menu.getByRole("menuitemradio", { name: percent, exact: true }).click();
      await tv.keyboard.press("Escape");
    };
    await pick("200%");
    const lines: string[] = [];
    try {
      for (const kind of ["picture", "pages"] as const) {
        const id = uuidv7();
        await ops.send({ t: "handout.show", handout: kind === "pages" ? { id, pages, title, to: "all" } : { id, assetId: pages[0]!.assetId, title, to: "all" } });
        const dialog = tv.getByRole("dialog", { name: title });
        await dialog.waitFor();
        for (const [width, height, titleRows] of [[1920, 1080, 2], [1280, 720, 2], [390, 844, 4], [844, 390, 2], [320, 568, 4], [844, 330, 1], [667, 331, 1], [568, 320, 1], [844, 180, 0]] as const) {
          await tv.setViewportSize({ width, height });
          const at = `${kind} at ${width} x ${height}`;
          const parts = await settledParts(dialog);
          const { rows, title: drawn, picture: shown, bar, buttons, under } = parts;
          assert.equal(rows, titleRows, `title lines, ${at}: ${JSON.stringify(parts)}`);
          const inside = (b: Part) => b.left >= -0.5 && b.top >= -0.5 && b.right <= width + 0.5 && b.bottom <= height + 0.5;
          for (const b of [under, bar, shown, ...buttons]) assert.ok(inside(b), `off the screen, ${at}: ${JSON.stringify(b)}`);
          assert.ok(new Set(buttons.map((b) => Math.round(b.top))).size === 1, `the bar takes two lines, ${at}`);
          assert.equal(buttons.at(-1)!.words, "Close", at);
          for (const [a, b] of [[drawn, under], [under, shown], [shown, bar]] as const) if (a) assert.ok(a.bottom <= b.top + 0.5, `two rows overlap, ${at}: ${JSON.stringify([a, b])}`);
          assert.ok(shown.bottom - shown.top >= (titleRows === 0 ? 40 : height * 0.4), `the picture has ${shown.bottom - shown.top} px, ${at}`);
          for (const line of parts.titleLines) assert.ok(Math.abs((line.left + line.right) / 2 - width / 2) <= 1, `a title line is off the middle, ${at}: ${JSON.stringify(line)}`);
          lines.push(...alignmentLines(await measureAlignment(dialog), at));
          await shots.take(tv, `tv-3b-${kind}-${width}x${height}`);
        }
        await ops.send({ t: "handout.close", handoutId: id });
        await dialog.waitFor({ state: "detached" });
      }
    } finally {
      await tv.setViewportSize(TV);
      await pick("150%");
    }
    assert.deepEqual(lines, [], lines.join("\n"));
    await endFight();
  });

  test("3. a display following the DM shows the DM's view again after it reloads, with the DM's camera at rest", async () => {
    await openSideTab(dm, "DM");
    await dm.getByRole("switch", { name: /^Show my view on the table display/ }).click();
    await dm.getByRole("switch", { name: /^Show my view on the table display/, checked: true }).waitFor();
    await tv.mouse.click(TV.width / 2, TV.height / 2);
    const menu = tv.getByRole("menu", { name: "Table display" });
    await menu.getByRole("menuitemradio", { name: "Follow the DM" }).click();
    await tv.mouse.click(TV.width / 2, TV.height / 2);
    await menu.waitFor({ state: "detached" });

    // Zoomed in on a corner, so the view is far from what Fit the map shows.
    const box = await mapCanvasBox(dm);
    assert.ok(box);
    await dm.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.3);
    for (let i = 0; i < 3; i++) {
      await dm.mouse.wheel(0, -240);
      await dm.waitForTimeout(150);
    }
    // With nobody of the party in the scene the DM's zoom alone takes the display along.
    await waitForTvOn(lastView, "the display on the DM's view");
    const before = lastView()!;
    await assertDmsOwn(before);

    const frames = tvSocket.received.length;
    await tv.reload();
    await waitFor("the display's new snapshot", () => tvSocket.received.slice(frames).some((f) => f.startsWith('{"t":"snapshot"')) || null);
    // The DM's camera has not moved: the view comes from the DM device seeing the display count rise.
    await waitForTvOn(() => {
      const after = tvSocket.received.slice(frames).some((f) => f.includes('"k":"view"'));
      return after ? lastView() : null;
    }, "the display on the DM's view after its reload");
    const again = lastView()!;
    assert.ok(Math.abs(again.x - before.x) < 0.01 && Math.abs(again.w - before.w) < 0.01, `the DM's view moved: ${JSON.stringify([before, again])}`);
    await shots.take(tv, "display-follows-after-reload");
  });

  test("4. a display following the DM shows the DM's view again after a pause, with the DM's camera at rest", async () => {
    await ops.send({ t: "view.blackout", blackout: true });
    await tv.getByText("The DM has paused the game.").waitFor();
    const frames = tvSocket.received.length;
    await ops.send({ t: "view.blackout", blackout: false });
    await tv.getByText("The DM has paused the game.").waitFor({ state: "detached" });
    await waitForTvOn(() => {
      const after = tvSocket.received.slice(frames).some((f) => f.includes('"k":"view"'));
      return after ? lastView() : null;
    }, "the display on the DM's view after the pause");
    await assertDmsOwn(lastView()!);
    await shots.take(tv, "display-follows-after-pause");
  });

  test("zoom-d. in a scene with nobody of the party the display goes to where the DM zoomed before the switch went on, and along with the next zoom", async () => {
    const shows = (checked: boolean) => dm.getByRole("switch", { name: /^Show my view on the table display/, checked });
    await openSideTab(dm, "DM");
    await openGroup(dm, "Table display");
    await shows(true).click();
    await shows(false).waitFor();
    // The scene opens anew on this page, and nothing has gone out of it.
    await dm.reload();
    const canvas = await waitFor("the DM's map", async () => ((await mapCamera(dm)) && (await mapCanvasBox(dm))) || null);
    const opened = (await mapCamera(dm))!.scale;
    const frames = tvSocket.received.length;
    const views = () => tvSocket.received.slice(frames).filter((f) => f.includes('"k":"view"')).length;
    const zoom = async () => {
      await dm.mouse.move(canvas.x + canvas.width * 0.7, canvas.y + canvas.height * 0.65);
      await dm.mouse.wheel(0, -240);
      await dm.waitForTimeout(300);
    };
    await zoom();
    assert.ok((await mapCamera(dm))!.scale > opened, "the DM's own map zooms");
    assert.equal(views(), 0, "and goes nowhere");

    await openSideTab(dm, "DM");
    await openGroup(dm, "Table display");
    await shows(false).click();
    await waitForTvOn(() => (views() > 0 ? lastView() : null), "the display where the DM had zoomed to");
    await assertDmsOwn(lastView()!);
    const { w } = lastView()!;
    await zoom();
    await waitForTvOn(() => (lastView()!.w < w ? lastView() : null), "the display after the next zoom");
    await assertDmsOwn(lastView()!);
  });

  test("5. on a player's phone, a handout shown while the X-card is up waits until the card is dismissed", async () => {
    // A new device is answered 403 by GET /me before it joins, which Chrome logs.
    playerConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByLabel("Player password").fill(run.password);
    await player.getByRole("button", { name: "Next" }).tap();
    await player.getByLabel("Your name").fill("Pat");
    await player.getByRole("button", { name: "Join", exact: true }).tap();
    await waitFor("the player's snapshot", () => playerSocket.state);
    playerConsole.allow = [];

    const sent = await playerContext.request.post(`${server.origin}/api/rooms/${run.roomId}/xcard`, { headers: { Origin: server.origin } });
    assert.equal(sent.status(), 204);
    const card = player.getByRole("dialog", { name: "X-card" });
    await card.waitFor();
    const handoutId = uuidv7();
    await ops.send({ t: "handout.show", handout: { id: handoutId, assetId: run.handoutImage, title: "Strange letter", to: "all" } });
    await waitFor("the handout in the player's view", () => playerSocket.state?.handouts[handoutId]);
    await player.waitForTimeout(500);
    assert.equal(await player.getByRole("dialog", { name: "Strange letter" }).count(), 0, "the handout opened over the X-card");
    await shots.take(player, "display-xcard-before-handout");

    await card.getByRole("button", { name: "Dismiss" }).tap();
    const popup = player.getByRole("dialog", { name: "Strange letter" });
    await popup.waitFor();
    await shots.take(player, "display-handout-after-xcard");

    // Anyone shown a handout can save it: the stored image, under the handout's title. Without file sharing it is a download.
    await shareStub(player, "none");
    const download = popup.getByRole("button", { name: "Download", exact: true });
    const [saved] = await Promise.all([player.waitForEvent("download"), download.tap()]);
    assert.equal(saved.suggestedFilename(), "Strange letter.webp");
    const stored = await playerContext.request.get(`${server.origin}/api/assets/${run.handoutImage}/full`);
    assert.equal(stored.status(), 200, "the player may read the handout's image");
    const storedBytes = await stored.body();
    assert.ok(Buffer.from(readFileSync(await saved.path())).equals(storedBytes), "the file saved is not the stored image");

    // The popup fetches the image as it opens, so these steps open it again with that fetch held or refused.
    // Only the fetches: the picture itself still loads.
    const image = `**/api/assets/${run.handoutImage}/full`;
    const reopen = async () => {
      await popup.getByRole("button", { name: "Close" }).tap();
      await popup.waitFor({ state: "detached" });
      // The Library stays open under the popup it opened, so the Panels button is needed only the first time.
      const library = player.getByRole("region", { name: "Library" });
      if (!(await library.isVisible())) {
        await player.locator('nav[aria-label="Tools"] button[title="Panels"]').tap();
        await player.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Library/ }).tap();
      }
      await library.getByRole("listitem").filter({ hasText: "Strange letter" }).getByRole("button").tap();
      await popup.waitFor();
    };
    const hold = async () => {
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await player.route(image, async (route) => {
        if (route.request().resourceType() === "fetch") await held;
        await route.continue();
      });
      return release;
    };

    // A download that fails says so in words, and Try again saves it.
    await player.route(image, (route) => (route.request().resourceType() === "fetch" ? route.abort("internetdisconnected") : route.continue()));
    await reopen();
    await download.tap();
    await popup.getByRole("alert").filter({ hasText: "The handout could not be downloaded." }).waitFor();
    await shots.take(player, "display-handout-download-failed");
    await player.unroute(image);
    const [again] = await Promise.all([player.waitForEvent("download"), popup.getByRole("button", { name: "Try again" }).tap()]);
    assert.equal(again.suggestedFilename(), "Strange letter.webp");
    await popup.getByRole("alert").filter({ hasText: "could not be downloaded" }).waitFor({ state: "detached" });
    // The table display has no one with a pointer to save it.
    await tv.getByRole("dialog", { name: "Strange letter" }).waitFor();
    assert.equal(await tv.getByRole("button", { name: "Download" }).count(), 0, "the table display offers a download");

    // At work a button keeps its word and takes no tap (components/kinds/Press.tsx Busy).
    const atWork = () => waitFor("Download at work", async () => (await download.getAttribute("aria-busy")) === "true" || null);
    // A download under way when the popup closes still saves the file, and the same handout opened again from the Library
    // shows it working until it does, then takes a tap again (P3-ASTRA-03, P3R-6).
    let release = await hold();
    await reopen();
    await download.tap();
    await atWork();
    await reopen();
    await atWork();
    const finished = player.waitForEvent("download");
    release();
    const late = await finished;
    assert.equal(late.suggestedFilename(), "Strange letter.webp");
    assert.ok(Buffer.from(readFileSync(await late.path())).equals(storedBytes), "the file saved through the close is not the stored image");
    await player.unroute(image);
    await waitFor("Download done", async () => (await download.getAttribute("aria-busy")) === null || null);

    // A phone that shares files gets the share sheet, opened within the tap, with the stored image under the handout's title (P3R-7).
    await shareStub(player, "share");
    await download.tap();
    const shared = await waitFor("the share sheet", () => sharedFile(player));
    assert.equal(shared.name, "Strange letter.webp");
    assert.equal(shared.type, "image/webp");
    assert.ok(Buffer.from(shared.bytes, "base64").equals(storedBytes), "the file shared is not the stored image");
    // Closing the share sheet is a choice, not a failure.
    await shareStub(player, "cancel");
    await download.tap();
    await waitFor("the cancelled share", () => sharedFile(player));
    await player.waitForTimeout(300);
    assert.equal(await popup.getByRole("alert").filter({ hasText: "could not be shared" }).count(), 0, "a cancelled share said it failed");
    // With the image not in hand yet, the tap fetches it, and a second tap on Share opens the sheet.
    await shareStub(player, "share");
    release = await hold();
    await reopen();
    await download.tap();
    await atWork();
    release();
    await popup.getByRole("button", { name: "Share", exact: true }).tap();
    assert.equal((await waitFor("the share sheet after the second tap", () => sharedFile(player))).name, "Strange letter.webp");
    await player.unroute(image);
    await shots.take(player, "display-handout-shared");
    await popup.getByRole("button", { name: "Close" }).tap();
    await dm.getByRole("dialog", { name: "X-card" }).getByRole("button", { name: "Dismiss" }).click();
    // A tap closes the card on the TV, over the handout's Close as anywhere else, and the handout stays.
    const letter = tv.getByRole("dialog", { name: "Strange letter" });
    const under = (await letter.getByRole("button", { name: "Close", exact: true }).boundingBox())!;
    await tv.mouse.click(under.x + under.width / 2, under.y + under.height / 2);
    await tv.getByRole("dialog", { name: "X-card" }).waitFor({ state: "detached" });
    await tv.waitForTimeout(300);
    assert.equal(await letter.count(), 1, "the tap on the X-card closed the handout under it");
    await ops.send({ t: "handout.close", handoutId });
    await letter.waitFor({ state: "detached" });
  });

  test("6. the connection banner shows over a handout while the server is away", async () => {
    const handoutId = uuidv7();
    await ops.send({ t: "handout.show", handout: { id: handoutId, assetId: run.handoutImage, title: "Old letter", to: "all" } });
    await tv.getByRole("dialog", { name: "Old letter" }).waitFor();
    ops.close();
    tvConsole.expectSocketFailures = true;
    dmConsole.expectSocketFailures = true;
    await server.stop();
    try {
      const banner = tv.getByRole("status").filter({ hasText: /Reconnecting to the room|This display is offline/ });
      await banner.waitFor({ timeout: 15_000 });
      const box = await banner.boundingBox();
      assert.ok(box);
      // The banner takes no taps, which hit testing skips, so it takes them for this one look at what is on top.
      const onTop = await banner.evaluate((el, [x, y]) => {
        const doc = el.ownerDocument;
        const style = (el as unknown as { style: { pointerEvents: string } }).style;
        style.pointerEvents = "auto";
        const top = doc.elementFromPoint(x, y);
        style.pointerEvents = "none";
        return top !== null && el.contains(top);
      }, [box.x + box.width / 2, box.y + box.height / 2] as const);
      assert.ok(onTop, "the handout covers the connection banner");
      await shots.take(tv, "display-banner-over-handout");
    } finally {
      server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    }
    await tv.getByRole("status").filter({ hasText: /Reconnecting to the room|This display is offline/ }).waitFor({ state: "detached", timeout: 20_000 });
    tvConsole.expectSocketFailures = false;
    dmConsole.expectSocketFailures = false;
  });

  test("7. a handout of pages steps a page at a time on the TV, its bar always under the page (docs/design/design-v1-pdf-handouts.md 7)", async () => {
    // The last test stopped the server, which closed the op socket with it.
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });

    // Three pages in three colors, so each is its own image, uploaded as a PDF's pages are.
    const pages: { assetId: string; width: number; height: number }[] = [];
    for (const color of [{ r: 200, g: 40, b: 40 }, { r: 40, g: 160, b: 60 }, { r: 40, g: 60, b: 200 }]) {
      const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, {
        headers: { Origin: server.origin, "content-type": "image/png" },
        data: await picture(600, 800, color),
      });
      assert.ok(res.ok(), `uploading a page answered ${res.status()}`);
      const answer = (await res.json()) as { id: string; width: number; height: number };
      pages.push({ assetId: answer.id, width: answer.width, height: answer.height });
    }
    const handoutId = uuidv7();
    await ops.send({ t: "handout.show", handout: { id: handoutId, pages, title: "Ship's log", to: "all" } });

    const dialog = tv.getByRole("dialog", { name: "Ship's log" });
    const bar = dialog.getByRole("toolbar", { name: "Handout" });
    const button = (name: string) => bar.getByRole("button", { name, exact: true });
    const focused = focusedWords;
    const loaded = (img: Locator) =>
      img.evaluate((el) => {
        const picture = el as unknown as { complete: boolean; naturalWidth: number };
        return picture.complete && picture.naturalWidth > 0;
      });
    /** Waits for page `n` to show: its line under the title, and its own image, named for its place, loaded and in sight. */
    const showsPage = async (n: number): Promise<Locator> => {
      await dialog.getByText(`Handout shown by the DM · Page ${n} of 3`, { exact: true }).waitFor();
      const img = dialog.getByRole("img", { name: `Ship's log, page ${n} of 3`, exact: true });
      await waitFor(`page ${n} on the TV`, () =>
        img.evaluate((el) => {
          const picture = el as unknown as { complete: boolean; naturalWidth: number };
          const style = (globalThis as unknown as { getComputedStyle(el: unknown): { opacity: string } }).getComputedStyle(el);
          return picture.complete && picture.naturalWidth > 0 && style.opacity === "1";
        }),
      );
      const src = (await img.getAttribute("src")) ?? "";
      assert.ok(src.includes(pages[n - 1]!.assetId), `page ${n} shows another page's image: ${src}`);
      assert.ok(src.includes("/display/assets/"), `the display reads a page outside its own route: ${src}`);
      return img;
    };
    /** Where page `n` is drawn: whole inside its box, so its box fitted to the page's shape. */
    const drawnPage = async (img: Locator, n: number) => {
      const box = await img.boundingBox();
      assert.ok(box, `page ${n} has no box`);
      const { width, height } = pages[n - 1]!;
      const scale = Math.min(box.width / width, box.height / height);
      return { x: box.x + (box.width - width * scale) / 2, y: box.y + (box.height - height * scale) / 2, width: width * scale, height: height * scale };
    };
    /** The bar stands under the page and on the screen, and the page line over it. */
    const assertBarUnderPage = async (img: Locator, n: number, screen: { width: number; height: number }) => {
      const page = await drawnPage(img, n);
      const box = await bar.boundingBox();
      const line = await dialog.getByText(`Handout shown by the DM · Page ${n} of 3`, { exact: true }).boundingBox();
      assert.ok(box && line);
      const where = `bar ${JSON.stringify(box)}, page ${JSON.stringify(page)}, line ${JSON.stringify(line)}`;
      assert.ok(box.y >= page.y + page.height - 1 && line.y + line.height <= page.y + 1, `the page, its line and the bar overlap: ${where}`);
      assert.ok(box.x >= 0 && box.x + box.width <= screen.width && box.y + box.height <= screen.height, `the bar runs off the screen: ${where}`);
    };

    await showsPage(1);
    assert.equal(await dialog.getByRole("img").count(), 1, "screen readers find only the page showing");
    // The next page loads unseen, so Next page is usually instant.
    await waitFor("page 2 loaded ahead", () => loaded(dialog.locator(`img[aria-hidden="true"][src*="${pages[1]!.assetId}"]`)));
    await shots.take(tv, "display-pages-first");

    assert.deepEqual(await bar.getByRole("button").allInnerTexts(), ["Previous page", "Next page", "Close"]);
    assert.equal(await button("Previous page").isDisabled(), true);
    await tv.mouse.click(TV.width / 2, TV.height / 3);
    await tv.mouse.click(20, TV.height / 2);

    await tv.keyboard.press("ArrowRight");
    const second = await showsPage(2);
    await shots.take(tv, "display-pages-second");

    // The X-card shows over the handout, and a page key closes the card first, leaving the page as it was.
    const sent = await playerContext.request.post(`${server.origin}/api/rooms/${run.roomId}/xcard`, { headers: { Origin: server.origin } });
    assert.equal(sent.status(), 204);
    const card = tv.getByRole("dialog", { name: "X-card" });
    await card.waitFor();
    await shots.take(tv, "display-pages-xcard");
    await tv.keyboard.press("ArrowRight");
    await card.waitFor({ state: "detached" });
    await showsPage(2);
    assert.equal(await focused(), "", "the key that closed the X-card went on to the bar");
    await dm.getByRole("dialog", { name: "X-card" }).getByRole("button", { name: "Dismiss" }).click();
    // Any other key puts the focus on Next page.
    await tv.keyboard.press("Enter");
    await waitFor("focus on Next page", async () => (await focused()) === "Next page");
    await assertBarUnderPage(second, 2, TV);
    await shots.take(tv, "display-pages-bar");

    // A remote's arrows move between the bar's buttons, and OK presses the one with focus.
    await tv.keyboard.press("ArrowRight");
    await waitFor("focus on Close", async () => (await focused()) === "Close");
    await tv.keyboard.press("ArrowLeft");
    await waitFor("focus back on Next page", async () => (await focused()) === "Next page");
    await tv.keyboard.press("Enter");
    await showsPage(3);
    assert.equal(await button("Next page").isDisabled(), true, "Next page works on the last page");
    assert.equal(await button("Previous page").isDisabled(), false);
    // Next page disabled under focus hands it to Previous page, never to Close, which OK pressed again would take.
    await waitFor("focus handed to Previous page", async () => (await focused()) === "Previous page");
    await shots.take(tv, "display-pages-last");

    // PageUp still steps with the focus in the bar, and the mouse works its buttons.
    await tv.keyboard.press("PageUp");
    await showsPage(2);
    await button("Next page").click();
    await showsPage(3);
    await tv.keyboard.press("Escape");
    await waitFor("the focus out of the bar", async () => (await focused()) === "");

    // The bar keeps one row on a phone used as a display, upright and sideways, and on a TV at 130% as Chrome lays a
    // 1920 x 1080 screen out at that zoom. Where the words of all three have no room, Close alone keeps its own.
    try {
      for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }, { width: 1477, height: 831 }]) {
        await tv.setViewportSize(size);
        const { buttons } = await settledParts(dialog);
        assert.deepEqual(buttons.map((b) => b.words), ["Previous page", "Next page", "Close"]);
        assert.deepEqual(await bar.getByRole("button").allInnerTexts(), size.width === 390 ? ["", "", "Close"] : ["Previous page", "Next page", "Close"], `${size.width} px`);
        for (const b of buttons) assert.ok(b.left >= 0 && b.right <= size.width && b.bottom - b.top >= 56, `${b.words} at ${size.width} px: ${JSON.stringify(b)}`);
        assert.equal(new Set(buttons.map((b) => Math.round(b.top))).size, 1, `the bar's buttons are on one row at ${size.width} px`);
        await assertBarUnderPage(await showsPage(3), 3, size);
        await shots.take(tv, `display-pages-bar-${size.width}`);
      }
    } finally {
      await tv.setViewportSize(TV);
    }

    // With no page to go to, a page key goes to the bar.
    await tv.keyboard.press("ArrowRight");
    await waitFor("focus on Close", async () => (await focused()) === "Close");
    await showsPage(3);

    // A pause takes the handout away, and lifting it brings the same showing back at its page. Shown anew, it starts at page 1.
    await ops.send({ t: "view.blackout", blackout: true });
    await dialog.waitFor({ state: "detached" });
    await ops.send({ t: "view.blackout", blackout: false });
    await showsPage(3);
    // A showing's id is taken once, so the DM shows it anew under a new id, as Recent does.
    await ops.send({ t: "handout.close", handoutId });
    await dialog.waitFor({ state: "detached" });
    const anewId = uuidv7();
    await ops.send({ t: "handout.show", handout: { id: anewId, pages, title: "Ship's log", to: "all" } });
    await showsPage(1);
    await closeHandout(tv, "Ship's log");
    await ops.send({ t: "handout.close", handoutId: anewId });

    // A page that fails to load says so in its place, as one image does. Routing turns the cache off, so it is asked for again.
    const broken = `**/display/assets/${pages[2]!.assetId}/full`;
    await tv.route(broken, (route) => route.abort("connectionrefused"));
    tvConsole.allow = [/ERR_CONNECTION_REFUSED/];
    const tornId = uuidv7();
    await ops.send({ t: "handout.show", handout: { id: tornId, pages: [pages[0], pages[2]], title: "Torn map", to: "all" } });
    const torn = tv.getByRole("dialog", { name: "Torn map" });
    await torn.getByText("Handout shown by the DM · Page 1 of 2", { exact: true }).waitFor();
    await tv.keyboard.press("PageDown");
    await torn.getByText("Handout shown by the DM · Page 2 of 2", { exact: true }).waitFor();
    await torn.getByText("The picture could not be loaded.").waitFor();
    await shots.take(tv, "display-pages-failed");
    await tv.unroute(broken);
    tvConsole.allow = [];
    await closeHandout(tv, "Torn map");
    await ops.send({ t: "handout.close", handoutId: tornId });

    // The last test's letter, still showing under these, is one page and says so by having no page line.
    const letter = tv.getByRole("dialog", { name: "Old letter" });
    await letter.waitFor();
    assert.equal(await letter.getByText(/Page \d+ of/).count(), 0, "one page has a page line");
    await shots.take(tv, "display-pages-one-page");
    await closeHandout(tv, "Old letter");
  });

  test("vol-d. the display's Volume sets the level while sound plays, Off keeps it, and the menu's labels line up", async () => {
    const soundId = await addSound({ context: dmContext, origin: server.origin, roomId: run.roomId, ops, id: uuidv7(), name: "Volume test", use: "music", ms: 60_000 });
    await ops.send({ t: "music.play", run: "vol-d-run", soundId, order: [soundId], repeat: "all", fade: 0 });
    // The engine waits for a tap on a display, as the card says.
    await tv.mouse.click(TV.width / 2, TV.height / 2);
    const menu = tv.getByRole("menu", { name: "Table display" });
    await menu.waitFor();
    const gain = async () => ((await soundProbe(tv)).state as { mix?: { music: number } } | null)?.mix?.music ?? -1;
    const settled = async (want: number) => {
      await waitFor(`the music gain to reach ${want}`, async () => Math.abs((await gain()) - want) < 0.001 || null);
    };
    const volume = menu.getByRole("group", { name: "Volume" });
    await shots.take(tv, "display-volume-menu");
    await volume.getByRole("menuitemradio", { name: "100%" }).click();
    await settled(1);
    await volume.getByRole("menuitemradio", { name: "75%" }).click();
    await settled(0.5625);
    await volume.getByRole("menuitemradio", { name: "Off" }).click();
    await waitFor("sound off on the display", async () => (await tv.evaluate(() => localStorage.getItem("rvtt.displaySound"))) === "off" || null);
    assert.equal(await tv.evaluate(() => localStorage.getItem("rvtt.displayVolume")), "75", "Off keeps the level");
    await volume.getByRole("menuitemradio", { name: "50%" }).click();
    await settled(0.25);
    assert.equal(await tv.evaluate(() => localStorage.getItem("rvtt.displaySound")), "on");

    const found = await measureAlignment(menu);
    const lines = alignmentLines(found, "display menu");
    assert.deepEqual(lines, [], lines.join("\n"));
    // The labels meet the buttons' left edge, as the Volume row's does.
    const edges = await menu.evaluate((m) => {
      type Box = { getBoundingClientRect(): { left: number }; querySelector(q: string): Box | null };
      const left = (el: Box) => el.getBoundingClientRect().left;
      const m2 = m as unknown as Box;
      return ["Text size", "Weather", "Volume"].map((name) => left(m2.querySelector(`[role="group"][aria-label="${name}"] > span`)!) - left(m2.querySelector(`[role="group"][aria-label="${name}"]`)!));
    });
    assert.deepEqual(edges, [0, 0, 0], "the labels start at the row's edge");
    await shots.take(tv, "display-volume-menu-50");
    // A phone used as a display is in scope: 390 x 844 at 100% and at 130%, which Chrome lays out as 300 x 649. No radio is cut or tight,
    // and the name sits above the radios where the row is short. The TV keeps it beside them.
    type Rect = { left: number; right: number; top: number; bottom: number; width: number };
    type El = { getBoundingClientRect(): Rect; scrollWidth: number; clientWidth: number; querySelector(q: string): El | null; querySelectorAll(q: string): El[] };
    const readVolume = () =>
      menu.evaluate((m) => {
        const group = (m as unknown as El).querySelector('[role="group"][aria-label="Volume"]')!;
        const box = (el: El) => el.getBoundingClientRect();
        return {
          group: box(group),
          label: box(group.querySelector("span")!),
          radios: Array.from(group.querySelectorAll('[role="menuitemradio"]')).map((r) => ({ box: box(r), cut: r.scrollWidth - r.clientWidth })),
        };
      });
    const sizes = [
      { size: TV, name: "tv", labelAbove: false },
      { size: { width: 390, height: 844 }, name: "390", labelAbove: true },
      { size: { width: 300, height: 649 }, name: "390-130", labelAbove: true },
    ] as const;
    try {
      for (const { size, name, labelAbove } of sizes) {
        await tv.setViewportSize(size);
        await menu.waitFor();
        let last = "";
        const read = await waitFor(`the menu settled at ${size.width} px`, async () => {
          const now = await readVolume();
          const same = JSON.stringify(now) === last;
          last = JSON.stringify(now);
          return same ? now : null;
        });
        const at = `at ${size.width} px`;
        for (const r of read.radios) {
          assert.ok(r.cut <= 0, `a Volume radio is cut ${at}: ${r.cut} px`);
          assert.ok(r.box.left >= read.group.left - 0.5 && r.box.right <= read.group.right + 0.5, `a Volume radio runs past its row ${at}`);
        }
        const radioTop = Math.min(...read.radios.map((r) => r.box.top));
        if (labelAbove) assert.ok(read.label.bottom <= radioTop + 0.5, `the Volume name is not above its radios ${at}`);
        else assert.ok(read.label.top >= radioTop - 0.5 && read.label.bottom <= Math.max(...read.radios.map((r) => r.box.bottom)) + 0.5, `the Volume name is not beside its radios ${at}`);
        if (name === "tv") assert.equal(new Set(read.radios.map((r) => Math.round(r.box.top))).size, 1, "the radios are on one row on the TV");
        else {
          const found = await measureAlignment(menu);
          const lines = alignmentLines(found, `display menu ${at}`);
          assert.deepEqual(lines, [], lines.join("\n"));
          assert.equal(Math.round(read.label.left), Math.round(read.group.left), `the Volume name starts at the row's edge ${at}`);
        }
        await shots.take(tv, `display-volume-menu-${name}`);
      }
    } finally {
      await tv.setViewportSize(TV);
    }
    await tv.keyboard.press("Escape");
    await ops.send({ t: "music.pause" });
  });

  test("f4-display. Text size offers the six sizes: one row on a 1920 x 1080 TV, three by three in a 390 px window, none cut, and 200% kept in that window, since the display takes no fit (docs/design/design-v1-interface-sizes.md 4.3)", async () => {
    const menu = tv.getByRole("menu", { name: "Table display" });
    const sizes = menu.getByRole("group", { name: "Text size" });
    const openMenu = async () => {
      const size = tv.viewportSize()!;
      if (!(await menu.isVisible())) await tv.mouse.click(size.width / 2, size.height / 2);
      await menu.waitFor();
    };
    type Rect = { left: number; right: number; top: number; bottom: number };
    type El = { getBoundingClientRect(): Rect; scrollWidth: number; clientWidth: number; textContent: string | null; getAttribute(n: string): string | null; querySelectorAll(q: string): El[] };
    const read = () =>
      sizes.evaluate((g) => {
        const group = g as unknown as El;
        return {
          group: group.getBoundingClientRect(),
          buttons: Array.from(group.querySelectorAll('[role="menuitemradio"]')).map((b) => ({ words: (b.textContent ?? "").trim(), box: b.getBoundingClientRect(), cut: b.scrollWidth - b.clientWidth, checked: b.getAttribute("aria-checked") })),
        };
      });
    /** Text size's six buttons whole, inside the row, in `rows` rows of the same count, and the menu within 1 px. */
    const check = async (rows: number, at: string) => {
      let last = "";
      const now = await waitFor(`Text size settled ${at}`, async () => {
        const r = await read();
        const same = JSON.stringify(r) === last;
        last = JSON.stringify(r);
        return same ? r : null;
      });
      assert.deepEqual(now.buttons.map((b) => b.words), ["85%", "100%", "115%", "130%", "150%", "200%"], `Text size's sizes ${at}`);
      for (const b of now.buttons) {
        assert.ok(b.cut <= 0, `${b.words} is cut ${at}: ${b.cut} px`);
        assert.ok(b.box.left >= now.group.left - 0.5 && b.box.right <= now.group.right + 0.5, `${b.words} runs past its row ${at}`);
      }
      const tops = [...new Set(now.buttons.map((b) => Math.round(b.box.top)))];
      assert.equal(tops.length, rows, `Text size's buttons stand on ${tops.length} rows ${at}, not ${rows}`);
      for (const top of tops) assert.equal(now.buttons.filter((b) => Math.round(b.box.top) === top).length, 6 / rows, `a row of Text size does not hold ${6 / rows} buttons ${at}`);
      const lines = alignmentLines(await measureAlignment(menu), `display menu ${at}`);
      assert.deepEqual(lines, [], lines.join("\n"));
      return now;
    };
    try {
      await openMenu();
      await check(1, "on the TV");
      await shots.take(tv, "display-text-size-tv");
      await tv.setViewportSize({ width: 390, height: 844 });
      await openMenu();
      await check(2, "in a 390 px window");
      // The display's chrome never zooms, so it takes no fit: 200% chosen in a 390 px window is the size its marks take there, after a reload too.
      await sizes.getByRole("menuitemradio", { name: "200%" }).click();
      await waitFor("200% stored on the display", async () => ((await tv.evaluate(() => localStorage.getItem("rvtt.displayUiScale"))) === "2" ? true : null));
      await tv.reload();
      await tv.locator(".konvajs-content").first().waitFor();
      await openMenu();
      const kept = await check(2, "in a 390 px window at 200%");
      assert.deepEqual(kept.buttons.filter((b) => b.checked === "true").map((b) => b.words), ["200%"], "200% is the size chosen in a 390 px window");
      await shots.take(tv, "display-text-size-390-200");
    } finally {
      await tv.evaluate(() => localStorage.setItem("rvtt.displayUiScale", "1"));
      await tv.setViewportSize(TV);
      await tv.reload();
      await tv.locator(".konvajs-content").first().waitFor();
    }
  });

  test("menu-d. the menu's switches keep their words, and Leave asks: one Escape takes back the question, the next closes the menu", async () => {
    const menu = tv.getByRole("menu", { name: "Table display" });
    const focus = tv.locator("*:focus");
    const focused = async () => ((await focus.textContent()) ?? "").trim();
    await tv.keyboard.press("Enter");
    await menu.waitFor();
    assert.equal(await focused(), "Follow the DM", "a key opens the menu on its first item");
    const ring = await focus.evaluate((el) => {
      const { outlineStyle, outlineWidth } = (globalThis as unknown as { getComputedStyle(el: unknown): { outlineStyle: string; outlineWidth: string } }).getComputedStyle(el);
      return `${outlineStyle} ${outlineWidth}`;
    });
    assert.equal(ring, "solid 4px", "a ring that shows from the couch");

    // By the whole name each time, which would find nothing if a switch changed its words.
    for (const [name, now] of [["Show whose turn it is", true], ["Show the date and time", false]] as const) {
      for (const on of [!now, now]) {
        await menu.getByRole("menuitemcheckbox", { name, exact: true }).click();
        await menu.getByRole("menuitemcheckbox", { name, exact: true, checked: on }).waitFor();
      }
    }
    await menu.getByRole("menuitemcheckbox", { name: "Full screen", exact: true }).waitFor();

    const opener = menu.getByRole("menuitem", { name: "Leave…", exact: true });
    const before = await opener.boundingBox();
    await opener.focus();
    await tv.keyboard.press("Enter");
    const question = menu.getByRole("group", { name: /^Leave signs this display out for good/ });
    await question.waitFor();
    assert.equal(await focused(), "Cancel", "OK pressed twice says no");
    assert.ok(Math.abs((await opener.boundingBox())!.y - before!.y) <= 1, "the button that asked moved under the finger");
    await shots.take(tv, "display-menu-leave-asks");
    await tv.waitForTimeout(6_000);
    assert.ok(await question.isVisible(), "the menu went after 5 s with its question unread");
    await tv.keyboard.press("Escape");
    await question.waitFor({ state: "detached" });
    assert.equal(await focused(), "Leave…", "the focus is back where the question came from");
    await tv.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });

    const lines: string[] = [];
    try {
      for (const size of [TV, { width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
        await tv.setViewportSize(size);
        await tv.mouse.click(size.width / 2, size.height / 2);
        await opener.click();
        await question.waitFor();
        const box = await question.boundingBox();
        assert.ok(box && box.y >= 0 && box.y + box.height <= size.height, `the question is off a ${size.width} x ${size.height} screen: ${JSON.stringify(box)}`);
        lines.push(...alignmentLines(await measureAlignment(menu), `Leave's question at ${size.width} x ${size.height}`));
        await tv.keyboard.press("Escape");
        await tv.keyboard.press("Escape");
        await menu.waitFor({ state: "detached" });
      }
    } finally {
      await tv.setViewportSize(TV);
    }
    assert.deepEqual(lines, [], lines.join("\n"));
  });

  test("TVBOARD-1. the display draws the map's edge inside the bounds and under the fog, in both views: a hidden scene shows none of its outline, and a revealed part only its own stretch (docs/design/design-v1-dm-tools.md 3.1)", async () => {
    const bounds = { w: 16, h: 10 };
    const before = tvSocket.state!.meta.playerSceneId!;
    const viewKey = `rvtt.displayView.${run.roomId}`;
    const made: string[] = [];
    const show = async (name: string, fogEnabled: boolean): Promise<string> => {
      const id = uuidv7();
      await ops.send({ t: "scene.create", scene: { id, name, bounds, fogEnabled, background: "#1c1c20", grid: { show: false, color: "#ffffff", opacity: 0.25, lineWidth: 1 } } });
      made.push(id);
      await ops.send({ t: "room.setPlayerScene", sceneId: id });
      await waitFor(`the display on ${name}`, () => (tvSocket.state?.meta.playerSceneId === id ? true : null));
      return id;
    };
    const still = async () => {
      let last = "";
      await waitFor("the display's map at rest", async () => {
        const now = (await tv.screenshot()).toString("base64");
        const same = now === last;
        last = now;
        return same || null;
      });
    };
    const view = async (pick: "topDown" | "isometric" | null) => {
      await tv.evaluate(([key, to]) => (to ? localStorage.setItem(key, JSON.stringify({ v: 1, pick: to, turns: [] })) : localStorage.removeItem(key)), [viewKey, pick] as const);
      await tv.reload();
      await tv.locator(".konvajs-content").filter({ visible: true }).first().waitFor();
    };
    /** How far a pixel lies inside the scene's bounds, in cells: negative outside. */
    const inside = (p: Pixel) => Math.min(p.cell.x, p.cell.y, bounds.w - p.cell.x, bounds.h - p.cell.y);

    await tv.mouse.click(TV.width / 2, TV.height / 2);
    await tv.getByRole("menu", { name: "Table display" }).getByRole("menuitemradio", { name: "Fit the map" }).click();
    await tv.keyboard.press("Escape");
    try {
      for (const pick of ["topDown", "isometric"] as const) {
        await view(pick);
        await show(`The open yard, ${pick}`, false);
        await still();
        const open = await brightPixels();
        const px = 1 / open.scale;
        assert.ok(open.pixels.length > 1000, `${open.pixels.length} pixels of an edge in ${pick}`);
        // A pixel the bounds cross is half outside them.
        const out = open.pixels.filter((p) => inside(p) < -px);
        assert.deepEqual(out.slice(0, 3), [], `${out.length} pixels outside the bounds in ${pick}`);
        for (const [side, at] of [["left", (p: Pixel) => p.cell.x < 1], ["right", (p: Pixel) => p.cell.x > bounds.w - 1], ["top", (p: Pixel) => p.cell.y < 1], ["bottom", (p: Pixel) => p.cell.y > bounds.h - 1]] as const) assert.ok(open.pixels.some(at), `no edge on the ${side} in ${pick}`);
        await shots.take(tv, `tvboard-edge-open-${pick}`);
        if (pick === "topDown") {
          const row = open.pixels.filter((p) => p.y === Math.round(TV.height / 2));
          const left = row.filter((p) => p.cell.x < bounds.w / 2).length;
          const right = row.length - left;
          for (const width of [left, right]) assert.ok(width >= 2 && width <= 4, `the edge is ${left} px wide on the left and ${right} px on the right`);
        }

        const crypt = await show(`The crypt, ${pick}`, true);
        await still();
        const hidden = await brightPixels();
        await shots.take(tv, `tvboard-edge-hidden-${pick}`);
        assert.deepEqual(hidden.pixels.slice(0, 3), [], `${hidden.pixels.length} pixels outline a hidden scene in ${pick}`);

        // The left edge from row 3 to row 8, and nothing of the other three.
        await ops.send({ t: "fog.live", sceneId: crypt, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 0, y: 3, w: 6, h: 5 } }] });
        await waitFor("the revealed edge on the display", async () => ((await brightPixels()).pixels.length > 0 ? true : null));
        await still();
        const part = await brightPixels();
        await shots.take(tv, `tvboard-edge-part-${pick}`);
        const slack = 1.5 / part.scale;
        const over = part.pixels.filter((p) => p.cell.x < -slack || p.cell.x > 0.5 || p.cell.y < 3 - slack || p.cell.y > 8 + slack);
        assert.deepEqual(over.slice(0, 3), [], `${over.length} pixels of the edge over the fog or outside the bounds in ${pick}`);
        for (const y of [3.5, 5.5, 7.5]) assert.ok(part.pixels.some((p) => Math.abs(p.cell.y - y) < 0.1), `no edge beside the revealed ground at row ${y} in ${pick}`);
      }
    } finally {
      await ops.send({ t: "room.setPlayerScene", sceneId: before });
      for (const sceneId of made) await ops.send({ t: "scene.delete", sceneId });
      await view(null);
    }
  });

  test("leave-d. Leave signs this display out, and its page goes Home", async () => {
    const res = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/display/code`, { headers: { Origin: server.origin } });
    assert.equal(res.status(), 201, await res.text());
    const { code } = (await res.json()) as { code: string };
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, hasTouch: true });
    try {
      const page = await context.newPage();
      await page.goto(`${server.origin}/display`);
      await page.getByLabel("Code from the DM's screen").fill(code);
      await page.getByRole("button", { name: "Connect" }).click();
      await page.locator(".konvajs-content").first().waitFor();
      // The letter that stays shown to everyone, which this new display has not closed yet.
      // By a finger, as on a tablet used as a display: a tap on the picture leaves it, one on Close takes it away, and the next opens the menu.
      const letter = page.getByRole("dialog", { name: "Old letter" });
      await letter.waitFor();
      await pressSettled();
      await page.touchscreen.tap(640, 300);
      await page.waitForTimeout(300);
      assert.equal(await letter.count(), 1, "a tap on the picture closed it");
      await letter.getByRole("button", { name: "Close", exact: true }).tap();
      await letter.waitFor({ state: "detached" });
      await page.touchscreen.tap(640, 360);
      const menu = page.getByRole("menu", { name: "Table display" });
      // A double tap opens the question and answers nothing.
      await menu.getByRole("menuitem", { name: "Leave…", exact: true }).dblclick();
      await menu.getByRole("group", { name: /^Leave signs this display out for good/ }).waitFor();
      await pressSettled();
      const left = page.waitForResponse((r) => r.url().endsWith("/api/display/session") && r.request().method() === "DELETE");
      await menu.getByRole("menuitem", { name: "Leave", exact: true }).click();
      assert.ok((await left).ok(), `Leave answered ${(await left).status()}`);
      await page.waitForURL(`${server.origin}/`);
    } finally {
      await context.close();
    }
  });

  test("8. changing the player password warns that it signs the display out, and does", async () => {
    await openSideTab(dm, "Menu");
    await dm.getByRole("button", { name: /^Members/ }).click();
    await openGroup(dm, "Player password");
    await dm.getByText(/signs every player and table display out/).waitFor();
    await dm.getByRole("button", { name: "Change the password…", exact: true }).click();
    await dm.getByText(/Table displays are signed out too and need a new code/).waitFor();
    await pressSettled();
    await dm.getByRole("button", { name: "Change the password", exact: true }).click();
    await tv.getByRole("heading", { name: "This display was signed out" }).waitFor();
    await openSideTab(dm, "DM");
    await dm.getByRole("status").filter({ hasText: "No table display is connected." }).waitFor();
  });

  test("9. a display paired with another room from another tab says it moved, and Home keeps the new room", async () => {
    const mint = async (roomId: string) => {
      const res = await dmContext.request.post(`${server.origin}/api/rooms/${roomId}/display/code`, { headers: { Origin: server.origin } });
      assert.equal(res.status(), 201, await res.text());
      return ((await res.json()) as { code: string }).code;
    };
    const pair = async (page: Page, roomId: string) => {
      await page.goto(`${server.origin}/display`);
      await page.getByLabel("Code from the DM's screen").fill(await mint(roomId));
      await page.getByRole("button", { name: "Connect" }).click();
      await page.waitForURL(new RegExp(`/display/${roomId.slice(0, 4)}-${roomId.slice(4)}$`));
    };
    // The password change signed the TV out, so it pairs with this room again first.
    await pair(tv, run.roomId);
    await tv.locator(".konvajs-content").waitFor();

    const dmTab = await dmContext.newPage();
    await dmTab.goto(`${server.origin}/`);
    await dmTab.getByLabel("Room name").fill(run.otherRoomName);
    await dmTab.getByLabel("Your name").fill("Dana the DM");
    await dmTab.getByRole("button", { name: "Create room" }).click();
    await dmTab.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dmTab.locator("code").first().textContent()) ?? "";
    run.otherRoomId = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link)![1]!.replace("-", "");
    await dmTab.close();

    const tvTab = await tvContext.newPage();
    await pair(tvTab, run.otherRoomId);
    await tv.getByRole("heading", { name: "This display now shows another room" }).waitFor();
    await shots.take(tv, "display-moved-to-another-room");
    const remembered = await tv.evaluate(() => (globalThis as unknown as { localStorage: { getItem(k: string): string | null } }).localStorage.getItem("rvtt.display.room"));
    assert.equal(remembered, run.otherRoomId, "the first tab forgot the room the second one paired with");
    await tvTab.close();
  });
});
