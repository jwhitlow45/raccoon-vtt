/**
 * What the scripts that take the pictures of the DM guide, the quick starts
 * and the README share: a server on the production build, a browser, a room with its DM in
 * it, and `picture()`. Each scripts/guide-*.ts then holds only its own room
 * and the steps to its pictures. scripts/guide-scenes.ts, which replays the
 * guide's long example, has a browser and a room of its own.
 *
 * Every script runs the same way, after `pnpm build` and with a Postgres in
 * DATABASE_URL. It makes a room, writes its pictures and deletes the room:
 *
 *   DATABASE_URL=postgres://... node scripts/guide-search.ts
 *
 * GUIDE_PORT  the server's port (default: 3197).
 * GUIDE_OUT   where the pictures go (default: their folder in docs/, over the
 *             ones there).
 *
 * A script that stops at a step leaves a screenshot of every page in the
 * temp folder.
 *
 * The dice, and the seeds a page draws, come from one fixed stream, so a
 * second run gives the same pictures, but for what moves or is new each time:
 * the room's ID in ask-to-join, the music's place in sound-panel, the frame of
 * animated-map and the rain in the two weather pictures.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import sharp from "sharp";
import { uuidv7 } from "../shared/ids.ts";
import { openSideTab, OpSocket, ROOT, sideTabName, SocketWatch, startServer, waitFor, type Server, type ServerOptions } from "../e2e/harness.ts";
import { clearJoinCounts } from "./e2e-join-counts.ts";

/** The id of something a script makes. */
export const newId = uuidv7;

export const PORT = Number(process.env.GUIDE_PORT ?? 3197);
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";

/** The window a picture is taken in. `scale` is for a picture that shows a part of it larger. */
export type View = { width: number; height: number; touch?: boolean; scale?: number };
/** The guide's computer. */
export const DESK: View = { width: 1280, height: 800 };
/** The guide's phone, held upright. */
export const PHONE: View = { width: 390, height: 844, touch: true };
/** As narrow as the phone, and used with a mouse. */
export const NARROW: View = { width: 390, height: 844 };

export type PictureOptions = {
  /** The picture's folder in docs/. */
  folder?: "dm-guide" | "quick-start" | "images";
  /** A part of the window, which its View's `scale` keeps sharp, and the size in pixels it is written at. It is as high for its width as the picture. */
  part?: { x: number; y: number; width: number };
  size?: { width: number; height: number };
};

/** The page as it stands, written as `name`.webp once it holds still, with no notice, tooltip or flare of "Your turn" on it. */
export async function picture(page: Page, name: string, { folder = "dm-guide", part, size = page.viewportSize()! }: PictureOptions = {}): Promise<void> {
  const over = page.locator('[data-toast], [role="tooltip"], .rvtt-turn-notice').filter({ visible: true });
  // The map's camera and the panels settle after a change, and the notice that it is saved comes a moment after it.
  await waitFor(`nothing over ${name}`, async () => (await page.waitForTimeout(1200), (await over.count()) === 0 ? true : null), 30_000);
  const shot = await page.screenshot(part && { clip: { ...part, height: (part.width * size.height) / size.width } });
  const out = process.env.GUIDE_OUT ?? path.join(ROOT, "docs", folder);
  mkdirSync(out, { recursive: true });
  const info = await sharp(shot).resize({ ...size, fit: "fill" }).webp({ quality: 78, effort: 6 }).toFile(path.join(out, `${name}.webp`));
  console.log(`${name}.webp ${info.width} x ${info.height}, ${Math.round(info.size / 1024)} KB`);
}

/** Runs in every page before its own code: one fixed stream for the numbers a page rolls and the seeds it draws. Ids keep the real source, since two pages must never make the same one. */
function steadyPage(): void {
  const SEED_BYTES = 15;
  let state = 0x1b873593;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return state >>> 8;
  };
  const real = crypto.getRandomValues.bind(crypto);
  crypto.getRandomValues = ((array: ArrayBufferView) => {
    if (!(array instanceof Uint32Array) && !(array instanceof Uint8Array && array.length === SEED_BYTES)) return real(array as Uint8Array<ArrayBuffer>);
    for (let i = 0; i < array.length; i++) array[i] = array instanceof Uint32Array ? Math.imul(next(), 0x9e3779b1) >>> 0 : next();
    return array;
  }) as typeof crypto.getRandomValues;
}

