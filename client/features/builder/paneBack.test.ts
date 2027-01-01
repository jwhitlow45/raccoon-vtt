import { assertFocus, fakeWindow, page, PageInput, place, pointer, press, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { FloorLink, Label, Light, Pin, Trap } from "#shared/model.ts";
import { sceneGrid } from "#shared/rules/grid.ts";
import { room } from "#shared/testutil.ts";
import { ESCAPE_FIRST } from "../../lib/escapeFirst.ts";
import { namesUnder } from "../../../scripts/source-paths.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { default: LabelPane } = await import("./LabelPane.tsx");
const { default: LinkPane } = await import("./LinkPane.tsx");
const { default: LightPane } = await import("../lights/LightPane.tsx");
const { default: PinPane } = await import("../pins/PinPane.tsx");
const { newTrapInput } = await import("../traps/rules.ts");
const { default: TrapPane } = await import("../traps/TrapPane.tsx");

// The test page has no layout and measures no words, which the panes place themselves by.
Object.assign(Object.getPrototypeOf(page.createElement("canvas")) as object, { getContext: () => null });
Object.assign(PageInput.prototype, { select() {} });
Object.assign(globalThis, { getComputedStyle: () => ({ paddingBottom: "0px" }), ResizeObserver: class { observe() {} disconnect() {} } });

const view = room();
const at = { rev: 0, sceneId: "s1", x: 5, y: 5 };
const map = { camera: { x: 0, y: 0, scale: 40 }, viewport: { width: 390, height: 844 }, insets: { top: 60, right: 0, bottom: 60, left: 0 } } as never as { camera: never; viewport: never; insets: never };

const pit = newTrapInput({ grid: sceneGrid({}), id: "x", sceneId: "s1", start: "hidden-pit", band: "1-4", zone: { cells: [{ x: 5, y: 5, w: 1, h: 1 }] }, chunks: {} });

const TORCH = { ...at, id: "x", bright: 20, dim: 20, on: true, walls: true, label: "Torch" } as Light;

const trapPane = (onClose: () => void, hidden = false) => createElement(TrapPane, { ...map, onClose, hidden, trap: { rev: 0, state: "armed", found: false, ...pit } as Trap });

/** Map panes with a deed that asks at their foot, drawn whole. `field` is the text a person can type as the pane opens. */
const PANES = {
  label: { field: "Label text", draw: (onClose: () => void) => createElement(LabelPane, { ...map, onClose, label: { ...at, id: "x", text: "Crypt", size: 1 } as never as Label }) },
  pin: { field: "Pin label", draw: (onClose: () => void) => createElement(PinPane, { ...map, onClose, pin: { ...at, id: "x", label: "Altar", color: "#0f766e", dmOnly: true, pageId: null } as never as Pin }) },
  light: { field: "Name", draw: (onClose: () => void) => createElement(LightPane, { ...map, onClose, light: TORCH }) },
  trap: { field: null, draw: (onClose: () => void) => trapPane(onClose) },
  stairs: { field: null, draw: (onClose: () => void) => createElement(LinkPane, { ...map, onClose, link: { rev: 0, sceneId: "s1", to: "s2", id: "x", pair: "y", kind: "stairs", rect: { x: 5, y: 5, w: 1, h: 1 } } as FloorLink }) },
};

describe("Back and Escape on a map pane", () => {
  let leave = () => {};
  afterEach(() => leave());

  async function drawn(draw: (onClose: () => void) => ReturnType<typeof createElement>) {
    const on = place();
    const root = createRoot(on.root as never);
    let closed = 0;
    const store = createStore(() => ({ view: { ...view, lights: { x: TORCH } }, floorView: { ...view, lights: { x: TORCH } }, connection: "open", you: { role: "dm" }, local: { selectedIds: [], multi: false } }));
    const sent: unknown[] = [];
    const actions = { dispatch: (op: unknown) => sent.push(op) };
    root.render(createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(RoomProvider, { store: store as never, actions: actions as never, ui: { holdReload() {} } as never, assets: {} as never, children: draw(() => (closed += 1)) }) }));
    await settled();
    leave = () => {
      root.unmount();
      on.remove();
      leave = () => {};
    };
    return {
      closed: () => closed,
      sent,
      field: (name: string) => (on.root.querySelectorAll("input") as PageInput[]).find((i) => i.getAttribute("aria-label") === name)!,
      remove: () => on.root.querySelectorAll("button").findLast((b) => b.textContent.includes("Delete") || b.textContent.includes("Remove"))!,
      back: async () => {
        fakeWindow.history.back();
        await settled();
      },
    };
  }

  for (const [name, { field, draw }] of Object.entries(PANES)) {
    test(`answers a ${name}'s Delete that asks, keeps what was typed, and closes on the next`, async () => {
      const pane = await drawn(draw);
      if (field !== null) {
        const input = pane.field(field);
        input.focus();
        await press("x");
      }
      const typed = field === null ? null : pane.field(field).value;
      await pointer(pane.remove());
      const asks = () => pane.remove().hasAttribute(ESCAPE_FIRST);
      assert.ok(asks(), "the first tap asks");
      await pane.back();
      assert.deepEqual([asks(), pane.closed()], [false, 0]);
      // A light's name is saved as its field is left, and this room answers nothing.
      if (name === "light") assert.deepEqual((pane.sent as { put: Partial<Light>[] }[]).map((op) => op.put[0]!.label), ["Torchx"]);
      else if (field !== null) assert.equal(pane.field(field).value, typed);
      await pane.back();
      assert.equal(pane.closed(), 1);
    });
  }

  for (const [name, { draw }] of Object.entries(PANES)) {
    test(`Escape closes the ${name} pane, and ${name === "stairs" ? "lets go of its control" : "leaves the focus where it was"}`, async () => {
      const pane = await drawn(draw);
      pane.remove().focus();
      await press("Escape");
      assert.equal(pane.closed(), 1);
      assertFocus(name === "stairs" ? page.body : pane.remove());
    });

    test(`an Escape that is a dialog's or another field's leaves the ${name} pane open`, async () => {
      const pane = await drawn(draw);
      const field = page.createElement("input");
      page.body.appendChild(field);
      field.focus();
      await press("Escape");
      page.body.removeChild(field);
      const dialog = page.createElement("div");
      dialog.setAttribute("aria-modal", "true");
      page.body.appendChild(dialog);
      await press("Escape");
      assert.equal(pane.closed(), 0);
      page.body.removeChild(dialog);
      await press("Escape");
      assert.equal(pane.closed(), 1);
    });
  }

  test("leave a trap's pane that hides while the map picks for it", async () => {
    const pane = await drawn((onClose) => trapPane(onClose, true));
    await press("Escape");
    await pane.back();
    assert.equal(pane.closed(), 0);
  });

  test("goes through usePaneBack in every pane with something that asks", () => {
    const text = (f: string) => readFileSync(`client/features/${f}`, "utf8");
    const files = namesUnder("client/features").filter((f) => f.endsWith(".tsx"));
    const framed = (f: string) => text(f).includes("<MapPane ");
    const asking = files.filter((f) => (text(f).includes("data-map-pane=") || framed(f)) && text(f).includes("<Remove"));
    assert.deepEqual(asking.sort(), ["builder/LabelPane.tsx", "builder/LinkPane.tsx", "builder/WingPane.tsx", "lights/LightPane.tsx", "pins/PinPane.tsx", "traps/TrapPane.tsx"]);
    const taking = new Set(asking.map((f) => (framed(f) ? "builder/MapPane.tsx" : f)));
    assert.deepEqual([...taking].filter((f) => !/\busePaneBack\(/.test(text(f))), []);
    assert.deepEqual([...taking, ...asking].filter((f) => /\buseBackClose\(/.test(text(f))), []);
  });
});
