import { PageInput, place, pointer, press, settled, type, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { projectState } from "#shared/project.ts";
import { emptyStatBlock } from "#shared/statBlock.ts";
import { DM, room } from "#shared/testutil.ts";

/*
 * The placing card with Average HP cleared: Place says why it is off, and
 * the press that leaves the field with a number in it is the one that places.
 */

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { openAt, routeSlot } = await import("../search/route.ts");
const { placementSlot } = await import("../tokens/placement.ts");
const { default: MonstersPanel } = await import("../tokens/MonstersPanel.tsx");

Object.assign(globalThis, { HTMLInputElement: PageInput, HTMLTextAreaElement: class {}, HTMLSelectElement: class {} });

let gone = () => {};
afterEach(() => gone());

/** The page of the room's own Yeti, 9 (2d6 + 2) HP, and the map tool each press on Place takes. */
async function yeti() {
  const state = room();
  const own = { ...emptyStatBlock(), id: "yeti", rev: 1, name: "Yeti", hp: { average: 9, formula: "2d6 + 2" } };
  const view = { ...projectState(state, DM, { sceneId: "s1" }), monsters: { yeti: own } };
  const store = createStore<object>(() => ({ roomId: "room", view, confirmed: view, floorView: view, you: DM, sceneId: "s1", pending: [], connection: "open", local: { selectedIds: [], multi: false } }));
  const scope = new RoomScope();
  scope.get(routeSlot).room = { offers: () => true, ask() {} };
  const tools: string[] = [];
  const at = place();
  const root = createRoot(at.root as never);
  gone = () => {
    root.unmount();
    at.remove();
    gone = () => {};
  };
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: () => 1, newId: () => "x" } as never,
      ui: { notify() {}, holdReload() {}, setTool: (tool: string) => void tools.push(tool), openPanel() {}, closePanel() {} } as never,
      assets: { url: () => "/a.png" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(MonstersPanel as never, { close() {} } as never) }),
    }),
  );
  await settled();
  openAt(scope, { openPanel() {} }, { panel: "monsters", page: "monster:yeti" });
  await settled();
  const named = (words: string) => at.root.querySelectorAll("button").find((b) => b.textContent.startsWith(words)) ?? null;
  return { root: at.root, tools, placeButton: () => named("Place on the map")!, pending: () => scope.get(placementSlot).store.getState().pending as { hp: number | null } | null };
}

/** What describes a control to a screen reader. */
const described = (root: PageElement, el: PageElement) => (el.getAttribute("aria-describedby") ?? "").split(" ").flatMap((id) => (id ? [root.querySelector(`[id="${id}"]`)?.textContent ?? ""] : [])).join(" ");

test("Place says why it is off, the field says the dice, and one press with a number typed places with it", async () => {
  const { root, tools, placeButton, pending } = await yeti();
  assert.equal(placeButton().getAttribute("aria-disabled"), null);
  const average = root.querySelectorAll("input").find((i) => i.getAttribute("type") === "checkbox")!;
  await pointer(average);
  const field = root.querySelectorAll("input").find((i) => i.getAttribute("aria-label") === "HP for each")!;
  assert.equal(described(root, field), "Roll 2d6 + 2 at the table and type the total.");
  assert.equal(placeButton().disabled, false, "a keyboard reaches it");
  assert.equal(placeButton().getAttribute("aria-disabled"), "true");
  assert.equal(described(root, placeButton()), "Type the HP for each first.");
  await pointer(placeButton());
  assert.deepEqual(tools, [], "off, a press places nothing");
  field.focus();
  await type("11");
  assert.equal(placeButton().getAttribute("aria-disabled"), null, "on as the number is typed, with the field not left (LP117-14)");
  await press("Backspace");
  await press("Backspace");
  assert.equal(placeButton().getAttribute("aria-disabled"), "true", "emptied, off again");
  await type("11");
  await pointer(placeButton());
  assert.equal(tools.length, 1);
  assert.equal(pending()?.hp, 11);
});