export type Stage = {
  server: Server;
  browser: Browser;
  /** A folder for the files a script makes, deleted at the end. */
  work: string;
  /** A browser of someone's own, on one kind of device. */
  context(view: View, options?: Parameters<Browser["newContext"]>[0]): Promise<BrowserContext>;
  /** What to undo once `take` is done or has stopped, the last first. */
  atEnd: (() => Promise<void>)[];
};

/** A server and a browser for `take`, both ended after it. */
export async function guideStage(slug: string, options: Partial<ServerOptions>, take: (stage: Stage) => Promise<void>): Promise<void> {
  const work = mkdtempSync(path.join(tmpdir(), `raccoon-guide-${slug}-`));
  let server: Server | null = null;
  let browser: Browser | null = null;
  const atEnd: Stage["atEnd"] = [];
  const inherited = process.env.NODE_OPTIONS;
  try {
    process.env.NODE_OPTIONS = `${inherited ?? ""} --import ${path.join(ROOT, "scripts", "guide-scenes", "seed.ts")}`.trim();
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL, ...options });
    if (inherited === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = inherited;
    // The server allows an address so many rooms and joins an hour, which a few runs reach.
    await clearJoinCounts(DATABASE_URL, 10);
    browser = await chromium.launch({ channel: "chrome", headless: true });
    const opened = browser;
    await take({
      server,
      browser,
      work,
      atEnd,
      async context(view, more = {}) {
        const context = await opened.newContext({ viewport: { width: view.width, height: view.height }, deviceScaleFactor: view.scale ?? 1, ...(view.touch ? { isMobile: true, hasTouch: true } : {}), ...more });
        context.setDefaultTimeout(10_000);
        await context.addInitScript(steadyPage);
        return context;
      },
    });
  } catch (err) {
    // What each page showed when a step found nothing to press, for whoever mends the step.
    for (const [i, page] of (browser?.contexts() ?? []).flatMap((c) => c.pages()).entries()) {
      const file = path.join(tmpdir(), `raccoon-guide-${slug}-failed-${i + 1}.png`);
      await page.screenshot({ path: file, timeout: 5_000 }).then(() => console.error(`The page then: ${file}`), () => undefined);
    }
    throw err;
  } finally {
    for (const undo of atEnd.reverse()) await undo();
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  }
}

/** Someone in the room on a device of their own. */
export type Seat = { id: string; context: BrowserContext; page: Page; socket: SocketWatch };

export type GuideRoom = Stage & {
  origin: string;
  roomId: string;
  password: string;
  /** The scene the room opened on, which its players see. */
  sceneId: string;
  /** The DM, on the page the room was made from. */
  dm: Page;
  dmId: string;
  dmContext: BrowserContext;
  dmSocket: SocketWatch;
  /** The DM's own changes, sent without a press. */
  ops: OpSocket;
  /** A player who has joined, on a page that has yet to open the room (`enter`). */
  join(name: string, color: string, view?: View): Promise<Seat>;
  /** The DM in the room on another device. */
  dmOn(view: View): Promise<Page>;
};

