import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomReload } from "./roomReload.ts";

/*
 * What a Reload button in a room waits for. Inside View as a player the
 * reload takes the DM's own page too, so the button asks the DM's room
 * behind the view: the preview's own queue is always empty, and a press
 * that read it lost the DM's changes without a word.
 */

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { useRoomReload } = await import("./roomReload.ts");
const { RoomProvider } = await import("./view.ts");
const { PreviewContext } = await import("../features/dm/previewContext.ts");
const { RoomLoadNotice } = await import("../panels/Panels.tsx");
const { SrdLoadFailed } = await import("../features/monsters/SrdLoadFailed.tsx");

type Held = { pending: number; idsSettling?: number; connection: string; viewingAs?: boolean };
const store = (s: Held) => createStore(() => ({ roomId: "r1", you: null, ...s, pending: Array.from({ length: s.pending }, () => ({})) })) as never;

/** Draws in a room, or in a player's view over the DM's room. */
function draw(node: ReturnType<typeof createElement>, here: Held, dmRoom?: Held): string {
  const room = createElement(RoomProvider, { store: store(here), actions: {} as never, ui: {} as never, assets: { url: () => "" } as never, children: node });
  return renderToStaticMarkup(dmRoom ? createElement(PreviewContext.Provider, { value: { kind: "member", memberId: "p1", name: "Ana", dmRoom: store(dmRoom) }, children: room }) : room);
}

function asked(here: Held, dmRoom?: Held): RoomReload {
  let seen: RoomReload | null = null;
  const Probe = () => {
    seen = useRoomReload();
    return null;
  };
  draw(createElement(Probe), here, dmRoom);
  return seen!;
}

const EMPTY = { pending: 0, connection: "open" };
const NOTE = /The page comes back in your DM view\./;

describe("what a room's Reload waits for", () => {
  test("in the DM's own room: its queued edits, the creates that wait on their ids, its connection and an open view", () => {
    assert.deepEqual(asked({ pending: 2, idsSettling: 1, connection: "reconnecting", viewingAs: true }), { pending: 3, connection: "reconnecting", viewingAs: true, leavesView: false });
  });

  test("inside View as a player: the same of the DM's room behind it, which the open view itself never holds", () => {
    assert.deepEqual(asked(EMPTY, { pending: 1, idsSettling: 1, connection: "offline", viewingAs: true }), { pending: 2, connection: "offline", viewingAs: false, leavesView: true });
    assert.deepEqual(asked({ ...EMPTY, connection: "offline" }, { ...EMPTY, idsSettling: 0, viewingAs: true }), { pending: 0, connection: "open", viewingAs: false, leavesView: true });
  });

  test("each notice inside the view says before the press where the page comes back, and none outside it does", () => {
    const panel = createElement(RoomLoadNotice, { failure: "failed", retry: () => {}, subject: "This panel", reopen: {} });
    const srd = createElement(SrdLoadFailed, { what: "The monster list" });
    for (const node of [panel, srd]) {
      assert.match(draw(node, EMPTY, EMPTY), NOTE);
      assert.doesNotMatch(draw(node, EMPTY), NOTE);
    }
    const broken = createElement(RoomLoadNotice, { failure: "error", retry: () => {}, subject: "This panel", reopen: {} });
    assert.doesNotMatch(draw(broken, EMPTY, EMPTY), NOTE, "its Retry reloads nothing");
  });
});
