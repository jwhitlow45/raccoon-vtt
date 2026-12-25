import { assertFocus, fakeWindow, page, place, pointer, press, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import type { RoomState } from "#shared/model.ts";
import { DM, member, room, token } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { ViewAsButton, viewAsSlot } = await import("./viewAs.tsx");

/*
 * A phone's list of players, in a sheet. The menu a computer opens draws in
 * a pop-up alone (components/Popover.tsx usePopoverContext), so the sheet has
 * a list of its own, with the same keys.
 */

// The test page has no layout, so nothing scrolls.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible" }) });
const phone = (on: boolean) => Object.defineProperty(fakeWindow, "innerWidth", { value: on ? 390 : 1280, configurable: true, writable: true });

let leave = () => {};
afterEach(() => {
  leave();
  phone(false);
});

/** The button of a token of two players, Ana and Ben, on a phone. */
async function drawn() {
  phone(true);
  const base = room();
  const t = token("t", { kind: "pc", ownerIds: ["p2", "p1"] });
  const view: RoomState = { ...base, tokens: { t }, members: { ...base.members, p1: { ...member("p1"), name: "Ana" }, p2: { ...member("p2"), name: "Ben" } } };
  const store = createStore(() => ({ view, you: DM, roomId: "r1", connection: "open", pending: [], local: { selectedIds: [], multi: false } }));
  const scope = new RoomScope();
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(ViewAsButton, { token: t }) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
  };
  const opener = at.root.querySelector("button")!;
  const sheet = () => page.querySelector("dialog");
  return { opener, sheet, viewed: () => scope.get(viewAsSlot).store.getState().target, row: (name: string) => sheet()?.querySelectorAll("button").find((b) => b.textContent === name) ?? null };
}

describe("a phone's list of a token's players", () => {
  test("opens in a sheet with the first name under the focus, and the arrows, Home and End move between them", async () => {
    const r = await drawn();
    assert.equal(r.opener.getAttribute("aria-haspopup"), "dialog");
    await pointer(r.opener);
    assert.ok(r.sheet(), "the sheet stands");
    assertFocus(r.row("Ana"), "as the sheet opens");
    await press("ArrowDown");
    assertFocus(r.row("Ben"), "Down");
    await press("ArrowDown");
    assertFocus(r.row("Ana"), "Down past the last");
    await press("ArrowUp");
    assertFocus(r.row("Ben"), "Up past the first");
    await press("Home");
    assertFocus(r.row("Ana"), "Home");
    await press("End");
    assertFocus(r.row("Ben"), "End");
  });

  test("Enter on a name shuts the sheet and opens that player's view, which gives the focus back to the button", async () => {
    const r = await drawn();
    await pointer(r.opener);
    await press("ArrowDown");
    await press("Enter");
    assert.equal(r.sheet(), null);
    assert.equal(r.viewed()?.memberId, "p2");
    assert.ok(r.viewed()?.returnFocus === (r.opener as unknown), "back to the button that opened the list");
  });
});
