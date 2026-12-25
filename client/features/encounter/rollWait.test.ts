import { page, place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import { projectState } from "#shared/project.ts";
import { actor, DM, entry, room, token } from "#shared/testutil.ts";

/*
 * A row's Roll adds the creature's own bonus, which may still be on its way:
 * a press does nothing until it is there, so the button shows and says that
 * it waits.
 */

// The SRD's tables never arrive here.
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!/\/shared\/srd\/(?:monsters|rolls)\.ts$/.test(url)) return result;
    const source = Buffer.from(result.source as Uint8Array).toString();
    const stalled = source.replace(/import\("\.\/\w+\.json", \{ with: \{ type: "json" \} \}\)/, "new Promise(() => {})");
    assert.ok(stalled !== source, "the table no longer loads by an import of its own");
    return { ...result, source: stalled };
  },
});
// The test page draws nothing, so it measures no letters.
Object.assign(Object.getPrototypeOf(page.createElement("canvas")) as object, { getContext: () => null });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SHOW_DELAY_MS } = await import("../../components/Loading.tsx");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { EntryRow } = await import("./Row.tsx");

test("a row's Roll that waits for its creature's stat block shows a spinner in its word's place and says so", async () => {
  const state = room({ tokens: { g: token("g", { name: "Goblin", actor: { inline: actor({ srdId: "goblin-warrior" }) } }) } });
  state.encounter = { rev: 0, round: 1, activeEntryId: null, entries: [entry("e", { tokenId: "g", value: null })] };
  const view = projectState(state, DM, { sceneId: "s1" });
  const store = createStore(() => ({ view, you: DM, roomId: "r1", sceneId: "s1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  const nothing = () => {};
  const row = createElement(EntryRow, { entry: view.encounter!.entries[0]!, active: false, role: "dm", mine: false, expanded: false, picking: false, selected: false, onExpand: nothing, onShow: nothing, onShowToken: nothing, drag: null, linePx: 600, rowRef: nothing });
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: nothing } as never,
      ui: { notify: nothing } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement("ol", null, row) }),
    }),
  );
  try {
    await settled();
    const roll = () => at.root.querySelectorAll("button").find((b) => b.getAttribute("aria-label") === "Roll Initiative for Goblin")!;
    const seen = () => [...roll().querySelectorAll("[data-words]")].filter((w) => !w.closest("[data-kept]")).map((w) => w.textContent);
    assert.equal(roll().getAttribute("aria-busy"), "true");
    assert.deepEqual(seen(), ["Roll"], "a wait too short to see changes nothing");
    await new Promise((later) => setTimeout(later, SHOW_DELAY_MS + 50));
    await settled();
    assert.deepEqual(seen(), [], "the word stands beside the spinner");
    assert.ok(roll().querySelector("svg, [data-spinner]"), "no spinner");
    await new Promise((later) => setTimeout(later, 400));
    await settled();
    assert.ok(at.root.querySelectorAll('[role="status"]').some((s) => s.textContent === "Loading Goblin's stat block"), "no word of the wait to a screen reader");
  } finally {
    root.unmount();
    at.remove();
  }
});
