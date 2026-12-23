import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { assertCanvasAt, ConsoleWatch, dragCells, OpSocket, pagePoint, Shots, SocketWatch, sleep, startServer, tapCell, waitFor, type Server } from "./harness.ts";

/**
 * The short notes after a move (fresh-eyes movehelp, FE-51), on the real
 * server serving the production build. Dana the DM and Pat, who plays
 * Thistle, each at a desk. The east of the cave is under fog and holds a
 * Goblin Warrior the players have not met. A second creature, Zorvath,
 * is hidden in the open. Each page's notes are read as its voice says them.
 * - fm-1: Pat drops Thistle on the Wolf: one note, in the move's own message. The DM puts Thistle back, and a second drop says it again.
 * - fm-2: Pat's arrow keys through two allies to a clear square say nothing.
 * - fm-3: Pat drops Thistle on Zorvath's square: no label and no note, and Pat's page never hears of Zorvath.
 * - fm-4: Dana's arrow key puts the Boss on the fogged goblin: the move and then the note in one message, with the number Dana's board shows. With Say token moves off, the note alone.
 * - fm-5: Dana's drag onto it says so on its label, and gives no note.
 * - fm-6: Pat moves off Thistle's turn twice in one fight and once in the next: the first and the third say so.
 * A walk the server stops short, refusals and late answers are moveHelp.test.ts's and moveHelp.random.test.ts's.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 99;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-movehelp-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
/** The settle and the note's own wait (moveHelp.ts NOTE_WAIT_MS), with room for a slow machine. */
const PAST_NOTE_MS = 1_800;

let server: Server;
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

type Cell = { x: number; y: number };

const run = {
  roomId: "",
  roomName: `E2E fe movehelp ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  bounds: { w: 24, h: 16 },
  password: "",
  patId: "",
  thistleChar: uuidv7(),
  thistle: uuidv7(),
  wolf: uuidv7(),
  ash: uuidv7(),
  birch: uuidv7(),
  boss: uuidv7(),
  hidden: uuidv7(),
  warriors: [uuidv7(), uuidv7(), uuidv7()],
};

/** Fog covers every column from this one on. */
const FOG_FROM = 14;
const WOLF: Cell = { x: 9, y: 6 };
const HIDDEN: Cell = { x: 6, y: 11 };
const FOGGED: Cell = { x: 15, y: 8 };

const WOLF_NOTE = "Thistle is in Wolf's space. A move can't end there unless the DM allows it.";
const OFF_TURN = "It isn't Thistle's turn. Moves aren't locked to turns, so the DM decides if this one stands.";
const BOSS_NOTE = "Goblin Boss is in Goblin Warrior (3)'s space.";

function actor(hp: number) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

/** Starts recording what the page's polite voice says from now on, as a screen reader hears each change. */
async function listen(page: Page): Promise<void> {
  await page.evaluate(`(() => {
    globalThis.__heardStop?.();
    const heard = [];
    globalThis.__heard = heard;
    const last = new Map();
    const look = () => {
      for (const el of document.querySelectorAll("[data-rvtt-voice]")) {
        const text = (el.textContent ?? "").trim();
        if (text === (last.get(el) ?? "")) continue;
        last.set(el, text);
        if (text !== "") heard.push(text);
      }
    };
    // What a region already holds was said before this.
    look();
    heard.length = 0;
    const observer = new MutationObserver(look);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    globalThis.__heardStop = () => observer.disconnect();
  })()`);
}

function heard(page: Page): Promise<string[]> {
  return page.evaluate(() => (globalThis as unknown as { __heard?: string[] }).__heard ?? []);
}

/** The messages with a move's note in them since the page last began to listen, once any still waiting would have come. */
async function notes(page: Page): Promise<string[]> {
  await sleep(PAST_NOTE_MS);
  return (await heard(page)).filter((text) => /'s space\.|isn't .+'s turn/.test(text));
}

/** The texts on the map's canvas, a drag's label among them. */
function boardTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Node = { text(): string; isVisible(): boolean };
    const konva = (globalThis as unknown as { Konva: { stages: { find(selector: string): Node[] }[] } }).Konva;
    return konva.stages[0]!.find("Text").filter((t) => t.isVisible()).map((t) => t.text());
  });
}

const saysSpace = async (page: Page) => (await boardTexts(page)).join("\n").match(/Ends in .+'s space/)?.[0] ?? null;

async function at(socket: SocketWatch, id: string, cell: Cell): Promise<void> {
  await waitFor(`the token at ${cell.x},${cell.y} on ${socket.label}'s page`, () => {
    const token = socket.state?.tokens[id];
    return token?.x === cell.x && token.y === cell.y ? true : null;
  });
}

