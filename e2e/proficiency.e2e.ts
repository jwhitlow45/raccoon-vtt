import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { type Locator, type Page } from "playwright-core";
import { uuidv7 } from "../shared/ids.ts";
import { barControl, expandBar, multiSelect, ROOT, tapCell, waitFor } from "./harness.ts";
import { INTER_FILES } from "../client/lib/interFont.ts";
import { containmentLines, popoverScrollbarLines, proficiencyHeightLines, proficiencyLines, rollingGridLines, rollRowLines, saveOutlineLines } from "./helpers/alignment.ts";
import { foldLine, foldValue, openGroup, openStatBlock } from "./helpers/groups.ts";
import { dismissToasts } from "./helpers/toasts.ts";
import { alignmentFile, noErrorsTest, roomTest, Sweep, closeSheets, escapeAll, selectToken, visible, openPanel, pat, ops, run, playerRequestCard, alertCard, SHOWS_MS, rollMenuScreen, patOps, dmSocket, openDice, discardSave, restartFight, dmContext, SCALES, markedUnit, markedLabel, FL7_BLOCK, actor, srdActor, SIZES, shots, dmPageFor, openAt, thornsPage, type Size, COMBAT_SMALL, resetThorn, dm } from "./alignmentRoom.ts";

const FL7 = { monster: uuidv7(), token: uuidv7(), companion: uuidv7(), block: uuidv7(), dragon: uuidv7() };
const FL7_MONSTER_AT = { x: 1, y: 2 };
const FL7_COMPANION_AT = { x: 2, y: 2 };
const FL7_DRAGON_AT = { x: 1, y: 8 };
const FL7_STATS = {
  abilities: { str: 10, dex: 14, con: 10, int: 10, wis: 14, cha: 10 },
  saves: ["dex", "con"],
  skills: { athletics: "prof", "animal-handling": "prof", "sleight-of-hand": "expert", perception: "expert" },
  jack: true,
  adjust: { allSaves: 1 },
  defenses: {},
  rolls: [],
};

/** KIND_SIZES.line (client/lib/kindLooks.ts) and Roller.tsx LAST_LINE_PX, in CSS px before the interface size. */
const FL7_GROUP_ROW = 48;
const FL7_LAST_LINE = 44;

/**
 * A screen with marks: `aligned` (the root unless given) measured by the
 * sweep, each mark the border it should be and adding no height, and at
 * least one mark in sight unless `optional`, as a folded line whose marked
 * parts are past its cut is.
 */
async function proficiencyScreen(sweep: Sweep, page: Page, screen: string, root: Locator, aligned: Locator = root, optional = false): Promise<void> {
  await root.locator('[data-proficiency-level="prof"], [data-proficiency-level="expert"]').first().waitFor({ state: "attached" });
  await root.first().evaluate(async (node) => {
    await (node as unknown as { ownerDocument: { fonts: { ready: Promise<unknown> } } }).ownerDocument.fonts.ready;
  });
  await sweep.measure(page, `fl7-${screen}`, aligned);
  await sweep.add(page, `fl7-${screen}`, await proficiencyLines(root, `${sweep.at} fl7-${screen}`, !optional));
  await sweep.add(page, `fl7-${screen}`, await proficiencyHeightLines(root, `${sweep.at} fl7-${screen}`, !optional));
}

/**
 * A text surface that is not a roll (D-261030-539): `root` is measured by
 * the sweep and holds no frame, no tint and no unseen proficiency picture,
 * and no line that lists proficiencies, which FL-15 took out (D-261030-588).
 */
async function noMarks(sweep: Sweep, page: Page, screen: string, root: Locator, aligned: Locator = root): Promise<void> {
  await root.first().waitFor();
  await sweep.measure(page, `fl13-${screen}`, aligned);
  assert.equal(await root.locator("[data-proficiency-mark], [data-proficiency-label], [data-proficiency-marker]").count(), 0, `fl13: ${sweep.at} ${screen} holds a proficiency mark`);
  assert.equal(await root.locator("p").filter({ hasText: /^\s*(Proficiencies|Expertise)\b/ }).count(), 0, `fl15: ${sweep.at} ${screen} lists proficiencies in a line`);
}

/**
 * FL-15 (D-261030-588): the first six-ability grid in `root` outlines the
 * boxes of `want`, such as ["DEX", "WIS"], and no others, and every
 * outline in `root` is the one saveOutlineLines checks, by its style and
 * by its pixels.
 */
async function saveOutlines(sweep: Sweep, page: Page, screen: string, root: Locator, want: readonly string[]): Promise<void> {
  const grid = root.locator("[data-ability-grid]").first();
  await grid.waitFor();
  // A rolling grid's boxes carry the abbreviation in a data-marked span, a text grid's in a dt (docs/design/design-v1-stat-block-rolls.md 3.1).
  const outlined = (await grid.locator(":scope > [data-save-proficient] :is(dt, [data-ability-abbr])").allTextContents()).map((t) => t.trim().toUpperCase());
  assert.deepEqual(outlined, want, `fl15: ${sweep.at} ${screen} outlines the boxes of its proficient saves`);
  await sweep.add(page, `fl15-${screen}`, await saveOutlineLines(page, root, `${sweep.at} fl15-${screen}`, want.length > 0));
}

/**
 * The app's own Inter for the helper checks' pages, which are not the app's
 * and so do not load it: a frame's padding is set to clear Inter's marks,
 * and the system's sans-serif differs on each platform.
 */
const INTER_FACE = `<style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${readFileSync(path.join(ROOT, "public", INTER_FILES.roman)).toString("base64")}) format("woff2");font-weight:100 900}</style>`;

/** The test name `words` names in `root` carries `level`: its tooltip and its picture's name say it, and neither has neither. */
async function proficiencyLevel(root: Locator, words: RegExp, level: "none" | "prof" | "expert"): Promise<void> {
  const label = root.locator("[data-proficiency-label]").filter({ hasText: words }).first();
  await label.waitFor();
  await waitFor(`fl7: ${words} resolves to ${level}`, async () => (await label.getAttribute("data-proficiency-level")) === level || null);
  const word = level === "prof" ? "Proficient" : level === "expert" ? "Expertise" : null;
  assert.equal(await label.getAttribute("title"), word, `fl7: ${words} has its tooltip`);
  assert.equal(await label.getByRole("img").count(), word ? 1 : 0, `fl7: ${words} names its level for a screen reader`);
  if (word) assert.equal(await label.getByRole("img").getAttribute("aria-label"), word);
}

/** The number of columns a grid lays out. */
async function gridColumns(grid: Locator): Promise<number> {
  return grid.evaluate((node) => (node as unknown as { ownerDocument: { defaultView: { getComputedStyle(n: unknown): { gridTemplateColumns: string } } } }).ownerDocument.defaultView.getComputedStyle(node).gridTemplateColumns.split(" ").length);
}

/** A box's height in CSS px before the interface size. */
async function heightOf(node: Locator): Promise<number> {
  return node.evaluate((el) => {
    const e = el as unknown as { currentCSSZoom?: number; getBoundingClientRect(): { height: number } };
    return e.getBoundingClientRect().height / (e.currentCSSZoom ?? 1);
  });
}

async function unfoldProficiencyOptions(host: Locator): Promise<Locator> {
  const options = host.locator("[data-roll-options]");
  // The options load after the panel. Folded lines can already hold some of the same names.
  for (const name of ["Saves and checks", "Skills"]) {
    await foldLine(options, name).waitFor();
    await openGroup(options, name);
  }
  return options;
}

/**
 * The Dice panel's options for one creature, open and folded: every save
 * and skill button carries its level, the saves stay three across, a
 * folded group says a few of its rolls in plain words, and for the PC the
 * sticky line keeps its 44 px with the result's label marked.
 */
