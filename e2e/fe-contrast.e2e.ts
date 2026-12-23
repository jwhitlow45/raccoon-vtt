import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { PALETTES, boardTheme, theme, type Scheme } from "../client/lib/theme.ts";
import { hex, parseColor, ratio } from "./helpers/contrast.ts";
import { openGroup } from "./helpers/groups.ts";
import { ConsoleWatch, openSideTab, OpSocket, Shots, SocketWatch, sideTabName, startServer, sleep, waitFor, type Server } from "./harness.ts";

/**
 * The focus ring on an accent fill or an accent edge, and the chosen
 * option's edge (fresh-eyes batch 4, design announce.md FE-54), in both
 * schemes from computed styles: a primary button rings in the text color
 * (fc-1), a chosen option has a 2 px accent edge, a ring in the text color
 * and the same size as its neighbors (fc-2), and on the board the chosen
 * tool keeps its edge under the halo with a cream ring while the highlight
 * notice's Exit rings in ink (fc-3).
 *
 * A DM on a computer at 1440 x 900, with Pat joined for the preview. It
 * runs with `pnpm test:e2e` on E2E_PORT itself.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100);
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-contrast-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const COMPUTER = { width: 1440, height: 900 };
const SCHEMES: Scheme[] = ["dark", "light"];

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const consoles = { dm: new ConsoleWatch("dm") };
const run = { roomId: "", roomName: `E2E fe contrast ${new Date().toISOString().slice(0, 19)}`, password: "" };

type Doc = { activeElement: unknown };
/** The page's computed style of a node, as the browser reads it (the e2e files have no DOM types). */
type Computed = { outlineColor: string; outlineStyle: string; outlineWidth: string; outlineOffset: string; boxShadow: string; borderTopWidth: string; borderTopColor: string; backgroundColor: string };

/**
 * Focuses `target` after a Tab press, so the page counts it as keyboard
 * focus and draws its ring: after a click the ring is off until a key other
 * than a modifier (client/lib/inputModality.ts).
 */
async function focusByKey(page: Page, target: Locator): Promise<void> {
  await page.keyboard.press("Tab");
  await target.focus();
  assert.equal(await target.evaluate((el) => el === (globalThis as unknown as { document: Doc }).document.activeElement), true, "the control has focus");
}

/** What the browser paints on a control: its ring, edge and shadow, as computed. */
async function paint(el: Locator): Promise<{ outline: string; outlineStyle: string; outlineWidth: string; outlineOffset: string; shadow: string; border: string; borderColor: string; box: { width: number; height: number } }> {
  const box = await el.boundingBox();
  assert.ok(box, "the control is drawn");
  return el.evaluate(
    (node, b) => {
      const s = (globalThis as unknown as { getComputedStyle(n: unknown): Computed }).getComputedStyle(node);
      return { outline: s.outlineColor, outlineStyle: s.outlineStyle, outlineWidth: s.outlineWidth, outlineOffset: s.outlineOffset, shadow: s.boxShadow, border: s.borderTopWidth, borderColor: s.borderTopColor, box: b };
    },
    { width: box.width, height: box.height },
  );
}

