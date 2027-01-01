import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { request as playwrightRequest, type Locator, type Page } from "playwright-core";
import { uuidv7 } from "../shared/ids.ts";
import { barControl, dragCells, expandBar, goToFloor, openSceneGroup, pickOption, pickTool, reopenRoom, sceneGroup, sceneGroupFold, tapCell, waitFor, wholeInReach, newSceneFromVtt, openNewScene } from "./harness.ts";
import { pointerText } from "./helpers/pointerText.ts";
import { endTurnInBar } from "./helpers/endTurn.ts";
import { theme } from "../client/lib/theme.ts";
import { containmentLines, LIMIT_PX } from "./helpers/alignment.ts";
import { foldLine, foldPart, openGroup } from "./helpers/groups.ts";
import { pressSettled, removeTwice } from "./helpers/pressAgain.ts";
import { dismissToasts } from "./helpers/toasts.ts";
import { SCENE_GROUP_NAMES } from "./helpers/sceneGroups.ts";
import { floorRoot, LINK_PANE_ATTR } from "../client/features/floors/ids.ts";
import { alignmentFile, noErrorsTest, roomTest, type Pair, layoutWidth, shownScale, Sweep, ops, closeSheets, escapeAll, openPanel, run, throwAway, visible, FU30_AT, atName, dmPageFor, openAt, dmSocket, type Size, pat, patPace, shows, barChip, shots, openDmPanel, thornsPage, showsWithin, dmContext, server, browser, groupNameEdges, groupOverflowLines, newDmSession, soundsReady, libraryLink, soundPlaying, dm, withinSnapshotBudget, openMenu, consoles, viewScene, canvasAt, openCharacters, dmBudgetFor, unfoldAll, dialogBox, followupScales, sizeNamed, setDmParts, BOUNDS, actor, openChipMenu, chipItem, srdActor, restartFight, SIZES, SHOWS_MS, IC2_DESK, selectToken, dmOnScene, clearAt, type SocketHold, barRow, shutChipMenu, menuHome, playersHome, afterFlare, closeBar, freshDm, heldFrames, fightSeen, turnTo } from "./alignmentRoom.ts";

/**
 * Whether a pair lays the room out as an upright phone, whose token bar
 * rests as the strip at the map's foot with End turn in reach of the thumb
 * (canvas/barDock.ts uprightLayout): under 600 layout px wide
 * (DOCK_MIN_WIDTH, which this file cannot import, as barDock.ts reads the
 * browser's globals) and no wider than tall. 1440 x 900 at 200% lays out
 * 720 x 450, a phone held sideways.
 */
const uprightLayout = (at: Pair): boolean => layoutWidth(at) < 600 && at.size.width <= at.size.height;
/**
 * Whether a fight's turn strip can only take the band under the top bar
 * (features/encounter/band.ts turnPlaces "band"): under 900 layout px and
 * not a short landscape one, where the strip stays in the bar while it has
 * room (SHORT_LANDSCAPE_MAX, which this file cannot import, as band.ts
 * loads the client's stores). 1440 x 900 at 200% lays out 720 x 450, short.
 */
const bandOnlyLayout = (at: Pair): boolean => {
  const width = layoutWidth(at);
  const height = at.size.height / shownScale(at);
  return width < theme.layout.wideMinWidth && !(width > height && height < 500);
};
/**
 * From this layout width the top bar keeps every chip of this room at
 * rest, the clock chip among them (theme.ts chipNameMinWidth). From 900 px
 * up it gives the clock chip way as it runs short (docs/design/design-v1-qol.md
 * 4, The give-way), as at 1440 x 900 at 150% (960 px), and under 900 px it
 * never shows it.
 */
const DESK_BAR_PX = theme.layout.chipNameMinWidth;

/**
 * Time's screens at one size (docs/design/design-v1-calendar.md 9), in its
 * own panel (docs/design/design-v1-sound-layout.md 3): with no clock, with
 * a clock and Other amount open, Set the date and time, and the Calendar
 * dialog with 12 months. The sweep's room has no clock, so each size starts
 * one by op and stops it after.
 */
async function clockScreens(sweep: Sweep, page: Page, at: Pair): Promise<void> {
  await ops.stopClock();
  await closeSheets(page);
  await escapeAll(page);
  const start = await openPanel(page, "Time");
  await start.getByRole("button", { name: "Start the clock", exact: true }).waitFor();
  await sweep.measure(page, "ck-time-start", start);

  await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
  const panel = await openPanel(page, "Time");
  await panel.getByRole("button", { name: "Set the date and time…", exact: true }).waitFor();
  await panel.getByRole("button", { name: "Other amount", exact: true }).click();
  await panel.getByRole("textbox", { name: "Amount", exact: true }).fill("0");
  await panel.getByRole("button", { name: "Move on", exact: true }).click();
  await panel.getByRole("alert").first().waitFor();
  await sweep.measure(page, "ck-time", panel);
  await clockChipScreen(sweep, page, at, "ck-chip");

  // The party's Long Rest card with its checkbox and, once Thorn has a stamp, its note.
  await ops.send({ t: "actor.rest", target: { characterId: run.ids.thornChar }, kind: "long" });
  await closeSheets(page);
  await escapeAll(page);
  const characters = await openPanel(page, "Characters");
  await characters.getByRole("button", { name: "Long Rest for the party", exact: true }).click();
  await characters.getByRole("checkbox", { name: "Move the clock on 8 hours", exact: true }).waitFor();
  await characters.getByText(/finished a Long Rest at /).first().waitFor();
  // The card alone: the panel's own New character row is another lane's screen.
  await sweep.measure(page, "ck-rest-card", characters.getByRole("checkbox", { name: "Move the clock on 8 hours", exact: true }).locator("xpath=ancestor::div[.//button[normalize-space()='Finish the Long Rest']][1]"));
  await characters.getByRole("button", { name: "Cancel", exact: true }).click();
  await closeSheets(page);
  await escapeAll(page);
  const clockPanel = await openPanel(page, "Time");

  await clockPanel.getByRole("button", { name: "Set the date and time…", exact: true }).click();
  const set = page.getByRole("dialog", { name: "Set the date and time", exact: true });
  await set.waitFor();
  await sweep.measure(page, "ck-set", set);
  await escapeAll(page);
  await set.waitFor({ state: "detached" });

  // Escape also put a phone's sheet away.
  const again = await openPanel(page, "Time");
  await again.getByRole("button", { name: "Calendar…", exact: true }).click();
  const calendar = page.getByRole("dialog", { name: "Calendar", exact: true });
  await calendar.waitFor();
  await calendar.getByRole("radio", { name: "Months" }).click();
  await calendar.getByRole("textbox", { name: "Month 12 name", exact: true }).waitFor();
  await calendar.getByLabel("Day names", { exact: true }).fill("Moonday, Tuesday, Octday");
  await sweep.measure(page, "ck-calendar", calendar);
  await throwAway(page, calendar);
  await escapeAll(page);
  await ops.send({ t: "clock.stop" });
}

/** Pat's Time at one size: the date and the part of the day, and nothing of the DM's controls. */
async function patClockScreens(sweep: Sweep, page: Page, at: Pair): Promise<void> {
  const panel = await openPanel(page, "Time");
  await panel.locator("[data-clock-date]").waitFor();
  await sweep.measure(page, "ck-pat-time", panel);
  await clockChipScreen(sweep, page, at, "ck-pat-chip");
}

/**
 * The top bar's clock chip, by the width the pair lays the room out at:
 * never under 900 px (CAL-12), and on a bar as wide as a desk's it must
 * show, so a chip gone missing there fails (CALB-O-10). Between them the
 * bar may give it way as it runs short (DESK_BAR_PX), and it is measured
 * where it shows.
 */
async function clockChipScreen(sweep: Sweep, page: Page, at: Pair, screen: string): Promise<void> {
  const chip = page.getByRole("button", { name: /^Time: / });
  const bar = layoutWidth(at);
  if (bar >= DESK_BAR_PX || (bar >= theme.layout.wideMinWidth && (await visible(chip)))) await sweep.measure(page, screen, chip);
  else if (bar < theme.layout.wideMinWidth && (await chip.count()) > 0) sweep.lines.push(`${sweep.at} ${screen}: the chip shows below 900 px`);
}

/** The calendar build's roots, in the Time panel, which the sizes' sweep never reaches (docs/design/design-v1-calendar.md 9, 11). */
export function clockTests(): void {
  test(`ck-a. Time with and without a clock, Set the date and time and the Calendar dialog with 12 months, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await clockScreens(sweep, page, at);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.stopClock().catch(() => {});
    }
    assert.deepEqual(lines, [], "Time or its dialogs out of line");
  });

  test(`ck-b. Pat's Time, his top bar's chip, and his Time and Sound with nothing to show, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    // Time or Sound asked for by a reload with nothing shared and nothing playing (docs/design/design-v1-sound-layout.md 3.2): each panel keeps its own line.
    const kept = {
      time: { title: "Time", line: "The DM isn't sharing the date and time now.", root: "pg-pat-time-empty" },
      sound: { title: "Sound", line: "Nothing is playing.", root: "pg-pat-sound-empty" },
    } as const;
    // A player's session may load the room only so often in a minute, so each size spends one load on a panel's reload and none on a fresh open: the reload applies the size and the interface scale itself.
    async function emptyPanel(sweep: Sweep, which: keyof typeof kept, at: { size: Size; scale: number }): Promise<void> {
      const one = kept[which];
      await pat.setViewportSize({ width: at.size.width, height: at.size.height });
      await pat.evaluate(({ roomId, panel, scale }) => {
        localStorage.setItem("rvtt.uiScale", scale);
        sessionStorage.setItem("rvtt.reopen", JSON.stringify({ roomId, panel }));
      }, { roomId: run.roomId, panel: which, scale: String(at.scale) });
      await patPace();
      await reopenRoom(pat);
      await pat.getByRole("status", { name: "Connected" }).first().waitFor();
      if (await shows(pat.getByText(one.line, { exact: true }))) await sweep.measure(pat, one.root, await openPanel(pat, one.title));
      else await sweep.missing(pat, one.root, `a reload asking for ${one.title} with nothing shared showed no line`);
    }
    try {
      await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
      await ops.send({ t: "sound.stopAll" });
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await patClockScreens(sweep, pat, at);
        await emptyPanel(sweep, "sound", at);
        lines.push(...sweep.lines);
      }
      await ops.send({ t: "clock.stop" });
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        await emptyPanel(sweep, "time", at);
        lines.push(...sweep.lines);
      }
    } finally {
      await pat.goto("about:blank").catch(() => {});
      await ops.stopClock().catch(() => {});
    }
    assert.deepEqual(lines, [], "Pat's Time, Sound or the chip out of line");
  });

  test(`ck-c. time spans: the add form with its Duration choices and the Other row refused, an effect row reading its end in and out of a fight for the DM and for Pat, the display's date and time chip, and a step that ends an effect with the notice showing, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    try {
      await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await timedScreens(sweep, page, "dm");
        if (at.size.width === 1440) {
          await displayChipScreen(sweep, at.scale);
        }
        lines.push(...sweep.lines);
      }
      // Pat's session may load the room only so often in a minute, and the test before spent its loads.
      await pat.waitForTimeout(65_000);
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await timedScreens(sweep, pat, "pat");
        lines.push(...sweep.lines);
      }
    } finally {
      await pat.goto("about:blank").catch(() => {});
      await ops.endFight().catch(() => {});
      await ops.stopClock().catch(() => {});
    }
    assert.deepEqual(lines, [], "A time span's screen out of line");
  });

  test(`ck-d. a step from the clock chip's popover that ends an effect: the popover and the expiry notice never overlap, at 1440 x 900 at 100% and 130%`, async () => {
    const lines: string[] = [];
    try {
      await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
      // Only where the bar keeps the clock chip at rest: from 900 px it may give the chip way, and under it there is none.
      for (const at of FU30_AT.filter((x) => layoutWidth(x) >= DESK_BAR_PX)) {
        const sweep = new Sweep(atName(at));
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        // A step that ends Thorn's effect: the popover and the notice it brings never overlap.
          await closeSheets(page);
          await escapeAll(page);
          await ops.send({ t: "actor.effect.add", target: { characterId: run.ids.thornChar }, effect: { id: uuidv7(), key: "blessed", duration: { mode: "span", seconds: 600 } } });
          const clock = barChip(page, "clock");
          await clock.click();
          const popover = page.getByRole("dialog", { name: "Time", exact: true }).filter({ has: page.locator("[data-chip-time]") });
          await popover.waitFor();
          await popover.getByRole("button", { name: "Move the clock on 10 minutes", exact: true }).click();
          const notice = page.getByText("Blessed ended on Thorn.", { exact: true }).first();
          if (await shows(notice)) {
            const [a, b] = [await popover.boundingBox(), await notice.boundingBox()];
            if (a && b && a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height) {
              sweep.lines.push(`${sweep.at} tm-popover-notice: the clock popover ${JSON.stringify(a)} and the expiry notice ${JSON.stringify(b)} overlap`);
              await shots.take(page, `alignment-${sweep.at}-tm-popover-notice`);
            }
          } else await sweep.missing(page, "tm-popover-notice", "the step showed no expiry notice");
          await page.keyboard.press("Escape");
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.stopClock().catch(() => {});
    }
    assert.deepEqual(lines, [], "The clock popover and the expiry notice overlap");
  });

  test(`ck-e. daylight: the Light group with Time of day and its help with the clock shown, hidden and stopped, and the Time panel's Dawn and dusk row open, refused and asking, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const lines: string[] = [];
    const before = dmSocket.state?.scenes[run.sceneId]?.vision;
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(atName(at));
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await daylightScreens(sweep, page);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { vision: { on: before?.on === true, light: before?.light ?? "bright", byClock: false } } }).catch(() => {});
      await ops.stopClock().catch(() => {});
    }
    assert.deepEqual(lines, [], "Time of day's or Dawn and dusk's screen out of line");
  });
}

/**
 * Daylight's screens at one size (docs/design/design-v1-calendar-c2c3.md 9): the Light group of the
 * scene settings with Time of day chosen, its help with the clock shown, hidden and stopped, and the
 * Time panel's Dawn and dusk row open, then refused under its field. Party vision is on for the scene
 * and the clock starts at 8:00 AM, and the test puts both back after.
 */
async function daylightScreens(sweep: Sweep, page: Page): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  await ops.stopClock();
  await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { vision: { on: true, light: "bright", byClock: true } } });
  await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });
  const scenes = await openDmPanel(page, "Scenes");
  const light = sceneGroup(scenes, "Light and weather");
  await light.getByRole("radio", { name: "Time of day", exact: true }).waitFor();
  const help = (words: string) => light.getByText(words, { exact: false }).first().waitFor();
  await help("It is Bright now.");
  await light.scrollIntoViewIfNeeded();
  await sweep.measure(page, "dl-light", light);
  await ops.send({ t: "clock.update", shown: false });
  await help("they see the light change");
  await sweep.measure(page, "dl-light-hidden", light);
  await ops.send({ t: "clock.stop" });
  await help("The clock is stopped");
  await sweep.measure(page, "dl-light-stopped", light);
  await ops.send({ t: "clock.start", id: uuidv7(), at: 8 * 3_600, shown: true, calendar: { kind: "days" } });

  await closeSheets(page);
  const panel = await openPanel(page, "Time");
  const row = panel.getByRole("heading", { name: "Dawn and dusk", exact: true }).locator("xpath=ancestor::section[1]");
  await row.getByRole("button", { name: "Change", exact: true }).click();
  await row.getByLabel("Dawn", { exact: true }).waitFor();
  await row.scrollIntoViewIfNeeded();
  await sweep.measure(page, "dl-dawn-dusk-open", row);
  await row.getByLabel("Dawn", { exact: true }).fill("11:01");
  await row.getByRole("button", { name: "Save", exact: true }).click();
  await row.getByText("Pick a dawn from 12:00 AM to 11:00 AM.", { exact: true }).waitFor();
  await sweep.measure(page, "dl-dawn-dusk-refused", row);
  // With a time changed, Cancel asks first, in the row's own place.
  await pressSettled();
  await row.getByRole("button", { name: "Cancel", exact: true }).click();
  await row.getByText("Throw away your changes?", { exact: true }).waitFor();
  await sweep.measure(page, "dl-dawn-dusk-asks", row);
  await pressSettled();
  await row.getByRole("button", { name: "Discard", exact: true }).click();
  await row.getByRole("button", { name: "Change", exact: true }).waitFor();
}

/** The Conditions section of an open character page. */
function conditionsSection(panel: Locator): Locator {
  return panel.locator('xpath=.//section[*[self::h3 or self::h4][normalize-space()="Conditions"] or *[not(self::section)]/*[self::h3 or self::h4][normalize-space()="Conditions"]]');
}

/**
 * Whether every select in `scope` shows a whole name. A native select cannot wrap a name, so a box
 * narrower than the name, its padding, its border and the picker's arrow cuts it, as the Duration
 * select cut "Other length of time" (the calfix lane). Each select is checked with its longest
 * option chosen (`longest`) or with the one it shows. A name that does not fit is a line.
 * SELECT_ARROW_PX is the room Chrome keeps at a select's end, found by drawing one narrower and narrower.
 */
const SELECT_ARROW_PX = 13;

type SelectEl = {
  options: ArrayLike<{ textContent: string | null; value: string }>;
  selectedOptions: ArrayLike<{ textContent: string | null }>;
  clientWidth: number;
  getAttribute(n: string): string | null;
  ownerDocument: {
    createElement(tag: string): { getContext(kind: string): { font: string; measureText(text: string): { width: number } } };
    defaultView: { getComputedStyle(e: unknown): { font: string; paddingLeft: string; paddingRight: string } };
  };
};

async function selectNameLines(sweep: Sweep, scope: Locator, screen: string, longest: boolean): Promise<string[]> {
  const lines: string[] = [];
  // Only the selects whose names the app words: the creature's select lists the table's own names, which no layout can make fit.
  const selects = scope.locator('select:visible[aria-label="Duration"], select:visible[aria-label="Unit"]');
  for (let i = 0; i < (await selects.count()); i++) {
    const select = selects.nth(i);
    if (longest) {
      const pick = await select.evaluate((el) => {
        const e = el as unknown as SelectEl;
        const ctx = e.ownerDocument.createElement("canvas").getContext("2d");
        ctx.font = e.ownerDocument.defaultView.getComputedStyle(el).font;
        let best = { value: "", width: -1 };
        for (const o of Array.from(e.options)) {
          const width = ctx.measureText((o.textContent ?? "").trim()).width;
          if (width > best.width) best = { value: o.value, width };
        }
        return best.value;
      });
      await select.selectOption(pick);
    }
    const fit = await select.evaluate((el) => {
      const e = el as unknown as SelectEl;
      const css = e.ownerDocument.defaultView.getComputedStyle(el);
      const ctx = e.ownerDocument.createElement("canvas").getContext("2d");
      ctx.font = css.font;
      const name = (e.selectedOptions[0]?.textContent ?? "").trim();
      return { name, label: e.getAttribute("aria-label"), words: ctx.measureText(name).width, room: e.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) };
    });
    if (fit.words + SELECT_ARROW_PX > fit.room) lines.push(`${sweep.at} ${screen}: select "${fit.label}" cuts "${fit.name}", ${fit.words.toFixed(1)} px of words in ${(fit.room - SELECT_ARROW_PX).toFixed(1)} px`);
  }
  return lines;
}

/**
 * Time spans' screens at one size (docs/design/design-v1-calendar-c2c3.md 9) on Thorn's page, for
 * the DM or for Pat: the add form with its Duration select holding the spans and the Other row
 * refused under its field, then the Conditions list with a span read outside a fight and in one.
 * The clock is already running and Thorn holds no effect.
 */
async function timedScreens(sweep: Sweep, page: Page, who: "dm" | "pat"): Promise<void> {
  const root = who === "dm" ? "tm-dm" : "tm-pat";
  await closeSheets(page);
  await escapeAll(page);
  const panel = await thornsPage(page);
  const section = conditionsSection(panel);
  const add = section.getByRole("button", { name: "Add a condition", exact: true });
  if (!(await showsWithin(add, 5_000))) await shots.take(page, `alignment-${sweep.at}-${root}-no-add`);
  await add.click();
  await section.getByRole("button", { name: /Blessed/ }).first().click();
  const duration = section.getByRole("combobox", { name: "Duration", exact: true });
  await duration.selectOption({ label: "Other length of time" });
  await section.getByRole("textbox", { name: "Length", exact: true }).fill("0");
  await section.getByRole("button", { name: "Add", exact: true }).click();
  await section.getByText("Pick a length from 1 minute to 365 days.", { exact: true }).waitFor();
  await sweep.measure(page, `${root}-form`, section);
  // Other's name as it shows, then Duration and Unit with their longest option chosen.
  await sweep.add(page, `${root}-form`, await selectNameLines(sweep, section, `${root}-form`, false));
  await sweep.add(page, `${root}-form-longest`, await selectNameLines(sweep, section, `${root}-form-longest`, true));
  await sweep.measure(page, `${root}-form-longest`, section);
  // A length was chosen, so Back asks before it throws that away.
  await pressSettled();
  await section.getByRole("button", { name: "Back", exact: true }).click();
  await section.getByText("Throw away your changes?", { exact: true }).waitFor();
  await sweep.measure(page, `${root}-form-asks`, section);
  await pressSettled();
  await section.getByRole("button", { name: "Discard", exact: true }).click();

  await ops.send({ t: "actor.effect.add", target: { characterId: run.ids.thornChar }, effect: { id: uuidv7(), key: "blessed", duration: { mode: "span", seconds: 3_600 } } });
  await section.getByText(/^Lasts 1 hour, to /).first().waitFor();
  await sweep.measure(page, `${root}-row`, section);
  if (who === "dm" && !dmSocket.state?.encounter) {
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), characterId: run.ids.thornChar, value: 12 }] });
    await ops.send({ t: "encounter.next" });
    await section.getByText(/^Lasts 1 hour, to the start of round /).first().waitFor();
    await sweep.measure(page, "tm-dm-row-fight", section);
    await ops.send({ t: "encounter.end" });
  }
  for (const effect of dmSocket.state?.characters[run.ids.thornChar]?.actor.effects ?? []) {
    if (effect.ends) await ops.send({ t: "actor.effect.remove", target: { characterId: run.ids.thornChar }, effectId: effect.id });
  }
}

/** The table display's date and time chip at the display's own text size (3.5), on a page paired like a TV is. */
async function displayChipScreen(sweep: Sweep, scale: number): Promise<void> {
  const res = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/display/code`, { headers: { Origin: server.origin } });
  const { code } = (await res.json()) as { code: string };
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await context.addInitScript((size) => {
      localStorage.setItem("rvtt.display.date", "on");
      localStorage.setItem("rvtt.displayUiScale", size);
    }, String(scale));
    const tv = await context.newPage();
    tv.setDefaultTimeout(10_000);
    await tv.goto(`${server.origin}/display`);
    await tv.getByLabel("Code from the DM's screen").fill(code);
    await tv.getByRole("button", { name: "Connect" }).click();
    await tv.locator(".konvajs-content").waitFor();
    await sweep.measure(tv, "tm-display-chip", tv.getByRole("status", { name: /^Time: / }));
  } finally {
    await context.close();
  }
}