async function proficiencyOptions(sweep: Sweep, page: Page, host: Locator, kind: "pc" | "monster" | "companion", shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  const options = await unfoldProficiencyOptions(host);
  await proficiencyLevel(options, /^Animal Handling$/, "prof");
  await proficiencyLevel(options, /^Sleight of Hand$/, "expert");
  await proficiencyLevel(options, /^Perception$/, kind === "pc" ? "expert" : "none");
  await proficiencyLevel(options, /^STR$/, kind === "pc" ? "none" : "prof");
  await proficiencyLevel(options, /^DEX$/, kind === "pc" ? "prof" : "none");
  assert.equal(await options.locator("[data-proficiency-label]").count(), 24, "fl7: six saves and eighteen skills, no plain check");
  const saves = options.getByRole("group", { name: "Saves", exact: true }).locator(":scope > div").last();
  assert.equal(await gridColumns(saves), 3, `fl7: ${sweep.at} the saves stay three across`);
  const dexterity = options.getByRole("button", { name: /^DEX [^,]*, Dexterity save/ }).first();
  assert.match((await dexterity.getAttribute("aria-label")) ?? "", kind === "pc" ? /^DEX [^,]*, Dexterity save, proficient/ : /^DEX [^,]*, Dexterity save(?!, proficient)/, "fl7: the button's name says its level");
  await proficiencyScreen(sweep, page, `${kind}-dice`, options);
  if (kind !== "companion") {
    await options.getByRole("button", { name: "Saves and checks", exact: true }).evaluate((node) => (node as unknown as { scrollIntoView(o: object): void }).scrollIntoView({ block: "start" }));
    await shot(page, `${kind}-options-open`);
  }
  for (const [name, screen] of [["Saves and checks", "saves"], ["Skills", "skills"]] as const) {
    const fold = foldLine(options, name);
    await fold.click();
    assert.equal(await fold.getAttribute("aria-expanded"), "false", `fl7: ${name} folds`);
    assert.notEqual(await foldValue(fold), "", `fl7: folded ${name} says what it holds`);
    // The levels show once it is open: its line names a few rolls and draws nothing on them.
    assert.equal(await fold.locator("[data-proficiency-label], [data-proficiency-mark]").count(), 0, `fl18: ${sweep.at} folded ${name} marks a name`);
    await sweep.measure(page, `fl18-${kind}-${screen}-folded`, fold);
    if (kind !== "companion") {
      await fold.scrollIntoViewIfNeeded();
      await shot(page, `${kind}-${screen}-folded`);
    }
    await fold.click();
  }
  if (kind === "pc") {
    const skill = options.getByRole("button", { name: /^Sleight of Hand [^,]*, Sleight of Hand check, expertise/ }).first();
    await skill.click();
    const last = host.locator("[data-dice-last]");
    await proficiencyLevel(last, /^Sleight of Hand check$/, "expert");
    const line = last.locator(":scope > div").first();
    assert.ok(Math.abs((await heightOf(line)) - FL7_LAST_LINE) <= 1, `fl7: ${sweep.at} the sticky line keeps ${FL7_LAST_LINE} px`);
    await proficiencyScreen(sweep, page, "sticky-result", last);
    await shot(page, "pc-sticky-result");
  }
}

async function proficiencyToken(sweep: Sweep, page: Page, name: string, at: { x: number; y: number }, screen: string, shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  // Expanding the previous bar pans the map. Closing it keeps that pan, which can leave the next token under the header.
  await page.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
  const bar = await selectToken(page, name, at);
  assert.ok(bar, `fl7: ${name}'s token bar opens`);
  await expandBar(bar);
  const more = bar.getByRole("button", { name: "More stats", exact: true });
  if (await visible(more)) await more.click();
  await noMarks(sweep, page, `${screen}-summary`, bar.locator("[data-saves]"));
  if (screen === "dragon") {
    await sweep.measure(page, "fl7-dragon-bar", bar);
    if (sweep.at.endsWith("390x844-1")) {
      const tops = await bar.locator("[data-saves] [data-saves-part] > span").evaluateAll((labels) => labels.map((el) => Math.round((el as unknown as { getBoundingClientRect(): { top: number } }).getBoundingClientRect().top)));
      assert.equal(tops.length, 7, "fl7: the dragon bar holds the heading and six saves");
      // A line, not a stop, so one run lists every surface out of place.
      if (Math.max(...tops) - Math.min(...tops) > 2) await sweep.add(page, "fl7-dragon-bar", [`${sweep.at} fl7-dragon-bar: the dragon's heading and saves wrap at 390x844: ${JSON.stringify(tops)}`]);
    }
    await shot(page, "dragon-bar");
  }
  const panel = await openPanel(page, "Token");
  await openStatBlock(panel);
  const grid = panel.locator("[data-ability-grid]").first();
  await grid.waitFor();
  assert.equal(await gridColumns(grid), 3, `fl7: ${sweep.at} the ability grid stays three across`);
  await noMarks(sweep, page, `${screen}-block`, panel);
  // FL-15 (D-261030-588): the block outlines its proficient saves' boxes, and its Skills line, as printed, shows the rest.
  await saveOutlines(sweep, page, `${screen}-block`, panel, screen === "dragon" ? ["DEX", "WIS"] : ["STR", "CON"]);
  if (screen === "dragon") {
    await panel.locator("p").filter({ hasText: /^Skills Perception \+11, Stealth \+5$/ }).waitFor();
    await panel.locator("[data-ability-grid]").first().scrollIntoViewIfNeeded();
    await shot(page, "dragon-block");
  }
}

