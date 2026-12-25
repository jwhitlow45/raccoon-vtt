import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page, type WebSocketRoute } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { brokenWords } from "./helpers/words.ts";
import { ConsoleWatch, openPage, openSideTab, OpSocket, Shots, sideTabName, sleep, SocketWatch, startServer, trackerFold, TURN_BOX, waitFor, wholeInReach, type Server } from "./harness.ts";

/**
 * Initiative on the DM's phone: the foot with the round, Previous and Next,
 * the folds under the order, and what a real double tap does where a tap
 * swaps the controls under the finger. It runs on the real server serving
 * the production build, on a 390 x 844 touch screen.
 * - turnfoot-1: Next and Previous keep one place through a whole round, whoever acts, in the foot at 100% and over the order at 130%, where the sheet is too short for a foot.
 * - turnfoot-2: a sheet that grows and shrinks past the foot's least height never shows two Next buttons nor none, nor a foot with less than 200 px of the order over it, in any frame.
 * - turnfoot-3: a double tap on a way to start, on End the fight and on Remove from the fight does the first tap's work alone.
 * - turnfoot-4: the folds say their state in their line, and a reload finds each as this device left it.
 * - turnfoot-5: at 320 px and 130% nothing in the panel runs out at the side, and Next takes a tap.
 * - turnfoot-5b: a creature's row in every state shows its name with no word broken, clear of its controls, and no taller than its name's lines need, on phones of 320, 360 and 390 px at 100% to 200%.
 * - turnfoot-5c: the foot's line cuts a name too long for it right before "'s turn", with no gap, and says it whole to a screen reader.
 * - turnfoot-5d: Previous and Next stay where they are as "Reconnecting…" comes into the sheet and as it goes.
 * - turnfoot-5h: nor on a phone so short that the notice leaves the foot less than its 200 px.
 * - turnfoot-5e: Type several values, at a width that left a group's name less than its longest word, breaks it in no word.
 * - turnfoot-5f: at a desk a tied row is as high as another one, with its name on one line.
 * - turnfoot-5g: at a desk the round's header shows whose turn it is whole.
 * - turnfoot-6: the page logged no error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and five, one
 * file after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 105;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-turnfoot-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PHONE = { width: 390, height: 844 };
/** Between the taps of a double tap. */
const DOUBLE_MS = 90;

/** In the order they act. The second name is longer than a phone's line, and the third has hardly one. */
const CREATURES = ["Thalia", "Bartholomew the Exceedingly Verbose, Keeper of the Ninth Gate", "Ox", "Goblin"];

/** The rows turnfoot-5b looks at: a creature on its turn, a tie of three foes whose turn players don't see yet, one of them dead, a long word, a row hidden from players and one with no value. */
const ROWS: readonly { name: string; value: number | null; foe?: true; dead?: true; hidden?: true }[] = [
  { name: "Bramble", value: 17 },
  { name: "Goblin Warrior 1", value: 14, foe: true },
  { name: "Goblin Warrior 2", value: 14, foe: true },
  { name: "Goblin Warrior 3", value: 14, foe: true, dead: true },
  { name: "Doppelganger", value: 12 },
  { name: "Hobgoblin Warlord", value: 9, hidden: true },
  { name: "Thistlewick", value: null },
];
/** The tallest row in layout px, and what words of its state such as "Hidden" may add. The rows before these held a name cut to one line and were 68 px, or 87 with a state, and one more line of a name is 22. */
const ROW_PX = 90;
const LINE_PX = 20;

let server: Server;
let browser: Browser;
let context: BrowserContext;
let dm: Page;
let cdp: CDPSession;
let ops: OpSocket;
const socket = new SocketWatch("dm");
const watch = new ConsoleWatch("dm");
const run = { roomId: "", roomName: `E2E turnfoot ${new Date().toISOString().slice(0, 19)}`, sceneId: "", tokens: CREATURES.map(() => uuidv7()), rows: CREATURES.map(() => uuidv7()) };

