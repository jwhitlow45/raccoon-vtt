import { page, PageElement, pointer, settled } from "../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { FunctionComponent } from "react";
import type { RoomState, Scene } from "#shared/model.ts";
import { PRESS_CHANGED, type PressOp } from "#shared/presses.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { scene } from "#shared/testutil.ts";
import { Server, Window } from "../features/edits/testing.ts";
import { PRESS_AGAIN_MS } from "../lib/pressAgain.ts";

/** Each control that names what it was pressed on (docs/design/design-v1-one-roll-once.md 2), drawn over a room that another DM changes as it is pressed (features/edits/testing.ts). */

const { createElement, useState } = await import("react");
const { button, clear, draw } = await import("../features/edits/drawing.testing.ts");
const { EndFight } = await import("../panels/TrackerPanel.tsx");
const { default: TimePanel } = await import("../features/clock/TimePanel.tsx");
const { SceneDeleteDialog, useSceneDelete } = await import("../features/scenes/SceneDelete.tsx");
const { default: FogOptions } = await import("../features/fog/Options.tsx");
const { useMovePlayers } = await import("../features/scenes/useMovePlayers.ts");

// The test page has no layout.
Object.assign(globalThis, { getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }), ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Object.assign(PageElement.prototype, { scrollIntoView() {} });
afterEach(clear);

const floor = (id: string, level: number) => scene(id, { name: "Crypt", order: 1, fogEnabled: true, floor: { of: "crypt", level, name: id } });

function table(): Server {
  const server = new Server();
  const { state } = server;
  server.state = {
    ...state,
    meta: { ...state.meta, playerSceneId: "s1", view: { follow: false, blackout: true } },
    scenes: { s1: scene("s1", { name: "Hall", fogEnabled: true }), crypt: floor("crypt", 0), attic: floor("attic", 1) },
    encounter: { rev: 1, round: 1, activeEntryId: null, entries: [], startSeq: 5 },
    clock: { id: "c1", rev: 1, t: 0, shown: true, calendar: { kind: "days" } },
  };
  server.change({ t: "fog.draft", sceneId: "s1", add: [{ id: "one", mode: "reveal", shape: { kind: "rect", x: 0, y: 0, w: 2, h: 2 } }] });
  return server;
}

function DeleteScene() {
  const deletion = useSceneDelete(floor("crypt", 0), [floor("crypt", 0), scene("s1")], false);
  const [asked, setAsked] = useState(false);
  return [createElement("button", { key: "asks", onClick: () => setAsked(true) }, "Delete…"), asked ? createElement(SceneDeleteDialog, { key: "question", scene: floor("crypt", 0), deletion, onClose: () => setAsked(false) }) : null];
}
const Moves = (reveal: boolean) =>
  function Move() {
    const { move } = useMovePlayers();
    return createElement("button", { onClick: () => void move(floor("crypt", 0), { reveal }) }, "Go");
  };

type Case = {
  op: PressOp["t"];
  drawn: FunctionComponent;
  /** The button, and the one that asks first. */
  words: readonly string[];
  /** What another DM does to the thing. */
  another(server: Server): void;
  /** The same press by another DM, and what stands once it is done. */
  same(server: Server): void;
  done(state: RoomState): boolean;
};
const add = (id: string): ClientOp => ({ t: "fog.draft", sceneId: "s1", add: [{ id, mode: "reveal", shape: { kind: "rect", x: 4, y: 4, w: 1, h: 1 } }] });
const CASES: Record<string, Case> = {
  "End the fight": {
    op: "encounter.end",
    drawn: () => createElement(EndFight, { onPress() {} }),
    words: ["End the fight", "End the fight"],
    another: (s) => void (s.change({ t: "encounter.end" }), s.change({ t: "encounter.start", entries: [] })),
    same: (s) => s.change({ t: "encounter.end" }),
    done: (s) => s.encounter == null,
  },
  "Stop the clock": {
    op: "clock.stop",
    drawn: () => createElement(TimePanel as FunctionComponent),
    words: ["Stop the clock", "Stop the clock"],
    another: (s) => void (s.change({ t: "clock.stop" }), s.change({ t: "clock.start", id: "c2", at: 0, shown: true, calendar: { kind: "days" } })),
    same: (s) => s.change({ t: "clock.stop" }),
    done: (s) => s.clock == null,
  },
  "Delete scene": {
    op: "scene.delete",
    drawn: DeleteScene,
    words: ["Delete…", "Delete scene"],
    another: (s) => void (s.state = { ...s.state, scenes: { ...s.state.scenes, loft: floor("loft", 2) } }),
    same: (s) => s.change({ t: "scene.delete", sceneId: "crypt" }),
    done: (s) => s.scenes.crypt === undefined && s.scenes.attic === undefined,
  },
  "Move players here": {
    op: "room.setPlayerScene",
    drawn: Moves(false),
    words: ["Go"],
    another: (s) => s.change({ t: "scene.update", sceneId: "attic", patch: { fogEnabled: false } }),
    same: (s) => s.change({ t: "room.setPlayerScene", sceneId: "crypt" }),
    done: (s) => s.meta.playerSceneId === "crypt" && s.meta.view.blackout,
  },
  "Show players": {
    op: "room.setPlayerScene",
    drawn: Moves(true),
    words: ["Go"],
    another: (s) => void (s.change({ t: "room.setPlayerScene", sceneId: "crypt" }), s.change({ t: "scene.update", sceneId: "crypt", patch: { fogEnabled: false } })),
    same: (s) => s.change({ t: "room.setPlayerScene", sceneId: "crypt", lift: true }),
    done: (s) => s.meta.playerSceneId === "crypt" && !s.meta.view.blackout,
  },
  "Reveal to players": {
    op: "fog.publish",
    drawn: () => createElement(FogOptions),
    words: ["Reveal"],
    another: (s) => s.change(add("two")),
    same: (s) => s.change({ t: "fog.publish", sceneId: "s1" }),
    done: (s) => s.fogDrafts.s1 === undefined,
  },
};

