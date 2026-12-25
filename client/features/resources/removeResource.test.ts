import { page, place, pointer, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import { expectHash } from "#shared/permissions.ts";
import { P1, character, room } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ResourceSheet } = await import("./ResourceSheet.tsx");

test("what goes with a class resource stands on its Remove's line, ahead of the button", async () => {
  const bree = character("bree", { name: "Bree", resources: [{ id: "rage", name: "Rage", max: 3, used: 1, reset: "long" }] } as never);
  const store = createStore(() => ({ view: room({ characters: { bree } }), roomId: "r1", connection: "open", you: P1, sceneId: "s1", local: { selectedIds: [], multi: false } }));
  const sent: object[] = [];
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: (op: object) => sent.push(op), newId: () => "id" } as never,
      ui: { notify() {}, holdReload: () => () => {} } as never,
      assets: { url: () => "" } as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(ResourceSheet, { character: bree, mode: { kind: "edit", id: "rage" }, opener: { current: null }, onClose() {} }) }),
    }),
  );
  await settled();
  const remove = page.querySelectorAll("button").find((b) => b.textContent.startsWith("Remove Rage")) as PageElement;
  const line = remove.parentElement!;
  assert.match(line.textContent, /^Removing it takes its count and what is spent of it\.Remove Rage/);
  await pointer(remove, { at: performance.now() });
  assert.deepEqual(sent, []);
  await pointer(remove, { at: performance.now() + 2 * PRESS_AGAIN_MS });
  assert.deepEqual(sent, [{ t: "character.update", characterId: "bree", patch: { resources: [] }, expect: { resources: expectHash(bree, "resources") } }]);
  root.unmount();
  at.remove();
});
