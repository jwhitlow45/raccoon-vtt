import "../../components/testing/register.ts";
import { page, PageEvent, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { actor, character, P1, room } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { flushSync } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ROSE_ATTR } = await import("../../components/rowsInPlace.ts");
const { LifeNotice } = await import("./LifeNotice.tsx");

/** P1's page with every named character dying, over a map that takes focus. */
function drawn(...names: string[]) {
  const view = room({ characters: Object.fromEntries(names.map((name) => [name, character(name, { name, ownerIds: ["p1"], actor: actor({ life: "dying" }) })])) });
  const s = { view, confirmed: view, you: P1, roomId: "R1", sceneId: "s1", connection: "open", pending: [] };
  const store = { getState: () => s, getInitialState: () => s, subscribe: () => () => {} };
  const map = page.createElement("div");
  map.setAttribute("data-focus-page", "");
  map.setAttribute("tabindex", "-1");
  const box = page.createElement("div");
  page.body.appendChild(map);
  page.body.appendChild(box);
  const root = createRoot(box as unknown as Element);
  const children = createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, assets: {} as never, children: createElement(LifeNotice) });
  flushSync(() => root.render(createElement(RoomScopeProvider, { scope: new RoomScope(), children })));
  const ok = (name: string): PageElement | undefined => page.querySelectorAll("button").find((b) => b.getAttribute("aria-label") === `OK: ${name} is dying.`);
  return {
    /** What has focus. A failed comparison of the elements themselves would print the whole page. */
    focus: () => (page.activeElement === map ? "the map" : (page.activeElement.getAttribute("aria-label") ?? page.activeElement.nodeName)),
    /** Enter on the OK that has focus, long after it came. */
    press(name: string) {
      const button = ok(name)!;
      for (const card of page.querySelectorAll(`[${ROSE_ATTR}]`)) card.setAttribute(ROSE_ATTR, "-Infinity");
      button.focus();
      flushSync(() => button.dispatchEvent(new PageEvent("click", { isTrusted: true, detail: 0, timeStamp: performance.now(), button: 0 })));
      assert.ok(!ok(name), "OK puts the notice away");
    },
    /** As globals.css has it for a notice that waits for room: nothing in it takes focus. */
    waits(name: string) {
      Object.defineProperty(ok(name)!, "focusable", { value: false });
    },
    gone() {
      flushSync(() => root.unmount());
      page.body.removeChild(box);
      page.body.removeChild(map);
    },
  };
}

test("OK hands focus to the next notice's OK, and after the last one to the map", () => {
  const at = drawn("Moss", "Thorn");
  at.press("Moss");
  assert.equal(at.focus(), "OK: Thorn is dying.");
  at.press("Thorn");
  assert.equal(at.focus(), "the map");
  at.gone();
});

test("where the next notice waits for room, focus goes to one that shows, else to the map, and never to the page", () => {
  const two = drawn("Moss", "Thorn");
  two.waits("Thorn");
  two.press("Moss");
  assert.equal(two.focus(), "the map");
  two.gone();
  const three = drawn("Moss", "Reed", "Thorn");
  three.waits("Thorn");
  three.press("Reed");
  assert.equal(three.focus(), "OK: Moss is dying.");
  three.gone();
});
