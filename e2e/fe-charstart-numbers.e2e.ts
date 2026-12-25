import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import { barControl, ConsoleWatch, OpSocket, openSideTab, pagePoint, Shots, sideTabName, sleep, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { bonusPopover, keepBonus } from "./helpers/typedBonus.ts";

/**
 * Entering a number box selects its number, so typing replaces it
 * (client/lib/numberEntry.ts), on the real server serving the production
 * build. Dana the DM uses a mouse at a desk, Pat taps on a phone, and both
 * open Morgan, a character with no stat block whose token carries a light.
 * - cn-1: at the desk a click in Max HP selects it, a second click places the caret, Tab selects the next box, and a drag keeps its part.
 * - cn-2: a roll's half-typed total survives turning the phone, and the next digit goes after it.
 * - cn-3: on the phone a tap in Max HP selects it, and HP change keeps its half-typed amount.
 * - cn-4: a roll's typed bonus opened to change it is selected, sign and all.
 * - cn-5: a light's feet: a tap, its label, letters, Up, and the fields' look at 390 px.
 * - cn-6: no page logged an error.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus eighty-eight, one file
 * after another.
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 88;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-fe-charstart-numbers-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const PHONE_ON_ITS_SIDE = { width: 844, height: 390 };

const ROLL_CARD = "The DM asks for a roll";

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

const run = {
  roomId: "",
  roomName: `E2E fe numbers ${new Date().toISOString().slice(0, 19)}`,
  sceneId: "",
  patId: "",
  morgan: uuidv7(),
  morganToken: { id: uuidv7(), x: 6, y: 5 },
};

/** The parts of a text box the page reads, typed here since the e2e files are built without the DOM's types. */
type TextBox = { value: string; selectionStart: number | null; selectionEnd: number | null };

/** A box's text with its selection in brackets, so "[10]" is all selected and "10[]" has the caret at its end. */
function marked(box: Locator): Promise<string> {
  return box.evaluate((el) => {
    const { value, selectionStart, selectionEnd } = el as unknown as TextBox;
    const from = selectionStart ?? 0;
    const to = selectionEnd ?? from;
    return `${value.slice(0, from)}[${value.slice(from, to)}]${value.slice(to)}`;
  });
}

async function reads(box: Locator, value: string, what: string): Promise<void> {
  assert.equal(await box.inputValue(), value, what);
}

/** Longer than a double click, which selects a word by itself and would pass for the rule. */
const APART_MS = 700;

/** Morgan's page in the Characters panel or sheet `panel`, with the fields for its maximum and Temporary HP open. */
async function morgansPage(panel: Locator): Promise<Locator> {
  const heading = panel.locator("[data-creature-heading]").filter({ hasText: "Morgan" });
  const opener = panel.locator(`[data-opener="character:${run.morgan}"]`);
  await heading.or(opener).first().waitFor();
  if ((await heading.count()) === 0) await opener.click();
  await heading.waitFor();
  const edit = panel.getByRole("button", { name: "Edit Max HP and Temp HP", exact: true });
  if ((await panel.getByRole("textbox", { name: "Max HP", exact: true }).count()) === 0) await edit.click();
  return panel;
}

const patSheet = (name: string) => pat.locator(`dialog[data-rvtt-sheet][aria-label="${name}"]`);

async function openPatSheet(name: string): Promise<Locator> {
  const sheet = patSheet(name);
  await pat.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
  await pat.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${name}`) }).tap();
  await sheet.waitFor();
  return sheet;
}

async function closePatSheet(name: string): Promise<void> {
  await patSheet(name).getByRole("button", { name: `Close ${name}` }).first().tap();
  await patSheet(name).waitFor({ state: "hidden" });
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
  const actor = { hp: { cur: 10, max: 10, temp: 5 }, life: "alive", ac: 13, speeds: { walk: 30 }, initBonus: 2, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { name: "Cave", bounds: { w: 12, h: 10 }, fogEnabled: false } });
  await ops.send({ t: "character.create", character: { id: run.morgan, name: "Morgan", size: "medium", ownerIds: [run.patId], actor } } as never);
  // No preset has these radii, so the light's choices open on Custom, with its two fields.
  const token = { ...run.morganToken, sceneId: run.sceneId, kind: "pc", name: "Morgan", size: "medium", visibility: "all", disposition: "ally", light: { bright: 30, dim: 10 }, actor: { ref: run.morgan } };
  await ops.send({ t: "token.create", token } as never);

  await pat.goto(`${server.origin}/r/${run.roomId}`);
  await pat.getByRole("status", { name: "Connected" }).first().waitFor();
  await waitFor("Morgan's lit token on Pat's phone", () => (patSocket.state?.tokens[run.morganToken.id]?.light?.bright === 30 ? true : null));
  await pat.locator(".konvajs-content").first().waitFor();
}

describe("fe-charstart-numbers: entering a number box selects its number", { concurrency: false }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESK });
    patContext = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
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

  test("cn-1. at the desk a click in Max HP selects it, a second click places the caret, Tab selects the next box, and a drag keeps its part", async () => {
    await join();
    await openSideTab(dm, "Characters");
    const panel = await morgansPage(dm.getByRole("tabpanel", { name: sideTabName("Characters") }));
    const max = panel.getByRole("textbox", { name: "Max HP", exact: true });
    const temp = panel.getByRole("textbox", { name: "Temporary HP", exact: true });
    await reads(max, "10", "Max HP starts at 10");

    await max.click();
    assert.equal(await marked(max), "[10]", "a click did not select the number");
    await dm.keyboard.type("24");
    await reads(max, "24", "typing after a click did not replace the number");

    // Left of the right-aligned digits, then past them.
    const box = await max.boundingBox();
    assert.ok(box, "Max HP has no box");
    await sleep(APART_MS);
    await max.click({ position: { x: 6, y: box.height / 2 } });
    assert.equal(await marked(max), "[]24", "a second click did not place the caret at the start");
    await dm.keyboard.type("9");
    await reads(max, "924", "a digit after a second click at the start");
    await dm.keyboard.press("Delete");
    await dm.keyboard.press("Delete");
    await dm.keyboard.type("24");
    await reads(max, "924", "typing on in the box");
    await sleep(APART_MS);
    await max.click({ position: { x: box.width - 3, y: box.height / 2 } });
    assert.equal(await marked(max), "924[]", "a second click did not place the caret at the end");
    // Escape drops the edit, so nothing was sent.
    await dm.keyboard.press("Escape");
    await waitFor("Max HP back at 10", async () => ((await max.inputValue()) === "10" ? true : null));

    // Left with its number selected, a box has that selection again as it gets focus.
    for (const visit of ["first", "second"]) {
      await sleep(APART_MS);
      await max.click();
      assert.equal(await marked(max), "[10]", `the ${visit} visit did not select the number`);
      await max.blur();
    }

    await sleep(APART_MS);
    await max.click();
    await dm.keyboard.press("Tab");
    assert.equal(await marked(temp), "[5]", "Tab did not select the next box's number");
    await dm.keyboard.type("7");
    await dm.keyboard.press("Enter");
    await waitFor("7 Temporary HP on Pat's phone", () => (patSocket.state?.characters[run.morgan]?.actor.hp?.temp === 7 ? true : null));
    assert.equal(patSocket.state?.characters[run.morgan]?.actor.hp?.max, 10, "Max HP was sent though every edit was dropped");

    // A drag into the last digits of a longer number, from past its end.
    // Out of the box first: Enter keeps the keyboard in it with its number selected, and a drag that starts on selected digits carries them off, as in any text box.
    await temp.blur();
    await ops.send({ t: "actor.hp", target: { characterId: run.morgan }, change: { kind: "temp", amount: 1234 } } as never);
    await waitFor("1234 in Temporary HP", async () => ((await temp.inputValue()) === "1234" ? true : null));
    const at = await temp.boundingBox();
    assert.ok(at, "Temporary HP has no box");
    const digits = await temp.evaluate((el) => {
      const style = (globalThis as unknown as { getComputedStyle(el: unknown): { fontSize: string; paddingRight: string } }).getComputedStyle(el);
      return { size: Number.parseFloat(style.fontSize), pad: Number.parseFloat(style.paddingRight) };
    });
    await dm.mouse.move(at.x + at.width - 3, at.y + at.height / 2);
    await dm.mouse.down();
    await dm.mouse.move(at.x + at.width - digits.pad - digits.size * 0.9, at.y + at.height / 2, { steps: 6 });
    await dm.mouse.up();
    const kept = await marked(temp);
    assert.ok(["12[34]", "123[4]", "1[234]"].includes(kept), `a drag over the last digits left ${kept}`);
    await shots.take(dm, "cn-1-dragged-part");
    await dm.keyboard.press("Escape");
  });

  test("cn-2. a half-typed total survives turning the phone, and the next digit goes after it", async () => {
    const id = uuidv7();
    await ops.send({
      t: "roll.ask",
      request: { id, test: { kind: "save", choices: [{ ability: "dex" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.morgan }] },
    } as never);
    const card = pat.getByRole("dialog", { name: ROLL_CARD });
    const total = card.getByLabel("Total Morgan rolled");
    await total.tap();
    await pat.keyboard.type("1");
    for (const view of [PHONE_ON_ITS_SIDE, PHONE]) {
      await pat.setViewportSize(view);
      // The card stands across the screen's foot when upright, portaled to the body, and in the alerts column on its side.
      await waitFor(`the card in its place at ${view.width} px`, async () => {
        const inBody = await pat.locator(`[role="dialog"][aria-label="${ROLL_CARD}"]`).evaluate((el) => (el as unknown as { parentElement: unknown }).parentElement === (globalThis as unknown as { document: { body: unknown } }).document.body);
        return inBody === (view === PHONE) ? true : null;
      });
      if (view === PHONE_ON_ITS_SIDE && !(await card.isVisible())) {
        // On its side the card may fold behind the Roll asked row, whose tap brings it back with what was typed.
        await pat.getByRole("button", { name: /^Roll asked/ }).tap();
        await card.waitFor();
        await total.focus();
      }
    }
    await waitFor("focus in the total", () => total.evaluate((el) => (globalThis as unknown as { document: { activeElement: unknown } }).document.activeElement === el));
    assert.equal(await marked(total), "1[]", "the caret is not after the digit typed before the turn");
    await pat.keyboard.type("6");
    await reads(total, "16", "the digit typed after the turn");
    await shots.take(pat, "cn-2-total-after-turning");
    await card.getByRole("button", { name: /^Send / }).tap();
    await waitFor("Morgan's 16 at the server", () => (dmSocket.state?.rolls[id]?.targets[0]?.total === 16 ? true : null));
    await ops.send({ t: "roll.close", rollIds: [id] } as never);
    await waitFor("the request gone from the phone", () => (patSocket.state && !patSocket.state.rolls[id] ? true : null));
  });

  test("cn-3. on the phone a tap in Max HP selects it, and HP change keeps its half-typed amount", async () => {
    const page = await morgansPage(await openPatSheet("Characters"));
    const max = page.getByRole("textbox", { name: "Max HP", exact: true });
    await max.tap();
    await pat.keyboard.type("24");
    await reads(max, "24", "typing after a tap did not replace the number");
    await shots.take(pat, "cn-3-max-hp");
    await pat.keyboard.press("Escape");
    await waitFor("Max HP back at 10", async () => ((await max.inputValue()) === "10" ? true : null));

    const change = page.getByRole("textbox", { name: "HP change", exact: true });
    await change.tap();
    await pat.keyboard.type("1");
    await change.blur();
    await sleep(APART_MS);
    await change.tap();
    await pat.keyboard.type("2");
    await reads(change, "12", "the amount left half typed");
    await change.fill("");
    await closePatSheet("Characters");
  });

  test("cn-4. a roll's bonus opened to change it is selected, sign and all", async () => {
    const dice = await openPatSheet("Dice");
    const attack = dice.locator("[data-roll-options]").getByRole("button", { name: /^Attack d20/ });
    await attack.scrollIntoViewIfNeeded();
    await keepBonus(pat, attack, "Attack", "+3");
    await sleep(APART_MS);
    await attack.press("Shift+F10");
    await pat.getByRole("menuitem", { name: "Change the bonus…" }).click();
    const { box, field } = bonusPopover(pat, "Attack");
    await field.waitFor();
    assert.equal(await marked(field), "[+3]", "the kept bonus is not selected");
    await pat.keyboard.type("5");
    await reads(field, "5", "typing did not replace the bonus");
    await pat.keyboard.press("Escape");
    await box.waitFor({ state: "detached" });
    await closePatSheet("Dice");
  });

  test("cn-5. a light's feet: a tap and its label select, letters stay out, Up steps by 5, and the fields keep their look at 390 px", async () => {
    const p = await pagePoint(pat, patSocket.state!.scenes[run.sceneId]!.bounds, { x: run.morganToken.x + 0.5, y: run.morganToken.y + 0.5 });
    await pat.touchscreen.tap(p.x, p.y);
    const bar = pat.getByRole("dialog", { name: "Morgan actions" });
    await bar.waitFor();
    await (await barControl(bar, /^Light/)).tap();
    const light = bar.getByRole("group", { name: "Light", exact: true });
    const bright = light.getByRole("textbox", { name: "Bright, ft" });
    const dim = light.getByRole("textbox", { name: "Dim beyond, ft" });
    await reads(bright, "30", "Bright starts at the token's light");

    for (const [box, name] of [
      [bright, "Bright"],
      [dim, "Dim"],
    ] as const) {
      const look = await box.evaluate((el) => {
        const field = el as unknown as { getBoundingClientRect(): { width: number; left: number; right: number } };
        const { width, left, right } = field.getBoundingClientRect();
        return { width, left, right, align: (globalThis as unknown as { getComputedStyle(el: unknown): { textAlign: string } }).getComputedStyle(el).textAlign };
      });
      assert.ok(Math.abs(look.width - 88) <= 0.5, `${name} is ${look.width} px wide, not 88`);
      assert.equal(look.align, "right", `${name} is not right aligned`);
      assert.ok(look.left >= 0 && look.right <= PHONE.width, `${name} runs off the phone: ${JSON.stringify(look)}`);
    }

    await bright.tap();
    assert.equal(await marked(bright), "[30]", "a tap did not select the feet");
    await pat.keyboard.type("60");
    await reads(bright, "60", "typing after a tap did not replace the feet");
    await light.getByText("Dim beyond, ft", { exact: true }).tap();
    assert.equal(await marked(dim), "[10]", "a tap on the label did not select its field");

    await pat.keyboard.type("x");
    assert.equal(await marked(dim), "[10]", "a letter typed over the number unselected it or took its place");
    await pat.keyboard.type("2x0");
    await reads(dim, "20", "a letter typed between digits");
    await pat.keyboard.press("ArrowUp");
    await reads(dim, "25", "Up did not step to the next 5");
    await shots.take(pat, "cn-5-light-feet");
    await pat.keyboard.press("Enter");
    await waitFor("the light at 60 and 25 ft for the DM", () => {
      const lit = dmSocket.state?.tokens[run.morganToken.id]?.light;
      return lit?.bright === 60 && lit.dim === 25 ? true : null;
    });
  });

  test("cn-6. no page logged an error", () => {
    assert.deepEqual(dmConsole.errors, []);
    assert.deepEqual(patConsole.errors, []);
  });
});
