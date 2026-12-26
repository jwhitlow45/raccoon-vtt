import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { keys } from "#shared/keys.ts";
import { guardHash } from "#shared/reducer/tx.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { namedId, ConsoleWatch, OpSocket, pickTool, reopenRoom, Shots, sleep, SocketWatch, startServer, tapCell, waitFor, wholeInReach, type Server } from "./harness.ts";
import { pressSettled } from "./helpers/pressAgain.ts";

/**
 * Roll requests on phones (docs/design/design-v1-visual.md 3.3.1): the real
 * server serving the production build, a DM on a phone who also asks
 * through a second socket of the same session, and a player on a phone.
 *
 * The player's card never covers an open sheet. Under one it folds,
 * mounted but out of sight and out of Tab's reach, into one summary that
 * reads "Roll asked" while a request waits. The summary is a request to
 * answer: it closes the sheet and focuses the card to answer, the one
 * already mounted first, so a typed total is never dropped. Back closes
 * the sheet, never a card folded under it. In landscape at 667 x 375 at
 * 115% the card across the screen folds the same way beside the right-hand
 * sheet. A card at the phone's foot folds the same way while a popover of
 * the tool's options is open, since that popover rises from the row the
 * card stands on. The DM's phone shows the newest two requests and a
 * "Rolls d/a" disclosure for the rest.
 *
 * In portrait the summary that stands for the folded card is the dock's on
 * the sheet's edge once Room has its dock (part 3 of the design pass), and
 * the rolls' own button in the column before that. Both start with the
 * same words, which is how these steps find it.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus three, which it shares
 * with regress.e2e.ts, one file after the other. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 3;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-rolls-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PHONE = { width: 390, height: 844 };
const CARD = "The DM asks for a roll";

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let playerContext: BrowserContext;
let dm: Page;
let player: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const playerSocket = new SocketWatch("player");
const dmConsole = new ConsoleWatch("dm");
const playerConsole = new ConsoleWatch("player");

const run = {
  roomId: "",
  roomName: `E2E rolls ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  patId: "",
  sceneId: "",
  thornCharId: uuidv7(),
  thornId: uuidv7(),
  /** Requests asked and not closed yet, closed between steps so each starts clean. */
  open: [] as string[],
};

type Ability = "str" | "dex" | "con" | "int" | "wis" | "cha";

/** The few DOM members these steps read in the page. The e2e files compile without the DOM's types. */
type El = { tagName: string; textContent: string | null; getAttribute(name: string): string | null; closest(selector: string): El | null };
type PageGlobals = {
  document: { activeElement: El | null; body: El };
  __rvttVibrations?: number;
  /** Every AudioContext the page made, in order, recorded by the init script below. */
  __rvttAudio?: { state: string }[];
  navigator: object;
  localStorage: { setItem(key: string, value: string): void };
};

function actor() {
  return {
    hp: { cur: 20, max: 20, temp: 0 },
    life: "alive",
    ac: 14,
    speeds: { walk: 30 },
    initBonus: 0,
    passivePerception: 12,
    senses: "",
    effects: [],
    deathSaves: { ok: 0, fail: 0 },
    notes: "",
    dmNotes: "",
  };
}

/** Past the half second in which cards that have moved take no press. */
const CARDS_MOVED_MS = 600;

/** Asks Thorn for one roll, as the DM's sheet would, and waits until the player holds it. */
async function ask(kind: "save" | "check", ability: Ability, dc?: number): Promise<string> {
  const id = uuidv7();
  await ops.send({
    t: "roll.ask",
    request: { id, test: { kind, choices: [{ ability }] }, ...(dc !== undefined ? { dc } : {}), dcShown: true, resultShown: true, targets: [{ characterId: run.thornCharId }] },
  });
  run.open.push(id);
  await waitFor(`request ${id} on the player's phone`, () => playerSocket.state?.rolls[id]);
  // Requests stack by when the server took them, so two asked in one millisecond would tie. The newest also moves the cards before it, which then take no press for half a second (client/lib/pressAgain.ts).
  await sleep(CARDS_MOVED_MS);
  return id;
}

async function closeAll(): Promise<void> {
  if (run.open.length === 0) return;
  const ids = run.open.splice(0);
  await ops.send({ t: "roll.close", rollIds: ids });
  await waitFor("the requests gone for the player", () => ids.every((id) => !playerSocket.state?.rolls[id]) || null);
}

/** How many times the player's phone vibrated, which announceTurn does with the chime. */
function vibrations(page: Page): Promise<number> {
  return page.evaluate(() => (globalThis as unknown as PageGlobals).__rvttVibrations ?? 0);
}

/** The card, hidden or not. A role query skips a hidden one, so this finds it by its markup. */
function cardElement(page: Page): Locator {
  return page.locator(`[role="dialog"][aria-label="${CARD}"]`);
}

function card(page: Page): Locator {
  return page.getByRole("dialog", { name: CARD });
}

/** The summary that stands for the folded card: the dock's in portrait once Room has one, else the rolls' own. */
function rollAsked(page: Page): Locator {
  return page.getByRole("button", { name: /^Roll asked/ }).first();
}

/** Opens a sheet as a phone does: the Panels button, then the Log. */
async function openLog(page: Page): Promise<void> {
  const picker = page.getByRole("list", { name: "Panels" });
  if (!(await picker.isVisible())) await page.locator('button[title="Panels"]').tap();
  await picker.getByRole("button", { name: /^Chat( ?\d+ unread)?$/ }).tap();
  await page.getByRole("region", { name: "Chat" }).waitFor();
}

/** Opens a panel's sheet on a phone: the Panels button, then the panel. */
async function openPanel(page: Page, name: string): Promise<void> {
  const picker = page.getByRole("list", { name: "Panels" });
  if (!(await picker.isVisible())) await page.locator('button[title="Panels"]').tap();
  await picker.getByRole("button", { name: new RegExp(`^${name}( ?\\d+ unread)?$`) }).tap();
}

async function logOpen(page: Page): Promise<boolean> {
  return page.getByRole("region", { name: "Chat" }).isVisible();
}

