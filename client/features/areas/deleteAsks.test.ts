import { place, pointer, settled, type PageElement } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { onPlayerUndoStack } from "#shared/protocol.ts";
import { DM, P1, room, template } from "#shared/testutil.ts";
import { LocalServer } from "../../dev/localServer.ts";
import { createRoomStore } from "../../state/store.ts";
import { FakeClock } from "../../state/testing.ts";

/*
 * Delete on a placed area, in the Area tool's row and in the Areas panel. The
 * DM's Undo brings an area back, so theirs acts at the first press. A player
 * has no Undo for one, so theirs asks first.
 */

Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

const { createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { AreaOptions } = await import("./AreaOptions.tsx");
const { default: AreasPanel } = await import("./AreasPanel.tsx");
const { areaSlot } = await import("./store.ts");
const { OptionsFrameContext } = await import("../measure/controls.tsx");

const ended: (() => void)[] = [];
afterEach(() => {
  for (const end of ended.splice(0)) end();
});

/** Room's frame, with room for every control in the row. */
const WIDE = { room: 4000, arrangement: "row", popover: {}, line: null, tucked: false, covered: false, show() {}, raise() {}, task() {}, rowless() {}, describe() {}, toolButton: () => null };
const PLACES = {
  row: (role: "dm" | "player") => h(OptionsFrameContext.Provider, { value: WIDE as never }, h(AreaOptions, { role })),
  panel: () => h(AreasPanel, { close: () => {} } as never),
};

async function drawn(where: keyof typeof PLACES, role: "dm" | "player") {
  const you = role === "dm" ? DM : P1;
  const state = room();
  state.templates.a1 = template("a1", { ownerId: you.memberId });
  const store = createRoomStore({ roomId: "R1", you, clock: new FakeClock(), random: () => 0.5, clientId: "c1" });
  store.applySnapshot(new LocalServer(state, you).hello({ resumeFrom: store.prepareHello().resumeFrom }));
  const scope = new RoomScope();
  scope.get(areaSlot).store.setState({ selectedId: "a1" });
  const sent: unknown[] = [];
  const actions = { dispatch: (op: unknown) => (sent.push(op), 1), newId: () => "new", sendEph: () => {} };
  const at = place();
  const root = createRoot(at.root as never);
  ended.push(() => {
    root.unmount();
    at.remove();
  });
  root.render(h(RoomProvider, { store: store.store, actions: actions as never, ui: store.ui, assets: { url: () => "" } as never, children: h(RoomScopeProvider, { scope, children: PLACES[where](role) }) }));
  await settled();
  const bin = () => {
    const all = at.root.querySelectorAll("button").filter((b: PageElement) => /^Delete\b/.test(b.getAttribute("aria-label") ?? b.textContent) && b.getAttribute("tabindex") !== "-1");
    assert.equal(all.length, 1, `one Delete in the ${where}`);
    return all[0]!;
  };
  return { sent, bin };
}

const GONE = [{ t: "template.delete", templateId: "a1" }];

for (const where of ["row", "panel"] as const) {
  test(`the DM's Delete in the ${where} takes the area at the first press, as their Undo brings it back`, async () => {
    const { sent, bin } = await drawn(where, "dm");
    await pointer(bin());
    assert.deepEqual(sent, GONE);
  });

  test(`a player's Delete in the ${where} asks, and only a second press that had time to read it takes their area`, async () => {
    assert.equal(onPlayerUndoStack(GONE[0] as never), false, "a player's Undo holds no area");
    const { sent, bin } = await drawn(where, "player");
    await pointer(bin(), { at: performance.now() });
    const asked = performance.now();
    assert.deepEqual(sent, [], "the first press asks");
    assert.match(bin().getAttribute("aria-label") ?? "", /^Delete.*\?$/);
    await pointer(bin(), { at: asked + PRESS_AGAIN_MS / 2 });
    assert.deepEqual(sent, [], "the end of a double tap is no answer");
    await pointer(bin(), { at: asked + PRESS_AGAIN_MS + 50 });
    assert.deepEqual(sent, GONE);
  });
}