const sheet = () => dm.locator('dialog[data-rvtt-sheet][aria-label="Initiative"]');
const foot = () => sheet().locator("[data-turn-foot]");
const button = (name: string | RegExp, within: Locator = sheet()) => within.getByRole("button", { name, exact: true });
const acts = (i: number) => waitFor(`${CREATURES[i]}'s turn`, () => (socket.state?.encounter?.activeEntryId === run.rows[i] ? true : null));

function actor(max: number) {
  return { hp: { cur: max, max, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

async function noFight(): Promise<void> {
  if (socket.state?.encounter) await ops.send({ t: "encounter.end" });
  await waitFor("no fight", () => (socket.state && !socket.state.encounter ? true : null));
}

/** Everyone in the fight with a value, on the first creature's turn. */
async function fight(): Promise<void> {
  await noFight();
  run.rows = CREATURES.map(() => uuidv7());
  await ops.send({ t: "encounter.start", entries: run.rows.map((id, i) => ({ id, tokenId: run.tokens[i], value: 20 - i })) } as never);
  await ops.send({ t: "encounter.next" });
  await acts(0);
}

/** The room afresh at a size, with the panel open in its sheet. */
async function openAt(view: { width: number; height: number; scale: number }): Promise<void> {
  await dm.setViewportSize({ width: view.width, height: view.height });
  await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), view.scale);
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  await dm.locator('button[title="Panels"]').first().tap();
  await dm.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Initiative/ }).first().tap();
  await sheet().waitFor();
  await settled(sheet());
}

/** Waits until a box holds still, as a sheet does once it has slid in. */
async function settled(box: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
  let last = "";
  return waitFor("a box that holds still", async () => {
    const now = await box.boundingBox();
    const same = now !== null && JSON.stringify(now) === last;
    last = JSON.stringify(now);
    if (!same) await sleep(120);
    return same ? now : null;
  });
}

/** The page's connection from its next load on, for a test to cut until the sheet says "Reconnecting…", and to mend. */
async function wireOf(): Promise<{ cut(): Promise<Locator>; mend(): void }> {
  const wire: { down: boolean; page: WebSocketRoute | null; upstream: WebSocketRoute | null } = { down: false, page: null, upstream: null };
  await dm.routeWebSocket(/\/ws\?room=/, (ws) => {
    if (wire.down) return void ws.close({ code: 1012 });
    wire.page = ws;
    wire.upstream = ws.connectToServer();
  });
  return {
    async cut() {
      wire.down = true;
      await wire.page!.close({ code: 1012 });
      await wire.upstream!.close();
      const notice = sheet().locator('[data-rvtt-modal-slot="connection"]').getByText(/^Reconnecting/).first();
      await notice.waitFor();
      await sleep(400);
      return notice;
    },
    mend: () => void (wire.down = false),
  };
}

/** Two quick taps on one spot of the screen, as a finger makes them, whatever stands there by the second. */
async function doubleTap(on: Locator): Promise<void> {
  await on.scrollIntoViewIfNeeded();
  const box = await settled(on);
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  for (const wait of [DOUBLE_MS, 0]) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(wait);
  }
}

type RowDrawn = { name: string; build: string; height: number; words: boolean; over: string[] };