/** Which part of the page has focus: the card, or the name of what has it. */
function focused(page: Page): Promise<string> {
  return page.evaluate((cardName) => {
    const { document } = globalThis as unknown as PageGlobals;
    const el = document.activeElement;
    if (!el || el === document.body) return "body";
    if (el.closest(`[aria-label="${cardName}"]`)) return el.getAttribute("aria-label") === cardName ? "card" : "inside the card";
    const dialog = el.closest('[role="dialog"]');
    return `${el.tagName.toLowerCase()} "${el.getAttribute("aria-label") ?? el.textContent?.trim() ?? ""}"${dialog ? ` in "${dialog.getAttribute("aria-label")}"` : ""}`;
  }, CARD);
}

/** Tabs through the whole page from where focus is, and says whether any stop lay inside the folded card. */
async function tabReachesCard(page: Page): Promise<boolean> {
  for (let i = 0; i < 80; i++) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate((cardName) => {
      const el = (globalThis as unknown as PageGlobals).document.activeElement;
      return el !== null && el.closest(`[aria-label="${cardName}"]`) !== null;
    }, CARD);
    if (inside) return true;
  }
  return false;
}

/** Where Request a roll's parts stand, in the page's px, and the least room between a skill's words and its cell's side. */
async function requestBoxes(sheet: Locator): Promise<{ labelBottom: number; skillsTop: number; leastSide: number; lastFoldBottom: number; footTop: number }> {
  return sheet.evaluate((el) => {
    type Box = { left: number; right: number; top: number; bottom: number };
    type El = { textContent: string | null; getBoundingClientRect(): Box; querySelector(s: string): El | null; querySelectorAll(s: string): Iterable<El> };
    const page = el as unknown as El;
    const doc = (globalThis as unknown as { document: { createRange(): { selectNodeContents(n: unknown): void; getBoundingClientRect(): Box } } }).document;
    const skills = page.querySelector(".rvtt-pick-skills")!;
    const sides = [...skills.querySelectorAll("label")].map((cell) => {
      const words = doc.createRange();
      words.selectNodeContents(cell.querySelector("[data-words]") ?? cell);
      const [box, text] = [cell.getBoundingClientRect(), words.getBoundingClientRect()];
      return Math.min(text.left - box.left, box.right - text.right);
    });
    const label = [...page.querySelectorAll(".rvtt-pick-label")].find((l) => l.textContent === "Skill")!;
    return {
      labelBottom: label.getBoundingClientRect().bottom,
      skillsTop: skills.getBoundingClientRect().top,
      leastSide: Math.min(...sides),
      lastFoldBottom: [...page.querySelectorAll("button[aria-expanded]")].at(-1)!.getBoundingClientRect().bottom,
      footTop: page.querySelector("footer")!.getBoundingClientRect().top,
    };
  });
}

