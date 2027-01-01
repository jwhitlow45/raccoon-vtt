import assert from "node:assert/strict";
import { test } from "node:test";
import { type Locator, type Page } from "playwright-core";
import { uuidv7 } from "../shared/ids.ts";
import { openSideTab, pagePoint, pickTool, waitFor, TURN_BOX } from "./harness.ts";
import { LIMIT_PX } from "./helpers/alignment.ts";
import { measureSpacing, spacingLines } from "./helpers/spacing.ts";
import { openTracker } from "./helpers/tracker.ts";
import { alignmentFile, noErrorsTest, roomTest, type Size, IC2_DESK, Sweep, tabRowLines, closeSheets, escapeAll, WREN_AT, ic2TokenPanel, groupOverflowLines, groupNameEdges, visible, ops, run, actor, openPanel, shots, turnTo, alertCard, shows, selectToken, openDice, closeDiceSheet, iconFightTest, dmPageFor, openAt, dmSocket, FU30_BASE, SCALES, soundsReady, uploadSilence, closeMaker, newDmSession, atName, libraryLink, dm, withinSnapshotBudget, soundView, openMakerFrom, dialogBox, openChipMenu, chipItem, SHOWS_MS, showsWithin, shutChipMenu, barRow, FU30_AT, pat } from "./alignmentRoom.ts";

/**
 * Drawn cases for the helper itself: each shape the polish pass found
 * (docs/design/design-v1-polish.md 1), and the shape its fix gives (section 2),
 * so the helper is shown to catch the one and pass the other without the
 * app. Each case is a root of its own, named by `data-case`. The doctype
 * lays them out in standards mode, as the app is: in quirks mode a line
 * that holds only a lowered span does not grow, so its words never move.
 */
// ------------------------------------------------------------ the second icon pass (docs/design/design-v1-icons-2.md 15)

/**
 * The second icon pass's sizes (docs/design/design-v1-icons-2.md 1): the 130%
 * phones, an upright phone at 115% and 85%, and a computer at 100%, 115%
 * and 85%. Touch ones first, so the DM's touch context closes before the
 * mouse one opens.
 */
const IC2_PHONE: Size = { name: "390x844", width: 390, height: 844, touch: true };

const IC2_AT: { size: Size; scale: number }[] = [
  { size: { name: "320x568", width: 320, height: 568, touch: true }, scale: 1.3 },
  { size: IC2_PHONE, scale: 1.3 },
  { size: IC2_PHONE, scale: 1.15 },
  { size: IC2_PHONE, scale: 0.85 },
  { size: IC2_DESK, scale: 1 },
  { size: IC2_DESK, scale: 1.15 },
  { size: IC2_DESK, scale: 0.85 },
];

/** Folds every open part of a panel, so each line says what its part holds. */
async function foldGroups(panel: Locator): Promise<void> {
  for (let i = 0; i < 12; i++) {
    const open = panel.locator('button[data-kind="openLine"][aria-expanded=true]');
    if ((await open.count()) === 0) return;
    await open.first().click();
  }
}

/**
 * Measures a part drawn with and without its lead, the icon before its
 * words: its height and its words' lines must match, so the icon grew
 * nothing (docs/design/design-v1-icons-2.md 15). The lead goes and comes back in
 * one task, so the page never paints without it.
 */
async function sameWithoutLead(part: Locator, lead: string, words: string): Promise<{ with: { h: number; lines: number }; without: { h: number; lines: number } } | null> {
  return part.evaluate(
    (el, sel) => {
      const root = el;
      const read = () => {
        const text = root.querySelector(sel.words);
        const range = document.createRange();
        if (text) range.selectNodeContents(text);
        return { h: Math.round(root.getBoundingClientRect().height * 10) / 10, lines: text ? new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size : 0 };
      };
      const icon = root.querySelector(sel.lead);
      if (!icon || !icon.parentElement) return null;
      const before = read();
      const parent = icon.parentElement;
      const next = icon.nextSibling;
      icon.remove();
      const after = read();
      parent.insertBefore(icon, next);
      return { with: before, without: after };
    },
    { lead, words },
  );
}

/** The sizes a chip's box keeps (docs/design/design-v1-icons-2.md 4): 20 x 18 at 100%, at most as wide where it holds letters. */
async function chipLines(chips: Locator, at: string, screen: string): Promise<string[]> {
  const boxes = await chips.evaluateAll((els) =>
    els.map((el) => {
      const e = el as unknown as { textContent: string | null; getBoundingClientRect(): { width: number; height: number }; currentCSSZoom?: number };
      const z = e.currentCSSZoom ?? 1;
      const r = e.getBoundingClientRect();
      return { words: (e.textContent ?? "").trim(), w: r.width / z, h: r.height / z };
    }),
  );
  const out: string[] = [];
  for (const b of boxes) {
    if (Math.abs(b.h - 18) > 0.5) out.push(`${at} ${screen}: the chip "${b.words || "art"}" is ${b.h.toFixed(1)} px tall, not 18`);
    // Art, and exhaustion's letters, keep the 20 px box. A counted effect's letters and number are as wide as they were.
    if (!/\d$/.test(b.words) || /^E\d$/.test(b.words)) {
      if (Math.abs(b.w - 20) > 0.5) out.push(`${at} ${screen}: the chip "${b.words || "art"}" is ${b.w.toFixed(1)} px wide, not 20`);
    }
  }
  return out;
}

