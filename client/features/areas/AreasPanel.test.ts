import { fakeWindow, page, PageElement, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { actor, DM, P1, room, template, token } from "#shared/testutil.ts";
import { endPages, roomPage } from "../../components/testing/roomPage.ts";
import type { Page } from "../dice/groupSave/chain.ts";

// What the two panels ask of a page beside their sizes.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }) });
Object.assign(PageElement.prototype, { scrollIntoView() {} });
Object.assign(fakeWindow, { innerWidth: 1440, innerHeight: 900 });

// The panel module first, as GroupSave.test.ts does: loaded from the page alone, panels.ts and Sheet.tsx meet in a cycle.
await import("../dice/useDicePanel.ts");
const { createElement } = await import("react");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { default: AreasPanel } = await import("./AreasPanel.tsx");
const { default: DicePanel } = await import("../dice/DicePanel.tsx");
const { newPage } = await import("../dice/groupSave/chain.ts");
const { groupSaveSlot } = await import("../dice/groupSave/store.ts");
const { useStartGroupSave } = await import("../dice/groupSave/start.ts");
const { openDamage } = await import("./store.ts");

afterEach(endPages);

/** Two areas over one goblin each, and the first one's save open in the Areas panel. `dice` draws the Dice panel beside it. */
async function opened(over: Partial<Page>, dice = false) {
  const goblin = (id: string, x: number) => token(id, { name: id, x, y: 2, actor: { inline: actor() } });
  const view = room({
    tokens: { Snag: goblin("Snag", 2), Grub: goblin("Grub", 20) },
    templates: { a1: template("a1", { label: "Cinders", origin: { x: 2.5, y: 2.5, z: 0 } }), a2: template("a2", { label: "Frost", origin: { x: 20.5, y: 2.5, z: 0 } }) },
  });
  const at = roomPage(view, DM);
  at.store.store.setState({ connection: "open" });
  const saves = at.scope.get(groupSaveSlot);
  saves.setState({
    page: { ...newPage({ id: "open", sceneId: "s1", source: { kind: "area", templateId: "a1" }, test: { kind: "save", ability: "dex" }, dc: 15, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, fill: { name: "Cinders", from: "From Cinders" } }), ...over },
    reopen: null,
    shownIn: "areas",
  });
  const panel = { close() {} } as never;
  let start: ReturnType<typeof useStartGroupSave>;
  function Elsewhere() {
    start = useStartGroupSave();
    return null;
  }
  await at.draw([createElement(AreasPanel, { ...(panel as object), key: "areas" } as never), createElement(Elsewhere, { key: "elsewhere" }), dice ? createElement(DicePanel, { ...(panel as object), key: "dice" } as never) : null]);
  let clock = 0;
  const button = (words: string) => at.root.querySelectorAll("button").findLast((el: PageElement) => el.textContent === words);
  return {
    page: () => saves.getState().page!,
    question: () => /Discard [^?]*save\?/.exec(at.root.textContent)?.[0] ?? null,
    shows: (words: string) => at.root.textContent.includes(words),
    /** Save and damage in the area's options on the map, which the open panel stands beside. */
    fromTheMap: async (templateId: string) => {
      openDamage(saves, at.store.ui, templateId);
      await settled();
    },
    /** A save started from somewhere else, whose own question was answered with Discard. */
    fromElsewhere: async (templateId: string) => {
      assert.ok(start({ source: { kind: "area", templateId }, test: { kind: "save", ability: "wis" }, dc: 12, panel: "areas" }, { replace: true }));
      await settled();
    },
    press: async (words: string) => {
      const on = button(words);
      assert.ok(on, `no button "${words}" in ${at.root.textContent}`);
      await pointer(on, { at: performance.now() + (clock += 2 * (PRESS_AGAIN_MS + 50)) });
      await settled();
    },
  };
}

describe("Save and damage on the map over an area's open save (LP119-1)", () => {
  const typed: Partial<Page> = { touched: true };

  test("the question stands in place of the open save, and Keep it shows that save again as it was", async () => {
    const areas = await opened(typed);
    assert.deepEqual([areas.question(), areas.shows("1 creature")], [null, true]);
    await areas.fromTheMap("a2");
    assert.deepEqual([areas.question(), areas.shows("1 creature")], ["Discard Cinders's save?", false]);
    await areas.press("Keep it");
    assert.deepEqual([areas.question(), areas.shows("1 creature"), areas.page().id, areas.page().dc], [null, true, "open", 15]);
  });

  test("Discard starts the other area's save, and a save with nothing set is replaced at once", async () => {
    const areas = await opened(typed);
    await areas.fromTheMap("a2");
    await areas.press("Discard");
    assert.deepEqual([areas.question(), areas.page().source, areas.shows("1 creature")], [null, { kind: "area", templateId: "a2" }, true]);
    endPages();
    const fresh = await opened({});
    await fresh.fromTheMap("a2");
    assert.deepEqual([fresh.question(), fresh.page().source, fresh.shows("1 creature")], [null, { kind: "area", templateId: "a2" }, true]);
  });

  test("a third area pressed while it asks is the one that Discard starts", async () => {
    const areas = await opened(typed);
    await areas.fromTheMap("a2");
    await areas.fromTheMap("a1");
    assert.equal(areas.question(), "Discard Cinders's save?");
    await areas.press("Discard");
    assert.deepEqual(areas.page().source, { kind: "area", templateId: "a1" });
    assert.notEqual(areas.page().id, "open");
  });

  test("a save started elsewhere meanwhile shows, and is not replaced by the area still asked about", async () => {
    const areas = await opened(typed);
    await areas.fromTheMap("a2");
    await areas.fromElsewhere("a1");
    assert.deepEqual([areas.question(), areas.page().dc, areas.shows("1 creature")], [null, 12, true]);
  });

  test("Open in Dice shows the save it names, not the question left in Areas", async () => {
    const areas = await opened(typed, true);
    await areas.fromTheMap("a2");
    await areas.press("Open");
    assert.deepEqual([areas.question(), areas.shows("1 creature"), areas.page().id], [null, true, "open"]);
  });
});

describe("the focus after an area's Delete", () => {
  /** The Areas panel alone in a pane, over `areas` in their order, for `who`. */
  async function listed(areas: readonly string[], who = DM, owner = "dm1") {
    const stored = (ids: readonly string[]) => room({ templates: Object.fromEntries(ids.map((id) => [id, template(id, { label: id, ownerId: id === "Acid" ? "p2" : owner })])) });
    const at = roomPage(stored(areas), who);
    at.root.setAttribute("data-pane-body", "");
    await at.draw(createElement(AreasPanel, { close() {} } as never));
    const named = (name: string) => at.root.querySelectorAll("button").find((el: PageElement) => el.getAttribute("aria-label") === name);
    return {
      /** Presses an area's Delete, a second time where it asks, and takes the area off the map. */
      remove: async (id: string) => {
        const on = named(`Delete ${id}`)!;
        assert.ok(on, at.root.textContent);
        on.focus();
        for (let press = 0; press < 2 && at.sent.length === 0; press++) await pointer(named(`Delete ${id}`) ?? named(`Delete ${id}?`)!, { at: performance.now() + 2 * (press + 1) * (PRESS_AGAIN_MS + 50) });
        assert.deepEqual(at.sent.splice(0), [{ t: "template.delete", templateId: id }]);
        areas = areas.filter((one) => one !== id);
        await at.changes(stored(areas));
      },
      focus: () => (page.activeElement === page.body ? "the page" : (page.activeElement!.getAttribute("aria-label") ?? page.activeElement!.textContent)),
    };
  }

  test("goes to the next area's Delete, then the one before, then the line that says there are none", async () => {
    const r = await listed(["Ash", "Brine", "Cloud"]);
    await r.remove("Brine");
    assert.equal(r.focus(), "Delete Cloud");
    await r.remove("Cloud");
    assert.equal(r.focus(), "Delete Ash");
    await r.remove("Ash");
    assert.match(r.focus(), /^No areas on this map\./);
  });

  test("counts only the areas a player may delete", async () => {
    const r = await listed(["Acid", "Ash", "Brine", "Cloud"], P1, "p1");
    await r.remove("Ash");
    assert.equal(r.focus(), "Delete Brine");
  });
});
