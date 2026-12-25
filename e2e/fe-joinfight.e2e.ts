import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { pressSettled } from "./helpers/pressAgain.ts";
import { uuidv7 } from "#shared/ids.ts";
import type { OrderReveal } from "#shared/model.ts";
import { ConsoleWatch, LoadWatch, openPage, openSideTab, OpSocket, Shots, sideTabName, sleep, SocketWatch, startServer, waitFor, type Server, TURN_BOX, wholeInReach } from "./harness.ts";
import { previewAs } from "./helpers/groups.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { brokenWords } from "./helpers/words.ts";

/**
 * What Initiative tells a player in a running fight: the line under the
 * order, and Your creatures as the way in (fresh-eyes FE-14 and FE-15), on
 * the real server serving the production build. Dana the DM at a 1280 px
 * desk, Pat on a phone playing Thistle, with a mule Dana lent them. Wren
 * and a goblin fight, and neither of Pat's creatures does.
 * - fe-joinfight-1: the line under Pat's order is the one for the room's "Initiative order players see", and Dana's tracker has none and keeps Add creatures.
 * - fe-joinfight-1b: before the first turn Pat's round stands over the order, with no foot over the line, and in the foot from the first turn on.
 * - fe-joinfight-2: Pat's whole tracker reads the same with a goblin in the fight that Pat cannot see as with none, and the line holds no number.
 * - fe-joinfight-3: Dana's "View as a player" shows the line as Pat gets it.
 * - fe-joinfight-4: a creature Dana hid is not offered, and is again once shown.
 * - fe-joinfight-5: Add Thistle pressed while Pat is offline stays busy until the server's answer, a second press adds nothing, and the row then shows with its Roll.
 * - fe-joinfight-5b: Pat's own row before its roll keeps a longer name on one line beside Roll, cut with dots where it must be, at a desk and on the phone.
 * - fe-joinfight-6: both help lines sit in line and whole at every window and interface size.
 * - fe-joinfight-7: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus eighty-nine, one file
 * after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 89;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-joinfight-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };

const LINES: Record<OrderReveal, string> = {
  party: "The party shows from the start. Other creatures join the list on their first turn, if you can see them.",
  allies: "The party and its allies show from the start. Other creatures join the list on their first turn, if you can see them.",
  all: "Creatures you can't see stay off the list.",
};
const REVEALS = Object.keys(LINES) as OrderReveal[];
const JOIN_HELP = "To join the fight, add a creature, then roll its Initiative.";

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
const patLoads = new LoadWatch();

const run = {
  roomId: "",
  roomName: `E2E fe joinfight ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  patId: "",
  thistle: uuidv7(),
  tokens: { thistle: uuidv7(), mule: uuidv7(), wren: uuidv7(), goblin: uuidv7() },
  goblinRow: uuidv7(),
};

function actor(max: number) {
  return { hp: { cur: max, max, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

const row = (tokenId: string) => dmSocket.state?.encounter?.entries.find((e) => e.tokenId === tokenId);
const addButton = (name: string) => pat.getByRole("button", { name: `Add ${name}`, exact: true });

async function reveal(setting: OrderReveal): Promise<void> {
  await ops.send({ t: "room.update", settings: { playersSeeOrder: setting } } as never);
}

async function hide(tokenId: string, hidden: boolean): Promise<void> {
  await ops.send({ t: "token.update", tokenId, patch: { visibility: hidden ? "dm" : "all" } });
}

/** Pat's tracker: the side panel's tab where there is one, else the sheet the turn strip's button opens. Its pane's body. */
async function patsTracker(): Promise<Locator> {
  const header = pat.locator(TURN_BOX).first();
  if (!(await header.isVisible())) {
    const tab = pat.getByRole("tab", { name: sideTabName("Initiative") });
    if ((await tab.count()) > 0 && (await tab.first().isVisible())) await tab.first().click();
    else await pat.getByRole("button", { name: /^Initiative, round/ }).first().click();
    await header.waitFor();
  }
  return pat.locator("[data-pane-body]").filter({ has: pat.locator(TURN_BOX) }).last();
}