/** The pass's screens at one size, the DM's (docs/design/design-v1-icons-2.md 15). */
async function ic2Screens(sweep: Sweep, page: Page, size: Size, scale: number): Promise<void> {
  const wide = size.width / scale >= 900;
  const at = sweep.at;
  if (wide) {
    await openSideTab(page, "Initiative");
    await sweep.add(page, "ic2-tabs", await tabRowLines(page, at));
    await sweep.measure(page, "ic2-tabs", page.getByRole("tablist", { name: "Panels" }));
  } else {
    await closeSheets(page);
    await page.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
    const list = page.getByRole("region", { name: "Panels" }).getByRole("list", { name: "Panels" });
    await list.waitFor();
    // Each row of places, its icon leading (3.1), apart from the list's own labels.
    await sweep.measure(page, "ic2-panel-list", list.locator("li:has(button)"));
    // The Run the table label (panel-groups design 3) must be there. The whole list is not measured for alignment: a label after the first keeps space above it by the label rule (fu41-c), which the sweep reads as a line out of line.
    await list.getByText("Run the table", { exact: true }).waitFor();
    // Its spacing is: each label stands its gap over its first row (DPGROUPS-ASTRA-03), and all three are measured.
    const spacing = await measureSpacing(list);
    const labels = spacing.filter((f) => f.rule === "section-label").length;
    await sweep.add(page, "ic2-panel-labels", [...spacingLines(spacing, `${at} ic2-panel-labels`), ...(labels < 3 ? [`${at} ic2-panel-labels: ${labels} labels measured, a DM's list has three`] : [])]);
    await escapeAll(page);
    await closeSheets(page);
  }

  // Thorn's and Wren's panels with every part folded: one line a name, and what the part holds whole beside it or under it.
  for (const [name, cell] of [
    ["Thorn", { x: 5, y: 5 }],
    ["Wren", WREN_AT],
  ] as const) {
    const panel = await ic2TokenPanel(page, name, name, cell);
    if (!panel) {
      await sweep.missing(page, `ic2-groups-${name}`, `a tap on ${name} opened no window`);
      continue;
    }
    await foldGroups(panel);
    const read = await groupOverflowLines(panel, at, `ic2-groups-${name}`);
    if (read.folded < 5) await sweep.missing(page, `ic2-groups-${name}`, `read ${read.folded} folded groups, not the panel's own`);
    await sweep.add(page, `ic2-groups-${name}`, read.lines);
    await sweep.add(page, `ic2-groups-${name}`, await groupNameEdges(panel, at, `ic2-groups-${name}`));
    await sweep.measure(page, `ic2-groups-${name}`, panel.locator("[data-panel-group] > div:first-child"));
    await closeSheets(page);
    await escapeAll(page);
  }

  // The goblin's header: Hidden and Locked with their icons, "Name hidden" in words, each tag whole.
  const goblin = await ic2TokenPanel(page, "Goblin", "Goblin", { x: 9, y: 3 });
  if (goblin) {
    // The tags' row stands under the kind line (features/tokens/CreatureHeader.tsx).
    const tags = goblin.locator("[data-kind-line] + div").first();
    for (const words of ["Hidden from players", "Locked", "Name hidden"]) {
      const tag = tags.getByText(words, { exact: true }).first();
      if (!(await visible(tag))) await sweep.missing(page, "ic2-goblin-tags", `no "${words}" tag`);
      else if (await tag.evaluate((el) => (el as unknown as { scrollWidth: number; clientWidth: number }).scrollWidth > (el as unknown as { clientWidth: number }).clientWidth + 0.5)) sweep.lines.push(`${at} ic2-goblin-tags: "${words}" is cut`);
    }
    const from = sweep.lines.length;
    await sweep.measure(page, "ic2-goblin-tags", tags);
    // A mark is plain words with no frame, so one that finds no room goes on under the others, as the end of a sentence does. What the goblin carries, two names in either order, is the longest and last, and may stand there alone. Nothing else may.
    const carriesUnder = /: wrap-orphan [^:]*: span "Carries [^"]+" alone under (span "[^"]*"( \+ )?)+ \(in [\d.]+ px\)$/;
    sweep.lines.push(...sweep.lines.splice(from).filter((line) => !carriesUnder.test(line)));
    await closeSheets(page);
    await escapeAll(page);
  } else await sweep.missing(page, "ic2-goblin-tags", "a tap on the goblin opened no window");

  // The groups that draw no icon, folded as they start: the trap editor's and the Dice panel's (review IC2BUILD-ASTRA-01).
  await ic2PlainGroups(sweep, page);

  // The tracker: the round header's clock with its timer as tall as without, and the chips' boxes.
  // The header's own box stands its padding unevenly on purpose, its fill meeting the pane's top as it sticks, so its row and the clock are measured inside it.
  const tracker = await openTracker(page);
  const header = page.locator(TURN_BOX).first();
  const clock = header.getByRole("timer");
  if (await visible(clock)) {
    const both = await sameWithoutLead(header, '[role="timer"] svg', '[role="timer"]');
    // Beside Previous and Next a 390 px phone at 115% has room for the round and a clock without its timer alone. The clock then stands whole under the round, at its start.
    const [round, under] = [await header.getByText(/^Round \d+$/).first().boundingBox(), await clock.boundingBox()];
    const underRound = round && under ? under.y >= round.y + round.height - LIMIT_PX && Math.abs(under.x - round.x) <= LIMIT_PX : false;
    if (!both) sweep.lines.push(`${at} ic2-round: the clock has no timer`);
    else if (Math.abs(both.with.h - both.without.h) > 0.5 && !underRound) sweep.lines.push(`${at} ic2-round: the round header is ${both.with.h} px with the timer, ${both.without.h} without`);
    await sweep.measure(page, "ic2-round", header.locator(":scope > div").first());
    await sweep.measure(page, "ic2-clock", clock);
  } else await sweep.missing(page, "ic2-round", "the round header shows no clock");
  const rows = tracker.locator("li[data-entry-row]");
  await rows.first().waitFor();
  // The chips, not the row's AC shield or health bar.
  const chips = rows.locator('span[role="img"][title]:not([title="Armor Class"])');
  await sweep.add(page, "ic2-tracker-chips", await chipLines(chips.filter({ visible: true }), at, "ic2-tracker-chips"));
  // Each row's chips, which the pass changed, in the box that holds them.
  for (const who of ["Thorn", "Wren"]) await sweep.measure(page, `ic2-chips-${who}`, rows.filter({ has: page.getByRole("button", { name: `${who} options` }) }).locator('span[role="img"][title]:not([title="Armor Class"])').first().locator(".."));
  await closeSheets(page);
  // The party bar, where it docks atop the side panel: Wren's E2 in the 20 px box.
  if (wide) {
    const party = page.getByRole("region", { name: "Party" }).or(page.locator('section[aria-label="Party"]')).first();
    if (await visible(party)) {
      await sweep.add(page, "ic2-party-chips", await chipLines(party.locator("span[title][aria-hidden]"), at, "ic2-party-chips"));
      await sweep.measure(page, "ic2-party", party);
    } else await sweep.missing(page, "ic2-party", "no party bar");
  }
  // Rows for two of Pat's characters off this scene, which draw as off: Ash's initials and Bryn's faded portrait, dead (LOOK1-OPUS-08). The bar on a computer, the Party panel on a phone.
  const off = { ash: uuidv7(), bryn: uuidv7() };
  await ops.send({ t: "character.create", character: { id: off.ash, name: "Ash", size: "medium", ownerIds: [run.patId], actor: actor({ hp: { cur: 12, max: 20, temp: 0 } }) } });
  await ops.send({ t: "character.create", character: { id: off.bryn, name: "Bryn", size: "medium", ownerIds: [run.patId], actor: actor({ hp: { cur: 0, max: 20, temp: 0 }, life: "dead" }) } });
  try {
    const party = wide ? page.getByRole("region", { name: "Party" }).or(page.locator('section[aria-label="Party"]')).first() : await openPanel(page, "Party");
    await party.getByRole("button", { name: /^Bryn: .*not on this scene$/ }).waitFor();
    const from = sweep.lines.length;
    await sweep.measure(page, "lk-party-off", party);
    // Bryn's row says Dead in words where Ash's has a 4 px health bar, so it is the taller one by design. The words sit in the row's off button, which the same-kind rule measures as one box, so it compares the two rows. That height alone is left out, up to what the words' line needs over the bar.
    const most = 10 * scale + LIMIT_PX;
    const found = sweep.lines.splice(from);
    const deadIsTaller = (line: string) => {
      const heights = /: kind-height [\d.]+ px, ul "[^"]*": li "As Ash [^"]*" ([\d.]+) px \| li "Br Bryn [^"]*" ([\d.]+) px$/.exec(line);
      const taller = heights === null ? 0 : Number(heights[2]) - Number(heights[1]);
      return taller > 0 && taller <= most;
    };
    sweep.lines.push(...found.filter((line) => !deadIsTaller(line)));
    if (!found.some(deadIsTaller)) sweep.lines.push(`${at} lk-party-off: no finding has the dead character's row up to ${most} px taller, so nothing shows the rule still has a finding to leave out`);
    await shots.take(page, `alignment-${at}-lk-party-off`);
  } finally {
    for (const id of [off.ash, off.bryn]) await ops.send({ t: "character.delete", characterId: id });
    if (!wide) await closeSheets(page);
  }

  // The alert lines' leads: time up on the goblin's turn, and an effect that ended as it did.
  await ops.send({ t: "actor.effect.add", target: { tokenId: run.ids.goblin }, effect: { id: uuidv7(), key: "frightened", duration: { mode: "turnEnd", of: { entryId: run.fight.goblin } } } });
  await ops.send({ t: "room.update", settings: { turnTimerSec: 2 } });
  await turnTo(run.fight.goblin);
  await page.locator('[data-alert="timeUp"]').first().waitFor({ state: "attached", timeout: 10_000 }).catch(() => {});
  const timeUp = await alertCard(page, "Time is up for Goblin's turn.");
  if (timeUp) await ic2Line(sweep, page, timeUp, "ic2-time-up");
  else await sweep.missing(page, "ic2-time-up", "the goblin's turn ran out and showed no line");
  await escapeAll(page);
  await turnTo(run.fight.wren);
  const ended = await alertCard(page, "Frightened ended on Goblin.");
  if (ended) await ic2Line(sweep, page, ended, "ic2-ended");
  else await sweep.missing(page, "ic2-ended", "Frightened ending showed no line");
  await escapeAll(page);
  await ops.send({ t: "room.update", settings: { turnTimerSec: 300 } });
  await turnTo(run.fight.thorn);
}

