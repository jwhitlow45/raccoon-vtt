import { type PageElement, PageEvent, PageInput, place, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { Scene } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { scene } from "#shared/testutil.ts";
import { api } from "../../lib/api.ts";
import { Server, Window } from "../edits/testing.ts";
import type { RunOutcome } from "../animmap/upload.ts";
import type { SearchAnswer, SearchRequest } from "../grid/findGrid.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider, useRoomView } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { SCENES_SECTIONS, scenesFoldsSlot } = await import("../../lib/folds.ts");
const { newSceneSlot } = await import("./newSceneDraft.ts");
const { mapUploadsSlot } = await import("./mapUploads.ts");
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
  getComputedStyle: (el: PageElement) => ({ overflowY: el.hasAttribute?.("data-scrolls") ? "auto" : "visible", width: "0px", getPropertyValue: () => "" }),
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

// The server's owner has animated maps on, which a page reads once.
api.getConfig = async () => ({ animatedMaps: true }) as never;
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

/** The settings of a scene the players are not on, its Map image row in sight or not, and an image picked there, or a video whose goes end as `video` says. */
async function picked(own: Partial<Scene>, hidden = false, video?: RunOutcome[]) {
  const server = new Server();
  server.state = { ...server.state, scenes: { s1: scene("s1", { name: "Crypt", ...own }), s2: scene("s2") }, meta: { ...server.state.meta, playerSceneId: "s2" } };
  const w = new Window(server);
  let land!: (size?: number | [number, number], cellPx?: number) => void;
  api.uploadAsset = (() => new Promise((resolve) => (land = (size = 1400, cellPx) => resolve({ id: "b", width: [size].flat()[0], height: [size].flat().at(-1), cellPx: cellPx ?? null } as never)))) as never;
  const said: string[] = [];
  const closed: unknown[] = [];
  for (const section of SCENES_SECTIONS) w.scope.get(scenesFoldsSlot).tap(section, section === "map", false);
  const Page = () => {
    const s1 = useRoomView((s) => s.view?.scenes.s1);
    return createElement("div", { hidden, "data-scrolls": "" }, s1 ? createElement(SceneSettings, { scene: s1, close: (how) => void closed.push(how) }) : null);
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
  /** What became of a video this upload made: it stays in the room, or is deleted. */
  const videos: string[] = [];
  if (video) Object.assign(w.scope.get(mapUploadsSlot).get("map:s1")!.upload.hold, { run: async () => video.shift()!, taken: () => videos.push("taken"), release: () => videos.push("released") });
  const pick = async (file: File) => {
    // While a video waits, the row's last button for an image asks for its still.
    const inputs = at.root.querySelectorAll("input").filter((i) => i.closest('[aria-label="Map image"]') && (i.getAttribute("accept") ?? "").includes("image/")) as PageInput[];
    const input = file.type.startsWith("image/") ? (inputs.find((i) => i.getAttribute("accept") === "image/*") ?? inputs[0]!) : inputs[0]!;
    Object.assign(input, { files: [file] });
    input.dispatchEvent(new PageEvent("change"));
    await settled();
  };
  await pick(video ? new File([new Uint8Array(40)], "Sea.webm", { type: "video/webm" }) : PNG());
  return {
    pick,
    said,
    closed,
    busy: () => w.scope.get(mapUploadsSlot).get("map:s1")!.upload.store.getState().now.busy,
    sent: w.sent,
    videos,
    /** The DM scrolls the settings, which show 400 px at a time, until the row starts `top` px under their edge. The row is 200 px tall, and a line on what came of the image is drawn under that, 20 px tall. */
    scrolled: (top: number) => {
      const { upload } = w.scope.get(mapUploadsSlot).get("map:s1")!;
      const row = upload.host.current!.parentElement as unknown as PageElement;
      let line: PageElement | null = null;
      Object.assign(upload, {
        says: {
          get current() {
            return line;
          },
          set current(drawn: PageElement | null) {
            line = drawn && Object.assign(drawn, { getBoundingClientRect: () => ({ top: 300 + top, bottom: 320 + top, left: 0, right: 400, width: 400 }) });
          },
        },
      });
      const box = at.root.querySelector("[data-scrolls]")!;
      Object.assign(box, { scrollHeight: 2_000, clientHeight: 400, getBoundingClientRect: () => ({ top: 100, bottom: 500, left: 0, right: 400, width: 400 }) });
      Object.assign(row, { getBoundingClientRect: () => ({ top: 100 + top, bottom: 300 + top, left: 0, right: 400, width: 400 }) });
    },
    /** What the DM does there: in the row, elsewhere in the settings that hold it, or on the map beside them. */
    does: (type: string, where: "the row" | "the settings" | "the map") => {
      const row = w.scope.get(mapUploadsSlot).get("map:s1")!.upload.host.current!.parentElement as unknown as PageElement;
      const on = where === "the row" ? row : where === "the settings" ? at.root.querySelector("[data-scrolls]")! : at.root;
      on.dispatchEvent(new PageEvent(type));
    },
    line: () => at.root.querySelectorAll('[role="alert"]').map((e: PageElement) => e.textContent),
    /** The upload is done, and the search for a grid runs on. */
    uploaded: async (...size: Parameters<typeof land>) => (land(...size), await settled()),
    /** The other DM does something, and this page hears of it. */
    other: async (op: ClientOp) => (server.change(op), w.hear(), await settled()),
    found: async (answer: SearchAnswer) => (searches.pop()!.onmessage!({ data: answer }), await settled()),
    map: () => w.room.getState().view!.scenes.s1!.map!,
    /** What this page sent reaches the room, and its answer this page. */
    lands: async () => (w.answerAll(), await settled()),
    room: () => server.state.scenes.s1!,
    refuses: (words: string) => void (server.refuses = words),
    toasts: () => w.says(),
  };
}

const PNG = () => new File([new Uint8Array(40)], "Crypt.png", { type: "image/png" });

describe("a new map image", () => {
  test("stands on the grid another DM lined up while its own grid was looked for", async () => {
    const r = await picked({ map: MAP });
    await r.uploaded();
    await r.other({ t: "scene.setGrid", sceneId: "s1", cellPx: 35, originPx: { x: 5, y: 10 } });
    await r.found({ t: "error" });
    assert.deepEqual([r.map().assetId, r.map().cellPx, r.map().originPx], ["b", 70, { x: 10, y: 20 }], "twice the old image, and so is its grid");
  });

  test("goes to the phase it was picked for though another one shows by then, and says so", async () => {
    for (const hidden of [false, true]) {
      const r = await picked(PHASES, hidden);
      await r.uploaded();
      await r.other({ t: "scene.setPhase", sceneId: "s1", phaseId: "night" });
      await r.found(SQUARES(0.99));
      assert.deepEqual([r.sent.map((op) => op.t), r.said], [["scene.setMap"], []], "the grid found is not the one on the map, and nothing is said before the room has it");
      await r.lands();
      assert.deepEqual([r.room().map!.assetId, r.room().phases!.map((p) => p.assetId)], ["n", ["b", "n"]]);
      assert.deepEqual([r.said, r.closed, r.line()], [["Day has its new image. The map still shows Night."], [], []]);
      leave();
    }
  });

  test("lands on its phase where another one is shown, renamed or lit while it is on its way", async () => {
    for (const [ops, said] of [
      [[{ t: "scene.setPhase", sceneId: "s1", phaseId: "night" }], ["Day has its new image. The map still shows Night."]],
      [[{ t: "scene.update", sceneId: "s1", patch: { phase: { id: "day", set: { name: "Dawn", light: "dim" } } } }], []],
    ] as const) {
      const r = await picked(PHASES);
      await r.uploaded();
      await r.found({ t: "error" });
      for (const op of ops) await r.other(op);
      await r.lands();
      assert.deepEqual([r.room().phases!.map((p) => p.assetId), r.said, r.toasts()], [["b", "n"], said, []]);
      leave();
    }
  });

  test("says nothing of the phase that shows where its own shows again as it lands", async () => {
    const r = await picked(PHASES);
    const show = (phaseId: string) => r.other({ t: "scene.setPhase", sceneId: "s1", phaseId });
    await show("night");
    await r.uploaded();
    await r.found({ t: "error" });
    await show("day");
    await r.lands();
    assert.deepEqual([r.room().map!.assetId, r.said], ["b", []]);
  });

  test("is said to be on the map over the page once the room has it on its phase", async () => {
    const r = await picked(PHASES, true);
    await r.uploaded();
    await r.found({ t: "error" });
    assert.deepEqual([r.sent.length, r.said], [1, []]);
    await r.lands();
    assert.deepEqual(r.said, ["Crypt has its map image."]);
    leave();
    const no = await picked(PHASES, true);
    await no.uploaded();
    await no.found({ t: "error" });
    no.refuses("the room is full");
    await no.lands();
    assert.deepEqual(no.said, ["Not saved. The room is full."]);
  });

  test("picked as a scene's first brings its fog only while the scene has no image, so none to another DM's map and none beside an image that is refused", async () => {
    const theirs: ClientOp[] = [{ t: "scene.setMap", sceneId: "s1", map: MAP }, { t: "scene.update", sceneId: "s1", patch: { phase: { add: { id: "night", name: "Night", assetId: "n", widthPx: 700, heightPx: 700 } } } }];
    for (const [what, ops, size, image, fog] of [
      ["alone", [], 1400, "b", true],
      ["their map", theirs.slice(0, 1), 1400, "b", false],
      ["their map with a list", theirs, 1400, "b", false],
      ["their map with a list, of another shape", theirs, [1400, 700], "a", false],
    ] as const) {
      const r = await picked({ fogEnabled: false });
      for (const op of ops) await r.other(op);
      await r.uploaded(size as never);
      if (searches.length > 0) await r.found({ t: "error" });
      await r.lands();
      assert.deepEqual([r.room().map!.assetId, r.room().fogEnabled, r.sent.some((op) => op.t === "scene.update" && op.patch.fogEnabled !== undefined)], [image, fog, fog], what);
      leave();
    }
  });

  test("says that its phase was removed, before it is sent and while it is on its way, and replaces none", async () => {
    const words = "The phase it was picked for was removed, so no image was replaced. The new one is in the Library.";
    const removed = { t: "scene.update", sceneId: "s1", patch: { phase: { id: "day", remove: true, to: "night" } } } as const;
    for (const late of [false, true]) {
      const r = await picked(PHASES, true);
      await r.uploaded();
      if (!late) await r.other(removed);
      await r.found({ t: "error" });
      if (late) await r.other(removed);
      await r.lands();
      assert.deepEqual(r.room().phases!.map((p) => p.assetId), ["n"]);
      assert.deepEqual([r.said.at(-1), r.sent.length], late ? [words, 1] : [`Crypt: ${words}`, 0]);
      assert.deepEqual(r.toasts(), [], "the room's own words would say it twice");
      leave();
    }
  });

  test("whose file name has squares in it never resizes a scene with phases", async () => {
    for (const [own, resized] of [
      [PHASES, false],
      [{ map: MAP }, true],
    ] as const) {
      // 1400 px at 100 px a square, on a scene that fits the old grid of 10 squares.
      const r = await picked({ ...own, bounds: { w: 10, h: 10 } });
      await r.uploaded(1400, 100);
      assert.deepEqual([r.map().assetId, r.sent.map((op) => op.t)], ["b", resized ? ["scene.setMap", "scene.update"] : ["scene.setMap"]]);
      assert.deepEqual(r.map().cellPx, resized ? 100 : 140, "all phases keep the grid they share");
      leave();
    }
  });

  test("of another shape is refused on a scene with phases, in the room's words, and leaves nothing behind", async () => {
    const r = await picked(PHASES);
    await r.other({ t: "scene.setPhase", sceneId: "s1", phaseId: "night" });
    await r.uploaded([1400, 700]);
    await r.found({ t: "error" });
    const was = r.room();
    await r.lands();
    assert.deepEqual([r.room(), r.said], [was, ["Not saved. This image is not the same shape as the map, so the grid would not line up."]]);
  });

  test("of a video is for the phase it was picked for, whatever shows as its still is picked", async () => {
    for (const [op, shown] of [
      [{ t: "scene.setPhase", sceneId: "s1", phaseId: "night" }, "n"],
      [{ t: "scene.update", sceneId: "s1", patch: { name: "Tomb" } }, "b"],
    ] as const) {
      const r = await picked(PHASES, false, [
        { t: "ask", lowPower: false, problem: null },
        { t: "done", upload: { asset: { id: "b", width: 700, height: 700 }, stillFile: PNG(), created: true } as never },
      ]);
      await r.other(op);
      await r.pick(PNG());
      await r.found({ t: "error" });
      assert.deepEqual([r.map().assetId, r.sent.map((o) => o.t === "scene.setMap" && o.phaseId)], [shown, ["day"]]);
      assert.deepEqual(r.videos, ["taken"], "the phase has it, whether it shows or not");
      leave();
    }
  });

  test("on its way ends with its scene and says so, and goes on without the map it takes the place of", async () => {
    for (const [op, goesOn] of [
      [{ t: "scene.delete", sceneId: "s1" }, false],
      [{ t: "scene.setMap", sceneId: "s1", map: null }, true],
    ] as const) {
      const r = await picked({ map: MAP });
      await r.other(op);
      assert.equal(r.busy(), goesOn, op.t);
      assert.deepEqual(r.said, goesOn ? [] : ["Crypt was deleted, so its map image was not added."]);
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

  test("for a map without phases is for that image's phase in the list it gets, wherever that stands", async () => {
    const [day, night] = PHASES.phases!;
    const show = (phaseId: string): ClientOp => ({ t: "scene.setPhase", sceneId: "s1", phaseId });
    const list = (phases: Scene["phases"]): ClientOp => ({ t: "scene.update", sceneId: "s1", patch: { phases: phases! } });
    for (const [what, ops, lands] of [
      ["Night moved above it", [list([day!, night!]), list([night!, day!])], true],
      ["Night moved above it and shown", [list([day!, night!]), list([night!, day!]), show("night")], true],
      ["its own image again as Night", [list([day!, { ...night!, assetId: "a" }])], false],
    ] as const) {
      const r = await picked({ map: MAP });
      await r.uploaded();
      for (const op of ops) await r.other(op);
      await r.found({ t: "error" });
      await r.lands();
      assert.deepEqual([r.room().phases!.find((p) => p.id === "day")!.assetId, r.sent.length], lands ? ["b", 1] : ["a", 0], what);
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

describe("a new map image whose row is out of sight in Scene settings as it lands", () => {
  const OUT = [-220, 420];

  test("still opens Line up grid for a DM who waited there, whatever moved the row", async () => {
    for (const top of [40, ...OUT]) {
      for (const elsewhere of [null, "the row", "the map"] as const) {
        const r = await picked({});
        r.scrolled(top);
        if (elsewhere) r.does("pointerdown", elsewhere);
        if (elsewhere === "the map") for (const type of ["wheel", "touchmove", "keydown"]) r.does(type, elsewhere);
        await r.uploaded();
        await r.found(SQUARES(0.3));
        assert.deepEqual([r.map().assetId, r.said, r.closed.length], ["b", [], 1], `the row at ${top} px, a press on ${elsewhere}`);
        leave();
      }
    }
  });

  test("leaves the tool alone and says so over the page once the DM has gone on in the settings by hand", async () => {
    for (const [type, where] of [["pointerdown", "the settings"], ["keydown", "the settings"], ["wheel", "the row"], ["touchmove", "the row"]] as const) {
      for (const top of [40, -150, ...OUT]) {
        const r = await picked({});
        r.does(type, where);
        r.scrolled(top);
        r.does(type, where);
        await r.uploaded();
        await r.found(SQUARES(0.3));
        // At -150 a quarter of the row shows at the panel's top, which nobody reads.
        const left = top !== 40;
        assert.equal(r.map().assetId, "b");
        assert.deepEqual([r.said, r.closed.length], left ? [["Crypt has its map image. Its grid is not lined up yet."], 0] : [[], 1], `${type} on ${where}, the row at ${top} px`);
        leave();
      }
    }
  });

  test("says over the page why it failed or what its video needs, also where the page moved the row", async () => {
    // At 190 the row was whole in view, and its line comes up under the panel's foot.
    for (const top of [40, -250, 190, 420]) {
      const r = await picked({});
      await r.uploaded();
      await r.found(SQUARES(0.3));
      r.scrolled(top);
      api.uploadAsset = (() => Promise.reject(new Error("no server"))) as never;
      await r.pick(PNG());
      assert.ok(r.line().some((words: string) => words !== ""), "its row says so");
      assert.equal(r.said.length, top === 40 ? 0 : 1, `failed, the row at ${top} px`);
      leave();

      const asks: RunOutcome = { t: "ask", lowPower: false, problem: null };
      const v = await picked({}, false, [asks, asks]);
      v.scrolled(top);
      await v.pick(new File([new Uint8Array(40)], "Sea.webm", { type: "video/webm" }));
      assert.equal(v.said.length, top === 40 ? 0 : 1, `needs a still, the row at ${top} px`);
      leave();
    }
  });

  test("counts from the pick on, so one more image picked there is waited for anew", async () => {
    const r = await picked({});
    r.scrolled(420);
    r.does("pointerdown", "the settings");
    await r.uploaded();
    await r.found(SQUARES(0.3));
    assert.equal(r.closed.length, 0);
    assert.equal(r.said.length, 1);
    api.uploadAsset = (() => Promise.reject(new Error("no server"))) as never;
    await r.pick(PNG());
    assert.ok(r.line().some((words: string) => words !== ""), "the next one failed, which its row says");
    assert.equal(r.said.length, 2, "and so does the page, since the row is out of sight");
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
