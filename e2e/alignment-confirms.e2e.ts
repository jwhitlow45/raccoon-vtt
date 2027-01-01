import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { type Locator, type Page } from "playwright-core";
import { uuidv7 } from "../shared/ids.ts";
import { goToFloor, openSceneGroup, pickOption, pickTool, tapCell, waitFor } from "./harness.ts";
import { pointerText } from "./helpers/pointerText.ts";
import { containmentLines, LIMIT_PX } from "./helpers/alignment.ts";
import { foldPart, openGroup } from "./helpers/groups.ts";
import { dismissToasts } from "./helpers/toasts.ts";
import { floorRoot } from "../client/features/floors/ids.ts";
import { alignmentFile, noErrorsTest, roomTest, Sweep, shots, escapeAll, newDmSession, ops, type Size, SIZES, SCALES, atName, dmPageFor, openAt, dmSocket, dmOnScene, run, FU30_AT, visible, shows, openDmPanel, BOUNDS, actor, viewScene, openCharacters, withinSnapshotBudget, freshDm, dmContext, server, FL7_BLOCK, FU30_BASE, closeSheets, dm } from "./alignmentRoom.ts";

/** The DM's screens at one size. */
/**
 * Each of `root`'s buttons that shows words: its words, how many lines they
 * lay out on, and its box. A label broken inside its button is a fault
 * measureAlignment cannot see (docs/design/design-v1-polish-pass.md 3.5).
 * Words with no box of their own to draw in, a screen reader's alone, are
 * left out.
 */
