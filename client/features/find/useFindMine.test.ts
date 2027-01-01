import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { room, scene, token } from "#shared/testutil.ts";
import { fitSlot } from "../../canvas/fitSlot.ts";

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { useFindMine } = await import("./useFindMine.ts");

/** P1's page with their tokens, and what each press found, showed and framed. */
function page(state: ReturnType<typeof room>, sceneId = "s1") {
  const s = { view: state, you: { role: "player", memberId: "p1" }, sceneId, toasts: [] };
  const out = { found: [] as string[], floors: [] as string[], framed: [] as string[], said: [] as string[] };
  const ui = { bring: (id: string) => out.found.push(id), notify: (text: string) => out.said.push(text) };
  const actions = {
    showFloor: (floor: string) => {
      out.floors.push(floor);
      s.sceneId = floor;
    },
  };
  const scope = new RoomScope();
  scope.get(fitSlot).show = (at) => void out.framed.push(at);
  const store = createStore(() => s);
  /** A control drawn afresh, as a menu's body is each time it opens, and pressed once. */
  const press = () => {
    let find = () => {};
    const Control = () => {
      find = useFindMine();
      return null;
    };
    renderToStaticMarkup(createElement(RoomProvider, { store: store as never, actions: actions as never, ui: ui as never, assets: {} as never, children: createElement(RoomScopeProvider, { scope, children: createElement(Control) }) }));
    find();
  };
  return { out, press };
}

describe("what a press of Find my token does, from wherever", () => {
  test("the bar, the menu and the search share one cycle: each goes on from the token the last press found", () => {
    const state = room();
    state.tokens.a = token("a", { ownerIds: ["p1"], kind: "pc" });
    state.tokens.b = token("b", { ownerIds: ["p1"], kind: "npc" });
    state.tokens.other = token("other", { ownerIds: ["p2"] });
    const { out, press } = page(state);
    for (let i = 0; i < 4; i++) press();
    assert.deepEqual(out.found, ["a", "b", "a", "b"]);
    assert.deepEqual(out.framed, ["s1", "s1", "s1", "s1"]);
    assert.deepEqual([out.floors, out.said], [[], []]);
  });

  test("a token on another floor shows that floor, and is framed there", () => {
    const state = room({ scenes: { s1: scene("s1", { floor: { level: 0, name: "Ground floor" } }), up: scene("up", { floor: { level: 1, name: "Upper floor" } }) } });
    state.tokens.a = token("a", { ownerIds: ["p1"], sceneId: "up" });
    const { out, press } = page(state);
    press();
    assert.deepEqual([out.found, out.floors, out.framed], [["a"], ["up"], ["up"]]);
  });
});
