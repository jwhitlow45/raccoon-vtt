import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import sharp from "sharp";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { ConsoleWatch, openSceneGroup, pickTool, reopenRoom, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";

/**
 * Line up grid's Done (steps `fe10grid-`), on the real server serving the
 * production build. The DM uploads a map with a drawn grid on a phone: the
 * grid is found, the line says it is lined up, and Done stands where Apply
 * would, since nothing waits. A disabled Apply there reads as
 * work still to do. A change brings Apply back, an Enter held past Apply
 * stays in the tool, Done leaves it with focus on the map, and Leave room
 * asks about a change not applied.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus five, one file after
 * another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 5;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-grid-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PHONE = { width: 390, height: 844 };
const SIZES = [
  { width: 1440, height: 900, scales: [1, 1.3, 2] },
  { width: 390, height: 844, scales: [1, 1.3] },
  { width: 320, height: 568, scales: [1, 1.3] },
];
const HINT = "Leaves Line up grid. The grid stays as it is.";

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");

const run = { roomId: "", roomName: `E2E fe grid ${new Date().toISOString().slice(0, 19)}`, sceneId: "" };

/** 12 by 9 squares of 70 px with drawn lines, from the image's corner. */
const MAP = { cols: 12, rows: 9, cellPx: 70 };

async function makeMap(file: string): Promise<void> {
  const width = MAP.cols * MAP.cellPx;
  const height = MAP.rows * MAP.cellPx;
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const line = x % MAP.cellPx < 3 || y % MAP.cellPx < 3;
      const shade = (Math.floor(x / MAP.cellPx) + Math.floor(y / MAP.cellPx)) % 2 === 0 ? 120 : 105;
      pixels.fill(line ? 20 : shade, (y * width + x) * 3, (y * width + x) * 3 + 3);
    }
  }
  await sharp(pixels, { raw: { width, height, channels: 3 } }).png().toFile(file);
}

const bar = (): Locator => dm.getByRole("toolbar", { name: "Line up grid options" });
const button = (name: string): Locator => bar().getByRole("button", { name, exact: true });
const line = (words: string): Locator => bar().locator("[data-options-line]").filter({ hasText: words }).first();
const cellPx = (): number | undefined => dmSocket.state?.scenes[run.sceneId]?.map?.cellPx;

/** The focused element's name: its label, else its words that are drawn. */
function focused(): Promise<string> {
  return dm.evaluate(() => {
    const el = (globalThis as unknown as { document: { activeElement: { getAttribute(n: string): string | null; innerText: string } } }).document.activeElement;
    return (el.getAttribute("aria-label") ?? el.innerText).trim();
  });
}

/** The words that describe a control. */
function description(control: Locator): Promise<string> {
  return control.evaluate((el) => {
    const doc = (globalThis as unknown as { document: { getElementById(id: string): { textContent: string } | null } }).document;
    const id = (el as unknown as { getAttribute(n: string): string | null }).getAttribute("aria-describedby") ?? "";
    return doc.getElementById(id)?.textContent ?? "";
  });
}

/** Grows the box's squares by a pixel three times, so the grid has a change waiting. */
async function grow(): Promise<void> {
  await bar().getByRole("button", { name: /^Nudge/ }).first().click();
  for (let i = 0; i < 3; i++) await dm.getByRole("button", { name: "Make the squares larger" }).click();
  await dm.keyboard.press("Escape");
}

async function openAt(size: { width: number; height: number }, scale: number): Promise<void> {
  await dm.setViewportSize({ width: size.width, height: size.height });
  await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await reopenRoom(dm);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  await dm.locator(".konvajs-content").first().waitFor();
}