/** Requests, answers and chips: a question for one creature marks its test, and an answer's line keeps its words. */
async function proficiencyRequests(sweep: Sweep, page: Page, shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  await closeSheets(pat);
  await escapeAll(pat);
  await closeSheets(page);
  await escapeAll(page);
  const id = uuidv7();
  await ops.send({ t: "roll.ask", request: { id, test: { kind: "check", choices: [{ ability: "wis", skill: "perception" }] }, dc: 14, dcShown: true, resultShown: true, targets: [{ characterId: run.ids.thornChar }] } });
  try {
    const card = await playerRequestCard(pat);
    assert.ok(card, "fl7: the player's request is reachable from its card or summary");
    await card.getByText("The DM asks for a Wisdom (Perception) check, DC 14.", { exact: true }).waitFor();
    await proficiencyLevel(card, /^Wisdom \(Perception\)$/, "expert");
    await proficiencyScreen(sweep, pat, "player-request", card);
    await shot(pat, "player-request");
    const title = /^Roll request: WIS \(Perception\) check/;
    let dmCard = await alertCard(page, title);
    assert.ok(dmCard, "fl7: the DM request is reachable from its card or summary");
    const toggle = dmCard.locator("button[aria-expanded]").first();
    assert.match((await toggle.textContent()) ?? "", /^WIS \(Perception\) check, DC 14/, "fl7: the desk's title keeps its words");
    if ((await toggle.getAttribute("aria-expanded")) !== "true") {
      const opened = await dmCard.elementHandle();
      await toggle.click();
      let last = "";
      let still = 0;
      await waitFor("fl7: the expanded DM request holds still or moves into Alerts", async () => {
        const box = JSON.stringify(await opened?.boundingBox().catch(() => null));
        still = box === last ? still + 1 : 0;
        last = box;
        return still >= 2 ? true : null;
      }, SHOWS_MS);
      await opened?.dispose();
      dmCard = await alertCard(page, title);
      assert.ok(dmCard, "fl7: the expanded DM request stays reachable");
    }
    await proficiencyLevel(dmCard, /^WIS \(Perception\)$/, "expert");
    // The rows under the title keep a 2 px offset from before FL-7 (the name and its line beside Roll and the marks), so the sweep measures the title FL-7 marks.
    await proficiencyScreen(sweep, page, "dm-request", dmCard, toggle);
    // Thorn still waits: the DM's Roll for him, its menu over the card, marks and all.
    await rollMenuScreen(sweep, page, "dpf1-menu-dm-request", dmCard.getByRole("button", { name: /^Roll .+ for Thorn/ }).first(), /^Roll options for Roll .+ for Thorn/, dmCard, () => alertCard(page, title));
    await patOps.send({ t: "roll.dice", tag: uuidv7(), rollId: id, target: { characterId: run.ids.thornChar } });
    await waitFor("fl7: the player's rolled answer", () => dmSocket.state?.rolls[id]?.targets[0]?.dice);
    await dmCard.getByText(/^rolled \d+ \(/).waitFor();
    await sweep.measure(page, "fl7-dm-answer", toggle);
    await shot(page, "dm-request-answered");
    const fold = card.getByRole("button", { name: "Done, fold it into a chip", exact: true });
    if (await visible(fold)) await fold.click();
    const chip = pat.getByRole("button", { name: /^WIS \(Perception\), expertise check: rolled/ }).filter({ visible: true }).first();
    await chip.waitFor();
    await proficiencyLevel(chip, /^WIS \(Perception\)$/, "expert");
    await proficiencyScreen(sweep, pat, "player-chip", chip);
    await shot(pat, "player-chip");
  } finally {
    await ops.send({ t: "roll.close", rollIds: [id] });
  }
  const choiceId = uuidv7();
  await ops.send({ t: "roll.ask", request: { id: choiceId, test: { kind: "check", choices: [{ ability: "wis", skill: "perception" }, { ability: "wis", skill: "animal-handling" }] }, dcShown: true, resultShown: true, targets: [{ characterId: run.ids.thornChar }] } });
  try {
    const card = await playerRequestCard(pat);
    assert.ok(card, "fl7: the player's choices are reachable from their card or summary");
    await proficiencyLevel(card, /^Wisdom \(Perception\)$/, "expert");
    await proficiencyLevel(card, /^Wisdom \(Animal Handling\)$/, "prof");
    await card.getByRole("radio", { name: /^Wisdom \(Perception\) [+−-]\d+, expertise$/ }).waitFor();
    await proficiencyScreen(sweep, pat, "player-choices", card);
    await shot(pat, "player-choices");
  } finally {
    await ops.send({ t: "roll.close", rollIds: [choiceId] });
  }
}

/** A toast, Recent rolls and the Log keep their words, a toast of several rolls its one line, and mark the label they name. */
async function proficiencyResults(sweep: Sweep, page: Page, shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  await openPanel(page, "Token");
  const roll = { formula: "1d20+8", label: "Perception check", creature: { characterId: run.ids.thornChar } };
  await patOps.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [roll] });
  // A natural 20 or 1 adds its verdict after the words, for a screen reader.
  const toast = page.locator("[data-toast]").filter({ hasText: /for Thorn, Perception check\./ }).filter({ visible: true }).last();
  await noMarks(sweep, page, "toast", toast);
  await shot(page, "toast-one-roll");
  await patOps.send({ t: "dice.roll", tag: uuidv7(), to: "all", rolls: [roll, roll] });
  const several = page.locator("[data-toast]").filter({ hasText: /rolled 2 Perception checks\./ }).filter({ visible: true }).last();
  assert.match((await several.textContent()) ?? "", /^[^\n]*rolled 2 Perception checks\.( Natural (20|1)\.)?$/, "fl7: the toast's words, no line per roll");
  const lines = await several.evaluate((node) => {
    const range = (node as unknown as { ownerDocument: { createRange(): { selectNodeContents(n: unknown): void; getClientRects(): ArrayLike<{ top: number; width: number }> } } }).ownerDocument.createRange();
    range.selectNodeContents(node);
    return new Set(Array.from(range.getClientRects()).filter((r) => r.width > 1).map((r) => Math.round(r.top))).size;
  });
  if (lines === 1) assert.ok(Math.abs((await heightOf(several)) - 44) <= 1, `fl7: ${sweep.at} a toast of several rolls stays one 44 px row`);
  await noMarks(sweep, page, "toast-several", several);
  await shot(page, "toast-several-rolls");
  const dice = await openDice(page);
  const recent = dice.locator("[data-dice-recent]");
  const recentFold = foldLine(recent, "Recent rolls");
  await recentFold.waitFor();
  if ((await recentFold.getAttribute("aria-expanded")) !== "true") await recentFold.click();
  await proficiencyLevel(recent, /^Perception check$/, "expert");
  await proficiencyScreen(sweep, page, "recent", recent);
  await recent.scrollIntoViewIfNeeded();
  await shot(page, "recent-rolls");
  await recentFold.click();
  const row = await heightOf(recentFold);
  assert.ok(Math.abs(row - FL7_GROUP_ROW) <= 1, `fl7: ${sweep.at} folded Recent rolls keeps its ${FL7_GROUP_ROW} px row: ${row.toFixed(1)}`);
  await sweep.measure(page, "fl7-recent-folded", recent);
  await shot(page, "recent-rolls-folded");
  const log = await openPanel(page, "Chat");
  // The Log's own controls are measured by fe-source.e2e.ts src-10, so the sweep measures the lines that name the roll.
  const rolled = log.locator("li").filter({ hasText: /Perception check/ });
  await rolled.first().waitFor();
  await noMarks(sweep, page, "log", log, rolled);
  await shot(page, "log");
  // The toasts stand over the map, where the group save's taps go next. A toast that will not close fails here, not at the test's timeout.
  await dismissToasts(page);
  assert.equal(await page.locator("[data-toast]").filter({ visible: true }).count(), 0, `fl7: ${sweep.at} toasts still over the map`);
}

async function proficiencyGroup(sweep: Sweep, page: Page, shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  const bar = await selectToken(page, "FL7 Monster", FL7_MONSTER_AT);
  assert.ok(bar, "fl7: group selection starts at the monster");
  await multiSelect(bar);
  await tapCell(page, FL7_COMPANION_AT);
  const group = page.locator('[role="dialog"][data-bar-mode]').filter({ hasText: /2 selected/ }).first();
  await group.waitFor();
  await (await barControl(group, "Roll")).click();
  const host = await openDice(page);
  await host.getByRole("button", { name: "Set up a group save…", exact: true }).click();
  await host.getByRole("combobox", { name: "Ability", exact: true }).selectOption("str");
  // Each row's name carries its creature's Strength save: the page names the save once for all of them (D-261029-415).
  await proficiencyLevel(host, /^FL7 Monster$/, "prof");
  await proficiencyLevel(host, /^FL7 Companion$/, "prof");
  await proficiencyScreen(sweep, page, "group-setup", host);
  await host.locator("[data-proficiency-label]").filter({ hasText: /^FL7 Monster$/ }).first().scrollIntoViewIfNeeded();
  await shot(page, "group-save");
  const rolled = () => (dmSocket.state?.log ?? []).filter((entry) => entry.data?.type === "dice" && entry.data.rolls.some((roll) => roll.tokenId === FL7.token)).length;
  const before = rolled();
  const start = host.getByRole("button", { name: /^Roll \d+ saves?( and ask \d+ players?)?$|^Ask \d+ players?$/ }).first();
  // The monster rolls on the server, so the page's Roll has a menu, with the batch help.
  await rollMenuScreen(sweep, page, "dpf1-menu-group-page", start, /^Roll options for Roll \d+ saves?/, host);
  await start.click();
  await waitFor("fl7: the group's server result lands", () => rolled() > before || null);
  await proficiencyScreen(sweep, page, "group-results", host);
  await shot(page, "group-save-rolled");
  await discardSave(host);
  const requests = Object.keys(dmSocket.state?.rolls ?? {});
  if (requests.length) await ops.send({ t: "roll.close", rollIds: requests });
  await closeSheets(page);
  const none = page.getByRole("button", { name: "Deselect all" }).first();
  if (await visible(none)) await none.click();
  const done = page.getByRole("button", { name: "Done", exact: true }).first();
  if (await visible(done)) await done.click();
}

async function proficiencyEncounter(sweep: Sweep, page: Page, shot: (page: Page, name: string) => Promise<void>): Promise<void> {
  await closeSheets(page);
  await escapeAll(page);
  const concentration = uuidv7();
  await ops.send({ t: "actor.effect.add", target: { tokenId: FL7.token }, effect: { id: concentration, key: "concentrating", spell: "Hex" } });
  await ops.send({ t: "actor.hp", target: { tokenId: FL7.token }, change: { kind: "damage", amount: 1 } });
  const card = await alertCard(page, "Concentration save for FL7 Monster");
  assert.ok(card, "fl7: concentration card is reachable");
  await proficiencyLevel(card, /^Concentration save$/, "prof");
  await proficiencyScreen(sweep, page, "concentration", card);
  await shot(page, "concentration");
  await rollMenuScreen(sweep, page, "dpf1-menu-concentration", card.getByRole("button", { name: /^Roll [+−-]\d+/ }).first(), /^Roll options for Concentration save for FL7 Monster$/, card, () => alertCard(page, "Concentration save for FL7 Monster"));
  await card.getByRole("button", { name: "Passed", exact: true }).click();
  await ops.send({ t: "actor.effect.remove", target: { tokenId: FL7.token }, effectId: concentration });
  await escapeAll(page);
  await ops.send({ t: "encounter.end" });
  await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: FL7.token, value: 20 }, { id: uuidv7(), tokenId: run.ids.thorn, value: 10 }] });
  await ops.send({ t: "encounter.next" });
  const effectId = uuidv7();
  await ops.send({ t: "actor.effect.add", target: { tokenId: FL7.token }, effect: { id: effectId, key: "frightened", save: { ability: "str", dc: 14 } } });
  await ops.send({ t: "encounter.next" });
  const waiting = page.locator('[data-alert-id^="saveEnds:"]').first();
  await waiting.waitFor({ state: "attached" });
  const title = await waiting.getAttribute("aria-label");
  assert.ok(title, "fl7: save-ends card names its save");
  const ends = await alertCard(page, title);
  assert.ok(ends, "fl7: save-ends card is reachable");
  // The save carries the mark, never its DC (FL7-R1-13).
  await proficiencyLevel(ends, /^Strength save$/, "prof");
  await proficiencyScreen(sweep, page, "save-ends", ends);
  await shot(page, "save-ends");
  await rollMenuScreen(sweep, page, "dpf1-menu-save-ends", ends.getByRole("button", { name: /^Roll [+−-]\d+/ }).first(), /^Roll options for Strength save.* for FL7 Monster$/, ends, () => alertCard(page, title));
  await ops.send({ t: "actor.effect.remove", target: { tokenId: FL7.token }, effectId });
  await ops.send({ t: "actor.hp", target: { tokenId: FL7.token }, change: { kind: "heal", amount: 1 } });
  await restartFight();
}

