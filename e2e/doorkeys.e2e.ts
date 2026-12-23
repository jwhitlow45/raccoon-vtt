import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { ConsoleWatch, OpSocket, openSideTab, pagePoint, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";

/**
 * Doors by keys, and Escape while something is placed (fresh-eyes batch 3):
 *
 * - A door's pop-up is a map pane: Escape and Back close it.
 * - An outliner door row opens the pop-up with focus in it. Enter on Open
 *   keeps the same button, now Close, the token that was selected is who
 *   opens the door, and closing gives focus back to the row. A held Enter or
 *   Space on the row opens the pop-up alone, and a click on the row leaves
 *   focus there, so no player ever sees the door open by accident. Enter on
 *   the row again moves focus into the pop-up, from a sheet over the whole
 *   screen too, and closing it gives focus back to the row picked last.
 * - A door that goes on another device gives its focus back too.
 * - Escape stops placing, after a sheet that is not over the whole screen.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 83. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 83;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-doorkeys-"));
const assetDir = path.join(work, "assets");

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let patContext: BrowserContext;
let pat: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const dmConsole = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");

const run = {
  roomId: "",
  password: "",
  roomName: `E2E door keys ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  bounds: { w: 30, h: 20 },
  thorn: uuidv7(),
};

/** The door on the line between squares (5, 5) and (6, 5), beside Thorn. */
const DOOR = "6,5,w";

/** The page-side shapes the steps read, as e2e code has no DOM types. */
type Doc = { activeElement: { textContent: string | null; getAttribute(n: string): string | null } | null; body: unknown };

/** What has focus, by its title or its words, or "body" when nothing has it. */
async function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const d = (globalThis as unknown as { document: Doc }).document;
    const a = d.activeElement;
    if (!a || a === d.body) return "body";
    return a.getAttribute("title") ?? a.getAttribute("aria-label") ?? a.textContent ?? "";
  });
}

/** Waits for what has focus to read `want`, since a close hands focus on a commit later. */
async function focusIs(page: Page, want: string, what: string): Promise<void> {
  let last = "";
  await waitFor(what, async () => {
    last = await focused(page);
    return last === want ? true : null;
  }, 5_000).catch(() => assert.fail(`${what}: focus is on ${last}`));
}

/** The door as one page has it. */
function doorState(socket = dmSocket): string | undefined {
  for (const chunk of Object.values(socket.state?.buildChunks ?? {})) {
    const f = chunk?.sceneId === run.sceneId ? chunk.edges[DOOR] : undefined;
    if (f?.kind === "door") return f.state;
  }
  return undefined;
}

const closedPill = () => dm.getByRole("group", { name: "Closed door" });
/** The door's own row. By its title, since the group's header reads "Doors 1". */
const ROW = '[role="treeitem"][title="Show Door on the map"]';
const doorRow = () => dm.getByRole("tabpanel", { name: "Outliner" }).locator(ROW);

/** A click 12 px to the right of the door's line, at any zoom: Thorn's token reaches the line, and takes a click there. */
async function clickDoor(page = dm): Promise<void> {
  const line = await pagePoint(page, run.bounds, { x: 6, y: 5.5 });
  const p = { x: line.x + 12, y: line.y };
  await page.mouse.click(p.x, p.y);
}

/** Runs `press` on the DM's page, and checks that the door never opened there or on Pat's, whose own pop-up over it says so. */
async function doorStaysClosed(what: string, press: () => Promise<void>): Promise<void> {
  const pill = pat.getByRole("group", { name: "Closed door" });
  if (!(await pill.isVisible())) await clickDoor(pat);
  await pill.waitFor();
  const from = { dm: dmSocket.sent.length, pat: patSocket.received.length };
  await press();
  // Long enough for a press to reach the server and come back.
  await dm.waitForTimeout(400);
  assert.deepEqual(dmSocket.sent.slice(from.dm).filter((f) => f.includes('"door.set"')), [], `${what} presses nothing in the pop-up`);
  assert.deepEqual(patSocket.received.slice(from.pat).filter((f) => f.includes('"state":"open"')), [], `${what}: no open door reaches Pat`);
  assert.deepEqual([doorState(), doorState(patSocket)], ["closed", "closed"], what);
  assert.ok(await pill.isVisible(), `${what}: Pat's page still says Closed door`);
}

/** Opens the door's pop-up from its outliner row, by keys. */
async function openFromRow(): Promise<void> {
  await openSideTab(dm, "Outliner");
  await doorRow().focus();
  await dm.keyboard.press("Enter");
}

const panelsButton = () => dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ });

/** Narrows the DM's window past the side panel, and leaves no sheet open: the panel shown there turns into one where it was picked since the last sheet closed. */
async function narrowTo(width: number, height: number): Promise<void> {
  await dm.setViewportSize({ width, height });
  await dm.getByRole("tablist", { name: "Panels" }).waitFor({ state: "hidden" });
  const sheet = dm.locator("dialog[data-rvtt-sheet][open]");
  if ((await sheet.count()) === 0) return;
  await panelsButton().click();
  await sheet.waitFor({ state: "detached" });
}