describe("Line up grid's Done", { timeout: 240_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(dmContext, dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      console.error(`[${dmConsole.label}] errors`, dmConsole.errors, "warnings", dmConsole.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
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

  test("fe10grid-1. an uploaded map's found grid says it is lined up, with Done where Apply would be", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    await dm.getByRole("button", { name: "Create room" }).tap();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    run.roomId = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link)![1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).tap();
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();

    const file = path.join(work, "keep.png");
    await makeMap(file);
    await dm.getByRole("button", { name: "Panels", exact: true }).tap();
    await dm.getByRole("button", { name: "Scenes", exact: true }).tap();
    await openSceneGroup(dm.locator('dialog[data-rvtt-sheet][aria-label="Scenes"]'), "New scene");
    await dm.getByRole("radio", { name: "Map image", exact: true }).tap();
    await dm.locator('input[type="file"][accept="image/*"]').first().setInputFiles(file);
    await dm.getByRole("button", { name: "Upload and create" }).tap();
    const created = await waitFor("the map scene", () => Object.values(dmSocket.state?.scenes ?? {}).find((s) => s?.map !== undefined), 30_000);
    run.sceneId = created.id;

    await line("Found a grid of 70 px squares. Lined up.").waitFor({ timeout: 30_000 });
    await button("Done").waitFor();
    assert.equal(await button("Apply").count(), 0);
    assert.equal(await button("Done").isDisabled(), false);
    assert.equal(await description(button("Done")), HINT);
    await shots.take(dm, "fe10grid-found-done");
  });

  test("fe10grid-2. a change brings Apply at Done's width, and an Enter held past Apply stays in the tool", async () => {
    const doneWidth = (await button("Done").boundingBox())!.width;
    await grow();
    const apply = button("Apply");
    await apply.waitFor();
    assert.equal(await button("Done").count(), 0);
    assert.ok(Math.abs((await apply.boundingBox())!.width - doneWidth) <= 0.5, "Done is Apply's width");
    assert.equal(await description(apply), "");

    await apply.focus();
    await dm.keyboard.down("Enter");
    await line("Grid saved at 71 px per square.").waitFor();
    await button("Done").waitFor();
    await waitFor("the grid on the server", () => cellPx() === 71 || null);
    // A second down with no up between is the key repeating.
    await dm.keyboard.down("Enter");
    await dm.keyboard.down("Enter");
    await dm.keyboard.up("Enter");
    assert.equal(await bar().count(), 1, "a held Enter left the tool");
    assert.equal(await focused(), "Done");

    // A double click on Apply, whose second click lands where Done has come up.
    await grow();
    await button("Apply").dblclick();
    await line("Grid saved at").waitFor();
    await button("Done").waitFor();
    assert.equal(await bar().count(), 1, "a double click on Apply left the tool");
    await button("Done").focus();
    assert.equal(await focused(), "Done");
    await shots.take(dm, "fe10grid-saved-done");
  });

  test("fe10grid-3. Done leaves Line up grid with focus on the map, and the grid stays", async () => {
    // Apply has just turned into Done, which takes no press for a moment.
    await pressSettled();
    const saved = cellPx();
    await dm.keyboard.press("Enter");
    await bar().waitFor({ state: "detached" });
    assert.equal(await focused(), "Map");
    assert.equal(cellPx(), saved);

    await pickTool(dm, "Line up grid");
    await button("Done").tap();
    await bar().waitFor({ state: "detached" });
    assert.equal(await focused(), "Map");
    assert.equal(cellPx(), saved);
  });

  test("fe10grid-3a. Leave room asks about a grid not applied, and Stay brings back the box as it was", async () => {
    await pickTool(dm, "Line up grid");
    await button("Done").waitFor();
    const saved = cellPx();
    await grow();
    await button("Apply").waitFor();
    const menu = dm.locator('dialog[data-rvtt-sheet][aria-label="Menu"]');
    await dm.getByRole("button", { name: "Panels", exact: true }).tap();
    await dm.getByRole("button", { name: "Menu", exact: true }).tap();
    const inRoom = new URL(dm.url()).pathname;
    await menu.getByRole("button", { name: /^Leave room/ }).tap();
    const asks = menu.getByRole("group", { name: "Leave the room" });
    await asks.getByText("You still have to finish lining up the grid. Leave anyway? You lose what you typed or picked.", { exact: true }).waitFor();
    await pressSettled();
    await shots.take(dm, "fe10grid-leave-room-asks");
    await asks.getByRole("button", { name: "Stay", exact: true }).tap();
    await asks.waitFor({ state: "detached" });
    assert.equal(new URL(dm.url()).pathname, inRoom);
    await menu.getByRole("button", { name: "Close Menu", exact: true }).tap();
    await menu.waitFor({ state: "detached" });
    await button("Apply").tap();
    await line("Grid saved at").waitFor();
    await waitFor("the box as it was, on the server", () => cellPx() === saved! + 1 || null);
    await pressSettled();
    await button("Done").tap();
    await bar().waitFor({ state: "detached" });
  });

  test("fe10grid-4. the options with Done sit within 1 px at each size", async () => {
    const off: string[] = [];
    // Making a scene moves nobody, and a DM's page loads on the players' scene, so without the move each load below would open the Battle mat, which has no map.
    await dm.getByRole("button", { name: "Move players here", exact: true }).tap();
    await waitFor("the players on the map scene", () => dmSocket.state?.meta.playerSceneId === run.sceneId || null);
    for (const size of SIZES) {
      for (const scale of size.scales) {
        const at = `${size.width}x${size.height} at ${scale * 100}%`;
        await openAt(size, scale);
        await pickTool(dm, "Line up grid");
        await button("Done").waitFor();
        off.push(...alignmentLines(await measureAlignment(bar()), `Line up grid with Done at ${at}`));
        await shots.take(dm, `fe10grid-done-${size.width}-${scale * 100}`);
        await pickTool(dm, "Select");
      }
    }
    assert.deepEqual(off, [], "out of line by more than 1 px");
    assert.deepEqual(dmConsole.errors, []);
  });
});
