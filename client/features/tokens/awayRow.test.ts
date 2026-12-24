import { page, PageEvent, place, pointer, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { AwayRow, overSpot } = await import("./AwayRow.tsx");

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

let leave = () => {};
afterEach(() => leave());

async function drawn() {
  const at = place();
  const root = createRoot(at.root as never);
  const removed: unknown[] = [];
  const store = createStore(() => ({ view: { meta: { settings: {} } }, you: DM }));
  const row = createElement(AwayRow, { children: "Delete", lost: "The token and its notes. Undo brings them back.", question: "Delete Goblin 2?", shortcut: "delete", onRemove: (el: HTMLElement | null) => void removed.push(el) });
  root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: row }) }));
  await settled();
  leave = () => root.unmount();
  const buttons = () => at.root.querySelectorAll("button");
  return { root: at.root, removed, buttons, names: () => buttons().map((b) => b.textContent) };
}

/** One tap of a finger at a spot of the screen, `ms` into the page's life. */
async function tap(on: PageElement, x: number, y: number, at: number): Promise<void> {
  on.dispatchEvent(new PageEvent("click", { detail: 1, button: 0, pointerType: "touch", clientX: x, clientY: y, timeStamp: at }));
  await settled();
}

describe("the last line of a creature's card, panel or page", () => {
  test("says what is lost before anyone asks, and Delete only opens the question under it", async () => {
    const r = await drawn();
    assert.match(r.root.textContent, /^The token and its notes\. Undo brings them back\.Delete/);
    const opener = r.buttons()[0]!;
    assert.equal(opener.getAttribute("aria-expanded"), "false");
    assert.equal(page.querySelector(`[id="${opener.getAttribute("aria-describedby")}"]`)?.textContent, "The token and its notes. Undo brings them back.");
    await pointer(opener);
    assert.deepEqual(r.removed, []);
    assert.match(r.root.textContent, /Delete Goblin 2\?/);
    assert.ok(r.buttons()[0] === opener, "Delete stands where it stood");
    assert.equal(opener.getAttribute("aria-expanded"), "true");
  });

  test("the question's own Delete removes, with the row for whoever hands the focus on, and Cancel puts the question away", async () => {
    const r = await drawn();
    await pointer(r.buttons()[0]!);
    const cancel = r.buttons().find((b) => b.textContent === "Cancel")!;
    await pointer(cancel);
    assert.equal(r.buttons().length, 1);
    await pointer(r.buttons()[0]!);
    await pointer(r.buttons().filter((b) => b.textContent.includes("Delete")).at(-1)!);
    assert.equal(r.removed.length, 1);
    assert.equal((r.removed[0] as PageElement).getAttribute("data-away-row"), "");
  });

  test("the second tap of a double tap does nothing: not on Delete again, and not on what the question brought under the finger", async () => {
    const r = await drawn();
    const opener = r.buttons()[0]!;
    const red = () => r.buttons().filter((b) => b.textContent.includes("Delete")).at(-1)!;
    const start = performance.now();
    await tap(opener, 200, 300, start);
    await tap(opener, 201, 300, start + 90);
    assert.equal(opener.getAttribute("aria-expanded"), "true", "the question stays");
    // A card that scrolled for the question, with its buttons now under the finger.
    await tap(r.buttons().find((b) => b.textContent === "Cancel")!, 204, 298, start + 120);
    assert.equal(opener.getAttribute("aria-expanded"), "true");
    await tap(red(), 204, 298, start + 140);
    assert.deepEqual(r.removed, []);
    await tap(red(), 204, 298, performance.now() + PRESS_AGAIN_MS);
    assert.equal(r.removed.length, 1, "a tap once the question could be read counts");
  });
});

test("the question's red button goes on up where it would stand on the spot its opener was pressed at", () => {
  const spot = { left: 669, top: 244, right: 776, bottom: 288 };
  // At the foot of a card held sideways the question scrolls its button to where the opener stood.
  const over = { left: 683, top: 244, right: 776, bottom: 288 };
  const up = overSpot(spot, over);
  assert.equal(up, 48);
  const moved = { ...over, top: over.top - up, bottom: over.bottom - up };
  assert.equal(overSpot(spot, moved), 0);
  assert.equal(overSpot(spot, { ...over, top: 300, bottom: 344 }), 0, "under the opener it stays");
  assert.equal(overSpot(spot, { ...over, left: 500, right: 600 }), 0, "beside it too");
});
