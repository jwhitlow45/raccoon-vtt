import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { build } from "vite";
import { type Locator, type Page } from "playwright-core";
import { ddbSheetUrl } from "#core/rules/dnd5e/ddbLink.ts";
import { binaryStl, figure, zUp } from "../client/features/models/fixtures.testutil.ts";
import { uuidv7 } from "../shared/ids.ts";
import { readDdbCharacter } from "../shared/ddb/read.ts";
import { barControl, expandBar, hpApply, openSideTab, pickOption, pickTool, ROOT, sideTabName, tapCell, waitFor, wholeInReach, TURN_BOX, trackerFold } from "./harness.ts";
import { tabRowOffered } from "../client/features/device/fit.ts";
import { alignmentLines, LIMIT_PX, measureAlignment, toastsUnderCards } from "./helpers/alignment.ts";
import { foldLine, foldPart, openGroup } from "./helpers/groups.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { dismissToasts } from "./helpers/toasts.ts";
import { openTracker } from "./helpers/tracker.ts";
import { alignmentFile, iconFightTest, noErrorsTest, roomTest, type Pair, FU30_AT, IC2_DESK, dmContext, server, Sweep, atName, dmBudgetFor, dmPageFor, openAt, dmSocket, shots, closeSheets, ops, turnTo, shows, srdActor, actor, run, pat, escapeAll, canvasAt, selectToken, consoles, openMenu, visible, openPanel, thornsPage, ic2TokenPanel, dm, type Size, SIZES, COMBAT_SMALL, settleTraps, resetThorn, spring, patCrosses, toasts, openDice, patOps, browser, SCALES, alertCard, dmName, clearAt, openDmPanel, dialogBox, menuHome, leaveKnown, showsWithin, freshDm, restartFight, afterFlare, dmOnScene, playersHome, qolKnownOut, QOL_KNOWN, withinSnapshotBudget, soundSection, setDmParts } from "./alignmentRoom.ts";

/** The summary's sizes: FU30_AT's, and live play 21's others, where its lines left a unit alone, touch ones first. */
const SUMMARY_AT: Pair[] = [
  ...FU30_AT.filter((at) => at.size.touch),
  ...[1, 1.3].map((scale) => ({ size: { name: "430x932", width: 430, height: 932, touch: true }, scale })),
  ...[1, 1.3].map((scale) => ({ size: { name: "1180x820", width: 1180, height: 820, touch: true }, scale })),
  ...FU30_AT.filter((at) => !at.size.touch),
  { size: IC2_DESK, scale: 1 },
];

/** fu30-a to fu30-d, in the icon pass's fight, and the app icon's places, appicon-a. */
export function fu30Tests(): void {
  test("fu40-c-admin. the current HomeHeader accepts a full action row and reports a deliberately orphaned Admin action", async () => {
    const page = await dmContext.newPage();
    try {
      await page.route("**/api/admin/storage", (route) => route.fulfill({ json: {
        volume: null, databaseBytes: 0, images: { count: 0, bytes: 0 },
        cleanup: { waiting: { count: 0, bytes: 0 }, trash: { files: 0, bytes: 0 } },
        backup: { last: null, lastGood: null, warning: null },
      } }));
      await page.route("**/api/admin/rooms", (route) => route.fulfill({ json: { rooms: [] } }));
      for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) for (const zoom of [1, 1.3]) {
        await page.setViewportSize(size);
        await page.goto(`${server.origin}/admin`);
        // Found by its actions, not its title: the fixture below renames the title, and a locator found by the old one would match nothing, so the measurement must keep the same required root.
        const header = page.locator("header").filter({ has: page.getByRole("button", { name: "Refresh", exact: true }) });
        await header.getByRole("heading", { name: "Server admin", exact: true }).waitFor();
        await page.evaluate(async () => { await document.fonts.ready; });
        await header.evaluate((el, z) => { (el as unknown as { style: { zoom: string } }).style.zoom = String(z); }, zoom);
        const at = `fu40-c Admin ${size.width}px ${zoom * 100}%`;
        assert.deepEqual(alignmentLines(await measureAlignment(header), at), [], `${at}: current shared header`);
        // Keep the real shared layout, icon and actions. A short title leaves room for the actions beside it alone.
        const wrapped = await header.evaluate((el) => {
          type El = { textContent: string; style: { flex: string; width: string }; children: ArrayLike<El>; querySelector(s: string): El; currentCSSZoom: number; getBoundingClientRect(): { width: number; top: number; bottom: number }; ownerDocument: { createRange(): { selectNodeContents(e: El): void; getBoundingClientRect(): { width: number } }; defaultView: { getComputedStyle(e: El): { columnGap: string } } } };
          const node = el as unknown as El;
          const title = node.querySelector("h1");
          title.textContent = "Admin";
          const actions = Array.from(node.children).at(-1)!;
          actions.style.flex = "0 0 auto";
          const range = node.ownerDocument.createRange();
          range.selectNodeContents(title);
          const z = node.currentCSSZoom;
          const gap = parseFloat(node.ownerDocument.defaultView.getComputedStyle(node).columnGap);
          node.style.width = `${Math.ceil((range.getBoundingClientRect().width + actions.getBoundingClientRect().width) / z + gap + 2)}px`;
          return actions.getBoundingClientRect().top >= title.getBoundingClientRect().bottom && actions.getBoundingClientRect().width < node.getBoundingClientRect().width - 1;
        });
        assert.ok(wrapped, `${at}: the negative fixture really orphaned its action group`);
        assert.ok((await measureAlignment(header)).some((f) => f.check === "wrap-orphan"), `${at}: the orphan must be reported`);
        await header.locator(":scope > div").last().evaluate((el) => { (el as unknown as { style: { flex: string } }).style.flex = "1 0 auto"; });
        assert.deepEqual(alignmentLines(await measureAlignment(header), at), [], `${at}: intentional full-width action row`);
      }
    } finally {
      await page.close();
    }
  });

  test(`fu30-a. the round header's words and number, and its clock, never sit under Previous or Next, nor are cut, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, and with an overtime turn's clock at 390 x 844 at 130%, within ${LIMIT_PX} px (ICONS2B-OPUS-06, FU30-OPUS-1)`, async () => {
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(atName(at));
      await dmBudgetFor(1);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await openTracker(page);
      const header = page.locator(TURN_BOX).first();
      await sweep.add(page, "fu30-round", await roundLines(header, sweep.at));
      await sweep.measure(page, "fu30-round", header.locator(":scope > div").first());
      await shots.take(page, `alignment-fu30-round-${sweep.at}`);
      await closeSheets(page);
      lines.push(...sweep.lines);
    }
    // An overtime turn's clock, wider than "Round N": "Time's up +0:01" is as wide as "Time's up +1:05", since its figures are all one width (FU30-OPUS-1).
    const over = FU30_AT.find((at) => at.size.width === 390 && at.scale === 1.3)!;
    const fight = dmSocket.state!.encounter!;
    const was = fight.activeEntryId!;
    await ops.send({ t: "room.update", settings: { turnTimerSec: 2 } });
    try {
      // A new turn, so its 2 s run out at once.
      await turnTo(fight.entries.find((e) => e.id !== was)!.id);
      const sweep = new Sweep(`${atName(over)}-overtime`);
      const page = await dmPageFor(over.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, over.size, over.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await openTracker(page);
      const header = page.locator(TURN_BOX).first();
      if (!(await shows(header.getByRole("timer", { name: /^Turn time is up, \+\d:\d\d over$/ })))) await sweep.missing(page, "fu30-round-overtime", "the turn's clock never ran over");
      await sweep.add(page, "fu30-round-overtime", await roundLines(header, sweep.at));
      await sweep.measure(page, "fu30-round-overtime", header.locator(":scope > div").first());
      await shots.take(page, `alignment-fu30-round-${sweep.at}`);
      await closeSheets(page);
      lines.push(...sweep.lines);
    } finally {
      await ops.send({ t: "room.update", settings: { turnTimerSec: 300 } });
      await turnTo(was);
    }
    assert.deepEqual(lines, [], "the round header out of line");
  });

  test(`fu30-b. the token window's summary lines leave no unit alone: the saves three and three, and Speed, Passive Perception and the sheet link together, for an adult red dragon, a mage, a panther and Thorn as the DM and Pat see him, expanded on phones and in More stats where the bar is short, and beside a sideways phone's sheet with the elevation badge, within ${LIMIT_PX} px (LP21-BAR-3, D-261024-42, FU30-OPUS-3)`, async () => {
    await ops.endFight();
    const made = { dragon: uuidv7(), mage: uuidv7(), panther: uuidv7(), scout: uuidv7() };
    const creatures = [
      { id: made.dragon, name: "Summary Dragon", size: "huge", at: { x: 16, y: 8 }, tap: { x: 17, y: 9 }, actor: srdActor("adult-red-dragon"), saves: true },
      { id: made.mage, name: "Summary Mage", size: "medium", at: { x: 1, y: 9 }, tap: { x: 1, y: 9 }, actor: srdActor("mage"), saves: true },
      // Live play 21's panther: temporary HP and a long speed beside the HP, and no block to give saves.
      { id: made.panther, name: "Panther", size: "medium", at: { x: 11, y: 10 }, tap: { x: 11, y: 10 }, actor: actor({ ac: 13, hp: { cur: 40, max: 40, temp: 6 }, speeds: { walk: 50, climb: 40 }, passivePerception: 15 }), saves: false },
    ];
    // Numbers short enough to leave the sheet link room beside them, but not the elevation badge after it.
    const scout = { name: "Summary Scout", at: { x: 13, y: 10 } };
    const sheetUrl = ddbSheetUrl(DDB_THORN);
    const lines: string[] = [];
    try {
      for (const c of creatures) await ops.send({ t: "token.create", token: { id: c.id, sceneId: run.sceneId, kind: "monster", name: c.name, size: c.size, ...c.at, visibility: "all", disposition: "hostile", actor: { inline: c.actor } } });
      await ops.send({ t: "token.create", token: { id: made.scout, sceneId: run.sceneId, kind: "monster", name: scout.name, size: "medium", ...scout.at, elevation: 10, visibility: "all", disposition: "hostile", actor: { inline: actor({ ac: 9, hp: { cur: 7, max: 7, temp: 0 }, sheetUrl }) } } });
      await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { sheetUrl } } });
      await waitFor("the summary's creatures", () => ([...creatures.map((c) => c.id), made.scout].every((id) => dmSocket.state?.tokens[id]) ? true : null));
      for (const at of SUMMARY_AT) {
        const sweep = new Sweep(atName(at));
        await dmBudgetFor(1);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        // Thorn with his sheet link too, so a mouse window measures one (FU30-OPUS-8).
        for (const c of [...creatures, { name: "Thorn", tap: { x: 5, y: 5 }, saves: false }]) await summaryScreen(sweep, page, c, c.saves || at.size.touch);
        lines.push(...sweep.lines);
      }
      // Thorn's sheet link as his player sees it, after his Speed and Passive Perception.
      for (const at of SUMMARY_AT) {
        const sweep = new Sweep(atName(at));
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await summaryScreen(sweep, pat, { name: "Thorn", tap: { x: 5, y: 5 }, saves: false }, at.size.touch);
        lines.push(...sweep.lines);
      }
      // Docked beside a sideways phone's sheet, the window is too narrow for the elevation badge in its header, so the badge ends the vitals line (barDock.ts headerLayout).
      const narrow = { size: { name: "667x375", width: 667, height: 375, touch: true }, scale: 1.3 };
      const sweep = new Sweep(atName(narrow));
      const screen = "window-summary-beside-sheet";
      const page = await dmPageFor(narrow.size);
      await openAt(page, narrow.size, narrow.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await closeSheets(page);
      await escapeAll(page);
      const bar = (await canvasAt(page, scout.at)) ? await selectToken(page, scout.name, scout.at) : null;
      if (!bar) await sweep.missing(page, screen, `${scout.name}'s cell is covered, or a tap on it opened no window`);
      else {
        await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
        await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: "Outliner", exact: true }).click();
        await page.locator('section[aria-label="Outliner"]').waitFor();
        if (!(await shows(bar.locator("[data-vitals]").getByText("↑10 ft", { exact: true })))) await sweep.missing(page, screen, "the elevation badge never left the window's header for the vitals line");
        await sweep.measure(page, screen, bar.locator("[data-vitals]"));
        await shots.take(page, `alignment-fu30-${sweep.at}-${screen}`);
        await closeSheets(page);
        await escapeAll(page);
      }
      lines.push(...sweep.lines);
    } finally {
      for (const id of Object.values(made)) await ops.send({ t: "token.delete", tokenId: id }).catch(() => {});
      await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { sheetUrl: null } } }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the summary lines out of line");
  });

  test(`fu30-c. the D&D Beyond review with class resources, 14 read and 12 kept, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, its Class resources group folded and open, within ${LIMIT_PX} px (docs/design/design-v1-ddb-resources.md 6.3, DDBRES-ALIGN)`, async () => {
    // Thorn linked to D&D Beyond, whose answer Pat's page gets from here: no request leaves the machine.
    await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { sheetUrl: ddbSheetUrl(DDB_THORN) } } });
    await pat.route("**/api/rooms/*/ddb-import", (route) => route.fulfill({ status: 200, json: { fill: readDdbCharacter(ddbThorn(), () => uuidv7()) } }));
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        const review = await openThornResync(pat);
        if (!review) {
          await sweep.missing(pat, "fu30-ddb-review", "Thorn's Stat block showed no Re-sync from D&D Beyond");
          lines.push(...sweep.lines);
          continue;
        }
        await review.getByText(/^Read from D&D Beyond: /).waitFor();
        await review.getByText("D&D Beyond has 14 class resources for Thorn, more than the 12 a character holds, so 2 were not read. Class resources here that they would change stay as they are.", { exact: true }).waitFor();
        await sweep.measure(pat, "fu30-ddb-review", review);
        const group = foldLine(review, "Class resources");
        if ((await group.getAttribute("aria-expanded")) !== "true") await group.click();
        await review.getByText("Adds Knack 12: 2 uses, back on a Long Rest", { exact: true }).waitFor();
        await sweep.measure(pat, "fu30-ddb-review-resources", review);
        await shots.take(pat, `alignment-fu30-${sweep.at}-ddb-review`);
        await review.getByRole("button", { name: "Cancel", exact: true }).click();
        await review.waitFor({ state: "detached" });
        await closeSheets(pat);
        await escapeAll(pat);
        lines.push(...sweep.lines);
      }
    } finally {
      await pat.unroute("**/api/rooms/*/ddb-import");
      await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { sheetUrl: null } } });
    }
    assert.deepEqual(lines, [], "the D&D Beyond review out of line");
  });

  test("fu30-d. no page logged an error in follow-up batch 30's steps", () => {
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    assert.deepEqual(consoles.pat.errors, [], "Pat's page logged errors");
  });

  /*
   * The app icon's places (D-261025-16), measured since its look changed
   * from a disc to the iOS app icon shape: Home's header, the docs pages'
   * bar and About's header, at FU30_AT's sizes. Home and a room, About with
   * it, take the interface size, and the docs pages do not, so those are
   * measured once at each width (APPICON-OPUS-1).
   */
  test(`appicon-a. Home's header and About's at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%, and the docs pages' bar there at 100%, each icon drawn in the square box its size gives it, within ${LIMIT_PX} px (D-261025-16)`, async () => {
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(atName(at));
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await page.setViewportSize({ width: at.size.width, height: at.size.height });
      if (!page.url().startsWith(server.origin)) await page.goto(`${server.origin}/`);
      await page.evaluate((s) => localStorage.setItem("rvtt.uiScale", s), String(at.scale));
      for (const [screen, path, sized] of [
        ["appicon-home", "/", true],
        ["appicon-docs", "/docs", false],
        ["appicon-guide", "/docs/dm-guide", false],
      ] as const) {
        if (!sized && at.scale !== 1) continue;
        await page.goto(`${server.origin}${path}`);
        await iconPlace(sweep, page, screen, page.locator(':is(header, div):has(> img[src="/icon.svg"])'));
      }
      await openAt(page, at.size, at.scale);
      const menu = await openMenu(page);
      const about = menu.locator('header:has(> img[src="/icon.svg"])');
      // The Menu may open on About already, as the last size left it.
      if (!(await visible(about))) await menu.getByRole("button", { name: /^About/ }).click();
      await iconPlace(sweep, page, "appicon-about", about);
      await closeSheets(page);
      await escapeAll(page);
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "the app icon's places out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
  });
}

