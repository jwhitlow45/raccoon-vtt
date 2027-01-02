import { type PageElement, PageInput, place, pointer, press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { MapPhase, Scene } from "#shared/model.ts";
import type { ClientOp, PhaseChange } from "#shared/protocol.ts";
import { PHASE_WORDS } from "#shared/reducer/phases.ts";
import { scene } from "#shared/testutil.ts";
import { USE_STILL_ONLY } from "../animmap/words.ts";
import { refusalText } from "../../state/store.ts";
import { Server, Window } from "../edits/testing.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider, useRoomView } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { PhasesSection } = await import("./PhasesSection.tsx");
const { UseStillOnly } = await import("../animmap/MapVideoRow.tsx");
const { LightSettings } = await import("../vision/VisionSettings.tsx");

/*
 * Two DMs at work on one scene's phases at once (docs/design/design-v1-two-at-once.md
 * 2): A presses in the page drawn here, and B's change reaches the room
 * before A's does or after it.
 */

Object.assign(globalThis, {
  getComputedStyle: () => ({ overflowY: "visible", width: "0px", getPropertyValue: () => "" }),
  addEventListener() {},
  removeEventListener() {},
  HTMLInputElement: PageInput,
  HTMLTextAreaElement: class {},
  HTMLSelectElement: class {},
  ResizeObserver: class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
});

let leave = () => {};
afterEach(() => {
  leave();
  leave = () => {};
});

const MAP = { assetId: "day", widthPx: 1000, heightPx: 800, cellPx: 50, originPx: { x: 0, y: 0 } };
const phase = (id: string, name: string): MapPhase => ({ id, name, assetId: id, widthPx: 1000, heightPx: 800 });
const [DAY, NIGHT, RAIN] = [phase("day", "Day"), phase("night", "Night"), phase("rain", "Rain")];
const listed = (phases: MapPhase[], shows = phases[0]!.id): Partial<Scene> => ({ map: { ...MAP, assetId: shows }, phases, phaseId: shows, phaseGrid: { refWidthPx: 1000, refHeightPx: 800, cellPx: 50, originPx: { x: 0, y: 0 } } });
const changed = (change: PhaseChange): ClientOp => ({ t: "scene.update", sceneId: "s1", patch: { phase: change } });

async function drawnFor(own: Partial<Scene>) {
  const server = new Server();
  server.state = { ...server.state, scenes: { s1: scene("s1", { name: "Village", ...own }), s2: scene("s2") }, meta: { ...server.state.meta, playerSceneId: "s2" } };
  const w = new Window(server);
  const Page = () => {
    const s1 = useRoomView((s) => s.view?.scenes.s1);
    return s1 ? createElement("div", null, createElement(PhasesSection, { scene: s1 }), createElement(LightSettings, { scene: s1 }), createElement(UseStillOnly, { scene: s1 })) : null;
  };
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: w.room as never, actions: w.actions as never, ui: w.ui as never, assets: { url: () => "/map.png" } as never, children: createElement(RoomScopeProvider, { scope: w.scope, children: createElement(Page) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    w.scope.dispose();
  };
  const all = (what: string): PageElement[] => at.root.querySelectorAll(what);
  const button = (name: string) => {
    const found = all("button").find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);
    assert.ok(found, `a button named ${name}`);
    return found;
  };
  let clock = performance.now();
  const on = {
    w,
    pressed: async (name: string) => pointer(button(name), { at: (clock += 1_000) }),
    removed: async (name: string) => {
      await on.pressed(`Remove ${name}`);
      await on.pressed(`Remove ${name}?`);
    },
    /** What is typed in the open row's name, which stands there until the field is left. */
    typed: async (text: string) => {
      const field = all("input").find((i) => i.getAttribute("aria-label") === "Phase name") as PageInput;
      field.focus();
      field.setSelectionRange(0, field.value.length);
      await type(text);
    },
    light: async (of: string, value: string) => {
      const select = all("select")[on.names().indexOf(of)]!;
      const { onChange } = reactProps(select);
      onChange({ target: { value } });
      await settled();
    },
    /** B's change reaches the room, and A's page where it is there to hear it. */
    other: async (...ops: ClientOp[]) => {
      for (const op of ops) server.change(op);
      w.hear();
      await settled();
    },
    /** What this page sent reaches the room. */
    lands: async () => (w.answerAll(), await settled()),
    names: () => (server.state.scenes.s1!.phases ?? []).map((p) => p.name),
    room: () => server.state.scenes.s1!,
    change: () => w.sent.map((op) => (op.t === "scene.update" ? op.patch.phase : op)),
  };
  return on;
}

/** React's own handlers on an element, for a list whose picking the test page does not know. */
function reactProps(el: PageElement): { onChange(e: { target: { value: string } }): void } {
  const key = Object.keys(el).find((k) => k.startsWith("__reactProps$"))!;
  return (el as unknown as Record<string, { onChange(e: { target: { value: string } }): void }>)[key]!;
}

const say = (words: string) => refusalText("invalid", words);

describe("two DMs change one list of phases", () => {
  test("a name leaves the light another DM gave another phase, in either order and after hours with no connection", async () => {
    for (const first of ["A", "B", "A offline"] as const) {
      const on = await drawnFor(listed([DAY, NIGHT]));
      const dark = changed({ id: "night", set: { light: "dark" } });
      if (first === "A offline") on.w.away(60 * 60_000);
      await on.pressed("Edit Day");
      await on.typed("Dawn");
      await press("Enter");
      if (first === "B") await on.other(dark);
      if (first === "A offline") {
        await on.other(dark);
        on.w.connect();
      }
      await on.lands();
      if (first === "A") await on.other(dark);
      assert.deepEqual(on.room().phases, [{ ...DAY, name: "Dawn" }, { ...NIGHT, light: "dark" }], first);
      assert.deepEqual([on.change(), on.w.says()], [[{ id: "day", set: { name: "Dawn" } }], []], first);
      leave();
    }
  });

  test("a light is set and taken off alone, whatever name the phase has by then", async () => {
    const on = await drawnFor(listed([DAY, { ...NIGHT, light: "dim" }]));
    await on.light("Night", "dark");
    await on.other(changed({ id: "night", set: { name: "Midnight" } }));
    await on.lands();
    assert.deepEqual(on.room().phases![1], { ...NIGHT, name: "Midnight", light: "dark" });
    await on.light("Midnight", "keep");
    await on.lands();
    assert.deepEqual(on.room().phases![1], { ...NIGHT, name: "Midnight" });
    assert.deepEqual(on.change(), [{ id: "night", set: { light: "dark" } }, { id: "night", set: { light: null } }]);
  });

  test("the first changes of two DMs to a map with no list meet in one list, whose one Day stays open for editing", async () => {
    const on = await drawnFor({ map: MAP });
    await on.pressed("Edit Day");
    await on.typed("Dawn");
    await press("Enter");
    await on.other(changed({ add: phase("snow", "Snow") }));
    await on.lands();
    assert.deepEqual(on.names(), ["Dawn", "Snow"]);
    assert.equal(on.room().map!.assetId, "day", "the map shows what it did");
    await on.pressed("Move Dawn down");
  });

  test("a move whose neighbor moved is refused, and one of two others stands beside it", async () => {
    const on = await drawnFor(listed([DAY, NIGHT, RAIN]));
    await on.pressed("Edit Rain");
    await on.pressed("Move Rain up");
    await on.other(changed({ swap: ["day", "night"] }));
    await on.lands();
    assert.deepEqual([on.names(), on.w.says()], [["Night", "Day", "Rain"], [say(PHASE_WORDS.moved)]]);
  });

  test("a removal goes only where the map still switches to the phase the question named", async () => {
    for (const [what, op, left, says] of [
      ["Night moved down", changed({ swap: ["night", "rain"] }), ["Day", "Rain", "Night"], [say(PHASE_WORDS.switches)]],
      ["Rain shown by then", { t: "scene.setPhase", sceneId: "s1", phaseId: "rain" }, ["Night", "Rain"], []],
    ] as const) {
      const on = await drawnFor(listed([DAY, NIGHT, RAIN]));
      await on.pressed("Edit Day");
      await on.removed("Day");
      await on.other(op);
      await on.lands();
      assert.deepEqual([on.names(), on.w.says()], [left, says], what);
      assert.deepEqual(on.change(), [{ id: "day", remove: true, to: "night" }]);
      leave();
    }
  });

  test("each of two removals of the two phases: one stays and the second DM is told", async () => {
    const on = await drawnFor(listed([DAY, NIGHT]));
    await on.pressed("Edit Day");
    await on.removed("Day");
    await on.other(changed({ id: "night", remove: true, to: null }));
    await on.lands();
    assert.deepEqual([on.names(), on.w.says()], [["Day"], [say(PHASE_WORDS.last)]]);
  });

  test("Use the still only takes the video of the phase on screen, though another DM shows another one first", async () => {
    const video = (assetId: string) => ({ assetId, widthPx: 1000, heightPx: 800, container: "webm" as const, video: "vp09.00.40.08", fps: 30, durationMs: 4_000, kbps: 400 });
    const [calm, storm] = [{ ...DAY, video: video("calm") }, { ...NIGHT, video: video("storm") }];
    for (const removed of [false, true]) {
      const own = listed([calm, storm]);
      const on = await drawnFor({ ...own, map: { ...own.map!, video: calm.video } });
      await on.pressed(USE_STILL_ONLY);
      await on.other(removed ? changed({ id: "day", remove: true, to: "night" }) : { t: "scene.setPhase", sceneId: "s1", phaseId: "night" });
      await on.lands();
      assert.deepEqual([on.room().phases, on.room().map!.video, on.w.says()], removed ? [[storm], storm.video, [say(PHASE_WORDS.gone)]] : [[DAY, storm], storm.video, []]);
      leave();
    }
    const alone = await drawnFor({ map: { ...MAP, video: calm.video } });
    await alone.pressed(USE_STILL_ONLY);
    await alone.lands();
    assert.deepEqual([alone.room().map, alone.room().phases], [MAP, undefined], "a map with no list gets none");
  });

  test("a name being typed for a phase another DM removes says that the phase is gone, and brings nothing back", async () => {
    const on = await drawnFor(listed([DAY, NIGHT]));
    await on.pressed("Edit Night");
    await on.typed("Midnight");
    await on.other(changed({ id: "night", remove: true, to: null }));
    await on.lands();
    assert.deepEqual([on.names(), on.w.says()], [["Day"], [say(PHASE_WORDS.gone)]]);
  });
});