/**
 * The panels whose groups draw no icon, every group folded: the trap
 * editor on the pit, and the Dice panel with Thorn selected. Each folded
 * header stays inside its row, as it did before the icon pass gave a
 * summary its floor (review IC2BUILD-ASTRA-01).
 */
async function ic2PlainGroups(sweep: Sweep, page: Page): Promise<void> {
  const at = sweep.at;
  await closeSheets(page);
  await escapeAll(page);
  const pane = page.getByRole("dialog", { name: "Edit trap" });
  // The Trap tool opens a trap's pane from a tap on it.
  await pickTool(page, "Trap");
  const p = await pagePoint(page, { x: 10.5, y: 6.5 });
  await page.mouse.click(p.x, p.y);
  if (await shows(pane)) {
    await foldGroups(pane);
    const read = await groupOverflowLines(pane, at, "ic2-plain-trap");
    if (read.folded < 5) await sweep.missing(page, "ic2-plain-trap", `read ${read.folded} folded groups, not the pane's own`);
    await sweep.add(page, "ic2-plain-trap", read.lines);
    await pane.getByRole("button", { name: "Done", exact: true }).click();
    await pane.waitFor({ state: "detached" });
  } else await sweep.missing(page, "ic2-plain-trap", "a tap on the pit opened no pane");
  await escapeAll(page);
  await pickTool(page, "Select");
  const bar = await selectToken(page, "Thorn", { x: 5, y: 5 });
  if (!bar) {
    await sweep.missing(page, "ic2-plain-dice", "a tap on Thorn opened no window");
    return;
  }
  const dice = await openDice(page);
  await dice.locator("[data-panel-group]").first().waitFor();
  await foldGroups(dice);
  const read = await groupOverflowLines(dice, at, "ic2-plain-dice");
  if (read.folded < 2) await sweep.missing(page, "ic2-plain-dice", `read ${read.folded} folded groups`);
  await sweep.add(page, "ic2-plain-dice", read.lines);
  await closeDiceSheet(page);
  await closeSheets(page);
  await escapeAll(page);
}

/**
 * An alert line, measured, and no taller and on no more lines with its
 * lead and its close than as it was drawn before the pass: no lead, and
 * Dismiss in words, as wide as a small button with those words. The x
 * leaves the words more room than Dismiss did, and the lead takes some of
 * it back (docs/design/design-v1-icons-2.md 4).
 */
