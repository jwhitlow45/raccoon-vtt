import { place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import { room } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { default: JournalPanel } = await import("./JournalPanel.tsx");
const { journalSlot } = await import("./store.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");

const WHY = "There is no scene to pin it to yet. Make one in Scenes.";

/** An open page of the DM's, with this scene on the screen: its Pin to the map, and whether the page says why it is off. */
async function shows(sceneId: string | null) {
  const page = { id: "p1", rev: 1, title: "Rumors", access: "all", blocks: [{ id: "b1", text: "The ford is guarded." }] };
  const scope = new RoomScope();
  scope.get(journalSlot).setState({ pageId: "p1" });
  const store = createStore<object>(() => ({ view: { ...room(), journal: { p1: page } }, you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId }));
  const at = place();
  const root = createRoot(at.root as never);
  const panel = createElement(JournalPanel, { shown: true, close() {} } as never);
  root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, assets: {} as never, children: createElement(RoomScopeProvider, { scope, children: panel }) }));
  await settled();
  const pin = at.root.querySelectorAll("button").find((b) => b.textContent.startsWith("Pin to the map"))!;
  const found = { off: pin.getAttribute("aria-disabled") === "true", heard: pin.textContent.endsWith(WHY), said: at.root.querySelectorAll("p").some((p) => p.textContent === WHY) };
  root.unmount();
  at.remove();
  return found;
}

test("Pin to the map is off where no scene shows, and the page says so in the words the button is off with", async () => {
  assert.deepEqual(await shows(null), { off: true, heard: true, said: true });
  assert.deepEqual(await shows("s1"), { off: false, heard: false, said: false });
});