/** Presses the control, its question too, long enough after each to be read. `before` falls between the last finger down and what it presses. */
async function go(words: readonly string[], before?: () => void): Promise<void> {
  for (const [i, word] of words.entries()) {
    const on = page.querySelectorAll("button").filter((b) => b.textContent.startsWith(word) || b.getAttribute("aria-label")?.startsWith(word)).at(-1);
    assert.ok(on, `no ${word} among ${page.querySelectorAll("button").map((b) => b.textContent)}`);
    await pointer(on, { at: performance.now() + (i + 1) * (PRESS_AGAIN_MS + 100), lands: () => (i === words.length - 1 && before?.(), null) });
  }
}

for (const [name, press] of Object.entries(CASES)) {
  describe(name, () => {
    for (const heard of [false, true]) {
      test(`pressed on what another DM has changed ${heard ? "since it was drawn, though the page has heard" : "and the page has not heard"}, changes nothing and says so`, async () => {
        const w = new Window(table());
        await draw(w, press.drawn);
        await go(press.words, () => {
          press.another(w.server);
          if (heard) w.hear();
        });
        const was = w.server.state;
        assert.deepEqual(w.sent.map((op) => op.t), [press.op]);
        w.answerAll();
        await settled();
        assert.equal(w.server.state, was);
        assert.deepEqual(w.says(), [PRESS_CHANGED[press.op]]);
        assert.ok(!press.done(w.room.getState().view as unknown as RoomState), "the page shows that nothing came of it");
      });
    }

    test("lands where the thing stands as it was drawn, on top of this page's own unanswered changes", async () => {
      const w = new Window(table());
      await draw(w, press.drawn);
      if (press.op === "fog.publish") w.actions.dispatch(add("mine"));
      if (press.op === "room.setPlayerScene") for (const op of [{ t: "scene.update", sceneId: "attic", patch: { fogEnabled: false } }, { t: "room.setPlayerScene", sceneId: "attic" }] as const) w.actions.dispatch(op);
      await settled();
      await go(press.words);
      w.answerAll();
      await settled();
      assert.ok(press.done(w.server.state));
      assert.deepEqual(w.says(), []);
    });

    test("finds another DM's same press with no step, and with no word but for a draft, which the other DM may as well have thrown away", async () => {
      const w = new Window(table());
      await draw(w, press.drawn);
      press.same(w.server);
      const was = w.server.state;
      await go(press.words);
      w.answerAll();
      await settled();
      assert.equal(w.server.state, was);
      assert.ok(press.done(was));
      assert.deepEqual([w.sent.length, w.says()], [1, press.op === "fog.publish" ? ["Nothing to publish."] : []]);
    });
  });
}

test("a scene's sound goes out in the move, and plays where the move is the one that brings the players", async () => {
  for (const [what, before, plays] of [
    ["taken", () => {}, true],
    ["first", CASES["Move players here"]!.same, false],
    ["refused", CASES["Move players here"]!.another, false],
  ] as const) {
    const w = new Window(table());
    const loud: Scene = { ...floor("crypt", 0), sound: { music: { playlistId: "night", repeat: "all", fade: 5 }, loops: [] } };
    w.server.state = { ...w.server.state, scenes: { ...w.server.state.scenes, crypt: { ...w.server.state.scenes.crypt!, sound: loud.sound! } } };
    w.hear();
    await draw(w, () => {
      const { move } = useMovePlayers();
      return createElement("button", { onClick: () => void move(loud) }, "Go");
    });
    before(w.server);
    await pointer(button("Go")!);
    w.answer();
    assert.deepEqual(w.sent.map((op) => op.t), ["room.setPlayerScene"], what);
    assert.equal(w.server.state.playing?.music?.playlistId === "night", plays, what);
    await clear();
  }
});
