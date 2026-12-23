import { place, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";

const { createElement, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { api, ApiError } = await import("../../lib/api.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { mintErrorText, TableDisplaySection } = await import("./TableDisplay.tsx");
const { PreviewContext } = await import("./previewContext.ts");

test("Table display says on its shut line why no code came, in the words that stand in it", async () => {
  const refusal = new ApiError(409, "", "too_many_codes", null);
  const real = api.mintDisplayCode;
  api.mintDisplayCode = () => Promise.reject(refusal);
  const store = createStore<object>(() => ({ roomId: "r1", displays: 1 }));
  const Section = () => {
    const [open, setOpen] = useState(true);
    return createElement(TableDisplaySection, { fold: { open, onToggle: () => setOpen(!open) } });
  };
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, assets: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(Section) }) }));
  await settled();
  const line = () => at.root.querySelectorAll("button").find((b) => b.textContent.startsWith("Table display"))!;
  await pointer(at.root.querySelectorAll("button").find((b) => b.textContent.startsWith("Add a TV"))!);
  await settled();
  await pointer(line());
  await settled();
  assert.equal(line().textContent, `Table display${mintErrorText(refusal)}`);
  root.unmount();
  at.remove();
  api.mintDisplayCode = real;
});

test("while the DM views as a player, all three of its controls are off, and the line under the first says why", async () => {
  let asked = 0;
  const real = api.mintDisplayCode;
  api.mintDisplayCode = () => ((asked += 1), new Promise(() => {}));
  const store = createStore<object>(() => ({ roomId: "r1", displays: 1 }));
  const at = place();
  const root = createRoot(at.root as never);
  const section = createElement(PreviewContext.Provider, { value: { kind: "member", memberId: "m1", name: "Pat" } }, createElement(TableDisplaySection, { fold: { open: true, onToggle() {} } }));
  root.render(createElement(RoomProvider, { store: store as never, actions: {} as never, ui: {} as never, assets: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: section }) }));
  await settled();
  const why = "Not available while viewing as a player.";
  const [follow, ...codes] = at.root.querySelectorAll("button").filter((b) => b.getAttribute("aria-expanded") === null);
  assert.equal(follow!.textContent, `Show my view on the table display${why}`);
  assert.equal(follow!.getAttribute("aria-disabled"), "true");
  assert.deepEqual(codes.map((b) => [b.getAttribute("aria-disabled"), b.textContent.endsWith(why)]), [["true", true], ["true", true]]);
  for (const b of codes) await pointer(b);
  await settled();
  assert.equal(asked, 0);
  root.unmount();
  at.remove();
  api.mintDisplayCode = real;
});
