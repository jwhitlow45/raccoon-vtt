import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { Effect } from "#shared/model.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup, openHpFields } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { namedId, ConsoleWatch, openSideTab, OpSocket, Shots, sideTabName, sleep, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";

/**
 * Time spans on effects (docs/design/design-v1-calendar-c2c3.md 3), on the
 * real server serving the production build. Dana the DM is at a desk, Pat
 * on a phone and a table display on a TV:
 * - tm-1: the Duration select lists the time spans after today's choices,
 *   Other length of time refuses what is no span under its field, and an
 *   effect row reads its end. Pat adds a span of his own, and his copy
 *   carries its end while the clock is shared.
 * - tm-2: a step of the clock ends Pat's effect, the notice shows on his
 *   phone and the DM's step ends Bree's two.
 * - tm-3: in a fight, a 1 minute span reads as the round it ends at the
 *   start of, ends as round 11 starts and comes back with Previous.
 * - tm-4: with the clock hidden, Pat's copy holds only the length, his
 *   picker lists no time span, and sharing the clock gives him its end.
 * - tm-5: the table display's Show the date and time, kept by the display,
 *   going with a hidden clock.
 * - tm-6: an effect with an end or a count of turns opens on Keep current
 *   duration, so Save leaves it, and No duration takes it away at once.
 *
 * It needs the timed model (the reducer that ends a span and the
 * projection that hides its end), so steps tm-2 to tm-4 read as failures
 * until that lane's commits are under it.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus fifty-nine, one file after
 * another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 59;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-timed-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let tvContext: BrowserContext;
let dm: Page;
let pat: Page;
let tv: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const tvSocket = new SocketWatch("display");
const dmConsole = new ConsoleWatch("dm");
const patConsole = new ConsoleWatch("pat");
const tvConsole = new ConsoleWatch("display");

const run = { roomId: "", roomName: `E2E timed ${new Date().toISOString().slice(0, 19)}`, patId: "", thorn: uuidv7(), bree: uuidv7(), clockId: uuidv7() };

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const TV = { width: 1280, height: 720 };
const HOUR = 3_600;
/** Day 1, 10:00 PM, so an 8 hour span ends at 6:00 AM on Day 2. */
const START = 22 * HOUR;

/** The Characters panel: the side panel's tab where there is one, else a sheet from the tool bar's Panels list. */
async function openCharacters(page: Page): Promise<Locator> {
  const tabs = page.getByRole("tablist", { name: "Panels" });
  if ((await tabs.count()) > 0 && (await tabs.first().isVisible())) {
    await openSideTab(page, "Characters");
    return page.getByRole("tabpanel", { name: "Characters" });
  }
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Characters"]');
  if (await sheet.isVisible()) return sheet;
  await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
  await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Characters/ }).click();
  await sheet.waitFor();
  return sheet;
}

/** Waits for the DM's page to lay out as a desk, with the side panel's tabs, or as a phone, without them. */
async function deskLayout(desk: boolean): Promise<void> {
  const tabs = dm.getByRole("tablist", { name: "Panels" });
  await waitFor(`the DM's ${desk ? "desk" : "phone"} layout`, async () => ((await tabs.first().isVisible().catch(() => false)) === desk ? true : null));
}

/** A character's page open in the Characters panel, with its Combat group unfolded. */
async function openCard(page: Page, characterId: string): Promise<Locator> {
  const panel = await openCharacters(page);
  const name = dmSocket.state!.characters[characterId]!.name;
  const heading = panel.locator("[data-creature-heading]").filter({ hasText: name });
  // A player with one character lands on its page, so the list's row may never show.
  const opener = panel.locator(`[data-opener="character:${characterId}"]`);
  const back = page.getByRole("button", { name: "Back to Characters" });
  await heading.or(opener).or(back).first().waitFor();
  if ((await heading.count()) === 0) {
    // Another character's page is open: back to the list first.
    if (!(await opener.isVisible())) await back.click();
    await opener.click();
    await heading.waitFor();
  }
  return panel;
}

/** The Conditions section of an open character page. */
const conditions = (panel: Locator): Locator => panel.locator('xpath=.//section[*[self::h3 or self::h4][normalize-space()="Conditions"] or *[not(self::section)]/*[self::h3 or self::h4][normalize-space()="Conditions"]]');

/** Opens the add form for a status from the picker, and returns the Duration select. */
async function startAdd(section: Locator, label: RegExp): Promise<Locator> {
  await section.getByRole("button", { name: "Add a condition", exact: true }).click();
  await section.getByRole("button", { name: label }).first().click();
  return section.getByRole("combobox", { name: "Duration", exact: true });
}

/** The chosen length is added and the form closes back to the list. */
async function finishAdd(section: Locator): Promise<void> {
  await section.getByRole("button", { name: "Add", exact: true }).click();
  await section.getByRole("button", { name: "Back", exact: true }).waitFor({ state: "detached" });
}

const effectsOf = (socket: SocketWatch, characterId: string): Effect[] => socket.state?.characters[characterId]?.actor.effects ?? [];