async function buttonWordLines(root: Locator): Promise<{ words: string; lines: number; l: number; r: number; t: number }[]> {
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

/**
 * Arms a confirm button that sits in a tool's options row or behind ⋯, and
 * returns the lines for what is wrong with it: the armed words cut off by
 * the button or its pop-up, or the armed pop-up out of line (LP49-CONFIRM-1).
 */
async function armedConfirmLines(page: Page, sweep: Sweep, tool: string, label: string, pressName = label): Promise<string[]> {
  // A phone's tool strip is still scrolling when the page opens, so a first tap can miss.
  await pickTool(page, tool);
  const bar = page.getByRole("toolbar", { name: `${tool} options` });
  if (!(await bar.waitFor({ timeout: 2_000 }).then(() => true, () => false))) await pickTool(page, tool);
  let scope: Locator = bar.locator("[data-options-row]");
  const inRow = scope.getByRole("button", { name: pressName, exact: true });
  const more = bar.getByRole("button", { name: "More options" });
  // The strip draws its row once it has measured, so wait for the button or for ⋯.
  await inRow.or(more).first().waitFor();
  if ((await inRow.count()) === 0) {
    await more.click();
    scope = page.getByRole("dialog", { name: `More ${tool} options` });
  }
  await scope.getByRole("button", { name: pressName, exact: true }).click();
  const armed = scope.getByRole("button", { name: `${pressName}?`, exact: true });
  await armed.waitFor();
  const out: string[] = [];
  const cut = await armed.evaluate((el) => {
    type E = { getBoundingClientRect(): { right: number }; scrollWidth: number; clientWidth: number; lastElementChild: E | null; textContent: string | null };
    const button = el as unknown as E;
    const words = button.lastElementChild?.lastElementChild ?? button;
    return { over: button.scrollWidth - button.clientWidth, past: words.getBoundingClientRect().right - button.getBoundingClientRect().right, shown: (words.textContent ?? "").trim() };
  });
  if (cut.over > 1 || cut.past > 1) out.push(`${sweep.at} ${tool} ${label}: the armed "${cut.shown}" is cut off (scrolls ${cut.over} px, ends ${cut.past} px past the button)`);
  await sweep.measure(page, `fu11-armed-${tool.toLowerCase()}-${label.toLowerCase().replace(/ /g, "-")}`, scope);
  await shots.take(page, `alignment-fu11-armed-${tool.toLowerCase()}-${label.toLowerCase().replace(/ /g, "-")}-${sweep.at}`);
  await escapeAll(page);
  return out;
}

/** LP49-CONFIRM-1: Clear all, Fog all, Remove all fog, Clear build and a stamp's Delete armed, in the row or behind ⋯, whole on a phone, a mouse in a narrow window and a wide one. */
export function confirmMoreTests(): void {
  test(`fu11-a. an armed confirm in a tool's ⋯ pop-up reads whole on a phone, a mouse in a narrow window and a wide one, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    await ops.endFight();
    const lines: string[] = [];
    // Fog all and Remove all fog are offered only where the scene has fog.
    const fogged = uuidv7();
    let page: Page | null = null;
    try {
      await ops.send({ t: "scene.create", scene: { id: fogged, name: "Fogged yard", bounds: { w: 12, h: 8 }, fogEnabled: true } });
      // A narrow window with a mouse is where ⋯ holds a confirm with the longer "Click again" words, so it stands beside the phones' and the wide window's. Touch sizes come first, so the DM's touch context closes before the mouse one opens.
      const narrowMouse: Size = { name: "390x844-mouse", width: 390, height: 844, touch: false };
      const sizes = [...[390, 320].map((w) => SIZES.find((x) => x.width === w)!), narrowMouse, SIZES.find((x) => x.width === 1440)!];
      const at = sizes.flatMap((size) => SCALES.map((scale) => ({ size, scale })));
      await ops.send({ t: "build.stamps", sceneId: fogged, put: [{ id: uuidv7(), art: { key: "barrel" }, x: 2.5, y: 2.5, w: 1, h: 1, rotation: 0, z: 0, visibility: "all" }] });
      for (const one of at) {
        const sweep = new Sweep(`fu11-${atName(one)}`);
        page = await dmPageFor(one.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, one.size, one.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await dmOnScene(page, fogged);
        lines.push(...(await armedConfirmLines(page, sweep, "Draw", "Clear all")));
        lines.push(...(await armedConfirmLines(page, sweep, "Fog", "Fog all")));
        lines.push(...(await armedConfirmLines(page, sweep, "Fog", "Remove all fog")));
        lines.push(...(await armedConfirmLines(page, sweep, "Map builder", "Clear build")));
        // A stamp's Delete stands in the row or behind ⋯ by the room it has, and asks the same way.
        await pickOption(page, "Map builder", "Builder mode", "Stamp");
        await tapCell(page, { x: 2, y: 2 });
        lines.push(...(await armedConfirmLines(page, sweep, "Map builder", "Delete", "Delete this stamp")));
        await pickOption(page, "Map builder", "Builder mode", "Brush").catch(() => {});
        await pickTool(page, "Select");
        lines.push(...sweep.lines);
      }
    } finally {
      if (page) await dmOnScene(page, run.sceneId).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: fogged }).catch(() => {});
    }
    assert.deepEqual(lines, [], "an armed confirm cut off or out of line");
  });
}

/**
 * Placing on the map (client/features/placing/): Add token's options row
 * with a blank token and with three goblins waiting, each without the
 * placement marker and with it, what ⋯ holds of the row, and the marker's
 * ring, whose ghosts stand in its middle and which stays between the top
 * bar and the row.
 */
export function placingAlignmentTests(): void {
  test(`pk-align. Add token's row with and without the placement marker, and the marker's ring round its ghosts and clear of the bars, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    await ops.endFight();
    const lines: string[] = [];
    for (const at of FU30_AT) {
      const sweep = new Sweep(`pk-${atName(at)}`);
      const page = await dmPageFor(at.size);
      page.setDefaultTimeout(10_000);
      await openAt(page, at.size, at.scale);
      await waitFor("the DM's snapshot", () => dmSocket.state);
      await dismissToasts(page);
      const row = page.getByRole("toolbar", { name: "Add token options" });
      const marker = page.locator("[data-place-marker]");

      await pickTool(page, "Add token");
      await row.waitFor();
      await sweep.measure(page, "pk-row-blank", row);
      const more = row.getByRole("button", { name: "More options" });
      if (await visible(more)) {
        await more.click();
        const rest = page.getByRole("dialog", { name: "More Add token options" });
        await sweep.measure(page, "pk-row-blank-more", rest);
        await page.keyboard.press("Escape");
        await rest.waitFor({ state: "detached" });
      }
      // At 200% Add token was picked in the Setup tools menu, whose button has focus after it and opens the menu on an arrow.
      await page.evaluate(() => (globalThis as unknown as { document: { activeElement: { blur?(): void } | null } }).document.activeElement?.blur?.());
      await page.keyboard.press("ArrowUp");
      if (await shows(marker)) {
        await sweep.measure(page, "pk-row-blank-marker", row);
        lines.push(...(await markerLines(page, row, `${sweep.at} blank`)));
      } else await sweep.missing(page, "pk-row-blank-marker", "the first arrow showed no marker");

      const monsters = await openDmPanel(page, "Monsters");
      const back = page.getByRole("button", { name: "Back to Monsters", exact: true });
      const search = monsters.getByRole("searchbox", { name: "Search monsters" });
      await search.or(back).first().waitFor();
      if (await visible(back)) await back.click();
      await search.fill("goblin warrior");
      await monsters.getByRole("button", { name: /^Goblin Warrior/ }).first().click();
      for (let i = 0; i < 2; i++) await monsters.getByRole("button", { name: "How many plus 1", exact: true }).click();
      await monsters.getByRole("button", { name: "Place 3 on the map", exact: true }).click();
      await row.getByText(await pointerText(page, "Tap the map to place 3 × Goblin Warrior.")).first().waitFor();
      await sweep.measure(page, "pk-row-waiting", row);
      await page.keyboard.press("ArrowUp");
      if (await shows(marker)) {
        await sweep.measure(page, "pk-row-waiting-marker", row);
        lines.push(...(await markerLines(page, row, `${sweep.at} goblins`)));
        await shots.take(page, `alignment-${sweep.at}-goblins`);
      } else await sweep.missing(page, "pk-row-waiting-marker", "the first arrow showed no marker");
      await pickTool(page, "Select");
      lines.push(...sweep.lines);
    }
    assert.deepEqual(lines, [], "the placing row or its marker out of line");
  });
}