async function openRoom(page: Page, scheme: Scheme): Promise<void> {
  await page.setViewportSize(COMPUTER);
  await page.evaluate((s) => localStorage.setItem("rvtt.theme", s), scheme);
  await page.goto(`${server.origin}/r/${run.roomId}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
}

async function openPanel(page: Page, title: string): Promise<Locator> {
  await openSideTab(page, title);
  return page.getByRole("tabpanel", { name: sideTabName(title) });
}

describe("raccoon-vtt: the focus ring on accent fills and edges", { timeout: 300_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: COMPUTER });
    dm = await dmContext.newPage();
    consoles.dm.attach(dm);
    await dmSocket.attach(dmContext, dm);
  });

  after(async () => {
    ops?.close();
    if (run.roomId && dmContext) {
      try {
        await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("fc-0. a room", async () => {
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
    const headers = { Origin: server.origin, "content-type": "application/json" };
    const patContext = await browser.newContext();
    const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
    const { ticket } = (await joined.json()) as { ticket: string };
    await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    await patContext.close();
  });

  for (const scheme of SCHEMES) {
    test(`fc-1. ${scheme}: the focused Create room button rings in the text color, 3:1 or more on its ground, and not in the accent`, async () => {
      await dm.setViewportSize(COMPUTER);
      await dm.goto(`${server.origin}/`);
      await dm.evaluate((s) => localStorage.setItem("rvtt.theme", s), scheme);
      await dm.reload();
      const create = dm.getByRole("button", { name: "Create room" });
      await create.waitFor();
      await focusByKey(dm, create);
      const p = await paint(create);
      assert.equal(p.outlineStyle, "solid", "a ring is drawn");
      const ring = parseColor(p.outline);
      assert.equal(hex(ring), PALETTES[scheme].text, `${scheme}: the ring is the text color`);
      assert.equal(p.outlineWidth, "2px");
      assert.equal(p.outlineOffset, "2px");
      const fill = await create.evaluate((el) => (globalThis as unknown as { getComputedStyle(n: unknown): Computed }).getComputedStyle(el).backgroundColor);
      assert.notEqual(hex(ring), hex(parseColor(fill)), "the ring is not the button's own fill");
      for (const ground of [PALETTES[scheme].bg, PALETTES[scheme].surface]) assert.ok(ratio(ring, parseColor(ground)) >= 3, `${scheme}: the ring reads on ${ground}`);
      await shots.take(dm, `fc-1-create-room-focus-${scheme}`);
    });
  }

  for (const scheme of SCHEMES) {
    test(`fc-2. ${scheme}: the chosen Theme option has a 2 px accent edge and the text ring, and is as tall as its neighbors`, async () => {
      await openRoom(dm, scheme);
      await openSideTab(dm, "Menu");
      const menu = dm.getByRole("tabpanel", { name: sideTabName("Menu") });
      await menu.getByRole("button", { name: /^This device/ }).click();
      await menu.getByRole("button", { name: "Theme", exact: true }).waitFor();
      await openGroup(menu, "Theme");
      const group = menu.getByRole("radiogroup", { name: "Theme" });
      await group.scrollIntoViewIfNeeded();
      const label = (name: string) => group.getByRole("radio", { name, exact: true }).locator("xpath=ancestor::label[1]");
      const chosen = label(scheme === "dark" ? "Dark" : "Light");
      const other = label(scheme === "dark" ? "Light" : "Dark");
      const at = await paint(chosen);
      const beside = await paint(other);
      const accent = at.borderColor;
      assert.equal(at.border, "1px", "a 1 px border");
      assert.ok(at.shadow.includes(`${accent} 0px 0px 0px 1px inset`), `${scheme}: the second pixel in the accent: ${at.shadow}`);
      assert.equal(beside.shadow, "none", "an unchosen option has no edge");
      assert.equal(at.box.height, beside.box.height, "same height as its neighbor");
      await focusByKey(dm, group.getByRole("radio", { name: scheme === "dark" ? "Dark" : "Light", exact: true }));
      const ring = await paint(chosen);
      assert.equal(ring.outlineStyle, "solid", "a ring is drawn");
      assert.equal(hex(parseColor(ring.outline)), PALETTES[scheme].text, `${scheme}: the ring is the text color`);
      assert.notEqual(ring.outline, accent, "not the edge's own color");
      assert.deepEqual(ring.box, at.box, "focus changes no size");
      // The ring stands 2 px off the edge, so what it is read against is the panel's ground between them.
      const { bg, surface, surfaceRaised } = PALETTES[scheme];
      for (const ground of [bg, surface, surfaceRaised]) assert.ok(ratio(parseColor(ring.outline), parseColor(ground)) >= 3, `${scheme}: the ring reads on ${ground}`);
      await shots.take(dm, `fc-2-chosen-and-focus-${scheme}`);
      // The unchosen option keeps the accent ring, which no fill or edge of its own can hide.
      await focusByKey(dm, group.getByRole("radio", { name: scheme === "dark" ? "Light" : "Dark", exact: true }));
      const kept = await paint(other);
      assert.equal(kept.outlineStyle, "solid", "a ring is drawn");
      assert.equal(parseColor(kept.outline).a, 1);
      assert.notEqual(hex(parseColor(kept.outline)), PALETTES[scheme].text, "an option with no accent keeps the accent ring");
    });
  }

  for (const scheme of SCHEMES) {
    test(`fc-3. ${scheme}: the chosen tool on the board keeps its 2 px edge under the halo and rings in cream, and the highlight notice's Exit rings in ink`, async () => {
      await openRoom(dm, scheme);
      const tool = dm.locator('nav[aria-label="Tools"] button[data-active="true"][data-rvtt-on-board]').first();
      await tool.waitFor();
      const rest = await paint(tool);
      assert.equal(rest.border, "1px");
      assert.ok(rest.shadow.includes(`${rest.borderColor} 0px 0px 0px 1px inset`), `rests with the second pixel: ${rest.shadow}`);
      await focusByKey(dm, tool);
      const on = await paint(tool);
      assert.equal(on.outlineStyle, "solid", "a ring is drawn");
      assert.equal(hex(parseColor(on.outline)), boardTheme.color.text, `${scheme}: cream on the board, whatever the page's text`);
      assert.ok(on.shadow.includes("rgba(13, 13, 18, 0.9) 0px 0px 0px 6px"), `the halo: ${on.shadow}`);
      assert.ok(on.shadow.includes(`${on.borderColor} 0px 0px 0px 1px inset`), `the edge under the halo: ${on.shadow}`);
      assert.deepEqual(on.box, rest.box, "focus changes no size");
      assert.ok(ratio(parseColor(on.outline), parseColor("rgb(13, 13, 18)")) >= 3, "the ring reads on the halo");
      await shots.take(dm, `fc-3-chosen-tool-focus-${scheme}`);

      const panel = await openPanel(dm, "DM");
      await panel.getByRole("combobox", { name: "View as a player" }).selectOption({ label: "Pat" });
      await panel.getByRole("button", { name: "View", exact: true }).click();
      const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
      await preview.waitFor();
      try {
        const exit = preview.getByRole("button", { name: "Exit", exact: true });
        await exit.waitFor();
        await sleep(300);
        await focusByKey(dm, exit);
        const ink = await paint(exit);
        assert.equal(ink.outlineStyle, "solid", "a ring is drawn");
        assert.equal(hex(parseColor(ink.outline)), theme.color.ink, `${scheme}: ink on the cream notice`);
        await shots.take(dm, `fc-3-exit-focus-${scheme}`);
      } finally {
        await preview.getByRole("button", { name: "Exit", exact: true }).click();
        await preview.waitFor({ state: "detached" });
      }
    });
  }

  test("fc-4. no console errors", () => {
    assert.deepEqual(consoles.dm.errors, []);
  });
});