/**
 * The FL-7 rework's sizes (D-261030-437, 438 and 527): the alignment sizes, each
 * at 100% and 130%. The app has one theme, a dark one (globals.css), so
 * there is no second scheme to run. The phones are shot.
 */
const FL7_SIZES = ["1440x900", "390x844", "320x568"];

/** FL-7 has its own matrix so every surface it marks is measured, and shot on a phone. */
export function proficiencyTests(): void {
  test("fl12-helper. taking marks off finds one that adds height or cuts words, and puts it back", async () => {
    const page = await dmContext.newPage();
    try {
      for (const scale of SCALES) {
        await page.setContent(`<div id="root" style="width:180px;font:14px/20px sans-serif;zoom:${scale}">
          ${markedUnit("prof", "Save", { tail: " +5" })}
          ${markedUnit("expert", "Skill", { tail: " +7" })}
        </div><div id="cut" style="font:14px/20px sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;zoom:${scale}">${markedUnit("prof", "Perception", { style: "padding-inline:2px" })}</div><div id="empty"></div>`);
        const root = page.locator("#root");
        assert.deepEqual(await proficiencyHeightLines(root, "fl12-height"), [], "a frame on the line adds no row");
        // A mark that takes room, as a padded inline-block would, adds height. Taking it off must find that.
        await root.locator("[data-proficiency-mark]").first().evaluate((node) => {
          (node as unknown as { style: { cssText: string } }).style.cssText += ";display:inline-block;padding:6px";
        });
        assert.match((await proficiencyHeightLines(root, "fl12-height")).join("\n"), /change its height/, "a mark that adds height fails");
        assert.match(await root.locator("[data-proficiency-mark]").first().evaluate((node) => (node as unknown as { style: { cssText: string } }).style.cssText), /padding: 6px/, "the mark is put back after the check");
        // A box just wide enough for the words alone cuts them with "…" once a padding not taken back widens them.
        const cut = page.locator("#cut");
        const bare = await cut.locator("[data-proficiency-label]").evaluate((node) => {
          const label = node as unknown as { firstChild: unknown; ownerDocument: { createRange(): { selectNodeContents(n: unknown): void; getBoundingClientRect(): { width: number } } } };
          const range = label.ownerDocument.createRange();
          range.selectNodeContents(label.firstChild);
          return range.getBoundingClientRect().width;
        });
        await cut.evaluate((node, width) => {
          (node as unknown as { style: { width: string } }).style.width = `${width + 1}px`;
        }, bare / scale);
        assert.match((await proficiencyHeightLines(cut, "fl12-height")).join("\n"), /cut its words/, "a mark that pushes words past an ellipsis fails");
        assert.match((await proficiencyHeightLines(page.locator("#empty"), "fl12-height")).join("\n"), /no visible/, "empty coverage cannot pass");
      }
    } finally {
      await page.close();
    }
  });
  test("fl12-helper. the frame check rejects a wrong or colored line, a missing name or frame, one cut or crowding a character, its words or a neighbor, but not one out of view", async () => {
    const page = await dmContext.newPage();
    try {
      await page.setContent(`${INTER_FACE}<div style="font:14px/1.4 Inter;color:#eee;background:#222;padding:8px">
        <p id="good">Rolls: ${markedUnit("prof", "Perception", { tail: " +5," })} and ${markedUnit("expert", "Sleight of Hand")} today</p>
        <div id="frame" style="width:120px;height:24px;overflow:hidden;display:flex;align-items:center;line-height:1.2"><span data-proficiency-mark="expert" data-proficiency-form="frame" style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:3px 4px;border-radius:6px;box-shadow:inset 0 0 0 1px currentColor;outline:1px solid currentColor;outline-offset:-3px">${markedLabel("expert", "Sleight of Hand check")}</span></div>
        <button id="box" data-proficiency-mark="expert" data-proficiency-form="box" style="color:#eee;background:#333;border:1px solid #777;border-color:currentColor;box-shadow:inset 0 0 0 2px #333, inset 0 0 0 3px currentColor;padding:0 12px;min-height:44px">${markedLabel("expert", "Stealth")} +4</button>
        <p id="tinted">${markedUnit("prof", "Perception", { style: "background-color:color-mix(in srgb, currentColor 16%, transparent)" })}</p>
        <p id="untinted">${markedUnit("expert", "Perception", { style: "background-color:transparent" })}</p>
        <p id="untrimmed">${markedUnit("prof", "Perception", { style: "text-box:normal" })}</p>
        <p id="colored">${markedUnit("prof", "Perception", { style: "box-shadow:inset 0 0 0 1px red" })}</p>
        <p id="unnamed">${markedUnit("prof", "Perception", { title: "" })}</p>
        <p id="bare">${markedLabel("prof", "Perception")}</p>
        <div id="clipped" style="width:200px;height:15px;overflow:hidden;line-height:15px">${markedUnit("prof", "Perception")}</div>
        <div id="tall-cut" style="height:120px;overflow:hidden"><div style="height:100px;padding-left:2px;overflow:hidden;line-height:20px"><div style="height:88px"></div>${markedUnit("prof", "Perception")}</div></div>
        <div id="clip-margin" style="width:200px;height:15px;overflow:clip;overflow-clip-margin:3px;line-height:15px">${markedUnit("prof", "Perception")}</div>
        <div id="scrolled" style="width:200px;height:28px;padding-left:1px;overflow:auto;line-height:14px"><br>${markedUnit("prof", "Perception")}<br>&nbsp;</div>
        <div id="first-line" style="width:200px;height:80px;padding-left:1px;overflow:auto;line-height:10px">${markedUnit("prof", "Perception")}${"<br>".repeat(12)}&nbsp;</div>
        <div id="scrolled-within" style="width:201px;height:27.3px;overflow:hidden"><div style="width:200px;height:28px;padding-left:1px;overflow:auto;line-height:14px"><br>${markedUnit("prof", "Perception")}<br>&nbsp;</div></div>
        <div id="nested" style="width:100px;overflow:hidden;line-height:20px"><div style="width:200px;overflow-x:auto;overflow-y:hidden"><div style="box-sizing:border-box;width:400px;white-space:nowrap;padding-left:285px">${markedUnit("prof", "DEX", { tail: " +5" })}</div></div></div>
        <div id="ellipsis" style="width:60px;padding-left:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${markedUnit("prof", "Perception check")}</div>
        <div id="clip-scrolled" style="width:200px;height:30px;padding-left:2px;overflow:auto;line-height:20px"><div style="height:20px"></div><div style="overflow:clip;overflow-clip-margin:2px;white-space:nowrap">${markedUnit("prof", "Perception")}</div><div style="height:60px"></div></div>
        <div id="clip-scrolled-across" style="width:100px;padding-block:3px;overflow-x:auto;overflow-y:hidden;white-space:nowrap;line-height:20px"><span style="display:inline-block;margin-left:60px;margin-right:200px;overflow:clip;overflow-clip-margin:2px">${markedUnit("prof", "Perception")}</span></div>
        <div id="ellipsis-scrolled" style="width:100px;height:30px;overflow:auto"><div style="width:60px;padding-left:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${markedUnit("prof", "Perception check")}</div><div style="height:60px"></div></div>
        <div id="dropped" style="height:30px;overflow:hidden"><div style="width:100px;height:20px;overflow:hidden;display:flex;flex-wrap:wrap;line-height:20px"><span style="flex:none;width:100px;height:20px"></span><span>${markedUnit("expert", "Perception")}</span></div></div>
        <p id="comma">${markedUnit("expert", "Perception")}, Stealth</p>
        <div id="covered" style="padding:0 2px"><div style="position:sticky;top:0;margin-bottom:-20px;background:#222">Apply</div>${markedUnit("prof", "Perception")}</div>
        <p id="neighbors">${markedUnit("prof", "DEX", { tail: " +5" })}${markedUnit("prof", "CON", { tail: " +2" })}</p>
        <p id="tight">${markedUnit("prof", "Perception", { style: "padding:0;margin:0" })}</p>
        <p id="ascender">${markedUnit("prof", "Hff", { style: "padding-top:0" })}</p>
        <p id="ascender-zoomed" style="zoom:1.3">${markedUnit("prof", "Hff", { style: "padding-top:0" })}</p>
        <p id="zoomed-sizes" style="zoom:1.3;line-height:2">${[14, 16, 18].map((px) => `<span style="font-size:${px}px">${markedUnit("prof", "Wisdom (Perception)")} ${markedUnit("prof", "Sleight of Hand")}</span>`).join("<br>")}</p>
        <p id="lines">${markedUnit("expert", "Perception")} and
          ${markedUnit("prof", "Stealth")}</p>
      </div>`);
      await page.evaluate(() => document.fonts.ready);
      const lines = async (id: string) => (await proficiencyLines(page.locator(`#${id}`), "fl12-helper")).join("\n");
      assert.equal(await lines("good"), "", "proficient and expertise units, a comma inside one");
      assert.equal(await lines("frame"), "", "a frame from inside, as the sticky result draws one");
      assert.equal(await lines("box"), "", "a button's double border");
      assert.match(await lines("tinted"), /does not draw proficient's line/, "a tint is expertise's alone");
      assert.match(await lines("untinted"), /does not draw expertise's line and tint/);
      assert.match(await lines("untrimmed"), /does not draw proficient's line/, "an untrimmed box frames the line's whole box");
      assert.match(await lines("colored"), /does not draw proficient's line in its words' color/);
      assert.match(await lines("unnamed"), /not named Proficient/);
      assert.match(await lines("bare"), /no box draws its mark/);
      assert.match(await lines("clipped"), /border runs .* past the div that clips it/, "a line box too short for the frame cuts it");
      // A box too tall to judge alone still narrows what the boxes around it can show (FL12-OPUS-8).
      assert.match(await lines("tall-cut"), /border runs .* past the div that clips it/, "a tall box that cuts a frame cuts it for every box around it");
      assert.equal(await lines("clip-margin"), "", "a box that clips 3 px out from itself shows the frame whole, as a folded group's summary does");
      assert.equal(await lines("scrolled"), "", "a scroller shows the rest of a frame by scrolling");
      assert.equal(await lines("scrolled-within"), "", "a box a fraction of a pixel short of its scroller cuts nothing scrolling shows, as a sheet around a pane at 85% is");
      assert.match(await lines("first-line"), /border runs .* past the div that clips it/, "no scrolling shows what is cut before a scroller's start (FL12-OPUS-4)");
      // Scrolled to its end, the scroller shows the roll's start through the narrower box around it, which cuts the rest for good: no scrolling brings it further in (FL12-SOL-02).
      await page.locator("#nested > div").evaluate((node) => {
        (node as unknown as { scrollLeft: number }).scrollLeft = 200;
      });
      assert.match(await lines("nested"), /border runs .* past the div that clips it/, "a box around a scroller cuts what no scrolling brings inside it");
      assert.equal(await lines("ellipsis"), "", "a frame cut with its words by \"…\"");
      assert.equal(await lines("ellipsis-scrolled"), "", "what \"…\" cuts is not seen by a scroller around it either");
      assert.equal(await lines("clip-scrolled"), "", "a box that clips a line scrolls with it, so a scroller still shows the rest of its frame");
      assert.equal(await lines("clip-scrolled-across"), "", "and so does one scrolled across");
      // FL-7's foot check failed here: a part the sticky result drops onto its unseen second line is out of view, not cut by the boxes further out.
      assert.equal(await lines("dropped"), "", "a roll a box clips out of view whole has no border to cut");
      assert.match(await lines("comma"), /border is .* px from a character outside it/, "a comma right after a frame crowds it");
      assert.equal(await lines("covered"), "", "a sticky foot over a frame covers it rather than crowds it");
      assert.match(await lines("neighbors"), /border is .* px from/, "two frames side by side touch");
      assert.match(await lines("tight"), /border crosses its own words/, "a frame with no room inside it runs over its words");
      // Inter's f stands 0.47 px over its capitals at its 14 px optical size, and level with them at 32: the outline is measured at the size the page draws.
      assert.match(await lines("ascender"), /border crosses its own words/, "a frame at the capitals' height crosses an f");
      assert.match(await lines("ascender-zoomed"), /border crosses its own words/, "and at 130%, where Chrome keeps the optical size of the unzoomed 14 px");
      // At 130% a line is laid out at the zoomed size, its descent rounded there: 5 px at 16 px, not 4 px times 1.3. Parentheses and descenders clear their frames by a fraction of a pixel, so the baseline must be the line's own.
      assert.equal(await lines("zoomed-sizes"), "", "parentheses and descenders clear their frames at 130% and 14, 16 and 18 px");
      assert.equal(await lines("lines"), "", "an expertise frame beside a space and a proficient one keep clear");
      // Linux's canvas gives a glyph's bounds in whole pixels rounded out (Inter's H 11 px tall at 14 px). The check measures outlines, so a frame that clears them still passes there.
      await page.evaluate(() => {
        const proto = CanvasRenderingContext2D.prototype;
        const measure = proto.measureText;
        proto.measureText = function (text: string) {
          const m = measure.call(this, text);
          const out = (v: number) => Math.ceil(v - 1e-6);
          return { ...m, width: m.width, fontBoundingBoxAscent: m.fontBoundingBoxAscent, fontBoundingBoxDescent: m.fontBoundingBoxDescent, actualBoundingBoxAscent: out(m.actualBoundingBoxAscent), actualBoundingBoxDescent: out(m.actualBoundingBoxDescent), actualBoundingBoxLeft: out(m.actualBoundingBoxLeft), actualBoundingBoxRight: out(m.actualBoundingBoxRight) };
        };
      });
      assert.equal(await lines("good"), "", "whole-pixel canvas bounds do not cross a frame its glyphs' outlines clear");
      assert.match(await lines("tight"), /border crosses its own words/, "and a frame with no room still crosses them");
    } finally {
      await page.close();
    }
  });
  test("fl15-helper. the outline check finds an outline that is missing, unspoken, outside, thick, in the accent's color, beside a bold save, or moving the words", async () => {
    const page = await dmContext.newPage();
    try {
      // A grid drawn as AbilityGrid.tsx draws it: STR and CON plain, and DEX as each case draws it.
      const box = (key: string, style: string, opts: { spoken?: boolean; marked?: boolean; bold?: boolean } = {}) =>
        `<div ${opts.marked ? "data-save-proficient" : ""} style="padding:4px 8px;border-radius:6px;background:#2a2a32;line-height:1.2;${style}"><dt style="font-size:11px;font-weight:700;color:#a7a5ad">${key}</dt><dd style="margin:0;white-space:nowrap"><strong style="font-size:16px">10</strong> <span style="color:#a7a5ad">+0</span></dd><dd style="margin:0;font-size:13px;white-space:nowrap${opts.bold ? ";font-weight:700" : ""}"><span style="color:#a7a5ad">Save </span>+4${opts.spoken ? '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)">, proficient</span>' : ""}</dd></div>`;
      const grid = (id: string, dex: string) => `<div id="${id}" style="width:330px;margin:0 0 24px"><dl data-ability-grid style="margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px">${box("STR", "")}${dex}${box("CON", "")}</dl></div>`;
      const OUTLINE = "box-shadow:inset 0 0 0 1px currentColor";
      const cases: [string, string][] = [
        ["good", box("DEX", OUTLINE, { spoken: true, marked: true })],
        ["missing", box("DEX", "", { spoken: true, marked: true })],
        ["unspoken", box("DEX", OUTLINE, { marked: true })],
        ["outside", box("DEX", "box-shadow:0 0 0 1px currentColor", { spoken: true, marked: true })],
        ["thick", box("DEX", "box-shadow:inset 0 0 0 2px currentColor", { spoken: true, marked: true })],
        ["accent", box("DEX", "box-shadow:inset 0 0 0 1px #f7df00", { spoken: true, marked: true })],
        ["bold", box("DEX", OUTLINE, { spoken: true, marked: true, bold: true })],
        ["border", box("DEX", "border:1px solid currentColor", { spoken: true, marked: true })],
      ];
      for (const scale of SCALES) {
        // The viewport tag keeps a phone context's page at 1 CSS px to 1 px of the shot, as the app's own does.
        await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">${INTER_FACE}<div style="background:#1f1f25;color:#f1efe9;font-family:Inter;padding:24px;zoom:${scale}">${cases.map(([id, dex]) => grid(id, dex)).join("")}</div>`);
        const lines = async (id: string) => (await saveOutlineLines(page, page.locator(`#${id}`), id)).join("\n");
        assert.equal(await lines("good"), "", `fl15: a 1 px inside line in the text's color passes at ${scale}`);
        assert.match(await lines("missing"), /hears its save as proficient, but it has no outline/);
        assert.match(await lines("unspoken"), /does not hear its save as proficient/);
        assert.match(await lines("outside"), /not a 1 px line inside the box/);
        assert.match(await lines("outside"), /device pixels outside the box/, "the pixels find a line drawn outside the box");
        assert.match(await lines("thick"), /line is .* px wide/, "the pixels find a line too wide");
        assert.match(await lines("accent"), /not a 1 px line inside the box in its text's color/);
        assert.match(await lines("bold"), /its save is set in weight 700/);
        assert.match(await lines("border"), /words stand 1\.\d\d px from where a plain box's do/, "a border moves the words in");
        assert.match(await lines("none-here"), /no outlined ability box/, "a check that finds nothing to check fails");
      }
      // sbr: the same grid while it rolls (docs/design/design-v1-stat-block-rolls.md 3.1), its boxes buttons whose three lines carry data attributes and whose spoken words are the label.
      const rolling = (key: string, style: string, opts: { label: string; marked?: boolean; bold?: boolean }) =>
        `<button type="button" aria-label="${opts.label}" ${opts.marked ? "data-save-proficient" : ""} style="display:block;width:100%;text-align:left;font:inherit;color:inherit;border:0;padding:4px 8px;border-radius:6px;background:#2a2a32;line-height:1.2;${style}"><span data-ability-abbr style="display:block;font-size:11px;font-weight:700;color:#a7a5ad">${key}</span><span data-ability-score style="display:block;white-space:nowrap"><strong style="font-size:16px">10</strong> <span style="color:#a7a5ad">+0</span></span><span data-ability-save style="display:block;font-size:13px;white-space:nowrap${opts.bold ? ";font-weight:700" : ""}"><span style="color:#a7a5ad">Save </span>+4</span></button>`;
      const rollingGrid = (id: string, dex: string) => `<div id="${id}" style="width:330px;margin:0 0 24px"><div data-ability-grid role="group" aria-label="Abilities" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px">${rolling("STR", "", { label: "Strength 10, +0, save +0" })}${dex}${rolling("CON", "", { label: "Constitution 10, +0, save +0" })}</div></div>`;
      const SAID = "Dexterity 10, +0, save +4, proficient";
      const UNSAID = "Dexterity 10, +0, save +4";
      const rollingCases: [string, string][] = [
        ["r-good", rolling("DEX", OUTLINE, { label: SAID, marked: true })],
        ["r-missing", rolling("DEX", "", { label: SAID, marked: true })],
        ["r-unspoken", rolling("DEX", OUTLINE, { label: UNSAID, marked: true })],
        ["r-unmarked", rolling("DEX", OUTLINE, { label: SAID })],
        ["r-outside", rolling("DEX", "box-shadow:0 0 0 1px currentColor", { label: SAID, marked: true })],
        ["r-accent", rolling("DEX", "box-shadow:inset 0 0 0 1px #f7df00", { label: SAID, marked: true })],
        ["r-bold", rolling("DEX", OUTLINE, { label: SAID, marked: true, bold: true })],
        ["r-border", rolling("DEX", "border:1px solid currentColor", { label: SAID, marked: true })],
      ];
      for (const scale of SCALES) {
        await page.setContent(`<meta name="viewport" content="width=device-width, initial-scale=1">${INTER_FACE}<div style="background:#1f1f25;color:#f1efe9;font-family:Inter;padding:24px;zoom:${scale}">${rollingCases.map(([id, dex]) => rollingGrid(id, dex)).join("")}</div>`);
        const lines = async (id: string) => (await saveOutlineLines(page, page.locator(`#${id}`), id)).join("\n");
        assert.equal(await lines("r-good"), "", `sbr: a rolling box whose label ends ", proficient" with a 1 px inside line passes at ${scale}`);
        assert.match(await lines("r-missing"), /hears its save as proficient, but it has no outline/, "sbr: a label that says proficient needs the outline");
        assert.match(await lines("r-unspoken"), /does not hear its save as proficient/, "sbr: an outline whose label lacks ', proficient' fails");
        assert.match(await lines("r-unmarked"), /data-save-proficient does not match what a screen reader hears/, "sbr: the mark follows the label");
        assert.match(await lines("r-outside"), /not a 1 px line inside the box/);
        assert.match(await lines("r-accent"), /not a 1 px line inside the box in its text's color/);
        assert.match(await lines("r-bold"), /its save is set in weight 700/);
        assert.match(await lines("r-border"), /words stand 1\.\d\d px from where a plain box's do/, "sbr: a border moves a rolling box's words in");
        assert.match(await lines("r-none"), /no outlined ability box/, "sbr: a rolling check that finds nothing to check fails");
      }
    } finally {
      await page.close();
    }
  });
  test("fl7-a. explicit PC flags, listed monster bonuses and a projected companion block", async () => {
    await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { level: 5, stats: FL7_STATS } });
    await ops.send({ t: "monster.create", monster: { ...FL7_BLOCK, id: FL7.monster, name: "FL7 Monster" } });
    await ops.send({ t: "companionBlock.create", block: { ...FL7_BLOCK, id: FL7.block, characterId: run.ids.thornChar, name: "FL7 Companion" } });
    await ops.send({ t: "token.create", token: { id: FL7.token, sceneId: run.sceneId, kind: "monster", name: "FL7 Monster", size: "medium", ...FL7_MONSTER_AT, disposition: "hostile", actor: { inline: actor({ monsterId: FL7.monster }) } } });
    await ops.send({ t: "token.create", token: { id: FL7.companion, sceneId: run.sceneId, kind: "npc", name: "FL7 Companion", size: "medium", ...FL7_COMPANION_AT, disposition: "ally", companion: { of: run.ids.thornChar, turn: "shared" }, actor: { inline: actor({ blockId: FL7.block }) } } });
    await ops.send({ t: "token.create", token: { id: FL7.dragon, sceneId: run.sceneId, kind: "monster", name: "Adult White Dragon", size: "huge", ...FL7_DRAGON_AT, disposition: "hostile", actor: { inline: srdActor("adult-white-dragon") } } });
  });
  for (const name of FL7_SIZES) {
    const size = SIZES.find((s) => s.name === name)!;
    for (const scale of SCALES) {
      test(`fl7-${size.name}-${scale}. marks are borders around the rolls each surface already had, adding no rows`, async () => {
        const sweep = new Sweep(`fl7-${size.name}-${scale}`);
        const shot = async (on: Page, what: string) => {
          if (size.touch) await shots.take(on, `fl7-${size.name}-${Math.round(scale * 100)}-${on === pat ? "player" : "dm"}-${what}`);
        };
        const page = await dmPageFor(size);
        await openAt(page, size, scale);
        await openAt(pat, size, scale);
        await proficiencyToken(sweep, page, "Adult White Dragon", { x: FL7_DRAGON_AT.x + 1, y: FL7_DRAGON_AT.y + 1 }, "dragon", shot);
        await proficiencyToken(sweep, page, "FL7 Monster", FL7_MONSTER_AT, "monster", shot);
        await proficiencyOptions(sweep, page, await openDice(page), "monster", shot);
        await proficiencyToken(sweep, page, "FL7 Companion", FL7_COMPANION_AT, "companion", shot);
        await proficiencyOptions(sweep, page, await openDice(page), "companion", shot);

        const dice = await openDice(pat);
        const tabs = dice.getByRole("tablist", { name: "Roll for" });
        await tabs.getByRole("tab", { name: "Thorn", exact: true }).click();
        await proficiencyOptions(sweep, pat, dice, "pc", shot);
        await tabs.getByRole("tab", { name: "FL7 Companion", exact: true }).click();
        await proficiencyOptions(sweep, pat, dice, "companion", shot);
        await tabs.getByRole("tab", { name: "Warhorse", exact: true }).click();
        await unfoldProficiencyOptions(dice);
        assert.equal(await dice.locator('[data-roll-options] [data-proficiency-level="prof"], [data-roll-options] [data-proficiency-level="expert"]').count(), 0, "fl7: an owned creature without a stat block has no guessed marks");
        await tabs.getByRole("tab", { name: "Thorn", exact: true }).click();
        const sheet = await thornsPage(pat);
        const fold = foldLine(sheet, "Stat block");
        if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
        await sheet.locator("[data-pc-stats]").getByText(/Sleight of Hand \+\d+/).waitFor();
        // FL-15 (D-261030-588): the Skills line's bonuses show expertise, with no "(expertise)" and no line after it.
        await sheet.locator("[data-pc-stats] p").filter({ hasText: /^Skills Animal Handling \+5, Athletics \+3, Perception \+8, Sleight of Hand \+8$/ }).waitFor();
        assert.equal(await gridColumns(sheet.locator("[data-pc-stats] [data-ability-grid]")), 3, `fl7: ${sweep.at} the PC's ability grid stays three across`);
        await noMarks(sweep, pat, "pc-sheet", sheet.locator("[data-pc-stats]"));
        await saveOutlines(sweep, pat, "pc-sheet", sheet.locator("[data-pc-stats]"), ["DEX", "CON"]);
        await sheet.locator("[data-pc-stats]").scrollIntoViewIfNeeded();
        await shot(pat, "pc-sheet");
        await sheet.getByText("Jack of All Trades", { exact: true }).waitFor();

        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { srdId: "wolf", wildShape: true } } });
        await sheet.locator("[data-shape-numbers]").waitFor();
        await noMarks(sweep, pat, "wild-shape", sheet);
        // The wolf's block outlines the wolf's own saves, as printed: none. Rolls now gives the numbers the druid rolls with.
        await saveOutlines(sweep, pat, "wild-shape", sheet, []);
        await sheet.locator("[data-shape-numbers]").scrollIntoViewIfNeeded();
        await shot(pat, "wild-shape");
        await sheet.locator("p").filter({ hasText: /^Skills / }).first().scrollIntoViewIfNeeded();
        await shot(pat, "wild-shape-wolf-block");
        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { srdId: "wolf" } } });
        await sheet.getByText(/^In the shape of Wolf\./).waitFor();
        await sweep.measure(pat, "fl7-polymorph", sheet);
        assert.equal(await sheet.locator("p").filter({ hasText: /^\s*(Proficiencies|Expertise)\b/ }).count(), 0, `fl15: ${sweep.at} Polymorph lists no proficiencies in a line`);
        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { srdId: null } } });
        await sheet.locator("[data-pc-stats]").waitFor();

        await proficiencyRequests(sweep, page, shot);
        await proficiencyResults(sweep, page, shot);
        await proficiencyGroup(sweep, page, shot);
        await proficiencyEncounter(sweep, page, shot);
        assert.deepEqual(sweep.lines, [], `fl7: marks out of place:\n${sweep.lines.join("\n")}`);
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      });
    }
  }
}

