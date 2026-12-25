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
const { aboutOf } = await import("../../components/kinds/index.ts");
const { AwayRow } = await import("./AwayRow.tsx");

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });

let leave = () => {};
afterEach(() => leave());

type Asks = { about: string; lost: string; question: string };
const GOBLIN: Asks = { about: "goblin2", lost: "The token and its notes. Undo brings them back.", question: "Delete Goblin 2?" };

async function drawn(first = GOBLIN) {
  const at = place();
  const root = createRoot(at.root as never);
  const removed: unknown[] = [];
  const store = createStore(() => ({ view: { meta: { settings: {} } }, you: DM }));
  const scope = new RoomScope();
  const show = async (asks: Asks) => {
    const row = createElement(AwayRow, { ...asks, children: "Delete", shortcut: "delete", onRemove: (el: HTMLElement | null) => void removed.push(el) });
    root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: row }) }));
    await settled();
  };
  await show(first);
  leave = () => root.unmount();
  const buttons = () => at.root.querySelectorAll("button");
  return { root: at.root, removed, show, buttons, names: () => buttons().map((b) => b.textContent) };
}

/** One tap of a finger at a spot of the screen, `ms` into the page's life. */
async function tap(on: PageElement, x: number, y: number, at: number): Promise<void> {
  on.dispatchEvent(new PageEvent("click", { isTrusted: true, detail: 1, button: 0, pointerType: "touch", clientX: x, clientY: y, timeStamp: at }));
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

  test("the question closes once another thing would go, though its words are the same, and the next press asks about that one", async () => {
    const three = (ids: string[]): Asks => ({ about: aboutOf(ids), lost: "Their HP, conditions and notes go too. Characters stay.", question: "Delete 3 tokens?" });
    const r = await drawn(three(["a", "b", "c"]));
    const opener = r.buttons()[0]!;
    await pointer(opener);
    assert.deepEqual(r.names(), ["Delete\u2026", "Cancel", "Delete"]);
    await r.show(three(["a", "b", "d"]));
    assert.deepEqual(r.names(), ["Delete\u2026"], "nobody was asked about d");
    assert.equal(opener.getAttribute("aria-expanded"), "false");
    assert.ok(page.activeElement === opener, "and the focus is on the button that asks");
    await r.show(three(["a", "b", "c"]));
    assert.deepEqual(r.names(), ["Delete\u2026"], "it does not come back with the first three");
    await r.show(three(["a", "b", "d"]));
    await pointer(opener, { at: performance.now() + 2 * PRESS_AGAIN_MS });
    assert.deepEqual([r.names().length, r.removed.length], [3, 0]);
    await pointer(r.buttons().at(-1)!, { at: performance.now() + 4 * PRESS_AGAIN_MS });
    assert.equal(r.removed.length, 1);
  });

  test("new words about the same thing leave it open, to be read first", async () => {
    const r = await drawn();
    await pointer(r.buttons()[0]!);
    const asked = performance.now();
    await new Promise((later) => setTimeout(later, 60));
    await r.show({ ...GOBLIN, question: "Delete Grix?" });
    assert.match(r.root.textContent, /Delete Grix\?/);
    await pointer(r.buttons().at(-1)!, { at: asked + PRESS_AGAIN_MS + 50 });
    assert.equal(r.removed.length, 0);
    await pointer(r.buttons().at(-1)!, { at: performance.now() + PRESS_AGAIN_MS + 50 });
    assert.equal(r.removed.length, 1);
  });
});
