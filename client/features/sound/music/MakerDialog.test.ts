import { page, place, pointer, press, settled, type PageElement } from "../../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Playlist } from "#shared/sound.ts";
import { DM, room } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../../lib/pressAgain.ts";

/* The playlist maker has two questions, about its changes in the foot and about the whole playlist in the page. Only one stands at a time. */

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../../state/scope.ts");
const { default: MakerDialog } = await import("./MakerDialog.tsx");
const { draftOf, makerSlot, openMaker } = await import("./open.ts");
const { escapeStepsSlot } = await import("../../../lib/escape.ts");

Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible", width: "0px" }) });

const HARBOR: Playlist = { id: "p1", rev: 1, name: "Harbor", sounds: [], repeat: "all", fade: 0 } as Playlist;

let leave = () => {};
afterEach(() => leave());

/** The maker open on a stored playlist, with one change in it or none. */
async function maker(changed = true) {
  const store = createStore(() => ({ view: { ...room(), playlists: { p1: HARBOR } }, roomId: "r1", you: DM, connection: "open", sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }));
  const scope = new RoomScope();
  const sent: unknown[] = [];
  openMaker(scope.get(makerSlot), { ...draftOf(HARBOR), ...(changed ? { shuffle: true } : null) }, null);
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
  return { sent, scope, button, open: () => scope.get(makerSlot).getState().draft !== null, asks: () => ["Delete Harbor?", "Throw away your changes?"].filter((q) => page.querySelector("dialog")!.textContent.includes(q)) };
}

/**
 * The ways out of the maker's own. Its question has a Cancel too, which
 * stands in the page and not in the foot. Escape comes with the focus outside
 * the question, which takes the key itself while it has the focus.
 */
const WAYS_OUT: Record<string, (m: Awaited<ReturnType<typeof maker>>) => Promise<void>> = {
  Cancel: () => pointer(page.querySelector("footer")!.querySelectorAll("button").find((b) => b.textContent === "Cancel")!),
  "the cross": (m) => pointer(m.button(/^Close/)),
  "a tap beside it": () => pointer(page.querySelector("dialog")!, { focuses: false }),
  Escape: async (m) => {
    m.button(/^Close/).focus();
    await press("Escape");
  },
};

describe("the playlist maker's two questions", () => {
  for (const [way, out] of Object.entries(WAYS_OUT)) {
    test(`with nothing changed ${way} means no to its Delete too, and the next one closes it`, async () => {
      const m = await maker(false);
      await pointer(m.button(/^Delete playlist/));
      assert.deepEqual(m.asks(), ["Delete Harbor?"]);
      await out(m);
      assert.deepEqual([m.asks(), m.open()], [[], true], "one way out answers one question");
      await out(m);
      assert.deepEqual([m.open(), m.sent], [false, []]);
    });
  }

  test("with nothing changed and nothing asked in it, it closes at once, and a question outside it stays", async () => {
    for (const out of Object.values(WAYS_OUT)) {
      const m = await maker(false);
      let taken = 0;
      m.scope.get(escapeStepsSlot).add({ el: page.body as never, cancel: () => void (taken += 1) });
      await out(m);
      assert.deepEqual([m.open(), taken], [false, 0]);
      leave();
    }
  });

  test("Cancel, the cross, a tap beside it and Escape mean no to its Delete first, and only the next one asks about the changes", async () => {
    for (const out of Object.values(WAYS_OUT)) {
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

  test("a double press on Cancel, or on the cross, leaves the question about the changes to be read, and a later one means no", async () => {
    for (const out of [WAYS_OUT["Cancel"]!, WAYS_OUT["the cross"]!]) {
      const m = await maker();
      await out(m);
      await pointer(m.button(/^Close/));
      assert.deepEqual([m.asks(), m.open()], [["Throw away your changes?"], true], "the second half of the double press");
      await new Promise((done) => setTimeout(done, PRESS_AGAIN_MS + 20));
      await pointer(m.button(/^Close/));
      assert.deepEqual([m.asks(), m.open()], [[], true]);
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