/** A room made as a DM makes one, with its DM in it, deleted after `take`. */
export async function guideRoom(slug: string, { name = "Guide examples", view = DESK, server: options = {} }: { name?: string; view?: View; server?: Partial<ServerOptions> }, take: (room: GuideRoom) => Promise<void>): Promise<void> {
  await guideStage(slug, options, async (stage) => {
    const { origin } = stage.server;
    const dmContext = await stage.context(view);
    const dm = await dmContext.newPage();
    const dmSocket = new SocketWatch("dm");
    await dmSocket.attach(dmContext, dm);
    await dm.goto(`${origin}/`);
    await dm.getByLabel("Room name").fill(name);
    await dm.getByLabel("Your name").fill("Dana the DM");
    const password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const roomId = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link)![1]!.replace("-", "");
    stage.atEnd.push(async () => {
      const res = await dmContext.request.delete(`${origin}/api/rooms/${roomId}`, { headers: { Origin: origin }, data: { name } }).catch(() => null);
      if (!res?.ok()) console.error(`Deleting room ${roomId} answered ${res?.status() ?? "nothing"}`);
    });
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    const state = await waitFor("the DM's snapshot", () => dmSocket.state);
    const cookie = (await dmContext.cookies(origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const ops = await OpSocket.open({ origin, roomId, cookie });
    stage.atEnd.push(async () => ops.close());
    await take({
      ...stage,
      origin,
      roomId,
      password,
      sceneId: state.meta.playerSceneId!,
      dm,
      dmId: dmSocket.you!.memberId,
      dmContext,
      dmSocket,
      ops,
      async join(player, color, device = PHONE) {
        const context = await stage.context(device);
        const headers = { Origin: origin, "content-type": "application/json" };
        const post = async (to: string, data: unknown) => {
          const res = await context.request.post(`${origin}/api/rooms/${roomId}/${to}`, { headers, data });
          assert.ok(res.ok(), `${player} joining: ${to} answered ${res.status()}`);
          return res.json();
        };
        const { ticket } = (await post("join", { password })) as { ticket: string };
        const { member } = (await post("join/complete", { ticket, name: player, color })) as { member: { id: string } };
        const page = await context.newPage();
        const socket = new SocketWatch(player);
        await socket.attach(context, page);
        return { id: member.id, context, page, socket };
      },
      async dmOn(device) {
        const context = await stage.context(device, { storageState: await dmContext.storageState() });
        const page = await context.newPage();
        await page.goto(`${origin}/r/${roomId}`);
        await mapShown(page);
        return page;
      },
    });
  });
}

async function mapShown(page: Page): Promise<void> {
  // A page in Isometric keeps Top-down's canvas, hidden.
  await page.locator(".konvajs-content:visible").first().waitFor();
}

/** A player's device goes to the room, and has it. */
export async function enter(room: GuideRoom, seat: Seat): Promise<Page> {
  await seat.page.goto(`${room.origin}/r/${room.roomId}`);
  await seat.page.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor(`${seat.socket.label}'s snapshot`, () => seat.socket.state);
  await mapShown(seat.page);
  return seat.page;
}

/** Loads the room again, so the map opens on the scene's starting view. */
export async function reload(page: Page): Promise<void> {
  await page.reload();
  await mapShown(page);
}

/** A creature's numbers, for a token or a character. */
export function actor(hp: number, more: Record<string, unknown> = {}) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 14, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "", ...more };
}

/** Makes the room's first scene The Gilded Boar, a wooden taproom with Thorn and Bree in it, for the pictures whose subject is a panel. */
export async function tavern({ ops, sceneId }: GuideRoom): Promise<void> {
  await ops.send({ t: "scene.update", sceneId, patch: { name: "The Gilded Boar", bounds: { w: 16, h: 12 }, fogEnabled: false, defaultView: { x: 8, y: 6, zoom: 40 } } });
  await ops.send({ t: "build.rect", sceneId, terrain: "wood", x: 1, y: 1, w: 14, h: 10 });
  for (const [name, x, y] of [["Thorn", 6, 5], ["Bree", 8, 6]] as const) {
    await ops.send({ t: "token.create", token: { id: newId(), sceneId, kind: "npc", name, size: "medium", x, y, visibility: "all", disposition: "ally", actor: { inline: actor(20) } } });
  }
}

/** Takes the focus off whatever holds it, whose ring or tooltip a picture would show. */
export async function blur(page: Page): Promise<void> {
  await page.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur?(): void } | null } }).document.activeElement?.blur?.());
}

/** Presses a key of the room's own, with nothing else holding the focus. */
export async function pressKey(page: Page, key: string): Promise<void> {
  await blur(page);
  await page.keyboard.press(key);
}

/** Scrolls the list `target` is in, and nothing else, so it stands `gap` pixels under the list's top. */
export async function scrollToTop(target: Locator, gap = 8): Promise<void> {
  await target.evaluate((el, space) => {
    type Box = { scrollTop: number; scrollHeight: number; clientHeight: number; parentElement: Box | null; getBoundingClientRect(): { top: number } };
    const page = globalThis as unknown as { getComputedStyle(box: Box): { overflowY: string } };
    const start = el as unknown as Box;
    let list = start.parentElement;
    while (list && !(list.scrollHeight > list.clientHeight && /auto|scroll/.test(page.getComputedStyle(list).overflowY))) list = list.parentElement;
    if (list) list.scrollTop += start.getBoundingClientRect().top - list.getBoundingClientRect().top - space;
  }, gap);
}

