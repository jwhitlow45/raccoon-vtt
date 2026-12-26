import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { Actor } from "#shared/model.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { barControl, ConsoleWatch, expandBar, hpApply, hpWay, hpWayBox, multiSelect, openPage, openSideTab, OpSocket, pagePoint, pressFit, Shots, sideTabName, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { openGroup } from "./helpers/groups.ts";

/**
 * One creature's screens, its token's card, the Token panel and a
 * character's page (steps `fe10token-`), on the real server serving the
 * production build:
 *
 * - 1: everything in them lines up at 1440 x 900, 390 x 844 and 320 x 568,
 *   at 100% and 130%, with every control 44 px or more.
 * - 2: with two conditions the stat block's line, Conditions and Reaction
 *   are in view at 1440 x 900 before anything scrolls, the block shut on
 *   what counts of it.
 * - 3: nothing the viewer types or turns on moves the HP rows or the button
 *   under their finger, and the line under the rows shows only while the
 *   panel runs under them.
 * - 4: the second tap of a double tap never answers a question the first
 *   one opened, and never picks from a list that came up under it.
 * - 5: a condition's box opens its form in place, and focus comes back to
 *   the box.
 * - 7: the card has Stat block one tap away, over Conditions, Uses and Hide
 *   on one line, and the gaps between the controls on its lines are equal
 *   to the eye.
 * - 9: a creature's state goes under its name before a word of the name
 *   breaks, for the DM and for a player, and the header is no taller for it
 *   at 100%.
 * - 10: on a full-height phone the panel's title stays whole beside the
 *   dock's button, which shortens the creature's name.
 * - 11: on the smallest phone at 130% a question shows its first line as it
 *   opens, not its buttons alone.
 * - 12: on a phone held sideways, in a fight and out of one, Mark dead ends
 *   the line with the HP, and the field, Apply and what shows the ways are
 *   whole at rest and with a number typed.
 * - 13: once a question closes by itself, a press on its way to it lands on
 *   nothing, one elsewhere counts, and so with the keyboard.
 * - 14: on a phone held sideways, numbers too long to share their line with
 *   Mark dead leave it under the HP rows, for Tab as well as for the eye,
 *   and while they grow or shrink the HP field keeps its focus and what was
 *   typed.
 * - 15: a change of light moves none of its choices, and Custom's fields
 *   come into view.
 * - 16: Conditions and Uses open on the first line of their list, under the
 *   row with their button, whose name does not stand under it again.
 * - 17: a player's card of another's creature holds Details, and a dead
 *   creature's says once what healing does.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus one hundred and four, one
 * file after another. The other environment variables are the smoke run's
 * (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 104;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-token-"));
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const WIDE = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SIZES = [WIDE, PHONE, { width: 320, height: 568 }];
const BOUNDS = { w: 16, h: 10 };
/** The longest a double tap's second tap is told apart (client/lib/pressAgain.ts), and a little more. */
const PAST = 600;

let server: Server;
let browser: Browser;
let context: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const dmConsole = new ConsoleWatch("dm");

const run = {
  roomId: "",
  roomName: `E2E token controls ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  password: "",
  thorn: { character: uuidv7(), id: uuidv7(), at: { x: 5, y: 6 } },
  boss: { id: uuidv7(), at: { x: 9, y: 6 } },
};

const button = (at: Locator | Page, name: string | RegExp): Locator => at.getByRole("button", { name, exact: typeof name === "string" });
/** The frame's four ways and Apply, to read their boxes. */
const entryParts = (at: Locator): Locator[] => [...(["Damage", "Heal", "Temp HP", "Set"] as const).map((way) => hpWay(at, way)), hpApply(at)];
const cardOf = (name: string): Locator => dm.getByRole("dialog", { name: `${name} actions` });
const actorOf = (tokenId: string): Partial<Actor> => {
  const { actor } = dmSocket.state!.tokens[tokenId]!;
  return "ref" in actor ? dmSocket.state!.characters[actor.ref]!.actor : actor.inline;
};

function actor(over: object): object {
  return { hp: { cur: 20, max: 20, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "", ...over };
}

let loaded = 0;
async function reopenAt(size: { width: number; height: number }, scale = 1): Promise<void> {
  // A page that loads the room too often in a row waits for the server's limit.
  const wait = 3_500 - (Date.now() - loaded);
  if (wait > 0) await dm.waitForTimeout(wait);
  loaded = Date.now();
  await dm.setViewportSize(size);
  await dm.evaluate((s) => {
    const { localStorage } = globalThis as unknown as { localStorage: { setItem(k: string, v: string): void; removeItem(k: string): void } };
    localStorage.setItem("rvtt.uiScale", String(s));
    localStorage.removeItem("rvtt.tokenPanelFolds");
  }, scale);
  await openPage(dm, `${server.origin}/r/${run.roomId.slice(0, 4)}-${run.roomId.slice(4)}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  await dm.locator(".konvajs-content").first().waitFor();
}

type Who = { id: string; at: { x: number; y: number }; name: string };
const THORN: Who = { ...run.thorn, name: "Thorn" };
const BOSS: Who = { ...run.boss, name: "Goblin Boss" };

async function openCard(who: Who): Promise<Locator> {
  const card = cardOf(who.name);
  if (await card.isVisible()) return card;
  const p = await pagePoint(dm, BOUNDS, { x: who.at.x + 0.5, y: who.at.y + 0.5 });
  await dm.mouse.click(p.x, p.y);
  await card.waitFor();
  return card;
}

async function openPanel(who: Who): Promise<Locator> {
  const card = await openCard(who);
  if (dm.viewportSize()!.width >= 900) await openSideTab(dm, "Token");
  else await (await barControl(card, "Details")).click();
  const panel = dm.getByRole("tabpanel", { name: "Token", exact: true }).or(dm.getByRole("region", { name: "Token", exact: true }));
  await panel.locator("[data-creature-header]").waitFor();
  return panel;
}

async function openCharacter(): Promise<Locator> {
  const wide = dm.viewportSize()!.width >= 900;
  if (wide) await openSideTab(dm, "Characters");
  else {
    await dm.locator('button[title="Panels"]').click();
    await dm.getByRole("list", { name: "Panels" }).getByRole("button", { name: /^Characters/ }).click();
  }
  const panel = wide ? dm.getByRole("tabpanel", { name: sideTabName("Characters") }) : dm.locator("dialog[data-rvtt-sheet]");
  await panel.locator(`[data-opener="character:${run.thorn.character}"]`).first().click();
  // The panel takes the character's name as its title.
  const page = wide ? dm.getByRole("tabpanel").filter({ has: dm.locator("[data-creature-header]") }) : panel;
  await page.locator("[data-creature-header]").waitFor();
  return page;
}

/**
 * The gaps on each line of a row that differ by more than 1 px, measured
 * between what is seen: a box from its edge, words without one from their
 * letters and their sign. Also tap areas less than 4 px apart. What a row
 * sets at its right end, as Hide is, ends where the row does and stands no
 * closer than the others.
 */