/**
 * The roll header of the panel around `root` (docs/design/design-v1-token-roll-header.md):
 * it sits at the top of the panel's host, above the stat block, so it is
 * found from the host around `root` or inside it.
 */
function blockHeaderOf(root: Locator): Locator {
  return root.locator("xpath=ancestor-or-self::*[@data-block-header-host][1]//*[@data-block-header] | .//*[@data-block-header]");
}

/** The roll header's own settings for the sweep: the dice off, so the header shows its result at once and no tray of dice lies over what is measured (F13). */
const NO_THROW = { "rvtt.rollAnimation": "off" };

/** The block of a token's panel, open: the token selected by a tap on its cell, as proficiencyToken opens it. */
async function openTokenBlock(page: Page, name: string, at: { x: number; y: number }): Promise<Locator> {
  await closeSheets(page);
  await escapeAll(page);
  await page.getByRole("button", { name: "Fit the map to the screen", exact: true }).click();
  const bar = await selectToken(page, name, at);
  assert.ok(bar, `sbr: ${name}'s token bar opens`);
  // Details opens the panel from the bar itself: on a 480 x 320 screen the expanded bar covers the Tools row.
  await (await barControl(bar, "Details")).click();
  const panel = page.getByRole("tabpanel", { name: "Token", exact: true }).or(page.getByRole("region", { name: "Token", exact: true }));
  await openStatBlock(panel);
  return panel;
}