/**
 * A character in the party before a player plays it
 * (docs/design/design-v1-prepared-party.md 3 and 9): the Players group of a
 * character's page and New character's, the Sight sources list with a
 * character it offers to add, and Add token's row with its second line.
 * Odo stands on Attic, a floor players have not reached, so his switch and
 * his row warn of it. Mira is in the party with no token, so holding her
 * over Attic warns without opening it, and the next size finds it closed.
 */
export function partyAlignmentTests(): void {
  test(`pp-align. a character's Players group and New character's with In the party, Sight sources with Add to the party, and Add token's row with its warning, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, 390 x 844 at 150% and 1440 x 900 at 200%, within ${LIMIT_PX} px`, async () => {
    await newDmSession();
    await ops.endFight();
    const keep = uuidv7();
    const attic = uuidv7();
    const odo = uuidv7();
    const mira = uuidv7();
    const vision = { fogEnabled: true, vision: { on: true, light: "dark" } } as const;
    await ops.send({ t: "scene.create", scene: { id: keep, name: "Keep", bounds: BOUNDS, background: "#2b2b31" } });
    await ops.send({ t: "scene.create", scene: { id: attic, name: "Keep", bounds: BOUNDS }, floor: { beside: keep, side: "above" } });
    await ops.send({ t: "scene.update", sceneId: attic, patch: { floor: { name: "Attic" } } });
    for (const sceneId of [keep, attic]) await ops.send({ t: "scene.update", sceneId, patch: vision });
    await ops.send({ t: "character.create", character: { id: odo, name: "Odo", size: "medium", ownerIds: [], actor: actor() } });
    await ops.send({ t: "character.create", character: { id: mira, name: "Mira", size: "medium", ownerIds: [], actor: actor(), party: true } });
    await ops.send({ t: "token.create", token: { id: uuidv7(), sceneId: attic, kind: "pc", name: "Odo", size: "medium", x: 5, y: 5, visibility: "all", actor: { ref: odo } } });
    await ops.send({ t: "room.setPlayerScene", sceneId: keep });
    const lines: string[] = [];
    try {
      for (const at of FU30_AT) {
        const sweep = new Sweep(`pp-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(10_000);
        await openAt(page, at.size, at.scale);
        await waitFor("the DM's snapshot", () => dmSocket.state);
        try {
          const showFloor = async (name: string) => {
            const scenes = await openDmPanel(page, "Scenes");
            await openSceneGroup(scenes, "Floors");
            const back = scenes.locator(floorRoot("page")).getByRole("button", { name: "Back to Floors" });
            if ((await back.count()) > 0) await back.click();
            await scenes.locator(floorRoot("group")).getByRole("button", { name: new RegExp(`^${name},`) }).click();
            await goToFloor(scenes.locator(floorRoot("page")));
            await scenes.locator(floorRoot("page")).getByRole("button", { name: "Back to Floors" }).click();
          };
          await viewScene(await openDmPanel(page, "Scenes"), keep);
          await showFloor("Attic");
          const list = async () => {
            const panel = await openCharacters(page);
            const back = page.getByRole("button", { name: "Back to Characters", exact: true });
            const make = panel.getByRole("button", { name: "New character…", exact: true });
            await back.or(make).first().waitFor();
            if (await visible(back)) await back.click();
            await make.waitFor();
            return panel;
          };
          let panel = await list();
          await panel.locator(`[data-opener="character:${odo}"]`).click();
          await openGroup(panel, "Players");
          const control = panel.getByRole("switch", { name: /^In the party/ });
          await control.scrollIntoViewIfNeeded();
          await panel.getByText("Players haven't reached Attic. Odo stands there, so this opens it to them.").first().waitFor();
          await sweep.measure(page, "pp-page-players", control.locator("xpath=ancestor::*[@data-panel-group][1]"));

          panel = await list();
          await panel.getByRole("button", { name: "New character…", exact: true }).click();
          const box = panel.getByRole("checkbox", { name: /^In the party/ });
          await box.scrollIntoViewIfNeeded();
          await sweep.measure(page, "pp-new-players", box.locator("xpath=ancestor::section[1]"));

          const scenes = await openDmPanel(page, "Scenes");
          const sources = (await openSceneGroup(scenes, "Fog and vision")).locator("[data-sight-sources]");
          await sources.getByRole("button", { name: "Add to the party, Odo", exact: true }).scrollIntoViewIfNeeded();
          await sweep.measure(page, "pp-sight-sources", sources);
          await sweep.add(page, "pp-sight-sources-contained", await containmentLines(sources, `${sweep.at} pp-sight-sources`));

          panel = await list();
          await panel.locator(`[data-opener="character:${mira}"]`).click();
          await panel.getByRole("button", { name: "Place a token", exact: true }).click();
          const row = page.getByRole("toolbar", { name: "Add token options" });
          await row.getByText("Players haven't reached Attic. Placing Mira here opens it to them.").filter({ visible: true }).first().waitFor();
          await sweep.measure(page, "pp-add-token", row);
          await sweep.add(page, "pp-add-token-contained", [...(await containmentLines(row.locator("[data-options-row]"), `${sweep.at} pp-add-token`)), ...(await toolLineLines(page, row, `${sweep.at} pp-add-token`))]);
          await shots.take(page, `alignment-${sweep.at}-pp-add-token`);
          await pickTool(page, "Select");
          await showFloor("Ground floor");
          if (dmSocket.state?.openFloors?.[attic]) sweep.lines.push(`${sweep.at} pp-add-token: holding Mira over Attic opened it to players`);
        } finally {
          await escapeAll(page);
        }
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId }).catch(() => {});
      await ops.send({ t: "scene.delete", sceneId: keep }).catch(() => {});
      for (const characterId of [odo, mira]) await ops.send({ t: "character.delete", characterId }).catch(() => {});
      // Later steps start on the players' scene.
      const page = await dmPageFor(FU30_AT.at(-1)!.size);
      await viewScene(await openDmPanel(page, "Scenes"), run.sceneId);
      await escapeAll(page);
    }
    assert.deepEqual(lines, [], "a control that puts a character in the party, or Add token's warning, out of line");
    withinSnapshotBudget("pp-align");
  });
}

/**
 * A tool's line and its options on the map (docs/design/design-v1-tool-options.md 8). The line floats over the
 * options and is as wide as its words, so on a wide map it reaches past them: it is held to the map, and its words to it.
 */
async function toolLineLines(page: Page, options: Locator, where: string): Promise<string[]> {
  const map = await page.getByRole("navigation", { name: "Tools" }).boundingBox();
  const line = options.locator('[data-options-line="shown"]');
  const out: string[] = [];
  if (!map || (await line.count()) !== 1) return [`${where}: no map or no line to measure`];
  for (const [name, part] of [["options", options], ["line", line]] as const) {
    const box = (await part.boundingBox())!;
    if (box.x < map.x - LIMIT_PX || box.x + box.width > map.x + map.width + LIMIT_PX) out.push(`${where}: its ${name} spans ${box.x.toFixed(1)} to ${(box.x + box.width).toFixed(1)}, past the map's ${map.x.toFixed(1)} to ${(map.x + map.width).toFixed(1)}`);
  }
  const past = await line.evaluate((el) => {
    const { scrollWidth, clientWidth } = el as unknown as { scrollWidth: number; clientWidth: number };
    return scrollWidth - clientWidth;
  });
  if (past > LIMIT_PX) out.push(`${where}: the line's words run ${past} px past its right side`);
  return out;
}

/** The marker's ring: its ghosts in its middle, and all of it on the map between the top bar and the options row. */
async function markerLines(page: Page, row: Locator, where: string): Promise<string[]> {
  // The map pans to the marker on the frame after it shows.
  await page.waitForTimeout(300);
  type Box = { left: number; top: number; right: number; bottom: number };
  type El = { getBoundingClientRect(): Box; querySelectorAll(s: string): Iterable<El> };
  const found = await page.locator("[data-place-marker]").evaluate((node) => {
    const el = node as unknown as El;
    const flat = (b: Box): Box => ({ left: b.left, top: b.top, right: b.right, bottom: b.bottom });
    return { ring: flat(el.getBoundingClientRect()), ghosts: [...el.querySelectorAll("[data-place-ghost]")].map((g) => flat(g.getBoundingClientRect())) };
  });
  const { ring, ghosts } = found;
  const out: string[] = [];
  if (ghosts.length === 0) out.push(`${where}: the marker draws no ghost`);
  const all = { left: Math.min(...ghosts.map((g) => g.left)), top: Math.min(...ghosts.map((g) => g.top)), right: Math.max(...ghosts.map((g) => g.right)), bottom: Math.max(...ghosts.map((g) => g.bottom)) };
  const off = { x: (all.left + all.right - ring.left - ring.right) / 2, y: (all.top + all.bottom - ring.top - ring.bottom) / 2 };
  if (Math.abs(off.x) > LIMIT_PX || Math.abs(off.y) > LIMIT_PX) out.push(`${where}: the ghosts stand ${off.x.toFixed(1)}, ${off.y.toFixed(1)} px off the ring's middle`);
  const bar = await page.locator("header").first().boundingBox();
  const options = await row.boundingBox();
  if (!bar || !options) return [...out, `${where}: no top bar or no options row`];
  const wide = page.viewportSize()!.width;
  if (ring.left < 0 || ring.right > wide || ring.top < bar.y + bar.height || ring.bottom > options.y) out.push(`${where}: the ring ${JSON.stringify(ring)} runs under a bar or off the screen (top bar to ${bar.y + bar.height}, options from ${options.y})`);
  return out;
}

/**
 * A monster's page in Monsters (MONSTER-IMG-320): the place card, then the
 * Token image section with its picture's buttons, at FU30_AT's sizes in the
 * dark theme and again in the light one. The Goblin Warrior wears a picture
 * with a 3D model, so the row holds its widest button, Use default icon
 * as Remove both's two-tap button, and then the picture alone, where that
 * button is a plain one. A room's own monster with a picture and a model
 * offers Remove image as Remove both instead, on its page and in its editor,
 * which holds the same picture field. Beside the five checks, the page, each
 * of its parts, the card's rows and every button of the picture stay whole
 * inside their containers and the sheet (helpers/alignment.ts
 * containmentLines), and each button's words keep one line: at 320 x 568 at
 * 130% the widest button once pushed the page past the sheet's right edge
 * and cut the card above it, which no centering check reads, and the plain
 * buttons squeezed beside the picture with their words broken. The theme
 * turns as a choice made in another window does, so a size loads the room once.
 */
export function monsterPageTests(): void {
  async function scheme(page: Page, choice: "dark" | "light"): Promise<void> {
    await page.evaluate((value) => {
      localStorage.setItem("rvtt.theme", value);
      dispatchEvent(new StorageEvent("storage", { key: "rvtt.theme", newValue: value }));
    }, choice);
    await waitFor(`the ${choice} theme`, () => page.evaluate((value) => (document.documentElement.style.colorScheme === value ? true : null), choice), 5_000);
  }
  /** The disabled look check holds words to dark's textDisabled (helpers/alignment.ts), so in light it is left out: light's differs by design. */
  function dropLightDisabled(sweep: Sweep, from: number): void {
    sweep.lines.splice(from, sweep.lines.length - from, ...sweep.lines.slice(from).filter((line) => !line.includes(": disabled look,")));
  }
  /**
   * A picture button whose words broke onto a second line, which let the row squeeze beside the picture rather than
   * go under it. The fold's own line, Token image, holds its value's words unseen while it is open, under its name
   * where the two don't fit side by side.
   */
  async function wrappedLabels(root: Locator, where: string): Promise<string[]> {
    return (await buttonWordLines(root)).filter((b) => b.lines > 1 && !b.words.startsWith("Token image")).map((b) => `${where}: "${b.words}" on ${b.lines} lines`);
  }
  /**
   * Where the picture's buttons stand: beside the picture while the widest fits there, which a computer's side
   * panel always gives it, or under it. `field` holds the picture, then the buttons.
   */
  async function besideLines(field: Locator, where: string): Promise<string[]> {
    const beside = await field.evaluate((el) => {
      type Box = { getBoundingClientRect(): { left: number; right: number } };
      const [picture, row] = Array.from((el as unknown as { children: ArrayLike<Box> }).children);
      return picture !== undefined && row !== undefined && row.getBoundingClientRect().left >= picture.getBoundingClientRect().right;
    });
    return beside ? [] : [`${where}: the buttons stand under the picture where they fit beside it`];
  }
  /** The monster's page in Monsters, from the list, with its picture's buttons shown. */
  async function monsterPage(page: Page, name: string): Promise<Locator> {
    const monsters = await openDmPanel(page, "Monsters");
    // The panel may open on the page an earlier size left it on, its list a step back. A side panel's Back stands in its header, outside the tab's panel.
    const back = page.getByRole("button", { name: "Back to Monsters", exact: true });
    const search = monsters.getByRole("searchbox", { name: "Search monsters" });
    await search.or(back).first().waitFor();
    if (await visible(back)) await back.click();
    await search.fill(name.toLowerCase());
    await monsters.getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
    await openGroup(monsters, "Token image");
    await monsters.getByRole("button", { name: "Change image…", exact: true }).waitFor();
    return monsters;
  }

  test(`mi-a. a monster's page in Monsters, its place card and its picture's buttons with Use default icon or Remove image as Remove both and as a plain button, and a room monster's editor, whole inside the sheet, panel or window, at 1440 x 900, 390 x 844 and 320 x 568 at 100% and 130%, dark and light, within ${LIMIT_PX} px`, async () => {
    await freshDm();
    const put = async (kind: "token" | "model", data: Buffer) => {
      const res = await dmContext.request.put(`${server.origin}/api/rooms/${run.roomId}/assets?kind=${kind}`, { headers: { Origin: server.origin, "content-type": "image/png" }, data });
      assert.ok(res.ok(), `the ${kind} upload answered ${res.status()}`);
      return ((await res.json()) as { id: string }).id;
    };
    const blocks = Array.from({ length: 8 }, (_, f) => `<rect x="${(f % 4) * 512 + 174}" y="${Math.floor(f / 4) * 512 + 184}" width="164" height="256" fill="#8a8478"/>`).join("");
    const sheetId = await put("model", await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024">${blocks}</svg>`)).png().toBuffer());
    const faceId = await put("token", await sharp({ create: { width: 128, height: 128, channels: 3, background: { r: 140, g: 60, b: 60 } } }).png().toBuffer());
    const picture = { assetId: faceId, crop: { cx: 0.5, cy: 0.5, zoom: 1 } };
    const modelled = { ...picture, model: { assetId: sheetId, side: 1.4, anchorY: 0.85, boxes: Array.from({ length: 8 }, () => [30, 20, 70, 90]) } };
    const keeper = uuidv7();
    await ops.send({ t: "monster.create", monster: { ...FL7_BLOCK, id: keeper, name: "MI Keeper", defaultImage: modelled } });
    await waitFor("MI Keeper", () => dmSocket.state?.monsters[keeper]);
    const goblin = (image: typeof picture | typeof modelled) => async () => {
      await ops.send({ t: "monster.setSrdImage", srdId: "goblin-warrior", image });
      const stored = (): boolean | null => {
        const now = dmSocket.state?.srdImages["goblin-warrior"]?.image;
        return now && "assetId" in now && (now.model !== undefined) === "model" in image ? true : null;
      };
      await waitFor("the Goblin Warrior's picture", stored);
    };
    const states = [
      { name: "mi-model", monster: "Goblin Warrior", widest: "Use default icon", ready: goblin(modelled) },
      { name: "mi-picture", monster: "Goblin Warrior", widest: "Use default icon", ready: goblin(picture) },
      { name: "mi-room", monster: "MI Keeper", widest: "Remove image", ready: async () => {} },
    ];
    const lines: string[] = [];
    try {
      for (const at of FU30_BASE) {
        const sweep = new Sweep(`mi-${atName(at)}`);
        const page = await dmPageFor(at.size);
        page.setDefaultTimeout(15_000);
        await openAt(page, at.size, at.scale, { "rvtt.theme": "dark" });
        await waitFor("the DM's snapshot", () => dmSocket.state);
        await closeSheets(page);
        await escapeAll(page);
        for (const state of states) {
          await state.ready();
          const monsters = await monsterPage(page, state.monster);
          const change = monsters.getByRole("button", { name: "Change image…", exact: true });
          const section = foldPart(monsters, "Token image");
          const pageRoot = section.locator("xpath=..");
          const card = monsters.getByRole("button", { name: /^Place (\d+ )?on the map$/ }).locator("xpath=..");
          if (!(await shows(section.getByRole("button", { name: state.widest, exact: true })))) await sweep.missing(page, state.name, `the picture's row holds no ${state.widest}`);
          for (const choice of ["dark", "light"] as const) {
            await scheme(page, choice);
            const screen = `${state.name}${choice === "light" ? "-light" : ""}`;
            const before = sweep.lines.length;
            await card.scrollIntoViewIfNeeded();
            await sweep.measure(page, `${screen}-card`, card);
            if (choice === "dark") await shots.take(page, `alignment-${sweep.at}-${screen}-card`);
            await section.scrollIntoViewIfNeeded();
            await sweep.measure(page, `${screen}-image`, section);
            if (choice === "light") dropLightDisabled(sweep, before);
            const where = `${sweep.at} ${screen}`;
            await sweep.add(page, `${screen}-whole`, [
              ...(await containmentLines(pageRoot, `${where} page`)),
              ...(await containmentLines(pageRoot.locator("xpath=./*"), `${where} page part`)),
              ...(await containmentLines(card.locator("xpath=./*"), `${where} card row`)),
              ...(await containmentLines(section.getByRole("button"), `${where} image button`)),
              ...(await wrappedLabels(section, `${where} image button`)),
              ...(at.size.touch ? [] : await besideLines(change.locator("xpath=ancestor::div[3]"), `${where} image`)),
            ]);
            if (choice === "dark") await shots.take(page, `alignment-${sweep.at}-${screen}`);
          }
          await scheme(page, "dark");
        }
        // The room monster's editor holds the same picture field, its buttons under the paste box.
        const monsters = await monsterPage(page, "MI Keeper");
        await monsters.getByRole("button", { name: "Edit", exact: true }).click();
        const editor = page.getByRole("dialog", { name: "Edit MI Keeper" });
        await editor.waitFor();
        const change = editor.getByRole("button", { name: "Change image…", exact: true });
        const field = change.locator("xpath=ancestor::div[4]");
        for (const choice of ["dark", "light"] as const) {
          await scheme(page, choice);
          const screen = `mi-editor${choice === "light" ? "-light" : ""}`;
          const before = sweep.lines.length;
          await field.scrollIntoViewIfNeeded();
          await sweep.measure(page, screen, field);
          if (choice === "light") dropLightDisabled(sweep, before);
          await sweep.add(page, `${screen}-whole`, [
            ...(await containmentLines(field, `${sweep.at} ${screen} field`)),
            ...(await containmentLines(field.getByRole("button"), `${sweep.at} ${screen} image button`)),
            ...(await wrappedLabels(field, `${sweep.at} ${screen} image button`)),
            ...(at.size.touch ? [] : await besideLines(change.locator("xpath=ancestor::div[3]"), `${sweep.at} ${screen} image`)),
          ]);
          if (choice === "dark") await shots.take(page, `alignment-${sweep.at}-${screen}`);
        }
        await scheme(page, "dark");
        await editor.getByRole("button", { name: "Cancel", exact: true }).click();
        await editor.waitFor({ state: "detached" });
        await closeSheets(page);
        await escapeAll(page);
        console.log(`${sweep.at}: measured ${[...sweep.seen].join(", ")}`);
        lines.push(...sweep.lines);
      }
    } finally {
      await ops.send({ t: "monster.setSrdImage", srdId: "goblin-warrior", image: null }).catch(() => {});
      await ops.send({ t: "monster.delete", monsterId: keeper }).catch(() => {});
      if (dm && !dm.isClosed()) await dm.evaluate(() => localStorage.setItem("rvtt.theme", "dark")).catch(() => {});
    }
    assert.deepEqual(lines, [], "a monster's page out of line or past its sheet");
    withinSnapshotBudget("mi-a");
  });
}

/**
 * LP49-CONFIRM-1: the armed confirms behind a tool's ⋯, and MONSTER-IMG-320: a monster's page and its editor,
 * in a room of their own so alignment-settings and alignment-followups keep their time (E2E-SPLIT). Then Add
 * token's row and the placement marker, and the controls that put a
 * character in the party before a player plays it.
 */
alignmentFile("armed confirms behind a tool's more, a monster's page, and placing on the map", () => {
  roomTest();
  confirmMoreTests();
  monsterPageTests();
  placingAlignmentTests();
  partyAlignmentTests();
  noErrorsTest();
});
