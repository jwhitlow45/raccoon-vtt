import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { ClientOp } from "#shared/protocol.ts";
import type { RoomState, Scene } from "#shared/model.ts";
import { member, room, scene } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

const { createElement } = await import("react");
const { live, LiveNode } = await import("../../components/testing/live.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { SceneList } = await import("./SceneList.tsx");

// What the list reads the focus by.
Object.assign(globalThis, { HTMLElement: LiveNode, document: { activeElement: null, body: null, querySelectorAll: () => [] } });

type Page = ReturnType<typeof live>;
const button = (page: Page, name: string) => page.page.body.all().find((n) => n.type === "button" && (n.props["aria-label"] ?? n.words) === name)!;

/** The scene list with the players in the Hall, and `change` for what another DM does to its scenes. */
function list(scenes: Scene[]) {
  const sent: ClientOp[] = [];
  const at = (next: Scene[]): RoomState => {
    const state = room({ members: { dm1: member("dm1", "dm") }, scenes: Object.fromEntries(next.map((s) => [s.id, s])) });
    state.meta.playerSceneId = "hall";
    return state;
  };
  const store = createStore(() => ({ view: at(scenes), confirmed: null, roomId: "r1", sceneId: "hall", connection: "open", pending: [] }));
  const draw = (next: Scene[]) =>
    createElement(RoomScopeProvider, {
      scope: new RoomScope(),
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "id" } as never,
        ui: { notify() {}, holdReload() {} } as never,
        assets: { url: () => "" } as never,
        children: createElement(SceneList, { scenes: next, viewingId: "hall", playerSceneId: "hall" }),
      }),
    });
  const page = live(draw(scenes));
  return { page, sent, change: (next: Scene[]) => (page.settled(() => store.setState({ view: at(next) })), page.show(draw(next))) };
}

const hall = scene("hall", { name: "Hall" });

describe("a folder's new name", () => {
  test("is not saved by a press from before another folder took that name", () => {
    const filed = (more: Scene[] = []) => [hall, scene("crypt", { name: "Crypt", order: 1, folder: "Act one" }), ...more];
    const renames = (sent: ClientOp[]) => sent.filter((op) => op.t !== "room.setPlayerScene").length;
    const field = (page: Page) => page.page.body.all().find((n) => n.type === "input")!;
    const d = list(filed());
    d.page.click(button(d.page, "Rename folder Act one"), performance.now());
    d.page.type(field(d.page), "Act two");
    d.change(filed([scene("keep", { name: "Keep", order: 2, folder: "Act two" })]));
    assert.match(d.page.page.body.words, /Act two already exists/);
    const changed = performance.now();
    d.page.click(button(d.page, "Save"), changed + 200);
    assert.equal(renames(d.sent), 0);
    d.page.click(button(d.page, "Save"), changed + PRESS_AGAIN_MS + 50);
    assert.ok(renames(d.sent) > 0);
    d.page.unmount();
  });

  test("is saved at once after another DM moves the folders about", () => {
    const [one, two] = [scene("crypt", { name: "Crypt", order: 1, folder: "Act one" }), scene("keep", { name: "Keep", order: 2, folder: "Act two" })];
    const d = list([hall, one, two]);
    d.page.click(button(d.page, "Rename folder Act one"), performance.now());
    d.page.type(d.page.page.body.all().find((n) => n.type === "input")!, "Prologue");
    const typed = performance.now();
    d.change([hall, { ...two, order: 1 }, { ...one, order: 2 }]);
    d.page.click(button(d.page, "Save"), typed + PRESS_AGAIN_MS);
    assert.ok(d.sent.length > 0);
    d.page.unmount();
  });

  test("is there again half typed once the folder is folded and opened", () => {
    const d = list([hall, scene("crypt", { name: "Crypt", order: 1, folder: "Act one" })]);
    const field = () => d.page.page.body.all().find((n) => n.type === "input");
    const fold = () => d.page.page.body.all().find((n) => n.type === "button" && n.props["aria-expanded"] !== undefined && n.words.startsWith("Act one"))!;
    d.page.click(button(d.page, "Rename folder Act one"), performance.now());
    d.page.type(field()!, "Act tw");
    d.page.click(fold(), performance.now());
    assert.equal(fold().props["aria-expanded"], false);
    d.page.click(fold(), performance.now());
    assert.equal(field()?.props.value, "Act tw");
    d.page.unmount();
  });
});
