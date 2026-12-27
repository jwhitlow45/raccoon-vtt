import { fakeWindow, page as doc, PageElement, PageInput, place, pointer, settled } from "../../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { projectState } from "#shared/project.ts";
import { actor, character, customMonster, DM, effect, room, token } from "#shared/testutil.ts";
import { INITIAL_LOCAL } from "../../../state/types.ts";
import type { RowState } from "./rows.ts";

/*
 * Before a group save's roll, one choice over the list says how the
 * monsters roll. A creature that rolls otherwise says so beside its name
 * and is set in its own dots.
 */

// The test page has no layout and draws nothing.
Object.assign(globalThis, {
  HTMLInputElement: PageInput,
  CSS: { escape: (id: string) => id },
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
// A menu closes where its button has no box.
Object.assign(PageElement.prototype, { getContext: () => null, getBoundingClientRect: () => ({ left: 10, top: 10, right: 90, bottom: 54, width: 80, height: 44 }) });
Object.assign(fakeWindow, { innerWidth: 1440, innerHeight: 900 });

// The panel module first, as GroupSave.test.ts does: loaded from the page alone, panels.ts and Sheet.tsx meet in a cycle.
await import("../useDicePanel.ts");
const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PRESS_AGAIN_MS } = await import("../../../lib/pressAgain.ts");
const { RoomProvider } = await import("../../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../../state/scope.ts");
const { newPage } = await import("./chain.ts");
const { GroupSave, setupWords } = await import("./GroupSave.tsx");
const { groupSaveSlot } = await import("./store.ts");

const wolf = (id: string, over: Parameters<typeof actor>[0] = {}) => token(id, { kind: "monster", name: "Wolf", number: Number(id.slice(1)), actor: { inline: actor({ monsterId: "wolf", ...over }) } });
/** Three wolves of the room's own, which add 2 to a Dexterity save, one of them Stunned, a creature with no stat block, and Thorn, whom a player plays. */
const ROOM = {
  monsters: { wolf: customMonster("wolf") },
  characters: { thorn: character("thorn", { name: "Thorn", ownerIds: ["p1"] }) },
  tokens: {
    w1: wolf("w1"),
    w2: wolf("w2"),
    w3: wolf("w3", { effects: [effect("s", { key: "stunned" })] }),
    x: token("x", { kind: "monster", name: "Shape", actor: { inline: actor({}) } }),
    thorn: token("thorn", { kind: "pc", name: "Thorn", ownerIds: ["p1"], actor: { ref: "thorn" } }),
  },
};

let leave = () => {};
afterEach(() => leave());

async function opened(tokenIds: string[]) {
  const view = projectState(room(ROOM), DM, { sceneId: "s1" });
  const store = createStore(() => ({ view, confirmed: view, confirmedReady: true, floorView: view, seq: 0, ended: null, roomId: "r1", connection: "open", sceneId: "s1", you: DM, pending: [], online: [], toasts: [], local: { ...INITIAL_LOCAL }, history: { summary: null, ready: false, pending: 0, slow: false, result: null } }));
  const scope = new RoomScope();
  const saves = scope.get(groupSaveSlot);
  saves.setState({
    page: newPage({ id: "p", sceneId: "s1", source: { kind: "selection", tokenIds }, test: { kind: "save", ability: "dex" }, dc: 13, secret: true, spell: false, switches: { dcShown: true, resultShown: true }, outcome: { damage: "", conditions: [] } }),
    reopen: null,
  });
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1, newId: () => "x" } as never,
      ui: { notify() {}, holdReload: () => () => {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(GroupSave, { parent: "Dice", onBack() {} }) }),
    }),
  );
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  let clock = 0;
  const named = (selector: string, name: string) => at.root.querySelectorAll(selector).find((el) => (el.getAttribute("aria-label") ?? "") === name);
  return {
    named,
    ways: () => Object.fromEntries(Object.entries(saves.getState().page!.states).map(([holder, s]) => [holder, s.way])),
    /** The words beside a creature's name. */
    beside: (name: string) => {
      const row = named('[role="group"]', "Creatures")!.children.find((el) => el.textContent.startsWith(name));
      return row!.children[0]!.children[0]!.textContent.replace(name, "").trim();
    },
    press: async (el: ReturnType<typeof named>) => {
      assert.ok(el, "nothing to press");
      // No guard takes it for the end of a double tap.
      await pointer(el, { at: performance.now() + (clock += 2 * (PRESS_AGAIN_MS + 50)) });
      await settled();
    },
  };
}

describe("how the monsters of a group save roll", () => {
  test("one choice over the list sets every monster nobody is asked for, and leaves the others as they were", async () => {
    const save = await opened(["w1", "w2", "w3", "x", "thorn"]);
    assert.equal(save.beside("Wolf (1)"), "+2");
    assert.equal(save.beside("Wolf (3)"), "+2, Fails");
    assert.equal(save.beside("Shape"), "Type");
    assert.equal(save.beside("Thorn"), "Ask");
    const choice = save.named('[role="radiogroup"]', "Monsters roll");
    assert.ok(choice, "no choice over the list");
    await save.press(choice.querySelectorAll("input").find((el) => el.closest("label")?.textContent === "Type"));
    assert.deepEqual(save.ways(), { "token:w1": "type", "token:w2": "type" });
    assert.equal(save.beside("Wolf (1)"), "+2", "a row that rolls as the list says need not say it");
    assert.equal(save.beside("Shape"), "Type");
  });

  test("a creature's own dots set it alone, and its name then says how it rolls", async () => {
    const save = await opened(["w1", "w2", "x"]);
    const dots = save.named("button", "How Wolf (2) rolls");
    assert.ok(dots, "no dots");
    assert.equal(dots.getAttribute("aria-expanded"), "false");
    await save.press(dots);
    const items = doc.querySelectorAll('[role="menuitemradio"]');
    assert.deepEqual(items.map((el) => [el.textContent, el.getAttribute("aria-checked")]), [["Server +2", "true"], ["Type", "false"]]);
    await save.press(items[1]);
    assert.deepEqual(save.ways(), { "token:w2": "type" });
    assert.equal(save.beside("Wolf (2)"), "+2, Type");
    assert.equal(save.beside("Wolf (1)"), "+2");
  });
});

test("the words beside a name are the bonus, and the way only where the list does not say it", () => {
  const s = (over: Partial<RowState>): RowState => ({ way: "server", ...over });
  assert.equal(setupWords({ bonus: -1 }, s({}), "server"), "−1");
  assert.equal(setupWords({ bonus: 5 }, s({ way: "ask" }), null), "+5, Ask");
  assert.equal(setupWords({ bonus: null }, s({ way: "type" }), "type"), "");
  assert.equal(setupWords({ bonus: null }, s({}), null), "d20, Server");
  assert.equal(setupWords({ bonus: null }, s({ typedBonus: 3 }), "server"), "d20+3");
  assert.equal(setupWords({ bonus: 2 }, s({ way: "type", mark: "skip" }), "server"), "+2", "a creature that takes no part rolls no way");
});