/**
 * What the sweep measures of an open list or options. Where the box scrolls its
 * content on a short screen (design 9), the content column is taller than the
 * box and no centering inside it is meant, so each row and the title are
 * measured on their own instead.
 */
async function blockMenuRoot(popover: Locator): Promise<Locator> {
  const scrolls = await popover.first().evaluate((el) => {
    const box = el as unknown as { scrollHeight: number; clientHeight: number; querySelectorAll(s: string): ArrayLike<{ scrollHeight: number; clientHeight: number }> };
    return box.scrollHeight > box.clientHeight + 1 || Array.from(box.querySelectorAll("*")).some((n) => n.scrollHeight > n.clientHeight + 1 && n.clientHeight > 40);
  });
  return scrolls ? popover.locator('[role="menuitem"], [data-roll-mode-title]') : popover;
}

type BlockRollsAt = {
  /** The ability whose list opens, such as "Dexterity". */
  ability: string;
  /** The row to hold for its options, such as "Dexterity save". */
  row: RegExp;
  /** Whether the list holds a row marked proficient or expert, so the marked rows' heights are read. */
  marked: boolean;
  /** A row that rolls on a tap, for the result line, or null where this viewer's taps ask or write the tracker. */
  roll: RegExp | null;
};

/**
 * The stat block rolls' screens in `root` (docs/design/design-v1-stat-block-rolls.md 9),
 * all required: the grid closed, its list open, one roll's options in the
 * same popover, and the result line after a roll. A rolling grid that is
 * not there, a list that does not open and a result that does not land are
 * lines, so a block that stopped rolling fails the sweep.
 */