/** Each creature's row as drawn: its height in layout px, whether words of its state stand in it, and whatever its words lie under. */
function rowsDrawn(): Promise<RowDrawn[]> {
  return sheet().evaluate((el) => {
    type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };
    type Node = { textContent: string | null; parentElement: { offsetWidth: number } | null };
    type El = Node & { offsetHeight: number; tagName: string; getAttribute(n: string): string | null; querySelector(s: string): El | null; querySelectorAll(s: string): Iterable<El>; getBoundingClientRect(): Rect };
    type Walk = { nextNode(): Node | null };
    type Range = { selectNodeContents(n: Node): void; getClientRects(): Iterable<Rect> };
    const g = globalThis as unknown as { document: { createRange(): Range; createTreeWalker(root: El, what: number): Walk } };
    const rects = (range: Range) => [...range.getClientRects()].filter((r) => r.width > 1.5 && r.height > 1.5);
    const crosses = (a: Rect, b: Rect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    return [...(el as unknown as El).querySelectorAll("[data-entry-row]")].map((row) => {
      const button = row.querySelector("[data-row-button]")!;
      const name = row.querySelector("[data-row-name]")!;
      const text = name.textContent ?? "";
      const box = button.getBoundingClientRect();
      const beside = [...row.querySelectorAll('[data-drag-slot], button:not([data-row-button]), input')].map((c) => ({ what: c.getAttribute("aria-label") ?? c.textContent ?? c.tagName, at: c.getBoundingClientRect() }));
      const over: string[] = [];
      const letters = g.document.createTreeWalker(button, 4);
      for (let t = letters.nextNode(); t; t = letters.nextNode()) {
        // Words for a screen reader alone (lib/a11y.ts VISUALLY_HIDDEN) are drawn in a box 1 px wide.
        if (t.parentElement!.offsetWidth <= 1) continue;
        const range = g.document.createRange();
        range.selectNodeContents(t);
        for (const r of rects(range)) {
          for (const c of beside) if (crosses(r, c.at)) over.push(`"${t.textContent}" lies under ${c.what}`);
          if (r.left < box.left || r.right > box.right + 0.5 || r.bottom > box.bottom + 0.5) over.push(`"${t.textContent}" runs out of its box`);
        }
      }
      for (const [i, a] of beside.entries()) {
        if (a.at.height < 1) over.push(`${a.what} is not drawn`);
        // The dots' tap area reaches past its three dots, into the gap before it (globals.css [data-hang]).
        for (const b of beside.slice(i + 1)) if (crosses(a.at, b.at)) over.push(`${a.what} lies over ${b.what}`);
      }
      return { name: text, build: row.querySelector("[data-row-build]")?.getAttribute("data-row-build") ?? "", height: row.offsetHeight, words: /Hidden|Turn not shown/.test(button.textContent ?? ""), over };
    });
  });
}

