import { assertFocus, fakeWindow, page, PageEvent, PageInput, place, pointer, press, settled, type, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Character } from "#shared/model.ts";
import { expectHash } from "#shared/permissions.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { P1, character, room } from "#shared/testutil.ts";
import { trackNumberEntry } from "../../lib/numberEntry.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ClassesSheet } = await import("./ClassesSheet.tsx");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");

// Entering a number field selects its number, as on the real page.
trackNumberEntry(page as never, fakeWindow as never);
Object.assign(globalThis, { HTMLInputElement: PageInput });

let leave = async () => {};
afterEach(() => leave());

/** Bree's Classes sheet open on the test page. */
async function sheet(over: Partial<Character>) {
  const mine = character("bree", { name: "Bree", ...over });
  const store = createStore(() => ({ view: room({ characters: { bree: mine } }), roomId: "r1", connection: "open", you: P1, sceneId: "s1", local: { selectedIds: [], multi: false } }));
  const sent: ClientOp[] = [];
  const scope = new RoomScope();
  const at = place();
  const root = createRoot(at.root as never);
  let closed = 0;
  /** `gone` is the character taken from the viewer. */
  const show = async (gone: boolean) => {
    root.render(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "id" } as never,
        ui: { notify() {}, holdReload: () => () => {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement(ClassesSheet, { character: mine, gone, opener: { current: null }, onClose: () => void (closed += 1) }) }),
      }),
    );
    await settled();
  };
  await show(false);
  leave = async () => {
    root.unmount();
    await settled();
    scope.dispose();
    at.remove();
    leave = async () => {};
  };
  return {
    sent,
    show,
    closed: () => closed,
    discards: () => page.querySelector("[data-asks]") !== null,
    button: (name: string) => page.querySelectorAll("button").findLast((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) as PageElement,
    level: (of: string) => page.querySelector(`input[aria-label="${of} level"]`) as PageInput,
    /** What Saving would lower, or "" where it lowers nothing. */
    warning: () => page.querySelector("[data-class-row]")!.parentElement!.querySelectorAll('[role="status"]')[0]!.textContent,
    lines: () => page.querySelector("[data-class-row]")!.parentElement!.querySelectorAll('[role="status"]')[1]!.querySelectorAll("p").map((p) => p.textContent),
    tick: () => page.querySelector('input[type="checkbox"]'),
    save: () => page.querySelector('button[type="submit"]') as PageElement,
    /** The question under the rows and its two answers, or null while none is asked. */
    asks() {
      const step = page.querySelector('[role="group"][aria-labelledby]');
      return step && [page.querySelector(`[id="${step.getAttribute("aria-labelledby")}"]`)!.textContent, ...step.querySelectorAll("button").map((b) => b.textContent)];
    },
    answer: (name: string) => page.querySelector('[role="group"][aria-labelledby]')!.querySelectorAll("button").find((b) => b.textContent === name) as PageElement,
    /** A press on Save, which sends its form as a browser does. */
    async pressSave(options: Parameters<typeof pointer>[1] = {}) {
      const off = this.save().getAttribute("aria-disabled") === "true";
      await pointer(this.save(), options);
      if (off || this.save().disabled) return;
      page.querySelector("form")!.dispatchEvent(new PageEvent("submit"));
      await settled();
    },
  };
}