/** The fold stores of the surfaces that fold (client/lib/folds.ts), cleared so each size starts as a device that never tapped one. */
const FOLD_KEYS = ["rvtt.soundFolds", "rvtt.dmPanelFolds", "rvtt.thisDeviceFolds", "rvtt.sceneSettingsFolds", "rvtt.featureFolds", "rvtt.roomSettingsFolds", "rvtt.membersFolds"];

async function forgetFolds(page: Page): Promise<void> {
  if (!page.url().startsWith(server.origin)) return;
  await page.evaluate((keys) => {
    for (const key of keys) localStorage.removeItem(key);
  }, FOLD_KEYS);
}

/** Taps every fold of a panel's groups until each is `open`, as the DM's own taps would. */
async function setFolds(panel: Locator, open: boolean, skip: readonly string[] = []): Promise<void> {
  const folds = panel.locator('button[data-kind="openLine"]');
  for (let i = 0; i < (await folds.count()); i++) {
    const fold = folds.nth(i);
    const name = ((await fold.locator("[data-words]").first().textContent()) ?? "").trim();
    if (skip.includes(name) || !(await fold.isVisible())) continue;
    if ((await fold.getAttribute("aria-expanded")) !== String(open)) await fold.click();
  }
}

/** A map image with no walls on Explore, so Fog and vision says No walls while folded (docs/design/design-v1-scenes-reorg.md 3, D-261102-932). Made once for the file. */
let caveId: string | null = null;