async function ic2Line(sweep: Sweep, page: Page, line: Locator, screen: string): Promise<void> {
  const both = await line.evaluate((el) => {
    type El = { remove(): void; getBoundingClientRect(): { height: number }; querySelector(s: string): El | null; parentElement: El | null; nextSibling: El | null; insertBefore(a: El, b: El | null): void; style: Record<string, string> };
    const root = el as unknown as El;
    const g = globalThis as unknown as { document: { createRange(): { selectNodeContents(n: El): void; getClientRects(): ArrayLike<{ top: number }> }; createElement(t: string): { getContext(k: string): { font: string; measureText(t: string): { width: number } } } }; getComputedStyle(e: El): { font: string; paddingLeft: string; borderLeftWidth: string } };
    const read = () => {
      const text = root.querySelector("p");
      const range = g.document.createRange();
      if (text) range.selectNodeContents(text);
      return { h: Math.round(root.getBoundingClientRect().height * 10) / 10, lines: text ? new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size : 0 };
    };
    const lead = root.querySelector(":scope > span:first-child");
    const close = root.querySelector(":scope > button");
    if (!lead || !close) return null;
    const now = read();
    // Today's Dismiss: its words in the button's own font, with its side padding and border either side, in the chrome's own px as its style is.
    const cs = g.getComputedStyle(close);
    const context = g.document.createElement("canvas").getContext("2d");
    context.font = cs.font;
    const dismiss = context.measureText("Dismiss").width + 2 * (parseFloat(cs.paddingLeft) || 12) + 2 * (parseFloat(cs.borderLeftWidth) || 0);
    const next = lead.nextSibling;
    const was = close.style.width ?? "";
    lead.remove();
    close.style.width = `${dismiss}px`;
    const before = read();
    close.style.width = was;
    root.insertBefore(lead, next);
    return { now, before };
  });
  if (!both) sweep.lines.push(`${sweep.at} ${screen}: the line has no lead or no close`);
  else if (both.now.h > both.before.h + 0.5 || both.now.lines > both.before.lines) {
    sweep.lines.push(`${sweep.at} ${screen}: ${both.now.h} px on ${both.now.lines} lines with its lead and its x, ${both.before.h} px on ${both.before.lines} as before the pass`);
  }
  await sweep.measure(page, screen, line);
}

