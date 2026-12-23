import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import type { LogEntry, LogEvent } from "#shared/model.ts";
import { uuidv7 } from "#shared/ids.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { ConsoleWatch, openSideTab, OpSocket, reopenRoom, Shots, sideTabName, SocketWatch, startServer, tapCell, waitFor, type Server } from "./harness.ts";

/**
 * Where an HP change came from (docs/design/design-v1-damage-source.md, steps
 * `src-`), on the real server serving the production build. Dana the DM is
 * at a computer, Riley plays Morgan on a phone, and a TV is paired. The
 * moment the fresh-eyes testers met: the DM applies Skeleton 2's secret
 * damage to Morgan from its Apply to chip, and Morgan's Log names the
 * skeleton, where before it read as Morgan's own roll. Then a hidden
 * Shadow's hit, a roll for Skeleton 1 and the Shadow at once, Riley's roll
 * that named no creature, a heal from a roll for Thistle used from Riley's
 * HP entry, a typed amount, and a group save from an area the dragon cast.
 * The names follow Morgan's sight, and the TV gets no Log lines.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus four, one file after
 * another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 4;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-source-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const HP = 24;

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let rileyContext: BrowserContext;
let tvContext: BrowserContext;
let dm: Page;
let riley: Page;
let tv: Page;
let ops: OpSocket;
let rileyOps: OpSocket;
const dmSocket = new SocketWatch("dm");
const rileySocket = new SocketWatch("riley");
const tvSocket = new SocketWatch("tv");
const dmConsole = new ConsoleWatch("dm");
const rileyConsole = new ConsoleWatch("riley");
const tvConsole = new ConsoleWatch("tv");

const run = {
  roomId: "",
  roomName: `E2E fe source ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  rileyId: "",
  sceneId: "",
  bounds: { w: 30, h: 20 },
  morgan: { characterId: uuidv7(), id: uuidv7(), x: 8, y: 6 },
  sk1: { id: uuidv7(), name: "Skeleton 1", x: 10, y: 6 },
  sk2: { id: uuidv7(), name: "Skeleton 2", x: 9, y: 7 },
  shadow: { id: uuidv7(), name: "Shadow", x: 7, y: 7 },
  thistle: { id: uuidv7(), name: "Thistle", x: 6, y: 5 },
  dragon: { id: uuidv7(), name: "Young Red Dragon", x: 14, y: 6 },
  /** A custom area with the dragon as its caster and no spell preset. */
  cinders: uuidv7(),
  /** Skeleton 2's hit of src-2, whose line src-8 watches: its amount and the HP it left. */
  hit: { amount: 0, left: 0 },
};

type HpLine = Extract<LogEvent, { type: "hp" }>;

function hpEntries(log: readonly LogEntry[] | undefined): (LogEntry & { data: HpLine })[] {
  return (log ?? []).filter((e): e is LogEntry & { data: HpLine } => e.data?.type === "hp");
}

function actor(hp: number, extra: Record<string, unknown> = {}) {
  return { hp: { cur: hp, max: hp, temp: 0 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 9, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "", ...extra };
}

function morganHp(): number {
  return dmSocket.state!.characters[run.morgan.characterId]!.actor.hp.cur;
}

/** The newest HP line on a page's socket past `count`, once it lands. */
async function nextHp(watch: SocketWatch, count: number, what: string): Promise<LogEntry & { data: HpLine }> {
  return waitFor(what, () => hpEntries(watch.state?.log).slice(count).at(-1) ?? null);
}

/** A roll sent on a socket, its first line read back from the DM's log once it lands. */
async function roll(socket: OpSocket, to: "all" | "dm", rolls: Record<string, unknown>[]): Promise<{ id: string; total: number }> {
  const before = (dmSocket.state?.log ?? []).length;
  const tag = uuidv7();
  await socket.send({ t: "dice.roll", tag, to, rolls });
  const line = await waitFor("the roll's line", () => (dmSocket.state?.log ?? []).slice(before).find((e) => e.data?.type === "dice" && e.data.tag === tag) ?? null);
  const data = line.data as Extract<LogEvent, { type: "dice" }>;
  return { id: line.id, total: data.rolls.reduce((n, r) => n + r.total, 0) };
}

/** Riley's Log sheet on the phone, opened from Panels. */
async function rileyLog(): Promise<Locator> {
  const sheet = riley.locator('dialog[data-rvtt-sheet][aria-label="Log"]');
  if (!(await sheet.isVisible())) {
    await riley.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
    await riley.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Log/ }).tap();
    await sheet.waitFor();
  }
  return riley.getByRole("region", { name: "Log" });
}

