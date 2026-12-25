import { page, place, pointer, settled } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { DM } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { CardMore } = await import("./CardParts.tsx");

let leave = () => {};
afterEach(() => leave());

async function drawn(folds: boolean) {
  const at = place();
  const root = createRoot(at.root as never);
  const store = createStore(() => ({ view: { meta: { settings: {} } }, you: DM }));
  const more = createElement(CardMore, { folds, holds: "Elevation, size, placement", children: createElement("p", null, "Elevation") });
  root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: more }) }));
  await settled();
  leave = () => root.unmount();
  return { root: at.root, line: () => at.root.querySelector("button"), held: () => at.root.querySelector("p") };
}

describe("what a token's card folds away", () => {
  test("a wide window's card folds the rest behind one line that says what is in it, and names what it opens", async () => {
    const c = await drawn(true);
    assert.equal(c.line()!.textContent, "MoreElevation, size, placement");
    assert.equal(c.line()!.parentElement!.tagName, "H2", "the first heading of a card that has no Hit Points line, right after the room's");
    assert.equal(c.line()!.getAttribute("aria-expanded"), "false");
    assert.ok(c.held() === null);
    await pointer(c.line()!);
    assert.equal(c.line()!.getAttribute("aria-expanded"), "true");
    assert.ok(c.held() !== null);
    assert.ok(page.querySelector(`[id="${c.line()!.getAttribute("aria-controls")}"]`) !== null);
  });

  test("an upright phone's open card scrolls: it all stands there, with no More", async () => {
    const c = await drawn(false);
    assert.ok(c.line() === null);
    assert.ok(c.held() !== null);
  });
});
