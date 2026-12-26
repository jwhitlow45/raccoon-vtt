import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from "playwright-core";
import type { RoomState, Token } from "../shared/model.ts";
import { barControl, ConsoleWatch, dragCells, expandBar, OpSocket, pagePoint, pickTool, pressFit, Shots, SocketWatch, startServer, tapCell, Touches, touchSwipe, waitFor, type Server } from "./harness.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";

/**
 * Snap off for a drag end to end (docs/design/design-v1-snap-off.md 4 and 10),
 * on the real server serving the production build. The DM is on a computer,
 * Pat on a phone at 390 x 844 and Sam on a computer.
 *
 * - The DM Alt-drags the goblin: it lands on the box under the release, is
 *   drawn where it was let go, says so to a screen reader, and shows the
 *   dashed outline of the box the rules count it in while it is selected,
 *   dragged or measured, and not otherwise.
 * - Pat places Bree freely from the bar on the phone, one drag only, and the
 *   bar's Snap to grid and Undo move put her back.
 * - Jitter keeps a placement, a real move off it clears it.
 * - Who: Sam gets no Place freely on Bree, a locked pony offers none to Pat,
 *   and the server refuses the same update from Pat's socket.
 * - Privacy: a hidden imp placed freely never reaches Pat's or Sam's frames,
 *   and Sam receives the nudge on a token he sees.
 * - A reload draws the placement from the snapshot.
 * - The map's edge pinches a squeeze on squares: a Large creature Pat drags
 *   by touch into a corridor along the west side squeezes in.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus forty-six, one file after
 * another. The other environment variables are the smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 46;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-snapoff-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const BOUNDS = { w: 16, h: 12 };

/** A quarter square right and a quarter up of the box a drop lands in: the middle of the 1/8 step that rounds to (2, -2) eighths. */
const OFF = { x: 0.25, y: -0.25 };

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let patContext: BrowserContext;
let samContext: BrowserContext;
let dm: Page;
let pat: Page;
let sam: Page;
let patCdp: CDPSession;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const patSocket = new SocketWatch("pat");
const samSocket = new SocketWatch("sam");
const consoles = { dm: new ConsoleWatch("dm"), pat: new ConsoleWatch("pat"), sam: new ConsoleWatch("sam") };

const run = {
  roomId: "",
  roomName: `E2E snapoff ${new Date().toISOString().slice(0, 19)}`,
  password: "",
  sceneId: "",
  patId: "",
  samId: "",
  goblin: uuidv7(),
  bree: uuidv7(),
  pony: uuidv7(),
  sam: uuidv7(),
  imp: uuidv7(),
};

function actor() {
  return { hp: { cur: 20, max: 20, temp: 0 }, life: "alive", ac: 12, speeds: { walk: 30 }, initBonus: 0, passivePerception: 10, senses: "", effects: [], deathSaves: { ok: 0, fail: 0 }, notes: "", dmNotes: "" };
}

async function join(context: BrowserContext, name: string, color: string): Promise<string> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
  return ((await done.json()) as { member: { id: string } }).member.id;
}

function tokenOp(id: string, extra: Record<string, unknown>) {
  return { t: "token.create", token: { id, sceneId: run.sceneId, size: "medium", visibility: "all", actor: { inline: actor() }, ...extra } };
}

function token(socket: SocketWatch, id: string): Token | undefined {
  return (socket.state as RoomState | null)?.tokens[id];
}

/** The token's bar, a dialog named for it, with what a screen reader adds when it is placed between squares. */
function bar(page: Page, name: string, placed = false): Locator {
  return page.getByRole("dialog", { name: `${name} actions${placed ? ", placed between squares" : ""}`, exact: true });
}

/** Selects a token by a tap on its box's middle and waits for its bar. */
async function select(page: Page, name: string, cell: { x: number; y: number }, placed = false): Promise<Locator> {
  await tapCell(page, BOUNDS, cell);
  const b = bar(page, name, placed);
  await b.waitFor();
  return b;
}

/** Lets go of the selection, so the board shows no bar and no outline. A bar's window can stand over the token, so it is closed by its own button. */
async function deselect(page: Page): Promise<void> {
  const close = page.getByRole("dialog", { name: /actions/ }).getByRole("button", { name: "Close", exact: true });
  if ((await close.count()) > 0) await close.first().click();
  else await page.keyboard.press("Escape");
  await waitFor("no bar open", async () => ((await page.getByRole("dialog", { name: /actions/ }).count()) === 0 ? true : null), 5_000);
}

/** Closes a bar that stands open, since a computer's bar is a window that can stand over the token the next drag grabs. */
async function closeBars(page: Page): Promise<void> {
  if ((await page.getByRole("dialog", { name: /actions/ }).count()) > 0) await deselect(page);
}

type Rect = { x: number; y: number; width: number; height: number };

/** Where a token's node sits in the world (its drawn top-left, in cells) and the page rectangle of its dashed outline, null when none is drawn. */
async function nodeOf(page: Page, id: string): Promise<{ at: { x: number; y: number }; outline: Rect | null } | null> {
  return page.evaluate(
    ([tokenId]) => {
      type N = { position(): { x: number; y: number }; findOne(s: string): N | undefined; getClientRect(o?: { skipStroke?: boolean }): { x: number; y: number; width: number; height: number }; isVisible(): boolean };
      const konva = (globalThis as unknown as { Konva: { stages: (N & { width(): number; visible(): boolean; listening(): boolean; container(): { getBoundingClientRect(): { left: number; top: number } } })[] } }).Konva;
      const main = konva.stages.find((s) => s.width() > 0 && s.visible() && s.listening());
      const node = main?.findOne(`#${tokenId}`);
      if (!main || !node) return null;
      const box = main.container().getBoundingClientRect();
      // The outline stands beside the node, so a drag moves the art and not the box (TokenNode.tsx rulesOutlineId).
      const rule = main.findOne(`#${tokenId}-rules`);
      const r = rule && rule.isVisible() ? rule.getClientRect({ skipStroke: true }) : null;
      return { at: node.position(), outline: r ? { x: box.left + r.x, y: box.top + r.y, width: r.width, height: r.height } : null };
    },
    [id],
  );
}