async function blockRollScreens(sweep: Sweep, page: Page, screen: string, root: Locator, at: BlockRollsAt): Promise<void> {
  const where = `${sweep.at} sbr-${screen}`;
  const grid = root.locator("[data-ability-grid]").first();
  await grid.waitFor();
  await grid.scrollIntoViewIfNeeded();
  await root.first().evaluate(async (node) => {
    await (node as unknown as { ownerDocument: { fonts: { ready: Promise<unknown> } } }).ownerDocument.fonts.ready;
  });
  await sweep.measure(page, `sbr-${screen}-closed`, root);
  await sweep.add(page, `sbr-${screen}-closed`, await rollingGridLines(grid, where));
  await sweep.add(page, `sbr-${screen}-closed`, await saveOutlineLines(page, root, where, false));
  await sweep.add(page, `sbr-${screen}-closed`, await containmentLines(root, where));

  const box = grid.getByRole("button", { name: new RegExp(`^${at.ability} `) });
  const menu = page.getByRole("menu", { name: `${at.ability} rolls` });
  const popover = page.locator("[data-rvtt-popover]").filter({ has: menu });
  await box.click();
  await menu.waitFor();
  await sweep.measure(page, `sbr-${screen}-list`, await blockMenuRoot(popover));
  await sweep.add(page, `sbr-${screen}-list`, await rollRowLines(popover, `${where}-list`));
  await sweep.add(page, `sbr-${screen}-list`, await popoverScrollbarLines(popover, `${where}-list`));
  if (at.marked) await sweep.add(page, `sbr-${screen}-list`, await proficiencyHeightLines(popover, `${where}-list`, true));
  // The open box wears FL-17's ring while its list is open (useRollModeMenu.tsx markRollModeSource).
  const ring = await box.evaluate((el) => (el as unknown as { style: { boxShadow: string } }).style.boxShadow);
  if (!/0px 0px 0px 2px|0 0 0 2px/.test(ring)) await sweep.add(page, `sbr-${screen}-list`, [`${where}-list: ${at.ability}'s box wears no ring while its list is open: "${ring}"`]);

  // A key swap to the roll's options, in the same popover.
  const row = menu.getByRole("menuitem", { name: at.row });
  await row.first().focus();
  await page.keyboard.press("Shift+F10");
  const options = page.getByRole("menu", { name: new RegExp(`^Roll options for ${at.row.source.replace(/^\^/, "")}`) });
  await options.waitFor();
  const optionsPopover = page.locator("[data-rvtt-popover]").filter({ has: options });
  await sweep.measure(page, `sbr-${screen}-options`, await blockMenuRoot(optionsPopover));
  await sweep.add(page, `sbr-${screen}-options`, await rollRowLines(optionsPopover, `${where}-options`));
  await sweep.add(page, `sbr-${screen}-options`, await popoverScrollbarLines(optionsPopover, `${where}-options`));
  // Escape steps back to the list, and the second closes it on the box (5.3).
  await page.keyboard.press("Escape");
  await menu.waitFor();
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "detached" });

  if (!at.roll) return;
  const before = await grid.boundingBox();
  await box.click();
  await menu.waitFor();
  // A list that slid over its box ignores a press for 350 ms after it opens (Menu.tsx, D-261101-313).
  await page.waitForTimeout(400);
  await menu.getByRole("menuitem", { name: at.roll }).first().click();
  await menu.waitFor({ state: "detached" });
  const result = blockHeaderOf(root);
  await result.first().waitFor();
  // The header stays from the panel's last roll, so it is read once it names this one.
  await result.first().locator("[data-result-label]").filter({ hasText: at.roll }).waitFor({ timeout: 15_000 });
  await sweep.measure(page, `sbr-${screen}-result`, result);
  const after = await grid.boundingBox();
  if (before && after && (Math.abs(before.height - after.height) > 0.5 || Math.abs(before.width - after.width) > 0.5)) {
    await sweep.add(page, `sbr-${screen}-result`, [`${where}-result: the grid went from ${before.width} x ${before.height} to ${after.width} x ${after.height} px after a roll`]);
  }
  // A long label's one row must not widen the grid or the block past the sheet (LP27-A-BLOCK-1), which centering alone never sees.
  await sweep.add(page, `sbr-${screen}-result`, [...(await containmentLines(root, `${where}-result`)), ...(await containmentLines(grid, `${where}-result`)), ...(await containmentLines(result.first(), `${where}-result`))]);
  // The header spans its host's column and stands inside the pane's view, at its top or stuck there.
  const place = await result.first().evaluate((el) => {
    type R = { left: number; right: number; top: number; bottom: number };
    type E = { getBoundingClientRect(): R; closest(s: string): E | null };
    const line = el as unknown as E;
    const r = line.getBoundingClientRect();
    const host = line.closest("[data-block-header-host]")?.getBoundingClientRect() ?? null;
    const pane = line.closest("[data-pane-body]")?.getBoundingClientRect() ?? null;
    return { r, host, pane };
  });
  const { r, host, pane } = place;
  if (!host || !pane || Math.abs(r.left - host.left) > 0.5 || Math.abs(r.right - host.right) > 0.5 || r.top < pane.top - 0.5 || r.bottom > pane.bottom + 0.5) {
    await sweep.add(page, `sbr-${screen}-result`, [`${where}-result: the header at ${JSON.stringify(r)} is not at its host's width ${JSON.stringify(host)} inside the pane ${JSON.stringify(pane)}`]);
  }
}

