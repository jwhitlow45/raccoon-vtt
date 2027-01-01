import { PageElement, PageInput, place, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { LEAVE_PLAYERS_ASK } from "#shared/limits.ts";
import type { RoomState } from "#shared/model.ts";
import { pressValue } from "#shared/presses.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { member, room, scene } from "#shared/testutil.ts";
import { PRESS_AGAIN_MS } from "../../lib/pressAgain.ts";

const { createElement, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { lostWith, SceneDeleteDialog, useSceneDelete } = await import("./SceneDelete.tsx");

// The test page has no layout.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible", getPropertyValue: () => "" }), HTMLInputElement: PageInput });
Object.assign(PageElement.prototype, { scrollIntoView() {} });

const SCENES = {
  crypt: scene("crypt", { name: "Crypt", floor: { of: "crypt", level: 0, name: "Ground floor" } }),
  attic: scene("attic", { name: "Crypt", floor: { of: "crypt", level: 1, name: "Attic", height: 10 } }),
  hall: scene("hall", { name: "Hall", order: 1 }),
};

/** The floors the question counted, as the delete names them. */
const expect = pressValue(room({ scenes: SCENES }), { t: "scene.delete", sceneId: "crypt" });

/** What the Crypt's three dots do with its Delete, without their menu. */
function Deletes(props: { scenes: readonly (typeof SCENES.crypt)[] }) {
  const deletion = useSceneDelete(SCENES.crypt, props.scenes, true);
  const [asked, setAsked] = useState(false);
  return [
    createElement("button", { key: "asks", onClick: () => setAsked(true) }, "Delete scene…"),
    createElement("p", { key: "why" }, deletion.blocked),
    asked ? createElement(SceneDeleteDialog, { key: "question", scene: SCENES.crypt, deletion, onClose: () => setAsked(false) }) : null,
  ];
}

/** The Crypt's Delete, with the players in the Hall, and another device that moves them. */
async function menu(scenes = [SCENES.crypt, SCENES.hall]) {
  const at = (playerSceneId: string): { view: RoomState; sceneId: string; roomId: string } => {
    const view = room({ members: { dm1: member("dm1", "dm") }, scenes: SCENES });
    view.meta.playerSceneId = playerSceneId;
    return { view, sceneId: "crypt", roomId: "r1" };
  };
  const store = createStore(() => at("hall"));
  const sent: ClientOp[] = [];
  const views: string[] = [];
  const spot = place();
  const root = createRoot(spot.root as never);
  root.render(
    createElement(RoomScopeProvider, {
      scope: new RoomScope(),
      children: createElement(RoomProvider, {
        store: store as never,
        actions: { dispatch: (op: ClientOp) => sent.push(op), switchScene: (id: string) => views.push(id) } as never,
        ui: { holdReload() {} } as never,
        children: createElement(Deletes, { scenes }),
      }),
    }),
  );
  await settled();
  const button = (name: string) => ([...document.querySelectorAll("button")] as unknown as PageElement[]).filter((b) => b.textContent === name).at(-1)!;
  return {
    sent,
    views,
    words: () => document.body.textContent!,
    ask: () => pointer(button("Delete scene…"), { at: performance.now() }),
    async arrive(sceneId: string) {
      store.setState(at(sceneId));
      await settled();
    },
    /** The red answer, pressed long after its question came up. With `meanwhile`, the players are there before the page has drawn it, and the press is the old question's. */
    async answer(meanwhile?: string) {
      const lands = () => {
        if (meanwhile) store.setState(at(meanwhile));
        return null;
      };
      await pointer(button("Delete scene"), { at: performance.now() + PRESS_AGAIN_MS + 100, lands });
    },
    leave() {
      root.unmount();
      spot.remove();
    },
  };
}

describe("a scene's delete and the players' map", () => {
  test("goes without a word on the players while they are elsewhere, and says that every floor goes", async () => {
    const m = await menu();
    await m.ask();
    assert.ok(!m.words().includes(LEAVE_PLAYERS_ASK));
    assert.ok(m.words().includes("Delete Crypt and its 2 floors?") && m.words().includes("Removes every floor with its tokens, drawings, build and fog too."));
    await m.answer();
    assert.deepEqual([m.sent, m.views], [[{ t: "scene.delete", sceneId: "crypt", expect }], ["hall"]]);
    m.leave();
  });

  for (const floor of ["crypt", "attic"]) {
    test(`an answer that read nothing of the players takes no map from them once they are on ${floor}`, async () => {
      const m = await menu();
      await m.ask();
      await m.answer(floor);
      assert.deepEqual([m.sent, m.views], [[], []], "nothing goes, and the DM's view stays");
      assert.ok(m.words().includes(LEAVE_PLAYERS_ASK), "the question names them now");
      await m.answer();
      assert.deepEqual(m.sent, [{ t: "scene.delete", sceneId: "crypt", leavePlayers: true, expect }]);
      m.leave();
    });
  }

  test("players who left while it asked are not in the delete any more", async () => {
    const m = await menu();
    await m.arrive("crypt");
    await m.ask();
    await m.answer("hall");
    assert.deepEqual(m.sent, [{ t: "scene.delete", sceneId: "crypt", expect }]);
    m.leave();
  });

  test("the room's only scene says why it stays, and one without floors what goes with it", async () => {
    const m = await menu([SCENES.crypt]);
    assert.ok(m.words().includes("The last scene cannot be deleted."));
    m.leave();
    assert.equal(lostWith(1), "Removes its tokens, drawings, build and fog too.");
  });
});
