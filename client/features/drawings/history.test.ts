import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM, room } from "#shared/testutil.ts";
import { viewOf } from "../search/search.testutil.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { EMPTY_HISTORY } = await import("../../state/history.ts");
const { drawTool } = await import("./DrawTool.tsx");

test("Draw's Undo and Redo are off with nothing of one's own to take back, for the DM and a player who may draw or only erase", () => {
  const PLAYER = { role: "player", memberId: "p1" } as const;
  for (const [who, playersDraw] of [[DM, "all"], [PLAYER, "all"], [PLAYER, "none"]] as const) {
    const state = room();
    state.meta.settings = { ...state.meta.settings, playersDraw } as never;
    const view = viewOf(state, who, { sceneId: "s1" });
    const head = { id: "h1", label: "Draw a line" };
    const stack = (has: boolean) => ({ depth: has ? 1 : 0, head: has ? head : null });
    /** What of the two is off, with a step to take back or to bring back. */
    const off = (undo: boolean, redo: boolean, more: object = {}) => {
      const history = { ...EMPTY_HISTORY, ready: true, summary: { play: { undo: stack(undo), redo: stack(redo) } } };
      const store = createStore(() => ({ ...view, floorView: view.view, connection: "open", pending: [], history, ...more }));
      const value = { store, actions: {}, ui: {}, assets: { url: () => "" } } as unknown as Parameters<typeof RoomProvider>[0];
      const html = renderToStaticMarkup(createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(RoomProvider, { ...value, children: createElement(drawTool.Options!, { role: who.role }) }) }));
      return ["Undo", "Redo"].filter((name) => new RegExp(`<button(?=[^>]*aria-label="${name}")(?=[^>]*\\sdisabled="")`).test(html));
    };
    const shown = playersDraw === "all" ? ["Undo", "Redo"] : ["Undo"];
    assert.deepEqual(off(false, false), shown);
    assert.deepEqual(off(true, false), shown.slice(1));
    if (playersDraw === "all") assert.deepEqual(off(false, true), ["Undo"]);
    assert.deepEqual(off(false, false, { buildHeldSince: 1 }), shown.slice(1), "a stroke the room has not had yet is there to take back");
  }
});