describe("the Classes sheet while a level is typed", () => {
  test("the lines under the rows follow the number before the field is left", async () => {
    const s = await sheet({ level: 3, classes: [{ id: "wizard", level: 3 }] });
    assert.deepEqual(s.lines(), ["Spell slots: 4, 2. Hit Point Dice: 3 d6.", "Level 3 in all."]);
    s.level("Wizard").focus();
    await type("5");
    assert.deepEqual(s.lines(), ["Spell slots: 4, 3, 2. Hit Point Dice: 5 d6.", "Level 5 in all. Saving sets the character's level to 5."]);
    await press("Backspace");
    assert.deepEqual(s.lines(), ["Spell slots: 4, 2. Hit Point Dice: 3 d6.", "Level 3 in all."], "an empty field keeps the level it had");
    await type("x");
    assert.equal(s.lines()[1], "Level 3 in all.", "nor is a letter a level");
    await press("Backspace");
    await type("25");
    assert.equal(s.lines()[1], "Level 20 in all. Saving sets the character's level to 20.", "past 20 it says the 20 that leaving the field makes of it");
    await press("Backspace");
    assert.match(s.warning(), /^Saving lowers Bree's level from 3 to 2,/);
    assert.deepEqual(s.sent, []);
  });

  test("a level typed over 20 in all says so and turns Save off, until it fits again", async () => {
    const s = await sheet({ level: 18, classes: [{ id: "wizard", level: 15 }, { id: "cleric", level: 3 }] });
    s.level("Cleric").focus();
    await type("8");
    assert.match(s.lines()[0]!, /^The classes add up to 23\./);
    assert.equal(s.save().disabled, true);
    await press("Backspace");
    await type("5");
    assert.equal(s.save().disabled, false);
    await s.pressSave();
    const classes = [{ id: "wizard" as const, level: 15 }, { id: "cleric" as const, level: 3 }];
    assert.deepEqual(s.sent, [{ t: "character.update", characterId: "bree", patch: { classes: [classes[0], { id: "cleric", level: 5 }], level: 20 }, expect: { classes: expectHash(character("bree", { classes }), "classes") } }]);
  });

  test("a Save that lowers the level asks first, and asks again after another level is typed", async () => {
    const s = await sheet({ level: 8, classes: [{ id: "wizard", level: 8 }] });
    s.level("Wizard").focus();
    await type("5");
    await s.pressSave();
    assert.deepEqual(s.asks(), ["Lower Bree to level 5?", "Keep editing", "Lower to level 5 and save"]);
    s.level("Wizard").focus();
    await type("4");
    assert.equal(s.asks(), null, "another level takes the question back");
    await s.pressSave();
    assert.deepEqual(s.asks(), ["Lower Bree to level 4?", "Keep editing", "Lower to level 4 and save"]);
    assert.deepEqual(s.sent, []);
  });

  test("the question's red button alone lowers the level: a second Save, and a press before it could be read, do not", async () => {
    const s = await sheet({ level: 8, classes: [{ id: "wizard", level: 8 }] });
    s.level("Wizard").focus();
    await type("5");
    await s.pressSave();
    const asked = performance.now();
    await s.pressSave({ at: asked + 2 * PRESS_AGAIN_MS });
    assert.ok(s.asks(), "Save leaves the question as it is");
    await pointer(s.answer("Lower to level 5 and save"), { at: asked + 20 });
    assert.deepEqual(s.sent, []);
    await pointer(s.answer("Keep editing"));
    assert.equal(s.asks(), null);
    await s.pressSave();
    await pointer(s.answer("Lower to level 5 and save"), { at: performance.now() + 2 * PRESS_AGAIN_MS });
    assert.deepEqual(s.sent, [{ t: "character.update", characterId: "bree", patch: { classes: [{ id: "wizard", level: 5 }], level: 5 }, expect: { classes: expectHash(character("bree", { classes: [{ id: "wizard", level: 8 }] }), "classes") } }]);
    assert.equal(s.asks(), null);
  });

  test("Save is off while the question stands, with the question as its reason, and a press on it leads back there", async () => {
    const s = await sheet({ level: 8, classes: [{ id: "wizard", level: 8 }] });
    s.level("Wizard").focus();
    await type("5");
    assert.equal(s.save().getAttribute("aria-disabled"), null);
    await s.pressSave();
    assert.equal(s.save().getAttribute("aria-disabled"), "true", "a button that does nothing looks ready");
    assert.equal(page.querySelector(`[id="${s.save().getAttribute("aria-describedby")}"]`)!.textContent, "Lower Bree to level 5?");
    s.level("Wizard").focus();
    await s.pressSave();
    assertFocus(page.querySelector('[role="group"][aria-labelledby]'));
    await pointer(s.answer("Keep editing"), { at: performance.now() + 2 * PRESS_AGAIN_MS });
    assert.equal(s.save().getAttribute("aria-disabled"), null);
    assert.deepEqual(s.sent, []);
  });

  test("a lower level is told once, over the question, and its answer wears no bin, since nothing is deleted", async () => {
    const s = await sheet({ level: 8, classes: [{ id: "wizard", level: 8 }] });
    s.level("Wizard").focus();
    await type("5");
    assert.equal(s.warning(), "Saving lowers Bree's level from 8 to 5, and with it the Proficiency Bonus.");
    assert.deepEqual(s.lines(), ["Spell slots: 4, 3, 2. Hit Point Dice: 5 d6.", "Level 5 in all."]);
    await s.pressSave();
    const drawn = (at: PageElement) => at.querySelectorAll("path").map((line) => line.getAttribute("d")).join(" ");
    const { Icon } = await import("../../components/Icon.tsx");
    const at = place();
    const root = createRoot(at.root as never);
    root.render(createElement(Icon, { name: "arrowDown", size: "sm" }));
    await settled();
    const arrow = drawn(at.root);
    root.unmount();
    at.remove();
    assert.ok(arrow !== "" && drawn(s.answer("Lower to level 5 and save")) === arrow);
  });

  test("Enter keeps the level and the place in its field, and never sends the sheet", async () => {
    const s = await sheet({ level: 3, classes: [{ id: "wizard", level: 3 }] });
    const field = s.level("Wizard");
    field.focus();
    await type("25");
    let kept = 0;
    fakeWindow.addEventListener("keydown", (e: PageEvent) => void (kept += e.defaultPrevented ? 1 : 0));
    await press("Enter");
    assertFocus(field);
    assert.deepEqual([field.value, field.selectionStart, field.selectionEnd], ["20", 0, 2]);
    assert.equal(kept, 1, "the browser would send the form with it");
    await type("4");
    await press("Tab");
    assert.equal(s.lines()[1], "Level 4 in all. Saving sets the character's level to 4.");
    assert.deepEqual(s.sent, []);
  });

  test("a Fighter's subclass tick waits for the level as it is typed", async () => {
    const s = await sheet({ level: 2, classes: [{ id: "fighter", level: 2 }] });
    assert.equal(s.tick()!.getAttribute("aria-disabled"), "true");
    s.level("Fighter").focus();
    await type("3");
    assert.notEqual(s.tick()!.getAttribute("aria-disabled"), "true");
  });
});

describe("the ways out of the Classes sheet", () => {
  const WAYS: Record<string, (s: Awaited<ReturnType<typeof sheet>>) => Promise<void>> = {
    Cancel: (s) => pointer(s.button("Cancel")),
    "the cross": () => pointer(page.querySelectorAll("button").find((b) => b.getAttribute("aria-label")?.startsWith("Close"))!),
    "a tap beside it": () => pointer(page.querySelector("dialog")!, { focuses: false }),
    Escape: async (s) => {
      s.save().focus();
      await press("Escape");
    },
  };
  for (const [way, go] of Object.entries(WAYS)) {
    test(`${way} means no to a lower level first, and only the next one asks about the changes`, async () => {
      const s = await sheet({ level: 8, classes: [{ id: "wizard", level: 8 }] });
      s.level("Wizard").focus();
      await type("5");
      await s.pressSave();
      assert.deepEqual([s.asks() !== null, s.discards()], [true, false]);
      await go(s);
      assert.deepEqual([s.asks(), s.discards(), s.closed()], [null, false, 0], "one question at a time");
      await go(s);
      assert.deepEqual([s.asks(), s.discards(), s.closed()], [null, true, 0]);
      assert.deepEqual([s.level("Wizard").value, s.sent], ["5", []]);
    });
  }

  for (const [way, go] of Object.entries(WAYS)) {
    test(`with nothing changed ${way} means no to a lower level too, and the next one closes the sheet`, async () => {
      // The level stands above what the classes add up to, so Save would lower it as the sheet is.
      const s = await sheet({ level: 8, classes: [{ id: "wizard", level: 5 }] });
      await s.pressSave();
      assert.ok(s.asks());
      await go(s);
      assert.deepEqual([s.asks(), s.closed()], [null, 0], "one way out answers one question");
      await go(s);
      assert.deepEqual([s.discards(), s.closed(), s.sent], [false, 1, []]);
    });
  }

  test("Keep editing gives the focus back to the Cancel that asked, by key and by a tap that focuses nothing", async () => {
    for (const ask of [
      async (cancel: PageElement) => {
        cancel.focus();
        await press("Enter");
      },
      (cancel: PageElement) => pointer(cancel, { focuses: false }),
    ]) {
      const s = await sheet({ level: 8, classes: [{ id: "wizard", level: 8 }] });
      s.level("Wizard").focus();
      await type("9");
      await ask(s.button("Cancel"));
      assertFocus(s.button("Keep editing"));
      await press("Enter");
      assert.equal(s.discards(), false);
      assertFocus(s.button("Cancel"));
      await leave();
    }
  });

  test("a lower level that was asked for is not asked again by itself once the character is the player's again", async () => {
    const s = await sheet({ level: 8, classes: [{ id: "wizard", level: 8 }] });
    s.level("Wizard").focus();
    await type("5");
    await s.pressSave();
    assert.ok(s.asks());
    await s.show(true);
    assert.equal(s.asks(), null);
    await s.show(false);
    assert.deepEqual([s.asks(), s.level("Wizard").value], [null, "5"], "the draft stays and the question does not");
    await s.pressSave();
    assert.ok(s.asks(), "the next Save asks");
  });
});
