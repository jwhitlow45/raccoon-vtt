import "../../components/testing/register.ts";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { describe, test } from "node:test";
import { createStore } from "zustand/vanilla";
import { LIMITS } from "#shared/limits.ts";
import type { BuildChunk, RoomState, Scene } from "#shared/model.ts";
import { apply, DM, room, scene } from "#shared/testutil.ts";
import { viewOf } from "../search/search.testutil.ts";

/*
 * Add a wing's row and line where no wing can start: a map with nothing
 * built and one with automatic walls off say why, and offer a whole dungeon
 * in place of Generate a wing. Server rendering runs no effects, so the
 * options' own are caught as they render and run after, as React runs them
 * after a commit.
 */

const captureKey = Symbol.for("wing-options-effects");
let effects: (() => void | (() => void))[] = [];
(globalThis as Record<symbol, unknown>)[captureKey] = (run: () => void) => void effects.push(run);
registerHooks({
  load(url, context, next) {
    const result = next(url, context);
    if (!url.endsWith("/builder/Options.tsx")) return result;
    const source = typeof result.source === "string" ? result.source : new TextDecoder().decode(result.source as Uint8Array);
    const replaced = source.replaceAll(/\buseEffect\(/g, 'globalThis[Symbol.for("wing-options-effects")](');
    assert.ok(replaced !== source, "the options have effects to catch");
    return { ...result, source: replaced };
  },
});

const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const { RoomScope, RoomScopeProvider } = await import("../../state/scope.ts");
const { RoomProvider } = await import("../../state/view.ts");
const { EMPTY_HISTORY } = await import("../../state/history.ts");
const { default: BuilderOptions } = await import("./Options.tsx");
const { builderSlot, NO_WING } = await import("./store.ts");
const { WING_MAKING, WING_NO_WALL, WING_NO_WALL_FLOOR, WING_NO_WALL_HEX, WING_OFF } = await import("./wingPick.ts");
const { SCENES_FULL } = await import("../scenes/floorSource.ts");

const ROOM_CHUNK: BuildChunk = { sceneId: "s1", cx: 0, cy: 0, rev: 1, cells: { "4,4": "stone" }, edges: {} };
const AREA = { x: 10, y: 10, w: 12, h: 12 };

type Table = { state: RoomState; scope: InstanceType<typeof RoomScope>; sceneId: string };

function table(state: RoomState, over: { mode?: "wing" | "paint"; sceneId?: string } = {}): Table {
  const scope = new RoomScope();
  const { store } = scope.get(builderSlot);
  // A drawing on the server reads a store's first state, where the page reads its state now.
  store.getInitialState = store.getState;
  store.setState({ mode: over.mode ?? "wing" });
  return { state, scope, sceneId: over.sceneId ?? "s1" };
}

/** Draws the options and runs their effects, as a commit does. */
function draw(t: Table) {
  const view = viewOf(t.state, DM, { sceneId: t.sceneId });
  const store = createStore(() => ({ ...view, floorView: view.view, connection: "open", pending: [], history: EMPTY_HISTORY }));
  effects = [];
  const value = { store, actions: {}, ui: {}, assets: { url: () => "" } } as unknown as Parameters<typeof RoomProvider>[0];
  const html = renderToStaticMarkup(createElement(RoomScopeProvider, { scope: t.scope, children: createElement(RoomProvider, { ...value, children: createElement(BuilderOptions) }) }));
  for (const run of effects) run();
  const line = /<div[^>]*data-options-line="shown"[^>]*>(.*?)<\/div>/.exec(html)?.[1]?.replace(/<[^>]*>/g, "").replaceAll("&#x27;", "'") ?? null;
  const button = (words: string) => {
    const found = [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].find((m) => m[2]!.replace(/<[^>]*>/g, "") === words);
    return found ? (/\sdisabled=""/.test(found[1]!) ? "off" : "on") : null;
  };
  return { line, wing: button("Generate a wing"), dungeon: button("Generate a dungeon"), builder: t.scope.get(builderSlot).store.getState() };
}

const scenes = (over: Partial<Scene> = {}) => ({ s1: scene("s1", { name: "Keep", ...over }) });
const built = (state: RoomState): RoomState => ({ ...state, buildChunks: { "s1:0,0": ROOM_CHUNK } });
const tower = () => apply(room({ scenes: scenes() }), { t: "scene.create", scene: { id: "s2", name: "Keep", bounds: { w: 30, h: 20 } }, floor: { beside: "s1", side: "above" } });

describe("Add a wing where no wing can start", () => {
  test("a map with nothing built says so and offers a whole dungeon, and one with a room asks for the area", () => {
    const empty = draw(table(room({ scenes: scenes() })));
    assert.deepEqual([empty.line, empty.wing, empty.dungeon], [WING_NO_WALL, null, "on"]);
    const room_ = draw(table(built(room({ scenes: scenes() }))));
    assert.match(room_.line ?? "", /^Drag the wing's area/);
    assert.deepEqual([room_.wing, room_.dungeon], ["off", null]);
  });

  test("a hex map with one stair marked still has no wall, and with a wall line it has", () => {
    const hexes = room({ scenes: scenes({ gridShape: "hexRows" }) });
    const stair = draw(table({ ...hexes, buildChunks: { "s1:0,0": { ...ROOM_CHUNK, cells: {}, up: `n${".".repeat(255)}` } } }));
    assert.deepEqual([stair.line, stair.wing, stair.dungeon], [WING_NO_WALL_HEX, null, "on"]);
    const walled = draw(table({ ...hexes, buildChunks: { "s1:0,0": { ...ROOM_CHUNK, cells: {}, walls: [{ id: "w1", a: [0, 0], b: [1, 0], f: { kind: "wall" } }] } } }));
    assert.deepEqual([walled.wing, walled.dungeon], ["off", null]);
  });

  test("automatic walls off keeps its own line, built or not, and offers a whole dungeon", () => {
    const off = room({ scenes: scenes({ autoWalls: "off" }) });
    for (const state of [off, built(off)]) {
      const t = draw(table(state));
      assert.deepEqual([t.line, t.wing, t.dungeon], [WING_OFF, null, "on"]);
    }
  });

  test("a floor of a scene with two also names a generated floor", () => {
    assert.equal(draw(table(tower())).line, WING_NO_WALL_FLOOR);
    assert.equal(draw(table(tower(), { sceneId: "s2" })).line, WING_NO_WALL_FLOOR);
  });

  test("a room at its scene limit, floors counted, has the button off and says why", () => {
    const state = tower();
    const full = { ...state, scenes: { ...state.scenes, ...Object.fromEntries(Array.from({ length: LIMITS.scenesPerRoom - 2 }, (_, i) => [`x${i}`, scene(`x${i}`)])) } };
    assert.equal(Object.keys(full.scenes).length, LIMITS.scenesPerRoom);
    const t = draw(table(full));
    assert.deepEqual([t.line, t.dungeon], [`${WING_NO_WALL_FLOOR} ${SCENES_FULL}`, "off"]);
    const { x0: _one, ...rest } = full.scenes;
    assert.deepEqual(draw(table({ ...full, scenes: rest })).dungeon, "on");
    const walls = draw(table({ ...full, scenes: { ...full.scenes, s1: { ...full.scenes.s1!, autoWalls: "off" } } }));
    assert.deepEqual([walls.line, walls.dungeon], [`${WING_OFF} ${SCENES_FULL}`, "off"]);
  });

  test("while a dungeon made here is on its way the button waits, and the row says so once the dialog is hidden", () => {
    assert.equal(WING_MAKING, "Your dungeon is still being made. You can generate another once it is done.");
    const full = Object.fromEntries(Array.from({ length: LIMITS.scenesPerRoom - 1 }, (_, i) => [`x${i}`, scene(`x${i}`)]));
    for (const [over, others, line] of [
      [{}, {}, WING_NO_WALL],
      [{ autoWalls: "off" }, {}, WING_OFF],
      [{}, full, `${WING_NO_WALL} ${SCENES_FULL}`],
    ] as const) {
      const t = table(room({ scenes: { ...scenes(over), ...others } }));
      const { store } = t.scope.get(builderSlot);
      store.setState({ wingGenerate: true, wingMaking: true });
      const under = draw(t);
      assert.deepEqual([under.line, under.dungeon], [line, "off"], "with the dialog open the line stays");
      store.setState({ wingGenerate: false });
      const waits = draw(t);
      assert.deepEqual([waits.line, waits.dungeon], [WING_MAKING, "off"]);
      store.setState({ wingMaking: false });
      const back = draw(t);
      assert.deepEqual([back.line, back.dungeon], [line, others === full ? "off" : "on"]);
    }
  });

  test("a dungeon on its way holds nothing on a scene with a room", () => {
    const t = table(built(room({ scenes: scenes() })));
    t.scope.get(builderSlot).store.setState({ wingMaking: true, wing: { sceneId: "s1", area: AREA, tap: null, join: { ok: true } as never } });
    const drawn = draw(t);
    assert.notEqual(drawn.line, WING_MAKING);
    assert.equal(drawn.wing, "on");
  });

  test("the last wall gone clears an area and a note left from before, and one dragged as it went", () => {
    const t = table(built(room({ scenes: scenes() })));
    const { store } = t.scope.get(builderSlot);
    const wing = { sceneId: "s1", area: AREA, tap: null, join: null };
    store.setState({ wing, note: "No wall there." });
    assert.equal(draw(t).line, "No wall there.");
    assert.equal(store.getState().wing, wing, "kept while a wall stands");
    t.state = room({ scenes: scenes() });
    assert.equal(draw(t).line, WING_NO_WALL, "the empty line stands before a note");
    assert.deepEqual([store.getState().wing, store.getState().note], [null, null]);
    store.setState({ wing });
    draw(t);
    assert.equal(store.getState().wing, null);
    store.setState({ note: "No wall there." });
    draw(t);
    assert.equal(store.getState().note, null, "a note alone too, or it would stand once a room is drawn");
  });

  test("another mode on an empty map keeps its note", () => {
    const t = table(room({ scenes: scenes() }), { mode: "paint" });
    t.scope.get(builderSlot).store.setState({ note: "The builder is busy." });
    assert.equal(draw(t).builder.note, "The builder is busy.");
  });

  test("another scene, and the picks it clears, leave an open Generate a dungeon open", () => {
    const t = table(built(room({ scenes: scenes() })));
    const { store } = t.scope.get(builderSlot);
    store.setState({ wingGenerate: true, wing: { sceneId: "s9", area: AREA, tap: null, join: null } });
    draw(t);
    assert.deepEqual([store.getState().wing, store.getState().wingGenerate], [null, true]);
    assert.ok(!("wingGenerate" in NO_WING));
  });
});
