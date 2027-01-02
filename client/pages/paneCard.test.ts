import { place, settled } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

const { createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { dockSlot, usePublishPaneBox } = await import("./fold.ts");

test("a pane that moves is told of by its box alone and never seems gone, and it is gone once it is a sheet, hidden or off the page", async () => {
  const scope = new RoomScope();
  const dock = scope.get(dockSlot);
  const seen: (string | null)[] = [];
  dock.subscribe((s, was) => s.paneCard !== was.paneCard && seen.push(s.paneCard && `${s.paneCard.of} ${s.paneCard.left} ${s.paneCard.height}`));
  const card = (left: number) => ({ kind: "card", left, top: 10, width: 296, maxHeight: 200 }) as const;
  function Pane(props: { of: string; place: Parameters<typeof usePublishPaneBox>[1] }) {
    usePublishPaneBox(props.of, props.place, 300);
    return null;
  }
  const at = place();
  const root = createRoot(at.root as never);
  const draw = async (of: string | null, pane: Parameters<typeof usePublishPaneBox>[1] = null) => {
    root.render(h(RoomScopeProvider, { scope, children: of === null ? null : h(Pane, { of, place: pane }) }));
    await settled();
    return seen.splice(0);
  };
  try {
    assert.deepEqual(await draw("a", card(1)), ["a 1 200"]);
    assert.deepEqual(await draw("a", card(2)), ["a 2 200"]);
    assert.deepEqual(await draw("a", card(2)), []);
    assert.deepEqual(await draw("b", card(2)), ["b 2 200"]);
    assert.deepEqual(await draw("b", { kind: "sheet" }), [null]);
    assert.deepEqual(await draw("b", card(3)), ["b 3 200"]);
    assert.deepEqual(await draw("b", null), [null]);
    assert.deepEqual(await draw("b", card(3)), ["b 3 200"]);
    assert.deepEqual(await draw(null), [null]);
  } finally {
    root.unmount();
    at.remove();
  }
});
