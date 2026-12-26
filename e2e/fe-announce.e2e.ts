import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { DEFAULT_SNAPSHOT_BUDGET } from "../server/rooms/budgets.ts";
import { ConsoleWatch, forgetChecks, OpSocket, openSideTab, Shots, sideTabName, SocketWatch, sleep, startServer, tapCell, touchSwipe, waitFor, type Server } from "./harness.ts";
import { previewAs } from "./helpers/groups.ts";

/**
 * The room's spoken updates (fresh-eyes announce, FE-21 and FE-10), on the
 * real server serving the production build. Dana the DM at a desk, Pat on a
 * phone playing Thistle. The room holds Thistle, a goblin everyone sees
 * and a goblin only the DM sees. Each page's voices are read as a screen
 * reader hears them: every change of the room's polite region and of the
 * alert region, with whether it spoke from inside a modal.
 * - fa-1: the map's focus target describes the scene, and Dana's three arrow presses on the goblin say one line, where it ends.
 * - fa-2: the hidden goblin's moves and hits reach Dana's voice and never Pat's.
 * - fa-3: 7 damage to the goblin is said on both pages as the Log reads it.
 * - fa-3b: Dana closes "Request a roll" while it sends: the toast raised in that very handler is said in the room, once.
 * - fa-4: Thistle drops while Search is open on Pat's phone: the alert speaks inside Search, the notice shows once it closes, OK takes it away with focus on the map, and a reload keeps it away.
 * - fa-4b: the other modals: Pat's shortcut list, his alerts open over the screen, his very short sheet, where OK leaves focus on its title, and Search over a sheet that turns modal under it.
 * - fa-4c: Sam, another player, hears the Log's line and gets no notice.
 * - fa-4d: a fall behind a blackout speaks and shows once it lifts.
 * - fa-4e: a heal from 0 HP says the HP line and the toast, each read a frame after it came.
 * - fa-4f: on the smallest phone the notice covers no title, Close or first control of an open sheet, and its Close takes a tap.
 * - fa-4i: beside a sideways sheet in a fight on a small phone the notice's first sentence shows whole, and More keeps OK and Less over the toolbar.
 * - fa-4g: a toast already up, and the DM's roll request on the smallest phone, never cover the notice's OK or the Death save card it pushes down.
 * - fa-4j: a notice that comes while a tall roll request stands over the bars leaves its total and Send in view.
 * - fa-4k: a notice that comes and goes over a roll request for three characters leaves the third one's Total, typed in or only scrolled to, where it was.
 * - fa-4l: in an upright sheet on the two narrowest layouts, in and out of a fight, the notice's OK shows whole with no scroll and the panel keeps its body.
 * - fa-4m: with a request scrolled by touch to a later character, or only opened, a fall moves nothing under the finger, and the tap it aimed reaches the control it aimed at.
 * - fa-4n: More on the notice in an upright sheet shows OK whole at once, and where a fight at 200% leaves it no room a finger's swipe on its words brings OK into view.
 * - fa-4h: focus on the notice's OK stays there as a roll request comes and goes, and as the notice moves into a sheet and out of it.
 * - fa-2b: nothing hidden is spoken while Dana views as Pat, nor after she leaves.
 * - fa-5: with Say token moves off, Dana hears no move and still hears hits.
 * - fa-6: a reload after moves and hits says nothing, and no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus seven, one file after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 7;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-announce-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let samContext: BrowserContext;
let dm: Page;
let pat: Page;
let sam: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const dmConsole = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");

const run = {
  roomId: "",
  roomName: `E2E fe announce ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  bounds: { w: 24, h: 16 },
  password: "",
  patId: "",
  thistle: uuidv7(),
  tThistle: uuidv7(),
  goblin: uuidv7(),
  hidden: uuidv7(),
  moss: uuidv7(),
  tMoss: uuidv7(),
};

function actor(hp: number, cur = hp) {
  return { hp: { cur, max: hp, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

type Heard = { region: "room" | "alert"; text: string; inModal: boolean };

/** Starts recording what the page's voices say, as a screen reader hears each change. */
async function listen(page: Page): Promise<void> {
  await page.evaluate(`(() => {
    globalThis.__heardStop?.();
    const heard = [];
    globalThis.__heard = heard;
    const last = new Map();
    const look = () => {
      for (const el of document.querySelectorAll("[data-rvtt-voice], [data-rvtt-alert-voice]")) {
        const text = (el.textContent ?? "").trim();
        if (text === (last.get(el) ?? "")) continue;
        last.set(el, text);
        if (text !== "") heard.push({ region: el.hasAttribute("data-rvtt-alert-voice") ? "alert" : "room", text, inModal: el.closest("dialog[open], [aria-modal='true']") !== null });
      }
    };
    const observer = new MutationObserver(look);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    globalThis.__heardStop = () => observer.disconnect();
  })()`);
}

/**
 * Starts reading the page's room voice once a frame, keeping the words that
 * still stood a frame later. The mutation list above hears words that were
 * wiped within the frame that brought them, which no screen reader does.
 */
async function sample(page: Page): Promise<void> {
  await page.bringToFront();
  await page.evaluate(`(() => {
    const stood = [];
    globalThis.__stood = stood;
    let node = null, was = "";
    const look = () => {
      if (globalThis.__stood !== stood) return;
      const el = document.querySelector("[data-rvtt-voice]");
      const now = el?.firstElementChild ?? null;
      const text = (now?.textContent ?? "").trim();
      const last = stood.at(-1);
      if (text !== "" && now === node && text === was && last?.node !== now) stood.push({ node: now, text, inModal: el.closest("dialog[open], [aria-modal='true']") !== null });
      node = now;
      was = text;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  })()`);
}

async function stood(page: Page): Promise<{ text: string; inModal: boolean }[]> {
  return page.evaluate(() => ((globalThis as unknown as { __stood?: { text: string; inModal: boolean }[] }).__stood ?? []).map(({ text, inModal }) => ({ text, inModal })));
}

async function heard(page: Page): Promise<Heard[]> {
  return page.evaluate(() => (globalThis as unknown as { __heard?: Heard[] }).__heard ?? []);
}

function spoken(list: readonly Heard[], region: Heard["region"] = "room"): string[] {
  return list.filter((h) => h.region === region).map((h) => h.text);
}

/** Joins the room as a new player over HTTP, whose cookies the context's pages share. */
async function enter(context: BrowserContext, name: string, color: string): Promise<string> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

/** Thistle whole again, with no notice left on Pat's page. */
async function standUp(): Promise<void> {
  await ops.send({ t: "actor.hp", target: { characterId: run.thistle }, change: { kind: "heal", amount: 12 } } as never);
  await waitFor("Thistle up on Pat's page", () => (patSocket.state?.characters[run.thistle]?.actor.life === "alive" ? true : null));
  await notice().waitFor({ state: "detached" });
}