async function caveScene(): Promise<string> {
  if (caveId) return caveId;
  const data = await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: 70, g: 60, b: 50 } } }).png().toBuffer();
  const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=map`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
  assert.ok(res.ok(), `the upload answered ${res.status()}`);
  const map = (await res.json()) as { id: string; width: number; height: number };
  const id = uuidv7();
  await ops.send({ t: "scene.create", scene: { id, name: "Open cave", bounds: { w: 10, h: 8 }, background: "#2b2b31", fogEnabled: true, autoWalls: "off", blockMovement: false, vision: { on: true, light: "bright" } } });
  await ops.send({ t: "scene.setMap", sceneId: id, map: { assetId: map.id, widthPx: map.width, heightPx: map.height, cellPx: 50, originPx: { x: 0, y: 0 } } });
  caveId = id;
  return id;
}

/**
 * The panel groups' and the Scenes reorganization's roots
 * (docs/design/design-v1-panel-groups.md 11, docs/design/design-v1-scenes-reorg.md 13),
 * which the sizes' sweep never reaches, at FU30_AT's sizes. Each root is
 * measured in the dark theme and again in the light one, and its groups'
 * names are held to one edge with whole summaries uncut beside their names.
 * Each size starts from no stored folds. The theme turns as a choice made in
 * another window does (lib/scheme.ts), so the page loads once a size: the
 * three steps' loads stay inside the snapshot budget a minute gives one
 * address. A session of its own per step.
 */
export function panelGroupTests(): void {
  async function theme(page: Page, choice: "dark" | "light"): Promise<void> {
    await page.evaluate((value) => {
      localStorage.setItem("rvtt.theme", value);
      dispatchEvent(new StorageEvent("storage", { key: "rvtt.theme", newValue: value }));
    }, choice);
    await waitFor(`the ${choice} theme`, () => page.evaluate((value) => (document.documentElement.style.colorScheme === value ? true : null), choice), 5_000);
  }

  /** Measures a root in both themes and holds its groups to one edge, and where `whole`, what each shut one says whole within its line. */
  async function groups(sweep: Sweep, page: Page, screen: string, root: Locator, measured: Locator = root, whole = true): Promise<void> {
    for (const choice of ["dark", "light"] as const) {
      await theme(page, choice);
      const at = `${screen}${choice === "light" ? "-light" : ""}`;
      const before = sweep.lines.length;
      await sweep.measure(page, at, measured);
      // The disabled look check holds words to dark's textDisabled (helpers/alignment.ts), so in light it is left out: light's differs by design.
      if (choice === "light") sweep.lines.splice(before, sweep.lines.length - before, ...sweep.lines.slice(before).filter((line) => !line.includes(": disabled look,")));
      await sweep.add(page, at, [...(await groupNameEdges(root, sweep.at, at)), ...(whole ? (await groupOverflowLines(root, sweep.at, at)).lines : [])]);
    }
    await theme(page, "dark");
  }

  test(`pg-a. Time with no clock, with a clock and Other amount open, and Sound playing, paused, with nothing playing and its Library link, Up next and On this device folded and open, and with the server's switch off, dark and light, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    await soundsReady();
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`pg-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await forgetFolds(page);
        await ops.stopClock();
        await ops.send({ t: "sound.stopAll" });
        await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
        await waitFor("the DM's snapshot", () => dmSocket.state);
        try {
          // Neither panel has groups, so their roots are held to the sweep's rules alone (groups with `whole` off).
          const time = await openPanel(page, "Time");
          await time.getByRole("button", { name: "Start the clock", exact: true }).waitFor();
          await groups(sweep, page, "pg-time-no-clock", time, time, false);
          await ops.send({ t: "clock.start", id: uuidv7(), at: 2 * 86_400 + 20 * 3_600, shown: false, calendar: { kind: "days" } });
          await time.getByRole("button", { name: "Set the date and time…", exact: true }).waitFor();
          await groups(sweep, page, "pg-time-clock", time, time, false);
          await shots.take(page, `alignment-${sweep.at}-pg-time-clock`);
          await time.getByRole("button", { name: "Other amount", exact: true }).click();
          await time.getByRole("textbox", { name: "Amount", exact: true }).waitFor();
          await groups(sweep, page, "pg-time-other-amount", time, time, false);

          // Nothing playing: the idle line, with Library as its link (docs/design/design-v1-sound-layout.md 4.2).
          const sound = await openPanel(page, "Sound");
          await sound.locator("[data-music-idle]").waitFor();
          if ((await libraryLink(sound).count()) !== 1) sweep.lines.push(`${sweep.at} pg-sound-nothing: the idle line has no Library link`);
          await groups(sweep, page, "pg-sound-nothing", sound, sound, false);

          await soundPlaying();
          await sound.locator("[data-music-track]").waitFor();
          const upNext = sound.getByRole("button", { name: /^Up next/ });
          if ((await upNext.getAttribute("aria-expanded")) !== "false") sweep.lines.push(`${sweep.at} pg-sound-playing: Up next is not folded at the start`);
          await groups(sweep, page, "pg-sound-playing", sound, sound, false);
          await shots.take(page, `alignment-${sweep.at}-pg-sound-playing`);
          await upNext.click();
          await sound.getByRole("list", { name: "Up next" }).waitFor();
          await groups(sweep, page, "pg-sound-upnext-open", sound, sound, false);
          await upNext.click();
          const device = foldLine(sound, "On this device");
          if ((await device.getAttribute("aria-expanded")) !== "false") sweep.lines.push(`${sweep.at} pg-sound-playing: On this device is not folded at the start`);
          await openGroup(sound, "On this device");
          await groups(sweep, page, "pg-sound-device-open", sound, sound, false);
          await device.click();

          await ops.send({ t: "music.pause" });
          await sound.locator("[data-music-now]").getByRole("button", { name: "Play", exact: true }).waitFor();
          await groups(sweep, page, "pg-sound-paused", sound, sound, false);
          await ops.send({ t: "sound.stopAll" });

          // The switch as a page load reads it.
          await page.route("**/api/config", async (route) => {
            const res = await route.fetch();
            await route.fulfill({ response: res, json: { ...(await res.json()), roomSound: false } });
          });
          try {
            await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
            const off = await openPanel(page, "Sound");
            await off.getByText(/^This server doesn't offer sound files\./).waitFor();
            await groups(sweep, page, "pg-sound-switch-off", off, off, false);
          } finally {
            await page.unroute("**/api/config");
          }
        } finally {
          await ops.send({ t: "clock.stop" }).catch(() => {});
          await ops.send({ t: "sound.stopAll" }).catch(() => {});
          await forgetFolds(page);
          await closeSheets(page);
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "Time or Sound out of line");
    withinSnapshotBudget("pg-a");
  });

  /**
   * The server's answer as one with turn alerts on (docs/design/design-v1-turn-alerts.md 1), so This device holds its Turn alerts
   * group (D-261128-232) whatever the sweep's server runs with. Its key is never used: a DM's device stores no row.
   */
  const offeringTurnAlerts = new WeakSet<Page>();
  async function offerTurnAlerts(page: Page): Promise<void> {
    if (offeringTurnAlerts.has(page)) return;
    offeringTurnAlerts.add(page);
    await page.route("**/api/config", async (route) => {
      const res = await route.fetch();
      const config = (await res.json()) as Record<string, unknown>;
      await route.fulfill({ response: res, json: { ...config, turnAlerts: config.turnAlerts ?? { key: `B${"A".repeat(86)}` } } });
    });
  }

  test(`pg-b. the DM panel with a join request over its folded groups and every group open, This device folded and open, its Turn alerts group with the DM's help and then blocked, its Features page folded and open and its Weather section holding its way back, dark and light, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const lines: string[] = [];
    const headers = { Origin: server.origin };
    const mode = await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join-mode`, { headers, data: { mode: "ask" } });
    assert.ok(mode.ok(), `the join mode answered ${mode.status()}`);
    // One ask for the whole step: Join requests stands first while it waits, drawn as a group that never folds (6.1, D-261102-758).
    const asker = await playwrightRequest.newContext({ extraHTTPHeaders: headers });
    const ask = await asker.post(`${server.origin}/api/rooms/${run.roomId}/join-requests`, { data: { name: "Quinn", color: "#8e4ec6" } });
    assert.equal(ask.status(), 201, `the ask answered ${ask.status()}`);
    const requestId = ((await ask.json()) as { requestId: string }).requestId;
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`pg-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await offerTurnAlerts(page);
        await forgetFolds(page);
        await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
        await waitFor("the DM's snapshot", () => dmSocket.state);
        try {
          const panel = await openDmPanel(page, "DM");
          await panel.getByRole("group", { name: "Join request from Quinn" }).waitFor();
          await dismissToasts(page);
          await groups(sweep, page, "pg-dm-start", panel);
          await setFolds(panel, false);
          await groups(sweep, page, "pg-dm-folded", panel);
          await shots.take(page, `alignment-${sweep.at}-pg-dm-folded`);
          await setFolds(panel, true);
          await groups(sweep, page, "pg-dm-open", panel);
          await closeSheets(page);
          await escapeAll(page);
          const menu = await openMenu(page);
          const back = page.getByRole("button", { name: /^Back to Menu/ });
          if (await visible(back)) await back.click();
          await menu.getByRole("button", { name: /^This device/ }).click();
          await foldLine(menu, "Theme").waitFor();
          await groups(sweep, page, "pg-device-start", menu);
          await setFolds(menu, false);
          await groups(sweep, page, "pg-device-folded", menu);
          await shots.take(page, `alignment-${sweep.at}-pg-device-folded`);
          // Rolls opens with the rest: its dice set's tiles share one border and padding, the die in the flow (docs/design/design-v1-polish-pass.md 3.6).
          await setFolds(menu, true);
          await menu.locator("[data-dice-set]").first().waitFor();
          await menu.getByText("As the DM you get no alerts here. They come in rooms where you play.", { exact: false }).waitFor();
          await groups(sweep, page, "pg-device-open", menu);
          // ta-a: Alert me on my turn with notifications blocked for the site, the longest line under its switch, in the warning color.
          await page.evaluate(() => {
            Object.defineProperty(Notification, "permission", { configurable: true, get: () => "denied" });
            document.dispatchEvent(new Event("visibilitychange"));
          });
          await menu.locator("[data-turn-alerts-line]").waitFor();
          await groups(sweep, page, "pg-device-turn-alerts-blocked", menu);
          await shots.take(page, `alignment-${sweep.at}-pg-device-turn-alerts-blocked`);
          // ft-1: This device's Features page (docs/design/design-v1-features.md 5), folded as a size starts and every group open, then the line in Map that shows Weather again.
          await menu.getByRole("button", { name: /^Features/ }).click();
          await menu.getByText("Find a part", { exact: true }).waitFor();
          await groups(sweep, page, "pg-features-start", menu);
          await setFolds(menu, true);
          await groups(sweep, page, "pg-features-open", menu);
          await shots.take(page, `alignment-${sweep.at}-pg-features-open`);
          await menu.getByRole("switch", { name: "Weather", exact: true }).click();
          await page.getByRole("button", { name: /^Back to This device/ }).click();
          await menu.getByRole("group", { name: "Hidden on this device" }).getByRole("button", { name: "Show Weather" }).waitFor();
          await groups(sweep, page, "pg-device-weather-hidden", menu);
          await menu.getByRole("group", { name: "Hidden on this device" }).getByRole("button", { name: "Show Weather" }).click();
          await menu.locator('[data-search="menu.this-device.weather.mode"]').waitFor();
          if (await visible(back)) await back.click();
        } finally {
          await forgetFolds(page);
          await closeSheets(page);
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await asker.delete(`${server.origin}/api/rooms/${run.roomId}/join-requests/${requestId}`).catch(() => {});
      await asker.dispose();
      await dmContext.request.post(`${server.origin}/api/rooms/${run.roomId}/join-mode`, { headers, data: { mode: "password" } }).catch(() => {});
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "the DM panel, This device or its Features page out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("pg-b");
  });

  test(`pg-c. Scenes with nothing stored, and Fog and vision folded with its No walls tag, dark and light, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const cave = await caveScene();
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`pg-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await forgetFolds(page);
        await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
        await waitFor("the DM's snapshot", () => dmSocket.state);
        try {
          const panel = await openDmPanel(page, "Scenes");
          // The DM's own scene is kept over a reload, so the cave is shown once per page kind.
          if (dmSocket.you?.sceneId !== cave) await viewScene(panel, cave);
          // Scenes' groups show their whole summaries, as the DM panel's and This device's do (docs/design/design-v1-polish-pass.md 3.1), so they are held to it too.
          await groups(sweep, page, "pg-scenes-start", panel, panel.locator("[data-panel-group] > div:first-child"));
          const fog = sceneGroupFold(panel, "Fog and vision");
          if ((await fog.getAttribute("aria-expanded")) === "true") await fog.click();
          const vision = sceneGroup(panel, "Fog and vision");
          const tag = vision.getByText(/^No walls · /).filter({ visible: true });
          if (!(await shows(tag))) await sweep.missing(page, "pg-scenes-no-walls", "Fog and vision folded on a map with no walls did not say so");
          else {
            await vision.scrollIntoViewIfNeeded();
            await groups(sweep, page, "pg-scenes-no-walls", panel, vision);
            await shots.take(page, `alignment-${sweep.at}-pg-scenes-no-walls`);
          }
          // pe1: the scenes list in live play 31 lane A's state, the DM on the cave and the players elsewhere, three rows or more, so the chosen row's accent frame stands in a column the edge check reads (3.10, D-261106-217).
          const list = panel.getByRole("heading", { name: "All scenes", exact: true }).locator("xpath=ancestor::*[@data-together][1]");
          if ((await list.locator('li [aria-current="true"]').count()) !== 1 || (await list.locator("li").count()) < 3) sweep.lines.push(`${sweep.at} pg-scenes-list: the list has no chosen row among three or more`);
          await list.scrollIntoViewIfNeeded();
          await groups(sweep, page, "pg-scenes-list", list, list, false);
          // A scene's row is as high as its own words, so one whose kind and size take two lines is higher than the rest.
          sweep.lines.splice(0, sweep.lines.length, ...sweep.lines.filter((line) => !/ pg-scenes-list\S*: kind-height [\d.]+ px, ul "/.test(line)));
          await shots.take(page, `alignment-${sweep.at}-pg-scenes-list`);
        } finally {
          await forgetFolds(page);
          await closeSheets(page);
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) {
        await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
        await viewScene(await openDmPanel(dm, "Scenes"), run.sceneId).catch(() => {});
        await escapeAll(dm);
      }
    }
    assert.deepEqual(lines, [], "Scenes' groups out of line");
    withinSnapshotBudget("pg-c");
  });

  /*
   * pe1: the swatch rows that stand in a column of rows, flush with it
   * (docs/design/design-v1-polish-pass.md 3.8): the pin pane's Pin color
   * and the image picker's Icons tab's Disk color, whose rings stand in
   * the pane's and the dialog's padding. The pin is placed by the Pin tool,
   * as a DM's tap would, on a square clear of the room's tokens, and taken
   * away after each size. The picker opens from New character's Add image,
   * which makes nothing until it is saved.
   */
  test(`pg-d. the pin pane and the image picker's Icons tab, their swatches on the column's edge, dark and light, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`pg-${atName(at)}`);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
      await waitFor("the DM's snapshot", () => dmSocket.state);
      const pins = new Set(Object.keys(dmSocket.state?.pins ?? {}));
      try {
        await pickTool(page, "Pin");
        let cell: { x: number; y: number } | null = null;
        for (const c of [{ x: 7, y: 4 }, { x: 12, y: 8 }, { x: 3, y: 11 }]) if (!cell && (await canvasAt(page, c))) cell = c;
        if (!cell) await sweep.missing(page, "pg-pin-pane", "no clear square took the Pin tool's tap");
        else {
          await tapCell(page, cell);
          const pane = page.getByRole("dialog", { name: "Edit pin" });
          await pane.getByRole("radiogroup", { name: "Pin color" }).waitFor();
          await groups(sweep, page, "pg-pin-pane", pane, pane, false);
          await shots.take(page, `alignment-${sweep.at}-pg-pin-pane`);
          await page.keyboard.press("Escape");
          await pane.waitFor({ state: "detached" });
        }
        await pickTool(page, "Select");

        const characters = await openCharacters(page);
        await characters.getByRole("button", { name: "New character…", exact: true }).click();
        await characters.getByRole("button", { name: "Add image…", exact: true }).first().click();
        const picker = page.getByRole("dialog", { name: "Choose an image" });
        await picker.getByRole("radiogroup", { name: "Disk color" }).waitFor();
        if ((await picker.getByRole("tab", { name: "Icons", exact: true }).getAttribute("aria-selected")) !== "true") sweep.lines.push(`${sweep.at} pg-icons-tab: the picker opens on another tab than Icons`);
        // The tab's own panel: the source tabs above it are the picker's, not the polish pass's.
        await groups(sweep, page, "pg-icons-tab", picker, picker.getByRole("tabpanel"), false);
        // The source tabs on their own: on a phone they stand on one line, or in two rows of three, and Search the web reads Web (IMGPICK-TABS-1).
        await sweep.measure(page, "pg-picker-tabs", picker.getByRole("tablist", { name: "Where the image comes from" }));
        await shots.take(page, `alignment-${sweep.at}-pg-icons-tab`);
        await page.keyboard.press("Escape");
        await picker.waitFor({ state: "detached" });
      } finally {
        for (const id of Object.keys(dmSocket.state?.pins ?? {})) if (!pins.has(id)) await ops.send({ t: "pin.remove", pinId: id }).catch(() => {});
        await escapeAll(page);
        await closeSheets(page);
      }
      console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      lines.push(...sweep.lines);
    }
    if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    assert.deepEqual(lines, [], "the pin pane or the Icons tab out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("pg-d");
  });
}

/** The crypt of ms2-a: a map scene with a Day and a Night phase, made once for the run. */
let cryptId: string | null = null;

async function cryptScene(): Promise<string> {
  if (cryptId) return cryptId;
  const upload = async (rgb: [number, number, number]) => {
    const data = await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: rgb[0], g: rgb[1], b: rgb[2] } } }).png().toBuffer();
    const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=map`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
    assert.ok(res.ok(), `the upload answered ${res.status()}`);
    return (await res.json()) as { id: string; width: number; height: number };
  };
  const day = await upload([90, 80, 70]);
  const night = await upload([30, 34, 60]);
  const id = uuidv7();
  await ops.send({ t: "scene.create", scene: { id, name: "Crypt", bounds: { w: 10, h: 8 }, background: "#2b2b31", fogEnabled: true, autoWalls: "floor", blockMovement: true, vision: { on: false, light: "bright" } } });
  await ops.send({ t: "scene.setMap", sceneId: id, map: { assetId: day.id, widthPx: day.width, heightPx: day.height, cellPx: 50, originPx: { x: 0, y: 0 } } });
  await ops.send({
    t: "scene.update",
    sceneId: id,
    patch: {
      phases: [
        { id: uuidv7(), name: "Day", assetId: day.id, widthPx: day.width, heightPx: day.height },
        { id: uuidv7(), name: "Night", assetId: night.id, widthPx: night.width, heightPx: night.height, light: "dark" },
      ],
    },
  });
  cryptId = id;
  return id;
}

/** The crypt on hex rows (docs/design/design-v1-hex-grids.md section 8): its Grid shape, its Size row's hexes and its map's grid row on hexes. */
let hexCryptId: string | null = null;

async function hexCryptScene(crypt: string): Promise<string> {
  if (hexCryptId) return hexCryptId;
  const id = uuidv7();
  await ops.send({ t: "scene.duplicate", sceneId: crypt, newSceneId: id, name: "Hex crypt", include: { creatures: false, characters: false, fog: false, drawings: false } });
  await ops.send({ t: "scene.update", sceneId: id, patch: { gridShape: "hexRows" } });
  hexCryptId = id;
  return id;
}

/*
 * ms2-a: the scene settings page (docs/design/design-v1-map-discovery.md 8.4 and
 * 9), and every other page that shows the shared radio cards
 * (components/RadioCards.tsx), at FU30_AT's sizes. The page on
 * the players' scene as it opens, which starts the groups as 8.4 says,
 * with every group folded and with every group open, its map image's
 * question asked, then a map scene with two phases, one in edit. Then Room
 * settings whole, This device's Map detail and the DM panel's Show a
 * handout. Each size starts from no stored folds, as a device that never
 * folded a group.
 */
