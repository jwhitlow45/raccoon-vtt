import "../../components/testing/register.ts";
import { place, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { ReactNode } from "react";
import { PREVIEW_IDS } from "#shared/protocol.ts";
import { member, room } from "#shared/testutil.ts";
import type { PreviewOf } from "./previewContext.ts";

/*
 * What of a player's page is a member's own, in View as the party, which is
 * no member (docs/design/design-v1-audience-previews.md 3): the log, which
 * the server would refuse a page of, the lists other panels make of it, and
 * the name chip.
 */

const asked: string[] = [];
Object.assign(globalThis, {
  ResizeObserver: class { observe() {} disconnect() {} },
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  fetch: async (url: unknown) => (asked.push(String(url)), new Response(JSON.stringify({ entries: [], nextBefore: null, as: "p1" }), { headers: { "content-type": "application/json" } })),
});

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createRoomStore } = await import("../../state/store.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PreviewContext } = await import("./previewContext.ts");
const { default: LogPanel } = await import("../../panels/LogPanel.tsx");
const { HpLog, useHpChanges } = await import("../encounter/HpLog.tsx");
const { RecentRolls } = await import("../dice/RecentRolls.tsx");
const { YouChip } = await import("../../pages/ChipMenus.tsx");

const ends: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
  asked.length = 0;
});

async function within(preview: PreviewOf | null, child: ReactNode): Promise<PageElement> {
  const memberId = preview?.memberId ?? "p1";
  const state = { ...room(), members: { p1: { ...member("p1"), name: "Ana" } } };
  const source = createRoomStore({ roomId: "ROOM", you: { memberId, role: "player" } });
  source.applySnapshot({ t: "snapshot", seq: 1, state, you: { memberId, role: "player", sceneId: "s1" }, watermark: 0 } as never);
  source.setConnection("open");
  const scope = new RoomScope();
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: source.store, actions: { dispatch: () => null, sendEph: () => {} } as never, ui: source.ui, assets: { url: () => "" }, children: createElement(RoomScopeProvider, { scope, children: createElement(PreviewContext.Provider, { value: preview, children: child }) }) }));
  ends.push(async () => {
    root.unmount();
    await settled();
    at.remove();
  });
  await settled();
  return at.root;
}

const PARTY: PreviewOf = { kind: "party", memberId: PREVIEW_IDS.party, name: "the party" };
const ANA: PreviewOf = { kind: "member", memberId: "p1", name: "Ana" };
const log = () => createElement(LogPanel, {} as never);

describe("the log in View as the party", () => {
  test("is one line that says who does read it, with no page asked for, no Export and no chat box", async () => {
    const at = await within(PARTY, log());
    assert.equal(at.textContent, "Players read chat, rolls and HP changes here. The party's view has no log, so view as a player to see them.");
    assert.deepEqual([at.querySelectorAll("button").length, at.querySelectorAll("textarea").length + at.querySelectorAll("input").length], [0, 0]);
    assert.deepEqual(asked, []);
  });

  test("a player's own preview keeps its log", async () => {
    const at = await within(ANA, log());
    assert.ok(!at.textContent.includes("The party's view"));
    assert.ok(at.querySelectorAll("button").length > 0);
  });
});

/*
 * Every player reads these two from the log, so their own words for having
 * nothing would tell the DM that players see no roll and no HP change.
 */
describe("the lists the log feeds in other panels", () => {
  const names = { meId: "p1", members: {}, tokens: {} } as never;
  const lists = [
    { panel: "Initiative", list: () => createElement(HpLog, { all: false, onAll() {} }), party: "Players read HP changes here. The party's view has no log, so view as a player to see them.", empty: "No HP changes yet this fight." },
    { panel: "Dice", list: () => createElement(RecentRolls, { names, me: "p1", open: null, again: () => {} }), party: "Players read rolls here. The party's view has no log, so view as a player to see them.", empty: "No rolls yet." },
  ];
  test("Initiative's folded line says no count in the party's view, and that there is none yet on a page that would know", async () => {
    const Count = () => useHpChanges() ?? "";
    assert.equal((await within(PARTY, createElement(Count))).textContent, "");
    assert.equal((await within(ANA, createElement(Count))).textContent, "None yet");
  });

  for (const { panel, list, party, empty } of lists) {
    test(`${panel}'s says the same in the party's view, sends nobody to the Log there, and keeps its own words on a page that has one`, async () => {
      const words = (await within(PARTY, list())).textContent;
      assert.ok(words.includes(party), words);
      assert.ok(!words.includes(empty) && !words.includes("Older rolls"), words);
      for (const own of [ANA, null]) {
        const kept = (await within(own, list())).textContent;
        assert.ok(kept.includes(empty) && !kept.includes("The party's view"), kept);
      }
    });
  }
});

describe("the name chip in View as the party", () => {
  const chip = (preview: PreviewOf) => within(preview, createElement(YouChip, { dot: false }));

  test("reads The party, with the preview's cream for its dot", async () => {
    const at = await chip(PARTY);
    const button = at.querySelector('[data-chip="you"]')!;
    assert.deepEqual([button.textContent, button.getAttribute("aria-label")], ["The party", "The party, your options"]);
    assert.equal(button.querySelector("span[aria-hidden]")!.style["background"], "#ffe8a3");
  });

  test("a player's reads their name and color, in a preview too", async () => {
    const button = (await chip(ANA)).querySelector('[data-chip="you"]')!;
    assert.equal(button.textContent, "Ana");
    assert.equal(button.querySelector("span[aria-hidden]")!.style["background"], "#ff0000");
  });
});