/**
 * The stat block rolls' alignment roots (docs/design/design-v1-stat-block-rolls.md 9),
 * run by proficiency.e2e.ts after the FL-7 fixtures it makes: the PC's sheet
 * in the token panel and on the character page, a monster's block, a
 * companion's and Wild Shape's creature block, at the sweep's six sizes and
 * the tablet at 100% and 130%, and the two landscape sizes at 130% alone
 * (D-261031-054). A 320 x 568 box must stay 44 px wide at 130%.
 */
export function blockRollTests(): void {
  const AT: [Size, number][] = [];
  for (const name of ["1440x900", "390x844", "360x740", "320x568", "820x1180"]) for (const scale of SCALES) AT.push([SIZES.find((s) => s.name === name)!, scale]);
  AT.push([SIZES.find((s) => s.name === "844x390")!, 1.3], [COMBAT_SMALL, 1.3]);
  for (const [size, scale] of AT) {
    test(`sbr-al-${size.name}-${scale}. the ability boxes' closed grid, list, options and result line are aligned at ${size.width} x ${size.height} at ${scale * 100}%`, async () => {
      const sweep = new Sweep(`sbr-${size.name}-${scale}`);
      try {
        const shot = (on: Page, what: string) => shots.take(on, `sbr-${size.name}-${Math.round(scale * 100)}-${what}`);
        await resetThorn();
        // A fight's turn cards would cover the Tools row on the smallest screens, and nothing here needs a fight.
        await ops.endFight();
        const page = await dmPageFor(size);
        page.setDefaultTimeout(10_000);
        await openAt(page, size, scale, NO_THROW);
        await openAt(pat, size, scale, NO_THROW);
        pat.setDefaultTimeout(10_000);
        // The page may come back with a token's bar open, which on a 480 x 320 screen covers the Tools row.
        await escapeAll(page);
        const open = page.getByRole("dialog", { name: / actions$/ }).getByRole("button", { name: "Close", exact: true });
        if (await visible(open)) await open.first().click();
        // The DM's taps for a creature a player plays ask that player, so those blocks show Initiative's options, which never ask, and roll nothing.
        const thorn = await openTokenBlock(page, "Thorn", { x: 5, y: 5 });
        await blockRollScreens(sweep, page, "pc-token", thorn.locator("[data-pc-stats]"), { ability: "Dexterity", row: /^Initiative/, marked: true, roll: null });
        const monster = await openTokenBlock(page, "FL7 Monster", FL7_MONSTER_AT);
        await blockRollScreens(sweep, page, "monster", monster, { ability: "Dexterity", row: /^Dexterity save/, marked: true, roll: /^Dexterity save/ });
        await shot(page, "monster");
        const companion = await openTokenBlock(page, "FL7 Companion", FL7_COMPANION_AT);
        await blockRollScreens(sweep, page, "companion", companion, { ability: "Dexterity", row: /^Initiative/, marked: true, roll: null });

        const sheet = await thornsPage(pat);
        const fold = foldLine(sheet, "Stat block");
        if ((await fold.getAttribute("aria-expanded")) !== "true") await fold.click();
        // Sleight of Hand, the longest label, for the result line's containment.
        await blockRollScreens(sweep, pat, "pc-sheet", sheet.locator("[data-pc-stats]"), { ability: "Dexterity", row: /^Dexterity save/, marked: true, roll: /^Sleight of Hand/ });
        // The longest list, Wisdom's seven rows, which scrolls inside its box on the smallest screens.
        await blockRollScreens(sweep, pat, "pc-sheet-long", sheet.locator("[data-pc-stats]"), { ability: "Wisdom", row: /^Wisdom save/, marked: true, roll: /^Perception/ });
        await shot(pat, "pc-sheet");

        await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { srdId: "wolf", wildShape: true } } });
        try {
          await sheet.locator("[data-shape-numbers]").waitFor();
          await blockRollScreens(sweep, pat, "wild-shape", sheet, { ability: "Dexterity", row: /^Dexterity save/, marked: true, roll: /^Sleight of Hand/ });
          await shot(pat, "wild-shape");
        } finally {
          await ops.send({ t: "character.update", characterId: run.ids.thornChar, patch: { actor: { srdId: null } } });
          await sheet.locator("[data-pc-stats]").waitFor();
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
      } catch (err) {
        await shots.take(dm, `sbr-fail-${size.name}-dm`).catch(() => undefined);
        await shots.take(pat, `sbr-fail-${size.name}-pat`).catch(() => undefined);
        throw err;
      } finally {
        sweep.tally();
      }
      assert.deepEqual(sweep.lines, [], `sbr: ${sweep.lines.length} lines out of line at ${sweep.at}:\n${sweep.lines.join("\n")}`);
    });
  }
}

/** The FL-7 surfaces and marker geometry in both themes at every required size and scale. */
alignmentFile("FL-7 skill and saving throw proficiency", () => {
  roomTest();
  proficiencyTests();
  blockRollTests();
  noErrorsTest();
});
