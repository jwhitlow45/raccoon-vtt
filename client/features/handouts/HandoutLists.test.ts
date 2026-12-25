import { page, place, pointer, press, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { Handout, HandoutDoc, RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { DM, room } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";
import type { OnAnswer } from "../../state/types.ts";

/*
 * The DM panel's handouts pressed as a finger presses them: a row stays
 * where it was with its Show and Hide in one button, and the second tap of
 * a double tap reaches nothing (D-261223-138).
 */

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { HandoutLists } = await import("./HandoutLists.tsx");
const { recentHandoutsSlot } = await import("./recent.ts");

const doc = (id: string, title: string): HandoutDoc => ({ id, title, pages: [{ assetId: `a-${id}`, widthPx: 100, heightPx: 100 }], createdAt: "2026-11-01T00:00:00Z" }) as never;
const shown = (id: string, of: string, title: string, shownAt: string): Handout => ({ id, title, docId: of, pages: [{ assetId: `a-${of}`, widthPx: 100, heightPx: 100 }], to: "all", shownAt }) as never;

const DOCS = { d1: doc("d1", "Map"), d2: doc("d2", "Letter"), d3: doc("d3", "Portrait") };

const ends: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
  mock.restoreAll();
});

async function mount(handouts: Record<string, Handout>, recent: string[] = []) {
  // One clock for a press and for the guard. React stamps an event that has no time of its own by Date.now.
  let clock = 1_000;
  mock.method(performance, "now", () => clock);
  mock.method(Date, "now", () => clock);
  const at = place();
  const root = createRoot(at.root as never);
  const scope = new RoomScope();
  scope.get(recentHandoutsSlot).setState({ roomId: "r1", entries: recent.map((id, i) => ({ kind: "doc", docId: id, title: DOCS[id as "d1"].title, to: "all", at: 100 - i })) as never });
  const sent: { op: ClientOp; answer?: OnAnswer }[] = [];
  let ids = 0;
  const store = createStore(() => ({ view: room({ handouts }) as RoomState, roomId: "r1", connection: "open", you: DM, sceneId: "s1", pending: [], local: { selectedIds: [], multi: false } }));
  const draw = async (next: Record<string, Handout>) => {
    root.render(
      createElement(RoomProvider, {
        store: store as never,
        actions: { newId: () => `new${++ids}`, dispatch: (op: ClientOp, how?: { onAnswer?: OnAnswer }) => sent.push({ op, answer: how?.onAnswer }) } as never,
        ui: { notify: () => {} } as never,
        assets: { url: () => "x.png" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement(HandoutLists, { members: {}, docs: DOCS, handouts: next, onView: () => {} }) }),
      }),
    );
    await settled();
  };
  await draw(handouts);
  ends.push(async () => {
    root.unmount();
    await settled();
    at.remove();
  });
  const rows = (list: string) => (at.root.querySelectorAll("ul").find((ul) => ul.getAttribute("aria-label") === list)?.children ?? []).map((li) => li.querySelectorAll("button").at(-1)!);
  /** A tap `after` the last one. */
  const tap = async (on: PageElement | undefined, after: number) => {
    assert.ok(on, "the button is there to tap");
    clock += after;
    await pointer(on, { focuses: false, at: clock });
  };
  /** Where the room search lands for one handout's Hide (features/search/catalog/dm.ts TWINS), by the button's name. */
  const landsHide = (id: string) => [...at.root.querySelectorAll("button")].filter((el) => el.getAttribute("data-search-page") === `hide:${id}`).map((el) => el.getAttribute("aria-label"));
  /** Where it lands for an anchor: a list's title, or a button by its name. */
  const lands = (anchor: string) =>
    [...at.root.querySelectorAll("h3"), ...at.root.querySelectorAll("button")].filter((el) => el.getAttribute("data-search") === anchor).map((el) => el.getAttribute("aria-label") ?? el.textContent);
  return { draw, rows, tap, sent, lands, landsHide, wait: (ms: number) => void (clock += ms), names: (list: string) => rows(list).map((b) => b.getAttribute("aria-label")) };
}