export function sceneSettingsTests(): void {
  /** "Players here" is a third line under the name, so the players' scene, the battle mat, is the higher row. No other row may be. */
  const playersRowIsHigher = (line: string): boolean => {
    const rows = / scene-settings\S*: kind-height [\d.]+ px, ul "[^"]*": li "Battle mat [^"]*" ([\d.]+) px \| li "Crypt [^"]*" ([\d.]+) px$/.exec(line);
    return rows !== null && Number(rows[1]) > Number(rows[2]);
  };

  test(`ms2-a. the scene settings page as it opens, every group folded and every group open, the map image's question, a map scene's phases with one in edit, Room settings, Members, This device's Map detail and Show a handout, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (docs/design/design-v1-map-discovery.md 8.4 and 9)`, async () => {
    await newDmSession();
    const crypt = await cryptScene();
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`ms2-${atName(at)}`);
      // A pair spends three of the session's snapshots, so the eight pairs take two sessions.
      await dmBudgetFor(3);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await forgetFolds(page);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      try {
        const panel = await openDmPanel(page, "Scenes");
        const name = panel.getByRole("textbox", { name: "Scene name" }).last();
        await name.waitFor();
        // Light and weather alone starts open, at every width.
        for (const group of SCENE_GROUP_NAMES) {
          const open = (await sceneGroupFold(panel, group).getAttribute("aria-expanded")) === "true";
          if (open !== (group === "Light and weather")) sweep.lines.push(`${sweep.at} scene-settings: ${group} starts ${open ? "open" : "folded"}`);
        }
        await name.scrollIntoViewIfNeeded();
        await sweep.measure(page, "scene-settings", panel);
        await sweep.add(page, "scene-settings", await groupNameEdges(panel, sweep.at, "scene-settings"));
        await shots.take(page, `alignment-${sweep.at}-scene-settings`);
        for (const group of SCENE_GROUP_NAMES) {
          const fold = sceneGroupFold(panel, group);
          if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
        }
        await sweep.measure(page, "scene-settings-folded", panel);
        await sweep.add(page, "scene-settings-folded", await groupNameEdges(panel, sweep.at, "scene-settings-folded"));
        // Each folded group's header with its summary, on the name's line or under it (docs/design/design-v1-design-pass.md 4.1).
        await sweep.measure(page, "scene-groups-folded", panel.locator("[data-panel-group] > div:first-child"));
        await shots.take(page, `alignment-${sweep.at}-scene-settings-folded`);
        for (const group of SCENE_GROUP_NAMES) await openSceneGroup(panel, group);
        await sweep.measure(page, "scene-settings-open", panel);
        // Light and weather (docs/design/design-v1-scenes-reorg.md 3 and 4.1): the light, then the weather's rows on a clear calm day, a clear day with a strong wind, heavy rain with its compass and the rules switch, and heavy fog's warning.
        const light = sceneGroup(panel, "Light and weather");
        const kind = light.getByRole("combobox", { name: "Weather", exact: true });
        try {
          for (const [label, patch] of [
            ["weather-clear-calm", null],
            ["weather-clear-wind", { kind: "clear", wind: "strong" }],
            ["weather-heavy-rain", { kind: "rain", heavy: true, wind: "strong", toward: 270 }],
            ["weather-heavy-fog", { kind: "fog", heavy: true, wind: "moderate" }],
          ] as const) {
            await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { weather: patch } });
            const want = patch?.kind ?? "clear";
            await waitFor(`${label} drawn`, async () => ((await kind.inputValue()) === want ? true : null));
            if (patch?.wind === "strong") await light.getByText("Direction", { exact: true }).first().waitFor();
            await light.scrollIntoViewIfNeeded();
            await sweep.measure(page, label, light);
            await shots.take(page, `alignment-${sweep.at}-${label}`);
          }
        } finally {
          await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { weather: null } });
        }
        // Scene sound (5) in its three states: none of its own, silent, and a playlist with a background sound.
        const lib = await soundsReady();
        const own = sceneGroup(panel, "Scene sound");
        const sceneName = dmSocket.state?.scenes[run.sceneId]?.name ?? "";
        try {
          for (const [label, sound, line] of [
            ["scene-sound-none", null, `${sceneName} has no sound of its own.`],
            ["scene-sound-silent", { music: null, loops: [] }, `${sceneName} is silent.`],
            ["scene-sound-set", { music: { playlistId: lib.playlist, repeat: "all", fade: 5 }, loops: [{ soundId: lib.loops[0]!, volume: 70 }] }, new RegExp(`^${sceneName}'s sound: `)],
          ] as const) {
            await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { sound } });
            await own.getByText(line, typeof line === "string" ? { exact: true } : undefined).waitFor();
            await own.scrollIntoViewIfNeeded();
            await sweep.measure(page, label, own);
          }
        } finally {
          await ops.send({ t: "scene.update", sceneId: run.sceneId, patch: { sound: null } });
        }
        // The players are on this scene, so its map image asks first, with the first map's fog choice.
        const map = sceneGroup(panel, "Map image");
        await map.getByRole("button", { name: "Add a map image…" }).click();
        await map.getByText(/^The players are on this scene\./).waitFor();
        await map.scrollIntoViewIfNeeded();
        await sweep.measure(page, "scene-map-image-ask", map);
        await shots.take(page, `alignment-${sweep.at}-map-image-ask`);
        await map.getByRole("button", { name: "Cancel", exact: true }).click();
        // A map scene: its image, phases, grid and counts, then a phase in edit.
        await viewScene(panel, crypt);
        await sweep.measure(page, "scene-settings-map", panel);
        await map.getByRole("button", { name: "Edit Night" }).click();
        await map.getByRole("textbox", { name: "Phase name" }).scrollIntoViewIfNeeded();
        await sweep.measure(page, "scene-map-phase-edit", map);
        await shots.take(page, `alignment-${sweep.at}-map-phase-edit`);
        // The button that opened the edit folds it again.
        await map.getByRole("button", { name: "Edit Night" }).click();
        await map.getByRole("textbox", { name: "Phase name" }).waitFor({ state: "detached" });
        await viewScene(panel, run.sceneId);
        await closeSheets(page);

        // The shared radio cards: Room settings as it opens and with every choice open, then This device's Map.
        const menu = await openMenu(page);
        // The page's header holds Back to Menu, outside a side panel's tab panel.
        const back = page.getByRole("button", { name: /^Back to Menu/ });
        if (await visible(back)) await back.click();
        await menu.getByRole("button", { name: /^Room settings/ }).click();
        await foldLine(menu, "Critical Hit damage").waitFor();
        await sweep.measure(page, "room-settings", menu);
        await unfoldAll(menu);
        await sweep.measure(page, "room-settings-open", menu);
        await back.click();
        // Members as it opens and with each of the DM's access tools open.
        await menu.getByRole("button", { name: /^Members/ }).click();
        await foldLine(menu, "Delete this room").waitFor();
        await sweep.measure(page, "members", menu);
        for (const fold of ["Player link", "Player password", "DM devices", "DM link", "Delete this room"]) await openGroup(menu, fold);
        await sweep.measure(page, "members-open", menu);
        await back.click();
        await menu.getByRole("button", { name: /^This device/ }).click();
        // Map: the images, animated maps and the weather (docs/design/design-v1-weather.md 12), each with its still reason's help under it.
        await openGroup(menu, "Map");
        const detail = foldPart(menu, "Map");
        await detail.scrollIntoViewIfNeeded();
        await sweep.measure(page, "this-device-map", detail);
        await back.click();
        await closeSheets(page);
        // Show a handout's dialog, whose Show to is the same cards.
        const dmPanel = await openDmPanel(page, "DM");
        await dmPanel.getByRole("button", { name: "Show a handout…", exact: true }).click();
        const handout = page.getByRole("dialog", { name: "Show a handout", exact: true });
        await handout.getByRole("group", { name: "Show to" }).scrollIntoViewIfNeeded();
        await sweep.measure(page, "show-a-handout", dialogBox(handout));
        await shots.take(page, `alignment-${sweep.at}-show-a-handout`);
        await handout.getByRole("button", { name: "Cancel", exact: true }).click();
        await closeSheets(page);
        // The Universal VTT import, whose Players see is the same cards, from a file written as maps.e2e.ts writes one: its open window is a portal that lets light through, so both of the dialog's named choices show.
        const keep = await sharp({ create: { width: 500, height: 400, channels: 3, background: { r: 150, g: 140, b: 120 } } }).png().toBuffer();
        const portal = (a: { x: number; y: number }, b: { x: number; y: number }, closed: boolean) => ({ position: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, bounds: [a, b], rotation: 0, closed, freestanding: false });
        const uvtt = {
          format: 0.3,
          resolution: { map_origin: { x: 0.5, y: 0.5 }, map_size: { x: 10, y: 8 }, pixels_per_grid: 50 },
          line_of_sight: [[{ x: 1, y: 1 }, { x: 9, y: 1 }, { x: 9, y: 7 }, { x: 1, y: 7 }, { x: 1, y: 1 }]],
          objects_line_of_sight: [],
          portals: [portal({ x: 4, y: 1 }, { x: 5, y: 1 }, true), portal({ x: 6, y: 7 }, { x: 7, y: 7 }, false)],
          environment: { baked_lighting: true, ambient_light: "ffffffff" },
          lights: [{ position: { x: 5.5, y: 4.5 }, range: 4, intensity: 1, color: "ffeccd8b", shadows: true }],
          image: keep.toString("base64"),
        };
        const scenes = await openDmPanel(page, "Scenes");
        await (await newSceneFromVtt(scenes)).setInputFiles({ name: "Sunken_keep.dd2vtt", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(uvtt)) });
        const importer = page.getByRole("dialog", { name: "Import a Universal VTT map" });
        await importer.getByRole("radiogroup", { name: "Players see", exact: true }).waitFor({ timeout: 30_000 });
        await importer.getByText("Portals that don't block light import as", { exact: true }).waitFor();
        await sweep.measure(page, "uvtt-import", importer);
        await shots.take(page, `alignment-${sweep.at}-uvtt-import`);
        await page.keyboard.press("Escape");
        await importer.waitFor({ state: "detached" });
        await closeSheets(page);
        // The table display's pairing page, in a page of its own at this size. It takes no interface size, so 130% draws as 100%.
        const tv = await page.context().newPage();
        try {
          await tv.setViewportSize({ width: at.size.width, height: at.size.height });
          await tv.goto(`${server.origin}/display`);
          const pairing = tv.locator("section").filter({ has: tv.getByLabel("Code from the DM's screen", { exact: true }) });
          await pairing.waitFor();
          await sweep.measure(tv, "display-pair", pairing);
          await shots.take(tv, `alignment-${sweep.at}-display-pair`);
        } finally {
          await tv.close();
        }
      } finally {
        // The page's own scene goes with it: the next size opens the room anew on the players' scene.
        await forgetFolds(page);
        await escapeAll(page);
      }
      console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      lines.push(...sweep.lines.filter((line) => !playersRowIsHigher(line)));
    }
    assert.deepEqual(lines, [], "the scene settings page or the radio cards out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("ms2-a");
  });

  /*
   * hx4-a: a hex scene's settings (docs/design/design-v1-hex-grids.md section 8),
   * the crypt's map on hex rows, every group open: Grid shape, the Size row
   * in feet steps with the hexes it holds, and Find the grid and counting
   * off with their reasons. Then Room settings, which name squares or hexes
   * once the room holds a hex scene. A session of its own, since ms2-a's
   * scene switches fill one session's snapshot budget.
   */
  test(`hx4-a. a hex scene's settings, every group open, and Room settings in a room with hexes, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (docs/design/design-v1-hex-grids.md section 8)`, async () => {
    await newDmSession();
    const hexCrypt = await hexCryptScene(await cryptScene());
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`hx4-${atName(at)}`);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      try {
        const panel = await openDmPanel(page, "Scenes");
        await viewScene(panel, hexCrypt);
        for (const group of SCENE_GROUP_NAMES) await openSceneGroup(panel, group);
        const map = sceneGroup(panel, "Grid");
        await map.getByRole("radiogroup", { name: "Grid shape", exact: true }).scrollIntoViewIfNeeded();
        await sweep.measure(page, "scene-settings-hex", map);
        await sweep.measure(page, "scene-size-hex", sceneGroup(panel, "Size and view"));
        await shots.take(page, `alignment-${sweep.at}-scene-settings-hex`);
        await closeSheets(page);
        const menu = await openMenu(page);
        const back = page.getByRole("button", { name: /^Back to Menu/ });
        if (await visible(back)) await back.click();
        await menu.getByRole("button", { name: /^Room settings/ }).click();
        await menu.getByText("Feet per square or hex", { exact: true }).waitFor();
        await unfoldAll(menu);
        await sweep.measure(page, "room-settings-hex", menu);
        await back.click();
        await closeSheets(page);
      } finally {
        await forgetFolds(page);
        await escapeAll(page);
      }
      console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      lines.push(...sweep.lines);
    }
    // Later sweeps start on the players' scene.
    const page = await dmPageFor(FU30_AT.at(-1)!.size);
    await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
    await escapeAll(page);
    assert.deepEqual(lines, [], "a hex scene's settings or Room settings out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("hx4-a");
  });
  floorsRootTests();
  floorLinkBuildTests();
  floorPillTests();
  floorMarkerTests();
  floorMarkerIsoTests();
  hiddenHomesTests();
}

/** A computer and the two upright phones, each at 100% and 130% (docs/design/design-v1-features.md 12). */
const HOMES_AT: Pair[] = ["1440x900", "390x844", "320x568"].flatMap((name) => followupScales(name).map((scale) => ({ size: sizeNamed(name), scale })));

/** The DM's parts whose ways back stand in the homes FT-C placed, hidden on this device. */
const HOMES_HIDDEN = { floors: false, weather: false, builder: false, dungeon: false, tableDisplay: false, companions: false, ddb: false };

/**
 * The homes FT-C placed (docs/design/design-v1-features.md 6, 12), each
 * with its Hidden on this device line, as the DM sees them with the parts
 * they hold hidden: the foot of the scene settings, the New scene form,
 * the foot of the DM panel, and on Thorn's page the place of Companions
 * and the stat block's row beside Edit. A sync record makes Thorn hold
 * D&D Beyond, so its line names it.
 */
function hiddenHomesTests(): void {
  test(`ftc-a. the homes with their Hidden on this device line: the scene settings, New scene, the DM panel, and Thorn's Companions and stat block, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (docs/design/design-v1-features.md 12)`, async () => {
    await newDmSession();
    const lines: string[] = [];
    let before: NonNullable<typeof dmSocket.state>["characters"][string] | null = null;
    try {
      for (const at of HOMES_AT) {
        const sweep = new Sweep(`ftc-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        if (!before) {
          // A stat block with a sync record, so its row holds Edit and the line where Re-sync stood.
          before = dmSocket.state!.characters[run.ids.thornChar]!;
          await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { ddbSync: { from: "12345678", base: {}, rolls: {} }, ...(before.stats ? {} : { stats: { abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } } }) } });
          await waitFor("Thorn's block and sync record", () => (dmSocket.state?.characters[run.ids.thornChar]?.ddbSync && dmSocket.state.characters[run.ids.thornChar]?.stats ? true : null));
        }
        const line = (scope: Locator, show: string) => scope.getByRole("group", { name: "Hidden on this device" }).filter({ has: page.getByRole("button", { name: show }) });
        // Each home's line, measured where it stands, or a screen missing.
        const measureLine = async (screen: string, found: Locator, root: Locator, why: string) => {
          if (!(await shows(found))) return sweep.missing(page, screen, why);
          await found.scrollIntoViewIfNeeded();
          await sweep.measure(page, screen, root);
        };
        await setDmParts(page, HOMES_HIDDEN);
        try {
          const scenes = await openDmPanel(page, "Scenes");
          const settings = line(scenes, "Show Floors");
          await measureLine("ftc-scene-settings", settings, settings, "the scene settings held no line with Floors hidden");
          const form = await openNewScene(scenes);
          await measureLine("ftc-new-scene", line(form, "Show Dungeon generator and Map builder"), form, "New scene held no line with Map builder and Dungeon generator hidden");
          await closeSheets(page);
          await escapeAll(page);
          const dmPanel = await openDmPanel(page, "DM");
          const display = line(dmPanel, "Show Table display");
          await measureLine("ftc-dm-panel", display, display, "the DM panel held no line with Table display hidden");
          await closeSheets(page);
          await escapeAll(page);
          const thorn = await thornsPage(page);
          const companions = line(thorn, "Show Companions");
          await measureLine("ftc-companions", companions, companions, "Thorn's page held no line in place of Companions");
          await openGroup(thorn, "Stat block");
          const ddb = line(thorn, "Show D&D Beyond");
          // The row beside Edit, the line wrapping in it.
          await measureLine("ftc-stat-block", ddb, ddb.locator("xpath=.."), "Thorn's stat block held no line in place of Re-sync");
        } finally {
          await setDmParts(page, null);
          await closeSheets(page);
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      const was = before as NonNullable<typeof dmSocket.state>["characters"][string] | null;
      if (was) await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { ddbSync: null, ...(was.stats ? {} : { stats: null, actor: { initBonus: was.actor.initBonus, passivePerception: was.actor.passivePerception } }) } });
    }
    assert.deepEqual(lines, [], "a home's Hidden on this device line out of line, or missing");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("ftc-a");
  });
}

/*
 * flr-a: the screens of several floors (docs/design/design-v1-floors.md 13),
 * measured at FU30_AT's sizes through the roots the contract names
 * (client/features/floors/ids.ts): the Floors group folded and open, a
 * floor's page on the top floor and on the lowest, which has no height row,
 * the top bar's Floor button with its Floors menu or the Menu panel's Floor
 * row where the bar folds it, Move to floor's list in a token's bar, and the
 * DM menu on a floor of the players' scene they have not reached. The
 * Viewing notice is a player's, so it is measured in the lane that draws
 * it (floors-view.e2e.ts).
 * Tower is a scene of its own, deleted at the end, so no other step of the
 * file sees the Floor button.
 */
function floorsRootTests(): void {
  test(`flr-a. the Floors group folded and open, a floor's page, Floor and its menu or the Menu row, and Move to floor's list, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const tower = uuidv7();
    const upper = uuidv7();
    const scout = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tower, name: "Tower", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: BOUNDS }, floor: { beside: tower, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    await ops.send({ t: "token.create", token: { id: scout, sceneId: tower, kind: "npc", name: "Scout", size: "medium", x: 5, y: 5, visibility: "all", actor: { inline: actor() } } });
    // Attic is a floor of the players' scene they have not reached, which the DM menu on it must say.
    const attic = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: attic, name: "Tower", bounds: BOUNDS }, floor: { beside: upper, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: attic, patch: { floor: { name: "Attic" } } });
    await ops.send({ t: "room.setPlayerScene", sceneId: tower });
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`flr-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        if (page.url().startsWith(server.origin)) await page.evaluate(() => localStorage.removeItem("rvtt.sceneSettingsFolds"));
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        try {
          const panel = await openDmPanel(page, "Scenes");
          await viewScene(panel, tower);
          const root = (name: Parameters<typeof floorRoot>[0]) => panel.locator(floorRoot(name));
          const fold = sceneGroupFold(panel, "Floors");
          if ((await fold.getAttribute("aria-expanded")) === "true") await fold.click();
          await sweep.measure(page, "floors-group-folded", root("group"));
          await openSceneGroup(panel, "Floors");
          await root("group").scrollIntoViewIfNeeded();
          await sweep.measure(page, "floors-group", root("group"));
          await shots.take(page, `alignment-${sweep.at}-floors-group`);
          // The top floor's page, with its height row, then the lowest floor's, without.
          const rows = root("group").getByRole("listitem").getByRole("button");
          await rows.first().click();
          await root("page").waitFor();
          await sweep.measure(page, "floors-page", root("page"));
          // measureAlignment centers, so a row that squeezed its words and ran past the page's side read as aligned (LP36-A-FLR-1).
          await sweep.add(page, "floors-page-contained", await containmentLines(root("page"), `${sweep.at} floors-page`));
          await shots.take(page, `alignment-${sweep.at}-floors-page`);
          await root("page").getByRole("button", { name: "Back to Floors" }).click();
          await rows.last().click();
          await root("page").waitFor();
          await sweep.measure(page, "floors-page-lowest", root("page"));
          await root("page").getByRole("button", { name: "Back to Floors" }).click();
          await closeSheets(page);

          // Floor in the top bar with its menu, or where the bar folded it, the Menu panel's Floor row.
          const button = page.locator(floorRoot("button"));
          if (await visible(button)) {
            await sweep.measure(page, "floors-button", button);
            await button.first().click();
            await page.locator(floorRoot("menu")).first().waitFor();
            await sweep.measure(page, "floors-menu", page.locator(floorRoot("menu")));
            await shots.take(page, `alignment-${sweep.at}-floors-menu`);
            await escapeAll(page);
          } else {
            const menu = await openMenu(page);
            // The Menu panel loads its body on first open, so its Floor row comes a moment after the panel does.
            const row = menu.locator(floorRoot("menu-row"));
            await shows(row.first());
            await sweep.measure(page, "floors-menu-row", row);
            await closeSheets(page);
          }

          // Move to floor in Scout's bar.
          await tapCell(page, { x: 5, y: 5 });
          const bar = page.getByRole("dialog", { name: "Scout actions" });
          await bar.waitFor();
          await expandBar(bar);
          const open = await barControl(bar, /^(Move to floor…|Floor…)$/);
          await open.scrollIntoViewIfNeeded();
          await open.click();
          await sweep.measure(page, "floors-move-list", bar.locator(floorRoot("move-list")));
          await shots.take(page, `alignment-${sweep.at}-floors-move-list`);
          await escapeAll(page);

          // The DM menu on Attic, a floor of the players' scene they have not reached: Bring everyone here off, with its line.
          const showFloor = async (name: string) => {
            const scenes = await openDmPanel(page, "Scenes");
            await openSceneGroup(scenes, "Floors");
            const back = scenes.locator(floorRoot("page")).getByRole("button", { name: "Back to Floors" });
            if ((await back.count()) > 0) await back.click();
            await scenes.locator(floorRoot("group")).getByRole("button", { name: new RegExp(`^${name},`) }).click();
            await goToFloor(scenes.locator(floorRoot("page")));
            await scenes.locator(floorRoot("page")).getByRole("button", { name: "Back to Floors" }).click();
            await closeSheets(page);
          };
          await showFloor("Attic");
          const dmMenu = await openChipMenu(page, "dm", "dm");
          if (!dmMenu) await sweep.missing(page, "floors-dm-menu", "the DM chip opened no menu");
          else {
            await sweep.measure(page, "floors-dm-menu", dmMenu);
            const bring = chipItem(dmMenu, "bringEveryone");
            if (!(await bring.innerText()).includes("Players haven't reached Attic")) sweep.lines.push(`${sweep.at} floors-dm-menu: Bring everyone here does not say the players haven't reached Attic`);
            await shots.take(page, `alignment-${sweep.at}-floors-dm-menu`);
          }
          await escapeAll(page);
          await showFloor("Ground floor");
        } finally {
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: tower }).catch(() => {});
      // Later steps start on the players' scene.
      const page = await dmPageFor(FU30_AT.at(-1)!.size);
      await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
      await escapeAll(page);
    }
    assert.deepEqual(lines, [], "the floors screens out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("flr-a");
  });
}

