import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { MAX_NAME, type PinInput } from "#shared/protocol.ts";
import { PRESS_AGAIN_MS } from "../client/lib/pressAgain.ts";
import { assertCanvasAt, ConsoleWatch, deletePage, dragWorld, LoadWatch, openSideTab, OpSocket, pagePoint, pickOption, pickTool, pressFit, reopenRoom, restingCamera, Shots, SocketWatch, startServer, tapCell, touchSwipe, untilReady, waitFor, type Server } from "./harness.ts";
import { alignmentLines, LIMIT_PX, measureAlignment } from "./helpers/alignment.ts";
import { cookieOf, createRoom, deleteRoom } from "./helpers/room.ts";
import { playControl, undoSetup } from "./helpers/undoScope.ts";

/**
 * Notes and map pins on a wave 5 build that the live play review after
 * wave 5 found broken (LP5-NOTES): a DM on a desktop and a player on a
 * phone. Then where focus goes on Back from a journal page whose row
 * changed while it was open (review DATA-01).
 *
 * It runs with `pnpm test:e2e` on its own port: E2E_PORT plus six. The
 * other environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 6;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-notes-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let playerContext: BrowserContext;
let dm: Page;
let player: Page;
/** A second socket of the DM's session, standing in for the DM's other device. */
let otherDevice: OpSocket | undefined;
/** Sam, a second DM. */
let sam: OpSocket | undefined;
const dmSocket = new SocketWatch("dm");
const playerSocket = new SocketWatch("player");
const dmConsole = new ConsoleWatch("dm");
const playerConsole = new ConsoleWatch("player");
const dmLoads = new LoadWatch();

