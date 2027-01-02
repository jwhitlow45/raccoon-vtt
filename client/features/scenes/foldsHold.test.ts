import { type PageElement, PageEvent, PageInput, place, pointer, press, settled, type } from "../../components/testing/dom.ts";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomState, Scene } from "#shared/model.ts";
import type { ClientOp } from "#shared/protocol.ts";
import { member, room, scene } from "#shared/testutil.ts";

const { createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { api } = await import("../../lib/api.ts");
const { PRESS_AGAIN_MS } = await import("../../lib/pressAgain.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { SCENES_SECTIONS, scenesFoldsSlot } = await import("../../lib/folds.ts");
const { PLAYER_VIEW_FAILED } = await import("../mapexport/picture.ts");
const { openAt, routeSlot } = await import("../search/route.ts");
const { fileSizeProblem, MAX_FILE_BYTES } = await import("../uvtt/limits.ts");
const { SceneSettings } = await import("./SceneSettings.tsx");
const { SQUARE_COUNT_UNTIL } = await import("./squareCount.ts");

// The test page has no layout.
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

const real = { ...api };
let leave = () => {};
afterEach(() => {
  leave();
  leave = () => {};
  Object.assign(api, real);
});

type Kept = { store: StoreApi<{ view: RoomState; floorView: RoomState; you: { memberId: string; role: string } } & Record<string, unknown>>; scope: InstanceType<typeof RoomScope>; holds: Map<symbol, unknown>; sent: ClientOp[] };

const map = { assetId: "a", widthPx: 700, heightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } };

/** The settings of one scene with a map image, every group shut. `again` is a Room page they were open in before. */
async function settings(own: Partial<Scene> = {}, again?: Kept) {
  const s1 = scene("s1", { name: "Crypt", map, ...own });
  const view = room({ members: { dm1: member("dm1", "dm") }, scenes: { s1 } });
  const store = again?.store ?? createStore(() => ({ view, floorView: view, you: { memberId: "dm1", role: "dm" }, roomId: "r1", sceneId: "s1", connection: "open", pending: [], online: [], local: { selectedIds: [], multi: false } }));
  const scope = again?.scope ?? new RoomScope();
  const holds = again?.holds ?? new Map<symbol, unknown>();
  const sent = again?.sent ?? [];
  if (!again) for (const section of SCENES_SECTIONS) scope.get(scenesFoldsSlot).tap(section, false, false);
  scope.get(routeSlot).room = { offers: () => true, ask() {} };
  const at = place();
  const root = createRoot(at.root as never);
  root.render(
    createElement(RoomProvider, {
      store: store as never,
      actions: { dispatch: (op: ClientOp) => sent.push(op), newId: () => "x" } as never,
      ui: { notify() {}, holdReload: (key: symbol, what: unknown) => void (what === null ? holds.delete(key) : holds.set(key, what)) } as never,
      assets: { url: () => "/map.png" } as never,
      children: createElement(RoomScopeProvider, { scope, children: createElement(SceneSettings, { scene: s1, close() {} }) }),
    }),
  );
  await settled();
  leave = () => {
    root.unmount();
    at.remove();
  };
  const inSight = (tag: string) => at.root.querySelectorAll(tag).filter((b) => b.getClientRects().length > 0);
  const line = (name: string) => inSight("button").find((b) => b.getAttribute("aria-expanded") !== null && b.textContent.startsWith(name))!;
  let now = performance.now();
  const tap = async (on: PageElement) => {
    await pointer(on, { at: (now += PRESS_AGAIN_MS + 100) });
    await settled();
  };
  return {
    kept: { store, scope, holds, sent } satisfies Kept,
    shut: () => {
      leave();
      leave = () => {};
    },
    says: (name: string) => line(name).textContent.slice(name.length),
    tapLine: (name: string) => tap(line(name)),
    inSight: (words: string) => inSight("button").some((b) => b.textContent.startsWith(words)),
    press: (words: string) => tap(inSight("button").findLast((b) => b.textContent.startsWith(words))!),
    field: (label: string) => at.root.querySelectorAll("input").find((i) => i.getAttribute("aria-label") === label)!,
    async search(anchor: string) {
      openAt(scope, { openPanel() {} }, { panel: "scenes", section: "export", anchor });
      await settled();
    },
    /** Picks a file of this size in the one file input this finds. */
    async pick(input: (i: PageElement) => boolean, size: number) {
      const on = at.root.querySelectorAll("input").find(input)!;
      Object.assign(on, { files: [{ name: "big.dd2vtt", size }] });
      on.dispatchEvent(new PageEvent("change"));
      await settled();
    },
  };
}

describe("Square count typed and not applied (LP117-5)", () => {
  /** Types 20 squares across over the grid's 10 and leaves the panel. */
  async function typedAndLeft() {
    const s = await settings();
    await s.tapLine("Grid");
    s.field("Squares across the image").focus();
    await press("Backspace");
    await press("Backspace");
    await type("20");
    await press("Enter");
    assert.deepEqual([...s.kept.holds.values()], [{ until: SQUARE_COUNT_UNTIL }]);
    s.shut();
    return s.kept;
  }
  /** The room as it is after a change that came while the panel was shut. */
  const changed = (kept: Kept, patch: Partial<Scene>) => kept.store.setState((s) => {
    const view = { ...s.view, scenes: { s1: { ...s.view.scenes.s1!, ...patch } } };
    return { view, floorView: view };
  });
  const counts = (s: Awaited<ReturnType<typeof settings>>) => ["Squares across the image", "Squares down the image"].map((label) => (s.field(label) as PageInput).value);

  test("another panel and back shows it as it was typed, and Apply sends it once", async () => {
    const kept = await typedAndLeft();
    assert.equal(kept.holds.size, 1, "the page's own reload still waits for it");
    changed(kept, { name: "Vault" });
    const back = await settings({}, kept);
    assert.deepEqual(counts(back), ["20", "10"]);
    await back.tapLine("Grid");
    assert.equal(back.says("Grid"), "Square count not applied");
    await back.tapLine("Grid");
    await back.press("Apply");
    assert.equal(kept.sent[0]?.t, "scene.setGrid");
    assert.deepEqual([counts(back), kept.holds.size], [["10", "10"], 0], "the room's own again until the grid changes");
  });

  test("a new grid takes its place with the panel shut, as one from another device, Undo or Line up grid does", async () => {
    const kept = await typedAndLeft();
    changed(kept, { map: { ...map, cellPx: 35 } });
    assert.equal(kept.holds.size, 0);
    changed(kept, { map });
    assert.deepEqual(counts(await settings({}, kept)), ["10", "10"]);
    leave();
    const hexes = await typedAndLeft();
    changed(hexes, { gridShape: "hexRows" });
    assert.equal(hexes.holds.size, 0, "on hexes nobody counts squares");
  });

  test("stays as the map gets phases and another one comes to show at a size of its own, and goes with another image where there are none", async () => {
    const kept = await typedAndLeft();
    const phases = [{ id: "s1", name: "Day", assetId: "a", widthPx: 700, heightPx: 700 }, { id: "night", name: "Night", assetId: "n", widthPx: 1400, heightPx: 1400 }];
    const phaseGrid = { refWidthPx: 700, refHeightPx: 700, cellPx: 70, originPx: { x: 0, y: 0 } };
    changed(kept, { phases, phaseGrid, phaseId: "s1" });
    const night = { phases, phaseGrid, phaseId: "night", map: { assetId: "n", widthPx: 1400, heightPx: 1400, cellPx: 140, originPx: { x: 0, y: 0 } } };
    changed(kept, night);
    assert.equal(kept.holds.size, 1);
    const back = await settings(night, kept);
    assert.deepEqual(counts(back), ["20", "10"]);
    changed(kept, { phaseGrid: { ...phaseGrid, cellPx: 35 }, map: { ...night.map, cellPx: 70 } });
    assert.equal(kept.holds.size, 0, "lined up anew");
    leave();
    const plain = await typedAndLeft();
    changed(plain, { map: { ...map, assetId: "b" } });
    assert.equal(plain.holds.size, 0);
  });

  test("a DM made a player, and a scene deleted, hold no reload for it", async () => {
    const kept = await typedAndLeft();
    kept.store.setState({ you: { memberId: "dm1", role: "player" } });
    assert.equal(kept.holds.size, 0);
    leave();
    const other = await typedAndLeft();
    other.store.setState((s) => ({ view: { ...s.view, scenes: {} } }));
    assert.equal(other.holds.size, 0);
  });
});

describe("a shut group of the scene's settings", () => {
  test("Apply sends the squares with the image they were counted on and the scene's size, as one change", async () => {
    const s = await settings();
    await s.tapLine("Grid");
    for (const label of ["Squares across the image", "Squares down the image"]) {
      s.field(label).focus();
      for (const key of ["Backspace", "Backspace", "2", "0", "Enter"]) await press(key);
    }
    await s.press("Apply");
    assert.deepEqual(s.kept.sent, [{ t: "scene.setGrid", sceneId: "s1", cellPx: 35, originPx: { x: 0, y: 0 }, of: { widthPx: 700, heightPx: 700 }, bounds: { w: 20, h: 20 } }]);
  });

  test("Grid says that counts typed under Square count are not applied, and its own words again once they are the grid's", async () => {
    const s = await settings();
    await s.tapLine("Grid");
    await s.tapLine("Grid");
    assert.equal(s.says("Grid"), "Squares, 70 px");
    await s.tapLine("Grid");
    s.field("Squares across the image").focus();
    await type("2");
    await press("Enter");
    await s.tapLine("Grid");
    assert.equal(s.says("Grid"), "Square count not applied");
    await s.tapLine("Grid");
    s.field("Squares across the image").focus();
    await press("Backspace");
    await press("Enter");
    await s.tapLine("Grid");
    assert.equal(s.says("Grid"), "Squares, 70 px");
  });

  test("Floors and Map image say why a file was not taken, in the words that stand in them", async () => {
    const s = await settings();
    const tooBig = fileSizeProblem(MAX_FILE_BYTES + 1, "computer")!;
    const before = [s.says("Floors"), s.says("Map image")];
    await s.pick((i) => i.getAttribute("data-floor-file") !== null, MAX_FILE_BYTES + 1);
    assert.deepEqual([s.says("Floors"), s.says("Map image")], [tooBig, before[1]]);
    await s.pick((i) => (i.getAttribute("accept") ?? "").includes(".dd2vtt") && i.getAttribute("data-floor-file") === null, MAX_FILE_BYTES + 1);
    assert.deepEqual([s.says("Floors"), s.says("Map image")], [tooBig, tooBig]);
  });

  for (const [words, make] of [
    ["Export as image…", "Make image"],
    ["Export as VTT file…", "Make the file"],
  ] as const) {
    test(`Export says that a file is being made, then why it was not, after ${words}`, async () => {
      let fail = () => {};
      Object.assign(api, { getPlayerView: () => new Promise((_, no) => (fail = () => no(new Error("offline")))) });
      const s = await settings({ fogEnabled: true });
      await s.tapLine("Export");
      await s.press(words);
      await s.press(make);
      await s.tapLine("Export");
      assert.equal(s.says("Export"), "Making the file");
      fail();
      await settled();
      assert.equal(s.says("Export"), PLAYER_VIEW_FAILED);
    });
  }
});

describe("a search for the other export format", () => {
  test("shows its options in place of the first one's, which come back as they were with their file still being made", async () => {
    let fail = () => {};
    Object.assign(api, { getPlayerView: () => new Promise((_, no) => (fail = () => no(new Error("offline")))) });
    const s = await settings({ fogEnabled: true });
    await s.tapLine("Export");
    await s.press("Export as image…");
    await s.press("Make image");
    await s.search("scenes.export-vtt");
    assert.deepEqual([s.inSight("Make the file"), s.inSight("Make image")], [true, false]);
    await s.press("Close");
    assert.deepEqual([s.inSight("Make the file"), s.inSight("Make image")], [false, true]);
    await s.tapLine("Export");
    assert.equal(s.says("Export"), "Making the file");
    fail();
    await settled();
    assert.equal(s.says("Export"), PLAYER_VIEW_FAILED, "the run that began before the search still answers");
    // Asked again, the first one's own options come up, and Close takes both away one by one.
    await s.search("scenes.export-vtt");
    await s.search("scenes.export");
    assert.deepEqual([s.inSight("Make the file"), s.inSight("Make image")], [false, true]);
    await s.press("Close");
    await s.press("Close");
    assert.ok(s.inSight("Export as image…") && s.inSight("Export as VTT file…"));
  });
});
