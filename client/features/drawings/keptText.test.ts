import { place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Op } from "#shared/protocol.ts";
import { room } from "#shared/testutil.ts";
import type { ToolContext, ToolPointer } from "../tools.ts";
import { drawSlot, pickDrawMode, textSpot } from "./store.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { drawTool, TEXT_KEPT } = await import("./DrawTool.tsx");
const { DrawTextHold, TEXT_UNTIL } = await import("./hold.ts");

/* Words typed with Draw's Text used to go as another tool or drawing tool was taken. Add and Cancel alone end them now. */

function table(playersDraw: "all" | "none" = "all") {
  const scope = new RoomScope();
  const view = room();
  view.meta.settings = { ...view.meta.settings, playersDraw } as never;
  const state = { view, floorView: view, sceneId: "s1", you: { role: "player", memberId: "p1" }, local: { tool: "draw", selectedIds: [], multi: false } };
  const store = createStore(() => state);
  const sent: Op[] = [];
  const said: string[] = [];
  const ui = { notify: (text: string) => said.push(text), setTool: (tool: string) => store.setState((s) => ({ local: { ...s.local, tool } })) };
  const ctx = (sceneId: string) => ({ scope, role: "player", scene: { id: sceneId }, getState: store.getState, camera: () => ({ x: 0, y: 0, scale: 50 }), ui, actions: { newId: () => "new", dispatch: (op: Op) => sent.push(op) } }) as unknown as ToolContext;
  let now = ctx("s1");
  const draw = scope.get(drawSlot).store;
  drawTool.activate!(now);
  return {
    scope,
    store,
    draw,
    sent,
    said,
    tap(x: number, y: number) {
      const p = { world: { x, y }, screen: { x: x * 50, y: y * 50 } } as unknown as ToolPointer;
      drawTool.pointer!.down!(p, now);
      drawTool.pointer!.up!(p, now);
    },
    type: (text: string) => draw.setState({ text }),
    /** The Select tool is taken, or Draw again. */
    take(tool: string) {
      ui.setTool(tool);
      if (tool === "draw") drawTool.activate!(now);
      else drawTool.deactivate!(now);
    },
    go(sceneId: string) {
      const was = now;
      store.setState({ sceneId });
      now = ctx(sceneId);
      drawTool.deactivate!(was);
      drawTool.activate!(now);
    },
    spot: () => textSpot(draw.getState(), store.getState().sceneId),
  };
}

describe("words typed with Draw's Text", () => {
  test("are there again at their spot after another tool, which says that the map does not have them", () => {
    const t = table();
    pickDrawMode(t.scope, "text");
    t.tap(3, 4);
    t.type("Trapdoor here");
    t.take("select");
    assert.deepEqual([t.sent.length, t.said], [0, [TEXT_KEPT]]);
    t.take("draw");
    assert.deepEqual([t.spot(), t.draw.getState().text], [{ sceneId: "s1", x: 3, y: 4 }, "Trapdoor here"]);
  });

  test("and after another drawing tool, whose taps leave them alone", () => {
    const t = table();
    pickDrawMode(t.scope, "text");
    t.tap(3, 4);
    t.type("Trapdoor here");
    pickDrawMode(t.scope, "polygon");
    assert.equal(t.spot(), null, "the field is Text's alone");
    t.tap(1, 1);
    pickDrawMode(t.scope, "text");
    assert.deepEqual([t.spot(), t.draw.getState().text, t.draw.getState().draft], [{ sceneId: "s1", x: 3, y: 4 }, "Trapdoor here", null]);
  });

  test("go to the spot tapped last, on another scene too", () => {
    const t = table();
    pickDrawMode(t.scope, "text");
    t.tap(3, 4);
    t.type("Trapdoor here");
    t.tap(6, 7);
    assert.deepEqual([t.spot(), t.draw.getState().text], [{ sceneId: "s1", x: 6, y: 7 }, "Trapdoor here"]);
    t.go("s2");
    assert.equal(t.spot(), null, "never at the other scene's spot");
    assert.deepEqual(t.said, [], "Draw is still open and says it in its own line");
    t.tap(1, 2);
    assert.deepEqual([t.spot(), t.draw.getState().text], [{ sceneId: "s2", x: 1, y: 2 }, "Trapdoor here"]);
  });

  test("a spot with no words goes with the tool, in silence", () => {
    const t = table();
    pickDrawMode(t.scope, "text");
    t.tap(3, 4);
    t.type("  ");
    t.take("select");
    assert.deepEqual([t.said, t.draw.getState().textAt, t.draw.getState().text], [[], null, ""]);
  });

  test("hold the page's own reload from beside the page, but not once the DM turned drawing off", async () => {
    const t = table();
    const at = place();
    const root = createRoot(at.root as never);
    const holds = new Map<symbol, unknown>();
    const ui = { holdReload: (key: symbol, what: unknown) => void (what === null ? holds.delete(key) : holds.set(key, what)) };
    root.render(createElement(RoomProvider, { store: t.store as never, actions: {} as never, ui: ui as never, children: createElement(RoomScopeProvider, { scope: t.scope, children: createElement(DrawTextHold) }) }));
    await settled();
    assert.equal(holds.size, 0);
    pickDrawMode(t.scope, "text");
    t.tap(3, 4);
    t.type("Trapdoor here");
    t.take("select");
    await settled();
    assert.deepEqual([...holds.values()], [{ until: TEXT_UNTIL }]);
    const off = structuredClone(t.store.getState().view);
    off.meta.settings = { ...off.meta.settings, playersDraw: "none" } as never;
    t.store.setState({ view: off, floorView: off });
    await settled();
    assert.equal(holds.size, 0);
    root.unmount();
  });
});