/** Pat's page at a window and interface size, loaded afresh by its address, since a reload with a sheet open steps back off the sheet's history entry. */
async function patAt(size: { width: number; height: number }, scale: number): Promise<void> {
  await pat.setViewportSize(size);
  await pat.evaluate((s) => localStorage.setItem("rvtt.uiScale", String(s)), scale);
  await openPage(pat, `${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await pat.locator(".konvajs-content").first().waitFor();
}

async function join(): Promise<void> {
  await dm.goto(`${server.origin}/`);
  await dm.getByLabel("Room name").fill(run.roomName);
  await dm.getByLabel("Your name").fill("Dana the DM");
  const password = await dm.getByLabel("Player password").inputValue();
  await dm.getByRole("button", { name: "Create room" }).click();
  await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
  const link = (await dm.locator("code").first().textContent()) ?? "";
  const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
  assert.ok(match, "the DM link has a room code");
  run.roomId = match[1]!.replace("-", "");
  await dm.getByLabel("I saved my DM link").check();
  await dm.getByRole("button", { name: "Continue to the room" }).click();
  await waitFor("the DM's snapshot", () => dmSocket.state);
  run.sceneId = dmSocket.state!.meta.playerSceneId!;

  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  run.patId = ((await done.json()) as { member: { id: string } }).member.id;

  const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
  ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Road", bounds: { w: 24, h: 16 } } });
  await ops.send({ t: "character.create", character: { id: run.thistle, name: "Thistle", size: "medium", ownerIds: [run.patId], actor: actor(20) } } as never);
  const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...extra } }) as never;
  await ops.send(token(run.tokens.thistle, { kind: "pc", name: "Thistle", x: 2, y: 2, disposition: "ally", actor: { ref: run.thistle } }));
  await ops.send(token(run.tokens.mule, { kind: "npc", name: "Mule", x: 3, y: 2, disposition: "ally", ownerIds: [run.patId], actor: { inline: actor(11) } }));
  await ops.send(token(run.tokens.wren, { kind: "pc", name: "Wren", x: 6, y: 4, disposition: "ally", actor: { inline: actor(18) } }));
  await ops.send(token(run.tokens.goblin, { kind: "monster", name: "Goblin", x: 9, y: 4, disposition: "hostile", actor: { inline: actor(10) } }));
  await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.tokens.wren, value: 18 }] } as never);
  await ops.send({ t: "encounter.next" });

  await openPage(pat, `${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("Thistle on Pat's phone", () => patSocket.state?.tokens[run.tokens.thistle]);
  await waitFor("the fight on Pat's phone", () => patSocket.state?.encounter);
  await pat.locator(".konvajs-content").first().waitFor();
  await dm.locator(".konvajs-content").first().waitFor();
}

describe("fe-joinfight: the line under a player's order, and the way into a fight", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    dmConsole.attach(dm);
    patConsole.attach(pat);
    patLoads.attach(pat);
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

  test("fe-joinfight-1. the line under Pat's order is the one for the room's setting, and Dana's tracker has none and keeps Add creatures", async () => {
    await join();
    const tracker = await patsTracker();
    await openSideTab(dm, "Initiative");
    const dana = dm.getByRole("tabpanel", { name: sideTabName("Initiative") });
    for (const setting of REVEALS) {
      await reveal(setting);
      const line = tracker.getByText(LINES[setting], { exact: true });
      await line.waitFor();
      for (const other of REVEALS) if (other !== setting) await waitFor(`${setting}: no other line`, async () => ((await tracker.getByText(LINES[other], { exact: true }).count()) === 0 ? true : null));
      const last = (await tracker.locator("li[data-entry-row]").last().boundingBox())!;
      const box = (await line.boundingBox())!;
      const next = (await tracker.getByRole("heading", { name: "Your creatures", exact: true }).boundingBox())!;
      assert.ok(box.y >= last.y + last.height && box.y + box.height <= next.y, `${setting}: the line is not between the order and Your creatures`);
      await waitFor(`${setting} for Dana`, () => (dmSocket.state?.meta.settings.playersSeeOrder === setting ? true : null));
      for (const any of [...REVEALS.map((r) => LINES[r]), JOIN_HELP]) assert.equal(await dana.getByText(any, { exact: true }).count(), 0, `Dana's tracker says "${any}"`);
    }
    await dana.getByRole("button", { name: /^Add creatures/ }).waitFor();
    await reveal("party");
    await tracker.getByText(LINES.party, { exact: true }).waitFor();
    await tracker.getByText(JOIN_HELP, { exact: true }).waitFor();
    await shots.take(pat, "fe-joinfight-1-tracker");
  });

  test("fe-joinfight-1b. before the first turn Pat's round stands over the order and the line shows whole, with no foot over it, and the foot comes with the first turn (LPL-C2)", async () => {
    const fight = async () => {
      if (dmSocket.state?.encounter) await ops.send({ t: "encounter.end" });
      await waitFor("no fight on Pat's phone", () => (patSocket.state?.encounter ? null : true));
      await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.tokens.wren, value: 18 }] } as never);
      await waitFor("a fight with no turn yet on Pat's phone", () => (patSocket.state?.encounter?.activeEntryId === null ? true : null));
    };
    await fight();
    await patAt(PHONE, 1);
    const tracker = await patsTracker();
    const foot = tracker.locator("[data-turn-foot]");
    const line = tracker.getByText(LINES.party, { exact: true });
    await line.waitFor();
    await tracker.locator("[data-round-header]").getByText("The fight has not started yet", { exact: true }).waitFor();
    assert.equal(await foot.count(), 0, "Pat has a foot before the first turn");
    // The sheet slides in, and the line is whole once it rests.
    await waitFor("the line whole in the sheet", async () => ((await wholeInReach(line)) ? true : null));
    await shots.take(pat, "fe-joinfight-1b-not-started");
    await ops.send({ t: "encounter.next" });
    await foot.getByText("Wren", { exact: false }).waitFor();
    assert.equal(await tracker.locator("[data-round-header]").count(), 0, "the round shows twice");
  });

  test("fe-joinfight-2. Pat's whole tracker reads the same with a goblin in the fight that Pat cannot see as with none, and the line holds no number", async () => {
    const tracker = await patsTracker();
    try {
      for (const setting of REVEALS) {
        await reveal(setting);
        await tracker.getByText(LINES[setting], { exact: true }).waitFor();
        assert.doesNotMatch(LINES[setting], /\d/);
        const none = await tracker.innerText();
        // Hidden, and under the first two settings in plain sight with its turn still to come.
        for (const hidden of setting === "all" ? [true] : [true, false]) {
          await hide(run.tokens.goblin, hidden);
          await ops.send({ t: "encounter.add", entries: [{ id: run.goblinRow, tokenId: run.tokens.goblin, value: 5 }] });
          await waitFor("the goblin's row on Dana's page", () => row(run.tokens.goblin));
          // A change Pat does see, sent behind the goblin's row, so Pat's page has had whatever the row would bring.
          await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: hidden ? "Road at dusk" : "Road at dawn" } });
          await waitFor("Pat's page past it", () => (patSocket.state?.scenes[run.sceneId]?.name === (hidden ? "Road at dusk" : "Road at dawn") ? true : null));
          await sleep(200);
          assert.equal(await tracker.innerText(), none, `${setting}, hidden ${hidden}`);
          assert.equal(patSocket.everSaw(run.goblinRow), false, "the goblin's row reached Pat's phone");
          await ops.send({ t: "encounter.remove", entryIds: [run.goblinRow] });
          await waitFor("the goblin's row gone", () => (row(run.tokens.goblin) ? null : true));
          run.goblinRow = uuidv7();
        }
      }
    } finally {
      await hide(run.tokens.goblin, false);
      await reveal("party");
    }
  });

  test("fe-joinfight-3. Dana's View as a player shows the line as Pat gets it", async () => {
    await openSideTab(dm, "DM");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("DM") });
    await previewAs(panel, "Pat");
    const preview = dm.locator('dialog[aria-label="Viewing as Pat"]');
    await preview.locator(".konvajs-content").first().waitFor();
    await openSideTab(preview, "Initiative");
    await preview.getByText(LINES.party, { exact: true }).waitFor();
    await preview.getByText(JOIN_HELP, { exact: true }).waitFor();
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
  });

  test("fe-joinfight-4. a creature Dana hid is not offered, and is again once shown", async () => {
    const tracker = await patsTracker();
    await addButton("Thistle").waitFor();
    await hide(run.tokens.thistle, true);
    await addButton("Thistle").waitFor({ state: "detached" });
    assert.equal(patSocket.state?.tokens[run.tokens.thistle]?.visibility, "dm", "Pat still holds their own hidden creature");
    await addButton("Mule").waitFor();
    // With both hidden there is nothing to add, so the section goes, its help with it.
    await hide(run.tokens.mule, true);
    await tracker.getByRole("heading", { name: "Your creatures", exact: true }).waitFor({ state: "detached" });
    assert.equal(await tracker.getByText(JOIN_HELP, { exact: true }).count(), 0);
    await tracker.getByText(LINES.party, { exact: true }).waitFor();
    await hide(run.tokens.mule, false);
    await hide(run.tokens.thistle, false);
    await addButton("Thistle").waitFor();
  });

  test("fe-joinfight-5. Add Thistle pressed offline stays busy until the server's answer, a second press adds nothing, and the row then shows with its Roll", async () => {
    const tracker = await patsTracker();
    await patLoads.preloaded();
    const add = addButton("Thistle");
    await add.waitFor();
    // A list whose buttons have just moved takes no press for a moment (client/components/rowsInPlace.ts).
    await pressSettled();
    patConsole.expectSocketFailures = true;
    await patContext.setOffline(true);
    try {
      await add.tap();
      const busy = tracker.getByRole("button", { name: /Add Thistle$/ });
      await waitFor("Add Thistle busy", async () => ((await busy.getAttribute("aria-busy")) === "true" ? true : null));
      assert.equal(await addButton("Mule").getAttribute("aria-busy"), null, "Mule's button waits too");
      await shots.take(pat, "fe-joinfight-5-busy");
      // Closed and opened again, the button still knows of the add on its way.
      await pat.locator("dialog[data-rvtt-sheet][open]").getByRole("button", { name: /^Close / }).first().tap();
      await pat.locator(TURN_BOX).first().waitFor({ state: "detached" });
      await patsTracker();
      assert.equal(await busy.getAttribute("aria-busy"), "true", "a panel opened again forgot the add");
      await busy.tap();
      assert.equal(row(run.tokens.thistle), undefined, "a row while Pat is offline");
    } finally {
      await patContext.setOffline(false);
    }
    await waitFor("Thistle's row", () => row(run.tokens.thistle), 30_000);
    await tracker.getByRole("button", { name: /^Thistle Initiative not set/ }).waitFor();
    await tracker.locator("li[data-entry-row]").filter({ hasText: "Thistle" }).getByRole("button", { name: /^Roll/ }).first().waitFor();
    await addButton("Thistle").waitFor({ state: "detached" });
    assert.equal(dmSocket.state!.encounter!.entries.filter((e) => e.tokenId === run.tokens.thistle).length, 1);
    // An op sent again after a reconnect keeps its number.
    const adds = new Set(
      patSocket.sent.flatMap((frame) => {
        const msg = JSON.parse(frame) as { t: string; n?: number; op?: { t: string } };
        return msg.t === "op" && msg.op?.t === "encounter.add" ? [msg.n] : [];
      }),
    );
    assert.equal(adds.size, 1, "a second add went");
    assert.equal(await pat.locator("[data-toast]").filter({ hasText: "already in the fight" }).count(), 0);
    await shots.take(pat, "fe-joinfight-5-joined");
    await pat.getByRole("status", { name: "Connected" }).first().waitFor({ timeout: 30_000 });
    patConsole.expectSocketFailures = false;
    await ops.send({ t: "encounter.remove", entryIds: [row(run.tokens.thistle)!.id] });
    await addButton("Thistle").waitFor();
  });

  test("fe-joinfight-5b. Pat's own row before its roll keeps a longer name on one line beside Roll, cut with dots where it must be, at a desk and on the phone (LPL-A3)", async () => {
    const rename = async (name: string) => {
      await ops.send({ t: "character.update", characterId: run.thistle, patch: { name } } as never);
      await ops.send({ t: "token.update", tokenId: run.tokens.thistle, patch: { name } } as never);
      await waitFor(`${name} on Pat's page`, () => (patSocket.state?.characters[run.thistle]?.name === name ? true : null));
    };
    const own = uuidv7();
    await ops.send({ t: "encounter.add", entries: [{ id: own, tokenId: run.tokens.thistle }] } as never);
    try {
      for (const name of ["Thistle Underbough", "Odo of the Long Marsh and Lower Fen"]) {
        await rename(name);
        for (const size of [{ width: 1440, height: 900 }, DESK, PHONE]) {
          const label = `${name} at ${size.width}`;
          await patAt(size, 1);
          const tracker = await patsTracker();
          const line = tracker.locator("li[data-entry-row]").filter({ hasText: name });
          await line.getByRole("button", { name: /^Roll/ }).first().waitFor();
          const drawn = line.locator("[data-row-name]");
          assert.deepEqual(await brokenWords(drawn), [], label);
          const box = (await drawn.boundingBox())!;
          assert.ok(box.height < 24, `${label}: the name is ${box.height} px high`);
          assert.ok(box.width >= 64, `${label}: the name has ${box.width} px`);
          const wren = (await tracker.locator("li[data-entry-row]").filter({ hasText: "Wren" }).boundingBox())!;
          // Pat reads its AC, whose shield is 2 px taller than the words under Wren's name. A second line of the name would be 19.
          assert.ok((await line.boundingBox())!.height - wren.height < 4, `${label}: the row is ${(await line.boundingBox())!.height} px high and Wren's ${wren.height}`);
          await shots.take(pat, `fe-joinfight-5b-${name.split(" ")[0]!.toLowerCase()}-${size.width}`);
        }
      }
    } finally {
      await ops.send({ t: "encounter.remove", entryIds: [own] });
      await rename("Thistle");
    }
  });

  test("fe-joinfight-6. both help lines sit in line and whole at every window and interface size", async () => {
    const off: string[] = [];
    const sizes = [
      ...[{ width: 1440, height: 900 }, PHONE, { width: 320, height: 568 }, { width: 844, height: 390 }].flatMap((size) => [1, 1.3].map((scale) => ({ size, scale }))),
      { size: { width: 480, height: 320 }, scale: 1.3 },
      { size: { width: 1440, height: 900 }, scale: 2 },
    ];
    try {
      for (const { size, scale } of sizes) {
        const at = `${size.width} x ${size.height} at ${Math.round(scale * 100)}%`;
        await patAt(size, scale);
        const tracker = await patsTracker();
        for (const line of [LINES.party, JOIN_HELP]) {
          const words = tracker.getByText(line, { exact: true });
          await words.waitFor();
          // The line under the order stands by itself among the panel's parts, so it is held against the order's edge. The other one stands in its own part.
          const section = line === JOIN_HELP ? words.locator("xpath=ancestor::section[1]") : words;
          await section.scrollIntoViewIfNeeded();
          const [starts, order] = [(await words.boundingBox())!.x, (await tracker.locator("[data-entry-row]").first().boundingBox())!.x];
          if (Math.abs(starts - order) > 0.5) off.push(`${at}: "${line}" starts at ${starts} and the order at ${order}`);
          const cut = await words.evaluate((el) => {
            const e = el as unknown as { scrollWidth: number; clientWidth: number };
            return e.scrollWidth - e.clientWidth;
          });
          if (cut > 0) off.push(`${at}: "${line}" is ${cut} px too wide`);
          off.push(...alignmentLines(await measureAlignment(section), `"${line}" at ${at}`));
        }
        await shots.take(pat, `fe-joinfight-6-${size.width}x${size.height}-${Math.round(scale * 100)}`);
      }
    } finally {
      await patAt(PHONE, 1);
    }
    assert.deepEqual(off, []);
  });

  test("fe-joinfight-7. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
