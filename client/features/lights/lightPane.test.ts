import { PageInput, place, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Light } from "#shared/model.ts";
import { room } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { LightEditor } = await import("./LightPane.tsx");

// The test page has no layout, which the pane's foot measures.
Object.assign(globalThis, { getComputedStyle: () => ({ paddingBottom: "0px" }), ResizeObserver: class { observe() {} disconnect() {} } });

const TORCH: Light = { id: "l1", rev: 0, sceneId: "s1", x: 5, y: 5, bright: 20, dim: 20, on: true, walls: true, label: "Torch" } as Light;

describe("a placed light's sources", () => {
  let leave = () => {};
  afterEach(() => leave());

  /** The sources of `light`, the one that holds, and what a tap sends. */
  async function drawn(light: Light) {
    const at = place();
    const root = createRoot(at.root as never);
    const sent: Partial<Light>[] = [];
    const view = room();
    const scope = new RoomScope();
    const store = createStore(() => ({ view, floorView: view, local: { selectedIds: [], multi: false } }));
    const actions = { dispatch: (op: { put: Partial<Light>[] }) => void sent.push(...op.put) };
    const show = (next: Light) => {
      const now = { ...view, lights: { [next.id]: next } };
      store.setState({ view: now, floorView: now });
      root.render(createElement(RoomScopeProvider, { scope, children: createElement(RoomProvider, { store: store as never, actions: actions as never, ui: { holdReload() {} } as never, assets: {} as never, children: createElement(LightEditor, { light: next, onClose() {}, sheet: false, controls: null }) }) }));
    };
    show(light);
    await settled();
    leave = () => {
      root.unmount();
      at.remove();
      leave = () => {};
    };
    const radios = () => (at.root.querySelectorAll("input") as PageInput[]).filter((i) => i.type === "radio");
    return {
      sent,
      show: async (next: Light) => {
        show(next);
        await settled();
      },
      holds: () => radios().filter((i) => i.checked).map((i) => i.closest("label")!.textContent),
      radio: (name: string) => radios().find((i) => i.closest("label")!.textContent === name)!,
    };
  }

  test("ring the one whose reach the light has, by its name where two reach as far", async () => {
    const pane = await drawn(TORCH);
    assert.deepEqual(pane.holds(), ["Torch"]);
    await pane.show({ ...TORCH, label: "Light" });
    assert.deepEqual(pane.holds(), ["Light"]);
    await pane.show({ ...TORCH, bright: 60, dim: 60, label: "Daylight" });
    assert.deepEqual(pane.holds(), ["Daylight"]);
  });

  test("ring none for a reach typed by hand", async () => {
    const pane = await drawn({ ...TORCH, bright: 25 });
    assert.deepEqual(pane.holds(), []);
    assert.ok(pane.radio("Torch"), "they stand there all the same");
  });

  test("ring none for a light with no name, so a tap on the one it is like names it", async () => {
    const { label: _, ...unnamed } = TORCH;
    const pane = await drawn(unnamed);
    assert.deepEqual(pane.holds(), []);
    await pointer(pane.radio("Torch"));
    assert.deepEqual(pane.sent.map(({ bright, dim, label }) => [bright, dim, label]), [[20, 20, "Torch"]]);
  });

  test("ring none for one source's name with another's reach, so a tap on either puts both right", async () => {
    const lampLike = { ...TORCH, bright: 15, dim: 30 };
    const pane = await drawn(lampLike);
    assert.deepEqual(pane.holds(), []);
    await pointer(pane.radio("Lamp"));
    await pane.show({ ...lampLike });
    await pointer(pane.radio("Torch"));
    assert.deepEqual(pane.sent.map(({ bright, dim, label }) => [bright, dim, label]), [[15, 30, "Lamp"], [20, 20, "Torch"]]);
    await pane.show({ ...lampLike, label: "Brazier" });
    assert.deepEqual(pane.holds(), ["Lamp"], "a name of the DM's own says nothing of the source");
  });

  test("set both distances at a tap, and the name while it is still a source's", async () => {
    const pane = await drawn(TORCH);
    await pointer(pane.radio("Lamp"));
    assert.deepEqual(pane.sent.map(({ bright, dim, label }) => [bright, dim, label]), [[15, 30, "Lamp"]]);
  });

  test("ring the one tapped under a name of the DM's own too, though two reach as far", async () => {
    const pane = await drawn({ ...TORCH, label: "Brazier" });
    assert.deepEqual(pane.holds(), ["Torch"]);
    await pointer(pane.radio("Light"));
    assert.deepEqual(pane.sent.map(({ bright, dim, label }) => [bright, dim, label]), [[20, 20, "Brazier"]]);
    assert.deepEqual(pane.holds(), ["Light"]);
  });
});