describe("turnfoot: Initiative on the DM's phone", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    dm = await context.newPage();
    watch.attach(dm);
    await socket.attach(context, dm);
    cdp = await context.newCDPSession(dm);

    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, "the DM link has a room code");
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => socket.state);
    run.sceneId = socket.state!.meta.playerSceneId!;
    const cookie = (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    for (const [i, name] of CREATURES.entries()) {
      await ops.send({ t: "token.create", token: { id: run.tokens[i], sceneId: run.sceneId, size: "medium", visibility: "all", kind: "npc", name, x: 2 + 2 * i, y: 3, disposition: "ally", actor: { inline: actor(20) } } } as never);
    }
  });

  after(async () => {
    ops?.close();
    if (run.roomId && context) {
      try {
        const res = await context.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("turnfoot-1. Next and Previous keep one place through a whole round, whoever acts, in the foot at 100% and over the order at 130%", async () => {
    for (const scale of [1, 1.3]) {
      await fight();
      await openAt({ ...PHONE, scale });
      const label = `at ${scale * 100}%`;
      const box = sheet().locator(TURN_BOX).first();
      await box.waitFor();
      assert.equal(await foot().count(), scale === 1 ? 1 : 0, `${label}: the foot`);
      const next = button("Next turn", box);
      const previous = button("Previous turn", box);
      const at = { next: await settled(next), previous: await settled(previous) };
      for (const i of [1, 2, 3, 0]) {
        // A press this soon after the last one that moved the turn does nothing (client/features/encounter/turnPress.ts).
        await pressSettled();
        await next.tap();
        await acts(i);
        await box.getByText(CREATURES[i]!, { exact: false }).first().waitFor();
        assert.deepEqual({ next: await next.boundingBox(), previous: await previous.boundingBox() }, at, `${label}: the buttons moved as ${CREATURES[i]} began to act`);
        assert.ok(await wholeInReach(next), `${label}: Next does not take a tap on ${CREATURES[i]}'s turn`);
        if (i === 1) await shots.take(dm, `turnfoot-1-long-name-${scale * 100}`);
      }
    }
  });

  test("turnfoot-2. a sheet that grows and shrinks past the foot's least height never shows two Next buttons nor none, nor a foot with less than 200 px of the order over it, in any frame", async () => {
    await fight();
    await openAt({ ...PHONE, scale: 1 });
    await foot().waitFor();
    // Counted after each frame's layout and before its paint, which is what the eye gets.
    await dm.evaluate(() => {
      type Box = { clientHeight: number; closest(s: string): Box | null; getBoundingClientRect(): { height: number } };
      const g = globalThis as unknown as { seen: string[]; document: { querySelectorAll(s: string): ArrayLike<Box> }; requestAnimationFrame(f: () => void): void; MessageChannel: new () => { port1: { onmessage: () => void }; port2: { postMessage(m: unknown): void } } };
      g.seen = [];
      const channel = new g.MessageChannel();
      channel.port1.onmessage = () => {
        const feet = g.document.querySelectorAll("dialog [data-turn-foot]");
        const tight = feet[0] !== undefined && feet[0].closest("[data-pane-body]")!.clientHeight - feet[0].getBoundingClientRect().height < 200;
        const seen = `${feet.length} foot${tight ? " with too little over it" : ""}, ${g.document.querySelectorAll("dialog [data-round-header]").length} header`;
        if (g.seen.at(-1) !== seen) g.seen.push(seen);
      };
      const frame = () => {
        channel.port2.postMessage(0);
        g.requestAnimationFrame(frame);
      };
      g.requestAnimationFrame(frame);
    });
    for (const height of [420, 844, 400, 844]) {
      await dm.setViewportSize({ width: PHONE.width, height });
      await sheet().locator(height === 844 ? "[data-turn-foot]" : "[data-round-header]").waitFor();
      await settled(sheet());
    }
    const seen = await dm.evaluate(() => (globalThis as unknown as { seen: string[] }).seen);
    assert.ok(seen.includes("0 foot, 1 header") && seen.includes("1 foot, 0 header"), `both forms showed: ${seen.join(" | ")}`);
    assert.deepEqual([...new Set(seen)].sort(), ["0 foot, 1 header", "1 foot, 0 header"], "a frame showed the round twice, not at all, or in a foot that does not fit");
  });

  test("turnfoot-3. a double tap on a way to start, on End the fight and on Remove from the fight does the first tap's work alone", async () => {
    await noFight();
    await openAt({ ...PHONE, scale: 1 });
    await doubleTap(button(/^Everyone here/));
    await waitFor("a fight", () => (socket.state?.encounter?.entries.length === CREATURES.length ? true : null));
    await foot().waitFor();
    await sleep(800);
    assert.equal(socket.state!.encounter?.activeEntryId ?? null, null, "the second tap started the first turn");
    assert.equal(socket.state!.encounter?.entries.length, CREATURES.length, "the second tap changed who fights");

    await fight();
    // What the new fight brought under a finger takes no press for a moment (client/components/rowsInPlace.ts).
    await pressSettled();
    await doubleTap(button("End the fight"));
    await button("End the fight?").waitFor();
    await pressSettled();
    assert.ok(socket.state!.encounter, "a double tap ended the fight");
    await shots.take(dm, "turnfoot-3-end-asks");

    await openAt({ ...PHONE, scale: 1 });
    await button("Ox options").tap();
    await doubleTap(button("Remove from the fight"));
    await button("Remove from the fight?").waitFor();
    await pressSettled();
    assert.equal(socket.state!.encounter!.entries.length, CREATURES.length, "a double tap removed Ox");
    await button("Remove from the fight?").tap();
    await waitFor("a fight without Ox", () => (socket.state?.encounter?.entries.some((e) => e.id === run.rows[2]) === false ? true : null));

    await button("End the fight").tap();
    await button("End the fight?").waitFor();
    await pressSettled();
    await button("End the fight?").tap();
    await waitFor("the fight over", () => (socket.state?.encounter ? null : true));
  });

  test("turnfoot-4. the folds say their state in their line, and a reload finds each as this device left it", async () => {
    await fight();
    await openAt({ ...PHONE, scale: 1 });
    const line = (title: string) => sheet().getByRole("button", { name: new RegExp(`^${title}`) });
    const says = async (title: string, value: string) => waitFor(`${title}: ${value}`, async () => (((await line(title).innerText()) ?? "").includes(value) ? true : null));
    await says("Initiative values", "All set");
    await says("HP changes", "None yet");
    await trackerFold(sheet(), "HP changes");
    await trackerFold(sheet(), "Fight settings", false);
    await openAt({ ...PHONE, scale: 1 });
    assert.equal(await line("HP changes").getAttribute("aria-expanded"), "true", "HP changes stays open over a reload");
    assert.equal(await line("Fight settings").getAttribute("aria-expanded"), "false", "Fight settings stays shut over a reload");
    await trackerFold(sheet(), "HP changes", false);
    await trackerFold(sheet(), "Fight settings");
    await openAt({ ...PHONE, scale: 1 });
    assert.equal(await line("HP changes").getAttribute("aria-expanded"), "false", "HP changes stays shut over a reload");
    assert.equal(await line("Fight settings").getAttribute("aria-expanded"), "true", "Fight settings stays open over a reload");
  });

  test("turnfoot-5. at 320 px and 130% nothing in the panel runs out at the side, and Next takes a tap", async () => {
    await fight();
    await openAt({ width: 320, height: 568, scale: 1.3 });
    for (const title of ["Add creatures", "Initiative values", "HP changes", "Fight settings"] as const) await trackerFold(sheet(), title);
    const out = await sheet().evaluate((el) => {
      type El = { getBoundingClientRect(): { left: number; right: number; width: number }; innerText: string; tagName: string; closest(s: string): unknown };
      const all = (el as unknown as { querySelectorAll(s: string): Iterable<El> }).querySelectorAll("button, input, select, label, p, h2, h3, [data-turn-foot], [data-round-header]");
      return [...all].map((e) => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 1 && (r.left < -0.5 || r.right > 320.5)).map(({ e, r }) => `${e.tagName} ${e.innerText?.slice(0, 30)} ${r.left.toFixed(1)} to ${r.right.toFixed(1)}`);
    });
    assert.deepEqual(out, [], "a control runs out of the sheet at its side");
    const next = button("Next turn");
    await next.scrollIntoViewIfNeeded();
    assert.ok(await wholeInReach(next), "Next does not take a tap");
    await next.tap();
    await acts(1);
    await shots.take(dm, "turnfoot-5-320-130");
  });

  test("turnfoot-5b. a creature's row in every state shows its name with no word broken, clear of its controls and no taller than its lines need, at 320, 360 and 390 px at 100%, 130%, 150% and 200% (LPL-B4)", async () => {
    await noFight();
    const rows = ROWS.map((row) => ({ ...row, id: uuidv7(), tokenId: uuidv7() }));
    for (const [i, row] of rows.entries()) {
      const hurt = row.dead ? { hp: { cur: 0, max: 20, temp: 0 }, life: "dead" } : {};
      await ops.send({ t: "token.create", token: { id: row.tokenId, sceneId: run.sceneId, size: "medium", visibility: "all", kind: row.foe ? "monster" : "npc", name: row.name, x: 2 + i, y: 6, disposition: row.foe ? "hostile" : "ally", actor: { inline: { ...actor(20), ...hurt } } } } as never);
    }
    await ops.send({ t: "encounter.start", entries: rows.map((row) => ({ id: row.id, tokenId: row.tokenId, value: row.value })) } as never);
    for (const row of rows.filter((r) => r.hidden)) await ops.send({ t: "encounter.update", entryId: row.id, patch: { hidden: true } });
    await ops.send({ t: "encounter.next" });
    const turnOf = (i: number) => waitFor(`${rows[i]!.name}'s turn`, () => (socket.state?.encounter?.activeEntryId === rows[i]!.id ? true : null));
    await turnOf(0);

    const wrong: string[] = [];
    const check = async (at: string) => {
      await sheet().locator("[data-entry-row]").nth(rows.length - 1).waitFor();
      const drawn = await rowsDrawn();
      console.log(`${at}: ${drawn.map((r) => `${r.name} ${r.height} px, ${r.build}`).join("; ")}`);
      for (const [i, row] of drawn.entries()) {
        for (const word of await brokenWords(sheet().locator("[data-row-name]").nth(i))) wrong.push(`${at}: ${row.name} breaks inside "${word}"`);
        for (const over of row.over) wrong.push(`${at}: ${row.name}: ${over}`);
        const most = ROW_PX + (row.words ? LINE_PX : 0);
        if (row.height > most) wrong.push(`${at}: ${row.name} is ${row.height} px high, over ${most}`);
      }
    };
    try {
      for (const width of [320, 360, 390]) {
        for (const scale of [1, 1.3, 1.5, 2]) {
          const at = `${width} at ${scale * 100}%`;
          await openAt({ width, height: 844, scale });
          await check(`${at}, Bramble's turn`);
          if (scale <= 1.5) await shots.take(dm, `turnfoot-5b-rows-${width}-${scale * 100}`);
          for (const name of ["Bramble", "Goblin Warrior 2", "Thistlewick"]) {
            await sheet().getByRole("button", { name: new RegExp(`^${name} Initiative `) }).tap();
            await sheet().getByRole("textbox", { name: `${name} Initiative`, exact: true }).waitFor();
            await check(`${at}, typing ${name}'s value`);
            if (scale === 1.3 && name !== "Bramble") await shots.take(dm, `turnfoot-5b-typing-${width}-${name === "Thistlewick" ? "unset" : "tied"}`);
            await dm.keyboard.press("Escape");
            await sheet().getByRole("textbox", { name: `${name} Initiative`, exact: true }).waitFor({ state: "detached" });
          }
          await ops.send({ t: "encounter.next" });
          await turnOf(1);
          await sheet().locator('[data-entry-row][aria-current="step"]').filter({ hasText: rows[1]!.name }).waitFor();
          await check(`${at}, a tied goblin's turn`);
          await ops.send({ t: "encounter.prev" });
          await turnOf(0);
        }
      }
    } finally {
      await noFight();
      for (const row of rows) await ops.send({ t: "token.delete", tokenId: row.tokenId });
    }
    assert.deepEqual(wrong, [], wrong.join("\n"));
  });

  test("turnfoot-5c. the foot's line cuts a name too long for it right before \"'s turn\", with no gap, and says it whole to a screen reader (LPL-B2)", async () => {
    await fight();
    await openAt({ ...PHONE, scale: 1 });
    const line = foot().locator("[data-whose-turn]");
    await waitFor("Thalia's turn", async () => ((await line.innerText()) === "Thalia's turn" ? true : null));
    await pressSettled();
    await button("Next turn").tap();
    await acts(1);
    const drawn = line.locator("[aria-hidden]");
    await drawn.waitFor();
    const cut = (await drawn.innerText()).trim();
    assert.match(cut, /^Barth.*[^ ]…'s turn$/);
    assert.equal(await line.locator(":scope > :not([aria-hidden])").textContent(), `${CREATURES[1]}'s turn`);
    const [words, box] = [(await drawn.boundingBox())!, (await line.boundingBox())!];
    // Letters are 5 to 12 px wide here, and the next one had no room.
    assert.ok(words.width <= box.width && words.width > box.width - 16, `"${cut}" is ${words.width} px wide in ${box.width}`);
    await shots.take(dm, "turnfoot-5c-cut-name");
  });

  test("turnfoot-5d. Previous and Next stay where they are as \"Reconnecting…\" comes into the sheet and as it goes (LPL-B7)", async () => {
    const wire = await wireOf();
    await fight();
    await openAt({ ...PHONE, scale: 1 });
    await foot().waitFor();
    const places = async () => ({ next: await button("Next turn").boundingBox(), previous: await button("Previous turn").boundingBox() });
    await settled(button("Next turn"));
    const at = await places();
    const notice = await wire.cut();
    try {
      assert.equal(await foot().count(), 1, "the foot went as the notice came");
      assert.deepEqual(await places(), at, "the buttons moved as the notice came");
      await shots.take(dm, "turnfoot-5d-reconnecting");
    } finally {
      wire.mend();
    }
    await notice.waitFor({ state: "detached", timeout: 30_000 });
    await sleep(400);
    assert.deepEqual(await places(), at, "the buttons moved as the notice went");
  });

  test("turnfoot-5h. nor on a phone so short that the notice leaves the foot less than its 200 px, over an order that scrolls", async () => {
    const wire = await wireOf();
    await fight();
    await openAt({ ...PHONE, scale: 1 });
    await foot().waitFor();
    // The shortest page the foot still stands on.
    let height = PHONE.height;
    while ((await foot().count()) === 1) {
      height -= 8;
      await dm.setViewportSize({ width: PHONE.width, height });
      await settled(sheet());
    }
    await dm.setViewportSize({ width: PHONE.width, height: height + 8 });
    await foot().waitFor();
    await settled(sheet());
    const pane = () => sheet().locator("[data-pane-body]").evaluate((el) => ({ shown: (el as unknown as { clientHeight: number }).clientHeight, all: (el as unknown as { scrollHeight: number }).scrollHeight }));
    const { shown, all } = await pane();
    assert.ok(all > shown + 200, `the order has to scroll: ${all} px in ${shown}`);
    const places = async () => ({ next: await button("Next turn").boundingBox(), previous: await button("Previous turn").boundingBox() });
    const at = await places();
    const notice = await wire.cut();
    try {
      assert.ok((await pane()).shown < shown, "the notice takes nothing from the page");
      assert.deepEqual(await places(), at, "the buttons moved as the notice came");
      await shots.take(dm, "turnfoot-5h-reconnecting-short");
    } finally {
      wire.mend();
    }
    await notice.waitFor({ state: "detached", timeout: 30_000 });
    await sleep(400);
    assert.deepEqual(await places(), at, "the buttons moved as the notice went");
  });

  test("turnfoot-5e. Type several values breaks a group's name in no word at 360 px and 130%, where Split beside it left it too little (LPL-B4)", async () => {
    await noFight();
    const twins = [uuidv7(), uuidv7()];
    for (const [i, id] of twins.entries()) await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Hobgoblin Warlord", x: 4 + i, y: 9, disposition: "hostile", actor: { inline: actor(20) } } } as never);
    try {
      await ops.send({ t: "encounter.start", entries: twins.map((tokenId) => ({ id: uuidv7(), tokenId, value: 9 })) } as never);
      await openAt({ width: 360, height: 844, scale: 1.3 });
      await (await trackerFold(sheet(), "Initiative values")).getByRole("button", { name: "Type several values", exact: true }).tap();
      const name = sheet().locator("form").getByText(/^Hobgoblin Warlord/).first();
      await name.waitFor();
      await button("Give each Hobgoblin Warlord its own roll").waitFor();
      assert.deepEqual(await brokenWords(name), []);
      await name.scrollIntoViewIfNeeded();
      await shots.take(dm, "turnfoot-5e-values");
    } finally {
      await noFight();
      for (const tokenId of twins) await ops.send({ t: "token.delete", tokenId });
    }
  });

  /** Four creatures in the DM's side panel, the first one's turn, at 1440 x 900 and at 1280 x 720 at 130%. The second and the third are tied. No earlier step used their names, or the table would put a number after them. */
  async function atDesk(names: readonly [string, string, string, string], step: (at: { page: Page; panel: Locator; label: string; width: number; turn(i: number): Promise<unknown> }) => Promise<void>): Promise<void> {
    await noFight();
    const tokens = names.map(() => uuidv7());
    const rows = names.map(() => uuidv7());
    for (const [i, name] of names.entries()) await ops.send({ t: "token.create", token: { id: tokens[i], sceneId: run.sceneId, size: "medium", visibility: "all", kind: "npc", name, x: 4 + 2 * i, y: 9, disposition: "ally", actor: { inline: actor(20) } } } as never);
    // "Turn not shown" takes a line of its own beside a handle and none in an untied row, so here every row is shown.
    const { playersSeeOrder } = socket.state!.meta.settings;
    await ops.send({ t: "room.update", settings: { playersSeeOrder: "all" } });
    const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await context.storageState() });
    try {
      const page = await desk.newPage();
      watch.attach(page);
      await ops.send({ t: "encounter.start", entries: rows.map((id, i) => ({ id, tokenId: tokens[i], value: [20, 14, 14, 9][i] })) } as never);
      const turn = (i: number) => waitFor(`${names[i]}'s turn`, () => (socket.state?.encounter?.activeEntryId === rows[i] ? true : null));
      await ops.send({ t: "encounter.next" });
      await turn(0);
      await page.goto(`${server.origin}/r/${run.roomId}`);
      for (const { width, height, scale } of [{ width: 1440, height: 900, scale: 1 }, { width: 1280, height: 720, scale: 1.3 }]) {
        await page.setViewportSize({ width, height });
        await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
        await openPage(page, `${server.origin}/r/${run.roomId}`);
        await page.getByRole("status", { name: "Connected" }).first().waitFor();
        await openSideTab(page, "Initiative");
        const panel = page.getByRole("tabpanel", { name: sideTabName("Initiative") });
        await panel.locator("[data-entry-row]").nth(3).waitFor();
        await step({ page, panel, label: `${width} x ${height} at ${scale * 100}%`, width, turn });
      }
    } finally {
      await desk.close();
      await noFight();
      await ops.send({ t: "room.update", settings: { playersSeeOrder } });
      for (const tokenId of tokens) await ops.send({ t: "token.delete", tokenId });
    }
  }

  test("turnfoot-5f. at 1440 x 900, and at 1280 x 720 at 130%, a tied row is as high as another one, with its name on one line (LPL-A1)", async () => {
    const names = ["Nettle", "Goblin Warlock 1", "Goblin Warlock 2", "Bramblewood"] as const;
    await atDesk(names, async ({ page, panel, label, width }) => {
      const row = (i: number) => panel.locator("[data-entry-row]").nth(i);
      const high = async (i: number) => (await settled(row(i))).height;
      const other = await high(3);
      await shots.take(page, `turnfoot-5f-rows-${width}`);
      for (const i of [1, 2]) {
        await row(i).locator("[data-drag-slot]").waitFor();
        assert.ok(Math.abs((await high(i)) - other) < 1, `${label}: ${names[i]} is ${await high(i)} px high and ${names[3]} ${other}`);
        assert.deepEqual(await brokenWords(row(i).locator("[data-row-name]")), [], label);
      }
    });
  });

  test("turnfoot-5g. at the same two sizes the round's header shows whose turn it is whole (LPL-A2)", async () => {
    const names = ["Thistle Underbough", "Goblin Warlock 3", "Goblin Warlock 4", "Bracken"] as const;
    await atDesk(names, async ({ page, panel, label, width, turn }) => {
      const whose = panel.locator("[data-whose-turn]");
      for (const i of [0, 1] as const) {
        await whose.getByText(`${names[i]}'s turn`, { exact: true }).waitFor();
        await shots.take(page, `turnfoot-5g-${width}-${names[i].split(" ")[0]!.toLowerCase()}`);
        assert.equal(await whose.locator("[aria-hidden]").count(), 0, `${label}: ${names[i]} is cut: ${await whose.innerText()}`);
        assert.ok(await whose.evaluate((el) => (el as unknown as { scrollWidth: number }).scrollWidth <= (el as unknown as { clientWidth: number }).clientWidth), `${label}: ${names[i]}'s turn runs out of its line`);
        await ops.send({ t: i === 0 ? "encounter.next" : "encounter.prev" });
        await turn(1 - i);
      }
    });
  });

  test("turnfoot-6. the page logged no error", () => {
    assert.deepEqual(watch.errors, []);
  });
});