/*
 * flrk-a: the builder's side of stairs and ladders (docs/design/design-v1-floors.md
 * phase 2, 13), measured at FU30_AT's sizes: the Map builder's row in Between
 * floors with its Kind and To choices open, an end's pane (data-link-pane)
 * and with Remove armed, and the Floors group and a floor's page with their
 * stairs' reasons. Tower is a scene of its own, deleted at the end.
 */
function floorLinkBuildTests(): void {
  test(`flrk-a. the Map builder's row in Between floors with Kind and To, an end's pane, and the floors group and page where stairs turn the adds and moves off, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const tower = uuidv7();
    const upper = uuidv7();
    const attic = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tower, name: "Tower", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: BOUNDS }, floor: { beside: tower, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    await ops.send({ t: "scene.create", scene: { id: attic, name: "Tower", bounds: BOUNDS }, floor: { beside: upper, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: attic, patch: { floor: { name: "Attic" } } });
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`flrk-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        if (page.url().startsWith(server.origin)) await page.evaluate(() => localStorage.removeItem("rvtt.sceneSettingsFolds"));
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        // The stairs are put and removed at each size, so each size's pair takes new ids.
        const stairs = uuidv7();
        try {
          await viewScene(await openDmPanel(page, "Scenes"), tower);
          await closeSheets(page);
          await escapeAll(page);
          // Put while the page is open, so it reads the pair as an op's event and never depends on what a snapshot holds.
          await ops.send({ t: "floorLink.put", link: { id: stairs, pairId: uuidv7(), sceneId: tower, to: upper, rect: { x: 6, y: 6, w: 2, h: 1 }, kind: "stairs" } });

          // The builder's row in Between floors, and each choice open.
          await pickTool(page, "Map builder");
          const bar = page.getByRole("toolbar", { name: "Map builder options" });
          await bar.waitFor();
          await page.locator('[data-options-line="shown"]').first().waitFor();
          await pickOption(page, "Map builder", "Builder mode", "Between floors");
          await bar.getByRole("button", { name: /^Builder mode: Between floors/ }).waitFor();
          await sweep.measure(page, "flrk-builder-row", bar);
          await shots.take(page, `alignment-${sweep.at}-flrk-builder-row`);
          for (const group of ["Kind", "To"]) {
            const chip = bar.getByRole("button", { name: new RegExp(`^${group}:`) });
            if (!(await visible(chip))) {
              // Behind ⋯ where the row has no room: its choice is measured there.
              await bar.getByRole("button", { name: "More options" }).click();
              await sweep.measure(page, `flrk-${group.toLowerCase()}-more`, page.getByRole("dialog", { name: "More Map builder options" }));
              await escapeAll(page);
              continue;
            }
            await chip.first().click();
            const picker = page.getByRole("dialog", { name: group });
            await picker.waitFor();
            await sweep.measure(page, `flrk-${group.toLowerCase()}-picker`, picker);
            await shots.take(page, `alignment-${sweep.at}-flrk-${group.toLowerCase()}-picker`);
            await escapeAll(page);
          }

          // An end's pane, and with Remove armed, which asks in its own box.
          await tapCell(page, { x: 6, y: 6 });
          const pane = page.locator(`[${LINK_PANE_ATTR}]`);
          if (!(await shows(pane))) await sweep.missing(page, "flrk-pane", "a tap on an end opened no pane");
          else {
            await sweep.measure(page, "flrk-pane", pane);
            await shots.take(page, `alignment-${sweep.at}-flrk-pane`);
            const remove = pane.getByRole("button", { name: /^Remove both ends\??$/ });
            await remove.scrollIntoViewIfNeeded();
            const was = (await remove.boundingBox())!;
            await remove.click();
            await pane.getByRole("button", { name: "Remove both ends?", exact: true }).waitFor();
            const now = (await remove.boundingBox())!;
            if ([now.x - was.x, now.y - was.y, now.width - was.width, now.height - was.height].some((d) => Math.abs(d) > 1)) lines.push(`${sweep.at} flrk-pane-armed: Remove goes from ${JSON.stringify(was)} to ${JSON.stringify(now)}`);
            await sweep.measure(page, "flrk-pane-armed", pane);
            await shots.take(page, `alignment-${sweep.at}-flrk-pane-armed`);
          }
          await escapeAll(page);
          await pickTool(page, "Select");

          // The Floors group with Add a floor above off for the stairs, and Upper floor's page with Move up off.
          const panel = await openDmPanel(page, "Scenes");
          const root = (name: Parameters<typeof floorRoot>[0]) => panel.locator(floorRoot(name));
          await openSceneGroup(panel, "Floors");
          await root("group").scrollIntoViewIfNeeded();
          await root("group").getByText("Stairs join Ground floor and Upper floor.", { exact: false }).filter({ visible: true }).waitFor();
          await sweep.measure(page, "flrk-floors-group", root("group"));
          await shots.take(page, `alignment-${sweep.at}-flrk-floors-group`);
          await root("group").getByRole("button", { name: /^Upper floor,/ }).click();
          await root("page").waitFor();
          await root("page").getByText("Stairs join Ground floor and Upper floor.", { exact: false }).filter({ visible: true }).waitFor();
          await sweep.measure(page, "flrk-floor-page", root("page"));
          await shots.take(page, `alignment-${sweep.at}-flrk-floor-page`);
          await root("page").getByRole("button", { name: "Back to Floors" }).click();
          await closeSheets(page);
        } finally {
          await ops.send({ t: "floorLink.delete", linkId: stairs }).catch(() => {});
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "scene.delete", sceneId: tower }).catch(() => {});
      // Later steps start on the players' scene. A failure here must not hide the one that brought the test here.
      try {
        const page = await dmPageFor(FU30_AT.at(-1)!.size);
        await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
        await escapeAll(page);
      } catch (err) {
        console.error("flrk-a: going back to the players' scene failed", err);
      }
    }
    assert.deepEqual(lines, [], "the stairs' builder screens out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    withinSnapshotBudget("flrk-a");
  });
}

/** The words of every board pill Konva draws, one entry a pill with its lines joined by a newline. */
async function boardPillWords(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    type Label = { isVisible(): boolean; getText(): { text(): string } | undefined };
    const konva = (globalThis as unknown as { Konva?: { stages: { find(selector: string): Label[] }[] } }).Konva;
    return (konva?.stages ?? []).flatMap((stage) => stage.find("Label").filter((l) => l.isVisible()).map((l) => l.getText()?.text() ?? ""));
  });
}

/** Every board pill's words and box, in page px, as Konva draws it. */
async function boardPillBoxes(page: Page): Promise<{ text: string; l: number; t: number; r: number; b: number }[]> {
  return page.evaluate(() => {
    type Rect = { x: number; y: number; width: number; height: number };
    type Label = { isVisible(): boolean; getText(): { text(): string } | undefined; getClientRect(o: { skipStroke: boolean }): Rect };
    type Stage = { container(): { getBoundingClientRect(): { left: number; top: number } }; find(selector: string): Label[] };
    const konva = (globalThis as unknown as { Konva?: { stages: Stage[] } }).Konva;
    return (konva?.stages ?? []).flatMap((stage) => {
      const host = stage.container().getBoundingClientRect();
      return stage.find("Label").filter((l) => l.isVisible()).map((l) => {
        const r = l.getClientRect({ skipStroke: true });
        return { text: l.getText()?.text() ?? "", l: host.left + r.x, t: host.top + r.y, r: host.left + r.x + r.width, b: host.top + r.y + r.height };
      });
    });
  });
}

/**
 * FL2-POLISH: the turn marker's reading hangs under the ring where a creature's moves began, here just over the
 * stairs' top edge, where the end's name hangs. The name goes under the end instead, so no two pills meet.
 */
function floorMarkerTests(): void {
  test("fu53-marker. a stairs end's name keeps clear of the turn marker beside it at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%", async () => {
    await newDmSession();
    const tower = uuidv7();
    const upper = uuidv7();
    const goblin = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tower, name: "Tower", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: BOUNDS }, floor: { beside: tower, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    const lines: string[] = [];
    try {
      await ops.send({ t: "floorLink.put", link: { id: uuidv7(), pairId: uuidv7(), sceneId: tower, to: upper, rect: { x: 6, y: 6, w: 2, h: 1 }, kind: "stairs" } });
      await ops.send({ t: "token.create", token: { id: goblin, sceneId: tower, kind: "monster", name: "Goblin Warrior", size: "medium", x: 6, y: 5, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
      await ops.endFight();
      await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: goblin, value: 20 }, { id: uuidv7(), tokenId: run.ids.thorn, value: 10 }] });
      await ops.send({ t: "encounter.next" });
      await ops.send({ t: "token.move", tokenId: goblin, x: 9, y: 5 });
      for (const at of FU30_AT) {
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await viewScene(await openDmPanel(page, "Scenes"), tower);
        await closeSheets(page);
        await escapeAll(page);
        const where = `${at.size.name} at ${at.scale * 100}%`;
        await waitFor(`the stairs pill at ${where}`, async () => ((await boardPillWords(page)).some((w) => w.includes("Up to")) ? true : null), 8_000).catch(() => null);
        const pills = await boardPillBoxes(page);
        const marker = pills.find((p) => /ft/.test(p.text));
        for (const p of pills) {
          if (p === marker || !marker) continue;
          const w = Math.min(p.r, marker.r) - Math.max(p.l, marker.l);
          const h = Math.min(p.b, marker.b) - Math.max(p.t, marker.t);
          if (w > 0 && h > 0) lines.push(`${where}: "${p.text.replace("\n", " / ")}" meets the marker "${marker.text.replace("\n", " / ")}" by ${w.toFixed(1)} x ${h.toFixed(1)} px`);
        }
        console.log(`fu53-marker ${where}: ${pills.map((p) => `${p.text.replace("\n", " / ")} at ${p.l.toFixed(0)},${p.t.toFixed(0)}`).join(" | ")}`);
        await shots.take(page, `alignment-fu53-marker-${at.size.name}-${at.scale}`);
      }
    } finally {
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: goblin }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: tower }).catch(() => {});
      try {
        const page = await dmPageFor(FU30_AT.at(-1)!.size);
        await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
        await escapeAll(page);
      } catch (err) {
        console.error("fu53-marker: going back to the players' scene failed", err);
      }
      await restartFight();
    }
    assert.deepEqual(lines, [], "a stairs name meets the turn marker");
  });
}

/**
 * B53-SOL-02: in Isometric the marker stands upright where the view puts its point, so a reading apart from the
 * stairs' name on the map can stand over it on screen: a creature that moved from just above the stairs to the
 * right. The name goes under the end there too.
 */
function floorMarkerIsoTests(): void {
  test("b53fix-marker-iso. in Isometric a stairs end's name keeps clear of the turn marker that stands over it on screen, at 1440 x 900", async () => {
    await newDmSession();
    const tower = uuidv7();
    const upper = uuidv7();
    const goblin = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tower, name: "Tower", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: BOUNDS }, floor: { beside: tower, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    const lines: string[] = [];
    const size = SIZES.find((s) => s.width === 1440)!;
    const page = await dmPageFor(size);
    const view = async (name: "Isometric" | "Top-down") => {
      await page.getByRole("button", { name: /^View: / }).click();
      const menu = page.getByRole("radio", { name }).first();
      await menu.check();
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: `View: ${name}` }).waitFor();
    };
    try {
      await ops.send({ t: "floorLink.put", link: { id: uuidv7(), pairId: uuidv7(), sceneId: tower, to: upper, rect: { x: 6, y: 6, w: 2, h: 1 }, kind: "stairs" } });
      await ops.send({ t: "token.create", token: { id: goblin, sceneId: tower, kind: "monster", name: "Goblin Warrior", size: "medium", x: 6, y: 3, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
      // The step before restarts the room's fight, which the DM's copy may not show yet.
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: goblin, value: 20 }, { id: uuidv7(), tokenId: run.ids.thorn, value: 10 }] });
      await ops.send({ t: "encounter.next" });
      await ops.send({ t: "token.move", tokenId: goblin, x: 9, y: 3 });
      page.setDefaultTimeout(10_000);
      await openAt(page, size, 1);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await viewScene(await openDmPanel(page, "Scenes"), tower);
      await closeSheets(page);
      await escapeAll(page);
      await view("Isometric");
      await waitFor("the stairs pill in Isometric", async () => ((await boardPillWords(page)).some((w) => w.includes("Up to")) ? true : null), SHOWS_MS);
      const pills = await boardPillBoxes(page);
      const marker = pills.find((p) => /ft/.test(p.text));
      if (!marker) lines.push("no turn marker drew");
      for (const p of pills) {
        if (p === marker || !marker) continue;
        const w = Math.min(p.r, marker.r) - Math.max(p.l, marker.l);
        const h = Math.min(p.b, marker.b) - Math.max(p.t, marker.t);
        if (w > 0 && h > 0) lines.push(`"${p.text.replace("\n", " / ")}" meets the marker "${marker.text.replace("\n", " / ")}" by ${w.toFixed(1)} x ${h.toFixed(1)} px`);
      }
      console.log(`b53fix-marker-iso: ${pills.map((p) => `${p.text.replace("\n", " / ")} at ${p.l.toFixed(0)},${p.t.toFixed(0)}`).join(" | ")}`);
      await shots.take(page, "alignment-b53fix-marker-iso");
    } finally {
      await view("Top-down").catch((err) => console.error("b53fix-marker-iso: going back to Top-down failed", err));
      await ops.send({ t: "encounter.end" }).catch(() => {});
      await ops.send({ t: "token.delete", tokenId: goblin }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: tower }).catch(() => {});
      try {
        await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
        await escapeAll(page);
      } catch (err) {
        console.error("b53fix-marker-iso: going back to the players' scene failed", err);
      }
      await restartFight();
    }
    assert.deepEqual(lines, [], "a stairs name meets the turn marker in Isometric");
  });
}

