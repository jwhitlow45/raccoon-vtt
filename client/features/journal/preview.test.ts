import "../../components/testing/register.ts";
import { place, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import type { JournalPage, RoomState } from "#shared/model.ts";
import { member, room } from "#shared/testutil.ts";

/*
 * The Journal in a preview remembers for that look alone
 * (docs/design/design-v1-audience-previews.md 7): what was read in it and
 * the folders folded in it are gone with it, and this device's own read
 * marks and folded folders stay as they are.
 */

const stored = new Map<string, string>();
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => stored.get(k) ?? null, setItem: (k: string, v: string) => void stored.set(k, v), removeItem: (k: string) => void stored.delete(k) },
  addEventListener() {},
  removeEventListener() {},
});

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createRoomStore } = await import("../../state/store.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PreviewContext } = await import("../dm/previewContext.ts");
const { journalSlot, useJournalUnread } = await import("./store.ts");
const { default: JournalPanel } = await import("./JournalPanel.tsx");

const ends = new Set<() => Promise<void>>();
beforeEach(() => stored.clear());
afterEach(async () => {
  for (const end of ends) await end();
});

const page = (id: string, title: string, folder?: string): JournalPage => ({ id, rev: 0, order: 0, title, visibility: "all", blocks: [{ id: `${id}-1`, text: "Once." }], ...(folder ? { folder } : {}) }) as never;

/** The Journal as the page of `memberId` shows it, in a preview or on a device of their own. */
async function open(kind: "member" | "party" | null, memberId = "p1") {
  const state: RoomState = room();
  state.members = { dm1: member("dm1", "dm"), p1: { ...member("p1"), name: "Ana" } };
  state.journal = { rumors: page("rumors", "Rumors"), ford: page("ford", "The ford", "Places") };
  const you = { memberId, role: "player" as const };
  const { store, ui } = createRoomStore({ roomId: "ROOM", you });
  store.setState({ view: state, you, sceneId: "s1", connection: "open" } as never);
  const at = place();
  const root = createRoot(at.root as never);
  const shown = { unread: 0 };
  const scope = new RoomScope();
  const Count = () => ((shown.unread = useJournalUnread()), null);
  root.render(
    createElement(PreviewContext, {
      value: kind && { kind, memberId, name: "Ana" },
      children: createElement(RoomProvider, {
        store,
        actions: { dispatch: () => 1, newId: () => "x" } as never,
        ui,
        assets: { url: () => "" },
        children: createElement(RoomScopeProvider, { scope, children: [createElement(Count, { key: "count" }), createElement(JournalPanel as never, { key: "panel", close() {}, selectedTokenId: null, shown: true } as never)] }),
      }),
    }),
  );
  await settled();
  const end = async () => {
    if (!ends.delete(end)) return;
    root.unmount();
    await settled();
    at.remove();
  };
  ends.add(end);
  const find = (words: string) => at.root.querySelectorAll("button").find((b) => b.textContent.includes(words) || b.getAttribute("aria-label")?.includes(words));
  const press = async (words: string) => {
    pointer(find(words) ?? assert.fail(`no "${words}" in: ${at.root.textContent}`));
    await settled();
  };
  /** As the panel's header goes back to the list. */
  const back = async () => {
    scope.get(journalSlot).setState({ pageId: null });
    await settled();
  };
  return { press, back, unread: () => shown.unread, shows: (words: string) => find(words) !== undefined, end };
}

test("a page read in a preview is new again in the next one, and stays new on this device", async () => {
  for (const kind of ["party", "member"] as const) {
    for (const look of [1, 2]) {
      const p = await open(kind, kind === "party" ? "preview:party" : "p1");
      assert.equal(p.unread(), 2, `${kind}, look ${look}`);
      await p.press("Rumors");
      assert.equal(p.unread(), 1, "and read for the rest of this look");
      await p.end();
    }
  }
  assert.deepEqual([...stored.keys()], []);
  const own = await open(null);
  assert.equal(own.unread(), 2);
});

test("a player's own device keeps what it has read, and a preview there starts with nothing read", async () => {
  const own = await open(null);
  await own.press("Rumors");
  assert.equal(own.unread(), 1);
  await own.end();
  const again = await open(null);
  assert.equal(again.unread(), 1);
  await again.end();
  const p = await open("member");
  assert.equal(p.unread(), 2);
});

test("a folder folded in a preview stays folded for that look, and the DM's own Journal and the next look do not", async () => {
  const p = await open("party", "preview:party");
  assert.equal(p.shows("The ford"), true);
  await p.press("Places");
  assert.equal(p.shows("The ford"), false);
  await p.press("Rumors");
  await p.back();
  assert.equal(p.shows("The ford"), false, "after a page was read");
  await p.end();
  assert.deepEqual([...stored.keys()], []);
  const next = await open("party", "preview:party");
  assert.equal(next.shows("The ford"), true);
  await next.end();
  const own = await open(null);
  await own.press("Places");
  await own.end();
  const after = await open("party", "preview:party");
  assert.equal(after.shows("The ford"), false, "a preview opens as this device's Journal is folded, as every fold does");
});
