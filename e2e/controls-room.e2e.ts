import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "#shared/ids.ts";
import type { RoomState } from "#shared/model.ts";
import { theme } from "../client/lib/theme.ts";
import { ConsoleWatch, openPage, openSideTab, OpSocket, Shots, SocketWatch, startServer, waitFor, type Server } from "./harness.ts";
import { foldLine, openGroup } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";

/**
 * The room's own screens under a finger: Home, Join, the DM panel, the Menu,
 * Members, This device, Show a handout and the shortcut sheet.
 *
 * - CR1: nothing moves where a tap changes what a control says: the DM
 *   panel's two buttons and switches, the X-card over the Menu's lines and
 *   Join while it joins.
 * - CR2: what takes a whole thing away stands at the right end, its question
 *   opens under it, and the red button never lies where the finger was. A
 *   real double tap on Forget, Remove, Sign out and Delete room takes nothing.
 * - CR3: a double tap on Next joins as nobody, and one on Reset in the
 *   shortcut sheet resets one key.
 * - CR4: every control is a finger's size and stands clear of the next on
 *   the smallest phone, in both themes, and nothing is cut or runs past the
 *   side. At 130%, the largest size that phone shows, what is cut is listed,
 *   not failed.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus 40, as double-tap does,
 * since the runs never overlap. The other environment variables are the
 * smoke run's (smoke.e2e.ts).
 */

const PORT = Number(process.env.E2E_PORT ?? 3100) + 40;
const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://raccoon:raccoon@localhost:5434/raccoon";
const SHOT_DIR = process.env.E2E_SCREENSHOT_DIR ?? "test-results/e2e-screenshots";

const work = mkdtempSync(path.join(tmpdir(), "raccoon-e2e-controls-room-"));
const assetDir = path.join(work, "assets");
const shots = new Shots(SHOT_DIR === "0" ? null : SHOT_DIR);

const PHONE = { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
/** From one tap to the next, as a finger does a double tap. */
const TAPS_APART_MS = 250;
/** How close two controls may stand, but for the lines of one list. */
const APART = 4;

const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let server: Server;
let browser: Browser;
let dmContext: BrowserContext;
let dm: Page;
let ops: OpSocket;
const dmSocket = new SocketWatch("dm");
const watch = new ConsoleWatch("dm");
const others: BrowserContext[] = [];

const run = { roomId: "", shownId: "", roomName: `E2E controls room ${new Date().toISOString().slice(0, 19)}`, password: "" };
const state = (): RoomState => dmSocket.state as RoomState;
const players = () => Object.values(state().members).flatMap((m) => (m?.kind === "player" ? [m.name] : []));

type Box = { x: number; y: number; width: number; height: number };
async function boxOf(control: Locator, what: string): Promise<Box> {
  const box = await control.boundingBox();
  assert.ok(box, `${what} is on screen`);
  return box;
}
const same = (what: string, a: Box, b: Box) => {
  for (const side of ["x", "y", "width", "height"] as const) assert.ok(Math.abs(a[side] - b[side]) < 0.5, `${what}: its ${side} went from ${a[side]} to ${b[side]}`);
};
const middle = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
const holds = (b: Box, p: { x: number; y: number }) => p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;

/** Whether two controls share no spot of the screen. */
const apart = (a: Box, b: Box) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;

/** The middle of what two controls that are not apart share. */
const shared = (a: Box, b: Box) => ({ x: (Math.max(a.x, b.x) + Math.min(a.x + a.width, b.x + b.width)) / 2, y: (Math.max(a.y, b.y) + Math.min(a.y + a.height, b.y + b.height)) / 2 });

/** Taps the middle of a control, or `spot` on it, and that place on the screen again a moment later, whatever stands there then. Gives the place, and the control's box as it was tapped. */
async function tapTwice(page: Page, control: Locator, spot?: { x: number; y: number }): Promise<{ x: number; y: number; was: Box }> {
  await control.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const was = await boxOf(control, "the control");
  const at = spot ?? middle(was);
  const first = Date.now();
  await page.touchscreen.tap(at.x, at.y);
  await page.waitForTimeout(Math.max(0, TAPS_APART_MS - (Date.now() - first)));
  await page.touchscreen.tap(at.x, at.y);
  // Long enough for a wrong second press to reach the server and come back.
  await page.waitForTimeout(800);
  return { ...at, was };
}

/** Scrolls a sheet until a control stands at a height of the screen again, as it did before a question scrolled the sheet. */
async function backTo(control: Locator, y: number): Promise<void> {
  await control.evaluate((el, top) => {
    type El = { parentElement: El | null; scrollTop: number; scrollHeight: number; clientHeight: number; offsetHeight: number; getBoundingClientRect(): { top: number; height: number } };
    let box = (el as unknown as El).parentElement;
    while (box && box.scrollHeight <= box.clientHeight + 1) box = box.parentElement;
    if (box) box.scrollTop += (((el as unknown as El).getBoundingClientRect().top - top) * box.offsetHeight) / box.getBoundingClientRect().height;
  }, y);
}

async function atSize(scale: number, scheme: "dark" | "light" = "dark"): Promise<void> {
  await dm.evaluate(([s, t]) => (localStorage.setItem("rvtt.uiScale", s!), localStorage.setItem("rvtt.theme", t!)), [String(scale), scheme]);
}

/** A panel's sheet on the DM's phone, opened afresh. */
async function openSheet(title: "DM" | "Menu"): Promise<Locator> {
  await openPage(dm, `${server.origin}/r/${run.roomId}`);
  await dm.getByRole("status", { name: "Connected" }).first().waitFor();
  await dm.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).tap();
  await dm.getByRole("region", { name: "Panels" }).getByRole("button", { name: new RegExp(`^${title}`) }).tap();
  const sheet = dm.locator(`dialog[data-rvtt-sheet][aria-label="${title}"]`);
  await sheet.getByRole("button", { name: title === "Menu" ? /^Members/ : /^Show a handout/ }).waitFor();
  return sheet;
}

