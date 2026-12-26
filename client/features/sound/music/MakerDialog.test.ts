import { page, place, pointer, press, settled, type PageElement } from "../../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Playlist } from "#shared/sound.ts";
import { DM, room } from "#shared/testutil.ts";

/* The playlist maker has two questions, about its changes in the foot and about the whole playlist in the page. Only one stands at a time. */

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../../state/scope.ts");
const { default: MakerDialog } = await import("./MakerDialog.tsx");
const { draftOf, makerSlot, openMaker } = await import("./open.ts");

Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible", width: "0px" }) });

const HARBOR: Playlist = { id: "p1", rev: 1, name: "Harbor", sounds: [], repeat: "all", fade: 0 } as Playlist;

let leave = () => {};
afterEach(() => leave());

/** The maker open on a stored playlist with one change in it. */
async function maker() {
  const store = createStore(() => ({ view: { ...room(), playlists: { p1: HARBOR } }, roomId: "r1", you: DM, connection: "open", sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }));
  const scope = new RoomScope();
  const sent: unknown[] = [];
  openMaker(scope.get(makerSlot), { ...draftOf(HARBOR), shuffle: true }, null);
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: store as never, actions: { dispatch: (op: unknown) => sent.push(op), newId: () => "n" } as never, ui: { holdReload() {}, notify() {} } as never, assets: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(MakerDialog) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    scope.dispose();
    leave = () => {};
  };
  const button = (words: RegExp) => page.querySelectorAll("button").findLast((b) => words.test(b.getAttribute("aria-label") ?? b.textContent)) as PageElement;
  return { sent, button, open: () => scope.get(makerSlot).getState().draft !== null, asks: () => ["Delete Harbor?", "Throw away your changes?"].filter((q) => page.querySelector("dialog")!.textContent.includes(q)) };
}

describe("the playlist maker's two questions", () => {
  test("Cancel, the cross and Escape mean no to its Delete first, and only the next one asks about the changes", async () => {
    for (const out of [
      (m: Awaited<ReturnType<typeof maker>>) => pointer(m.button(/^Cancel$/)),
      (m: Awaited<ReturnType<typeof maker>>) => pointer(m.button(/^Close/)),
      async (m: Awaited<ReturnType<typeof maker>>) => {
        m.button(/^Close/).focus();
        await press("Escape");
      },
    ]) {
      const m = await maker();
      await pointer(m.button(/^Delete playlist/));
      assert.deepEqual(m.asks(), ["Delete Harbor?"]);
      await out(m);
      assert.deepEqual([m.asks(), m.open()], [[], true]);
      await out(m);
      assert.deepEqual([m.asks(), m.open(), m.sent], [["Throw away your changes?"], true, []]);
      leave();
    }
  });

  test("its Delete takes the question about the changes back", async () => {
    const m = await maker();
    await pointer(m.button(/^Cancel$/));
    assert.deepEqual(m.asks(), ["Throw away your changes?"]);
    await pointer(m.button(/^Delete playlist/));
    assert.deepEqual([m.asks(), m.open()], [["Delete Harbor?"], true]);
  });
});