async function unevenGaps(row: Locator): Promise<string[]> {
  const seen = await row.locator("button").evaluateAll((els) =>
    els.map((el) => {
      type Box = { left: number; right: number; top: number };
      type Node = { textContent: string | null; style: { marginInlineStart: string }; parentElement: Node; hasAttribute(name: string): boolean; getBoundingClientRect(): Box; querySelectorAll(what: string): Iterable<Node>; closest(what: string): Node };
      const node = el as unknown as Node;
      const tap = node.getBoundingClientRect();
      const inside = [...node.querySelectorAll("[data-words], svg")].map((n) => n.getBoundingClientRect());
      const bare = node.hasAttribute("data-hang");
      return {
        name: (node.textContent ?? "").trim(),
        top: tap.top,
        tap: [tap.left, tap.right] as const,
        // How far short of the row's end one set there stops.
        short: node.parentElement.style.marginInlineStart === "auto" ? node.closest("[data-bar-row]").getBoundingClientRect().right - tap.right : null,
        eye: bare ? ([Math.min(...inside.map((b) => b.left)), Math.max(...inside.map((b) => b.right))] as const) : ([tap.left, tap.right] as const),
      };
    }),
  );
  const lines: string[] = [];
  let first: number | null = null;
  for (const [i, next] of seen.entries()) {
    const before = seen[i - 1];
    if (!before || Math.abs(before.top - next.top) > 1) continue;
    const gap = next.eye[0] - before.eye[1];
    first ??= gap;
    if (next.short !== null && Math.abs(next.short) > 1) lines.push(`${next.name} stops ${next.short.toFixed(1)} px short of the row's end`);
    if (next.short === null ? Math.abs(gap - first) > 1 : gap < first - 1) lines.push(`${gap.toFixed(1)} px between ${before.name} and ${next.name}, ${first.toFixed(1)} px between the first two`);
    if (next.tap[0] - before.tap[1] < 3.9) lines.push(`${before.name} and ${next.name} are ${(next.tap[0] - before.tap[1]).toFixed(1)} px apart to a finger`);
  }
  return lines;
}

/** Two taps on one spot, the second late enough to find what the first one put there. */
async function twice(at: Locator): Promise<void> {
  await at.scrollIntoViewIfNeeded();
  await dm.waitForTimeout(100);
  const box = (await at.boundingBox())!;
  const point = [box.x + box.width / 2, box.y + box.height / 2] as const;
  await dm.mouse.click(...point);
  await dm.waitForTimeout(120);
  await dm.mouse.click(...point);
  await dm.waitForTimeout(PAST);
}

const focusedName = (): Promise<string> =>
  dm.evaluate(() => {
    const el = (globalThis as unknown as { document: { activeElement: { getAttribute(n: string): string | null; textContent: string | null } } }).document.activeElement;
    return (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
  });

/** Every control under 44 px either way, in the page's own px, but for a link in a sentence, a number's own explanation in a line of numbers, and the window's corner, which only a mouse drags. */
function small(at: Locator, scale: number): Promise<string[]> {
  return at.evaluate(
    (node, by) => {
      type El = { getBoundingClientRect(): { width: number; height: number }; textContent: string | null; getAttribute(n: string): string | null; matches(s: string): boolean; closest(s: string): El | null; querySelectorAll(s: string): Iterable<El> };
      return [...(node as unknown as El).querySelectorAll('button, input:not([type="radio"]):not([type="checkbox"]):not([type="file"]), [role="switch"], select')].flatMap((el) => {
        // A field in its label, as a number with its unit beside it, is pressed anywhere on the label.
        const box = (el.closest("label") ?? el).getBoundingClientRect();
        if (box.height === 0 || el.matches('[data-kind="goLink"], [data-resize-handle]') || /, (Passive Perception|Initiative)$/.test(el.getAttribute("aria-label") ?? "") || (box.width >= 44 * by - 0.5 && box.height >= 44 * by - 0.5)) return [];
        return [`${el.getAttribute("aria-label") ?? el.textContent} is ${box.width.toFixed(1)} x ${box.height.toFixed(1)}`];
      });
    },
    scale,
  );
}

async function clearConditions(): Promise<void> {
  for (const [target, id] of [[{ tokenId: run.boss.id }, run.boss.id], [{ characterId: run.thorn.character }, run.thorn.id]] as const) {
    for (const effect of actorOf(id).effects ?? []) await ops.send({ t: "actor.effect.remove", target, effectId: effect.id } as never);
  }
}

async function twoConditions(): Promise<void> {
  await clearConditions();
  for (const target of [{ tokenId: run.boss.id }, { characterId: run.thorn.character }]) {
    for (const key of ["poisoned", "prone"]) await ops.send({ t: "actor.effect.add", target, effect: { id: uuidv7(), key } } as never);
  }
}

/** The page of the DM, or of whoever `from` signed in, on a phone. */
async function onPhone(size: { width: number; height: number }, scale: number, from: BrowserContext = context): Promise<Page> {
  const phone = await browser.newContext({ viewport: size, isMobile: true, hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce", storageState: await from.storageState() });
  await phone.addInitScript((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), scale);
  const page = await phone.newPage();
  await openPage(page, `${server.origin}/r/${run.roomId.slice(0, 4)}-${run.roomId.slice(4)}`);
  await page.getByRole("status", { name: "Connected" }).first().waitFor();
  await page.locator(".konvajs-content").first().waitFor();
  return page;
}

/** A player signed in to the room, whose pages open from `context`. */
async function joinAs(name: string, color: string): Promise<{ context: BrowserContext; id: string }> {
  const player = await browser.newContext({ viewport: WIDE, reducedMotion: "reduce" });
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await player.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  const { ticket } = (await joined.json()) as { ticket: string };
  assert.ok((await player.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } })).ok());
  const id = await waitFor(name, () => Object.entries(dmSocket.state!.members).find(([, m]) => m?.name === name)?.[0]);
  return { context: player, id };
}

async function tapCard(page: Page, who: Who): Promise<Locator> {
  // A phone opens on a part of the map.
  await pressFit(page);
  const p = await pagePoint(page, BOUNDS, { x: who.at.x + 0.5, y: who.at.y + 0.5 });
  await page.touchscreen.tap(p.x, p.y);
  const card = page.getByRole("dialog", { name: `${who.name} actions` });
  await card.waitFor();
  return card;
}

/** How much of a control's height the card's edges, what stays at its top and "Scroll for more" cover, in px. */
const hides = (control: Locator): Promise<number> =>
  control.evaluate((node) => {
    type Box = { top: number; bottom: number };
    type El = { closest(s: string): El | null; querySelector(s: string): El | null; getBoundingClientRect(): Box };
    const el = node as unknown as El;
    const card = el.closest("[data-bar-scroll]")!;
    const [own, seen] = [el.getBoundingClientRect(), card.getBoundingClientRect()];
    const head = card.querySelector("[data-sticky-header]")?.getBoundingClientRect();
    const fade = card.querySelector("[data-scroll-fade] > *")?.getBoundingClientRect();
    const opener = el.closest("[data-opener-row]") ? undefined : card.querySelector("[data-opener-row]")?.getBoundingClientRect();
    const top = Math.max(own.top, seen.top, head?.bottom ?? 0, opener?.bottom ?? 0);
    const bottom = Math.min(own.bottom, seen.bottom, fade?.top ?? Infinity);
    return own.bottom - own.top - Math.max(0, bottom - top);
  });

/** A creature's name in its header: each word that stands on two lines, and where its state stands. */
function nameAndState(header: Locator): Promise<{ broken: string[]; state: "beside" | "under"; tall: number }> {
  return header.evaluate((node) => {
    type Box = { top: number; bottom: number; height: number; right: number; width: number };
    type Text = { data: string };
    type El = { textContent: string; childElementCount: number; parentElement: El; getBoundingClientRect(): Box; querySelector(s: string): El; querySelectorAll(s: string): Iterable<El> };
    const { document } = globalThis as unknown as { document: { createTreeWalker(on: El, what: number): { nextNode(): Text | null }; createRange(): { setStart(n: Text, at: number): void; setEnd(n: Text, at: number): void; getClientRects(): Iterable<Box> } } };
    const root = node as unknown as El;
    const name = root.querySelector("h3");
    // The line that the name and the state share.
    const line = name.parentElement.parentElement.getBoundingClientRect();
    const texts = document.createTreeWalker(name, 4);
    const broken: string[] = [];
    for (let text = texts.nextNode(); text; text = texts.nextNode()) {
      for (const word of text.data.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        const rects = [...range.getClientRects()];
        // A word longer than the whole line, with the state under it, has to break, and stays inside the line.
        const wide = rects.reduce((sum, r) => sum + r.width, 0);
        if (new Set(rects.map((r) => Math.round(r.top))).size > 1 && wide <= line.width) broken.push(word[0]);
        if (rects.some((r) => r.right > line.right + 0.5)) broken.push(`${word[0]} out of its line, not`);
      }
    }
    const state = [...root.querySelectorAll("span")].find((el) => el.childElementCount === 0 && el.textContent === "Healthy")!.getBoundingClientRect();
    return { broken, state: state.top >= name.getBoundingClientRect().bottom - 1 ? "under" : "beside", tall: root.getBoundingClientRect().height };
  });
}

