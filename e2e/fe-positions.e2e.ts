import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { placedOnHex } from "#shared/rules/footprint.ts";
import type { HexGrid } from "#shared/rules/hex.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { ConsoleWatch, OpSocket, Shots, SocketWatch, openSideTab, sleep, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";

/**
 * Where things are, in words (the fresh-eyes positions lane), on the real
 * server serving the production build. Dana the DM and Pat, a player, are
 * both at a desk. The scene is 24 by 16 squares. Thorn is Pat's at C4, a
 * goblin stands at D5 and an unseen assassin at B2 with its visibility on
 * the DM alone. Labels carry the prefix FP.
 * - fp-1: Pat presses the search key and the Outliner opens with its search
 *   focused. Its one group is Creatures and objects, "Thorn" reads
 *   "Character, C4" and the goblin "Monster, D5", the assassin is not there,
 *   and the tree is named for a player and carries the map's frame sentence.
 * - fp-2: the DM's tree on 60 more rats. Tab is one stop, a press selects
 *   Thorn, and ArrowUp moves focus, never the token. Down past the window
 *   scrolls to a line out of it that is still drawn, with its place and level.
 *   Left goes to the group, Right opens and goes in, Enter folds and opens.
 * - fp-3: a hex scene, 30 by 20 on hex rows: the frame sentence says 30
 *   columns and 22 rows of hexes, and a creature on hex D5 reads "Monster, D5".
 * - fp-4: the tree at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%
 *   within 1 px.
 * - fp-5: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus forty, one file after another.
 * The other environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 40;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-positions-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const BOUNDS = { w: 24, h: 16 };
const HEX_BOUNDS = { w: 30, h: 20 };
const ROWS: HexGrid = { shape: "hex", orient: "rows" };

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let dm: Page;
let pat: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const consoleWatch = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");

const run = {
  roomId: "",
  roomName: `E2E fe positions ${new Date().toISOString().slice(0, 19)}`,
  scene: "",
  patId: "",
  thorn: uuidv7(),
  tThorn: uuidv7(),
  tGoblin: uuidv7(),
  tAssassin: uuidv7(),
  tHexGoblin: uuidv7(),
};

function actor(hp: number) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 2, passivePerception: 13, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

const panelOf = (page: Page) => page.getByRole("tabpanel", { name: "Outliner" }).or(page.locator('section[aria-label="Outliner"]')).first();
const tree = (page: Page) => panelOf(page).getByRole("tree");
const items = (page: Page) => tree(page).getByRole("treeitem");
const focused = (page: Page): Promise<Locator | null> => page.evaluate(() => (globalThis as unknown as { document: { activeElement: { getAttribute(n: string): string | null } | null } }).document.activeElement?.getAttribute("data-tree-key") ?? null).then((key) => (key === null ? null : tree(page).locator(`[data-tree-key="${key}"]`)));

async function focusedKey(page: Page): Promise<string | null> {
  return page.evaluate(() => (globalThis as unknown as { document: { activeElement: { getAttribute(n: string): string | null } | null } }).document.activeElement?.getAttribute("data-tree-key") ?? null);
}

async function pressInTree(page: Page, key: string, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) await page.keyboard.press(key);
}

describe("Where things are, in words", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: DESK });
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    consoleWatch.attach(dm);
    patConsole.attach(pat);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error("errors", consoleWatch.errors, patConsole.errors);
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

  test("fp-1. a player's search key opens the Outliner on the creatures they see, each with kind and cell", async () => {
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
    run.scene = dmSocket.state!.meta.playerSceneId!;

    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    run.patId = ((await done.json()) as { member: { id: string } }).member.id;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "scene.update", sceneId: run.scene, patch: { name: "Cave", bounds: BOUNDS } });
    await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: actor(24) } });
    const at = { size: "medium", disposition: "ally" } as const;
    await ops.send({ t: "token.create", token: { id: run.tThorn, sceneId: run.scene, kind: "pc", name: "Thorn", ownerIds: [run.patId], actor: { ref: run.thorn }, x: 2, y: 3, visibility: "all", ...at } });
    await ops.send({ t: "token.create", token: { id: run.tGoblin, sceneId: run.scene, kind: "monster", name: "Goblin", ownerIds: [], x: 3, y: 4, size: "medium", visibility: "all", disposition: "hostile", actor: { inline: actor(10) } } });
    await ops.send({ t: "token.create", token: { id: run.tAssassin, sceneId: run.scene, kind: "monster", name: "Assassin", ownerIds: [], x: 1, y: 1, size: "medium", visibility: "dm", disposition: "hostile", actor: { inline: actor(10) } } });

    await pat.goto(`${server.origin}/r/${run.roomId}`);
    await pat.getByRole("status", { name: "Connected" }).first().waitFor();
    await waitFor("Thorn and the goblin on Pat's map", () => (patSocket.state?.tokens[run.tThorn] && patSocket.state.tokens[run.tGoblin] ? true : null));
    await pat.locator(".konvajs-content").first().waitFor();
    await sleep(500);

    await pat.keyboard.press("/");
    await panelOf(pat).waitFor();
    await waitFor("focus in the search", async () => (await pat.getByLabel("Search the scene").evaluate((el) => el === (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement)) || null);
    assert.equal(await tree(pat).getAttribute("aria-label"), "Creatures and objects on the scene");
    const described = await tree(pat).getAttribute("aria-describedby");
    assert.ok(described, "the tree is described");
    assert.equal(
      await pat.locator(`[id="${described}"]`).textContent(),
      "24 by 16 squares, columns A to X from left to right and rows 1 to 16 from top to bottom.",
    );
    const lines = await items(pat).evaluateAll((els) => els.map((e) => (e.textContent ?? "").replace(/\s+/g, " ").trim()));
    assert.deepEqual(lines, ["Creatures and objects2", "GoblinMonster, D5", "ThornCharacter, C4"], "one group, no assassin, no marks");
    assert.equal(await panelOf(pat).getByRole("group", { name: "Show one group" }).count(), 0, "no group chips for a player");
    await shots.take(pat, "fp-1-player-outliner");
  });

  test("fp-2. the DM's tree: one Tab stop, arrows move focus and never the token, a line far down stays drawn with its place", async () => {
    for (let i = 1; i <= 60; i++) {
      await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: run.scene, kind: "monster", name: `Rat ${String(i).padStart(2, "0")}`, ownerIds: [], x: i % 24, y: 8 + (i % 7), size: "medium", visibility: "all", disposition: "hostile", actor: { inline: actor(1) } } });
    }
    await waitFor("sixty more tokens in the DM's copy", () => (Object.keys(dmSocket.state?.tokens ?? {}).length >= 63 ? true : null));
    await openSideTab(dm, "Outliner");
    await tree(dm).waitFor();
    const stops = await items(dm).evaluateAll((els) => els.filter((e) => e.getAttribute("tabindex") === "0").length);
    assert.equal(stops, 1, "one Tab stop in the tree");
    assert.equal(await tree(dm).getAttribute("aria-label"), "Everything on the scene");

    // Pick Thorn: the click selects it, shows its window and leaves focus on the row.
    await dm.getByLabel("Search the scene").fill("Thorn");
    const thorn = items(dm).filter({ hasText: "Character, C4" });
    await thorn.click();
    await dm.getByRole("dialog", { name: "Thorn actions" }).waitFor();
    await dm.getByLabel("Search the scene").fill("");
    await waitFor("the whole list", async () => ((await items(dm).count()) > 10 ? true : null));
    const before = { x: dmSocket.state!.tokens[run.tThorn]!.x, y: dmSocket.state!.tokens[run.tThorn]!.y };
    await dm.locator('[data-tree-key="h:tokens"]').focus();
    await pressInTree(dm, "ArrowDown");
    assert.equal(await focusedKey(dm), "r:token:" + (await firstRowId(dm)), "Down goes to the first line");
    await pressInTree(dm, "ArrowUp");
    assert.equal(await focusedKey(dm), "h:tokens", "Up goes back to the group");
    await pressInTree(dm, "ArrowRight");
    assert.equal((await focusedKey(dm))?.startsWith("r:token:"), true, "Right on an open group goes into it");
    await pressInTree(dm, "ArrowLeft");
    assert.equal(await focusedKey(dm), "h:tokens", "Left goes to the group");
    await sleep(600);
    assert.deepEqual({ x: dmSocket.state!.tokens[run.tThorn]!.x, y: dmSocket.state!.tokens[run.tThorn]!.y }, before, "no arrow moved the token");
    await dm.getByRole("dialog", { name: "Thorn actions" }).waitFor();

    // Down past the window: 31 presses from the group land on the 31st line, Rat 29 after the assassin and the goblin, drawn and in view.
    await pressInTree(dm, "ArrowDown", 31);
    const key = await focusedKey(dm);
    assert.ok(key?.startsWith("r:token:"));
    const line = tree(dm).locator(`[data-tree-key="${key}"]`);
    assert.equal(await line.getAttribute("aria-posinset"), "31");
    assert.equal(await line.getAttribute("aria-level"), "2");
    assert.equal(await line.getAttribute("aria-setsize"), "63", "the group's rows: 60 rats, Thorn, the goblin and the hidden assassin");
    assert.match((await line.textContent()) ?? "", /^Rat 29/);
    const box = await line.boundingBox();
    assert.ok(box && Math.abs(box.height - 56) < 1, `a line is one 56 px slot, was ${box?.height}`);
    assert.ok(box.y >= 0 && box.y + box.height <= DESK.height, `the focused line is scrolled into view, was at ${box.y}`);
    const drawn = await items(dm).count();
    assert.ok(drawn < 63 + 1, `the list is windowed, ${drawn} lines drawn`);
    await shots.take(dm, "fp-2-tree-far-down");

    // End and Home, then a fold and an open from the keys.
    await pressInTree(dm, "End");
    assert.equal(await (await focused(dm))!.getAttribute("aria-posinset"), "63");
    await pressInTree(dm, "Home");
    assert.equal(await focusedKey(dm), "h:tokens");
    await pressInTree(dm, "ArrowLeft");
    assert.equal(await dm.locator('[data-tree-key="h:tokens"]').getAttribute("aria-expanded"), "false", "Left folds an open group");
    await pressInTree(dm, "ArrowRight");
    assert.equal(await dm.locator('[data-tree-key="h:tokens"]').getAttribute("aria-expanded"), "true", "Right opens it");
    await pressInTree(dm, "Enter");
    assert.equal(await dm.locator('[data-tree-key="h:tokens"]').getAttribute("aria-expanded"), "false", "Enter folds it");
    await pressInTree(dm, "Space");
    assert.equal(await dm.locator('[data-tree-key="h:tokens"]').getAttribute("aria-expanded"), "true", "Space opens it");
    assert.equal(await focusedKey(dm), "h:tokens", "focus stays on the group");
  });

  test("fp-3. a hex scene's frame sentence counts its columns and rows, and a creature reads its hex", async () => {
    // The same scene turned to hex rows, with a creature on hex D5 (column 3, row 4).
    await ops.send({ t: "scene.update", sceneId: run.scene, patch: { bounds: HEX_BOUNDS, gridShape: "hexRows" } });
    const spot = placedOnHex(ROWS, { size: "medium", x: 0, y: 0 }, { col: 3, row: 4 });
    await ops.send({ t: "token.create", token: { id: run.tHexGoblin, sceneId: run.scene, kind: "monster", name: "Hex Goblin", size: "medium", ...spot, disposition: "hostile", visibility: "all", ownerIds: [], actor: { inline: actor(10) } } });
    await waitFor("the hex goblin in the DM's copy", () => (dmSocket.state?.tokens[run.tHexGoblin] && dmSocket.state.scenes[run.scene]?.gridShape === "hexRows" ? true : null));
    await dm.getByLabel("Search the scene").fill("Hex Goblin");
    await waitFor("the goblin's line", async () => ((await items(dm).filter({ hasText: "Hex Goblin" }).count()) === 1 ? true : null));
    const described = await tree(dm).getAttribute("aria-describedby");
    assert.equal(await dm.locator(`[id="${described}"]`).textContent(), "30 columns and 22 rows of hexes, columns A to AD from left to right and rows 1 to 22 from top to bottom.");
    assert.match((await items(dm).filter({ hasText: "Hex Goblin" }).textContent()) ?? "", /Monster, D5$/);
    await shots.take(dm, "fp-3-hex-outliner");
  });

  test("fp-4. the tree at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130% within 1 px", async () => {
    const lines: string[] = [];
    const setScale = (page: Page, s: number) => page.evaluate((v) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(v)), s);
    try {
      for (const [page, who] of [[dm, "dm"], [pat, "player"]] as const) {
        for (const size of [DESK, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
          for (const scale of [1, 1.3]) {
            const at = `${who} ${size.width}x${size.height}${scale === 1 ? "" : "-130"}`;
            await page.setViewportSize(size);
            await setScale(page, scale);
            await page.reload();
            await page.getByRole("status", { name: "Connected" }).first().waitFor();
            await sleep(800);
            const panel = await openOutlinerAnywhere(page);
            await tree(page).waitFor();
            lines.push(...alignmentLines(await measureAlignment(panel), `${at} outliner`));
            await shots.take(page, `fp-4-outliner-${at}`);
          }
        }
      }
    } finally {
      for (const page of [dm, pat]) {
        await setScale(page, 1);
        await page.setViewportSize(DESK);
        await page.reload();
        await page.getByRole("status", { name: "Connected" }).first().waitFor();
      }
    }
    assert.deepEqual(lines, [], "the tree out of line");
  });

  test("fp-5. no page logged an error", () => {
    assert.deepEqual(consoleWatch.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});

/** The first row of the first group, as its tree key's id. */
async function firstRowId(page: Page): Promise<string> {
  const key = await items(page).nth(1).getAttribute("data-tree-key");
  return (key ?? "").replace(/^r:token:/, "");
}

/** Opens the Outliner in the side panel at a desk, or from the Panels sheet on a phone. */
async function openOutlinerAnywhere(page: Page): Promise<Locator> {
  if ((await page.getByRole("tablist", { name: "Panels" }).count()) > 0) await openSideTab(page, "Outliner");
  else {
    await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: "Outliner", exact: true }).click();
  }
  const panel = panelOf(page);
  await panel.waitFor();
  return panel;
}