/** Members with each of its access tools open. */
async function openMembers(): Promise<Locator> {
  const sheet = await openSheet("Menu");
  await sheet.getByRole("button", { name: /^Members/ }).tap();
  for (const fold of ["Player link", "Player password", "DM devices", "DM link", "Delete this room"]) await openGroup(sheet, fold);
  await sheet.getByRole("list", { name: "DM devices" }).waitFor();
  return sheet;
}

/** Whether the question `deed` answers shows from its first line. At 130% a long one fills the sheet, and its buttons are a scroll away. */
async function startsInView(deed: Locator): Promise<boolean> {
  return deed.evaluate((el) => {
    type El = { firstElementChild: El; contains(e: unknown): boolean; getBoundingClientRect(): { left: number; top: number } };
    const words = (el as unknown as { closest(s: string): El }).closest('[role="group"]').firstElementChild;
    const r = words.getBoundingClientRect();
    return words.contains((el as unknown as { ownerDocument: { elementFromPoint(x: number, y: number): unknown } }).ownerDocument.elementFromPoint(r.left + 6, r.top + 6));
  });
}

/** Whether a control shows whole, with nothing over its corners. */
async function inView(control: Locator): Promise<boolean> {
  return control.evaluate((node) => {
    type El = { contains(e: unknown): boolean; getBoundingClientRect(): { left: number; right: number; top: number; bottom: number }; ownerDocument: { elementFromPoint(x: number, y: number): unknown } };
    const el = node as unknown as El;
    const r = el.getBoundingClientRect();
    return [r.top + 4, r.bottom - 4].every((y) => el.contains(el.ownerDocument.elementFromPoint((r.left + r.right) / 2, y)));
  });
}

async function join(name: string): Promise<BrowserContext> {
  const context = await browser.newContext(PHONE);
  others.push(context);
  await joinAs(context, name);
  return context;
}