/** The room gives a name it has had before a number of its own, so no two goblins share one. */
let goblinsMade = 0;

/** Three goblins side by side, which a tap can tell apart on the smallest phone. */
async function threeGoblins(): Promise<Who[]> {
  const goblins = [4, 7, 10].map((x) => ({ id: uuidv7(), at: { x, y: 2 }, name: `Goblin ${++goblinsMade}` }));
  for (const { id, at, name } of goblins) await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...at, disposition: "hostile", kind: "monster", name, actor: { inline: actor({}) } } } as never);
  return goblins;
}

/** Picks the three on a phone and opens "Delete 3 tokens?" in their card, once the double tap's wait is over. */
async function askThree(page: Page, goblins: readonly Who[]): Promise<Locator> {
  await (await barControl(await tapCard(page, goblins[0]!), "Multi-select")).tap();
  await page.waitForTimeout(PAST);
  for (const goblin of goblins.slice(1)) {
    const p = await pagePoint(page, BOUNDS, { x: goblin.at.x + 0.5, y: goblin.at.y + 0.5 });
    await page.touchscreen.tap(p.x, p.y);
    await page.waitForTimeout(PAST);
  }
  const group = page.locator('[role="dialog"][data-bar-mode]');
  await group.getByText("3 selected").first().waitFor();
  const opener = await barControl(group, /^Delete/);
  await opener.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const at = (await opener.boundingBox())!;
  await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
  const question = group.getByRole("group", { name: /^Delete 3 tokens\?/ });
  await question.waitFor();
  await page.waitForTimeout(PAST);
  return question;
}