describe("the DM panel's handouts under a finger", () => {
  test("Hide leaves its row where it was, with Show in the same button, and a double tap hides one", async () => {
    const both = { h1: shown("h1", "d1", "Map", "2026-11-03T00:02:00Z"), h2: shown("h2", "d2", "Letter", "2026-11-03T00:01:00Z") };
    const t = await mount(both);
    assert.deepEqual(t.names("Handouts showing"), ["Hide Map", "Hide Letter"]);
    const [first] = t.rows("Handouts showing");
    await t.tap(first, 1_000);
    assert.deepEqual(t.sent.map((s) => s.op), [{ t: "handout.close", handoutId: "h1" }]);
    await t.draw({ h2: both.h2 });
    assert.deepEqual(t.names("Handouts showing"), ["Show Map to the party", "Hide Letter"]);
    assert.ok(t.rows("Handouts showing")[0] === first, "the button was drawn anew");
    await t.tap(first, 250);
    assert.equal(t.sent.length, 1, "the second tap of a double tap showed it again");
    await t.tap(first, PRESS_AGAIN_MS);
    assert.equal(t.sent.length, 2);
    assert.equal(t.sent[1]!.op.t, "handout.show");
  });

  test("Show leaves its row among the recent ones, with Hide in the same button", async () => {
    const t = await mount({}, ["d1", "d2", "d3"]);
    assert.deepEqual(t.names("Recent handouts"), ["Show Map to the party", "Show Letter to the party", "Show Portrait to the party"]);
    const [, second] = t.rows("Recent handouts");
    await t.tap(second, 1_000);
    assert.equal(second!.getAttribute("aria-busy"), "true");
    await t.tap(second, 1_000);
    assert.equal(t.sent.length, 1, "a busy row sent twice");
    const op = t.sent[0]!.op as { handout: { id: string } };
    t.sent[0]!.answer?.("taken", null as never);
    await t.draw({ [op.handout.id]: shown(op.handout.id, "d2", "Letter", "2026-11-03T00:01:00Z") });
    assert.deepEqual(t.names("Handouts showing"), [], "it went to the other list, and the rows under it moved up");
    assert.deepEqual(t.names("Recent handouts"), ["Show Map to the party", "Hide Letter", "Show Portrait to the party"]);
    assert.ok(t.rows("Recent handouts")[1] === second, "the button was drawn anew");
    await t.tap(second, 250);
    assert.equal(t.sent.length, 1, "the second tap of a double tap hid it again");
  });

  test("the search's Shift+Enter comes to the very handout's Hide, and for Show again to the list's title, never to a button that shows", async () => {
    const t = await mount({ h1: shown("h1", "d1", "Map", "2026-11-03T00:02:00Z"), h2: shown("h2", "d2", "Letter", "2026-11-03T00:01:00Z") }, ["d3"]);
    assert.deepEqual([t.landsHide("h1"), t.landsHide("h2")], [["Hide Map"], ["Hide Letter"]]);
    assert.deepEqual(t.lands("dm.handouts.recent"), ["Recent handouts"]);
    assert.equal(t.rows("Recent handouts")[0]!.getAttribute("data-search-page"), null);
  });

  test("each Hide lands on its own row where both handouts showing were shown again from the list below", async () => {
    const t = await mount({}, ["d1", "d2"]);
    const showing: Record<string, Handout> = {};
    for (const [i, of, title] of [[0, "d1", "Map"], [1, "d2", "Letter"]] as const) {
      await t.tap(t.rows("Recent handouts")[i], 1_000);
      const { id } = (t.sent.at(-1)!.op as unknown as { handout: { id: string } }).handout;
      t.sent.at(-1)!.answer?.("taken", null as never);
      showing[id] = shown(id, of, title, `2026-11-03T00:0${i}:00Z`);
      await t.draw({ ...showing });
    }
    assert.deepEqual(t.names("Handouts showing"), []);
    assert.deepEqual(Object.keys(showing).map((id) => t.landsHide(id)), [["Hide Map"], ["Hide Letter"]]);
  });

  test("Hide lands on that row too while the list above still holds the place of one that was hidden", async () => {
    const one = shown("h1", "d1", "Map", "2026-11-02T00:00:00Z");
    const t = await mount({ h1: one }, ["d1", "d2"]);
    await t.tap(t.rows("Handouts showing")[0], 1_000);
    await t.draw({});
    assert.deepEqual(t.names("Handouts showing"), ["Show Map to the party"], "the hidden one's row stays, with Show in it");
    await t.tap(t.rows("Recent handouts")[0], 1_000);
    const { id } = (t.sent.at(-1)!.op as unknown as { handout: { id: string } }).handout;
    t.sent.at(-1)!.answer?.("taken", null as never);
    await t.draw({ [id]: shown(id, "d2", "Letter", "2026-11-03T00:00:00Z") });
    assert.deepEqual([t.landsHide(id), t.landsHide("h1")], [["Hide Letter"], []]);
  });

  test("a row that another device's showing moved takes no tap for a moment", async () => {
    const t = await mount({}, ["d1", "d2", "d3"]);
    await t.draw({ h9: shown("h9", "d1", "Map", "2026-11-03T00:01:00Z") });
    assert.deepEqual(t.names("Recent handouts"), ["Show Letter to the party", "Show Portrait to the party"]);
    await t.tap(t.rows("Recent handouts")[0], 100);
    assert.equal(t.sent.length, 0, "Letter came up under a tap meant for Map");
    await t.tap(t.rows("Recent handouts")[0], PRESS_AGAIN_MS);
    assert.equal(t.sent.length, 1);
  });

  test("by keys, Tab to the next row and Enter counts at once", async () => {
    const both = { h1: shown("h1", "d1", "Map", "2026-11-03T00:02:00Z"), h2: shown("h2", "d2", "Letter", "2026-11-03T00:01:00Z") };
    const t = await mount(both);
    t.rows("Handouts showing")[0]!.focus();
    await press("Enter");
    await t.draw({ h2: both.h2 });
    t.wait(100);
    // Past the next row's picture to its button.
    await press("Tab");
    await press("Tab");
    assert.equal(page.activeElement.getAttribute("aria-label"), "Hide Letter");
    await press("Enter");
    assert.deepEqual(t.sent.map((s) => (s.op as { handoutId?: string }).handoutId), ["h1", "h2"]);
  });
});