/** ic2-b1 to ic2-b7: the second icon pass, in its own fight. */
export function iconPassTests(): void {
  iconFightTest();

  for (const [i, { size, scale }] of IC2_AT.entries()) {
    const at = `ic2-${size.name}-${Math.round(scale * 100)}`;
    test(`ic2-b${i + 1}. at ${size.width} x ${size.height} at ${Math.round(scale * 100)}%: the pass's icons draw no new line, row or cut, within ${LIMIT_PX} px (docs/design/design-v1-icons-2.md 15)`, async () => {
      const sweep = new Sweep(at);
      const page = await dmPageFor(size);
      page.setDefaultTimeout(10_000);
      await openAt(page, size, scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await ic2Screens(sweep, page, size, scale);
      console.log(`${at}: measured ${[...sweep.seen].join(", ")}`);
      assert.equal(sweep.lines.length, 0, `${sweep.lines.length} lines out of line at ${at}:\n${sweep.lines.join("\n")}`);
    });
  }
}

/** The Library view's and the maker's sizes (docs/design/design-v1-sound-layout.md 10.4), touch ones first: the sweep's two phones and its computer, and 1280 x 720, each at 100% and 130%. */
const MUSIC_AT: { size: Size; scale: number }[] = [
  ...FU30_BASE.filter((at) => at.size.touch),
  ...FU30_BASE.filter((at) => !at.size.touch),
  ...SCALES.map((scale) => ({ size: { name: "1280x720", width: 1280, height: 720, touch: false }, scale })),
];

/** Night watch's three long tracks: four minutes each, so no track ends while one size is measured. */
const NIGHT_WATCH = ["Night watch on the city walls", "Forest chase", "Crypt lament"];

/** Night watch, the playlist these roots play: soundsReady's two tracks, then NIGHT_WATCH's on one file. Made once for the file. */
let nightWatch: { playlist: string; order: string[] } | null = null;

async function nightWatchReady(): Promise<NonNullable<typeof nightWatch>> {
  if (nightWatch) return nightWatch;
  const lib = await soundsReady();
  const ms = 240_000;
  const assetId = await uploadSilence("Night watch", ms, 64);
  const order = [...lib.music];
  for (const name of NIGHT_WATCH) {
    const id = uuidv7();
    await ops.send({ t: "sound.create", id, assetId, name, use: "music", ms });
    order.push(id);
  }
  const playlist = uuidv7();
  await ops.send({ t: "playlist.create", id: playlist, name: "Night watch", sounds: order, repeat: "all", fade: 5 });
  nightWatch = { playlist, order };
  return nightWatch;
}

/**
 * pld-a to pld-c, the Sound panel's Library view and the playlist maker's
 * roots (docs/design/design-v1-sound-layout.md 10.4, from docs/design/design-v1-music-player.md 11.4),
 * at MUSIC_AT's sizes, each in the dark theme and again in the light one:
 * Now playing with nothing playing, with its Library link, Library with no
 * music, with music and with a search that matches nothing, the Playlists
 * heading, Up next open with Played under Repeat off, the switch off, music
 * playing and paused, the maker's pop-up wide and in both narrow tabs, the
 * More menus of a track, a playlist and a row of Up next, Add to
 * playlist's menu and a track's page. pld-a runs before any step makes a
 * sound, and says so where one did. The theme turns as a choice made in
 * another window does (lib/scheme.ts), so each size loads the room once a
 * step, each step on a session of its own.
 */
export function musicPlayerAlignmentTests(): void {
  async function scheme(page: Page, choice: "dark" | "light"): Promise<void> {
    await page.evaluate((value) => {
      localStorage.setItem("rvtt.theme", value);
      dispatchEvent(new StorageEvent("storage", { key: "rvtt.theme", newValue: value }));
    }, choice);
    await waitFor(`the ${choice} theme`, () => page.evaluate((value) => (document.documentElement.style.colorScheme === value ? true : null), choice), 5_000);
  }

  /**
   * Measures `root` as `screen` in dark, then as `screen`-light in light,
   * and leaves out light's disabled look lines (the check holds words to
   * dark's textDisabled, helpers/alignment.ts) and any line `skip` names.
   */
  async function both(sweep: Sweep, page: Page, screen: string, root: Locator, skip: (line: string) => boolean = () => false): Promise<void> {
    for (const choice of ["dark", "light"] as const) {
      await scheme(page, choice);
      const before = sweep.lines.length;
      await sweep.measure(page, choice === "dark" ? screen : `${screen}-light`, root);
      const kept = sweep.lines.slice(before).filter((line) => !(choice === "light" && line.includes(": disabled look,")) && !skip(line));
      sweep.lines.splice(before, sweep.lines.length - before, ...kept);
    }
    await scheme(page, "dark");
  }

  /** Whether the maker shows its two columns (a computer's width) rather than its two tabs (docs/design/design-v1-music-player.md 5). */
  async function makerWide(dialog: Locator): Promise<boolean> {
    return (await dialog.getByRole("tablist", { name: "Playlist", exact: true }).count()) === 0;
  }

  /**
   * Under 300 px a Library row drops its tile and wraps its name and
   * detail (4.4), so rows whose names wrap to different line counts differ
   * in height. The same-kind rule groups rows by their lines of words, but
   * a row's words sit inside its button, measured as one box, so it
   * compares a one-line row with a two-line one. Those findings alone are
   * left out, as mu-9 leaves them out, and each row is measured as a root
   * of its own instead.
   */
  function wrappedRows(line: string, at: { size: Size; scale: number }): boolean {
    return at.size.width / at.scale < 300 && /: kind-height [\d.]+ px, ul "(Playlists|Tracks)": li /.test(line);
  }

  async function eachRow(sweep: Sweep, page: Page, library: Locator, at: { size: Size; scale: number }): Promise<void> {
    if (at.size.width / at.scale >= 300) return;
    for (const list of ["Playlists", "Tracks"]) {
      const rows = library.getByRole("list", { name: list, exact: true }).locator(":scope > li");
      for (let i = 0; i < (await rows.count()); i++) await both(sweep, page, "music-library-row", rows.nth(i));
    }
  }

  /** Opens a row's More, measures its menu, and puts it away. */
  async function moreMenu(sweep: Sweep, page: Page, screen: string, more: Locator): Promise<void> {
    await more.scrollIntoViewIfNeeded();
    await more.click();
    const menu = page.getByRole("menu").last();
    await menu.waitFor();
    await both(sweep, page, screen, menu);
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "detached" });
  }

  /** One size's page, loaded afresh in the dark theme on this step's session, with the DM's copy of the room in hand. */
  async function sizePage(at: { size: Size; scale: number }): Promise<Page> {
    const page = await dmPageFor(at.size);
    page.setDefaultTimeout(10_000);
    await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
    await waitFor("the DM's snapshot", () => dmSocket.state);
    return page;
  }

  async function putAway(page: Page): Promise<void> {
    await closeMaker(page).catch(() => {});
    await closeSheets(page);
    await escapeAll(page);
  }

  /** Whether the focused element carries the maker opener mark `mark` (docs/design/design-v1-sound-layout.md 4.5: focus returns to what opened the maker). */
  async function focusIsOpener(page: Page, mark: string): Promise<boolean> {
    return page.evaluate((want) => {
      const doc = document;
      return doc.activeElement?.getAttribute("data-maker-opener") === want;
    }, mark);
  }

  test(`pld-a. with no music in the room, Sound's Now playing with its Library link, and the Library view empty, at 1440 x 900, 1280 x 720, 390 x 844 and 320 x 568 at 100% and 130%, dark and light, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const lines: string[] = [];
    try {
      for (const at of MUSIC_AT) {
        const sweep = new Sweep(`pld-${atName(at)}`);
        const page = await sizePage(at);
        assert.equal(Object.values(dmSocket.state?.sounds ?? {}).filter((s) => s.use === "music").length, 0, "pld-a needs a room with no music yet: run it before any step that makes sounds");
        try {
          const panel = await openPanel(page, "Sound");
          await panel.locator("[data-music-idle]").waitFor();
          if ((await panel.getByRole("tablist", { name: "Sound", exact: true }).getByRole("tab", { name: "Now playing", exact: true }).getAttribute("aria-selected")) !== "true") sweep.lines.push(`${sweep.at} music-now-empty: Sound did not open on Now playing`);
          await both(sweep, page, "music-now-empty", panel);
          if (at.scale === 1) await shots.take(page, `alignment-${sweep.at}-music-now-empty`);
          // The Library link moves the view and puts focus on Library's search (4.2).
          await libraryLink(panel).click();
          const library = panel.locator("[data-music-library]");
          await library.getByText("No playlists yet.", { exact: true }).waitFor();
          const focused = await library.locator("[data-music-search] input").evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === el);
          if (!focused) sweep.lines.push(`${sweep.at} music-library-empty: the Library link left focus off Library's search`);
          await both(sweep, page, "music-library-empty", library);
          if (at.scale === 1) await shots.take(page, `alignment-${sweep.at}-music-library-empty`);
        } finally {
          await putAway(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "Sound with no music out of line");
    withinSnapshotBudget("pld-a");
  });

  test(`pld-b. Sound with the server's switch off, which has no view row, at 1440 x 900, 1280 x 720, 390 x 844 and 320 x 568 at 100% and 130%, dark and light, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    await soundsReady();
    const lines: string[] = [];
    try {
      for (const at of MUSIC_AT) {
        const sweep = new Sweep(`pld-${atName(at)}`);
        const page = await dmPageFor(at.size);
        // The switch as a page load reads it.
        await page.route("**/api/config", async (route) => {
          const res = await route.fetch();
          await route.fulfill({ response: res, json: { ...(await res.json()), roomSound: false } });
        });
        try {
          await sizePage(at);
          const panel = await openPanel(page, "Sound");
          await panel.getByText(/^This server doesn't offer sound files\./).waitFor();
          if ((await panel.getByRole("tablist", { name: "Sound", exact: true }).count()) > 0) sweep.lines.push(`${sweep.at} music-sound-off: the view row shows with the switch off`);
          await both(sweep, page, "music-sound-off", panel);
        } finally {
          await page.unroute("**/api/config");
          await putAway(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "Sound with the switch off out of line");
    withinSnapshotBudget("pld-b");
  });

  test(`pld-c. Sound playing and paused, Up next open with Played under Repeat off, Library and a search with no match, the Playlists heading, the maker wide and in both tabs, the More menus, Add to playlist and a track's page, at 1440 x 900, 1280 x 720, 390 x 844 and 320 x 568 at 100% and 130%, dark and light, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    const night = await nightWatchReady();
    const lines: string[] = [];
    try {
      for (const at of MUSIC_AT) {
        const sweep = new Sweep(`pld-${atName(at)}`);
        await ops.send({ t: "sound.stopAll" });
        const page = await sizePage(at);
        const shot = async (what: string) => {
          if (at.scale === 1) await shots.take(page, `alignment-${sweep.at}-${what}`);
        };
        // Night watch from its third track, so Up next holds the two after it and Played the two before it under Repeat off (music-player 4.3).
        const runId = uuidv7();
        await ops.send({ t: "music.play", run: runId, playlistId: night.playlist, order: night.order, index: 2, repeat: "all", fade: 5 });
        await waitFor("Night watch playing", () => (dmSocket.state?.playing?.music?.run === runId ? true : null));
        try {
          const panel = await openPanel(page, "Sound");
          await panel.locator("[data-music-track]").filter({ hasText: NIGHT_WATCH[0]! }).waitFor();
          await both(sweep, page, "music-sound-playing", panel);
          await shot("music-sound-playing");

          // Up next, open: the count stands over its tracks, and a row's More menu opens (music-player 4.3).
          const fold = panel.getByRole("button", { name: /^Up next/ });
          if ((await fold.getAttribute("aria-expanded")) !== "false") sweep.lines.push(`${sweep.at} music-upnext: Up next is not folded at the start`);
          await fold.click();
          const queue = panel.getByRole("list", { name: "Up next" });
          await queue.waitFor();
          await both(sweep, page, "music-upnext-open", panel);
          await shot("music-upnext-open");
          await moreMenu(sweep, page, "music-more-queue", queue.locator("[data-music-more]").first());

          // Played under Repeat off.
          await ops.send({ t: "music.set", repeat: "off" });
          const upNext = panel.locator("[data-music-upnext]");
          await upNext.getByRole("list", { name: "Played" }).waitFor();
          await both(sweep, page, "music-played", upNext);
          await shot("music-played");
          await ops.send({ t: "music.set", repeat: "all" });
          await fold.click();

          let library = await soundView(panel, "Library");
          await both(sweep, page, "music-library", library, (line) => wrappedRows(line, at));
          await eachRow(sweep, page, library, at);
          await shot("music-library");
          // The Playlists heading with New playlist beside it, which wraps under a narrow width.
          await both(sweep, page, "music-playlists-heading", library.getByRole("list", { name: "Playlists", exact: true }).locator("xpath=preceding-sibling::*[1]"));
          await moreMenu(sweep, page, "music-more-playlist", library.getByRole("list", { name: "Playlists" }).locator("[data-music-more]").first());
          const trackMore = library.getByRole("list", { name: "Tracks" }).locator("[data-music-more]").first();
          await moreMenu(sweep, page, "music-more-track", trackMore);
          await trackMore.click();
          await page.getByRole("menuitem", { name: "Add to playlist…", exact: true }).click();
          const lists = page.getByRole("menu", { name: "Add to playlist…" });
          await lists.getByRole("menuitem", { name: /^Night watch/ }).waitFor();
          await both(sweep, page, "music-add-to-playlist", lists);
          await page.keyboard.press("Escape");
          await lists.waitFor({ state: "detached" });

          const search = library.getByRole("searchbox", { name: "Search music" });
          await search.fill("harbor");
          await library.getByText('No track matches "harbor".', { exact: true }).waitFor();
          await both(sweep, page, "music-search-none", library);
          await shot("music-search-none");
          await search.fill("");

          // A track's page, a Sound subpage (sound-layout 4.5), whose Back returns to Library.
          await trackMore.click();
          await page.getByRole("menuitem", { name: "Rename or delete…", exact: true }).click();
          await page.getByRole("button", { name: /^Back to Sound/ }).first().waitFor();
          await both(sweep, page, "music-track-page", panel);
          await page.getByRole("button", { name: /^Back to Sound/ }).first().click();

          // The maker's pop-up on Night watch, and its Add tracks tab where it has one (music-player 5).
          library = await soundView(panel, "Library");
          const win = await openMakerFrom(page, library.getByRole("list", { name: "Playlists" }).getByRole("button", { name: /^Night watch/ }));
          await win.getByRole("heading", { name: "Night watch", exact: true }).waitFor();
          const wide = await makerWide(win);
          await both(sweep, page, "music-maker", win);
          await shot("music-maker");
          const add = win.getByRole("tab", { name: "Add tracks", exact: true });
          if (!wide) {
            await add.click();
            await win.getByRole("searchbox", { name: "Search music" }).waitFor();
            await both(sweep, page, "music-maker-add", win);
          } else if ((await add.count()) > 0) sweep.lines.push(`${sweep.at} music-maker: tabs on a computer`);
          await closeMaker(page);

          // New playlist, and focus back on the button that opened it.
          const create = library.getByRole("button", { name: "New playlist", exact: true });
          const fresh = await openMakerFrom(page, create);
          await fresh.getByRole("heading", { name: "New playlist", exact: true }).waitFor();
          await both(sweep, page, "music-maker-new", fresh);
          await closeMaker(page);
          if (!(await focusIsOpener(page, "new"))) sweep.lines.push(`${sweep.at} music-maker-new: focus did not return to New playlist`);

          await soundView(panel, "Now playing");
          await ops.send({ t: "music.pause" });
          await panel.locator("[data-music-now]").getByRole("button", { name: "Play", exact: true }).waitFor();
          await both(sweep, page, "music-sound-paused", panel);
        } finally {
          await ops.send({ t: "sound.stopAll" }).catch(() => {});
          await putAway(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "the Library view or the maker out of line");
    withinSnapshotBudget("pld-c");
  });

  /**
   * The Now playing chip's sizes: MUSIC_AT's, and 700 x 900, where the chip
   * is its compact form and its player opens as a card (docs/design/design-v1-sound-layout.md 5.3).
   */
  const NOW_AT: { size: Size; scale: number }[] = [...MUSIC_AT, ...SCALES.map((scale) => ({ size: { name: "700x900", width: 700, height: 900, touch: false }, scale }))];

  /**
   * The chip's player as it opened: the popover under the chip from 900 px
   * up, else a card or a bottom sheet, whose dialog element is the scrim
   * over the screen, so its own box is measured. Null where none opened.
   */
  async function nowPlayer(page: Page): Promise<{ root: Locator; screen: string } | null> {
    const dialog = page.getByRole("dialog", { name: "Now playing", exact: true });
    if (!(await shows(dialog.locator("[data-now-player]")))) return null;
    if ((await dialog.getAttribute("data-rvtt-popover")) !== null) return { root: dialog, screen: "qe-now-popover" };
    const box = dialogBox(dialog);
    const width = (await box.boundingBox())?.width ?? 0;
    return { root: box, screen: width < (page.viewportSize()?.width ?? 0) - 1 ? "qe-now-card" : "qe-now-sheet" };
  }

  async function shutPlayer(page: Page): Promise<void> {
    const dialog = page.getByRole("dialog", { name: "Now playing", exact: true });
    if ((await dialog.count()) === 0) return;
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  }

  /** Opens the chip's player: the name in the full form, the chip itself in the compact one, or the DM menu's Now playing where the chip gave way. */
  async function openNowPlayer(page: Page, chip: Locator): Promise<void> {
    if (await visible(chip)) {
      const full = (await chip.getAttribute("data-chip-form")) === "full";
      await (full ? chip.locator("[data-now-open]") : chip).click();
      return;
    }
    const menu = await openChipMenu(page, "dm", "dm");
    if (menu) await chipItem(menu, "nowPlaying").click();
  }

  test(`qe-n. the DM's Now playing chip, full and compact, playing, paused, with background sounds alone and stopped while its player is open, the bar's row with it, and its player as the popover, the 700 px card, the phone's sheet and the DM menu's sheet where the chip gave way, at 1440 x 900, 1280 x 720, 700 x 900, 390 x 844 and 320 x 568 at 100% and 130%, dark and light, within ${LIMIT_PX} px (docs/design/design-v1-sound-layout.md 10.4)`, async () => {
    await newDmSession();
    const lib = await soundsReady();
    const night = await nightWatchReady();
    const lines: string[] = [];
    try {
      for (const at of NOW_AT) {
        const sweep = new Sweep(`qe-${atName(at)}`);
        await ops.send({ t: "sound.stopAll" });
        const page = await sizePage(at);
        const chip = page.locator('header[data-rvtt-topbar] [data-chip="nowPlaying"]');
        const state = (want: string) => waitFor(`the chip ${want}`, async () => ((await chip.getAttribute("data-chip-state")) === want ? true : null), SHOWS_MS);
        try {
          const runId = uuidv7();
          await ops.send({ t: "music.play", run: runId, playlistId: night.playlist, order: night.order, index: 2, repeat: "all", fade: 5 });
          for (const soundId of lib.loops) await ops.send({ t: "loop.start", id: uuidv7(), soundId, volume: 70 });
          await waitFor("music and two loops playing", () => (dmSocket.state?.playing?.music?.run === runId && Object.keys(dmSocket.state.playing.loops ?? {}).length === lib.loops.length ? true : null));
          // At 100% the chip has room from 700 px. On an upright phone the speaker beside it takes its room, since a phone's chip leaves before the gaps tighten (docs/design/design-v1-volume.md 3), and at 130% a bar holding the room's fight may give it way into the DM menu, as at the smallest bars (SL-C, design-v1-qol.md 4, The give-way, step 6).
          const shown = at.scale === 1 && at.size.width >= 700 ? await shows(chip) : await showsWithin(chip, 5_000);
          if (!shown && at.scale === 1 && at.size.width >= 700) sweep.lines.push(`${sweep.at} qe-now-chip: no Now playing chip while music plays`);
          // With the speaker on the bar, an upright phone at 100% gives the chip to the DM menu, which holds Now playing (D-261108-409).
          if (at.size.width === 390 && at.scale === 1 && (await visible(page.locator("header[data-rvtt-topbar] [data-volume-button]")))) {
            if (shown) sweep.lines.push(`${sweep.at} qe-now-chip: the chip is on the bar of an upright phone at 100% with the speaker`);
            const dmMenu = await openChipMenu(page, "dm", "dm");
            if (!dmMenu || (await chipItem(dmMenu, "nowPlaying").count()) === 0) sweep.lines.push(`${sweep.at} qe-now-chip: the DM menu holds no Now playing while the chip is off the bar`);
            if (dmMenu) await shutChipMenu(page, dmMenu);
          }
          if (shown) {
            await both(sweep, page, "qe-now-chip", chip);
            await both(sweep, page, "qe-now-bar", barRow(page));
          }
          await openNowPlayer(page, chip);
          const player = await nowPlayer(page);
          if (player) await both(sweep, page, shown ? player.screen : "qe-now-menu-sheet", player.root);
          else await sweep.missing(page, "qe-now-popover", "the chip opened no player");
          await shutPlayer(page);
          // Only DM devices play's reminder under the player (docs/design/design-v1-sound-dm-only.md 11).
          await ops.send({ t: "room.update", settings: { soundDmOnly: true } });
          await waitFor("the room keeps Only DM devices play", () => (dmSocket.state?.meta.settings.soundDmOnly === true ? true : null));
          await openNowPlayer(page, chip);
          const reminded = await nowPlayer(page);
          if (reminded) {
            await reminded.root.getByText("Only DM devices play the sound.", { exact: true }).waitFor();
            await both(sweep, page, `${shown ? reminded.screen : "qe-now-menu-sheet"}-dmonly`, reminded.root);
          } else await sweep.missing(page, "qe-now-popover-dmonly", "the chip opened no player with Only DM devices play on");
          await shutPlayer(page);
          await ops.send({ t: "room.update", settings: { soundDmOnly: false } });

          if (shown) {
            await ops.send({ t: "music.pause" });
            await state("paused");
            await both(sweep, page, "qe-now-chip-paused", chip);
          }
          // Background sounds alone: no Pause, the count of sounds, and a player of Background with each Stop.
          await ops.send({ t: "music.stop" });
          if (shown) {
            await state("background");
            await both(sweep, page, "qe-now-chip-background", chip);
          }
          await openNowPlayer(page, chip);
          const loops = await nowPlayer(page);
          if (loops) await both(sweep, page, `${shown ? loops.screen : "qe-now-menu-sheet"}-background`, loops.root);
          else await sweep.missing(page, "qe-now-popover-background", "the chip opened no player for background sounds");
          // Stopped while the player is open, the chip stays as Now playing alone until it closes (5.1).
          if (shown && loops) {
            await ops.send({ t: "sound.stopAll" });
            await state("stopped");
            await both(sweep, page, "qe-now-chip-stopped", chip);
          }
          await shutPlayer(page);
        } finally {
          await ops.send({ t: "room.update", settings: { soundDmOnly: false } }).catch(() => {});
          await ops.send({ t: "sound.stopAll" }).catch(() => {});
          await putAway(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark"));
    }
    assert.deepEqual(lines, [], "the Now playing chip or its player out of line");
    withinSnapshotBudget("qe-n");
  });

  /** The speaker's Volume as it opened: the popover under it from 900 px up, else a card or a bottom sheet, whose own box is measured. Null where none opened. */
  async function volumeOpened(page: Page): Promise<{ root: Locator; form: "popover" | "card" | "sheet" } | null> {
    const dialog = page.getByRole("dialog", { name: "Volume", exact: true });
    if (!(await shows(dialog.locator("[data-device-sound]")))) return null;
    if ((await dialog.getAttribute("data-rvtt-popover")) !== null) return { root: dialog, form: "popover" };
    const box = dialogBox(dialog);
    const width = (await box.boundingBox())?.width ?? 0;
    return { root: box, form: width < (page.viewportSize()?.width ?? 0) - 1 ? "card" : "sheet" };
  }

  async function shutVolume(page: Page): Promise<void> {
    const dialog = page.getByRole("dialog", { name: "Volume", exact: true });
    if ((await dialog.count()) === 0) return;
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
  }

  /**
   * vol-b1's screens at one size (docs/design/design-v1-volume.md 11 and
   * 12): Volume as the speaker opens it there, as it stands and with its
   * mute toggle turned, which holds the pressed fill while muted. Where
   * the speaker left the bar, the DM menu with Volume first under This
   * device, and the sheet that row opens.
   */
  async function volumeScreens(sweep: Sweep, page: Page, who: "dm" | "pat"): Promise<void> {
    const speaker = page.locator("header[data-rvtt-topbar] [data-volume-button]");
    const prefix = who === "pat" ? "vol-pat" : "vol";
    const onBar = await visible(speaker);
    if (onBar) await speaker.click();
    else if (who === "dm") {
      const menu = await openChipMenu(page, "dm", "dm");
      if (!menu) return sweep.missing(page, "vol-dm-menu", "the speaker left the bar and the DM chip opened no menu");
      if ((await menu.locator('[data-chip-item]:not([data-chip-item="redo"])').first().getAttribute("data-chip-item")) !== "volume") sweep.lines.push(`${sweep.at} vol-dm-menu: Volume is not the first row under This device`);
      await both(sweep, page, "vol-dm-menu", menu);
      await chipItem(menu, "volume").click();
    } else return sweep.missing(page, `${prefix}-popover`, "Pat's bar has no speaker");
    const opened = await volumeOpened(page);
    if (!opened) return sweep.missing(page, `${prefix}-popover`, "the speaker opened no Volume");
    const screen = onBar ? `${prefix}-${opened.form}` : "vol-dm-sheet";
    const toggle = opened.root.getByRole("button", { name: "Mute", exact: true });
    const pressed = async () => (await toggle.getAttribute("aria-pressed")) === "true";
    const flip = async () => {
      const was = await pressed();
      await toggle.click();
      await waitFor("the mute toggle turned", async () => ((await pressed()) !== was ? true : null), SHOWS_MS);
    };
    // A player's device not asked yet starts muted: each state is measured under its own name either way, and the stored choice is put back, so a later step's ask still comes.
    const choice = await page.evaluate(() => localStorage.getItem("rvtt.roomSound"));
    try {
      const mutedFirst = await pressed();
      await both(sweep, page, mutedFirst ? `${screen}-muted` : screen, opened.root);
      await flip();
      await both(sweep, page, mutedFirst ? screen : `${screen}-muted`, opened.root);
      await flip();
    } finally {
      await shutVolume(page);
      await page.evaluate((v) => (v === null ? localStorage.removeItem("rvtt.roomSound") : localStorage.setItem("rvtt.roomSound", v)), choice);
    }
  }

  test(`vol-b1. this device's Volume from the top bar's speaker, as the popover from 900 px up, the 700 px card and the phone's sheet, muted and not, and on the DM's 320 x 568 phone at 130% the DM menu with This device first and its sheet, at 1440 x 900, 1280 x 720, 700 x 900, 390 x 844 and 320 x 568 at 100% and 130%, and Pat's at 1440 x 900 and 390 x 844 with Only DM devices play off and on, dark and light, within ${LIMIT_PX} px (docs/design/design-v1-volume.md 11)`, async () => {
    await newDmSession();
    const lines: string[] = [];
    try {
      for (const at of NOW_AT) {
        const sweep = new Sweep(`vol-${atName(at)}`);
        const page = await sizePage(at);
        try {
          await volumeScreens(sweep, page, "dm");
        } finally {
          await putAway(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
      for (const at of FU30_AT.filter((a) => a.scale === 1 && (a.size.width === 1440 || a.size.width === 390))) {
        for (const dmOnly of [false, true]) {
          // A room that never set it reads it as off.
          if ((dmSocket.state?.meta.settings.soundDmOnly === true) !== dmOnly) await ops.send({ t: "room.update", settings: { soundDmOnly: dmOnly } });
          await waitFor(`Only DM devices play ${dmOnly ? "on" : "off"}`, () => ((dmSocket.state?.meta.settings.soundDmOnly === true) === dmOnly ? true : null));
          const sweep = new Sweep(`vol-pat-${atName(at)}${dmOnly ? "-dmonly" : ""}`);
          await openAt(pat, at.size, at.scale, { "rvtt.theme": "dark" });
          try {
            await volumeScreens(sweep, pat, "pat");
          } finally {
            await closeSheets(pat);
            await escapeAll(pat);
          }
          console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
          lines.push(...sweep.lines);
        }
      }
    } finally {
      await ops.send({ t: "room.update", settings: { soundDmOnly: false } }).catch(() => {});
      for (const page of [dm, pat]) if (page && !page.isClosed()) await page.evaluate(() => localStorage.setItem("rvtt.theme", "dark")).catch(() => {});
    }
    assert.deepEqual(lines, [], "this device's Volume, its menu row or its sheet out of line");
    withinSnapshotBudget("vol-b1");
  });
}

/** FU39-C: the second icon pass in its own room (E2E-SPLIT), and the music player's roots, first in a room with no sounds yet. */
alignmentFile("the second icon pass and the music player", () => {
  roomTest();
  musicPlayerAlignmentTests();
  iconPassTests();
  noErrorsTest();
});