describe("fe-token: a creature's card, panel and page", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir: path.join(work, "assets"), databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    context = await browser.newContext({ viewport: WIDE, reducedMotion: "reduce" });
    dm = await context.newPage();
    dmConsole.attach(dm);
    await dmSocket.attach(context, dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") console.error(`[${dmConsole.label}] errors`, dmConsole.errors, "warnings", dmConsole.warnings);
    ops?.close();
    if (run.roomId && context) {
      try {
        const res = await context.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } });
        if (!res.ok()) console.error(`Deleting room ${run.roomId} answered ${res.status()}`);
      } catch (err) {
        console.error(`Deleting room ${run.roomId} failed`, err);
      }
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("fe10token-0. a room with a character who has a stat block and class resources, and a monster", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).click();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const link = (await dm.locator("code").first().textContent()) ?? "";
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec(link);
    assert.ok(match, "the DM link names the room");
    run.roomId = match[1]!.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).click();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    run.sceneId = dmSocket.state!.meta.playerSceneId!;
    const cookie = (await context.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { bounds: BOUNDS, fogEnabled: false } });
    const axe = { id: "greataxe", name: "Greataxe", kind: "weapon", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d12", mod: true, type: "slashing" }] };
    const stats = { ...structuredClone(EMPTY_PC_STATS), abilities: { str: 18, dex: 14, con: 16, int: 8, wis: 12, cha: 10 }, rolls: [axe] };
    await ops.send({ t: "character.create", character: { id: run.thorn.character, name: "Thorn", size: "medium", level: 5, ownerIds: [], stats, actor: actor({ ac: 16, hp: { cur: 31, max: 52, temp: 5 }, passivePerception: 14 }) } } as never);
    await ops.send({ t: "character.update", characterId: run.thorn.character, patch: { resources: [{ id: uuidv7(), name: "Rage", max: 3, reset: "long" }] } } as never);
    const token = (id: string, at: { x: number; y: number }, more: object) => ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...at, disposition: "hostile", kind: "monster", ...more } } as never);
    await token(run.thorn.id, run.thorn.at, { kind: "pc", name: "Thorn", disposition: "ally", actor: { ref: run.thorn.character } });
    await token(run.boss.id, run.boss.at, { name: "Goblin Boss", hpVisibility: "label", actor: { inline: actor({ ac: 17, srdId: "goblin-boss", hp: { cur: 21, max: 21, temp: 0 } }) } });
    await waitFor("both tokens", () => (dmSocket.state!.tokens[run.boss.id] && dmSocket.state!.tokens[run.thorn.id] ? true : null));
  });

  test("fe10token-1. the card, the panel and the page line up at every size, with every control 44 px or more", async () => {
    await twoConditions();
    const lines: string[] = [];
    for (const size of SIZES) {
      for (const scale of [1, 1.3]) {
        const at = `${size.width}x${size.height}@${scale * 100}`;
        const see = async (what: string, box: Locator) => {
          await dm.waitForTimeout(300);
          lines.push(...alignmentLines(await measureAlignment(box), `${at} ${what}`), ...(await small(box, scale)).map((l) => `${at} ${what}: ${l}`));
          await shots.take(dm, `fe10token-${what.replaceAll(" ", "-")}-${at}`);
        };
        for (const who of [BOSS, THORN]) {
          await reopenAt(size, scale);
          const card = await openCard(who);
          await see(`card of ${who.name}`, card);
          await barControl(card, "Duplicate");
          await see(`card of ${who.name}, More open`, card);
          const panel = await openPanel(who);
          await see(`panel of ${who.name}`, panel);
          // The finder does not read a row whose box draws nothing of its own, as this one's on a narrow panel.
          const words = (await panel.getByRole("heading", { name: "Hit Points", exact: true }).boundingBox())!;
          const dead = (await button(panel, "Mark dead").boundingBox())!;
          const off = Math.abs(words.y + words.height / 2 - dead.y - dead.height / 2);
          if (off > 1) lines.push(`${at} panel of ${who.name}: "Hit Points" stands ${off} px off Mark dead's middle`);
        }
        await reopenAt(size, scale);
        await see("page of Thorn", await openCharacter());
      }
    }
    assert.deepEqual(lines, []);
  });

  test("fe10token-2. with none and with two conditions the stat block's line stands right under Hit Points, no lower than it did before the new controls, shut on what counts of it, with Conditions and Reaction in view under it", async () => {
    // Where its top stood then, in the panel and on the page, at the two sizes it was measured at: on the screen, and on a phone from the sheet's top, which the room sets.
    const most = [
      { size: WIDE, panel: 317, page: 818 },
      { size: PHONE, panel: 355, page: 811 },
    ];
    const block = (at: Locator) => at.locator('button[data-kind="openLine"]').filter({ hasText: /^Stat block/ }).first();
    // Once it holds still: a phone's sheet slides in.
    const top = async (at: Locator) => {
      let was = Number.NaN;
      return waitFor("the panel to hold still", async () => {
        const sheet = dm.locator("dialog[data-rvtt-sheet]");
        const from = (await sheet.count()) > 0 ? (await sheet.boundingBox())!.y : 0;
        const y = (await block(at).boundingBox())!.y - from;
        const still = y === was;
        was = y;
        await dm.waitForTimeout(100);
        return still ? y : null;
      });
    };
    for (const conditions of [0, 2]) {
      await (conditions === 0 ? clearConditions() : twoConditions());
      for (const { size, panel, page } of most) {
        const where = `${conditions} conditions at ${size.width}`;
        for (const who of [BOSS, THORN]) {
          await reopenAt(size);
          const at = await openPanel(who);
          const y = await top(at);
          assert.ok(y <= panel, `${who.name}'s panel, ${where}: ${y}`);
          assert.ok(y < (await at.getByRole("heading", { name: "Conditions" }).boundingBox())!.y, `${who.name}'s conditions under it, ${where}`);
          if (size !== WIDE) continue;
          assert.equal(await block(at).getAttribute("aria-expanded"), "false");
          assert.match(await block(at).innerText(), who === BOSS ? /CR 1, \d attacks?/ : /Level \d+/);
          // Only a fight brings the switch.
          const reaction = at.getByRole("switch", { name: "Reaction used", exact: true });
          if ((await reaction.count()) > 0) {
            const box = (await reaction.boundingBox())!;
            assert.ok(box.y + box.height <= size.height, `${who.name}'s Reaction ends at ${box.y + box.height}, ${where}`);
          }
        }
        await reopenAt(size);
        const y = await top(await openCharacter());
        assert.ok(y <= page, `Thorn's page, ${where}: ${y}`);
      }
    }
  });

  test("fe10token-3. nothing typed or turned on moves the HP rows, and the line under them shows only over what runs under it", async () => {
    await clearConditions();
    await reopenAt(WIDE);
    const card = await openCard(BOSS);
    const panel = await openPanel(BOSS);
    for (const [what, at] of [["card", card], ["panel", panel]] as const) {
      const field = at.locator("[data-rest-field]");
      const places = async () => [
        await field.boundingBox(),
        ...(await Promise.all([...entryParts(at), button(at, "Mark dead")].map((el) => el.boundingBox()))),
      ];
      const was = await places();
      // By the keyboard, since the panel keeps still for whoever types in it.
      await field.click();
      await dm.keyboard.type("7 fire");
      assert.deepEqual(await places(), was, `${what}: an amount typed`);
      await field.fill("");
      await ops.send({ t: "token.update", tokenId: run.boss.id, patch: { visibility: "dm" } } as never);
      await waitFor("the goblin hidden", () => dmSocket.state!.tokens[run.boss.id]!.visibility === "dm" || null);
      await dm.waitForTimeout(200);
      if (what === "card") assert.deepEqual(await places(), was, "card: hidden from players");
      await ops.send({ t: "token.update", tokenId: run.boss.id, patch: { visibility: "all" } } as never);
      await dm.waitForTimeout(200);
      assert.deepEqual(await places(), was, `${what}: shown again`);
      // Dead it shows no AC, whose shield is the tallest thing over the rows.
      const cur = (dmSocket.state!.tokens[run.boss.id]!.actor as { inline: { hp: { cur: number } } }).inline.hp.cur;
      await ops.send({ t: "actor.life", target: { tokenId: run.boss.id }, life: "dead" } as never);
      const revive = button(at, "Revive");
      await revive.waitFor();
      await dm.waitForTimeout(200);
      const mark = was.at(-1)!;
      // Mark dead's words end on the column's edge, its tap area past it, and Revive's box ends where the row under it does.
      const edge = was.at(-2)!.x + was.at(-2)!.width;
      const back = (await revive.boundingBox())!;
      assert.deepEqual([...(await Promise.all([field, ...entryParts(at)].map((el) => el.boundingBox()))), back.y, back.x + back.width], [...was.slice(0, -1), mark.y, edge], `${what}: dead`);
      await ops.send({ t: "actor.life", target: { tokenId: run.boss.id }, life: "alive" } as never);
      await ops.send({ t: "actor.hp", target: { tokenId: run.boss.id }, change: { kind: "set", cur } } as never);
      await button(at, "Mark dead").waitFor();
    }
    const hide = button(card, "Hide from players");
    const before = await hide.boundingBox();
    await hide.click();
    assert.deepEqual(await button(card, "Show to players").boundingBox(), before, "Hide and Show are one box");
    await dm.waitForTimeout(PAST);
    await button(card, "Show to players").click();
    await waitFor("the goblin shown", () => dmSocket.state!.tokens[run.boss.id]!.visibility === "all" || null);
    // The pencil opens its fields under the rows.
    const pencil = button(panel, "Edit Max HP and Temp HP");
    const rows = [await pencil.boundingBox(), await hpApply(panel).boundingBox()];
    await pencil.click();
    await panel.getByRole("spinbutton", { name: "Max HP" }).or(panel.getByRole("textbox", { name: "Max HP" })).first().waitFor();
    assert.deepEqual([await pencil.boundingBox(), await hpApply(panel).boundingBox()], rows, "the pencil's fields");
    await dm.waitForTimeout(PAST);
    await pencil.click();
    const lineColor = () => panel.locator("[data-quick-band]").evaluate((el) => (globalThis as unknown as { getComputedStyle(e: unknown): { borderBottomColor: string } }).getComputedStyle(el).borderBottomColor);
    // Shut, the panel is hardly taller than its room.
    await openGroup(panel, "Stat block");
    assert.match(await lineColor(), /, 0\)$/, "at rest");
    await dm.mouse.move(1260, 700);
    await dm.mouse.wheel(0, 300);
    await waitFor("the line under the rows", async () => !/, 0\)$/.test(await lineColor()) || null);
    await dm.mouse.wheel(0, -2000);
    await waitFor("no line at rest", async () => /, 0\)$/.test(await lineColor()) || null);
  });

  test("fe10token-4. the second tap of a double tap deletes nothing, adds nothing, attaches nothing and rests nobody", async () => {
    for (const size of [WIDE, PHONE]) {
      const at = `${size.width} px`;
      await clearConditions();
      await reopenAt(size);
      let panel = await openPanel(BOSS);
      await twice(button(panel, /^Delete/).first());
      const step = panel.getByRole("group", { name: /^Delete Goblin Boss\?/ });
      await step.waitFor();
      assert.ok(dmSocket.state!.tokens[run.boss.id], `${at}: two taps deleted the token`);
      const opener = (await button(panel, /^Delete…?$/).first().boundingBox())!;
      const red = (await step.locator('[data-kind="remove"], [data-kind="removeSolid"], button').last().boundingBox())!;
      assert.ok(red.y >= opener.y + opener.height, `${at}: the question's red button stands clear of the one that opened it`);
      await button(step, "Cancel").click();
      await step.waitFor({ state: "detached" });

      await twice(button(panel, "Add a condition"));
      await dm.waitForTimeout(200);
      assert.deepEqual(actorOf(run.boss.id).effects, [], `${at}: a double tap on Add put a condition on`);
      await button(panel, "Close").first().click();

      const card = cardOf("Goblin Boss");
      if (size === WIDE) {
        await barControl(card, "Duplicate");
        await twice(button(card, /^Delete/).first());
        assert.ok(dmSocket.state!.tokens[run.boss.id], `${at}: two taps on the card deleted the token`);
        await button(card, "Cancel").click();
      }

      await reopenAt(size);
      panel = await openCharacter();
      const uses = panel.locator('button[data-kind="openLine"]').filter({ hasText: /^Uses and rest/ });
      if ((await uses.getAttribute("aria-expanded")) === "false") await uses.click();
      await dm.waitForTimeout(PAST);
      const hp = structuredClone(actorOf(run.thorn.id).hp);
      await twice(panel.getByRole("button", { name: "Long Rest…", exact: true }));
      assert.deepEqual(actorOf(run.thorn.id).hp, hp, `${at}: a double tap on Long Rest finished it`);
    }
  });

  test("fe10token-5. a condition's box opens its form in place, and focus comes back to the box", async () => {
    await twoConditions();
    await reopenAt(WIDE);
    const panel = await openPanel(BOSS);
    const box = panel.locator("[data-effect-row]").filter({ hasText: "Poisoned" });
    await box.focus();
    await dm.keyboard.press("Enter");
    const back = button(panel, "Back");
    await back.waitFor();
    await dm.waitForTimeout(PAST);
    await back.click();
    await waitFor("focus on Poisoned", async () => /^Poisoned/.test(await focusedName()) || null);
    await box.click();
    await dm.waitForTimeout(PAST);
    await button(panel, "Remove").click();
    await waitFor("no longer poisoned", () => (actorOf(run.boss.id).effects ?? []).every((e) => e.key !== "poisoned") || null);
    await waitFor("focus kept in the section", async () => (await focusedName()) !== "" || null);
  });

  test("fe10token-7. Stat block is one tap on the card, over Conditions, which is no taller for it than before the new controls, and what stands on a line has equal gaps", async () => {
    /** The card of a monster with two conditions, open on a wide window, before the new controls. */
    const TALL_BEFORE = 551;
    await twoConditions();
    const lines: string[] = [];
    for (const size of SIZES) {
      for (const who of [BOSS, THORN]) {
        const at = `${size.width} px, ${who.name}`;
        await reopenAt(size);
        const card = await openCard(who);
        await expandBar(card);
        const block = button(card, "Stat block");
        const [ways, play] = [card.locator('[data-bar-row="goes"]'), card.locator('[data-bar-row="play"]')];
        const [over, under] = [(await block.boundingBox())!, (await button(play, "Conditions").boundingBox())!];
        if (over.y + over.height > under.y) lines.push(`${at}: Stat block does not stand over Conditions`);
        if (size === WIDE && who === BOSS) {
          const tall = (await card.boundingBox())!.height;
          if (tall > TALL_BEFORE) lines.push(`${at}: the card is ${tall} px tall`);
        }
        // The narrowest phone has no room for the three.
        const tops = await play.locator("button").evaluateAll((els) => els.map((el) => Math.round((el as unknown as { getBoundingClientRect(): { top: number } }).getBoundingClientRect().top)));
        if (size.width > 320 && new Set(tops).size > 1) lines.push(`${at}: Conditions, Uses and Hide stand on ${new Set(tops).size} lines`);
        for (const row of [ways, play]) lines.push(...(await unevenGaps(row)).map((l) => `${at}: ${l}`));
        await shots.take(dm, `fe10token-gaps-of-${who.name.replaceAll(" ", "-")}-${size.width}`);
        await block.click();
        await dm.locator('button[data-kind="openLine"][aria-expanded="true"]').filter({ hasText: /^Stat block/ }).first().waitFor();
      }
      // The two as a group, whose card has the same two lines.
      await reopenAt(size);
      await multiSelect(await openCard(BOSS));
      const thorn = await pagePoint(dm, BOUNDS, { x: THORN.at.x + 0.5, y: THORN.at.y + 0.5 });
      await dm.mouse.click(thorn.x, thorn.y);
      const group = dm.locator('[role="dialog"][data-bar-mode]');
      await group.getByText("2 selected").first().waitFor();
      await expandBar(group);
      for (const row of await group.locator("[data-bar-row]").all()) lines.push(...(await unevenGaps(row)).map((l) => `${size.width} px, a group: ${l}`));
      lines.push(...alignmentLines(await measureAlignment(group), `${size.width} px, a group`));
      await shots.take(dm, `fe10token-gaps-of-a-group-${size.width}`);
      await button(group, "Deselect all").click();
    }
    assert.deepEqual(lines, []);
  });

  test("fe10token-9. a creature's state goes under its name before a word of the name breaks, and makes the header no taller at 100%", async () => {
    const { context: pat, id: patId } = await joinAs("Pat", "#30a46c");
    // How tall each header was at 100% while the state always stood beside the name.
    const heroes = [
      { name: "Bramble Thistledown", at: { x: 2, y: 2 }, tall: { dm: 149.8, pat: 93.8, wide: 171.4 } },
      { name: "Thistledownbramblewood", at: { x: 2, y: 8 }, tall: { dm: 171.4, pat: 115.4, wide: 171.4 } },
    ].map((hero) => ({ ...hero, id: uuidv7(), character: uuidv7() }));
    const lines: string[] = [];
    const see = async (page: Page, who: string, at: string, most: number | null) => {
      const header = page.locator("[data-creature-header]").first();
      await header.waitFor();
      await page.waitForTimeout(400);
      const { broken, state, tall } = await nameAndState(header);
      if (broken.length > 0) lines.push(`${who} ${at}: ${broken.join(" and ")} on two lines`);
      if (most !== null && tall > most + 0.5) lines.push(`${who} ${at}: ${tall} px tall, and ${most} before`);
      lines.push(...alignmentLines(await measureAlignment(header), `${who} ${at}`));
      await shots.take(page, `fe10token-state-${who.replaceAll(" ", "-")}-${at}`);
      return state;
    };
    const stood = new Set<string>();
    try {
      for (const { name, at, id, character } of heroes) {
        await ops.send({ t: "character.create", character: { id: character, name, size: "medium", level: 5, ownerIds: [patId], actor: actor({ hp: { cur: 24, max: 24, temp: 0 }, ac: 15 }) } } as never);
        await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", ...at, disposition: "ally", kind: "pc", name, actor: { ref: character } } } as never);
      }
      for (const [who, signedIn] of [["dm", context], ["pat", pat]] as const) {
        for (const [size, scale] of [[{ width: 320, height: 568 }, 1.3], [PHONE, 1], [PHONE, 1.3], [PHONE, 1.5]] as const) {
          for (const hero of heroes) {
            const page = await onPhone(size, scale, signedIn);
            await (await barControl(await tapCard(page, hero), "Details")).tap();
            stood.add(await see(page, `${who} ${hero.name}`, `${size.width}@${scale * 100}`, scale === 1 ? hero.tall[who] : null));
            await page.context().close();
          }
        }
      }
      await reopenAt(WIDE);
      for (const hero of heroes) {
        await openPanel(hero);
        await see(dm, `dm ${hero.name}`, "wide", hero.tall.wide);
        await button(cardOf(hero.name), "Close").click();
      }
      assert.deepEqual(lines, []);
      assert.deepEqual([...stood].sort(), ["beside", "under"], "both places are seen");
    } finally {
      for (const { character } of heroes) await ops.send({ t: "character.delete", characterId: character } as never);
      await pat.close();
    }
  });

  test("fe10token-10. on a full-height phone the title Token stays whole beside the dock's button, which shortens the name it shows and still says all of it", async () => {
    const name = "Bramble Thistledown";
    const hero = { name, at: { x: 2, y: 2 }, id: uuidv7() };
    await ops.send({ t: "token.create", token: { id: hero.id, sceneId: run.sceneId, size: "medium", visibility: "all", ...hero.at, disposition: "ally", kind: "npc", name, actor: { inline: actor({}) } } } as never);
    try {
      for (const size of [PHONE, { width: 320, height: 568 }]) {
        const page = await onPhone(size, 1);
        await tapCard(page, hero);
        await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
        await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Token/ }).tap();
        const sheet = page.locator("dialog[data-rvtt-sheet]");
        await sheet.locator("[data-creature-header]").waitFor();
        await page.waitForTimeout(PAST);
        await button(sheet, "Expand sheet").tap();
        const chip = button(sheet, `Show ${name} actions`);
        await chip.waitFor();
        await page.waitForTimeout(400);
        const title = await sheet.getByRole("heading", { name: "Token", exact: true }).evaluate((el) => {
          const { scrollWidth, clientWidth } = el as unknown as { scrollWidth: number; clientWidth: number };
          return { needs: scrollWidth, has: clientWidth };
        });
        assert.ok(title.needs <= title.has, `${size.width} px: Token needs ${title.needs} px and has ${title.has}`);
        const [box, close] = [(await chip.boundingBox())!, (await button(sheet, "Close Token").boundingBox())!];
        assert.ok(box.width >= 109, `${size.width} px: the dock's button is ${box.width} px wide`);
        assert.ok(close.x + close.width <= size.width, `${size.width} px: Close ends at ${close.x + close.width}`);
        assert.deepEqual(alignmentLines(await measureAlignment(sheet.locator("header").first()), `${size.width} px`), []);
        await shots.take(page, `fe10token-title-${size.width}`);
        await page.context().close();
      }
    } finally {
      await ops.send({ t: "token.delete", tokenId: hero.id } as never);
    }
  });

  test("fe10token-11. a question in the group's card shows its first line as it opens, on the smallest phone at 130% too", async () => {
    const goblins = await threeGoblins();
    try {
      for (const [size, scale] of [[{ width: 320, height: 568 }, 1.3], [{ width: 320, height: 568 }, 1], [PHONE, 1.3]] as const) {
        const at = `${size.width}@${scale * 100}`;
        const page = await onPhone(size, scale);
        const question = await askThree(page, goblins);
        const seen = await question.evaluate((node) => {
          type El = { textContent: string; firstElementChild: El; contains(e: unknown): boolean; getBoundingClientRect(): { left: number; top: number; bottom: number }; ownerDocument: { elementFromPoint(x: number, y: number): unknown } };
          const words = (node as unknown as El).firstElementChild;
          const r = words.getBoundingClientRect();
          return { words: words.textContent, shown: [r.top + 4, r.bottom - 4].every((y) => words.contains(words.ownerDocument.elementFromPoint(r.left + 6, y))) };
        });
        assert.match(seen.words, /^Delete 3 tokens\?/);
        assert.equal(seen.shown, true, `${at}: the question is out of view`);
        await button(question, /^Delete/).click({ trial: true });
        await shots.take(page, `fe10token-question-${at}`);
        await page.context().close();
      }
    } finally {
      for (const { id } of goblins) await ops.send({ t: "token.delete", tokenId: id } as never);
    }
  });

  test("fe10token-12. on a phone held sideways the line with the HP names the field and ends with Mark dead, the field and Apply show whole at rest, and so do its ways once a number is typed", async () => {
    await clearConditions();
    const failed: string[] = [];
    const insets = { top: 0, left: 47, right: 47, bottom: 21 };
    const views = [
      { width: 844, height: 390 },
      { width: 667, height: 375 },
      { width: 932, height: 430 },
      { width: 844, height: 390, insets },
      { width: 667, height: 375, insets },
    ];
    let fighting = false;
    try {
      for (const scale of [1, 1.3]) {
        for (const fight of [false, true]) {
          if (fight && !fighting) await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: BOSS.id, value: 20 }, { id: uuidv7(), tokenId: THORN.id, value: 10 }] } as never);
          if (!fight && fighting) await ops.send({ t: "encounter.end" } as never);
          fighting = fight;
          for (const view of scale === 1.3 ? [...views, { width: 480, height: 320 }] : views) {
            const at = `${view.width}x${view.height}@${scale * 100}${"insets" in view ? "-insets" : ""}${fight ? "-fight" : ""}`;
            // Opened in the fight rather than before it, the page gives the turn order a row of its own, which leaves the card the least room.
            const page = await onPhone({ width: view.width, height: view.height }, scale);
            if ("insets" in view) {
              await (await page.context().newCDPSession(page)).send("Emulation.setSafeAreaInsetsOverride", { insets });
              await page.waitForTimeout(400);
            }
            const card = await tapCard(page, BOSS);
            await page.waitForTimeout(400);
            const [field, dead, line] = [card.locator("[data-rest-field]"), button(card, "Mark dead"), card.locator("[data-vitals]")];
            const scrolled = () => card.locator("[data-bar-scroll]").evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
            const need = async (what: string, controls: readonly (readonly [string, Locator])[]) => {
              for (const [name, control] of controls) {
                const hidden = await hides(control);
                if (hidden > 0.5) failed.push(`${at} ${what}: ${hidden.toFixed(1)} px of ${name} are covered`);
              }
            };
            // Only the largest phone leaves a card of 300 px, which has the room for the line (canvas/barButtons.ts barShort).
            const short = (await card.boundingBox())!.height / scale < 300;
            if (!short && view.width < 932) failed.push(`${at}: the card is not short`);
            if ((await card.getByRole("heading", { name: "Hit Points", exact: true }).count()) !== (short ? 0 : 1)) failed.push(`${at}: the line "Hit Points" ${short ? "takes room" : "is gone"}`);
            if (short && (await card.getByRole("group", { name: /HP \d+\/21/ }).locator("[data-rest-field]").count()) !== 1) failed.push(`${at}: the line with the HP does not name the field`);
            // A short card's height goes to the field and Apply, so one box before them holds the ways (canvas/barButtons.ts cardWaysForm).
            const ways: [string, Locator][] = short ? [["the box of the ways", hpWayBox(card)]] : [["Damage", hpWay(card, "Damage")], ["Set", hpWay(card, "Set")]];
            // In a fight on the smallest one the card is shorter than its header, that line and the field together.
            if (!(fight && view.width === 480)) await need("at rest", [["the field", field], ["Apply", hpApply(card)]]);
            const [words, mark, rows] = [(await line.locator("[data-vitals-part]").last().boundingBox())!, (await dead.boundingBox())!, (await field.boundingBox())!];
            const off = Math.abs(mark.y + mark.height / 2 - (words.y + words.height / 2));
            if (short && (off > 1 || mark.y + mark.height > rows.y || mark.x < words.x + words.width)) failed.push(`${at}: Mark dead at ${JSON.stringify(mark)} does not end the line at ${JSON.stringify(words)} over the field at ${rows.y}`);
            failed.push(...alignmentLines(await measureAlignment(card), at));
            await shots.take(page, `fe10token-sideways-${at}-rest`);

            await field.tap();
            await page.keyboard.type("3");
            await page.waitForTimeout(400);
            await need(`with a number, scrolled ${await scrolled()} px`, [["the field", field], ...ways, ["Apply", hpApply(card)]]);
            await shots.take(page, `fe10token-sideways-${at}-typed`);
            await page.context().close();
          }
        }
      }
    } finally {
      if (fighting) await ops.send({ t: "encounter.end" } as never);
    }
    assert.deepEqual(failed, []);
  });

  test("fe10token-13. another DM deletes one of the three a question names: a press on its way to the question does nothing, one elsewhere counts at once, and Enter waits as long", async () => {
    // The last one picked holds the card's place, so without it the card is drawn anew. Without the first the same card stays, and the focus goes back to its Delete.
    for (const [way, gone] of [["its place", 2], ["its place", 0], ["elsewhere", 0], ["Enter", 0]] as const) {
      const goblins = await threeGoblins();
      try {
        const page = await onPhone(PHONE, 1);
        const question = await askThree(page, goblins);
        const group = page.locator('[role="dialog"][data-bar-mode]');
        const [red, close] = [(await button(question, /^Delete/).boundingBox())!, (await button(group, "Deselect all").boundingBox())!];
        await page.evaluate(() => {
          const { document } = globalThis as unknown as { document: { addEventListener(type: string, on: (e: { target: { closest(s: string): { textContent: string } | null } }) => void): void } };
          const heard: string[] = [];
          document.addEventListener("click", (e) => heard.push(e.target.closest("button, label")?.textContent ?? "the page"));
          Object.assign(globalThis, { heard });
        });
        const heard = () => page.evaluate(() => (globalThis as unknown as { heard: string[] }).heard);
        await ops.send({ t: "token.delete", tokenId: goblins[gone]!.id } as never);
        await question.waitFor({ state: "detached" });
        if (way === "Enter") {
          await page.keyboard.press("Enter");
          assert.deepEqual(await heard(), [], "Enter where the focus went back to");
          await page.waitForTimeout(PAST);
          await page.keyboard.press("Enter");
          await group.getByRole("group", { name: /^Delete 2 tokens\?/ }).waitFor();
        } else {
          const at = way === "elsewhere" ? close : red;
          await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
          await page.waitForTimeout(300);
          assert.equal((await heard()).length, way === "elsewhere" ? 1 : 0, `${way}: ${await heard()}`);
          assert.equal(await group.getByText("2 selected").count(), way === "elsewhere" ? 0 : 1, way);
        }
        await page.context().close();
      } finally {
        for (const { id } of goblins) if (dmSocket.state!.tokens[id]) await ops.send({ t: "token.delete", tokenId: id } as never);
      }
    }
  });

  test("fe10token-14. on a phone held sideways Mark dead stands beside the numbers or, where they are too long, under the HP rows, Tab reaches it where it stands, and as it changes places the field keeps its focus and what was typed", async () => {
    await clearConditions();
    const wyrm: Who = { id: uuidv7(), at: { x: 1, y: 6 }, name: "Ancient Wyrm" };
    const hp = (cur: number, temp: number) => ops.send({ t: "actor.hp", target: { tokenId: wyrm.id }, change: { kind: "set", cur, max: cur, temp } } as never);
    await ops.send({ t: "token.create", token: { id: wyrm.id, sceneId: run.sceneId, size: "medium", visibility: "all", ...wyrm.at, disposition: "hostile", kind: "monster", name: wyrm.name, actor: { inline: actor({ ac: 22, hp: { cur: 12_345, max: 12_345, temp: 0 } }) } } } as never);
    try {
      const page = await onPhone({ width: 844, height: 390 }, 1);
      const bossField = (await (await tapCard(page, BOSS)).locator("[data-rest-field]").boundingBox())!;
      await button(page.getByRole("dialog", { name: "Goblin Boss actions" }), "Close").click();
      const card = await tapCard(page, wyrm);
      const field = card.locator("[data-rest-field]");
      const place = async (): Promise<"beside" | "under"> => {
        const [head, first, last] = [await card.locator("[data-dead-or-back]").boundingBox(), await field.boundingBox(), await hpApply(card).boundingBox()];
        assert.ok(head!.y + head!.height <= first!.y || head!.y >= last!.y + last!.height, `it stands over the HP rows or under them: ${JSON.stringify([head, first, last])}`);
        return head!.y < first!.y ? "beside" : "under";
      };
      const stands = (where: "beside" | "under") => waitFor(`the button ${where} the numbers`, async () => ((await place()) === where ? true : null));
      const focused = (): Promise<string> =>
        page.evaluate(() => {
          type El = { matches(s: string): boolean; getAttribute(n: string): string | null; textContent: string | null };
          const el = (globalThis as unknown as { document: { activeElement: El } }).document.activeElement;
          return el.matches("[data-bar-mode]") ? "the card" : el.matches("body") ? "the page" : (el.getAttribute("aria-label") ?? el.textContent ?? "").trim();
        });

      await stands("beside");
      await field.tap();
      await page.keyboard.type("7");
      // The very element is marked, so one drawn anew in its place does not pass for it.
      await field.evaluate((el) => (el as unknown as { setAttribute(n: string, v: string): void }).setAttribute("data-same", ""));
      for (const [temp, where, order] of [
        [1_234, "under", ["Apply", "Mark dead"]],
        [0, "beside", ["Mark dead", "What the number does: Damage", "HP change", "Apply"]],
      ] as const) {
        await hp(12_345, temp);
        await stands(where);
        assert.equal(await focused(), "HP change", `${where}: the field lost its focus as the numbers changed`);
        assert.equal(await field.getAttribute("data-same"), "", `${where}: the field was drawn anew`);
        await page.keyboard.type("5");
        assert.equal(await field.inputValue(), where === "under" ? "75" : "755", `${where}: what was typed`);
        // Tab to the button under the rows scrolls the card a little, which moves the field with it.
        const scrolled = await card.locator("[data-bar-scroll]").evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
        const y = (await field.boundingBox())!.y + scrolled;
        assert.ok(Math.abs(y - bossField.y) <= 0.5, `${where}: the field stands at ${y}, and at ${bossField.y} on a creature with short numbers`);
        await shots.take(page, `fe10token-long-numbers-${where}`);

        // Back to the first of them, from the field that has the focus.
        if (where === "beside") for (const _ of order.slice(0, order.indexOf("HP change"))) await page.keyboard.press("Shift+Tab");
        const reached = where === "beside" ? [await focused()] : [];
        while (reached.length < order.length) {
          await page.keyboard.press("Tab");
          reached.push(await focused());
        }
        assert.deepEqual(reached, order, `${where}: Tab's order`);
        await field.focus();
      }

      // Focus on Mark dead goes along with it.
      await button(card, "Mark dead").focus();
      for (const [temp, where] of [[1_234, "under"], [0, "beside"]] as const) {
        await hp(12_345, temp);
        await stands(where);
        assert.equal(await focused(), "Mark dead", `${where}: focus left Mark dead as it changed places`);
      }

      // Dead has no HP left to show, so here the press itself brings the button up to the line. Focus goes to the card, as with any press there.
      await hp(12_345, 1_234);
      await stands("under");
      await button(card, "Mark dead").focus();
      await page.waitForTimeout(PAST);
      await page.keyboard.press("Enter");
      await button(card, "Revive").waitFor();
      await stands("beside");
      await page.waitForTimeout(300);
      assert.equal(await focused(), "the card", "after Mark dead, which changed places by its own press");
      await shots.take(page, "fe10token-long-numbers-dead");
      await page.context().close();
    } finally {
      await ops.send({ t: "token.delete", tokenId: wyrm.id } as never);
    }
  });

  test("fe10token-15. whatever light a creature carries, its choices and the buttons over them stay under the finger, and Custom brings its fields into view, where a second tap sets nothing", async () => {
    const failed: string[] = [];
    // A scene without party vision offers Light only to a creature that carries one, so None could take the choices away with it.
    const candle = { bright: 5, dim: 5 };
    const carries = (light: object | null) => ops.send({ t: "token.update", tokenId: run.boss.id, patch: { light } } as never);
    try {
      for (const [view, scale] of [[WIDE, 1], [PHONE, 1], [{ width: 320, height: 568 }, 1.3], [{ width: 844, height: 390 }, 1]] as const) {
        const at = `${view.width}x${view.height}@${scale * 100}`;
        await carries(candle);
        const phone = view !== WIDE;
        if (!phone) await reopenAt(view, scale);
        const page = phone ? await onPhone(view, scale) : dm;
        const card = phone ? await tapCard(page, BOSS) : await openCard(BOSS);
        const press = async (control: Locator, times = 1) => {
          const box = (await control.boundingBox())!;
          const spot = [box.x + box.width / 2, box.y + box.height / 2] as const;
          for (let i = 0; i < times; i++) {
            if (i > 0) await page.waitForTimeout(120);
            await (phone ? page.touchscreen.tap(...spot) : page.mouse.click(...spot));
          }
        };
        const opener = await barControl(card, /^Light/);
        await opener.scrollIntoViewIfNeeded();
        await page.waitForTimeout(PAST);
        await press(opener);
        const group = card.getByRole("group", { name: "Light", exact: true });
        const choice = (name: string) => group.locator("label.rvtt-choice").filter({ hasText: new RegExp(`^${name}$`) });
        await choice("Candle").waitFor();
        await page.waitForTimeout(PAST);
        const spots = async (): Promise<Record<string, number[]>> => {
          const all: Record<string, number[]> = {};
          for (const [name, control] of [["Light", button(card, /^Light/)], ["Attach", button(card, "Attach")], ...["None", "Candle", "Hooded Lantern", "Custom"].map((n) => [n, choice(n)] as const)] as const) {
            const box = await control.boundingBox();
            all[name] = box ? [box.x, box.y, box.width, box.height].map((n) => Math.round(n * 10) / 10) : [];
          }
          return all;
        };
        const light = () => {
          const { light: now } = dmSocket.state!.tokens[run.boss.id]!;
          return now && now.bright + now.dim > 0 ? now.bright + now.dim : 0;
        };
        for (const [name, reach] of [["Hooded Lantern", 60], ["None", 0], ["Candle", 10], ["None", 0]] as const) {
          await choice(name).scrollIntoViewIfNeeded();
          await page.waitForTimeout(PAST);
          const before = await spots();
          await press(choice(name));
          await waitFor(`${at}: ${name}`, () => (light() === reach ? true : null));
          await page.waitForTimeout(200);
          const after = await spots();
          for (const [what, box] of Object.entries(before)) if (JSON.stringify(box) !== JSON.stringify(after[what])) failed.push(`${at}: ${name} moved ${what} from ${box} to ${after[what]}`);
        }

        await choice("Custom").scrollIntoViewIfNeeded();
        await page.waitForTimeout(PAST);
        await press(choice("Custom"), 2);
        await page.waitForTimeout(PAST);
        for (const [name, control] of [["Bright, ft", group.getByLabel("Bright, ft")], ["Dim beyond, ft", group.getByLabel("Dim beyond, ft")], ["Set", button(group, "Set")]] as const) {
          const hidden = await hides(control);
          // The smallest card has room for the two fields, and shows only the top of Set over the words "Scroll for more": 57 px tall at 130%, with 5 px of it clear at least.
          if (hidden > (name === "Set" && view.width === 320 ? 52 : 0.5)) failed.push(`${at}: Custom leaves ${hidden.toFixed(1)} px of ${name} covered`);
        }
        if (light() !== 0) failed.push(`${at}: the second tap on Custom lit a light that reaches ${light()} ft`);
        await shots.take(page, `fe10token-light-custom-${at}`);

        await choice("None").scrollIntoViewIfNeeded();
        await page.waitForTimeout(PAST);
        const none = (await choice("None").boundingBox())!;
        await press(choice("None"), 2);
        await group.getByLabel("Bright, ft").waitFor({ state: "detached" });
        await page.waitForTimeout(PAST);
        const [now, end] = [(await choice("None").boundingBox())!, await card.locator("[data-bar-scroll]").evaluate((el) => {
          const { scrollTop, scrollHeight, clientHeight } = el as unknown as { scrollTop: number; scrollHeight: number; clientHeight: number };
          return scrollHeight - clientHeight - scrollTop <= 1;
        })];
        // A card scrolled past its new end can only come back down.
        if (Math.abs(now.y - none.y) > 0.5 && !(end && now.y > none.y)) failed.push(`${at}: None moved by ${(now.y - none.y).toFixed(1)} px as Custom's fields went`);
        if (phone) await page.context().close();
      }
    } finally {
      await carries(null);
    }
    assert.deepEqual(failed, []);
  });

  test("fe10token-16. Conditions and Uses open with the first line of their list whole under their button, on every phone and with either already open", async () => {
    const failed: string[] = [];
    for (const [view, scale] of [[{ width: 844, height: 390 }, 1], [{ width: 667, height: 375 }, 1], [{ width: 844, height: 390 }, 1.3], [{ width: 480, height: 320 }, 1.3], [PHONE, 1], [{ width: 320, height: 568 }, 1.3]] as const) {
      const at = `${view.width}x${view.height}@${scale * 100}`;
      await clearConditions();
      const page = await onPhone(view, scale);
      const card = await tapCard(page, THORN);
      const [conditions, uses] = [await barControl(card, "Conditions"), button(card, "Uses")];
      const tile = () => card.locator('button[aria-pressed]').first();
      const use = () => card.locator("[data-uses-drawer]").getByText("Rage", { exact: true });
      const open = async (opener: Locator, first: () => Locator, how: string) => {
        await page.waitForTimeout(PAST);
        await opener.tap();
        await first().waitFor();
        await page.waitForTimeout(400);
        const hidden = await hides(first());
        // A line of text reaches 1 px over its row.
        if (hidden > 1.5) failed.push(`${at}, ${how}: ${hidden.toFixed(1)} px of the first line are covered`);
        // At 130% these cards have no room for the button's row and the first line both.
        if (scale === 1) {
          if ((await hides(opener)) > 0.5) failed.push(`${at}, ${how}: the button that closes the list is covered`);
          const [row, list] = [(await card.locator("[data-opener-row]").boundingBox())!, (await card.locator("[data-opener-row] + *").boundingBox())!];
          const gap = list.y - row.y - row.height;
          if (Math.abs(gap - 4) > 0.6) failed.push(`${at}, ${how}: the list starts ${gap.toFixed(1)} px under its button`);
        }
        await shots.take(page, `fe10token-first-line-${at}-${how}`);
      };
      await open(conditions, tile, "Conditions");
      const [recent, says] = [card.getByRole("group", { name: "Recent", exact: true }), async (words: string) => card.getByText(words, { exact: true }).count()];
      // The line "Conditions" stands only under a Recent one, never right under its button. A screen reader has the group's name either way.
      assert.equal(await says("Conditions"), 1 + (await recent.count()), `${at}: the button's name again under it`);
      assert.equal(await card.getByRole("group", { name: "Conditions", exact: true }).count(), 1);
      // Used once, it stands in a row of its own over the others from the next opening on. For 2 s a press where the button was tapped still means the button.
      await page.waitForTimeout(2_100);
      await tile().tap();
      await page.waitForTimeout(PAST);
      await open(uses, use, "Uses over Conditions");
      assert.equal(await says("Uses"), 1, `${at}: the button's name again under it`);
      assert.ok((await card.getByRole("group", { name: "Thorn's uses", exact: true }).count()) === 1);
      await open(conditions, tile, "Conditions over Uses");
      assert.equal(await recent.count(), 1);
      await page.context().close();
    }
    assert.deepEqual(failed, []);
  });

  test("fe10token-17. a player's card of a creature that isn't theirs holds Details at every size, and the card of a dead one of theirs says once what healing does", async () => {
    const { context: mara, id } = await joinAs("Mara", "#8e4ec6");
    const vex: Who = { id: uuidv7(), at: { x: 1, y: 2 }, name: "Vex" };
    const character = uuidv7();
    try {
      await ops.send({ t: "character.create", character: { id: character, name: vex.name, size: "medium", level: 3, ownerIds: [id], actor: actor({ hp: { cur: 0, max: 9, temp: 0 }, life: "dead" }) } } as never);
      await ops.send({ t: "token.create", token: { id: vex.id, sceneId: run.sceneId, size: "medium", visibility: "all", ...vex.at, disposition: "ally", kind: "pc", name: vex.name, actor: { ref: character } } } as never);
      for (const [view, scale] of [[WIDE, 1], [{ width: 844, height: 390 }, 1], [PHONE, 1]] as const) {
        const at = `${view.width}x${view.height}`;
        const page = await onPhone(view, scale, mara);
        const boss = await tapCard(page, BOSS);
        const details = button(boss, "Details");
        await details.waitFor();
        assert.equal(await button(boss, /^More for/).count(), 0, `${at}: nothing is left for the dots`);
        assert.deepEqual(alignmentLines(await measureAlignment(boss), at), []);
        await shots.take(page, `fe10token-details-of-anothers-${at}`);
        await page.waitForTimeout(PAST);
        await details.tap();
        await page.locator("[data-creature-header]").first().waitFor();
        await page.context().close();
      }

      const page = await onPhone(PHONE, 1, mara);
      const card = await tapCard(page, vex);
      await expandBar(card);
      const field = card.locator("[data-rest-field]");
      const healing = async () => (await card.getByText(/brings? .*back|dead at the new HP|does nothing/i).allTextContents()).map((words) => words.trim());
      await field.tap();
      for (const typed of ["5", "+5", "=5"]) {
        await field.fill(typed);
        assert.deepEqual(await healing(), ["Healing brings Vex back."], typed);
      }
      await field.fill("5");
      await shots.take(page, "fe10token-dead-says-once");
      await ops.send({ t: "room.update", settings: { healRevives: false } } as never);
      const off = "Healing does nothing while Vex is dead. Only the DM's Revive brings Vex back.";
      await waitFor("the room's other rule", async () => ((await healing()).includes(off) ? true : null));
      for (const [typed, more] of [["5", []], ["+5", []], ["=5", ["Vex stays dead at the new HP."]]] as const) {
        await field.fill(typed);
        assert.deepEqual((await healing()).sort(), [off, ...more].sort(), typed);
      }
      await page.context().close();
    } finally {
      await ops.send({ t: "room.update", settings: { healRevives: true } } as never);
      await ops.send({ t: "character.delete", characterId: character } as never);
      await mara.close();
    }
  });

  test("fe10token-6. no page errors along the way", () => {
    assert.deepEqual(dmConsole.errors.filter((e) => e.startsWith("uncaught")), []);
  });
});