/** Puts a token down as the DM's socket does, so the move is no page's own. */
async function put(id: string, cell: Cell): Promise<void> {
  await ops.send({ t: "token.move", tokenId: id, ...cell } as never);
  for (const socket of [dmSocket, patSocket]) if (socket.state?.tokens[id]) await at(socket, id, cell);
}

/** Clears the selection, whose bar could lie over a cell a drag needs. */
async function deselect(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await waitFor("no creature's bar", async () => ((await page.getByRole("dialog", { name: / actions$/ }).count()) === 0 ? true : null));
}

/** Drags from one cell to another and returns what the label says of the space before letting go. */
async function dragReading(page: Page, from: Cell, to: Cell): Promise<string | null> {
  const a = await pagePoint(page, run.bounds, { x: from.x + 0.5, y: from.y + 0.5 });
  const b = await pagePoint(page, run.bounds, { x: to.x + 0.5, y: to.y + 0.5 });
  await assertCanvasAt(page, a);
  await assertCanvasAt(page, b);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x + (b.x - a.x) * 0.1, a.y + (b.y - a.y) * 0.1, { steps: 3 });
  await page.mouse.move(b.x, b.y, { steps: 12 });
  // The label must be up, or an absent line would show nothing.
  await waitFor("the drag's label", async () => ((await boardTexts(page)).some((t) => /\d+ ft/.test(t)) ? true : null));
  await sleep(400);
  const says = await saysSpace(page);
  await page.mouse.up();
  return says;
}

/** The page with its Say token moves switch (client/features/device/settings.ts) set so, loaded afresh. */
async function sayMoves(page: Page, on: boolean): Promise<void> {
  await page.evaluate((value) => localStorage.setItem("rvtt.sayMoves", value), on ? "on" : "off");
  await page.reload();
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

async function startFight(): Promise<void> {
  await ops.send({
    t: "encounter.start",
    entries: [
      { id: uuidv7(), tokenId: run.wolf, value: 18 },
      { id: uuidv7(), tokenId: run.thistle, value: 6 },
    ],
  } as never);
  await ops.send({ t: "encounter.next" } as never);
  await waitFor("the Wolf's turn on Pat's page", () => {
    const e = patSocket.state?.encounter;
    return e?.entries.find((x) => x.id === e.activeEntryId)?.tokenId === run.wolf ? true : null;
  });
}

async function enter(): Promise<void> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  run.patId = ((await done.json()) as { member: { id: string } }).member.id;
}