async function fall(): Promise<void> {
  await ops.send({ t: "actor.hp", target: { characterId: run.thistle }, change: { kind: "damage", amount: 12 } } as never);
}

const notice = () => pat.locator("[data-rvtt-life-notice]");
const DYING = "Thistle is dying. Thistle has 0 HP and is unconscious. Healing brings Thistle back.";

/** The one alert Pat's page speaks after `fall`, from inside the modal open over the room. */
async function alertInside(what: string): Promise<void> {
  const alert = await waitFor(`the alert inside ${what}`, async () => (await heard(pat)).find((h) => h.region === "alert") ?? null);
  assert.deepEqual(alert, { region: "alert", text: DYING, inModal: true }, what);
  await sleep(300);
  assert.equal(spoken(await heard(pat), "alert").length, 1, `${what}: the alert spoke twice`);
}

/** When each of Pat's room sockets opened: each takes a snapshot from their session's budget (server/rooms/budgets.ts). */
const patSnapshots: number[] = [];
/** The test notes a socket a little before the server counts its snapshot, so an entry leaves the server's window this much later. */
const SNAPSHOT_SLACK_MS = 2_000;

/**
 * Waits until one more of Pat's loads fits their session's snapshot budget,
 * 20 a minute. The steps that load the room for each size kept it over that
 * budget for 27 s, and at 30 s the server takes it for abuse and closes every
 * socket of the session.
 */
async function underSnapshotBudget(): Promise<void> {
  const { windowMs, sessionCount } = DEFAULT_SNAPSHOT_BUDGET;
  for (;;) {
    const live = patSnapshots.filter((t) => t > Date.now() - windowMs - SNAPSHOT_SLACK_MS);
    if (live.length < sessionCount) return;
    await sleep(live[0]! + windowMs + SNAPSHOT_SLACK_MS - Date.now());
  }
}

/** Pat's page at a size and interface size, loaded afresh. */
async function patAt(size: { width: number; height: number }, scale: number): Promise<void> {
  await pat.setViewportSize(size);
  await pat.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await forgetChecks(pat);
  await underSnapshotBudget();
  await pat.reload();
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await pat.locator(".konvajs-content").first().waitFor();
  await sleep(300);
}

async function patsPanel(name: RegExp): Promise<void> {
  await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await pat.getByRole("region", { name: "Panels" }).getByRole("button", { name }).click();
  await pat.locator("dialog[data-rvtt-sheet][open]").waitFor();
}

const patsLog = () => patsPanel(/^Chat/);