/**
 * One of the app icon's places (D-261025-16): its root measured, and its
 * icon drawn in the square box its width and height give it at its
 * layer's zoom, so a change to the icon's art never moves what is beside it.
 */
async function iconPlace(sweep: Sweep, page: Page, screen: string, root: Locator): Promise<void> {
  const icon = root.locator(':scope > img[src="/icon.svg"]').first();
  await icon.waitFor();
  const box = await icon.evaluate(async (el) => {
    const img = el as unknown as { decode(): Promise<void>; getAttribute(name: string): string | null; getBoundingClientRect(): { width: number; height: number }; currentCSSZoom?: number };
    // Rejects when the SVG does not draw.
    await img.decode();
    const rect = img.getBoundingClientRect();
    return { width: rect.width, height: rect.height, want: Number(img.getAttribute("width")) * (img.currentCSSZoom ?? 1) };
  });
  const off = Math.max(Math.abs(box.width - box.want), Math.abs(box.height - box.want));
  await sweep.add(page, screen, off > 0.1 ? [`${sweep.at} ${screen}: the icon's box is ${box.width} x ${box.height}, not ${box.want} square`] : []);
  await sweep.measure(page, screen, root);
  await shots.take(page, `alignment-${sweep.at}-${screen}`);
}

/**
 * The round header's "Round N" and its clock (ICONS2B-OPUS-06,
 * FU30-OPUS-1): each one's words under no button of the header, and
 * whole, so no box that clips them ends first.
 */
async function roundLines(header: Locator, at: string): Promise<string[]> {
  return header.evaluate(
    (h, at) => {
      type R = { left: number; right: number; top: number; bottom: number };
      type El = { textContent: string | null; parentElement: El | null; getAttribute(n: string): string | null; getBoundingClientRect(): R };
      const root = h as unknown as El & { ownerDocument: { createRange(): { selectNodeContents(n: El): void; getBoundingClientRect(): R }; defaultView: { getComputedStyle(e: El): { overflowX: string } } }; querySelectorAll(s: string): ArrayLike<El> };
      const doc = root.ownerDocument;
      const round = Array.from(root.querySelectorAll("span")).find((s) => /^Round \d+$/.test(s.textContent ?? ""));
      if (!round) return [`${at} fu30-round: no "Round N" in the round header`];
      const out: string[] = [];
      for (const part of [round, ...Array.from(root.querySelectorAll('[role="timer"]'))]) {
        const range = doc.createRange();
        range.selectNodeContents(part);
        const words = range.getBoundingClientRect();
        const name = `"${part.textContent}"`;
        for (const button of Array.from(root.querySelectorAll("button"))) {
          const b = button.getBoundingClientRect();
          const across = Math.min(words.right, b.right) - Math.max(words.left, b.left);
          const down = Math.min(words.bottom, b.bottom) - Math.max(words.top, b.top);
          if (across > 0.5 && down > 0.5) out.push(`${at} fu30-round: ${button.getAttribute("aria-label") ?? button.textContent} covers ${across.toFixed(1)} px of ${name}`);
        }
        for (let box: El | null = part.parentElement; box && box !== root; box = box.parentElement) {
          if (doc.defaultView.getComputedStyle(box).overflowX === "visible") continue;
          const r = box.getBoundingClientRect();
          if (words.right > r.right + 0.5 || words.left < r.left - 0.5) out.push(`${at} fu30-round: ${name} is cut, its words from ${words.left.toFixed(1)} to ${words.right.toFixed(1)} in a box from ${r.left.toFixed(1)} to ${r.right.toFixed(1)}`);
        }
      }
      return out;
    },
    at,
  );
}

/** The popover a press on `opener` opens, held to the sweep's rules, then closed. */
async function openedFrom(sweep: Sweep, page: Page, screen: string, opener: Locator, name: string | RegExp): Promise<void> {
  if (!(await shows(opener.first()))) return sweep.missing(page, screen, "what opens it never showed");
  await opener.first().click();
  const pop = page.getByRole("dialog", { name, exact: typeof name === "string" });
  await pop.waitFor();
  await sweep.measure(page, screen, pop);
  // Escape, since on a small screen the popover may lie over what opened it.
  await page.keyboard.press("Escape");
  await pop.waitFor({ state: "detached" });
}

/**
 * A token window's summary lines in fu30-b: its vitals and its saves,
 * expanded, and with More stats open where the bar is short, then what a
 * word there opens.
 */
async function summaryScreen(sweep: Sweep, page: Page, c: { name: string; tap: { x: number; y: number }; saves: boolean }, shot: boolean): Promise<void> {
  const screen = `window-summary-${c.name.toLowerCase().replace(/ /g, "-")}`;
  await closeSheets(page);
  await escapeAll(page);
  if (!(await canvasAt(page, c.tap))) return sweep.missing(page, screen, `${c.name}'s cell is covered`);
  const bar = await selectToken(page, c.name, c.tap);
  if (!bar) return sweep.missing(page, screen, `a tap on ${c.name} opened no window`);
  await expandBar(bar);
  // A short bar keeps speed, Passive Perception and the saves in More stats (docs/design/design-v1-token-panel.md 3.3).
  const more = bar.getByRole("button", { name: "More stats", exact: true });
  if ((await visible(more)) && (await more.getAttribute("aria-expanded")) !== "true") await more.click();
  if (c.saves && !(await shows(bar.locator("[data-saves]").first()))) await sweep.missing(page, screen, `${c.name}'s saves never showed`);
  await sweep.measure(page, screen, bar.locator("[data-vitals], [data-saves]"));
  await sweep.add(page, screen, await speedEndLines(bar, `${sweep.at} ${screen}`));
  if (shot) await shots.take(page, `alignment-fu30-${sweep.at}-${screen}`);
  // What a word means (components/Term.tsx).
  await openedFrom(sweep, page, `${screen}-term`, bar.getByRole("button", { name: /^PP \d/ }), /^Passive Perception \d/);
  await bar.getByRole("button", { name: "Close", exact: true }).first().click();
  await bar.waitFor({ state: "detached" });
}

/**
 * A speed of several modes in a summary line: its last mode never stands
 * alone on its line where it fits beside Passive Perception or beside the
 * mode before it (FU30-NOTED). The speed is one picture to measureAlignment,
 * so its modes are read here.
 */
async function speedEndLines(bar: Locator, at: string): Promise<string[]> {
  return bar.locator("[data-vitals]").evaluateAll(
    (lines, at) => {
      type R = { left: number; right: number; top: number; bottom: number; width: number };
      type El = { textContent: string | null; offsetWidth: number; getBoundingClientRect(): R; querySelector(s: string): El | null; querySelectorAll(s: string): ArrayLike<El> };
      const out: string[] = [];
      for (const line of lines as unknown as El[]) {
        const modes = Array.from(line.querySelectorAll('[data-unit="speed"]'));
        if (modes.length < 2) continue;
        const pp = line.querySelector('button[aria-label^="PP "]');
        const last = modes[modes.length - 1]!.getBoundingClientRect();
        const before = modes[modes.length - 2]!.getBoundingClientRect();
        const mid = (r: R) => (r.top + r.bottom) / 2;
        const box = line.getBoundingClientRect();
        // The page's pixels per layout pixel, so the gaps compare with the boxes at 130% too: 4 px between modes, 12 between units.
        const zoom = box.width / line.offsetWidth;
        const beside = [before, ...(pp ? [pp.getBoundingClientRect()] : [])].some((r) => Math.abs(mid(r) - mid(last)) < 2);
        const fits = last.width + 4 * zoom + before.width <= box.width + 0.5 || (pp !== null && last.width + 12 * zoom + pp.getBoundingClientRect().width <= box.width + 0.5);
        if (!beside && fits) out.push(`${at}: "${(modes[modes.length - 1]!.textContent ?? "").trim()}" stands alone on its line in ${box.width.toFixed(1)} px, where it fits beside the mode before it or PP`);
        // Modes that share a line stand 4 px apart, the last too, though it stands in the tail beside PP (FU31-SUMMARY-GAP).
        for (let i = 1; i < modes.length; i++) {
          const a = modes[i - 1]!.getBoundingClientRect();
          const b = modes[i]!.getBoundingClientRect();
          if (Math.abs(mid(a) - mid(b)) >= 2) continue;
          const gap = b.left - a.right;
          if (Math.abs(gap - 4 * zoom) > 1) out.push(`${at}: "${(modes[i]!.textContent ?? "").trim()}" stands ${gap.toFixed(1)} px from the mode before it, not ${(4 * zoom).toFixed(1)}`);
        }
      }
      return out;
    },
    at,
  );
}

/** Thorn's D&D Beyond number in fu30-c. */
const DDB_THORN = "12345678";

/**
 * Thorn as D&D Beyond would send him, in its JSON shape with only the
 * paths the reader reads (shared/ddb/read.ts): a Barbarian 7 with the
 * sweep's scores and 14 limited uses, two past the 12 a character holds,
 * so the review shows its cut warning and folds its Class resources group.
 */
function ddbThorn(): Record<string, unknown> {
  const proficiency = (subType: string) => ({ type: "proficiency", subType, fixedValue: null, value: null });
  const knack = (i: number) => ({
    name: `Knack ${i + 1}`,
    componentTypeId: 1088085227,
    componentId: 9000 + i,
    limitedUse: { name: null, statModifierUsesId: null, resetType: 2, numberUsed: 0, minNumberConsumed: 1, maxNumberConsumed: 1, maxUses: 2, operator: 1, useProficiencyBonus: false, proficiencyBonusOperator: 1, resetDice: null },
  });
  return {
    success: true,
    data: {
      id: Number(DDB_THORN),
      name: "Thorn",
      stats: [16, 12, 14, 10, 12, 10].map((value, i) => ({ id: i + 1, value })),
      bonusStats: [],
      overrideStats: [],
      baseHitPoints: 60,
      race: { weightSpeeds: { normal: { walk: 30 } } },
      classes: [{ level: 7, definition: { name: "Barbarian", spellCastingAbilityId: null }, classFeatures: [] }],
      modifiers: { race: [], class: [proficiency("strength-saving-throws"), proficiency("constitution-saving-throws")], background: [proficiency("athletics")], feat: [], item: [], condition: [] },
      inventory: [],
      classSpells: [],
      spells: { race: [], class: [], item: [], feat: [] },
      actions: { race: [], class: [], feat: Array.from({ length: 14 }, (_, i) => knack(i)) },
    },
  };
}

/**
 * The review Re-sync from D&D Beyond opens on Thorn's Stat block, Pat's
 * to open: from 900 px the Token tab beside a tap on him, below it the
 * Token sheet his bar's Stat block opens. Null where the Stat block shows
 * no Re-sync.
 */
async function openThornResync(page: Page): Promise<Locator | null> {
  await closeSheets(page);
  await escapeAll(page);
  const wide = (page.viewportSize()?.width ?? 0) / Number(await page.evaluate(() => localStorage.getItem("rvtt.uiScale") ?? "1")) >= 900;
  const bar = await selectToken(page, "Thorn", { x: 5, y: 5 });
  if (!bar) return null;
  if (wide) await openSideTab(page, "Token");
  else await (await barControl(bar, "Stat block")).click();
  const panel = wide ? page.getByRole("tabpanel", { name: sideTabName("Token") }) : page.getByRole("region", { name: "Token", exact: true });
  const resync = panel.getByRole("button", { name: "Re-sync from D&D Beyond…", exact: true });
  const fold = panel.getByRole("button", { name: /^Stat block/ }).first();
  if (!(await shows(resync.or(fold).first()))) return null;
  // The Stat block group as this device last left it, folded. Its fold is pressed only then, as a press on an open one would shut it.
  if (!(await visible(resync)) && (await fold.getAttribute("aria-expanded")) === "false") await fold.click();
  if (!(await shows(resync))) return null;
  await resync.scrollIntoViewIfNeeded();
  await resync.click();
  const review = page.getByRole("dialog", { name: "Re-sync review" });
  await review.waitFor();
  return review;
}

/** Where fu32-a's companion of Thorn stands, and its Fireball's middle, clear of the room's other tokens. */
const HOUND_AT = { x: 18, y: 1 };
const FIREBALL_AT = { x: 18, y: 12 };

/**
 * A fixed FieldRow's screen (components/Field.tsx, `fixed`), by its
 * label's words: the part the row sits in, measured with the rows beside
 * it, and the row's control whole inside the row on one line, since a
 * fixed control neither shrinks nor wraps to fit.
 */
