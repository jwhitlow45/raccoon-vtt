import { assertFocus, page, place, settled } from "../../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import { projectState } from "#shared/project.ts";
import { castTable, character, P1 } from "#shared/testutil.ts";
import { optionSlot } from "../optionState.ts";

/*
 * The block that asks the DM for saves closes by itself once its ask has
 * arrived, seconds after the press on a slow line. The focus it held goes
 * back to the row's Ask for saves, and a field used meanwhile keeps it.
 */

Object.defineProperty(globalThis, "ResizeObserver", { value: class { observe() {} disconnect() {} }, configurable: true });

const { createElement, createRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../../state/scope.ts");
const { RowCast } = await import("./CastBlock.tsx");

for (const [where, elsewhere] of [["the row's button", false], ["the field", true]] as const) {
  test(`a block that closes ${elsewhere ? "while a field has the focus leaves it there" : "with the focus inside gives it back to the row's button"}`, async () => {
    const state = castTable();
    state.characters["thorn-c"] = character("thorn-c", { name: "Thorn", ownerIds: ["p1"], level: 5 });
    const view = projectState(state, P1, { sceneId: "s1" }) as unknown as RoomState;
    const store = createStore(() => ({ view, roomId: "r1", connection: "open", you: P1, sceneId: "s1", local: { selectedIds: ["g1"], multi: false }, ephemeral: { drags: {} } }));
    const scope = new RoomScope();
    const options = scope.get(optionSlot);
    options.setState({ cast: { key: "c:thorn-c", creature: { characterId: "thorn-c" }, spell: "Fireball", opened: 1 }, castFocused: 1 });
    const at = place();
    const opener = page.createElement("button");
    const field = page.createElement("input");
    for (const el of [opener, field]) page.body.appendChild(el);
    const root = createRoot(at.root as never);
    const dice = { view, you: P1, srd: { monsters: null, rolls: null } };
    const askRef = createRef<HTMLButtonElement>();
    askRef.current = opener as never;
    const block = createElement(RowCast, { dice: dice as never, creatureKey: "c:thorn-c", creature: { characterId: "thorn-c" }, name: "Thorn", blocked: null, named: null, rowSlot: null, opener: askRef, blockHere: true });
    root.render(createElement(RoomProvider, { store: store as never, actions: { dispatch: () => 1, newId: () => "x" } as never, ui: { notify() {} } as never, assets: { url: () => "" } as never, children: createElement(RoomScopeProvider, { scope, children: block }) }));
    await settled();
    try {
      const cancel = at.root.querySelectorAll("button").find((b) => b.textContent === "Cancel");
      assert.ok(cancel, "setup: the block shows");
      cancel.focus();
      if (elsewhere) field.focus();
      options.setState({ cast: null });
      await settled();
      assert.equal(at.root.querySelectorAll("button").length, 0, "setup: the block is gone");
      assertFocus(elsewhere ? field : opener, where);
    } finally {
      root.unmount();
      await settled();
      at.remove();
      for (const el of [opener, field]) page.body.removeChild(el);
    }
  });
}
