import { type PageElement, PageInput, place, pointer, settled } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import type { MapPhase, Scene } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { PHASE_WORDS } from "#shared/reducer/phases.ts";
import { gridOfShape, SQUARES } from "#shared/rules/grid.ts";
import { scene } from "#shared/testutil.ts";
import { refusalText } from "../../state/store.ts";
import { Server, Window } from "../edits/testing.ts";
import type { ToolContext } from "../tools.ts";
import { calibrationFromBox, renumberedBox, sameCalibration, scaledBox, steppedBox } from "./calibrate.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScopeProvider } = await import("../../state/scope.ts");
const { boxCalibration, gridSlot, ontoImage, shapeChanged } = await import("./store.ts");
const { boxAround, showOutcome } = await import("./outcome.ts");
const { gridTool } = await import("./tool.tsx");
const { default: GridOptions } = await import("./Options.tsx");

/*
 * A grid lined up on one image while another DM shows or sends another: the
 * scene gets the squares as the DM saw them on theirs
 * (docs/design/design-v1-two-at-once.md 2.1).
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

const phase = (id: string, widthPx: number): MapPhase => ({ id, name: id, assetId: id, widthPx, heightPx: widthPx / 2 });
/** Day, and Night half as wide: 20 squares of 50 px across Day. */
const PHASES: Partial<Scene> = {
  bounds: { w: 20, h: 10 },
  map: { assetId: "day", widthPx: 1000, heightPx: 500, cellPx: 50, originPx: { x: 0, y: 0 } },
  phases: [phase("day", 1000), phase("night", 500)],
  phaseId: "day",
  phaseGrid: { refWidthPx: 1000, refHeightPx: 500, cellPx: 50, originPx: { x: 0, y: 0 } },
};
const show = (phaseId: string): ClientOp => ({ t: "scene.setPhase", sceneId: "s1", phaseId });
const image = (assetId: string, widthPx: number, heightPx: number, cellPx: number): ClientOp => ({ t: "scene.setMap", sceneId: "s1", map: { assetId, widthPx, heightPx, cellPx, originPx: { x: 0, y: 0 } } });

/** Line up grid open on a scene, with its strip on the page. */
async function opened(own: Partial<Scene>) {
  const server = new Server();
  server.state = { ...server.state, scenes: { s1: scene("s1", own), s2: scene("s2") } };
  const w = new Window(server);
  const store = w.scope.get(gridSlot);
  const mine = () => w.room.getState().view!.scenes.s1!;
  gridTool.activate!({ scope: w.scope, scene: mine(), camera: () => ({ x: 0, y: 0, scale: 50 }) } as unknown as ToolContext);
  const at = place();
  const root = createRoot(at.root as never);
  root.render(createElement(RoomProvider, { store: w.room as never, actions: w.actions as never, ui: w.ui as never, children: createElement(RoomScopeProvider, { scope: w.scope, children: createElement(GridOptions) }) }));
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
    w.scope.dispose();
  };
  return {
    w,
    store,
    mine,
    room: () => server.state.scenes.s1!,
    /** The box on `n` squares of the image on screen, so that each is `px` there. */
    lines: async (px: number, x = 0) => (store.setState({ box: { x, y: 0, size: 3 * px } }), await settled()),
    press: async (word: string) => {
      const button = at.root.querySelectorAll("button").find((b) => said(b) === word);
      assert.ok(button, `a button ${word}`);
      await pointer(button);
    },
    other: async (...ops: ClientOp[]) => {
      for (const op of ops) server.change(op);
      w.hear();
      await settled();
    },
    lands: async () => (w.answerAll(), await settled()),
    /** What the box on screen stands for. */
    cal: () => boxCalibration(store.getState().box!, store.getState().found, "s1", SQUARES),
  };
}

/** A button's words, without the other ones it keeps room for. */
function said(b: PageElement): string {
  const unsaid = b.querySelectorAll('[aria-hidden="true"]').map((e) => e.textContent);
  return unsaid.reduce((words, other) => words.replace(other, ""), b.textContent).trim();
}

/** How many squares the room's map has across. */
const across = (s: Scene) => s.map!.widthPx / s.map!.cellPx;

