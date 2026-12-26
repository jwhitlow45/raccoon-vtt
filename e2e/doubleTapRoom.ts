import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, afterEach, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState } from "#shared/model.ts";
import { ConsoleWatch, openPage, OpSocket, pagePoint, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";

/**
 * The room of the steps that tap twice, a DM and Ana on phones, and the taps
 * themselves. double-tap-over.e2e.ts, double-tap-asks.e2e.ts and
 * double-tap-map.e2e.ts each open one of their own, so none runs past the time
 * a file has in CI.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 93;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-double-tap-over-"));
const assetDir = path.join(work, "assets");
export const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

export const TALL = { width: 390, height: 844 };
export const SMALL = { width: 320, height: 568 };
/** From one tap of a double tap to the next. */
export const TAPS_APART_S = 0.25;
/** From the finger's coming down to its going up. */
export const HELD_S = 0.05;
/** Past the half second in which a second press may be a double tap's other half (client/lib/pressAgain.ts). */
export const SETTLED_MS = 700;

export const SPEEDS = { walk: 30 };
export const actor = (max: number) => ({ hp: { cur: max, max, temp: 0 }, life: "alive", ac: 12, speeds: SPEEDS, initBonus: 1, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" }) as const;

/** A trap that a creature notices beside it, which the DM hears of in a toast. */
export const RIG = { on: ["enter"], who: "any", floor: true, resets: "never", stops: true, foundOnSpring: true, hits: "trigger", conditions: ["prone"], actions: [], find: [{ ability: "wis", skill: "perception", dc: 5 }], notice: true } as const;

export let server: Server;
export let browser: Browser;
export let dmContext: BrowserContext;
export let anaContext: BrowserContext;
export let dm: Page;
export let ana: Page;
export let ops: OpSocket;
export const dmSocket = new SocketWatch("dm");
export const watch = new ConsoleWatch("dm");
export const anaWatch = new ConsoleWatch("ana");
export const deskWatch = new ConsoleWatch("dm at a computer");

export const run = { roomId: "", roomName: `E2E double tap over ${new Date().toISOString().slice(0, 19)}`, password: "", scene: "", ana: "", thorn: uuidv7(), thornToken: uuidv7(), goblin: uuidv7() };

export const state = (): RoomState => dmSocket.state as RoomState;
export const thorn = () => state().characters[run.thorn]!;

/** What stands at a place on the screen: its control's words, and the dialog around it or the map under it. */
export function standsAt(page: Page, at: Spot): Promise<string> {
  return page.evaluate<string>(`(() => {
    const el = document.elementFromPoint(${at.x}, ${at.y});
    const control = el?.closest("button, a, label, input, select, [role='tab'], [role^='menuitem']");
    const place = el?.closest("dialog, [popover]");
    const shown = control?.cloneNode(true);
    // Unseen copies of what a control can show keep its size, and words drawn beside its name are said by the name.
    for (const copy of shown?.querySelectorAll("[aria-hidden='true']") ?? []) copy.remove();
    const words = control ? (control.getAttribute("aria-label") ?? shown.textContent ?? "").trim() : "";
    return words + " @ " + (place ? (place.getAttribute("aria-label") ?? "a popover") : el?.closest(".konvajs-content") ? "the map" : "the page");
  })()`);
}

export type Spot = { x: number; y: number };

export const sessions = new Map<Page, CDPSession>();

export async function sessionOf(page: Page): Promise<CDPSession> {
  let cdp = sessions.get(page);
  if (!cdp) sessions.set(page, (cdp = await page.context().newCDPSession(page)));
  return cdp;
}

/** Waits for a time that a touch is about to carry, as none comes from the future: the page would have drawn a press's change before the press. */
export async function reached(page: Page, seconds: number): Promise<void> {
  await page.waitForTimeout(Math.max(0, seconds * 1000 - Date.now()));
}

/** Touches the screen as a finger does, each touch with a time of its own, so a slow machine's double tap is still a double tap. */
export async function touch(page: Page, at: Spot, seconds: number): Promise<void> {
  const cdp = await sessionOf(page);
  await reached(page, seconds);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...at, id: 1 }], timestamp: seconds });
  await reached(page, seconds + HELD_S);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: seconds + HELD_S });
}

/** Notes the clicks that reach the page from here on, by the words of what they press. */
export async function hearClicks(page: Page): Promise<void> {
  await page.evaluate(`(() => {
    if (window.e2eClicks === undefined) {
      document.addEventListener("click", (e) => {
        const control = e.target.closest("button, a, label, input, select, [role='tab'], [role^='menuitem']");
        window.e2eClicks.push(control ? (control.getAttribute("aria-label") ?? control.textContent ?? "").trim() : "nothing");
      }, true);
    }
    window.e2eClicks = [];
  })()`);
}