/** The HP entry set to Heal: the resting strip's one button switches Damage and Heal, and the open entry has its modes as radios. */
async function healMode(bar: Locator): Promise<void> {
  const toggle = bar.locator("[data-rest-mode]");
  if (await toggle.isVisible()) {
    if ((await toggle.getAttribute("data-rest-mode")) !== "heal") await toggle.tap();
    await waitFor("the strip in Heal", async () => ((await toggle.getAttribute("data-rest-mode")) === "heal" ? true : null));
  } else await bar.getByRole("radio", { name: "Heal" }).check({ force: true });
}

async function closeRileyLog(): Promise<void> {
  const close = riley.getByRole("button", { name: "Close Log" });
  if (await close.isVisible()) await close.tap();
}

async function dmLog(): Promise<Locator> {
  await openSideTab(dm, "Log");
  return dm.getByRole("tabpanel", { name: /^Log/ });
}

/** Waits for a Log row whose whole text matches. */
async function row(log: Locator, words: RegExp, what: string): Promise<string> {
  const found = log.getByText(words);
  await found.first().waitFor({ timeout: 15_000 }).catch((err: unknown) => {
    throw new Error(`${what}: no row matches ${words}. ${(err as Error).message}`);
  });
  return (await found.last().innerText()).trim();
}