describe("a grid lined up on one phase", () => {
  test("is the one the DM saw on it where another phase shows before it lands, after it, or hours later", async () => {
    for (const first of ["A", "B", "A offline"] as const) {
      const r = await opened(PHASES);
      await r.lines(40, 20);
      if (first === "A offline") r.w.away(60 * 60_000);
      await r.press("Apply");
      if (first !== "A") await r.other(show("night"));
      if (first === "A offline") r.w.connect();
      await r.lands();
      if (first === "A") await r.other(show("night"));
      const s = r.room();
      assert.deepEqual([s.map!.assetId, across(s), s.map!.originPx, s.bounds], ["night", 25, { x: 10, y: 0 }, { w: 24, h: 12 }], first);
      assert.deepEqual([r.w.says(), r.w.sent.length], [[], 1], `${first}: one change`);
      leave();
    }
  });

  test("keeps its box on those squares as another phase comes on screen, so Apply still sets them", async () => {
    const r = await opened(PHASES);
    await r.lines(40, 20);
    await r.other(show("night"));
    assert.deepEqual(r.store.getState().box, { x: 10, y: 0, size: 60 });
    await r.press("Apply");
    await r.lands();
    assert.deepEqual([across(r.room()), r.room().map!.originPx], [25, { x: 10, y: 0 }]);
    await r.other(show("day"));
    assert.deepEqual([r.room().map!.cellPx, r.store.getState().box], [40, { x: 20, y: 0, size: 120 }]);
    await r.press("Done");
    assert.equal(r.w.sent.length, 1, "nothing waits on the other phase");
  });

  test("keeps the scene's own grid under a box nobody moved", async () => {
    const r = await opened({ ...PHASES, phaseGrid: { ...PHASES.phaseGrid!, cellPx: 47.3, originPx: { x: 0.4, y: 0.3 } }, map: { ...PHASES.map!, cellPx: 47.3, originPx: { x: 0.4, y: 0.3 } } });
    r.store.setState({ fitScene: false });
    await r.other(show("night"));
    await r.press("Done");
    assert.deepEqual(r.w.sent, []);
  });
});

describe("a grid lined up as another image takes the map's place", () => {
  test("keeps the squares on the same picture twice as wide, with phases and without", async () => {
    for (const own of [PHASES, { bounds: PHASES.bounds, map: PHASES.map }]) {
      const r = await opened(own);
      await r.lines(40, 20);
      await r.press("Apply");
      await r.other(image("large", 2000, 1000, 100));
      await r.lands();
      assert.deepEqual([r.room().map!.assetId, across(r.room()), r.room().map!.originPx, r.room().bounds.w], ["large", 25, { x: 40, y: 0 }, 24]);
      leave();
    }
  });

  test("is refused on a picture of another shape, and one too small for it, and the scene keeps its size", async () => {
    for (const [next, words] of [
      [image("other", 1000, 900, 50), PHASE_WORDS.otherShape],
      [image("tiny", 20, 10, 1), PHASE_WORDS.gridMisfit],
    ] as const) {
      const r = await opened({ bounds: PHASES.bounds, map: PHASES.map });
      await r.lines(40);
      await r.press("Apply");
      await r.other(next);
      const was = r.room();
      await r.lands();
      assert.deepEqual([r.room(), r.w.says()], [was, [refusalText("invalid", words)]]);
      leave();
    }
  });
});