async function fixedRowScreen(sweep: Sweep, page: Page, screen: string, scope: Locator, label: string): Promise<void> {
  const row = scope.locator(`xpath=.//label[normalize-space()="${label}"]/..`).first();
  await row.scrollIntoViewIfNeeded();
  await sweep.measure(page, screen, row.locator("xpath=.."));
  const off = await row.evaluate((el) => {
    type R = { left: number; right: number; top: number; bottom: number };
    type E = { getBoundingClientRect(): R; querySelector(s: string): E | null; querySelectorAll(s: string): ArrayLike<E>; nextElementSibling: E | null };
    const box = (el as unknown as E).getBoundingClientRect();
    const cell = (el as unknown as E).querySelector(":scope > label")?.nextElementSibling;
    if (!cell) return ["it has no control after its label"];
    const c = cell.getBoundingClientRect();
    const out: string[] = [];
    if (c.left < box.left - 0.5 || c.right > box.right + 0.5) out.push(`its control (${c.left.toFixed(1)} to ${c.right.toFixed(1)} px) runs out of its row (${box.left.toFixed(1)} to ${box.right.toFixed(1)} px)`);
    // One line: every part starts above where every part ends.
    const parts = Array.from(cell.querySelectorAll("button, input:not([type=radio]), .rvtt-choice")).map((p) => p.getBoundingClientRect());
    if (parts.length === 0) out.push("its control has no parts");
    else if (Math.max(...parts.map((p) => p.top)) >= Math.min(...parts.map((p) => p.bottom))) out.push("its control wraps onto more than one line");
    return out;
  });
  await sweep.add(page, screen, off.map((l) => `${sweep.at} ${screen}: ${label}: ${l}`));
  await shots.take(page, `alignment-fu32-${sweep.at}-${screen.replace(/^fu32-/, "")}`);
}

/** A panel's group by the name on its fold, unfolded. */
async function openedGroup(panel: Locator, name: string): Promise<Locator> {
  await foldLine(panel, name).waitFor();
  await openGroup(panel, name);
  return foldPart(panel, name);
}

/** fu32-a's screens at one size: each short label beside its Step or choices, and the part around it. */
async function stepperRowScreens(sweep: Sweep, page: Page, fireball: string): Promise<void> {
  // The Monsters panel's place card: How many.
  await closeSheets(page);
  await escapeAll(page);
  const monsters = await openPanel(page, "Monsters");
  await monsters.getByRole("searchbox", { name: "Search monsters" }).fill("goblin");
  await monsters.getByRole("button", { name: /^Goblin/ }).first().click();
  await monsters.getByRole("button", { name: "How many plus 1", exact: true }).waitFor();
  await fixedRowScreen(sweep, page, "fu32-how-many", monsters, "How many");
  const back = monsters.getByRole("button", { name: "Back to Monsters", exact: true });
  if (await visible(back)) await back.click();

  // An area's group save, from a Fireball Thorn cast: Slot level, in the outcome's fields.
  await closeSheets(page);
  await escapeAll(page);
  const areas = await openPanel(page, "Areas");
  await areas.locator(`[data-opener="area-${fireball}"]`).click();
  if (!(await shows(areas.getByRole("button", { name: "Slot level plus 1", exact: true })))) await sweep.missing(page, "fu32-slot-level", "Save and damage opened no page with a Slot level");
  else await fixedRowScreen(sweep, page, "fu32-slot-level", areas, "Slot level");
  const discard = areas.getByRole("button", { name: "Discard", exact: true });
  if (await visible(discard)) await discard.first().click();

  // A character's Add a companion form: It is.
  await closeSheets(page);
  await escapeAll(page);
  const thorn = await thornsPage(page);
  await (await openedGroup(thorn, "Companions")).getByRole("button", { name: "Add a companion", exact: true }).click();
  await thorn.getByRole("radiogroup", { name: "What it is" }).waitFor();
  await fixedRowScreen(sweep, page, "fu32-it-is-form", thorn, "It is");
  await thorn.getByRole("button", { name: "Cancel", exact: true }).click();

  // A companion token's Companion group: It is.
  const panel = await ic2TokenPanel(page, "Hound", "Hound", HOUND_AT);
  if (!panel) await sweep.missing(page, "fu32-it-is-token", "a tap on the hound opened no window");
  else {
    const group = await openedGroup(panel, "Companion");
    await group.getByRole("radiogroup", { name: "What it is" }).waitFor();
    await fixedRowScreen(sweep, page, "fu32-it-is-token", group, "It is");
  }
  await closeSheets(page);
  await escapeAll(page);
}

/**
 * The builder's mode picker as the browser lays it out (D-261026-3): each
 * tile's box, whether its name runs out of it, how many lines it takes for
 * how many words (a slash counted as a break), and its icon's middle
 * against the tile's. A line for each tile whose name is cut or breaks
 * inside a word, that runs out of the picker, or whose icon stands more
 * than 1 px off its tile's middle, and for tiles that are not all one
 * width and one height.
 */
async function modeTileLines(tiles: Locator, at: string): Promise<string[]> {
  return tiles.evaluate((group, at) => {
    type R = { left: number; right: number; top: number; bottom: number; width: number; height: number };
    type E = {
      textContent: string | null;
      scrollWidth: number;
      clientWidth: number;
      parentElement: E | null;
      getBoundingClientRect(): R;
      querySelector(s: string): E | null;
      querySelectorAll(s: string): ArrayLike<E>;
      ownerDocument: { createRange(): { selectNodeContents(n: E): void; getClientRects(): ArrayLike<R> }; defaultView: { innerWidth: number; getComputedStyle(e: E): { overflowX: string } } };
    };
    const out: string[] = [];
    const root = group as unknown as E;
    const tiles = Array.from(root.querySelectorAll("label.rvtt-choice"));
    // The box that cuts the picker off at its sides: its first ancestor that clips, else the window.
    let clip: { left: number; right: number } = { left: 0, right: root.ownerDocument.defaultView.innerWidth };
    for (let up = root.parentElement; up; up = up.parentElement) {
      if (root.ownerDocument.defaultView.getComputedStyle(up).overflowX === "visible") continue;
      const r = up.getBoundingClientRect();
      clip = { left: Math.max(r.left, clip.left), right: Math.min(r.right, clip.right) };
      break;
    }
    const widths: number[] = [];
    const heights: number[] = [];
    for (const tile of tiles) {
      const box = tile.getBoundingClientRect();
      widths.push(box.width);
      heights.push(box.height);
      const words = tile.querySelector(":scope > span:last-child")!;
      const icon = tile.querySelector("svg");
      const name = (words.textContent ?? "").trim();
      if (words.scrollWidth > words.clientWidth + 1) out.push(`${at}: "${name}" runs out of its tile`);
      if (box.left < clip.left - 1 || box.right > clip.right + 1) out.push(`${at}: "${name}"'s tile runs ${Math.max(clip.left - box.left, box.right - clip.right).toFixed(1)} px out of the picker`);
      const range = tile.ownerDocument.createRange();
      range.selectNodeContents(words);
      const lines = new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size;
      // A slash is a place to break, as between two words: an even grid lets "Heights/" stand over "stairs".
      if (lines > name.split(/\s+|(?<=\/)/).length) out.push(`${at}: "${name}" breaks inside a word, on ${lines} lines`);
      if (!icon) out.push(`${at}: "${name}" has no icon`);
      else {
        const i = icon.getBoundingClientRect();
        const off = Math.abs((i.left + i.right) / 2 - (box.left + box.right) / 2);
        if (off > 1) out.push(`${at}: "${name}"'s icon stands ${off.toFixed(1)} px off its tile's middle`);
      }
    }
    const spread = (ns: number[]): number => Math.max(...ns) - Math.min(...ns);
    if (spread(widths) > 1) out.push(`${at}: the tiles differ in width by ${spread(widths).toFixed(1)} px`);
    if (spread(heights) > 1) out.push(`${at}: the tiles differ in height by ${spread(heights).toFixed(1)} px`);
    return out;
  }, at);
}

/** The builder's Brush size stepper, in its row or in ⋯ where the row has no room for it. */
async function brushStepper(page: Page): Promise<Locator> {
  const bar = page.getByRole("toolbar", { name: "Map builder options" });
  const inRow = bar.getByRole("group", { name: "Brush size", exact: true });
  const more = bar.getByRole("button", { name: "More options" });
  // The row draws the stepper and ⋯ together, so once either shows, a stepper not in the row is in ⋯.
  await shows(inRow.or(more).first());
  if (await visible(inRow)) return inRow;
  await more.click();
  return page.getByRole("dialog", { name: "More Map builder options" }).getByRole("group", { name: "Brush size", exact: true });
}

/** fu32-b's screens at one size: the builder's row with its mode chip, the mode picker's tiles, and Brush size from 1 to 10 squares. */
async function builderScreens(sweep: Sweep, page: Page): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  await pickTool(page, "Map builder");
  const bar = page.getByRole("toolbar", { name: "Map builder options" });
  await bar.waitFor();
  await page.locator('[data-options-line="shown"]').first().waitFor();
  await pickOption(page, "Map builder", "Builder mode", "Brush");
  const chip = bar.getByRole("button", { name: /^Builder mode: Brush/ });
  await chip.waitFor();
  // By the chips' glyph rule (docs/design/design-v1-tool-options.md 6.2) the icon is the first thing to give way in a short row, so only the wide window's row must show it.
  const iconed = (await chip.locator("svg").count()) >= 2;
  if (!iconed && sweep.at.startsWith("1440x900")) await sweep.missing(page, "fu32-builder-row", "the mode chip shows no icon beside its caret");
  await sweep.measure(page, "fu32-builder-row", bar);
  await chip.click();
  const picker = page.getByRole("dialog", { name: "Builder mode" });
  await picker.waitFor();
  const tiles = picker.getByRole("radiogroup", { name: "Builder mode" });
  await sweep.measure(page, "fu32-mode-picker", tiles);
  await sweep.add(page, "fu32-mode-picker", await modeTileLines(tiles, `${sweep.at} fu32-mode-picker`));
  await shots.take(page, `alignment-fu32-${sweep.at}-mode-picker`);
  await escapeAll(page);
  // Brush size: Smaller off at 1, Larger off at 10, and named with its size in squares.
  const stepper = await brushStepper(page);
  const smaller = () => stepper.getByRole("button", { name: "Smaller brush", exact: true });
  const larger = () => stepper.getByRole("button", { name: "Larger brush", exact: true });
  if (!(await smaller().isDisabled())) sweep.lines.push(`${sweep.at} fu32-brush: Smaller brush is not off at 1 square`);
  await stepper.getByText("1 square", { exact: true }).filter({ visible: true }).first().waitFor();
  for (let n = 2; n <= 10; n++) await larger().click();
  await stepper.getByText("10 squares", { exact: true }).filter({ visible: true }).first().waitFor();
  if (!(await larger().isDisabled())) sweep.lines.push(`${sweep.at} fu32-brush: Larger brush is not off at 10 squares`);
  // Spoken in the group's name as it changes: "Brush size, 10 squares".
  if ((await stepper.locator('[aria-live="polite"]', { hasText: "10 squares" }).count()) === 0) sweep.lines.push(`${sweep.at} fu32-brush: the size is not spoken as it changes`);
  await sweep.measure(page, "fu32-brush", stepper);
  await shots.take(page, `alignment-fu32-${sweep.at}-brush`);
  for (let n = 9; n >= 1; n--) await smaller().click();
  await stepper.getByText("1 square", { exact: true }).filter({ visible: true }).first().waitFor();
  await escapeAll(page);
  await pickTool(page, "Select");
}

/** Follow-up batch 32's roots, which the sizes' sweep never reaches. */
export function fu32Tests(): void {
  test(`fu32-a. a short label stands beside its Step or choices wherever both fit: the Monsters place card's How many, an area's group save's Slot level, and a companion's It is in Add a companion and its token's Companion group, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (FU31-STEPPER-ROWS)`, async () => {
    await ops.endFight();
    const hound = uuidv7();
    const fireball = uuidv7();
    const lines: string[] = [];
    try {
      await ops.send({ t: "token.create", token: { id: hound, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "monster", name: "Hound", ...HOUND_AT, disposition: "ally", ownerIds: [run.patId], companion: { of: run.ids.thornChar, turn: "shared" }, actor: { inline: actor({ srdId: "mastiff" }) } } });
      const dmId = await waitFor("the DM's member id", () => dmSocket.you?.memberId ?? null);
      await ops.send({ t: "template.create", template: { id: fireball, sceneId: run.sceneId, shape: "sphere", size: 20, origin: { ...FIREBALL_AT, z: 0 }, yaw: 0, includeOrigin: false, color: "#e5484d", spell: "Fireball", casterId: run.ids.thorn, ownerId: dmId, visibility: "all" } });
      await waitFor("the hound and the Fireball", () => (dmSocket.state?.tokens[hound] && dmSocket.state.templates[fireball] ? true : null));
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        await dmBudgetFor(1);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await stepperRowScreens(sweep, page, fireball);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "template.delete", templateId: fireball }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: hound }).catch(() => {});
    }
    assert.deepEqual(lines, [], "a short label's row out of line");
  });

  test(`fu32-b. the Map builder's row, its mode picker's tiles with an icon on each, even and none of their names cut, and Brush size from 1 to 10 squares, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (D-261026-3, D-261026-4)`, async () => {
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(atName(at));
      await dmBudgetFor(1);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await builderScreens(sweep, page);
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "the builder's row, picker or brush out of line");
  });
}

/*
 * This device's Sheet handle (docs/design/design-v1-sheet-swipe.md 4.8): the
 * Menu's This device row, whose detail names it among the page's settings,
 * and the section with its help, the select and the preview under it, at
 * FU30_AT's sizes. Neither was in a sweep before (GRAB-ALIGN). This device's
 * Theme section with it (docs/design/design-v1-light-theme.md 4.1 and 13):
 * its three options on one row with the help under them, and the whole
 * step once more in the light theme, since its colors are its own.
 */