/** The outline of a token's rules box, once the board has drawn it (or null once it has drawn none). */
async function outlineOf(page: Page, id: string): Promise<Rect | null> {
  return (await nodeOf(page, id))?.outline ?? null;
}

/** Whether an outline is the box of the cell `cell` (side `side` cells) to within 2 px. */
async function assertOutlineOn(page: Page, rect: Rect | null, cell: { x: number; y: number }, side: number, what: string): Promise<void> {
  assert.ok(rect, `${what}: no outline`);
  const a = await pagePoint(page, BOUNDS, cell);
  const b = await pagePoint(page, BOUNDS, { x: cell.x + side, y: cell.y + side });
  for (const [got, want, label] of [
    [rect.x, a.x, "left"],
    [rect.y, a.y, "top"],
    [rect.x + rect.width, b.x, "right"],
    [rect.y + rect.height, b.y, "bottom"],
  ] as const) {
    assert.ok(Math.abs(got - want) <= 2, `${what}: the outline's ${label} edge is ${got.toFixed(1)}, the box's is ${want.toFixed(1)}`);
  }
}

/** A drag with Alt held from a box's middle, to another box's middle moved by `by`, with the pointer parked there until `hold` returns. */
async function altDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, by = OFF, hold?: () => Promise<void>): Promise<void> {
  await closeBars(page);
  const a = await pagePoint(page, BOUNDS, { x: from.x + 0.5, y: from.y + 0.5 });
  const b = await pagePoint(page, BOUNDS, { x: to.x + 0.5 + by.x, y: to.y + 0.5 + by.y });
  await page.keyboard.down("Alt");
  try {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + (b.x - a.x) * 0.1, a.y + (b.y - a.y) * 0.1, { steps: 3 });
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await hold?.();
    await page.mouse.up();
  } finally {
    await page.keyboard.up("Alt");
  }
}

/** The board's polite status, which speaks without a toast (D-261102-536). */
function announced(page: Page): Locator {
  return page.locator("[data-rvtt-tool-status]");
}

/** A screen reader hears `text`, and no toast shows it. */
async function reads(page: Page, text: string): Promise<void> {
  await waitFor(`"${text}" announced`, async () => (((await announced(page).innerText()) ?? "").includes(text) ? true : null), 8_000);
  assert.equal(await page.locator("[data-toast]").filter({ hasText: text }).count(), 0, `"${text}" is spoken, not shown`);
}

/**
 * Each of `root`'s buttons that shows words: its words, how many lines they
 * lay out on, and its box. A label broken inside its button is a fault
 * measureAlignment cannot see (docs/design/design-v1-polish-pass.md 3.5).
 * Words with no box of their own to draw in, a screen reader's alone, are
 * left out.
 */
async function buttonLines(root: Locator): Promise<{ words: string; lines: number; l: number; r: number; t: number }[]> {
  return root.evaluate((el) => {
    type Rect = { left: number; right: number; top: number; width: number; height: number };
    type El = { getBoundingClientRect(): Rect; parentElement: El | null; textContent: string | null };
    type Doc = { createRange(): { selectNodeContents(n: unknown): void; getClientRects(): ArrayLike<Rect> }; createTreeWalker(root: unknown, what: number): { nextNode(): El | null } };
    const doc = (globalThis as unknown as { document: Doc }).document;
    const out: { words: string; lines: number; l: number; r: number; t: number }[] = [];
    for (const button of Array.from((el as unknown as { querySelectorAll(s: string): ArrayLike<El> }).querySelectorAll("button"))) {
      const box = button.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      const tops: number[] = [];
      const walker = doc.createTreeWalker(button, 4);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const host = n.parentElement?.getBoundingClientRect();
        if (!(n.textContent ?? "").trim() || !host || host.width < 2 || host.height < 2) continue;
        const range = doc.createRange();
        range.selectNodeContents(n);
        for (const r of Array.from(range.getClientRects())) if (r.width > 1 && r.height > 1) tops.push(r.top);
      }
      if (tops.length === 0) continue;
      tops.sort((a, b) => a - b);
      // A wrapped line starts a line's height lower. Words a few px apart, in another size or weight, share a line.
      out.push({ words: (button.textContent ?? "").trim(), lines: tops.filter((t, i) => i === 0 || t > tops[i - 1]! + 4).length, l: box.left, r: box.right, t: box.top });
    }
    return out;
  });
}