describe("raccoon-vtt where an HP change came from", { timeout: 360_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    rileyContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    tvContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    dm = await dmContext.newPage();
    riley = await rileyContext.newPage();
    tv = await tvContext.newPage();
    dmConsole.attach(dm);
    rileyConsole.attach(riley);
    tvConsole.attach(tv);
    await dmSocket.attach(dmContext, dm);
    await rileySocket.attach(rileyContext, riley);
    await tvSocket.attach(tvContext, tv);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, rileyConsole, tvConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
    rileyOps?.close();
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

  test("src-1. the DM makes a room at a computer, Riley joins on a phone as Morgan's player, a TV pairs, and the skeletons, a hidden Shadow, Thistle and a dragon stand near Morgan", async () => {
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
    const rileyCookie = (await rileyContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    rileyOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie: rileyCookie });

    await ops.send({ t: "character.create", character: { id: run.morgan.characterId, name: "Morgan", size: "medium", ownerIds: [run.rileyId], actor: actor(HP) } });
    const token = (id: string, extra: Record<string, unknown>) => ({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...extra } });
    await ops.send(token(run.morgan.id, { kind: "pc", name: "Morgan", x: run.morgan.x, y: run.morgan.y, disposition: "ally", ownerIds: [run.rileyId], actor: { ref: run.morgan.characterId } }));
    for (const s of [run.sk1, run.sk2]) await ops.send(token(s.id, { kind: "monster", name: s.name, x: s.x, y: s.y, disposition: "hostile", actor: { inline: actor(40, { srdId: "skeleton" }) } }));
    await ops.send(token(run.shadow.id, { kind: "monster", name: run.shadow.name, x: run.shadow.x, y: run.shadow.y, disposition: "hostile", visibility: "dm", actor: { inline: actor(40, { srdId: "shadow" }) } }));
    await ops.send(token(run.thistle.id, { kind: "npc", name: run.thistle.name, x: run.thistle.x, y: run.thistle.y, disposition: "ally", actor: { inline: actor(20) } }));
    await ops.send(token(run.dragon.id, { kind: "monster", name: run.dragon.name, x: run.dragon.x, y: run.dragon.y, size: "large", disposition: "hostile", actor: { inline: actor(178, { srdId: "young-red-dragon" }) } }));
    await waitFor("every shown token on Riley's map", () => [run.morgan, run.sk1, run.sk2, run.thistle, run.dragon].every((t) => rileySocket.state?.tokens[t.id]) || null);
    assert.equal(rileySocket.state?.tokens[run.shadow.id], undefined, "the hidden Shadow reached Riley");

    await openSideTab(dm, "DM");
    await dm.getByRole("button", { name: "Add a TV" }).click();
    const code = (await dm.locator('[aria-label^="Display code "]').textContent()) ?? "";
    await dm.getByRole("button", { name: "Done" }).click();
    await tv.goto(`${server.origin}/display`);
    await tv.getByLabel("Code from the DM's screen").fill(code);
    await tv.getByRole("button", { name: "Connect" }).click();
    await waitFor("the TV's snapshot", () => tvSocket.state);
    await dm.locator(".konvajs-content").first().waitFor();
  });

  test("src-2. the DM's chip applies Skeleton 2's secret damage to Morgan, and Riley's Log names the skeleton, never Morgan's own roll (FE-01)", async () => {
    // Riley rolls in the same second, as the tester did: a roll of his that names no creature.
    await roll(rileyOps, "all", [{ formula: "1d8+3", label: "Longsword damage, Slashing" }]);
    await tapCell(dm, run.bounds, run.sk2);
    const bar = dm.getByRole("dialog", { name: `${run.sk2.name} actions` });
    await bar.waitFor();
    await bar.getByRole("button", { name: "Roll", exact: true }).click();
    const dice = dm.getByRole("tabpanel", { name: /^Dice/ });
    await dice.getByRole("button", { name: /^Damage, / }).first().click();
    const last = dm.locator("[data-dice-last]");
    await last.getByRole("group", { name: "Apply to" }).waitFor();
    const chip = last.getByRole("button", { name: /^Apply \d+ .*damage to Morgan$/ });
    const label = (await chip.getAttribute("aria-label")) ?? "";
    const amount = Number(/^Apply (\d+) /.exec(label)?.[1]);
    assert.ok(amount > 0, `the chip's name: ${label}`);
    const seen = hpEntries(rileySocket.state?.log).length;
    await chip.click();
    const line = await nextHp(rileySocket, seen, "Morgan's HP line on Riley's socket");
    // Riley's copy holds who applied it and the skeleton in his sight, never a count, a line id or the roll's numbers.
    assert.deepEqual(line.data.source, { by: dmSocket.you!.memberId, dm: true, rolled: true, creatures: [{ tokenId: run.sk2.id }] });
    const left = HP - amount;
    run.hit = { amount, left };
    const log = await rileyLog();
    const words = await row(log, new RegExp(`^Morgan takes ${amount} damage from a roll for Skeleton 2, ${left}/${HP} left\\.$`), "Riley's Log");
    assert.doesNotMatch(words, /Riley/);
    await shots.take(riley, "src-2-riley-log-skeleton");
    await closeRileyLog();
    const desk = await dmLog();
    await row(desk, new RegExp(`^Morgan takes ${amount} damage from a roll for Skeleton 2, ${left}/${HP} left\\.$`), "the DM's Log");
  });

  test("src-3. the hidden Shadow's secret hit reads as the DM's for Riley, and names the Shadow for the DM", async () => {
    const hit = await roll(ops, "dm", [{ formula: "1d6+2", label: "Strength Drain damage, Necrotic", creature: { tokenId: run.shadow.id } }]);
    const before = morganHp();
    const seen = hpEntries(rileySocket.state?.log).length;
    await ops.send({ t: "actor.hp", target: { tokenId: run.morgan.id }, change: { kind: "damage", amount: hit.total }, roll: hit.id });
    const line = await nextHp(rileySocket, seen, "the Shadow's hit on Riley's socket");
    assert.deepEqual(line.data.source, { by: dmSocket.you!.memberId, dm: true }, "Riley's copy names the hidden Shadow or says it was rolled");
    const now = before - hit.total;
    await row(await rileyLog(), new RegExp(`^The DM applied ${hit.total} damage to Morgan, ${now}/${HP} left\\.$`), "Riley's Log");
    await closeRileyLog();
    await row(await dmLog(), new RegExp(`^Morgan takes ${hit.total} damage from a roll for Shadow, ${now}/${HP} left\\.$`), "the DM's Log");
  });

  test("src-4. one secret roll for Skeleton 1 and the hidden Shadow reads for Riley as Skeleton 1's alone, and for the DM names both", async () => {
    const mixed = await roll(ops, "dm", [
      { formula: "1d6+2", label: "Shortsword damage, Piercing", creature: { tokenId: run.sk1.id } },
      { formula: "1d6+2", label: "Strength Drain damage, Necrotic", creature: { tokenId: run.shadow.id } },
    ]);
    const before = morganHp();
    const seen = hpEntries(rileySocket.state?.log).length;
    await ops.send({ t: "actor.hp", target: { tokenId: run.morgan.id }, change: { kind: "damage", amount: mixed.total }, roll: mixed.id });
    const line = await nextHp(rileySocket, seen, "the mixed roll's HP line on Riley's socket");
    assert.deepEqual(line.data.source?.creatures, [{ tokenId: run.sk1.id }]);
    assert.equal(line.data.source?.more, undefined, "a count reached Riley");
    const now = Math.max(0, before - mixed.total);
    const tail = now > 0 ? `${now}/${HP} left\\.` : `0/${HP} left \\(Dying\\)\\.`;
    await row(await rileyLog(), new RegExp(`^Morgan takes ${mixed.total} damage from a roll for Skeleton 1, ${tail}$`), "Riley's Log");
    await closeRileyLog();
    await row(await dmLog(), new RegExp(`^Morgan takes ${mixed.total} damage from a roll for Skeleton 1 and Shadow, ${tail}$`), "the DM's Log");
    // Morgan back on his feet for what follows.
    await ops.send({ t: "actor.hp", target: { tokenId: run.morgan.id }, change: { kind: "set", cur: 10 } });
  });

  test("src-5. Riley's roll that named no creature, applied to Skeleton 2, reads as Riley's roll", async () => {
    const own = await roll(rileyOps, "all", [{ formula: "1d8+3", label: "Longsword damage, Slashing" }]);
    const seen = hpEntries(rileySocket.state?.log).length;
    await ops.send({ t: "actor.hp", target: { tokenId: run.sk2.id }, change: { kind: "damage", amount: own.total }, roll: own.id });
    const line = await nextHp(rileySocket, seen, "Skeleton 2's HP line on Riley's socket");
    assert.equal(line.data.source?.roller, run.rileyId);
    await row(await rileyLog(), /^Skeleton 2 takes damage from Riley's roll( \((Healthy|Bloodied)\))?\.$/, "Riley's Log");
    await closeRileyLog();
  });

  test("src-6. Riley taps Use on the DM's open heal for Thistle, and his Log says it came from a roll for Thistle; edited first, it says who applied it", async () => {
    const cure = await roll(ops, "all", [{ formula: "1d8+3", label: "Cure Wounds healing", creature: { tokenId: run.thistle.id } }]);
    await tapCell(riley, run.bounds, run.morgan);
    const bar = riley.getByRole("dialog", { name: "Morgan actions" });
    await bar.waitFor();
    await healMode(bar);
    const use = bar.getByRole("button", { name: new RegExp(`^Use ${cure.total} \\(`) });
    await use.first().tap();
    const before = morganHp();
    const seen = hpEntries(rileySocket.state?.log).length;
    await bar.getByRole("button", { name: "Apply", exact: true }).tap();
    const line = await nextHp(rileySocket, seen, "Morgan's heal on Riley's socket");
    assert.deepEqual(line.data.source, { by: run.rileyId, rolled: true, creatures: [{ tokenId: run.thistle.id }] });
    const now = Math.min(HP, before + cure.total);
    await row(await rileyLog(), new RegExp(`^Morgan regains ${cure.total} HP from a roll for Thistle, ${now}/${HP} now\\.$`), "Riley's Log");
    await closeRileyLog();

    // The chip filled, then the amount edited: the entry cites nothing.
    await ops.send({ t: "actor.hp", target: { tokenId: run.morgan.id }, change: { kind: "set", cur: 10 } });
    await healMode(bar);
    const again = await roll(ops, "all", [{ formula: "1d8+3", label: "Cure Wounds healing", creature: { tokenId: run.thistle.id } }]);
    await bar.getByRole("button", { name: new RegExp(`^Use ${again.total} \\(`) }).first().tap();
    const field = bar.getByLabel("HP change");
    await field.fill("3");
    const typed = hpEntries(rileySocket.state?.log).length;
    await bar.getByRole("button", { name: "Apply", exact: true }).tap();
    const edited = await nextHp(rileySocket, typed, "the typed heal on Riley's socket");
    assert.deepEqual(edited.data.source, { by: run.rileyId });
    await row(await rileyLog(), new RegExp(`^Riley healed Morgan for 3 HP, 13/${HP} now\\.$`), "Riley's Log");
    await closeRileyLog();
  });

  test("src-7. Save and damage on a custom area the dragon cast, then Apply, names the dragon on Morgan's line, and Undo with Apply again names it once more", async () => {
    // Over Morgan alone. It has no spell preset, so the page starts from the fallback fill (D-261222-269).
    await ops.send({ t: "template.create", template: { id: run.cinders, sceneId: run.sceneId, shape: "sphere", size: 5, origin: { x: run.morgan.x + 0.5, y: run.morgan.y + 0.5, z: 0 }, yaw: 0, includeOrigin: true, color: "#e5484d", label: "Cinders", casterId: run.dragon.id, ownerId: dmSocket.you!.memberId, visibility: "all" } });
    await openSideTab(dm, "Areas");
    const panel = dm.getByRole("tabpanel", { name: sideTabName("Areas") });
    await panel.locator("li").filter({ hasText: "Cinders" }).getByRole("button", { name: "Save and damage" }).click();
    await panel.getByRole("group", { name: "Creatures" }).getByText("Morgan", { exact: true }).waitFor();
    await panel.getByRole("radiogroup", { name: "What they roll" }).getByRole("radio", { name: "No save" }).check({ force: true });
    const damage = panel.getByLabel("Damage", { exact: true });
    await damage.fill("4");
    await damage.blur();
    const from: HpLine["source"] = { by: dmSocket.you!.memberId, dm: true, creatures: [{ tokenId: run.dragon.id }] };
    const hurt = morganHp();
    for (const time of ["the first Apply", "Apply again after Undo"]) {
      const seen = hpEntries(rileySocket.state?.log).length;
      await panel.getByRole("button", { name: /^Apply: / }).click();
      const line = await nextHp(rileySocket, seen, `Morgan's line from ${time}`);
      assert.deepEqual(line.data.source, from, time);
      assert.deepEqual([line.data.amount, line.data.left?.cur], [4, hurt - 4], time);
      if (time === "the first Apply") {
        await ops.step("undo");
        await waitFor("Morgan's HP back", () => (morganHp() === hurt ? true : null));
      }
    }
    await row(await rileyLog(), new RegExp(`^Morgan takes 4 damage from Young Red Dragon, ${hurt - 4}/${HP} left\\.$`), "Riley's Log");
    await closeRileyLog();
  });

  test("src-8. Skeleton 2 hidden: Riley's line loses its name live, and gets it back when shown; the Shadow revealed never names itself on an older line", async () => {
    const log = await rileyLog();
    const named = new RegExp(`^Morgan takes ${run.hit.amount} damage from a roll for Skeleton 2, ${run.hit.left}/${HP} left\\.$`);
    await row(log, named, "Riley's Log before the hide");
    await ops.send({ t: "token.update", tokenId: run.sk2.id, patch: { visibility: "dm" } });
    await waitFor("the name gone from Riley's Log", async () => ((await log.getByText(named).count()) === 0 ? true : null));
    await row(log, new RegExp(`^The DM applied ${run.hit.amount} damage to Morgan, ${run.hit.left}/${HP} left\\.$`), "Riley's Log with Skeleton 2 hidden");
    await ops.send({ t: "token.update", tokenId: run.sk2.id, patch: { visibility: "all" } });
    await row(log, named, "Riley's Log with Skeleton 2 shown again");
    await ops.send({ t: "token.update", tokenId: run.shadow.id, patch: { visibility: "all" } });
    await waitFor("the Shadow on Riley's map", () => rileySocket.state?.tokens[run.shadow.id] ?? null);
    await riley.waitForTimeout(500);
    assert.equal(await log.getByText(/from a roll for Shadow/).count(), 0, "a creature hidden when the change was made is named once revealed");
    await shots.take(riley, "src-8-riley-log-sight");
    await closeRileyLog();
  });

  test("src-9. the TV gets no Log lines and so no source", () => {
    assert.equal((tvSocket.state?.log ?? []).length, 0, "the TV holds Log lines");
    assert.ok(!tvSocket.received.some((f) => f.includes('"rolled":true')), "a source reached the TV");
  });

  for (const view of [
    { width: 390, height: 844, scale: 2 },
    { width: 320, height: 568, scale: 1 },
    { width: 320, height: 568, scale: 1.3 },
  ]) {
    const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
    test(`src-10. Riley's Log rows wrap whole and stay aligned: ${label}`, async () => {
      await riley.setViewportSize({ width: view.width, height: view.height });
      await riley.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), view.scale);
      await reopenRoom(riley);
      await riley.getByRole("status", { name: "Connected" }).first().waitFor();
      const log = await rileyLog();
      const longest = log.getByText(/from a roll for Skeleton 2, /).first();
      await longest.waitFor();
      const wide = await longest.evaluate((el) => ({ holds: el.scrollWidth, shows: el.clientWidth }));
      assert.ok(wide.shows > 0 && wide.holds <= wide.shows + 1, `a sourced row ran past its width: ${wide.holds} px in ${wide.shows}`);
      assert.deepEqual(alignmentLines(await measureAlignment(log), `Riley's Log at ${label}`), []);
      if (view.scale === 2) await shots.take(riley, "src-10-riley-log-200");
      await closeRileyLog();
    });
  }

  test("src-11. nothing went wrong in the browsers", () => {
    for (const c of [dmConsole, rileyConsole, tvConsole]) assert.deepEqual(c.errors, [], `${c.label}'s console errors`);
  });
});