export function grabberTests(): void {
  test(`grab-e. the Menu's This device row, its detail whole with no word alone on its last line, This device's Theme section, its help and three options, and its Sheet handle section, its help, select and preview, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, dark then light, within ${LIMIT_PX} px (docs/design/design-v1-sheet-swipe.md 4.8, design-v1-light-theme.md 4.1)`, async () => {
    const lines: string[] = [];
    try {
      for (const scheme of ["dark", "light"] as const) {
        for (const at of FU30_AT) {
          const sweep = new Sweep(`${atName(at)} ${scheme}`);
          await dmBudgetFor(1);
          const page = await dmPageFor(at.size);
          page.setDefaultTimeout(10_000);
          await openAt(page, at.size, at.scale, { "rvtt.theme": scheme });
          const drawn = await page.evaluate(() => document.documentElement.getAttribute("data-rvtt-scheme"));
          if (drawn !== scheme) sweep.lines.push(`${sweep.at}: the page is ${drawn}`);
          const menu = await openMenu(page);
          const choice = menu.getByRole("combobox", { name: "Shape" });
          // The Menu may open on another of its pages, as the last step left it.
          const back = menu.getByRole("button", { name: /^Back to Menu/ });
          if (await visible(back)) await back.click();
          const row = menu.getByRole("button", { name: /^This device/ });
          await row.scrollIntoViewIfNeeded();
          await sweep.measure(page, "grab-menu-row", row);
          const detail = await detailLines(row, "shortcuts");
          if (!detail.found) sweep.lines.push(`${sweep.at} grab-menu-row: the detail does not end "shortcuts"`);
          if (detail.cut) sweep.lines.push(`${sweep.at} grab-menu-row: the detail is cut (${detail.cut})`);
          if (detail.alone) sweep.lines.push(`${sweep.at} grab-menu-row: "${detail.alone}" stands alone on the detail's last line of ${detail.lines}`);
          await shots.take(page, `alignment-grab-${sweep.at.replace(/ /g, "-")}-menu-row`);
          await row.click();
          await openGroup(menu, "Theme");
          await openGroup(menu, "Sheet handle");
          const section = (name: string) => foldPart(menu, name);
          const themeGroup = menu.getByRole("radiogroup", { name: "Theme" });
          await themeGroup.scrollIntoViewIfNeeded();
          await sweep.measure(page, "grab-theme", section("Theme"));
          // Three options on one row, at 320 x 568 at 130% too (4.1).
          const tops = await themeGroup.locator(".rvtt-choice").evaluateAll((els) => els.map((e) => Math.round((e as unknown as { getBoundingClientRect(): { top: number } }).getBoundingClientRect().top)));
          if (tops.length !== 3 || new Set(tops).size !== 1) sweep.lines.push(`${sweep.at} grab-theme: the options stand on ${new Set(tops).size} rows (${tops.join(", ")})`);
          if (!(await themeGroup.getByRole("radio", { name: scheme === "dark" ? "Dark" : "Light", exact: true }).isChecked())) sweep.lines.push(`${sweep.at} grab-theme: ${scheme} is not the chosen option`);
          await shots.take(page, `alignment-grab-${sweep.at.replace(/ /g, "-")}-theme`);
          await choice.scrollIntoViewIfNeeded();
          await sweep.measure(page, "grab-sheet-handle", section("Sheet handle"));
          await shots.take(page, `alignment-grab-${sweep.at.replace(/ /g, "-")}-sheet-handle`);
          if (await visible(back)) await back.click();
          await closeSheets(page);
          await escapeAll(page);
          lines.push(...sweep.lines);
        }
      }
    } finally {
      // The steps after this one draw in the default dark.
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "the This device row, the Theme section or the Sheet handle section out of line");
  });
}

/**
 * A row's detail line as drawn: how many lines it wraps onto, whether its
 * box cuts its words, and its last word when that stands alone on the last
 * line though the line above has others. A no-break space joins two words
 * into one that wraps whole, so it counts as words that share the line.
 */
async function detailLines(row: Locator, ending: string): Promise<{ found: boolean; lines: number; cut: string; alone: string }> {
  return row.evaluate((el, end) => {
    type Rect = { left: number; top: number; width: number };
    type TextNode = { textContent: string | null; parentElement: { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number; parentElement: unknown } | null };
    type R = { setStart(n: TextNode, o: number): void; setEnd(n: TextNode, o: number): void; getClientRects(): ArrayLike<Rect> };
    const doc = (globalThis as unknown as { document: { createRange(): R; createTreeWalker(root: unknown, what: number): { nextNode(): TextNode | null } } }).document;
    const walker = doc.createTreeWalker(el, 4);
    let node: TextNode | null = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if ((n.textContent ?? "").trim().endsWith(end)) node = n;
    if (!node) return { found: false, lines: 0, cut: "", alone: "" };
    const text = node.textContent ?? "";
    const whole = doc.createRange();
    whole.setStart(node, 0);
    whole.setEnd(node, text.length);
    const rects = Array.from(whole.getClientRects()).filter((r) => r.width > 1);
    const tops = [...new Set(rects.map((r) => Math.round(r.top)))];
    // The words' own span wraps inside the row's detail box, which cuts with an ellipsis what it cannot show.
    const box = node.parentElement?.parentElement as { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number } | null;
    const cut = box && (box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1) ? `${box.scrollWidth} x ${box.scrollHeight} in ${box.clientWidth} x ${box.clientHeight}` : "";
    const lastWord = text.trimEnd().slice(Math.max(text.trimEnd().lastIndexOf(" "), text.trimEnd().lastIndexOf("\u00a0")) + 1);
    const word = doc.createRange();
    word.setStart(node, text.trimEnd().length - lastWord.length);
    word.setEnd(node, text.trimEnd().length);
    const wordRect = Array.from(word.getClientRects()).filter((r) => r.width > 1)[0];
    const lastLine = rects.filter((r) => Math.round(r.top) === tops[tops.length - 1]);
    const lineLeft = Math.min(...lastLine.map((r) => r.left));
    const alone = tops.length > 1 && wordRect !== undefined && Math.abs(wordRect.left - lineLeft) < 1 ? lastWord : "";
    return { found: true, lines: tops.length, cut, alone };
  }, ending);
}

/** The sizes where toasts meet a phone's open Dice sheet, each at 130% (UNDOB-FIN-2). */
const SHEET_TOAST_AT: Size[] = [...["320x568", "390x844", "844x390"].map((name) => SIZES.find((s) => s.name === name)!), COMBAT_SMALL];

type PlainBox = { x: number; y: number; width: number; height: number };

/** Whether two boxes share area, past half a px of rounding. */
function boxesMeet(a: PlainBox, b: PlainBox): boolean {
  return a.x + 0.5 < b.x + b.width && b.x + 0.5 < a.x + a.width && a.y + 0.5 < b.y + b.height && b.y + 0.5 < a.y + a.height;
}

/** Every box of what `locator` matches and shows, in order. */
async function boxesOfAll(locator: Locator): Promise<PlainBox[]> {
  const shown = locator.filter({ visible: true });
  const boxes: PlainBox[] = [];
  for (let i = 0, n = await shown.count(); i < n; i++) {
    const box = await shown.nth(i).boundingBox();
    if (box) boxes.push(box);
  }
  return boxes;
}

/**
 * lk1-toasts: three toasts arrive while the Dice sheet is open, at the
 * phone sizes at 130%. None meets the sheet, and the newest shows as one
 * row over the top bar where the sheet leaves under 44 px. Beside a
 * sideways sheet, with a token selected, the token bar and the alerts keep
 * their boxes as the toasts come. In the very short sheet the slot holds
 * one row, a tap shows it whole, it outlasts its 5 s, and Close and Escape
 * each shrink it with the sheet left open.
 */
export function toastsOverSheetTests(): void {
  test("lk1-toasts. three toasts with the Dice sheet open stay clear of the sheet as one row, the token bar and alerts keep their boxes, and the very short sheet's row shows whole until Close or Escape, at 320 x 568, 390 x 844, 844 x 390 and 480 x 320 at 130%", async () => {
    const dmId = await waitFor("the DM's member id", () => dmSocket.you?.memberId ?? null);
    const lines: string[] = [];
    for (const size of SHEET_TOAST_AT) {
      const sweep = new Sweep(atName({ size, scale: 1.3 }));
      const page = await dmPageFor(size);
      page.setDefaultTimeout(10_000);
      await openAt(page, size, 1.3);
      await settleTraps();
      await closeSheets(page);
      await dismissToasts(page);
      const beside = size.name === "844x390";
      const veryShort = size.name === "480x320";
      // A toast drawn below an alert card when the sheet opens takes its place again above the sheet (LOOK1-SOL-002).
      if (!beside && !veryShort) {
        await settleTraps();
        await resetThorn();
        await waitFor("the settled trap cards to leave", async () => ((await page.getByRole("group", { name: /went off$/ }).count()) === 0 ? true : null));
        // Four cards in the column, so the toast stands low, where the sheet's top will be.
        await spring(run.traps.door);
        await spring(run.traps.pit);
        await spring(run.traps.pit);
        await spring(run.traps.needle);
        await patCrosses();
        const underCard = toasts(page, /went off/);
        if (!(await shows(underCard.first()))) lines.push(`${sweep.at}: no toast for the trip wire`);
        else if ((await toastsUnderCards(page)) === 0) lines.push(`${sweep.at}: the toast stood under no alert card, so it does not test the sheet opening over it`);
        else {
          const over = await openDice(page);
          await page.waitForTimeout(400);
          const overBox = await over.boundingBox();
          for (const box of await boxesOfAll(page.locator("[data-toast]"))) if (overBox && boxesMeet(box, overBox)) lines.push(`${sweep.at}: a toast drawn under an alert card meets the sheet it opened under: ${JSON.stringify(box)} against ${JSON.stringify(overBox)}`);
          await shots.take(page, `lk1-toasts-${sweep.at}-under-card`);
        }
        await dismissToasts(page);
        await closeSheets(page);
        await settleTraps();
        await resetThorn();
      }
      // Beside a sideways sheet the token bar docks by the alerts column: their boxes must not move as toasts come.
      if (beside) await selectToken(page, "Thorn", { x: 5, y: 5 });
      const sheet = await openDice(page);
      const held = () => boxesOfAll(page.locator('dialog[data-rvtt-sheet][aria-label="Dice"], [role="dialog"][data-bar-mode], [data-alert]'));
      const before = beside ? await held() : [];
      await dismissToasts(page);
      for (const text of ["The altar hums.", "A door creaks open.", "Cold air spills out."]) await patOps.send({ t: "log.whisper", to: [dmId], text });
      const shown = page.locator("[data-toast]").filter({ visible: true });
      await shown.first().waitFor();
      // A beat for the placement to settle, short of the toasts' 5 s.
      await page.waitForTimeout(400);
      const sheetBox = await sheet.boundingBox();
      const toastBoxes = await boxesOfAll(page.locator("[data-toast]"));
      if (!sheetBox || toastBoxes.length === 0) lines.push(`${sweep.at}: the sheet or its toasts were not drawn`);
      else if (veryShort) {
        // The toasts' place is inside the sheet: one row of 44 chrome px (57.2 px at 130%), never a stack.
        if (toastBoxes.length !== 1) lines.push(`${sweep.at}: the sheet's toasts place holds ${toastBoxes.length} toasts, not one row`);
        else if (toastBoxes[0]!.height > 44 * 1.3 + 1) lines.push(`${sweep.at}: the sheet's row is ${toastBoxes[0]!.height} px tall, over 44 chrome px`);
      } else {
        for (const box of toastBoxes) if (boxesMeet(box, sheetBox)) lines.push(`${sweep.at}: a toast at ${JSON.stringify(box)} meets the sheet at ${JSON.stringify(sheetBox)}`);
        if (beside || size.name === "320x568") if (toastBoxes.length !== 1) lines.push(`${sweep.at}: ${toastBoxes.length} toasts drawn, not the one row`);
      }
      if (beside) {
        const after = await held();
        if (JSON.stringify(after.map((b) => [b.x, b.y, b.width, b.height].map(Math.round))) !== JSON.stringify(before.map((b) => [b.x, b.y, b.width, b.height].map(Math.round)))) lines.push(`${sweep.at}: the token bar, alerts or sheet moved as toasts came: ${JSON.stringify(before)} then ${JSON.stringify(after)}`);
      }
      await sweep.measure(page, "lk1-toasts", shown);
      await shots.take(page, `lk1-toasts-${sweep.at}`);

      if (veryShort) {
        const row = page.locator('[data-toast-form="row"]').filter({ visible: true });
        const whole = page.locator('[data-toast-form="whole"]').filter({ visible: true });
        const gone = async (why: string) => {
          if ((await whole.count()) !== 0) lines.push(`${sweep.at}: ${why}: the toast stayed whole`);
          if ((await row.count()) !== 1) lines.push(`${sweep.at}: ${why}: the toast is not back to its row`);
          if (!(await visible(sheet))) lines.push(`${sweep.at}: ${why}: the sheet closed`);
        };
        await row.first().locator("button").first().click();
        await whole.first().waitFor({ timeout: 3_000 });
        // Held whole it outlasts the 5 s a toast shows for.
        await page.waitForTimeout(5_500);
        assert.equal(await whole.count(), 1, `${sweep.at}: the whole toast did not outlast its 5 s`);
        await shots.take(page, `lk1-toasts-${sweep.at}-whole`);
        await whole.first().getByRole("button", { name: "Close", exact: true }).click();
        await page.waitForTimeout(200);
        await gone("Close");
        await row.first().locator("button").first().click();
        await whole.first().waitFor({ timeout: 3_000 });
        await page.keyboard.press("Escape");
        await page.waitForTimeout(200);
        await gone("Escape");
        // Toasts that come while one is held whole wait undrawn, so they were never seen: the sheet closing does not take them, and they show over the map (LOOK1-OPUS-01).
        await dismissToasts(page);
        await patOps.send({ t: "log.whisper", to: [dmId], text: "Over the map zero." });
        await row.first().waitFor({ timeout: 3_000 });
        await row.first().locator("button").first().click();
        await whole.first().waitFor({ timeout: 3_000 });
        for (const text of ["Over the map one.", "Over the map two."]) await patOps.send({ t: "log.whisper", to: [dmId], text });
        await page.waitForTimeout(400);
        if ((await shown.count()) !== 1) lines.push(`${sweep.at}: ${await shown.count()} toasts drawn while one is held whole, not just it`);
        await closeSheets(page);
        const waited = toasts(page, /Over the map two\./);
        if (!(await shows(waited.first()))) lines.push(`${sweep.at}: the toasts that waited behind the whole one were dropped unseen as the sheet closed`);
        await shots.take(page, `lk1-toasts-${sweep.at}-closed`);
      }
      await dismissToasts(page);
      await closeSheets(page);
      sweep.tally();
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "toasts over the Dice sheet");
  });
}

