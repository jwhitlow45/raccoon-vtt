import assert from "node:assert/strict";
import { test } from "node:test";
import type { Locator } from "playwright-core";
import { pressKeyFast } from "./helpers/pace.ts";
import { pressSettled } from "./helpers/pressAgain.ts";
import { box, browser, comesTo, consoleWatch, figure, hasFocus, kindsFile, letters, open, page, past, SCREENS, shots, turnTo, type Dom, type El } from "./kindsPage.ts";

/**
 * What the controls by kind do under a finger and the keys
 * (client/components/kinds), on the dev-only page that shows each in every
 * state (kindsPage.ts). How they look is kinds.e2e.ts's.
 *
 * What only a browser can say of them: a foot that stays covers nothing and
 * scrolls nothing, a Remove and a step that ask take no double tap for an
 * answer, a busy control takes no second tap, the keys, and that a tap never
 * moves the next target.
 */

kindsFile("the controls by kind, what they do", () => {
  test("4b. whether a foot stays hangs on the page's height alone, not on where it stands now", async () => {
    await open(1280);
    const panel = page.locator('[data-layout="420"]');
    const answers = await panel.evaluate(async (el) => {
      const dom = globalThis as unknown as Dom & { requestAnimationFrame(then: () => void): void };
      const box = el as unknown as El & { style: { height: string } };
      const foot = [...box.querySelectorAll("[data-foot]")][0]!;
      const at = async (height: number) => {
        box.style.height = `${height}px`;
        for (let i = 0; i < 3; i++) await new Promise<void>((next) => dom.requestAnimationFrame(next));
        return dom.getComputedStyle(foot).position === "sticky";
      };
      const heights = Array.from({ length: 40 }, (_, i) => 240 + i * 4);
      const [up, down]: [boolean[], boolean[]] = [[], []];
      for (const h of heights) up.push(await at(h));
      for (const h of [...heights].reverse()) down.unshift(await at(h));
      return { up, down };
    });
    assert.deepEqual(answers.up, answers.down, "the same going up and going down");
    assert.deepEqual([answers.up[0], answers.up.at(-1)], [false, true], "and the limit lies between");
    assert.equal(answers.up.indexOf(true), answers.up.lastIndexOf(false) + 1, "with one change");
  });

  test("4c. a foot that stays covers neither the page's own link at its end nor what takes the focus, and its buttons scroll nothing", async () => {
    await open(390);
    const page1 = page.locator('[data-layout="420"]');
    const link = page1.getByRole("link", { name: /^Guide/ });
    const scrolled = () => page1.evaluate((el) => (el as unknown as El).scrollTop);
    await page1.evaluate((el) => {
      const { scrollHeight } = el as unknown as { scrollHeight: number };
      (el as unknown as El).scrollTop = scrollHeight;
    });
    const over = await page1.locator("[data-foot]").boundingBox();
    const seen = await link.locator("..").boundingBox();
    assert.ok(over && seen && seen.y + seen.height <= over.y, `at the end the link stands over the foot: ${JSON.stringify(seen)} and ${JSON.stringify(over)}`);
    assert.ok(Math.abs(over.y - seen.y - seen.height - 24) < 0.5, `with the gap of a section: ${over.y - seen.y - seen.height}`);

    await page1.evaluate((el) => {
      (el as unknown as El).scrollTop = 0;
    });
    await page1.getByRole("textbox", { name: "Name" }).focus();
    const hidden: string[] = [];
    let at = "";
    for (let i = 0; i < 12 && at !== "Send"; i++) {
      await page.keyboard.press("Tab");
      const now = await page.evaluate(() => {
        const el = (globalThis as unknown as Dom).document.activeElement!;
        const { top, bottom } = (el.closest("label") ?? el).getBoundingClientRect();
        return { name: el.textContent ?? "", inFoot: el.closest("[data-foot]") !== null, top, bottom };
      });
      const foot = await page1.locator("[data-foot]").boundingBox();
      if (!now.inFoot && now.bottom > foot!.y + 1) hidden.push(`${now.name} ends at ${now.bottom}, the foot starts at ${foot!.y}`);
      if (now.name === "Cancel") {
        const before = await scrolled();
        await page.keyboard.press("Tab");
        assert.equal(await scrolled(), before, "from one of its buttons to the next");
        at = "Send";
      }
    }
    assert.equal(at, "Send", "the foot is the last thing");
    assert.deepEqual(hidden, []);
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("4d. on a page shorter than its panel a foot stands at the panel's end, and stays there as the page and what is over it grow and shrink", async () => {
    const pane = page.locator("[data-short]");
    const send = pane.getByRole("button", { name: "Send" });
    const away = pane.getByRole("button", { name: "End fight" });
    for (const { width, scale } of SCREENS) {
      await open(width, scale);
      const where = `${width} px at ${scale * 100}%`;
      const at = async () => (await box(send)).y;
      const [foot, edge, link] = [await box(pane.locator("[data-foot]").first()), await box(pane), await box(pane.getByRole("link", { name: /^Guide/ }).locator(".."))];
      assert.ok(Math.abs(foot.y + foot.height - edge.y - edge.height) < 1, `${where}: at the end: ${foot.y + foot.height} of ${edge.y + edge.height}`);
      assert.ok(foot.y - link.y - link.height > 23, `${where}: the free room is over it`);
      assert.equal(await past(pane), 0, `${where}: nothing to scroll`);
      const [lone, row] = [await box(away), await box(pane.getByRole("button", { name: "Goblin 1", exact: true }))];
      assert.ok(Math.abs(lone.x + lone.width - row.x - row.width) < 1 && lone.width < row.width - 8, `${where}: a Remove by itself keeps the right end and its own width: ${lone.width} of ${row.width}`);
      assert.equal(await pane.locator("[data-away-view]").isVisible(), false, `${where}: a view that is away stays so, with a foot in it`);
      const first = await at();
      for (let i = 0; i < 14; i++) {
        await pane.getByRole("button", { name: "Goblin 1", exact: true }).click();
        assert.ok(Math.abs((await at()) - first) < 0.5, `${where}: with ${i + 2} lines: ${await at()} for ${first}`);
      }
      assert.ok((await past(pane)) > 0, `${where}: longer than its panel by now`);
    }
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("4f. a foot in a part that is shut counts for nothing, and takes its place once the part opens", async () => {
    const [mine, twin] = [page.locator('[data-folded="foot"]'), page.locator('[data-folded="none"]')];
    const laid = async (pane: Locator) => {
      const edge = await box(pane);
      const lines: string[] = [];
      for (const thing of [...["Goblin", "End fight", "Results", "Copy", "Share"].map((name) => pane.getByRole("button", { name, exact: true })), pane.getByRole("link", { name: /^Guide/ })]) {
        const b = await box(thing);
        lines.push(`${await thing.textContent()}: ${[b.x - edge.x, b.y - edge.y, b.width, b.height].map((n) => n.toFixed(1)).join(" ")}`);
      }
      return lines;
    };
    const cleared = () => mine.evaluate((el) => (el as unknown as { style: { scrollPaddingBottom: string } }).style.scrollPaddingBottom);
    const fold = mine.getByRole("button", { name: "Results", exact: true });
    for (const { width, scale } of SCREENS) {
      await open(width, scale);
      const where = `${width} px at ${scale * 100}%`;
      const shut = await laid(twin);
      assert.deepEqual(await laid(mine), shut, `${where}: shut, all stands as it does with no foot`);
      assert.equal(await cleared(), "", `${where}: nothing has to stay clear of it`);
      await fold.click();
      await mine.getByRole("button", { name: "Send" }).waitFor();
      // The guide's link goes in front of the foot a frame after the part opens, and has no box while it moves.
      const guide = mine.getByRole("link", { name: /^Guide/ });
      await comesTo(async () => ((await guide.boundingBox())?.y ?? Infinity) < (await box(mine.locator("[data-foot]"))).y, true, `${where}: open, the guide's link stands over the foot`);
      const [words, foot, edge] = [await box(mine.locator("[data-in-fold]")), await box(mine.locator("[data-foot]")), await box(mine)];
      const last = await box(mine.getByRole("button", { name: "Share", exact: true }));
      assert.ok(foot.y - words.y - words.height > 23, `${where}: open, the free room is over the foot`);
      assert.ok(Math.abs(edge.y + edge.height - last.y - last.height - 16 * scale) < 1, `${where}: and what is under it ends the panel: ${last.y + last.height} of ${edge.y + edge.height}`);
      assert.notEqual(await cleared(), "", `${where}: what takes the focus stays clear of it`);
      await fold.click();
      assert.deepEqual(await laid(mine), shut, `${where}: shut again, as before`);
      assert.equal(await cleared(), "", `${where}: and clear of nothing`);
    }
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("4e. words only a screen reader gets make no sheet scroll from far down its page, and send no page to its head when they take the focus", async () => {
    const [frame, pane] = [page.locator("[data-frame]"), page.locator("[data-short]")];
    const scrolled = (l: Locator) => l.evaluate((el) => (el as unknown as { scrollTop: number }).scrollTop);
    await open(390, 1);
    for (let i = 0; i < 14; i++) await pane.getByRole("button", { name: "Goblin 1", exact: true }).click();
    assert.equal(await past(frame), 0, "nothing of the page reaches under the sheet");
    await pane.getByRole("button", { name: "Goblin 15" }).evaluate((el) => (el as unknown as { scrollIntoView(to: object): void }).scrollIntoView({ block: "center" }));
    assert.equal(await scrolled(frame), 0, "the sheet's header stays");
    const before = await scrolled(pane);
    assert.ok(before > 200, `the page went to the row: ${before}`);
    await pane.locator("[data-late]").evaluate((el) => (el as unknown as { focus(): void }).focus());
    assert.ok((await scrolled(pane)) >= before, `the page stays with the words: ${await scrolled(pane)} after ${before}`);
    assert.equal(await scrolled(frame), 0);
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("5. a Remove asks on its own spot, takes no double tap for an answer, and lets go", async () => {
    await open(320);
    const live = figure("Remove", "Live");
    const remove = live.getByRole("button");
    const gone = () => live.locator("[data-gone]").getAttribute("data-gone");
    const said = () => live.getByRole("status").textContent();
    const rest = await box(remove);
    await remove.dblclick();
    assert.equal(await gone(), "0", "the end of a double tap is no answer");
    assert.equal(await remove.textContent().then((t) => t?.includes("Delete?")), true);
    assert.match((await said()) ?? "", /^Delete\? (Tap|Click) again to delete\.$/);
    assert.deepEqual(await box(remove), rest, "armed, it has the box it had");
    await page.keyboard.press("Escape");
    // A busy page hears the second half of a double tap late. It counts by when it was made.
    await page.evaluate(() => {
      const on = globalThis as unknown as Record<"addEventListener" | "removeEventListener", (type: string, listener: () => void, capture: boolean) => void>;
      let heard = 0;
      const late = () => {
        if (++heard < 2) return;
        for (const until = performance.now() + 700; performance.now() < until; );
        on.removeEventListener("click", late, true);
      };
      on.addEventListener("click", late, true);
    });
    await remove.dblclick();
    assert.equal(await gone(), "0", "however late it is heard");
    await page.keyboard.press("Escape");
    assert.equal(await said(), "", "Escape takes the question back");
    assert.equal(await hasFocus(remove), true, "and the focus stays");
    await remove.click();
    await page.getByRole("heading", { name: "Remove" }).first().click();
    assert.equal(await said(), "", "so does a tap elsewhere");
    await remove.click();
    await pressSettled();
    await remove.click();
    assert.equal(await gone(), "1", "a second tap, read first, removes");
    assert.equal(await said(), "");
    await page.keyboard.press("Enter");
    await pressSettled();
    await page.keyboard.press("Enter");
    assert.equal(await gone(), "2", "and so do two presses of Enter");
  });

  test("5d. two quick presses of Enter or Space ask and take nothing away, nor does one that is held, on a button and on a menu's line", async () => {
    await open(1280);
    const cdp = await page.context().newCDPSession(page);
    const enter = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" };
    const holds = async () => {
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...enter });
      for (let i = 0; i < 30; i++) {
        await page.waitForTimeout(40);
        await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...enter, autoRepeat: true });
      }
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", ...enter, text: undefined });
    };
    const twice = (key: string, apart: number) => async () => {
      await pressKeyFast(page, key);
      await page.waitForTimeout(apart);
      await pressKeyFast(page, key);
    };
    const remove = figure("Remove", "Live").getByRole("button");
    const dots = figure("Open", "Dots over a menu").getByRole("button", { name: "More of the Goblin ambush" });
    const line = page.getByRole("menu", { name: "The Goblin ambush" }).getByRole("menuitem", { name: /^Delete encounter\??$/ });
    for (const [what, control, sample] of [
      ["the button", remove, figure("Remove", "Live")],
      ["the line", line, figure("Open", "Dots over a menu")],
    ] as const) {
      for (const [how, press] of [["Enter twice at once", twice("Enter", 0)], ["Enter twice, 30 ms apart", twice("Enter", 30)], ["Space twice, 150 ms apart", twice(" ", 150)], ["Enter held for a second", holds]] as const) {
        if (control === line && (await line.count()) === 0) await dots.click();
        await control.focus();
        await pressSettled();
        await press();
        await pressSettled();
        assert.deepEqual([await sample.locator("[data-gone]").getAttribute("data-gone"), await control.getAttribute("data-escape-first")], ["0", ""], `${what}: ${how}`);
        await page.keyboard.press("Escape");
      }
    }
  });

  test("5a. a question put by a key stands as long as the button keeps the focus, one put by a tap 10 seconds, on a button and on a menu's line", async () => {
    // A page of its own, whose clock the test moves.
    const [usual, ticks] = [page, await page.context().newPage()];
    try {
      await ticks.clock.install();
      await open(390, 1, "", ticks);
      const remove = figure("Remove", "Live").getByRole("button");
      const dots = figure("Open", "Dots over a menu").getByRole("button", { name: "More of the Goblin ambush" });
      const line = page.getByRole("menu", { name: "The Goblin ambush" }).getByRole("menuitem", { name: /^Delete encounter\??$/ });
      const count = (sample: string, state: string) => () => figure(sample, state).locator("[data-gone]").getAttribute("data-gone");
      const removed = { button: count("Remove", "Live"), line: count("Open", "Dots over a menu") };
      const asks = async (l: Locator) => (await l.getAttribute("data-escape-first")) === "";
      const ENOUGH = 60_000;

      for (const [what, control, gone, reach] of [
        ["button", remove, removed.button, async () => {}],
        [
          "line",
          line,
          removed.line,
          async () => {
            if ((await line.count()) === 0) await dots.click();
          },
        ],
      ] as const) {
        const before = Number(await gone());
        await reach();
        await control.click();
        await page.clock.runFor(9_000);
        assert.equal(await asks(control), true, `${what}: a tap's question stands 9 s`);
        await page.clock.runFor(1_500);
        assert.equal(await asks(control), false, `${what}: and is gone after 10`);
        await control.click();
        assert.deepEqual([await gone(), await asks(control)], [String(before), true], `${what}: the next tap asks anew`);
        await page.keyboard.press("Escape");

        await control.focus();
        await page.keyboard.press("Enter");
        await page.clock.runFor(ENOUGH);
        assert.equal(await asks(control), true, `${what}: a key's question has no clock`);
        await page.keyboard.press("Escape");
        assert.deepEqual([await asks(control), await hasFocus(control)], [false, true], `${what}: Escape takes it back`);
        await page.keyboard.press("Enter");
        assert.equal(await asks(control), true);
        await control.evaluate((el) => (el as unknown as { blur(): void }).blur());
        assert.equal(await asks(control), false, `${what}: so does the focus as it leaves`);

        await control.focus();
        await page.keyboard.press("Enter");
        await page.clock.runFor(ENOUGH);
        await page.keyboard.press("Enter");
        assert.equal(await gone(), String(before + 1), `${what}: however long it took, the next press answers`);
      }
      assert.deepEqual(consoleWatch.errors, []);
    } finally {
      turnTo(usual);
      await ticks.close();
    }
  });

  test("5b. in a popover the first Escape takes a question back and keeps the focus, and the next one closes it", async () => {
    await open(1280);
    const scene = figure("Open", "A popover with what asks");
    const popover = scene.getByRole("dialog");
    const anchor = scene.locator('[data-kind="open"]');
    await anchor.click();
    const remove = popover.getByRole("button", { name: /^Delete\??$/ });
    await remove.click();
    assert.equal(await remove.getAttribute("data-escape-first"), "");
    await page.keyboard.press("Escape");
    assert.equal(await popover.count(), 1, "the popover stays");
    assert.match((await remove.textContent()) ?? "", /^Delete/);
    assert.equal(await popover.getByRole("status").first().textContent(), "");
    assert.equal(await hasFocus(remove), true);

    const asks = popover.getByRole("button", { name: "Delete the scene\u2026" });
    await asks.click();
    await popover.getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Escape");
    assert.equal(await popover.getByRole("button", { name: "Cancel" }).count(), 0, "so does a step's Escape take back the step alone");
    assert.equal(await popover.count(), 1);
    assert.equal(await hasFocus(asks), true);

    await page.keyboard.press("Escape");
    assert.equal(await popover.count(), 0);
    assert.equal(await hasFocus(anchor), true);
  });

  test("5c. a menu's Remove asks in its own line: the menu stays until the second tap, by finger and by key", async () => {
    await open(390);
    const live = figure("Open", "Dots over a menu");
    const dots = live.getByRole("button", { name: "More of the Goblin ambush" });
    const menu = page.getByRole("menu", { name: "The Goblin ambush" });
    const line = menu.getByRole("menuitem", { name: /^Delete encounter\??$/ });
    const gone = () => live.locator("[data-gone]").getAttribute("data-gone");
    const said = () => live.getByRole("status").textContent();
    const asks = async () => (await line.getAttribute("data-escape-first")) === "";

    await dots.click();
    assert.equal(await dots.getAttribute("aria-expanded"), "true");
    const rest = [await box(menu), await box(line)];
    const copy = await letters(menu.getByRole("menuitem", { name: "Duplicate" }));
    const remove = await letters(line);
    assert.ok(Math.abs(copy.left - remove.left) <= 0.5, "the words of an act and a remove start on one edge");
    assert.ok(Math.abs((remove.top + remove.bottom) / 2 - rest[1]!.y - rest[1]!.height / 2) <= 1, "in the middle of their line");
    await line.dblclick();
    assert.equal(await gone(), "0", "the end of a double tap is no answer");
    assert.equal(await asks(), true);
    assert.match((await said()) ?? "", /^Delete encounter\? (Tap|Click) again to delete encounter\.$/);
    assert.deepEqual([await box(menu), await box(line)], rest, "asking moves nothing");
    await pressSettled();
    await line.click();
    assert.equal(await gone(), "1");
    await comesTo(() => menu.count(), 0, "the second tap removes and closes");

    // A pick that closes hands the focus to the dots, with the key still down.
    for (const key of ["Space", "Enter"]) {
      await dots.focus();
      await page.keyboard.press("Enter");
      await menu.waitFor();
      for (let i = 0; i < 9; i++) {
        await page.keyboard.down(key);
        await page.waitForTimeout(i === 0 ? 300 : 40);
      }
      assert.deepEqual([await menu.count(), await hasFocus(dots)], [0, true], `${key}, held`);
      await page.keyboard.up(key);
      await page.waitForTimeout(100);
      assert.deepEqual([await menu.count(), await hasFocus(dots)], [0, true], `${key}, let go: one press, which the dots never hear`);
    }

    await dots.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    assert.deepEqual([await asks(), await hasFocus(line)], [true, true]);
    await page.keyboard.press("Escape");
    assert.deepEqual([await asks(), await hasFocus(line), await menu.count()], [false, true, 1], "the first Escape takes the question back");
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowUp");
    assert.equal(await asks(), false, "so does the focus as it leaves");
    await page.keyboard.press("End");
    // Held down, a key repeats.
    for (let i = 0; i < 9; i++) {
      await page.keyboard.down("Space");
      await page.waitForTimeout(100);
    }
    await page.keyboard.up("Space");
    assert.deepEqual([await gone(), await asks()], ["1", true], "a held Space is one press");
    await page.keyboard.press("Enter");
    assert.equal(await gone(), "2");
    await comesTo(() => menu.count(), 0, "closed");
    assert.equal(await hasFocus(dots), true);

    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    assert.equal(await menu.count(), 0, "the next Escape closes");
    assert.equal(await gone(), "2");
    assert.equal(await hasFocus(dots), true);
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("6. the words of an armed Remove fit where its own words stood, at 320 px and every interface size", async () => {
    for (const scale of [1, 1.3, 2]) {
      await open(320, scale);
      for (const state of ["The longest that asks here", "With a long name"]) {
        const remove = figure("Remove", state).getByRole("button");
        const rest = await box(remove);
        await remove.click();
        const armed = await figure("Remove", state).getByRole("status").textContent();
        assert.match(armed ?? "", /\?/);
        assert.deepEqual(await box(remove), rest, `${state} at ${scale * 100}%`);
        const words = await letters(remove);
        assert.ok(words.left >= rest.x && words.right <= rest.x + rest.width && words.top >= rest.y && words.bottom <= rest.y + rest.height, `${state} at ${scale * 100}% stays inside`);
        await page.keyboard.press("Escape");
      }
    }
  });

  test("7. a step that asks takes the focus, gives it back, and has the way out before the deed", async () => {
    await open(1280);
    const row = page.locator('[data-rows="over"][data-width="560"] [data-row="Asks in a step"]');
    await row.getByRole("button", { name: "Delete the scene\u2026" }).focus();
    await page.keyboard.press("Enter");
    const step = row.getByRole("group", { name: "The scene, its fog and its 3 notes are gone for good." });
    assert.equal(await hasFocus(step), true, "a reader starts at what is lost");
    await page.keyboard.press("Tab");
    assert.equal(await hasFocus(row.getByRole("button", { name: "Cancel" })), true);
    await page.keyboard.press("Escape");
    assert.equal(await step.count(), 0);
    assert.equal(await hasFocus(row.getByRole("button", { name: "Delete the scene\u2026" })), true, "back to what opened it");
    await row.getByRole("button", { name: "Delete the scene\u2026" }).dblclick();
    assert.equal(await step.count(), 1, "the end of a double tap does not remove");
  });

  test("7b. a question over the page wraps its title, has no cross and one way out, and takes no double tap for an answer", async () => {
    const opener = page.locator('[data-rows="in"][data-width="340"] [data-row="Asks over the page"]');
    const asks = opener.getByRole("button", { name: "Delete scene\u2026" });
    const left = () => opener.locator("[data-left]").getAttribute("data-left");
    const dialog = page.getByRole("dialog", { name: "Delete The Drowned Abbey?" });
    const title = dialog.getByRole("heading", { name: "Delete The Drowned Abbey?" });
    // The page's own size leaves a dialog alone, which takes the device's, or less where 200% leaves a phone no room.
    const device = (scale: number) => page.evaluate((s) => (globalThis as unknown as { localStorage: { setItem(k: string, v: string): void } }).localStorage.setItem("rvtt.uiScale", String(s)), scale);
    await open(1280);
    for (const { width, scale } of SCREENS) {
      const where = `${width} px at ${scale * 100}%`;
      await device(scale);
      await open(width, scale);
      await asks.focus();
      await page.keyboard.press("Enter");
      assert.equal(await hasFocus(dialog), true, `${where}: a reader starts at the question`);
      assert.match((await dialog.evaluate((el) => (globalThis as unknown as { document: { getElementById(id: string): El | null } }).document.getElementById((el as unknown as El).getAttribute("aria-describedby")!)?.textContent)) ?? "", /^Its creatures, fog and drawings go with it\./);
      assert.equal(await dialog.getByRole("button", { name: /^Close/ }).count(), 0, `${where}: no cross`);
      const cut = await title.evaluate((el) => (el as unknown as El).scrollWidth - (el as unknown as El).clientWidth);
      assert.ok(cut <= 0, `${where}: the title is whole, ${cut} px too wide`);
      const [card, foot, words, cancel, deed] = [await box(dialog.locator("section").first()), await box(dialog.locator("footer")), await letters(dialog.getByRole("button", { name: "Cancel" })), await box(dialog.getByRole("button", { name: "Cancel" })), await box(dialog.getByRole("button", { name: "Delete scene", exact: true }))];
      const zoom = await dialog.evaluate((el) => Number((el as unknown as { style: { zoom: string } }).style.zoom || 1));
      assert.ok(scale === 1 ? zoom === 1 : zoom > 1, where);
      const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) <= 1.5 * zoom, `${where}: ${what}, ${a} for ${b}`);
      near(card.x + card.width - (deed.x + deed.width), 17 * zoom, "the deed ends in line with the body");
      near(Math.min(deed.y, cancel.y) - foot.y, 13 * zoom, "12 px over the row and its line");
      near(foot.y + foot.height - Math.max(deed.y + deed.height, cancel.y + cancel.height), 12 * zoom, "12 px under it");
      assert.ok(words.left >= card.x, where);
      if (width === 320 && scale === 1.3) await shots.take(page, "kinds-question-dialog");
      await page.keyboard.press("Escape");
      assert.deepEqual([await dialog.count(), await left(), await hasFocus(asks)], [0, "cancel", true], `${where}: Escape is Cancel, and the focus is back`);
    }
    await device(1);
    await open(1280);
    await asks.dblclick();
    assert.deepEqual([await dialog.count(), await left()], [1, ""], "the end of a double tap neither removes nor cancels");
    await pressSettled();
    await page.mouse.click(5, 5);
    assert.deepEqual([await dialog.count(), await left()], [0, "cancel"], "a tap beside it is Cancel");
    await asks.click();
    await pressSettled();
    await dialog.getByRole("button", { name: "Delete scene", exact: true }).click();
    assert.deepEqual([await dialog.count(), await left()], [0, "deed"]);
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("7c. a question whose deed is under way stays, also when the browser closes it by itself, and can be left again once that failed", async () => {
    await open(1280);
    const row = page.locator('[data-rows="in"][data-width="340"] [data-row="Asks over the page, and fails"]');
    const dialog = page.getByRole("dialog", { name: "Delete The Drowned Abbey?" });
    // As Chrome does with an Escape that is held: it closes the dialog and asks nobody.
    const closedByBrowser = () => dialog.evaluate((el) => (el as unknown as { close(): void }).close());
    await row.getByRole("button", { name: "Delete scene\u2026" }).click();
    await pressSettled();
    const deed = dialog.getByRole("button", { name: "Delete scene", exact: true });
    await deed.click();
    assert.equal(await deed.getAttribute("aria-busy"), "true");
    await closedByBrowser();
    await comesTo(() => dialog.evaluate((el) => (el as unknown as El).contains((globalThis as unknown as Dom).document.activeElement)), true, "open again, with the focus on what is lost");
    await page.keyboard.press("Escape");
    assert.equal(await dialog.count(), 1, "its own Cancel is off too");
    await comesTo(() => deed.getAttribute("aria-busy"), null, "the deed failed");
    await closedByBrowser();
    await comesTo(() => dialog.count(), 0, "now it is a Cancel");
    assert.equal(await row.locator("[data-left]").getAttribute("data-left"), "cancel");
    assert.deepEqual(consoleWatch.errors, []);
  });

  test("8. a busy control keeps its words, its box and the focus, says what is happening once, and takes no second tap", async () => {
    await open(1280);
    const live = figure("Main", "Works for a moment");
    const save = live.getByRole("button", { name: "Save it", exact: true });
    const said = () => live.getByRole("status").textContent();
    const rest = await box(save);
    assert.equal(await said(), "");
    await save.focus();
    // How long the work had lasted as its words came, told by the page's own clock.
    await live.getByRole("status").evaluate((el) => {
      const dom = globalThis as unknown as { saidAfter?: number; MutationObserver: new (heard: () => void) => { observe(el: unknown, what: object): void }; document: { activeElement: unknown } };
      let began = 0;
      new dom.MutationObserver(() => (began ||= performance.now())).observe(dom.document.activeElement, { attributeFilter: ["aria-busy"] });
      new dom.MutationObserver(() => (dom.saidAfter ??= performance.now() - began)).observe(el, { childList: true, characterData: true, subtree: true });
    });
    await page.keyboard.press("Enter");
    assert.equal(await save.getAttribute("aria-busy"), "true");
    await comesTo(said, "Saving", "said, and not shown");
    const after = await page.evaluate(() => (globalThis as unknown as { saidAfter: number }).saidAfter);
    assert.ok(after >= 290 && after < 1000, `a quick save says nothing: this one spoke after ${after.toFixed(0)} ms`);
    assert.equal(await save.locator(".rvtt-spin").evaluateAll((els) => els.filter((el) => (globalThis as unknown as Dom).getComputedStyle(el as unknown as El).visibility !== "hidden").length), 1);
    assert.deepEqual(await box(save), rest);
    await page.keyboard.press("Enter");
    assert.equal(await hasFocus(save), true);
    await figure("Main", "Works for a moment").locator('button:not([aria-busy="true"])').waitFor();
    assert.equal(await hasFocus(save), true, "and has it once the work is done");
    assert.deepEqual(await box(save), rest);
  });

  test("8a. a switch that waits for the server keeps its state and the focus, says what it waits for, and then turns", async () => {
    await open(1280);
    const live = figure("Turn on", "Works for a moment");
    const sound = live.getByRole("switch", { name: "Turn sound", exact: true });
    const rest = await box(sound);
    await sound.focus();
    await page.keyboard.press("Space");
    assert.deepEqual([await sound.getAttribute("aria-busy"), await sound.getAttribute("aria-checked")], ["true", "false"]);
    await comesTo(() => live.getByRole("status").textContent(), "Turning it on", "said, and not shown");
    assert.deepEqual(await box(sound), rest);
    await live.locator('[aria-checked="true"]:not([aria-busy])').waitFor();
    assert.equal(await live.getByRole("status").textContent(), "");
    assert.equal(await hasFocus(sound), true);
    assert.deepEqual(await box(sound), rest);
  });

  test("8b. a busy link keeps the focus and leads nowhere, by a key, a click or the middle button", async () => {
    await open(1280);
    const link = figure("Act", "A link that works for a moment").getByRole("link");
    const rest = await box(link);
    const hash = () => page.evaluate(() => (globalThis as unknown as { location: { hash: string } }).location.hash);
    await link.focus();
    await page.keyboard.press("Enter");
    assert.equal(await link.getAttribute("aria-busy"), "true");
    assert.equal(await hash(), "#packed", "at rest it leads there");
    await page.evaluate(() => (globalThis as unknown as { history: { replaceState(state: null, title: string, url: string): void } }).history.replaceState(null, "", "#"));
    const pages = page.context().pages().length;
    await page.keyboard.press("Enter");
    // By force, or they would wait until it is free again.
    await link.click({ force: true });
    await link.click({ force: true, button: "middle" });
    assert.equal(await link.getAttribute("aria-busy"), "true", "all of it while it was busy");
    assert.equal(await hash(), "");
    assert.equal(page.context().pages().length, pages, "no new tab");
    assert.equal(await hasFocus(link), true);
    assert.deepEqual(await box(link), rest);
    await figure("Act", "A link that works for a moment").locator("a:not([aria-busy])").waitFor();
    assert.equal(await hasFocus(link), true, "and has it once the work is done");
  });

  test("9. the keys: one Tab stop for a Switch view and a Choose one, arrows move, and an empty pick is allowed only where it says so", async () => {
    await open(1280);
    const views = figure("Switch view", "Live");
    await views.getByRole("tab", { name: "Party" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await views.getByRole("tab", { name: "Monsters" }).getAttribute("aria-selected"), "true");
    const active = () => page.evaluate(() => (globalThis as unknown as Dom).document.activeElement?.textContent ?? "");
    assert.equal(await active(), "Monsters");

    const theme = figure("Choose one", "Live");
    const picked = (group: Locator) => group.locator("input:checked").evaluateAll((els) => els.map((el) => (el as unknown as { value: string }).value));
    await theme.getByRole("radio", { name: "Dark" }).focus();
    await page.keyboard.press("ArrowRight");
    assert.deepEqual(await picked(theme), ["light"]);
    await theme.getByRole("radio", { name: "Light" }).click();
    assert.deepEqual(await picked(theme), ["light"], "a second tap on a pick that must hold changes nothing");

    const empty = figure("Choose one", "May be empty");
    assert.deepEqual(await picked(empty), []);
    await empty.getByRole("radio", { name: "Auto" }).click();
    assert.deepEqual(await picked(empty), ["auto"]);
    await empty.getByRole("radio", { name: "Auto" }).click();
    assert.deepEqual(await picked(empty), [], "a second tap takes the pick back");
    await empty.getByRole("radio", { name: "Dark" }).focus();
    await page.keyboard.press("Space");
    assert.deepEqual(await picked(empty), ["dark"]);
    await page.keyboard.press("Space");
    assert.deepEqual(await picked(empty), [], "and so does a second Space");
  });

  test("10. a switch, a pill and a step by keys, with a held key that stops at the limit and keeps the focus", async () => {
    await open(1280);
    const sound = figure("Turn on", "Live").getByRole("switch");
    await sound.focus();
    await page.keyboard.press("Space");
    assert.equal(await sound.getAttribute("aria-checked"), "true");
    const bo = figure("Pick any", "Live").getByRole("button", { name: "Bo" });
    const rest = await box(bo);
    await bo.focus();
    await page.keyboard.press("Enter");
    assert.equal(await bo.getAttribute("aria-pressed"), "true");
    assert.deepEqual(await box(bo), rest, "a check takes no room of its own");

    const step = figure("Step", "Live");
    const plus = step.getByRole("button", { name: "How many plus 1" });
    await plus.focus();
    for (let i = 0; i < 9; i++) await page.keyboard.press("Enter");
    await comesTo(() => step.getByRole("textbox").or(step.getByRole("spinbutton")).inputValue(), "8", "it stops at the limit");
    assert.equal(await plus.getAttribute("aria-disabled"), "true");
    assert.equal(await hasFocus(plus), true);
    const value = step.getByRole("textbox").or(step.getByRole("spinbutton"));
    await value.fill("5");
    await value.press("Enter");
    assert.equal(await value.inputValue(), "5", "a far number is typed");
  });

  test("10b. a step in words moves neither button as its value changes, and stops at its ends", async () => {
    for (const { width, scale } of SCREENS) {
      await open(width, scale);
      const step = figure("Step", "In words").getByRole("group", { name: "Size" });
      const [minus, plus] = [step.getByRole("button", { name: "Size minus" }), step.getByRole("button", { name: "Size plus" })];
      const was = [await box(minus), await box(plus)];
      const said: (string | null)[] = [];
      await plus.focus();
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press("Enter");
        said.push(await step.getByRole("status").evaluate((el) => [...(el as unknown as El).querySelectorAll("[data-words]")].find((w) => !w.closest('[aria-hidden="true"]'))!.textContent));
        assert.deepEqual([await box(minus), await box(plus)], was, `${width} px at ${scale * 100}%: ${said.at(-1)}`);
      }
      assert.deepEqual(said, ["Large", "Huge", "Gargantuan", "Gargantuan"]);
      assert.equal(await hasFocus(plus), true, "at its end the button keeps the focus");
    }
  });

  test("13. a mouse shows what it is over, and a finger leaves nothing behind", async () => {
    const touch = page;
    // A context that takes touches says that it has no mouse to hover with, as a phone does.
    await open(390);
    const tapped = figure("Act", "Live").getByRole("button");
    const line = (l: Locator) => l.evaluate((el) => (globalThis as unknown as { getComputedStyle(el: unknown): { borderTopColor: string } }).getComputedStyle(el).borderTopColor);
    const before = await line(tapped);
    await tapped.tap();
    await comesTo(() => line(tapped), before, "a finger that has let go leaves no look of a press or a mouse");
    await open(1280, 1, "", await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage());
    const act = figure("Act", "Live").getByRole("button");
    const edge = () => line(act);
    const held = (state: string) => line(figure("Act", state).getByRole("button"));
    const rest = await edge();
    await act.hover();
    assert.equal(await edge(), await held("Hover"), "the page's held picture is the real one");
    assert.notEqual(await edge(), rest);
    await page.mouse.down();
    assert.equal(await edge(), await held("Pressed"));
    await page.mouse.up();
    await page.mouse.move(0, 0);
    assert.equal(await edge(), rest);
    await page.close();
    await open(390, 1, "&gray=1", touch);
    await shots.take(page, "kinds-gray");
  });
});