/** What `cleanEdges` reads of the page, typed here since this file is typed without the DOM. */
type Box = { top: number; bottom: number; height: number };
type El = {
  parentElement: El | null;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  clientTop: number;
  tagName: string;
  getAttribute(name: string): string | null;
  childNodes: ArrayLike<{ nodeType: number; textContent: string | null }>;
  querySelectorAll(selector: string): ArrayLike<El>;
  getBoundingClientRect(): Box;
};

/**
 * Scrolls the list holding `targets` by the least that leaves no line of text
 * or control cut by its top or bottom edge, with every target in view, and
 * says whether it found such a place, so a picture never shows half a line.
 */
export async function cleanEdges(targets: Locator[], range: [number, number]): Promise<boolean> {
  const handles = await Promise.all(targets.map((t) => t.elementHandle()));
  return targets[0]!.page().evaluate(
    ([els, lo, hi]) => {
      const style = (globalThis as unknown as { getComputedStyle(e: El): { overflowY: string } }).getComputedStyle;
      const list = els as unknown as El[];
      let scroller = list[0]!.parentElement;
      while (scroller && !(/(auto|scroll)/.test(style(scroller).overflowY) && scroller.scrollHeight > scroller.clientHeight)) scroller = scroller.parentElement;
      if (!scroller) return true;
      const start = scroller.scrollTop;
      const leaves = Array.from(scroller.querySelectorAll("*")).filter((e) => ["BUTTON", "INPUT", "TEXTAREA", "SELECT"].includes(e.tagName) || e.getAttribute("role") === "slider" || Array.from(e.childNodes).some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== ""));
      const shifts: number[] = [];
      for (let d = 0; d <= Math.max(-lo, hi); d++) {
        if (d <= hi) shifts.push(d);
        if (d > 0 && -d >= lo) shifts.push(-d);
      }
      for (const d of shifts) {
        const want = start + d;
        if (want < 0 || want > scroller.scrollHeight - scroller.clientHeight) continue;
        scroller.scrollTop = want;
        const top = scroller.getBoundingClientRect().top + scroller.clientTop;
        const bottom = top + scroller.clientHeight;
        const inView = list.every((el) => {
          const r = el.getBoundingClientRect();
          return r.top >= top && r.bottom <= bottom;
        });
        if (!inView) continue;
        const cut = leaves.some((e) => {
          const r = e.getBoundingClientRect();
          return r.height > 0 && ((r.top < top - 0.5 && r.bottom > top + 0.5) || (r.top < bottom - 0.5 && r.bottom > bottom + 0.5));
        });
        if (!cut) return true;
      }
      scroller.scrollTop = start;
      return false;
    },
    [handles, range[0], range[1]] as const,
  );
}

/** Opens a panel beside the map, and gives it. */
export async function openPanel(page: Page, title: string): Promise<Locator> {
  await openSideTab(page, title);
  return page.getByRole("tabpanel", { name: sideTabName(title) });
}

/** Opens a panel on a phone, from the Panels button, and gives its sheet. */
export async function openSheet(page: Page, title: string): Promise<Locator> {
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).click();
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  await sheet.waitFor();
  return sheet;
}

/** Turns the map to Isometric from the View menu, as a DM does. `inMenu` runs while the menu is open. */
export async function isometric(page: Page, inMenu?: (menu: Locator) => Promise<void>): Promise<void> {
  const view = page.getByRole("button", { name: /^View: / });
  await view.click();
  const menu = page.getByRole("dialog", { name: "View" });
  await menu.getByRole("radio", { name: "Isometric", exact: true }).check();
  await page.getByRole("button", { name: "View: Isometric", exact: true }).waitFor();
  await inMenu?.(menu);
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });
  await blur(page);
  await page.mouse.move(0, page.viewportSize()!.height / 2);
}

/** The dungeon dialog's status line once it holds still, which it does when the preview for its choices stands. */
export async function settledStatus(dialog: Locator, says = /./): Promise<string> {
  const line = dialog.locator("footer [aria-live=polite]:not([aria-busy=true])");
  let last = "";
  return waitFor("the status line to hold still", async () => {
    const now = ((await line.innerText({ timeout: 1000 }).catch(() => "")) || "").trim();
    const still = now === last && says.test(now);
    last = now;
    return still ? now : null;
  }, 30_000);
}