async function joinAs(context: BrowserContext, name: string): Promise<void> {
  const headers = { Origin: server.origin, "content-type": "application/json" };
  const joined = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join`, { headers, data: { password: run.password } });
  assert.ok(joined.ok(), `joining answered ${joined.status()}`);
  const { ticket } = (await joined.json()) as { ticket: string };
  const done = await context.request.post(`${server.origin}/api/rooms/${run.roomId}/join/complete`, { headers, data: { ticket, name, color: "#30a46c" } });
  assert.ok(done.ok(), `completing the join answered ${done.status()}`);
}

type Targets = { small: string[]; close: string[]; cut: string[]; seen: number };

/** Every control under `root`: those smaller than a finger's target, pairs that stand closer than `APART`, and words or controls that are cut or run past the side. All in layout px. */
async function targets(root: Locator): Promise<Targets> {
  return root.evaluate(
    (rootEl, { min, apart }) => {
      type Rect = { left: number; right: number; top: number; bottom: number; width: number; height: number };
      type El = {
        tagName: string;
        textContent: string | null;
        clientWidth: number;
        scrollWidth: number;
        parentElement: El | null;
        getAttribute(n: string): string | null;
        currentCSSZoom?: number;
        closest(s: string): El | null;
        contains(e: El): boolean;
        querySelectorAll(s: string): ArrayLike<El>;
        getBoundingClientRect(): Rect;
      };
      const page = globalThis as unknown as { getComputedStyle(e: El): { visibility: string; display: string; overflowX: string; overflowY: string; textOverflow: string } };
      const top = rootEl as unknown as El;
      const name = (el: El) => `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 60)}"`;
      const shown = (el: El) => {
        const r = el.getBoundingClientRect();
        // A button only a screen reader finds is a pixel wide.
        return r.width > 3 && r.height > 3 && page.getComputedStyle(el).visibility !== "hidden" && el.closest('[aria-hidden="true"], [hidden]') === null;
      };
      // What a finger lands on: a box or a radio counts as large as the label around it.
      const raw = Array.from(top.querySelectorAll('button, a[href], input, select, textarea, [role="switch"], [role="slider"]')).filter(shown);
      const controls = [...new Set(raw.map((el) => (el.tagName === "INPUT" ? (el.closest("label") ?? el) : el)))].filter((el) => shown(el) && !el.closest("p"));
      const scroller = (el: El): El | null => {
        for (let box = el.parentElement; box; box = box.parentElement) if (/auto|scroll/.test(page.getComputedStyle(box).overflowY)) return box;
        return null;
      };
      const line = (el: El) => el.getAttribute("data-kind") === "goLine";
      const small: string[] = [];
      const close: string[] = [];
      for (const el of controls) {
        const r = el.getBoundingClientRect();
        const zoom = el.currentCSSZoom ?? 1;
        const [w, h] = [r.width / zoom, r.height / zoom];
        if (w < min - 0.5 || h < min - 0.5) small.push(`${name(el)} ${w.toFixed(1)} x ${h.toFixed(1)}`);
      }
      for (const [i, a] of controls.entries())
        for (const b of controls.slice(i + 1)) {
          if (a.contains(b) || b.contains(a)) continue;
          // The lines of one list stand on each other, each as high as its target.
          if (line(a) && line(b)) continue;
          // The parts of one joined frame are one control, a slider and its number stand together by design, and what scrolls may lie under a head or a foot that stays.
          const frame = a.closest('[role="radiogroup"]');
          if ((frame !== null && frame === b.closest('[role="radiogroup"]')) || scroller(a) !== scroller(b)) continue;
          if (a.getAttribute("type") === "range" && b.tagName === "INPUT") continue;
          const [ra, rb] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
          const dx = Math.max(ra.left - rb.right, rb.left - ra.right);
          const dy = Math.max(ra.top - rb.bottom, rb.top - ra.bottom);
          const gap = Math.max(dx, dy) / (a.currentCSSZoom ?? 1);
          if (gap < apart - 0.3) close.push(`${name(a)} and ${name(b)} ${gap.toFixed(1)}`);
        }
      const side = top.getBoundingClientRect();
      const cut = Array.from(top.querySelectorAll("*"))
        .filter((el) => shown(el) && el.tagName !== "OPTION")
        .flatMap((el) => {
          const r = el.getBoundingClientRect();
          if (r.right > side.right + 1 || r.left < side.left - 1) return el.closest("svg") ? [] : [`${name(el)} runs past the side`];
          const style = page.getComputedStyle(el);
          return el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && style.overflowX !== "visible" && (style.textOverflow === "ellipsis" || style.overflowX === "hidden") && !["INPUT", "SELECT"].includes(el.tagName) ? [`${name(el)} is cut: ${el.scrollWidth} in ${el.clientWidth}`] : [];
        });
      return { small, close, cut: [...new Set(cut)], seen: controls.length };
    },
    { min: theme.touch, apart: APART },
  );
}