async function join(): Promise<void> {
  await dm.goto(`${server.origin}/`);
  await dm.getByLabel("Room name").fill(run.roomName);
  await dm.getByLabel("Your name").fill("Dana the DM");
  run.password = await dm.getByLabel("Player password").inputValue();
  await dm.getByRole("button", { name: "Create room" }).click();
  await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
  const link = (await dm.locator("code").first().textContent()) ?? "";
  const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
  assert.ok(match, "the DM link has another shape");
  run.roomId = match[1]!.replace("-", "");
  await dm.getByLabel("I saved my DM link").check();
  await dm.getByRole("button", { name: "Continue to the room" }).click();
  await waitFor("the DM's snapshot", () => dmSocket.state);
  run.sceneId = dmSocket.state!.meta.playerSceneId!;
  await enter();

  const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
  ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Cave", bounds: run.bounds, fogEnabled: true, blockMovement: false } });
  await ops.send({ t: "fog.reset", sceneId: run.sceneId, to: "hidden" } as never);
  await ops.send({ t: "fog.live", sceneId: run.sceneId, ops: [{ id: uuidv7(), mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: FOG_FROM, h: run.bounds.h } }] } as never);
  await ops.send({ t: "character.create", character: { id: run.thistleChar, name: "Thistle", size: "medium", ownerIds: [run.patId], actor: actor(12) } } as never);
  const make = (id: string, name: string, cell: Cell, extra: Record<string, unknown> = {}) => ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name, size: "medium", ...cell, visibility: "all", disposition: "hostile", actor: { inline: actor(10) }, ...extra } } as never);
  await make(run.thistle, "Thistle", { x: 5, y: 6 }, { kind: "pc", disposition: "ally", actor: { ref: run.thistleChar } });
  await make(run.wolf, "Wolf", WOLF);
  await make(run.ash, "Ash", { x: 6, y: 8 }, { kind: "npc", disposition: "ally" });
  await make(run.birch, "Birch", { x: 7, y: 8 }, { kind: "npc", disposition: "ally" });
  await make(run.boss, "Goblin Boss", { x: 13, y: 8 });
  await make(run.hidden, "Zorvath", HIDDEN, { visibility: "dm" });
  for (const [i, cell] of [{ x: 11, y: 12 }, { x: 12, y: 12 }, FOGGED].entries()) await make(run.warriors[i]!, "Goblin Warrior", cell);

  await pat.goto(`${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("the Wolf on Pat's map", () => patSocket.state?.tokens[run.wolf]);
  await waitFor("the last goblin on Dana's map", () => dmSocket.state?.tokens[run.warriors[2]!]);
  await waitFor("two goblins numbered", () => (dmSocket.state?.tokens[run.warriors[1]!]?.number === 2 ? true : null));
  assert.equal(patSocket.state!.tokens[run.warriors[2]!], undefined, "the fogged goblin is on Pat's map, so fm-4 shows nothing");
  for (const page of [dm, pat]) await page.locator(".konvajs-content").first().waitFor();
}

describe("fe-movehelp: the notes after a move", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: DESK });
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    dmConsole.attach(dm);
    patConsole.attach(pat);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error("errors", dmConsole.errors, patConsole.errors);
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

  test("fm-1. Pat drops Thistle on the Wolf: the label says so, then one note", async () => {
    await join();
    await listen(pat);
    assert.equal(await dragReading(pat, { x: 5, y: 6 }, WOLF), "Ends in Wolf's space");
    await at(patSocket, run.thistle, WOLF);
    await waitFor("the note said", async () => ((await heard(pat)).some((text) => text.includes(WOLF_NOTE)) ? true : null));
    await pat.locator("[data-toast]").filter({ hasText: WOLF_NOTE }).waitFor();
    await shots.take(pat, "fm-1-note");
    assert.deepEqual(await notes(pat), [`Thistle moved to J7. ${WOLF_NOTE}`]);
    await put(run.thistle, { x: 5, y: 6 });
    // The DM's move is said first, so the drop's message holds the drop alone.
    await sleep(PAST_NOTE_MS);
    await deselect(pat);
    await listen(pat);
    await dragCells(pat, run.bounds, { x: 5, y: 6 }, WOLF);
    await at(patSocket, run.thistle, WOLF);
    assert.deepEqual(await notes(pat), [`Thistle moved to J7. ${WOLF_NOTE}`], "the DM put Thistle back, so it is news again");
  });

  test("fm-2. Pat's arrow keys through two allies to a clear square say nothing", async () => {
    await put(run.thistle, { x: 5, y: 8 });
    await deselect(pat);
    await tapCell(pat, run.bounds, { x: 5, y: 8 });
    await pat.getByRole("dialog", { name: "Thistle actions" }).waitFor();
    await listen(pat);
    for (let i = 0; i < 3; i++) {
      await pat.keyboard.press("ArrowRight");
      await sleep(120);
    }
    await at(patSocket, run.thistle, { x: 8, y: 8 });
    assert.deepEqual(await notes(pat), []);
  });

  test("fm-3. Pat drops Thistle on a hidden creature's square: no label, no note, and nothing of it reaches Pat", async () => {
    await deselect(pat);
    await listen(pat);
    assert.equal(await dragReading(pat, { x: 8, y: 8 }, HIDDEN), null);
    await at(patSocket, run.thistle, HIDDEN);
    assert.deepEqual(await notes(pat), []);
    assert.ok(!patSocket.everSaw("Zorvath"), "Pat's page was sent the hidden creature's name");
  });

  test("fm-4. Dana's arrow keys put the Boss on the fogged goblin: the move and the note in one message", async () => {
    const step = async () => {
      await tapCell(dm, run.bounds, { x: 13, y: 8 });
      await dm.getByRole("dialog", { name: "Goblin Boss actions" }).waitFor();
      await listen(dm);
      for (let i = 0; i < 2; i++) {
        await dm.keyboard.press("ArrowRight");
        await sleep(120);
      }
      await at(dmSocket, run.boss, FOGGED);
    };
    await listen(pat);
    await step();
    await dm.locator("[data-toast]").filter({ hasText: BOSS_NOTE }).waitFor();
    await shots.take(dm, "fm-4-dm-note");
    assert.deepEqual(await notes(dm), [`Goblin Boss moved to P9. ${BOSS_NOTE}`]);
    assert.deepEqual((await heard(dm)).filter((text) => text.includes("Goblin Boss moved")).length, 1, "the move was said apart from its note");
    assert.deepEqual(await notes(pat), [], "a DM's note reached Pat");

    await put(run.boss, { x: 13, y: 8 });
    await sayMoves(dm, false);
    await step();
    assert.deepEqual(await notes(dm), [BOSS_NOTE], "with Say token moves off");
    await sayMoves(dm, true);
  });

  test("fm-5. Dana's drag onto the fogged goblin says so on its label, and gives no note", async () => {
    await put(run.boss, { x: 13, y: 8 });
    await deselect(dm);
    await listen(dm);
    assert.equal(await dragReading(dm, { x: 13, y: 8 }, FOGGED), "Ends in Goblin Warrior (3)'s space");
    await at(dmSocket, run.boss, FOGGED);
    assert.deepEqual(await notes(dm), []);
  });

  test("fm-6. Pat moves off Thistle's turn: a note once a fight, and again in the next", async () => {
    await put(run.thistle, { x: 4, y: 8 });
    const step = async (from: Cell, to: Cell) => {
      await deselect(pat);
      await listen(pat);
      await dragCells(pat, run.bounds, from, to);
      await at(patSocket, run.thistle, to);
      return notes(pat);
    };
    await startFight();
    assert.deepEqual(await step({ x: 4, y: 8 }, { x: 4, y: 10 }), [`Thistle moved to E11. ${OFF_TURN}`]);
    assert.deepEqual(await step({ x: 4, y: 10 }, { x: 4, y: 12 }), []);
    await ops.endFight();
    await waitFor("no fight on Pat's page", () => (patSocket.state && !patSocket.state.encounter ? true : null));
    await startFight();
    assert.deepEqual(await step({ x: 4, y: 12 }, { x: 4, y: 10 }), [`Thistle moved to E11. ${OFF_TURN}`]);
    await ops.endFight();
  });
});
