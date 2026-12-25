import { place, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createStore } from "zustand/vanilla";
import { thornToken, tower } from "#shared/floorLinksTestutil.ts";
import { DM } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { SHOW_DELAY_MS } = await import("../../components/Loading.tsx");
const { MoveToFloorList } = await import("./MoveToFloor.tsx");

test("while a move waits for the server, the other floors say why they take no tap, and take one again after it", async () => {
  const thorn = thornToken({});
  const state = tower();
  const view = { ...state, tokens: { ...state.tokens, [thorn.id]: thorn } };
  const store = createStore(() => ({ view, floorView: view, you: DM, connection: "open" }));
  let answer = () => {};
  let sent = 0;
  const actions = { newId: () => "g", showFloor() {}, dispatch: (_op: object, how: { onAnswer(): void }) => ((answer = how.onAnswer), ++sent) };
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: store as never, actions: actions as never, ui: {} as never, children: createElement(RoomScopeProvider, { scope: new RoomScope(), children: createElement(MoveToFloorList, { tokens: [thorn] }) }) }));
  await settled();
  const row = (name: string) => at.root.querySelectorAll("button").find((b) => (b.textContent ?? "").startsWith(name))!;
  const upper = () => row("Upper floor");
  assert.equal(upper().getAttribute("aria-disabled"), null);

  await pointer(row("Attic"));
  assert.equal(sent, 1);
  await new Promise((go) => setTimeout(go, SHOW_DELAY_MS + 50));
  await settled();
  assert.equal(upper().getAttribute("aria-disabled"), "true");
  assert.match(upper().textContent ?? "", /Moving to Attic…/);
  await pointer(upper(), { at: performance.now() + 1_000 });
  assert.equal(sent, 1);

  answer();
  await settled();
  assert.equal(upper().getAttribute("aria-disabled"), null);
  assert.doesNotMatch(upper().textContent ?? "", /Moving to Attic/);
  root.unmount();
});
