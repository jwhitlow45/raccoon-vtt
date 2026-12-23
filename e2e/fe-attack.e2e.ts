import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { LogEntry, LogEvent } from "#shared/model.ts";
import { uuidv7 } from "#shared/ids.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { ConsoleWatch, diceFoldsOpen, openSideTab, OpSocket, reopenRoom, Shots, sideTabName, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";

/**
 * What an attack roll means (docs/design/design-v1-roll-clarity.md, steps `fa-`),
 * on the real server serving the production build. Dana the DM is at a
 * computer and Riley plays Morgan, a character with a stat block, on a
 * phone. On Skeleton 1's turn the DM presses Adv on the turn card, attacks,
 * and reads the total against the party's AC, on the card and under the
 * Dice panel's newest roll. On Morgan's turn Riley reads that the DM
 * decides. The DM's open attack against a typed AC reaches Riley's phone
 * without that AC or its verdict. Then the formula field's hint at each
 * width, a roll nobody named, and the card at every size.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus four, one file after
 * another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 4;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-attack-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
/** Every size the turn card is measured at. */
const SIZES = [
  { ...DESK, scale: 1 },
  { ...DESK, scale: 1.3 },
  { ...DESK, scale: 2 },
  { width: 820, height: 1180, scale: 1 },
  { width: 820, height: 1180, scale: 1.3 },
  { width: 844, height: 390, scale: 1 },
  { width: 844, height: 390, scale: 1.3 },
  { ...PHONE, scale: 1 },
  { ...PHONE, scale: 1.3 },
  { ...PHONE, scale: 2 },
  { width: 320, height: 568, scale: 1 },
  { width: 320, height: 568, scale: 1.3 },
];
/** An AC no creature here has, so finding it on Riley's device can only be the DM's typed one. */
const TYPED_AC = 23;
/** Rolls tried for a d20 that neither misses nor hits by itself: 1 in 10 decides, so 12 in a row never happen. */
const TRIES = 12;

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let rileyContext: BrowserContext;
let dm: Page;
let riley: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const rileySocket = new SocketWatch("riley");
const dmConsole = new ConsoleWatch("dm");
const rileyConsole = new ConsoleWatch("riley");

const run = {
  roomId: "",
  roomName: `E2E fe attack ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  rileyId: "",
  sceneId: "",
  morgan: { characterId: uuidv7(), id: uuidv7(), entry: uuidv7() },
  sk1: { id: uuidv7(), entry: uuidv7() },
  sk2: uuidv7(),
  thistle: uuidv7(),
  bree: uuidv7(),
};

type DiceLine = Extract<LogEvent, { type: "dice" }>;

function diceLines(watch: SocketWatch): { id: string; data: DiceLine }[] {
  return (watch.state?.log ?? []).flatMap((e: LogEntry) => (e.data?.type === "dice" ? [{ id: e.id, data: e.data }] : []));
}

function actor(ac: number, extra: Record<string, unknown> = {}) {
  return { hp: { cur: 40, max: 40, temp: 0 }, life: "alive", ac, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "", ...extra };
}

/** Text as a reader sees it, its unbroken spaces read as spaces. */
const plain = (text: string) => text.replace(/\s+/g, " ").trim();

/** The kept d20 of a line's first roll, by the smaller or greater of two dice where it has a mode. */
function faceOf(line: DiceLine): number {
  const roll = line.rolls[0]!;
  return roll.mode === "dis" ? Math.min(...roll.faces) : roll.mode === "adv" ? Math.max(...roll.faces) : roll.faces[0]!;
}

/** Presses until the d20 decides nothing by itself, and gives that line. A button still busy with its last roll would ignore the press. */
async function plainAttack(watch: SocketWatch, by: string, button: Locator): Promise<DiceLine> {
  for (let i = 0; i < TRIES; i++) {
    const seen = diceLines(watch).length;
    await waitFor("the attack's button free", async () => ((await button.getAttribute("aria-busy")) !== "true" && (await button.isEnabled()) ? true : null));
    await button.click();
    const line = await waitFor("the attack's line", () => diceLines(watch).slice(seen).find((l) => l.data.by === by)?.data ?? null);
    const face = faceOf(line);
    if (face > 1 && face < 20) return line;
  }
  throw new Error(`every one of ${TRIES} attacks rolled a natural 1 or 20`);
}

/** The DM's words for a total against Morgan, Thistle and Bree, nearest first. */
function comparison(total: number, morgan = 15): string {
  const of = (name: string, ac: number) => `${name} (AC ${ac}): ${total >= ac ? "hit" : "miss"}`;
  return `Against ${of("Morgan", morgan)}, ${of("Thistle", 12)}, ${of("Bree", 16)}.`;
}

/** A turn card, unfolded where its size folds it to a row. */
async function cardOf(page: Page, name: string): Promise<Locator> {
  const card = page.getByRole("group", { name: `${name}'s turn`, exact: true });
  await card.waitFor();
  const show = card.getByRole("button", { name: `Show ${name}'s turn` });
  if (await show.isVisible()) await show.click();
  await card.locator("[data-card-attacks]").waitFor();
  return card;
}