describe("the room's screens in the new controls", { timeout: 900_000 }, () => {
  before(async () => {
    server = await startServer({ port: PORT, assetDir, databaseUrl: DATABASE_URL });
    browser = await chromium.launch({ channel: "chrome", headless: process.env.E2E_HEADED !== "1" });
    dmContext = await browser.newContext(PHONE);
    dm = await dmContext.newPage();
    watch.attach(dm);
    await dmSocket.attach(dmContext, dm);
  });

  after(async () => {
    if (process.env.E2E_DEBUG === "1") {
      console.error("[dm] errors", watch.errors, "warnings", watch.warnings);
      console.error(server?.output().split("\n").slice(-40).join("\n"));
    }
    ops?.close();
    for (const c of others) await c.close();
    if (run.roomId && dmContext) {
      const res = await dmContext.request.delete(`${server.origin}/api/rooms/${run.roomId}`, { headers: { Origin: server.origin }, data: { name: run.roomName } }).catch(() => null);
      if (!res?.ok()) console.error(`Deleting room ${run.roomId} answered ${res?.status()}`);
    }
    await browser?.close();
    await server?.stop();
    rmSync(work, { recursive: true, force: true });
  });

  test("cr-0. a DM on a 320 x 568 phone, two players, a handout showing and one shown before", async () => {
    await dm.goto(`${server.origin}/`);
    await dm.getByLabel("Room name").fill(run.roomName);
    await dm.getByLabel("Your name").fill("Dana the DM");
    run.password = await dm.getByLabel("Player password").inputValue();
    await dm.getByRole("button", { name: "Create room" }).tap();
    await dm.getByRole("heading", { name: "Save your DM link" }).waitFor();
    const match = /\/r\/([0-9A-Z]{4}-[0-9A-Z]{4})#dm=/.exec((await dm.locator("code").first().textContent()) ?? "");
    assert.ok(match, "the DM link names the room");
    run.shownId = match[1]!;
    run.roomId = run.shownId.replace("-", "");
    await dm.getByLabel("I saved my DM link").check();
    await dm.getByRole("button", { name: "Continue to the room" }).tap();
    await waitFor("the DM's snapshot", () => dmSocket.state);
    const cookie = (await dmContext.cookies(server.origin)).map((c) => `${c.name}=${c.value}`).join("; ");
    ops = await OpSocket.open({ origin: server.origin, roomId: run.roomId, cookie });
    await join("Ana");
    await join("Pat");
    await waitFor("both players in the room", () => (players().length === 2 ? true : null));
    const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, { headers: { Origin: server.origin, "content-type": "image/png" }, data: Buffer.from(PIXEL, "base64") });
    assert.ok(res.ok(), `the upload answered ${res.status()}`);
    const { id } = (await res.json()) as { id: string };
    await ops.send({ t: "handout.show", handout: { id: uuidv7(), assetId: id, title: "The map to the mill", to: "all" } });
    const recent = [{ kind: "image", assetId: id, title: "Letter from the abbot", to: "all", at: Date.now() - 1000 }];
    await dm.evaluate(([key, value]) => localStorage.setItem(key!, value!), [`rvtt.handoutsRecent.${run.roomId}`, JSON.stringify(recent)]);
  });

  for (const scale of [1, 1.3])
    test(`cr-1. at ${scale * 100}%, turning something on moves nothing in the DM panel, and the X-card opens over the Menu's lines`, async () => {
      await atSize(scale);
      const panel = await openSheet("DM");
      const bring = panel.getByRole("button", { name: "Bring everyone here", exact: true });
      const follow = panel.getByRole("switch", { name: "Follow me" });
      const black = panel.getByRole("switch", { name: "Black out players' screens" });
      const preview = foldLine(panel, "Preview");
      // From the panel's first button, since a tap may scroll the sheet to what it presses.
      const first = panel.getByRole("button", { name: "Show a handout…", exact: true });
      const boxes = async () => {
        const top = (await boxOf(first, "Show a handout")).y;
        const all = await Promise.all([boxOf(bring, "Bring everyone here"), boxOf(follow, "Follow me"), boxOf(black, "Black out"), boxOf(preview, "Preview")]);
        return all.map((b) => ({ ...b, y: b.y - top }));
      };
      await bring.scrollIntoViewIfNeeded();
      const rest = await boxes();
      const unmoved = async (what: string) => (await boxes()).forEach((b, i) => same(`${what}, control ${i + 1}`, rest[i]!, b));
      await bring.tap();
      await panel.getByText(/^Done\. Everyone.s map shows/).first().waitFor();
      await unmoved("after Bring everyone here");
      await black.tap();
      await waitFor("the screens black", () => (state().meta.view.blackout ? true : null));
      await unmoved("with the screens black");
      await black.tap();
      await follow.tap();
      await waitFor("Follow me on", () => (state().meta.view.follow ? true : null));
      await unmoved("with Follow me on");
      await follow.tap();
      await waitFor("Follow me off", () => (state().meta.view.follow ? null : true));

      const menu = await openSheet("Menu");
      const card = menu.getByRole("button", { name: /^X-card/ });
      const lines = menu.getByRole("button", { name: /^(Members|This device|Room settings)/ });
      const tops = async (from = 0) => Promise.all((await lines.all()).map(async (l) => Math.round((await boxOf(l, "a line")).y - from)));
      // Once the sheet has come up and stands still.
      await card.tap({ trial: true });
      const before = await tops();
      const underCard = await tops((await boxOf(card, "the X-card")).y);
      assert.ok(before.length >= 3, `only ${before.length} lines found`);
      const finger = middle(await boxOf(card, "the X-card"));
      await card.tap();
      const send = menu.getByRole("button", { name: "Send the X-card" });
      await send.waitFor();
      assert.deepEqual(await tops(), before, "a line moved as the X-card opened");
      assert.ok(!holds(await boxOf(send, "the X"), finger), "the X lies where the finger was");
      await shots.take(dm, `controls-room-xcard-${scale * 100}`);
      await menu.getByRole("button", { name: "Cancel", exact: true }).tap();
      await send.waitFor({ state: "detached" });
      // Counted from the card, since the tap on Cancel first scrolls it into view where the sheet's foot cuts it.
      assert.deepEqual(await tops((await boxOf(card, "the X-card")).y), underCard, "a line moved as the X-card closed");

      // Copied is shorter than the words before it, and both begin where the lines do.
      const signX = async (name: string | RegExp) => (await boxOf(menu.getByRole("button", { name }).locator("svg").first(), `the sign of ${name}`)).x;
      await menu.getByRole("button", { name: "Copy player link", exact: true }).tap();
      await menu.getByRole("button", { name: "Copied", exact: true }).waitFor();
      const [copied, line] = [await signX("Copied"), await signX(/^This device/)];
      assert.ok(Math.abs(copied - line) <= 2 * scale, `Copied begins at ${copied} px, This device at ${line} px`);
    });

  test("cr-2. a double tap on Remove, Sign out or Delete room takes nothing, also where the red button comes up under the finger, and it lies away from the finger where the window has room for that", async () => {
    await atSize(1.3);
    const sheet = await openMembers();
    const end = async () => {
      const b = await boxOf(lastPart(sheet), "the part");
      return b.x + b.width;
    };
    await sheet.getByRole("button", { name: /^Manage Ana/ }).tap();
    const actions = sheet.getByRole("group", { name: "Manage Ana" });
    const remove = actions.getByRole("button", { name: "Remove…", exact: true });
    const deed = actions.getByRole("button", { name: "Remove", exact: true });
    const keep = actions.getByRole("button", { name: "Cancel", exact: true });
    const pressed = await tapTwice(dm, remove);
    await deed.waitFor();
    assert.ok(players().includes("Ana"), "a double tap removed Ana");
    assert.ok(await startsInView(deed), "the question before Remove opened out of view");
    await shots.take(dm, "controls-room-remove-member");
    const deedCame = await boxOf(deed, "Remove");
    // This question is taller than the sheet at this size, as Delete room's below may be.
    if (!apart(deedCame, pressed.was)) {
      await keep.tap();
      await deed.waitFor({ state: "detached" });
      await backTo(remove, pressed.was.y);
      const at = await tapTwice(dm, remove, shared(deedCame, pressed.was));
      assert.ok(players().includes("Ana"), "a double tap removed Ana with the red button under the finger");
      const under = await boxOf(deed, "Remove");
      assert.ok(holds(under, at), `the red button came up at ${JSON.stringify(under)}, clear of the tap at ${JSON.stringify(at)}, so the second tap tried nothing`);
    }
    await keep.tap();
    await deed.waitFor({ state: "detached" });

    const devices = sheet.getByRole("list", { name: "DM devices" }).getByRole("listitem");
    const signOut = devices.first().getByRole("button", { name: /^Sign out/ }).first();
    await tapTwice(dm, signOut);
    assert.equal((await dmContext.request.get(`${server.origin}/api/rooms/${run.roomId}/me`)).status(), 200, "a double tap signed this device out");
    await devices.first().getByRole("button", { name: "Cancel", exact: true }).tap();

    const roomStands = async (where: string) => {
      assert.equal((await dmContext.request.get(`${server.origin}/api/rooms/${run.roomId}/me`)).status(), 200, `a double tap deleted the room ${where}`);
    };
    const name = sheet.getByLabel(/^Type the room name/);
    const opener = sheet.getByRole("button", { name: "Delete room…", exact: true });
    const red = sheet.getByRole("button", { name: "Delete room", exact: true });
    await name.fill(run.roomName);
    await opener.scrollIntoViewIfNeeded();
    const box = await boxOf(opener, "Delete room");
    assert.ok(Math.abs(box.x + box.width - (await end())) < 2, `Delete room ends at ${box.x + box.width}, its page at ${await end()}`);
    // Where the sheet is too short for the question and for its red button clear of the finger, the question starts in view and the red button may come up under the finger (client/components/questionUnder.ts). A second tap at once on the place both share then takes nothing.
    const cancel = sheet.getByRole("button", { name: "Cancel", exact: true });
    const { was } = await tapTwice(dm, opener);
    await roomStands("in a short window");
    await red.waitFor();
    assert.ok(await startsInView(red), "Delete room's question opened with its first line out of view");
    assert.ok(await inView(red), "Delete room's red button opened out of view");
    await shots.take(dm, "controls-room-delete-room");
    const came = await boxOf(red, "Delete room");
    if (!apart(came, was)) {
      await cancel.tap();
      await red.waitFor({ state: "detached" });
      const at = await tapTwice(dm, opener, shared(came, was));
      await roomStands("with its red button under the finger");
      const under = await boxOf(red, "Delete room");
      assert.ok(holds(under, at), `the red button came up at ${JSON.stringify(under)}, clear of the tap at ${JSON.stringify(at)}, so the second tap tried nothing`);
    }
    await cancel.tap();
    await name.fill("");

    // With room for both it lies away from the finger.
    await dm.setViewportSize({ width: 390, height: 844 });
    await atSize(1);
    try {
      await openMembers();
      await sheet.getByRole("button", { name: /^Manage Ana/ }).tap();
      const from = await tapTwice(dm, remove);
      await deed.waitFor();
      assert.ok(players().includes("Ana"), "a double tap removed Ana in a tall window");
      assert.ok(apart(await boxOf(deed, "Remove"), from.was), "Remove lies where Remove… was tapped");
      await keep.tap();
      await name.fill(run.roomName);
      const finger = await tapTwice(dm, opener);
      await roomStands("in a tall window");
      await red.waitFor();
      assert.ok(apart(await boxOf(red, "Delete room"), finger.was), "the red button lies where the opener was tapped");
      assert.ok(await startsInView(red), "the question before Delete room opened out of view");
      await shots.take(dm, "controls-room-delete-room-tall");
      await cancel.tap();
      await name.fill("");
    } finally {
      await dm.setViewportSize(PHONE.viewport);
    }
  });

  test("cr-2b. on Home a double tap on Forget only asks, naming the room", async () => {
    await atSize(1.3);
    await dm.goto(`${server.origin}/`);
    const forget = dm.getByRole("button", { name: `Forget ${run.roomName}…`, exact: true });
    await forget.waitFor();
    const finger = await tapTwice(dm, forget);
    const question = dm.getByRole("dialog", { name: `Forget ${run.roomName}?`, exact: true });
    await question.waitFor();
    assert.ok(!holds(await boxOf(question.getByRole("button", { name: "Forget room", exact: true }), "Forget room"), finger), "Forget room lies where the finger was");
    await shots.take(dm, "controls-room-forget");
    await question.getByRole("button", { name: "Cancel", exact: true }).tap();
    await question.waitFor({ state: "detached" });
    assert.equal(await forget.count(), 1, "the room is still listed");
  });

  test("cr-3. a double tap on Next joins as nobody, and the row that is pressed keeps its size as it joins", async () => {
    const context = await browser.newContext(PHONE);
    others.push(context);
    const page = await context.newPage();
    await page.goto(`${server.origin}/r/${run.shownId}`);
    await page.evaluate(() => localStorage.setItem("rvtt.uiScale", "1.3"));
    await page.reload();
    await page.getByLabel("Player password").fill(run.password);
    let asked = 0;
    let let_in: (() => void) | null = null;
    await page.route("**/join/complete", async (route) => {
      asked++;
      await new Promise<void>((done) => (let_in = done));
      await route.continue();
    });
    await tapTwice(page, page.getByRole("button", { name: "Next", exact: true }));
    const ana = page.getByRole("button", { name: /^Continue as Ana/ });
    await ana.waitFor();
    assert.equal(asked, 0, "the second tap joined as somebody");
    await shots.take(page, "controls-room-pick");
    const rest = await boxOf(ana, "Ana's row");
    const below = page.getByRole("button", { name: /^Continue as Pat/ });
    const next = await boxOf(below, "Pat's row");
    await ana.tap();
    await waitFor("Ana's row busy", async () => ((await ana.getAttribute("aria-busy")) === "true" ? true : null));
    same("Ana's row as it joins", rest, await boxOf(ana, "Ana's row"));
    same("Pat's row under it", next, await boxOf(below, "Pat's row"));
    assert.equal(asked, 1);
    (let_in as (() => void) | null)?.();
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
    assert.deepEqual(players().sort(), ["Ana", "Pat"], "nobody new came in");
  });

  test("cr-3b. two quick clicks on Reset in the shortcut sheet reset one key", async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, storageState: await dmContext.storageState() });
    others.push(context);
    const page = await context.newPage();
    await page.goto(`${server.origin}/r/${run.roomId}`);
    await page.evaluate(() => (localStorage.setItem("rvtt.uiScale", "1"), localStorage.setItem("rvtt.keys", JSON.stringify({ v: 1, keys: { "tool:fog": "j", "tool:draw": "k", "tool:ruler": "y" } }))));
    await page.reload();
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
    await page.keyboard.press("?");
    const sheet = page.getByRole("dialog", { name: "Shortcuts" });
    const resets = sheet.getByRole("button", { name: /^Reset the key for / });
    await resets.nth(2).waitFor();
    await pressSettled();
    await resets.first().scrollIntoViewIfNeeded();
    const at = middle(await boxOf(resets.first(), "Reset"));
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(TAPS_APART_MS);
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(500);
    const left = await page.evaluate(() => Object.keys((JSON.parse(localStorage.getItem("rvtt.keys") ?? "{}") as { keys?: object }).keys ?? {}));
    assert.equal(left.length, 2, `still changed: ${left.join(", ")}`);
  });

  test("cr-4. on a 320 px phone every control is a finger's size and apart from the next, and nothing is cut, in both themes", async () => {
    // A member's own name ends in dots where its row has no room for it.
    const byDesign = (line: string) => /^span "Dana the DM/.test(line);
    const wrong: string[] = [];
    const listed: string[] = [];
    const measure = async (what: string, root: Locator, scale: number) => {
      const found = await targets(root);
      assert.ok(found.seen >= 3, `${what}: only ${found.seen} controls found`);
      for (const kind of ["small", "close", "cut"] as const) for (const line of found[kind].filter((l) => !byDesign(l))) (scale === 1 ? wrong : listed).push(`${what} at ${scale * 100}%, ${kind}: ${line}`);
    };
    for (const [scale, scheme] of [[1, "dark"], [1, "light"], [1.3, "dark"], [1.3, "light"]] as const) {
      const at = `${scheme}-${scale * 100}`;
      await dm.goto(`${server.origin}/`);
      await atSize(scale, scheme);
      await dm.reload();
      await dm.getByRole("heading", { name: "Your rooms" }).waitFor();
      await measure("Home", dm.locator("main"), scale);
      await shots.take(dm, `controls-room-home-${at}`);
      const panel = await openSheet("DM");
      for (const fold of ["Preview", "Player link", "Table display"]) await openGroup(panel, fold);
      await measure("the DM panel", panel, scale);
      await shots.take(dm, `controls-room-dm-${at}`);
      await panel.getByRole("button", { name: "Show a handout…", exact: true }).tap();
      const handout = dm.getByRole("dialog", { name: "Show a handout", exact: true });
      await handout.waitFor();
      await handout.getByText("Loading the library…").waitFor({ state: "detached" });
      await measure("Show a handout", handout, scale);
      await shots.take(dm, `controls-room-show-${at}`);
      const menu = await openSheet("Menu");
      await measure("the Menu", menu, scale);
      await shots.take(dm, `controls-room-menu-${at}`);
      await menu.getByRole("button", { name: /^This device/ }).tap();
      for (const fold of ["Interface size", "Theme", "Map", "Sounds", "Rolls", "Sheet handle"]) await openGroup(menu, fold);
      await measure("This device", menu, scale);
      await shots.take(dm, `controls-room-device-${at}`);
      const members = await openMembers();
      await members.getByRole("button", { name: /^Manage Ana/ }).tap();
      await measure("Members", members, scale);
      await shots.take(dm, `controls-room-members-${at}`);
    }
    if (listed.length > 0) console.log(`at 130%:\n${listed.join("\n")}`);
    assert.deepEqual(wrong, []);
  });

  test("cr-6. a DM's page without a connection, whose device joined as a player meanwhile, loads anew and shows and sends nothing the DM wrote", async () => {
    const headers = { Origin: server.origin, "content-type": "application/json" };
    const dmPath = `${server.origin}/api/rooms/${run.roomId}/dm`;
    const { token } = (await (await dmContext.request.post(`${dmPath}/invite`, { headers, data: {} })).json()) as { token: string };
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    others.push(context);
    assert.ok((await context.request.post(`${dmPath}/redeem`, { headers, data: { token, name: "Cora" } })).ok(), "Cora is a DM");
    const page = await context.newPage();
    // One page of the browser loses the room, and the others keep it.
    await page.addInitScript(() => {
      const g = globalThis as unknown as { WebSocket: new (url: string, protocols?: string[]) => { close(): void }; cut?: boolean; open: { close(): void }[] };
      const Real = g.WebSocket;
      g.open = [];
      g.WebSocket = new Proxy(Real, {
        construct: (_target, [url, protocols]: [string, string[] | undefined]) => {
          const socket = new Real(g.cut ? "ws://127.0.0.1:9" : url, protocols);
          g.open.push(socket);
          return socket;
        },
      });
    });
    await openPage(page, `${server.origin}/r/${run.roomId}`);
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
    await page.evaluate(() => {
      const g = globalThis as unknown as { cut: boolean; open: { close(): void }[]; coras: boolean };
      g.coras = g.cut = true;
      for (const socket of g.open) socket.close();
    });
    await page.getByRole("status", { name: /^Reconnecting/ }).first().waitFor();
    await openSideTab(page, "Chat");
    const words = "the duke is in the cellar";
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill(words);
    await box.press("Enter");
    await page.getByText(words).first().waitFor();

    const { devices } = (await (await dmContext.request.get(`${dmPath}/devices`)).json()) as { devices: { sessionId: string; memberId: string }[] };
    const cora = devices.find((d) => state().members[d.memberId]?.name === "Cora");
    assert.ok(cora, `Cora's device among ${JSON.stringify(devices)}`);
    const signedOut = await dmContext.request.delete(`${dmPath}/devices/${encodeURIComponent(cora.sessionId)}`, { headers: { Origin: server.origin } });
    assert.ok(signedOut.ok(), `signing Cora's device out answered ${signedOut.status()}`);
    await joinAs(context, "Cole");
    await page.evaluate(() => {
      (globalThis as unknown as { cut: boolean }).cut = false;
    });
    await waitFor("the page loaded anew", () => page.evaluate(() => ((globalThis as unknown as { coras?: boolean }).coras ? null : true)).catch(() => null), 60_000);
    await page.getByRole("status", { name: "Connected" }).first().waitFor();
    await openSideTab(page, "Chat");
    await page.getByRole("textbox", { name: "Message" }).waitFor();
    await pressSettled();
    assert.equal(await page.getByText(words).count(), 0, "Cole's page shows what Cora wrote");
    assert.ok(!JSON.stringify(state().log ?? "").includes(words), "the room got what Cora wrote");
    assert.equal(await page.getByRole("tab", { name: /^DM/ }).count(), 0, "Cole has no DM panel");
  });

  test("cr-5. the DM's page logged no error", () => {
    assert.deepEqual(watch.errors, []);
  });
});

/** The line of the part Members ends with, whose right edge is where its rows end. */
function lastPart(sheet: Locator): Locator {
  return sheet.locator('[data-search="menu.members.delete"]');
}