describe("what the tool measured on one image", () => {
  const found = { tier: "high" as const, cal: { cellPx: 40, originPx: { x: 12.5, y: 7.5 } } };

  test("goes along to the phase that shows by now, Use default included, whether the tool is open or opens after", async () => {
    for (const open of [true, false]) {
      const r = await opened(PHASES);
      if (!open) gridTool.deactivate!({ scope: r.w.scope } as never);
      showOutcome({ actions: r.w.actions as never, store: r.store, scene: { ...r.mine(), map: r.mine().map! }, found, fit: true, at: { x: 500, y: 250 }, fallback: { cellPx: 50, originPx: { x: 0, y: 0 } } });
      await r.lands();
      assert.equal(r.room().bounds.w, 24);
      await r.other(show("night"));
      if (!open) gridTool.activate!({ scope: r.w.scope, scene: r.mine() } as never);
      await settled();
      const { found: note, box } = r.store.getState();
      assert.deepEqual([note?.cellPx, note?.cal, r.cal()], [20, { cellPx: 20, originPx: { x: 6.25, y: 3.75 } }, { cellPx: 20, originPx: { x: 6.25, y: 3.75 } }]);
      assert.equal(box, note?.box, "the note still stands by its box");
      await r.press("Use default");
      await r.lands();
      assert.deepEqual([across(r.room()), r.room().map!.originPx, r.room().bounds], [20, { x: 0, y: 0 }, { w: 20, h: 10 }]);
      leave();
    }
  });

  test("is said of the image on screen for each kind of find that waited while the tool was closed", () => {
    const day = { id: "s1", bounds: PHASES.bounds!, map: PHASES.map! };
    for (const find of [found, { ...found, tier: "medium" as const }, { ...found, shape: "hexRows" as const }, { ...found, shape: "hexRows" as const, contested: { shape: "squares" as const, cellPx: 52 } }]) {
      const store = new Window(new Server()).scope.get(gridSlot);
      const note = showOutcome({ actions: { dispatch: () => 1, newId: () => "g" }, store, scene: day, found: find, fit: true, at: { x: 500, y: 250 } })!;
      ontoImage(store, { id: "s1", map: { widthPx: 500, heightPx: 250 } });
      const now = store.getState().found!;
      assert.deepEqual([now.cellPx, now.of, now.box!.size], [20, { widthPx: 500, heightPx: 250 }, note.box!.size / 2], `${find.tier} ${JSON.stringify(find)}`);
    }
  });

  test("counts a small phase and a large one as one picture as the room does, rounded to whole pixels", () => {
    for (const [small, large] of [[{ widthPx: 400, heightPx: 267 }, { widthPx: 4096, heightPx: 2731 }], [{ widthPx: 200, heightPx: 133 }, { widthPx: 3000, heightPx: 2000 }]] as const) {
      const store = new Window(new Server()).scope.get(gridSlot);
      store.setState({ sceneId: "s1", of: small, box: { x: 0, y: 0, size: 60 } });
      ontoImage(store, { id: "s1", map: large });
      assert.ok(Math.abs(store.getState().box!.size - (60 * large.widthPx) / small.widthPx) < 1e-9);
    }
  });

  test("stays as a phase a pixel off the shared grid gives way to one a pixel off the other way, and goes with a picture the room would refuse its grid on", () => {
    const grid = { refWidthPx: 200, refHeightPx: 100, cellPx: 10, originPx: { x: 0, y: 0 } };
    for (const [was, now, phaseGrid, stays] of [
      [{ widthPx: 200, heightPx: 99 }, { widthPx: 200, heightPx: 101 }, grid, true],
      [{ widthPx: 200, heightPx: 99 }, { widthPx: 200, heightPx: 101 }, undefined, false],
      [{ widthPx: 200, heightPx: 100 }, { widthPx: 200, heightPx: 101 }, undefined, true],
      [{ widthPx: 4096, heightPx: 2304 }, { widthPx: 200, heightPx: 130 }, undefined, false],
    ] as const) {
      const store = new Window(new Server()).scope.get(gridSlot);
      store.setState({ found: { box: { x: 0, y: 0, size: 30 }, outcome: "applied", sceneId: "s1", cellPx: 10, of: was } });
      ontoImage(store, { id: "s1", map: now, ...(phaseGrid ? { phaseGrid } : {}) });
      assert.equal(store.getState().found !== null, stays, JSON.stringify([was, now, phaseGrid]));
    }
    // Twice as wide, so that the box tells.
    for (const [phaseGrid, size] of [[grid, 60], [undefined, 30]] as const) {
      const store = new Window(new Server()).scope.get(gridSlot);
      store.setState({ sceneId: "s1", of: { widthPx: 200, heightPx: 99 }, box: { x: 0, y: 0, size: 30 } });
      ontoImage(store, { id: "s1", map: { widthPx: 400, heightPx: 201 }, ...(phaseGrid ? { phaseGrid } : {}) });
      assert.equal(store.getState().box!.size, size);
    }
  });

  test("of another shape, offered once Grid shape changed to it, still goes along to the phase that shows by now", () => {
    const store = new Window(new Server()).scope.get(gridSlot);
    const map = PHASES.map!;
    showOutcome({ actions: { dispatch: () => 1, newId: () => "g" }, store, scene: { id: "s1", bounds: PHASES.bounds!, map }, found: { ...found, tier: "medium", shape: "hexRows" }, fit: true, at: { x: 500, y: 250 } });
    shapeChanged(store, "s1", { map, from: SQUARES, to: gridOfShape("hexRows") });
    assert.equal(store.getState().found?.cellPx, 40);
    ontoImage(store, { id: "s1", gridShape: "hexRows", map: { widthPx: 500, heightPx: 250 } });
    assert.equal(store.getState().found?.cellPx, 20);
  });

  test("starts anew with the tool, whatever the map showed when it was last open", async () => {
    const r = await opened(PHASES);
    gridTool.deactivate!({ scope: r.w.scope } as never);
    await r.other(show("night"));
    gridTool.activate!({ scope: r.w.scope, scene: r.mine(), camera: () => ({ x: 0, y: 0, scale: 50 }) } as never);
    const { size } = r.store.getState().box!;
    await r.other(show("day"));
    assert.deepEqual([size, r.store.getState().box!.size], [75, 150]);
  });

  test("goes where the map takes a picture of another shape, and the box stays where it stands", () => {
    const store = new Window(new Server()).scope.get(gridSlot);
    const box = { x: 1, y: 2, size: 120 };
    const own = { box, outcome: "applied" as const, sceneId: "s1", cellPx: 40, of: { widthPx: 1000, heightPx: 500 } };
    store.setState({ sceneId: "s1", of: own.of, box, found: own });
    ontoImage(store, { id: "s1", map: { widthPx: 1000, heightPx: 900 } });
    assert.deepEqual([store.getState().box, store.getState().found, store.getState().of], [box, null, { widthPx: 1000, heightPx: 900 }]);
  });

  test("of another scene, and a tool open on another scene, are left as they are", () => {
    const store = new Window(new Server()).scope.get(gridSlot);
    const box = { x: 1, y: 2, size: 120 };
    const note = { box: { x: 0, y: 0, size: 90 }, outcome: "offered" as const, sceneId: "s2", cellPx: 30, of: { widthPx: 1000, heightPx: 500 } };
    store.setState({ sceneId: "s3", of: { widthPx: 1000, heightPx: 500 }, box, found: note });
    const before = store.getState();
    ontoImage(store, { id: "s1", map: { widthPx: 500, heightPx: 250 } });
    assert.deepEqual(store.getState(), before);
  });

  test("a drag in hand, and an offer of another shape, scale with the box", () => {
    const store = new Window(new Server()).scope.get(gridSlot);
    const [start, box, others] = [{ x: 0, y: 0, size: 90 }, { x: 10, y: 20, size: 120 }, boxAround({ cellPx: 60, originPx: { x: 0, y: 0 } }, { x: 500, y: 250 }, gridOfShape("hexRows"))];
    const of = { widthPx: 1000, heightPx: 500 };
    const note = { box, outcome: "offered" as const, sceneId: "s1", cellPx: 60, contested: { shape: "squares" as const, cellPx: 52 }, other: { shape: "hexRows" as const, cal: { cellPx: 60, originPx: { x: 0, y: 0 } }, box: others } };
    store.setState({ sceneId: "s1", of, box, drag: { kind: "move", from: { x: 1, y: 1 }, start }, found: note });
    ontoImage(store, { id: "s1", map: { widthPx: 500, heightPx: 250 } });
    const s = store.getState();
    assert.deepEqual([s.box, s.drag?.start, s.found?.box, s.found?.cellPx, s.found?.contested?.cellPx, s.found?.other?.cal.cellPx, s.found?.other?.box], [{ x: 5, y: 10, size: 60 }, { x: 0, y: 0, size: 45 }, { x: 5, y: 10, size: 60 }, 30, 26, 30, { x: others.x / 2, y: others.y / 2, size: others.size / 2 }]);
  });

  test("a box sized by a step keeps what that step did to the numbers of its squares", () => {
    const cal = { cellPx: 50, originPx: { x: 2, y: 2 } };
    const stepped = steppedBox(cal, boxAround(cal, { x: 500, y: 250 }), 0, 0, 3, SQUARES, "reduce");
    const half = scaledBox(stepped, 0.5, SQUARES);
    assert.equal(renumberedBox(stepped), true, "the step took other numbers");
    assert.equal(renumberedBox(half), true);
    const was = calibrationFromBox(stepped);
    assert.ok(sameCalibration(calibrationFromBox(half), { cellPx: was.cellPx / 2, originPx: { x: was.originPx.x / 2, y: was.originPx.y / 2 } }));
  });
});
