import { PageElement, PageInput, place, press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { member, room, scene } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { scenesFoldsSlot } = await import("../../lib/folds.ts");
const { SceneSettings } = await import("./SceneSettings.tsx");

// The test page has no layout.
Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  HTMLInputElement: PageInput,
  HTMLTextAreaElement: class {},
  HTMLSelectElement: class {},
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

describe("a shut group of the scene's settings", () => {
  test("Grid says that counts typed under Square count are not applied, and its own words again once they are the grid's", async () => {
    const s1 = scene("s1", { name: "Crypt", map: { assetId: "a", widthPx: 700, heightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } } });
    const view = room({ members: { dm1: member("dm1", "dm") }, scenes: { s1 } });
    const store = createStore(() => ({ view, floorView: view, you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId: "s1", connection: "open", pending: [], online: [], local: { selectedIds: [], multi: false } }));
    const scope = new RoomScope();
    scope.get(scenesFoldsSlot).get(0, { clock: false, scenes: true });
    scope.get(scenesFoldsSlot).tap("grid", false);
    const at = place();
    const root = createRoot(at.root as never);
    root.render(
      createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: () => 1, newId: () => "x" } as never,
        ui: { notify() {}, holdReload() {} } as never,
        assets: { url: () => "/map.png" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement(SceneSettings, { scene: s1, scenes: [s1], close() {} }) }),
      }),
    );
    await settled();
    const says = () => {
      const line = ([...document.querySelectorAll("button")] as unknown as PageElement[]).find((b) => b.getAttribute("aria-expanded") !== null && b.textContent.startsWith("Grid"));
      return line?.textContent;
    };
    const across = ([...document.querySelectorAll("input")] as unknown as PageElement[]).find((i) => i.getAttribute("aria-label") === "Squares across the image")!;
    assert.equal(says(), "GridSquares, 70 px");
    across.focus();
    await type("2");
    await press("Enter");
    assert.equal(says(), "GridSquare count not applied");
    await press("Backspace");
    await press("Enter");
    assert.equal(says(), "GridSquares, 70 px");
    root.unmount();
    at.remove();
  });
});