describe("raccoon-vtt snap off", { timeout: 600_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext({ viewport: DESKTOP });
    patContext = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    samContext = await browser.newContext({ viewport: DESKTOP });
    dm = await dmContext.newPage();
    pat = await patContext.newPage();
    sam = await samContext.newPage();
    patCdp = await patContext.newCDPSession(pat);
    consoles.dm.attach(dm);
    consoles.pat.attach(pat);
    consoles.sam.attach(sam);
    await dmSocket.attach(dmContext, dm);
    await patSocket.attach(patContext, pat);
    await samSocket.attach(samContext, sam);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      for (const c of Object.values(consoles)) console.error(`[${c.label}] errors`, c.errors, "warnings", c.warnings);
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

  test("so-0. the DM's room, Pat with Bree and a pony on a phone, Sam with his own token, a goblin and a hidden imp", async () => {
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
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    run.patId = await join(patContext, "Pat", "#30a46c");
    run.samId = await join(samContext, "Sam", "#e5484d");
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { bounds: BOUNDS, fogEnabled: false } });
    await ops.send(tokenOp(run.goblin, { kind: "monster", name: "Goblin", x: 8, y: 5, disposition: "hostile" }));
    await ops.send(tokenOp(run.bree, { kind: "pc", name: "Bree", x: 3, y: 5, disposition: "ally", ownerIds: [run.patId] }));
    await ops.send(tokenOp(run.pony, { kind: "npc", name: "Pony", x: 3, y: 8, disposition: "ally", ownerIds: [run.patId] }));
    await ops.send(tokenOp(run.sam, { kind: "pc", name: "Sam", x: 6, y: 9, disposition: "ally", ownerIds: [run.samId] }));
    await ops.send(tokenOp(run.imp, { kind: "monster", name: "Imp", x: 12, y: 8, visibility: "dm", disposition: "hostile" }));
    for (const [page, socket] of [
      [pat, patSocket],
      [sam, samSocket],
    ] as const) {
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await waitFor("the player's snapshot", () => token(socket, run.goblin));
      await page.locator(".konvajs-content").first().waitFor();
      await pressFit(page);
    }
    await dm.locator(".konvajs-content").first().waitFor();
    assert.equal(token(patSocket, run.imp), undefined, "the hidden imp reached Pat");
  });

  test("so-1. the DM holds Alt and drags the goblin: it lands on the box under the release, drawn where it was let go, and everyone's page draws it there", async () => {
    await altDrag(dm, { x: 8, y: 5 }, { x: 11, y: 5 });
    const goblin = await waitFor("the goblin on the box under the release", () => {
      const t = token(dmSocket, run.goblin);
      return t && t.x === 11 ? t : null;
    });
    assert.equal(goblin.y, 5, "the stored spot is a square, as an ordinary drop's");
    assert.deepEqual(goblin.nudge, { x: 2, y: -2 }, "drawn a quarter square right and up");
    await reads(dm, "Placed between squares.");
    for (const [page, who] of [
      [dm, "the DM"],
      [sam, "Sam"],
      [pat, "Pat"],
    ] as const) {
      const drawn = await waitFor(`${who}'s board drawing the goblin`, async () => {
        const n = await nodeOf(page, run.goblin);
        return n && n.at.x === 11.25 ? n : null;
      });
      assert.equal(drawn.at.y, 4.75, `${who}: drawn a quarter up`);
    }
    assert.deepEqual(token(samSocket, run.goblin)?.nudge, { x: 2, y: -2 }, "a player gets the placement of a creature they see");
    await shots.take(dm, "so-dm-goblin-placed");
  });

  test("so-2. a screen reader hears it: the placed goblin's bar says so at the end of its name", async () => {
    await select(dm, "Goblin", { x: 11, y: 5 }, true);
    const b = bar(dm, "Goblin", true);
    assert.equal(await b.count(), 1);
    assert.equal(await bar(dm, "Goblin").count(), 0, "the plain name is not also there");
  });

  test("so-3. the dashed outline shows the box the rules count the goblin in, while it is selected and while it is dragged, and not while it is not", async () => {
    const selected = await waitFor("the outline while selected", () => outlineOf(dm, run.goblin));
    await assertOutlineOn(dm, selected, { x: 11, y: 5 }, 1, "selected");
    await shots.take(dm, "so-dm-goblin-outline");
    await deselect(dm);
    await waitFor("no outline once nothing is selected", async () => ((await outlineOf(dm, run.goblin)) === null ? true : null), 5_000);
    /*
     * Parked mid-drag 1.3 squares right, the drawn top-left at x 12.55: the
     * outline stands on the box the drop would count the goblin in, apart from
     * the art under the pointer (SNAPBUILD-ASTRA-03). An ordinary drag aims
     * from its rules spot, 12.3, at box 12. With Alt it aims at the box under
     * the token as drawn, box 13. Each goes back and drops on its own box,
     * which keeps the placement.
     */
    const a = await pagePoint(dm, BOUNDS, { x: 11.5, y: 5.5 });
    const b = await pagePoint(dm, BOUNDS, { x: 12.8, y: 5.5 });
    // Both drags run and take their pictures before a misplaced outline fails the step.
    const misplaced: unknown[] = [];
    for (const [alt, box, what] of [
      [false, 12, "ordinary"],
      [true, 13, "alt"],
    ] as const) {
      if (alt) await dm.keyboard.down("Alt");
      try {
        await dm.mouse.move(a.x, a.y);
        await dm.mouse.down();
        await dm.mouse.move(b.x, b.y, { steps: 12 });
        try {
          await waitFor(`the ${what} drag's node at 12.55`, async () => ((await nodeOf(dm, run.goblin))?.at.x ?? 0) > 12.5 ? true : null);
          await shots.take(dm, `so-dm-goblin-outline-mid-${what}-drag`);
          const during = await waitFor(`the outline while the ${what} drag is parked`, () => outlineOf(dm, run.goblin));
          await assertOutlineOn(dm, during, { x: box, y: 5 }, 1, `mid ${what} drag`).catch((err: unknown) => misplaced.push(err));
        } finally {
          await dm.mouse.move(a.x, a.y, { steps: 12 });
          await dm.mouse.up();
        }
      } finally {
        if (alt) await dm.keyboard.up("Alt");
      }
      // Dropped back on its own box without leaving it by an eighth: the placement is kept.
      await waitFor("the goblin still placed", () => (token(dmSocket, run.goblin)?.nudge ? true : null));
      assert.deepEqual([token(dmSocket, run.goblin)?.x, token(dmSocket, run.goblin)?.nudge], [11, { x: 2, y: -2 }], `after the ${what} drag`);
      await closeBars(dm);
    }
    if (misplaced.length > 0) throw misplaced[0];
  });

  test("so-4. a ruler that starts on the goblin outlines its box on the DM's page", async () => {
    await pickTool(dm, "Ruler");
    const a = await pagePoint(dm, BOUNDS, { x: 11.75, y: 5.25 });
    const b = await pagePoint(dm, BOUNDS, { x: 14.5, y: 5.5 });
    await dm.mouse.move(a.x, a.y);
    await dm.mouse.down();
    await dm.mouse.move(b.x, b.y, { steps: 10 });
    try {
      const rect = await waitFor("the outline under the ruler", () => outlineOf(dm, run.goblin));
      await assertOutlineOn(dm, rect, { x: 11, y: 5 }, 1, "ruler");
    } finally {
      await dm.mouse.up();
    }
    await pickTool(dm, "Select");
    await deselect(dm);
  });

  test("snapfix-1. a ruler Sam starts on the goblin is shared, and outlines its box on the DM's page too (SB-OPUS-04)", async () => {
    await waitFor("no outline on the DM's page first", async () => ((await outlineOf(dm, run.goblin)) === null ? true : null), 5_000);
    await pickTool(sam, "Ruler");
    const a = await pagePoint(sam, BOUNDS, { x: 11.75, y: 5.25 });
    const b = await pagePoint(sam, BOUNDS, { x: 14.5, y: 7.5 });
    await sam.mouse.move(a.x, a.y);
    await sam.mouse.down();
    await sam.mouse.move(b.x, b.y, { steps: 10 });
    try {
      const rect = await waitFor("the outline under Sam's ruler on the DM's page", () => outlineOf(dm, run.goblin));
      await assertOutlineOn(dm, rect, { x: 11, y: 5 }, 1, "Sam's shared ruler");
    } finally {
      await sam.mouse.up();
    }
    await pickTool(sam, "Select");
    await waitFor("no outline once the ruler is gone", async () => ((await outlineOf(dm, run.goblin)) === null ? true : null), 8_000);
  });

  test("so-5. a drag of the placed goblin let go within 1/8 of where it is drawn keeps its placement and sends nothing, and one let go a quarter square off, on its own box, puts it back on the grid", async () => {
    await closeBars(dm);
    const before = token(dmSocket, run.goblin)!;
    const rev = before.rev;
    // Drawn middle is (11.75, 5.25). Out a square and back to 0.05 off it: a drag that began, let go under 1/8 from where the token is drawn.
    const a = await pagePoint(dm, BOUNDS, { x: 11.75, y: 5.25 });
    const out = await pagePoint(dm, BOUNDS, { x: 12.75, y: 5.25 });
    const slip = await pagePoint(dm, BOUNDS, { x: 11.8, y: 5.2 });
    await dm.mouse.move(a.x, a.y);
    await dm.mouse.down();
    await dm.mouse.move(out.x, out.y, { steps: 6 });
    await dm.mouse.move(slip.x, slip.y, { steps: 6 });
    await dm.mouse.up();
    await dm.waitForTimeout(600);
    assert.deepEqual(token(dmSocket, run.goblin)?.nudge, before.nudge, "jitter keeps the placement");
    assert.equal(token(dmSocket, run.goblin)?.rev, rev, "and sends nothing");
    await closeBars(dm);
    // A quarter square back toward its box's middle is past 1/8.
    const back = await pagePoint(dm, BOUNDS, { x: 11.5, y: 5.5 });
    await dm.mouse.move(a.x, a.y);
    await dm.mouse.down();
    await dm.mouse.move(out.x, out.y, { steps: 6 });
    await dm.mouse.move(back.x, back.y, { steps: 6 });
    await dm.mouse.up();
    await waitFor("the goblin back on the grid", () => (token(dmSocket, run.goblin)?.nudge === undefined ? true : null));
    assert.deepEqual([token(dmSocket, run.goblin)?.x, token(dmSocket, run.goblin)?.y], [11, 5], "on the same box");
  });

  test("so-6. a placed token dragged to another box by an ordinary drag is on the grid there, and Snap to grid puts a placed one back without moving it", async () => {
    await altDrag(dm, { x: 11, y: 5 }, { x: 9, y: 6 });
    await waitFor("placed at 9,6", () => (token(dmSocket, run.goblin)?.x === 9 && token(dmSocket, run.goblin)?.nudge ? true : null));
    await closeBars(dm);
    await dragCells(dm, BOUNDS, { x: 9, y: 6 }, { x: 10, y: 3 });
    const moved = await waitFor("the ordinary drag landed", () => (token(dmSocket, run.goblin)?.x === 10 ? token(dmSocket, run.goblin) : null));
    assert.equal(moved.nudge, undefined, "an ordinary drag to another box clears the placement");
    await altDrag(dm, { x: 10, y: 3 }, { x: 10, y: 3 });
    const placed = await waitFor("placed in place", () => (token(dmSocket, run.goblin)?.nudge ? token(dmSocket, run.goblin) : null));
    assert.deepEqual([placed.x, placed.y], [10, 3], "an in-place free drop moves nothing");
    const goblinBar = await select(dm, "Goblin", { x: 10, y: 3 }, true);
    await (await barControl(goblinBar, "Snap to grid")).click();
    await waitFor("on the grid again", () => (token(dmSocket, run.goblin)?.nudge === undefined ? true : null));
    assert.deepEqual([token(dmSocket, run.goblin)?.x, token(dmSocket, run.goblin)?.y], [10, 3], "Snap to grid is no move");
    await bar(dm, "Goblin").waitFor();
    // The DM's Undo in the top bar takes the snap back: the token is placed again, as one step of the stack.
    await dm.getByRole("button", { name: "Undo", exact: true }).click();
    await waitFor("placed again by Undo", () => (token(dmSocket, run.goblin)?.nudge ? true : null));
    await deselect(dm);
  });

  test("pe1-1. a placed goblin's bar on a computer: Place freely once and Snap to grid stand with the token's other buttons, every label on one line, and pressing the first moves nothing", async () => {
    const goblinBar = await select(dm, "Goblin", { x: 10, y: 3 }, true);
    await expandBar(goblinBar);
    const place = await barControl(goblinBar, "Place freely once");
    const snap = await barControl(goblinBar, "Snap to grid");
    assert.deepEqual([await place.getAttribute("role"), await place.getAttribute("aria-pressed")], [null, "false"], "a button that is pressed, since it holds for one drag");
    const row = goblinBar.locator('[data-bar-row="deeds"]');
    await shots.take(dm, "pe1-1-bar-pair");
    for (const name of ["Place freely once", "Snap to grid"]) assert.equal(await row.getByRole("button", { name, exact: true }).count(), 1, `${name} left the token's buttons`);
    // The card opens with these below its edge, and a click scrolls to them by itself.
    await snap.evaluate((el) => el.scrollIntoView({ block: "center" }));
    // Snap to grid comes and goes, so it stands under what stays.
    const boxes = async () => Promise.all([place.boundingBox(), snap.boundingBox()]);
    const before = await boxes();
    assert.ok(before[0]!.y + before[0]!.height <= before[1]!.y, JSON.stringify(before));
    await place.click();
    await waitFor("it reads pressed", async () => ((await place.getAttribute("aria-pressed")) === "true" ? true : null));
    await shots.take(dm, "pe1-1-bar-pair-pressed");
    assert.deepEqual(await boxes(), before, "pressed, both stand where they stood");
    await dm.waitForTimeout(500);
    await place.click();
    await waitFor("it lets go", async () => ((await place.getAttribute("aria-pressed")) === "false" ? true : null));
    assert.deepEqual((await buttonLines(row)).filter((b) => b.lines !== 1).map((b) => `${b.words}: ${b.lines} lines`), [], "every label on one line");
    assert.deepEqual(alignmentLines(await measureAlignment(row), "pe1-1 buttons"), []);
    await deselect(dm);
  });

  test("pe1-2. the DM's bar on the smallest phone at 130%: Place freely once and Snap to grid are there, and every button's label but Temp HP's and Set HP's stays on one line", async () => {
    // The DM's own session in a phone's touch context, at the interface size it keeps per device.
    const context = await browser.newContext({ viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, storageState: await dmContext.storageState() });
    const watch = new ConsoleWatch("dm-phone");
    try {
      const page = await context.newPage();
      watch.attach(page);
      await page.goto(`${server.origin}/`);
      await page.evaluate(() => localStorage.setItem("rvtt.uiScale", "1.3"));
      await page.goto(`${server.origin}/r/${run.roomId}`);
      await page.getByRole("status", { name: "Connected" }).first().waitFor();
      await page.locator(".konvajs-content").first().waitFor();
      await pressFit(page);
      const goblinBar = await select(page, "Goblin", { x: 10, y: 3 }, true);
      await expandBar(goblinBar);
      const place = await barControl(goblinBar, "Place freely once");
      const snap = await barControl(goblinBar, "Snap to grid");
      await snap.scrollIntoViewIfNeeded();
      const all = await buttonLines(goblinBar);
      await shots.take(page, "pe1-2-bar-320-130");
      assert.ok((await snap.boundingBox())!.y > (await place.boundingBox())!.y, "Snap to grid stands over Place freely once");
      assert.ok(all.length >= 4, `the bar's worded buttons were read: ${JSON.stringify(all.map((b) => b.words))}`);
      // Heal, Temp HP and Set HP share one row at every size, so the last two take two lines here.
      assert.deepEqual(all.filter((b) => b.lines !== 1 && !/^(Temp|Set) HP/.test(b.words)).map((b) => `${b.words}: ${b.lines} lines`), [], "every label on one line");
      assert.deepEqual(watch.errors, [], "the phone page logged no errors");
    } finally {
      await context.close();
    }
  });

  test("so-7. Pat on a phone taps Place freely once in Bree's bar: it reads pressed, the next drag places her, and it lets go after it", async () => {
    const breeBar = await select(pat, "Bree", { x: 3, y: 5 });
    const toggle = await barControl(breeBar, "Place freely once");
    await toggle.tap();
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    const from = await pagePoint(pat, BOUNDS, { x: 3.5, y: 5.5 });
    const to = await pagePoint(pat, BOUNDS, { x: 6.5 + OFF.x, y: 5.5 + OFF.y });
    await touchSwipe(patCdp, from, to, { steps: 14, everyMs: 20 });
    const placed = await waitFor("Bree placed", () => (token(patSocket, run.bree)?.x === 6 ? token(patSocket, run.bree) : null));
    assert.deepEqual([placed.y, placed.nudge], [5, { x: 2, y: -2 }], "on the box under her release, drawn a quarter square off");
    await reads(pat, "Placed between squares.");
    await shots.take(pat, "so-pat-bree-placed");
    const again = bar(pat, "Bree", true);
    await again.waitFor();
    const after = await barControl(again, "Place freely once");
    assert.equal(await after.getAttribute("aria-pressed"), "false", "the toggle turned itself off");
    // The next drag is ordinary: she lands on the grid.
    const next = await pagePoint(pat, BOUNDS, { x: 6.75, y: 5.25 });
    const far = await pagePoint(pat, BOUNDS, { x: 8.5, y: 6.5 });
    await touchSwipe(patCdp, next, far, { steps: 14, everyMs: 20 });
    const grid = await waitFor("Bree on the grid", () => (token(patSocket, run.bree)?.x === 8 ? token(patSocket, run.bree) : null));
    assert.equal(grid.nudge, undefined, "the second drag snapped");
  });

  test("so-8. Place freely once lets go by a second tap and when another token is dragged", async () => {
    const breeBar = await select(pat, "Bree", { x: 8, y: 6 });
    const toggle = await barControl(breeBar, "Place freely once");
    await toggle.tap();
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    await toggle.tap();
    assert.equal(await toggle.getAttribute("aria-pressed"), "false", "a second tap cancels");
    await toggle.tap();
    assert.equal(await toggle.getAttribute("aria-pressed"), "true");
    // Dragging the pony turns Bree's one-shot off, and the pony is not placed.
    const from = await pagePoint(pat, BOUNDS, { x: 3.5, y: 8.5 });
    const to = await pagePoint(pat, BOUNDS, { x: 4.5, y: 8.5 });
    await touchSwipe(patCdp, from, to, { steps: 10, everyMs: 20 });
    const pony = await waitFor("the pony moved", () => (token(patSocket, run.pony)?.x === 4 ? token(patSocket, run.pony) : null));
    assert.equal(pony.nudge, undefined, "another token's drag is ordinary");
    const breeAgain = await select(pat, "Bree", { x: 8, y: 6 });
    assert.equal(await (await barControl(breeAgain, "Place freely once")).getAttribute("aria-pressed"), "false", "Bree's toggle is off");
    await deselect(pat);
  });

  test("so-9. Pat's Undo move takes back a free drop of hers, and the bar's Snap to grid puts a placed Bree back on the grid", async () => {
    // A phone has no Alt, so the toggle places her.
    let breeBar = await select(pat, "Bree", { x: 8, y: 6 });
    await (await barControl(breeBar, "Place freely once")).tap();
    const from = await pagePoint(pat, BOUNDS, { x: 8.5, y: 6.5 });
    const to = await pagePoint(pat, BOUNDS, { x: 10.5 + OFF.x, y: 7.5 + OFF.y });
    await touchSwipe(patCdp, from, to, { steps: 14, everyMs: 20 });
    await waitFor("Bree placed at 10,7", () => (token(patSocket, run.bree)?.x === 10 && token(patSocket, run.bree)?.nudge ? true : null));
    breeBar = bar(pat, "Bree", true);
    await breeBar.waitFor();
    await (await barControl(breeBar, "Undo move")).tap();
    const undone = await waitFor("Bree back where she was", () => (token(patSocket, run.bree)?.x === 8 ? token(patSocket, run.bree) : null));
    assert.deepEqual([undone.y, undone.nudge], [6, undefined], "the free drop is a move, and undone as one");
    // Place her again in place, then Snap to grid.
    breeBar = await select(pat, "Bree", { x: 8, y: 6 });
    await (await barControl(breeBar, "Place freely once")).tap();
    // A finger's drag starts past a few pixels, and a phone's square is small: out a square and back to a quarter off the middle.
    const stay = await pagePoint(pat, BOUNDS, { x: 8.5, y: 6.5 });
    const out = await pagePoint(pat, BOUNDS, { x: 9.5, y: 6.5 });
    const nudge = await pagePoint(pat, BOUNDS, { x: 8.5 + OFF.x, y: 6.5 + OFF.y });
    const finger = new Touches(patCdp);
    await finger.start([stay]);
    for (let i = 1; i <= 8; i++) await finger.move([{ x: stay.x + ((out.x - stay.x) * i) / 8, y: stay.y }], 20);
    for (let i = 1; i <= 8; i++) await finger.move([{ x: out.x + ((nudge.x - out.x) * i) / 8, y: stay.y + ((nudge.y - stay.y) * i) / 8 }], 20);
    await finger.end([], 20);
    const inPlace = await waitFor("Bree placed in place", () => (token(patSocket, run.bree)?.nudge ? token(patSocket, run.bree) : null));
    assert.deepEqual([inPlace.x, inPlace.y], [8, 6], "an in-place free drop moves nothing");
    breeBar = bar(pat, "Bree", true);
    await breeBar.waitFor();
    await (await barControl(breeBar, "Snap to grid")).tap();
    await waitFor("Bree snapped", () => (token(patSocket, run.bree)?.nudge === undefined ? true : null));
    await deselect(pat);
  });

  test("so-10. who may place: Sam gets no Place freely once on Bree, a locked pony offers Pat none, and the server refuses the same update from Pat's socket", async () => {
    const samSees = await select(sam, "Bree", { x: 8, y: 6 });
    await expandBar(samSees);
    assert.equal(await samSees.getByRole("button", { name: "Place freely once", exact: true }).count(), 0, "not his token");
    await deselect(sam);

    await ops.send({ t: "token.update", tokenId: run.pony, patch: { locked: true } });
    await waitFor("the pony locked on Pat's page", () => (token(patSocket, run.pony)?.locked ? true : null));
    const ponyBar = await select(pat, "Pony", { x: 4, y: 8 });
    await expandBar(ponyBar);
    assert.equal(await ponyBar.getByRole("button", { name: "Place freely once", exact: true }).count(), 0, "a locked token cannot be dragged");
    await deselect(pat);

    const cookie = (await patContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    const patOps = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    try {
      await assert.rejects(patOps.send({ t: "token.update", tokenId: run.pony, patch: { drawnAt: { x: 4.25, y: 8.25 } } }), /refused/, "a locked token cannot be placed by its owner");
      await ops.send({ t: "token.update", tokenId: run.pony, patch: { locked: false } });
      await waitFor("the pony unlocked", () => (token(patSocket, run.pony)?.locked ? null : true));
      await assert.rejects(patOps.send({ t: "token.update", tokenId: run.goblin, patch: { drawnAt: { x: 10.25, y: 3.25 } } }), /refused/, "a token that is not Pat's");
      await assert.rejects(patOps.send({ t: "token.update", tokenId: run.pony, patch: { drawnAt: { x: 4.25, y: 8.25 }, name: "Horse" } }), /refused|invalid/, "a placement beside another field");
      await patOps.send({ t: "token.update", tokenId: run.pony, patch: { drawnAt: { x: 4.25, y: 8.25 } } });
      assert.deepEqual((await waitFor("the pony placed by its owner", () => (token(patSocket, run.pony)?.nudge ? token(patSocket, run.pony) : null))).nudge, { x: 2, y: 2 });
    } finally {
      patOps.close();
    }
  });

  test("so-11. a hidden imp placed freely never reaches Pat's or Sam's frames", async () => {
    await altDrag(dm, { x: 12, y: 8 }, { x: 13, y: 8 });
    await waitFor("the imp placed", () => (token(dmSocket, run.imp)?.nudge ? true : null));
    await dm.waitForTimeout(500);
    assert.equal(patSocket.everSaw(run.imp), false, "Pat's frames never named the imp");
    assert.equal(samSocket.everSaw(run.imp), false, "Sam's frames never named the imp");
  });

  test("so-12. a reload draws the placement from the snapshot", async () => {
    await ops.send({ t: "token.update", tokenId: run.goblin, patch: { drawnAt: { x: 10.375, y: 2.875 } } });
    await waitFor("the goblin nudged to (3, -1)", () => (token(dmSocket, run.goblin)?.nudge?.x === 3 ? true : null));
    await dm.reload();
    await dm.locator(".konvajs-content").first().waitFor();
    const drawn = await waitFor("the reloaded board drawing the goblin", async () => {
      const n = await nodeOf(dm, run.goblin);
      return n && n.at.x === 10.375 ? n : null;
    });
    assert.equal(drawn.at.y, 2.875);
    await shots.take(dm, "so-dm-reloaded");
  });

  test("so-guide. two creatures a square apart, each placed toward the other, read as the rules count them, the goblin selected with its outline (the guide's own picture is scripts/guide-snapoff.ts)", async () => {
    await closeBars(dm);
    await ops.send({ t: "token.move", tokenId: run.goblin, x: 4, y: 3 });
    await ops.send({ t: "token.move", tokenId: run.bree, x: 6, y: 3 });
    await ops.send({ t: "token.update", tokenId: run.goblin, patch: { drawnAt: { x: 4.375, y: 3 } } });
    await ops.send({ t: "token.update", tokenId: run.bree, patch: { drawnAt: { x: 5.625, y: 3 } } });
    await waitFor("both placed toward each other", () => (token(dmSocket, run.goblin)?.nudge?.x === 3 && token(dmSocket, run.bree)?.nudge?.x === -3 ? true : null));
    await select(dm, "Goblin", { x: 4, y: 3 }, true);
    const rect = await waitFor("the goblin's outline", () => outlineOf(dm, run.goblin));
    await assertOutlineOn(dm, rect, { x: 4, y: 3 }, 1, "the guide picture");
    await waitFor("the toasts gone", async () => ((await dm.locator("[data-toast]").filter({ visible: true }).count()) === 0 ? true : null), 12_000);
    await shots.take(dm, "so-guide-between-squares");
  });

  /*
   * The snapfix2- step: a Large ogre placed 2/8 right of its
   * spot, dragged into a corridor one square wide, squeezes in at (9.5, 5.5),
   * where it holds the square (10, 6) alone. Parked mid-drag, ordinary and
   * with Alt, its outline stands on that square, never on the 2 x 2 box
   * under the pointer (SNAPBUILD-ASTRA-04). Each goes back and drops on its
   * own box, which keeps the placement.
   */
  test("snapfix2-1. a placed ogre dragged into a corridor one square wide shows its outline on the one square it squeezes into, ordinary or with Alt (SNAPBUILD-ASTRA-04)", async () => {
    await closeBars(dm);
    const ogre = uuidv7();
    // The rock runs from x 6 to 14 but for a corridor along row 6, so the tokens there move out of it first.
    await ops.send({ t: "token.move", tokenId: run.bree, x: 0, y: 0 });
    await ops.send({ t: "token.move", tokenId: run.sam, x: 0, y: 10 });
    await ops.send({ t: "token.move", tokenId: run.imp, x: 15, y: 0 });
    const walls = (
      [
        [6, 0, 6, 6],
        [6, 7, 6, 12],
        [14, 0, 14, 6],
        [14, 7, 14, 12],
        [6, 6, 14, 6],
        [6, 7, 14, 7],
      ] as const
    ).map(([ax, ay, bx, by], i) => ({ id: `sfix2w${String(i).padStart(6, "0")}`, a: [ax, ay] as [number, number], b: [bx, by] as [number, number], f: { kind: "wall" as const } }));
    await ops.send({ t: "build.walls", sceneId: run.sceneId, put: walls });
    await ops.send(tokenOp(ogre, { kind: "monster", name: "Ogre", size: "large", x: 2, y: 5, disposition: "hostile" }));
    await ops.send({ t: "token.update", tokenId: ogre, patch: { drawnAt: { x: 2.25, y: 5 } } });
    await waitFor("the ogre placed 2/8 right", () => (token(dmSocket, ogre)?.nudge?.x === 2 ? true : null));
    await waitFor("the corridor's walls in the DM's copy", () => (Object.values((dmSocket.state as RoomState | null)?.buildChunks ?? {}).reduce((n, c) => n + (c?.sceneId === run.sceneId ? (c.walls?.length ?? 0) : 0), 0) === walls.length ? true : null));
    await waitFor("the ogre drawn placed", async () => ((await nodeOf(dm, ogre))?.at.x === 2.25 ? true : null));
    // Pressed on its drawn middle. The ordinary drag's node sits 0.25 right of the box it aims at, the free drag's on it.
    const a = await pagePoint(dm, BOUNDS, { x: 3.25, y: 6 });
    const misplaced: unknown[] = [];
    for (const [alt, to, what] of [
      [false, { x: 10.65, y: 6.4 }, "ordinary"],
      [true, { x: 10.4, y: 6.4 }, "alt"],
    ] as const) {
      const b = await pagePoint(dm, BOUNDS, to);
      if (alt) await dm.keyboard.down("Alt");
      try {
        await dm.mouse.move(a.x, a.y);
        await dm.mouse.down();
        await dm.mouse.move(b.x, b.y, { steps: 16 });
        try {
          await waitFor(`the ${what} drag's node in the corridor`, async () => (((await nodeOf(dm, ogre))?.at.x ?? 0) > 9 ? true : null));
          // The landing is planned on the drag's frames, so the outline is read once they settle.
          await dm.waitForTimeout(400);
          await shots.take(dm, `snapfix2-ogre-outline-squeezed-${what}-drag`);
          const during = await waitFor(`the outline while the ${what} drag is parked`, () => outlineOf(dm, ogre));
          await assertOutlineOn(dm, during, { x: 10, y: 6 }, 1, `mid ${what} drag into the squeeze`).catch((err: unknown) => misplaced.push(err));
        } finally {
          await dm.mouse.move(a.x, a.y, { steps: 16 });
          await dm.mouse.up();
        }
      } finally {
        if (alt) await dm.keyboard.up("Alt");
      }
      await waitFor("the ogre back on its box", () => (token(dmSocket, ogre)?.x === 2 && token(dmSocket, ogre)?.squeeze === undefined ? true : null));
      await closeBars(dm);
    }
    if (misplaced.length > 0) throw misplaced[0];
  });

  /*
   * The s66- step: on square maps the map's edge pinches a squeeze, from
   * change format 66. A corridor one square wide runs down the west side,
   * walled on its inner side alone at x = 1 from y = 4 to the south side,
   * and walls stop moves. Pat drags his Large bear down into it by touch on
   * the phone: it squeezes in, half a square past the side with its
   * squeezed square inside, and every page holds it squeezed there.
   */
  test("s66-2. a Large creature dragged by touch into a one-square corridor along the map's edge squeezes in", async () => {
    await closeBars(pat);
    const bear = uuidv7();
    // The west column clear for the corridor and the bear's way into it.
    await ops.send({ t: "token.move", tokenId: run.bree, x: 3, y: 0 });
    await ops.send({ t: "token.move", tokenId: run.sam, x: 3, y: 10 });
    await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { blockMovement: true } });
    // A player's copy holds walls cut from the ground they hold, under ids of its own, so Pat's is counted rather than named.
    const wallsIn = (socket: SocketWatch) => Object.values((socket.state as RoomState | null)?.buildChunks ?? {}).reduce((n, c) => n + (c?.sceneId === run.sceneId ? (c.walls?.length ?? 0) : 0), 0);
    const patWalls = wallsIn(patSocket);
    await ops.send({ t: "build.walls", sceneId: run.sceneId, put: [{ id: "s66b2w000001", a: [1, 4], b: [1, 12], f: { kind: "wall" } }] });
    await ops.send(tokenOp(bear, { kind: "npc", name: "Bear", size: "large", x: 0, y: 0, disposition: "ally", ownerIds: [run.patId] }));
    await waitFor("the bear on Pat's page", () => token(patSocket, bear));
    await waitFor("the corridor's wall in Pat's copy", () => (wallsIn(patSocket) > patWalls ? true : null));
    await waitFor("the bear drawn", () => nodeOf(pat, bear));
    // Grabbed by its middle and let go over the corridor: the drop aims its box half a square past the side, where it squeezes.
    const from = await pagePoint(pat, BOUNDS, { x: 1, y: 1 });
    const to = await pagePoint(pat, BOUNDS, { x: 0.6, y: 7.8 });
    await touchSwipe(patCdp, from, to, { steps: 16, everyMs: 20 });
    const landed = await waitFor("the bear squeezed in the corridor", () => (token(dmSocket, bear)?.squeeze === true ? token(dmSocket, bear) : null));
    assert.deepEqual([landed.x, landed.y], [-0.5, 6.5], "half a square past the west side, its squeezed square at 0, 7");
    for (const [who, socket] of [
      ["Pat", patSocket],
      ["Sam", samSocket],
    ] as const) {
      await waitFor(`${who}'s copy holds it squeezed`, () => (token(socket, bear)?.squeeze === true && token(socket, bear)?.x === -0.5 ? true : null));
    }
    await shots.take(pat, "s66-bear-squeezed-along-the-west-side");
    await closeBars(pat);
  });

  test("so-13. no page logged an error", () => {
    for (const c of Object.values(consoles)) assert.deepEqual(c.errors, [], `${c.label}'s page`);
  });
});
