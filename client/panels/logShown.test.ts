import { page, PageEvent, place, pointer, settled } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { LogEntry } from "#shared/model.ts";
import { room } from "#shared/testutil.ts";

/** The panel of messages hidden with a phone's sheet or the side panel and shown again, on a page: it stays mounted, and opens at its newest line all the same (features/panels.ts opensAtEnd). */

// One box that scrolls, around the panel, as its sheet's body does. The page has no layout, so its height is what the test says.
Object.assign(globalThis, { getComputedStyle: (el: unknown) => ({ overflowY: el === page.body.querySelector("[data-pane-body]") ? "auto" : "visible" }) });

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { default: LogPanel } = await import("./LogPanel.tsx");

// The archive, one page back.
Object.assign(globalThis, { fetch: async () => Response.json({ entries: [8, 9, 10].map((n) => line(n)), nextBefore: "8:0" }) });

const line = (n: number): LogEntry => ({ id: `${n}:0`, at: "", kind: "chat", from: "p1", text: `Line ${n}` });

test("shown again, it is at its newest line, and a window that had parted from the live log is back on it", async () => {
  const scope = new RoomScope();
  const base = room();
  const view = (log: LogEntry[]) => ({ ...base, log });
  const first = view([11, 12, 13].map(line));
  const store = createStore(() => ({ view: first, confirmed: first, you: { memberId: "p1", role: "player" }, sceneId: "s1", roomId: "r1", connection: "open", pending: [], settled: new Map(), refusals: new Map(), local: { selectedIds: [], multi: false } }));
  const at = place();
  const reactRoot = createRoot(at.root as never);
  const draw = async (shown: boolean) => {
    reactRoot.render(
      createElement(RoomProvider, {
        store: store as never,
        actions: {} as never,
        ui: {} as never,
        assets: { url: () => "" } as never,
        children: createElement(RoomScopeProvider, { scope, children: createElement("div", { "data-pane-body": "" }, createElement(LogPanel, { selectedTokenId: null, close() {}, shown })) }),
      }),
    );
    await settled();
  };
  await draw(true);
  const body = at.root.querySelector("[data-pane-body]") as unknown as { scrollTop: number; scrollHeight: number; clientHeight: number; dispatchEvent(e: unknown): boolean };
  Object.assign(body, { scrollHeight: 3000, clientHeight: 400, scrollTop: 100 });
  await pointer(at.root.querySelectorAll("button").find((b) => b.textContent === "Show older")!);
  assert.match(at.root.textContent, /Line 8/);
  body.scrollTop = 100;
  body.dispatchEvent(new PageEvent("scroll", { bubbles: false }));
  // Hidden, the live log moves on past everything the panel holds, as after a long sleep.
  await draw(false);
  store.setState({ view: view([100, 101].map(line)) } as never);
  await settled();
  const list = () => at.root.querySelector("ol")!.getAttribute("aria-label");
  assert.equal(list(), "Log history", "the window kept the reader's old lines");
  assert.equal(body.scrollTop, 100);
  await draw(true);
  assert.equal(list(), "Log");
  assert.match(at.root.textContent, /Line 101/);
  assert.equal(body.scrollTop, 3000);
  // Drawn again while it shows, it holds the reader's place.
  body.scrollTop = 200;
  await draw(true);
  assert.equal(body.scrollTop, 200);
  reactRoot.unmount();
  await settled();
  scope.dispose();
  at.remove();
});