/** The DM's Time panel, to step the clock from. */
async function timePanel(): Promise<Locator> {
  await openSideTab(dm, "Time");
  return dm.getByRole("tabpanel", { name: sideTabName("Time") });
}

async function step(label: string): Promise<void> {
  const panel = await timePanel();
  await panel.getByRole("region", { name: "Move the clock on" }).getByRole("button", { name: `Move the clock on ${label}`, exact: true }).click();
}

describe("time spans on effects", () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    tvContext = await browser.newContext({ viewport: TV });
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    tv = await tvContext.newPage();
    dmConsole.attach(dm);
    patConsole.attach(pat);
    tvConsole.attach(tv);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
    await tvSocket.attach(tvContext, tv);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, patConsole, tvConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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

  test("tm-0. a DM's room with Pat on a phone, a running clock at 10:00 PM and two characters", async () => {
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

    const headers = { Origin: server.origin, "content-type": "application/json" };
    const joined = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password } });
    assert.ok(joined.ok(), `joining answered ${joined.status()}`);
    const { ticket } = (await joined.json()) as { ticket: string };
    const done = await patContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name: "Pat", color: "#30a46c" } });
    assert.ok(done.ok(), `completing the join answered ${done.status()}`);
    run.patId = ((await done.json()) as { member: { id: string } }).member.id;
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });

    patConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
    await pat.goto(`${server.origin}/r/${run.roomId}`);
    await pat.getByRole("status", { name: "Connected" }).first().waitFor();
    await waitFor("Pat's snapshot", () => patSocket.state);
    patConsole.allow = [];

    const actor = { hp: { cur: 20, max: 45, temp: 0 }, life: "alive", ac: 15, speeds: { walk: 30 }, initBonus: 1, passivePerception: 11, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
    await ops.send({ t: "character.create", character: { id: run.thorn, name: "Thorn", size: "medium", ownerIds: [run.patId], actor, level: 5 } });
    await ops.send({ t: "character.create", character: { id: run.bree, name: "Bree", size: "medium", ownerIds: [], actor, level: 5 } });
    await ops.send({ t: "clock.start", id: run.clockId, at: START, shown: true, calendar: { kind: "days" } });
    await waitFor("both characters and the clock in Pat's copy", () => (patSocket.state?.characters[run.thorn] && patSocket.state.clock?.t === START ? true : null));
  });

  test("tm-1. the Duration select lists the time spans, Other refuses what is no span, rows read their end, and Pat's copy carries his", async () => {
    const panel = await openCard(dm, run.bree);
    const section = conditions(panel);
    const duration = await startAdd(section, /Blessed/);
    assert.deepEqual(await duration.locator("option").allInnerTexts(), [
      "No duration",
      "Start of its next turn",
      "End of its next turn",
      "A number of rounds",
      "1 minute",
      "10 minutes",
      "1 hour",
      "8 hours",
      "24 hours",
      "Other length of time",
    ]);
    await duration.selectOption({ label: "8 hours" });
    assert.equal(await section.getByLabel("Whose turn", { exact: true }).count(), 0, "a time span counts the clock, so it names no creature");
    await duration.scrollIntoViewIfNeeded();
    await shots.take(dm, "tm-1-span-picker");
    await finishAdd(section);
    await section.getByText("Lasts 8 hours, to Day 2, 6:00 AM (8 hours left)", { exact: true }).waitFor();
    const blessed = await waitFor("Bree's Blessed in the DM's copy", () => effectsOf(dmSocket, run.bree).find((e) => e.key === "blessed" && e.ends));
    assert.deepEqual(blessed?.ends, { span: 8 * HOUR, at: START + 8 * HOUR, clock: run.clockId });
    assert.equal(blessed?.duration, undefined, "never both");

    // Other length of time: a row opens, refuses what is no span under its field, and keeps the form.
    const other = await startAdd(section, /Hasted/);
    await other.selectOption({ label: "Other length of time" });
    const length = section.getByRole("textbox", { name: "Length", exact: true });
    await length.fill("0");
    await section.getByRole("button", { name: "Add", exact: true }).click();
    const refusal = "Pick a length from 1 minute to 365 days.";
    await section.getByText(refusal, { exact: true }).waitFor();
    const described = await length.evaluate((el) => el.ownerDocument.getElementById(el.getAttribute("aria-describedby") ?? "")?.textContent ?? null);
    assert.equal(described, refusal, "the refusal is linked to the field");
    assert.equal(effectsOf(dmSocket, run.bree).length, 1, "nothing was sent");
    await shots.take(dm, "tm-1-other-refused");
    await length.fill("90");
    await section.getByRole("combobox", { name: "Unit", exact: true }).selectOption({ label: "Minutes" });
    await length.scrollIntoViewIfNeeded();
    await shots.take(dm, "tm-1-other-row");
    await finishAdd(section);
    await section.getByText(/^Lasts 90 minutes, to 11:30 PM/).waitFor();
    await waitFor("Bree's Hasted", () => (effectsOf(dmSocket, run.bree).find((e) => e.key === "hasted")?.ends?.span === 90 * 60 ? true : null));

    // Pat adds one of his own: the clock is shared, so his picker lists the spans and his copy carries the end.
    const patPanel = await openCard(pat, run.thorn);
    const patSection = conditions(patPanel);
    const patDuration = await startAdd(patSection, /Blessed/);
    assert.ok((await patDuration.locator("option").allInnerTexts()).includes("1 hour"), "Pat's picker lists the spans while the clock is shared");
    await patDuration.selectOption({ label: "1 hour" });
    await finishAdd(patSection);
    await patSection.getByText("Lasts 1 hour, to 11:00 PM (1 hour left)", { exact: true }).waitFor();
    const mine = await waitFor("Thorn's Blessed in Pat's copy", () => effectsOf(patSocket, run.thorn).find((e) => e.key === "blessed" && e.ends));
    assert.deepEqual(mine?.ends, { span: HOUR, at: START + HOUR, clock: run.clockId }, "Pat's copy carries the end while his view holds the clock");
    await shots.take(pat, "tm-1-pat-row");
  });

  test("tm-2. a step of the clock ends Pat's effect with the notice on his phone, and a longer step ends Bree's two", async () => {
    await step("1 hour");
    await waitFor("Thorn's Blessed run out", () => (effectsOf(dmSocket, run.thorn).length === 0 ? true : null));
    await pat.getByText("Blessed ended on Thorn.", { exact: true }).first().waitFor();
    assert.equal(effectsOf(dmSocket, run.bree).length, 2, "Bree's are not due yet");
    await shots.take(pat, "tm-2-pat-notice");

    await step("8 hours");
    await waitFor("Bree's two run out", () => (effectsOf(dmSocket, run.bree).length === 0 ? true : null));
    await dm.getByText("Hasted ended on Bree.", { exact: true }).first().waitFor();
    assert.equal(dmSocket.state?.clock?.t, START + 9 * HOUR);
  });

  test("tm-3. in a fight a 1 minute span ends as round 11 starts, and Previous brings it back", async () => {
    await ops.send({ t: "encounter.start", entries: [{ id: namedId("e-bree"), characterId: run.bree, value: 20 }, { id: namedId("e-thorn"), characterId: run.thorn, value: 10 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("Bree acting in round 1", () => (dmSocket.state?.encounter?.activeEntryId === namedId("e-bree") ? true : null));

    const panel = await openCard(dm, run.bree);
    const section = conditions(panel);
    const duration = await startAdd(section, /Blessed/);
    await duration.selectOption({ label: "1 minute" });
    await section.getByText("A length of time ends at the start of the round it reaches. A number of rounds ends on a creature's turn.", { exact: true }).waitFor();
    await finishAdd(section);
    await section.getByText("Lasts 1 minute, to the start of round 11", { exact: true }).waitFor();

    // Two rows, so each round takes two turns: 18 more reach Bree in round 10, and two more start round 11.
    for (let i = 0; i < 18; i++) await ops.send({ t: "encounter.next" });
    await waitFor("round 10 with Bree acting", () => (dmSocket.state?.encounter?.round === 10 && dmSocket.state.encounter.activeEntryId === namedId("e-bree") ? true : null));
    assert.equal(effectsOf(dmSocket, run.bree).length, 1, "still running in round 10");
    await ops.send({ t: "encounter.next" });
    await ops.send({ t: "encounter.next" });
    await waitFor("round 11 and the span run out", () => (dmSocket.state?.encounter?.round === 11 && effectsOf(dmSocket, run.bree).length === 0 ? true : null));
    await shots.take(dm, "tm-3-round-11");

    await ops.send({ t: "encounter.prev" });
    await ops.send({ t: "encounter.prev" });
    await waitFor("Previous back in round 10 with Blessed", () => (dmSocket.state?.encounter?.round === 10 && effectsOf(dmSocket, run.bree).some((e) => e.key === "blessed") ? true : null));

    // End the fight: its rounds add their seconds to the clock, which reaches the span's end in the same op.
    await ops.send({ t: "encounter.end" });
    await waitFor("the fight over and Blessed gone", () => (dmSocket.state?.encounter == null && effectsOf(dmSocket, run.bree).length === 0 ? true : null));
  });

  test("tm-4. with the clock hidden, Pat's copy holds only the length, his picker lists no span, and sharing gives him the end", async () => {
    await ops.send({ t: "clock.update", shown: false });
    await waitFor("no clock in Pat's copy", () => (patSocket.state?.clock == null ? true : null));

    const panel = await openCard(dm, run.thorn);
    const section = conditions(panel);
    const duration = await startAdd(section, /Blessed/);
    await duration.selectOption({ label: "1 hour" });
    await section.getByText("Players don't see the date and time, but they see how long this lasts and when it ends.", { exact: true }).waitFor();
    const frames = patSocket.received.length;
    await finishAdd(section);
    await waitFor("Pat's copy of the new span", () => (effectsOf(patSocket, run.thorn).some((e) => e.key === "blessed") ? true : null));
    const copy = effectsOf(patSocket, run.thorn).find((e) => e.key === "blessed");
    assert.deepEqual(copy?.ends, { span: HOUR }, "only the length");
    assert.equal(patSocket.received.slice(frames).join("").includes(run.clockId), false, "no frame Pat got names the hidden clock");
    const patPanel = await openCard(pat, run.thorn);
    await conditions(patPanel).getByText("Lasts 1 hour", { exact: true }).waitFor();

    const patSection = conditions(patPanel);
    await patSection.getByRole("button", { name: "Add a condition", exact: true }).click();
    await patSection.getByRole("button", { name: /Hasted/ }).first().click();
    const options = await patSection.getByRole("combobox", { name: "Duration", exact: true }).locator("option").allInnerTexts();
    assert.deepEqual(options, ["No duration", "Start of its next turn", "End of its next turn", "A number of rounds"], "no time span while the clock is hidden");
    await patSection.getByRole("button", { name: "Back", exact: true }).click();

    await ops.send({ t: "clock.update", shown: true });
    await waitFor("the end in Pat's copy", () => (effectsOf(patSocket, run.thorn).find((e) => e.key === "blessed")?.ends?.clock === run.clockId ? true : null));
    await ops.send({ t: "actor.effect.remove", target: { characterId: run.thorn }, effectId: effectsOf(dmSocket, run.thorn)[0]!.id });
  });

  test("tm-6. an effect with an end or a count of turns opens on Keep current duration: Save leaves it, and No duration takes it away at once", async () => {
    const bree = { characterId: run.bree };
    const span = { mode: "span", seconds: HOUR } as const;
    const turns = { mode: "rounds", rounds: 3, of: bree } as const;
    const add = async (key: "blessed" | "hasted", duration: typeof span | typeof turns): Promise<string> => {
      const id = uuidv7();
      await ops.send({ t: "actor.effect.add", target: bree, effect: { id, key, duration } });
      await waitFor(`${key} on Bree`, () => (effectsOf(dmSocket, run.bree).some((e) => e.id === id) ? true : null));
      return id;
    };
    const find = (id: string): Effect | undefined => effectsOf(dmSocket, run.bree).find((e) => e.id === id);
    const panel = await openCard(dm, run.bree);
    const section = conditions(panel);
    const open = async (id: string): Promise<Locator> => {
      await section.locator(`[data-effect-row="${id}"]`).click();
      return section.getByRole("combobox", { name: "Duration", exact: true });
    };
    const save = async (): Promise<void> => {
      await section.getByRole("button", { name: "Save", exact: true }).click();
      await section.getByRole("button", { name: "Back", exact: true }).waitFor({ state: "detached" });
    };

    const timed = await add("blessed", span);
    const counted = await add("hasted", turns);
    const before = find(timed)?.ends;
    const beforeCount = find(counted)?.duration;
    assert.ok(before?.at !== undefined, "the span has an end on the clock");

    // Saved untouched, an end and a count both stay.
    for (const id of [timed, counted]) {
      const duration = await open(id);
      assert.equal(await duration.locator("option").first().innerText(), "Keep current duration");
      assert.equal(await duration.inputValue(), "keep", "it opens on Keep current duration");
      assert.equal(await section.getByLabel("Whose turn", { exact: true }).count(), 0, "Keep names no creature");
      if (id === timed) {
        await section.getByText("Leave as is to keep its end.", { exact: true }).waitFor();
        for (const size of [DESK, { width: 320, height: 568 }]) {
          await dm.setViewportSize(size);
          // The page lays out for a new size a frame or more after the resize, the panel moving between the side panel and a sheet: measure that layout, never the one before it, with the form a resize closed opened again.
          await deskLayout(size.width >= DESK.width);
          const there = conditions(await openCard(dm, run.bree));
          if (!(await there.getByRole("combobox", { name: "Duration", exact: true }).isVisible())) await there.locator(`[data-effect-row="${id}"]`).click();
          await there.getByText("Leave as is to keep its end.", { exact: true }).waitFor();
          const lines = alignmentLines(await measureAlignment(there), `Duration row on an effect, ${size.width} x ${size.height}`);
          assert.deepEqual(lines, [], "the Duration select's row is aligned");
        }
        await dm.setViewportSize(DESK);
        await deskLayout(true);
        // A resize may lay the panel out again and close the form, so reopen it if it did.
        await openCard(dm, run.bree);
        if (!(await duration.isVisible())) await open(id);
        await shots.take(dm, "tm-6-keep-current");
      }
      await save();
    }
    assert.deepEqual(find(timed)?.ends, before, "an untouched Save keeps the end");
    assert.deepEqual(find(counted)?.duration, beforeCount, "an untouched Save keeps the count of turns");

    // An untouched Save never erases a duration another device added while the editor stayed open.
    const plain = uuidv7();
    await ops.send({ t: "actor.effect.add", target: bree, effect: { id: plain, key: "blessed" } });
    await waitFor("a plain Blessed", () => (find(plain) ? true : null));
    await open(plain);
    await ops.send({ t: "actor.effect.update", target: bree, effectId: plain, patch: { duration: span } });
    await waitFor("the remote span", () => (find(plain)?.ends ? true : null));
    await save();
    assert.ok(find(plain)?.ends, "an untouched Save keeps what another device added");
    await ops.send({ t: "actor.effect.remove", target: bree, effectId: plain });

    // No duration straight after opening is a change, with no other choice picked first.
    for (const id of [timed, counted]) {
      const duration = await open(id);
      await duration.selectOption({ label: "No duration" });
      await save();
      await waitFor("the end taken away", () => {
        const e = find(id);
        return e && !e.ends && !e.duration ? true : null;
      });
    }
  });

  test("tm-5. the table display's Show the date and time is off at first, kept, and goes with a hidden clock", async () => {
    await openSideTab(dm, "DM");
    await openGroup(dm, "Table display");
    await dm.getByRole("button", { name: "Add a TV" }).click();
    const code = (await dm.locator('[aria-label^="Display code "]').textContent()) ?? "";
    await dm.getByRole("button", { name: "Done" }).click();
    await tv.goto(`${server.origin}/display`);
    await tv.getByLabel("Code from the DM's screen").fill(code);
    await tv.getByRole("button", { name: "Connect" }).click();
    await waitFor("the display's snapshot", () => tvSocket.state);
    const chip = tv.getByRole("status", { name: /^Time: Day \d+, \d+:\d\d [AP]M, \w+$/ });
    assert.equal(await chip.count(), 0, "off at first");

    const menu = tv.getByRole("menu", { name: "Table display" });
    await tv.mouse.click(TV.width / 2, TV.height / 2);
    await menu.getByRole("menuitemcheckbox", { name: "Show the date and time", exact: true }).click();
    await menu.getByRole("menuitemcheckbox", { name: "Show the date and time", exact: true, checked: true }).waitFor();
    // The menu covers the screen's middle on a 720 px high display, so the tap that closes it lands at a corner.
    await tv.mouse.click(40, 40);
    await menu.waitFor({ state: "detached" });
    await chip.waitFor({ timeout: 5_000 }).catch(async (err) => {
      await shots.take(tv, "tm-5-no-chip");
      const kept = await tv.evaluate(() => (globalThis as unknown as { localStorage: { getItem(k: string): string | null } }).localStorage.getItem("rvtt.display.date"));
      console.error("display clock", JSON.stringify(tvSocket.state?.clock), "kept", kept, "statuses", await tv.getByRole("status").allInnerTexts());
      throw err;
    });
    const text = (await chip.textContent()) ?? "";
    assert.match(text, /^Day 2, \d+:\d\d [AP]M, \w+$/);
    await shots.take(tv, "tm-5-display-chip");

    await tv.reload();
    await chip.waitFor();

    await ops.send({ t: "clock.update", shown: false });
    await chip.waitFor({ state: "detached" });
    await ops.send({ t: "clock.update", shown: true });
    await chip.waitFor();
  });

  test("fe1-cond-1. Back from a condition's form returns to the picker, nothing is added, and the form's Add adds it (the picker's button reads Close, never Done)", async () => {
    const found = () => effectsOf(dmSocket, run.bree).find((e) => e.key === "frightened");
    const panel = await openCard(dm, run.bree);
    const section = conditions(panel);
    await section.getByRole("button", { name: "Add a condition", exact: true }).click();
    await section.getByRole("button", { name: "Close", exact: true }).waitFor();
    assert.equal(await section.getByRole("button", { name: "Done", exact: true }).count(), 0, "the picker offers no Done, which adds nothing");
    // By keyboard, so the hand-off runs: Back leaves focus on the tile the form was opened from, not on Close.
    await section.getByRole("button", { name: /Frightened/ }).first().focus();
    await dm.keyboard.press("Enter");
    const back = section.getByRole("button", { name: "Back", exact: true });
    await back.focus();
    await dm.keyboard.press("Enter");
    // The tiles are back where they were and nothing was added.
    await section.getByRole("button", { name: "Close", exact: true }).waitFor();
    await section.getByRole("button", { name: /Frightened/ }).first().waitFor();
    await waitFor("focus on Frightened's tile", async () => {
      const at = await dm.evaluate(() => (globalThis as unknown as { document: { activeElement: { getAttribute(name: string): string | null } | null } }).document.activeElement?.getAttribute("data-effect-tile") ?? null);
      return at === "frightened" ? true : null;
    });
    assert.equal(found(), undefined, "Back adds nothing");
    await section.getByRole("button", { name: /Frightened/ }).first().click();
    await section.getByRole("button", { name: "Add", exact: true }).click();
    await waitFor("Frightened on Bree", () => (found() ? true : null));
    await section.getByRole("button", { name: "Back", exact: true }).waitFor({ state: "detached" });
    await ops.send({ t: "actor.effect.remove", target: { characterId: run.bree }, effectId: found()!.id });
    await waitFor("Frightened off Bree", () => (found() ? null : true));
  });

  test("fe1-cond-1b. a condition that is in Recent and in its grid gives keyboard focus back to the tile it was opened from", async () => {
    const section = conditions(await openCard(dm, run.bree));
    await section.getByRole("button", { name: "Add a condition", exact: true }).click();
    // fe1-cond-1 added Frightened on this device, so it is drawn twice: in Recent first, then in Conditions.
    const tiles = section.getByRole("button", { name: /Frightened/ });
    await section.getByRole("group", { name: "Recent", exact: true }).getByRole("button", { name: /Frightened/ }).waitFor();
    assert.equal(await tiles.count(), 2);
    // The grid's tile first: the Recent copy is drawn above it, so it is the one a wrong look-up finds.
    for (const [at, which] of [[1, "its grid"], [0, "Recent"]] as const) {
      await tiles.nth(at).focus();
      await dm.keyboard.press("Enter");
      await section.getByRole("button", { name: "Back", exact: true }).focus();
      await dm.keyboard.press("Enter");
      await section.getByRole("button", { name: "Close", exact: true }).waitFor();
      await waitFor(`focus on the tile in ${which}`, async () => ((await tiles.nth(at).evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === el)) ? true : null));
    }
    await section.getByRole("button", { name: "Close", exact: true }).click();
  });

  test("fe1-cond-2. an open effect's untouched fields follow another device's change and the user's own edits stay", async () => {
    const bree = { characterId: run.bree };
    const id = uuidv7();
    const find = (): Effect | undefined => effectsOf(dmSocket, run.bree).find((e) => e.id === id);
    await ops.send({ t: "actor.effect.add", target: bree, effect: { id, key: "concentrating", spell: "Bless" } });
    await waitFor("Concentrating on Bree", () => (find() ? true : null));
    const panel = await openCard(dm, run.bree);
    const section = conditions(panel);
    await section.locator(`[data-effect-row="${id}"]`).click();
    const spell = section.getByLabel("Spell", { exact: true });
    const duration = section.getByRole("combobox", { name: "Duration", exact: true });
    assert.equal(await spell.inputValue(), "Bless");
    assert.equal(await duration.inputValue(), "none");

    // Untouched fields follow, and the duration a device added shows as the one to keep, not as No duration with a keep hint.
    await ops.send({ t: "actor.effect.update", target: bree, effectId: id, patch: { spell: "Web", duration: { mode: "span", seconds: HOUR } } });
    await waitFor("the spell in the open form", async () => ((await spell.inputValue()) === "Web" ? true : null));
    await waitFor("Keep current duration in the open form", async () => ((await duration.inputValue()) === "keep" ? true : null));

    // A field the user changed stays, while the duration, left alone, follows the next change.
    await spell.fill("Haste");
    await ops.send({ t: "actor.effect.update", target: bree, effectId: id, patch: { spell: "Fly", duration: { mode: "rounds", rounds: 3, of: bree } } });
    await waitFor("the rounds in the effect", () => (find()?.duration?.remaining === 3 ? true : null));
    await section.getByText("Leave as is to keep the current count.", { exact: true }).waitFor();
    assert.equal(await spell.inputValue(), "Haste", "the user's edit stays");
    await section.getByRole("button", { name: "Save", exact: true }).click();
    await section.getByRole("button", { name: "Back", exact: true }).waitFor({ state: "detached" });
    await waitFor("the saved spell", () => (find()?.spell === "Haste" ? true : null));
    assert.equal(find()?.duration?.remaining, 3, "Save leaves the newest count");
    await ops.send({ t: "actor.effect.remove", target: bree, effectId: id });
    await waitFor("Concentrating off Bree", () => (find() ? null : true));
  });

  test("fe1-cond-3. a save field the user touched keeps its value while a field they left alone follows another device", async () => {
    const bree = { characterId: run.bree };
    const id = uuidv7();
    const find = (): Effect | undefined => effectsOf(dmSocket, run.bree).find((e) => e.id === id);
    await ops.send({ t: "actor.effect.add", target: bree, effect: { id, key: "concentrating", save: { ability: "wis", dc: 12 } } });
    await waitFor("Concentrating on Bree", () => (find() ? true : null));
    const section = conditions(await openCard(dm, run.bree));
    await section.locator(`[data-effect-row="${id}"]`).click();
    const dc = section.getByLabel("DC of the save that ends it", { exact: true });
    await dc.waitFor();
    await section.getByRole("checkbox", { name: /Against a spell/ }).check();
    await ops.send({ t: "actor.effect.update", target: bree, effectId: id, patch: { save: { ability: "wis", dc: 18 } } });
    await waitFor("the DC in the open form", async () => ((await dc.inputValue()) === "18" ? true : null));
    await section.getByRole("button", { name: "Save", exact: true }).click();
    await section.getByRole("button", { name: "Back", exact: true }).waitFor({ state: "detached" });
    await waitFor("the saved spell flag", () => (find()?.save?.spell === true ? true : null));
    assert.deepEqual(find()?.save, { ability: "wis", dc: 18, spell: true }, "the other device's DC survives Save");
    await ops.send({ t: "actor.effect.remove", target: bree, effectId: id });
    await waitFor("Concentrating off Bree", () => (find() ? null : true));
  });

  test("fe1-cond-4. a focused Counter nobody typed in follows another device's change and its blur sends nothing", async () => {
    const bree = { characterId: run.bree };
    const id = uuidv7();
    const find = (): Effect | undefined => effectsOf(dmSocket, run.bree).find((e) => e.id === id);
    await ops.send({ t: "actor.effect.add", target: bree, effect: { id, key: "hasted", level: 1 } });
    await waitFor("Hasted on Bree", () => (find() ? true : null));
    const section = conditions(await openCard(dm, run.bree));
    await section.locator(`[data-effect-row="${id}"]`).click();
    const counter = section.getByLabel("Counter", { exact: true });
    await counter.focus();
    await ops.send({ t: "actor.effect.update", target: bree, effectId: id, patch: { level: 2 } });
    await waitFor("the Counter in the open form", async () => ((await counter.inputValue()) === "2" ? true : null));
    await counter.blur();
    await section.getByRole("button", { name: "Save", exact: true }).click();
    await section.getByRole("button", { name: "Back", exact: true }).waitFor({ state: "detached" });
    assert.equal(find()?.level, 2, "Save keeps the other device's count");
    await ops.send({ t: "actor.effect.remove", target: bree, effectId: id });
    await waitFor("Hasted off Bree", () => (find() ? null : true));
  });

  test("fe1-cond-5. a field whose whole value is selected keeps it selected as it follows another device, so typing replaces the new value", async () => {
    const bree = { characterId: run.bree };
    const id = uuidv7();
    const tired = uuidv7();
    const find = (effect: string): Effect | undefined => effectsOf(dmSocket, run.bree).find((e) => e.id === effect);
    await ops.send({ t: "actor.effect.add", target: bree, effect: { id, key: "concentrating", level: 1, spell: "Bless" } });
    await ops.send({ t: "actor.effect.add", target: bree, effect: { id: tired, key: "exhaustion", level: 1 } });
    await waitFor("both on Bree", () => (find(id) && find(tired) ? true : null));
    const panel = await openCard(dm, run.bree);
    const section = conditions(panel);
    /** Selects the field whole, lets the other device's change reach it, then types: what it then holds. */
    const typeOver = async (field: Locator, change: () => Promise<unknown>, becomes: string, typed: string): Promise<string> => {
      await field.focus();
      await field.selectText();
      await change();
      await waitFor(`the field to follow to ${becomes}`, async () => ((await field.inputValue()) === becomes ? true : null));
      await dm.keyboard.type(typed);
      return field.inputValue();
    };
    /** Back from a form with something typed in it, which asks first. */
    const back = async () => {
      await pressSettled();
      await section.getByRole("button", { name: "Back", exact: true }).click();
      await section.getByText("Throw away your changes?", { exact: true }).waitFor();
      await pressSettled();
      await section.getByRole("button", { name: "Discard", exact: true }).click();
      await section.getByRole("button", { name: "Add a condition", exact: true }).waitFor();
      await pressSettled();
    };
    const patch = (effect: string, change: { level?: number; spell?: string }) => () => ops.send({ t: "actor.effect.update", target: bree, effectId: effect, patch: change });

    await section.locator(`[data-effect-row="${id}"]`).click();
    assert.equal(await typeOver(section.getByLabel("Counter", { exact: true }), patch(id, { level: 20 }), "20", "5"), "5", "a number field");
    assert.equal(await typeOver(section.getByLabel("Spell", { exact: true }), patch(id, { spell: "Web" }), "Web", "Fly"), "Fly", "the effect form's own text field");
    await back();
    await section.locator(`[data-effect-row="${tired}"]`).click();
    assert.equal(await typeOver(section.getByRole("textbox", { name: "Exhaustion level", exact: true }), patch(tired, { level: 3 }), "3", "5"), "5", "a stepper");
    await back();

    const card = (change: { name?: string; actor?: { dmNotes: string } }) => () => ops.send({ t: "character.update", characterId: run.bree, patch: change });
    const was = dmSocket.state!.characters[run.bree]!.name;
    await openGroup(panel, "Stats");
    const name = panel.getByLabel("Character name", { exact: true });
    assert.equal(await typeOver(name, card({ name: "Bree the Bold" }), "Bree the Bold", was), was, "a one-line text field");
    await name.blur();
    await openGroup(panel, "Notes");
    const notes = panel.getByLabel("Note for DMs only", { exact: true });
    await card({ actor: { dmNotes: "old" } })();
    await waitFor("the note", async () => ((await notes.inputValue()) === "old" ? true : null));
    assert.equal(await typeOver(notes, card({ actor: { dmNotes: "newer" } }), "newer", "x"), "x", "a multiline field");
    await notes.blur();

    // A caret is left where the browser puts it, so what is typed next is added.
    await waitFor("the typed note", () => (dmSocket.state?.characters[run.bree]?.actor.dmNotes === "x" ? true : null));
    await notes.focus();
    await dm.keyboard.press("ArrowLeft");
    await card({ actor: { dmNotes: "theirs" } })();
    await waitFor("the note to follow", async () => ((await notes.inputValue()) === "theirs" ? true : null));
    await dm.keyboard.type("!");
    assert.equal(await notes.inputValue(), "theirs!", "a caret selects nothing");
    await notes.fill("");
    await notes.blur();

    for (const effect of [id, tired]) await ops.send({ t: "actor.effect.remove", target: bree, effectId: effect });
    await waitFor("both off Bree", () => (find(id) || find(tired) ? null : true));
  });

  /**
   * Places `key` in the focused box between a follow's note and its draw: as React writes `next` into Max HP, which is
   * after the note and before anything is selected again. The input event does not bubble, so it reaches the box's own
   * listeners as a key does and leaves React, which is in the middle of that write, to read the box at the next key.
   */
  async function typeInTheGap(next: string, key: string, change: () => Promise<unknown>): Promise<void> {
    await dm.evaluate(
      ([next, key]) => {
        type Box = { value: string; getAttribute(n: string): string | null; dispatchEvent(e: unknown): void };
        const page = globalThis as unknown as {
          rvttPlaced: boolean;
          Event: new (type: string) => unknown;
          document: { activeElement: Box; querySelector(selector: string): Box };
        };
        // React keeps its own `value` property on each box it renders, so the write is watched there, not on the prototype.
        const max = page.document.querySelector('input[aria-label="Max HP"]');
        const own = Object.getOwnPropertyDescriptor(max, "value")!;
        page.rvttPlaced = false;
        Object.defineProperty(max, "value", {
          ...own,
          set(value: string) {
            own.set!.call(max, value);
            if (value !== next) return;
            Object.defineProperty(max, "value", own);
            page.rvttPlaced = true;
            const box = page.document.activeElement;
            // The focused box is empty, so it holds the key alone.
            Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box) as object, "value")!.set!.call(box, key!);
            box.dispatchEvent(new page.Event("input"));
          },
        });
      },
      [next, key],
    );
    await change();
    await waitFor(`the key placed as Max HP follows to ${next}`, async () => ((await dm.evaluate(() => (globalThis as unknown as { rvttPlaced: boolean }).rvttPlaced)) ? true : null));
  }

  const maxHp = (n: number) => () => ops.send({ t: "actor.hp", target: { characterId: run.bree }, change: { kind: "set", max: n } });

  test("fe1-cond-6. a key typed while a selected number follows another device is kept, so the next key adds to it", async () => {
    const panel = await openCard(dm, run.bree);
    await openHpFields(panel);
    const max = panel.getByLabel("Max HP", { exact: true });
    // Real keys. A key placed by a script inside the draw would test nothing: the note, the draw and the selection are one
    // task, and no key lands in it. Each round moves the key a little toward the moment the change is drawn, so the rounds
    // stay around that moment however long the change takes to arrive.
    await max.evaluate((box) => {
      const page = globalThis as unknown as { rvttKeyOver: string };
      const field = box as unknown as { value: string; addEventListener(type: string, listener: (e: { key: string }) => void): void };
      field.addEventListener("keydown", (e) => {
        if (e.key === "7") page.rvttKeyOver = field.value;
      });
    });
    const over = { "30": 0, "40": 0 };
    let after = 10;
    for (let round = 0; round < 50; round++) {
      await maxHp(30)();
      await waitFor("Max HP back at 30", async () => ((await max.inputValue()) === "30" ? true : null));
      await max.focus();
      await max.selectText();
      try {
        const change = sleep(Math.max(0, -after)).then(maxHp(40));
        await sleep(Math.max(0, after));
        await dm.keyboard.press("7");
        await change;
        await waitFor("40 on the DM's page", () => (dmSocket.state?.characters[run.bree]?.actor.hp.max === 40 ? true : null));
        await dm.keyboard.press("8");
        const held = await dm.evaluate(() => (globalThis as unknown as { rvttKeyOver: string }).rvttKeyOver);
        assert.equal(await max.inputValue(), "78", `the key pressed ${after} ms after the change was sent, over ${held}`);
        assert.ok(held === "30" || held === "40", `the key found the box holding ${held}`);
        over[held]++;
        after += held === "30" ? 2 : -2;
      } finally {
        // Escape throws the typed number away, so it is never sent and the field follows again.
        await dm.keyboard.press("Escape");
      }
    }
    assert.ok(over["30"] >= 5 && over["40"] >= 5, `keys land on both sides of the draw: ${JSON.stringify(over)}`);
  });

  test("fe1-cond-7. a number following another device never touches a box of someone else's that has focus", async () => {
    const panel = await openCard(dm, run.bree);
    await openHpFields(panel);
    await maxHp(30)();
    const max = panel.getByLabel("Max HP", { exact: true });
    await waitFor("Max HP", async () => ((await max.inputValue()) === "30" ? true : null));
    await openGroup(panel, "Notes");
    const notes = panel.getByLabel("Note for DMs only", { exact: true });
    await notes.fill("");
    await notes.focus();
    await typeInTheGap("40", "h", maxHp(40));
    await dm.keyboard.type("i");
    assert.equal(await notes.inputValue(), "hi");
    await notes.fill("");
    await notes.blur();
  });
});