/** What of the open sheet's title, header buttons and first body control something else lies over, by its middle, and the body's height in layout px. */
async function sheetCovered(page: Page): Promise<{ covered: string[]; checked: number; body: number }> {
  return page.evaluate(`(() => {
    const sheet = document.querySelector("dialog[data-rvtt-sheet][open]");
    const body = sheet.querySelector("[data-pane-body]");
    const shown = (el) => el.getBoundingClientRect().width > 4 && el.getBoundingClientRect().height > 4;
    const header = [...sheet.querySelectorAll("button, h1, h2, h3")].filter((el) => !body.contains(el) && !el.closest("[data-rvtt-modal-notices]") && shown(el));
    const first = [...body.querySelectorAll("button, input, select, a[href]")].filter(shown).slice(0, 1);
    const all = [...header, ...first];
    const covered = all.filter((el) => {
      if (body.contains(el)) el.scrollIntoView({ block: "nearest" });
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !(top && (el.contains(top) || top.closest("label")?.contains(el)));
    });
    return { covered: covered.map((el) => el.getAttribute("aria-label") ?? el.textContent), checked: all.length, body: body.clientHeight };
  })()`);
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
  assert.ok(match, `DM link looks wrong: ${link}`);
  run.roomId = match[1]!.replace("-", "");
  await dm.getByLabel("I saved my DM link").check();
  await dm.getByRole("button", { name: "Continue to the room" }).click();
  await waitFor("the DM's snapshot", () => dmSocket.state);
  run.sceneId = dmSocket.state!.meta.playerSceneId!;

  run.patId = await enter(patContext, "Pat", "#30a46c");

  const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
  ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Cave", bounds: run.bounds, fogEnabled: false } });
  await ops.send({ t: "character.create", character: { id: run.thistle, name: "Thistle", size: "medium", ownerIds: [run.patId], actor: actor(12) } });
  const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", ...extra } }) as const;
  await ops.send(token(run.tThistle, { kind: "pc", name: "Thistle", x: 2, y: 2, visibility: "all", disposition: "ally", actor: { ref: run.thistle } }) as never);
  await ops.send({ t: "character.create", character: { id: run.moss, name: "Moss", size: "medium", ownerIds: [run.patId], actor: actor(20) } });
  await ops.send(token(run.tMoss, { kind: "pc", name: "Moss", x: 20, y: 13, visibility: "all", disposition: "ally", actor: { ref: run.moss } }) as never);
  await ops.send(token(run.goblin, { kind: "monster", name: "Goblin", x: 3, y: 4, visibility: "all", disposition: "hostile", hpVisibility: "exact", actor: { inline: actor(10) } }) as never);
  await ops.send(token(run.hidden, { kind: "monster", name: "Zorvath", x: 15, y: 10, visibility: "dm", disposition: "hostile", actor: { inline: actor(30) } }) as never);

  await pat.goto(`${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("the goblin on Pat's map", () => patSocket.state?.tokens[run.goblin]);
  await waitFor("Zorvath on Dana's map", () => dmSocket.state?.tokens[run.hidden]);
  await dm.locator(".konvajs-content").first().waitFor();
}

describe("fe-announce: the room's spoken updates", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    samContext = await browser.newContext({ viewport: DESK });
    dm = await dmContext.newPage();
    sam = await samContext.newPage();
    pat = await patContext.newPage();
    pat.on("websocket", (ws) => {
      if (new URL(ws.url()).pathname === "/ws") patSnapshots.push(Date.now());
    });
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

  test("fa-1. the map's focus target describes Cave, and three arrow presses on the goblin say one line, where it ends", async () => {
    await join();
    const target = dm.locator("main [role='img'][aria-label='Map']");
    const describedBy = (await target.getAttribute("aria-describedby")) ?? "";
  const described = ((await dm.locator(`[id="${describedBy}"]`).textContent()) ?? "").trim();
    assert.match(described, /^Cave\. 24 by 16 squares, columns A to X from left to right and rows 1 to 16 from top to bottom\. The Outliner \(\/\) lists what is on it\.$/);
    await tapCell(dm, run.bounds, { x: 3, y: 4 });
    await dm.getByRole("dialog", { name: "Goblin actions" }).waitFor();
    await listen(dm);
    for (let i = 0; i < 3; i++) {
      await dm.keyboard.press("ArrowRight");
      await sleep(120);
    }
    await waitFor("the goblin at G5", () => (dmSocket.state?.tokens[run.goblin]?.x === 6 ? true : null));
    await waitFor("the move said", async () => (spoken(await heard(dm)).length > 0 ? true : null));
    await sleep(900);
    assert.deepEqual(spoken(await heard(dm)), ["Goblin moved to G5."]);
    await shots.take(dm, "fa-1-moved");
  });

  test("fa-2. the hidden creature's moves and hits are Dana's to hear, never Pat's", async () => {
    await listen(dm);
    await listen(pat);
    await ops.send({ t: "token.move", tokenId: run.hidden, x: 16, y: 10 } as never);
    await ops.send({ t: "actor.hp", target: { tokenId: run.hidden }, change: { kind: "damage", amount: 4 } } as never);
    await waitFor("Dana hears Zorvath", async () => (spoken(await heard(dm)).join(" ").includes("Zorvath moved to Q11.") ? true : null));
    assert.ok(spoken(await heard(dm)).some((t) => t.startsWith("The DM applied 4 damage to Zorvath")));
    await sleep(900);
    const pats = (await heard(pat)).map((h) => h.text).join(" | ");
    assert.ok(!pats.includes("Zorvath") && !/Q11/.test(pats), `Pat heard the hidden creature: ${pats}`);
  });

  test("fa-3. 7 damage to the goblin is said on both pages as each Log reads it", async () => {
    await listen(dm);
    await listen(pat);
    await ops.send({ t: "actor.hp", target: { tokenId: run.goblin }, change: { kind: "damage", amount: 7 } } as never);
    for (const page of [dm, pat]) await waitFor("the hit said", async () => (spoken(await heard(page)).some((t) => t.includes("The DM applied 7 damage to Goblin")) ? true : null));
    assert.ok(spoken(await heard(dm)).includes("The DM applied 7 damage to Goblin, 3/10 left."));
  });

  test("fa-3b. a toast raised in the handler that closes its dialog is said in the room, once", async () => {
    await dm.getByRole("button", { name: "Ask the party" }).first().click();
    const sheet = dm.getByRole("dialog", { name: "Request a roll" });
    await sheet.waitFor();
    await sheet.getByRole("radiogroup", { name: "Ability check" }).getByRole("radio", { name: "Strength" }).click();
    // What the opening said is past, so only the close speaks.
    await sleep(400);
    await sample(dm);
    const closed = await sheet.evaluate(async (node) => {
      type El = { textContent: string | null; click(): void; querySelector(s: string): El | null };
      const buttons = () => [...(node as unknown as { querySelectorAll(s: string): Iterable<El> }).querySelectorAll("button")];
      // By the words it shows: beside them it keeps an unseen copy that holds the width for its spinner.
      const showing = (words: string) => buttons().find((b) => b.querySelector(":not([aria-hidden]) > [data-words]")?.textContent === words);
      showing("Send")!.click();
      // One task, for the sheet to draw itself sending: the server's answer takes longer.
      await new Promise((r) => setTimeout(r, 0));
      const close = showing("Close");
      close?.click();
      return close !== undefined;
    });
    assert.ok(closed, "the sheet was not sending, so this case shows nothing");
    await sheet.waitFor({ state: "detached" });
    await waitFor("the toast said", async () => ((await stood(dm)).some((s) => s.text.includes("The request is still sending.")) ? true : null));
    await sleep(500);
    const said = (await stood(dm)).filter((s) => s.text.includes("The request is still sending."));
    assert.deepEqual(said.map((s) => s.inModal), [false], "said once, in the room");
    const rolls = await waitFor("the request", () => {
      const ids = Object.keys(dmSocket.state?.rolls ?? {});
      return ids.length > 0 ? ids : null;
    });
    await ops.send({ t: "roll.close", rollIds: rolls } as never);
    await pat.locator('[aria-label="The DM asks for a roll"]').first().waitFor({ state: "detached" });
  });

  test("fa-4. Thistle drops while Search is open: the alert speaks inside it, the notice shows once it closes, OK leaves focus on the map, and a reload keeps it away", async () => {
    await listen(pat);
    await pat.keyboard.press("Control+k");
    const search = pat.locator("dialog[data-search-sheet]");
    await search.waitFor();
    await listen(pat);
    await ops.send({ t: "actor.hp", target: { characterId: run.thistle }, change: { kind: "damage", amount: 12 } } as never);
    const alert = await waitFor("the alert", async () => (await heard(pat)).find((h) => h.region === "alert") ?? null);
    assert.equal(alert.text, "Thistle is dying. Thistle has 0 HP and is unconscious. Healing brings Thistle back.");
    assert.ok(alert.inModal, "the alert spoke from behind Search, where a screen reader does not hear it");
    assert.ok(!spoken(await heard(pat)).some((t) => t.includes("Thistle is dying")), "Pat heard her own life line besides the notice");
    // Past the moment in which an alert follows its region (Voice.tsx CARRY_MS), as a reader who heard it would be.
    await sleep(400);
    await pat.keyboard.press("Escape");
    await search.waitFor({ state: "detached" });
    const notice = pat.locator("[data-rvtt-life-notice]");
    await notice.waitFor();
    assert.match(await notice.innerText(), /Thistle is dying\./);
    await shots.take(pat, "fa-4-notice-phone");
    await sleep(400);
    assert.equal((await heard(pat)).filter((h) => h.region === "alert").length, 1, "the notice spoke again as it showed");
    await notice.getByRole("button", { name: "OK: Thistle is dying.", exact: true }).click();
    await notice.waitFor({ state: "detached" });
    assert.equal(await pat.evaluate<string | null>(`document.activeElement?.getAttribute("aria-label") ?? null`), "Map", "OK left focus off the map's focus target");
    await pat.reload();
    await pat.getByRole("status", { name: "Connected" }).first().waitFor();
    await listen(pat);
    await sleep(1200);
    assert.equal(await notice.count(), 0, "the notice came back after a reload");
    assert.deepEqual((await heard(pat)).filter((h) => h.region === "alert"), []);
    await ops.send({ t: "actor.hp", target: { characterId: run.thistle }, change: { kind: "heal", amount: 5 } } as never);
    await waitFor("the back on feet toast said", async () => (spoken(await heard(pat)).some((t) => t.includes("Thistle is back on their feet.")) ? true : null));
  });

  test("fa-2b. while Dana views as Pat, nothing hidden is spoken anywhere on her page, and nothing of it is said once she leaves", async () => {
    await openSideTab(dm, "DM");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
    await previewAs(panel, "Pat");
    const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.locator(".konvajs-content").first().waitFor();
    await listen(dm);
    await ops.send({ t: "token.move", tokenId: run.hidden, x: 18, y: 12 } as never);
    await ops.send({ t: "actor.hp", target: { tokenId: run.hidden }, change: { kind: "damage", amount: 2 } } as never);
    await waitFor("Zorvath moved on Dana's copy", () => (dmSocket.state?.tokens[run.hidden]?.x === 18 ? true : null));
    await sleep(900);
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
    await sleep(900);
    assert.deepEqual(await heard(dm), [], "a hidden creature was spoken through the preview or after it");
    await ops.send({ t: "token.move", tokenId: run.hidden, x: 17, y: 12 } as never);
    await waitFor("Dana's voice back", async () => (spoken(await heard(dm)).includes("Zorvath moved to R13.") ? true : null));
  });

  test("fa-4b. a fall speaks from inside each modal: the shortcut list, the alerts over the screen, the very short sheet, where OK leaves focus on its title, and Search over a sheet that turns modal under it", async () => {
    await patAt(PHONE, 1);
    await pat.keyboard.press("?");
    const list = pat.locator("dialog[open]");
    await list.waitFor();
    await listen(pat);
    await fall();
    await alertInside("the shortcut list");
    await pat.keyboard.press("Escape");
    await list.waitFor({ state: "detached" });
    await notice().waitFor();
    await standUp();

    // Search over a half-height sheet, then a keyboard's height of page: the sheet turns modal, and Search stands above it again.
    await patAt(PHONE, 1.3);
    await patsLog();
    await pat.keyboard.press("Control+k");
    const search = pat.locator("dialog[data-search-sheet]");
    await search.waitFor();
    await pat.setViewportSize({ width: 480, height: 320 });
    await pat.locator('dialog[data-rvtt-sheet][aria-modal="true"]').waitFor();
    await listen(pat);
    await fall();
    await alertInside("Search over the sheet");
    assert.equal(await search.locator("[data-rvtt-alert-voice]").count(), 1, "the alert voice stands in the sheet under Search");
    await pat.keyboard.press("Escape");
    await search.waitFor({ state: "detached" });
    await standUp();

    // The very short sheet itself, where the notice shows too.
    await listen(pat);
    await fall();
    await alertInside("the very short sheet");
    const sheet = pat.locator('dialog[data-rvtt-sheet][aria-modal="true"]');
    const inSheet = sheet.locator("[data-rvtt-life-notice]");
    await inSheet.waitFor();
    await shots.take(pat, "fa-4b-notice-in-sheet");
    await sheet.locator("[data-rvtt-life-notices]").getByRole("button", { name: "OK" }).click();
    await inSheet.waitFor({ state: "detached" });
    assert.match((await pat.evaluate<string | null>("document.activeElement?.textContent ?? null")) ?? "", /^Chat/, "OK left focus off the sheet's title");
    await standUp();

    // The alerts open over the screen.
    await patAt({ width: 480, height: 290 }, 1.3);
    await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Ruler" }).click();
    /** Opens the alerts over the screen with a Concentration check of `characterId`. */
    const openAlerts = async (characterId: string) => {
      await ops.send({ t: "actor.effect.add", target: { characterId }, effect: { id: uuidv7(), key: "concentrating", spell: "Bless" } } as never);
      await ops.send({ t: "actor.hp", target: { characterId }, change: { kind: "damage", amount: 1 } } as never);
      const row = pat.getByRole("button", { name: /^Concentration save/ });
      await row.waitFor();
      await row.click();
      await pat.getByRole("dialog", { name: "Alerts" }).waitFor();
      await listen(pat);
    };
    // Moss's check stays through Thistle's fall, so the alerts do too.
    await openAlerts(run.moss);
    await fall();
    await alertInside("the alerts over the screen");
    await patAt({ width: 480, height: 290 }, 1.3);
    await standUp();
    await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: "Ruler" }).click();
    // Thistle's own check goes with her fall and takes the alerts with it: the words still reach the room.
    await openAlerts(run.thistle);
    await fall();
    await pat.getByRole("dialog", { name: "Alerts" }).waitFor({ state: "detached" });
    await waitFor("the alert after the alerts closed", async () => (spoken(await heard(pat), "alert").includes(DYING) ? true : null));
    assert.equal(await pat.locator("[data-rvtt-alert-voice]").textContent(), DYING, "the alert's words went with the alerts that closed");
    await patAt(PHONE, 1);
    await standUp();
  });

  test("fa-4c. Sam, another player, hears the Log's line of Thistle's fall and gets no notice", async () => {
    await enter(samContext, "Sam", "#e5484d");
    await sam.goto(`${server.origin}/r/${run.roomId}`);
    await sam.getByRole("status", { name: "Connected" }).first().waitFor();
    await sam.locator(".konvajs-content").first().waitFor();
    await sleep(500);
    await listen(sam);
    await fall();
    await waitFor("Sam hears the fall", async () => (/Thistle.*(dying|Dying)/.test(spoken(await heard(sam)).join(" ")) ? true : null));
    assert.deepEqual(spoken(await heard(sam), "alert"), []);
    assert.equal(await sam.locator("[data-rvtt-life-notice]").count(), 0);
    await standUp();
  });

  test("fa-4d. a fall behind a blackout says nothing until it lifts, then the notice speaks once and shows, from inside the very short sheet that comes back with the room", async () => {
    await patAt({ width: 480, height: 320 }, 1.3);
    await patsLog();
    await pat.locator('dialog[data-rvtt-sheet][aria-modal="true"]').waitFor();
    await ops.send({ t: "view.blackout", blackout: true } as never);
    await pat.getByText("The DM has paused the game.").waitFor();
    await listen(pat);
    await fall();
    await waitFor("the fall on Pat's copy", () => (patSocket.state?.characters[run.thistle]?.actor.life === "dying" ? true : null));
    await sleep(700);
    assert.deepEqual(await heard(pat), [], "the fall was spoken behind the blackout");
    await ops.send({ t: "view.blackout", blackout: false } as never);
    await notice().waitFor();
    await sleep(500);
    assert.deepEqual((await heard(pat)).map((h) => [h.region, h.text]), [["alert", DYING]]);
    await patAt(PHONE, 1);
    await standUp();
  });

  test("fa-4e. a heal from 0 HP says how many HP she has and that she is up, and both stand long enough to be read", async () => {
    // A toast still showing is not raised again, and the last case ended with these very words.
    await patAt(PHONE, 1);
    await fall();
    await notice().waitFor();
    await sleep(500);
    await sample(pat);
    await ops.send({ t: "actor.hp", target: { characterId: run.thistle }, change: { kind: "heal", amount: 5 } } as never);
    await waitFor("the toast said", async () => ((await stood(pat)).some((s) => s.text.includes("Thistle is back on their feet.")) ? true : null));
    const said = (await stood(pat)).map((s) => s.text).join(" ");
    assert.match(said, /The DM healed Thistle for 5 HP, 5\/12 now\./);
    assert.equal(said.split("healed Thistle").length, 2, `the HP line was said twice: ${said}`);
    await standUp();
  });

  test("fa-4f. on the smallest phone, upright at 100% and 130% and on its side, the notice leaves the open sheet's title, Close and first control clear", async () => {
    for (const [size, scale, label] of [
      [{ width: 320, height: 568 }, 1, "upright-100"],
      [{ width: 320, height: 568 }, 1.3, "upright-130"],
      [{ width: 568, height: 320 }, 1, "sideways-100"],
    ] as const) {
      for (const panel of ["Characters", "Initiative"]) {
        const at = `${panel}, ${label}`;
        await patAt(size, scale);
        await patsPanel(new RegExp(`^${panel}`));
        await fall();
        await notice().waitFor();
        await sleep(300);
        await shots.take(pat, `fa-4f-${label}-${panel.toLowerCase()}`);
        const { covered, checked, body } = await sheetCovered(pat);
        assert.deepEqual(covered, [], `${at}: covered`);
        assert.ok(checked >= 3, `${at}: only ${checked} parts of the sheet were read`);
        assert.ok(body >= 88, `${at}: the notice left the panel ${body} px`);
        await notice().locator("xpath=ancestor::*[@data-rvtt-life-notices]").getByRole("button", { name: "OK" }).click({ trial: true });
        await pat.locator("dialog[data-rvtt-sheet][open]").getByRole("button", { name: `Close ${panel}` }).click();
        await pat.locator("dialog[data-rvtt-sheet][open]").waitFor({ state: "detached" });
        assert.equal(await notice().count(), 1, `${at}: the notice went with the sheet`);
        await standUp();
      }
    }
    await patAt(PHONE, 1);
  });

  test("fa-4g. a toast already up when the notice comes covers neither the Death save card it pushes down nor its OK, and on the smallest phone the DM's roll request leaves OK clear too", async () => {
    /** What overlaps a notice, or the Death save card where it is a toast. */
    const overlaps = () =>
      pat.evaluate<string[]>(`(() => {
        const boxes = (s) => [...document.querySelectorAll(s)].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 2 && r.height > 2);
        const meet = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        const lines = [];
        const pairs = [["[data-toast]", "[data-rvtt-life-notice]"], ["[data-toast]", '[data-alert="deathSave"]'], ['[data-alert="deathSave"]', "[data-rvtt-life-notice]"], ['[aria-label="The DM asks for a roll"]', "[data-rvtt-life-notice]"]];
        for (const [a, b] of pairs) for (const x of boxes(a)) for (const y of boxes(b)) if (meet(x, y)) lines.push(a + " over " + b + ": " + [x.top, x.bottom, y.top, y.bottom].map(Math.round).join(" "));
        return lines;
      })()`);
    const toast = pat.locator("[data-toast]").filter({ hasText: "Behind you!" });
    const whisper = async () => {
      await ops.send({ t: "log.whisper", to: [run.patId], text: "Behind you!" } as never);
      await toast.first().waitFor();
      await sleep(300);
    };
    const okTakesTap = () => notice().getByRole("button", { name: "OK" }).click({ trial: true, timeout: 3_000 });

    await patAt(PHONE, 1);
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.goblin, value: 20 }, { id: uuidv7(), tokenId: run.tMoss, value: 10 }] } as never);
    await ops.send({ t: "encounter.next" } as never);
    await ops.send({ t: "actor.hp", target: { characterId: run.moss }, change: { kind: "damage", amount: 20 } } as never);
    await notice().getByRole("button", { name: "OK" }).click();
    await notice().waitFor({ state: "detached" });
    // Loaded afresh, since the alerts keep the lower place a notice gave them.
    await patAt(PHONE, 1);
    await ops.send({ t: "encounter.next" } as never);
    const card = pat.getByRole("group", { name: "Death save for Moss" });
    await card.waitFor();
    await whisper();
    const before = (await card.boundingBox())!.y;
    await fall();
    await notice().waitFor();
    await sleep(500);
    await shots.take(pat, "fa-4g-death-save");
    assert.equal(await toast.count(), 1, "the toast went before the notice came, so this case shows nothing");
    assert.ok((await card.boundingBox())!.y > before + 8, "the notice pushed no card down, so this case shows nothing");
    assert.deepEqual(await overlaps(), []);
    await okTakesTap();
    await ops.endFight();
    await ops.send({ t: "actor.hp", target: { characterId: run.moss }, change: { kind: "heal", amount: 20 } } as never);
    await standUp();

    // A toast put away takes its words out of the hidden region at once, and no empty region reads as an alert.
    await patAt(PHONE, 1);
    await whisper();
    const said = () => pat.locator("[data-rvtt-voice]").textContent();
    await waitFor("the whisper said", async () => ((await said())?.includes("Behind you!") ? true : null));
    await toast.first().click();
    await toast.first().waitFor({ state: "detached" });
    await waitFor("the whisper's words gone", async () => ((await said()) === "" ? true : null), 1_500);
    assert.equal(await pat.getByRole("alert").count(), 0, "the empty voice reads as an alert");

    for (const scale of [1, 1.3]) {
      await patAt({ width: 320, height: 568 }, scale);
      const id = uuidv7();
      await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }] }, dc: 14, dcShown: true, resultShown: true, targets: [{ characterId: run.moss }] } } as never);
      const request = pat.getByRole("dialog", { name: "The DM asks for a roll" }).filter({ visible: true }).first();
      const folded = pat.getByRole("button", { name: /^Roll asked:/ }).filter({ visible: true }).first();
      await request.or(folded).first().waitFor();
      if (!(await request.isVisible())) await folded.click();
      await request.waitFor();
      await whisper();
      await fall();
      await notice().waitFor();
      await sleep(500);
      await shots.take(pat, `fa-4g-request-${scale * 100}`);
      assert.deepEqual(await overlaps(), [], `the request at ${scale * 100}%`);
      await okTakesTap();
      if (!(await request.isVisible())) {
        // The notice took the room it needs, so it folded. Asked for again, it opens under the notice.
        await folded.click();
        await request.waitFor();
        await sleep(300);
        await shots.take(pat, `fa-4g-request-asked-${scale * 100}`);
        assert.deepEqual(await overlaps(), [], `the request asked for at ${scale * 100}%`);
        await okTakesTap();
      }
      await ops.send({ t: "roll.close", rollIds: [id] } as never);
      await standUp();
    }
    await patAt(PHONE, 1);
  });

  test("fa-4i. beside a sideways sheet in a fight on a small phone, the notice's first sentence shows whole, and More keeps OK and Less over the toolbar (FE4-OPUS-09)", async () => {
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.goblin, value: 20 }, { id: uuidv7(), tokenId: run.tMoss, value: 10 }] } as never);
    try {
      for (const [size, scale, label] of [
        [{ width: 667, height: 375 }, 1.3, "667-130"],
        [{ width: 568, height: 320 }, 1, "568-100"],
      ] as const) {
        await patAt(size, scale);
        await patsPanel(/^Characters/);
        await fall();
        await notice().waitFor();
        await sleep(300);
        await shots.take(pat, `fa-4i-${label}`);
        const inSheet = await pat.locator("dialog[data-rvtt-sheet] [data-rvtt-life-notice]").count();
        assert.equal(inSheet, 0, `${label}: the notice stands in the sheet, not beside it`);
        const cut = await notice().locator("strong").evaluate((el) => {
          const e = el as unknown as { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number };
          return e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1;
        });
        assert.equal(cut, false, `${label}: the first sentence is cut`);
        assert.deepEqual((await sheetCovered(pat)).covered, [], `${label}: covered`);
        await notice().getByRole("button", { name: "More" }).click();
        await sleep(200);
        await shots.take(pat, `fa-4i-${label}-more`);
        const foot = (await pat.getByRole("navigation", { name: "Tools" }).boundingBox())!.y;
        for (const name of ["Less", "OK"]) {
          const button = notice().getByRole("button", { name });
          const b = (await button.boundingBox())!;
          assert.ok(b.y >= 0 && b.y + b.height <= foot + 1, `${label}: ${name} stands from ${b.y} to ${b.y + b.height}, the toolbar at ${foot}`);
          await button.click({ trial: true, timeout: 3_000 });
        }
        assert.deepEqual((await sheetCovered(pat)).covered, [], `${label}: covered once opened`);
        await standUp();
      }
    } finally {
      await ops.endFight();
    }
    await patAt(PHONE, 1);
  });

  test("fa-4j. a notice that comes while a tall roll request stands over the bars leaves its total and Send in view (FE4-OPUS-10)", async () => {
    await patAt({ width: 320, height: 568 }, 1.3);
    const id = uuidv7();
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }, { ability: "str" }] }, dc: 14, dcShown: true, resultShown: true, targets: [{ characterId: run.moss }] } } as never);
    const request = pat.getByRole("dialog", { name: "The DM asks for a roll" }).filter({ visible: true }).first();
    const folded = pat.getByRole("button", { name: /^Roll asked:/ }).filter({ visible: true }).first();
    await request.or(folded).first().waitFor();
    if (!(await request.isVisible())) await folded.click();
    await request.waitFor();
    /** The card's own box, and what of its answer lies outside it. */
    const cut = async () => {
      const c = (await request.boundingBox())!;
      const out: string[] = [];
      for (const [name, part] of [["Total", request.getByLabel(/^Own dice: total /).first()], ["Send", request.getByRole("button", { name: /^Send / }).first()]] as const) {
        const r = (await part.boundingBox())!;
        if (r.y < c.y - 1 || r.y + r.height > c.y + c.height + 1) out.push(`${name} at ${Math.round(r.y)} to ${Math.round(r.y + r.height)}, the card ${Math.round(c.y)} to ${Math.round(c.y + c.height)}`);
      }
      return { top: c.y, height: c.height, out };
    };
    await sleep(300);
    await shots.take(pat, "fa-4j-request");
    const before = await cut();
    assert.deepEqual(before.out, [], "before the notice");
    await fall();
    await notice().waitFor();
    await sleep(500);
    await shots.take(pat, "fa-4j-request-under-notice");
    const after = await cut();
    assert.ok(after.top > before.top + 8, `the notice left the card's top at ${after.top}, so this case shows nothing (${JSON.stringify(before)})`);
    assert.deepEqual(after.out, [], "with the notice");
    await notice().getByRole("button", { name: "OK" }).click({ trial: true, timeout: 3_000 });
    await ops.send({ t: "roll.close", rollIds: [id] } as never);
    await standUp();
    await patAt(PHONE, 1);
  });

  test("fa-4k. a notice that comes and goes over a roll request for three characters leaves the third one's Total, typed in or only scrolled to, where it was (FE4-OPUS-11)", async () => {
    const [fern, ivy] = [uuidv7(), uuidv7()];
    for (const [id, name] of [[fern, "Fern"], [ivy, "Ivy"]]) await ops.send({ t: "character.create", character: { id, name, size: "medium", ownerIds: [run.patId], actor: actor(9) } } as never);
    await patAt({ width: 320, height: 568 }, 1.3);
    const id = uuidv7();
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }, { ability: "str" }] }, dc: 14, dcShown: true, resultShown: true, targets: [run.moss, fern, ivy].map((characterId) => ({ characterId })) } } as never);
    const request = pat.getByRole("dialog", { name: "The DM asks for a roll" }).filter({ visible: true }).first();
    const folded = pat.getByRole("button", { name: /^Roll asked:/ }).filter({ visible: true }).first();
    await request.or(folded).first().waitFor();
    if (!(await request.isVisible())) await folded.click();
    await request.waitFor();
    const total = request.getByLabel("Total Ivy rolled");
    /** The card's scroll and top, and where the third Total stands in it. */
    const at = async () => {
      const c = (await request.boundingBox())!;
      const t = (await total.boundingBox())!;
      return { scroll: await request.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop), top: c.y, foot: c.y + c.height, totalTop: t.y, totalFoot: t.y + t.height };
    };
    const inView = (p: Awaited<ReturnType<typeof at>>, when: string) => assert.ok(p.totalTop >= p.top - 1 && p.totalFoot <= p.foot + 1, `${when}: the Total stands from ${p.totalTop} to ${p.totalFoot}, the card from ${p.top} to ${p.foot}`);
    for (const typing of [false, true]) {
      const how = typing ? "typed in" : "scrolled to";
      await total.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "end" }));
      if (typing) {
        await total.focus();
        await pat.keyboard.type("1");
      }
      await sleep(300);
      const before = await at();
      inView(before, `${how}, before`);
      assert.ok(before.scroll > 200, `the card is scrolled only ${before.scroll}, so this case shows nothing`);
      await fall();
      await notice().waitFor();
      await sleep(500);
      if (typing) await shots.take(pat, "fa-4k-under-notice");
      const under = await at();
      assert.ok(under.top > before.top + 8, `the notice left the card's top at ${under.top}, so this case shows nothing`);
      inView(under, `${how}, with the notice`);
      assert.ok(under.scroll >= before.scroll - 1, `${how}: the notice took the card's scroll from ${before.scroll} to ${under.scroll}`);
      await standUp();
      await sleep(500);
      const after = await at();
      assert.ok(Math.abs(after.top - before.top) <= 1, `the notice went and left the card's top at ${after.top}, from ${before.top}`);
      inView(after, `${how}, the notice gone`);
      assert.ok(after.scroll >= before.scroll - 1, `${how}: the notice went and took the card's scroll from ${before.scroll} to ${after.scroll}`);
      if (typing) assert.equal(await total.evaluate((el) => (el.ownerDocument as unknown as { activeElement: unknown }).activeElement === el), true, "the Total lost focus");
    }
    await ops.send({ t: "roll.close", rollIds: [id] } as never);
    await request.waitFor({ state: "detached" });

    // The one who falls is on the request too, first, so her rows over the third one's change as the notice comes.
    const hers = uuidv7();
    await ops.send({ t: "roll.ask", request: { id: hers, test: { kind: "save", choices: [{ ability: "dex" }, { ability: "str" }] }, dc: 14, dcShown: true, resultShown: true, targets: [run.thistle, run.moss, ivy].map((characterId) => ({ characterId })) } } as never);
    await request.or(folded).first().waitFor();
    if (!(await request.isVisible())) await folded.click();
    await request.waitFor();
    await total.evaluate((el) => (el as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "end" }));
    await total.focus();
    await pat.keyboard.type("1");
    await sleep(300);
    inView(await at(), "on her request, before");
    await fall();
    await notice().waitFor({ state: "attached" });
    await sleep(500);
    await shots.take(pat, "fa-4k-she-fell");
    inView(await at(), "on her request, once she fell");
    await standUp();
    await sleep(500);
    inView(await at(), "on her request, once she is up");
    await ops.send({ t: "roll.close", rollIds: [hers] } as never);
    for (const characterId of [fern, ivy]) await ops.send({ t: "character.delete", characterId } as never);
    await patAt(PHONE, 1);
  });

  test("fa-4l. in an upright sheet on the two narrowest layouts, in and out of a fight, the notice's OK shows whole with no scroll and the panel keeps its body (FE4-OPUS-12)", async () => {
    const wrong: string[] = [];
    try {
      for (const fight of [false, true]) {
        if (fight) await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.goblin, value: 20 }, { id: uuidv7(), tokenId: run.tMoss, value: 10 }] } as never);
        // A 320 px phone shows 130% at most (device/fit.ts), 246 px of layout. The narrowest phone that shows 150% is 375 px wide, 250 px of layout.
        for (const [width, height, scale] of [[320, 568, 1.3], [375, 667, 1.5]] as const) {
          const label = `${width}-${scale * 100}${fight ? "-fight" : ""}`;
          await patAt({ width, height }, scale);
          await patsPanel(/^Characters/);
          await fall();
          await notice().waitFor();
          await sleep(300);
          await shots.take(pat, `fa-4l-${label}`);
          const box = (await pat.locator("dialog[data-rvtt-sheet] [data-rvtt-modal-notices]").boundingBox())!;
          const button = notice().getByRole("button", { name: "OK" });
          const b = (await button.boundingBox())!;
          if (b.y < box.y - 1 || b.y + b.height > box.y + box.height + 1) wrong.push(`${label}: OK stands from ${b.y} to ${b.y + b.height}, its box from ${box.y} to ${box.y + box.height}`);
          const { covered, body } = await sheetCovered(pat);
          if (covered.length > 0) wrong.push(`${label}: covered ${covered.join(", ")}`);
          if (body < 88) wrong.push(`${label}: the panel's body is ${body} px tall`);
          await standUp();
        }
      }
    } finally {
      await ops.endFight();
    }
    assert.deepEqual(wrong, []);
    await patAt(PHONE, 1);
  });

  test("fa-4m. a fall moves nothing under a finger over a roll request scrolled by touch to a later character, or only opened, and the tap it aimed reaches the control it aimed at (LP95-CARD-1)", async () => {
    const fern = uuidv7();
    await ops.send({ t: "character.create", character: { id: fern, name: "Fern", size: "medium", ownerIds: [run.patId], actor: actor(9) } } as never);
    await patAt({ width: 320, height: 568 }, 1.3);
    const request = pat.getByRole("dialog", { name: "The DM asks for a roll" }).filter({ visible: true }).first();
    const folded = pat.getByRole("button", { name: /^Roll asked:/ }).filter({ visible: true }).first();
    const cdp = await patContext.newCDPSession(pat);
    const wrong: string[] = [];
    // She falls first on the request, whose rows then change over the others', or in its middle, or is not on it, or the card was never scrolled.
    for (const [label, targets, name, swipes] of [
      ["first", [run.thistle, fern], "Fern", true],
      ["middle", [run.moss, run.thistle, fern], "Fern", true],
      ["not on it", [run.moss, fern], "Fern", true],
      ["only opened", [run.moss, fern], "Moss", false],
    ] as const) {
      const id = uuidv7();
      await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }, { ability: "str" }] }, dc: 14, dcShown: true, resultShown: true, targets: targets.map((characterId) => ({ characterId })) } } as never);
      await request.or(folded).first().waitFor();
      if (!(await request.isVisible())) await folded.click();
      await request.waitFor();
      await sleep(300);
      const bonus = request.getByLabel(new RegExp(`onus.* ${name}|${name}.*onus`)).first();
      const middle = async () => {
        const b = (await bonus.boundingBox())!;
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      };
      if (swipes) {
        // Slow drags with no fling, until the field stands in the lower half of the card, clear of where the notice's room will be.
        for (let i = 0; i < 12; i++) {
          const y = (await middle()).y;
          if (y > 330 && y < 440) break;
          const by = Math.max(-120, Math.min(120, 390 - y));
          await touchSwipe(cdp, { x: 300, y: by < 0 ? 440 : 320 }, { x: 300, y: (by < 0 ? 440 : 320) + by }, { steps: 12, everyMs: 30 });
          await sleep(250);
        }
      }
      const aimed = await middle();
      assert.ok(aimed.y > 280 && aimed.y < 480, `${label}: ${name}'s bonus field stands at ${aimed.y}, so this case shows nothing`);
      assert.equal(await request.evaluate((el) => el.contains((el.ownerDocument as unknown as { activeElement: unknown }).activeElement as never) && (el.ownerDocument as unknown as { activeElement: { tagName: string } }).activeElement.tagName === "INPUT"), false, `${label}: a field has focus`);
      await shots.take(pat, `fa-4m-${label.replaceAll(" ", "-")}`);
      await fall();
      await notice().waitFor({ state: "attached" });
      await sleep(500);
      await shots.take(pat, `fa-4m-${label.replaceAll(" ", "-")}-fell`);
      const under = await middle();
      if (Math.abs(under.y - aimed.y) > 2) wrong.push(`${label}: the field went from ${Math.round(aimed.y)} to ${Math.round(under.y)} as she fell`);
      else if (label !== "only opened") {
        await pat.touchscreen.tap(aimed.x, aimed.y);
        await sleep(200);
        if (!(await bonus.evaluate((el) => (el.ownerDocument as unknown as { activeElement: unknown }).activeElement === el))) wrong.push(`${label}: the tap missed the field`);
        await bonus.evaluate((el) => (el as unknown as { blur(): void }).blur());
      }
      await standUp();
      await sleep(500);
      const after = await middle();
      if (Math.abs(after.y - aimed.y) > 2) wrong.push(`${label}: the field stands at ${Math.round(after.y)} once she is up, from ${Math.round(aimed.y)}`);
      await ops.send({ t: "roll.close", rollIds: [id] } as never);
      await request.waitFor({ state: "detached" });
    }
    await cdp.detach();
    await ops.send({ t: "character.delete", characterId: fern } as never);
    assert.deepEqual(wrong, []);
    await patAt(PHONE, 1);
  });

  test("fa-4n. More on the notice in an upright sheet shows OK whole at once (LP95-NOTICE-4), and where a fight at 200% leaves it no room a finger's swipe on its words brings it into view, and OK takes a tap (LP95-NOTICE-1)", async () => {
    const wrong: string[] = [];
    const cdp = await patContext.newCDPSession(pat);
    try {
      for (const fight of [false, true]) {
        if (fight) await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.goblin, value: 20 }, { id: uuidv7(), tokenId: run.tMoss, value: 10 }] } as never);
        for (const [width, height, scale] of [[320, 568, 1.3], [375, 667, 1.5], [390, 844, 2]] as const) {
          const label = `${width}-${scale * 100}${fight ? "-fight" : ""}`;
          await patAt({ width, height }, scale);
          await patsPanel(/^Characters/);
          await fall();
          await notice().waitFor();
          await notice().getByRole("button", { name: "More" }).tap();
          await sleep(300);
          await shots.take(pat, `fa-4n-${label}`);
          const box = (await pat.locator("dialog[data-rvtt-sheet] [data-rvtt-modal-notices]").boundingBox())!;
          const words = notice().locator("strong");
          // No word is wider than the words' box, which would cut it.
          const cut = await words.evaluate((el) => {
            const p = el.parentElement as unknown as { scrollWidth: number; clientWidth: number };
            return p.scrollWidth > p.clientWidth + 1;
          });
          if (cut) wrong.push(`${label}: a word is cut`);
          const ok = notice().getByRole("button", { name: "OK" });
          const whole = async () => {
            const b = (await ok.boundingBox())!;
            return b.y >= box.y - 1 && b.y + b.height <= box.y + box.height + 1;
          };
          const at = (await words.boundingBox())!;
          const x = at.x + 20;
          if (!(fight && scale === 2) && !(await whole())) wrong.push(`${label}: OK needs a swipe`);
          for (let i = 0; i < 8 && !(await whole()); i++) {
            await touchSwipe(cdp, { x, y: box.y + box.height - 12 }, { x, y: box.y - 20 }, { steps: 12, everyMs: 30 });
            await sleep(250);
          }
          await shots.take(pat, `fa-4n-${label}-swiped`);
          if (await whole()) {
            const b = (await ok.boundingBox())!;
            await pat.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
            await sleep(300);
            if ((await notice().count()) > 0) wrong.push(`${label}: OK took no tap`);
          } else wrong.push(`${label}: OK is still out of view`);
          await standUp();
        }
      }
    } finally {
      await ops.endFight();
      await cdp.detach();
    }
    assert.deepEqual(wrong, []);
    await patAt(PHONE, 1);
  });

  test("fa-4h. keyboard focus on the notice's OK stays there as the DM's roll request comes and goes, and as the notice moves into a sheet and out of it", async () => {
    await patAt(PHONE, 1);
    await fall();
    const okButton = () => notice().getByRole("button", { name: "OK" });
    await okButton().focus();
    const onOk = async (when: string) => {
      const at = await pat.evaluate<string>(`(() => { const el = document.activeElement; return el?.closest("[data-rvtt-life-notice]") ? (el.textContent ?? "") : (el?.getAttribute("aria-label") ?? el?.tagName ?? "nothing"); })()`);
      assert.equal(at, "OK", `${when}: focus is on ${at}`);
    };
    await onOk("before");
    const more = notice().getByRole("button", { name: "More" });
    assert.equal(await more.count(), 0, "the notice is cut short already, so this case shows nothing");
    const id = uuidv7();
    await ops.send({ t: "roll.ask", request: { id, test: { kind: "save", choices: [{ ability: "dex" }] }, dc: 14, dcShown: true, resultShown: true, targets: [{ characterId: run.moss }] } } as never);
    await more.waitFor();
    await onOk("the request came");
    await ops.send({ t: "roll.close", rollIds: [id] } as never);
    await more.waitFor({ state: "detached" });
    await onOk("the request went");
    // The page turned very short under an open sheet, as a keyboard's height of page makes it, takes the notice from the map into the sheet, and back.
    await patAt({ width: 844, height: 390 }, 1);
    await patsPanel(/^Characters/);
    await notice().waitFor();
    await okButton().focus();
    const inSheet = pat.locator("dialog[data-rvtt-sheet] [data-rvtt-life-notice]");
    assert.equal(await inSheet.count(), 0, "the notice stands in the sheet already");
    await pat.setViewportSize(PHONE);
    await inSheet.waitFor();
    await sleep(200);
    await onOk("into the sheet");
    await pat.setViewportSize({ width: 844, height: 390 });
    await inSheet.waitFor({ state: "detached" });
    await sleep(200);
    await onOk("out of the sheet");
    await patAt(PHONE, 1);
    await standUp();
  });

  test("fa-5. with Say token moves off, Dana hears no move and still hears hits", async () => {
    await dm.evaluate(() => localStorage.setItem("rvtt.sayMoves", "off"));
    await dm.reload();
    await dm.locator(".konvajs-content").first().waitFor();
    await sleep(800);
    await listen(dm);
    await ops.send({ t: "token.move", tokenId: run.goblin, x: 8, y: 4 } as never);
    await ops.send({ t: "actor.hp", target: { tokenId: run.goblin }, change: { kind: "heal", amount: 1 } } as never);
    await waitFor("the heal said", async () => (spoken(await heard(dm)).some((t) => t.startsWith("The DM healed Goblin for 1 HP")) ? true : null));
    await sleep(900);
    assert.ok(!spoken(await heard(dm)).some((t) => t.includes("moved to")), "a move was said with the switch off");
    await dm.evaluate(() => localStorage.removeItem("rvtt.sayMoves"));
  });

  test("fa-6. a reload after moves and hits says nothing, and no page logged an error", async () => {
    for (let i = 0; i < 4; i++) await ops.send({ t: "token.move", tokenId: run.goblin, x: 2 + i, y: 8 } as never);
    await ops.send({ t: "actor.hp", target: { tokenId: run.goblin }, change: { kind: "damage", amount: 1 } } as never);
    await dm.reload();
    await listen(dm);
    await dm.locator(".konvajs-content").first().waitFor();
    await sleep(1500);
    assert.deepEqual(await heard(dm), []);
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
