import { assertFocus, page, place, pointer, press, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, mock, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM, room } from "#shared/testutil.ts";

/*
 * The X-card in the Menu and on the pause screen, pressed for real. It is a
 * safety tool: one press opens it, one press on its X sends it, and nothing
 * asks in between or makes a press wait.
 */

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { api } = await import("../../lib/api.ts");
const { XCardButton } = await import("./XCardButton.tsx");

const ends: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
  mock.restoreAll();
});

async function mount(over: boolean) {
  const at = place();
  const root = createRoot(at.root as never);
  const closed = { sheets: 0 };
  const store = createStore(() => ({ view: room(), roomId: "r1", you: DM, sceneId: "s1", connection: "open", pending: [], local: {} }));
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: {} as never,
      ui: { closePanel: () => void closed.sheets++ } as never,
      assets: {} as never,
      children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(XCardButton, { over }) }),
    }),
  );
  await settled();
  ends.push(async () => {
    root.unmount();
    await settled();
    at.remove();
  });
  const button = (name: string) => at.root.querySelectorAll("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent).startsWith(name)) ?? null;
  return { button, closed, words: () => at.root.querySelector("p") };
}

describe("the X-card's button", () => {
  test("in the Menu the open card lies over the closed one, whose place it keeps", async () => {
    const t = await mount(true);
    const closed = t.button("X-card")!;
    await pointer(closed, { focuses: false });
    assert.ok(t.button("X-card") === closed, "the closed card is still there, so nothing under it moves");
    assert.equal(closed.style.visibility, "hidden");
    await pointer(t.button("Cancel")!, { focuses: false });
    assert.notEqual(closed.style.visibility, "hidden");
  });

  for (const over of [true, false])
    test(`the closed card says what it is for and the open one what its X does, ${over ? "in the Menu" : "on the pause screen"}`, async () => {
      const t = await mount(over);
      const closed = t.button("X-card")!;
      assert.equal(closed.textContent, "X-cardSafety tool. If something isn't OK for you, ask the table to edit it out. Nobody will know who.");
      await pointer(closed, { focuses: false });
      assert.equal(t.words()?.textContent.replace("click", "tap"), "If something isn't OK for you, tap the X. A card asks everyone to edit it out. Nobody will know who.");
    });

  test("on the pause screen the card stands in the button's place", async () => {
    const t = await mount(false);
    await pointer(t.button("X-card")!, { focuses: false });
    assert.ok(t.button("X-card") === null, "the button gave way");
    assert.ok(t.button("Send the X-card"));
  });

  for (const over of [true, false])
    test(`the X sends at once, with no question and no wait, ${over ? "in the Menu" : "on the pause screen"}`, async () => {
      const sent = mock.method(api, "xcard", async () => {});
      const t = await mount(over);
      await pointer(t.button("X-card")!, { focuses: false });
      await pointer(t.button("Send the X-card")!, { focuses: false });
      assert.equal(sent.mock.callCount(), 1);
      assert.equal(t.closed.sheets, 1, "the sender's sheet closes, so the screen looks like everyone's");
      assert.ok(t.button("X-card"));
    });

  test("by keys, a second Enter reads what the X does and sends nothing", async () => {
    const sent = mock.method(api, "xcard", async () => {});
    const t = await mount(true);
    t.button("X-card")!.focus();
    await press("Enter");
    assertFocus(t.words(), "the card's words");
    await press("Enter");
    assert.equal(sent.mock.callCount(), 0);
    page.body.focus();
  });

  for (const over of [true, false])
    test(`Escape folds the card away and gives the focus back, ${over ? "in the Menu" : "on the pause screen"}`, async () => {
      const t = await mount(over);
      await pointer(t.button("X-card")!, { focuses: false });
      assertFocus(t.words(), "the card's words");
      await press("Escape");
      assert.ok(t.button("Send the X-card") === null, "the card is away");
      assertFocus(t.button("X-card"), "the X-card's button");
      page.body.focus();
    });

  test("in the Menu the focus moving on folds the card away, since it covers the line under it", async () => {
    const t = await mount(true);
    const under = place();
    const line = page.createElement("button");
    under.root.appendChild(line);
    await pointer(t.button("X-card")!, { focuses: false });
    t.button("Cancel")!.focus();
    await settled();
    assert.ok(t.button("Send the X-card"), "the card stays while the focus is in it");
    line.focus();
    await settled();
    assert.ok(t.button("Send the X-card") === null, "the card is away");
    assertFocus(line, "the line");
    page.body.focus();
    under.remove();
  });
});