/** Keep LogPanel mounted through blackout so Room's pause screen cannot mask a missing key reset. */
export async function buildLogHistoryFixture(): Promise<string> {
  const entry = path.join(ROOT, "client/fu41-log-fixture.tsx");
  const source = `
import { createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createStore } from "zustand/vanilla";
import { RoomProvider } from "./state/view.ts";
import { RoomScope, RoomScopeProvider } from "./state/scope.ts";
import { PreviewContext } from "./features/dm/previewContext.ts";
import LogPanel from "./panels/LogPanel.tsx";
import { createFixtureState, FIXTURE_IDS } from "./dev/fixture.ts";
const mode = new URL(location.href).searchParams.get("mode");
const preview = mode === "preview" ? { memberId: FIXTURE_IDS.thorn, name: "Thorn" } : null;
const view = createFixtureState({ fog: "off", blackout: false });
view.log = [];
view.trapLog = [];
view.trapSeen = [];
const sceneId = view.meta.playerSceneId;
const store = createStore(() => ({ roomId: "FU41LOG1", sceneId, view,
  you: { memberId: mode === "dm" ? FIXTURE_IDS.dm : FIXTURE_IDS.thorn, role: mode === "dm" ? "dm" : "player" } }));
const requests = [];
window.fetch = (url, options) => {
  if (!String(url).includes("/log?") && !String(url).endsWith("/log")) throw new Error("Unexpected fixture request: " + url);
  return new Promise(resolve => requests.push({ url: String(url), signal: options.signal, resolve }));
};
window.fu41Log = {
  requests,
  sceneId,
  blackout(on) {
    const s = store.getState();
    flushSync(() => store.setState({ view: { ...s.view, meta: { ...s.view.meta, view: { ...s.view.meta.view, blackout: on } } } }));
    if (store.getState().sceneId !== sceneId || store.getState().view.meta.playerSceneId !== sceneId) throw new Error("Fixture changed the scene");
  },
  async release(index) {
    const row = { id: "0:" + (900 - index), at: "2026-10-30T19:00:00Z", kind: "event",
      data: { type: "hp", change: "damage", amount: 73, left: { cur: 17, max: 90, temp: 0 } } };
    requests[index].resolve(new Response(JSON.stringify({ entries: [row], nextBefore: row.id, nextAfter: row.id,
      ...(preview ? { as: preview.memberId } : {}) }), { headers: { "content-type": "application/json" } }));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }
};
createRoot(document.getElementById("fu41-log-root")).render(
  h(RoomScopeProvider, { scope: new RoomScope() },
    h(RoomProvider, { store, actions: { dispatch: () => null }, ui: {} },
      h(PreviewContext.Provider, { value: preview }, h(LogPanel, {}))))
);
`;
  const built = await build({
    configFile: path.join(ROOT, "vite.config.ts"),
    configLoader: "native",
    logLevel: "error",
    plugins: [{ name: "fu41-log-fixture", resolveId: (id) => id === entry ? entry : undefined, load: (id) => id === entry ? source : undefined }],
    build: { write: false, sourcemap: false, minify: false, rollupOptions: { input: entry, output: { format: "iife", codeSplitting: false } } },
  });
  const outputs = Array.isArray(built) ? built : [built];
  const script = outputs.flatMap((output) => "output" in output ? output.output : []).find((output) => output.type === "chunk" && output.isEntry);
  if (!script || script.type !== "chunk") throw new Error("FU41 log fixture produced no entry");
  return script.code;
}

type LogBlackoutFixture = {
  requests: { url: string; signal: { aborted: boolean } }[];
  sceneId: string;
  blackout(on: boolean): void;
  release(index: number): Promise<void>;
};

/** The sizes where the sweep measures the Log's history, its export sheet and the admin Rooms card (docs/design/design-v1-log-history.md 5.4). */
const LOG_AT = new Set(["390x844", "320x568", "1440x900"]);

/** New tabs inherit the context's original size, even after its room tab was resized. */
async function openAdminAt(page: Page, size: { width: number; height: number }): Promise<void> {
  const viewport = { width: size.width, height: size.height };
  await page.setViewportSize(viewport);
  assert.deepEqual(page.viewportSize(), viewport, "fu41-c: requested admin viewport before navigation");
  await page.goto(`${server.origin}/admin`);
}

/** A page of `archive` by the rules of GET /log (docs/design/design-v1-log-history.md 2.2): exclusive bounds, oldest first. */
function archivePage(archive: readonly { id: string }[], q: URLSearchParams): { entries: unknown[]; nextBefore: string | null; nextAfter: string | null } {
  const limit = Number(q.get("limit") ?? 50);
  const index = (id: string) => archive.findIndex((e) => e.id === id);
  const before = q.get("before");
  const after = q.get("after");
  const forward = after !== null;
  // The archive's ids all sort before the live log's, so a bound the archive lacks reads as past its end.
  const got = forward
    ? archive.slice(index(after) + 1, index(after) + 1 + limit)
    : (() => {
        const end = before === null || index(before) === -1 ? archive.length : index(before);
        return archive.slice(Math.max(0, end - limit), end);
      })();
  if (got.length === 0) return { entries: [], nextBefore: null, nextAfter: null };
  const full = got.length === limit;
  const lo = got[0]!.id;
  const hi = got[got.length - 1]!.id;
  return forward ? { entries: got, nextBefore: lo, nextAfter: full ? hi : null } : { entries: got, nextBefore: full ? lo : null, nextAfter: hi };
}

/**
 * logc: the Log's history and its export (docs/design/design-v1-log-history.md
 * 5.4). The live Log, a page on its way, a window parted from the live log
 * with Show newer and Back to latest, a newer page that failed, the export
 * sheet finding its sessions, with Older sessions and a file too large to
 * hold, and the admin Rooms card's size hint, at the phone and computer
 * sizes at 100% and 130%. The page's own routes answer the archive, the
 * sessions, the file and the admin lists, so no step spends the room's
 * page budget or its hourly export limit.
 */
export function logHistoryTests(): void {
  let fixture: Promise<string> | undefined;
  for (const mode of ["player", "preview", "dm"] as const) {
    test(`fu41-c-log-${mode}. delayed HP pages cannot cross blackout or resume for players and previews`, async () => {
      const page = await dmContext.newPage();
      try {
        fixture ??= buildLogHistoryFixture();
        const url = `${server.origin}/fu41-log-fixture?mode=${mode}`;
        await page.route(url, (route) => route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width, initial-scale=1"><div id="fu41-log-root"></div>' }));
        await page.goto(url);
        await page.addScriptTag({ content: await fixture });
        const older = page.getByRole("button", { name: "Show older", exact: true });
        const hp = page.locator("[data-log-id]").filter({ hasText: "73 damage" });
        const request = async (count: number) => {
          await older.click();
          await waitFor(`fu41-c ${mode}: page ${count} requested`, async () => (await page.evaluate(() => (globalThis as unknown as { fu41Log: LogBlackoutFixture }).fu41Log.requests.length)) === count || null);
        };
        const blackout = (on: boolean) => page.evaluate((value) => (globalThis as unknown as { fu41Log: LogBlackoutFixture }).fu41Log.blackout(value), on);
        const release = (index: number) => page.evaluate((value) => (globalThis as unknown as { fu41Log: LogBlackoutFixture }).fu41Log.release(value), index);
        const aborted = (index: number) => page.evaluate((value) => (globalThis as unknown as { fu41Log: LogBlackoutFixture }).fu41Log.requests[value]!.signal.aborted, index);
        await request(1);
        const query = new URL(await page.evaluate(() => (globalThis as unknown as { fu41Log: LogBlackoutFixture }).fu41Log.requests[0]!.url), server.origin).searchParams;
        assert.equal(query.has("sceneId"), mode === "dm", "only a DM's own pages name a scene");
        assert.equal(query.has("as"), mode === "preview", "preview pages name their player");
        await blackout(true);
        assert.equal(await aborted(0), mode !== "dm", "blackout cancels only player and preview pages");
        await release(0);
        assert.equal(await hp.count(), mode === "dm" ? 1 : 0, "the pre-blackout answer belongs only to the DM's unchanged window");
        await request(2);
        await blackout(false);
        assert.equal(await aborted(1), mode !== "dm", "resume cancels a page requested during blackout");
        await release(1);
        assert.equal(await hp.count(), mode === "dm" ? 2 : 0, "a paused answer cannot repopulate a player's resumed window");
        await request(3);
        await release(2);
        assert.equal(await hp.count(), mode === "dm" ? 3 : 1, "a current answer still renders the HP line");
        await blackout(true);
        assert.equal(await hp.count(), mode === "dm" ? 3 : 0, "blackout also resets already loaded player and preview rows");
      } finally {
        await page.close();
      }
    });
  }
  test("fu41-c-admin-viewport. a 320 px admin tab overrides its reused 390 px context", async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    try {
      const page = await context.newPage();
      assert.equal(page.viewportSize()?.width, 390, "the context starts at the wider phone size");
      await page.route(`${server.origin}/admin`, (route) => route.fulfill({ contentType: "text/html", body: '<meta name="viewport" content="width=device-width, initial-scale=1"><p>Admin viewport fixture</p>' }));
      await openAdminAt(page, { width: 320, height: 568 });
      assert.equal(await page.evaluate(() => innerWidth), 320);
    } finally {
      await context.close();
    }
  });
  for (const size of SIZES.filter((s) => LOG_AT.has(s.name))) {
    for (const scale of SCALES) {
      const at = atName({ size, scale });
      test(`logc-${at}. the Log's history, its export sheet and the admin Rooms card within ${LIMIT_PX} px`, async () => {
        const sweep = new Sweep(`logc-${at}`);
        const page = await dmPageFor(size);
        page.setDefaultTimeout(10_000);
        await openAt(page, size, scale);
        const from = await waitFor("the DM's member id", () => dmSocket.you?.memberId ?? null);
        const archive = Array.from({ length: 900 }, (_, i) => ({
          id: `0:${i}`,
          at: new Date(Date.UTC(2026, 9, 1, 19) + i * 60_000).toISOString(),
          kind: "chat",
          from,
          text: i % 9 === 0 ? `A line from the archive long enough to wrap on a phone, as the party argued over the map again, ${i}` : `Archived line ${i}`,
        }));
        let hold = false;
        let fail = false;
        const held: (() => void)[] = [];
        const release = () => {
          hold = false;
          for (const deliver of held.splice(0)) deliver();
        };
        const pages = /\/api\/rooms\/[0-9A-Z]{8}\/log\?/;
        const listing = /\/api\/rooms\/[0-9A-Z]{8}\/log\/sessions/;
        const file = /\/api\/rooms\/[0-9A-Z]{8}\/log\/export\?/;
        await page.route(pages, async (route) => {
          if (fail) return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "internal" }) });
          const body = archivePage(archive, new URL(route.request().url()).searchParams);
          if (hold) await new Promise<void>((resolve) => held.push(resolve));
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
        });
        const day = Date.UTC(2026, 8, 1);
        const sessions = (newest: number, oldest: number) =>
          Array.from({ length: newest - oldest + 1 }, (_, i) => {
            const k = newest - i;
            return { firstId: `${k * 10}:0`, lastId: `${k * 10 + 5}:0`, from: new Date(day + k * 86_400_000 + 19 * 3_600_000).toISOString(), to: new Date(day + k * 86_400_000 + 22 * 3_600_000 + 48 * 60_000).toISOString(), lines: 412 + k };
          });
        await page.route(listing, async (route) => {
          const before = new URL(route.request().url()).searchParams.get("before");
          if (hold) await new Promise<void>((resolve) => held.push(resolve));
          const body = before === null ? { sessions: sessions(30, 6), lines: 12_345, nextSessionsBefore: "60:0" } : { sessions: sessions(5, 1), lines: 12_345, nextSessionsBefore: null };
          return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
        });
        await page.route(file, (route) =>
          route.fulfill({ status: 200, headers: { "content-type": "text/markdown; charset=utf-8", "content-disposition": 'attachment; filename="big.md"' }, body: `# big\n${"x".repeat(9 * 1024 * 1024)}` }),
        );
        try {
          const log = await openPanel(page, "Chat");
          // The Log's header is measured by fe-source.e2e.ts src-10, so the sweep measures what this work drew: the list, Show older or
          // its spinner, and the row under a parted window with Show newer, Back to latest and a failure's words.
          // The room's own live log may be empty, an empty list drawing nothing: the live screen's list is measured where it shows.
          const logParts = async (screen: string) => {
            await sweep.measure(page, `${screen}-list`, log.getByRole("list", { name: /^Log( history)?$/ }), { optional: screen === "log-live" });
            await sweep.measure(page, `${screen}-older`, log.getByRole("button", { name: "Show older", exact: true }), { optional: true });
            await sweep.measure(page, `${screen}-newer`, log.getByRole("button", { name: "Back to latest", exact: true }).locator(".."), { optional: true });
          };
          await logParts("log-live");
          const older = log.getByRole("button", { name: "Show older", exact: true });
          const latest = log.getByRole("button", { name: "Back to latest", exact: true });

          // A page on its way: Show older turns its spinner and the rows stay. A turning spinner is measured still, as reduced motion draws it.
          hold = true;
          await older.click();
          await log.locator("button[aria-busy]").filter({ hasText: "Show older" }).waitFor();
          await page.emulateMedia({ reducedMotion: "reduce" });
          await logParts("log-older-loading");
          await page.emulateMedia({ reducedMotion: null });
          release();
          await older.waitFor();
          for (let i = 0; i < 14 && !(await visible(latest)); i++) {
            await older.click();
            await log.locator("button[aria-busy]").waitFor({ state: "detached" });
          }
          await log.getByRole("list", { name: "Log history" }).waitFor();
          await logParts("log-history");
          await shots.take(page, `logc-${at}-log-history`);
          // A newer page that fails, which the browser reports as a failed load.
          consoles.dm.allow = [/status of 500 .*\/api\/rooms\/[0-9A-Z]{8}\/log\?after=/];
          fail = true;
          await log.getByRole("button", { name: "Show newer", exact: true }).click();
          await log.getByRole("alert").filter({ hasText: "Could not load newer messages." }).waitFor();
          await logParts("log-history-failed");
          fail = false;
          consoles.dm.allow = [];
          await latest.click();
          await log.getByRole("list", { name: "Log", exact: true }).waitFor();

          // The export sheet: finding the sessions, 25 of them with Older sessions, then the file too large to hold.
          hold = true;
          await log.getByRole("button", { name: "Export…", exact: true }).click();
          const sheet = page.getByRole("dialog", { name: "Export the log" });
          await sheet.getByText("Finding the sessions…", { exact: true }).waitFor();
          await page.emulateMedia({ reducedMotion: "reduce" });
          await sweep.measure(page, "log-export-finding", sheet);
          await page.emulateMedia({ reducedMotion: null });
          release();
          const more = sheet.getByRole("button", { name: "Older sessions", exact: true });
          await more.waitFor();
          await sweep.measure(page, "log-export-sessions", sheet);
          await more.click();
          await more.waitFor({ state: "detached" });
          const everything = sheet.getByRole("listitem").filter({ hasText: /^Everything, / });
          await everything.getByRole("button", { name: /^Export Everything/ }).click();
          await everything.getByText("This file is large. Use Download to save it. Download uses another export request.", { exact: true }).waitFor();
          await sweep.measure(page, "log-export-large", sheet);
          await shots.take(page, `logc-${at}-log-export-large`);
          await escapeAll(page);
          await sheet.waitFor({ state: "detached" });
        } finally {
          release();
          fail = false;
          consoles.dm.allow = [];
          await page.unroute(pages);
          await page.unroute(listing);
          await page.unroute(file);
        }

        // The admin Rooms card: its size hint, and a room whose long name, size and tags wrap.
        const admin = await page.context().newPage();
        try {
          // fu43d-admin-storage: the archive warning (LOG-OPUS-18) at its longest wording, beside the Rooms card.
          // Words added to the room's name move where the id falls in a line (fu44c-admin-id).
          let extra = 0;
          await admin.route("**/api/admin/storage", (route) => route.fulfill({ json: {
            volume: null, databaseBytes: 0, images: { count: 0, bytes: 0 },
            cleanup: { waiting: { count: 0, bytes: 0 }, trash: { files: 0, bytes: 0 } },
            backup: { last: null, lastGood: null, warning: null },
            archiveWarning: `Free space on the database's disk (3.0 GB) is near its 2.1 GB floor. Under it, log lines are not archived in any room. Image uploads stop at the same floor on the image volume, so they stop too when images are stored on this disk. The largest log archive is the room The Sunless Citadel, with a name long enough to wrap${extra > 0 ? ` ${"x".repeat(extra)}` : ""} (ABCD-2345), at 1.2 GB.`,
          } }));
          await admin.route("**/api/admin/rooms", (route) => route.fulfill({ json: { rooms: [
            { id: run.roomId, name: "The Sunless Citadel, with a name long enough to wrap", createdAt: "2026-09-01T19:00:00Z", lastActiveAt: "2026-10-29T22:48:00Z", bytes: 1_234_567_890, images: 42, loaded: true, sockets: 3, pinned: true, readOnly: true },
          ] } }));
          await openAdminAt(admin, size);
          const card = admin.locator("section").filter({ has: admin.getByRole("heading", { name: /^Rooms \(\d+\)$/ }) });
          await card.getByText(/^A room's size is what it takes on disk/).waitFor();
          await admin.evaluate(async () => { await document.fonts.ready; });
          // The admin page takes no interface size of its own, so 130% is drawn as the room's chrome draws it, by zoom.
          if (scale !== 1) await card.evaluate((el, z) => { (el as unknown as { style: { zoom: string } }).style.zoom = String(z); }, scale);
          await sweep.measure(admin, "admin-rooms", card);
          await shots.take(admin, `logc-${at}-admin-rooms`);
          const storage = admin.locator("section").filter({ has: admin.getByRole("heading", { name: "Storage", exact: true }) });
          await storage.getByRole("alert").filter({ hasText: /^Free space on the database's disk/ }).waitFor();
          if (scale !== 1) await storage.evaluate((el, z) => { (el as unknown as { style: { zoom: string } }).style.zoom = String(z); }, scale);
          await sweep.measure(admin, "fu43d-admin-storage", storage);
          await shots.take(admin, `fu43d-${at}-admin-storage`);
          // LP28-B-ADMIN-1: the room's id stays on one line wherever the line would have broken, at its hyphen above all.
          for (extra = 0; extra < 10; extra++) {
            await admin.reload();
            const warning = storage.getByRole("alert").filter({ hasText: /^Free space on the database's disk/ });
            await warning.waitFor();
            if (scale !== 1) await storage.evaluate((el, z) => { (el as unknown as { style: { zoom: string } }).style.zoom = String(z); }, scale);
            const lines = await warning.evaluate((el) => {
              const doc = (el as unknown as { ownerDocument: { createTreeWalker(root: unknown, what: number): { nextNode(): { data: string; textContent: string } | null }; createRange(): { setStart(n: unknown, o: number): void; setEnd(n: unknown, o: number): void; getClientRects(): { length: number } } } }).ownerDocument;
              const walker = doc.createTreeWalker(el, 4);
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const at = node.data.indexOf("ABCD-2345");
                if (at < 0) continue;
                const range = doc.createRange();
                range.setStart(node, at);
                range.setEnd(node, at + 9);
                return range.getClientRects().length;
              }
              return 0;
            });
            assert.equal(lines, 1, `fu44c-admin-id: the room id is on one line at ${at} with ${extra} extra letters`);
          }
        } finally {
          await admin.close();
          sweep.tally();
        }
        assert.deepEqual(sweep.lines, [], `the Log's history at ${at}:\n${sweep.lines.join("\n")}`);
      });
    }
  }
}

