import { page, place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand";
import type { Character } from "#shared/model.ts";
import { EMPTY_PC_STATS } from "#shared/rules/pcStats.ts";
import { DM, character, room } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PcStatBlock } = await import("./PcStatBlock.tsx");

// The editor gives focus back to the button that opened it. A button drawn anew as Edit would leave the keyboard on the page (LP22-OPUS-2).
test("the button that adds a first stat block is the one that then says Edit", async () => {
  const at = place();
  const root = createRoot(at.root as never);
  const scope = new RoomScope();
  const draw = async (bree: Character) => {
    const view = room({ characters: { bree } });
    const store = createStore(() => ({ view, confirmed: view, roomId: "r1", connection: "open", you: DM, sceneId: "s1", pending: [], settled: new Map(), refusals: new Map(), local: { selectedIds: [], multi: false } }));
    const block = createElement(PcStatBlock, { character: bree, roll: null, fold: { open: true, onToggle() {} } });
    root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: block }) }));
    await settled();
  };
  const button = (words: string) => page.body.querySelectorAll("button").find((el) => el.textContent === words);
  try {
    const bree = character("bree", { name: "Bree" });
    await draw(bree);
    const add = button("Add a stat block");
    assert.ok(add);
    await draw({ ...bree, stats: structuredClone(EMPTY_PC_STATS) });
    assert.ok(button("Edit") === add, "Edit is a button drawn anew");
  } finally {
    root.unmount();
    await settled();
    at.remove();
  }
});