/**
 * Taps a spot twice, a quarter second apart by the taps' own times. The
 * second goes out once `under` stands there, since the server's answer may
 * take a slow machine longer. Gives what the page heard pressed, in order.
 */
export async function tapSpotTwice(page: Page, at: Spot, under: RegExp): Promise<string[]> {
  await page.waitForTimeout(SETTLED_MS);
  await hearClicks(page);
  const first = Date.now() / 1000;
  await touch(page, at, first);
  let stands = "";
  for (const until = Date.now() + 5_000; Date.now() < until; await page.waitForTimeout(20)) {
    stands = await standsAt(page, at);
    if (under.test(stands)) break;
  }
  assert.match(stands, under, "what must lie under the second tap, else this step shows nothing");
  await touch(page, at, first + TAPS_APART_S);
  // Long enough for a wrong second press to reach the room and come back.
  await page.waitForTimeout(800);
  const heard = await page.evaluate<string[]>("window.e2eClicks");
  if (process.env.E2E_DEBUG === "1") console.log("DBG", stands, "| heard", JSON.stringify(heard));
  return heard;
}

/** Presses Enter with a time of its own, as `touch` does. */
export async function enter(page: Page, seconds: number): Promise<void> {
  const cdp = await sessionOf(page);
  const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...key, text: "\r", timestamp: seconds });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...key, timestamp: seconds + 0.05 });
}

/** Presses a control twice, a tenth of a second apart, as a screen reader does: with no finger and no key. */
export async function activateTwice(control: Locator): Promise<void> {
  await control.page().waitForTimeout(SETTLED_MS);
  await control.evaluate((el) => {
    const button = el as unknown as { click(): void };
    button.click();
    setTimeout(() => button.click(), 100);
  });
  // Long enough for a wrong second press to reach the room and come back.
  await control.page().waitForTimeout(800);
}