type QolWarrior = { id: string; readonly at: { readonly x: number; readonly y: number } };
/** Two of the SRD's Goblin Warriors beside Thorn, for the turn card's attacks, Apply to, All of a kind and the group save (audit Q1, Q2, Q7, Q8). They read the numbers the table gives them (dmName). Each test that puts them on the map gives them new ids first, since a room takes an id once. */
const QOL_WARRIORS: readonly [QolWarrior, QolWarrior] = [
  { id: uuidv7(), at: { x: 8, y: 6 } },
  { id: uuidv7(), at: { x: 9, y: 5 } },
];

/** Three handout pictures for Handouts' Recent, uploaded once for the run: Recent keeps one entry for each picture. */
let qolHandouts: [string, string, string] | null = null;

async function qolHandoutPictures(): Promise<[string, string, string]> {
  if (qolHandouts) return qolHandouts;
  const upload = async (rgb: [number, number, number]) => {
    const data = await sharp({ create: { width: 400, height: 300, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
    const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=handout`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
    assert.ok(res.ok(), `the handout upload answered ${res.status()}`);
    return ((await res.json()) as { id: string }).id;
  };
  qolHandouts = [await upload([120, 90, 60]), await upload([60, 90, 120]), await upload([90, 120, 60])];
  return qolHandouts;
}

/** What this device remembers as the DM's recent picks: three save DCs, three conditions and three handouts, one to Pat alone and two to everyone. */
function qolStore(pictures: [string, string, string]): Record<string, string> {
  return {
    [`rvtt.saveDcs.${run.roomId}`]: JSON.stringify([13, 15, 17]),
    "rvtt.recentConditions": JSON.stringify(["prone", "poisoned", "frightened"]),
    [`rvtt.handoutsRecent.${run.roomId}`]: JSON.stringify([
      { kind: "image", assetId: pictures[0], title: "The map of the Sunless Citadel's lower halls", to: [run.patId], at: 2 },
      { kind: "image", assetId: pictures[1], title: "Belak's letter", to: "all", at: 1 },
      // A short title beside long ones, which once put its button on the title's line and made its row shorter (LP32-POLISH b).
      { kind: "image", assetId: pictures[2], title: "Map", to: "all", at: 0 },
    ]),
  };
}

/**
 * The audit's surfaces on the DM's page (qe-f), in a fight on Goblin Warrior
 * 1's turn: the turn card's attacks with their results and Apply to, the
 * Dice panel's newest roll with its chips, Pat's damage toast with its
 * chips (whole where its one row hides them), the warrior's bar with All of
 * a kind and Conditions' Recent row, the token panel's picker with Recent,
 * the group bar's Save, its group save with Recent DCs and the ask to
 * replace a rolled page, Request a roll's Recent DCs, Handouts' Recent, the
 * Tab row (a computer's, at every size), and Start a fight with Roll monsters' Initiative.
 */
async function qolAuditScreens(sweep: Sweep, page: Page, at: { size: Size; scale: number }): Promise<void> {
  const wide = at.size.width / at.scale >= 900;
  const [w1, w2] = QOL_WARRIORS;
  await closeSheets(page);
  await escapeAll(page);

  // The turn card: folded to its row under 600 px, opened by Show (audit Q1).
  let card = await alertCard(page, `${dmName(w1.id)}'s turn`);
  if (card && (await card.getAttribute("data-turn-folded")) !== null) {
    await card.getByRole("button", { name: `Show ${dmName(w1.id)}'s turn` }).click();
    card = await alertCard(page, `${dmName(w1.id)}'s turn`);
  }
  if (card) {
    const attacks = card.locator("[data-card-attacks]");
    if (await shows(attacks)) {
      if ((await card.locator("[data-apply-to]").count()) === 0) {
        await attacks.getByRole("button", { name: "Attack, Scimitar", exact: true }).click();
        await attacks.getByRole("button", { name: /^Damage, Scimitar/ }).click();
      }
      await card.locator("[data-card-result]").first().waitFor();
      await card.locator("[data-apply-to]").first().waitFor();
      await sweep.measure(page, "qe-card-attacks", card);
    } else await sweep.missing(page, "qe-card-attacks", "the warrior's turn card lists no attacks");
    const collapse = card.getByRole("button", { name: `Collapse ${dmName(w1.id)}'s turn` });
    if (await visible(collapse)) await collapse.click();
  } else await sweep.missing(page, "qe-card-attacks", "the warrior's turn showed no turn card");
  await escapeAll(page);

  // The Dice panel's newest roll: a formula with the warrior selected offers the selection (audit Q2).
  if (await clearAt(page, { x: w2.at.x + 0.5, y: w2.at.y + 0.5 })) {
    const bar = await selectToken(page, dmName(w2.id), w2.at);
    if (bar) {
      const dice = await openDice(page);
      const field = dice.getByLabel("Dice formula", { exact: true });
      await field.fill("2d6");
      await field.press("Enter");
      const last = dice.locator("[data-dice-last]");
      // The whole box with the chips at its foot, which keeps its line and chips in its middle (Roller.tsx LastResult).
      if (await shows(last.locator("[data-apply-to]"))) await sweep.measure(page, "qe-dice-last", last);
      else await sweep.missing(page, "qe-dice-last", "a roll with the warrior selected offered no chips");
      await closeSheets(page);
      await escapeAll(page);
    } else await sweep.missing(page, "qe-dice-last", "a tap on the second warrior opened no bar");
  } else await sweep.missing(page, "qe-dice-last", "the second warrior's cell is under the page's chrome");

  // Pat's damage roll toasts on the DM's page while Dice is not on screen, with chips for Thorn's enemies (audit Q2).
  if (wide) await openPanel(page, "Initiative");
  await dismissToasts(page);
  await patOps.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [{ formula: "1d8+3", label: "Longsword damage", creature: { tokenId: run.ids.thorn } }] });
  const toast = page.locator("[data-toast]").filter({ hasText: /^Pat rolled \d+/ }).filter({ visible: true });
  if (await shows(toast.first())) {
    const sends = toast.first().locator("[data-toast-sends]");
    if (await visible(sends)) await sweep.measure(page, "qe-toast-apply", toast.first());
    else {
      // Where the toast stands as one row its chips are hidden, and a tap on its words shows it whole (L1).
      await sweep.measure(page, "qe-toast-apply-row", toast.first());
      await toast.first().getByRole("button", { name: /^Pat rolled/ }).click();
      const whole = page.locator('[data-toast-form="whole"]');
      if (await shows(whole.locator("[data-toast-sends]"))) await sweep.measure(page, "qe-toast-apply", whole);
      else await sweep.missing(page, "qe-toast-apply", "a tap on the toast's row showed no chips");
    }
  } else await sweep.missing(page, "qe-toast-apply", "Pat's damage roll toasted nothing on the DM's page");
  await dismissToasts(page);
  await closeSheets(page);
  await escapeAll(page);

  // The warrior's bar: All of a kind and Conditions with Recent first (audit Q7, Q13), then the token panel's picker.
  if (await clearAt(page, { x: w1.at.x + 0.5, y: w1.at.y + 0.5 })) {
    const bar = await selectToken(page, dmName(w1.id), w1.at);
    if (bar) {
      const all = await barControl(bar, "All 2 Goblin Warriors");
      if (await visible(all)) await sweep.measure(page, "qe-bar-all-of-kind", bar);
      else sweep.lines.push(`${sweep.at} qe-bar-all-of-kind: the warrior's bar has no All 2 Goblin Warriors`);
      const conditions = await barControl(bar, "Conditions");
      await conditions.click();
      const recent = bar.getByRole("group", { name: "Recent", exact: true });
      // The Recent row alone: the Statuses grid under it is older than it and not its.
      if (await shows(recent)) await sweep.measure(page, "qe-bar-conditions", recent);
      else await sweep.missing(page, "qe-bar-conditions", "the bar's Conditions have no Recent row");
      // The Statuses grid on its own, where a two-word name wraps to a second line (QE2-OLD).
      const statuses = bar.getByRole("group", { name: "Other statuses", exact: true });
      await statuses.scrollIntoViewIfNeeded().catch(() => {});
      await sweep.measure(page, "qe-bar-statuses", statuses);
      await conditions.click();
      // The Token panel's picker opens with the same Recent row: the list is this device's, not the bar's (L2).
      const details = await barControl(bar, "Details");
      if (await visible(details)) {
        await details.click();
        const token = page.locator('dialog[data-rvtt-sheet][aria-label="Token"]').or(page.getByRole("tabpanel", { name: sideTabName("Token") }));
        await token.first().waitFor();
        await token.first().getByRole("button", { name: "Add a condition", exact: true }).first().click();
        const picked = token.first().getByRole("group", { name: "Recent", exact: true });
        if (await shows(picked)) {
          await picked.scrollIntoViewIfNeeded();
          await sweep.measure(page, "qe-panel-conditions", picked);
        } else await sweep.missing(page, "qe-panel-conditions", "the Token panel's picker has no Recent row");
        await token.first().getByRole("button", { name: "Close", exact: true }).first().click();
        await closeSheets(page);
        await escapeAll(page);
      } else await sweep.missing(page, "qe-panel-conditions", "the warrior's bar has no Details");
      if (!(await visible(bar))) {
        if (!(await selectToken(page, dmName(w1.id), w1.at))) sweep.lines.push(`${sweep.at} qe-group-bar: the warrior's bar did not open again`);
      }
      if (await visible(bar)) await barControl(bar, "All 2 Goblin Warriors");
      if (await visible(all)) {
        await all.click();
        const group = page.locator('[role="dialog"][data-bar-mode]');
        await group.getByText("2 selected").waitFor();
        await sweep.measure(page, "qe-group-bar", group);
        await qolGroupSave(sweep, page, group);
        const clear = group.getByRole("button", { name: "Deselect all", exact: true });
        if (await visible(clear)) await clear.click();
      }
    } else await sweep.missing(page, "qe-bar-all-of-kind", "a tap on the first warrior opened no bar");
  } else await sweep.missing(page, "qe-bar-all-of-kind", "the first warrior's cell is under the page's chrome");
  await closeSheets(page);
  await escapeAll(page);

  // Request a roll for a save: the DCs this device sent last, under Recent (audit Q9).
  const askButton = page.getByRole("button", { name: "Ask the party" }).filter({ visible: true });
  if (!(await visible(askButton))) {
    const party = await openPanel(page, "Party").catch(() => null);
    if (!party) sweep.lines.push(`${sweep.at} qe-request-dcs: no Ask the party and no Party panel`);
  }
  if (await visible(askButton)) {
    await askButton.first().click();
    const ask = page.getByRole("dialog", { name: "Request a roll" });
    await ask.waitFor();
    await ask.getByRole("radiogroup", { name: "Saving throw" }).getByRole("radio", { name: "Wisdom" }).click();
    if (await shows(ask.getByRole("group", { name: "Recent DCs", exact: true }))) await sweep.measure(page, "qe-request-dcs", ask);
    else await sweep.missing(page, "qe-request-dcs", "a save's DC has no Recent DCs");
    await page.keyboard.press("Escape");
    await ask.waitFor({ state: "detached" });
  }
  await closeSheets(page);
  await escapeAll(page);

  // Recent handouts: the button under the title where the row is short (audit Q11).
  const dmPanel = await openDmPanel(page, "DM");
  const recentList = dmPanel.getByRole("list", { name: "Recent handouts" });
  if (await shows(recentList)) {
    await recentList.scrollIntoViewIfNeeded();
    await sweep.measure(page, "qe-recent-handouts", recentList.locator("xpath=ancestor::section[1]"));
  } else await sweep.missing(page, "qe-recent-handouts", "the DM panel lists no recent handouts");
  // A picked image: View and Change stay one group beside the thumbnail, or go down together (LP32-POLISH a).
  await dmPanel.getByRole("button", { name: "Show a handout…", exact: true }).click();
  const showForm = page.getByRole("dialog", { name: "Show a handout", exact: true });
  const tile = showForm.getByRole("button", { name: "Use this image" }).first();
  if (await shows(tile)) {
    await tile.click();
    await showForm.getByRole("button", { name: "Change…", exact: true }).scrollIntoViewIfNeeded();
    await sweep.measure(page, "qe-handout-picked", dialogBox(showForm));
    await showForm.getByRole("button", { name: "Change…", exact: true }).click();
    await showForm.getByRole("button", { name: "Cancel", exact: true }).click();
  } else await sweep.missing(page, "qe-handout-picked", "the library offered no image to pick");
  await closeSheets(page);
  await escapeAll(page);

  // This device's Tab row, on every window a smaller interface size gives the side panel (audit Q10), so a computer's at 200% too, with its line.
  if (tabRowOffered(at.size.width)) {
    const menu = await menuHome(page);
    await menu.getByRole("button", { name: /^This device/ }).click();
    const tabRow = foldLine(menu, "Tab row");
    if (await shows(tabRow)) {
      await openGroup(menu, "Tab row");
      await tabRow.scrollIntoViewIfNeeded();
      await sweep.measure(page, "qe-tab-row", foldPart(menu, "Tab row"));
    } else sweep.lines.push(`${sweep.at} qe-tab-row: This device has no Tab row on a computer`);
    await menuHome(page);
    await closeSheets(page);
    await escapeAll(page);
  }
}

/** The group save the group bar's Save opens, with Recent DCs, then the bar's ask before it replaces that page once it holds rolls (audit Q8, L2). */
async function qolGroupSave(sweep: Sweep, page: Page, group: Locator): Promise<void> {
  await group.getByRole("button", { name: "Save", exact: true }).click();
  // A phone's Dice sheet, or the side panel's Dice pane, which a computer's group save takes under its own title.
  const host = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]').or(page.locator('[data-pane-panel="dice"]')).filter({ visible: true }).first();
  if (!(await shows(host.getByText("Dexterity save for 2").first()))) return sweep.missing(page, "qe-group-save-dcs", "Save opened no group save for the two");
  if (await shows(host.getByRole("group", { name: "Recent DCs", exact: true }))) {
    const before = sweep.lines.length;
    await sweep.measure(page, "qe-group-save-dcs", host);
    leaveKnown(sweep, before);
  } else await sweep.missing(page, "qe-group-save-dcs", "the group save's DC has no Recent DCs");
  await host.getByRole("group", { name: "Recent DCs", exact: true }).getByRole("button", { name: "DC 15", exact: true }).click();
  await host.getByRole("button", { name: /^Roll 2 saves/ }).first().click();
  await host.getByRole("button", { name: "Discard…", exact: true }).first().waitFor();
  const sheet = page.locator('dialog[data-rvtt-sheet][aria-label="Dice"]');
  if (await visible(sheet)) {
    await sheet.getByRole("button", { name: "Close Dice", exact: true }).click();
    await sheet.waitFor({ state: "hidden" });
  }
  if (!(await visible(group))) return sweep.missing(page, "qe-group-replace", "the group bar left with the Dice sheet");
  await group.getByRole("button", { name: "Save", exact: true }).click();
  const replace = group.getByRole("group", { name: "Discard the Dexterity save for 2?" });
  if (await shows(replace)) {
    const before = sweep.lines.length;
    await sweep.measure(page, "qe-group-replace", group);
    leaveKnown(sweep, before);
    await pressSettled();
    await replace.getByRole("button", { name: "Discard", exact: true }).click();
  } else await sweep.missing(page, "qe-group-replace", "Save over a rolled page did not ask");
  // The fresh page goes as the trap sweep's does, by its Discard.
  const fresh = host.getByRole("button", { name: "Discard", exact: true }).first();
  if (await showsWithin(fresh, 3_000)) await fresh.click();
  if (await visible(sheet)) {
    await sheet.getByRole("button", { name: "Close Dice", exact: true }).click();
    await sheet.waitFor({ state: "hidden" });
  }
}

/** Thorn's two weapons, so his turn card lists two attacks whose damage rows each show a result with Fill chips (as playerphone.e2e.ts LP32-B-CARD-1 does). */
const FU52_WEAPONS = {
  abilities: { str: 16, dex: 14, con: 12, int: 10, wis: 12, cha: 10 },
  saves: [],
  skills: {},
  adjust: {},
  defenses: {},
  rolls: [
    { id: "r-longsword", name: "Longsword", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d8", type: "slashing", mod: true }] },
    { id: "r-handaxe", name: "Handaxe", kind: "weapon", ability: "str", attack: { prof: true, bonus: 0 }, dice: [{ formula: "1d6", type: "slashing", mod: true }] },
  ],
};

/**
 * Pat's own turn card with results and Fill chips, and the bar a Fill opened
 * (LP32-POLISH e, f, g and j): at the phone sizes at 100% and 130% he opens
 * the card, rolls both weapons' damage, and the newest result and its chips
 * stand whole where a tap lands, not under the card's fold.
 */
export function fu52Tests(): void {
  test(`fu52-values. Type several values in the Initiative panel, its rows with a portrait, Split, the sign and the box, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    await freshDm();
    const twins = [uuidv7(), uuidv7()];
    for (const [i, id] of twins.entries()) await ops.send({ t: "token.create", token: { id, sceneId: run.sceneId, kind: "monster", name: "Goblin Warrior", size: "medium", x: 8 + i, y: 6, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
    try {
      await ops.endFight();
      await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: run.ids.thorn, value: 12 }, ...twins.map((id) => ({ id: uuidv7(), tokenId: id, value: 7 }))] });
      for (const at of FU30_AT) {
        const sweep = new Sweep(`fu52-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await closeSheets(page);
        await escapeAll(page);
        const tracker = await openPanel(page, "Initiative");
        await (await trackerFold(tracker, "Initiative values")).getByRole("button", { name: "Type several values" }).click();
        const form = tracker.locator("form").filter({ hasText: "Type each roll as rolled" });
        await form.waitFor();
        await form.scrollIntoViewIfNeeded();
        await sweep.measure(page, "fu52-values", form);
        await form.getByRole("button", { name: "Cancel", exact: true }).click();
        await closeSheets(page);
        await escapeAll(page);
        lines.push(...sweep.lines);
      }
    } finally {
      for (const id of twins) await ops.send({ t: "token.delete", tokenId: id }).catch(() => {});
      await restartFight();
    }
    assert.deepEqual(lines, [], "Type several values out of line");
  });

  test(`fu52-card. Pat's own turn card with its results and Fill chips, and the bar a Fill opens, at 390 x 844 and 320 x 568 at 100% and 130%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    await freshDm();
    const warrior = QOL_WARRIORS[0];
    warrior.id = uuidv7();
    await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { level: 5, stats: FU52_WEAPONS } });
    await ops.send({ t: "token.create", token: { id: warrior.id, sceneId: run.sceneId, kind: "monster", name: "Goblin Warrior", size: "medium", ...warrior.at, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
    await ops.send({ t: "room.update", settings: { playersApplyDamage: true } });
    try {
      await restartFight();
      for (const at of FU30_AT.filter((a) => a.size.touch)) {
        const sweep = new Sweep(`fu52-card-${atName(at)}`);
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await afterFlare(pat);
        const card = pat.locator('[data-alert="turn"]');
        const show = card.getByRole("button", { name: "Show Thorn's turn" });
        if (await showsWithin(show, 3_000)) await show.tap();
        const attacks = card.getByRole("group", { name: "Thorn's attacks" });
        for (const weapon of ["Handaxe", "Longsword"]) {
          const before = (dmSocket.state?.log ?? []).length;
          await attacks.getByRole("button", { name: new RegExp(`^Damage, ${weapon}`) }).tap();
          await waitFor(`${weapon} damage in the log`, () => ((dmSocket.state?.log ?? []).slice(before).some((l) => l.data?.type === "dice" && l.data.by === run.patId) ? true : null));
          await pat.waitForTimeout(400);
          // The row's own result: the one under the weapon's damage press, then its Apply to chips, whole where a tap lands (LP32-POLISH f).
          const row = attacks.locator("[data-card-result]").nth(weapon === "Handaxe" ? 0 : 1);
          const chip = row.locator("xpath=following-sibling::*[1][@data-apply-to]").getByRole("button").first();
          if (!(await wholeInReach(row))) lines.push(`${sweep.at} fu52-card: ${weapon}'s result is under the card's fold after its Damage`);
          if (!(await wholeInReach(chip))) lines.push(`${sweep.at} fu52-card: ${weapon}'s first Apply to chip is under the card's fold after its Damage`);
        }
        // The card with both results and their chips (j), then the bar a Fill opens, and the chip checked once that fill was applied (g).
        await sweep.measure(pat, "fu52-card-rolled", card);
        const chips = attacks.locator("[data-card-result]").nth(1).locator("xpath=following-sibling::*[1][@data-apply-to]");
        const chip = chips.getByRole("button", { name: /^Fill \d+ Slashing damage for / }).first();
        const target = /for (.+)$/.exec((await chip.getAttribute("aria-label")) ?? "")?.[1] ?? "";
        // A chip takes no press for half a second after it came (ApplyTo.tsx), which measuring the card may not fill.
        await pressSettled();
        await chip.tap();
        const bar = pat.getByRole("dialog", { name: `${target} actions` });
        await bar.waitFor();
        await waitFor(`the entry filled at ${at.size.name}`, async () => (/^\d+$/.test(await bar.getByLabel("HP change", { exact: true }).first().inputValue()) ? true : null));
        await sweep.measure(pat, "fu52-fill-bar", bar);
        await hpApply(bar).tap();
        await chips.getByRole("button", { name: new RegExp(`^Applied \\d+ Slashing damage to ${target}$`) }).waitFor();
        await sweep.measure(pat, "fu52-card-applied", card);
        if (!(await chips.getByText(`Applied to ${target}.`).count())) lines.push(`${sweep.at} fu52-card: the row does not say it applied to ${target}`);
        await bar.getByRole("button", { name: "Close", exact: true }).first().dispatchEvent("click");
        lines.push(...sweep.lines);
        await escapeAll(pat);
      }
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "room.update", settings: { playersApplyDamage: false } }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: warrior.id }).catch(() => {});
      await restartFight();
    }
    assert.deepEqual(lines, [], "Pat's turn card out of line");
  });
}

/**
 * The creature numbers' token panel headers on the DM's page: two Goblins
 * the party has not seen, whose names read "Goblin (n)" and "Goblin (n+1)"
 * with their initials outlined and the help line under the name, and an
 * Orc shown to players as a Goblin, which reads "Orc (as Goblin (n+2))".
 * All three are hidden from players, so the party meets none of them. The
 * scene's other Goblins the party has not seen take the brackets before
 * them, so n is what the DM's board gives (dmName).
 */
const NUMC1_CREATURES = [
  { id: uuidv7(), name: "Goblin", at: { x: 17, y: 11 }, shape: /^Goblin \((\d+)\)$/ },
  { id: uuidv7(), name: "Goblin", at: { x: 18, y: 11 }, shape: /^Goblin \((\d+)\)$/ },
  { id: uuidv7(), name: "Orc", publicName: "Goblin", at: { x: 18, y: 12 }, shape: /^Orc \(as Goblin \((\d+)\)\)$/ },
] as const;

function creatureNumberTests(): void {
  test(`numc1-a. the token panel's header for a creature the party has not seen and for a disguise, on the DM's page, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    await freshDm();
    // Ids in order, so the brackets count the Goblins first and the disguise last, as the board ranks them.
    const ids = NUMC1_CREATURES.map(() => uuidv7()).sort();
    for (const [i, c] of NUMC1_CREATURES.entries()) {
      const hidden = "publicName" in c ? { nameHidden: true, publicName: c.publicName } : {};
      await ops.send({ t: "token.create", token: { id: ids[i]!, sceneId: run.sceneId, kind: "monster", name: c.name, ...hidden, size: "medium", ...c.at, visibility: "dm", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
    }
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`numc1-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, run.sceneId);
        await waitFor("the creatures in the DM's snapshot", () => (ids.every((id) => dmSocket.state?.tokens[id]) ? true : null));
        const creatures = NUMC1_CREATURES.map((c, i) => ({ ...c, reads: dmName(ids[i]!) }));
        // Bracketed, and one after another in id order, as the meeting would number them.
        const first = Number(creatures[0]!.shape.exec(creatures[0]!.reads)?.[1]);
        for (const [i, c] of creatures.entries()) if (Number(c.shape.exec(c.reads)?.[1]) !== first + i) lines.push(`${sweep.at} numc1-header-${i}: the DM's board reads "${c.reads}"`);
        for (const [i, c] of creatures.entries()) {
          await closeSheets(page);
          await escapeAll(page);
          await page.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
          await tapCell(page, c.at);
          const bar = page.getByRole("dialog", { name: new RegExp(`^${c.name}\\b.* actions$`) });
          if (!(await shows(bar))) {
            await sweep.missing(page, `numc1-header-${i}`, `a tap on ${c.reads} opened no bar`);
            continue;
          }
          await (await barControl(bar, "Details")).click();
          const panel = page.getByRole("tabpanel", { name: sideTabName("Token") }).or(page.getByRole("region", { name: "Token", exact: true }));
          const header = panel.locator("[data-creature-header]").first();
          await header.waitFor();
          // The shown words: the heading's text where it reads the same aloud, its hidden-from-readers part where it does not. A name that renames holds its pencil too, hidden and wordless.
          const heading = header.locator("h3").first();
          const unspoken = heading.locator("span[aria-hidden]");
          const name = ((await unspoken.count()) > 0 ? await unspoken.first().textContent() : await heading.textContent()) ?? "";
          if (name !== c.reads) lines.push(`${sweep.at} numc1-header-${i}: the name reads "${name}", not "${c.reads}"`);
          if ((await header.locator("[data-name-help]").count()) !== 1) lines.push(`${sweep.at} numc1-header-${i}: no help line under the name`);
          // The picture's initials outlined, in the box filled ones take.
          const stroke = await header.locator("[data-initials]").first().evaluate((el) => getComputedStyle(el).webkitTextStrokeWidth);
          if (stroke !== "1px") lines.push(`${sweep.at} numc1-header-${i}: the initials are not outlined (${stroke})`);
          await sweep.measure(page, `numc1-header-${i}`, header);
        }
        await closeSheets(page);
        await escapeAll(page);
        lines.push(...sweep.lines);
      }
    } finally {
      for (const id of ids) await ops.send({ t: "token.delete", tokenId: id }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the creature numbers' headers out of line");
  });
}

export function qolPanelTests(): void {
  fu52Tests();
  creatureNumberTests();
  test(`qe-f. the audit's surfaces on the DM's page in a fight on a Goblin Warrior's turn: its turn card's attacks with results and Apply to, the Dice panel's newest roll and Pat's damage toast with their chips, All of a kind, Conditions' Recent, the group bar's Save, its Recent DCs and its ask, Request a roll's Recent DCs, Handouts' Recent and the Tab row, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    await playersHome();
    const pictures = await qolHandoutPictures();
    const fightId = uuidv7();
    const lines: string[] = [];
    try {
      await ops.endFight();
      for (const w of QOL_WARRIORS) w.id = uuidv7();
      for (const w of QOL_WARRIORS) await ops.send({ t: "token.create", token: { id: w.id, sceneId: run.sceneId, kind: "monster", name: "Goblin Warrior", size: "medium", ...w.at, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
      await ops.send({ t: "encounter.start", entries: [{ id: fightId, tokenId: QOL_WARRIORS[0].id, value: 20 }, { id: uuidv7(), tokenId: run.ids.thorn, value: 10 }, { id: uuidv7(), tokenId: QOL_WARRIORS[1].id, value: 5 }] });
      await ops.send({ t: "encounter.next" });
      await waitFor("the warrior's turn", () => (dmSocket.state?.encounter?.activeEntryId === fightId ? true : null));
      for (const at of FU30_AT) {
        const sweep = new Sweep(`qe-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale, qolStore(pictures));
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, run.sceneId);
        await qolAuditScreens(sweep, page, at);
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.endFight().catch(() => {});
      for (const w of QOL_WARRIORS) await ops.send({ t: "token.delete", tokenId: w.id }).catch(() => {});
      await restartFight();
    }
    console.log(`qe-f: the product's known findings, left out (QOL_KNOWN): ${qolKnownOut.length ? qolKnownOut.join(" ; ") : "none at this runner's sizes"}`);
    // Both were measured with macOS's fonts, so there each must still show: once fixed, its entry leaves the list rather than hide what comes next. Linux draws them narrower and may meet neither.
    if (process.platform === "darwin") for (const k of QOL_KNOWN) assert.ok(qolKnownOut.some((line) => k.line.test(line)), `qe-f no longer meets ${k.what}: take it out of QOL_KNOWN`);
    assert.deepEqual(lines, [], "the audit's surfaces out of line");
    withinSnapshotBudget("qe-f");
  });

  test(`qe-g. Start a fight with Roll monsters' Initiative, with no fight, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    const lines: string[] = [];
    try {
      await ops.endFight();
      await waitFor("no fight", () => (dmSocket.state?.encounter ? null : true));
      for (const at of FU30_AT) {
        const sweep = new Sweep(`qe-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await closeSheets(page);
        await escapeAll(page);
        const tracker = await openPanel(page, "Initiative");
        const start = tracker.getByRole("switch", { name: /^Roll monsters' Initiative/ });
        if (await shows(start)) await sweep.measure(page, "qe-start-switch", soundSection(tracker, "New fight"));
        else await sweep.missing(page, "qe-start-switch", "Start a fight has no Roll monsters' Initiative");
        await closeSheets(page);
        await escapeAll(page);
        lines.push(...sweep.lines);
      }
    } finally {
      await restartFight();
    }
    assert.deepEqual(lines, [], "Start a fight out of line");
    withinSnapshotBudget("qe-g");
  });
}