const modes = (scope: Locator) => scope.getByRole("group", { name: "For the next roll" });
async function pressed(scope: Locator): Promise<{ adv: boolean; dis: boolean }> {
  const of = async (name: string) => (await modes(scope).getByRole("button", { name, exact: true }).getAttribute("aria-pressed")) === "true";
  return { adv: await of("Adv, Advantage"), dis: await of("Dis, Disadvantage") };
}

/** The Dice panel, in the side panel where the page has one, else as a phone's sheet. */
async function openDice(page: Page): Promise<Locator> {
  const wide = await page.getByRole("tablist", { name: "Panels" }).isVisible();
  if (wide) {
    await openSideTab(page, "Dice");
    return page.getByRole("tabpanel", { name: sideTabName("Dice") });
  }
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
  if (!(await sheet.isVisible())) {
    await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
    await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Dice/ }).click();
    await sheet.waitFor();
  }
  return sheet;
}

async function closeSheet(page: Page, name: string): Promise<void> {
  const close = page.getByRole("button", { name: `Close ${name}` });
  if (await close.isVisible()) await close.click();
}

/** The page at a size, loaded again at it. */
async function openAt(page: Page, at: { width: number; height: number; scale: number }): Promise<void> {
  await page.setViewportSize({ width: at.width, height: at.height });
  await page.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), at.scale);
  await reopenRoom(page);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.evaluate(async () => {
    const { fonts } = (globalThis as unknown as { document: { fonts: { load(font: string): Promise<unknown>; ready: Promise<unknown> } } }).document;
    await fonts.load("16px Inter");
    await fonts.ready;
  });
}

const atName = (at: { width: number; height: number; scale: number }) => `${at.width} x ${at.height} at ${Math.round(at.scale * 100)}%`;

/** How many lines each "(AC 12): hit" of a comparison stands on. */
function verdictRows(line: Locator): Promise<{ words: string; rows: number }[]> {
  return line.evaluate((el) => {
    type Rect = { top: number; width: number };
    type TextNode = { data: string };
    const doc = (globalThis as unknown as { document: { createRange(): { setStart(n: TextNode, at: number): void; setEnd(n: TextNode, at: number): void; getClientRects(): ArrayLike<Rect> } } }).document;
    const node = (el as unknown as { firstChild: TextNode }).firstChild;
    return [...node.data.matchAll(/\(AC\s\d+\):\s(hit|miss)/g)].map((m) => {
      const range = doc.createRange();
      range.setStart(node, m.index);
      range.setEnd(node, m.index + m[0].length);
      const tops = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 0).map((r) => Math.round(r.top)));
      return { words: m[0], rows: tops.size };
    });
  });
}