const run = {
  roomId: "",
  roomName: `E2E notes ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  dmKey: "",
  pinId: "",
  patId: "",
};

/** What closing the pin pane says while its Done is still pending, online or not (edits/news.ts pendingCloseText). */
const PENDING_NOTICE = /^The pin (is still saving|will save when the connection is back)\.$/;

/**
 * Takes the DM's browser off the network, so a Done stays pending until it
 * comes back. Only once the room's background loads are done, since one
 * cut off would leave its panel unable to open (harness.ts LoadWatch).
 */
async function dmOffline(offline: boolean): Promise<void> {
  if (offline) await dmLoads.preloaded();
  dmConsole.expectSocketFailures = offline || dmConsole.expectSocketFailures;
  await dmContext.setOffline(offline);
}

/** Opens the pin's pane with the Pin tool. Its marker is a 28 px pin over its point, so its middle is 14 px above it. */
async function openPinPane(): Promise<Locator> {
  const tip = await pagePoint(dm, { x: 8.5, y: 6.5 });
  await dm.mouse.click(tip.x, tip.y - 14);
  const pane = dm.getByRole("dialog", { name: "Edit pin" });
  await pane.waitFor();
  return pane;
}

/** Sam changes the pin as it stands in the room, and the DM's page has it. */
async function samChanges(change: Partial<PinInput>): Promise<void> {
  const { rev: _rev, ...stored } = dmSocket.state!.pins[run.pinId]!;
  await sam!.send({ t: "pin.put", pin: { ...stored, ...change } });
  await waitFor("Sam's change for the DM", () => Object.entries(change).every(([field, value]) => dmSocket.state?.pins[run.pinId]?.[field as keyof PinInput] === value) || null);
}

/** Waits until the player has all that the room sent before now, by a page of Sam's that comes after it. */
async function playerHasAll(): Promise<void> {
  const id = uuidv7();
  await sam!.send({ t: "journal.create", page: { id, title: "Marker", access: "all", blocks: [] } });
  await waitFor("Sam's page for the player", () => playerSocket.state?.journal[id] ?? null);
  await sam!.send({ t: "journal.delete", pageId: id });
}

/** Opens a panel from the phone's panel list, which holds the panels that have no toolbar button of their own. */
async function openPhonePanel(page: Page, name: string): Promise<void> {
  const picker = page.getByRole("list", { name: "Panels" });
  const all = page.getByRole("button", { name: "All panels" });
  if (await picker.isVisible()) {
    // The list is already open.
  } else if (await all.isVisible()) await all.tap();
  // By its title: with a count on it, the button's name is the count.
  else await page.locator('button[title="Panels"]').tap();
  // A panel with unread pages or lines carries its count after its name.
  await picker.getByRole("button", { name: new RegExp(`^${name}( ?\\d+ unread)?$`) }).tap();
}

type Focused = { tag: string; role: string | null; opener: string | null; name: string };

/** What has focus: its tag, its role, the `data-opener` id it carries, and its name or text. */
function focusedOn(page: Page): Promise<Focused> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return { tag: "", role: null, opener: null, name: "" };
    return { tag: el.tagName.toLowerCase(), role: el.getAttribute("role"), opener: el.getAttribute("data-opener"), name: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim() };
  });
}

function hasFocus(el: Locator): Promise<boolean> {
  return el.evaluate((node) => node === document.activeElement);
}

/** Opens a journal page from its row and goes Back by keyboard, as the kit's tests do, and tells what has focus then. */
async function openAndBack(page: Page, row: Locator): Promise<Focused> {
  await row.focus();
  await page.keyboard.press("Enter");
  const back = page.getByRole("button", { name: "Back to Journal" });
  await back.waitFor();
  await back.focus();
  await page.keyboard.press("Enter");
  await back.waitFor({ state: "detached" });
  return focusedOn(page);
}

describe("raccoon-vtt notes and pins on a wave 5 build", { timeout: 180_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    playerContext = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    dm = await dmContext.newPage();
    player = await playerContext.newPage();
    dmConsole.attach(dm);
    dmLoads.attach(dm);
    playerConsole.attach(player);
    await dmSocket.attach(dmContext, dm);
    await playerSocket.attach(playerContext, player);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, playerConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    otherDevice?.close();
    sam?.close();
    if (run.roomId && dmContext) {
      await dmContext.setOffline(false).catch(() => {});
      await deleteRoom(dmContext, server.origin, run);
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("1. the DM creates a room and a player joins from a phone", async () => {
    const made = await createRoom(dm, { origin: server.origin, roomName: run.roomName, yourName: "Dana the DM" });
    run.roomId = made.roomId;
    run.password = made.password;
    run.dmKey = made.dmKey;
    await waitFor("the DM's snapshot", () => dmSocket.state);

    // A new device is answered 403 by GET /me before it joins, which Chrome logs.
    playerConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByLabel("Player password").fill(run.password);
    await player.getByRole("button", { name: "Next" }).click();
    await player.getByLabel("Your name").fill("Pat");
    await player.getByRole("button", { name: "Join", exact: true }).click();
    await waitFor("the player's snapshot", () => playerSocket.state);
    playerConsole.allow = [];
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    run.patId = playerSocket.you!.memberId;
  });

  test("2. Escape on the pin pane while Done is pending says the pin is still saving, as × does (W5-ASTRA-07)", async () => {
    await dm.getByRole("button", { name: "Pin", exact: true }).click();
    await dm.getByRole("button", { name: "Pin", exact: true, pressed: true }).waitFor();
    await tapCell(dm, { x: 8, y: 6 });
    const pane = dm.getByRole("dialog", { name: "Edit pin" });
    await pane.waitFor();
    run.pinId = await waitFor("the new pin in the DM's state", () => Object.keys(dmSocket.state?.pins ?? {})[0]);

    await pane.getByLabel("Pin label").fill("Old well");
    await pane.getByRole("checkbox", { name: "DM only" }).uncheck();
    await dmOffline(true);
    await pane.getByRole("button", { name: "Done" }).click();
    await pane.locator('button[aria-busy="true"]', { hasText: "Done" }).waitFor();
    await dm.keyboard.press("Escape");
    await pane.waitFor({ state: "detached" });
    await dm.getByRole("status").filter({ hasText: PENDING_NOTICE }).waitFor();
    await shots.take(dm, "notes-pin-escape-pending");

    await dmOffline(false);
    await waitFor("the pin's label for the player", () => playerSocket.state?.pins[run.pinId]?.label === "Old well" || null, 30_000);
  });

  test("3. Back on the pin pane while Done is pending says so too, and stays in the room (W5-ASTRA-07)", async () => {
    await waitFor("the DM's socket back", () => dmSocket.state?.pins[run.pinId]?.label === "Old well" || null, 30_000);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    // The same notice still showing from step 2 would be kept, not said again, and since then "Saved. To undo it, open Setup history in the Menu." was said last. Let it pass first.
    await dm.locator("[data-toast]").filter({ hasText: PENDING_NOTICE }).waitFor({ state: "detached", timeout: 15_000 });
    // The pin's marker is a 28 px pin over its point, so its middle is 14 px above it.
    const tip = await pagePoint(dm, { x: 8.5, y: 6.5 });
    await dm.mouse.click(tip.x, tip.y - 14);
    const pane = dm.getByRole("dialog", { name: "Edit pin" });
    await pane.waitFor();
    const room = dm.url();

    await pane.getByLabel("Pin label").fill("Older well");
    await dmOffline(true);
    await pane.getByRole("button", { name: "Done" }).click();
    await pane.locator('button[aria-busy="true"]', { hasText: "Done" }).waitFor();
    await dm.goBack();
    await pane.waitFor({ state: "detached" });
    await dm.getByRole("status").filter({ hasText: PENDING_NOTICE }).waitFor();
    assert.equal(dm.url(), room, "Back left the room");

    await dmOffline(false);
    await waitFor("the new label for the player", () => playerSocket.state?.pins[run.pinId]?.label === "Older well" || null, 30_000);
    dmConsole.expectSocketFailures = false;
  });

  test("4. a pin's page deleted on the DM's other device while its pane is open leaves the pane with no page and DM only on (LP5-NOTES-1)", async () => {
    const cookie = await cookieOf(dmContext, server.origin);
    otherDevice = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    const pageId = uuidv7();
    await otherDevice.send({ t: "journal.create", page: { id: pageId, title: "Pat's dream", access: { member: run.patId }, blocks: [{ id: "dreamblock01", text: "You dream of a well." }] } });
    const pin = dmSocket.state!.pins[run.pinId]!;
    await otherDevice.send({ t: "pin.put", pin: { id: pin.id, sceneId: pin.sceneId, x: pin.x, y: pin.y, color: pin.color, label: "Older well", pageId, visibility: "all" } });
    await waitFor("the linked pin for the player", () => playerSocket.state?.pins[run.pinId]?.pageId === pageId || null);

    const tip = await pagePoint(dm, { x: 8.5, y: 6.5 });
    await dm.mouse.click(tip.x, tip.y - 14);
    const pane = dm.getByRole("dialog", { name: "Edit pin" });
    await pane.waitFor();
    assert.equal(await pane.getByLabel("Linked page").inputValue(), pageId);
    await pane.getByLabel("Pin label").fill("Well of echoes");

    await otherDevice.send({ t: "journal.delete", pageId });
    await waitFor("DM only on in the pane", async () => (await pane.getByRole("checkbox", { name: "DM only" }).isChecked()) || null);
    assert.equal(await pane.getByLabel("Linked page").inputValue(), "");
    await pane.getByText("Who will see it: Only the DM").waitFor();
    assert.equal(await pane.getByLabel("Pin label").inputValue(), "Well of echoes", "the label typed is kept");
    await shots.take(dm, "notes-pin-page-deleted");

    await pane.getByRole("button", { name: "Done" }).click();
    await pane.waitFor({ state: "detached" });
    const saved = await waitFor("the label saved on the DM-only pin", () => (dmSocket.state?.pins[run.pinId]?.label === "Well of echoes" ? dmSocket.state.pins[run.pinId] : null));
    assert.equal(saved.visibility, "dm");
    assert.equal(saved.pageId, undefined);
    await waitFor("the pin gone from the player", () => (playerSocket.state?.pins[run.pinId] ? null : true));
    assert.equal(playerSocket.everSaw("Well of echoes"), false, "the player received the DM-only pin's label");
  });

  test("pin125-1. a pin that Sam, a second DM, hides while the DM renames it is saved hidden, and the player never gets it again", async () => {
    const samContext = await browser.newContext();
    const claimed = await samContext.request.post(`${server.origin}/api/rooms/${run.roomId}/dm`, { headers: { Origin: server.origin, "content-type": "application/json" }, data: { key: run.dmKey, name: "Sam", color: "#8e4ec6" } });
    assert.ok(claimed.ok(), `Sam's claim answered ${claimed.status()}`);
    sam = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: await cookieOf(samContext, server.origin) });
    await samContext.close();
    await samChanges({ visibility: "all", label: "Old mill" });
    await waitFor("the pin for the player", () => playerSocket.state?.pins[run.pinId] ?? null);

    const pane = await openPinPane();
    await pane.getByLabel("Pin label").fill("Old mill, a trap");
    const since = playerSocket.received.length;
    await samChanges({ visibility: "dm", color: "#e5484d" });
    await pane.getByText("Who will see it: Only the DM").waitFor();
    assert.equal(await pane.getByRole("checkbox", { name: "DM only" }).isChecked(), true);
    assert.equal(await pane.getByLabel("Pin label").inputValue(), "Old mill, a trap", "the label typed is kept");

    await pane.getByRole("button", { name: "Done" }).click();
    await pane.waitFor({ state: "detached" });
    const saved = await waitFor("the label saved", () => (dmSocket.state?.pins[run.pinId]?.label === "Old mill, a trap" ? dmSocket.state.pins[run.pinId] : null));
    assert.equal(saved.visibility, "dm");
    assert.equal(saved.color, "#e5484d");
    await playerHasAll();
    assert.equal(playerSocket.state?.pins[run.pinId], undefined, "the player holds the pin Sam hid");
    assert.equal(playerSocket.received.slice(since).some((f) => f.includes("Old mill")), false, "the player received the pin after Sam hid it");
  });

  test("pin125-2. a pin that Sam shows while the DM writes on it is saved only by a second Done, which the pane asks for", async () => {
    const pane = await openPinPane();
    await pane.getByLabel("Pin label").fill("The miller did it");
    await samChanges({ visibility: "all" });
    await pane.getByText("Who will see it: Every player").waitFor();

    const done = pane.getByRole("button", { name: "Done" });
    // The second half of a double click is no answer to the question its first half put.
    await done.dblclick();
    await pane.getByRole("alert").getByText("Who can see this pin has changed. Every player will see “The miller did it”. Click Done again to save it.", { exact: true }).waitFor();
    await shots.take(dm, "notes-pin-shown-meanwhile");
    assert.deepEqual(alignmentLines(await measureAlignment(pane), "the pin pane that asks"), []);
    await playerHasAll();
    assert.equal(playerSocket.everSaw("The miller did it"), false, "the player received the label at the first Done");
    assert.equal(dmSocket.state?.pins[run.pinId]?.label, "Old mill, a trap");

    await samChanges({ visibility: "dm" });
    await pane.getByRole("alert").waitFor({ state: "detached" });
    await samChanges({ visibility: "all" });
    await pane.getByRole("alert").waitFor();
    await dm.waitForTimeout(PRESS_AGAIN_MS);
    await done.click();
    await pane.waitFor({ state: "detached" });
    await waitFor("the label for the player", () => playerSocket.state?.pins[run.pinId]?.label === "The miller did it" || null);
  });

  test("pin125-3. what the pane asks stands in line and in view on a computer and a phone, at both text sizes", async () => {
    const lines: string[] = [];
    const mill = uuidv7();
    await sam!.send({ t: "journal.create", page: { id: mill, title: "Mill", access: { member: run.patId }, blocks: [] } });
    for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
      for (const scale of ["1", "1.3"]) {
        const at = `${size.width}x${size.height}-${scale}`;
        await dm.setViewportSize(size);
        await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), scale);
        await reopenRoom(dm);
        await dm.getByRole("status", { name: "Connected" }).first().waitFor();
        await dm.locator(".konvajs-content").first().waitFor();
        await pressFit(dm);
        await samChanges({ visibility: "dm", label: "Gate" });
        await pickTool(dm, "Pin");
        const pane = await openPinPane();
        await pane.getByRole("checkbox", { name: "DM only" }).uncheck();
        const done = pane.getByRole("button", { name: "Done" });
        const asked = async (words: string) => {
          await done.click();
          const line = pane.getByRole("alert").getByText(words, { exact: true });
          await line.waitFor();
          await shots.take(dm, `notes-pin-asks-${at}`);
          const [box, button, frame] = [await line.boundingBox(), await done.boundingBox(), await pane.boundingBox()];
          if (box!.y < frame!.y || box!.y + box!.height > button!.y) lines.push(`${at}: "${words}" stands at ${box!.y} to ${box!.y + box!.height}, in a pane from ${frame!.y} with Done at ${button!.y}`);
        };
        await samChanges({ label: "The miller's gate" });
        await asked("This pin has changed. Every player will see “The miller's gate”. Click Done again to save it.");
        lines.push(...alignmentLines(await measureAlignment(pane), `the pin pane at ${at}`));
        // Typing on in the label leaves it in view, though the question quotes each letter.
        const label = pane.getByLabel("Pin label");
        await label.focus();
        await label.evaluate((el: HTMLInputElement) => el.setSelectionRange(el.value.length, el.value.length));
        await dm.keyboard.press("s");
        await pane.getByRole("alert").getByText("“The miller's gates”").waitFor();
        const [field, over] = [await label.boundingBox(), await pane.boundingBox()];
        if (field!.y < over!.y - 1) lines.push(`${at}: the label stands at ${field!.y}, over its pane's top at ${over!.y}`);
        await dm.keyboard.press("Backspace");
        // The longest label there is, so the words that may be scrolled out of view above stand whole in the question.
        const longest = "The miller's cellar under the flooded mill on the old road, where the Count hid.";
        assert.equal(longest.length, MAX_NAME);
        await samChanges({ label: longest, pageId: mill });
        await asked(`This pin and who can see it have changed. Pat will see “${longest}” and its page Mill. Click Done again to save it.`);
        // Open page stands on the list's own line, and the list's name over it, so its middle is the list's and not the field's, which the sweep reads as one.
        const ownLine = / row [\d.]+ px, div "Linked page [^:]*: div "Linked page .*button "Open page"/;
        lines.push(...alignmentLines(await measureAlignment(pane), `the linked pin's pane at ${at}`).filter((line) => !ownLine.test(line)));
        // A name with nowhere to break wraps inside the pane all the same.
        const unbroken = "Rathlgrim".repeat(9).slice(0, MAX_NAME);
        await samChanges({ label: unbroken });
        await asked(`This pin has changed. Pat will see “${unbroken}” and its page Mill. Click Done again to save it.`);
        const wide = await pane.evaluate((el) => el.scrollWidth - el.clientWidth);
        if (wide > 0) lines.push(`${at}: an unbroken name makes the pane ${wide} px wider than it shows`);
        const [list, go] = [await pane.getByLabel("Linked page").boundingBox(), await pane.getByRole("button", { name: "Open page" }).boundingBox()];
        const off = Math.abs(list!.y + list!.height / 2 - go!.y - go!.height / 2);
        if (go!.y < list!.y + list!.height && off > LIMIT_PX) lines.push(`${at}: Open page stands ${off} px off the list beside it`);
        await dm.keyboard.press("Escape");
        await pane.waitFor({ state: "detached" });
        await samChanges({ pageId: undefined });
      }
    }
    await sam!.send({ t: "journal.delete", pageId: mill });
    await dm.setViewportSize({ width: 1280, height: 800 });
    await dm.evaluate(() => localStorage.removeItem("rvtt.uiScale"));
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.deepEqual(lines, []);
  });

  test("pin125-4. a label that Sam changes under the DM's cursor holds no swipe, and the pane closes", async () => {
    await dm.setViewportSize({ width: 390, height: 844 });
    await pressFit(dm);
    await pickTool(dm, "Pin");
    const pane = await openPinPane();
    await pane.getByLabel("Pin label").focus();
    await samChanges({ label: "Ferry" });
    await waitFor("the label in the pane", async () => (await pane.getByLabel("Pin label").inputValue()) === "Ferry" || null);
    const box = (await pane.locator("[data-sheet-grabber]").boundingBox())!;
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await touchSwipe(await dmContext.newCDPSession(dm), from, { x: from.x, y: from.y + 400 });
    await pane.waitFor({ state: "detached" });
    await dm.setViewportSize({ width: 1280, height: 800 });
  });

  test("two-at-once-d3. a new color is saved by one Done, though Sam has shown the pin and renamed it meanwhile", async () => {
    await pressFit(dm);
    await samChanges({ visibility: "dm", label: "Ferry", color: "#8e4ec6" });
    const pane = await openPinPane();
    await pane.getByRole("radiogroup", { name: "Pin color" }).getByRole("radio").first().check({ force: true });
    await samChanges({ visibility: "all", label: "Old ferry" });
    await pane.getByText("Who will see it: Every player").waitFor();
    await pane.getByRole("button", { name: "Done" }).click();
    await pane.waitFor({ state: "detached" });
    const saved = await waitFor("the new color", () => (dmSocket.state!.pins[run.pinId]!.color === "#8e4ec6" ? null : dmSocket.state!.pins[run.pinId]));
    assert.deepEqual([saved.visibility, saved.label], ["all", "Old ferry"]);
  });

  test("two-at-once-d5. a pin that Sam hides after the DM pressed Done without a connection takes the new name and stays hidden, and the player gets neither", async () => {
    await samChanges({ visibility: "all", label: "Old ferry" });
    await waitFor("the pin for the player", () => playerSocket.state?.pins[run.pinId]?.label === "Old ferry" || null);
    const pane = await openPinPane();
    await pane.getByLabel("Pin label").fill("The ferryman's grave");
    await dmOffline(true);
    await pane.getByRole("button", { name: "Done" }).click();
    await pane.locator('button[aria-busy="true"]', { hasText: "Done" }).waitFor();
    const { rev: _rev, ...stored } = dmSocket.state!.pins[run.pinId]!;
    await sam!.send({ t: "pin.put", pin: { ...stored, visibility: "dm" }, only: ["visibility"] });
    await waitFor("the pin gone for the player", () => (playerSocket.state?.pins[run.pinId] ? null : true));
    const since = playerSocket.received.length;
    await dmOffline(false);
    await pane.waitFor({ state: "detached", timeout: 30_000 });
    const saved = await waitFor("the new name", () => (dmSocket.state?.pins[run.pinId]?.label === "The ferryman's grave" ? dmSocket.state.pins[run.pinId] : null));
    assert.equal(saved.visibility, "dm");
    await playerHasAll();
    assert.equal(playerSocket.received.slice(since).some((frame) => frame.includes(run.pinId)), false, "the player received the pin after Sam hid it");
  });

  test("two-at-once-d6. a name written for DMs' eyes that arrives after Sam showed the pin is refused in the pane, in line and in view at every size, and the next Done saves it", async () => {
    const lines: string[] = [];
    for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) {
      for (const scale of ["1", "1.3"]) {
        const at = `${size.width}x${size.height}-${scale}`;
        await samChanges({ visibility: "dm", label: "Ferry" });
        await dm.setViewportSize(size);
        await dm.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), scale);
        await reopenRoom(dm);
        await dm.getByRole("status", { name: "Connected" }).first().waitFor();
        await dm.locator(".konvajs-content").first().waitFor();
        await pressFit(dm);
        await pickTool(dm, "Pin");
        const pane = await openPinPane();
        const name = `The ferryman did it, ${at}`;
        await pane.getByLabel("Pin label").fill(name);
        const done = pane.getByRole("button", { name: "Done" });
        await dmOffline(true);
        await done.click();
        await pane.locator('button[aria-busy="true"]', { hasText: "Done" }).waitFor();
        const { rev: _rev, ...stored } = dmSocket.state!.pins[run.pinId]!;
        await sam!.send({ t: "pin.put", pin: { ...stored, visibility: "all" }, only: ["visibility"] });
        await dmOffline(false);
        const line = pane.getByRole("alert").getByText(`Not saved. Another change to this pin came first. Every player will see “${name}”. Click Done again to save it.`, { exact: true });
        await line.waitFor({ timeout: 30_000 });
        await pane.getByText("Who will see it: Every player").waitFor();
        assert.equal(await pane.getByLabel("Pin label").inputValue(), name, "what was typed stays");
        assert.equal(await hasFocus(done), true, "the focus stays on Done");
        await shots.take(dm, `notes-pin-crossed-${at}`);
        const [box, button, frame] = [await line.boundingBox(), await done.boundingBox(), await pane.boundingBox()];
        if (box!.y < frame!.y || box!.y + box!.height > button!.y) lines.push(`${at}: the refusal stands at ${box!.y} to ${box!.y + box!.height}, in a pane from ${frame!.y} with Done at ${button!.y}`);
        lines.push(...alignmentLines(await measureAlignment(pane), `the refused pin pane at ${at}`));
        await playerHasAll();
        assert.equal(playerSocket.everSaw(name), false, "the player received the name before the DM agreed");
        await dm.waitForTimeout(PRESS_AGAIN_MS);
        await done.click();
        await pane.waitFor({ state: "detached" });
        await waitFor("the name for the player", () => playerSocket.state?.pins[run.pinId]?.label === name || null);
      }
    }
    await dm.evaluate(() => localStorage.removeItem("rvtt.uiScale"));
    await dm.setViewportSize({ width: 1280, height: 800 });
    await reopenRoom(dm);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    dmConsole.expectSocketFailures = false;
    assert.deepEqual(lines, []);
  });

  test("two-at-once-d7. a save refused after its pane was closed says so in a notice", async () => {
    await samChanges({ visibility: "dm", label: "Ferry" });
    await pressFit(dm);
    await pickTool(dm, "Pin");
    const pane = await openPinPane();
    await pane.getByLabel("Pin label").fill("A name nobody reads");
    await dmOffline(true);
    await pane.getByRole("button", { name: "Done" }).click();
    await pane.locator('button[aria-busy="true"]', { hasText: "Done" }).waitFor();
    await dm.keyboard.press("Escape");
    await pane.waitFor({ state: "detached" });
    const { rev: _rev, ...stored } = dmSocket.state!.pins[run.pinId]!;
    await sam!.send({ t: "pin.put", pin: { ...stored, visibility: "all" }, only: ["visibility"] });
    await dmOffline(false);
    await dm.locator("[data-toast]").filter({ hasText: "The pin was not saved. Another change to this pin came first." }).waitFor({ timeout: 30_000 });
    await playerHasAll();
    assert.equal(playerSocket.everSaw("A name nobody reads"), false);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    dmConsole.expectSocketFailures = false;
  });

  test("two-at-once-d1. a light, a stamp, a label and a pin dragged without a connection keep what Sam changed of them meanwhile, and Undo takes back the drag alone", async () => {
    const sceneId = dmSocket.you!.sceneId!;
    // Clear of the notices at the top of the map.
    const at = { light: { x: 3, y: 8 }, stamp: { x: 6, y: 8 }, label: { x: 10, y: 8 }, pin: { x: 14, y: 8 } };
    const light = { id: uuidv7(), ...at.light, bright: 20, dim: 20, on: true, walls: true, label: "Torch" };
    const stamp = { id: uuidv7(), ...at.stamp, art: { key: "barrel" }, w: 1, h: 1, rotation: 0, z: 1, visibility: "all" as const };
    const label = { ...at.label, text: "Cellar", size: 1.1 };
    const pin = { id: uuidv7(), sceneId, ...at.pin, label: "Ladder", color: "#f7df00", visibility: "all" as const };
    const labelId = uuidv7();
    await sam!.send({ t: "build.lights", sceneId, put: [light] });
    await sam!.send({ t: "build.stamps", sceneId, put: [stamp] });
    await sam!.send({ t: "build.label", sceneId, labelId, label });
    await sam!.send({ t: "pin.put", pin });
    const now = () => {
      const { lights, stamps, labels, pins } = dmSocket.state!;
      return { light: lights[light.id], stamp: stamps[stamp.id], label: labels[labelId], pin: pins[pin.id] };
    };
    await waitFor("Sam's four things for the DM", () => Object.values(now()).every(Boolean) || null);
    await pressFit(dm);

    /** Drags each thing two squares down, in its own mode, held by its middle. A pin stands over its point, so it is held by its marker. */
    const dragAll = async () => {
      await pickTool(dm, "Map builder");
      for (const [mode, from] of [["Lights", at.light], ["Stamp", at.stamp], ["Label", { x: at.label.x + 0.2, y: at.label.y }]] as const) {
        await pickOption(dm, "Map builder", "Builder mode", mode);
        await dragWorld(dm, from, { x: from.x, y: from.y + 2 });
      }
      await pickTool(dm, "Pin");
      const head = 14 / (await restingCamera(dm)).scale;
      await dragWorld(dm, { x: at.pin.x, y: at.pin.y - head }, { x: at.pin.x, y: at.pin.y - head + 2 });
    };
    // The builder's options load as it is first picked, which takes a connection.
    await pickTool(dm, "Map builder");
    await pickOption(dm, "Map builder", "Builder mode", "Lights");
    await dmOffline(true);
    await dragAll();
    await sam!.send({ t: "build.lights", sceneId, put: [{ ...light, on: false }], only: ["on"] });
    await sam!.send({ t: "build.stamps", sceneId, put: [{ ...stamp, rotation: 90 }], only: ["rotation"] });
    await sam!.send({ t: "build.label", sceneId, labelId, label: { ...label, text: "Crypt" }, only: ["text"] });
    await sam!.send({ t: "pin.put", pin: { ...pin, label: "Rope" }, only: ["label"] });
    await dmOffline(false);
    const held = await waitFor("the four drags in the room", () => (Object.values(now()).every((thing) => thing && Math.abs(thing.y - 10) <= 0.5) ? now() : null), 30_000);
    assert.deepEqual([held.light!.on, held.stamp!.rotation, held.label!.text, held.pin!.label], [false, 90, "Crypt", "Rope"]);
    await shots.take(dm, "notes-two-at-once-dragged");

    await dm.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    dmConsole.expectSocketFailures = false;
    await undoSetup(dm);
    await waitFor("the pin back where it was", () => Math.abs(now().pin!.y - at.pin.y) < 0.01 || null);
    assert.equal(now().pin!.label, "Rope");
    for (const name of ["label", "stamp", "light"] as const) {
      await untilReady(playControl(dm, "undo"), `Undo of the ${name}'s drag`);
      await playControl(dm, "undo").click();
      await waitFor(`the ${name} back where it was`, () => Math.abs(now()[name]!.y - at[name].y) < 0.01 || null);
    }
    assert.deepEqual([now().light!.on, now().stamp!.rotation, now().label!.text], [false, 90, "Crypt"]);
  });

  test("two-at-once-d8. a stamp and a pin that Sam hides as the DM drags them without a connection stay hidden, and the player gets nothing of them, also as the pin's drag is undone", async () => {
    const sceneId = dmSocket.you!.sceneId!;
    const at = { x: 20, y: 8 };
    const stamp = { id: uuidv7(), ...at, art: { key: "barrel" }, w: 1, h: 1, rotation: 0, z: 2, visibility: "all" as const };
    const pin = { id: uuidv7(), sceneId, x: 24, y: 8, label: "Trapdoor", color: "#f7df00", visibility: "all" as const };
    await sam!.send({ t: "build.stamps", sceneId, put: [stamp] });
    await sam!.send({ t: "pin.put", pin });
    await waitFor("both for the player", () => (playerSocket.state?.pins[pin.id] && playerSocket.state.stamps[stamp.id] ? true : null));
    await dmOffline(true);
    await pickTool(dm, "Map builder");
    await pickOption(dm, "Map builder", "Builder mode", "Stamp");
    await dragWorld(dm, at, { x: at.x, y: at.y + 2 });
    await pickTool(dm, "Pin");
    const head = 14 / (await restingCamera(dm)).scale;
    await dragWorld(dm, { x: pin.x, y: pin.y - head }, { x: pin.x, y: pin.y - head + 2 });
    await sam!.send({ t: "build.stamps", sceneId, put: [{ ...stamp, visibility: "dm" }], only: ["visibility"] });
    await sam!.send({ t: "pin.put", pin: { ...pin, visibility: "dm" }, only: ["visibility"] });
    await playerHasAll();
    assert.deepEqual([playerSocket.state?.pins[pin.id], playerSocket.state?.stamps[stamp.id]], [undefined, undefined]);
    const hidden = playerSocket.received.length;
    await dmOffline(false);
    const now = () => ({ stamp: dmSocket.state!.stamps[stamp.id]!, pin: dmSocket.state!.pins[pin.id]! });
    await waitFor("both drags in the room", () => (Object.values(now()).every((thing) => Math.abs(thing.y - 10) <= 0.5) ? true : null), 30_000);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    dmConsole.expectSocketFailures = false;
    await undoSetup(dm);
    await waitFor("the pin back where it was", () => Math.abs(now().pin.y - pin.y) < 0.01 || null);
    assert.deepEqual([now().stamp.visibility, now().pin.visibility], ["dm", "dm"]);
    await playerHasAll();
    assert.equal(playerSocket.received.slice(hidden).some((frame) => frame.includes(pin.id) || frame.includes(stamp.id)), false, "a drag showed the player what Sam hid");
  });

  test("two-at-once-d2. a light that Sam deletes as the DM drags it stays deleted, and the page says so, before the lift or after it", async () => {
    const sceneId = dmSocket.you!.sceneId!;
    await pickTool(dm, "Map builder");
    await pickOption(dm, "Map builder", "Builder mode", "Lights");
    const light = { x: 17, y: 10, bright: 20, dim: 20, on: true, walls: true, label: "Torch" };
    for (const offline of [false, true]) {
      const id = uuidv7();
      await sam!.send({ t: "build.lights", sceneId, put: [{ ...light, id }] });
      await waitFor("the light for the DM", () => dmSocket.state!.lights[id] ?? null);
      const [from, to] = [await pagePoint(dm, light), await pagePoint(dm, { x: 17, y: 13 })];
      await assertCanvasAt(dm, from);
      if (offline) await dmOffline(true);
      await dm.mouse.move(from.x, from.y);
      await dm.mouse.down();
      await dm.mouse.move(to.x, to.y, { steps: 6 });
      await sam!.send({ t: "build.lights", sceneId, remove: [id] });
      if (!offline) await waitFor("the light gone for the DM", () => (dmSocket.state!.lights[id] ? null : true));
      await dm.mouse.up();
      if (offline) await dmOffline(false);
      const said = dm.locator("[data-toast]").filter({ hasText: "That light was deleted." });
      await said.waitFor({ timeout: 30_000 });
      assert.equal(dmSocket.state!.lights[id], undefined);
      if (!offline) await said.waitFor({ state: "detached", timeout: 15_000 });
    }
    await dm.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    dmConsole.expectSocketFailures = false;
  });

  test("two-at-once-d4. a name typed for a light is told of as Sam deletes the light, and not as the DM does", async () => {
    const sceneId = dmSocket.you!.sceneId!;
    await pickTool(dm, "Map builder");
    await pickOption(dm, "Map builder", "Builder mode", "Lights");
    const told = dm.locator("[data-toast]").filter({ hasText: "Not saved: the name typed for the light Torch. The light was deleted." });
    for (const by of ["the DM", "Sam"]) {
      const light = { id: uuidv7(), x: 26, y: 14, bright: 20, dim: 20, on: true, walls: true, label: "Torch" };
      await sam!.send({ t: "build.lights", sceneId, put: [light] });
      await waitFor("the light for the DM", () => dmSocket.state!.lights[light.id] ?? null);
      const at = await pagePoint(dm, light);
      await assertCanvasAt(dm, at);
      await dm.mouse.click(at.x, at.y);
      const pane = dm.getByRole("dialog", { name: "Edit light" });
      await pane.getByRole("textbox", { name: "Name" }).fill("Brazier by the altar");
      if (by === "Sam") await sam!.send({ t: "build.lights", sceneId, remove: [light.id] });
      else {
        await pane.getByRole("button", { name: "Delete" }).click();
        await dm.waitForTimeout(PRESS_AGAIN_MS);
        await pane.getByRole("button", { name: /Delete/ }).click();
      }
      await pane.waitFor({ state: "detached" });
      await waitFor("the light gone", () => (dmSocket.state!.lights[light.id] ? null : true));
      if (by === "Sam") await told.waitFor();
      else {
        await dm.waitForTimeout(300);
        assert.equal(await dm.locator("[data-toast]").filter({ hasText: "The light was deleted" }).count(), 0);
      }
    }
  });

  test("5. Back from a page the player had not read returns focus to its row, which no longer says New (DATA-01)", async () => {
    const pageId = uuidv7();
    await otherDevice!.send({ t: "journal.create", page: { id: pageId, title: "Town crier", access: "all", blocks: [{ id: "crierblock01", text: "The ferry is shut until the flood goes down." }] } });
    await waitFor("the new page for the player", () => playerSocket.state?.journal[pageId] ?? null);
    await openPhonePanel(player, "Journal");
    const row = player.getByRole("button", { name: /^Town crier/ });
    await row.getByText("New", { exact: true }).waitFor();

    const f = await openAndBack(player, row);
    assert.deepEqual([f.tag, f.opener, f.name], ["button", `journal-${pageId}`, "Town crier"], "focus is on the page's row, its New tag gone");
    await shots.take(player, "notes-back-to-read-row");
  });

  test("6. of two pages with one title, Back returns focus to the one the player opened (DATA-01)", async () => {
    const ids = [uuidv7(), uuidv7()];
    for (const [i, id] of ids.entries()) {
      await otherDevice!.send({ t: "journal.create", page: { id, title: "Rumors", access: "all", blocks: [{ id: `rumorblock0${i}`, text: `Rumor number ${i + 1}.` }] } });
    }
    await waitFor("both pages for the player", () => ids.every((id) => playerSocket.state?.journal[id]) || null);
    const rows = player.getByRole("button", { name: /^Rumors/ });
    await rows.nth(1).waitFor();

    let f = await openAndBack(player, rows.nth(0));
    assert.equal(await hasFocus(rows.nth(0)), true, `the first row has focus, not ${f.opener ?? `<${f.tag}> ${f.name}`}`);
    // Only the second still says New now. Found by name and place, Back from it went to the first, since both read "Rumors" once it is read.
    await rows.nth(1).getByText("New", { exact: true }).waitFor();
    f = await openAndBack(player, rows.nth(1));
    assert.equal(await hasFocus(rows.nth(1)), true, `the second row has focus, not ${f.opener ?? `<${f.tag}> ${f.name}`}`);
    assert.ok(ids.some((id) => f.opener === `journal-${id}`), "it carries its page's id");
  });

  test("7. Back from a page the DM renamed returns focus to its row under the new title, moved in the list (DATA-01)", async () => {
    const pageId = uuidv7();
    await otherDevice!.send({ t: "journal.create", page: { id: pageId, title: "Ferry toll", access: "dm", blocks: [] } });
    await waitFor("the page in the DM's state", () => dmSocket.state?.journal[pageId] ?? null);
    await openSideTab(dm, "Journal");
    // Where a row stands in the Journal, by the start of its text.
    const place = async (title: string) => (await dm.getByRole("tabpanel").getByRole("button").evaluateAll((els) => els.map((el) => el.textContent ?? ""))).findIndex((text) => text.startsWith(title));
    const row = dm.getByRole("button", { name: /^Ferry toll/ });
    await row.waitFor();
    assert.ok((await place("Ferry toll")) < (await place("Rumors")), "Ferry toll comes before the Rumors");

    await row.focus();
    await dm.keyboard.press("Enter");
    await dm.getByRole("heading", { name: "Ferry toll", exact: true }).waitFor();
    await dm.getByRole("button", { name: "Edit", exact: true }).click();
    const editor = dm.getByRole("dialog", { name: "Edit Ferry toll" });
    await editor.getByLabel("Title", { exact: true }).fill("Toll at the ferry");
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await editor.waitFor({ state: "detached" });
    await dm.getByRole("heading", { name: "Toll at the ferry", exact: true }).waitFor();

    const back = dm.getByRole("button", { name: "Back to Journal" });
    await back.focus();
    await dm.keyboard.press("Enter");
    await back.waitFor({ state: "detached" });
    const f = await focusedOn(dm);
    assert.ok(f.tag === "button" && f.name.startsWith("Toll at the ferry"), `the renamed row has focus, not <${f.tag}> ${f.name}`);
    assert.equal(f.opener, `journal-${pageId}`, "it carries its page's id");
    assert.ok((await place("Toll at the ferry")) > (await place("Rumors")), "the rename moved the row past the Rumors");
    await shots.take(dm, "notes-back-to-renamed-row");
  });

  test("8. on a computer, a page deleted from inside it gives focus to the page that took its place in the list, not the page body (DATA-01)", async () => {
    const pageId = uuidv7();
    await otherDevice!.send({ t: "journal.create", page: { id: pageId, title: "Lost letter", access: "dm", blocks: [] } });
    await waitFor("the page in the DM's state", () => dmSocket.state?.journal[pageId] ?? null);
    await openSideTab(dm, "Journal");
    await dm.getByRole("button", { name: /^Lost letter/ }).focus();
    await dm.keyboard.press("Enter");
    await dm.getByRole("heading", { name: "Lost letter", exact: true }).waitFor();
    await deletePage(dm);
    await dm.getByRole("button", { name: "Back to Journal" }).waitFor({ state: "detached" });
    await waitFor("the page gone from the DM's state", () => (dmSocket.state?.journal[pageId] ? null : true));
    // The list stands where the page stood, and Rumors comes right after Lost letter in it.
    const f = await focusedOn(dm);
    assert.ok(f.tag === "button" && f.name.startsWith("Rumors"), `focus is on the next page's row, not <${f.tag}> ${f.name}`);
  });

  test("9. no page logged an error or a warning", () => {
    for (const c of [dmConsole, playerConsole]) {
      assert.deepEqual(c.errors, [], `${c.label} logged errors`);
      assert.deepEqual(c.warnings, [], `${c.label} logged warnings`);
    }
  });
});