/**
 * The 3D model sheet (docs/design/design-v1-token-models.md 8), on Thorn's
 * page in the DM's Characters panel: empty, reading a file, with its
 * preview and options, and with a stored model and Remove model armed.
 * The model worker's first message is held while the reading screen is
 * measured, so the wait shows however fast the worker would answer.
 */
export function modelSheetTests(): void {
  test(`md-a. the 3D model sheet empty, reading a file, with its preview and with Remove model armed, the picture's buttons on Thorn's page, a token's panel and a monster's, and with Isometric view hidden those with the line in place of 3D model and the Library's 3D models with theirs, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    const was = dmSocket.state!.characters[run.ids.thornChar]!.defaultImage;
    const stl = Buffer.from(binaryStl(zUp(figure(24))));
    const put = async (kind: "token" | "model", data: Buffer) => {
      const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=${kind}`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
      assert.ok(res.ok(), `the ${kind} upload answered ${res.status()}`);
      return ((await res.json()) as { id: string }).id;
    };
    const blocks = Array.from({ length: 8 }, (_, f) => `<rect x="${(f % 4) * 512 + 174}" y="${Math.floor(f / 4) * 512 + 184}" width="164" height="256" fill="#8a8478"/>`).join("");
    const sheetId = await put("model", await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024">${blocks}</svg>`)).png().toBuffer());
    const faceId = await put("token", await sharp({ create: { width: 128, height: 128, channels: 3, background: { r: 60, g: 120, b: 160 } } }).png().toBuffer());
    const stored = { assetId: faceId, crop: { cx: 0.5, cy: 0.5, zoom: 1 }, model: { assetId: sheetId, side: 1.4, anchorY: 0.85, boxes: Array.from({ length: 8 }, () => [30, 20, 70, 90]) } };
    const lines: string[] = [];
    // The Goblin Warrior wears the same picture and model, so its page holds Crop, 3D model and Use default icon.
    await ops.send({ t: "monster.setSrdImage", srdId: "goblin-warrior", image: stored });
    // A statue on fu32-a's free cell wears them too, so its token panel's Image row holds the pair, then Crop, 3D model and Remove (LP59-ALIGN-1).
    const statue = uuidv7();
    await ops.send({ t: "token.create", token: { id: statue, sceneId: run.sceneId, size: "medium", visibility: "all", kind: "npc", name: "Statue", ...HOUND_AT, disposition: "neutral", image: stored, actor: { inline: actor() } } });
    await waitFor("the statue", () => dmSocket.state?.tokens[statue]);
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`md-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(15_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await closeSheets(page);
        await escapeAll(page);
        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { defaultImage: null } });
        const sheet = page.getByRole("dialog", { name: "3D model", exact: true });
        /** The statue's token panel: its Image row, the picture with its button column. */
        const statueRow = async () => {
          const panel = await ic2TokenPanel(page, "Statue", "Statue", HOUND_AT);
          if (!panel) return null;
          await openGroup(panel, "Image");
          const pair = panel.locator("[data-image-pair]").first();
          await pair.scrollIntoViewIfNeeded();
          return pair.locator("xpath=ancestor::div[2]");
        };
        /** The Goblin Warrior's page in Monsters: its picture with the picture's buttons. */
        const goblinRow = async () => {
          const monsters = await openDmPanel(page, "Monsters");
          const change = monsters.getByRole("button", { name: "Change image…", exact: true });
          if (!(await shows(change))) {
            await monsters.getByRole("searchbox", { name: "Search monsters" }).fill("goblin warrior");
            await monsters.getByRole("button", { name: /^Goblin Warrior/ }).first().click();
            await openGroup(monsters, "Token image");
          }
          await change.waitFor();
          await change.scrollIntoViewIfNeeded();
          return change.locator("xpath=ancestor::div[4]");
        };
        const open = async () => {
          const panel = await thornsPage(page);
          await openGroup(panel, "Image");
          await panel.getByRole("button", { name: "3D model…", exact: true }).click();
          await sheet.waitFor();
        };
        await open();
        await sheet.getByText("Stands in Isometric in place of the picture. STL, OBJ or GLB.").waitFor();
        await sweep.measure(page, "md-sheet-empty", sheet);
        // The worker's messages wait until the reading screen is measured.
        await page.evaluate(() => {
          type W = new (url: string | URL, options?: { name?: string; type?: string }) => { postMessage(m: unknown): void };
          const g = globalThis as unknown as { Worker: W; __realWorker?: W; __heldModel: (() => void)[] | null };
          const Real = (g.__realWorker ??= g.Worker);
          g.__heldModel = [];
          g.Worker = class extends (Real as unknown as new (url: string | URL, options?: { name?: string }) => { postMessage(m: unknown): void }) {
            constructor(url: string | URL, options?: { name?: string }) {
              super(url, options);
              if (options?.name !== "model-draw") return;
              const post = this.postMessage.bind(this);
              this.postMessage = (m: unknown) => (g.__heldModel ? g.__heldModel.push(() => post(m)) : post(m));
            }
          } as unknown as W;
        });
        await sheet.locator('input[type="file"]').setInputFiles({ name: "knight.stl", mimeType: "application/octet-stream", buffer: stl });
        await sheet.getByText("Reading the file…").waitFor();
        await sweep.measure(page, "md-sheet-reading", sheet);
        await page.evaluate(() => {
          const g = globalThis as unknown as { Worker: unknown; __realWorker?: unknown; __heldModel: (() => void)[] | null };
          const held = g.__heldModel ?? [];
          g.__heldModel = null;
          if (g.__realWorker) g.Worker = g.__realWorker;
          for (const send of held) send();
        });
        await sheet.locator("[data-model-options]").waitFor({ timeout: 30_000 });
        await sweep.measure(page, "md-sheet-preview", sheet);
        await shots.take(page, `alignment-${sweep.at}-md-sheet-preview`);
        // Cancel asks once a file was read, and Discard closes the sheet once the question could be read.
        await sheet.getByRole("button", { name: "Cancel", exact: true }).click();
        await pressSettled();
        await sheet.getByRole("button", { name: "Discard", exact: true }).click();
        await sheet.waitFor({ state: "detached" });
        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { defaultImage: stored } });
        await waitFor("Thorn's stored model", () => (dmSocket.state?.characters[run.ids.thornChar]?.defaultImage?.model ? true : null));
        {
          // The picture's buttons with 3D model among them, the row Isometric view's hiding takes it from below.
          const thorn = await thornsPage(page);
          await openGroup(thorn, "Image");
          const change = thorn.getByRole("button", { name: "Change image…", exact: true });
          await change.scrollIntoViewIfNeeded();
          await sweep.measure(page, "md-images-shown", change.locator("xpath=ancestor::div[3]"));
          await shots.take(page, `alignment-${sweep.at}-md-images-shown`);
          await closeSheets(page);
          await escapeAll(page);
          await sweep.measure(page, "md-monster-shown", await goblinRow());
          await shots.take(page, `alignment-${sweep.at}-md-monster-shown`);
          await closeSheets(page);
          await escapeAll(page);
          const token = await statueRow();
          if (token) {
            await sweep.measure(page, "md-token-images-shown", token);
            await shots.take(page, `alignment-${sweep.at}-md-token-images-shown`);
          } else await sweep.missing(page, "md-token-images-shown", "a tap on the statue opened no window");
          await closeSheets(page);
          await escapeAll(page);
        }
        await open();
        await sheet.getByRole("button", { name: "Remove model", exact: true }).click();
        await sheet.getByRole("button", { name: "Remove model?", exact: true }).waitFor();
        await sweep.measure(page, "md-sheet-remove-armed", sheet);
        await shots.take(page, `alignment-${sweep.at}-md-sheet-remove-armed`);
        // The first Escape takes the question back and leaves the sheet open.
        await page.keyboard.press("Escape");
        await sheet.getByRole("button", { name: "Remove model", exact: true }).waitFor();
        await page.keyboard.press("Escape");
        await sheet.waitFor({ state: "detached" });
        await closeSheets(page);
        await escapeAll(page);
        // Isometric view hidden on this device: its way back where the 3D model button stood, and in the Library where the 3D models stood (D-261127-692).
        await setDmParts(page, { isometric: false });
        try {
          const back = (scope: Locator) => scope.getByRole("group", { name: "Hidden on this device" }).filter({ has: page.getByRole("button", { name: "Show Isometric view" }) });
          const thorn = await thornsPage(page);
          await openGroup(thorn, "Image");
          const picture = back(thorn);
          if (await shows(picture)) {
            await picture.scrollIntoViewIfNeeded();
            // The picture's buttons with the line under them.
            await sweep.measure(page, "md-images-line", picture.locator("xpath=ancestor::div[2]"));
            await shots.take(page, `alignment-${sweep.at}-md-images-line`);
          } else await sweep.missing(page, "md-images-line", "Thorn's picture held no line in place of 3D model");
          await closeSheets(page);
          await escapeAll(page);
          const token = await statueRow();
          if (token && (await shows(token.getByRole("group", { name: "Hidden on this device" })))) {
            await sweep.measure(page, "md-token-images-line", token);
            await shots.take(page, `alignment-${sweep.at}-md-token-images-line`);
          } else await sweep.missing(page, "md-token-images-line", "the statue's Image row held no line in place of 3D model");
          await closeSheets(page);
          await escapeAll(page);
          const monster = await goblinRow();
          if (await shows(monster.getByRole("group", { name: "Hidden on this device" }))) {
            await sweep.measure(page, "md-monster-line", monster);
            await shots.take(page, `alignment-${sweep.at}-md-monster-line`);
          } else await sweep.missing(page, "md-monster-line", "the Goblin Warrior's page held no line in place of 3D model");
          await closeSheets(page);
          await escapeAll(page);
          const library = await openDmPanel(page, "Library");
          const models = back(library);
          if (await shows(models)) {
            await models.scrollIntoViewIfNeeded();
            // The 3D models' heading with the line under it.
            await sweep.measure(page, "md-library-line", models.locator("xpath=.."));
            await shots.take(page, `alignment-${sweep.at}-md-library-line`);
          } else await sweep.missing(page, "md-library-line", "the Library held no line in place of its 3D models");
        } finally {
          await setDmParts(page, null);
          await closeSheets(page);
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { defaultImage: was ?? null } }).catch(() => {});
      await ops.send({ t: "monster.setSrdImage", srdId: "goblin-warrior", image: null }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: statue }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the 3D model sheet out of line");
    withinSnapshotBudget("md-a");
  });
}

/** FU39-C: follow-up batches 30 and 32, the app icon, the Sheet handle and the 3D model sheet in its own room (E2E-SPLIT). */
alignmentFile("follow-up batches 30 and 32, the app icon and the Sheet handle", () => {
  roomTest();
  iconFightTest();
  fu30Tests();
  fu32Tests();
  grabberTests();
  logHistoryTests();
  toastsOverSheetTests();
  qolPanelTests();
  modelSheetTests();
  noErrorsTest();
});