/**
 * FL2-POLISH: the stairs' name pill keeps "Up to Upper floor" whole beside "Not reached yet" where the room has
 * the width, the value on a line under it, never the name cut to "Up to Uppe…" at the desktop's width.
 */
function floorPillTests(): void {
  test("fu53-pill. the DM's stairs pill keeps Up to Upper floor whole beside Not reached yet, and the bar of a creature on the stairs with Go up, at 1280 x 800, 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%", async () => {
    await newDmSession();
    const tower = uuidv7();
    const upper = uuidv7();
    const warrior = uuidv7();
    await ops.send({ t: "scene.create", scene: { id: tower, name: "Tower", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: upper, name: "Tower", bounds: BOUNDS }, floor: { beside: tower, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: upper, patch: { floor: { name: "Upper floor" } } });
    const lines: string[] = [];
    try {
      await ops.send({ t: "floorLink.put", link: { id: uuidv7(), pairId: uuidv7(), sceneId: tower, to: upper, rect: { x: 6, y: 6, w: 2, h: 1 }, kind: "stairs" } });
      await ops.send({ t: "token.create", token: { id: warrior, sceneId: tower, kind: "monster", name: "Goblin Warrior", size: "medium", x: 6, y: 6, visibility: "all", disposition: "hostile", actor: { inline: srdActor("goblin-warrior") } } });
      for (const at of [...FU30_AT, { size: IC2_DESK, scale: 1 }]) {
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await viewScene(await openDmPanel(page, "Scenes"), tower);
        await closeSheets(page);
        await escapeAll(page);
        const where = `${at.size.name} at ${at.scale * 100}%`;
        const pill = await waitFor(`the stairs pill at ${where}`, async () => (await boardPillWords(page)).find((w) => w.includes("Up to")) ?? null, at.size.touch ? 8_000 : SHOWS_MS).catch(() => null);
        // A phone zoomed out draws no name at all (trapNameShown), so a missing pill is no cut one there. A desktop's zoom shows it, so there it must draw.
        if (pill === null && !at.size.touch) lines.push(`${where}: no stairs pill drew`);
        if (pill !== null && !/^Up to Upper floor( · |\n)Not reached yet$/.test(pill)) lines.push(`${where}: the stairs pill reads ${JSON.stringify(pill)}`);
        await shots.take(page, `alignment-fu53-pill-${at.size.name}-${at.scale}`);
        console.log(`fu53-pill ${where}: ${JSON.stringify(pill)}`);
        // The bar of a creature standing on the stairs, with Go up in it (the strip's icon where the bar is short of room), measured as the sweep's own root.
        const sweep = new Sweep(`fu53-${atName(at)}`);
        const bar = await selectToken(page, "Goblin Warrior", { x: 6, y: 6 });
        if (!bar) await sweep.missing(page, "fu53-go-up", "a tap on the creature on the stairs opened no bar");
        else {
          const up = bar.locator('[data-climb="up"]:visible').first();
          // Where the strip has no room, Go up is behind Expand, as flrl-9 finds it.
          if (!(await showsWithin(up, 3_000)) && (await bar.getAttribute("data-bar-state")) === "rest") await expandBar(bar);
          if (await shows(up)) await sweep.measure(page, "fu53-go-up", bar);
          else await sweep.missing(page, "fu53-go-up", "the bar offers no Go up");
        }
        lines.push(...sweep.lines);
        await escapeAll(page);
      }
    } finally {
      await ops.send({ t: "scene.delete", sceneId: tower }).catch(() => {});
      try {
        const page = await dmPageFor(FU30_AT.at(-1)!.size);
        await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
        await escapeAll(page);
      } catch (err) {
        console.error("fu53-pill: going back to the players' scene failed", err);
      }
    }
    assert.deepEqual(lines, [], "the stairs pill is cut or missing");
  });
}

/**
 * A top bar's View button: whole on the screen with Fit beside it, its
 * icon in its middle, and its middle on Fit's line. The bar's own row is
 * not this step's: its connection dot and chip were never one height.
 */
async function isoTopBar(sweep: Sweep, page: Page, screen: string): Promise<void> {
  const view = page.getByRole("button", { name: /^View: / });
  const fit = page.getByRole("button", { name: "Fit the map to the screen" });
  // Where the bar folded the View button into the menus, its other buttons stay whole, Undo and Chat always (D-261026-12, D-261225-565). Redo folds last, into the DM menu.
  const folded = (await view.count()) === 0;
  const dm = (await page.getByRole("button", { name: "Undo", exact: true }).count()) > 0;
  const redo = page.getByRole("button", { name: "Redo", exact: true });
  const whole: [string, Locator][] = [
    ["Fit", fit],
    ...(folded ? [] : [["View", view] as [string, Locator]]),
    ...(dm ? [["Undo", page.getByRole("button", { name: "Undo", exact: true })] as [string, Locator]] : []),
    ...((await redo.count()) > 0 ? [["Redo", redo] as [string, Locator]] : []),
    ["Chat", page.getByRole("banner").getByRole("button", { name: /^Chat/ })],
  ];
  for (const [what, button] of whole) {
    if (!(await wholeInReach(button))) sweep.lines.push(`${sweep.at} ${screen}: ${what} is not whole on the screen, or another control covers part of it`);
  }
  const lead = folded ? fit : view;
  const beside = !folded ? fit : dm ? page.getByRole("button", { name: "Undo", exact: true }) : page.getByRole("button", { name: "Find my token" });
  await sweep.measure(page, screen, lead);
  const [a, b] = [await lead.boundingBox(), await beside.boundingBox()];
  if (a && b && Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)) > LIMIT_PX) sweep.lines.push(`${sweep.at} ${screen}: the bar's buttons are off one line, ${a.y + a.height / 2} and ${b.y + b.height / 2}`);
}

/** A line for each view name in the help that breaks over lines: "Top-down" broke at its hyphen at 320 px and 130% (ISO5-OPUS-5). */
async function viewNameWhole(root: Locator, at: string): Promise<string[]> {
  const names = root.locator("[data-view-name]");
  await names.first().waitFor();
  const rects = await names.evaluateAll((els) => els.map((el) => [(el as unknown as { textContent: string }).textContent, (el as unknown as { getClientRects(): { length: number } }).getClientRects().length] as const));
  return rects.filter(([, n]) => n !== 1).map(([words, n]) => `${at} iso5-help: "${words}" drawn over ${n} lines`);
}

/** iso5-a, the last screen check in alignment-settings.e2e.ts, before its console check. */
export function isoChoiceTests(): void {
  test(`iso5-a. the top bar with the View button, for the DM and for Pat, or the room menu's View row where the bar folds it, the View menu in Top-down and in Isometric, and Scene settings' Suggested view, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (docs/design/design-v1-isometric-view.md 8)`, async () => {
    await newDmSession();
    await ops.endFight();
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`iso5-${atName(at)}`);
      pat.setDefaultTimeout(10_000);
      await openAt(pat, at.size, at.scale);
      await isoTopBar(sweep, pat, "iso5-pat-top-bar");
      await pat.goto("about:blank");
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      const menu = page.getByRole("dialog", { name: "View" });
      // On a DM's phone the View button folds into the room's menu as its View row too (D-261026-12, D-261225-564).
      const folded = (await page.getByRole("button", { name: /^View: / }).count()) === 0;
      const open = async (shown: string) => {
        if (folded) {
          const roomMenu = await openDmPanel(page, "Menu");
          const row = roomMenu.getByRole("button", { name: /^View/ });
          // The menu's panel loads as it opens.
          await row.waitFor();
          await row.scrollIntoViewIfNeeded();
          await sweep.measure(page, "iso5-menu-row", row);
          // Its detail names the views too, each kept on one line (ISO5-OPUS-10).
          await sweep.add(page, "iso5-menu-row", await viewNameWhole(row, sweep.at));
          await shots.take(page, `alignment-iso5-menu-row-${shown}-${atName(at)}`);
          await row.click();
        } else await page.getByRole("button", { name: /^View: / }).click();
        await menu.waitFor();
      };
      const close = async () => {
        await page.keyboard.press("Escape");
        await menu.waitFor({ state: "detached" });
        if (folded) await closeSheets(page);
      };
      await isoTopBar(sweep, page, "iso5-top-bar");
      await open("top-down");
      await sweep.measure(page, "iso5-menu-top-down", menu);
      await sweep.add(page, "iso5-menu-top-down", await viewNameWhole(menu, sweep.at));
      await shots.take(page, `alignment-iso5-menu-top-down-${atName(at)}`);
      await menu.getByRole("radio", { name: "Isometric" }).check();
      await menu.getByRole("button", { name: "Turn right", exact: true }).waitFor();
      await sweep.measure(page, "iso5-menu-isometric", menu);
      await shots.take(page, `alignment-iso5-menu-isometric-${atName(at)}`);
      await close();
      await isoTopBar(sweep, page, "iso5-top-bar-isometric");
      await shots.take(page, `alignment-iso5-top-bar-isometric-${atName(at)}`);
      await open("isometric");
      await menu.getByRole("radio", { name: "Follow the scene" }).check();
      await close();
      const scenes = await openDmPanel(page, "Scenes");
      // The Size and view group starts folded.
      await openSceneGroup(scenes, "Size and view");
      const row = scenes.getByRole("radiogroup", { name: "Suggested view" }).locator("xpath=../..");
      await row.scrollIntoViewIfNeeded();
      await sweep.measure(page, "iso5-suggested-view", row);
      await shots.take(page, `alignment-iso5-suggested-view-${atName(at)}`);
      await closeSheets(page);
      await escapeAll(page);
      console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "the view choice out of line");
    assert.deepEqual(consoles.dm.errors, [], "the DM's page logged errors");
    assert.deepEqual(consoles.pat.errors, [], "Pat's page logged errors");
    withinSnapshotBudget("iso5-a");
  });
}

/*
 * Map discovery's builder note and forget question
 * (docs/design/design-v1-map-discovery.md 9): the Map builder's row with the note
 * it shows while the party sees the cells being built, on a lit scene with
 * fog and party vision on where Pat's scout stands, and the question a
 * change asks before it runs past what players' remembered map keeps, at
 * FU30_AT's sizes. The players and the DM go back to the room's scene
 * after.
 */
const BUILD_IN_SIGHT = "The party can see where you are building, so they see it as you build. Build before players come here, or tap Fog all when done.";

export function md4Tests(): void {
  test(`md4-a. the Map builder's row with its note that the party sees where the DM builds, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px (docs/design/design-v1-map-discovery.md 9)`, async () => {
    await newDmSession();
    await ops.endFight();
    const cave = uuidv7();
    const scout = uuidv7();
    const lines: string[] = [];
    let page: Page | null = null;
    try {
      await ops.send({ t: "scene.create", scene: { id: cave, name: "Lit cave", bounds: { w: 12, h: 8 }, fogEnabled: true, blockMovement: true, vision: { on: true, light: "bright" } } });
      await ops.send({ t: "token.create", token: { id: scout, sceneId: cave, size: "medium", visibility: "all", kind: "pc", name: "Scout", x: 1, y: 4, disposition: "ally", ownerIds: [run.patId], actor: { inline: actor() } } });
      await ops.send({ t: "room.setPlayerScene", sceneId: cave });
      for (const [i, at] of FU30_AT.entries()) {
        const sweep = new Sweep(`md4-${atName(at)}`);
        page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, cave);
        await page.locator(".konvajs-content").first().waitFor();
        await pickTool(page, "Map builder");
        await pickOption(page, "Map builder", "Builder mode", "Brush");
        // A stroke across open ground the scout sees, so the row says the party sees it. Each size paints a column of its own, as a stroke over floor already painted builds nothing, and the cave's 12 columns hold more pairs than its 8 rows.
        // The columns come toward the scout, from the far side: a stroke behind the walls of the floor built before is out of his sight.
        // Panned clear of the bars first, as a short layout such as 720 x 450 puts the stroke under them.
        await clearAt(page, { x: 10.5 - i, y: 3.5 });
        await dragCells(page, { x: 10 - i, y: 2 }, { x: 10 - i, y: 4 });
        const bar = page.getByRole("toolbar", { name: "Map builder options" });
        if (await shows(bar.getByText(await pointerText(page, BUILD_IN_SIGHT)).first())) {
          await sweep.measure(page, "md4-builder-note", bar);
          await shots.take(page, `alignment-md4-builder-note-${atName(at)}`);
          // Where the row cuts the note short, a tap opens it whole.
          const cut = page.locator('[data-options-line="shown"] button[aria-expanded="false"]');
          if ((await cut.count()) > 0) {
            await cut.first().click();
            const open = page.locator('[data-options-line="open"]');
            await open.waitFor();
            await sweep.measure(page, "md4-builder-note-open", open);
            // Opened, the whole note shows: its last words are not left below a scroll (MD4-LK-4).
            const clipped = await open.first().evaluate((el) => {
              // The words scroll inside the line's button, in its first span (measure/controls.tsx OptionsLine).
              const text = el.querySelector("button > span");
              return text ? text.scrollHeight - text.clientHeight : 0;
            });
            if (clipped > 1) lines.push(`${atName(at)} md4-builder-note-open: the note's end is cut off by ${clipped} px`);
            await shots.take(page, `alignment-md4-builder-note-open-${atName(at)}`);
            await open.getByRole("button").first().click();
          }
        } else await sweep.missing(page, "md4-builder-note", "a stroke in the party's sight showed no note");
        await pickTool(page, "Select");
        lines.push(...sweep.lines);
      }
    } finally {
      if (page) await dmOnScene(page, run.sceneId).catch(() => {});
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: cave }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the builder's note out of line");
    withinSnapshotBudget("md4-a");
  });

  test(`md4-b. the forget question, asked before Clear build clears a cavern the party saw past what players' remembered map can keep, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px, Escape answering no and the build left whole (docs/design/design-v1-map-discovery.md 9)`, async () => {
    await newDmSession();
    await ops.endFight();
    const cavern = uuidv7();
    const scout = uuidv7();
    const bounds = { w: 80, h: 64 };
    const lines: string[] = [];
    let page: Page | null = null;
    try {
      // Pat's scout sees the whole bright cavern, floored in stone, and the players leave it: clearing it asks the
      // party's memory to keep 5,120 squares of floor at 16 bytes apiece, past its 64 KiB, in one op.
      await ops.send({ t: "scene.create", scene: { id: cavern, name: "Great cavern", bounds, fogEnabled: true, blockMovement: true, vision: { on: true, light: "bright" } } });
      for (let y = 0; y < bounds.h; y += 16) await ops.send({ t: "build.rect", sceneId: cavern, terrain: "stone", x: 0, y, w: bounds.w, h: 16 });
      await ops.send({ t: "token.create", token: { id: scout, sceneId: cavern, size: "medium", visibility: "all", kind: "pc", name: "Scout", x: 40, y: 32, disposition: "ally", ownerIds: [run.patId], actor: { inline: actor() } } });
      // The players go there first, so the DM's page opens on it and spends no snapshot on a switch.
      await ops.send({ t: "room.setPlayerScene", sceneId: cavern });
      page = await dmPageFor(FU30_AT[0]!.size);
      await openAt(page, FU30_AT[0]!.size, FU30_AT[0]!.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await dmOnScene(page, cavern);
      const explored = () => Object.keys(dmSocket.state?.exploredTiles ?? {}).filter((k) => k.startsWith(`${cavern}:`)).length;
      // 16-cell fog tiles, 5 across and 4 down.
      await waitFor("the cavern explored", () => (explored() === 20 ? true : null), 30_000);
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
      const built = () => dmSocket.state?.buildChunks[`${cavern}:0,0`]?.cells["0,0"];
      for (const at of FU30_AT) {
        const sweep = new Sweep(`md4-${atName(at)}`);
        page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, cavern);
        await page.locator(".konvajs-content").first().waitFor();
        await pickTool(page, "Map builder");
        await page.getByRole("toolbar", { name: "Map builder options" }).getByRole("button", { name: "More options" }).click();
        const more = page.getByRole("dialog", { name: "More Map builder options" });
        await removeTwice(more, "Clear build");
        if (await more.isVisible()) await page.keyboard.press("Escape");
        const ask = page.getByRole("dialog", { name: "Remembered map" });
        if (await shows(ask)) {
          await sweep.measure(page, "md4-forget-question", ask);
          await shots.take(page, `alignment-md4-forget-question-${atName(at)}`);
          await page.keyboard.press("Escape");
          if (!(await ask.waitFor({ state: "detached", timeout: 3_000 }).then(() => true, () => false))) lines.push(`${sweep.at} md4-forget-question: Escape left it open`);
          if (built() !== "stone") lines.push(`${sweep.at} md4-forget-question: Escape cleared the cavern`);
        } else await sweep.missing(page, "md4-forget-question", "Clear build asked nothing");
        await escapeAll(page);
        await pickTool(page, "Select");
        lines.push(...sweep.lines);
      }
    } finally {
      if (page) await dmOnScene(page, run.sceneId).catch(() => {});
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: cavern }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the forget question out of line");
    withinSnapshotBudget("md4-b");
  });
}

