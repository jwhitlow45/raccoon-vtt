import { page, place, pointer, settled } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { projectState } from "#shared/project.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { actor, apply, DM, room, token } from "#shared/testutil.ts";
import { INITIAL_LOCAL } from "../state/panels.ts";

/*
 * A part of the DM's tracker leaves the page as it folds. What the DM chose
 * in it stands when the part opens again, and what they press next reads it.
 */

// The test page has no layout and draws nothing.
Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});
Object.assign(Object.getPrototypeOf(page.createElement("canvas")) as object, { getContext: () => null });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PRESS_AGAIN_MS } = await import("../lib/pressAgain.ts");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { DmFolds } = await import("./TrackerPanel.tsx");

let leave = () => {};
afterEach(() => leave());

/** The folded parts of the DM's tracker in a fight where the goblin has its value and has been hurt eight times. */
async function tracker() {
  let state = room({ tokens: { g: token("g", { name: "Goblin", actor: { inline: actor({ hp: { cur: 20, max: 20, temp: 0 } }) } }) } });
  state = apply(state, { t: "encounter.start", entries: [{ id: "e", tokenId: "g", value: 12 }] }, DM, 1);
  for (let i = 0; i < 8; i++) state = apply(state, { t: "actor.hp", target: { tokenId: "g" }, change: { kind: "damage", amount: 1 } }, DM, 2 + i);
  const view = projectState(state, DM, { sceneId: "s1" });
  const store = createStore(() => ({ view, floorView: view, roomId: "r1", connection: "open", sceneId: "s1", you: DM, pending: [], online: [], toasts: [], local: { ...INITIAL_LOCAL } }));
  const sent: ClientOp[] = [];
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "x" } as never,
      ui: { notify() {}, holdReload: () => () => {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(DmFolds, { selectedTokenId: null, editingValues: false, onEditValues() {} }) }),
    }),
  );
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  let clock = 0;
  /** A press no guard takes for the end of a double tap. */
  const press = async (selector: string, words: RegExp) => {
    const on = at.root.querySelectorAll(selector).find((el) => words.test(el.getAttribute("aria-label") ?? (el.closest("label") ?? el).textContent));
    assert.ok(on, `nothing to press for ${words}`);
    await pointer(on, { at: performance.now() + (clock += 2 * (PRESS_AGAIN_MS + 50)) });
    await settled();
  };
  return {
    sent,
    press,
    async fold(title: string, open: boolean) {
      const line = at.root.querySelectorAll("button[aria-expanded]").find((b) => b.textContent.startsWith(title))!;
      if (line.getAttribute("aria-expanded") !== `${open}`) await press("button[aria-expanded]", new RegExp(`^${title}`));
      assert.equal(line.getAttribute("aria-expanded"), `${open}`, `${title} open`);
    },
    find: (selector: string) => at.root.querySelectorAll(selector),
  };
}

test("the choice to re-roll stands after Initiative values is folded and opened, and Auto Initiative reads it", async () => {
  const dm = await tracker();
  const auto = () => dm.find("button").find((b) => /^Auto Initiative/.test(b.textContent))!;
  await dm.fold("Initiative values", true);
  assert.match(auto().textContent, /\(0\)/, "the goblin has its value");
  await dm.press("input", /Re-roll monsters/);
  assert.match(auto().textContent, /\(1\)/);
  await dm.fold("Initiative values", false);
  assert.equal(auto(), undefined, "the part is folded away");
  await dm.fold("Initiative values", true);
  assert.match(auto().textContent, /\(1\)/, "the choice went with the fold");
});

test("all of the HP changes stand after their part is folded and opened", async () => {
  const dm = await tracker();
  const lines = () => dm.find("ol").find((list) => list.getAttribute("aria-label") === "HP changes this fight")?.querySelectorAll("li").length ?? 0;
  await dm.fold("HP changes", true);
  assert.equal(lines(), 6);
  await dm.press("button", /^Show all 8/);
  assert.equal(lines(), 8);
  await dm.fold("HP changes", false);
  assert.equal(lines(), 0);
  await dm.fold("HP changes", true);
  assert.equal(lines(), 8, "the list is short again");
});