describe("raccoon-vtt: doors by keys, and Escape while placing", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    dm = await dmContext.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(dmContext, dm);
    patContext = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    pat = await patContext.newPage();
    patConsole.attach(pat);
    await patSocket.attach(patContext, pat);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, patConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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

  test("fe3d-1. a DM's room with Thorn beside a closed door, and Pat in it", async () => {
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
    run.bounds = dmSocket.state!.scenes[run.sceneId]!.bounds;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    const actor = { hp: { cur: 20, max: 20, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    await ops.send({ t: "token.create", token: { id: run.thorn, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "npc", name: "Thorn", x: 5, y: 5, disposition: "ally", actor: { inline: actor } } });
    await ops.send({ t: "build.edge", sceneId: run.sceneId, edges: [{ key: DOOR, feature: { kind: "door", state: "closed", secret: false, discovered: false } }] });
    await waitFor("the door and Thorn", () => (doorState() === "closed" && dmSocket.state?.tokens[run.thorn] ? true : null));
    await dm.locator(".konvajs-content").first().waitFor();

    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    await pat.goto(`${server.origin}/r/${run.roomId}`);
    await waitFor("the door on Pat's page", () => (doorState(patSocket) === "closed" ? true : null));
    await pat.locator(".konvajs-content").first().waitFor();
    await dm.bringToFront();
  });

  test("fe3d-2. a door's pop-up closes on Escape and on Back, and the room stays", async () => {
    await clickDoor();
    await closedPill().waitFor();
    await dm.keyboard.press("Escape");
    await closedPill().waitFor({ state: "hidden" });
    await clickDoor();
    await closedPill().waitFor();
    const url = dm.url();
    await dm.goBack();
    await closedPill().waitFor({ state: "hidden" });
    assert.equal(dm.url(), url);
  });

  test("fe3d-3. a door's outliner row opens its pop-up with focus, Enter opens the door as the selected token, and Escape gives focus back", async () => {
    await tapCell(dm, run.bounds, { x: 5, y: 5 });
    await dm.getByRole("dialog", { name: "Thorn actions" }).waitFor();
    await openFromRow();
    await closedPill().waitFor();
    await focusIs(dm, "Open", "focus as the pop-up opens");
    await dm.keyboard.press("Enter");
    await waitFor("the door open", () => (doorState() === "open" ? true : null));
    await focusIs(dm, "Close", "focus after Open");
    assert.ok(
      dmSocket.sent.some((f) => f.includes('"door.set"') && f.includes(`"by":"${run.thorn}"`)),
      "Thorn opens it",
    );
    await dm.keyboard.press("Escape");
    await dm.getByRole("group", { name: "Open door" }).waitFor({ state: "hidden" });
    await focusIs(dm, "Show Door on the map", "focus after the pop-up closes");
  });

  test("fe3d-3b. a held Enter or Space on the row opens the pop-up and never the door, and the next press is the DM's own", async () => {
    await ops.send({ t: "build.edge", sceneId: run.sceneId, edges: [{ key: DOOR, feature: { kind: "door", state: "closed", secret: false, discovered: false } }] });
    await waitFor("the door closed on both pages", () => (doorState() === "closed" && doorState(patSocket) === "closed" ? true : null));
    await openSideTab(dm, "Outliner");
    for (const key of ["Enter", "Space"]) {
      await doorRow().focus();
      await doorStaysClosed(`a held ${key}`, async () => {
        await dm.keyboard.down(key);
        await focusIs(dm, "Open", `focus as ${key} opens the pop-up`);
        for (let i = 0; i < 3; i++) await dm.keyboard.down(key);
        await dm.keyboard.up(key);
      });
      await focusIs(dm, "Open", `focus after ${key} is let go`);
      await dm.keyboard.press(key);
      await waitFor(`${key} pressed again opens the door for Pat`, () => (doorState(patSocket) === "open" ? true : null));
      await dm.keyboard.press(key);
      await waitFor("the door closed again", () => (doorState() === "closed" && doorState(patSocket) === "closed" ? true : null));
      await dm.keyboard.press("Escape");
      await closedPill().waitFor({ state: "hidden" });
    }
  });

  test("fe3d-3c. a click on the row shows the pop-up and leaves focus on the row, so the next Space opens no door", async () => {
    await openSideTab(dm, "Outliner");
    await doorStaysClosed("a click on the row", async () => {
      await doorRow().click();
      await closedPill().waitFor();
    });
    await focusIs(dm, "Show Door on the map", "focus after the click");
    await doorStaysClosed("Space after the click", () => dm.keyboard.press("Space"));
    await focusIs(dm, "Open", "focus after Space on the row of the door whose pop-up is open");
    await dm.keyboard.press("Escape");
    await closedPill().waitFor({ state: "hidden" });
  });

  test("fe3d-3d. Enter on the row of a door whose pop-up is open moves focus into it, and Thorn still opens the door", async () => {
    await tapCell(dm, run.bounds, { x: 5, y: 5 });
    await dm.getByRole("dialog", { name: "Thorn actions" }).waitFor();
    await openSideTab(dm, "Outliner");
    await doorRow().click();
    await closedPill().waitFor();
    await doorRow().focus();
    await dm.keyboard.press("Enter");
    await focusIs(dm, "Open", "focus as the row is picked again");
    const since = dmSocket.sent.length;
    await dm.keyboard.press("Enter");
    await waitFor("the door open", () => (doorState() === "open" ? true : null));
    assert.ok(
      dmSocket.sent.slice(since).some((f) => f.includes('"door.set"') && f.includes(`"by":"${run.thorn}"`)),
      "Thorn opens it",
    );
    await dm.keyboard.press("Enter");
    await waitFor("the door closed again", () => (doorState() === "closed" ? true : null));
    await dm.keyboard.press("Escape");
    await closedPill().waitFor({ state: "hidden" });
  });

  test("fe3d-3e. a pop-up opened from the map and then entered from its row gives focus back to the row", async () => {
    await openSideTab(dm, "Outliner");
    await clickDoor();
    await closedPill().waitFor();
    await doorRow().focus();
    await dm.keyboard.press("Enter");
    await focusIs(dm, "Open", "focus as the row is picked");
    await dm.keyboard.press("Escape");
    await closedPill().waitFor({ state: "hidden" });
    await focusIs(dm, "Show Door on the map", "focus after the pop-up closes");
  });

  test("fe3d-3f. on a tablet held upright, Enter on a door's row in a sheet over the whole screen closes the sheet and moves focus into the pop-up", async () => {
    await narrowTo(820, 1180);
    try {
      const sheet = (title: string) => dm.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
      await panelsButton().focus();
      await dm.keyboard.press("Enter");
      await sheet("Panels").getByRole("button", { name: /^Outliner/ }).focus();
      await dm.keyboard.press("Enter");
      const outliner = sheet("Outliner");
      await outliner.getByRole("button", { name: "Expand sheet" }).focus();
      await dm.keyboard.press("Enter");
      await waitFor("the sheet over the whole screen", async () => ((await outliner.getAttribute("aria-modal")) === "true" ? true : null));
      await outliner.locator(ROW).focus();
      await dm.keyboard.press("Enter");
      await outliner.waitFor({ state: "detached" });
      await focusIs(dm, "Open", "focus as the sheet closes");
      await dm.keyboard.press("Escape");
      await closedPill().waitFor({ state: "hidden" });
      await focusIs(dm, "Panels", "focus after the pop-up closes");
    } finally {
      await dm.setViewportSize({ width: 1440, height: 900 });
    }
  });

  test("fe3d-4. a door that goes on another device gives the pop-up's focus back to the Outliner", async () => {
    await openFromRow();
    await focusIs(dm, "Open", "focus as the pop-up opens");
    await ops.send({ t: "build.edge", sceneId: run.sceneId, edges: [{ key: DOOR, feature: null }] });
    await closedPill().waitFor({ state: "hidden" });
    // Its row went with it, so focus goes to the tab of the panel the row was in.
    await focusIs(dm, "Outliner", "focus after the door goes");
  });

  // These two need the placement marker on the map (features/placing/host.ts).
  test("fe3d-5. Escape stops placing: the marker goes and the tool is Select", async () => {
    await dm.locator("[data-focus-page]").focus();
    await dm.keyboard.press("t");
    await dm.locator("[data-place-marker]").waitFor();
    await dm.keyboard.press("Escape");
    await dm.locator("[data-place-marker]").waitFor({ state: "hidden" });
    await dm.getByText("Stopped placing.").first().waitFor({ state: "attached" });
    await dm.getByRole("button", { name: "Cancel", exact: true }).waitFor({ state: "hidden" });
  });

  test("fe3d-6. with a panel's sheet open over the map, the first Escape closes the sheet and the next stops placing", async () => {
    await narrowTo(390, 844);
    await dm.locator("[data-focus-page]").focus();
    await dm.keyboard.press("t");
    await dm.locator("[data-place-marker]").waitFor();
    await panelsButton().click();
    await dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat( ?\d+ unread)?$/ }).click();
    const sheet = dm.getByRole("region", { name: "Chat" }).first();
    await sheet.waitFor();
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await dm.locator("[data-place-marker]").waitFor();
    await dm.keyboard.press("Escape");
    await dm.locator("[data-place-marker]").waitFor({ state: "hidden" });
  });
});