/** The turn band under the row, where the strip stands below the bar: the header's part that holds the DM's Next or a player's End turn, not the row. */
function turnBand(page: Page): Locator {
  return page.locator("header[data-rvtt-topbar] > *:not(:first-child)").filter({ has: page.getByRole("button", { name: /^(Next turn|Start|End turn)$/ }) });
}

function releaseHeld(frames: SocketHold): void {
  frames.hold = null;
  for (const send of frames.held.splice(0)) send();
}

let openFieldId: string | null = null;

/** A scene with fog off and no vision, so moving the players there asks first (vision/moveWarning.ts). Made once for the run. */
async function openFieldScene(): Promise<string> {
  if (openFieldId) return openFieldId;
  const id = uuidv7();
  await ops.send({ t: "scene.create", scene: { id, name: "Open field", bounds: { w: 10, h: 8 }, background: "#2b2b31", fogEnabled: false, autoWalls: "floor", blockMovement: true, vision: { on: false, light: "bright" } } });
  openFieldId = id;
  return id;
}

/**
 * The search's sheet, opened by Ctrl+K from the map, with `text` typed when
 * given, or null where it did not open. Ctrl+K opens it on a Mac too while
 * no field has focus (shortcuts.ts), so one key serves every runner.
 */
async function openSearch(page: Page, text?: string): Promise<Locator | null> {
  await escapeAll(page);
  await page.keyboard.press("Control+k");
  const sheet = page.locator("[data-search-sheet]");
  if (!(await shows(sheet))) return null;
  if (text !== undefined) await sheet.locator("[data-search-field]").fill(text);
  return sheet;
}

async function shutSearch(page: Page): Promise<void> {
  const sheet = page.locator("[data-search-sheet]");
  if ((await sheet.count()) === 0) return;
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "detached" });
}

/**
 * The DM's top bar and menus at rest on the players' scene (qe-a): the row,
 * the DM chip in its form, Search on the bar, the DM menu, Show a handout…'s
 * dialog, the clock chip and its popover (from 900 px up) or the menu's Time
 * sheet, the search's sheet empty and full, the Panels list's field on a
 * phone, and Members' Your color, whose swatches stand flush (PE1).
 */
async function qolRestScreens(sweep: Sweep, page: Page, at: { size: Size; scale: number }): Promise<void> {
  const wide = layoutWidth(at) >= theme.layout.wideMinWidth;
  await closeSheets(page);
  await escapeAll(page);
  await sweep.measure(page, "qe-bar", barRow(page));
  await sweep.measure(page, "qe-chip-dm", barChip(page, "dm"));
  // Search stands after the chips: its field, its icon where the row is short, and the Panels list's field once even that has no room (design-v1-qol.md 4, The top bar's order). It never leaves a bar 900 px wide.
  const search = page.locator('header[data-rvtt-topbar] [data-search-open="bar"]');
  // With the speaker on the bar, an upright phone at 100% gives Search to the Panels list's field, and the check below holds the field (D-261108-409, docs/design/design-v1-volume.md 3).
  const phoneGivesSearch = at.size.width === 390 && at.scale === 1 && (await visible(page.locator("header[data-rvtt-topbar] [data-volume-button]")));
  if (phoneGivesSearch) {
    if (await visible(search)) sweep.lines.push(`${sweep.at} qe-search-bar: Search is on the bar of an upright phone at 100% with the speaker, not in the Panels field`);
  } else if (await visible(search)) await sweep.measure(page, "qe-search-bar", search);
  else if (wide) sweep.lines.push(`${sweep.at} qe-search-bar: Search is not on the bar`);

  let menu = await openChipMenu(page, "dm", "dm");
  if (!menu) return sweep.missing(page, "qe-dm-menu", "the DM chip opened no menu");
  await sweep.measure(page, "qe-dm-menu", menu);
  await chipItem(menu, "showHandout").click();
  const handout = page.getByRole("dialog", { name: "Show a handout", exact: true });
  if (await shows(handout)) {
    await handout.getByText("Loading the library…").waitFor({ state: "detached" });
    await sweep.measure(page, "qe-handout-dialog", dialogBox(handout));
    await page.keyboard.press("Escape");
    await handout.waitFor({ state: "detached" });
  } else await sweep.missing(page, "qe-handout-dialog", "Show a handout… opened no dialog");

  // The clock: its chip's four steps from 900 px up, else the DM menu's Time, which holds the chip that gave way (C5).
  const clock = barChip(page, "clock");
  if (await visible(clock)) {
    await sweep.measure(page, "qe-chip-clock", clock);
    await clock.click();
    const popover = page.getByRole("dialog", { name: "Time", exact: true }).filter({ has: page.locator("[data-chip-time]") });
    if (await shows(popover)) await sweep.measure(page, "qe-clock-popover", popover);
    else await sweep.missing(page, "qe-clock-popover", "the clock chip opened no steps");
    await page.keyboard.press("Escape");
    await popover.waitFor({ state: "detached" });
  } else {
    if (layoutWidth(at) >= DESK_BAR_PX) sweep.lines.push(`${sweep.at} qe-chip-clock: the clock chip gave way on a bar at rest`);
    menu = await openChipMenu(page, "dm", "dm");
    const time = menu ? chipItem(menu, "time") : null;
    if (menu && time && (await visible(time))) {
      await time.click();
      const steps = page.getByRole("dialog", { name: "Time", exact: true });
      if (await shows(steps.locator("[data-chip-time]"))) await sweep.measure(page, "qe-time-sheet", dialogBox(steps));
      else await sweep.missing(page, "qe-time-sheet", "the DM menu's Time opened no steps");
      await page.keyboard.press("Escape");
      await steps.waitFor({ state: "detached" });
    } else {
      if (menu) await shutChipMenu(page, menu);
      await sweep.missing(page, "qe-time-sheet", "the clock chip is off the bar and the DM menu has no Time");
    }
  }

  // The search, empty with Recent and Suggested, then with many rows (design-v1-qol.md 5, The results).
  const sheet = await openSearch(page);
  if (sheet) {
    await sweep.measure(page, "qe-search-empty", dialogBox(sheet));
    await sheet.locator("[data-search-field]").fill("show");
    await waitFor("the search's rows for show", async () => ((await sheet.locator("[data-search-row]").count()) >= 4 ? true : null), SHOWS_MS);
    await sweep.measure(page, "qe-search-full", dialogBox(sheet));
    await shutSearch(page);
  } else await sweep.missing(page, "qe-search-empty", "Ctrl+K opened no search");

  // Below 900 px the Panels list holds the search's field atop its list (design-v1-qol.md 5, Opening).
  if (!wide) {
    await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
    const region = page.getByRole("region", { name: "Panels" });
    const field = region.locator('[data-search-open="panels"]');
    // The field, then the room over each of the list's headings: the first under the field, the others under a row (QE2-OLD).
    if (await shows(field)) {
      await sweep.measure(page, "qe-panels-search", field);
      await sweep.add(page, "qe-panels-headings", await headingRoomLines(field, region.getByRole("list", { name: "Panels" }), `${sweep.at} qe-panels-headings`, at.scale));
    } else await sweep.missing(page, "qe-panels-search", "the Panels list has no search field");
    await region.getByRole("button", { name: "Close Panels" }).click();
    await region.waitFor({ state: "detached" });
  }

  // Members' Your color: its name and the swatches, which stand flush with the picker's edge (PE1, Swatches flush), and the whole picker down to its help and Done (QE2-OLD).
  const members = await menuHome(page);
  await members.getByRole("button", { name: /^Members/ }).click();
  const change = members.getByRole("button", { name: "Change your color", exact: true });
  await change.click();
  const swatches = members.getByRole("radiogroup", { name: "Your color" });
  if (await shows(swatches)) {
    await swatches.scrollIntoViewIfNeeded();
    await sweep.measure(page, "qe-your-color", swatches.locator("xpath=ancestor::div[span[normalize-space()='Your color']][1]"));
    const picker = members.locator(`[id="${await change.getAttribute("aria-controls")}"]`);
    await picker.getByRole("button", { name: "Done", exact: true }).scrollIntoViewIfNeeded();
    await sweep.measure(page, "qe-color-picker", picker);
    await members.getByRole("button", { name: "Done", exact: true }).click();
  } else await sweep.missing(page, "qe-your-color", "Change your color opened no swatches");
  await menuHome(page);
  await closeSheets(page);
  await escapeAll(page);
}

/**
 * The room over each heading of a DM's Panels list, in layout px, from the
 * foot of what stands above it (the search field over the first, else the
 * row before) to the heading's box: one room for every heading. The first
 * had 12 px under the field where the others had 16 under a row (QE2-OLD).
 */
async function headingRoomLines(field: Locator, list: Locator, screen: string, scale: number): Promise<string[]> {
  const box = await field.boundingBox();
  if (!box) return [`${screen}: the search field has no box`];
  const rooms = await list.evaluate((ul, fieldFoot) => {
    type El = { children: ArrayLike<El>; textContent: string | null; querySelector(s: string): El | null; getBoundingClientRect(): { top: number; bottom: number } };
    const found: { words: string; room: number }[] = [];
    let above = fieldFoot;
    for (const li of Array.from((ul as unknown as El).children)) {
      const heading = li.querySelector("[data-section-label]");
      if (heading) found.push({ words: (heading.textContent ?? "").trim(), room: heading.getBoundingClientRect().top - above });
      above = li.getBoundingClientRect().bottom;
    }
    return found;
  }, box.y + box.height);
  if (rooms.length < 3) return [`${screen}: ${rooms.length} headings, a DM's list has three`];
  const layout = rooms.map((r) => ({ ...r, room: Math.round((r.room / scale) * 10) / 10 }));
  const least = Math.min(...layout.map((r) => r.room));
  const most = Math.max(...layout.map((r) => r.room));
  return most - least > LIMIT_PX ? [`${screen}: the room over each heading differs by ${Math.round((most - least) * 10) / 10} px: ${layout.map((r) => `${r.words} ${r.room}`).join(", ")}`] : [];
}

/**
 * The DM menu away from the players' scene (qe-b): on the crypt, with Follow
 * me's "only on" note and Map phase, a move held on the wire past its 200 ms
 * ("Moving players…"), a move the server refuses, and on the open field a
 * move that asks first, armed in the menu and in the search's row. Then the
 * blackout: Players see black and its menu where the bar has room, else the
 * crossed eye and the DM menu it opens, End the blackout first. Each size
 * starts where the one before left the DM, on the open field, so it spends
 * two scene changes and its load.
 */
async function qolElsewhereScreens(sweep: Sweep, page: Page, frames: SocketHold, scenes: { crypt: string; field: string }): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  await dmOnScene(page, scenes.crypt);
  let menu = await openChipMenu(page, "dm", "dm");
  if (menu) {
    if (!/only on /.test(await chipItem(menu, "follow").innerText())) sweep.lines.push(`${sweep.at} qe-dm-menu-elsewhere: Follow me has no "only on" note`);
    await sweep.measure(page, "qe-dm-menu-elsewhere", menu);
    const move = chipItem(menu, "movePlayers");
    frames.hold = /"room\.setPlayerScene"/;
    try {
      await move.click();
      if (await showsWithin(move.getByText("Moving players…"), 5_000)) {
        // The spinner is measured still, as reduced motion draws it: turning, its box grows and shrinks with each frame.
        await page.emulateMedia({ reducedMotion: "reduce" });
        await sweep.measure(page, "qe-dm-menu-waiting", menu);
        await page.emulateMedia({ reducedMotion: null });
      } else await sweep.missing(page, "qe-dm-menu-waiting", "a held move never said Moving players…");
    } finally {
      releaseHeld(frames);
    }
    await waitFor("the players on the crypt", () => (dmSocket.state?.meta.playerSceneId === scenes.crypt ? true : null));
    await menu.waitFor({ state: "detached" });
    await playersHome();
  } else await sweep.missing(page, "qe-dm-menu-elsewhere", "the DM chip opened no menu on the crypt");

  menu = await openChipMenu(page, "dm", "dm");
  if (menu) {
    // A scene id the server has never had makes it refuse the move, so the item says why in its place.
    const nowhere = uuidv7();
    frames.spoil = (frame) => (frame.includes('"room.setPlayerScene"') ? frame.split(scenes.crypt).join(nowhere) : frame);
    try {
      const move = chipItem(menu, "movePlayers");
      await move.click();
      if (await shows(menu.getByText(/^Players not moved\./).first())) await sweep.measure(page, "qe-dm-menu-refused", menu);
      else await sweep.missing(page, "qe-dm-menu-refused", "a refused move said nothing in its item");
    } finally {
      frames.spoil = null;
    }
    await shutChipMenu(page, menu);
  }

  await dmOnScene(page, scenes.field);
  menu = await openChipMenu(page, "dm", "dm");
  if (menu) {
    await chipItem(menu, "movePlayers").click();
    if (await shows(chipItem(menu, "movePlayers:anyway"))) await sweep.measure(page, "qe-dm-menu-armed", menu);
    else await sweep.missing(page, "qe-dm-menu-armed", "a move to a scene with fog off did not ask");
    await shutChipMenu(page, menu);
  }
  // The same ask in the search's row: the first Enter arms it with the warning under it, and nothing is sent (design-v1-qol.md 5, Acting).
  const sheet = await openSearch(page, "move players here");
  if (sheet) {
    const row = sheet.locator('[data-search-row="item:movePlayers"]');
    if (await shows(row)) {
      await row.click();
      if (await shows(sheet.getByText("Fog is off here, so players will see the whole scene.").first())) await sweep.measure(page, "qe-search-warning", dialogBox(sheet));
      else await sweep.missing(page, "qe-search-warning", "the row's move did not ask");
    } else await sweep.missing(page, "qe-search-warning", "no Move players here row");
    await shutSearch(page);
  } else await sweep.missing(page, "qe-search-warning", "Ctrl+K opened no search");
  if (dmSocket.state?.meta.playerSceneId !== run.sceneId) sweep.lines.push(`${sweep.at} qe-dm-menu-armed: an armed move sent the players away`);

  await ops.send({ t: "view.blackout", blackout: true });
  try {
    const black = barChip(page, "blackout");
    const eye = page.locator('header[data-rvtt-topbar] [data-chip="dm"][data-chip-form="eye"]');
    await waitFor("Players see black or the crossed eye", async () => ((await visible(black)) || (await visible(eye)) ? true : null), SHOWS_MS).catch(() => null);
    if (await visible(black)) {
      await sweep.measure(page, "qe-chip-blackout", black);
      const own = await openChipMenu(page, "blackout", "blackout");
      if (own) {
        await sweep.measure(page, "qe-blackout-menu", own);
        await shutChipMenu(page, own);
      } else await sweep.missing(page, "qe-blackout-menu", "Players see black opened no menu");
    } else if (await visible(eye)) {
      await sweep.measure(page, "qe-chip-eye", eye);
      const own = await openChipMenu(page, "dm", "dm");
      if (own) {
        await sweep.measure(page, "qe-dm-menu-blackout", own);
        await shutChipMenu(page, own);
      } else await sweep.missing(page, "qe-dm-menu-blackout", "the crossed eye opened no menu");
    } else sweep.lines.push(`${sweep.at} qe-chip-blackout: a blackout shows neither Players see black nor the crossed eye`);
    await sweep.measure(page, "qe-bar-blackout", barRow(page));
  } finally {
    await ops.send({ t: "view.blackout", blackout: false });
  }
}

