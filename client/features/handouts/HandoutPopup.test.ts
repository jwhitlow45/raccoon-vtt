import { place, pointer, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import type { ReactNode } from "react";
import { afterEach, describe, test } from "node:test";
import type { Handout } from "#shared/model.ts";
import { room } from "#shared/testutil.ts";

/*
 * The popup over a preview (docs/design/design-v1-audience-previews.md 6): a
 * handout the DM closes there is closed for that look alone, whoever the
 * preview is of. Kept on the device, the next look hid a handout that the
 * players still saw.
 */

const writes: string[] = [];
const kept = new Map<string, string>();
const storage = {
  getItem: (k: string) => kept.get(k) ?? null,
  setItem: (k: string, v: string) => {
    writes.push(k);
    kept.set(k, v);
  },
  removeItem: (k: string) => {
    writes.push(k);
    kept.delete(k);
  },
};
Object.assign(globalThis, { localStorage: storage, sessionStorage: storage });

// The viewer's zoom and swipes need a real page. Its close is all this test uses.
registerHooks({
  load(url, context, next) {
    if (!url.endsWith("/handouts/HandoutViewer.tsx")) return next(url, context);
    return { format: "module", shortCircuit: true, source: 'import { createElement } from "react"; export const HandoutViewer = (p) => createElement("button", { onClick: p.onClose }, "Close " + p.title);' };
  },
});

const { createElement, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { createRoomStore } = await import("../../state/store.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { PreviewContext } = await import("../dm/previewContext.ts");
const { XCardCard } = await import("../xcard/XCardButton.tsx");
const { HandoutPopup } = await import("./HandoutPopup.tsx");

const map: Handout = { id: "h1", rev: 0, assetId: "a", title: "Map of the crypt", to: "all", shownAt: "2026-10-17T19:10:00.000Z" };

const ends = new Set<() => Promise<void>>();
afterEach(async () => {
  for (const end of ends) await end();
});

async function open(memberId: string, preview: { kind: "member" | "party" | "tv"; name: string } | null, beside: () => ReactNode = () => null, scope = new RoomScope()) {
  const store = createRoomStore({ roomId: "ROOM", you: { memberId, role: "player" } });
  const snapshot = (handouts: Record<string, Handout>, seq: number) => store.applySnapshot({ t: "snapshot", seq, state: { ...room(), handouts } as never, you: { memberId, role: "player", sceneId: "s1" }, watermark: 0 });
  snapshot({}, 1);
  const at = place();
  const root = createRoot(at.root as never);
  const popup = createElement(PreviewContext.Provider, { value: preview && { memberId, ...preview }, children: [createElement(HandoutPopup, { key: "popup" }), createElement("aside", { key: "beside" }, createElement(beside))] });
  root.render(createElement(RoomProvider, { store: store.store, actions: {} as never, ui: store.ui, assets: { url: () => "/a" }, children: createElement(RoomScopeProvider, { scope, children: popup }) }));
  await settled();
  snapshot({ h1: map }, 2);
  await settled();
  const end = async () => {
    ends.delete(end);
    root.unmount();
    await settled();
    at.remove();
  };
  ends.add(end);
  return { root: at.root, close: () => pointer(closes(at.root)!), end };
}
const closes = (root: PageElement) => root.querySelector("button");

describe("a handout shown while the player has the X-card open to send it", () => {
  const named = (root: PageElement, name: string) => root.querySelectorAll("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) ?? null;

  test("waits, so the X stays in reach, and comes once they leave the card", async () => {
    const scope = new RoomScope();
    const words = { current: null };
    let leave = () => {};
    const Card = () => {
      const [on, setOn] = useState(true);
      leave = () => setOn(false);
      return on ? createElement(XCardCard, { words, onCancel: () => {}, onSent: () => {}, closeSheet: () => {} }) : null;
    };
    const t = await open("p1", null, Card, scope);
    assert.ok(named(t.root, "Send the X-card"));
    assert.ok(named(t.root, "Close Map of the crypt") === null, "it covers the X");
    leave();
    await settled();
    assert.ok(named(t.root, "Close Map of the crypt"), "it never came");
  });

  test("does not wait for a card in a panel that was hidden since", async () => {
    let seen = (_: { isIntersecting: boolean }[]) => {};
    class Watch {
      constructor(run: typeof seen) {
        seen = run;
      }
      observe() {}
      disconnect() {}
    }
    Object.assign(globalThis, { IntersectionObserver: Watch });
    try {
      const t = await open("p1", null, () => createElement(XCardCard, { words: { current: null }, onCancel: () => {}, onSent: () => {}, closeSheet: () => {} }));
      assert.ok(named(t.root, "Close Map of the crypt") === null);
      seen([{ isIntersecting: false }]);
      await settled();
      assert.ok(named(t.root, "Close Map of the crypt"));
      await t.end();
    } finally {
      delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    }
  });
});

describe("a handout closed in the popup", () => {
  test("a player's own is kept on their device", async () => {
    writes.length = 0;
    const page = await open("pat", null);
    await page.close();
    assert.equal(page.root.textContent, "");
    assert.ok(writes.some((k) => k.startsWith("rvtt.handoutsClosed.")), writes.join());
  });

  for (const [memberId, preview] of [
    ["ana", { kind: "member", name: "Ana" }],
    ["preview:party", { kind: "party", name: "the party" }],
  ] as const) {
    test(`one closed while viewing as ${preview.name} writes nothing, and shows again in the next look`, async () => {
      writes.length = 0;
      for (let look = 0; look < 2; look++) {
        const page = await open(memberId, preview);
        assert.equal(page.root.textContent, "Close Map of the crypt", `look ${look}`);
        await page.close();
        assert.equal(page.root.textContent, "", "closed in this look");
        await page.end();
      }
      assert.deepEqual(writes, []);
    });
  }
});