describe("raccoon-vtt roll requests on phones", { timeout: 300_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    const phone = { viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
    dmContext = await browser.newContext(phone);
    playerContext = await browser.newContext(phone);
    // Counts announceTurn's vibrations, the chime's partner on a phone.
    await playerContext.addInitScript(() => {
      const w = globalThis as unknown as PageGlobals & { __rvttVibrations: number };
      w.__rvttVibrations = 0;
      Object.defineProperty(w.navigator, "vibrate", {
        configurable: true,
        value: () => {
          w.__rvttVibrations++;
          return true;
        },
      });
      // Records each AudioContext so the audio-unlock step can read its state. The page still gets a real one.
      // Chrome counts a touch pointerdown as a user activation, but the HTML spec and Safari count only
      // pointerup and touchend for touch. So here a context reads "suspended" until a resume() runs inside an
      // event the spec counts, and a resume() outside one stays pending, as on an iPhone. That is what
      // an unlock that waits for pointerdown meets there.
      const Real = (globalThis as unknown as { AudioContext: { new (): { state: string; resume(): Promise<void> }; prototype: object } }).AudioContext;
      type Gesture = { type: string; pointerType?: string; key?: string };
      // These rules repeat client/lib/activation.ts's countsAsActivation on purpose. They are an independent model of
      // Safari, so a wrong rule there fails here instead of agreeing with itself.
      let counted = false;
      for (const type of ["pointerdown", "pointerup", "touchend", "click", "keydown"]) {
        (globalThis as unknown as { addEventListener(type: string, fn: (g: Gesture) => void, capture: boolean): void }).addEventListener(
          type,
          (g) => {
            const spec = g.type === "pointerdown" ? g.pointerType === "mouse" : g.type === "pointerup" ? g.pointerType !== "mouse" : g.type === "keydown" ? g.key !== "Escape" : true;
            if (!spec) return;
            counted = true;
            setTimeout(() => (counted = false), 0);
          },
          true,
        );
      }
      // The browser's own state getter lives on a base class of AudioContext.
      let owner: object | null = Real.prototype;
      while (owner && !Object.getOwnPropertyDescriptor(owner, "state")) owner = Object.getPrototypeOf(owner);
      const realState = Object.getOwnPropertyDescriptor(owner ?? {}, "state")?.get as () => string;
      w.__rvttAudio = [];
      (globalThis as unknown as { AudioContext: unknown }).AudioContext = class extends Real {
        unlocked = counted;
        constructor() {
          super();
          Object.defineProperty(this, "state", { get: () => (this.unlocked ? realState.call(this) : "suspended") });
          w.__rvttAudio?.push(this);
        }
        override resume(): Promise<void> {
          if (!counted) return new Promise<void>(() => {});
          this.unlocked = true;
          return super.resume();
        }
      };
    });
    dm = await dmContext.newPage();
    player = await playerContext.newPage();
    dmConsole.attach(dm);
    playerConsole.attach(player);
    await dmSocket.attach(dmContext, dm);
    await playerSocket.attach(playerContext, player);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of [dmConsole, playerConsole]) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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

  test("1. the DM makes a room on a phone, a player joins on a phone, and Thorn stands on the map", async () => {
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

    // A new device is answered 403 by GET /me before it joins, which Chrome logs.
    playerConsole.allow = [/status of 403 .*\/api\/rooms\/[0-9A-Z]{8}\/me\)$/];
    await player.goto(`${server.origin}/r/${run.roomId}`);
    await player.getByLabel("Player password").fill(run.password);
    await player.getByRole("button", { name: "Next" }).tap();
    await player.getByLabel("Your name").fill("Pat");
    await player.getByRole("button", { name: "Join", exact: true }).tap();
    await waitFor("the player's snapshot", () => playerSocket.state);
    playerConsole.allow = [];
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    run.patId = playerSocket.you!.memberId;

    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await ops.send({ t: "character.create", character: { id: run.thornCharId, name: "Thorn", size: "medium", ownerIds: [run.patId], actor: actor() } });
    await ops.send({
      t: "token.create",
      token: { id: run.thornId, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "pc", name: "Thorn", x: 5, y: 5, disposition: "ally", actor: { ref: run.thornCharId } },
    });
    await waitFor("Thorn on the player's map", () => playerSocket.state?.tokens[run.thornId]);
  });

  test("2. a request arriving under an open sheet folds, says Roll asked and chimes, stays out of Tab's reach, and Back closes the sheet, not the card", async () => {
    await openLog(player);
    const buzzes = await vibrations(player);
    await ask("check", "wis");
    await rollAsked(player).waitFor();
    assert.match((await rollAsked(player).getAttribute("aria-label")) ?? "", /^Roll asked: the DM asks for a Wisdom check/);
    await waitFor("the chime's vibration", async () => (await vibrations(player)) > buzzes || null);
    assert.equal(await cardElement(player).count(), 1, "the card stays mounted under the sheet");
    assert.ok(await cardElement(player).isHidden(), "the folded card is out of sight");
    assert.ok(await logOpen(player), "the sheet stays open");
    await shots.take(player, "rolls-folded-under-sheet");

    await player.getByRole("button", { name: "Close Chat" }).focus();
    assert.equal(await tabReachesCard(player), false, "Tab reached the folded card");

    await player.goBack();
    await waitFor("the sheet closed by Back", async () => !(await logOpen(player)) || null);
    await card(player).waitFor();
    assert.equal(await player.getByRole("button", { name: /^WIS check: waiting/ }).count(), 0, "Back folded the card into a chip");
    assert.equal(await rollAsked(player).count(), 0, "the summary is gone with the sheet");
    await shots.take(player, "rolls-card-after-back");
  });

  test("3. a typed total survives a fold and an unfold, and the keyboard reopens the card with focus on it", async () => {
    await card(player).getByLabel("Total Thorn rolled").fill("14");
    await shots.take(player, "rolls-card-typed");
    await openLog(player);
    await rollAsked(player).waitFor();
    assert.ok(await cardElement(player).isHidden());
    await rollAsked(player).focus();
    await player.keyboard.press("Enter");
    await card(player).waitFor();
    await waitFor("the sheet closed by the summary", async () => !(await logOpen(player)) || null);
    assert.equal(await focused(player), "card", "focus went to the card's dialog");
    assert.equal(await card(player).getByLabel("Total Thorn rolled").inputValue(), "14");
    await card(player).getByRole("button", { name: /^Send / }).tap();
    await card(player).waitFor({ state: "detached" });
    await player.getByRole("button", { name: /^WIS check: sent 14\./ }).waitFor();
    await closeAll();
  });

  test("4. a card being typed into stays when a newer request arrives under a sheet, which becomes a chip", async () => {
    await ask("save", "dex");
    await card(player).getByText("The DM asks for a Dexterity saving throw.").waitFor();
    await card(player).getByLabel("Total Thorn rolled").fill("9");
    await openLog(player);
    const buzzes = await vibrations(player);
    await ask("save", "str");
    await waitFor("the newer request's chime", async () => (await vibrations(player)) > buzzes || null);
    await rollAsked(player).waitFor();
    await player.getByRole("button", { name: "Close Chat" }).tap();
    await card(player).getByText("The DM asks for a Dexterity saving throw.").waitFor();
    assert.equal(await card(player).getByLabel("Total Thorn rolled").inputValue(), "9", "the typed total is kept");
    await player.getByRole("button", { name: /^STR save: waiting for your roll\./ }).waitFor();
    await shots.take(player, "rolls-newer-request-a-chip");
    await closeAll();
  });

  test("5. with the oldest of three put off by Later, the summary opens the newest waiting card, and with all put off it brings the newest back", async () => {
    await ask("save", "str");
    await ask("save", "dex");
    await ask("save", "con");
    await card(player).getByText("The DM asks for a Constitution saving throw.").waitFor();
    // The oldest is a chip under the newest two: open it, then put it off. With no answer yet it offers no change (LPD-PLAYER-6).
    await player.getByRole("button", { name: "STR save: waiting for your roll.", exact: true }).tap();
    await card(player).getByText("The DM asks for a Strength saving throw.").waitFor();
    await sleep(CARDS_MOVED_MS);
    await card(player).getByRole("button", { name: "Later, fold it into a chip" }).tap();
    await card(player).getByText("The DM asks for a Constitution saving throw.").waitFor();

    await openLog(player);
    await rollAsked(player).tap();
    await card(player).getByText("The DM asks for a Constitution saving throw.").waitFor();
    assert.equal(await focused(player), "card");

    // Every one put off: the summary undoes Later for the newest.
    for (let i = 0; i < 2; i++) {
      await sleep(CARDS_MOVED_MS);
      await card(player).getByRole("button", { name: "Later, fold it into a chip" }).tap();
    }
    await waitFor("every request put off", async () => (await cardElement(player).count()) === 0 || null);
    await openLog(player);
    await rollAsked(player).tap();
    await card(player).getByText("The DM asks for a Constitution saving throw.").waitFor();
    assert.equal(await focused(player), "card");
    await closeAll();
  });

  test("6. the older request's card, opened from its chip and typed into, comes back from the summary with its total", async () => {
    await ask("check", "wis");
    await ask("check", "cha");
    await card(player).getByText("The DM asks for a Charisma check.").waitFor();
    await player.getByRole("button", { name: /^WIS check: waiting for your roll\./ }).tap();
    await card(player).getByText("The DM asks for a Wisdom check.").waitFor();
    await card(player).getByLabel("Total Thorn rolled").fill("11");
    await openLog(player);
    // It names the card its tap brings back, not the newest request (LPD-PLAYER-6).
    assert.equal(await rollAsked(player).getAttribute("aria-label"), "Roll asked: the DM asks for a Wisdom check and 1 more roll. Close the sheet to answer.");
    await rollAsked(player).tap();
    await card(player).getByText("The DM asks for a Wisdom check.").waitFor();
    assert.equal(await card(player).getByLabel("Total Thorn rolled").inputValue(), "11");
    assert.equal(await focused(player), "card");
    await closeAll();
  });

  test("7. at 667 x 375 at 115% the card across the screen folds beside the right-hand sheet into a summary that closes it", async () => {
    await player.evaluate(() => localStorage.setItem("rvtt.uiScale", "1.15"));
    await player.setViewportSize({ width: 667, height: 375 });
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    await ask("save", "wis");
    // With its roll row the card's answer block no longer fits under the top bars here, so the card starts folded behind
    // Roll asked, whose tap brings it up over the toolbar (docs/design/design-v1-roll-request.md 5.7).
    await rollAsked(player).or(card(player)).first().waitFor();
    if (await cardElement(player).isHidden()) await rollAsked(player).tap();
    await card(player).waitFor();
    await card(player).getByLabel("Total Thorn rolled").fill("7");
    await openLog(player);
    const summary = rollAsked(player);
    await summary.waitFor();
    assert.ok(await cardElement(player).isHidden(), "the card across the screen folds beside the sheet");
    assert.equal(await summary.getAttribute("aria-expanded"), null, "the summary closes the sheet, so it is no disclosure");
    await shots.take(player, "rolls-landscape-folded");
    await player.getByRole("button", { name: "Close Chat" }).focus();
    assert.equal(await tabReachesCard(player), false, "Tab reached the folded card");
    await summary.tap();
    await card(player).waitFor();
    await waitFor("the sheet closed by the summary", async () => !(await logOpen(player)) || null);
    assert.equal(await card(player).getByLabel("Total Thorn rolled").inputValue(), "7");
    assert.equal(await focused(player), "card");
    await closeAll();
    await player.evaluate(() => localStorage.removeItem("rvtt.uiScale"));
    await player.setViewportSize(PHONE);
    await reopenRoom(player);
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
  });

  test("8. the DM's phone shows the newest two requests, then a Rolls disclosure for the rest, and folds them under a sheet", async () => {
    await ask("save", "str");
    await ask("save", "dex");
    await ask("save", "con");
    const cards = dm.getByRole("group", { name: /^Roll request: / });
    await waitFor("the newest two cards", async () => ((await cards.count()) === 2 ? true : null));
    const more = dm.getByRole("button", { name: /^Rolls 0\/1: 1 more roll request/ });
    assert.equal(await more.getAttribute("aria-expanded"), "false");
    assert.equal(await cards.nth(0).getByText("CON save").count(), 1, "the newest on top");
    await shots.take(dm, "rolls-dm-phone-two-cards");
    await more.tap();
    await waitFor("every card", async () => ((await cards.count()) === 3 ? true : null));
    assert.equal(await more.getAttribute("aria-expanded"), "true");
    assert.equal(await more.getAttribute("aria-pressed"), null, "a disclosure, never a toggle button");
    await shots.take(dm, "rolls-dm-phone-every-card");
    await sleep(CARDS_MOVED_MS);
    await more.tap();
    await waitFor("the newest two again", async () => ((await cards.count()) === 2 ? true : null));

    await openLog(dm);
    await waitFor("the stack folded under the sheet", async () => ((await cards.count()) === 0 ? true : null));
    const folded = dm.getByRole("button", { name: /^Rolls 0\/3/ }).first();
    await folded.waitFor();
    // Three requests are them, not it (LPD-DMPHONE-8).
    assert.match((await folded.getAttribute("aria-label")) ?? "", /Close the sheet to see them\.$/);
    await shots.take(dm, "rolls-dm-phone-folded-under-sheet");
    await dm.getByRole("button", { name: "Close Chat" }).tap();
    await closeAll();
  });

  // Where focus lands once a sheet closes is Room's one decision (3.2.1), which reads the card's and the token bar's ranks
  // (components/sheetFocus.ts). Room makes it once part 3 of the design pass lands, so this step waits on that part.
  test("9. a request put off with Later stays put off through Escape, and focus goes to the token bar", async () => {
    await ask("check", "str");
    await card(player).waitFor();
    await card(player).getByRole("button", { name: "Later, fold it into a chip" }).tap();
    await card(player).waitFor({ state: "detached" });
    const scene = playerSocket.state!.scenes[run.sceneId]!;
    await tapCell(player, scene.bounds, { x: 5, y: 5 });
    await player.getByRole("dialog", { name: "Thorn actions" }).waitFor();
    await openLog(player);
    await player.keyboard.press("Escape");
    await waitFor("the sheet closed by Escape", async () => !(await logOpen(player)) || null);
    assert.equal(await cardElement(player).count(), 0, "Later held: no card came up");
    await player.getByRole("button", { name: /^STR check: waiting for your roll\./ }).waitFor();
    assert.match(await focused(player), /in "Thorn actions"|"Thorn actions"/, "focus went to the token bar");
    await closeAll();
  });

  test("10. the DM's sheet picks one whole roll: nothing at open, Perception then Strength sends a Strength check, and either of two choices can go", async () => {
    // The reported bug (docs/design/design-v1-roll-request.md 2): a skill stayed picked under the ability tapped after it.
    await openPanel(dm, "Party");
    await dm.getByRole("button", { name: "Ask the party" }).first().tap();
    const sheet = dm.getByRole("dialog", { name: "Request a roll" });
    await sheet.waitFor();
    assert.equal(await sheet.locator("input[type=radio]:checked").count(), 0, "nothing is picked at open");
    await sheet.getByText(/^Pick what to roll\. 1 asked\.$/).waitFor();
    assert.equal(await sheet.getByRole("button", { name: "Send", exact: true }).isDisabled(), true, "nothing to send yet");
    assert.equal(await sheet.getByRole("radiogroup", { name: "Skill check" }).getByRole("radio").count(), 18, "every skill is in view, with no list to open");
    await shots.take(dm, "rolls-sheet-nothing-picked");

    const opened = await requestBoxes(sheet);
    await sheet.getByRole("radiogroup", { name: "Ability check" }).getByRole("radio", { name: "Dexterity" }).tap();
    await sheet.getByRole("radiogroup", { name: "Skill check" }).getByRole("radio", { name: "Perception" }).tap();
    await sheet.getByText(/^Wisdom \(Perception\) check, no DC\. 1 asked\.$/).waitFor();
    // On a phone the skills' label stands over their table, every name has room at both sides, and the typical DCs that come fill the sheet's end and move no skill.
    const picked = await requestBoxes(sheet);
    assert.ok(picked.labelBottom <= picked.skillsTop, `the label stands beside the skills: ${JSON.stringify(picked)}`);
    assert.ok(picked.leastSide >= 12, `${picked.leastSide} px beside the longest skill`);
    assert.equal(picked.skillsTop, opened.skillsTop, "the first pick moved the skills");
    assert.ok(Math.abs(picked.footTop - picked.lastFoldBottom) <= 1, `room stands empty over the foot: ${JSON.stringify(picked)}`);
    assert.equal(await sheet.getByRole("radiogroup", { name: "Ability check" }).getByRole("radio", { checked: true }).count(), 0, "the Check row shows nothing while a skill is picked");
    assert.equal(await sheet.getByRole("combobox", { name: "Ability for Perception" }).inputValue(), "wis");
    await sheet.getByRole("radiogroup", { name: "Ability check" }).getByRole("radio", { name: "Strength" }).tap();
    await sheet.getByText(/^Strength check, no DC\. 1 asked\.$/).waitFor();
    assert.equal(await sheet.getByRole("radiogroup", { name: "Skill check" }).getByRole("radio", { checked: true }).count(), 0, "Perception is no longer picked");
    await shots.take(dm, "rolls-sheet-strength-check");

    // Two choices: each has Remove, and removing the first makes the second the first.
    await sheet.getByRole("button", { name: "Or a second choice" }).tap();
    const second = sheet.getByRole("group", { name: "Second choice" });
    await second.getByRole("radiogroup", { name: "Ability check" }).getByRole("radio", { name: "Dexterity" }).tap();
    assert.equal(await second.getByRole("radiogroup", { name: "Saving throw" }).getByRole("radio", { name: "Dexterity" }).isDisabled(), true, "a save cannot join a check");
    assert.equal(await second.getByRole("radiogroup", { name: "Ability check" }).getByRole("radio", { name: "Strength" }).isDisabled(), true, "nor the first choice itself");
    await second.getByText("Both choices are checks. STR check is the first choice.").waitFor();
    await sheet.getByText(/^Strength or Dexterity check, no DC\. 1 asked\.$/).waitFor();
    await shots.take(dm, "rolls-sheet-two-choices");
    await sheet.getByRole("button", { name: "Remove the first choice", exact: true }).tap();
    await pressSettled();
    await sheet.getByRole("button", { name: "Remove the first choice?", exact: true }).tap();
    await sheet.getByText(/^Dexterity check, no DC\. 1 asked\.$/).waitFor();
    assert.equal(await sheet.getByRole("group", { name: "Second choice" }).count(), 0);
    assert.equal(await sheet.getByRole("button", { name: /^Remove/ }).count(), 0, "one choice has no Remove");

    await sheet.getByRole("radiogroup", { name: "Ability check" }).getByRole("radio", { name: "Strength" }).tap();
    await sheet.getByRole("button", { name: "Send", exact: true }).tap();
    await sheet.waitFor({ state: "detached" });
    const sent = await waitFor("the request in the player's state", () => Object.values(playerSocket.state?.rolls ?? {})[0]);
    run.open.push(sent.id);
    assert.deepEqual(sent.test, { kind: "check", choices: [{ ability: "str" }] }, "the DM asked for a Strength check and sent one");
    await card(player).getByText("The DM asks for a Strength check.").waitFor();
    await closeAll();
  });

  test("11. a recent request is one tap, Enter in the DC field sends, and what players see folds into one line that says it", async () => {
    await openPanel(dm, "Party");
    await dm.getByRole("button", { name: "Ask the party" }).first().tap();
    const sheet = dm.getByRole("dialog", { name: "Request a roll" });
    await sheet.waitFor();
    const recent = sheet.getByRole("group", { name: "Recent requests" });
    assert.deepEqual(await recent.getByRole("button").allInnerTexts(), ["STR check"], "the request step 10 sent");
    await recent.getByRole("button", { name: "STR check" }).tap();
    await sheet.getByText(/^Strength check, no DC\. 1 asked\.$/).waitFor();
    assert.equal(await sheet.getByRole("radiogroup", { name: "Ability check" }).getByRole("radio", { name: "Strength" }).isChecked(), true, "the picker shows what the tap filled");

    const fold = sheet.getByRole("button", { name: "Player view" });
    assert.equal(await fold.getAttribute("aria-expanded"), "false", "folded at first");
    await sheet.getByText("Pass or fail shown", { exact: true }).waitFor();
    assert.equal(await sheet.getByRole("checkbox", { name: "Players see the DC" }).count(), 0, "no DC, no switch for it");
    await sheet.getByLabel("DC", { exact: true }).fill("12");
    assert.equal(await sheet.getByRole("group", { name: "Typical DCs" }).getByRole("button").count(), 6, "a check keeps its typical DCs beside a typed one");
    await sheet.getByText("The DC and pass or fail", { exact: true }).waitFor();
    await fold.tap();
    await sheet.getByRole("checkbox", { name: "Players see the DC" }).uncheck();
    await sheet.getByLabel("Note for the players").fill("to hear the guards");
    // Open, its own fields say it. Folded, its line does.
    await fold.tap();
    await sheet.getByText("DC hidden. Pass or fail shown. Note: to hear the guards", { exact: true }).waitFor();
    await shots.take(dm, "rolls-sheet-what-players-see");
    await sheet.getByLabel("DC", { exact: true }).press("Enter");
    await sheet.waitFor({ state: "detached" });
    const sent = await waitFor("the request in the player's state", () => Object.values(playerSocket.state?.rolls ?? {})[0]);
    run.open.push(sent.id);
    assert.deepEqual({ test: sent.test, dcHidden: sent.dcHidden, dcShown: sent.dcShown, note: sent.note }, { test: { kind: "check", choices: [{ ability: "str" }] }, dcHidden: true, dcShown: false, note: "to hear the guards" });
    await closeAll();

    // The newest request comes first, and the switches start as it had them. On a phone the sheet took the Party panel's place.
    await openPanel(dm, "Party");
    await dm.getByRole("button", { name: "Ask the party" }).first().tap();
    await sheet.waitFor();
    assert.deepEqual(await recent.getByRole("button").allInnerTexts(), ["STR check, DC 12", "STR check"]);
    await sheet.getByText("Pass or fail shown", { exact: true }).waitFor();
    await recent.getByRole("button", { name: "STR check, DC 12" }).tap();
    await sheet.getByText("DC hidden. Pass or fail shown. Note: to hear the guards", { exact: true }).waitFor();
    await shots.take(dm, "rolls-sheet-recent");
    await sheet.getByRole("button", { name: "Cancel" }).tap();
    await sheet.waitFor({ state: "detached" });
  });

  test("12. with no stat block the card rolls d20 with a typed bonus, keeps the result until Done, and the DM allows a Heroic Inspiration reroll", async () => {
    // The DM's own card for this request, opened, since a phone's cards start folded.
    const live = dm.getByRole("group", { name: "Roll request: DEX save, DC 10" });
    const id = await ask("save", "dex", 10);
    const c = card(player);
    await c.getByText("The DM asks for a Dexterity saving throw, DC 10.").waitFor();
    assert.equal(await c.getByRole("button", { name: "Roll d20 for Thorn" }).isDisabled(), true, "no bonus is known yet");
    // The button names its reason to a screen reader too, unseen, so the line is the one a player sees.
    const why = c.getByText(/^Type your bonus first, such as \+5 or 0\./).filter({ visible: true });
    await why.waitFor();
    // LP33-POLISH: the reason is a line a player reads, not text for screen readers alone (clipped to one pixel).
    assert.ok((await why.evaluate((el) => (el as unknown as { getBoundingClientRect(): { width: number } }).getBoundingClientRect().width)) > 40, "the reason Roll waits shows");
    await c.getByLabel("Your bonus for Thorn").fill("4");
    await c.getByRole("button", { name: "Roll d20+4 for Thorn" }).tap();
    await c.getByText(/^Rolled \d+ \(1d20\+4: \d+\)\./).waitFor();
    const rolled = playerSocket.state!.rolls[id]!.targets[0]!;
    assert.ok(rolled.dice && rolled.typedBonus, "rolled on the server with the bonus typed");
    await shots.take(player, "rolls-card-rolled-in-place");
    await c.getByRole("button", { name: "Done, fold it into a chip" }).tap();
    await c.waitFor({ state: "detached" });
    const chip = player.getByRole("button", { name: new RegExp(`^DEX save: rolled ${rolled.total} \\(1d20\\+4: \\d+, with your bonus\\)\\. (Pass|Fail)\\. Final\\. Open to ask the DM to change it\\.$`) });
    await chip.waitFor();

    // The card's own expander: a waiting Roll also carries aria-expanded, for its one-roll options.
    await live.locator('button[aria-expanded="false"]:not([aria-haspopup])').first().tap();
    // The DM reads the player's typed bonus as theirs (LP7-DICE-11).
    await live.getByText(new RegExp(`^rolled ${rolled.total} \\(1d20\\+4: \\d+, with their bonus\\)`)).waitFor();

    // Heroic Inspiration, asked from the chip's card and allowed in one tap.
    await chip.tap();
    // At once: Done was pressed a moment ago, but the card a chip opens takes a press right away.
    await c.getByRole("button", { name: "Ask the DM to change Thorn's answer" }).tap();
    await player.getByRole("menu", { name: "Ask the DM to change Thorn's answer" }).getByRole("menuitem", { name: "Reroll: Heroic Inspiration" }).tap();
    await c.getByText("Asked the DM to reroll (Heroic Inspiration).").waitFor();
    await shots.take(player, "rolls-card-asked");
    await live.getByText("Asks to reroll (Heroic Inspiration)", { exact: true }).waitFor();
    await shots.take(dm, "rolls-dm-ask");
    await live.getByRole("button", { name: "Allow Thorn's ask" }).tap();
    // The redrawn d20 may show a 20 or a 1, which the DM's line names before what it was (logic.ts dmWords).
    await live.getByText(/^rerolled \d+ \(Heroic Inspiration\)(, natural (20|1))?, was \d+/).waitFor();
    const changed = await waitFor("the allowed reroll on the player's phone", () => playerSocket.state?.rolls[id]?.targets[0]?.changed);
    assert.equal(changed.reason, "heroic-inspiration");
    await closeAll();
  });

  test("13. with a stat block the card rolls its bonus, reads Restrained and Adv, waits for a typed total to clear, offers Fail (Stunned) first, and the DM rolls a waiting creature", async () => {
    // Clean whatever step 12 left if it stopped early: a menu still open, and its request with its card.
    await player.keyboard.press("Escape");
    await closeAll();
    await ops.send({
      t: "character.update",
      characterId: run.thornCharId,
      patch: { level: 1, stats: { abilities: { str: 10, dex: 16, con: 12, int: 10, wis: 12, cha: 10 }, saves: ["dex"], skills: {}, adjust: {}, defenses: {}, rolls: [] } },
    });
    await ops.send({ t: "actor.effect.add", target: { characterId: run.thornCharId }, effect: { id: namedId("fx-restrained"), key: "restrained" } });
    await waitFor("Thorn's stat block on the player's phone", () => playerSocket.state?.characters[run.thornCharId]?.stats);
    await ask("save", "dex", 13);
    const c = card(player);
    // Dexterity 16 is +3, and a proficient save at level 1 adds 2.
    const roll = c.getByRole("button", { name: "Roll +5 for Thorn" });
    await roll.waitFor();
    await c.getByText("Rolls 1d20+5 with Disadvantage (Restrained).", { exact: true }).waitFor();
    await c.getByRole("radio", { name: "Adv, Advantage", exact: true }).tap();
    await c.getByText("Rolls 1d20+5: Advantage and Restrained cancel.", { exact: true }).waitFor();
    await shots.take(player, "rolls-card-restrained-adv");
    await c.getByLabel("Total Thorn rolled").fill("9");
    assert.equal(await roll.isDisabled(), true, "Clear the total to roll instead");
    // How Roll would go gives its place to the way back to it.
    await c.getByText("Clear the total to roll instead.", { exact: true }).filter({ visible: true }).first().waitFor();
    await c.getByLabel("Total Thorn rolled").fill("");

    // Stunned fails a Dexterity save whatever the roll: its Fail comes first.
    await ops.send({ t: "actor.effect.remove", target: { characterId: run.thornCharId }, effectId: namedId("fx-restrained") });
    await ops.send({ t: "actor.effect.add", target: { characterId: run.thornCharId }, effect: { id: namedId("fx-stunned"), key: "stunned" } });
    await c.getByRole("button", { name: "Fail (Stunned)" }).waitFor();
    await c.getByText(/Stunned: this save fails whatever the roll\./).filter({ visible: true }).waitFor();
    await shots.take(player, "rolls-card-fail-stunned");

    // The DM rolls the waiting creature from the live card: its Fail is recorded with the total.
    const live = dm.getByRole("group", { name: "Roll request: DEX save, DC 13" });
    await live.locator('button[aria-expanded="false"]:not([aria-haspopup])').first().tap();
    await live.getByRole("button", { name: "Roll +5: fails (Stunned) for Thorn" }).tap();
    await live.getByText(/^rolled \d+ \(1d20\+5: \d+\)(, natural (20|1))?, fails \(Stunned\)/).waitFor();
    // A plain roll's result adds no "Normal" (D-261030-583).
    await c.getByText(/^Rolled \d+ \(1d20\+5: \d+\)\.( Natural (20|1)\.)? Fail \(Stunned\)\. Final\./).waitFor();
    await shots.take(dm, "rolls-dm-rolled-for-thorn");
    await closeAll();

    // A typed answer takes the roll row away.
    await ops.send({ t: "actor.effect.remove", target: { characterId: run.thornCharId }, effectId: namedId("fx-stunned") });
    await ask("check", "wis");
    await c.getByLabel("Total Thorn rolled").fill("12");
    await c.getByRole("button", { name: /^Send / }).tap();
    await c.waitFor({ state: "detached" });
    await player.getByRole("button", { name: /^WIS check: sent 12\./ }).tap();
    await c.getByLabel("Total Thorn rolled").waitFor();
    assert.equal(await c.getByRole("button", { name: /^Roll .* for Thorn$/ }).count(), 0, "no roll after a typed answer");
    await c.getByRole("button", { name: "Later, fold it into a chip" }).or(c.getByRole("button", { name: "Done, fold it into a chip" })).tap();
    await closeAll();
  });

  test("14. a card at the phone's foot folds into Roll asked while a popover of the tool's options is open, and comes back with its total once it closes", async () => {
    await ask("check", "wis");
    const c = card(player);
    await c.getByLabel("Total Thorn rolled").fill("11");
    await pickTool(player, "Area");
    const shapeChip = player.getByRole("toolbar", { name: "Area options" }).getByRole("button", { name: /^Shape:/ });
    const shape = player.getByRole("dialog", { name: "Shape" });
    // The popover rises from the row the card stands on, and the card stands over popovers (docs/design/design-v1-tool-options.md 7.6).
    await shapeChip.tap();
    await shape.waitFor();
    await rollAsked(player).waitFor();
    assert.ok(await cardElement(player).isHidden(), "the card folds while the popover is open");
    assert.equal(await rollAsked(player).getAttribute("aria-label"), "Roll asked: the DM asks for a Wisdom check. Open it to answer.");
    assert.ok(await wholeInReach(shape), "the popover shows whole and takes a tap");
    await shots.take(player, "rolls-folded-under-options-popover");
    await player.keyboard.press("Escape");
    await shape.waitFor({ state: "detached" });
    await c.waitFor();
    assert.equal(await rollAsked(player).count(), 0, "the summary is gone with the popover");
    assert.equal(await c.getByLabel("Total Thorn rolled").inputValue(), "11", "the typed total survives the fold");

    // The spell field's results are a popover of the row too.
    const spell = player.getByRole("toolbar", { name: "Area options" }).getByLabel("Spell", { exact: true });
    await spell.fill("fire");
    const spells = player.getByRole("dialog", { name: "Spells" });
    await spells.waitFor();
    assert.ok(await cardElement(player).isHidden(), "the card folds while the spell results are open");
    assert.ok(await wholeInReach(spells), "the spell results show whole and take a tap");
    await player.keyboard.press("Escape");
    await spells.waitFor({ state: "detached" });
    await c.waitFor();
    await spell.fill("");

    // A tap on the summary closes the popover, as any press outside it does, and the card comes back.
    await shapeChip.tap();
    await shape.waitFor();
    await rollAsked(player).tap();
    await shape.waitFor({ state: "detached" });
    await c.waitFor();
    assert.equal(await c.getByLabel("Total Thorn rolled").inputValue(), "11");
    await shots.take(player, "rolls-card-back-from-options-popover");
    // A click alone, as a screen reader sends, is a request to answer too: it closes the popover, and the card takes focus.
    await shapeChip.tap();
    await shape.waitFor();
    await rollAsked(player).dispatchEvent("click");
    await shape.waitFor({ state: "detached" });
    await c.waitFor();
    assert.equal(await focused(player), "card");
    await pickTool(player, "Select");
    await closeAll();
  });

  test("undo-scope-replacement: an unselected answer survives Close/Undo Close and stale Ask again, then explicit retry leaves one card", async () => {
    await closeAll();
    const bob = uuidv7();
    const owners = dmSocket.state!.characters[run.thornCharId]!.ownerIds;
    await ops.send({ t: "character.create", character: { id: bob, name: "Bob", size: "medium", ownerIds: owners, actor: actor() } });
    const old = uuidv7();
    const request = { id: old, test: { kind: "save", choices: [{ ability: "dex" }] }, dc: 13, dcShown: true, resultShown: true, note: "Fireball", targets: [{ characterId: run.thornCharId }, { characterId: bob }] };
    await ops.send({ t: "roll.ask", reason: "savePage", request });
    run.open.push(old);
    await waitFor("two-row request", () => dmSocket.state?.rolls[old]);
    const original = dmSocket.state!.rolls[old]!;
    const fresh = uuidv7();
    const replacement = { t: "roll.ask", reason: "savePage", replaces: [{ id: old, expectHash: guardHash(keys.roll(old), original) }], request: { ...request, id: fresh, note: "Fireball: save again", targets: [{ characterId: run.thornCharId }, { characterId: bob }] } };
    const card = player.locator('[aria-label="The DM asks for a roll"]').filter({ has: player.getByLabel("Total Bob rolled") });
    await card.getByLabel("Total Bob rolled").fill("18");
    await card.getByLabel("Total Bob rolled").press("Enter");
    await waitFor("Bob answered", () => dmSocket.state?.rolls[old]?.targets.find((target) => target.characterId === bob)?.total === 18 || null);
    await ops.send({ t: "roll.close", rollIds: [old] });
    await ops.step("undo");
    await waitFor("request restored at its original revision", () => dmSocket.state?.rolls[old]?.rev === original.rev || null);
    await assert.rejects(ops.send(replacement), /changed|since|request/i);
    assert.equal(dmSocket.state!.rolls[old]!.targets.find((target) => target.characterId === bob)?.total, 18);
    assert.equal(dmSocket.state!.rolls[fresh], undefined);
    const current = dmSocket.state!.rolls[old]!;
    await ops.send({ ...replacement, replaces: [{ id: old, expectHash: guardHash(keys.roll(old), current) }], request: { ...replacement.request, targets: [{ characterId: run.thornCharId }] } });
    run.open.push(fresh);
    await waitFor("only one fresh card for Thorn", () => {
      const requests = Object.values(playerSocket.state?.rolls ?? {});
      return !requests.some((r) => r.id === old) && requests.filter((r) => r.targets.some((target) => target.characterId === run.thornCharId)).length === 1 || null;
    });
    assert.equal(dmSocket.state!.rolls[fresh]!.targets.length, 1);
    assert.ok(dmSocket.state!.log.some((line) => line.data?.type === "roll" && line.data.characterId === bob && line.data.total === 18));
    await shots.take(player, "undo-scope-replacement-one-card");
    await closeAll();
  });

  test("wg-1. a sibling's result leaves focus on Thorn's total field, and Thorn's own result, which removes that field, sends focus to the card's header (FU43B-WIRING-GAPS)", async () => {
    await closeAll();
    // Bob is the character the step before made, owned by the same player, so one card holds both answer rows.
    const bob = Object.values(dmSocket.state!.characters).find((c) => c.name === "Bob")!.id;
    const thorn = player.getByLabel("Total Thorn rolled");
    const activeLabel = () => player.evaluate(() => (globalThis as unknown as PageGlobals).document.activeElement?.getAttribute("aria-label") ?? "none");
    const ask2 = async (): Promise<string> => {
      const id = uuidv7();
      await ops.send({ t: "roll.ask", request: { id, test: { kind: "check", choices: [{ ability: "wis" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.thornCharId }, { characterId: bob }] } });
      run.open.push(id);
      await waitFor(`request ${id} on the player's phone`, () => playerSocket.state?.rolls[id]);
      await thorn.waitFor();
      return id;
    };
    // A rolled result is the one that replaces an answer row's controls. A typed total leaves its field in place.
    const roll = async (id: string, characterId: string) => {
      await ops.send({ t: "roll.dice", tag: uuidv7(), rollId: id, target: { characterId }, bonus: 0 });
      await waitFor("the roll on the player's phone", () => playerSocket.state?.rolls[id]?.targets.find((t) => t.characterId === characterId)?.dice || null);
    };

    const first = await ask2();
    await thorn.focus();
    await roll(first, bob);
    await player.getByLabel("Total Bob rolled").waitFor({ state: "detached" });
    assert.equal(await activeLabel(), "Own dice: total Thorn rolled", "a sibling's result left focus on the unchanged row");
    await closeAll();

    const second = await ask2();
    await thorn.focus();
    await roll(second, run.thornCharId);
    // The card's header button takes it, so the keyboard stays inside the card (rollFocus.ts).
    // The header's button is the one labeled to fold the card into a chip, and no answer row's button is.
    await waitFor("focus on the card's header button after its row went", async () => ((await focused(player)) === "inside the card" && /fold it into a chip/i.test(await activeLabel()) ? true : null));
    await closeAll();
  });

  test("au-1. after a reload with sound on, one tap on a touch phone unlocks both the turn chime's audio and the ping sound's (AUDIO-UNLOCK-TOUCH)", async () => {
    await player.evaluate(() => (globalThis as unknown as PageGlobals).localStorage.setItem("rvtt.sound", "on"));
    await player.reload();
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    const states = () => player.evaluate(() => ((globalThis as unknown as PageGlobals).__rvttAudio ?? []).map((c) => c.state));
    assert.deepEqual(await states(), [], "no audio context before the person taps");
    // A touch tap fires pointerdown first, which is no user activation for touch. Only pointerup and touchend are.
    await player.getByRole("status", { name: "Connected" }).first().tap();
    await waitFor("both audio contexts running", async () => {
      const now = await states();
      return now.length >= 2 && now.every((state) => state === "running") || null;
    });
  });

  test("15. nothing went wrong in the browsers", () => {
    assert.deepEqual(dmConsole.errors, [], "the DM's page logged errors");
    assert.deepEqual(playerConsole.errors, [], "the player's page logged errors");
  });
});