/** The middle of a control on the screen, scrolled into view. */
export async function middleOf(control: Locator): Promise<Spot> {
  await control.scrollIntoViewIfNeeded();
  const box = await control.boundingBox();
  assert.ok(box, "the control is on screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export const tapTwice = async (page: Page, control: Locator, under: RegExp) => tapSpotTwice(page, await middleOf(control), under);

/** One tap well after the last, which no guard takes for a double tap's other half. */
export async function tap(control: Locator): Promise<void> {
  await control.page().waitForTimeout(SETTLED_MS);
  await control.tap();
}

/** A page of the room at one size of window and interface, opened afresh. */
export async function at(page: Page, size: { width: number; height: number }, scale: number): Promise<void> {
  await page.setViewportSize(size);
  await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(page, `${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

/** A panel's sheet, from the toolbar's Panels. */
export async function openSheet(page: Page, title: string): Promise<Locator> {
  await tap(page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }));
  await tap(page.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }));
  const sheet = page.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  await sheet.waitFor();
  return sheet;
}

/** Thorn's page in Ana's Characters. */
export async function openThorn(): Promise<Locator> {
  const sheet = await openSheet(ana, "Characters");
  const heading = sheet.locator("[data-creature-heading]").first();
  await ana.waitForTimeout(SETTLED_MS);
  if (!(await heading.isVisible())) await tap(sheet.getByRole("button", { name: /^Thorn/ }).first());
  return sheet;
}

type Neighbor = { words: string; left: number; right: number; whole: boolean };

type PageBox = { left: number; right: number; top: number; bottom: number };
type PageEl = {
  parentElement: PageEl;
  children: Iterable<PageEl> & { length: number };
  textContent: string;
  ownerDocument: { elementFromPoint(x: number, y: number): PageEl | null };
  matches(selector: string): boolean;
  contains(other: PageEl): boolean;
  querySelectorAll(selector: string): Iterable<PageEl>;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): PageBox;
};

/** The controls in a button's row, where each stands, and whether all of it shows. Runs in the page. */
function neighborsOf(button: unknown): Neighbor[] {
  const controls = "button, a, input, select, textarea";
  let own = button as PageEl;
  while (own.parentElement.children.length === 1) own = own.parentElement;
  return [...own.parentElement.children]
    .filter((c) => c !== own)
    .flatMap((c) => (c.matches(controls) ? [c] : [...c.querySelectorAll(controls)]))
    .map((el) => {
      const { left, right, top, bottom } = el.getBoundingClientRect();
      const shows = (x: number) => {
        const over = el.ownerDocument.elementFromPoint(x, (top + bottom) / 2);
        return over === null || el.contains(over) || over.contains(el);
      };
      return { words: el.getAttribute("aria-label") ?? el.textContent, left, right, whole: [left + 4, (left + right) / 2, right - 4].every(shows) };
    });
}

export type Asked = { words: string; box: number[]; line: { words: string; read: boolean } | null };

/** What a button shows, its box, and the question's own line in its row, if it has one, with whether all of it can be read. Runs in the page. */
function askedBy(button: unknown): Asked {
  const el = button as PageEl;
  let own = el;
  while (own.parentElement.children.length === 1) own = own.parentElement;
  const { left, top, right, bottom } = el.getBoundingClientRect();
  const [line] = own.parentElement.querySelectorAll("[data-asking-line]");
  const at = line?.getBoundingClientRect();
  const read = (y: number) => {
    const over = el.ownerDocument.elementFromPoint(at!.left + 4, y);
    return over !== null && line!.contains(over);
  };
  return { words: el.textContent, box: [left, top, right, bottom], line: line ? { words: line.textContent, read: read(at!.top + 2) && read(at!.bottom - 2) } : null };
}

/** How far a dialog's main button may give way as Cancel becomes Discard. */
const GIVES_PX = 12;

/**
 * Taps a button that asks in place, sees its question under the same spot,
 * with the controls beside it whole and where they were, and answers with a
 * second tap there a moment later. A question on a line of its own can be
 * read, and leaves the button its box. Gives what showed as it asked.
 */
export async function answersInPlace(page: Page, control: Locator, question: string, what: string): Promise<Asked> {
  const spot = await middleOf(control);
  const button = (await control.elementHandle())!;
  const neighbors = () => button.evaluate(neighborsOf);
  const before = await neighbors();
  const { box } = await button.evaluate(askedBy);
  await tap(control);
  await page.waitForTimeout(100);
  const stands = await standsAt(page, spot);
  assert.ok(stands.startsWith(`${question} @`) || stands.startsWith(`Again? ${question} @`), `${what}: ${stands}`);
  const asked = await button.evaluate(askedBy);
  if (asked.line) {
    assert.deepEqual(asked.line, { words: question, read: true }, what);
    assert.ok(asked.box.every((v, i) => Math.abs(v - box[i]!) <= 1), `${what}: the button's box goes from ${box} to ${asked.box}`);
    assert.ok(asked.words === "Again?" || asked.words === "", `${what}: the button says ${asked.words}`);
  }
  for (const [i, now] of (await neighbors()).entries()) {
    const was = before[i]!;
    assert.ok(now.whole, `${what}: the question covers ${was.words}`);
    assert.ok(Math.abs(now.left - was.left) <= GIVES_PX && Math.abs(now.right - was.right) <= GIVES_PX, `${what}: ${was.words} moved from ${was.left}..${was.right} to ${now.left}..${now.right}`);
  }
  await shots.take(page, what);
  await page.waitForTimeout(SETTLED_MS);
  await page.touchscreen.tap(spot.x, spot.y);
  return asked;
}

export async function openSetTime(): Promise<Locator> {
  if (!state().clock) await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3600, shown: true, calendar: { kind: "days" } });
  const sheet = await openSheet(dm, "Time");
  await tap(sheet.getByRole("button", { name: "Set the date and time…", exact: true }));
  const dialog = dm.getByRole("dialog", { name: "Set the date and time", exact: true });
  await dialog.waitFor();
  return dialog;
}

/** Puts the goblin on the map under a spot of the screen, sixteen squares large, since the map may shift a little as what covers it goes. */
export async function goblinUnder(spot: Spot): Promise<void> {
  await ops.send({ t: "token.update", tokenId: run.goblin, patch: { size: "gargantuan" } });
  const [zero, one] = [await pagePoint(dm, { w: 0, h: 0 }, { x: 0, y: 0 }), await pagePoint(dm, { w: 0, h: 0 }, { x: 1, y: 1 })];
  const cell = (v: number, from: number, to: number) => Math.max(0, Math.round((v - from) / (to - from)) - 2);
  await ops.send({ t: "token.move", tokenId: run.goblin, x: cell(spot.x, zero.x, one.x), y: cell(spot.y, zero.y, one.y), elevation: 0 });
  await waitFor("the goblin there", () => (state().tokens[run.goblin]?.size === "gargantuan" && state().tokens[run.goblin]?.y === cell(spot.y, zero.y, one.y) ? true : null));
}

/** Two taps on a control that asks in place: it still asks, in the same spot. */
export async function asksTwice(page: Page, control: Locator, question: RegExp): Promise<void> {
  const spot = await middleOf(control);
  await tapSpotTwice(page, spot, question);
  assert.match(await standsAt(page, spot), question, "it still waits for its answer");
}

