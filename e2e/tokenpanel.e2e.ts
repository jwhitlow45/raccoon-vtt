import { pointerText } from "./helpers/pointerText.ts";
import { damageSummaryAlignment } from "./helpers/damageSummary.ts";
import assert from "node:assert/strict";
import { uuidv7 } from "#shared/ids.ts";
import { test } from "node:test";
import type { Locator, Page } from "playwright-core";
import { INTER_FAMILY } from "../client/lib/interFont.ts";
import { alignmentLines, measureAlignment } from "./helpers/alignment.ts";
import { barControl, expandBar, multiSelect, openSideTab, pagePoint, waitFor, wholeInReach } from "./harness.ts";
import { openGroup } from "./helpers/groups.ts";
import { assetRow, chooseStarterWork, starterCounts, starterWork } from "./starterPick.ts";
import { actor, applyInView, bar, combatSections, DESK, dm, dmCdp, dmConsole, dmContext, dmSocket, type El, failSrdData, familyOf, fieldBeforeModes, fitMap, focused, foldedSummary, footprintRect, groupIn, hpPairSideBySide, inside, labelUnderFade, LONG_IMMUNITIES, mapBadges, mapLocks, noSideScroll, ops, panelFile, panelOf, player, playerCdp, playerContext, playerSocket, rectOf, resize, ringsCompact, ringsFull, run, sectionIn, server, settle, setUp, SHEET, shots, speedUnitsWhole, steadyAboveSize, stepperRows, storedFolds, tapToken, tokenPanel, type View } from "./tokenpanelRoom.ts";

/**
 * The token panel, the stat summary and AC on tokens
 * (docs/design/design-v1-token-panel.md section 7) on the real server serving the
 * production build: the bar's summary and its two rows of buttons, "Stat
 * block" opening the block in the panel beside the bar, Escape after it,
 * the panel's order and folds and what this device remembers of them, the
 * compact image and HP rows, the AC shield on the map, no horizontal
 * overflow for the longest stats, the short bar on a phone held sideways,
 * and what a player's device shows and holds.
 *
 * The line checks run in tokenpanel-lines.e2e.ts,
 * tokenpanel-summaries.e2e.ts and tokenpanel-words.e2e.ts, so the CI
 * shards can run the four files side by side. The room and the helpers
 * are e2e/tokenpanelRoom.ts.
 *
 * It runs with `pnpm test:e2e` on E2E_PORT plus ten. The other environment
 * variables are the smoke run's (smoke.e2e.ts).
 *
 * The very short sideways sheet (docs/design/design-v1-layout-hierarchy.md 4.2)
 * is checked at 480 x 320 at 130%, where it always applies (steps 5 and
 * 7c). With the turn band it applies at larger sizes only where the strip
 * cannot stay in the top bar, which that design's own e2e reaches.
 */

/** The entry ids of the s2-tp fight, made as it starts. */
const s2 = { thorn: "", goblin: "", bree: "", dragon: "" };