describe("raccoon-vtt what an attack roll means", { timeout: 420_000, concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    rileyContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    for (const context of [dmContext, rileyContext]) await diceFoldsOpen(context);
    dm = await dmContext.newPage();
    riley = await rileyContext.newPage();
    dmConsole.attach(dm);
    rileyConsole.attach(riley);
    await dmSocket.attach(dmContext, dm);
    await rileySocket.attach(rileyContext, riley);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, rileyConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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

  test("fa-1. the DM makes a room, Riley joins on a phone as Morgan's player, and Skeleton 1's turn begins beside Morgan, Thistle and Bree", async () => {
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

    rileyConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
    await riley.goto(`${server.origin}/r/${run.roomId}`);
    await riley.getByLabel("Player password").fill(run.password);
    await riley.getByRole("button", { name: "Next" }).tap();
    await riley.getByLabel("Your name").fill("Riley");
    await riley.getByRole("button", { name: "Join", exact: true }).tap();
    await waitFor("Riley's snapshot", () => rileySocket.state);
    rileyConsole.allow = [];
    await riley.getByRole("status", { name: "Connected" }).first().waitFor();
    run.rileyId = rileySocket.you!.memberId;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "character.create", character: { id: run.morgan.characterId, name: "Morgan", size: "medium", ownerIds: [run.rileyId], level: 5, actor: actor(15) } });
    await ops.send({
      t: "character.update",
      characterId: run.morgan.characterId,
      patch: {
        stats: {
          abilities: { str: 16, dex: 14, con: 12, int: 10, wis: 12, cha: 10 },
          saves: [],
          skills: {},
          adjust: {},
          defenses: {},
          rolls: [{ id: "r-longsword", name: "Longsword", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", type: "slashing", mod: true }] }],
        },
      },
    });
    const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...extra } });
    await ops.send(token(run.morgan.id, { kind: "pc", name: "Morgan", x: 9, y: 6, disposition: "ally", ownerIds: [run.rileyId], actor: { ref: run.morgan.characterId } }));
    await ops.send(token(run.sk1.id, { kind: "monster", name: "Skeleton 1", x: 10, y: 6, disposition: "hostile", actor: { inline: actor(14, { srdId: "skeleton" }) } }));
    await ops.send(token(run.sk2, { kind: "monster", name: "Skeleton 2", x: 10, y: 7, disposition: "hostile", actor: { inline: actor(14, { srdId: "skeleton" }) } }));
    await ops.send(token(run.thistle, { kind: "npc", name: "Thistle", x: 7, y: 6, disposition: "ally", actor: { inline: actor(12) } }));
    await ops.send(token(run.bree, { kind: "npc", name: "Bree", x: 5, y: 6, disposition: "ally", actor: { inline: actor(16) } }));
    await ops.send({ t: "encounter.start", entries: [{ id: run.sk1.entry, tokenId: run.sk1.id, value: 20 }, { id: run.morgan.entry, tokenId: run.morgan.id, value: 10 }] });
    // A fight starts on nobody's turn. The first Next begins the first one.
    await ops.send({ t: "encounter.next" });
    await waitFor("Skeleton 1's turn", () => (dmSocket.state?.encounter?.activeEntryId === run.sk1.entry ? true : null));
  });

  test("fa-2. the card's Adv and Dis are the Dice panel's: a press on either shows on both, and the next attack takes it from both", async () => {
    const card = await cardOf(dm, "Skeleton 1");
    const dice = await openDice(dm);
    assert.deepEqual(await pressed(card), { adv: false, dis: false });
    assert.equal(await modes(card).getByRole("button").count(), 2, "the card's group holds more than Adv and Dis");
    await modes(card).getByRole("button", { name: "Adv, Advantage", exact: true }).click();
    await waitFor("Adv on the Dice panel", async () => ((await pressed(dice)).adv ? true : null));
    await modes(dice).getByRole("button", { name: "Dis, Disadvantage", exact: true }).click();
    await waitFor("Dis on the card", async () => ((await pressed(card)).dis ? true : null));
    assert.deepEqual(await pressed(card), await pressed(dice), "the two show one choice");
    if ((await pressed(card)).adv) await modes(card).getByRole("button", { name: "Adv, Advantage", exact: true }).click();
    const seen = diceLines(dmSocket).length;
    await card.getByRole("button", { name: "Attack, Shortsword", exact: true }).click();
    const line = await waitFor("the attack's line", () => diceLines(dmSocket).slice(seen)[0]?.data ?? null);
    assert.equal(line.rolls[0]!.mode, "dis", "the attack took the Dis pressed for it");
    await waitFor("both groups let go", async () => {
      const [a, b] = [await pressed(card), await pressed(dice)];
      return !a.adv && !a.dis && !b.adv && !b.dis ? true : null;
    });
  });

  test("fa-3. the DM reads the attack against Morgan, Thistle and Bree, on the card between the result and the damage and under the newest roll alike, and a new AC changes it with the same creatures in the same order", async () => {
    const card = await cardOf(dm, "Skeleton 1");
    const line = await plainAttack(dmSocket, dmSocket.you!.memberId, card.getByRole("button", { name: "Attack, Shortsword", exact: true }));
    const { total } = line.rolls[0]!;
    const onCard = card.locator("[data-attack-line]");
    const newest = (await openDice(dm)).locator("[data-dice-last] [data-attack-line]");
    for (const place of [onCard, newest]) await waitFor("the comparison", async () => (plain(await place.innerText().catch(() => "")) === comparison(total) ? true : null));
    await waitFor("the words said with the result", async () => {
      const said = (await dm.locator('[role="status"]').allTextContents()).filter((t) => t.includes("Against "));
      return said.length === 1 && said[0]!.endsWith(comparison(total)) ? true : null;
    });

    // Shield, and Thistle walks off: her place and Bree's stay, and Morgan's AC is the one he has now.
    await ops.send({ t: "character.update", characterId: run.morgan.characterId, patch: { actor: { ac: 20 } } });
    await ops.send({ t: "token.update", tokenId: run.thistle, patch: { x: 1, y: 1 } });
    for (const place of [onCard, newest]) await waitFor("Morgan's new AC in the line", async () => (plain(await place.innerText()) === comparison(total, 20) ? true : null)).catch(async (err: unknown) => {
      throw new Error(`${(err as Error).message}, the line: ${plain(await place.innerText())}`);
    });
    assert.equal((await dm.locator('[role="status"]').allTextContents()).filter((t) => t.includes("AC 20")).length, 0, "the changed AC was said");
    await ops.send({ t: "character.update", characterId: run.morgan.characterId, patch: { actor: { ac: 15 } } });
    await ops.send({ t: "token.update", tokenId: run.thistle, patch: { x: 7, y: 6 } });
    await waitFor("Morgan's own AC back in the line", async () => (plain(await onCard.innerText()) === comparison(total) ? true : null));

    // Last, since the damage takes the attack's place as the newest roll.
    await card.getByRole("button", { name: /^Damage, Shortsword/ }).click();
    const result = card.locator("[data-card-result]");
    await result.getByText(/Piercing damage/).waitFor();
    const words = plain(await result.innerText());
    assert.match(words, new RegExp(`^${total} ?to hit(, [A-Z][a-z]+)* Against .*\\. \\d+ ?Piercing damage`), `the result reads: ${words}`);
    await shots.take(dm, "fa-3-comparison");
  });

  test("fa-4. Again on the newest roll is an attack still, and a roll of no Attack button has no such line", async () => {
    const dice = await openDice(dm);
    const last = dice.locator("[data-dice-last]");
    await plainAttack(dmSocket, dmSocket.you!.memberId, (await cardOf(dm, "Skeleton 1")).getByRole("button", { name: "Attack, Shortsword", exact: true }));
    const line = await plainAttack(dmSocket, dmSocket.you!.memberId, last.getByRole("button", { name: "Again" }));
    await waitFor("the comparison under Again's roll", async () => (plain(await last.locator("[data-attack-line]").innerText().catch(() => "")) === comparison(line.rolls[0]!.total) ? true : null));
    const seen = diceLines(dmSocket).length;
    await dice.getByLabel("Dice formula", { exact: true }).fill("1d20+5");
    await dice.getByLabel("Dice formula", { exact: true }).press("Enter");
    await waitFor("the typed roll", () => diceLines(dmSocket)[seen] ?? null);
    await last.locator("[data-result-label]").filter({ hasText: /^1d20\+5$/ }).waitFor();
    assert.equal(await last.locator("[data-attack-line]").count(), 0, "a typed roll reads as an attack");
  });

  test("fa-5. the DM's open attack against a typed AC: whole in the DM's Log, and no AC or verdict on Riley's phone, in its Log, its Recent rolls or any frame", async () => {
    const tag = uuidv7();
    const seen = diceLines(rileySocket).length;
    await ops.send({
      t: "dice.roll",
      tag,
      to: "all",
      ac: TYPED_AC,
      rolls: [run.sk1.id, run.sk2].map((tokenId) => ({ formula: "1d20+5", label: "Shortsword", creature: { tokenId } })),
    });
    const whole = await waitFor("the attack in the DM's room", () => diceLines(dmSocket).find((l) => l.data.tag === tag) ?? null);
    assert.equal(whole.data.ac, TYPED_AC);
    // Riley's copy of another member's roll has no tag, so it is found by the batch both copies hold.
    const theirs = await waitFor("the attack on Riley's phone", () => diceLines(rileySocket).slice(seen).find((l) => l.data.batch === whole.data.batch) ?? null);
    assert.ok(!("ac" in theirs.data), "Riley's copy holds the AC");
    assert.ok(!rileySocket.received.some((f) => f.includes(`"ac":${TYPED_AC}`)), "a frame to Riley's phone holds the AC");
    await openSideTab(dm, "Chat");
    await dm.getByRole("tabpanel", { name: /^Chat/ }).getByText(new RegExp(`against AC ${TYPED_AC}: `)).first().waitFor();

    await riley.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
    await riley.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Chat/ }).tap();
    const log = riley.getByRole("region", { name: "Chat" });
    await log.getByText(/Shortsword/).first().waitFor();
    assert.equal(await log.getByText(/against AC|: hit|: miss|Critical Hit/).count(), 0, "Riley's Log reads a verdict");
    await shots.take(riley, "fa-5-riley-log");
    await closeSheet(riley, "Chat");
    const dice = await openDice(riley);
    const rows = dice.locator("[data-roll-row]").filter({ hasText: "Shortsword" });
    await rows.first().waitFor();
    for (const row of await rows.allInnerTexts()) assert.doesNotMatch(row, /\b(Hit|Miss|AC)\b/, `a Recent rolls row reads: ${row}`);
    await closeSheet(riley, "Dice");
  });

  test("fa-6. on Morgan's turn Riley's own attack says the DM decides, on the card and under the newest roll, with no AC in either", async () => {
    await ops.send({ t: "encounter.next" });
    await waitFor("Morgan's turn on the phone", () => (rileySocket.state?.encounter?.activeEntryId === run.morgan.entry ? true : null));
    const card = await cardOf(riley, "Morgan");
    const line = await plainAttack(rileySocket, run.rileyId, card.getByRole("button", { name: "Attack, Longsword", exact: true }));
    const onCard = card.locator("[data-attack-line]");
    await onCard.waitFor();
    assert.equal(plain(await onCard.innerText()), "The DM decides if it hits.");
    assert.match(plain(await card.locator("[data-card-result]").innerText()), new RegExp(`^${line.rolls[0]!.total} ?to hit The DM decides if it hits\\.$`));
    assert.doesNotMatch(await card.innerText(), /\bAC\b/);
    assert.deepEqual(alignmentLines(await measureAlignment(card), "Morgan's turn card on the phone"), []);
    await shots.take(riley, "fa-6-riley-card");
    const last = (await openDice(riley)).locator("[data-dice-last]");
    await last.locator("[data-attack-line]").waitFor();
    assert.equal(plain(await last.locator("[data-attack-line]").innerText()), "The DM decides if it hits.");
    assert.deepEqual(alignmentLines(await measureAlignment(last), "Riley's newest roll"), []);
    await shots.take(riley, "fa-6-riley-newest");
    await closeSheet(riley, "Dice");
  });

  for (const at of [{ ...PHONE, scale: 1 }, { ...PHONE, scale: 1.3 }, { ...PHONE, scale: 2 }, { width: 320, height: 568, scale: 1.3 }]) {
    test(`fa-7. the empty field shows the longest hint that fits whole, and a roll nobody named shows its dice: ${atName(at)}`, async () => {
      await openAt(riley, at);
      const dice = await openDice(riley);
      const field = dice.getByLabel("Dice formula", { exact: true });
      const fit = await field.evaluate((el) => {
        type Style = { font: string; paddingLeft: string; paddingRight: string };
        type Canvas = { getContext(kind: "2d"): { font: string; measureText(text: string): { width: number } } };
        const page = globalThis as unknown as { getComputedStyle(el: unknown): Style; document: { createElement(tag: "canvas"): Canvas } };
        const style = page.getComputedStyle(el);
        const pen = page.document.createElement("canvas").getContext("2d");
        pen.font = style.font;
        const room = (el as unknown as { clientWidth: number }).clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const hints = ["1d20+5 Stealth or 2d6+3 fire", "1d20+5 Stealth", "1d20+5"];
        return { room, want: hints.find((hint) => pen.measureText(hint).width <= room) ?? "1d20+5" };
      });
      await waitFor("the hint that fits", async () => ((await field.getAttribute("placeholder")) === fit.want ? true : null)).catch(async () => {
        throw new Error(`${atName(at)}: the hint reads ${await field.getAttribute("placeholder")}, and ${fit.want} is the longest that fits ${fit.room} px`);
      });
      if (at.scale === 1) assert.equal(fit.want, "1d20+5 Stealth or 2d6+3 fire", "the long hint on a phone at 100%");
      else assert.match(fit.want, /Stealth/, "a hint that shows a name at every size measured");

      const seen = diceLines(rileySocket).length;
      await modes(dice).getByRole("button", { name: "Adv, Advantage", exact: true }).tap();
      await field.fill("1d20+5");
      await field.press("Enter");
      const line = (await waitFor("the unnamed roll", () => diceLines(rileySocket)[seen] ?? null)).data;
      assert.equal(line.rolls[0]!.formula, "2d20kh1+5", "the stored formula, which no reader is shown");
      const last = dice.locator("[data-dice-last]");
      await last.locator("[data-result-label]").filter({ hasText: /^1d20\+5$/ }).waitFor();
      assert.doesNotMatch(await last.innerText(), /2d20/);
      assert.deepEqual(alignmentLines(await measureAlignment(last), `an unnamed roll at ${atName(at)}`), []);
      await closeSheet(riley, "Dice");
    });
  }

  test("fa-8. the DM's card with the pair and the comparison is aligned at every size, and no verdict stands on another line than its AC", async () => {
    await ops.send({ t: "encounter.next" });
    await waitFor("Skeleton 1's turn again", () => (dmSocket.state?.encounter?.activeEntryId === run.sk1.entry ? true : null));
    const lines: string[] = [];
    let rolled: DiceLine | null = null;
    for (const at of SIZES) {
      await openAt(dm, at);
      const card = await cardOf(dm, "Skeleton 1");
      if (!rolled) {
        rolled = await plainAttack(dmSocket, dmSocket.you!.memberId, card.getByRole("button", { name: "Attack, Shortsword", exact: true }));
        await card.getByRole("button", { name: /^Damage, Shortsword/ }).click();
      }
      // After a reload the card reads its results back from the log, and compares them again.
      const onCard = card.locator("[data-attack-line]");
      await onCard.waitFor();
      await card.locator("[data-card-result]").getByText(/Piercing damage/).waitFor();
      assert.equal(plain(await onCard.innerText()), comparison(rolled.rolls[0]!.total), atName(at));
      await modes(card).waitFor();
      for (const verdict of await verdictRows(onCard)) if (verdict.rows !== 1) lines.push(`${atName(at)}: ${verdict.words} stands on ${verdict.rows} lines`);
      const [result, line, title] = await Promise.all([card.locator("[data-card-result] > span").first(), onCard, card.getByRole("button", { name: "Dismiss Skeleton 1's turn" })].map((part) => part.boundingBox()));
      const pair = await modes(card).boundingBox();
      assert.ok(result && line && title && pair, `${atName(at)}: a part of the card has no box`);
      if (line.y < result.y + result.height - 1) lines.push(`${atName(at)}: the comparison starts beside the result`);
      if (pair.y < title.y + title.height - 1) lines.push(`${atName(at)}: the pair is not under the title`);
      lines.push(...alignmentLines(await measureAlignment(card), `the turn card at ${atName(at)}`));
      if (at.scale !== 1.3) await shots.take(dm, `fa-8-card-${at.width}-${at.scale * 100}`);
    }
    assert.deepEqual(lines, []);
    await openAt(dm, { ...DESK, scale: 1 });
  });

  test("fa-9. nothing went wrong in the browsers", () => {
    for (const c of [dmConsole, rileyConsole]) assert.deepEqual(c.errors, [], `${c.label}'s console errors`);
  });
});