/** Two taps on a form's Cancel with something typed: the question stands whole in the page, its Discard clear of the finger, and the form is still there. Gives Discard. */
export async function cancelAsks(page: Page, form: Locator, what: string): Promise<Locator> {
  const cancel = form.getByRole("button", { name: "Cancel", exact: true });
  const spot = await middleOf(cancel);
  await tapTwice(page, cancel, / @/);
  const question = form.getByText("Throw away your changes?", { exact: true });
  const keep = form.getByRole("button", { name: "Keep editing", exact: true });
  const discard = form.getByRole("button", { name: "Discard", exact: true });
  for (const part of [question, keep, discard]) {
    const { x, y, width, height } = (await part.boundingBox())!;
    for (const top of [y + 3, y + height - 3]) assert.ok(await part.evaluate((el, at) => (el as unknown as PageEl).contains((el as unknown as PageEl).ownerDocument.elementFromPoint(at.x, at.y)!), { x: x + width / 2, y: top }), `${what}: ${await part.textContent()} can be seen`);
  }
  const red = (await discard.boundingBox())!;
  assert.ok(spot.x < red.x || spot.x > red.x + red.width || spot.y < red.y || spot.y > red.y + red.height, `${what}: Discard stands under the finger`);
  await shots.take(page, what);
  return discard;
}

/** Two taps on a creature's Delete: its question stands open under the button, and its red button nowhere near the finger. Gives the question. */
export async function deleteAsksUnder(page: Page, within: Locator, question: RegExp): Promise<Locator> {
  const row = within.locator("[data-away-row]");
  await tapTwice(page, row.getByRole("button", { name: "Delete\u2026", exact: true }), /^(Delete\u2026|) @/);
  const asks = row.getByRole("group", { name: question });
  assert.equal(await asks.count(), 1, "it still waits for its answer");
  return asks;
}

/** A file's own room, its steps, and a last look at the console. */
export function doubleTapFile(title: string, steps: () => void): void {
  describe(title, { timeout: 900_000 }, () => {
    before(async () => {
      server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
      browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
      const phone = { viewport: TALL, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
      dmContext = await browser.newContext(phone);
      anaContext = await browser.newContext(phone);
      dm = await dmContext.newPage();
      watch.attach(dm);
      await dmSocket.attach(dmContext, dm);
    });

    afterEach(async () => {
      if (process.env.E2E_DEBUG !== "1") return;
      await shots.take(dm, "debug-dm");
      if (ana) await shots.take(ana, "debug-ana");
    });

    after(async () => {
      if (process.env.E2E_DEBUG === "1") {
        console.error("[dm] errors", watch.errors, "warnings", watch.warnings);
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

    test("do-0. a room with Ana on her phone, her Thorn and a goblin", async () => {
      await dm.goto(`${server.origin}/`);
      await dm.getByLabel("Room name").fill(run.roomName);
      await dm.getByLabel("Your name").fill("Dana the DM");
      run.password = await dm.getByLabel("Player password").inputValue();
      await dm.getByRole("button", { name: "Create room" }).tap();
      await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
      const link = (await dm.locator("code").first().textContent()) ?? "";
      const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
      assert.ok(match, "the DM link names the room");
      run.roomId = match[1]!.replace("-", "");
      await dm.getByLabel("I saved my DM link").check();
      await dm.getByRole("button", { name: "Continue to the room" }).tap();
      await waitFor("the DM's snapshot", () => dmSocket.state);
      run.scene = state().meta.playerSceneId!;
      const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
      ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });

      const headers = { Origin: server.origin, "content-type": "application/json" };
      const joined = await anaContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
      assert.ok(joined.ok(), `joining answered ${joined.status()}`);
      const { ticket } = (await joined.json()) as { ticket: string };
      const done = await anaContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Ana", color: "#30a46c" } });
      assert.ok(done.ok(), `completing the join answered ${done.status()}`);
      run.ana = ((await done.json()) as { member: { id: string } }).member.id;

      await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.ana], party: true, actor: { ...actor(30), effects: [] } } });
      const shown = { sceneId: run.scene, size: "medium", visibility: "all" } as const;
      await ops.send({ t: "token.create", token: { id: run.thornToken, kind: "pc", name: "Thorn", disposition: "ally", actor: { ref: run.thorn }, x: 3, y: 3, ...shown } });
      await ops.send({ t: "token.create", token: { id: run.goblin, kind: "monster", name: "Goblin", disposition: "hostile", actor: { inline: { ...actor(7), effects: [] } }, x: 6, y: 6, ...shown } });
      ana = await anaContext.newPage();
      anaWatch.attach(ana);
      await openPage(ana, `${server.origin}/r/${run.roomId}`);
      await at(ana, TALL, 1);
    });

    steps();

    test("do-99. nothing was logged to the console", () => {
      assert.deepEqual([anaWatch.errors, anaWatch.warnings], [[], []]);
      assert.deepEqual([watch.errors, watch.warnings], [[], []]);
      assert.deepEqual([deskWatch.errors, deskWatch.warnings], [[], []]);
    });
  });
}
