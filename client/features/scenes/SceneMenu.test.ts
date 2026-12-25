import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import { room, scene } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { live } = await import("../../components/testing/live.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { useThumbnail } = await import("./SceneMenu.tsx");
const { thumbsSlot } = await import("./thumbs.ts");

test("Updated is said while the scene's menu is open, and the next menu offers the update again", async () => {
  const crypt = scene("crypt", { name: "Crypt" });
  const scope = new RoomScope();
  // The picture is drawn at once.
  scope.get(thumbsSlot).inFlight.set("crypt", Promise.resolve());
  const store = createStore(() => ({ view: room({ scenes: { crypt } }), roomId: "r1", sceneId: "crypt", connection: "open", pending: [] }));
  let now: ReturnType<typeof useThumbnail>;
  const Line = (props: { open: boolean }) => ((now = useThumbnail(crypt, true, props.open)), null);
  const menu = (open: boolean) =>
    createElement(RoomScopeProvider, { scope, children: createElement(RoomProvider, { store: store as never, actions: {} as never, ui: { notify() {} } as never, assets: {} as never, children: createElement(Line, { open }) }) });
  const page = live(menu(true));
  await now!.run();
  page.settled(() => {});
  assert.equal(now!.done, true);
  page.show(menu(false));
  page.show(menu(true));
  assert.equal(now!.done, false);
  page.unmount();
});
