import { page, place, pointer, settled, type PageElement } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM, P1, room } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";
import { EMPTY_HISTORY } from "../state/history.ts";

/*
 * The question that discards a step history holds back. Nothing brings the
 * step back, and history refuses a command with no word while the connection
 * is down.
 */

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { SetupHistory } = await import("./SetupHistory.tsx");
const { BUILD_ASKING } = await import("../features/builder/ask.ts");

const LATER = 2 * PRESS_AGAIN_MS;

let leave = () => {};
afterEach(() => leave());

/** Setup history open at a held-back step, with its discard question up. */
async function asked() {
  const head = { id: "h1", label: "changing Bree's AC", retained: { scope: "play", direction: "undo", label: "1 damage to Bree", buried: false } };
  const none = { head: null, depth: 0 };
  const summary = { t: "history", epoch: "e", seq: 1, serial: 1, watermark: 0, play: { undo: none, redo: none }, setup: { undo: { head, depth: 1 }, redo: none } };
  const store = createStore<Record<string, unknown>>(() => ({ view: room(), you: DM, connection: "open", toasts: [], history: { ...EMPTY_HISTORY, summary, ready: true }, local: { selectedIds: [], multi: false } }));
  const sent: unknown[] = [];
  const send = (what: object) => sent.push(what) > 0;
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { undo: send, redo: send } as never,
      ui: { dismissToast() {}, holdReload() {} } as never,
      assets: {} as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(SetupHistory, { direction: "undo", onClose() {} }) }),
    }),
  );
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    leave = () => {};
  };
  const button = (words: string) => page.querySelectorAll("button").findLast((b) => b.textContent.startsWith(words)) as PageElement;
  await pointer(button("Discard this step"));
  const question = () => page.querySelectorAll("dialog").find((d) => d.textContent.includes("Discard this step?")) ?? null;
  assert.ok(question());
  return {
    sent,
    question,
    red: () => button("Discard step"),
    async set(state: object) {
      store.setState(state);
      await settled();
    },
  };
}

describe("the question that discards a step", () => {
  for (const [name, off, on, why] of [
    ["the connection drops", { connection: "reconnecting" }, { connection: "open" }, "Connect to use history."],
    ["the map builder waits for an answer", { buildHeldSince: 1 }, { buildHeldSince: undefined }, BUILD_ASKING],
  ] as const) {
    test(`stands with its red button off while ${name}, says why, and takes its answer after`, async () => {
      const h = await asked();
      await h.set(off);
      await pointer(h.red(), { at: performance.now() + LATER });
      assert.ok(h.question()?.textContent.includes(why), "it stands and says why");
      assert.deepEqual([h.red().getAttribute("aria-disabled"), h.sent], ["true", []]);
      await h.set(on);
      assert.ok(!h.question()!.textContent.includes(why));
      await pointer(h.red(), { at: performance.now() + LATER });
      assert.deepEqual([h.question() === null, h.sent], [true, [{ scope: "setup", expected: "h1", discard: true, control: "discard-setup-undo" }]]);
    });
  }

  test("does not come back by itself with the window, once the DM role was away", async () => {
    const h = await asked();
    await h.set({ you: P1 });
    assert.ok(h.question() === null);
    await h.set({ you: DM });
    assert.ok(page.querySelector("[data-setup-history]"), "the window is back");
    assert.ok(h.question() === null);
  });
});
