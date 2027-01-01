import { assertFocus, page, place, press, settled, type PageInput } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { ClientOp } from "#shared/protocol.ts";
import { projectState } from "#shared/project.ts";
import { DM, entry, room, token } from "#shared/testutil.ts";

/*
 * An Initiative value typed in its row: Enter saves it, and the focus stays
 * on the box for the next Tab, also while the server is asked (LPL-A11).
 */

Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.assign(Object.getPrototypeOf(page.createElement("canvas")) as object, { getContext: () => null });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { EntryRow } = await import("./Row.tsx");

test("enter in a value keeps the focus on its box, which waits for the answer without letting it go, and a value it can't read stays in the field", async () => {
  const state = room({ tokens: { g: token("g", { name: "Goblin" }) } });
  state.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [entry("e", { tokenId: "g", value: 12 })] };
  const view = projectState(state, DM, { sceneId: "s1" });
  const sent: ClientOp[] = [];
  const store = createStore<Record<string, unknown>>(() => ({ view, you: DM, roomId: "r1", sceneId: "s1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  const dispatch = (op: ClientOp) => {
    sent.push(op);
    store.setState({ pending: [{ n: 7, op }] });
    return 7;
  };
  const nothing = () => {};
  const row = createElement(EntryRow, { entry: view.encounter!.entries[0]!, active: false, role: "dm", mine: false, expanded: false, picking: false, selected: false, onExpand: nothing, onShow: nothing, onShowToken: nothing, drag: null, linePx: 600, rowRef: nothing });
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch } as never,
      ui: { notify: nothing, holdReload: () => nothing } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement("ol", null, row) }),
    }),
  );
  try {
    await settled();
    const box = () => at.root.querySelectorAll("button").find((b) => b.getAttribute("aria-label")?.startsWith("Goblin Initiative")) ?? null;
    const field = () => at.root.querySelector('input[aria-label="Goblin Initiative"]') as PageInput | null;
    const type = (text: string) => {
      field()!.setSelectionRange(0, field()!.value.length);
      field()!.typed(text);
    };
    box()!.focus();
    await press("Enter");
    assertFocus(field(), "the field");
    type("x");
    await press("Enter");
    assertFocus(field(), "the field of a value it can't read");
    assert.deepEqual(sent, []);
    type("12");
    await press("Enter");
    assertFocus(box(), "the box, whose value stays, and which the same press does not open again");
    assert.deepEqual(sent, []);
    await press("Enter");
    type("15");
    await press("Enter");
    assert.deepEqual(sent, [{ t: "encounter.setValue", entryId: "e", value: 15 }]);
    assert.equal(field(), null);
    assertFocus(box(), "the box, whose value is on its way");
    assert.equal(box()!.getAttribute("aria-busy"), "true");
    await press("Enter");
    assert.equal(field(), null, "it opens once the answer is in");
    store.setState({ pending: [] });
    await settled();
    assertFocus(box(), "the box, its value saved");
    await press("Enter");
    assertFocus(field(), "the field again");
  } finally {
    root.unmount();
    at.remove();
  }
});