panelFile(null, () => {
  test("1. the DM's bar on an SRD goblin: the summary, the HP entry after it, the saves, Stat block and Details, and the buttons in two rows; the shield on the map", async () => {
    await setUp(dm, dmCdp, DESK, null);
    await dm.getByRole("tab", { name: "Initiative" }).click();
    await tapToken(dm, run.goblin.at);
    const goblin = bar(dm, "Goblin 4");
    await goblin.waitFor();
    await goblin.getByRole("img", { name: "Armor Class 15" }).waitFor();
    const vitals = goblin.locator("[data-vitals]");
    const text = (await vitals.innerText()).replace(/\s+/g, " ");
    // HP in its words, speed and Passive Perception as the panel's quick numbers draw them, each named in full.
    for (const words of ["HP 10/10", "30 ft", "PP 9"]) assert.ok(text.includes(words), `the vitals lack "${words}": ${text}`);
    assert.equal(await vitals.getByRole("img", { name: "Speed 30 ft", exact: true }).count(), 1, "the vitals lack the speed");
    assert.equal(await vitals.getByRole("button", { name: "PP 9, Passive Perception", exact: true }).count(), 1, "the vitals lack Passive Perception");
    const saves = goblin.locator("[data-saves]");
    await saves.waitFor();
    assert.equal((await saves.innerText()).replace(/\s+/g, " ").trim(), "Saves STR −1 DEX +2 CON +0 INT +0 WIS −1 CHA −1");
    const entry = goblin.getByRole("textbox", { name: "HP change" });
    assert.equal(await fieldBeforeModes(goblin), false, "the full layout's modes come first in Tab order, as it draws them");
    const statBlock = goblin.getByRole("button", { name: "Stat block", exact: true });
    const details = goblin.getByRole("button", { name: "Details", exact: true });
    const tops = await Promise.all([vitals, entry, saves, statBlock].map(async (l) => (await rectOf(l)).top));
    for (let i = 1; i < tops.length; i++) assert.ok(tops[i]! > tops[i - 1]!, `the bar's parts out of order: ${tops.join(", ")}`);
    assert.ok(Math.abs((await rectOf(details)).top - tops[3]!) < 2, "Details sits beside Stat block");

    // The two rows: play first, then setup and Delete apart, starting a line of their own.
    // By name, since Hidden, Locked and Duplicate show their icon alone to a mouse (docs/design/design-v1-icons.md 4).
    const names = async (row: string) => goblin.locator(`[data-bar-row="${row}"] button`).evaluateAll((els) => els.map((el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").trim()));
    // Roll opens the Dice panel's options for the goblin (docs/design/design-v1-roll-options.md 4.5), and Attach its list of what it can ride, carry or drag (docs/design/design-v1-attach.md 4.1).
    // Place freely ends the play row on a square scene, and Snap to grid joins it only while a token stands between squares, which this one does not (docs/design/design-v1-snap-off.md 4).
    assert.deepEqual(await names("play"), ["Conditions", "Hidden", "Multi-select", "Roll", "Attach", "Place freely"]);
    assert.deepEqual(await names("less"), ["Locked", "Duplicate", "Delete"]);
    const multiSelect = await rectOf(goblin.getByRole("button", { name: "Multi-select", exact: true }));
    assert.ok(Math.abs(multiSelect.top - (await rectOf(goblin.getByRole("button", { name: "Conditions", exact: true }))).top) < 1, "Multi-select left Conditions' line");
    const roll = await rectOf(goblin.getByRole("button", { name: "Roll", exact: true }));
    assert.ok(roll.top >= multiSelect.bottom && Math.abs((await rectOf(goblin.getByRole("button", { name: "Place freely", exact: true }))).top - roll.top) < 1, "Place freely left Roll's line, so the play row took a third");
    const locked = await rectOf(goblin.getByRole("button", { name: "Locked", exact: true }));
    assert.ok(locked.top >= multiSelect.bottom, "Locked starts a line of its own");
    assert.ok(Math.abs(locked.left - (await rectOf(goblin.locator('[data-bar-row="less"]'))).left) < 1);
    await steadyAboveSize(goblin, "a docked window");
    assert.ok((await rectOf(goblin.getByRole("group", { name: "Size", exact: true }))).bottom <= locked.top + 1, "Size stands under the less-used buttons");
    await shots.take(dm, "tokenpanel-dm-goblin-bar");

    // Buttons whose style names no family draw in Inter as the page does, not in the browser's control font (client/globals.css): a toolbar tool and the Conditions grid.
    const conditions = goblin.getByRole("button", { name: "Conditions", exact: true });
    await conditions.click();
    const grid = goblin.getByRole("group", { name: "Conditions", exact: true });
    const tool = dm.locator('nav[aria-label="Tools"]').getByRole("button", { name: "Select", exact: true });
    for (const [what, control] of [["the Select tool", tool], ["a condition", grid.getByRole("button").first()]] as const) {
      const family = await familyOf(control);
      assert.ok(family.startsWith(`${INTER_FAMILY},`), `${what} draws in ${family}`);
    }
    await conditions.click();
    await grid.waitFor({ state: "detached" });

    // The shield on the goblin's token, in its bottom left corner, and none on the chest.
    const goblinBox = await footprintRect(dm, run.goblin.at);
    const badges = await mapBadges(dm);
    const onGoblin = badges.find((b) => inside(b.rect, goblinBox));
    assert.ok(onGoblin, `no shield on the goblin: ${JSON.stringify(badges)}`);
    assert.equal(onGoblin.text, "15");
    assert.ok(Math.abs(onGoblin.rect.left - goblinBox.left) < 2 && Math.abs(onGoblin.rect.bottom - goblinBox.bottom) < 2, "the shield sits in the bottom left corner");
    const chestBox = await footprintRect(dm, run.chest.at);
    assert.equal(badges.filter((b) => inside(b.rect, chestBox)).length, 0, "an object shows no shield");

    // Damage that kills the goblin takes its shield off the vitals line and the map.
    await entry.fill("10");
    await goblin.getByRole("button", { name: "Apply", exact: true }).click();
    await waitFor("the goblin dead", () => (dmSocket.state?.tokens[run.goblin.id]?.actor as { inline?: { life?: string } }).inline?.life === "dead");
    await goblin.getByRole("img", { name: "Armor Class 15" }).waitFor({ state: "detached" });
    await waitFor("no shield on the dead goblin", async () => (await mapBadges(dm)).every((b) => !inside(b.rect, goblinBox)));
    assert.ok((await vitals.innerText()).includes("Dead"));
    await shots.take(dm, "tokenpanel-dm-goblin-dead");
    await ops.send({ t: "actor.life", target: { tokenId: run.goblin.id }, life: "alive" });
    await ops.send({ t: "actor.hp", target: { tokenId: run.goblin.id }, change: { kind: "set", cur: 10 } });
    await goblin.getByRole("img", { name: "Armor Class 15" }).waitFor();
  });

  test("FL-4. damage, healing and multi-target slips align on desktop and phones", async () => {
    const monster = dmSocket.state!.monsters[run.bog.monsterId]!;
    await ops.send({ t: "monster.update", monsterId: run.bog.monsterId, patch: { resistances: "Fire", immunities: "Slashing", vulnerabilities: "" } });
    try {
      for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 568 }]) for (const scale of [1, 1.3]) {
        await setUp(dm, dmCdp, { ...size, scale }, null);
        await tapToken(dm, run.bog.at);
        const bog = bar(dm, "Bog Thing");
        await expandBar(bog);
        const input = bog.getByLabel("HP change", { exact: true });
        await input.fill("28 fire + 14 slashing + 10 piercing");
        await input.blur();
        const summary = bog.locator("[data-damage-summary]").filter({ hasText: "Immune: Slashing" });
        await summary.getByText("Resists: Fire", { exact: true }).waitFor();
        assert.deepEqual(await summary.locator("s").allTextContents(), ["28", "14"]);
        assert.deepEqual(await summary.locator("[data-damage-result]").allTextContents(), ["14", "0", "10", "24"]);
        for (const words of ["Fire damage", "Slashing damage", "Piercing damage"]) await summary.getByText(words, { exact: true }).waitFor();
        const at = `fl4-${size.width}x${size.height}-${Math.round(scale * 100)}`;
        assert.deepEqual(await damageSummaryAlignment(summary, at), []);
        assert.deepEqual(alignmentLines(await measureAlignment(summary), at), []);
        await shots.take(dm, `${at}-damage-summary`);
        await input.fill("+5");
        await input.blur();
        const healing = bog.locator('[data-hp-preview="heal"]');
        await healing.getByText("Heal 5", { exact: true }).waitFor();
        assert.deepEqual(alignmentLines(await measureAlignment(healing), at), []);
        await shots.take(dm, `${at}-healing-summary`);
        await input.fill("");
        await multiSelect(bog);
        await fitMap(dm);
        await tapToken(dm, run.goblin.at);
        const group = dm.locator('[role="dialog"][data-bar-mode]');
        await expandBar(group);
        const groupInput = group.getByLabel("HP change", { exact: true });
        await groupInput.fill("28 fire + 14 slashing + 10 piercing");
        await groupInput.blur();
        const several = group.locator("[data-damage-summary]").filter({ has: dm.locator("[data-damage-target]") });
        await several.getByText("Bog Thing:", { exact: true }).waitFor();
        assert.deepEqual(await damageSummaryAlignment(several, `${at}-before-expand`), []);
        // Multi-select's footer prevents expansion at the shortest enlarged size. The bar's toggle keeps the group while freeing that room.
        await (await barControl(group, "Multi-select")).click();
        await dm.getByRole("button", { name: "Done", exact: true }).waitFor({ state: "hidden" });
        await waitFor("the group to leave the scrolling strip", async () => (await group.getAttribute("data-bar-state")) !== "scrolls" ? true : null);
        await expandBar(group);
        const presentation = await several.evaluate((element) => {
          type Node = El & { parentElement: Node | null; closest(selector: string): Node | null; ownerDocument: { defaultView: { getComputedStyle(node: Node): Record<string, string> } } };
          const slip = element as unknown as Node;
          const form = slip.closest("form");
          if (!form) return ["no containing HP form"];
          const box = slip.getBoundingClientRect();
          const field = form.getBoundingClientRect();
          const errors: string[] = [];
          if (box.width < 1 || box.height < 1) errors.push("the slip has no drawn area");
          if (box.left < field.left - 1 || box.right > field.right + 1) errors.push("the slip extends past the HP entry's width");
          // The outer bar may scroll vertically. No wrapper inside the entry may hide or clip the slip itself.
          for (let node: Node | null = slip; node; node = node.parentElement) {
            const style = node.ownerDocument.defaultView.getComputedStyle(node);
            const bounds = node.getBoundingClientRect();
            if (style.display === "none" || style.visibility !== "visible" || style.opacity === "0") errors.push("the slip or its wrapper is hidden");
            if (style.clip !== "auto" || style.clipPath !== "none") errors.push("the slip or its wrapper has a clip");
            if (style.overflowX !== "visible" && (box.left < bounds.left - 1 || box.right > bounds.right + 1)) errors.push("the slip is clipped horizontally inside the entry");
            if (style.overflowY !== "visible" && (box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1)) errors.push("the slip is clipped vertically inside the entry");
            if (node === form) break;
          }
          return errors;
        });
        assert.deepEqual(presentation, [], `${at}: the multi-target slip fits the HP entry and has no clipped wrapper`);
        assert.deepEqual(await several.locator("[data-damage-result]").allTextContents(), ["28", "14", "10", "52"]);
        assert.equal(await several.locator("s").count(), 0);
        assert.equal(await several.locator("[data-damage-target]").count(), 1);
        assert.deepEqual(await damageSummaryAlignment(several, at), []);
        assert.deepEqual(alignmentLines(await measureAlignment(several), at), []);
        await several.scrollIntoViewIfNeeded();
        await shots.take(dm, `${at}-multi-target-summary`);
        await groupInput.fill("");
        await dm.getByRole("button", { name: "Deselect all", exact: true }).first().click();
        const done = dm.getByRole("button", { name: "Done", exact: true });
        if (await done.isVisible()) await done.click();
      }
    } finally {
      await ops.send({ t: "monster.update", monsterId: run.bog.monsterId, patch: { resistances: monster.resistances, immunities: monster.immunities, vulnerabilities: monster.vulnerabilities } });
    }
  });

  test("1z. at 130% on a desk, an icon's name shows beside it and inside the window: Duplicate in the action bar near the bottom, the window's resize handle, and Hide panels at the right edge (docs/design/design-v1-icons.md 3.2)", async () => {
    await setUp(dm, dmCdp, { ...DESK, scale: 1.3 }, null);
    await tapToken(dm, run.goblin.at);
    const goblin = bar(dm, "Goblin 4");
    await goblin.waitFor();
    const view = dm.viewportSize()!;
    const zoom = 1.3;
    // The resize handle takes the shared tooltip too, never a native title (LP8-UI-9).
    const handle = goblin.getByRole("button", { name: "Resize window", exact: true });
    assert.equal(await handle.getAttribute("title"), null, "the resize handle keeps a native title");
    for (const control of [goblin.getByRole("button", { name: "Duplicate", exact: true }), handle, dm.getByRole("button", { name: "Hide panels", exact: true })]) {
      await dm.mouse.move(1, 1);
      await control.hover();
      const tip = dm.locator('[role="tooltip"]:popover-open');
      await tip.waitFor();
      const at = await rectOf(control);
      const box = await rectOf(tip);
      const label = `${await control.getAttribute("aria-label")}: ${JSON.stringify({ at, box })}`;
      assert.ok(box.left >= -0.5 && box.top >= -0.5 && box.right <= view.width + 0.5 && box.bottom <= view.height + 0.5, `the tip leaves the window: ${label}`);
      const above = Math.abs(at.top - box.bottom - 6 * zoom) < 2;
      const below = Math.abs(box.top - at.bottom - 6 * zoom) < 2;
      assert.ok(above || below, `the tip is not beside its control: ${label}`);
      const centered = Math.abs(box.left + box.width / 2 - (at.left + at.width / 2)) < 2;
      const atRightEdge = Math.abs(box.right - (view.width - 8 * zoom)) < 2;
      assert.ok(centered || atRightEdge, `the tip is neither centered on its control nor kept inside the right edge: ${label}`);
      await shots.take(dm, `tokenpanel-tip-130-${(await control.getAttribute("aria-label"))!.toLowerCase().replace(/\s+/g, "-")}`);
    }
    await dm.mouse.move(1, 1);
    await dm.keyboard.press("Escape");
    await setUp(dm, dmCdp, DESK, null);
  });

  test("1b. a flip to the short layout while the HP field has focus keeps its focus and what was typed, and the page's order follows what shows once focus leaves", async () => {
    await setUp(dm, dmCdp, DESK, null);
    await tapToken(dm, run.goblin.at);
    const goblin = bar(dm, "Goblin 4");
    await goblin.waitFor();
    const field = goblin.getByRole("textbox", { name: "HP change" });
    await field.click();
    await field.fill("3");
    // A shorter window leaves the docked bar under 300 px: the short layout.
    await resize(dm, dmCdp, { width: DESK.width, height: 430 });
    const modes = goblin.getByRole("radiogroup", { name: "What the number does" });
    assert.ok((await rectOf(field)).top < (await rectOf(modes)).top, "the short layout does not draw the field first");
    assert.equal(await field.evaluate((el) => (el as unknown as { ownerDocument: { activeElement: unknown } }).ownerDocument.activeElement === el), true, "the flip dropped the field's focus");
    assert.equal(await field.inputValue(), "3");
    assert.equal(await fieldBeforeModes(goblin), false, "the page moved the focused field");
    // Focus leaves the entry: the page's order follows what shows.
    await goblin.focus();
    await waitFor("the field first in the page", async () => ((await fieldBeforeModes(goblin)) ? true : null), 3000);
    await resize(dm, dmCdp, { width: DESK.width, height: DESK.height });
    await waitFor("the modes first in the page again", async () => ((await fieldBeforeModes(goblin)) ? null : true), 3000);
    await field.fill("");
  });

  test("2. Stat block keeps the bar beside the Token tab at the block, with focus on its disclosure; Escape hides the bar, a second lets go", async () => {
    const before = await storedFolds(dm);
    const goblin = bar(dm, "Goblin 4");
    await goblin.getByRole("button", { name: "Stat block", exact: true }).click();
    await dm.getByRole("tab", { name: "Token", selected: true }).waitFor();
    const panel = tokenPanel(dm);
    await waitFor("focus on the stat block's disclosure", async () => {
      const f = await focused(dm);
      return f.name === "Stat block" && f.expanded === "true";
    });
    assert.ok(await goblin.isVisible(), "Stat block closed the bar");
    await panel.getByRole("heading", { name: "Goblin Warrior" }).waitFor();
    await dm.waitForTimeout(600);
    assert.ok(await panel.getByRole("heading", { name: "Goblin Warrior" }).isVisible());
    await shots.take(dm, "tokenpanel-dm-stat-block-beside-bar");

    // From the panel's top, the block's disclosure is within 280 px, with the quick numbers under the name and the HP band above it (docs/design/design-v1-token-panel-groups.md 3).
    await panel.evaluate((el) => ((el as unknown as El).scrollTop = 0));
    await settle(panel);
    await dm.waitForTimeout(100);
    const top = (await rectOf(panel)).top;
    const disclosure = await rectOf(panel.getByRole("button", { name: "Stat block", exact: true }));
    assert.ok(disclosure.top - top <= 280, `the stat block starts ${disclosure.top - top} px down the panel`);
    const numbers = panel.locator("[data-quick-numbers]");
    const band = await rectOf(panel.locator("[data-quick-band]"));
    assert.ok((await rectOf(numbers)).bottom <= band.top + 1 && band.bottom <= disclosure.top + 1, "the quick numbers sit under the name, then the HP band, above the block");
    await numbers.getByRole("button", { name: "PP 9, Passive Perception" }).waitFor();
    assert.equal(await storedFolds(dm), before, "the request wrote the folds");

    // Escape hides the bar and keeps the goblin in the panel, focus on the tab. A second lets go.
    await dm.keyboard.press("Escape");
    await goblin.waitFor({ state: "detached" });
    assert.ok(await panel.getByRole("heading", { name: "Goblin 4" }).isVisible(), "the panel let go of the goblin");
    assert.deepEqual(await focused(dm).then((f) => [f.name, f.role]), ["Token", "tab"]);
    await dm.keyboard.press("Escape");
    await panel.getByText(await pointerText(panel, "Tap a token to see it here.")).waitFor();
    assert.equal(await storedFolds(dm), before);
  });

  test("3. the panel's order and folds, what this device keeps of them, and the compact image and HP rows", async () => {
    await tapToken(dm, run.goblin.at);
    await bar(dm, "Goblin 4").getByRole("button", { name: "Details", exact: true }).click();
    const panel = tokenPanel(dm);
    await panel.getByRole("heading", { name: "Goblin 4" }).waitFor();
    // A folded group's heading holds its summary after its name, so each is read by its first line. A group's sections are h4s under its h3.
    const headings = (await panel.locator("h3, h4").allInnerTexts()).map((h) => h.trim().toLowerCase().split("\n")[0]!.trim());
    const order = ["goblin 4", "stat block", "combat", "hit points", "conditions", "range rings", "rest", "notes", "position", "image", "stats", "token settings", "owners", "remove"];
    const at = order.map((h) => headings.indexOf(h));
    assert.ok(at.every((i) => i >= 0), `missing headings: ${JSON.stringify({ headings })}`);
    for (let i = 1; i < at.length; i++) assert.ok(at[i]! > at[i - 1]!, `out of order: ${headings.join(" | ")}`);
    assert.equal(headings.includes("companion"), false);
    assert.equal(await panel.getByRole("heading", { name: "Combat", level: 3 }).count(), 1, "a group is an h3");
    for (const name of ["Hit Points", "Conditions", "Range rings", "Rest"]) assert.equal(await panel.getByRole("heading", { name, level: 4, exact: true }).count(), 1, `${name} is an h4 inside Combat`);
    assert.equal(await panel.getByRole("region").count(), 0, "no group is a landmark");
    for (const name of ["Notes", "Position", "Image", "Stats", "Token settings", "Owners"]) assert.equal(await panel.getByRole("button", { name, exact: true }).getAttribute("aria-expanded"), "false", `${name} starts open`);
    assert.equal(await panel.getByRole("button", { name: "Combat", exact: true }).getAttribute("aria-expanded"), "true", "Combat starts folded");
    // A folded group says what it holds on its row, and only while folded.
    const rowText = async (name: string) => ((await panel.getByRole("button", { name, exact: true }).innerText()) ?? "").replace(/\s+/g, " ").trim();
    assert.equal(await rowText("Notes"), "Notes None yet");
    assert.equal(await rowText("Position"), "Position On the ground");
    assert.equal(await rowText("Combat"), "Combat", "an open group's row has a summary");
    await panel.getByRole("button", { name: "Combat", exact: true }).click();
    await panel.getByRole("heading", { name: "Hit Points" }).waitFor({ state: "detached" });
    assert.match(await rowText("Combat"), /^Combat HP 10\/10/);
    await shots.take(dm, "tokenpanel-dm-combat-folded");
    await panel.getByRole("button", { name: "Combat", exact: true }).click();
    await panel.getByRole("heading", { name: "Hit Points" }).waitFor();
    await openGroup(panel, "Image");

    // The image row: the preview, then "Change image" and "Add another image" on one line beside it.
    const change = await rectOf(panel.getByRole("button", { name: "Change image", exact: true }));
    const another = panel.getByRole("button", { name: "Add another image", exact: true });
    const anotherBox = await rectOf(another);
    assert.ok(Math.abs(change.top - anotherBox.top) <= 2, "Change image and Add another image share a line");
    const panelLeft = (await rectOf(panel)).left;
    assert.ok(change.left - panelLeft >= 48 + 16, "the pair sits beside the preview");
    await hpPairSideBySide(panel, "the side panel", "beside");
    await ringsCompact(panel, "the side panel");
    await ringsFull(panel, "the side panel");
    await panel.getByRole("group", { name: "Maximum and Temporary HP", exact: true }).scrollIntoViewIfNeeded();
    await shots.take(dm, "tokenpanel-dm-hp-pair");
    await panel.getByRole("group", { name: "Range rings in feet", exact: true }).scrollIntoViewIfNeeded();
    await shots.take(dm, "tokenpanel-dm-range-rings");
    const purpose = await pointerText(dm, "Another image this token can wear, for Wild Shape or a disguise. A tap on it here or in the token's bar puts it on.");
    const describedBy = await another.getAttribute("aria-describedby");
    assert.ok(describedBy);
    assert.equal((await dm.locator(`[id="${describedBy}"]`).textContent())?.trim(), purpose);
    assert.equal(await another.getAttribute("title"), purpose);
    await another.click();
    const picker = dm.getByRole("dialog", { name: "Choose an image" });
    await picker.getByText(purpose).waitFor();
    await shots.take(dm, "tokenpanel-dm-other-image-picker");
    await picker.getByRole("button", { name: /^Close/ }).first().click();
    await picker.waitFor({ state: "detached" });
    await shots.take(dm, "tokenpanel-dm-panel-top");

    // Token settings opened stays open through a reload, and storage holds it.
    await panel.getByRole("button", { name: "Token settings", exact: true }).click();
    await panel.getByRole("textbox", { name: "Height", exact: true }).waitFor();
    assert.equal(JSON.parse((await storedFolds(dm)) ?? "{}").settings, true);
    await dm.goto(`${server.origin}/r/${run.roomId.slice(0, 4)}-${run.roomId.slice(4)}`);
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    await tapToken(dm, run.goblin.at);
    await bar(dm, "Goblin 4").getByRole("button", { name: "Details", exact: true }).click();
    await tokenPanel(dm).getByRole("heading", { name: "Goblin 4" }).waitFor();
    assert.equal(await tokenPanel(dm).getByRole("button", { name: "Token settings", exact: true }).getAttribute("aria-expanded"), "true");

    // A fold activated while a changed field still holds focus, as an assistive technology's click is, with no press to move focus first: the field's draft is kept, and focus lands on the disclosure.
    const settings = tokenPanel(dm).getByRole("button", { name: "Token settings", exact: true });
    const height = tokenPanel(dm).getByRole("textbox", { name: "Height", exact: true });
    await height.click();
    await height.fill("25");
    await settings.dispatchEvent("click");
    await height.waitFor({ state: "detached" });
    await waitFor("the height typed before the fold", () => dmSocket.state?.tokens[run.goblin.id]?.height === 25);
    assert.deepEqual(await focused(dm).then((f) => [f.name, f.expanded]), ["Token settings", "false"]);
    assert.equal(JSON.parse((await storedFolds(dm)) ?? "{}").settings, false);

    // A character with no stat block: the summary line under the image with the sheet link, and a Stat block fold that holds the buttons to add one.
    await tapToken(dm, run.thorn.at);
    await bar(dm, "Thorn").getByRole("button", { name: "Details", exact: true }).click();
    const thorn = tokenPanel(dm);
    await thorn.getByRole("heading", { name: "Thorn" }).first().waitFor();
    assert.equal(await thorn.getByRole("button", { name: "Stat block", exact: true }).count(), 1);
    const summary = thorn.locator("[data-quick-numbers]").first();
    await summary.getByRole("img", { name: "Armor Class 16" }).waitFor();
    assert.equal(await summary.getByRole("link", { name: "Open the sheet" }).getAttribute("href"), SHEET);
    assert.ok((await rectOf(summary)).top < (await rectOf(thorn.getByRole("heading", { name: "Hit Points" }))).top, "the summary line sits above Hit Points");
    await shots.take(dm, "tokenpanel-dm-thorn-summary-line");
    await dm.keyboard.press("Escape");
  });

  test("3b. the DM's Make a companion in Token settings starts with no character and the turn listed under it, waits for a character, and Cancel starts it again", async () => {
    await tapToken(dm, run.villager.at);
    await bar(dm, "Villager").getByRole("button", { name: "Details", exact: true }).click();
    const panel = tokenPanel(dm);
    await panel.getByRole("heading", { name: "Villager" }).first().waitFor();
    await panel.getByRole("button", { name: "Token settings", exact: true }).click();
    const chosen = (name: string) => panel.getByRole("combobox", { name, exact: true }).locator("option:checked").textContent();
    await panel.getByRole("button", { name: "Make a companion", exact: true }).click();
    assert.equal(await chosen("Belongs to"), "Choose a character");
    assert.match((await chosen("Turn")) ?? "", /listed under/);
    const confirm = panel.getByRole("button", { name: "Make a companion", exact: true });
    assert.equal(await confirm.isDisabled(), true, "the confirm waits for a character");
    await panel.getByRole("combobox", { name: "Belongs to", exact: true }).selectOption({ label: "Thorn" });
    assert.equal(await chosen("Turn"), "On Thorn's turn, listed under Thorn");
    assert.equal(await confirm.isDisabled(), false);
    await shots.take(dm, "tokenpanel-dm-make-a-companion");
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    await panel.getByRole("button", { name: "Make a companion", exact: true }).click();
    assert.equal(await chosen("Belongs to"), "Choose a character", "Cancel starts the form again");
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    assert.equal(dmSocket.state!.tokens[run.villager.id]!.companion, undefined, "nothing was sent");
    await panel.getByRole("button", { name: "Token settings", exact: true }).click();
    await dm.keyboard.press("Escape");
    await dm.keyboard.press("Escape");
  });

  test("3c. a character's page left by Back while a changed field holds focus keeps what was typed", async () => {
    await openSideTab(dm, "Characters");
    const list = dm.getByRole("tabpanel", { name: "Characters" });
    const row = list.locator(`[data-opener="character:${run.thorn.characterId}"]`);
    await row.click();
    // The level is setup, in the page's Stats group (docs/design/design-v1-look-pass.md 3.1).
    const stats = list.getByRole("button", { name: "Stats", exact: true });
    if ((await stats.getAttribute("aria-expanded")) !== "true") await stats.click();
    const level = list.getByRole("textbox", { name: "Character level", exact: true });
    await level.click();
    await level.fill("5");
    await dm.getByRole("button", { name: "Back to Characters" }).dispatchEvent("click");
    await level.waitFor({ state: "detached" });
    await waitFor("the level typed before the page closed", () => dmSocket.state?.characters[run.thorn.characterId]?.level === 5);
    const after = await focused(dm);
    assert.ok(after.name.includes("Thorn"), `focus goes back to the character's row, not ${JSON.stringify(after)}`);
    await dm.getByRole("tab", { name: "Initiative" }).click();
  });

  test("4. a long Immunities line clamps in the bar and shows whole in the block; an unlinked NPC offers Attach; the lock stands above the shield; AC 9 and 100 fit their shields", async () => {
    await setUp(dm, dmCdp, DESK, null);
    await dm.getByRole("tab", { name: "Initiative" }).click();
    await tapToken(dm, run.bog.at);
    const bog = bar(dm, "Bog Thing");
    const line = bog.locator('[data-defense="Immunities"]');
    await line.waitFor();
    const clamp = await line.evaluate((el) => ({ client: (el as unknown as El).clientHeight, scroll: (el as unknown as El).scrollHeight }));
    // "Vulnerabilities Fire" is one line, the measure of a line.
    const oneLine = (await rectOf(bog.locator('[data-defense="Vulnerabilities"]'))).height;
    assert.ok(clamp.scroll > clamp.client, "the long line is not cut");
    assert.ok(clamp.client <= oneLine * 3 + 2 && clamp.client >= oneLine * 3 - 2, `not three lines: ${JSON.stringify({ ...clamp, oneLine })}`);
    const vulnerabilities = await rectOf(bog.locator('[data-defense="Vulnerabilities"]'));
    assert.ok(vulnerabilities.top < (await rectOf(line)).top, "Vulnerabilities come first");
    await shots.take(dm, "tokenpanel-dm-long-immunities");
    await bog.getByRole("button", { name: "Stat block", exact: true }).click();
    const panel = tokenPanel(dm);
    await panel.getByText(LONG_IMMUNITIES.slice(-40)).waitFor();
    await dm.keyboard.press("Escape");
    await dm.keyboard.press("Escape");

    await tapToken(dm, run.villager.at);
    const villager = bar(dm, "Villager");
    await villager.waitFor();
    assert.equal(await villager.getByRole("button", { name: "Stat block", exact: true }).count(), 0);
    await villager.getByRole("button", { name: "Details", exact: true }).click();
    await tokenPanel(dm).getByRole("button", { name: "Attach a stat block", exact: true }).waitFor();
    assert.equal(await tokenPanel(dm).getByRole("button", { name: "Stat block", exact: true }).count(), 0, "a block with no link has no fold");
    await dm.keyboard.press("Escape");

    // A room monster deleted since: no saves and no Stat block in the bar, the note and Detach with the summary in the panel.
    await tapToken(dm, run.mire.at);
    const mire = bar(dm, "Mire Thing");
    await mire.getByRole("img", { name: "Armor Class 13" }).waitFor();
    assert.equal(await mire.getByRole("button", { name: "Stat block", exact: true }).count(), 0);
    assert.equal(await mire.locator("[data-saves]").count(), 0);
    await mire.getByRole("button", { name: "Details", exact: true }).click();
    const mirePanel = tokenPanel(dm).locator("[data-stat-block]");
    await mirePanel.getByText("This token's stat block was deleted from this room.").waitFor();
    await mirePanel.getByRole("button", { name: "Detach", exact: true }).waitFor();
    await tokenPanel(dm).locator("[data-quick-numbers]").getByRole("img", { name: "Armor Class 13" }).waitFor();
    await dm.keyboard.press("Escape");

    // An HP-less token: no vitals, no HP entry, no shield.
    await tapToken(dm, run.weapon.at);
    const weapon = bar(dm, "Spiritual Weapon");
    await weapon.waitFor();
    assert.equal(await weapon.locator("[data-vitals]").count(), 0);
    assert.equal(await weapon.getByRole("textbox", { name: "HP change" }).count(), 0);
    await weapon.getByRole("button", { name: "Details", exact: true }).waitFor();
    await shots.take(dm, "tokenpanel-dm-hp-less-bar");
    await dm.keyboard.press("Escape");

    // The locked ogre: its lock stands above its shield on the left edge.
    const ogreBox = await footprintRect(dm, run.ogre.at, 2);
    const shield = (await mapBadges(dm)).find((b) => inside(b.rect, ogreBox));
    const lock = (await mapLocks(dm)).find((r) => inside(r, ogreBox));
    assert.ok(shield && lock, `the ogre's shield and lock: ${JSON.stringify({ shield, lock })}`);
    assert.ok(lock.bottom <= shield.rect.top + 1, "the lock stands above the shield");
    assert.ok(Math.abs(lock.left - ogreBox.left) < 2, "on the left edge");

    // AC 9 and 100: every digit inside the shield, on the map, in the bar and in the panel.
    for (const [at, name, ac] of [
      [run.soft.at, "Soft", "9"],
      [run.swift.at, "Swift", "100"],
    ] as const) {
      const box = await footprintRect(dm, at);
      const badge = (await mapBadges(dm)).find((b) => inside(b.rect, box));
      assert.ok(badge && badge.text === ac, `${name}'s shield on the map`);
      assert.ok(badge.textWidth <= badge.rect.width, `${name}'s number runs out of its shield on the map`);
      await tapToken(dm, at);
      const b = bar(dm, name);
      const img = b.getByRole("img", { name: `Armor Class ${ac}` });
      await img.waitFor();
      const fits = (l: Locator) => l.evaluate((el) => (el as unknown as El).scrollWidth <= (el as unknown as El).clientWidth + 1 && (el.querySelector("span[aria-hidden]") as unknown as El).getBoundingClientRect().width <= (el as unknown as El).getBoundingClientRect().width);
      assert.ok(await fits(img), `${name}'s number runs out of its shield in the bar`);
      await (await barControl(b, "Details")).click();
      const inPanel = tokenPanel(dm).getByRole("img", { name: `Armor Class ${ac}` });
      await inPanel.waitFor();
      assert.ok(await fits(inPanel), `${name}'s number runs out of its shield in the panel`);
      await dm.keyboard.press("Escape");
    }
    await shots.take(dm, "tokenpanel-dm-shields");
  });

  test("5. the dragon's and the five-speed token's bars and panels run out of nothing, and their speeds break only between modes", async () => {
    const sizes: (View & { label: string })[] = [
      { ...DESK, label: "1280 x 800" },
      { width: 390, height: 844, scale: 1, label: "390 x 844" },
      { width: 480, height: 320, scale: 1.3, insets: { side: 47, bottom: 21 }, label: "480 x 320 at 130%" },
    ];
    for (const size of sizes) {
      await setUp(dm, dmCdp, size, null);
      for (const [t, name, span] of [
        [run.dragon, "Adult White Dragon", 3],
        [run.swift, "Swift", 1],
      ] as const) {
        await tapToken(dm, t.at, span);
        const b = bar(dm, name);
        await b.waitFor();
        // An upright phone's strip shows the speeds once expanded (docs/design/design-v1-bar-compact.md 5).
        await expandBar(b);
        await noSideScroll(b, `${size.label}, ${name}'s bar`);
        // A short bar keeps speed in More stats.
        const more = b.getByRole("button", { name: "More stats", exact: true });
        if ((await more.count()) > 0) await more.click();
        await speedUnitsWhole(b, `${size.label}, ${name}'s bar`);
        await noSideScroll(b, `${size.label}, ${name}'s bar opened`);
        if (name === "Adult White Dragon") {
          // FL-13 (D-261030-539): the saves line marks nothing, and keeps "Saves" and its six saves where they were.
          await b.locator("[data-saves]").waitFor();
          assert.equal(await b.locator("[data-proficiency-mark], [data-proficiency-label]").count(), 0, "no mark in the dragon bar");
          if (size.width === 390) {
            const boxes = await Promise.all((await b.locator("[data-saves] [data-saves-part] > span").all()).map(rectOf));
            assert.equal(boxes.length, 7);
            assert.ok(Math.max(...boxes.map((box) => box.top)) - Math.min(...boxes.map((box) => box.top)) <= 1, "the dragon's heading and saves stay on one line at 390 x 844");
          }
        }
        await shots.take(dm, `tokenpanel-${size.width}x${size.height}-${name.split(" ")[0]!.toLowerCase()}-bar`);
        await (await barControl(b, "Details")).click();
        const panel = tokenPanel(dm);
        await panel.getByRole("heading", { name }).first().waitFor();
        // At 480 x 320 at 130% the panel takes the very short mode, over the whole screen with 243 px inside (docs/design/design-v1-layout-hierarchy.md 4.2).
        if (size.width === 480) assert.equal(await dm.locator('dialog[data-rvtt-sheet][aria-modal="true"]').count(), 1, `${size.label}: the panel opens over the whole screen`);
        await noSideScroll(panel, `${size.label}, ${name}'s panel`);
        await speedUnitsWhole(panel, `${size.label}, ${name}'s panel`);
        await shots.take(dm, `tokenpanel-${size.width}x${size.height}-${name.split(" ")[0]!.toLowerCase()}-panel`);
        if (name === "Adult White Dragon" && size.width === DESK.width) {
          // FL-15 (D-261030-588): the block outlines its Dex and Wis boxes, in the text's color, and no line lists proficiencies.
          const fold = panel.getByRole("button", { name: "Stat block", exact: true });
          const folded = (await fold.getAttribute("aria-expanded")) === "false";
          if (folded) await fold.click();
          const outlined = panel.locator("[data-ability-grid] > [data-save-proficient]");
          await outlined.first().waitFor();
          assert.deepEqual(await outlined.locator("dt, [data-ability-abbr]").allTextContents(), ["DEX", "WIS"]);
          const looks = await outlined.first().evaluate((el) => {
            const css = (el as unknown as { ownerDocument: { defaultView: { getComputedStyle(n: unknown): { boxShadow: string; color: string } } } }).ownerDocument.defaultView.getComputedStyle(el);
            return { shadow: css.boxShadow, color: css.color };
          });
          assert.equal(looks.shadow, `${looks.color} 0px 0px 0px 1px inset`);
          assert.equal(await panel.locator("p").filter({ hasText: /^(Proficiencies|Expertise)\b/ }).count(), 0, "no line lists proficiencies");
          if (folded) await fold.click();
        }
        // Let go, and on a phone close the sheet first.
        for (let i = 0; i < 3 && (await panel.count()) > 0 && (await panel.getByText(await pointerText(panel, "Tap a token to see it here.")).count()) === 0; i++) await dm.keyboard.press("Escape");
        await dm.keyboard.press("Escape");
        await dm.waitForTimeout(200);
      }
    }
  });

  test("5b. an 80-character name: two lines in the bar's header, whole and wrapping in the panel, at a desk and on a phone", async () => {
    for (const size of [DESK, { width: 390, height: 844, scale: 1 }]) {
      await setUp(dm, dmCdp, size, null);
      await tapToken(dm, run.herald.at);
      const herald = bar(dm, run.herald.name);
      await herald.waitFor();
      await noSideScroll(herald, `${size.width}: the herald's bar`);
      const title = herald.locator("strong").filter({ hasText: run.herald.name.slice(0, 20) }).first();
      const clamp = await title.evaluate((el) => {
        const e = el as unknown as El & { ownerDocument: { defaultView: { getComputedStyle(e: unknown): { lineHeight: string; fontSize: string } } } };
        const cs = e.ownerDocument.defaultView.getComputedStyle(e);
        return { client: e.clientHeight, scroll: e.scrollHeight, line: Number.parseFloat(cs.lineHeight) || Number.parseFloat(cs.fontSize) * 1.25 };
      });
      assert.ok(clamp.client <= clamp.line * 2 + 2, `the bar's header shows more than two lines: ${JSON.stringify(clamp)}`);
      await (await barControl(herald, "Details")).click();
      const heading = tokenPanel(dm).getByRole("heading", { name: run.herald.name });
      await heading.waitFor();
      assert.equal((await heading.innerText()).trim(), run.herald.name, "the panel shows the whole name");
      await noSideScroll(tokenPanel(dm), `${size.width}: the herald's panel`);
      await shots.take(dm, `tokenpanel-${size.width}-long-name`);
    }
  });

  test("6. a phone held upright: one line of vitals; the block folds, opens and is remembered; Stat block hides the bar and opens the sheet at it; the override lasts across 900 px", async () => {
    await setUp(dm, dmCdp, { width: 390, height: 844, scale: 1 }, null);
    await tapToken(dm, run.goblin.at);
    const goblin = bar(dm, "Goblin 4");
    await goblin.waitFor();
    // The bar rests as the strip at the map's foot, and Expand shows all of it (docs/design/design-v1-bar-compact.md 3 and 5).
    assert.equal(await goblin.getAttribute("data-bar-state"), "rest", "390 x 844: the bar does not rest");
    await expandBar(goblin);
    const vitals = await rectOf(goblin.locator("[data-vitals]"));
    assert.ok(vitals.height < 30, `the vitals take more than one line spanning: ${vitals.height} px`);
    const saves = await rectOf(goblin.locator("[data-saves]"));
    assert.ok(saves.height < 30, `the saves take more than one line spanning: ${saves.height} px`);
    // At 100% the expanded bar's full layout shows Apply wherever its token stands (barButtons.ts barCapacity).
    await applyInView(goblin, "390 x 844, Goblin 4 mid-screen");
    // A token at the scene's foot gets the same layout: the field under the mode buttons, no More stats.
    for (const [t, name] of [
      [run.herald, run.herald.name],
      [run.thorn, "Thorn"],
    ] as const) {
      // A spanning bar covers the map under it: put it away, and the map its clearing move panned back, before the next tap.
      await dm.keyboard.press("Escape");
      await fitMap(dm);
      await tapToken(dm, t.at);
      const other = bar(dm, name);
      await other.waitFor();
      await expandBar(other);
      assert.equal(await other.getByRole("button", { name: "More stats", exact: true }).count(), 0, `${name}: the layout changed with the token's place`);
      await applyInView(other, `390 x 844, ${name}`);
      const modes = await rectOf(other.getByRole("radiogroup", { name: "What the number does" }));
      assert.ok(modes.bottom <= (await rectOf(other.getByRole("textbox", { name: "HP change" }))).top + 1, `${name}: the mode buttons moved under the field`);
    }
    await dm.keyboard.press("Escape");
    await fitMap(dm);
    await tapToken(dm, run.goblin.at);
    await goblin.waitFor();
    await (await barControl(goblin, "Details")).click();
    const panel = tokenPanel(dm);
    const fold = panel.getByRole("button", { name: "Stat block", exact: true });
    await fold.waitFor();
    // 356 px inside: the preview and both first buttons on one line, and Max and Temp HP on one row.
    await openGroup(panel, "Image");
    const change = await rectOf(panel.getByRole("button", { name: "Change image", exact: true }));
    const another = await rectOf(panel.getByRole("button", { name: "Add another image", exact: true }));
    assert.ok(Math.abs(change.top - another.top) <= 2 && change.left - (await rectOf(panel)).left >= 48, "the image row takes one line on a phone held upright");
    await hpPairSideBySide(panel, "356 px", "beside");
    await ringsCompact(panel, "356 px");
    await panel.getByRole("group", { name: "Range rings in feet", exact: true }).scrollIntoViewIfNeeded();
    await shots.take(dm, "tokenpanel-390-range-rings");
    assert.equal(await fold.getAttribute("aria-expanded"), "false", "the block starts folded on a phone");
    await fold.click();
    await panel.getByRole("heading", { name: "Goblin Warrior" }).waitFor();
    await dm.getByRole("region", { name: "Token", exact: true }).getByRole("button", { name: "Close Token" }).click();
    await panel.waitFor({ state: "detached" });
    await dm.keyboard.press("Escape");
    await tapToken(dm, run.dragon.at, 3);
    await (await barControl(bar(dm, "Adult White Dragon"), "Details")).click();
    assert.equal(await tokenPanel(dm).getByRole("button", { name: "Stat block", exact: true }).getAttribute("aria-expanded"), "true", "the fold is remembered for the next monster");
    await tokenPanel(dm).getByRole("button", { name: "Stat block", exact: true }).click();
    await dm.getByRole("region", { name: "Token", exact: true }).getByRole("button", { name: "Close Token" }).click();
    await dm.keyboard.press("Escape");

    // From the bar, Stat block hides it, opens the Token sheet at the block and focuses its disclosure.
    await tapToken(dm, run.goblin.at);
    await (await barControl(goblin, "Stat block")).click();
    await goblin.waitFor({ state: "hidden" });
    await waitFor("focus on the stat block's disclosure", async () => {
      const f = await focused(dm);
      return f.name === "Stat block" && f.expanded === "true";
    });
    // The sheet scrolls the block to its top.
    await waitFor("the block at the sheet's top", async () => {
      const body = await rectOf(tokenPanel(dm));
      const block = await rectOf(tokenPanel(dm).locator("[data-stat-block]"));
      return block.top - body.top < 120;
    }, 3_000);
    await shots.take(dm, "tokenpanel-390x844-stat-block-sheet");
    await resize(dm, dmCdp, { width: 844, height: 390 });
    assert.equal(await tokenPanel(dm).getByRole("button", { name: "Stat block", exact: true }).getAttribute("aria-expanded"), "true", "a rotation folded the block");

    // A fresh room with nothing stored: at 899 the block is folded, the request opens it, and 900 keeps it open.
    for (const [from, to, stored] of [
      [899, 900, null],
      [900, 899, JSON.stringify({ statBlock: false })],
    ] as const) {
      await setUp(dm, dmCdp, { width: from, height: 844, scale: 1 }, stored);
      if (from >= 900) await dm.getByRole("tab", { name: "Initiative" }).click();
      await tapToken(dm, run.goblin.at);
      await bar(dm, "Goblin 4").getByRole("button", { name: "Stat block", exact: true }).click();
      await tokenPanel(dm).getByRole("heading", { name: "Goblin Warrior" }).waitFor();
      await resize(dm, dmCdp, { width: to, height: 844 });
      const disclosure = tokenPanel(dm).getByRole("button", { name: "Stat block", exact: true });
      await disclosure.waitFor();
      assert.equal(await disclosure.getAttribute("aria-expanded"), "true", `${from} then ${to}: the block folded`);
      await shots.take(dm, `tokenpanel-${from}-to-${to}-stat-block`);
      // Another monster's block shows folded, as the device keeps it.
      await tapToken(dm, run.dragon.at, 3);
      const dragonBar = bar(dm, "Adult White Dragon");
      if (await dragonBar.isVisible()) await dragonBar.getByRole("button", { name: "Details", exact: true }).click();
      await tokenPanel(dm).getByRole("heading", { name: "Adult White Dragon" }).first().waitFor();
      assert.equal(await tokenPanel(dm).getByRole("button", { name: "Stat block", exact: true }).getAttribute("aria-expanded"), "false", `${from} then ${to}: another monster's block`);
      assert.equal(await storedFolds(dm), stored, "the request wrote the folds");
    }
  });

  test("7. a phone held sideways and a large one in the wide layout: a short bar with Apply in view, More stats, Stat block beside the sheet, and the image row wrapping with Max and Temp HP side by side", async () => {
    const sizes: (View & { label: string })[] = [
      { width: 844, height: 390, scale: 1, insets: { side: 47, bottom: 21 }, label: "844 x 390" },
      { width: 844, height: 390, scale: 1.3, insets: { side: 47, bottom: 21 }, label: "844 x 390 at 130%" },
      { width: 932, height: 430, scale: 1, insets: { side: 59, bottom: 21 }, label: "932 x 430" },
    ];
    for (const size of sizes) {
      await setUp(dm, dmCdp, size, null);
      // A short wide layout starts with its side panel hidden (docs/design/design-v1-layout-hierarchy.md 4.1), and Stat block shows it below.
      if (size.width >= 900) assert.equal(await dm.getByRole("tab", { name: "Token" }).count(), 0, `${size.label}: the side panel starts shown`);
      await tapToken(dm, run.goblin.at);
      const goblin = bar(dm, "Goblin 4");
      await goblin.waitFor();
      const frame = await rectOf(goblin);
      const apply = await rectOf(goblin.getByRole("button", { name: "Apply", exact: true }));
      assert.ok(apply.bottom <= frame.bottom + 1 && apply.top >= frame.top, `${size.label}: Apply is out of the bar's box`);
      assert.equal(await goblin.locator("[data-bar-scroll]").evaluate((el) => (el as unknown as El).scrollTop), 0);
      const more = goblin.getByRole("button", { name: "More stats", exact: true });
      assert.equal(await more.getAttribute("aria-expanded"), "false", `${size.label}: More stats starts open`);
      assert.ok((await rectOf(more)).top > apply.bottom, "More stats sits under the HP entry");
      assert.equal(await goblin.locator("[data-saves]").count(), 0);
      assert.equal(await fieldBeforeModes(goblin), true, `${size.label}: the short layout's field and Apply come after its modes in Tab order`);
      await steadyAboveSize(goblin, `${size.label}, short`);
      await shots.take(dm, `tokenpanel-${size.label.replace(/ /g, "")}-short-bar`);
      await more.click();
      const opened = (await goblin.innerText()).replace(/\s+/g, " ");
      assert.ok(opened.includes("Saves STR −1"), `${size.label}: More stats lacks the saves`);
      assert.equal(await goblin.getByRole("img", { name: "Speed 30 ft", exact: true }).count(), 1, `${size.label}: More stats lacks the speed`);
      assert.equal(await goblin.getByRole("button", { name: "PP 9, Passive Perception", exact: true }).count(), 1, `${size.label}: More stats lacks Passive Perception`);
      await noSideScroll(goblin, `${size.label}, the short bar`);

      // Stat block keeps the bar open beside the sheet or side panel, which opens at the block.
      await goblin.getByRole("button", { name: "Stat block", exact: true }).click();
      const panel = tokenPanel(dm);
      await panel.getByRole("heading", { name: "Goblin Warrior" }).waitFor();
      assert.ok(await goblin.isVisible(), `${size.label}: Stat block hid the bar`);
      await shots.take(dm, `tokenpanel-${size.label.replace(/ /g, "")}-stat-block-beside`);

      // The image row under the preview, the pair sharing a line exactly where the column holds both.
      await openGroup(panel, "Image");
      await panel.evaluate((el) => ((el as unknown as El).scrollTop = 0));
      await settle(panel);
      const pair = panel.locator("[data-image-pair]");
      const column = await pair.evaluate((el) => (el.parentElement as unknown as El).getBoundingClientRect().width);
      const change = await rectOf(panel.getByRole("button", { name: "Change image", exact: true }));
      const another = await rectOf(panel.getByRole("button", { name: "Add another image", exact: true }));
      const preview = await pair.evaluate((el) => ((el.parentElement!.parentElement!.firstElementChild as unknown as El).getBoundingClientRect()));
      assert.ok(change.top >= preview.bottom - 1, `${size.label}: the buttons sit beside the preview`);
      const holds = column >= change.width + another.width + 4 - 0.5;
      assert.equal(Math.abs(change.top - another.top) <= 2, holds, `${size.label}: the pair's lines with a ${column} px column`);
      // Each of these panels is under 320 px wide: 259, 259 and 268 (docs/design/design-v1-token-panel.md, the size table).
      await hpPairSideBySide(panel, size.label, "above");
      await noSideScroll(panel, `${size.label}, the panel`);
      const pageWide = await dm.evaluate(() => (globalThis as unknown as { document: { documentElement: El } }).document.documentElement.scrollWidth > (globalThis as unknown as { innerWidth: number }).innerWidth);
      assert.equal(pageWide, false, `${size.label}: the page scrolls sideways`);
      await shots.take(dm, `tokenpanel-${size.label.replace(/ /g, "")}-panel-rows`);
    }
  });

  test("7b. a phone upright at 130%, its expanded bar full with Apply in view wherever its token stands, and an upright tablet, full: Stat block hiding the bar for the sheet at the block, and the image and HP rows", async () => {
    const sizes: (View & { label: string; hpLabels: "beside" | "above" })[] = [
      { width: 390, height: 844, scale: 1.3, label: "390 x 844 at 130%", hpLabels: "above" },
      { width: 820, height: 1180, scale: 1, label: "820 x 1180", hpLabels: "beside" },
    ];
    for (const size of sizes) {
      await setUp(dm, dmCdp, size, null);
      await tapToken(dm, run.goblin.at);
      const goblin = bar(dm, "Goblin 4");
      await goblin.waitFor();
      /*
       * An upright phone's bar rests as the strip, and its expanded bar's
       * layout is the screen's, wherever the token stands, from the room
       * Expand may take (barDock.ts spanRoomAtWorst, F - 128): at 390 x 844
       * at 130% that holds the full layout, Apply in view for every token
       * (docs/design/design-v1-bar-compact.md 9.1). The tablet docks, full.
       */
      const phone = size.width < 600;
      await expandBar(goblin);
      await goblin.getByRole("img", { name: "Armor Class 15" }).waitFor();
      assert.equal(await goblin.getByRole("button", { name: "More stats", exact: true }).count(), 0, `${size.label}: the bar is short`);
      if (phone) {
        await applyInView(goblin, `${size.label}, Goblin 4 mid-screen`);
        for (const [t, name] of [
          [run.thorn, "Thorn"],
          [run.herald, run.herald.name],
        ] as const) {
          await dm.keyboard.press("Escape");
          await fitMap(dm);
          await tapToken(dm, t.at);
          const other = bar(dm, name);
          await other.waitFor();
          await expandBar(other);
          assert.equal(await other.getByRole("button", { name: "More stats", exact: true }).count(), 0, `${size.label}, ${name}: the layout changed with the token's place`);
          await applyInView(other, `${size.label}, ${name}`);
        }
        await dm.keyboard.press("Escape");
        await fitMap(dm);
        await tapToken(dm, run.goblin.at);
        await expandBar(goblin);
      }
      await goblin.locator("[data-saves]").waitFor();
      await noSideScroll(goblin, `${size.label}, the bar`);
      await steadyAboveSize(goblin, size.label);
      await (await barControl(goblin, "Stat block")).click();
      const panel = tokenPanel(dm);
      await panel.getByRole("heading", { name: "Goblin Warrior" }).waitFor();
      await goblin.waitFor({ state: "hidden" });
      await openGroup(panel, "Image");
      await panel.evaluate((el) => ((el as unknown as El).scrollTop = 0));
      await settle(panel);
      const pair = panel.locator("[data-image-pair]");
      const column = await pair.evaluate((el) => (el.parentElement as unknown as El).getBoundingClientRect().width);
      const change = await rectOf(panel.getByRole("button", { name: "Change image", exact: true }));
      const another = await rectOf(panel.getByRole("button", { name: "Add another image", exact: true }));
      const gap = await pair.evaluate((el) => Number.parseFloat((el as unknown as { ownerDocument: { defaultView: { getComputedStyle(e: unknown): { columnGap: string } } } }).ownerDocument.defaultView.getComputedStyle(el).columnGap));
      const zoom = size.scale;
      assert.equal(Math.abs(change.top - another.top) <= 2, column >= change.width + another.width + gap * zoom - 0.5, `${size.label}: the pair's lines with a ${column} px column for ${change.width} + ${another.width} + ${gap * zoom}`);
      await hpPairSideBySide(panel, size.label, size.hpLabels);
      await noSideScroll(panel, `${size.label}, the panel`);
      await shots.take(dm, `tokenpanel-${size.label.replace(/ /g, "")}-stat-block-sheet`);
    }
  });

  test("7c. the very short mode at 480 x 320 at 130%: Stat block opens the whole-screen sheet at the block with focus on its disclosure, the bar put away, and the image row wrapping at 243 px with Max and Temp HP side by side", async () => {
    await setUp(dm, dmCdp, { width: 480, height: 320, scale: 1.3, insets: { side: 47, bottom: 21 } }, null);
    await tapToken(dm, run.goblin.at);
    const goblin = bar(dm, "Goblin 4");
    await goblin.waitFor();
    await steadyAboveSize(goblin, "480 x 320 at 130%, very short");
    await goblin.getByRole("button", { name: "Stat block", exact: true }).click();
    const sheet = dm.locator('dialog[data-rvtt-sheet][aria-modal="true"]');
    await sheet.waitFor();
    const panel = tokenPanel(dm);
    await panel.getByRole("heading", { name: "Goblin Warrior" }).waitFor();
    await waitFor("focus on the stat block's disclosure", async () => {
      const f = await focused(dm);
      return f.name === "Stat block" && f.expanded === "true";
    });
    // The bar cannot stand beside a panel that covers the screen, so Stat block puts it away (docs/design/design-v1-token-panel.md 3.4).
    assert.equal(await goblin.isVisible(), false, "the bar still shows");
    await shots.take(dm, "tokenpanel-480x320at130-very-short-stat-block");
    await openGroup(panel, "Image");
    await panel.evaluate((el) => ((el as unknown as El).scrollTop = 0));
    await settle(panel);
    const pair = panel.locator("[data-image-pair]");
    const column = await pair.evaluate((el) => (el.parentElement as unknown as El).getBoundingClientRect().width);
    const change = await rectOf(panel.getByRole("button", { name: "Change image", exact: true }));
    const another = await rectOf(panel.getByRole("button", { name: "Add another image", exact: true }));
    const gap = await pair.evaluate((el) => Number.parseFloat((el as unknown as { ownerDocument: { defaultView: { getComputedStyle(e: unknown): { columnGap: string } } } }).ownerDocument.defaultView.getComputedStyle(el).columnGap));
    assert.equal(Math.abs(change.top - another.top) <= 2, column >= change.width + another.width + gap * 1.3 - 0.5, `the pair's lines with a ${column} px column`);
    await hpPairSideBySide(panel, "243 px", "above");
    await panel.getByRole("group", { name: "Maximum and Temporary HP", exact: true }).scrollIntoViewIfNeeded();
    await shots.take(dm, "tokenpanel-480x320at130-hp-pair");
    await noSideScroll(panel, "480 x 320 at 130%, the very short panel");
    // Escape is the modal's own: it closes the sheet.
    await dm.keyboard.press("Escape");
    await sheet.waitFor({ state: "detached" });
    await dm.keyboard.press("Escape");
  });

  test("8. Pat on a phone: their character's summary and sheet link, Bree's HP alone, the goblin's label, the HP entry when the room allows it, and the Wild Shape's saves after loading", async () => {
    // At a desk first, where tokens are big enough for shields: Thorn's shows, Bree's and the goblin's never do.
    await setUp(player, playerCdp, DESK, null);
    await waitFor("Pat's snapshot", () => playerSocket.state?.tokens[run.goblin.id]);
    const shields = await mapBadges(player);
    const thornBox = await footprintRect(player, run.thorn.at);
    assert.ok(shields.some((b) => inside(b.rect, thornBox) && b.text === "16"), `no shield on Thorn: ${JSON.stringify(shields)}`);
    const bearBox = await footprintRect(player, run.bear.at);
    assert.ok(shields.some((b) => inside(b.rect, bearBox) && b.text === "11"), "no shield on Pat's Wild Shape");
    for (const t of [run.bree, run.goblin, run.dragon]) {
      const box = await footprintRect(player, t.at, t === run.dragon ? 3 : 1);
      assert.equal(shields.filter((b) => inside(b.rect, box)).length, 0, "a shield Pat may not see");
    }
    const goblinState = playerSocket.state!.tokens[run.goblin.id]!;
    assert.equal("ac" in ((goblinState.actor as { inline: Record<string, unknown> }).inline ?? {}), false, "the goblin's AC reached Pat");

    // A failed load says so and offers the reload, the one try that can work: Chrome keeps a failed module for the life of the page.
    await player.route(/\/assets\/monsters-[^/]*\.js$/, failSrdData);
    await setUp(player, playerCdp, DESK, null);
    await tapToken(player, run.bear.at);
    await bar(player, "Brown Bear").getByText("Saves did not load. Reload to try again.").waitFor();
    assert.equal(await bar(player, "Brown Bear").getByRole("button", { name: "Try again" }).count(), 0, "a retry that cannot work");
    await shots.take(player, "tokenpanel-pat-bear-saves-failed");
    await player.unroute(/\/assets\/monsters-[^/]*\.js$/);
    const reloaded = player.waitForEvent("load");
    await bar(player, "Brown Bear").getByRole("button", { name: "Reload", exact: true }).click();
    await reloaded;
    await player.getByRole("status", { name: "Connected" }).first().waitFor();
    await player.locator(".konvajs-content").first().waitFor();
    await tapToken(player, run.bear.at);
    await bar(player, "Brown Bear").locator("[data-saves]").waitFor();

    // The SRD chunk waits 1.5 s, so Loading saves shows once the strip has expanded.
    await player.route(/\/assets\/monsters-[^/]*\.js$/, async (route) => {
      await new Promise((r) => setTimeout(r, 1_500));
      await route.continue();
    });
    await setUp(player, playerCdp, { width: 390, height: 844, scale: 1 }, null);
    await tapToken(player, run.thorn.at);
    const thorn = bar(player, "Thorn");
    // The strip shows the whole bar once expanded (docs/design/design-v1-bar-compact.md 5).
    await expandBar(thorn);
    await thorn.getByRole("img", { name: "Armor Class 16" }).waitFor();
    const text = (await thorn.innerText()).replace(/\s+/g, " ");
    for (const words of ["HP 31/38", "+5"]) assert.ok(text.includes(words), `Thorn's bar lacks ${words}`);
    assert.equal(await thorn.getByRole("img", { name: "Speed 30 ft", exact: true }).count(), 1, "Thorn's bar lacks the speed");
    assert.equal(await thorn.getByRole("button", { name: "PP 14, Passive Perception", exact: true }).count(), 1, "Thorn's bar lacks Passive Perception");
    assert.equal(await thorn.getByRole("link", { name: "Open the sheet" }).getAttribute("href"), SHEET);
    await thorn.getByRole("button", { name: "Details", exact: true }).waitFor();
    assert.equal(await thorn.locator("[data-saves]").count(), 0);
    // Conditions and Multi-select in view as the bar expands, with Size under them (the project owner's answer to W5B-P-2).
    const spanning = await rectOf(thorn.locator("[data-bar-scroll]"));
    for (const name of ["Conditions", "Multi-select"]) {
      const button = await rectOf(thorn.getByRole("button", { name, exact: true }));
      assert.ok(button.top >= spanning.top && button.bottom <= spanning.bottom + 1, `an upright phone, expanded: Pat's ${name} needs a scroll: ${JSON.stringify({ spanning, button })}`);
      assert.equal(await labelUnderFade(thorn, name), null, `an upright phone: Pat's ${name} runs under "Scroll for more"`);
    }
    await steadyAboveSize(thorn, "390 x 844, spanning");
    await shots.take(player, "tokenpanel-pat-thorn-bar");
    await player.keyboard.press("Escape");

    await tapToken(player, run.bree.at);
    const bree = bar(player, "Bree");
    await bree.waitFor();
    await expandBar(bree);
    assert.equal(await bree.getByRole("img").count(), 0, "Bree's AC shows to Pat");
    assert.ok((await bree.locator("[data-vitals]").innerText()).includes("HP 12/24"), "Bree's HP as the party's rule sends it");
    assert.equal(await bree.getByRole("button", { name: /Passive Perception/ }).count(), 0);
    await player.keyboard.press("Escape");

    await tapToken(player, run.goblin.at);
    const goblin = bar(player, "Goblin 4");
    await goblin.waitFor();
    await expandBar(goblin);
    assert.equal((await goblin.locator("[data-vitals]").innerText()).trim(), "Healthy");
    assert.equal(await goblin.getByRole("textbox", { name: "HP change" }).count(), 0);
    await goblin.getByRole("button", { name: "Details", exact: true }).waitFor();
    assert.equal(await goblin.getByRole("button", { name: "Stat block", exact: true }).count(), 0);
    await ops.send({ t: "room.update", settings: { playersApplyDamage: true } });
    await goblin.getByRole("textbox", { name: "HP change" }).waitFor();
    const modes = goblin.getByRole("radiogroup", { name: "What the number does" });
    assert.equal(await modes.getByRole("radio").count(), 2);
    await modes.getByRole("radio", { name: "Damage" }).waitFor({ state: "attached" });
    await modes.getByRole("radio", { name: "Heal" }).waitFor({ state: "attached" });
    await shots.take(player, "tokenpanel-pat-goblin-bar");
    await ops.send({ t: "room.update", settings: { playersApplyDamage: false } });
    await player.keyboard.press("Escape");

    await tapToken(player, run.bear.at);
    const bear = bar(player, "Brown Bear");
    await expandBar(bear);
    await bear.getByText("Loading saves…").waitFor();
    await shots.take(player, "tokenpanel-pat-bear-loading-saves");
    await bear.locator("[data-saves]").waitFor();
    await bear.getByRole("button", { name: "Stat block", exact: true }).click();
    await tokenPanel(player).getByRole("heading", { name: "Brown Bear" }).last().waitFor();
    await tokenPanel(player).getByText("Stat blocks from the System Reference Document 5.2.1").waitFor();
    await shots.take(player, "tokenpanel-pat-bear-stat-block");
    await player.unroute(/\/assets\/monsters-[^/]*\.js$/);
  });

  test("sheetlink-a. the sheet link is the vitals line's last unit: its text height, a 44 px target, no taller line, at a desktop, at 390 x 844, and in a window narrowed beside a sheet with the elevation after it", async () => {
    try {
      for (const [label, page, cdp, view, elevation] of [
        ["desktop", dm, dmCdp, DESK, 0],
        ["390 x 844", player, playerCdp, { width: 390, height: 844, scale: 1 }, 0],
        // Beside a sideways sheet at 130% the window is too narrow for the elevation in its header's row, so it shows at the line's end, after the link (docs/design/design-v1-token-window.md 7.1).
        ["844 x 390 at 130% beside a sheet", dm, dmCdp, { width: 844, height: 390, scale: 1.3, insets: { side: 47, bottom: 21 } }, 15],
      ] as const) {
        if (elevation) await ops.send({ t: "token.update", tokenId: run.thorn.id, patch: { elevation } });
        await setUp(page, cdp, view, null);
        await tapToken(page, run.thorn.at);
        const thorn = bar(page, "Thorn");
        await expandBar(thorn);
        await thorn.getByRole("img", { name: "Armor Class 16" }).waitFor();
        if (elevation) {
          await page.locator('nav[aria-label="Tools"] button[title="Panels"]').click();
          await page.getByRole("region", { name: "Panels" }).getByRole("button", { name: "Outliner", exact: true }).click();
          await page.locator('section[aria-label="Outliner"]').waitFor();
          await thorn.waitFor();
        }
        const link = thorn.getByRole("link", { name: "Open the sheet" });
        assert.equal(await link.getAttribute("href"), SHEET, `${label}: the link`);
        const line = thorn.locator("[data-vitals]");
        assert.equal(await line.getByRole("link", { name: "Open the sheet" }).count(), 1, `${label}: the link sits in the vitals line`);
        assert.equal(await thorn.getByRole("group", { name: "Read more" }).getByRole("link").count(), 0, `${label}: none beside Stat block and Details`);
        assert.equal(await link.innerText(), "Sheet", `${label}: the compact words`);
        if (elevation) assert.match(await line.locator('[data-unit="elevation"]').innerText(), new RegExp(`${elevation} ft$`), `${label}: the elevation at the line's end`);
        const withLink = await rectOf(line);
        await shots.take(page, `sheetlink-${label.replace(/ /g, "")}-thorn-bar`);
        const target = await rectOf(link);
        assert.ok(target.height >= 43.5, `${label}: a 44 px target, ${target.height} px`);
        // Wrapped under the line above, its reach runs over that line's units, which stay on top: a tap on "HP 31/38", or on the elevation after it, opens no tab.
        const covered = await line.evaluate((el) => {
          const sheet = el.querySelector('a[aria-label="Open the sheet"]');
          const hits: string[] = [];
          for (const unit of el.querySelectorAll("[data-unit], [role=img]")) {
            if (!sheet || unit.contains(sheet) || sheet.contains(unit)) continue;
            const r = unit.getBoundingClientRect();
            for (const x of [r.left + 2, (r.left + r.right) / 2, r.right - 2]) {
              for (const y of [r.top + 2, r.bottom - 2]) {
                const top = el.ownerDocument.elementFromPoint(x, y);
                if (top && sheet.contains(top)) hits.push(`${unit.textContent ?? ""} at ${Math.round(x)}, ${Math.round(y)}`);
              }
            }
          }
          return hits;
        });
        assert.deepEqual(covered, [], `${label}: the link's reach takes taps meant for the line above`);
        // The link's 44 px reach, a padding its negative margin takes back, leaves the line as tall as the link's text alone would. Only the reach goes, so the line wraps where it did.
        await link.evaluate((el) => {
          const style = (el as unknown as { style: { padding: string; margin: string } }).style;
          style.padding = "0";
          style.margin = "0";
        });
        const without = await rectOf(line);
        assert.ok(withLink.height <= without.height + 0.5, `${label}: the line is ${withLink.height} px with the link's reach and ${without.height} px without`);
        await page.keyboard.press("Escape");
      }
    } finally {
      // Back on the ground, as the later steps expect, even after a failure here.
      if (dmSocket.state?.tokens[run.thorn.id]?.elevation) await ops.send({ t: "token.update", tokenId: run.thorn.id, patch: { elevation: 0 } });
    }
  });

  test("8c. the DM's SRD lists and blocks that did not load offer the reload, which brings them", async () => {
    await dm.route(/\/assets\/monsters-[^/]*\.js$/, failSrdData);
    dmConsole.allow = [/monsters-/, /dynamically imported module/, /ERR_FAILED|net::/];
    await setUp(dm, dmCdp, DESK, null);
    await openSideTab(dm, "Monsters");
    const monsters = dm.getByRole("tabpanel", { name: "Monsters" });
    await monsters.getByText("The monster list did not load. Reload to try again.").waitFor();
    assert.equal(await monsters.getByRole("button", { name: "Try again" }).count(), 0);
    await tapToken(dm, run.goblin.at);
    await bar(dm, "Goblin 4").getByRole("button", { name: "Stat block", exact: true }).click();
    const block = tokenPanel(dm).locator("[data-stat-block]");
    await block.getByText("The stat block did not load. Reload to try again.").waitFor();
    await shots.take(dm, "tokenpanel-dm-srd-failed");
    await dm.unroute(/\/assets\/monsters-[^/]*\.js$/);
    const reloaded = dm.waitForEvent("load");
    await block.getByRole("button", { name: "Reload", exact: true }).click();
    await reloaded;
    dmConsole.allow = [];
    await dm.getByRole("status", { name: "Connected" }).first().waitFor();
    await openSideTab(dm, "Monsters");
    await dm.getByRole("tabpanel", { name: "Monsters" }).getByText("SRD 5.2.1 (330)", { exact: true }).waitFor();
  });

  test("8b. viewing as Pat: Stat block opens the preview's own panel at the SRD block, and nothing there writes the folds", async () => {
    await setUp(dm, dmCdp, DESK, null);
    await dm.getByRole("tab", { name: "Initiative" }).click();
    await openSideTab(dm, "DM");
    await dm.getByRole("button", { name: "View", exact: true }).click();
    const preview = dm.getByRole("dialog", { name: "Viewing as Pat" });
    await preview.waitFor();
    await preview.locator(".konvajs-content").first().waitFor();
    await dm.waitForTimeout(600);
    // The preview draws a stage of its own, the page's second: tap the bear on it.
    const p = await dm.evaluate((id) => {
      type Node = { getClientRect(): { x: number; y: number; width: number; height: number } };
      const g = globalThis as unknown as { Konva: { stages: { findOne(s: string): Node | undefined; container(): { getBoundingClientRect(): { left: number; top: number } } }[] } };
      const stage = g.Konva.stages[g.Konva.stages.length - 1]!;
      const node = stage.findOne(`#${id}`);
      if (!node) return null;
      const r = node.getClientRect();
      const box = stage.container().getBoundingClientRect();
      return { x: box.left + r.x + r.width / 2, y: box.top + r.y + r.height / 2 };
    }, run.bear.id);
    assert.ok(p, "the bear is not on the preview's map");
    await dm.mouse.click(p.x, p.y);
    const bear = preview.getByRole("dialog", { name: "Brown Bear actions" });
    await bear.locator("[data-saves]").waitFor();
    await bear.getByRole("button", { name: "Stat block", exact: true }).click();
    const panel = preview.getByRole("tabpanel", { name: "Token" });
    await panel.getByRole("button", { name: "Stat block", exact: true }).waitFor();
    assert.equal(await panel.getByRole("button", { name: "Stat block", exact: true }).getAttribute("aria-expanded"), "true");
    await panel.getByText("Stat blocks from the System Reference Document 5.2.1").waitFor();
    // The DM's own panel, under the preview, did not move.
    assert.equal(await dm.getByRole("tab", { name: "DM", selected: true }).count(), 1);
    await shots.take(dm, "tokenpanel-viewing-as-pat-stat-block");
    await panel.getByRole("button", { name: "Stats", exact: true }).click();
    assert.equal(await storedFolds(dm), null, "the preview wrote the folds");
    await preview.getByRole("button", { name: "Exit", exact: true }).click();
    await preview.waitFor({ state: "detached" });
  });

  test("9. several selected: the group bar has no Stat block and no saves", async () => {
    await setUp(dm, dmCdp, DESK, null);
    await tapToken(dm, run.goblin.at);
    await bar(dm, "Goblin 4").waitFor();
    await dm.keyboard.down("Shift");
    await tapToken(dm, run.dragon.at, 3);
    await dm.keyboard.up("Shift");
    const group = dm.getByRole("dialog", { name: "2 selected tokens" });
    await group.waitFor();
    assert.equal(await group.getByRole("button", { name: "Stat block", exact: true }).count(), 0);
    assert.equal(await group.locator("[data-saves]").count(), 0);
    assert.equal((await group.innerText()).includes("Saves"), false);
    await shots.take(dm, "tokenpanel-dm-group-bar");
  });

  test("ic2-tags. a hidden, locked token with its name hidden: Hidden and Locked wear their icons, Hidden keeps its whole words as its tooltip and for a screen reader, and Name hidden stays words (docs/design/design-v1-icons-2.md 5, D-261024-46)", async () => {
    await setUp(dm, dmCdp, DESK, null);
    await ops.send({ t: "token.update", tokenId: run.goblin.id, patch: { visibility: "dm", locked: true, nameHidden: true } });
    try {
      await waitFor("the goblin hidden and locked", () => (dmSocket.state?.tokens[run.goblin.id]?.locked && dmSocket.state.tokens[run.goblin.id]?.nameHidden ? true : null));
      await tapToken(dm, run.goblin.at);
      // Its number is the one the party read under its name, so with the name hidden, and the party never meeting it hidden, it reads "Goblin".
      await bar(dm, "Goblin").getByRole("button", { name: "Details", exact: true }).click();
      const panel = tokenPanel(dm);
      await panel.locator("[data-kind-line]").first().waitFor();
      // Each tag: the words it shows, those a screen reader reads (a visually hidden part kept, at 1 px wide), its icon and its tooltip.
      const tags = panel.locator("[data-kind-line] ~ div").first().locator(":scope > span");
      await tags.nth(2).waitFor();
      const looks = await tags.evaluateAll((els) =>
        els.map((el) => {
          type Node = { nodeType: number; textContent: string | null; childNodes: ArrayLike<Node>; getBoundingClientRect?(): { width: number } };
          const shown = (n: Node): string => (n.nodeType === 3 ? (n.textContent ?? "") : (n.getBoundingClientRect?.().width ?? 0) > 2 ? Array.from(n.childNodes).map(shown).join("") : "");
          const tag = el as unknown as Node & { getAttribute(n: string): string | null; querySelectorAll(s: string): ArrayLike<unknown> };
          return { words: shown(tag).trim(), spoken: (tag.textContent ?? "").trim(), icon: tag.querySelectorAll("svg").length, title: tag.getAttribute("title") };
        }),
      );
      assert.deepEqual(looks, [
        { words: "Hidden", spoken: "Hidden from players", icon: 1, title: "Hidden from players" },
        { words: "Locked", spoken: "Locked", icon: 1, title: "Locked" },
        { words: "Name hidden", spoken: "Name hidden", icon: 0, title: "Name hidden" },
      ]);
      await shots.take(dm, "tokenpanel-ic2-header-tags");
    } finally {
      await ops.send({ t: "token.update", tokenId: run.goblin.id, patch: { visibility: "all", locked: false, nameHidden: false } });
    }
  });

  test("pl1-e. the panel's rows that stretch their control share one left edge, whatever each control's own width: the goblin's Size and Senses in Stats and its Name, Kind, Ring, Layer and Players see HP as in Token settings, at 320 x 568, 390 x 844 and 1440 x 900, at 100% and 130% (docs/design/design-v1-polish.md R2)", async () => {
    for (const width of [320, 390, 1440]) {
      for (const scale of [1, 1.3]) {
        const view: View = { width, height: width === 1440 ? 900 : width === 390 ? 844 : 568, scale };
        const label = `${view.width} x ${view.height} at ${Math.round(scale * 100)}%`;
        await setUp(dm, dmCdp, view, null);
        await tapToken(dm, run.goblin.at);
        const goblin = bar(dm, "Goblin 4");
        await goblin.waitFor();
        // An upright phone's strip shows the rest once expanded, and a short bar keeps Details with the rest behind More stats.
        await expandBar(goblin);
        const more = goblin.getByRole("button", { name: "More stats", exact: true });
        if ((await more.count()) > 0) await more.click();
        await goblin.getByRole("button", { name: "Details", exact: true }).click();
        const panel = tokenPanel(dm);
        await panel.getByRole("heading", { name: "Goblin 4" }).waitFor();
        await openGroup(panel, "Stats");
        await openGroup(panel, "Token settings");
        const controls = [
          ...["Size"].map((name) => panel.getByRole("combobox", { name, exact: true })),
          ...["Senses", "Name"].map((name) => panel.getByRole("textbox", { name, exact: true })),
          ...["Kind", "Disposition", "Layer", "Players see HP as"].map((name) => panel.getByRole("combobox", { name, exact: true })),
        ];
        const lefts: number[] = [];
        for (const control of controls) {
          await control.scrollIntoViewIfNeeded();
          lefts.push((await rectOf(control)).left);
        }
        assert.ok(Math.max(...lefts) - Math.min(...lefts) <= 1, `${label}: Size, Senses, Name, Kind, Ring, Layer and Players see HP as start at ${lefts.map((l) => l.toFixed(1)).join(", ")}`);
        await shots.take(dm, `tokenpanel-pl1-e-${view.width}x${view.height}-${Math.round(scale * 100)}`);
      }
    }
    await setUp(dm, dmCdp, DESK, null);
  });

  test("9c. sizes on the fly (docs/design/design-v1-token-window.md 8): the DM's steps and Stats, Pat's growth away from walls and back, no room in a corridor, undo keeping damage, an unchecked scene, a locked and a Custom token, a turn's trail kept through a resize, and the row on phones", async () => {
    const SIZES = { w: 20, h: 14 };
    const sizes = { sceneId: uuidv7(), thorn: uuidv7(), goblin: uuidv7(), owl: uuidv7() };
    const wall = { kind: "wall" } as const;
    const edges: { key: string; feature: typeof wall }[] = [];
    // A corner at (4, 4): walls down the west side of column 4 and along the north side of row 4.
    for (let i = 4; i <= 9; i++) edges.push({ key: `4,${i},w`, feature: wall }, { key: `${i},4,n`, feature: wall });
    // A 5 ft corridor along row 11.
    for (let x = 10; x <= 17; x++) edges.push({ key: `${x},11,n`, feature: wall }, { key: `${x},12,n`, feature: wall });
    await ops.send({ t: "scene.create", scene: { id: sizes.sceneId, name: "Sizes", bounds: SIZES, background: "#2b2b31", fogEnabled: false, autoWalls: "off", blockMovement: true } });
    await ops.send({ t: "build.edge", sceneId: sizes.sceneId, edges });
    const token = (id: string, at: { x: number; y: number }, extra: Record<string, unknown>) => ({
      t: "token.create",
      token: { id, sceneId: sizes.sceneId, size: "medium", visibility: "all", x: at.x, y: at.y, disposition: "ally", kind: "monster", ...extra },
    });
    await ops.send(token(sizes.thorn, { x: 4, y: 4 }, { kind: "pc", name: "Thorn", actor: { ref: run.thorn.characterId } }));
    await ops.send(token(sizes.goblin, { x: 12, y: 4 }, { name: "Sizes goblin", disposition: "hostile", actor: { inline: actor({ ac: 15, srdId: "goblin-warrior" }) } }));
    await ops.send(token(sizes.owl, { x: 15, y: 7 }, { kind: "npc", name: "Owl", size: "tiny", ownerIds: [run.patId], actor: { inline: actor({ ac: 11, speeds: { walk: 5, fly: 60 } }) } }));
    const dmToken = (id: string) => dmSocket.state?.tokens[id];
    const pose = (id: string) => {
      const t = dmToken(id);
      return t ? { x: t.x, y: t.y, size: t.size } : null;
    };
    const until = (what: string, id: string, want: { x: number; y: number; size: string }) =>
      waitFor(what, () => {
        const p = pose(id);
        return p && p.x === want.x && p.y === want.y && p.size === want.size ? true : null;
      });
    const tapAt = async (page: Page, at: { x: number; y: number }, size = 1) => {
      const p = await pagePoint(page, SIZES, { x: at.x + size / 2, y: at.y + size / 2 });
      await page.mouse.click(p.x, p.y);
    };
    const boardTexts = (page: Page) =>
      page.evaluate(() => {
        const k = (globalThis as unknown as { Konva?: { stages: { find(s: string): { text(): string }[] }[] } }).Konva;
        return (k?.stages ?? []).flatMap((st) => st.find("Text").map((t) => t.text())).join("\n");
      });
    const sizeRow = (b: Locator) => b.getByRole("group", { name: "Size", exact: true });
    const openStats = async (page: Page) => {
      if ((await page.getByRole("tab", { name: "Token" }).count()) > 0) await page.getByRole("tab", { name: "Token" }).click();
      const stats = tokenPanel(page).getByRole("button", { name: "Stats", exact: true });
      await stats.waitFor();
      if ((await stats.getAttribute("aria-expanded")) === "false") await stats.click();
    };

    // The DM on the new scene, and the players with them.
    await setUp(dm, dmCdp, DESK, null);
    await openSideTab(dm, "Scenes");
    await dm.getByRole("button", { name: /^Sizes/ }).first().click();
    await waitFor("the DM on the sizes scene", () => dmSocket.you?.sceneId === sizes.sceneId || null, 30_000);
    await ops.send({ t: "room.setPlayerScene", sceneId: sizes.sceneId });
    await waitFor("the players on the sizes scene", () => (dmSocket.state?.meta.playerSceneId === sizes.sceneId ? true : null));

    // The DM steps the goblin up twice from its window, keeping its middle, and back down to its own square.
    await tapAt(dm, { x: 12, y: 4 });
    const goblin = bar(dm, "Sizes goblin");
    await goblin.waitFor();
    await sizeRow(goblin).getByRole("button", { name: "One size larger" }).click();
    await until("a Large goblin", sizes.goblin, { x: 12, y: 4, size: "large" });
    await sizeRow(goblin).getByRole("button", { name: "One size larger" }).click();
    // The Large's middle (13, 5) sits on a grid line for a Huge, so the tie keeps its top-left corner, over the Large's squares.
    await until("a Huge goblin, its middle kept", sizes.goblin, { x: 12, y: 4, size: "huge" });
    await shots.take(dm, "token-window-size-huge-goblin");
    await sizeRow(goblin).getByRole("button", { name: "One size smaller" }).click();
    await sizeRow(goblin).getByRole("button", { name: "One size smaller" }).click();
    await until("the goblin back on its own square", sizes.goblin, { x: 12, y: 4, size: "medium" });
    // Stats holds Size with Custom, and Back to its block's size, Small, for a Large goblin. Token settings has none.
    await sizeRow(goblin).getByRole("button", { name: "One size larger" }).click();
    await until("a Large goblin again", sizes.goblin, { x: 12, y: 4, size: "large" });
    await openStats(dm);
    const sizeSelect = tokenPanel(dm).getByRole("combobox", { name: "Size", exact: true });
    await sizeSelect.waitFor();
    assert.ok((await sizeSelect.locator("option").allInnerTexts()).includes("Custom"), "the DM's Size has no Custom");
    await tokenPanel(dm).getByRole("button", { name: "Back to Small", exact: true }).click();
    await until("the goblin back to Small", sizes.goblin, { x: 12, y: 4, size: "small" });
    const settings = tokenPanel(dm).getByRole("button", { name: "Token settings", exact: true });
    if ((await settings.getAttribute("aria-expanded")) === "false") await settings.click();
    assert.equal(await tokenPanel(dm).getByRole("combobox", { name: "Size", exact: true }).count(), 1, "Size is in Token settings as well as Stats");
    await ops.send({ t: "token.update", tokenId: sizes.goblin, patch: { size: "custom", w: 2, h: 3 } });
    await goblin.getByText("Custom, 2 by 3 squares", { exact: true }).waitFor();
    await ops.send({ t: "token.update", tokenId: sizes.goblin, patch: { size: "medium", w: null, h: null } });
    await goblin.getByRole("button", { name: "Close", exact: true }).click();

    // Pat grows Thorn in the walled corner: right and down, away from both walls, and shrunk back to his own square.
    await setUp(player, playerCdp, DESK, null);
    await waitFor("Thorn in Pat's view", () => playerSocket.state?.tokens[sizes.thorn]);
    await tapAt(player, { x: 4, y: 4 });
    const thorn = bar(player, "Thorn");
    await thorn.waitFor();
    const larger = sizeRow(thorn).getByRole("button", { name: "One size larger" });
    const smaller = sizeRow(thorn).getByRole("button", { name: "One size smaller" });
    await larger.click();
    await until("Thorn Large", sizes.thorn, { x: 4, y: 4, size: "large" });
    await larger.click();
    await until("Thorn Huge, grown right and down", sizes.thorn, { x: 4, y: 4, size: "huge" });
    await shots.take(player, "token-window-size-huge-in-a-corner");
    await smaller.click();
    await smaller.click();
    await until("Thorn back to Medium on his square", sizes.thorn, { x: 4, y: 4, size: "medium" });

    // In a 5 ft corridor a Large has no room: the words, and nothing changes.
    await ops.send({ t: "token.update", tokenId: sizes.thorn, patch: { x: 12, y: 11 } });
    await waitFor("Thorn in the corridor for Pat", () => (playerSocket.state?.tokens[sizes.thorn]?.y === 11 ? true : null));
    await larger.click();
    await player.getByText("No room to grow here.").first().waitFor();
    await player.waitForTimeout(300);
    assert.deepEqual(pose(sizes.thorn), { x: 12, y: 11, size: "medium" }, "a refused growth changed Thorn");
    await ops.send({ t: "token.update", tokenId: sizes.thorn, patch: { x: 4, y: 4 } });
    await waitFor("Thorn back in the corner for Pat", () => (playerSocket.state?.tokens[sizes.thorn]?.y === 4 ? true : null));

    // Ctrl+Z after a growth and a hit from the DM: back to Medium where he stood, the damage kept.
    // Temporary HP goes first, so the hit counts on both.
    const hpNow = () => {
      const hp = dmSocket.state?.characters[run.thorn.characterId]?.actor.hp;
      return (hp?.cur ?? 0) + (hp?.temp ?? 0);
    };
    const hpBefore = hpNow();
    await larger.click();
    await until("Thorn Large to undo", sizes.thorn, { x: 4, y: 4, size: "large" });
    await ops.send({ t: "actor.hp", target: { tokenId: sizes.thorn }, change: { kind: "damage", amount: 3 } });
    await waitFor("the hit", () => (hpNow() < hpBefore ? true : null));
    await player.keyboard.press("Control+z");
    await until("Thorn's growth undone", sizes.thorn, { x: 4, y: 4, size: "medium" });
    assert.equal(hpNow(), hpBefore - 3, "the undo took the damage back");

    // On a scene that does not block moves, Huge takes the base spot, centered on his square.
    await ops.send({ t: "scene.update", sceneId: sizes.sceneId, patch: { blockMovement: false } });
    await tapAt(player, { x: 4, y: 4 });
    await thorn.waitFor();
    await larger.click();
    await until("Thorn Large, unchecked", sizes.thorn, { x: 4, y: 4, size: "large" });
    await larger.click();
    await until("Thorn Huge at the base spot", sizes.thorn, { x: 4, y: 4, size: "huge" });
    await ops.send({ t: "token.update", tokenId: sizes.thorn, patch: { size: "medium", x: 4, y: 4 } });
    await until("Thorn Medium", sizes.thorn, { x: 4, y: 4, size: "medium" });
    // Straight from Medium in Stats: the base spot is centered on his square, over both walls.
    await openStats(player);
    await tokenPanel(player).getByRole("combobox", { name: "Size", exact: true }).selectOption("huge");
    await until("Thorn Huge from Medium at the base spot", sizes.thorn, { x: 3, y: 3, size: "huge" });
    await ops.send({ t: "token.update", tokenId: sizes.thorn, patch: { size: "medium", x: 4, y: 4 } });
    await ops.send({ t: "scene.update", sceneId: sizes.sceneId, patch: { blockMovement: true } });
    await until("Thorn Medium again", sizes.thorn, { x: 4, y: 4, size: "medium" });

    // Locked: no Size row for Pat, and Stats reads it. Custom: read-only in both, set by the DM.
    await ops.send({ t: "token.update", tokenId: sizes.thorn, patch: { locked: true } });
    await waitFor("Thorn locked for Pat", () => (playerSocket.state?.tokens[sizes.thorn]?.locked ? true : null));
    await thorn.waitFor();
    assert.equal(await sizeRow(thorn).count(), 0, "a locked token shows its players a Size row");
    await openStats(player);
    await tokenPanel(player).getByText("Medium (5 ft), locked by the DM", { exact: true }).waitFor();
    await ops.send({ t: "token.update", tokenId: sizes.thorn, patch: { locked: false, size: "custom", w: 2, h: 3 } });
    await thorn.getByText("Custom, 2 by 3 squares, set by the DM", { exact: true }).waitFor();
    await tokenPanel(player).getByText("Custom, 2 by 3 squares, set by the DM", { exact: true }).waitFor();
    await ops.send({ t: "token.update", tokenId: sizes.thorn, patch: { size: "medium", w: null, h: null } });
    await until("Thorn Medium after Custom", sizes.thorn, { x: 4, y: 4, size: "medium" });

    // In a fight on his turn: 15 ft moved, then Huge, and the trail still reads 15 ft for Pat, the DM, and Pat again after a reload.
    await ops.send({ t: "encounter.start", entries: [{ id: uuidv7(), tokenId: sizes.thorn, value: 20 }, { id: uuidv7(), tokenId: sizes.owl, value: 10 }] });
    await ops.send({ t: "encounter.next" });
    await waitFor("Thorn's turn for Pat", () => (playerSocket.state?.encounter?.activeEntryId ? true : null));
    const from = await pagePoint(player, SIZES, { x: 4.5, y: 4.5 });
    const to = await pagePoint(player, SIZES, { x: 7.5, y: 4.5 });
    await player.mouse.move(from.x, from.y);
    await player.mouse.down();
    await player.mouse.move(to.x, to.y, { steps: 12 });
    await player.mouse.up();
    await until("Thorn moved 15 ft", sizes.thorn, { x: 7, y: 4, size: "medium" });
    await waitFor("Moved 15 ft for Pat", async () => ((await boardTexts(player)).includes("Moved 15 ft") ? true : null));
    await tapAt(player, { x: 7, y: 4 });
    await thorn.waitFor();
    await larger.click();
    await waitFor("Thorn Large on his turn", () => (pose(sizes.thorn)?.size === "large" ? true : null));
    await larger.click();
    await waitFor("Thorn Huge on his turn", () => (pose(sizes.thorn)?.size === "huge" ? true : null));
    await player.waitForTimeout(500);
    assert.ok((await boardTexts(player)).includes("Moved 15 ft"), `after the resize Pat reads: ${await boardTexts(player)}`);
    assert.ok((await boardTexts(dm)).includes("Moved 15 ft"), `after the resize the DM reads: ${await boardTexts(dm)}`);
    await shots.take(player, "token-window-size-trail-kept");
    await setUp(player, playerCdp, DESK, null);
    await waitFor("Moved 15 ft after a reload", async () => ((await boardTexts(player)).includes("Moved 15 ft") ? true : null));

    // The owl's turn: a half-square move, then a growth to Small, still 2.5 ft.
    await ops.send({ t: "encounter.next" });
    await waitFor("the owl's turn", () => {
      const e = playerSocket.state?.encounter;
      return e && e.entries.find((x) => x.id === e.activeEntryId)?.tokenId === sizes.owl ? true : null;
    });
    const owlFrom = await pagePoint(player, SIZES, { x: 15.25, y: 7.25 });
    const owlTo = await pagePoint(player, SIZES, { x: 15.75, y: 7.25 });
    await player.mouse.move(owlFrom.x, owlFrom.y);
    await player.mouse.down();
    await player.mouse.move(owlFrom.x + 12, owlFrom.y, { steps: 3 });
    await player.mouse.move(owlTo.x, owlTo.y, { steps: 8 });
    await player.mouse.up();
    await until("the owl moved half a square", sizes.owl, { x: 15.5, y: 7, size: "tiny" });
    await waitFor("Moved 2.5 ft for Pat", async () => ((await boardTexts(player)).includes("Moved 2.5 ft") ? true : null));
    await tapAt(player, { x: 15.5, y: 7 }, 0.5);
    const owl = bar(player, "Owl");
    await owl.waitFor();
    await sizeRow(owl).getByRole("button", { name: "One size larger" }).click();
    await waitFor("the owl Small", () => (pose(sizes.owl)?.size === "small" ? true : null));
    await player.waitForTimeout(500);
    assert.ok((await boardTexts(player)).includes("Moved 2.5 ft"), `after the owl grew Pat reads: ${await boardTexts(player)}`);
    assert.ok((await boardTexts(dm)).includes("Moved 2.5 ft"), `after the owl grew the DM reads: ${await boardTexts(dm)}`);
    await ops.send({ t: "encounter.end" });
    await ops.send({ t: "token.update", tokenId: sizes.thorn, patch: { size: "medium", x: 4, y: 4 } });

    // On phones: the row's buttons take a tap with no sideways scroll, and the stepper stays on its label's line or wraps under it, right-aligned (docs/design/design-v1-token-window.md 8, the stepper row). Whether it wraps at 320 px and 130% depends on the font's widths, so either holds there.
    for (const view of [
      { width: 844, height: 390, scale: 1, insets: { side: 47, bottom: 21 } },
      { width: 320, height: 480, scale: 1.3 },
    ] as View[]) {
      const label = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
      await setUp(player, playerCdp, view, null);
      await tapAt(player, { x: 4, y: 4 });
      await thorn.waitFor();
      // At 320 x 480 at 130% the strip scrolls in place of Expand, and the row is reached by its scroll (docs/design/design-v1-bar-compact.md 5.4).
      await expandBar(thorn);
      const row = sizeRow(thorn);
      await steadyAboveSize(thorn, label);
      await row.scrollIntoViewIfNeeded();
      for (const name of ["One size smaller", "One size larger"]) {
        const button = row.getByRole("button", { name });
        await button.scrollIntoViewIfNeeded();
        assert.ok(await wholeInReach(button), `${label}: ${name} is cut off or takes no tap`);
      }
      const wide = await thorn.locator("[data-bar-scroll]").evaluate((el) => (el as unknown as El).scrollWidth > (el as unknown as El).clientWidth + 1);
      assert.equal(wide, false, `${label}: the window scrolls sideways`);
      const words = await rectOf(row.getByText("Size", { exact: true }));
      const stepper = await rectOf(row.getByRole("button", { name: "One size larger" }));
      const onLine = Math.abs(stepper.top + (stepper.bottom - stepper.top) / 2 - (words.top + (words.bottom - words.top) / 2)) < 12;
      const under = stepper.top >= words.bottom - 1;
      if (view.width === 320) {
        assert.ok(onLine || under, `${label}: the stepper is neither on its label's line nor under it`);
        if (under) {
          const end = await rectOf(row);
          assert.ok(Math.abs(stepper.right - end.right) <= 1, `${label}: the wrapped stepper is not right-aligned`);
        }
      } else assert.ok(onLine, `${label}: the stepper left its label's line`);
      await shots.take(player, `token-window-size-row-${view.width}x${view.height}-${Math.round(view.scale * 100)}`);
      await thorn.getByRole("button", { name: "Close", exact: true }).first().click();
    }
    await dmCdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 0, bottom: 0, left: 0, right: 0 } });
  });

  test("sa-a-1. token image from a starter pack: the Starter tab copies a work in, the crop editor opens on it, and the token wears it with the catalog's credit", async () => {
    const found = starterWork("token");
    await setUp(dm, dmCdp, DESK, null);
    const sceneId = dmSocket.you?.sceneId ?? run.sceneId;
    const bounds = dmSocket.state!.scenes[sceneId]!.bounds;
    const id = uuidv7();
    await ops.send({ t: "token.create", token: { id, sceneId, size: "medium", visibility: "all", x: 1, y: 1, disposition: "hostile", kind: "monster", name: "Starter wolf", actor: { inline: actor() } } });
    await waitFor("the token in the DM's view", () => dmSocket.state?.tokens[id]);
    const at = await pagePoint(dm, bounds, { x: 1.5, y: 1.5 });
    await dm.mouse.click(at.x, at.y);
    await bar(dm, "Starter wolf").getByRole("button", { name: "Details", exact: true }).click();
    const panel = tokenPanel(dm);
    await panel.getByRole("heading", { name: "Starter wolf" }).waitFor();
    await openGroup(panel, "Image");
    await panel.getByRole("button", { name: "Add image", exact: true }).click();
    const picker = dm.getByRole("dialog", { name: "Choose an image" });
    await picker.getByRole("tab", { name: "Starter", exact: true }).click();
    const { packs, works } = starterCounts("token");
    await picker.getByText(`${packs} ${packs === 1 ? "pack" : "packs"}, ${works} works.`).waitFor();
    await chooseStarterWork(picker, found, "search", false);
    await shots.take(dm, "sa-a-1-token-starter-tab");
    await picker.getByRole("button", { name: "Use", exact: true }).click();
    // Use goes on as a library pick does: the crop editor, then the token wears the image.
    const crop = dm.getByRole("dialog", { name: "Crop the image" });
    await crop.waitFor();
    await crop.getByRole("button", { name: "Save", exact: true }).click();
    const image = await waitFor("the token's starter image", () => {
      const img = dmSocket.state?.tokens[id]?.image;
      return img && "assetId" in img ? img : null;
    });
    const row = await assetRow(dmContext.request, server.origin, run.roomId, image.assetId);
    assert.equal(row?.kind, "token");
    assert.equal(row?.starter, found.work.key, "the row names the work it was copied from");
    assert.equal(row?.credit?.creator, found.work.credit.author, "the credit is the catalog's");
    await shots.take(dm, "sa-a-1-token-wears-starter-image");
    // The library lists the pick apart from the room's own images, in the starter packs' fold.
    await openSideTab(dm, "Library");
    const library = dm.getByRole("tabpanel", { name: "Library" });
    await library.getByRole("button", { name: /^Starter packs \(\d+\)$/ }).click();
    await library.getByRole("list", { name: "Token images from starter packs" }).locator(`img[src*="${image.assetId}"]`).first().waitFor();
    assert.equal(await library.getByRole("list", { name: "Token images in this room" }).locator(`img[src*="${image.assetId}"]`).count(), 0, "the pick is listed with the room's own images");
    await shots.take(dm, "sa-a-1-library-starter-fold");
    await ops.send({ t: "token.delete", tokenId: id });
  });

  test("sa-a-5. a player sees the Starter tab in their own character's image picker, with the token art alone, and picks a portrait from it", async () => {
    const found = starterWork("token");
    await setUp(player, playerCdp, { width: 390, height: 844, scale: 1 }, null);
    // On a phone the Characters panel is a sheet from the tool bar's Panels list.
    await player.getByRole("navigation", { name: "Tools" }).getByRole("button", { name: /^Panels/ }).click();
    await player.getByRole("region", { name: "Panels" }).getByRole("button", { name: /^Characters/ }).click();
    const sheet = player.locator('dialog[data-rvtt-sheet][aria-label="Characters"]');
    // A player with one character lands on its page, where the picture's buttons are in the Image group.
    await sheet.locator("[data-creature-heading]").filter({ hasText: "Thorn" }).waitFor();
    const imageGroup = sheet.getByRole("button", { name: "Image", exact: true });
    if ((await imageGroup.getAttribute("aria-expanded")) !== "true") await imageGroup.click();
    await sheet.getByRole("button", { name: /^(Add|Change) image$/ }).first().click();
    const picker = player.getByRole("dialog", { name: "Choose an image" });
    await picker.getByRole("tab", { name: "Starter", exact: true }).click();
    const { packs, works } = starterCounts("token");
    await picker.getByText(`${packs} ${packs === 1 ? "pack" : "packs"}, ${works} works.`).waitFor();
    // No map, handout or stamp of the catalog's shows here.
    const map = starterWork("map");
    await picker.getByRole("searchbox", { name: "Search the starter packs" }).fill(map.work.name);
    assert.equal(await picker.getByRole("list", { name: map.pack.title, exact: true }).count(), 0, "a starter map shows in a player's picker");
    await chooseStarterWork(picker, found, "search", false);
    await shots.take(player, "sa-a-5-player-starter-tab");
    await picker.getByRole("button", { name: "Use", exact: true }).click();
    // A player's pick answers no sooner than 400 ms (server/assets/starter.ts PLAYER_PICK_FLOOR_MS), which the picker shows as under way, never hung.
    const adding = picker.getByRole("button", { name: "Adding…", exact: true });
    await adding.waitFor();
    assert.equal(await adding.getAttribute("aria-busy"), "true", "Use is not busy while the pick waits");
    await picker.getByRole("status").filter({ hasText: "Adding to the room…" }).waitFor();
    await shots.take(player, "sa-a-5-player-pick-adding");
    const crop = player.getByRole("dialog", { name: "Crop the image" });
    await crop.waitFor();
    await crop.getByRole("button", { name: "Save", exact: true }).click();
    const image = await waitFor("Thorn's starter portrait", () => {
      const img = playerSocket.state?.characters[run.thorn.characterId]?.defaultImage;
      return img && "assetId" in img ? img : null;
    });
    const row = await assetRow(playerContext.request, server.origin, run.roomId, image.assetId);
    assert.equal(row?.starter, found.work.key);
    // Nowhere else: the places for maps, handouts and stamps are the DM's alone.
    assert.equal(await player.getByRole("button", { name: "From starter packs" }).count(), 0);
    assert.equal(await player.getByRole("button", { name: "Map builder" }).count(), 0);
    await player.keyboard.press("Escape");
  });

  test("s2-tp-a. in a fight, the DM's goblin: Combat runs Hit Points, Conditions, Reaction, Range rings and Rest with no Uses; Reaction used set there shows on its row's tag, and Combat's folded summary says so to the DM and to Pat (docs/design/design-v1-token-sections.md 3.2)", async () => {
    Object.assign(s2, { thorn: uuidv7(), goblin: uuidv7(), bree: uuidv7(), dragon: uuidv7() });
    await ops.send({
      t: "encounter.start",
      entries: [
        { id: s2.thorn, tokenId: run.thorn.id, value: 18 },
        { id: s2.goblin, tokenId: run.goblin.id, value: 12 },
        { id: s2.bree, characterId: run.bree.characterId, value: 10 },
        { id: s2.dragon, tokenId: run.dragon.id, value: 8 },
      ],
    });
    await waitFor("the fight", () => (dmSocket.state?.encounter?.entries.length === 4 ? true : null));
    // Step 9c left the DM and the players on its own scene: back to the battle mat, where these tokens stand.
    await setUp(dm, dmCdp, DESK, null);
    if (dmSocket.you?.sceneId !== run.sceneId) {
      await openSideTab(dm, "Scenes");
      await dm.getByRole("button", { name: /^Battle mat/ }).first().click();
      await waitFor("the DM on the battle mat", () => dmSocket.you?.sceneId === run.sceneId || null, 30_000);
    }
    await ops.send({ t: "room.setPlayerScene", sceneId: run.sceneId });
    await waitFor("the players on the battle mat", () => (dmSocket.state?.meta.playerSceneId === run.sceneId ? true : null));
    await setUp(dm, dmCdp, DESK, null);
    let panel = await panelOf(dm, run.goblin.at, "Goblin 4");
    // Uses waits for the goblin's block, which lists no use, so it goes.
    await waitFor("no Uses for the goblin", async () => ((await sectionIn(panel, "Uses").count()) === 0 ? true : null), 10_000);
    assert.deepEqual(await combatSections(panel), ["Hit Points", "Conditions", "Reaction", "Range rings", "Rest"]);
    const reaction = sectionIn(panel, "Reaction");
    await reaction.getByText("Clears at the start of its turn", { exact: true }).waitFor();
    assert.equal(await reaction.getByRole("group", { name: "Goblin 4's reaction", exact: true }).count(), 1, "named for its creature");
    const used = reaction.getByRole("switch", { name: /^Reaction used/ });
    await used.click();
    await waitFor("the row's Reaction used", () => (dmSocket.state?.encounter?.entries.find((e) => e.id === s2.goblin)?.reactionUsed ? true : null));
    assert.equal(await used.getAttribute("aria-checked"), "true");
    await shots.take(dm, "s2-tp-goblin-reaction");

    // The row's tag and its switch follow, in the tracker.
    await openSideTab(dm, "Initiative");
    const row = dm.locator("li[data-entry-row]").filter({ has: dm.getByRole("button", { name: "Goblin 4 options" }) });
    await row.getByText("Reaction used", { exact: true }).waitFor();
    await row.getByRole("button", { name: "Goblin 4 options" }).click();
    assert.equal(await row.getByRole("switch", { name: /^Reaction used/ }).getAttribute("aria-checked"), "true", "the row's switch");
    await row.getByRole("button", { name: "Goblin 4 options" }).click();
    await openSideTab(dm, "Token");
    panel = tokenPanel(dm);
    await panel.getByRole("button", { name: "Combat", exact: true }).click();
    await waitFor("the DM's folded summary", async () => ((await foldedSummary(panel, "Combat")).text.includes("Reaction used") ? true : null), 5_000);
    assert.match((await foldedSummary(panel, "Combat")).text, /^HP \d+\/\d+ · Reaction used$/);
    await shots.take(dm, "s2-tp-goblin-combat-folded");
    await panel.getByRole("button", { name: "Combat", exact: true }).click();

    // Pat reads it in the summary, as he reads the row's tag, though the switch is not his, and gets no Uses or Position on the goblin.
    await ops.send({ t: "room.update", settings: { playersSeeOrder: "all" } });
    await setUp(player, playerCdp, DESK, null);
    const pat = await panelOf(player, run.goblin.at, "Goblin 4");
    assert.equal(await sectionIn(pat, "Reaction").count(), 0, "the goblin's Reaction is not Pat's to mark");
    assert.equal(await sectionIn(pat, "Uses").count(), 0);
    assert.equal(await pat.getByRole("button", { name: "Position", exact: true }).count(), 0);
    await pat.getByRole("button", { name: "Combat", exact: true }).click();
    await waitFor("Pat's folded summary", async () => ((await foldedSummary(pat, "Combat")).text === "Healthy · Reaction used" ? true : null), 5_000).catch(async () => assert.fail(`Pat's summary reads "${(await foldedSummary(pat, "Combat")).text}"`));
    await shots.take(player, "s2-tp-pat-goblin-summary");
    await pat.getByRole("button", { name: "Combat", exact: true }).click();
    await ops.send({ t: "encounter.update", entryId: s2.goblin, patch: { reactionUsed: false } });
  });

  test("s2-tp-b. Pat on Thorn: Reaction with its player's words, and It fired from Conditions' Readied spends it there", async () => {
    await ops.send({ t: "actor.effect.add", target: { characterId: run.thorn.characterId }, effect: { id: uuidv7(), key: "readied", label: "if the door opens", duration: { mode: "turnStart", of: { entryId: s2.thorn } } } });
    await waitFor("Pat's copy holds Thorn's Ready", () => (playerSocket.state?.characters[run.thorn.characterId]?.actor.effects.some((e) => e.key === "readied") ? true : null));
    const panel = await panelOf(player, run.thorn.at, "Thorn");
    // A character's Uses always stands for its player, who adds class resources there.
    assert.deepEqual((await combatSections(panel)).slice(0, 5), ["Hit Points", "Conditions", "Uses", "Reaction", "Range rings"]);
    const reaction = sectionIn(panel, "Reaction");
    await reaction.getByText("Clears at the start of your turn", { exact: true }).waitFor();
    const used = reaction.getByRole("switch", { name: /^Reaction used/ });
    assert.equal(await used.getAttribute("aria-checked"), "false");
    await sectionIn(panel, "Conditions").getByRole("button", { name: /if the door opens/ }).click();
    await panel.getByRole("button", { name: "It fired: Reaction used", exact: true }).click();
    await waitFor("Thorn's Reaction spent", () => (dmSocket.state?.encounter?.entries.find((e) => e.id === s2.thorn)?.reactionUsed ? true : null));
    await waitFor("the section's switch on", async () => ((await used.getAttribute("aria-checked")) === "true" ? true : null), 5_000);
    await shots.take(player, "s2-tp-pat-thorn-reaction");
    await ops.send({ t: "encounter.update", entryId: s2.thorn, patch: { reactionUsed: false } });
  });

  test("s2-tp-c. Pat lent Bree's token, her row kept by her character: no Reaction, and Stats holds the bar's Size alone, which changes it, reads a Custom size in the bar's words, and goes while the token is locked", async () => {
    const panel = await panelOf(player, run.bree.at, "Bree");
    assert.equal(await sectionIn(panel, "Reaction").count(), 0, "her row is the character's, not Pat's");
    await openGroup(panel, "Stats");
    const stats = groupIn(panel, "Stats");
    const size = stats.getByRole("combobox", { name: "Size", exact: true });
    await size.waitFor();
    assert.deepEqual(await stats.getByRole("textbox").count(), 0, "no stat card in it");
    for (const words of ["Armor Class", "Walk Speed", "Senses", "Sheet link"]) assert.equal(await stats.getByText(words).count(), 0, `no ${words}`);
    await size.selectOption("large");
    await waitFor("Bree large", () => (playerSocket.state?.tokens[run.bree.id]?.size === "large" ? true : null), 10_000);
    await shots.take(player, "s2-tp-pat-bree-size");
    await size.selectOption("medium");
    await waitFor("Bree medium again", () => (playerSocket.state?.tokens[run.bree.id]?.size === "medium" ? true : null), 10_000);
    await ops.send({ t: "token.update", tokenId: run.bree.id, patch: { size: "custom", w: 2, h: 1 } });
    await waitFor("the Custom size's words", async () => ((await size.count()) === 0 && (await stats.innerText()).includes("Custom") ? true : null), 10_000).catch(async () => assert.fail(`Stats reads "${await stats.innerText()}"`));
    await ops.send({ t: "token.update", tokenId: run.bree.id, patch: { size: "medium", w: null, h: null, locked: true } });
    await waitFor("no Stats while locked", async () => ((await panel.getByRole("button", { name: "Stats", exact: true }).count()) === 0 ? true : null), 10_000);
    await ops.send({ t: "token.update", tokenId: run.bree.id, patch: { locked: false } });
    await panel.getByRole("button", { name: "Stats", exact: true }).waitFor();
  });

  test("s2-tp-d. Pat on the dragon: its HP as the DM allows, Conditions and the rings' line, and no Uses, Reaction or Position", async () => {
    await ops.send({ t: "token.update", tokenId: run.dragon.id, patch: { rangeRings: [30] } });
    try {
      const panel = await panelOf(player, { x: run.dragon.at.x + 1, y: run.dragon.at.y + 1 }, "Adult White Dragon");
      await sectionIn(panel, "Range rings").getByText(/30 ft/).waitFor();
      assert.deepEqual(await combatSections(panel), ["Hit Points", "Conditions", "Range rings"]);
      assert.equal(await panel.getByRole("button", { name: "Position", exact: true }).count(), 0);
      await shots.take(player, "s2-tp-pat-dragon");
    } finally {
      await ops.send({ t: "token.update", tokenId: run.dragon.id, patch: { rangeRings: [] } });
    }
  });

  test("s2-tp-e. Duplicate from the DM's Token settings: a copy beside the goblin, selected, the panel showing it, focus on its name (docs/design/design-v1-token-sections.md 7)", async () => {
    const panel = await panelOf(dm, run.goblin.at, "Goblin 4");
    await openGroup(panel, "Token settings");
    const known = new Set(Object.keys(dmSocket.state?.tokens ?? {}));
    await groupIn(panel, "Token settings").getByRole("button", { name: "Duplicate", exact: true }).focus();
    await dm.keyboard.press("Enter");
    const copy = await waitFor("the copy", () => Object.keys(dmSocket.state?.tokens ?? {}).find((id) => !known.has(id)) ?? null);
    try {
      const name = await waitFor("the copy's name", () => {
        const t = dmSocket.state?.tokens[copy];
        return t ? `${t.name}${t.number ? ` ${t.number}` : ""}` : null;
      });
      assert.notEqual(name, "Goblin 4");
      const heading = panel.locator("[data-creature-heading]");
      await heading.filter({ hasText: name }).waitFor();
      await waitFor("focus on the copy's name", async () => ((await heading.evaluate((el) => el === el.ownerDocument.activeElement)) ? true : null), 3_000).catch(async () =>
        assert.fail(`focus is on ${(await focused(dm)).name || "the page"}`),
      );
      const original = dmSocket.state!.tokens[run.goblin.id]!;
      const made = dmSocket.state!.tokens[copy]!;
      assert.ok(Math.abs(made.x - original.x) <= 2 && Math.abs(made.y - original.y) <= 2, "beside it");
      await shots.take(dm, "s2-tp-duplicate");
    } finally {
      await ops.send({ t: "token.delete", tokenId: copy });
    }
  });

  test("s2-tp-f. the DM's Stats on a legendary creature hold the maxima alone, and its Uses the pips that count what is left, with no pips block (docs/design/design-v1-monster-uses.md 3.1)", async () => {
    await ops.send({ t: "token.update", tokenId: run.dragon.id, patch: { actor: { legendary: { actionsMax: 3, actionsUsed: 1, resistMax: 3, resistUsed: 0 } } } });
    try {
      const panel = await panelOf(dm, { x: run.dragon.at.x + 1, y: run.dragon.at.y + 1 }, "Adult White Dragon");
      await openGroup(panel, "Stats");
      const stats = groupIn(panel, "Stats");
      for (const name of ["Legendary Actions per round", "Legendary Resistance per day"]) await stats.getByRole("textbox", { name, exact: true }).waitFor();
      assert.equal(await stats.getByText(/Actions used|Resistances? used/).count(), 0, "no used count's row in Stats");
      assert.equal(await stats.getByRole("textbox", { name: /^Legendary (Actions|Resistance) used/ }).count(), 0, "no used stepper in Stats");
      const uses = sectionIn(panel, "Uses");
      for (const [kind, left] of [["legendary", 2], ["resist", 3]] as const) {
        const pips = uses.locator(`[data-use-row="${kind}"] [data-use-pips]`);
        await waitFor(`${kind}'s ${left} of 3 pips`, async () => ((await pips.locator('[data-pip="left"]').count()) === left && (await pips.locator("[data-pip]").count()) === 3 ? true : null));
      }
      assert.equal(await uses.locator("[data-pips]").count(), 0, "no pips block under the list");
      await stats.getByRole("textbox", { name: "Legendary Actions per round", exact: true }).scrollIntoViewIfNeeded();
      await shots.take(dm, "s2-tp-dragon-stats-maxima");
    } finally {
      await ops.send({ t: "token.update", tokenId: run.dragon.id, patch: { actor: { legendary: null } } });
    }
  });

  test("s2-tp-g. in line within 1 px at 320 x 568 and 390 x 844 at 130% and 1280 x 800: the goblin's Combat open and folded, its Position with Attach and Sight's Light row in the bar's word, its Token settings with Duplicate, and Pat's Stats holding Size alone", async () => {
    const off: string[] = [];
    const notes: string[] = [];
    const check = async (page: Page, root: Locator, screen: string) => {
      await root.first().scrollIntoViewIfNeeded();
      off.push(...alignmentLines(await measureAlignment(root.first()), screen));
    };
    // A light it carries puts Sight in Position on a scene without vision.
    await ops.send({ t: "token.update", tokenId: run.goblin.id, patch: { light: { bright: 20, dim: 20 } } });
    try {
      for (const view of [{ width: 320, height: 568, scale: 1.3 }, { width: 390, height: 844, scale: 1.3 }, { width: 1280, height: 800, scale: 1 }]) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        await setUp(dm, dmCdp, view, null);
        const panel = await panelOf(dm, run.goblin.at, "Goblin 4");
        await sectionIn(panel, "Reaction").waitFor();
        const combat = groupIn(panel, "Combat");
        await check(dm, combat, `the goblin's Combat at ${at}`);
        notes.push(`${at}: the goblin's Combat ${Math.round((await rectOf(combat)).height)} px open`);
        await openGroup(panel, "Position");
        await groupIn(panel, "Position").getByRole("button", { name: "Attach", exact: true }).waitFor();
        // The row's label, not the preset of the same word under it.
        await groupIn(panel, "Position").locator('xpath=.//span[normalize-space()="Light"][not(ancestor::button)]').waitFor();
        assert.equal(await groupIn(panel, "Position").getByText("Light it carries").count(), 0, `${at}: Sight's light row in its old words`);
        // Position whole, its attach controls with it: Elevation and Facing keep their labels beside their steppers wherever both fit (S2-POS-1).
        await check(dm, groupIn(panel, "Position"), `the goblin's Position at ${at}`);
        await openGroup(panel, "Token settings");
        await groupIn(panel, "Token settings").getByRole("button", { name: "Duplicate", exact: true }).waitFor();
        await check(dm, groupIn(panel, "Token settings"), `the goblin's Token settings at ${at}`);
        await groupIn(panel, "Token settings").getByRole("button", { name: "Duplicate", exact: true }).scrollIntoViewIfNeeded();
        await shots.take(dm, `s2-tp-goblin-${view.width}-${Math.round(view.scale * 100)}`);
        await ops.send({ t: "encounter.update", entryId: s2.goblin, patch: { reactionUsed: true } });
        await panel.getByRole("button", { name: "Combat", exact: true }).click();
        await waitFor("the summary", async () => ((await foldedSummary(panel, "Combat")).text.includes("Reaction used") ? true : null), 5_000);
        const folded = await foldedSummary(panel, "Combat");
        notes.push(`${at}: folded ${Math.round(folded.row)} px, "${folded.text}" in ${Math.round(folded.width)} of ${Math.round(folded.needs)} px${folded.cut ? ", cut" : ""}, floor ${Math.round(folded.floor)} px`);
        assert.ok(folded.width >= folded.floor - 0.5, `${at}: the summary under its 4em floor`);
        await check(dm, groupIn(panel, "Combat"), `the goblin's Combat folded at ${at}`);
        await panel.getByRole("button", { name: "Combat", exact: true }).click();
        await ops.send({ t: "encounter.update", entryId: s2.goblin, patch: { reactionUsed: false } });

        await setUp(player, playerCdp, view, null);
        const bree = await panelOf(player, run.bree.at, "Bree");
        await openGroup(bree, "Stats");
        await groupIn(bree, "Stats").getByRole("combobox", { name: "Size", exact: true }).waitFor();
        await check(player, groupIn(bree, "Stats"), `Pat's Stats for Bree at ${at}`);
        await shots.take(player, `s2-tp-pat-bree-stats-${view.width}-${Math.round(view.scale * 100)}`);
      }
    } finally {
      await ops.send({ t: "token.update", tokenId: run.goblin.id, patch: { light: null } });
      await setUp(dm, dmCdp, DESK, null);
    }
    console.log(`s2-tp sizes:\n${notes.join("\n")}`);
    assert.deepEqual(off, [], "out of line by more than 1 px");
  });

  test("fu31-a. the goblin's Position at 1440 x 900, 390 x 844 and 320 x 568, at 100% and 130%: Elevation and Facing beside their steppers wherever both fit, under them only where they do not, and in line within 1 px (S2-POS-1)", async () => {
    const off: string[] = [];
    const notes: string[] = [];
    try {
      for (const view of [1440, 390, 320].flatMap((width) => [1, 1.3].map((scale) => ({ width, height: { 1440: 900, 390: 844, 320: 568 }[width]!, scale })))) {
        const at = `${view.width} x ${view.height} at ${Math.round(view.scale * 100)}%`;
        await setUp(dm, dmCdp, view, null);
        const panel = await panelOf(dm, run.goblin.at, "Goblin 4");
        await openGroup(panel, "Position");
        const position = groupIn(panel, "Position");
        await position.getByText("Facing", { exact: true }).waitFor();
        await position.scrollIntoViewIfNeeded();
        off.push(...alignmentLines(await measureAlignment(position), `the goblin's Position at ${at}`));
        for (const row of await stepperRows(position, ["Elevation", "Facing"])) {
          notes.push(`${at}: ${row.label} ${row.words.toFixed(1)} + ${row.gap.toFixed(1)} + ${row.controls.toFixed(1)} px in ${row.width.toFixed(1)}, ${row.beside ? "beside" : row.under ? "under" : "neither"}`);
          if (row.fits && !row.beside) off.push(`${at}: ${row.label} and its stepper fit side by side, yet stand apart`);
          if (!row.fits && !row.under) off.push(`${at}: ${row.label} and its stepper do not fit side by side, yet the stepper is not under it`);
        }
        await shots.take(dm, `fu31-position-${view.width}-${Math.round(view.scale * 100)}`);
      }
    } finally {
      await setUp(dm, dmCdp, DESK, null);
    }
    console.log(`fu31-a rows:\n${notes.join("\n")}`);
    assert.deepEqual(off, [], "Position's rows out of line");
  });

  test("s2-tp-z. the fight ends", async () => {
    await ops.send({ t: "room.update", settings: { playersSeeOrder: "party" } });
    await ops.send({ t: "encounter.end" });
    await waitFor("no fight", () => (dmSocket.state?.encounter ? null : true));
  });
});
