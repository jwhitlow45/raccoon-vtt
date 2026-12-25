import "../components/testing/register.ts";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type { RoomView } from "../state/types.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { createStore } = await import("zustand");
const { RoomScope, RoomScopeProvider } = await import("../state/scope.ts");
const { RoomProvider } = await import("../state/view.ts");
const { UpdateNotice, updateWaits } = await import("./UpdateNotice.tsx");

// The notice reads the screen's height, for its compact form.
const REAL_WINDOW = Object.getOwnPropertyDescriptor(globalThis, "window");
before(() => Object.defineProperty(globalThis, "window", { configurable: true, value: { innerWidth: 390, innerHeight: 844 } }));
after(() => (REAL_WINDOW ? Object.defineProperty(globalThis, "window", REAL_WINDOW) : Reflect.deleteProperty(globalThis, "window")));

function draw(state: Partial<RoomView>): string {
  const store = createStore(() => ({ roomId: "R1", connection: "open", pending: [], idsSettling: 0, viewingAs: false, updateWaiting: true, reloadHeld: "typed", you: { memberId: "p1", role: "player" }, ...state }));
  return renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(UpdateNotice) }) }));
}

describe("the notice of a page that waits to reload for an update", () => {
  test("it says what the page waits for, with Reload now, to the DM and the players alike", () => {
    for (const role of ["dm", "player"] as const) {
      for (const held of ["typed", "upload", { until: "save or discard your encounter" }] as const) {
        const markup = draw({ reloadHeld: held, you: { memberId: "m1", role } as never });
        assert.ok(markup.includes(updateWaits(held)), updateWaits(held));
        assert.match(markup, /Reload now/);
      }
    }
  });

  test("the words are today's for a form and an upload, and the form's own where it gives some", () => {
    assert.equal(updateWaits("typed"), "RaccoonVTT was updated. This page reloads once you send or clear what you typed.");
    assert.equal(updateWaits("upload"), "RaccoonVTT was updated. This page reloads once your upload is done.");
    assert.equal(updateWaits({ until: "save or discard your encounter" }), "RaccoonVTT was updated. This page reloads once you save or discard your encounter.");
  });

  test("the box is no live region, since the announcer says the words once", () => {
    // Its button has a status of its own for the reload under way, which is empty.
    assert.doesNotMatch(draw({}), /(role="(status|alert)"|aria-live)[^>]*>[^<]/);
  });

  test("only a page that waits for a form or an upload shows it", () => {
    for (const state of [{ updateWaiting: false }, { reloadHeld: null }, { viewingAs: true }, { updateWaiting: undefined }] as Partial<RoomView>[]) assert.equal(draw(state), "", JSON.stringify(state));
  });
});
