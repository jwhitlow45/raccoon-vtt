import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { LEAVE_PLAYERS_ASK } from "#shared/limits.ts";
import type { RoomState } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { member, room, scene } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

const { createElement } = await import("react");
const { live, LiveNode } = await import("../../components/testing/live.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { SceneDeletePart } = await import("./SceneDelete.tsx");

// What a question that takes the focus reads it by.
Object.assign(globalThis, { HTMLElement: LiveNode, document: { activeElement: null, body: null, querySelectorAll: () => [] } });

const SCENES = {
  crypt: scene("crypt", { name: "Crypt", floor: { of: "crypt", level: 0, name: "Ground floor" } }),
  attic: scene("attic", { name: "Crypt", floor: { of: "crypt", level: 1, name: "Attic", height: 10 } }),
  hall: scene("hall", { name: "Hall", order: 1 }),
};

/** The end of the Crypt's settings, with the players in the Hall, and another device that moves them. */
function settings() {
  const at = (playerSceneId: string): RoomState => {
    const state = room({ members: { dm1: member("dm1", "dm") }, scenes: SCENES });
    state.meta.playerSceneId = playerSceneId;
    return state;
  };
  const store = createStore(() => ({ view: at("hall"), sceneId: "crypt", roomId: "r1" }));
  const sent: ClientOp[] = [];
  const views: string[] = [];
  const page = live(
    createElement(RoomScopeProvider, {
      scope: new RoomScope(),
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: (op: ClientOp) => sent.push(op), switchScene: (id: string) => views.push(id) } as never,
        ui: {} as never,
        children: createElement(SceneDeletePart, { scene: SCENES.crypt, scenes: [SCENES.crypt, SCENES.hall] }),
      }),
    }),
  );
  const button = (name: string) => page.page.body.all().find((n) => n.type === "button" && n.words.startsWith(name));
  const last = () => page.page.body.all().filter((n) => n.type === "button").at(-1)!;
  return {
    sent,
    views,
    words: () => page.page.body.words,
    ask: () => page.click(button("Delete scene")!, performance.now()),
    arrive: (sceneId: string) => page.settled(() => store.setState({ view: at(sceneId) })),
    /** The red answer, pressed long after its question came up. With `meanwhile`, the players are there before the page has drawn it, and the press is the old question's. */
    answer: (meanwhile?: string) => {
      const press = last().props.onClick as (e: unknown) => void;
      page.settled(() => {
        if (meanwhile) store.setState({ view: at(meanwhile) });
        press({ timeStamp: performance.now() + PRESS_AGAIN_MS + 100, currentTarget: last(), target: last(), preventDefault() {}, stopPropagation() {} });
      });
    },
    unmount: () => page.unmount(),
  };
}

describe("a scene's delete and the players' map", () => {
  test("goes without a word on the players while they are elsewhere", () => {
    const s = settings();
    s.ask();
    assert.ok(!s.words().includes(LEAVE_PLAYERS_ASK));
    s.answer();
    assert.deepEqual([s.sent, s.views], [[{ t: "scene.delete", sceneId: "crypt" }], ["hall"]]);
    s.unmount();
  });

  for (const floor of ["crypt", "attic"]) {
    test(`an answer that read nothing of the players takes no map from them once they are on ${floor}`, () => {
      const s = settings();
      s.ask();
      s.answer(floor);
      assert.deepEqual([s.sent, s.views], [[], []], "nothing goes, and the DM's view stays");
      s.ask();
      assert.ok(s.words().includes(LEAVE_PLAYERS_ASK), "the next question names them");
      s.answer();
      assert.deepEqual(s.sent, [{ t: "scene.delete", sceneId: "crypt", leavePlayers: true }]);
      s.unmount();
    });
  }

  test("players who left while it asked are not in the delete any more", () => {
    const s = settings();
    s.arrive("crypt");
    s.ask();
    s.answer("hall");
    assert.deepEqual(s.sent, [{ t: "scene.delete", sceneId: "crypt" }]);
    s.unmount();
  });
});
