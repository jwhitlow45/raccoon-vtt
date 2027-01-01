import { type PageElement, PageEvent, PageInput, place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { Scene } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { scene } from "#shared/testutil.ts";
import { api } from "../../lib/api.ts";
import { Server, Window } from "../edits/testing.ts";
import type { SearchAnswer, SearchRequest } from "../grid/findGrid.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider, useRoomView } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { SCENES_SECTIONS, scenesFoldsSlot } = await import("../../lib/folds.ts");
const { newSceneSlot } = await import("./newSceneDraft.ts");
const { NewScene } = await import("./NewScene.tsx");
const { SceneSettings } = await import("./SceneSettings.tsx");

/*
 * The Map image row with another DM at work on the same scene while the new
 * image uploads and its grid is looked for: what it sends stands on the
 * scene as it is then.
 */

/** The searches for a grid that run, each answered by hand. */
const searches: FakeWorker[] = [];
class FakeWorker {
  onmessage: ((e: { data: SearchAnswer }) => void) | null = null;
  onerror = null;
  postMessage(_: SearchRequest) {
    searches.push(this);
  }
  terminate() {}
}

// The test page has no layout.
Object.assign(globalThis, {
  Worker: FakeWorker,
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

const real = { ...api };
let leave = () => {};
afterEach(() => {
  leave();
  leave = () => {};
  searches.length = 0;
  Object.assign(api, real);
});

const MAP = { assetId: "a", widthPx: 700, heightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } };
const PHASES: Partial<Scene> = {
  map: MAP,
  phaseGrid: { refWidthPx: 700, refHeightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } },
  phases: [
    { id: "day", name: "Day", assetId: "a", widthPx: 700, heightPx: 700 },
    { id: "night", name: "Night", assetId: "n", widthPx: 700, heightPx: 700 },
  ],
  phaseId: "day",
};
const SQUARES = (confidence: number): SearchAnswer => ({ t: "done", result: { found: true, cellPx: 50, originPx: { x: 0, y: 0 }, confidence } as never, width: 1400, height: 1400 });

/** The settings of a scene the players are not on, its Map image row in sight or not, and an image picked there. */
async function picked(own: Partial<Scene>, hidden = false) {
  const server = new Server();
  server.state = { ...server.state, scenes: { s1: scene("s1", { name: "Crypt", ...own }), s2: scene("s2") }, meta: { ...server.state.meta, playerSceneId: "s2" } };
  const w = new Window(server);
  let land!: (size?: number) => void;
  api.uploadAsset = (() => new Promise((resolve) => (land = (size = 1400) => resolve({ id: "b", width: size, height: size, cellPx: null } as never)))) as never;
  const said: string[] = [];
  const closed: unknown[] = [];
  for (const section of SCENES_SECTIONS) w.scope.get(scenesFoldsSlot).tap(section, section === "map", false);
  const Page = () => {
    const s1 = useRoomView((s) => s.view?.scenes.s1);
    return createElement("div", { hidden }, s1 ? createElement(SceneSettings, { scene: s1, close: (how) => void closed.push(how) }) : null);
  };
  const at = place();
  const root = createRoot(at.root as never);
  const ui = { ...w.ui, notify: (text: string) => void said.push(text) };
  root.render(createElement(RoomProvider, { store: w.room as never, actions: w.actions as never, ui: ui as never, assets: { url: () => "/map.png" } as never, children: createElement(RoomScopeProvider, { scope: w.scope, children: createElement(Page) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    w.scope.dispose();
  };
  const input = at.root.querySelectorAll("input").find((i) => (i.getAttribute("accept") ?? "").includes("image/")) as PageInput;
  Object.assign(input, { files: [new File([new Uint8Array(40)], "Crypt.png", { type: "image/png" })] });
  input.dispatchEvent(new PageEvent("change"));
  await settled();
  return {
    said,
    closed,
    sent: w.sent,
    line: () => at.root.querySelectorAll('[role="alert"]').map((e: PageElement) => e.textContent),
    /** The upload is done, and the search for a grid runs on. */
    uploaded: async (size?: number) => (land(size), await settled()),
    /** The other DM does something, and this page hears of it. */
    other: async (op: ClientOp) => (server.change(op), w.hear(), await settled()),
    found: async (answer: SearchAnswer) => (searches.pop()!.onmessage!({ data: answer }), await settled()),
    map: () => w.room.getState().view!.scenes.s1!.map!,
  };
}

describe("a new map image", () => {
  test("stands on the grid another DM lined up while its own grid was looked for", async () => {
    const r = await picked({ map: MAP });
    await r.uploaded();
    await r.other({ t: "scene.setGrid", sceneId: "s1", cellPx: 35, originPx: { x: 5, y: 10 } });
    await r.found({ t: "error" });
    assert.deepEqual([r.map().assetId, r.map().cellPx, r.map().originPx], ["b", 70, { x: 10, y: 20 }], "twice the old image, and so is its grid");
  });

  test("never lands on a phase it was not picked for, and says so", async () => {
    for (const hidden of [false, true]) {
      const r = await picked(PHASES, hidden);
      await r.uploaded();
      await r.other({ t: "scene.setPhase", sceneId: "s1", phaseId: "night" });
      await r.found({ t: "error" });
      const words = "The map switched to another phase during the upload, so it was not replaced. The new image is in the Library.";
      assert.deepEqual([r.map().assetId, r.sent, r.said], ["n", [], hidden ? [`Crypt: ${words}`] : []]);
      assert.ok(r.line().includes(words));
      leave();
    }
  });

  test("lands on a phase another DM renamed or a list that came meanwhile", async () => {
    for (const [own, phases] of [
      [PHASES, PHASES.phases!.map((p) => ({ ...p, name: `${p.name} again` }))],
      [{ map: MAP }, PHASES.phases!],
    ] as const) {
      const r = await picked(own);
      await r.uploaded();
      await r.other({ t: "scene.update", sceneId: "s1", patch: { phases: [...phases] } });
      await r.found({ t: "error" });
      assert.equal(r.map().assetId, "b");
      leave();
    }
  });

  test("says that its grid is not lined up only where that is so, and with its row out of sight leaves the DM's tool alone", async () => {
    for (const [confidence, words] of [
      [0.99, "Crypt has its map image."],
      [0.3, "Crypt has its map image. Its grid is not lined up yet."],
    ] as const) {
      for (const hidden of [true, false]) {
        const r = await picked({}, hidden);
        await r.uploaded();
        await r.found(SQUARES(confidence));
        assert.equal(r.map().cellPx === 50, confidence === 0.99);
        assert.deepEqual([r.said, r.closed.length], hidden ? [[words], 0] : [[], 1]);
        leave();
      }
    }
  });
});

test("a new scene takes the name as it was typed while its map went up", async () => {
  const w = new Window(new Server());
  let land!: () => void;
  api.uploadAsset = (() => new Promise((resolve) => (land = () => resolve({ id: "b", width: 1400, height: 1400, cellPx: 70 } as never)))) as never;
  api.listAssets = async () => ({ assets: [] }) as never;
  const draft = w.scope.get(newSceneSlot);
  draft.setState({ way: "map", file: new File([new Uint8Array(40)], "crypt_20x20.png", { type: "image/png" }) });
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: w.room as never, actions: w.actions as never, ui: w.ui as never, assets: { url: () => "/map.png" } as never, children: createElement(RoomScopeProvider, { scope: w.scope, children: createElement(NewScene, { sceneCount: 1, shown: true, close() {}, onShow() {}, onLeave() {} }) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    w.scope.dispose();
  };
  at.root.querySelectorAll("button").find((b) => b.textContent.includes("Upload and create"))!.dispatchEvent(new PageEvent("click"));
  await settled();
  draft.setState({ name: "The flooded crypt" });
  await settled();
  land();
  await settled();
  assert.deepEqual(w.sent.flatMap((op) => (op.t === "scene.create" ? [op.scene.name] : [])), ["The flooded crypt"]);
});