/** The bar in a fight on Thorn's turn (qe-c): the row with the turn chip's next faces and the DM's Next where the strip is in the row, else the band with Next at its end. */
async function qolFightScreens(sweep: Sweep, page: Page, at: { size: Size; scale: number }): Promise<void> {
  const next = page.locator("header[data-rvtt-topbar]").getByRole("button", { name: "Next turn", exact: true });
  if (!(await shows(next))) return sweep.missing(page, "qe-next", "a fight showed the DM no Next");
  await sweep.measure(page, "qe-next", next);
  const band = turnBand(page);
  if (await visible(band)) await sweep.measure(page, "qe-band", band);
  else {
    await sweep.measure(page, "qe-bar-fight", barRow(page));
    // Four in the fight leave three next faces, which a 1440 px bar at 100% has room for (design-v1-qol.md 4, The give-way).
    if (at.size.width === 1440 && at.scale === 1 && !(await visible(page.locator("header[data-rvtt-topbar] [data-turn-faces]")))) sweep.lines.push(`${sweep.at} qe-bar-fight: the turn chip shows no next faces at 1440 px`);
  }
  if (bandOnlyLayout(at) && !(await visible(band))) sweep.lines.push(`${sweep.at} qe-band: a phone's fight has no band with Next`);
}

/**
 * The words a box cuts: a text that an ellipsis shortens, or one that lies
 * past the edge of an ancestor that clips across. The alignment sweep
 * measures positions, which a cut word keeps, so a band that reads
 * "Your t…" needs this check beside it (LP32-POLISH e).
 */
async function cutWords(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) => {
    const top = root;
    const cut: string[] = [];
    for (const el of Array.from(top.querySelectorAll("*"))) {
      if (el.children.length > 0 || !(el.textContent ?? "").trim()) continue;
      if (getComputedStyle(el).textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1) cut.push(`${el.textContent} (ellipsis)`);
      const box = el.getBoundingClientRect();
      for (let up = el.parentElement; up && up !== top.parentElement; up = up.parentElement) {
        const x = getComputedStyle(up).overflowX;
        if (x !== "hidden" && x !== "clip") continue;
        const edge = up.getBoundingClientRect();
        if (box.right > edge.right + 1 || box.left < edge.left - 1) cut.push(`${el.textContent} (past its box)`);
        break;
      }
    }
    return cut;
  });
}

/**
 * Pat's page on his turn (qe-d): his bar's row with his chip, the You menu,
 * the X-card's sheet, the search's sheet as a player has it, and his bar as
 * Find my token opens it, with End turn at its right end on a phone and in
 * the expanded bar (audit Q5 and Q6).
 */
async function qolPatScreens(sweep: Sweep, page: Page, at: { size: Size; scale: number }): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  await afterFlare(page);
  await sweep.measure(page, "qe-pat-bar", barRow(page));
  const band = turnBand(page);
  if (await visible(band)) {
    await sweep.measure(page, "qe-pat-band", band);
    for (const words of await cutWords(band)) sweep.lines.push(`${sweep.at} qe-pat-band: ${words} is cut on his own turn`);
  }
  await sweep.measure(page, "qe-chip-you", barChip(page, "you"));
  const menu = await openChipMenu(page, "you", "you");
  if (menu) {
    await sweep.measure(page, "qe-you-menu", menu);
    await chipItem(menu, "xcard").click();
    const card = page.getByRole("dialog", { name: "X-card", exact: true });
    if (await shows(card)) await sweep.measure(page, "qe-xcard", dialogBox(card));
    else await sweep.missing(page, "qe-xcard", "the You menu's X-card opened nothing");
    await page.keyboard.press("Escape");
    await card.waitFor({ state: "detached" });
  } else await sweep.missing(page, "qe-you-menu", "Pat's chip opened no menu");

  const sheet = await openSearch(page);
  if (sheet) {
    await sweep.measure(page, "qe-pat-search", dialogBox(sheet));
    await shutSearch(page);
  } else await sweep.missing(page, "qe-pat-search", "Ctrl+K opened no search for Pat");

  await page.getByRole("button", { name: "Find my token", exact: true }).first().click();
  const bar = page.getByRole("dialog", { name: "Thorn actions" });
  if (!(await shows(bar))) return sweep.missing(page, "qe-pat-find", "Find my token opened no bar for Thorn");
  await sweep.measure(page, "qe-pat-find", bar);
  // An upright phone's strip holds End turn: in its quick row where it fits, else in its play row (endTurnInBar), where 320 x 568 at 130% and a 390 px phone at 150% have it (D-261221-006).
  if (uprightLayout(at)) {
    const expands = (await bar.getAttribute("data-bar-state")) === "rest" && (await bar.getByRole("button", { name: "Expand", exact: true }).count()) > 0;
    const found = await endTurnInBar(bar, { restore: true });
    console.log(`${sweep.at} qe-pat-find: End turn in ${found.place ?? "neither row"}`);
    if (found.place === null) sweep.lines.push(`${sweep.at} qe-pat-find: Thorn's own bar has no End turn on his turn`);
    else if (!found.reached) sweep.lines.push(`${sweep.at} qe-pat-find: Thorn's End turn in ${found.place} takes no tap once scrolled into view`);
    if (expands) {
      await expandBar(bar);
      await sweep.measure(page, "qe-pat-bar-expanded", bar);
      const opened = await endTurnInBar(bar);
      console.log(`${sweep.at} qe-pat-bar-expanded: End turn in ${opened.place ?? "neither row"}`);
      if (opened.place === null) sweep.lines.push(`${sweep.at} qe-pat-bar-expanded: the expanded bar has no End turn on his turn`);
      else if (!opened.reached) sweep.lines.push(`${sweep.at} qe-pat-bar-expanded: the expanded bar's End turn takes no tap once scrolled into view`);
    }
  }
  await closeBar(bar);
}

/**
 * How far the row's parts are laid out past either side of the row, in
 * screen px, by their margin boxes: the last button's 44 px target reaches
 * 8 px past the row by design, into the bar's padding, by a margin that
 * takes those px back (RoomChrome.tsx FitButton), so the row's scroll
 * width always runs over its client width there. A part whose margin box
 * runs past is the bar out of room.
 */
async function rowOverrun(row: Locator, scale: number): Promise<{ px: number; what: string }> {
  return row.evaluate((el, scale) => {
    type Box = { left: number; right: number; width: number; height: number };
    type Node = { getBoundingClientRect(): Box; children: ArrayLike<Node>; textContent: string | null; tagName: string; getAttribute(n: string): string | null; ownerDocument: { defaultView: { getComputedStyle(n: Node): { position: string; visibility: string; display: string; marginLeft: string; marginRight: string } } } };
    const node = el as unknown as Node;
    const view = node.ownerDocument.defaultView;
    const box = node.getBoundingClientRect();
    let most = { px: 0, what: "" };
    for (const part of Array.from(node.children)) {
      const cs = view.getComputedStyle(part);
      const r = part.getBoundingClientRect();
      // Laid out apart or not drawn: a live region placed out of sight is no part of the row.
      if (cs.position === "absolute" || cs.position === "fixed" || cs.visibility === "hidden" || cs.display === "none" || r.width < 1.5 || r.height < 1.5) continue;
      const past = Math.max(box.left - (r.left - parseFloat(cs.marginLeft) * scale), r.right + parseFloat(cs.marginRight) * scale - box.right);
      if (past > most.px) most = { px: Math.round(past * 10) / 10, what: `${part.tagName.toLowerCase()} "${(part.getAttribute("aria-label") ?? part.textContent ?? "").trim().slice(0, 40)}"` };
    }
    return most;
  }, scale);
}

/** design-v1-qol.md 4's worst case: 900 x 900 at 100% and 1170 x 900 at 130%, both a 540 layout px bar wide enough to keep the wide row. */
const QOL_WORST: { size: Size; scale: number }[] = [
  { size: { name: "900x900", width: 900, height: 900, touch: false }, scale: 1 },
  { size: { name: "1170x900", width: 1170, height: 900, touch: false }, scale: 1.3 },
];

export function qolBarTests(): void {
  test(`qe-a. the DM's top bar at rest: the row, the DM chip, Search on the bar, the DM menu, Show a handout…'s dialog, the clock chip and its steps or the menu's Time, the search empty and full, the Panels list's field and Members' Your color, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    await ops.endFight();
    await playersHome();
    await ops.send({ t: "clock.start", id: uuidv7(), at: 20 * 3_600, shown: true, calendar: { kind: "days" } });
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`qe-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, run.sceneId);
        await qolRestScreens(sweep, page, at);
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "clock.stop" }).catch(() => {});
    }
    assert.deepEqual(lines, [], "the DM's top bar, its menu or the search out of line");
    withinSnapshotBudget("qe-a");
  });

  test(`qe-b. the DM menu on another scene with Follow me's note, a move waiting, refused and asking first, the search's row asking, and the blackout's chip and menu or the crossed eye, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    const scenes = { crypt: await cryptScene(), field: await openFieldScene() };
    await playersHome();
    const lines: string[] = [];
    try {
      // A session for the phones and one for the desk: each size spends its load and two scene changes.
      for (const group of [FU30_AT.filter((at) => at.size.touch), FU30_AT.filter((at) => !at.size.touch)]) {
        await newDmSession();
        for (const at of group) {
          const sweep = new Sweep(`qe-${atName(at)}`);
          const page = await dmPageFor(at.size);
          page.setDefaultTimeout(10_000);
          const frames = await heldFrames(page);
          await openAt(page, at.size, at.scale);
          await waitFor("the DM's snapshot", () => dmSocket.state);
          try {
            await qolElsewhereScreens(sweep, page, frames, scenes);
          } finally {
            releaseHeld(frames);
            frames.spoil = null;
            await playersHome();
          }
          console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
          lines.push(...sweep.lines);
        }
        withinSnapshotBudget("qe-b");
      }
    } finally {
      await playersHome();
      if (dm && !dm.isClosed()) await dmOnScene(dm, run.sceneId).catch(() => {});
    }
    assert.deepEqual(lines, [], "the DM menu elsewhere, a move's states or the blackout out of line");
  });

  test(`qe-c. the DM's bar in a fight on Thorn's turn: the turn chip with its next faces and Next in the row, or the band with Next at its end, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    await playersHome();
    await restartFight();
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`qe-${atName(at)}`);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await dmOnScene(page, run.sceneId);
      await closeSheets(page);
      await escapeAll(page);
      await qolFightScreens(sweep, page, at);
      console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "the DM's bar or band in a fight out of line");
    withinSnapshotBudget("qe-c");
  });

  test(`qe-d. Pat's page on his turn: his bar's row and chip, the You menu, the X-card's sheet, his search, and Thorn's bar from Find my token with End turn at its end on a phone and in the expanded bar, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await restartFight();
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`qe-pat-${atName(at)}`);
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await qolPatScreens(sweep, pat, at);
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await pat.goto("about:blank").catch(() => {});
    }
    assert.deepEqual(lines, [], "Pat's bar, his menu or his token's bar out of line");
  });

  test(`qe-e. the bar at its most crowded, design-v1-qol.md 4's worst case at 900 x 900 and 1170 x 900 at 130%: for the DM a fight on the long-named boss's turn with its timer run over, a blackout, two map phases, the clock and music, and for Pat his own turn with its timer run over, within ${LIMIT_PX} px`, async () => {
    const crypt = await cryptScene();
    const lib = await soundsReady();
    await freshDm();
    const lines: string[] = [];
    try {
      await ops.send({ t: "clock.start", id: uuidv7(), at: 20 * 3_600, shown: true, calendar: { kind: "days" } });
      await ops.send({ t: "music.play", run: uuidv7(), playlistId: lib.playlist, order: lib.music, index: 0, repeat: "all", fade: 5 });
      await ops.send({ t: "room.update", settings: { turnTimerSec: 2 } });
      await fightSeen(await restartFight());
      const boss = await waitFor("the boss's row in the fight", () => (dmSocket.state?.encounter?.activeEntryId ? dmSocket.state.encounter.entries.find((e) => e.tokenId === run.ids.boss)?.id ?? null : null));
      await turnTo(boss);
      await ops.send({ t: "view.blackout", blackout: true });
      for (const at of QOL_WORST) {
        const sweep = new Sweep(`qe-worst-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, crypt);
        // The timer runs over two seconds into the turn, and the bar steps again for its short form (design-v1-qol.md 4, The give-way, step 12).
        await page.locator('header[data-rvtt-topbar] [role="timer"]').filter({ hasText: /^\+/ }).first().waitFor({ timeout: 10_000 }).catch(() => {});
        await page.waitForTimeout(500);
        await sweep.measure(page, "qe-worst-dm", barRow(page));
        const overflow = await rowOverrun(barRow(page), at.scale);
        if (overflow.px > LIMIT_PX) sweep.lines.push(`${sweep.at} qe-worst-dm: ${overflow.what} runs ${overflow.px} px past the row's edge`);
        lines.push(...sweep.lines);
      }
      await ops.send({ t: "view.blackout", blackout: false });
      await ops.send({ t: "music.stop" });
      await restartFight();
      for (const at of QOL_WORST) {
        const sweep = new Sweep(`qe-worst-pat-${atName(at)}`);
        pat.setDefaultTimeout(10_000);
        await openAt(pat, at.size, at.scale);
        await pat.locator('header[data-rvtt-topbar] [role="timer"]').filter({ hasText: /^\+/ }).first().waitFor({ timeout: 10_000 }).catch(() => {});
        await afterFlare(pat);
        await sweep.measure(pat, "qe-worst-pat", barRow(pat));
        const overflow = await rowOverrun(barRow(pat), at.scale);
        if (overflow.px > LIMIT_PX) sweep.lines.push(`${sweep.at} qe-worst-pat: ${overflow.what} runs ${overflow.px} px past the row's edge`);
        lines.push(...sweep.lines);
      }
    } finally {
      await pat.goto("about:blank").catch(() => {});
      await ops.send({ t: "room.update", settings: { turnTimerSec: 0 } }).catch(() => {});
      await ops.send({ t: "view.blackout", blackout: false }).catch(() => {});
      await ops.send({ t: "sound.stopAll" }).catch(() => {});
      await ops.send({ t: "clock.stop" }).catch(() => {});
      if (dm && !dm.isClosed()) await dmOnScene(dm, run.sceneId).catch(() => {});
      await restartFight();
    }
    assert.deepEqual(lines, [], "the crowded bar out of line or past its box");
    withinSnapshotBudget("qe-e");
  });
}

/** FU39-C: the builder, scene settings, view choice and the folding panels in its own room (E2E-SPLIT). */
alignmentFile("the builder, scene settings and view choice", () => {
  roomTest();
  md4Tests();
  sceneSettingsTests();
  isoChoiceTests();
  clockTests();
  panelGroupTests();
  qolBarTests();
  noErrorsTest();
});
